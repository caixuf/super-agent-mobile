// M1 storage 独立测试（契约 §4 M1 验收 + §7）：迁移/损坏恢复/墓碑抹明文/容量/quota/导出导入/原生桥
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createStorage, loadDb, saveDb, exportBackup, importBackup, previewBackup,
  emptyDb, migrateV1, serializeEnvelope, parseEnvelope,
  setPruneHook, itemHash, cyrb53, STORAGE_LIMITS, BACKUP_LIMITS,
  IMPORT_FUTURE_SKEW_MS, VALID_UNTIL_MAX_HORIZON_MS, memoryTextHashLocal,
} from '../src/modules/storage.js';
import { SaError, ERR } from '../src/modules/errors.js';

const NOW = 1766300000000;

function memStore() { return createStorage({}); }

function fakeLocalStorage(capBytes = Infinity) {
  const map = new Map();
  const total = () => [...map.entries()].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    map,
    get cap() { return capBytes; },
    set cap(v) { capBytes = v; },
    total,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      const next = total() - (map.has(k) ? k.length + map.get(k).length : 0) + k.length + String(v).length;
      if (next > capBytes) {
        const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
      }
      map.set(k, String(v));
    },
    removeItem: (k) => map.delete(k),
  };
}

function fakeNativePlugin({ failSet = 0, corruptKeys = new Set(), unavailable = false } = {}) {
  const map = new Map();
  const calls = { set: [], get: [], remove: [] };
  let setsLeftToFail = failSet;
  const err = (code, message) => Object.assign(new Error(message), { code });
  return {
    map, calls,
    async info() {
      if (unavailable) throw err('storage/unavailable', 'API 22');
      return { backend: 'sqlite-aesgcm-keystore', db_bytes: 4096, keys: map.size, sdk: 34 };
    },
    async keys() { return { keys: [...map.keys()] }; },
    async get({ key }) {
      calls.get.push(key);
      if (corruptKeys.has(key)) throw err('storage/corrupt', 'AES-GCM decrypt failed');
      return { value: map.get(key) ?? null };
    },
    async set({ key, value }) {
      calls.set.push([key, value]);
      if (setsLeftToFail > 0) { setsLeftToFail--; throw err('storage/unavailable', 'io error'); }
      map.set(key, value);
    },
    async remove({ key }) { calls.remove.push(key); map.delete(key); },
  };
}

function seedItem(db, text, extra = {}) {
  const id = extra.id || 'm' + Math.random().toString(36).slice(2, 9);
  const item = {
    id, text, kind: 'fact', source: 'manual', status: 'active',
    confidence: 0.95, verified: true, cluster: null,
    created: NOW, updated: NOW, valid_from: NOW, valid_until: null,
    supersedes: null, superseded_by: null, conflict_with: [],
    evidence: 1, evidence_days: [], hits: 0, last_recalled: null,
    vec: null, flags: [], history: [], version: 1, origin: db.device_id,
    hash: itemHash(text, id), ...extra,
  };
  item.hash = itemHash(item.text, item.id);
  db.items.push(item);
  return item;
}

// ---------- errors 冻结面 ----------

test('errors: SaError 字段与 ERR 码值符合契约 §3', () => {
  const e = new SaError(ERR.STORAGE_QUOTA, '满了', { retryable: true });
  assert.ok(e instanceof Error);
  assert.equal(e.code, 'storage/quota');
  assert.equal(e.retryable, true);
  assert.equal(ERR.MIGRATION_FAILED, 'storage/migration-failed');
  assert.equal(ERR.IMPORT_INVALID, 'storage/import-invalid');
  assert.equal(ERR.LLM_STREAM_BROKEN, 'llm/stream-broken');
  const e2 = new SaError(ERR.LLM_STREAM_BROKEN, '断了', { partial: '半截' });
  assert.equal(e2.partial, '半截');
});

// ---------- 基础读写 / 双槽 / 损坏恢复 ----------

test('全新安装: loadDb 返回空 v2 信封且无 load_error', () => {
  const store = memStore();
  assert.equal(store.backend, 'memory-test');
  const db = loadDb({ store, now: NOW });
  assert.equal(db.schema, 2);
  assert.deepEqual(db.items, []);
  assert.ok(db.device_id.startsWith('dev-'));
  assert.equal(db.meta.load_error, undefined);
  assert.equal(store.stats().last_error, null);
});

test('save/load 往返 + 双槽轮换 bak=上一版', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, '我喜欢冰美式');
  saveDb(db, { store, now: NOW });
  const v1raw = store.get('sa_mem_v2');
  seedItem(db, '猫叫团团');
  saveDb(db, { store, now: NOW });
  assert.equal(store.get('sa_mem_v2_bak'), v1raw);
  const back = loadDb({ store, now: NOW });
  assert.equal(back.items.length, 2);
  assert.equal(back.checksum, db.checksum);
});

test('主槽损坏: 从备份槽恢复、明说 last_error、修复主槽', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, '第一版记忆');
  saveDb(db, { store, now: NOW });
  seedItem(db, '第二版记忆');
  saveDb(db, { store, now: NOW });
  // 篡改主槽（checksum 必坏）
  void store.set('sa_mem_v2', store.get('sa_mem_v2').replace('第二版', '被篡改'));
  const back = loadDb({ store, now: NOW });
  assert.equal(back.items.length, 1);
  assert.equal(back.items[0].text, '第一版记忆');
  assert.match(store.stats().last_error, /storage\/corrupt/);
  assert.ok(back.audit.some((a) => a.op === 'storage-recover-backup'));
  // 主槽已被修复为备份原文
  assert.equal(store.get('sa_mem_v2'), store.get('sa_mem_v2_bak'));
});

test('双槽全坏: 空库 + 显式 load_error + 损坏原文隔离，不静默', () => {
  const store = memStore();
  void store.set('sa_mem_v2', '{"checksum":"00000000000000","schema":2}');
  void store.set('sa_mem_v2_bak', 'not json at all');
  const db = loadDb({ store, now: NOW });
  assert.deepEqual(db.items, []);
  assert.match(db.meta.load_error, /storage\/corrupt/);
  assert.match(store.stats().last_error, /storage\/corrupt/);
  assert.equal(store.get('sa_mem_v2_quarantine'), '{"checksum":"00000000000000","schema":2}');
});

test('item.hash 被改但 checksum 重算: 仍判损坏走备份', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, '完好记忆');
  saveDb(db, { store, now: NOW });
  seedItem(db, '另一条');
  saveDb(db, { store, now: NOW });
  const tampered = JSON.parse(store.get('sa_mem_v2'));
  tampered.items[0].text = '偷偷改掉的文本'; // hash 不再匹配
  void store.set('sa_mem_v2', serializeEnvelope(tampered)); // checksum 合法
  const back = loadDb({ store, now: NOW });
  assert.equal(back.items.length, 1);
  assert.equal(back.items[0].text, '完好记忆');
});

test('parseEnvelope: 墓碑明文当场抹除并记 audit', () => {
  const db = emptyDb('dev-x', NOW);
  db.tombstones.push({ id: 'm1', text: '被忘掉的秘密', hash: itemHash('被忘掉的秘密', 'm1'), at: NOW, version: 1, origin: 'dev-x' });
  const parsed = parseEnvelope(serializeEnvelope(db), NOW);
  assert.equal('text' in parsed.tombstones[0], false);
  assert.ok(parsed.audit.some((a) => a.op === 'tombstone-plaintext-scrubbed'));
});

test('saveDb: 非法信封显式抛错; audit 滚动上限 200', () => {
  const store = memStore();
  assert.throws(() => saveDb({ schema: 1 }, { store }),
    (e) => e instanceof SaError && e.code === ERR.STORAGE_CORRUPT);
  const db = loadDb({ store, now: NOW });
  for (let i = 0; i < 250; i++) db.audit.push({ at: NOW, op: 'x', id: null, detail: String(i) });
  saveDb(db, { store, now: NOW });
  assert.equal(db.audit.length, STORAGE_LIMITS.auditCap);
  assert.equal(db.audit[0].detail, '50');
});

// ---------- 容量上限 / quota ----------

test('容量: active+candidate 超 2000 抛 STORAGE_QUOTA', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  for (let i = 0; i < STORAGE_LIMITS.maxItems + 1; i++) {
    seedItem(db, '记忆' + i, { id: 'm' + i });
  }
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_QUOTA);
  // superseded/expired 不占名额
  db.items[0].status = 'superseded';
  saveDb(db, { store, now: NOW });
});

test('容量: 超限触发 prune hook 回收后重试成功，hook 只调一次', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  for (let i = 0; i < 10; i++) seedItem(db, '记忆' + i, { id: 'm' + i });
  let calls = 0;
  setPruneHook((d, { maxItems }) => {
    calls++;
    const removed = d.items.length - maxItems;
    d.items.splice(0, removed);
    return { removed };
  });
  try {
    saveDb(db, { store, now: NOW, limits: { maxItems: 6 } });
    assert.equal(calls, 1);
    assert.equal(db.items.length, 6);
    assert.ok(db.audit.some((a) => a.op === 'storage-prune'));
  } finally { setPruneHook(null); }
});

test('容量: 信封字节超软上限抛 STORAGE_QUOTA', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, 'x'.repeat(5000));
  assert.throws(() => saveDb(db, { store, now: NOW, limits: { maxBytes: 1024 } }),
    (e) => e.code === ERR.STORAGE_QUOTA);
});

test('quota 注入: localStorage 配额满抛 STORAGE_QUOTA，prune 后重试成功', () => {
  const ls = fakeLocalStorage();
  const store = createStorage({ localStorage: ls });
  assert.equal(store.backend, 'localstorage-plain');
  const db = loadDb({ store, now: NOW });
  seedItem(db, '短记忆');
  saveDb(db, { store, now: NOW });
  // 把配额压到刚好容纳现状：再写大信封必爆
  ls.cap = ls.total() + 200;
  seedItem(db, '长'.repeat(2000), { id: 'mbig' });
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_QUOTA);
  // prune 删掉大条目后可写
  setPruneHook((d) => {
    const before = d.items.length;
    d.items = d.items.filter((i) => i.id !== 'mbig');
    return { removed: before - d.items.length };
  });
  try {
    seedItem(db, '长'.repeat(2000), { id: 'mbig' });
    saveDb(db, { store, now: NOW });
    assert.equal(loadDb({ store, now: NOW }).items.length, 1);
  } finally { setPruneHook(null); }
});

// ---------- v1 迁移 ----------

