// 导出稳定性线（2026-12-26）：soul+记忆一并完整、导出自检回读、
// soul 裁剪明说、坏段整包拒绝、soul 写失败回滚、特殊字符/大库往返。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createStorage, loadDb, saveDb, emptyDb, exportBackup, importBackup,
  previewBackup, itemHash, BACKUP_MAX_OUTER_BYTES,
} from '../src/modules/storage.js';
import {
  collectSoul, applySoul, SOUL_KEYS,
} from '../src/modules/soul-backup.js';

const NOW = 1_800_000_000_000;
const img = (n, ch = 'A') => 'data:image/jpeg;base64,' + ch.repeat(n);
const memKv = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
};
function seedDb(store, texts) {
  const db = loadDb({ store, now: NOW });
  texts.forEach((text, i) => {
    const id = `seed-${i}`;
    db.items.push({
      id, text, kind: 'fact', source: 'manual', status: 'active',
      confidence: 0.95, verified: true, cluster: null, created: NOW,
      updated: NOW, valid_from: NOW, valid_until: null, supersedes: null,
      superseded_by: null, conflict_with: [], evidence: 1, evidence_days: [],
      hits: 0, last_recalled: null, vec: null, flags: [], history: [],
      version: 1, origin: db.device_id, hash: itemHash(text, id),
    });
  });
  saveDb(db, { store, now: NOW });
  return db;
}
function soulStorageFixture() {
  return memKv({
    [SOUL_KEYS.avatar]: JSON.stringify({
      v: 1, presetId: 'custom_abc123', assistantKind: 'preset',
      customSrc: img(1000),
      generated: [{ id: 'g1', src: img(2000), at: NOW, prompt: '海边', origin: '' }],
      generatedId: 'g1', photoSrc: img(3000, 'P'), photoConsentAt: NOW,
      userName: '老李', userKind: 'custom', userPresetId: 'peach',
      userCustomSrc: img(500), userGeneratedSrc: '',
      personaTexts: { xiaotao: '小桃专属人设文本', custom_abc123: '新朋友人设' },
    }),
    [SOUL_KEYS.customPersonas]: JSON.stringify({
      personas: [{
        id: 'custom_abc123', name: '小小飞', concept: '剑修少女',
        appearance: '白衣长剑', personality: '灵动', relationship: '搭子',
        voiceStyle: 'sweet', image: img(5000),
        personaText: '你是小小飞，api_key=sk-1234567890abcdef1234567890 不要外泄',
        source: 'chat', recommendedTheme: 'xiaotao', aiGenerated: true,
        createdAt: NOW,
      }],
      drafts: [{ id: 'draft_1', status: 'preview_ready' }],
    }),
    [SOUL_KEYS.systemPrompt]: JSON.stringify({
      v: 2, overrides: { xiaotao: '我的系统提示词覆盖' },
    }),
    [SOUL_KEYS.intimacyMode]: JSON.stringify({
      v: 2, modes: { xiaotao: 'companion', lanjie: 'assistant' },
    }),
    [SOUL_KEYS.intimacy]: JSON.stringify({
      v: 1, personas: { xiaotao: { score: 88, turns: 40, facts: 4, updatedAt: NOW } },
    }),
    'sec:llm_cfg': JSON.stringify({ key: 'sk-never-export-this' }),
  });
}

test('soul+记忆一并导出：预览计数齐、凭据/照片原图/草稿不进备份', () => {
  const store = createStorage({});
  const db = seedDb(store, ['喜欢冰美式']);
  const soulKv = soulStorageFixture();
  const text = exportBackup(db, { now: NOW, soul: collectSoul(soulKv) });
  assert.ok(!text.includes('sk-never-export-this'), '凭据键永不读');
  assert.ok(!text.includes('sk-1234567890abcdef'), '人设文本里的 key 被 redact');
  assert.ok(!text.includes(img(3000, 'P')), '照片原图不进备份');
  assert.ok(!text.includes('draft_1'), '未入库草稿不进备份');
  const preview = previewBackup(text, { now: NOW });
  assert.equal(preview.counts.items, 1);
  assert.equal(preview.counts.soul.custom_personas, 1);
  assert.equal(preview.counts.soul.persona_texts, 2);
  assert.equal(preview.counts.soul.prompt_overrides, 1);
  assert.equal(preview.counts.soul.images, 4); // custom+generated+user+persona
  assert.equal(preview.counts.soul.intimacy_personas, 1);
  assert.equal(preview.checksumOk, true);
});

