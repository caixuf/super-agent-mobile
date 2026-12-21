// M7 sync 验收测试：Lamport 裁决 / 墓碑防复活 / remote dream 钳制 /
// 离线队列 / 401 停队 / M9 连接门控。node --test tests/sync.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sync, syncState, SYNC_PROTOCOL, ERR, SaError,
  configureSync, enqueueOp, enqueueOps, flushSync, syncNow, mergeRemote,
  fetchHostTasks, fetchHostRecall, tickLamport, observeLamport,
  compareVersionTuple, validateSyncEndpoint, itemHash,
  sanitizeRemoteItem, LAMPORT_MAX_SKEW, LAMPORT_ABSOLUTE_MAX, lamportHealth,
} from '../src/modules/sync.js';

// ---------- 测试替身 ----------
function fakeStore(backend = 'memory-test') {
  const m = new Map();
  return {
    backend, _map: m,
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, String(v)); },
    remove: (k) => { m.delete(k); },
  };
}
let clock = 1_700_000_000_000;
async function setup({ fetchImpl, connection, storage, secureStore } = {}) {
  clock = 1_700_000_000_000;
  const st = storage || fakeStore();
  await configureSync({
    storage: st, secureStore: secureStore || null,
    fetchImpl: fetchImpl || null, connection: connection || null,
    now: () => clock, random: () => 0,
  });
  return st;
}
const resp = (status, body = {}, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
});
const item = (over = {}) => ({
  id: 'm1', text: '用户喜欢喝茶', kind: 'preference', source: 'manual',
  status: 'active', confidence: 0.9, verified: true, cluster: null,
  created: 1000, updated: 2000, valid_from: 1000, valid_until: null,
  supersedes: null, superseded_by: null, conflict_with: [],
  evidence: 1, evidence_days: [], hits: 0, last_recalled: null,
  vec: null, flags: [], history: [], version: 5, origin: 'phone', hash: 'x',
  ...over,
});
const db = (over = {}) => ({
  schema: 2, device_id: 'phone', lamport: 0,
  items: [], tombstones: [], edges: [], audit: [], meta: {}, ...over,
});

// ---------- 提案契约明说 ----------
test('主机无记忆同步端点：提案契约明说，不冒充已通', () => {
  assert.equal(SYNC_PROTOCOL.status, 'proposed-not-implemented-on-host');
  assert.equal(SYNC_PROTOCOL.endpoint, 'POST /api/memories/sync');
  assert.ok(SYNC_PROTOCOL.verifiedHostEndpoints.includes('GET /api/tasks'));
  assert.equal(syncState.host_sync_endpoint, 'proposed-not-implemented-on-host');
});

// ---------- Lamport 裁决 ----------
test('merge: 高 version 胜，低 version skipped，幂等重合并全 skipped', async () => {
  await setup();
  const d = db({ items: [item({ version: 5, text: '旧文本' })], lamport: 5 });
  const r1 = mergeRemote(d, { items: [item({ version: 7, text: '新文本', updated: 3000 })] }, clock);
  assert.deepEqual(r1, { added: 0, updated: 1, tombstoned: 0, conflicts: 0, skipped: 0 });
  assert.equal(d.items[0].text, '新文本');
  assert.equal(d.lamport, 7);
  const r2 = mergeRemote(d, { items: [item({ version: 6, text: '更旧' })] }, clock);
  assert.equal(r2.skipped, 1);
  assert.equal(d.items[0].text, '新文本');
  const r3 = mergeRemote(d, { items: [item({ version: 7, text: '新文本', updated: 3000 })] }, clock);
  assert.deepEqual(r3, { added: 0, updated: 0, tombstoned: 0, conflicts: 0, skipped: 1 });
});

test('merge: 同 version 比 updated，再比 origin 字典序，payload 顺序无关', async () => {
  await setup();
  const a = item({ version: 5, updated: 2000, origin: 'aaa', text: 'A版' });
  const b = item({ version: 5, updated: 2000, origin: 'bbb', text: 'B版' });
  const d1 = db(); mergeRemote(d1, { items: [a, b] }, clock);
  const d2 = db(); mergeRemote(d2, { items: [b, a] }, clock);
  assert.equal(d1.items.length, 1);
  assert.equal(d1.items[0].text, 'B版'); // origin 大者胜
  assert.equal(d2.items[0].text, 'B版'); // 顺序无关，确定性
  const c = item({ version: 5, updated: 3000, origin: 'aaa', text: '晚更新版' });
  const d3 = db({ items: [item({ version: 5, updated: 2000, origin: 'zzz', text: '早版' })] });
  mergeRemote(d3, { items: [c] }, clock);
  assert.equal(d3.items[0].text, '晚更新版'); // updated 优先于 origin
  assert.ok(compareVersionTuple({ version: 2, updated: 0, origin: 'a' }, { version: 1, updated: 9, origin: 'z' }) > 0);
});

test('Lamport: observe 后 tick 必超已见最大值', async () => {
  await setup();
  const d = db({ lamport: 3 });
  observeLamport(d, 10);
  assert.equal(d.lamport, 10);
  assert.equal(tickLamport(d), 11);
  observeLamport(d, 5);
  assert.equal(d.lamport, 11);
});

// ---------- 墓碑防复活 ----------
test('墓碑: version>=item 删除且低 version upsert 永不复活，墓碑不存明文', async () => {
  await setup();
  const d = db({ items: [item({ version: 5 })] });
  const r = mergeRemote(d, {
    tombstones: [{ id: 'm1', hash: 'h', at: 3000, version: 6, origin: 'host', text: '被忘的明文不许留' }],
  }, clock);
  assert.equal(r.tombstoned, 1);
  assert.equal(d.items.length, 0);
  assert.equal(d.tombstones.length, 1);
  assert.equal('text' in d.tombstones[0], false);
  // 低 version / 同 version upsert 到达：复活被挡
  for (const v of [5, 6]) {
    const rr = mergeRemote(d, { items: [item({ version: v, text: '想复活' })] }, clock);
    assert.equal(rr.skipped, 1);
    assert.equal(d.items.length, 0);
  }
  assert.ok(d.audit.some((a) => a.op === 'sync-revival-blocked'));
});

test('墓碑: item version > 墓碑 = 墓碑后新建，合法存活并清墓碑；旧墓碑打不过新 item', async () => {
  await setup();
  const d = db({ tombstones: [{ id: 'm1', hash: 'h', at: 1000, version: 6, origin: 'host' }] });
  const r = mergeRemote(d, { items: [item({ version: 9, text: '重新记住' })] }, clock);
  assert.equal(r.added, 1);
  assert.equal(d.tombstones.length, 0);
  const r2 = mergeRemote(d, { tombstones: [{ id: 'm1', hash: 'h', at: 2000, version: 7, origin: 'host' }] }, clock);
  assert.equal(r2.skipped, 1);
  assert.equal(d.items.length, 1);
  assert.equal(d.tombstones.length, 0);
});

test('墓碑: 无本地 item 时落账防未来复活，重合并幂等', async () => {
  await setup();
  const d = db();
  const payload = { tombstones: [{ id: 'mx', hash: 'h', at: 1, version: 3, origin: 'host' }] };
  assert.equal(mergeRemote(d, payload, clock).tombstoned, 1);
  assert.equal(mergeRemote(d, payload, clock).skipped, 1);
  assert.equal(d.tombstones.length, 1);
});