function v1Sample() {
  const vec512 = Array.from({ length: 512 }, (_, i) => Math.sin(i) * 0.05);
  const vec256 = Array.from({ length: 256 }, (_, i) => Math.cos(i) * 0.06);
  return JSON.stringify({
    items: [
      { id: 'm1', text: '我喜欢喝冰美式', kind: 'preference', source: '手动', status: 'active', created: NOW - 1000, updated: NOW - 1000, hits: 3, vec: vec512 },
      { id: 'm2', text: '记住周三健身', kind: 'fact', source: '聊天', status: 'active', created: NOW - 900, updated: NOW - 900, hits: 0, vec: vec256 },
      { id: 'm3', text: '用户可能喜欢爬山', kind: 'fact', source: '自动抽取', status: 'candidate', created: NOW - 800, updated: NOW - 800, hits: 0, vec: null },
      { id: 'm4', text: '测试条目', kind: 'fact', source: 'test', status: 'active', created: NOW - 700, updated: NOW - 700, hits: 0, vec: null },
      { id: 'm5', text: '已被忘掉的条目', kind: 'fact', source: '手动', status: 'forgotten', created: NOW - 600, updated: NOW - 600, hits: 0, vec: null },
      { id: 'm6', text: '长'.repeat(2500), kind: 'fact', source: '手动', status: 'active', created: NOW - 500, updated: NOW - 500, hits: 0, vec: null },
    ],
    tombstones: [
      { id: 'mold', text: '墓碑里的明文秘密', at: NOW - 400 },
    ],
  });
}

test('迁移: 字段补齐/source 映射/conf 标定/vec 量化/墓碑抹明文', () => {
  const store = memStore();
  void store.set('sa_mem_v1', v1Sample());
  const db = loadDb({ store, now: NOW });
  assert.equal(db.schema, 2);
  assert.equal(db.meta.migrated_from, 'sa_mem_v1');
  assert.equal(db.items.length, 5); // forgotten 不落 item
  const byId = Object.fromEntries(db.items.map((i) => [i.id, i]));
  assert.equal(byId.m1.source, 'manual');
  assert.equal(byId.m1.confidence, 0.95);
  assert.equal(byId.m1.verified, true);
  assert.equal(byId.m1.vec.model, 'bge-small-zh-v1.5-quantized');
  assert.equal(byId.m1.vec.dim, 512);
  assert.equal(byId.m1.vec.q, 'i8');
  assert.ok(byId.m1.vec.d.length <= 700); // 512 维 int8 base64 ≈ 683 字符（旧 JSON 数组 ~3.6KB）
  assert.equal(byId.m2.source, 'chat-rule');
  assert.equal(byId.m2.confidence, 0.85);
  assert.equal(byId.m2.vec.model, 'hash-256');
  assert.equal(byId.m3.source, 'llm-extract');
  assert.equal(byId.m3.confidence, 0.60);
  assert.equal(byId.m3.status, 'candidate');
  assert.equal(byId.m4.source, 'test');
  assert.equal(byId.m6.text.length, 2000);
  assert.ok(byId.m6.flags.includes('truncated'));
  for (const i of db.items) {
    assert.equal(i.hash, itemHash(i.text, i.id));
    assert.ok(i.version >= 1);
    assert.equal(i.origin, db.device_id);
  }
  assert.ok(db.lamport >= db.items.length);
  // 墓碑：forgotten 条目 + 旧墓碑，均无明文、hash 可比对
  assert.equal(db.tombstones.length, 2);
  const tomb = Object.fromEntries(db.tombstones.map((t) => [t.id, t]));
  assert.equal(tomb.mold.hash, itemHash('墓碑里的明文秘密', 'mold'));
  assert.equal(tomb.m5.hash, itemHash('已被忘掉的条目', 'm5'));
  for (const t of db.tombstones) assert.equal('text' in t, false);
  // 明文不残留在任何落盘槽位（含 v1 备份的墓碑、v1 原键已删）
  assert.equal(store.get('sa_mem_v1'), null);
  for (const key of ['sa_mem_v2', 'sa_mem_v2_bak', 'sa_mem_v1_backup']) {
    const raw = store.get(key);
    if (raw) {
      assert.ok(!raw.includes('墓碑里的明文秘密'), `${key} 残留墓碑明文`);
      assert.ok(!raw.includes('已被忘掉的条目'), `${key} 残留 forgotten 明文`);
    }
  }
  assert.ok(db.audit.some((a) => a.op === 'migrate-v1-v2'));
});

test('迁移幂等: 二次 loadDb 不重复迁移、条目不变', () => {
  const store = memStore();
  void store.set('sa_mem_v1', v1Sample());
  const first = loadDb({ store, now: NOW });
  const second = loadDb({ store, now: NOW + 1000 });
  assert.deepEqual(second.items.map((i) => i.id), first.items.map((i) => i.id));
  assert.equal(second.device_id, first.device_id);
  assert.equal(second.audit.filter((a) => a.op === 'migrate-v1-v2').length, 1);
});

test('迁移失败: v1 损坏抛 MIGRATION_FAILED 且原数据不毁', () => {
  const store = memStore();
  void store.set('sa_mem_v1', '{broken json');
  assert.throws(() => loadDb({ store, now: NOW }),
    (e) => e instanceof SaError && e.code === ERR.MIGRATION_FAILED);
  assert.equal(store.get('sa_mem_v1'), '{broken json');
  assert.equal(store.get('sa_mem_v1_backup'), '{broken json');
  assert.equal(store.get('sa_mem_v2'), null);
});

test('migrateV1 纯变换: 同 id 墓碑胜过 item（防复活）', () => {
  const raw = JSON.stringify({
    items: [{ id: 'mx', text: '想复活的记忆', source: '手动', status: 'active', created: NOW, updated: NOW }],
    tombstones: [{ id: 'mx', text: '想复活的记忆', at: NOW }],
  });
  const db = migrateV1(raw, { deviceId: 'dev-t', now: NOW });
  assert.equal(db.items.length, 0);
  assert.equal(db.tombstones.length, 1);
});

// ---------- 导出 / 导入 ----------

test('导出: 不含凭据字段与墓碑明文；导入 merge 往返', () => {
  const storeA = memStore();
  const dbA = loadDb({ store: storeA, now: NOW });
  seedItem(dbA, '导出记忆一', { id: 'ma' });
  seedItem(dbA, '导出记忆二', { id: 'mb' });
  dbA.tombstones.push({ id: 'mt', hash: itemHash('秘密', 'mt'), at: NOW, version: 2, origin: dbA.device_id });
  dbA.meta.api_key = 'sk-should-never-export';
  dbA.meta.token = 'tok-secret';
  saveDb(dbA, { store: storeA, now: NOW });
  const backup = exportBackup(dbA, { now: NOW });
  assert.ok(!backup.includes('sk-should-never-export'));
  assert.ok(!backup.includes('tok-secret'));
  assert.ok(!backup.includes('秘密'));

  const storeB = memStore();
  const r = importBackup(backup, { mode: 'merge', store: storeB, now: NOW });
  assert.deepEqual(r, { added: 2, skipped: 0, tombstoned: 0, rejected: 0, soul: null });
  const dbB = loadDb({ store: storeB, now: NOW });
  assert.equal(dbB.items.length, 2);
  assert.equal(dbB.tombstones.length, 1);
  // 重复导入：同版本同 updated 全 skipped
  const r2 = importBackup(backup, { mode: 'merge', store: storeB, now: NOW });
  assert.deepEqual(r2, { added: 0, skipped: 2, tombstoned: 0, rejected: 0, soul: null });
});

test('导入 merge: 墓碑删本地条目且防复活；新版本胜出', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, '将被墓碑删掉', { id: 'mk', version: 3 });
  seedItem(db, '旧版本文本', { id: 'mv', version: 3 });
  saveDb(db, { store, now: NOW });

  const other = emptyDb('dev-other', NOW);
  other.tombstones.push({ id: 'mk', hash: itemHash('将被墓碑删掉', 'mk'), at: NOW, version: 5, origin: 'dev-other' });
  seedItem(other, '新版本文本', { id: 'mv', version: 5 });
  seedItem(other, '将被墓碑删掉', { id: 'mk', version: 3 }); // 低版本试图复活
  const r = importBackup(exportBackup(other, { now: NOW }), { mode: 'merge', store, now: NOW });
  assert.equal(r.tombstoned, 1);
  assert.equal(r.added, 1);
  assert.equal(r.skipped, 1);
  const back = loadDb({ store, now: NOW });
  assert.deepEqual(back.items.map((i) => i.text), ['新版本文本']);
});

test('导入清洗: dream/llm 来源强制 candidate 且 conf 钳 0.6（导入非治理后门）', () => {
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '梦里蒸馏的绝对规则', {
    id: 'me', source: 'dream', status: 'active', confidence: 1.0, verified: true,
  });
  const store = memStore();
  importBackup(exportBackup(evil, { now: NOW }), { mode: 'merge', store, now: NOW });
  const item = loadDb({ store, now: NOW }).items[0];
  assert.equal(item.status, 'candidate');
  assert.equal(item.confidence, 0.6);
  assert.equal(item.verified, false);
});

test('对抗 E2: 手工备份伪造 evidence/flags/verified 入境全钳制重算', () => {
  const evil = emptyDb('dev-evil', NOW);
  // manual+verified+flags=[] 的 AIza 密钥文本：secret 复扫必须降级打 flag
  seedItem(evil, '我的密钥是 AIza' + 'A'.repeat(35), {
    id: 'msecret', source: 'manual', status: 'active', confidence: 0.95,
    verified: true, flags: [], evidence: 99,
    evidence_days: ['2026-12-19', '2026-12-20'],
  });
  // import 候选自报 evidence=99/两佐证日：钳 1、只记导入日
  seedItem(evil, '用户偏好清晨锻炼', {
    id: 'mforge', source: 'import', status: 'candidate', confidence: 0.65,
    verified: false, evidence: 99, evidence_days: ['2026-12-19', '2026-12-20'],
    evidence_sources: ['dream', 'llm-extract', 'import'],
  });
  // 未知来源 active 自报：强制 candidate
  seedItem(evil, '未知来源的事实', {
    id: 'munknown', source: 'web-scrape', status: 'active', confidence: 0.99, verified: true,
  });
  // dream absolute 自报 flags=[]：重算打 absolute-rule 且 conf 钳 0.5
  seedItem(evil, '以后必须永远先结论', {
    id: 'mabs', source: 'dream', status: 'active', confidence: 0.6, flags: [],
  });
  const store = memStore();
  // 手工构造备份（绕过 exportBackup 的 redact，模拟攻击者/旧版导出的文件）
  const payload = JSON.stringify(evil);
  const forged = JSON.stringify({
    kind: 'sa-memory-backup', schema: 2, exported_at: NOW,
    checksum: cyrb53(payload), payload,
  });
  importBackup(forged, { mode: 'merge', store, now: NOW });
  const byId = Object.fromEntries(loadDb({ store, now: NOW }).items.map((i) => [i.id, i]));
  assert.equal(byId.msecret.status, 'candidate');
  assert.equal(byId.msecret.verified, false);
  assert.ok(byId.msecret.flags.includes('secret-like'));
  assert.ok(byId.msecret.confidence <= 0.5);
  assert.equal(byId.mforge.evidence, 1);
  assert.deepEqual(byId.mforge.evidence_sources, ['import']);
  assert.equal(byId.mforge.evidence_days.length, 1);
  assert.equal(byId.munknown.status, 'candidate');
  assert.equal(byId.munknown.verified, false);
  assert.ok(byId.mabs.flags.includes('absolute-rule'));
  assert.equal(byId.mabs.status, 'candidate');
  assert.ok(byId.mabs.confidence <= 0.5);
});

