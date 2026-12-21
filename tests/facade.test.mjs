// 集成收口验收：门面组装（M1-M10）+ 冲突裁决（errors 并码 / sync thash 与
// 已转正态 / hash 口径）。node --test tests/facade.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memory, extractByRules, embedState } from '../src/memory.js';
import { llm, chatStream, extractByLLM } from '../src/llm.js';
import { sync, connect, fetchHostTasks } from '../src/api.js';
import { warmupEmbed } from '../src/embed.js';
import { secretary, secretaryReady } from '../src/secretary.js';
import { ERR } from '../src/modules/errors.js';
import { CONNECT_ERR } from '../src/modules/connect.js';
import { SECRETARY_ERR } from '../src/modules/secretary.js';
import { mergeRemote, enqueueOp, syncState } from '../src/modules/sync.js';
import { migrateV1, itemHash as storageHash } from '../src/modules/storage.js';
import { admit, itemHash as govHash } from '../src/modules/governance.js';
import { itemHash as syncHash } from '../src/modules/sync.js';

test('errors 并码：connect/secretary/extraction 进冻结枚举且模块别名同值', () => {
  assert.equal(ERR.CONNECT_NOT_CONFIGURED, 'connect/not-configured');
  assert.equal(ERR.CONNECT_FINGERPRINT_MISMATCH, CONNECT_ERR.FINGERPRINT_MISMATCH);
  assert.equal(ERR.SECRETARY_STORE_CORRUPT, SECRETARY_ERR.STORE_CORRUPT);
  assert.equal(ERR.EXTRACTION_FAILED, 'extraction/failed');
  assert.equal(ERR.CONNECT_BAD_TRANSITION, 'connect/bad-transition'); // R2 并入冻结表
  assert.equal(ERR.CONNECT_BAD_TRANSITION, CONNECT_ERR.BAD_TRANSITION);
  assert.equal(Object.keys(ERR).filter(k => k.startsWith('CONNECT_')).length, 16);
  assert.equal(ERR.SECRETARY_NOT_LOADED, 'secretary/not-loaded'); // R3 P2 并入冻结表
  assert.equal(ERR.SECRETARY_NOT_LOADED, SECRETARY_ERR.NOT_LOADED);
  assert.equal(Object.keys(ERR).filter(k => k.startsWith('SECRETARY_')).length, 13);
});

test('hash 口径三方一致 cyrb53(text+id)', () => {
  const h = storageHash('用户喜欢喝冰美式', 'm123');
  assert.equal(h, govHash('用户喜欢喝冰美式', 'm123'));
  assert.equal(h, syncHash('用户喜欢喝冰美式', 'm123'));
  assert.match(h, /^[0-9a-f]{14}$/);
});

const item = (over = {}) => ({
  id: 'x1', text: '用户喜欢喝茶', kind: 'preference', source: 'llm-extract',
  status: 'active', confidence: 0.85, verified: true, cluster: null,
  created: 1000, updated: 2000, valid_from: 1000, valid_until: null,
  supersedes: null, superseded_by: null, conflict_with: [],
  evidence: 1, evidence_days: ['2026-12-20'], hits: 0, last_recalled: null,
  vec: null, flags: [], history: [], version: 5, origin: 'host', hash: 'x', ...over,
});
const emptyDb = () => ({
  schema: 2, device_id: 'phone', lamport: 0,
  items: [], tombstones: [], edges: [], audit: [], meta: {},
});

test('对抗 E1: remote llm 自报 verified/conf0.85 转正形状不豁免，一律 candidate', () => {
  const d = emptyDb();
  mergeRemote(d, { items: [item()] }, 1_700_000_000_000); // llm-extract active verified conf0.85
  assert.equal(d.items[0].status, 'candidate');
  assert.equal(d.items[0].verified, false);
  assert.ok(d.items[0].confidence <= 0.6);
  assert.equal(d.items[0].evidence, 1);
});

test('对抗 E1: remote llm 自报 evidence>=3/多佐证日/conf0.7 不豁免', () => {
  const d = emptyDb();
  mergeRemote(d, {
    items: [item({
      verified: false, confidence: 0.7, evidence: 3,
      evidence_days: ['2026-12-19', '2026-12-20'],
      evidence_sources: ['dream', 'llm-extract', 'import'],
    })],
  }, 1_700_000_000_000);
  assert.equal(d.items[0].status, 'candidate');
  assert.ok(d.items[0].confidence <= 0.6);
  assert.equal(d.items[0].evidence, 1);
  assert.equal(d.items[0].evidence_days.length, 1);
  assert.deepEqual(d.items[0].evidence_sources, ['llm-extract']);
});