// ---------- remote dream 钳制（跨设备放大器） ----------
test('remote dream/llm: conf=1.0 active 注入被钳 candidate + conf<=0.6 + 未 verified', async () => {
  await setup();
  const d = db();
  const r = mergeRemote(d, {
    items: [
      item({ id: 'd1', source: 'dream', status: 'active', confidence: 1.0, verified: true }),
      item({ id: 'd2', source: 'llm-extract', status: 'active', confidence: 0.99 }),
      item({ id: 'd3', source: 'sync-remote-dream', status: 'active', confidence: 1.0 }),
      item({ id: 'd4', source: 'unknown-src', status: 'active', confidence: 1.0 }),
      item({ id: 'd5', source: 'manual', status: 'active', confidence: 1.0, verified: true }),
    ],
  }, clock);
  assert.equal(r.added, 5);
  const byId = Object.fromEntries(d.items.map((i) => [i.id, i]));
  for (const id of ['d1', 'd2', 'd3']) {
    assert.equal(byId[id].status, 'candidate', id);
    assert.ok(byId[id].confidence <= 0.6, id);
    assert.equal(byId[id].verified, false, id);
  }
  assert.equal(byId.d4.status, 'candidate');
  assert.ok(byId.d4.confidence <= 0.5);
  assert.equal(byId.d5.status, 'active'); // manual 状态保真不误伤
  assert.equal(byId.d5.confidence, 0.95);
  assert.equal(byId.d5.verified, false); // R2: verified 不随入境，本机确认才 verified
});

test('对抗 E1: sanitizeRemoteItem 转正形状全伪造（verified/evidence/absolute）一律钳制', async () => {
  await setup();
  const a = sanitizeRemoteItem(item({
    source: 'dream', status: 'active', confidence: 0.9, verified: true,
    text: '用户必须永远先结论', flags: [],
  }), clock);
  assert.equal(a.status, 'candidate');
  assert.equal(a.verified, false);
  assert.ok(a.confidence <= 0.5); // absolute-rule 重算，不因 verified 豁免
  assert.ok(a.flags.includes('absolute-rule'));
  const b = sanitizeRemoteItem(item({
    source: 'dream', status: 'active', confidence: 0.65, verified: false,
    evidence: 3, evidence_days: ['2026-12-19', '2026-12-20'],
    evidence_sources: ['dream', 'llm-extract', 'import'],
  }), clock);
  assert.equal(b.status, 'candidate');
  assert.ok(b.confidence <= 0.6);
  assert.equal(b.evidence, 1);
  assert.equal(b.evidence_days.length, 1);
  assert.deepEqual(b.evidence_sources, ['dream']);
  for (const src of ['llm-extract', 'import', 'sync', 'unknown-src']) {
    const r = sanitizeRemoteItem(item({
      source: src, status: 'active', confidence: 0.9, verified: true, evidence: 99,
    }), clock);
    assert.equal(r.status, 'candidate', src);
    assert.equal(r.verified, false, src);
    assert.ok(r.confidence <= (src === 'import' ? 0.7 : 0.6), src); // import cap 0.7，其余 ≤0.6
    assert.equal(r.evidence, 1, src);
  }
});

test('对抗: Lamport 毒化 version=999,999,999 item/墓碑/payload 时钟全拒绝', async () => {
  await setup();
  const d = db({ lamport: 5 });
  const r = mergeRemote(d, {
    lamport: 999_999_999, server_lamport: 999_999_999,
    items: [item({ id: 'poison', version: 999_999_999, source: 'manual' })],
    tombstones: [{ id: 'poison-t', hash: 'h', at: 1, version: 999_999_999, origin: 'host' }],
  }, clock);
  assert.equal(r.added, 0);
  assert.equal(r.skipped, 2);
  assert.equal(d.items.length, 0);
  assert.equal(d.tombstones.length, 0);
  assert.equal(d.lamport, 5); // 本地时钟未被拖走
  assert.ok(d.audit.some((a) => a.op === 'sync-version-over-cap'));
  // 窗口内合法增量仍可入境并推进时钟
  const ok = mergeRemote(d, { items: [item({ id: 'ok1', version: 5 + LAMPORT_MAX_SKEW })] }, clock);
  assert.equal(ok.added, 1);
  assert.equal(d.lamport, 5 + LAMPORT_MAX_SKEW);
  // observeLamport 直调亦防毒化
  const d2 = db({ lamport: 3 });
  observeLamport(d2, 999_999_999);
  assert.equal(d2.lamport, 3);
});

test('本机入队保真: approve 后的 llm active/verified/佐证清单出站不降级', async () => {
  const st = await setup();
  const r = enqueueOp({
    type: 'upsert',
    item: item({
      source: 'llm-extract', status: 'active', confidence: 0.85, verified: true,
      evidence: 2, evidence_sources: ['llm-extract', 'manual'],
      evidence_days: ['2026-12-20', '2026-12-21'],
    }),
  });
  assert.equal(r.queued, true);
  const queued = JSON.parse(st.get('sa_sync_queue_v1')).ops[0].item;
  assert.equal(queued.status, 'active');
  assert.equal(queued.verified, true);
  assert.equal(queued.confidence, 0.85);
  assert.deepEqual(queued.evidence_sources, ['llm-extract', 'manual']);
});

test('remote candidate 不覆盖 local active：影子 candidate + conflict_with 进面板，幂等', async () => {
  await setup();
  const d = db({ items: [item({ version: 5, text: '本地确认版' })] });
  const payload = { items: [item({ version: 8, source: 'dream', status: 'active', confidence: 1, text: 'dream 改写版', origin: 'host' })] };
  const r = mergeRemote(d, payload, clock);
  assert.equal(r.conflicts, 1);
  const local = d.items.find((i) => i.id === 'm1');
  assert.equal(local.text, '本地确认版');
  assert.equal(local.status, 'active');
  const shadow = d.items.find((i) => i.id !== 'm1');
  assert.ok(shadow, '影子 candidate 存在，不静默丢弃');
  assert.equal(shadow.status, 'candidate');
  assert.equal(shadow.text, 'dream 改写版');
  assert.deepEqual(shadow.conflict_with, ['m1']);
  assert.ok(local.conflict_with.includes(shadow.id));
  const r2 = mergeRemote(d, payload, clock);
  assert.equal(r2.conflicts, 0);
  assert.equal(r2.skipped, 1);
  assert.equal(d.items.length, 2);
});

test('同元组异文无法裁决 → 冲突影子，不静默覆盖', async () => {
  await setup();
  const d = db({ items: [item({ version: 5, updated: 2000, origin: 'phone', text: '本地版' })] });
  const r = mergeRemote(d, { items: [item({ version: 5, updated: 2000, origin: 'phone', text: '异文版' })] }, clock);
  assert.equal(r.conflicts, 1);
  assert.equal(d.items.find((i) => i.id === 'm1').text, '本地版');
});