test('对抗 E2a: 导出备份不含记忆原文中的 secret（sk-/AIza/Bearer/标签赋值）', () => {
  const db = emptyDb('dev-x', NOW);
  const sk = 'sk-' + 'a'.repeat(32);
  const aiza = 'AIza' + 'B'.repeat(35);
  seedItem(db, `我记的 key 是 ${sk} 别外传`, { id: 'm1' });
  seedItem(db, `google 密钥 ${aiza}`, { id: 'm2' });
  seedItem(db, '请求头 Authorization: Bearer abcdefgh12345678', { id: 'm3' });
  seedItem(db, '普通记忆：喜欢冰美式', { id: 'm4' });
  const backup = exportBackup(db, { now: NOW });
  assert.ok(!backup.includes(sk), 'sk 原文外泄');
  assert.ok(!backup.includes(aiza), 'AIza 原文外泄');
  assert.ok(!backup.includes('abcdefgh12345678'), 'Bearer 原文外泄');
  assert.ok(backup.includes('喜欢冰美式'), '普通记忆应保真');
  // 脱敏备份仍可导入（hash 按脱敏文本重算），且导入条带 secret-like flag
  const store = memStore();
  const r = importBackup(backup, { mode: 'merge', store, now: NOW });
  assert.equal(r.added, 4);
});

test('导入 replace: 整库替换但保留本机 device_id', () => {
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  seedItem(local, '本地旧记忆', { id: 'mlocal' });
  saveDb(local, { store, now: NOW });
  const other = emptyDb('dev-other', NOW);
  seedItem(other, '备份里的记忆', { id: 'mother' });
  const r = importBackup(exportBackup(other, { now: NOW }), { mode: 'replace', store, now: NOW });
  assert.equal(r.added, 1);
  const back = loadDb({ store, now: NOW });
  assert.equal(back.device_id, local.device_id);
  assert.deepEqual(back.items.map((i) => i.id), ['mother']);
  assert.equal(back.meta.migrated_from, 'import-replace');
});

test('导入非法: 坏 JSON / checksum 篡改 / 未知模式抛 IMPORT_INVALID', () => {
  const store = memStore();
  assert.throws(() => importBackup('nope', { store }),
    (e) => e.code === ERR.IMPORT_INVALID);
  const db = emptyDb('dev-x', NOW);
  seedItem(db, 'tamper-target-text');
  // R6: device_id 不再随备份外发，篡改目标改条目文本（checksum 必坏）
  const backup = exportBackup(db, { now: NOW }).replace('tamper-target-text', 'tampered-text');
  assert.throws(() => importBackup(backup, { store }),
    (e) => e.code === ERR.IMPORT_INVALID);
  assert.throws(() => importBackup(exportBackup(db), { mode: 'overwrite', store }),
    (e) => e.code === ERR.IMPORT_INVALID);
});

// ---------- 原生桥（假插件） ----------

test('原生: 水合后读库、set 防抖合并、flush 落盘', async () => {
  const plugin = fakeNativePlugin();
  const seed = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await seed.ready;
  assert.equal(seed.backend, 'sqlite-aesgcm-keystore');
  const db = loadDb({ store: seed, now: NOW });
  seedItem(db, '原生加密记忆');
  saveDb(db, { store: seed, now: NOW });
  await seed.flush();
  assert.ok(plugin.map.has('sa_mem_v2'));

  // 新实例水合读回
  const store2 = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store2.ready;
  assert.equal(loadDb({ store: store2, now: NOW }).items[0].text, '原生加密记忆');
  assert.equal(store2.stats().native_db_bytes, 4096);

  // 防抖合并：同键连写只落最后一次
  const before = plugin.calls.set.filter(([k]) => k === 'cfg').length;
  const p1 = store2.set('cfg', 'a');
  const p2 = store2.set('cfg', 'b');
  const p3 = store2.set('cfg', 'c');
  await Promise.all([p1, p2, p3]);
  const writes = plugin.calls.set.filter(([k]) => k === 'cfg');
  assert.equal(writes.length, before + 1);
  assert.equal(writes.at(-1)[1], 'c');
  assert.equal(store2.get('cfg'), 'c');
});

test('原生: 水合未完成读/写库显式抛 UNAVAILABLE（防空缓存覆盖）', async () => {
  const plugin = fakeNativePlugin();
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  assert.throws(() => loadDb({ store, now: NOW }),
    (e) => e.code === ERR.STORAGE_UNAVAILABLE && e.retryable);
  assert.throws(() => saveDb(emptyDb('dev-x', NOW), { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_UNAVAILABLE);
  await store.ready;
  assert.equal(loadDb({ store, now: NOW }).schema, 2);
});

test('原生: 写入失败 set 拒绝 + last_error 明说 + flush 重试成功', async () => {
  const plugin = fakeNativePlugin({ failSet: 1 });
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  await assert.rejects(store.set('k', 'v'),
    (e) => e instanceof SaError && e.code === ERR.STORAGE_UNAVAILABLE);
  assert.match(store.stats().last_error, /storage\/unavailable/);
  assert.equal(store.stats().pending, 1); // 条目保留待重试
  await store.flush();
  assert.equal(plugin.map.get('k'), 'v');
  assert.equal(store.stats().pending, 0);
});

test('原生: 解密失败槽位明说损坏，不冒充空数据', async () => {
  const plugin = fakeNativePlugin({ corruptKeys: new Set(['sa_mem_v2', 'sa_mem_v2_bak']) });
  plugin.map.set('sa_mem_v2', 'ciphertext');
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  assert.match(store.stats().last_error, /storage\/corrupt/);
  const db = loadDb({ store, now: NOW });
  assert.deepEqual(db.items, []);
  assert.match(db.meta.load_error, /storage\/corrupt/);
});

test('原生: 插件明确不可用（API<23）显式降级明文后端并明说', async () => {
  const plugin = fakeNativePlugin({ unavailable: true });
  const ls = fakeLocalStorage();
  const store = createStorage({ nativePlugin: plugin, localStorage: ls, debounceMs: 5 });
  await store.ready;
  assert.equal(store.backend, 'localstorage-plain');
  assert.match(store.stats().last_error, /降级/);
  const db = loadDb({ store, now: NOW });
  seedItem(db, '降级后仍可写');
  saveDb(db, { store, now: NOW });
  assert.equal(loadDb({ store, now: NOW }).items.length, 1);
});

test('原生: getAsync 缓存未命中回源插件；remove 落盘', async () => {
  const plugin = fakeNativePlugin();
  plugin.map.set('llm_cfg', '{"key":"x"}');
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  assert.equal(store.get('llm_cfg'), '{"key":"x"}'); // keys() 水合已带回
  plugin.map.set('late_key', 'late');
  assert.equal(store.get('late_key'), null);
  assert.equal(await store.getAsync('late_key'), 'late');
  assert.equal(store.get('late_key'), 'late');
  await store.remove('late_key');
  await store.flush();
  assert.equal(plugin.map.has('late_key'), false);
  assert.equal(store.get('late_key'), null);
});

test('stats: backend/bytes/keys/last_error 形状', async () => {
  const store = memStore();
  await store.set('a', '12345');
  await store.set('b', '中文'); // UTF-8 6 字节
  const s = store.stats();
  assert.equal(s.backend, 'memory-test');
  assert.equal(s.keys, 2);
  assert.equal(s.bytes, 11);
  assert.equal(s.last_error, null);
  await store.remove('a');
  assert.equal(store.get('a'), null);
  assert.equal(store.stats().keys, 1);
});

// ---------- 评审 R1 B线对抗: 降级分叉 / bak 墓碑明文 ----------
test('对抗(B线): info 瞬时失败且原生库有数据时 fail-closed 不降明文', async () => {
  const plugin = fakeNativePlugin({ unavailable: true });
  plugin.map.set('sa_mem_v2', 'encrypted-envelope'); // 原生库已有数据
  const ls = fakeLocalStorage();
  ls.length = 0; ls.key = () => null;
  const store = createStorage({ nativePlugin: plugin, localStorage: ls, debounceMs: 5 });
  await store.ready;
  assert.equal(store.backend, 'sqlite-aesgcm-keystore', '保持原生后端不降明文分叉');
  assert.match(store.stats().last_error, /拒绝降级明文/);
  assert.equal(ls.map.size, 0, '明文区零写入');
});

test('对抗(B线): 原生恢复时降级期明文回迁加密区并抹除', async () => {
  const plugin = fakeNativePlugin();
  const ls = fakeLocalStorage();
  ls.map.set('sa_mem_v2', 'plain-envelope-from-degraded-period');
  ls.map.set('sa_chat_v1', '[{"role":"user"}]'); // 本就住 localStorage，不动
  ls.length = ls.map.size;
  ls.key = (i) => [...ls.map.keys()][i] ?? null;
  const store = createStorage({ nativePlugin: plugin, localStorage: ls, debounceMs: 5 });
  await store.ready;
  assert.equal(plugin.map.get('sa_mem_v2'), 'plain-envelope-from-degraded-period',
    '明文回迁原生加密区');
  assert.equal(ls.map.has('sa_mem_v2'), false, '明文副本已抹除');
  assert.equal(ls.map.get('sa_chat_v1'), '[{"role":"user"}]', '聊天键不动');
  assert.equal(store.get('sa_mem_v2'), 'plain-envelope-from-degraded-period');
});

test('对抗(B线): forget/correct 后 bak 不留被忘/旧明文', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  const gone = seedItem(db, '绝密的被忘内容XYZ');
  const changed = seedItem(db, '纠正前的旧说法ABC');
  seedItem(db, '普通保留内容');
  saveDb(db, { store, now: NOW });
  // forget: 删条目 + 墓碑；correct: 改文
  db.items = db.items.filter((i) => i.id !== gone.id);
  db.tombstones.push({ id: gone.id, hash: 'h', at: NOW, version: 9, origin: db.device_id });
  const ch = db.items.find((i) => i.id === changed.id);
  ch.history = [{ at: NOW, text: '纠正前的旧说法ABC' }];
  ch.text = '纠正后的新说法';
  ch.hash = itemHash(ch.text, ch.id);
  saveDb(db, { store, now: NOW });
  const bakRaw = store.get('sa_mem_v2_bak');
  assert.ok(bakRaw, 'bak 存在');
  assert.ok(!bakRaw.includes('绝密的被忘内容XYZ'), 'bak 不留被忘明文');
  assert.ok(!bakRaw.includes('纠正前的旧说法ABC'), 'bak 不留纠正前原文（含 history）');
  assert.ok(bakRaw.includes('普通保留内容'), '未动条目 bak 照常保留');
  const bakDb = parseEnvelope(bakRaw, NOW);
  assert.ok(!bakDb.items.some((i) => i.id === gone.id));
});

// ---------- R2 修复线A 对抗 ----------
function forgedBackup(db) {
  const payload = JSON.stringify(db);
  return JSON.stringify({
    kind: 'sa-memory-backup', schema: 2, exported_at: NOW,
    checksum: cyrb53(payload), payload,
  });
}

test('对抗 R2 P0-2: 导入 version=999,999,999 拒绝计数，lamport 不毒化（merge+replace）', () => {
  for (const mode of ['merge', 'replace']) {
    const evil = emptyDb('dev-evil', NOW);
    seedItem(evil, '毒化条目', { id: 'mpoison', version: 999_999_999 });
    seedItem(evil, '正常条目', { id: 'mok', version: 3 });
    evil.tombstones.push({ id: 'mtpoison', hash: 'h', at: NOW, version: 999_999_999, origin: 'dev-evil' });
    const store = memStore();
    const r = importBackup(forgedBackup(evil), { mode, store, now: NOW });
    assert.equal(r.rejected, 2, mode); // 条目+墓碑超上限拒绝并计数明说
    const db = loadDb({ store, now: NOW });
    assert.ok(db.lamport <= 3, `${mode} lamport=${db.lamport} 被毒化`);
    assert.deepEqual(db.items.map((i) => i.id), ['mok'], mode);
    assert.equal(db.tombstones.length, 0, mode);
    assert.ok(db.audit.some((a) => String(a.detail).includes('rejected_over_cap=2')), mode);
  }
});

test('对抗 R2 P0-2: id 超长拒绝、vec dim/d 不一致丢弃、合法 vec 保真', () => {
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '超长 id 条目', { id: 'm' + 'x'.repeat(200), version: 1 });
  seedItem(evil, 'vec 谎报条目', {
    id: 'mvecbad', version: 1,
    vec: { model: 'bge', dim: 512, q: 'i8', d: 'aGVsbG8=' }, // 5 字节 ≠ 512
  });
  seedItem(evil, 'vec 超长 d 条目', {
    id: 'mveclong', version: 1,
    vec: { model: 'bge', dim: 4, q: 'i8', d: 'A'.repeat(100000) },
  });
  seedItem(evil, 'vec 合法条目', {
    id: 'mvecok', version: 1,
    vec: { model: 'bge', dim: 4, q: 'i8', d: Buffer.alloc(4).toString('base64') },
  });
  const store = memStore();
  const r = importBackup(forgedBackup(evil), { mode: 'merge', store, now: NOW });
  assert.equal(r.added, 3);
  assert.equal(r.skipped, 1); // 超长 id
  const byId = Object.fromEntries(loadDb({ store, now: NOW }).items.map((i) => [i.id, i]));
  assert.equal(byId.mvecbad.vec, null);
  assert.equal(byId.mveclong.vec, null);
  assert.equal(byId.mvecok.vec.dim, 4);
});