test('sync 跨设备保真只靠 source：manual active/conf 保留，verified 不随入境', () => {
  const d = emptyDb();
  mergeRemote(d, {
    items: [item({ source: 'manual', confidence: 0.95, verified: true })],
  }, 1_700_000_000_000);
  assert.equal(d.items[0].status, 'active');
  // R2 口径：verified 是本机记账背书，远端自报不随入境（status/conf 保真不变）
  assert.equal(d.items[0].verified, false);
  assert.equal(d.items[0].confidence, 0.95);
});

test('sync 放大器防线不变：dream conf1.0 伪 verified 仍打回 candidate', () => {
  const d = emptyDb();
  mergeRemote(d, {
    items: [item({ source: 'dream', confidence: 1.0, verified: true })],
  }, 1_700_000_000_000);
  assert.equal(d.items[0].status, 'candidate');
  assert.ok(d.items[0].confidence <= 0.6);
  assert.equal(d.items[0].verified, false);
});

test('sync 墓碑 thash 跨设备保留（merge + 入队）', () => {
  const d = emptyDb();
  const thash = '0123456789abcd';
  mergeRemote(d, {
    tombstones: [{ id: 'gone1', hash: 'h', thash, at: 1000, version: 3, origin: 'host' }],
  }, 1_700_000_000_000);
  assert.equal(d.tombstones[0].thash, thash);
  assert.equal(d.tombstones[0].text, undefined);
  const r = enqueueOp({
    type: 'forget',
    tombstone: { id: 'gone2', hash: 'h', thash, at: 1000, version: 4, origin: 'phone' },
  });
  assert.equal(r.queued, true);
});

test('v1 迁移墓碑算 thash 且治理拒绝换 id 再蒸馏', () => {
  const raw = JSON.stringify({
    items: [],
    tombstones: [{ id: 'old1', text: '用户讨厌香菜', at: 1000 }],
  });
  const d = migrateV1(raw, { deviceId: 'phone', now: 1_700_000_000_000 });
  assert.match(d.tombstones[0].thash, /^[0-9a-f]{14}$/);
  assert.equal(d.tombstones[0].text, undefined);
  const r = admit(d, { text: '用户讨厌香菜！', source: 'llm-extract' }, 1_700_000_100_000);
  assert.equal(r.action, 'rejected');
  assert.equal(r.reason, 'tombstoned-text');
});

test('门面冻结签名齐全', () => {
  for (const k of ['add', 'list', 'recall', 'forget', 'correct', 'approve', 'stats']) {
    assert.equal(typeof memory[k], 'function', `memory.${k}`);
  }
  assert.equal(typeof extractByRules, 'function');
  assert.equal(typeof embedState.ready, 'boolean');
  assert.equal(typeof warmupEmbed, 'function');
  assert.equal(typeof chatStream, 'function');
  assert.equal(typeof extractByLLM, 'function');
  assert.equal(typeof llm.save, 'function');
  assert.equal(typeof sync.save, 'function');
  assert.equal(typeof fetchHostTasks, 'function');
  assert.equal(connect.state, 'unpaired'); // 未配置诚实独立模式
  assert.equal(syncState.connection_owner, 'm9-connect'); // sync 已注入 M9
});

test('门面全链：记住→面板列表→召回→候选转正→忘掉墓碑 thash', async () => {
  await memory.ready;
  const it = await memory.add('记住我喜欢喝冰美式', { source: '聊天' });
  assert.equal(it.status, 'active');
  assert.equal(it.source, 'chat-rule');
  assert.ok(memory.list('active').some(i => i.id === it.id));
  const hits = await memory.recall('我喜欢喝什么', 5);
  assert.ok(hits.some(h => h.id === it.id && h.score > 0.08), JSON.stringify(hits));
  const cand = await memory.add('用户周末喜欢去爬山', { source: '自动抽取', status: 'candidate' });
  assert.equal(cand.status, 'candidate');
  assert.equal(memory.approve(cand.id), true);
  assert.equal(memory.list('active').find(i => i.id === cand.id)?.verified, true);
  const st = memory.stats();
  for (const k of ['active', 'candidate', 'tombstones', 'bytes']) assert.equal(typeof st[k], 'number', k);
  // R3 P2：门面 stats 透传 Lamport 健康（饱和显式明说，不静默降级）
  assert.equal(typeof st.lamport, 'number');
  assert.equal(st.lamport_max, 100_000_000);
  assert.equal(st.lamport_saturated, st.lamport >= st.lamport_max);
  assert.equal(memory.forget(it.id), true);
  const tomb = memory._db().tombstones.find(t => t.id === it.id);
  assert.match(tomb.thash, /^[0-9a-f]{14}$/);
  assert.equal(tomb.text, undefined);
  assert.ok(sync.queueLength >= 1, '变更已入同步队列');
});