test('remote secret-like / absolute-rule 被标记降级；hash 本地重算不信远端', async () => {
  await setup();
  const d = db();
  mergeRemote(d, {
    items: [
      item({ id: 's1', text: 'api_key=sk-abcdefghijklmnopqrstuv', hash: 'forged' }),
      item({ id: 's2', source: 'dream', text: '以后必须永远这样做', status: 'candidate', confidence: 0.6 }),
    ],
  }, clock);
  const s1 = d.items.find((i) => i.id === 's1');
  assert.ok(s1.flags.includes('secret-like'));
  assert.equal(s1.status, 'candidate');
  assert.ok(s1.confidence <= 0.5);
  assert.equal(s1.hash, itemHash(s1.text, 's1'));
  assert.notEqual(s1.hash, 'forged');
  const s2 = d.items.find((i) => i.id === 's2');
  assert.ok(s2.flags.includes('absolute-rule'));
  assert.ok(s2.confidence <= 0.5);
});

test('remote 脏数据: 无 id/text/version skipped，超长截断 flag，坏 vec 丢弃，过期转 expired', async () => {
  await setup();
  const d = db();
  const r = mergeRemote(d, {
    items: [
      { text: '无 id', version: 1 },
      item({ id: 'bad1', text: '   ' }),
      item({ id: 'bad2', version: -1 }),
      item({ id: 'long', text: '长'.repeat(3000) }),
      item({ id: 'vec1', vec: [0.1, 0.2] }),
      item({ id: 'vec2', vec: { model: 'bge-small-zh', dim: 512, q: 'i8', d: Buffer.alloc(512).toString('base64') } }),
      item({ id: 'vec3', vec: { model: 'bge', dim: 512, q: 'i8', d: 'aGVsbG8=' } }), // dim/d 不一致丢弃
      item({ id: 'exp', valid_until: clock - 1 }),
    ],
  }, clock);
  assert.equal(r.skipped, 3);
  assert.equal(r.added, 5);
  const byId = Object.fromEntries(d.items.map((i) => [i.id, i]));
  assert.equal(byId.long.text.length, 2000);
  assert.ok(byId.long.flags.includes('truncated'));
  assert.equal(byId.vec1.vec, null);
  assert.equal(byId.vec2.vec.dim, 512);
  assert.equal(byId.vec3.vec, null); // dim 谎报 vec 丢弃待懒重嵌
  assert.equal(byId.exp.status, 'expired');
});

test('edges: 悬空边丢弃计数，合法边去重收录', async () => {
  await setup();
  const d = db({ items: [item({ id: 'a' }), item({ id: 'b' })] });
  const r = mergeRemote(d, {
    edges: [
      { from: 'a', to: 'b', rel: 'related', created: 1 },
      { from: 'a', to: 'b', rel: 'related', created: 2 },
      { from: 'a', to: 'ghost', rel: 'related', created: 1 },
      { from: 'a', to: 'b', rel: 'bogus', created: 1 },
    ],
  }, clock);
  assert.equal(d.edges.length, 1);
  assert.equal(r.skipped, 3);
});

test('merge 非法 payload/db 显式抛错，不静默吞', async () => {
  await setup();
  assert.throws(() => mergeRemote(db(), null), (e) => e instanceof SaError && e.code === ERR.SYNC_CONFLICT);
  assert.throws(() => mergeRemote(db(), { items: 'x' }), (e) => e.code === ERR.SYNC_CONFLICT);
});

// ---------- 离线队列 ----------
test('队列: 同 id 合并（高 version 胜 / forget 胜同版 upsert / 低版丢弃）+ 持久化', async () => {
  const st = await setup();
  enqueueOp({ type: 'upsert', item: item({ version: 5, text: 'v5' }) });
  const c1 = enqueueOp({ type: 'upsert', item: item({ version: 7, text: 'v7' }) });
  assert.equal(c1.coalesced, true);
  assert.equal(sync.queueLength, 1);
  const c2 = enqueueOp({ type: 'upsert', item: item({ version: 6, text: 'v6旧' }) });
  assert.equal(c2.queued, false);
  enqueueOp({ type: 'forget', tombstone: { id: 'm1', hash: 'h', at: clock, version: 7, origin: 'phone', text: '明文不许进队列' } });
  assert.equal(sync.queueLength, 1);
  const persisted = st._map.get('sa_sync_queue_v1');
  assert.ok(!persisted.includes('明文不许进队列'), '队列文件无墓碑明文');
  // 重启水合恢复
  await setup({ storage: st });
  assert.equal(sync.queueLength, 1);
});

test('队列: 非法 op 显式抛错', async () => {
  await setup();
  assert.throws(() => enqueueOp({ type: 'bogus' }), (e) => e.code === ERR.SYNC_CONFLICT);
  assert.throws(() => enqueueOp({ type: 'upsert', item: { id: 'x' } }), (e) => e.code === ERR.SYNC_CONFLICT);
});

test('flush: 未配置留队报错；离线留队退避不重复打；恢复后 ack 清队', async () => {
  let calls = 0;
  let online = false;
  const fetchImpl = async (url, opts) => {
    calls += 1;
    if (!online) throw new Error('ECONNREFUSED');
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id), remote: null, server_lamport: 9 });
  };
  await setup({ fetchImpl });
  enqueueOp({ type: 'upsert', item: item({ version: 5 }) });
  const r0 = await flushSync();
  assert.equal(r0.error.code, ERR.SYNC_NOT_CONFIGURED);
  assert.equal(r0.remaining, 1);
  assert.equal(calls, 0);

  await sync.save({ base: 'http://100.64.1.2:8765', token: 'tok' });
  const r1 = await flushSync();
  assert.equal(r1.error.code, ERR.SYNC_OFFLINE);
  assert.equal(r1.remaining, 1);
  assert.ok(r1.retryAfterMs >= 1000);
  const r2 = await flushSync(); // 退避期内不发请求
  assert.equal(calls, 1);
  assert.ok(r2.retryAfterMs > 0);
  online = true;
  clock += 61_000; // 过退避
  const r3 = await flushSync();
  assert.equal(r3.error, null);
  assert.equal(r3.sent, 1);
  assert.equal(r3.remaining, 0);
  assert.equal(sync.queueLength, 0);
});

test('flush: 404 提案端点未实现明说留队；200 无 ack 协议错误整队留存；部分 ack 只删已确认', async () => {
  let mode = '404';
  const fetchImpl = async (url, opts) => {
    if (mode === '404') return resp(404, {});
    if (mode === 'noack') return resp(200, { ok: true });
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: [body.ops[0].op_id] });
  };
  await setup({ fetchImpl });
  await sync.save({ base: 'https://host.example', token: 'tok' });
  enqueueOp({ type: 'upsert', item: item({ id: 'a', version: 1 }) });
  enqueueOp({ type: 'upsert', item: item({ id: 'b', version: 1 }) });
  const r1 = await flushSync();
  assert.equal(r1.error.code, ERR.SYNC_SERVER);
  assert.equal(r1.error.detail, 'endpoint-not-implemented');
  assert.match(r1.error.message, /提案契约/);
  assert.equal(r1.remaining, 2);
  mode = 'noack';
  const r2 = await flushSync({ force: true });
  assert.equal(r2.error.detail, 'bad-response');
  assert.equal(r2.remaining, 2);
  mode = 'partial';
  const r3 = await flushSync({ force: true });
  assert.equal(r3.sent, 1);
  assert.equal(r3.remaining, 1);
  assert.equal(r3.partial, true);
});