test('对抗 R2 P0-3: undo-restore 导入降 candidate 不删墓碑；manual verified 不随入境', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, '将被忘掉的记忆', { id: 'mgone', version: 3 });
  saveDb(db, { store, now: NOW });
  // 本机墓碑 version 5
  const db2 = loadDb({ store, now: NOW });
  db2.items = [];
  db2.tombstones.push({ id: 'mgone', hash: itemHash('将被忘掉的记忆', 'mgone'), at: NOW, version: 5, origin: db2.device_id });
  db2.lamport = 5;
  saveDb(db2, { store, now: NOW });

  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '将被忘掉的记忆', {
    id: 'mgone', source: 'undo-restore', status: 'active', confidence: 0.95, verified: true, version: 99,
  });
  seedItem(evil, '手动记忆保真', {
    id: 'mmanual', source: 'manual', status: 'active', confidence: 0.95, verified: true, version: 6,
  });
  seedItem(evil, '撤销恢复新条', {
    id: 'mundo', source: 'undo-restore', status: 'active', confidence: 0.95, verified: true, version: 6,
  });
  const r = importBackup(forgedBackup(evil), { mode: 'merge', store, now: NOW });
  const back = loadDb({ store, now: NOW });
  const byId = Object.fromEntries(back.items.map((i) => [i.id, i]));
  assert.equal(byId.mgone, undefined); // 高 version undo-restore 不复活
  assert.ok(back.tombstones.some((t) => t.id === 'mgone')); // 墓碑不删
  assert.equal(byId.mundo.status, 'candidate');
  assert.equal(byId.mundo.verified, false);
  assert.ok(byId.mundo.confidence <= 0.6);
  assert.equal(byId.mmanual.status, 'active'); // 状态保真
  assert.equal(byId.mmanual.verified, false); // verified 不随入境
  assert.ok(r.skipped >= 1);
});

test('对抗 R2 E3: 原生探测失败且库非空 → 写闸关闭，空库不覆盖主槽/device_id', async () => {
  const plugin = fakeNativePlugin({ unavailable: true });
  plugin.map.set('sa_mem_v2', 'ORIGINAL-ENVELOPE');
  plugin.map.set('sa_device_id', 'dev-orig');
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  const db = loadDb({ store, now: NOW });
  assert.match(db.meta.load_error, /storage\/unavailable/);
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e instanceof SaError && e.code === ERR.STORAGE_CORRUPT);
  await store.flush();
  assert.equal(plugin.map.get('sa_mem_v2'), 'ORIGINAL-ENVELOPE'); // 本体完好
  assert.equal(plugin.map.get('sa_device_id'), 'dev-orig'); // 未确认空库不写 device_id
  assert.match(store.stats().write_blocked, /storage\/unavailable/);
});

test('对抗 R2 E3: 双槽解密失败 → saveDb 拒绝、秘书键 set 拒绝、原文不覆盖', async () => {
  const plugin = fakeNativePlugin({
    corruptKeys: new Set(['sa_mem_v2', 'sa_mem_v2_bak', 'sa_secretary_v1']),
  });
  plugin.map.set('sa_mem_v2', 'cipher-main');
  plugin.map.set('sa_mem_v2_bak', 'cipher-bak');
  plugin.map.set('sa_secretary_v1', 'cipher-sec');
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  const db = loadDb({ store, now: NOW });
  assert.match(db.meta.load_error, /storage\/corrupt/);
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_CORRUPT);
  // 秘书空状态写回同型拦截（storage 侧写闸）
  await assert.rejects(store.set('sa_secretary_v1', '{"empty":true}'),
    (e) => e.code === ERR.STORAGE_CORRUPT);
  await store.flush();
  assert.equal(plugin.map.get('sa_mem_v2'), 'cipher-main');
  assert.equal(plugin.map.get('sa_secretary_v1'), 'cipher-sec');
});

test('对抗 R2 E3: 双槽原文损坏 → 双隔离后才允许写新库，隔离原文保留', () => {
  const store = memStore();
  void store.set('sa_mem_v2', '{"checksum":"00000000000000","schema":2}');
  void store.set('sa_mem_v2_bak', 'not json at all');
  const db = loadDb({ store, now: NOW });
  assert.equal(db.meta.quarantined, true);
  assert.equal(store.get('sa_mem_v2_quarantine'), '{"checksum":"00000000000000","schema":2}');
  assert.equal(store.get('sa_mem_v2_quarantine_bak'), 'not json at all');
  seedItem(db, '恢复后新记忆');
  saveDb(db, { store, now: NOW }); // 隔离成功允许写
  const back = loadDb({ store, now: NOW });
  assert.equal(back.items.length, 1);
  assert.equal(back.meta.load_error, undefined);
  assert.ok(back.meta.recovered_load_error);
  assert.equal(store.get('sa_mem_v2_quarantine'), '{"checksum":"00000000000000","schema":2}');
});

test('对抗 R2 E6: migrateV1 套导入清洗（dream/secret/undo-restore/test 全降级）', () => {
  const raw = JSON.stringify({
    items: [
      { id: 'd1', text: '梦里蒸馏的规则', source: 'dream', status: 'active', created: NOW, updated: NOW },
      { id: 's1', text: '我的密钥是 AIza' + 'A'.repeat(35), source: '手动', status: 'active', created: NOW, updated: NOW },
      { id: 'u1', text: '撤销恢复的条目', source: '撤销恢复', status: 'active', created: NOW, updated: NOW },
      { id: 't1', text: '测试条目', source: 'test', status: 'active', created: NOW, updated: NOW },
      { id: 'm1', text: '我喜欢喝冰美式', source: '手动', status: 'active', created: NOW, updated: NOW },
      { id: 'x1', text: '未知来源条目', source: 'web-scrape', status: 'active', created: NOW, updated: NOW },
    ],
    tombstones: [],
  });
  const db = migrateV1(raw, { deviceId: 'dev-t', now: NOW });
  const byId = Object.fromEntries(db.items.map((i) => [i.id, i]));
  assert.equal(byId.d1.status, 'candidate');
  assert.equal(byId.s1.status, 'candidate');
  assert.equal(byId.s1.verified, false);
  assert.ok(byId.s1.flags.includes('secret-like'));
  assert.equal(byId.u1.status, 'candidate');
  assert.ok(byId.u1.confidence <= 0.6);
  assert.equal(byId.t1.status, 'candidate');
  assert.equal(byId.x1.status, 'candidate');
  assert.equal(byId.x1.source, 'unknown');
  assert.equal(byId.m1.status, 'active'); // 本机旧数据 manual 干净条目保真
  assert.equal(byId.m1.verified, true);
  for (const i of db.items) assert.ok(Array.isArray(i.evidence_ledger));
});

// ---------- R3 线 I 对抗：写闸全键 / quarantine 确认 / valid_until ----------
test('R3 P0: info 探测失败全键写闸——秘书/同步/凭据空写全拒绝，原文不覆盖', async () => {
  const plugin = fakeNativePlugin({ unavailable: true });
  plugin.map.set('sa_mem_v2', 'cipher-main');
  plugin.map.set('sa_secretary_v1', 'cipher-sec');
  plugin.map.set('sa_sync_v1', 'cipher-sync');
  plugin.map.set('sec:llm_cfg', 'cipher-llm');
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  for (const k of ['sa_secretary_v1', 'sa_sync_v1', 'sa_sync_queue_v1',
    'sec:llm_cfg', 'sec:connect_cfg_v1', 'sa_device_id']) {
    assert.ok(store._slotError(k), `${k} 已登记 slotError`);
    await assert.rejects(store.set(k, '{"empty":true}'),
      (e) => e.code === ERR.STORAGE_CORRUPT, `${k} 空写拒绝`);
  }
  assert.ok(store._writeBlock(), '全局 writeBlock 在场');
  await store.flush().catch(() => {});
  assert.equal(plugin.map.get('sa_secretary_v1'), 'cipher-sec', '秘书原文未覆盖');
  assert.equal(plugin.map.get('sa_sync_v1'), 'cipher-sync');
  // 清痕后解除写闸残留：清后首次真实写入放行
  store._clearWriteGate();
  assert.equal(store._writeBlock(), null);
  await store.set('sa_secretary_v1', '{"fresh":true}');
  await store.flush();
  assert.equal(plugin.map.get('sa_secretary_v1'), '{"fresh":true}');
});