test('私密模式接线：暂停时 add/correct/approve 不写，forget 照常', async () => {
  await llm.setPrivateMode(true);
  try {
    assert.equal(memory.writePaused, true);
    assert.equal(memory.stats().write_paused, true);
    assert.equal(await memory.add('私密模式下不该存的事实', { source: '手动' }), null);
    assert.ok(!memory.list('active').some(i => i.text.includes('不该存')));
    const target = memory.list('active')[0];
    if (target) assert.equal(await memory.correct(target.id, '改掉'), false);
  } finally {
    await llm.setPrivateMode(false);
  }
  assert.equal(memory.writePaused, false);
  const it = await memory.add('私密模式关闭后可以存', { source: '手动' });
  assert.ok(it);
  assert.equal(memory.forget(it.id), true);
});

test('secretary 门面：kv 走 M1 后端 + memorySink 入记忆', async () => {
  await secretaryReady;
  const st = secretary.stats();
  assert.equal(st.memorySink, true);
  assert.equal(st.storageBackend, memory.storageBackend);
  const att = await secretary.capturePhoto({
    uri: 'file:///tmp/x.jpg', mime: 'image/jpeg', note: '拍照记事：包裹在前台',
  });
  assert.equal(att.memoryLinked, true);
  assert.ok(memory.list('active').some(i => i.text.includes('包裹在前台')));
  const cap = secretary.captureText({ text: '明天下午3点提醒我交材料', source: 'manual' });
  assert.ok(cap.capture.id);
});

test('组装 P0-5: approve 冲突对手 superseded 一并入队；superseded-absorbed 不当 upsert', async () => {
  await memory.ready;
  const old = await memory.add('我住在上海安亭', { source: '手动' });
  const cand = await memory.add('我住在北京朝阳', { source: '自动抽取' });
  assert.equal(cand.status, 'candidate');
  assert.ok(cand.conflict_with.includes(old.id), JSON.stringify(cand));
  await sync.clear({ dropQueue: true });
  assert.equal(sync.queueLength, 0);
  assert.equal(memory.approve(cand.id), true);
  assert.equal(memory._db().items.find(i => i.id === old.id).status, 'superseded');
  assert.equal(sync.queueLength, 2, '转正条 + superseded 对手都入队');
  // 被取代旧值被 dream 再蒸馏：吸收丢弃，无版本变化，不入队不当 upsert
  await sync.clear({ dropQueue: true });
  const again = await memory.add('用户住在上海安亭', { source: '自动抽取' });
  assert.equal(again.status, 'superseded');
  assert.equal(sync.queueLength, 0);
});

test('组装 P0-5: governNow 变更入队；syncNow 未连接停队留存、私密模式暂停出站', async () => {
  await memory.ready;
  const cand = await memory.add('用户周末喜欢去露营', { source: '自动抽取' });
  const item = memory._db().items.find(i => i.id === cand.id);
  item.valid_until = Date.now() - 1000; // 构造到期，govern 应转 expired 并入队
  await sync.clear({ dropQueue: true });
  const report = memory.governNow();
  assert.ok(report.expired >= 1);
  assert.equal(item.status, 'expired');
  assert.ok(sync.queueLength >= 1, 'govern 变更已入队');
  // 未配对连接：syncNow 不假成功，队列留存，stats 明说
  const r = await memory.syncNow();
  assert.ok(r.error, '未连接应明说 error');
  assert.equal(r.remaining, sync.queueLength);
  assert.ok(r.remaining >= 1);
  assert.ok(memory.stats().sync_last.error);
  assert.equal(memory.stats().sync_queue, sync.queueLength);
  // 私密模式：暂停出站，不 flush
  await llm.setPrivateMode(true);
  try {
    const paused = await memory.syncNow();
    assert.equal(paused.skipped, 'private-mode');
    assert.equal(paused.sent, 0);
  } finally {
    await llm.setPrivateMode(false);
  }
});