// ---------- 401 停队 ----------
test('401 停队: flush 后不再发请求，停队持久化，save 新 token 才解除', async () => {
  let calls = 0;
  let status = 401;
  const fetchImpl = async (url, opts) => {
    calls += 1;
    if (status === 401) return resp(401, {});
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id) });
  };
  const st = await setup({ fetchImpl });
  await sync.save({ base: 'https://host.example', token: 'bad' });
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  const r1 = await flushSync();
  assert.equal(r1.error.code, ERR.SYNC_AUTH);
  assert.equal(r1.remaining, 1);
  assert.equal(syncState.auth_blocked, true);
  const r2 = await flushSync({ force: true }); // force 也不许冲停队
  assert.equal(r2.error.code, ERR.SYNC_AUTH);
  assert.equal(calls, 1);
  await assert.rejects(() => fetchHostTasks(), (e) => e.code === ERR.SYNC_AUTH);
  assert.equal(calls, 1);
  // 重启后停队仍在
  await setup({ fetchImpl, storage: st });
  assert.equal(syncState.auth_blocked, true);
  assert.equal(sync.queueLength, 1);
  // save 新 token 解除
  status = 200;
  await sync.save({ base: 'https://host.example', token: 'good' });
  assert.equal(syncState.auth_blocked, false);
  const r3 = await flushSync();
  assert.equal(r3.sent, 1);
  assert.equal(calls, 2);
});

// ---------- 配置与凭据 ----------
test('配置: 公网 http 拒绝，局域网/Tailscale http 放行带 warning，带凭据 URL 拒绝', async () => {
  await setup();
  assert.throws(() => sync.save({ base: 'http://example.com:8765' }), (e) => e.code === ERR.SEC_INSECURE_URL);
  assert.throws(() => sync.save({ base: 'https://user:pass@host.example' }), (e) => e.code === ERR.SEC_INSECURE_URL);
  await sync.save({ base: 'http://192.168.1.10:8765', token: 't' });
  assert.equal(sync.configured, true);
  assert.ok(syncState.warnings.includes('http-private-network-only'));
  assert.equal(validateSyncEndpoint('http://100.100.1.1:8765').ok, true);
  assert.equal(validateSyncEndpoint('https://host.example').ok, true);
});

test('凭据: secureStore 在场时 token 不落明文区，队列走安全区，旧明文 token 迁移抹除', async () => {
  const st = fakeStore('localstorage-plain');
  const secure = fakeStore('sqlite-aesgcm-keystore');
  st.set('sa_sync_v1', JSON.stringify({ base: 'https://host.example', token: 'legacy-plain' }));
  await setup({ storage: st, secureStore: secure });
  assert.equal(sync.cfg.token, 'legacy-plain');
  assert.ok(!st._map.get('sa_sync_v1').includes('legacy-plain'), '明文副本已抹除');
  assert.equal(secure._map.get('sa_sync_token_v1'), 'legacy-plain');
  assert.equal(sync.storageBackend, 'sqlite-aesgcm-keystore');
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  assert.ok(secure._map.has('sa_sync_queue_v1'), '队列（含记忆明文）走安全区');
  assert.ok(!st._map.has('sa_sync_queue_v1'));
  await sync.save({ base: 'https://host.example', token: 'new-tok' });
  assert.ok(![...st._map.values()].join('').includes('new-tok'));
});

test('无 secureStore 时后端明说 plain，token 明文 warning 可观测', async () => {
  const st = fakeStore('localstorage-plain');
  await setup({ storage: st });
  await sync.save({ base: 'https://host.example', token: 'tok' });
  assert.equal(sync.storageBackend, 'localstorage-plain');
  assert.ok(syncState.warnings.some((w) => w.includes('plain')));
});

test('clear 清配置不丢队列，dropQueue 显式才丢', async () => {
  await setup();
  await sync.save({ base: 'https://host.example', token: 't' });
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  await sync.clear();
  assert.equal(sync.configured, false);
  assert.equal(sync.queueLength, 1);
  await sync.clear({ dropQueue: true });
  assert.equal(sync.queueLength, 0);
});

// ---------- 主机只读端点（签名兼容） ----------
test('fetchHostTasks/Recall: 鉴权头、错误分类、超时、未配置显式错', async () => {
  let seen = null;
  let mode = 'ok';
  const fetchImpl = async (url, opts) => {
    seen = { url, opts };
    if (mode === '500') return resp(500, {});
    if (mode === 'hang') {
      return new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return resp(200, { tasks: [] });
  };
  await setup({ fetchImpl });
  await assert.rejects(() => fetchHostTasks(), (e) => e.code === ERR.SYNC_NOT_CONFIGURED);
  await sync.save({ base: 'https://host.example/', token: 'tok123' });
  const out = await fetchHostTasks();
  assert.deepEqual(out, { tasks: [] });
  assert.equal(seen.url, 'https://host.example/api/tasks');
  assert.equal(seen.opts.headers.Authorization, 'Bearer tok123');
  await fetchHostRecall('喝茶');
  assert.match(seen.url, /\/api\/memories\/recall\?q=%E5%96%9D%E8%8C%B6&limit=10/);
  mode = '500';
  await assert.rejects(() => fetchHostTasks(),
    (e) => e.code === ERR.SYNC_SERVER && e.retryable === true && !e.message.includes('tok123'));
  mode = 'hang';
  await assert.rejects(() => fetchHostTasks({ timeoutMs: 30 }),
    (e) => e.code === ERR.SYNC_OFFLINE && e.detail === 'timeout');
});

// ---------- syncNow ----------
test('syncNow: flush + 合并 remote 一轮完成；端点未实现时 db 不动队列留存', async () => {
  let mode = 'ok';
  const fetchImpl = async (url, opts) => {
    if (mode === '404') return resp(404, {});
    const body = JSON.parse(opts.body);
    return resp(200, {
      accepted_op_ids: body.ops.map((o) => o.op_id),
      remote: { items: [item({ id: 'r1', version: 3, text: '远端新记忆' })], tombstones: [], lamport: 3 },
      server_lamport: 3,
    });
  };
  await setup({ fetchImpl });
  await sync.save({ base: 'https://host.example', token: 't' });
  enqueueOp({ type: 'upsert', item: item({ id: 'l1', version: 2 }) });
  const d = db({ lamport: 2 });
  const r = await syncNow(d);
  assert.equal(r.error, null);
  assert.equal(r.sent, 1);
  assert.equal(r.merge.added, 1);
  assert.equal(d.items[0].text, '远端新记忆');
  assert.equal(d.lamport, 3);
  mode = '404';
  enqueueOp({ type: 'upsert', item: item({ id: 'l2', version: 4 }) });
  const before = JSON.stringify(d);
  const r2 = await syncNow(d);
  assert.equal(r2.error.detail, 'endpoint-not-implemented');
  assert.equal(r2.remaining, 1);
  assert.equal(JSON.stringify(d), before);
});

// ---------- M9 connection 门控 ----------
test('M9: offline/unpaired 时 flush 留队不发请求，connected 后自动续发', async () => {
  let calls = 0;
  let state = 'offline';
  const connection = {
    getState: () => state,
    configured: true,
    base: 'https://host.example',
    getAuthHeaders: () => ({ Authorization: 'Bearer m9tok' }),
  };
  const fetchImpl = async (url, opts) => {
    calls += 1;
    assert.equal(opts.headers.Authorization, 'Bearer m9tok'); // 鉴权头取 M9
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id) });
  };
  await setup({ fetchImpl, connection });
  assert.equal(sync.configured, true); // 配置状态归 M9
  assert.equal(sync.connectionState, 'offline');
  assert.equal(syncState.connection_owner, 'm9-connect');
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  const r1 = await flushSync();
  assert.equal(r1.error.code, ERR.SYNC_OFFLINE);
  assert.equal(r1.error.detail, 'connection-offline');
  assert.equal(r1.remaining, 1);
  assert.equal(calls, 0);
  state = 'unpaired';
  const r2 = await flushSync();
  assert.equal(r2.error.detail, 'connection-unpaired');
  assert.equal(calls, 0);
  state = 'connected';
  const r3 = await flushSync();
  assert.equal(r3.sent, 1);
  assert.equal(calls, 1);
});