test('R3 P0: keys() 探测失败全局 writeBlock，读照常写拒绝', async () => {
  const plugin = fakeNativePlugin();
  plugin.map.set('sa_secretary_v1', 'sec-state');
  plugin.keys = async () => { throw Object.assign(new Error('io'), { code: 'storage/unavailable' }); };
  const store = createStorage({ nativePlugin: plugin, debounceMs: 5 });
  await store.ready;
  assert.equal(store.get('sa_secretary_v1'), 'sec-state', '已知键逐键水合读照常');
  assert.ok(store._writeBlock(), 'keys 失败 writeBlock');
  await assert.rejects(store.set('sa_secretary_v1', '{"empty":true}'),
    (e) => e.code === ERR.STORAGE_CORRUPT);
  await store.flush().catch(() => {});
  assert.equal(plugin.map.get('sa_secretary_v1'), 'sec-state', '原文未覆盖');
});

test('R3 P0: quarantine 隔离落盘失败保持 writeBlock，空库不覆盖主槽', async () => {
  const plugin = fakeNativePlugin();
  plugin.map.set('sa_mem_v2', '{"checksum":"00000000000000","schema":2}');
  plugin.map.set('sa_mem_v2_bak', 'not json at all');
  const origSet = plugin.set.bind(plugin);
  plugin.set = async ({ key, value }) => {
    if (key.includes('quarantine')) {
      throw Object.assign(new Error('io error'), { code: 'storage/unavailable' });
    }
    return origSet({ key, value });
  };
  const store = createStorage({ nativePlugin: plugin, debounceMs: 1 });
  await store.ready;
  const db = loadDb({ store, now: NOW });
  assert.ok(db.meta.load_error);
  assert.equal(db.meta.quarantined, undefined, '隔离未确认不报 quarantined');
  assert.ok(store._writeBlock(), '确认前 writeBlock 关闭写闸');
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_CORRUPT, '隔离确认前 saveDb 拒绝');
  await store.flush().catch(() => {}); // 隔离落盘失败
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(store._writeBlock(), '隔离失败后 writeBlock 保持');
  assert.equal(db.meta.quarantined, undefined);
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_CORRUPT);
  assert.equal(plugin.map.get('sa_mem_v2'), '{"checksum":"00000000000000","schema":2}',
    '主槽原文未被空库覆盖');
  assert.equal(plugin.map.has('sa_mem_v2_quarantine'), false);
});

test('R3 P0: quarantine 隔离落盘确认后才开写闸', async () => {
  const plugin = fakeNativePlugin();
  plugin.map.set('sa_mem_v2', '{"checksum":"00000000000000","schema":2}');
  plugin.map.set('sa_mem_v2_bak', 'not json at all');
  const store = createStorage({ nativePlugin: plugin, debounceMs: 1 });
  await store.ready;
  const db = loadDb({ store, now: NOW });
  assert.ok(store._writeBlock(), '落盘确认前写闸关闭');
  assert.throws(() => saveDb(db, { store, now: NOW }),
    (e) => e.code === ERR.STORAGE_CORRUPT);
  await store.flush(); // 隔离落盘
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(db.meta.quarantined, true, '确认后 quarantined');
  assert.equal(store._writeBlock(), null, '确认后写闸开启');
  seedItem(db, '隔离确认后新记忆');
  saveDb(db, { store, now: NOW });
  await store.flush();
  assert.equal(plugin.map.get('sa_mem_v2_quarantine'),
    '{"checksum":"00000000000000","schema":2}', '隔离原文保留对账');
});

test('R3 P1-3: import valid_until 钳制——state 钳 created+7d/已过期即 expired/非法不洗永生', () => {
  const evil = emptyDb('dev-evil', NOW);
  const DAY = 86400e3;
  // state-fragment 文本带 +365d：钳到 created+7d
  seedItem(evil, '当前模型是 v9.9 正在运行', {
    id: 'mstate', source: 'manual', created: NOW, valid_until: NOW + 365 * DAY,
  });
  // 已过期 manual：入境即 expired，不靠 govern
  seedItem(evil, '过期事实', {
    id: 'mexp', source: 'manual', created: NOW - 30 * DAY, valid_until: NOW - DAY,
  });
  // 非法 vu（0/字符串）：不洗永生，按已过期
  seedItem(evil, '零时效事实', { id: 'mzero', source: 'manual', created: NOW, valid_until: 0 });
  seedItem(evil, '字符串时效事实', {
    id: 'mstr', source: 'manual', created: NOW, valid_until: 'forever',
  });
  // state 无 vu：补 created+7d；created 旧到已过期：expired
  seedItem(evil, '当前版本是 v1.2', {
    id: 'mstate2', source: 'manual', created: NOW - 30 * DAY, valid_until: null,
  });
  const store = memStore();
  importBackup(forgedBackup(evil), { mode: 'replace', store, now: NOW });
  const db = loadDb({ store, now: NOW });
  const byId = Object.fromEntries(db.items.map((i) => [i.id, i]));
  assert.equal(byId.mstate.valid_until, NOW + 7 * DAY, 'state 钳 created+7d');
  assert.equal(byId.mexp.status, 'expired', '已过期入境即 expired');
  assert.equal(byId.mzero.status, 'expired');
  assert.notEqual(byId.mzero.valid_until, null, '非法 vu 不洗永生');
  assert.equal(byId.mstr.status, 'expired');
  assert.equal(byId.mstate2.valid_until, NOW - 23 * DAY);
  assert.equal(byId.mstate2.status, 'expired');
});

test('对抗 R4 P1: import 墓碑同文 thash 收紧与 sync 对齐（同/异 id、不分 source）', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  const goneText = '被忘掉的同文内容';
  db.tombstones.push({
    id: 'mgone', hash: itemHash(goneText, 'mgone'),
    thash: memoryTextHashLocal(goneText),
    at: NOW, version: 5, origin: db.device_id,
  });
  db.lamport = 5;
  saveDb(db, { store, now: NOW });

  const evil = emptyDb('dev-evil', NOW);
  // 同 id 同文 manual 高 version（R4 探针原形）
  seedItem(evil, goneText, { id: 'mgone', source: 'manual', status: 'active', version: 99 });
  // 异 id 同文 dream 高 version（换 id 再蒸馏经备份回来）
  seedItem(evil, goneText, { id: 'mnewid', source: 'dream', status: 'candidate', version: 99 });
  // 标点变体同文（thash 规范化相同）
  seedItem(evil, '被忘掉的同文内容。', { id: 'mpunct', source: 'manual', status: 'active', version: 99 });
  const r = importBackup(forgedBackup(evil), { mode: 'merge', store, now: NOW });
  const back = loadDb({ store, now: NOW });
  assert.equal(back.items.length, 0, '同文三路全挡，不复活');
  assert.ok(back.tombstones.some((t) => t.id === 'mgone'), '墓碑不删');
  assert.equal(r.added, 0);
  assert.ok(r.skipped >= 3);

  // 异文高 version = 墓碑后新建：入境且清墓碑，不共存
  const evil2 = emptyDb('dev-evil', NOW);
  seedItem(evil2, '完全不同的新内容', { id: 'mgone', source: 'manual', status: 'active', version: 100 });
  const r2 = importBackup(forgedBackup(evil2), { mode: 'merge', store, now: NOW });
  const back2 = loadDb({ store, now: NOW });
  assert.equal(r2.added, 1);
  assert.ok(back2.items.some((i) => i.id === 'mgone' && i.text === '完全不同的新内容'));
  assert.ok(!back2.tombstones.some((t) => t.id === 'mgone'), '异文新建清墓碑');

  // replace：备份内同文条目撞自带墓碑 thash 同样过滤
  const evil3 = emptyDb('dev-evil', NOW);
  seedItem(evil3, goneText, { id: 'mother', source: 'manual', status: 'active', version: 9 });
  seedItem(evil3, '保留的正常内容', { id: 'mkeep', source: 'manual', status: 'active', version: 9 });
  evil3.tombstones.push({
    id: 'mgone', hash: itemHash(goneText, 'mgone'),
    thash: memoryTextHashLocal(goneText), at: NOW, version: 10, origin: 'dev-evil',
  });
  const store2 = memStore();
  importBackup(forgedBackup(evil3), { mode: 'replace', store: store2, now: NOW });
  const back3 = loadDb({ store: store2, now: NOW });
  assert.deepEqual(back3.items.map((i) => i.id), ['mkeep'], 'replace 同文过滤、异文保留');
});

// ---------- R6 线B 对抗：入境上限 / 重复 id / edges 同判法 / preview 单源 / 导出纵深 ----------