test('soul 往返：导入空机完整恢复（形象图/人设/覆盖/模式/亲密度）', () => {
  const storeA = createStorage({});
  const db = seedDb(storeA, ['记忆一']);
  const text = exportBackup(db, { now: NOW, soul: collectSoul(soulStorageFixture()) });
  const storeB = createStorage({});
  const soulB = memKv();
  const r = importBackup(text, {
    mode: 'merge', store: storeB, now: NOW, soulStorage: soulB,
  });
  assert.equal(r.added, 1);
  assert.equal(r.soul.custom_personas, 1);
  assert.equal(r.soul.added_personas, 1);
  const avatar = JSON.parse(soulB.getItem(SOUL_KEYS.avatar));
  assert.equal(avatar.presetId, 'custom_abc123');
  assert.equal(avatar.personaTexts.xiaotao, '小桃专属人设文本');
  assert.equal(avatar.generated[0].src, img(2000));
  assert.equal(avatar.photoSrc, '', '照片原图不随备份回来');
  const personas = JSON.parse(soulB.getItem(SOUL_KEYS.customPersonas));
  assert.equal(personas.personas[0].image, img(5000));
  assert.deepEqual(personas.drafts, []);
  assert.equal(JSON.parse(soulB.getItem(SOUL_KEYS.systemPrompt))
    .overrides.xiaotao, '我的系统提示词覆盖');
  assert.equal(JSON.parse(soulB.getItem(SOUL_KEYS.intimacyMode))
    .modes.xiaotao, 'companion');
  assert.equal(JSON.parse(soulB.getItem(SOUL_KEYS.intimacy))
    .personas.xiaotao.score, 88);
  assert.equal(loadDb({ store: storeB, now: NOW }).items.length, 1);
});

test('soul merge 不顶本机、replace 整段替换且保留本机草稿', () => {
  const storeA = createStorage({});
  const text = exportBackup(seedDb(storeA, ['x']),
    { now: NOW, soul: collectSoul(soulStorageFixture()) });
  const localSoul = () => memKv({
    [SOUL_KEYS.avatar]: JSON.stringify({
      v: 1, presetId: 'lanjie', personaTexts: { xiaotao: '本机改过的人设' },
      generated: [], photoSrc: img(777, 'P'), photoConsentAt: NOW,
    }),
    [SOUL_KEYS.customPersonas]: JSON.stringify({
      personas: [], drafts: [{ id: 'draft_local', status: 'proposed' }],
    }),
  });
  const mergeKv = localSoul();
  importBackup(text, {
    mode: 'merge', store: createStorage({}), now: NOW, soulStorage: mergeKv,
  });
  let avatar = JSON.parse(mergeKv.getItem(SOUL_KEYS.avatar));
  assert.equal(avatar.presetId, 'lanjie', 'merge 不切本机当前形象');
  assert.equal(avatar.personaTexts.xiaotao, '本机改过的人设', 'merge 不顶人设');
  assert.equal(avatar.personaTexts.custom_abc123, '新朋友人设', 'merge 补缺');
  assert.equal(avatar.photoSrc, img(777, 'P'), 'merge 不碰本机照片原图');

  const replaceKv = localSoul();
  importBackup(text, {
    mode: 'replace', store: createStorage({}), now: NOW, soulStorage: replaceKv,
  });
  avatar = JSON.parse(replaceKv.getItem(SOUL_KEYS.avatar));
  assert.equal(avatar.presetId, 'custom_abc123');
  assert.equal(avatar.personaTexts.xiaotao, '小桃专属人设文本');
  assert.equal(avatar.photoSrc, img(777, 'P'), 'replace 也不删本机照片原图');
  const personas = JSON.parse(replaceKv.getItem(SOUL_KEYS.customPersonas));
  assert.equal(personas.drafts[0].id, 'draft_local', '本机草稿保留');
});