test('M9: auth-failed 停队不落自有标记，M9 恢复后自动续发；401 上报 onAuthFailure', async () => {
  let calls = 0;
  let state = 'auth-failed';
  let authFailures = 0;
  let httpStatus = 200;
  const connection = {
    getState: () => state, configured: true, base: 'https://host.example',
    token: 'm9tok', onAuthFailure: () => { authFailures += 1; },
  };
  const fetchImpl = async (url, opts) => {
    calls += 1;
    if (httpStatus === 401) return resp(401, {});
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id) });
  };
  await setup({ fetchImpl, connection });
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  const r1 = await flushSync();
  assert.equal(r1.error.code, ERR.SYNC_AUTH);
  assert.equal(r1.error.detail, 'connection-auth-failed');
  assert.equal(calls, 0);
  assert.equal(syncState.auth_blocked, false); // 不落自有停队，恢复归 M9
  state = 'connected'; // M9 重新配对完成，无需 sync.save
  const r2 = await flushSync();
  assert.equal(r2.sent, 1);
  // 连接中途 401：上报 M9，不自停队
  httpStatus = 401;
  enqueueOp({ type: 'upsert', item: item({ id: 'x2', version: 2 }) });
  const r3 = await flushSync();
  assert.equal(r3.error.code, ERR.SYNC_AUTH);
  assert.equal(authFailures, 1);
  assert.equal(syncState.auth_blocked, false);
  httpStatus = 200;
  const r4 = await flushSync({ force: true });
  assert.equal(r4.sent, 1);
});

test('M9: 未知状态词不误停同步；无 M9 时独立模式明说', async () => {
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id) });
  };
  await setup({
    fetchImpl,
    connection: { getState: () => 'degraded', configured: true, base: 'https://host.example' },
  });
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  assert.equal((await flushSync()).sent, 1);
  await setup();
  assert.equal(syncState.connection_owner, 'sync-standalone');
  assert.equal(sync.connectionState, 'standalone');
});

test('并发 flush 合并为一轮，不重复发送', async () => {
  let calls = 0;
  const fetchImpl = async (url, opts) => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 20));
    const body = JSON.parse(opts.body);
    return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id) });
  };
  await setup({ fetchImpl });
  await sync.save({ base: 'https://host.example', token: 't' });
  enqueueOp({ type: 'upsert', item: item({ version: 1 }) });
  const [r1, r2] = await Promise.all([flushSync(), flushSync()]);
  assert.equal(calls, 1);
  assert.equal(r1.sent, 1);
  assert.equal(r2.sent, 1);
  assert.equal(sync.queueLength, 0);
});

test('远端伪造影子 id 被拒；队列满显式抛错不静默丢', async () => {
  await setup();
  const d = db();
  const r = mergeRemote(d, { items: [item({ id: 'm1#sync-conflict-host-9', version: 9 })] }, clock);
  assert.equal(r.skipped, 1);
  assert.equal(d.items.length, 0);
  const batch = Array.from({ length: 2000 }, (_, i) => (
    { type: 'upsert', item: item({ id: `q${i}`, version: 1 }) }
  ));
  assert.equal(enqueueOps(batch).queued, 2000);
  assert.equal(sync.queueLength, 2000);
  assert.throws(
    () => enqueueOp({ type: 'upsert', item: item({ id: 'overflow', version: 1 }) }),
    (e) => e.code === ERR.SYNC_CONFLICT && e.detail === 'queue-full',
  );
  // 同 id 合并入队在满队列时仍可（不新增条目）
  const c = enqueueOp({ type: 'upsert', item: item({ id: 'q0', version: 2, text: '更新' }) });
  assert.equal(c.queued, true);
  assert.equal(sync.queueLength, 2000);
});

test('enqueueOps 整批原子: 一条不合法整批拒绝队列不动', async () => {
  await setup();
  assert.throws(() => enqueueOps([
    { type: 'upsert', item: item({ id: 'ok1', version: 1 }) },
    { type: 'upsert', item: { id: 'bad' } },
  ]), (e) => e.code === ERR.SYNC_CONFLICT);
  assert.equal(sync.queueLength, 0);
});

test('hash 口径与 M1 storage 交叉一致（契约 §2 cyrb53(text+id)）', async () => {
  const { itemHash: m1Hash } = await import('../src/modules/storage.js');
  for (const [text, id] of [['用户喜欢喝茶', 'm1'], ['', 'x'], ['长'.repeat(500), 'mxyz']]) {
    assert.equal(itemHash(text, id), m1Hash(text, id));
  }
});

test('对抗(B线): 私密模式 flush 留队不发请求，关掉后同闸放行', async () => {
  let fetchCount = 0;
  let priv = true;
  await configureSync({
    storage: fakeStore(), secureStore: null,
    fetchImpl: async (url, init) => {
      fetchCount++;
      const ops = JSON.parse(init.body).ops;
      return resp(200, { accepted_op_ids: ops.map((o) => o.op_id) });
    },
    connection: {
      getState: () => 'connected', configured: true,
      getBase: () => 'https://host.example.com',
      get privateMode() { return priv; },
    },
    now: () => clock, random: () => 0,
  });
  enqueueOp({ type: 'upsert', item: item({ id: 'pm1', version: 1 }) });
  const r1 = await flushSync();
  assert.equal(fetchCount, 0, '私密模式零同步出站');
  assert.equal(r1.sent, 0);
  assert.equal(r1.error.detail, 'private-mode-paused');
  assert.equal(sync.queueLength, 1, '队列留存不丢');
  priv = false;
  const r2 = await flushSync({ force: true });
  assert.equal(fetchCount, 1);
  assert.equal(r2.sent, 1);
});

