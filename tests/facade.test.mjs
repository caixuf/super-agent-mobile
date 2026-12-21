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
  assert.equal(Object.keys(ERR).filter(k => k.startsWith('CONNECT_')).length, 15);
  assert.equal(Object.keys(ERR).filter(k => k.startsWith('SECRETARY_')).length, 12);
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

test('sync 已转正态保留：面板确认 verified/conf0.85 不打回 candidate', () => {
  const d = emptyDb();
  mergeRemote(d, { items: [item()] }, 1_700_000_000_000);
  assert.equal(d.items[0].status, 'active');
  assert.equal(d.items[0].verified, true);
  assert.equal(d.items[0].confidence, 0.85);
});

test('sync 自动转正保留：evidence>=3 且>=2 天 conf0.7', () => {
  const d = emptyDb();
  mergeRemote(d, {
    items: [item({
      verified: false, confidence: 0.7, evidence: 3,
      evidence_days: ['2026-12-19', '2026-12-20'],
    })],
  }, 1_700_000_000_000);
  assert.equal(d.items[0].status, 'active');
  assert.equal(d.items[0].confidence, 0.7);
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