test('老备份无 soul 段：预览明说 null、导入不动本机 soul', () => {
  const storeA = createStorage({});
  const text = exportBackup(seedDb(storeA, ['旧备份记忆']), { now: NOW });
  assert.equal(previewBackup(text, { now: NOW }).counts.soul, null);
  const soulKv = soulStorageFixture();
  const before = soulKv.getItem(SOUL_KEYS.avatar);
  const r = importBackup(text, {
    mode: 'replace', store: createStorage({}), now: NOW, soulStorage: soulKv,
  });
  assert.equal(r.soul, null);
  assert.equal(soulKv.getItem(SOUL_KEYS.avatar), before);
});

test('soul 段被篡改/截断：整包拒绝，本地记忆与 soul 都不动', () => {
  const storeA = createStorage({});
  const text = exportBackup(seedDb(storeA, ['完整记忆']),
    { now: NOW, soul: collectSoul(soulStorageFixture()) });
  const tampered = text.replace('小桃专属人设文本', '被篡改的人设文本');
  assert.notEqual(tampered, text);
  assert.throws(() => previewBackup(tampered, { now: NOW }), /soul.*checksum/);
  const storeB = createStorage({});
  seedDb(storeB, ['本机记忆']);
  const soulB = soulStorageFixture();
  const avatarBefore = soulB.getItem(SOUL_KEYS.avatar);
  assert.throws(() => importBackup(tampered, {
    mode: 'replace', store: storeB, now: NOW, soulStorage: soulB,
  }), /checksum/);
  assert.equal(loadDb({ store: storeB, now: NOW }).items[0].text, '本机记忆');
  assert.equal(soulB.getItem(SOUL_KEYS.avatar), avatarBefore);
  // 文件截断（分享/落盘半成品）同样拒绝
  assert.throws(() => previewBackup(text.slice(0, text.length - 100),
    { now: NOW }), /JSON|checksum|格式/);
});

test('soul 超预算裁剪：外层不超入境帽、裁剪计数明说、记忆不因此少', () => {
  const store = createStorage({});
  const db = seedDb(store, ['核心记忆不能少']);
  const personas = Array.from({ length: 16 }, (_, i) => ({
    id: `custom_big${i}`, name: `形象${i}`, concept: '构思', appearance: '外貌',
    personality: '性格', relationship: '', voiceStyle: 'sweet',
    image: img(1_100_000), personaText: `人设${i}`, source: 'chat',
    recommendedTheme: 'xiaotao', aiGenerated: true, createdAt: NOW + i,
  }));
  const soulKv = memKv({
    [SOUL_KEYS.customPersonas]: JSON.stringify({ personas, drafts: [] }),
    [SOUL_KEYS.avatar]: JSON.stringify({
      v: 1, presetId: 'xiaotao', personaTexts: { xiaotao: '文本永不裁' },
      generated: [],
    }),
  });
  const text = exportBackup(db, { now: NOW, soul: collectSoul(soulKv) });
  assert.ok(Buffer.byteLength(text) <= BACKUP_MAX_OUTER_BYTES,
    `外层 ${Buffer.byteLength(text)} 不超帽`);
  const preview = previewBackup(text, { now: NOW });
  assert.equal(preview.counts.items, 1, '记忆不因 soul 裁剪而少');
  assert.ok(preview.counts.soul.trimmed.custom_personas > 0, '裁剪计数明说');
  assert.ok(preview.counts.soul.custom_personas < 16);
  assert.equal(preview.counts.soul.persona_texts, 1, '文本永不裁');
  const r = importBackup(text, {
    mode: 'merge', store: createStorage({}), now: NOW, soulStorage: memKv(),
  });
  assert.equal(r.added, 1);
  assert.ok(r.soul.custom_personas > 0, '裁剪后仍可导入恢复');
});