// ---------- R2 修复线A 对抗 ----------
test('对抗 R2 P0-3: remote undo-restore 降 candidate 不删墓碑不复活', async () => {
  await setup();
  const clean = sanitizeRemoteItem(item({
    source: 'undo-restore', status: 'active', confidence: 0.95, verified: true,
  }), clock);
  assert.equal(clean.status, 'candidate');
  assert.equal(clean.verified, false);
  assert.ok(clean.confidence <= 0.6);
  const d = db({ tombstones: [{ id: 'm1', hash: 'h', at: 1000, version: 6, origin: 'phone' }], lamport: 6 });
  const r = mergeRemote(d, {
    items: [item({ source: 'undo-restore', status: 'active', confidence: 0.95, verified: true, version: 99 })],
  }, clock);
  assert.equal(r.added, 0);
  assert.equal(r.skipped, 1);
  assert.equal(d.items.length, 0); // 不复活
  assert.equal(d.tombstones.length, 1); // 不删墓碑
  assert.ok(d.audit.some((a) => a.op === 'sync-undo-restore-blocked'));
  // 中文别名同样降级
  const alias = sanitizeRemoteItem(item({ source: '撤销恢复', status: 'active', verified: true }), clock);
  assert.equal(alias.status, 'candidate');
  assert.equal(alias.verified, false);
});

test('对抗 R2: sanitizeRemoteItem 无免钳制开关（传 local:true 仍按远端钳）', async () => {
  await setup();
  const r = sanitizeRemoteItem(item({
    source: 'dream', status: 'active', confidence: 0.9, verified: true, evidence: 3,
    evidence_sources: ['dream', 'manual', 'chat-rule'],
  }), clock, { local: true });
  assert.equal(r.status, 'candidate');
  assert.equal(r.verified, false);
  assert.equal(r.evidence, 1);
  assert.deepEqual(r.evidence_sources, ['dream']);
  assert.deepEqual(r.evidence_ledger, [{ source: 'dream', day: r.evidence_ledger[0].day, via: 'sync', thash: r.evidence_ledger[0].thash }]);
  assert.ok(r.evidence_ledger[0].thash, '记账绑文本 thash');
});

test('对抗 R2: Lamport 棘轮到绝对上限为止，tick 饱和不回绕', async () => {
  await setup();
  const d = db({ lamport: LAMPORT_ABSOLUTE_MAX - 5 });
  observeLamport(d, LAMPORT_ABSOLUTE_MAX + LAMPORT_MAX_SKEW); // 超绝对上限不采信
  assert.equal(d.lamport, LAMPORT_ABSOLUTE_MAX - 5);
  const r = mergeRemote(d, {
    items: [item({ id: 'ratchet', version: LAMPORT_ABSOLUTE_MAX + 1 })],
  }, clock);
  assert.equal(r.added, 0);
  assert.equal(r.skipped, 1);
  for (let i = 0; i < 10; i++) tickLamport(d);
  assert.equal(d.lamport, LAMPORT_ABSOLUTE_MAX); // 饱和
  // 贴窗棘轮多轮推进也被绝对上限截停
  const d2 = db({ lamport: 0 });
  for (let round = 0; round < 200; round++) {
    mergeRemote(d2, { items: [item({ id: `r${round}`, version: d2.lamport + LAMPORT_MAX_SKEW })] }, clock);
    assert.ok(d2.lamport <= LAMPORT_ABSOLUTE_MAX);
  }
  assert.equal(d2.lamport, LAMPORT_ABSOLUTE_MAX);
});

test('对抗 R2: 水合期 enqueue 缓冲重放不丢，flush 等水合', async () => {
  const m = new Map();
  // 预置持久化队列一条 op
  const seeded = {
    schema: 1, attempts: 0, next_retry_at: 0, auth_blocked: false,
    ops: [{ op_id: 'phone:old:1:upsert', type: 'upsert', item: item({ id: 'old', version: 1 }), version: 1, at: 1 }],
  };
  m.set('sa_sync_queue_v1', JSON.stringify(seeded));
  const slowStore = {
    backend: 'memory-test',
    get: (k) => new Promise((res) => setTimeout(() => res(m.has(k) ? m.get(k) : null), 30)),
    set: (k, v) => { m.set(k, String(v)); },
    remove: (k) => { m.delete(k); },
  };
  let fetchCount = 0;
  const ready = configureSync({
    storage: slowStore, secureStore: null,
    fetchImpl: async () => { fetchCount++; return resp(200, { accepted_op_ids: [] }); },
    now: () => clock, random: () => 0,
  });
  // 水合完成前入队 + flush：入队缓冲、flush 等水合后才发
  const enq = enqueueOp({ type: 'upsert', item: item({ id: 'new', version: 2 }) });
  assert.equal(enq.buffered, true);
  assert.equal(sync.queueLength, 1); // 缓冲可见（持久化旧 op 尚未读回）
  sync.save({ base: 'https://host.example.com' }); // 水合前 save 串行化
  const flushed = flushSync({ force: true });
  await ready;
  assert.equal(sync.queueLength, 2); // 旧 op + 缓冲 op 都在，不互相覆盖
  const persisted = JSON.parse(m.get('sa_sync_queue_v1'));
  assert.deepEqual(persisted.ops.map((o) => o.item.id).sort(), ['new', 'old']);
  const fr = await flushed;
  assert.equal(fetchCount, 1);
  assert.equal(fr.remaining, 2); // accepted 空，整队留存
  await setup(); // 复位
});

test('对抗 R2: 私密闸读失败 fail-closed 拒绝出站明说', async () => {
  let fetchCount = 0;
  await configureSync({
    storage: fakeStore(), secureStore: null,
    fetchImpl: async () => { fetchCount++; return resp(200, { accepted_op_ids: [] }); },
    isPrivateMode: () => { throw new Error('cfg corrupt'); },
    now: () => clock, random: () => 0,
  });
  await sync.save({ base: 'https://host.example.com' });
  enqueueOp({ type: 'upsert', item: item({ id: 'p1', version: 1 }) });
  const r = await flushSync({ force: true });
  assert.equal(fetchCount, 0); // 绝不默认放行
  assert.equal(r.sent, 0);
  assert.equal(r.error.detail, 'private-mode-unknown');
  assert.equal(sync.queueLength, 1);
  await setup();
});

// ---------- R3 线H 对抗（ledger 绑文本 / valid_until / 墓碑 / 水合竞态） ----------
import { admit, correct, govern, memoryTextHash } from '../src/modules/governance.js';