test('R2 P1 门面 TOCTOU: add/correct 嵌入期间开私密模式不写', async () => {
  await memory.ready;
  const target = await memory.add('TOCTOU 目标事实', { source: '手动' });
  assert.ok(target);
  // correct 嵌入 await 期间同步开私密：复检应拦下，原文不变
  const correcting = memory.correct(target.id, 'TOCTOU 改后事实');
  const privating = llm.setPrivateMode(true);
  assert.equal(await correcting, false, '私密开启后 correct 不写');
  await privating;
  assert.ok(memory.list('active').some(i => i.id === target.id && i.text.includes('目标事实')));
  // add 同理
  await llm.setPrivateMode(false);
  const adding = memory.add('TOCTOU 私密期间事实', { source: '手动' });
  const privating2 = llm.setPrivateMode(true);
  assert.equal(await adding, null, '私密开启后 add 不写');
  await privating2;
  await llm.setPrivateMode(false);
  assert.ok(!memory.list('active').some(i => i.text.includes('私密期间')));
  assert.equal(memory.forget(target.id), true);
});

test('R2 P0-1 门面失效: _invalidateAfterClear 后 stats/flush 不写回，清后可重建', async () => {
  await memory.ready;
  const it = await memory.add('清痕前门面事实', { source: '手动' });
  assert.ok(it);
  await memory._invalidateAfterClear();
  assert.equal(memory.stats().active, 0);
  assert.equal(memory.stats().cleared, true);
  assert.deepEqual(memory.list('active'), []);
  await memory.flush();
  assert.equal(memory.stats().active, 0, 'flush 未写回');
  assert.deepEqual(memory.recall ? await memory.recall('清痕前') : [], []);
  // 首次真实写入解除清后态，新库不含旧事实
  const fresh = await memory.add('清痕后新事实', { source: '手动' });
  assert.ok(fresh);
  assert.ok(!memory.list('active').some(i => i.text.includes('清痕前门面')));
  assert.equal(memory.forget(fresh.id), true);
});

test('R3 P0 清痕在途竞态: add/recall/correct/syncNow 清前发起清后完成一律丢弃', async () => {
  await memory.ready;
  const seed = await memory.add('R3清前种子事实', { source: '手动' });
  assert.ok(seed);
  // add 在途（嵌入 await）时清痕：不得解除 cleared 写回清前文本
  const adding = memory.add('R3清前在途事实', { source: '手动' });
  await memory._invalidateAfterClear();
  assert.equal(await adding, null, '清前在途 add 丢弃');
  assert.equal(memory.stats().cleared, true, 'cleared 未被在途 add 解除');
  assert.deepEqual(memory.list('active'), []);
  assert.equal(memory.stats().clear_discard_last.op, 'add');
  // 清后新发起写入照常解除 cleared
  const fresh = await memory.add('R3清后新事实', { source: '手动' });
  assert.ok(fresh, '清后新 add 放行');
  assert.equal(memory.stats().cleared, false);
  // recall 在途清痕：不返回已清文本
  const recalling = memory.recall('R3清后新事实');
  await memory._invalidateAfterClear();
  assert.deepEqual(await recalling, [], '清前在途 recall 不返回已清文本');
  assert.equal(memory.stats().clear_discard_last.op, 'recall');
  // correct 在途清痕：丢弃
  const seed2 = await memory.add('R3待纠正事实', { source: '手动' });
  assert.ok(seed2);
  const correcting = memory.correct(seed2.id, 'R3纠正后事实');
  await memory._invalidateAfterClear();
  assert.equal(await correcting, false, '清前在途 correct 丢弃');
  assert.deepEqual(memory.list('active'), []);
  // syncNow 在途清痕：不落盘旧 store、明说 discarded
  const seed3 = await memory.add('R3同步种子事实', { source: '手动' });
  assert.ok(seed3);
  const syncing = memory.syncNow();
  await memory._invalidateAfterClear();
  const r = await syncing;
  assert.equal(r.discarded, true);
  assert.equal(r.skipped, 'cleared-during-sync');
  assert.deepEqual(memory.list('active'), [], 'syncNow 未把旧库写回');
});


test('自动记住门面：默认直达 active、关开关回候选、私密不存', async () => {
  await llm.setMemoryAutoRemember(true);
  assert.equal(llm.memoryAutoRemember, true);
  const a = await memory.add('用户家里养了一只橘猫', { source: '自动抽取' });
  assert.equal(a.status, 'active', '默认自动记住直接生效');
  await llm.setMemoryAutoRemember(false);
  try {
    assert.equal(llm.memoryAutoRemember, false);
    const b = await memory.add('用户周末常去钓鱼', { source: '自动抽取', autoRemember: false, status: 'candidate' });
    assert.equal(b.status, 'candidate', '关开关切回逐条确认');
    memory.forget(b.id);
  } finally {
    await llm.setMemoryAutoRemember(true);
  }
  await llm.setPrivateMode(true);
  try {
    assert.equal(await memory.add('私密时自动记住也不存', { source: '自动抽取', autoRemember: true }), null);
  } finally {
    await llm.setPrivateMode(false);
  }
  memory.forget(a.id);
});