test('特殊字符往返：emoji/引号/反斜杠/行分隔/2000字截断不劈代理对', () => {
  const store = createStorage({});
  const tricky = '咖啡☕ "引号" \\反斜杠\n换行\u2028行分隔 \t制表 <tag> &amp;';
  const long = 'a'.repeat(1999) + '😀尾巴';
  const db = seedDb(store, [tricky, long]);
  const text = exportBackup(db, { now: NOW });
  // 模拟原生文件 utf8 落盘+回读
  const written = Buffer.from(text, 'utf8').toString('utf8');
  assert.equal(previewBackup(written, { now: NOW }).counts.items, 2);
  const storeB = createStorage({});
  importBackup(written, { mode: 'replace', store: storeB, now: NOW });
  const items = loadDb({ store: storeB, now: NOW }).items;
  assert.equal(items.find((i) => i.id === 'seed-0').text, tricky);
  const longOut = items.find((i) => i.id === 'seed-1').text;
  assert.ok(!/[\ud800-\udbff]$/.test(longOut), '截断不留孤代理');
  assert.equal(longOut.length, 1999);
});

test('大库往返：2000 条导出→预览→replace 导入计数一致', () => {
  const db = emptyDb('dev-big', NOW);
  db.items = Array.from({ length: 2000 }, (_, i) => ({
    id: `m${i}`, text: `记忆条目${i} ` + 'x'.repeat(300), kind: 'fact',
    source: 'manual', status: 'active', confidence: 0.9, created: NOW,
    updated: NOW + i, version: i + 1, history: [], evidence_ledger: [],
  }));
  const t0 = Date.now();
  const text = exportBackup(db, { now: NOW, soul: collectSoul(soulStorageFixture()) });
  const preview = previewBackup(text, { now: NOW });
  assert.equal(preview.counts.items, 2000);
  assert.equal(preview.counts.soul.custom_personas, 1);
  const storeB = createStorage({});
  const r = importBackup(text, {
    mode: 'replace', store: storeB, now: NOW, soulStorage: memKv(),
  });
  assert.equal(r.added, 2000);
  assert.equal(loadDb({ store: storeB, now: NOW }).items.length, 2000);
  assert.ok(Date.now() - t0 < 15000, '大库往返不超时');
});

test('soul 写失败回滚：记忆已导入明说、soul 回到导入前、可重试', () => {
  const storeA = createStorage({});
  const text = exportBackup(seedDb(storeA, ['记忆先落地']),
    { now: NOW, soul: collectSoul(soulStorageFixture()) });
  const soulB = soulStorageFixture();
  const before = new Map(soulB._map);
  let writes = 0;
  const flaky = {
    getItem: soulB.getItem,
    removeItem: soulB.removeItem,
    setItem: (k, v) => {
      writes++;
      if (writes === 3) throw new Error('QuotaExceededError');
      soulB.setItem(k, v);
    },
  };
  const storeB = createStorage({});
  const r = importBackup(text, {
    mode: 'merge', store: storeB, now: NOW, soulStorage: flaky,
  });
  assert.equal(r.added, 1, '记忆已导入');
  assert.equal(r.soul, null);
  assert.match(r.soul_error, /回滚|存储空间/);
  for (const [k, v] of before) {
    assert.equal(soulB.getItem(k), v, `${k} 回滚到导入前`);
  }
  // 重试（存储恢复）补 soul 成功
  const r2 = importBackup(text, {
    mode: 'merge', store: storeB, now: NOW, soulStorage: soulB,
  });
  assert.ok(r2.soul.custom_personas >= 1);
});

test('collectSoul 兼容旧格式：全局提示词/模式字符串归默认 bot', () => {
  const kv = memKv({
    [SOUL_KEYS.systemPrompt]: '旧版全局提示词',
    [SOUL_KEYS.intimacyMode]: 'companion',
  });
  const soul = collectSoul(kv);
  assert.equal(soul.prompt_overrides.xiaotao, '旧版全局提示词');
  assert.equal(soul.intimacy_modes.xiaotao, 'companion');
  assert.equal(collectSoul(memKv()), null, '无 soul 数据返回 null 不产空段');
});

test('applySoul 无存储明说抛错，不假报恢复', () => {
  const soul = collectSoul(soulStorageFixture());
  assert.throws(() => applySoul(null, soul, 'merge'), /存储不可用/);
});