test('对抗 R3 P0 探针剧本: dream candidate 经 correct 得 manual 记账→远端同 id 换文→govern 不得转正', async () => {
  await setup();
  const DAY = 86400e3;
  const t0 = new Date(2026, 11, 21, 12).getTime();
  const d = db({ lamport: 0 });
  const a = admit(d, { text: '用户偏好清晨锻炼', source: 'dream', confidence: 0.6 }, t0).item;
  assert.equal(a.status, 'candidate');
  const b = admit(d, { text: '我喜欢喝冰美式', source: 'manual' }, t0).item;
  // manual 条 correct 成与 A 同文：A 得 manual/correct 记账且中间态收口转 active
  assert.equal(correct(d, b.id, '用户偏好清晨锻炼', t0 + DAY), true);
  assert.equal(a.status, 'active'); // 不是 candidate+verified+conf0.95 不一致态
  assert.equal(a.verified, true);
  assert.equal(a.confidence, 0.95);
  assert.ok(a.evidence_ledger.some((e) => e.source === 'manual' && e.via === 'correct'
    && e.thash === memoryTextHash(a.text)));
  // 远端 dream 同 id 高 version 换成完全不同文本胜出：不得继承 ledger/evidence_days
  const r = mergeRemote(d, {
    items: [item({
      id: a.id, text: '用户讨厌一切运动只想躺平', source: 'dream', status: 'active',
      confidence: 0.6, verified: true, version: a.version + 5,
      created: t0, updated: t0 + 2 * DAY,
    })],
  }, t0 + 2 * DAY);
  // A 已 active，远端 dream candidate 换文不覆盖 active：影子 candidate
  // 进面板，记账 via=sync 重种子，govern 不得借 A 的 manual 背书转正。
  assert.equal(r.updated, 0);
  assert.equal(r.conflicts, 1);
  const merged = d.items.find((i) => i.id === a.id);
  assert.equal(merged.text, '用户偏好清晨锻炼');
  assert.equal(merged.status, 'active');
  const shadow = d.items.find((i) => i.id.includes('#sync-conflict-'));
  assert.ok(shadow);
  assert.equal(shadow.status, 'candidate');
  assert.deepEqual(shadow.evidence_ledger.map((e) => `${e.source}/${e.via}`), ['sync/sync']);
  const g = govern(d, t0 + 4 * DAY);
  assert.equal(g.promoted, 0);
  assert.equal(shadow.status, 'candidate');
  // 变体：本地 candidate 带 manual merge 背书（转正资格齐全），远端同 id
  // 换文胜出替换 → ledger/evidence_days 重种子，govern 不得转正。
  const d2 = db({ lamport: 5, items: [item({
    id: 'mx', text: '用户偏好清晨锻炼', source: 'dream', status: 'candidate',
    confidence: 0.6, verified: false, version: 5, created: t0, updated: t0,
    evidence_ledger: [
      { source: 'dream', day: '2026-12-20', via: 'admit', thash: memoryTextHash('用户偏好清晨锻炼') },
      { source: 'manual', day: '2026-12-21', via: 'merge', thash: memoryTextHash('用户偏好清晨锻炼') },
    ],
    evidence_days: ['2026-12-20', '2026-12-21'],
  })] });
  const r2 = mergeRemote(d2, {
    items: [item({
      id: 'mx', text: '用户讨厌一切运动只想躺平', source: 'dream', status: 'candidate',
      confidence: 0.6, verified: false, version: 9, created: t0, updated: t0 + 2 * DAY,
    })],
  }, t0 + 2 * DAY);
  assert.equal(r2.updated, 1);
  const m2 = d2.items.find((i) => i.id === 'mx');
  assert.deepEqual(m2.evidence_ledger.map((e) => `${e.source}/${e.via}`), ['dream/sync']);
  assert.equal(m2.evidence_days.length, 1);
  assert.equal(govern(d2, t0 + 4 * DAY).promoted, 0);
  assert.equal(m2.status, 'candidate');
});

test('对抗 R3 P0: sync 胜出同文保留本地记账，换文重种子', async () => {
  await setup();
  const local = item({
    version: 5, text: '用户喜欢喝茶', source: 'dream', status: 'candidate', confidence: 0.6,
    evidence_ledger: [
      { source: 'dream', day: '2023-11-13', via: 'admit', thash: memoryTextHash('用户喜欢喝茶') },
      { source: 'manual', day: '2023-11-14', via: 'merge', thash: memoryTextHash('用户喜欢喝茶') },
    ],
    evidence_days: ['2023-11-13', '2023-11-14'],
  });
  const d1 = db({ items: [structuredClone(local)], lamport: 5 });
  mergeRemote(d1, { items: [item({ version: 7, text: '用户喜欢喝茶', source: 'dream', status: 'candidate', confidence: 0.6 })] }, clock);
  assert.equal(d1.items[0].evidence_ledger.length, 2); // 同文保留
  assert.equal(d1.items[0].evidence_days.length, 2);
  const d2 = db({ items: [structuredClone(local)], lamport: 5 });
  mergeRemote(d2, { items: [item({ version: 7, text: '用户改喝咖啡了', source: 'dream', status: 'candidate', confidence: 0.6 })] }, clock);
  assert.deepEqual(d2.items[0].evidence_ledger.map((e) => e.via), ['sync']); // 换文作废重种子
  assert.equal(d2.items[0].evidence_days.length, 1);
});

test('对抗 R3 P1: valid_until 入境钳制（state 钳 created+7d/已过期即 expired/非法不洗永生）', async () => {
  await setup();
  const DAY = 86400e3;
  const state = sanitizeRemoteItem(item({
    text: '当前模型是 v9.9 正在运行', source: 'dream', status: 'candidate',
    created: clock - DAY, valid_until: clock + 365 * DAY,
  }), clock);
  assert.ok(state.flags.includes('state-fragment'));
  assert.equal(state.valid_until, clock - DAY + 7 * DAY); // 钳 created+7d
  const stateNoVu = sanitizeRemoteItem(item({
    text: '当前模型是 v9.9 正在运行', source: 'dream', status: 'candidate',
    created: clock - DAY, valid_until: null,
  }), clock);
  assert.equal(stateNoVu.valid_until, clock - DAY + 7 * DAY);
  const expiredManual = sanitizeRemoteItem(item({ valid_until: clock - 1 }), clock);
  assert.equal(expiredManual.status, 'expired'); // 已过期入境即 expired
  for (const bad of [0, -5, 'tomorrow', NaN]) {
    const r = sanitizeRemoteItem(item({ valid_until: bad }), clock);
    assert.equal(r.status, 'expired', String(bad));
    assert.equal(r.valid_until, 0, String(bad)); // 不洗成 null 永生
  }
});

test('对抗 R3 P1: manual/chat-rule 撞墓碑同文高 version 不复活，异文新建放行', async () => {
  await setup();
  const tomb = { id: 'm1', hash: 'h', thash: memoryTextHash('用户喜欢喝茶'), at: 1000, version: 6, origin: 'phone' };
  for (const source of ['manual', 'chat-rule']) {
    const d = db({ tombstones: [structuredClone(tomb)], lamport: 6 });
    const r = mergeRemote(d, { items: [item({ source, version: 99, text: '用户喜欢喝茶' })] }, clock);
    assert.equal(r.added, 0, source);
    assert.equal(r.skipped, 1, source);
    assert.equal(d.items.length, 0, source);
    assert.equal(d.tombstones.length, 1, source); // 墓碑保留
  }
  const d2 = db({ tombstones: [structuredClone(tomb)], lamport: 6 });
  const r2 = mergeRemote(d2, { items: [item({ source: 'manual', version: 99, text: '用户改喝咖啡了' })] }, clock);
  assert.equal(r2.added, 1); // version 严格大于且 thash 不同 = 墓碑后新建
  assert.equal(d2.tombstones.length, 0);
});