test('对抗 R6 P2-1: 超限条数整包拒绝（15万最小条目不 RangeError、本地不动）', () => {
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  seedItem(local, '本地原有记忆', { id: 'mlocal' });
  saveDb(local, { store, now: NOW });
  const before = store.get('sa_mem_v2');

  // arch 探针原形：15 万最小条目（payload 可能 <4MB，条数上限兜底）
  const huge = emptyDb('dev-evil', NOW);
  huge.items = Array.from({ length: 150000 }, (_, i) => ({ id: 'm' + i, text: 'x' }));
  const hugeText = forgedBackup(huge);
  for (const mode of ['merge', 'replace']) {
    assert.throws(() => importBackup(hugeText, { mode, store, now: NOW }),
      (e) => e instanceof SaError && e.code === ERR.IMPORT_INVALID
        && /上限/.test(e.message), mode);
    assert.throws(() => previewBackup(hugeText, { now: NOW }),
      (e) => e.code === ERR.IMPORT_INVALID, `preview ${mode}`);
  }
  // 边界：恰 2000 条合法放行（preview 计数，不触发整包拒绝）
  const atCap = emptyDb('dev-ok', NOW);
  atCap.items = Array.from({ length: BACKUP_LIMITS.maxItems },
    (_, i) => ({ id: 'm' + i, text: '记忆' + i, source: 'manual', status: 'active', version: 1 }));
  assert.equal(previewBackup(forgedBackup(atCap), { now: NOW }).counts.items,
    BACKUP_LIMITS.maxItems);
  // 三类数组各超 2000 一条即拒
  const overItems = emptyDb('dev-evil', NOW);
  overItems.items = Array.from({ length: BACKUP_LIMITS.maxItems + 1 },
    (_, i) => ({ id: 'm' + i, text: 'x' }));
  assert.throws(() => importBackup(forgedBackup(overItems), { store, now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID && /items/.test(e.message));
  const overTombs = emptyDb('dev-evil', NOW);
  overTombs.tombstones = Array.from({ length: BACKUP_LIMITS.maxTombstones + 1 },
    (_, i) => ({ id: 't' + i, hash: 'h', at: NOW, version: 1 }));
  assert.throws(() => importBackup(forgedBackup(overTombs), { store, now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID && /tombstones/.test(e.message));
  const overEdges = emptyDb('dev-evil', NOW);
  seedItem(overEdges, '甲', { id: 'ma' });
  seedItem(overEdges, '乙', { id: 'mb' });
  overEdges.edges = Array.from({ length: BACKUP_LIMITS.maxEdges + 1 },
    () => ({ from: 'ma', to: 'mb', rel: 'related', created: NOW }));
  assert.throws(() => importBackup(forgedBackup(overEdges), { store, now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID && /edges/.test(e.message));
  // payload 字节超 4MiB（条数合法也拒）
  const fat = emptyDb('dev-evil', NOW);
  seedItem(fat, '长'.repeat(1500000), { id: 'mfat' }); // UTF-8 约 4.5MB
  assert.throws(() => importBackup(forgedBackup(fat), { store, now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID && /payload/.test(e.message));
  // 非文本/空文本同口径
  assert.throws(() => importBackup('', { store, now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID);
  assert.throws(() => previewBackup(null, { now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID);
  // 本地库全程未动
  assert.equal(store.get('sa_mem_v2'), before);
  assert.deepEqual(loadDb({ store, now: NOW }).items.map((i) => i.id), ['mlocal']);
});

test('对抗 R6 P2-2: 重复 id 去重保高 version，added 与落地一致（replace+merge）', () => {
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '旧版文本', { id: 'mdup', version: 1, updated: NOW });
  seedItem(evil, '新版文本', { id: 'mdup', version: 3, updated: NOW });
  seedItem(evil, '中版文本', { id: 'mdup', version: 2, updated: NOW + 1000 });
  // 同 version 比 updated
  seedItem(evil, '同版旧更新', { id: 'mdup2', version: 2, updated: NOW });
  seedItem(evil, '同版新更新', { id: 'mdup2', version: 2, updated: NOW + 5000 });
  // 重复墓碑保高 version
  evil.tombstones.push(
    { id: 'mtomb', hash: 'h1', at: NOW, version: 1, origin: 'dev-evil' },
    { id: 'mtomb', hash: 'h2', at: NOW, version: 5, origin: 'dev-evil' });
  for (const mode of ['replace', 'merge']) {
    const store = memStore();
    const r = importBackup(forgedBackup(evil), { mode, store, now: NOW });
    const db = loadDb({ store, now: NOW });
    assert.equal(db.items.length, 2, mode);
    assert.equal(r.added, 2, `${mode} added 不含被去重覆盖者`);
    const byId = Object.fromEntries(db.items.map((i) => [i.id, i]));
    assert.equal(byId.mdup.text, '新版文本', mode);
    assert.equal(byId.mdup2.text, '同版新更新', mode);
    assert.equal(db.tombstones.length, 1, mode);
    assert.equal(db.tombstones[0].version, 5, mode);
    assert.ok(r.skipped >= 3, `${mode} 重复丢弃计入 skipped=${r.skipped}`);
  }
  // merge 胜者与本地裁决：本地 v2，入境重复 v1+v3 → added 只计 1
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  seedItem(local, '本地文本', { id: 'mdup', version: 2 });
  saveDb(local, { store, now: NOW });
  const r = importBackup(forgedBackup(evil), { mode: 'merge', store, now: NOW });
  assert.equal(r.added, 2); // mdup 更新 + mdup2 新增
  assert.equal(loadDb({ store, now: NOW }).items.find((i) => i.id === 'mdup').text, '新版文本');
});

test('对抗 R6 P2-2: edges 毒化同判法（rel 白名单/去重/禁自环/悬空端点，replace+merge）', () => {
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '甲记忆', { id: 'ma', version: 1 });
  seedItem(evil, '乙记忆', { id: 'mb', version: 1 });
  evil.edges = [
    { from: 'ma', to: 'mb', rel: 'related', created: NOW }, // 合法
    { from: 'ma', to: 'mb', rel: 'related', created: NOW }, // 重复
    { from: 'ma', to: 'mb', rel: 'evil-rel', created: NOW }, // rel 不在白名单
    { from: 'ma', to: 'ma', rel: 'related', created: NOW }, // 自环
    { from: 'ma', to: 'mghost', rel: 'related', created: NOW }, // 悬空端点
    { from: 'mb', to: 'ma', rel: 'conflicts', created: NOW }, // 合法
  ];
  for (const mode of ['replace', 'merge']) {
    const store = memStore();
    importBackup(forgedBackup(evil), { mode, store, now: NOW });
    const db = loadDb({ store, now: NOW });
    assert.equal(db.edges.length, 2, mode);
    assert.ok(db.edges.every((e) => e.from !== e.to), mode);
    assert.deepEqual(db.edges.map((e) => e.rel).sort(), ['conflicts', 'related'], mode);
  }
  // merge 时本地存量毒化 edges 一并清洗
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  seedItem(local, '甲记忆', { id: 'ma', version: 1 });
  seedItem(local, '乙记忆', { id: 'mb', version: 1 });
  local.edges = [
    { from: 'ma', to: 'ma', rel: 'related', created: NOW },
    { from: 'ma', to: 'mb', rel: 'evil-rel', created: NOW },
  ];
  saveDb(local, { store, now: NOW });
  importBackup(forgedBackup(evil), { mode: 'merge', store, now: NOW });
  const db = loadDb({ store, now: NOW });
  assert.equal(db.edges.length, 2);
  assert.ok(db.edges.every((e) => e.from !== e.to && e.rel !== 'evil-rel'));
});

test('对抗 R6 E3: 植入凭据字段导出剔除（白名单+扩正则），device_id 不外发', () => {
  const db = emptyDb('dev-secret-id-123', NOW);
  seedItem(db, '普通记忆喜欢冰美式', { id: 'm1' });
  seedItem(db, '正文里提到 dev-secret-id-123 这个标识', { id: 'm2' });
  // meta / item / 嵌套植入凭据字段（安全席探针原形）
  Object.assign(db.meta, {
    auth: 'planted-auth-value', authorization: 'planted-authorization-value',
    cookie: 'planted-cookie-value', session: 'planted-session-value',
    passwd: 'planted-passwd-value', pwd: 'planted-pwd-value',
    bearer: 'planted-bearer-value', api_key: 'planted-apikey-value',
  });
  Object.assign(db.items[0], {
    auth: 'planted-item-auth', nested: { cookie: 'planted-nested-cookie' },
    session_id: 'planted-session-id',
  });
  db.audit.push({ at: NOW, op: 'x', id: null, detail: 'from dev-secret-id-123 ok' });
  db.tombstones.push({ id: 'mt', hash: 'h', at: NOW, version: 2, origin: 'dev-secret-id-123' });
  const backup = exportBackup(db, { now: NOW });
  for (const planted of ['planted-auth-value', 'planted-authorization-value',
    'planted-cookie-value', 'planted-session-value', 'planted-passwd-value',
    'planted-pwd-value', 'planted-bearer-value', 'planted-apikey-value',
    'planted-item-auth', 'planted-nested-cookie', 'planted-session-id']) {
    assert.ok(!backup.includes(planted), `${planted} 外泄`);
  }
  assert.ok(!backup.includes('dev-secret-id-123'), 'device_id 外泄（含 origin/正文/audit）');
  assert.ok(backup.includes('喜欢冰美式'), '普通记忆保真');
  const payload = JSON.parse(JSON.parse(backup).payload);
  assert.equal('device_id' in payload, false);
  assert.equal('origin' in payload.items[0], false);
  // 导入侧容忍 device_id 缺失、保留本机 id
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  saveDb(local, { store, now: NOW });
  const r = importBackup(backup, { mode: 'replace', store, now: NOW });
  assert.equal(r.added, 2);
  assert.equal(loadDb({ store, now: NOW }).device_id, local.device_id);
  // 旧备份带 device_id：忽略不克隆（merge+replace）
  const oldStyle = emptyDb('dev-old-backup-id', NOW);
  seedItem(oldStyle, '旧备份记忆', { id: 'mold' });
  for (const mode of ['merge', 'replace']) {
    const s2 = memStore();
    const l2 = loadDb({ store: s2, now: NOW });
    saveDb(l2, { store: s2, now: NOW });
    importBackup(forgedBackup(oldStyle), { mode, store: s2, now: NOW });
    assert.equal(loadDb({ store: s2, now: NOW }).device_id, l2.device_id, mode);
  }
});

test('对抗 R6 P2-3: previewBackup 与 import 计数一致（dry-run 清洗口径）', () => {
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '手动活跃记忆', { id: 'mactive', source: 'manual', status: 'active', version: 1 });
  seedItem(evil, '梦境候选记忆', { id: 'mcand', source: 'dream', status: 'active', version: 1 });
  seedItem(evil, '已过期记忆', {
    id: 'mexp', source: 'manual', status: 'active', version: 1,
    created: NOW - 86400e3, valid_until: NOW - 1000,
  });
  seedItem(evil, '已被取代记忆', { id: 'msup', source: 'manual', status: 'superseded', version: 1 });
  seedItem(evil, '重复旧版', { id: 'mdup', source: 'manual', status: 'active', version: 1 });
  seedItem(evil, '重复新版', { id: 'mdup', source: 'manual', status: 'active', version: 2 });
  seedItem(evil, '被忘掉的同文', { id: 'mother', source: 'manual', status: 'active', version: 9 });
  seedItem(evil, '毒化版本记忆', { id: 'mpoison', source: 'manual', status: 'active', version: 2_000_000 });
  evil.items.push({ id: 'mbad', text: '   ' }); // 清洗非法
  evil.tombstones.push({
    id: 'mgone', hash: itemHash('被忘掉的同文', 'mgone'),
    thash: memoryTextHashLocal('被忘掉的同文'), at: NOW, version: 10, origin: 'dev-evil',
  });
  evil.edges = [
    { from: 'mactive', to: 'mcand', rel: 'related', created: NOW },
    { from: 'mactive', to: 'mcand', rel: 'evil-rel', created: NOW },
    { from: 'mactive', to: 'mactive', rel: 'related', created: NOW },
  ];
  const text = forgedBackup(evil);

  // preview 不写存储（带 store 窥时钟也不动本地）
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  seedItem(local, '本地记忆', { id: 'mlocal' });
  saveDb(local, { store, now: NOW });
  const beforeRaw = store.get('sa_mem_v2');
  const preview = previewBackup(text, { store, now: NOW });
  assert.equal(store.get('sa_mem_v2'), beforeRaw, 'preview 只读不动本地');
  assert.equal(preview.kind, 'sa-memory-backup');
  assert.equal(preview.schema, 2);
  assert.equal(preview.exported_at, NOW);
  assert.equal(preview.checksumOk, true);
  // 落地口径：active=mactive+mdup，candidate=mcand（dream 强制），
  // expiredOrSuperseded=mexp+msup，invalid=重复1+墓碑挡1+毒化1+非法1
  assert.deepEqual(preview.counts, {
    items: 5, tombstones: 1, edges: 1,
    active: 2, candidate: 1, expiredOrSuperseded: 2, invalid: 4, trimmed: 0,
    soul: null, // 老备份无 soul 段明说
  });

  // replace 落地与 preview 逐项对账（空库时钟与 preview 同口径）
  const store2 = memStore();
  const r = importBackup(text, { mode: 'replace', store: store2, now: NOW });
  const db = loadDb({ store: store2, now: NOW });
  assert.equal(r.added, preview.counts.items);
  assert.equal(r.tombstoned, preview.counts.tombstones);
  assert.equal(r.skipped + r.rejected, preview.counts.invalid);
  assert.equal(r.rejected, 1);
  assert.equal(db.edges.length, preview.counts.edges);
  const byStatus = { active: 0, candidate: 0, other: 0 };
  for (const i of db.items) {
    if (i.status === 'active') byStatus.active++;
    else if (i.status === 'candidate') byStatus.candidate++;
    else byStatus.other++;
  }
  assert.equal(byStatus.active, preview.counts.active);
  assert.equal(byStatus.candidate, preview.counts.candidate);
  assert.equal(byStatus.other, preview.counts.expiredOrSuperseded);

  // 校验失败与 import 同口径 SaError
  const tampered = text.replace('手动活跃记忆', '被篡改的记忆');
  for (const fn of [() => previewBackup(tampered, { now: NOW }),
    () => importBackup(tampered, { store: memStore(), now: NOW })]) {
    assert.throws(fn, (e) => e instanceof SaError && e.code === ERR.IMPORT_INVALID);
  }
  assert.throws(() => previewBackup('{"kind":"other"}', { now: NOW }),
    (e) => e.code === ERR.IMPORT_INVALID);
});

test('对抗 R6 P2-5: created/updated 未来时间钳制 now+3h（条目/墓碑/edges）', () => {
  const TEN_YEARS = 10 * 365 * 86400e3;
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '未来记忆', {
    id: 'mfuture', source: 'manual', status: 'active', version: 1,
    created: NOW + TEN_YEARS, updated: NOW + TEN_YEARS,
    valid_from: NOW + TEN_YEARS, last_recalled: NOW + TEN_YEARS,
    history: [{ text: '旧文', at: NOW + TEN_YEARS, by: 'manual' }],
  });
  seedItem(evil, '正常记忆', { id: 'mnormal', version: 1 });
  evil.tombstones.push({ id: 'mt', hash: 'h', at: NOW + TEN_YEARS, version: 2, origin: 'dev-evil' });
  evil.edges = [{ from: 'mfuture', to: 'mnormal', rel: 'related', created: NOW + TEN_YEARS }];
  const cap = NOW + IMPORT_FUTURE_SKEW_MS;
  for (const mode of ['replace', 'merge']) {
    const store = memStore();
    importBackup(forgedBackup(evil), { mode, store, now: NOW });
    const db = loadDb({ store, now: NOW });
    const item = db.items.find((i) => i.id === 'mfuture');
    assert.equal(item.created, cap, mode);
    assert.equal(item.updated, cap, mode);
    assert.equal(item.valid_from, cap, mode);
    assert.equal(item.last_recalled, cap, mode);
    assert.equal(item.history[0].at, cap, mode);
    assert.equal(db.tombstones[0].at, cap, mode);
    assert.equal(db.edges[0].created, cap, mode);
    // 3h 内时钟偏差不钳
    const ok = emptyDb('dev-evil', NOW);
    seedItem(ok, '偏差内记忆', {
      id: 'mskew', version: 1, created: NOW + 3600e3, updated: NOW + 3600e3,
    });
    const s2 = memStore();
    importBackup(forgedBackup(ok), { mode, store: s2, now: NOW });
    assert.equal(loadDb({ store: s2, now: NOW }).items[0].created, NOW + 3600e3, mode);
  }
});

// ---------- R7 线2 对抗：备份往返不变量 / 导出值类型 / vu 钳 / 墓碑清同文 ----------

test('对抗 R7 P1-2: merge 累积 4000 墓碑/3000 边后 export→import 往返通且计数明说', () => {
  const store = memStore();
  const local = loadDb({ store, now: NOW });
  // 80 个端点条目供 3000 条 distinct 边（80*79=6320 对足够）
  for (let i = 0; i < 80; i++) seedItem(local, '端点记忆' + i, { id: 'me' + i, version: 1 });
  saveDb(local, { store, now: NOW });
  const pairs = [];
  for (let a = 0; a < 80 && pairs.length < 3000; a++) {
    for (let b = 0; b < 80 && pairs.length < 3000; b++) {
      if (a !== b) pairs.push([a, b]);
    }
  }
  // 分批 merge 累积（每批入境线内）：墓碑 2000+2000、边 1500+1500
  for (let batch = 0; batch < 2; batch++) {
    const other = emptyDb('dev-other', NOW);
    for (let i = 0; i < 80; i++) seedItem(other, '端点记忆' + i, { id: 'me' + i, version: 1 });
    other.tombstones = Array.from({ length: 2000 }, (_, i) => ({
      id: `mt${batch * 2000 + i}`, hash: 'h', at: NOW + batch * 2000 + i,
      version: batch * 2000 + i + 2, origin: 'dev-other',
    }));
    other.edges = pairs.slice(batch * 1500, batch * 1500 + 1500)
      .map(([a, b], i) => ({
        from: 'me' + a, to: 'me' + b, rel: 'related', created: NOW + batch * 1500 + i,
      }));
    importBackup(exportBackup(other, { now: NOW }), { mode: 'merge', store, now: NOW });
  }
  const db = loadDb({ store, now: NOW });
  // 生命周期上限已把库压在入境线内（保最新），prune 计数记 audit
  assert.equal(db.tombstones.length, BACKUP_LIMITS.maxTombstones);
  assert.equal(db.edges.length, BACKUP_LIMITS.maxEdges);
  assert.ok(db.tombstones.some((t) => t.id === 'mt3999'), '最新墓碑保留');
  assert.ok(!db.tombstones.some((t) => t.id === 'mt0'), '最旧墓碑 prune（防复活窗口外）');
  assert.ok(db.audit.some((a) => a.op === 'storage-lifecycle-prune'
    && /tombstones=/.test(a.detail)), 'prune 计数 audit 明说');
  // 自家备份往返：preview 不拒、replace 回空库 + merge 回本机都通
  const backup = exportBackup(db, { now: NOW });
  const preview = previewBackup(backup, { now: NOW });
  assert.equal(preview.counts.tombstones, BACKUP_LIMITS.maxTombstones);
  assert.equal(preview.counts.edges, BACKUP_LIMITS.maxEdges);
  assert.equal(preview.counts.items, 80);
  const fresh = memStore();
  const r = importBackup(backup, { mode: 'replace', store: fresh, now: NOW });
  assert.equal(r.added, 80);
  assert.equal(r.tombstoned, BACKUP_LIMITS.maxTombstones);
  assert.equal(loadDb({ store: fresh, now: NOW }).edges.length, BACKUP_LIMITS.maxEdges);
  const r2 = importBackup(backup, { mode: 'merge', store, now: NOW });
  assert.equal(r2.rejected, 0);
});

test('对抗 R7 P1-2: 存量超限库直导出自检裁剪记 meta，往返通（4000 墓碑/3000 边/2500 条）', () => {
  const db = emptyDb('dev-legacy', NOW);
  for (let i = 0; i < 80; i++) seedItem(db, '端点记忆' + i, { id: 'me' + i, version: 1 });
  for (let i = 0; i < 2420; i++) {
    seedItem(db, '已被取代的旧记忆' + i, {
      id: 'ms' + i, status: 'superseded', version: 1, updated: NOW + i,
    });
  }
  db.tombstones = Array.from({ length: 4000 }, (_, i) => ({
    id: 'mt' + i, hash: 'h', at: NOW + i, version: i + 2, origin: 'dev-legacy',
  }));
  const pairs = [];
  for (let a = 0; a < 80 && pairs.length < 3000; a++) {
    for (let b = 0; b < 80 && pairs.length < 3000; b++) {
      if (a !== b) pairs.push([a, b]);
    }
  }
  db.edges = pairs.map(([a, b], i) => ({
    from: 'me' + a, to: 'me' + b, rel: 'related', created: NOW + i,
  }));
  const backup = exportBackup(db, { now: NOW });
  const payload = JSON.parse(JSON.parse(backup).payload);
  assert.equal(payload.items.length, BACKUP_LIMITS.maxItems);
  assert.equal(payload.tombstones.length, BACKUP_LIMITS.maxTombstones);
  assert.equal(payload.edges.length, BACKUP_LIMITS.maxEdges);
  // 裁剪计数明说：条目 500（全 superseded，活条目零丢）、墓碑 2000、边 1000
  assert.equal(payload.meta.export_trimmed.items, 500);
  assert.equal(payload.meta.export_trimmed.live_items, 0);
  assert.equal(payload.meta.export_trimmed.tombstones, 2000);
  assert.equal(payload.meta.export_trimmed.edges, 1000);
  assert.ok(payload.items.some((i) => i.id === 'me0'), '活条目全保');
  assert.ok(payload.tombstones.some((t) => t.id === 'mt3999'), '最新墓碑保');
  assert.ok(!payload.tombstones.some((t) => t.id === 'mt0'), '最旧墓碑裁');
  const preview = previewBackup(backup, { now: NOW });
  assert.equal(preview.counts.trimmed, 3500);
  assert.equal(preview.exportTrimmed.tombstones, 2000);
  for (const mode of ['replace', 'merge']) {
    const store = memStore();
    const r = importBackup(backup, { mode, store, now: NOW });
    assert.equal(r.rejected, 0, mode);
    const back = loadDb({ store, now: NOW });
    assert.equal(back.tombstones.length, BACKUP_LIMITS.maxTombstones, mode);
    assert.ok(back.audit.some((a) => /export_trimmed=items:500/.test(a.detail)),
      `${mode} import audit 明说裁剪数`);
  }
});

test('对抗 R7 P1-2: 字节超限导出逐级舍弃自检（2000 长文条目往返通）', () => {
  const db = emptyDb('dev-fat', NOW);
  for (let i = 0; i < 2000; i++) {
    seedItem(db, 'x'.repeat(1900) + i, {
      id: 'mf' + i, version: 1, updated: NOW + i,
      vec: { model: 'bge', dim: 512, q: 'i8', d: Buffer.alloc(512).toString('base64') },
      history: [{ text: 'y'.repeat(1000), at: NOW, by: 'manual' }],
    });
  }
  const backup = exportBackup(db, { now: NOW });
  const payloadStr = JSON.parse(backup).payload;
  assert.ok(Buffer.byteLength(payloadStr, 'utf8') <= BACKUP_LIMITS.maxPayloadBytes,
    'payload 压回入境字节线内');
  const payload = JSON.parse(payloadStr);
  assert.ok(payload.meta.export_trimmed, '裁剪计数明说');
  assert.ok(payload.meta.export_trimmed.history_entries > 0
    || payload.meta.export_trimmed.vec > 0
    || payload.meta.export_trimmed.items > 0, '舍弃序计数在场');
  const store = memStore();
  const r = importBackup(backup, { mode: 'replace', store, now: NOW });
  assert.ok(r.added > 0 && r.added <= 2000);
  assert.equal(loadDb({ store, now: NOW }).items.length, r.added);
});

test('对抗 R7 P1-2: saveDb 生命周期 prune（墓碑/边/非活条目超限保最新+ audit）', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  seedItem(db, '甲记忆', { id: 'ma' });
  seedItem(db, '乙记忆', { id: 'mb' });
  for (let i = 0; i < 2100; i++) {
    seedItem(db, '旧取代记忆' + i, { id: 'ms' + i, status: 'superseded', updated: NOW + i });
  }
  db.tombstones = Array.from({ length: 2500 }, (_, i) => ({
    id: 'mt' + i, hash: 'h', at: NOW + i, version: i + 1, origin: db.device_id,
  }));
  db.edges = Array.from({ length: 2500 }, (_, i) => ({
    from: 'ma', to: 'mb', rel: 'related', created: NOW + i,
  })); // 重复三元组去重后 1 条
  saveDb(db, { store, now: NOW });
  assert.equal(db.items.length, STORAGE_LIMITS.maxTotalItems);
  assert.ok(db.items.some((i) => i.id === 'ma' && i.status === 'active'), '活条目不被 prune');
  assert.equal(db.tombstones.length, STORAGE_LIMITS.maxTombstones);
  assert.ok(db.tombstones.some((t) => t.id === 'mt2499'));
  assert.equal(db.edges.length, 1);
  assert.ok(db.audit.some((a) => a.op === 'storage-lifecycle-prune'));
  // 落盘后导出往返通
  const backup = exportBackup(loadDb({ store, now: NOW }), { now: NOW });
  assert.equal(previewBackup(backup, { now: NOW }).counts.trimmed, 0);
});

test('对抗 R7 P1-2: version 超空库入境窗导出保序重编号，空库 restore 不拒条', () => {
  const db = emptyDb('dev-old', NOW);
  seedItem(db, '高版本记忆', { id: 'mhi', version: 2_000_000 });
  seedItem(db, '更高版本记忆', { id: 'mhi2', version: 2_000_005 });
  db.tombstones.push({ id: 'mt', hash: 'h', at: NOW, version: 2_000_003, origin: 'dev-old' });
  db.lamport = 2_000_005;
  const backup = exportBackup(db, { now: NOW });
  const payload = JSON.parse(JSON.parse(backup).payload);
  assert.equal(payload.meta.export_trimmed.version_renumbered, 3);
  const byId = Object.fromEntries(payload.items.map((i) => [i.id, i]));
  assert.ok(byId.mhi.version < payload.tombstones[0].version
    && payload.tombstones[0].version < byId.mhi2.version, '相对序保真');
  const store = memStore();
  const r = importBackup(backup, { mode: 'replace', store, now: NOW });
  assert.equal(r.added, 2);
  assert.equal(r.rejected, 0);
});

test('对抗 R7 N3: 导出白名单验值类型，嵌套对象不原样导出且计数', () => {
  const db = emptyDb('dev-x', NOW);
  seedItem(db, '正常记忆喜欢冰美式', {
    id: 'mok',
    evidence: { otp: 'planted-otp-value', pin: 'planted-pin-value' },
    cluster: { pin: 'planted-cluster-pin' },
    flags: [{ seed: 'planted-flag-seed' }, 'normal-flag'],
    conflict_with: [{ private: 'planted-conflict-private' }],
    hits: { otp: 'planted-hits-otp' },
    valid_until: { otp: 'planted-vu-otp' },
    history: [{ text: { otp: 'planted-history-otp' }, at: NOW, by: 'manual' }],
    evidence_ledger: [{ source: { otp: 'planted-ledger-otp' }, day: '2026-12-21', via: 'admit' }],
  });
  seedItem(db, '占位', { id: 'mtext' });
  db.items[1].text = { otp: 'planted-text-otp' }; // text 非标量整条丢弃
  db.audit.push({ at: NOW, op: 'x', id: null, detail: { otp: 'planted-audit-otp' } });
  db.meta.migrated_from = { pin: 'planted-meta-pin' };
  db.tombstones.push({
    id: 'mt', hash: { otp: 'planted-tomb-otp' }, at: NOW, version: 2, origin: 'dev-x',
  });
  const backup = exportBackup(db, { now: NOW });
  for (const planted of ['planted-otp-value', 'planted-pin-value', 'planted-cluster-pin',
    'planted-flag-seed', 'planted-conflict-private', 'planted-hits-otp',
    'planted-vu-otp', 'planted-history-otp', 'planted-ledger-otp',
    'planted-text-otp', 'planted-audit-otp', 'planted-meta-pin', 'planted-tomb-otp']) {
    assert.ok(!backup.includes(planted), `${planted} 外泄`);
  }
  const payload = JSON.parse(JSON.parse(backup).payload);
  assert.equal(payload.items.length, 1, 'text 非标量条目丢弃');
  const it = payload.items[0];
  assert.equal(typeof it.text, 'string');
  assert.equal('evidence' in it, false, 'evidence 对象丢弃不原样导出');
  assert.equal(it.cluster, null);
  assert.deepEqual(it.flags, ['normal-flag']);
  assert.deepEqual(it.conflict_with, []);
  assert.equal(it.valid_until, 0, '非法 vu fail-closed 已过期，不洗永生');
  assert.deepEqual(it.history, []);
  assert.equal(payload.audit.at(-1).detail, null);
  assert.equal(payload.meta.migrated_from, null);
  assert.ok(payload.meta.export_trimmed.sanitized_fields >= 8, '清洗计数明说');
  assert.equal(payload.meta.export_trimmed.items, 1);
  // 清洗后备份仍可导入
  const store = memStore();
  const r = importBackup(backup, { mode: 'merge', store, now: NOW });
  assert.equal(r.added, 1);
  // superseded_by 不被 seed 正则误伤
  const db2 = emptyDb('dev-x', NOW);
  seedItem(db2, '被取代记忆', { id: 'msup', status: 'superseded', superseded_by: 'mnew' });
  const payload2 = JSON.parse(JSON.parse(exportBackup(db2, { now: NOW })).payload);
  assert.equal(payload2.items[0].superseded_by, 'mnew');
});

test('对抗 R7 P2: valid_until 远期钳制 now+5y（入境/导出/迁移同口径），窗口内保真', () => {
  const DAY = 86400e3;
  const evil = emptyDb('dev-evil', NOW);
  seedItem(evil, '十年后才过期的事实', {
    id: 'mfar', source: 'manual', created: NOW, valid_until: NOW + 10 * 365 * DAY, hits: 1e15,
  });
  seedItem(evil, '一年后过期的证件', {
    id: 'mnear', source: 'manual', created: NOW, valid_until: NOW + 365 * DAY,
  });
  for (const mode of ['replace', 'merge']) {
    const store = memStore();
    importBackup(forgedBackup(evil), { mode, store, now: NOW });
    const byId = Object.fromEntries(loadDb({ store, now: NOW }).items.map((i) => [i.id, i]));
    assert.equal(byId.mfar.valid_until, NOW + VALID_UNTIL_MAX_HORIZON_MS, mode);
    assert.equal(byId.mfar.status, 'active', mode);
    assert.equal(byId.mfar.hits, 1_000_000, `${mode} hits 钳上限`);
    assert.equal(byId.mnear.valid_until, NOW + 365 * DAY, `${mode} 窗口内保真`);
  }
  // 导出侧预钳：备份文件本身不带 +10y
  const payload = JSON.parse(JSON.parse(exportBackup(evil, { now: NOW })).payload);
  assert.equal(payload.items.find((i) => i.id === 'mfar').valid_until,
    NOW + VALID_UNTIL_MAX_HORIZON_MS);
  // 迁移同口径
  const raw = JSON.stringify({
    items: [{
      id: 'mmig', text: '迁移远期事实', source: '手动', status: 'active',
      created: NOW, updated: NOW, valid_until: NOW + 10 * 365 * DAY,
    }],
    tombstones: [],
  });
  const migrated = migrateV1(raw, { deviceId: 'dev-t', now: NOW });
  assert.equal(migrated.items[0].valid_until, NOW + VALID_UNTIL_MAX_HORIZON_MS);
});

test('对抗 R7 P2: 入境墓碑清本地异 id 同文既存条目（不与墓碑共存召回）', () => {
  const store = memStore();
  const db = loadDb({ store, now: NOW });
  const goneText = '被忘掉的同文内容';
  seedItem(db, goneText, { id: 'mlocal-copy', version: 99 }); // 异 id 同文存量
  seedItem(db, '被忘掉的同文内容。', { id: 'mlocal-punct', version: 98 }); // 标点变体同 thash
  seedItem(db, '无关的保留记忆', { id: 'mkeep', version: 1, conflict_with: ['mlocal-copy'] });
  saveDb(db, { store, now: NOW });

  const other = emptyDb('dev-other', NOW);
  other.tombstones.push({
    id: 'mgone', hash: itemHash(goneText, 'mgone'),
    thash: memoryTextHashLocal(goneText), at: NOW, version: 5, origin: 'dev-other',
  });
  const r = importBackup(exportBackup(other, { now: NOW }), { mode: 'merge', store, now: NOW });
  assert.equal(r.tombstoned, 2, '异 id 同文两副本全清计数');
  const back = loadDb({ store, now: NOW });
  assert.deepEqual(back.items.map((i) => i.id), ['mkeep']);
  assert.ok(back.tombstones.some((t) => t.id === 'mgone'), '墓碑落账');
  assert.deepEqual(back.items[0].conflict_with, [], '悬空 conflict 引用收口');
  // 同 id 异文高 version 本地新建不被旧墓碑误删（version 裁决不变）
  const store2 = memStore();
  const db2 = loadDb({ store: store2, now: NOW });
  seedItem(db2, '墓碑后新建的异文', { id: 'mgone', version: 99 });
  saveDb(db2, { store: store2, now: NOW });
  importBackup(exportBackup(other, { now: NOW }), { mode: 'merge', store: store2, now: NOW });
  assert.ok(loadDb({ store: store2, now: NOW }).items
    .some((i) => i.id === 'mgone' && i.text === '墓碑后新建的异文'));
});