test('对抗 R3 P2: 二次 configure 水合竞态旧水合不覆盖新状态、缓冲 op 不丢', async () => {
  const mkQueue = (id) => JSON.stringify({
    schema: 1, attempts: 0, next_retry_at: 0, auth_blocked: false,
    ops: [{ op_id: `phone:${id}:1:upsert`, type: 'upsert', item: item({ id, version: 1 }), version: 1, at: 1 }],
  });
  let releaseA;
  const slowA = {
    backend: 'memory-test',
    get: (k) => new Promise((res) => { releaseA = () => res(k === 'sa_sync_queue_v1' ? mkQueue('from-a') : null); }),
    set: () => {}, remove: () => {},
  };
  const storeB = fakeStore();
  storeB.set('sa_sync_queue_v1', mkQueue('from-b'));
  const readyA = configureSync({ storage: slowA, secureStore: null, now: () => clock, random: () => 0 });
  enqueueOp({ type: 'upsert', item: item({ id: 'buffered', version: 2 }) }); // 水合期缓冲
  const readyB = configureSync({ storage: storeB, secureStore: null, now: () => clock, random: () => 0 });
  await readyB;
  releaseA(); // 旧水合晚到，不得覆盖 B 的队列
  await readyA;
  await new Promise((res) => setTimeout(res, 10));
  const persisted = JSON.parse(storeB.get('sa_sync_queue_v1'));
  assert.deepEqual(persisted.ops.map((o) => o.item.id).sort(), ['buffered', 'from-b']);
  assert.equal(sync.queueLength, 2);
  await setup();
});

test('R3 P2: lamportHealth 饱和暴露', () => {
  assert.deepEqual(lamportHealth({ lamport: LAMPORT_ABSOLUTE_MAX }),
    { lamport: LAMPORT_ABSOLUTE_MAX, lamport_max: LAMPORT_ABSOLUTE_MAX, lamport_saturated: true });
  assert.equal(lamportHealth({ lamport: 5 }).lamport_saturated, false);
});

test('R3 P0: flush 在途 clear(dropQueue)——结果丢弃，队列键不写回，remote 不交回', async () => {
  let resolveFetch;
  const fetchImpl = () => new Promise((resolve) => {
    resolveFetch = () => resolve(resp(200, {
      accepted_op_ids: [], remote: { items: [item({ id: 'remote-clear' })], tombstones: [] },
      server_lamport: 9,
    }));
  });
  const st = await setup({ fetchImpl });
  await sync.save({ base: 'http://192.168.1.10:8765', token: 'tok-test' });
  enqueueOp({ type: 'upsert', item: item({ id: 'op-clear', version: 2 }) });
  const flushing = flushSync({ force: true });
  await new Promise((r) => setTimeout(r, 10)); // 请求已发出在途
  await sync.clear({ dropQueue: true });
  const queueAfterClear = st.get('sa_sync_queue_v1');
  resolveFetch();
  const r = await flushing;
  assert.equal(r.discarded, true);
  assert.equal(r.skipped, 'cleared-during-flush');
  assert.equal(r.remote, null, 'remote 不交回合并');
  assert.equal(sync.queueLength, 0);
  assert.equal(st.get('sa_sync_queue_v1'), queueAfterClear,
    'flush 完成未 persistQueue 写回');
  await setup();
});

test('R5 P1 redirect 收口：flush/tasks/recall 出站 init 全 error+omit', async () => {
  const inits = [];
  const fetchImpl = async (url, opts) => {
    inits.push({ url, opts });
    if (url.includes('/api/memories/sync')) {
      const body = JSON.parse(opts.body);
      return resp(200, { accepted_op_ids: body.ops.map((o) => o.op_id),
        remote: null, server_lamport: 9 });
    }
    return resp(200, { tasks: [], results: [] });
  };
  await setup({ fetchImpl });
  await sync.save({ base: 'http://100.64.1.2:8765', token: 'tok' });
  enqueueOp({ type: 'upsert', item: item({ version: 5 }) });
  const r = await flushSync();
  assert.equal(r.error, null);
  await fetchHostTasks();
  await fetchHostRecall('茶');
  assert.equal(inits.length, 3);
  for (const { url, opts } of inits) {
    assert.equal(opts.redirect, 'error', `${url} 必须拒绝重定向`);
    assert.equal(opts.credentials, 'omit', `${url} 不带 cookie 凭据`);
  }
  assert.equal(inits[0].opts.method, 'POST', 'flush 带记忆 body 的 POST 同收口');
});

// ---------- R10-1 对抗：body 逐块帽 + 超时罩 body 全程 ----------
test('R10-1 sync 50MiB 灌入：只拉帽+单块内、cancel、oversize 明说', async () => {
  const stats = { pulled: 0, cancels: 0 };
  const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
  const fetchImpl = async () => ({
    ok: true, status: 200, headers: { get: () => null },
    body: { getReader: () => ({
      read: async () => {
        if (stats.pulled >= 50 * 1024 * 1024) return { done: true };
        stats.pulled += chunk.byteLength;
        return { done: false, value: chunk };
      },
      cancel: async () => { stats.cancels += 1; },
      releaseLock: () => {},
    }) },
  });
  await setup({ fetchImpl });
  await sync.save({ base: 'https://host.example/', token: 'tok123' });
  await assert.rejects(() => fetchHostTasks(),
    (e) => e.detail === 'oversize' && /过大/.test(e.message));
  assert.ok(stats.pulled <= 2 * 1024 * 1024 + 64 * 1024,
    `只许拉帽+单块，实际 ${stats.pulled}`);
  assert.ok(stats.cancels >= 1, '超帽必须 cancel 断流');
});

test('R10-1 sync body 挂死：timeout 罩 body 全程 settle；CL 预检超帽零读', async () => {
  let mode = 'hang';
  const stats = { reads: 0, cancels: 0 };
  const fetchImpl = async () => {
    if (mode === 'cl') {
      return {
        ok: true, status: 200,
        headers: { get: (k) => (k === 'content-length' ? String(50 * 1024 * 1024) : null) },
        body: {
          getReader: () => ({
            read: async () => { stats.reads += 1; return { done: true }; },
            cancel: async () => { stats.cancels += 1; },
            releaseLock: () => {},
          }),
          cancel: async () => { stats.cancels += 1; },
        },
      };
    }
    return {
      ok: true, status: 200, headers: { get: () => null },
      body: { getReader: () => ({
        read: () => new Promise(() => {}), // body 永挂、不理 abort
        cancel: async () => { stats.cancels += 1; },
        releaseLock: () => {},
      }) },
    };
  };
  await setup({ fetchImpl });
  await sync.save({ base: 'https://host.example/', token: 'tok123' });
  const t0 = Date.now();
  await assert.rejects(() => fetchHostTasks({ timeoutMs: 120 }),
    (e) => e.code === ERR.SYNC_OFFLINE && e.detail === 'timeout');
  assert.ok(Date.now() - t0 < 2000, 'sync body 挂死必须在超时附近 settle');
  mode = 'cl';
  await assert.rejects(() => fetchHostTasks(),
    (e) => e.detail === 'oversize');
  assert.equal(stats.reads, 0, 'content-length 预检超帽零读 body');
  assert.ok(stats.cancels >= 1, '预检超帽主动断流');
});
