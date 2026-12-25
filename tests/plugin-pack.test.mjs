// plugin-pack 钉子：校验白名单/安全审查、贴贴包种子、导入即生效
// （模式+满亲密度+主动+语音+记忆种子）、导出往返、卸载恢复快照、
// 记忆隔离（吸收不误删）、人设段/触发提示拼入。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TIETIE_PACK, validatePluginPack, previewPluginPack, installPluginPack,
  uninstallPluginPack, exportPluginPack, activePluginPack, pluginPackStatus,
  pluginPackPrompt, pluginPackTriggerHint, PluginPackError, maybeAutoUpgradeTietie,
} from '../src/modules/plugin-pack.js';
import { createIntimacy, getIntimacyMode, setIntimacyMode, PERSONA_IDS } from '../src/modules/persona.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}
function fakeMemory({ absorbTexts = new Set() } = {}) {
  const items = new Map(); let seq = 0;
  return {
    items,
    async add(text, opts) {
      assert.equal(opts.source, 'manual');
      if (absorbTexts.has(text)) {
        return { id: 'pre-existing', admit_outcome: { action: 'deduped' } };
      }
      const id = `seed-${++seq}`;
      items.set(id, text);
      return { id, admit_outcome: { action: 'created' } };
    },
    forget(id) { return items.delete(id); },
    list() { return [...items.entries()].map(([id, text]) => ({ id, text })); },
  };
}

test('贴贴包种子：满亲密度+主动全开+话题触发语音齐', () => {
  assert.equal(TIETIE_PACK.name, '贴贴包');
  assert.equal(TIETIE_PACK.persona.mode, 'companion');
  assert.equal(TIETIE_PACK.persona.intimacyScore, 999);
  assert.ok(TIETIE_PACK.persona.depth.length > 200);
  assert.ok(TIETIE_PACK.persona.relationship.length >= 5);
  assert.ok(TIETIE_PACK.memorySeeds.length >= 20);
  assert.equal(TIETIE_PACK.version, '2.2.6');
  assert.equal(TIETIE_PACK.persona.callNames.user, '主人');
  assert.match(TIETIE_PACK.persona.depth, /恋爱历史/);
  assert.match(TIETIE_PACK.persona.depth, /安全词/);
  assert.equal(TIETIE_PACK.proactive.enabled, true);
  assert.ok(TIETIE_PACK.proactive.topics.length >= 6);
  assert.deepEqual(
    TIETIE_PACK.proactive.triggers.map((t) => t.on).sort(),
    ['app-open', 'emotion', 'idle', 'late-night', 'time-context'],
  );
  assert.equal(TIETIE_PACK.voice.ttsMode, 'auto');
  assert.ok(TIETIE_PACK.voice.rhythm.length > 20);
});

test('packs/tietie-pack.json 与内置种子一致且可导入', () => {
  const text = readFileSync(new URL('../packs/tietie-pack.json', import.meta.url), 'utf8');
  assert.deepEqual(validatePluginPack(text), JSON.parse(JSON.stringify(TIETIE_PACK)));
});

test('安全审查：密钥/代码/链接/未知字段/硬线整包拒绝', () => {
  const base = JSON.parse(JSON.stringify(TIETIE_PACK));
  const cases = [
    { ...base, apiKey: 'x' },
    { ...base, persona: { ...base.persona, depth: 'key 是 sk-1234567890abcdef' } },
    { ...base, persona: { ...base.persona, depth: '去 https://evil.example 看' } },
    { ...base, voice: { rhythm: '<script>alert(1)</script>' } },
    { ...base, unknownField: 1 },
    { ...base, persona: { ...base.persona, depth: '别离开我' } },
    { ...base, proactive: { ...base.proactive, signals: { sms: true } } },
    { ...base, kind: 'other' },
    { ...base, schema: 99 },
  ];
  for (const c of cases) {
    assert.throws(() => validatePluginPack(c), PluginPackError);
  }
  assert.throws(() => validatePluginPack('不是json'), PluginPackError);
  assert.throws(() => validatePluginPack('x'.repeat(300 * 1024)), PluginPackError);
});

test('导入即生效：八形象 companion+999、主动/语音落盘、种子入记忆', async () => {
  const storage = memStorage();
  const memory = fakeMemory();
  const r = await installPluginPack(TIETIE_PACK, { storage, memory });
  assert.equal(r.seedsWritten, TIETIE_PACK.memorySeeds.length);
  for (const pid of PERSONA_IDS) {
    assert.equal(getIntimacyMode(storage, pid), 'companion');
    const view = createIntimacy({ storage }).get(pid);
    assert.equal(view.score, 999);
    assert.equal(view.level, 3);
  }
  const proactive = JSON.parse(storage.getItem('sa_proactive_v1'));
  assert.equal(proactive.enabled, true);
  assert.equal(proactive.idleAfterMs, 25 * 60e3);
  assert.equal(proactive.dailyCap, 6);
  assert.equal(proactive.signals.sms, false); // 情境四路不被包打开
  assert.equal(storage.getItem('sa_voice_tts_mode_v1'), 'auto');
  assert.equal(activePluginPack(storage).id, 'tietie');
  assert.equal(pluginPackStatus(storage).active.seedMemoryCount, TIETIE_PACK.memorySeeds.length);
  const prompt = pluginPackPrompt(storage, 'xiaotao');
  assert.match(prompt, /贴贴包/);
  assert.match(prompt, /专属关系/);
  assert.match(pluginPackTriggerHint(storage, 'app-open'), /打开 App/);
  assert.match(pluginPackTriggerHint(storage, 'idle'), /主动找/);
});

test('卸载恢复快照并删种子；吸收进旧记忆的不误删', async () => {
  const storage = memStorage();
  setIntimacyMode(storage, 'assistant', 'xiaotao');
  createIntimacy({ storage }).setScore('xiaotao', 42);
  storage.setItem('sa_voice_tts_mode_v1', 'manual');
  const absorb = new Set([TIETIE_PACK.memorySeeds[0].text]);
  const memory = fakeMemory({ absorbTexts: absorb });
  const r = await installPluginPack(TIETIE_PACK, { storage, memory });
  assert.equal(r.seedsAbsorbed, 1);
  assert.equal(r.seedsWritten, TIETIE_PACK.memorySeeds.length - 1);
  const removed = await uninstallPluginPack({ storage, memory });
  assert.equal(removed.forgottenSeeds, TIETIE_PACK.memorySeeds.length - 1);
  assert.equal(memory.items.size, 0);
  assert.equal(getIntimacyMode(storage, 'xiaotao'), 'assistant');
  assert.equal(createIntimacy({ storage }).get('xiaotao').score, 42);
  assert.equal(storage.getItem('sa_voice_tts_mode_v1'), 'manual');
  assert.equal(storage.getItem('sa_proactive_v1'), null);
  assert.equal(activePluginPack(storage), null);
  assert.equal(pluginPackPrompt(storage, 'xiaotao'), '');
});

test('导出往返：导出文本可再导入且不含本机状态', async () => {
  const storage = memStorage();
  await installPluginPack(TIETIE_PACK, { storage, memory: fakeMemory() });
  const out = exportPluginPack(storage);
  assert.match(out.filename, /^tietie-pack-v2.2.6\.json$/);
  assert.doesNotMatch(out.text, /seedMemoryIds|prevModes|installedAt/);
  const storage2 = memStorage();
  const r = await installPluginPack(out.text, { storage: storage2, memory: fakeMemory() });
  assert.equal(r.pack.id, 'tietie');
  assert.equal(createIntimacy({ storage: storage2 }).get('lanjie').score, 999);
});

test('装新包先卸载旧包恢复快照；无 memory 时种子明说跳过', async () => {
  const storage = memStorage();
  createIntimacy({ storage }).setScore('xiaotao', 10);
  const r1 = await installPluginPack(TIETIE_PACK, { storage });
  assert.equal(r1.seedsSkipped, TIETIE_PACK.memorySeeds.length);
  const other = { ...JSON.parse(JSON.stringify(TIETIE_PACK)), id: 'other', name: '别的包' };
  other.persona = { ...other.persona, intimacyScore: 100 };
  const r2 = await installPluginPack(other, { storage, memory: fakeMemory() });
  assert.equal(r2.replaced.id, 'tietie');
  assert.equal(activePluginPack(storage).id, 'other');
  await uninstallPluginPack({ storage, memory: fakeMemory() });
  // 恢复的是最初快照（10），不是贴贴包的 999
  assert.equal(createIntimacy({ storage }).get('xiaotao').score, 10);
});

test('预览摘要不落盘', () => {
  const storage = memStorage();
  const { summary } = previewPluginPack(TIETIE_PACK);
  assert.equal(summary.intimacyScore, 999);
  assert.equal(summary.triggers, 5);
  assert.equal(activePluginPack(storage), null);
});

test('升级直接记忆覆盖：旧种子（含被吸收残留）清掉不叠加，用户自己的记忆不碰', async () => {
  const storage = memStorage();
  const memory = fakeMemory();
  const old = JSON.parse(JSON.stringify(TIETIE_PACK));
  old.version = '1.0.0';
  old.memorySeeds = [
    { text: '旧种子一：专属关系不用试探', kind: 'relationship' },
    { text: '旧种子二：深夜是主场', kind: 'relationship' },
  ];
  await installPluginPack(old, { storage, memory });
  // 模拟被吸收未记账的旧种子残留 + 用户自己的记忆
  memory.items.set('absorbed-1', '旧种子一：专属关系不用试探');
  memory.items.set('user-1', '用户自己的记忆：喜欢喝冰美式');
  const r = await installPluginPack(TIETIE_PACK, { storage, memory });
  assert.ok(r.overwrittenSeeds >= 3, `overwritten=${r.overwrittenSeeds}`);
  const texts = [...memory.items.values()];
  assert.ok(!texts.includes('旧种子一：专属关系不用试探'));
  assert.ok(!texts.includes('旧种子二：深夜是主场'));
  assert.ok(texts.includes('用户自己的记忆：喜欢喝冰美式'));
  assert.equal(r.seedsWritten, TIETIE_PACK.memorySeeds.length);
  assert.equal(pluginPackStatus(storage).active.version, '2.2.6');
});

test('贴贴包旧版自动升级：装着旧版启动即覆盖，没装不自动装', async () => {
  const storage = memStorage(); const memory = fakeMemory();
  assert.deepEqual(await maybeAutoUpgradeTietie({ storage, memory }),
    { upgraded: false, reason: 'not-active' });
  const old = JSON.parse(JSON.stringify(TIETIE_PACK));
  old.version = '2.1.0';
  await installPluginPack(old, { storage, memory });
  const r = await maybeAutoUpgradeTietie({ storage, memory });
  assert.equal(r.upgraded, true);
  assert.equal(r.from, '2.1.0');
  assert.equal(pluginPackStatus(storage).active.version, TIETIE_PACK.version);
  assert.equal((await maybeAutoUpgradeTietie({ storage, memory })).reason, 'current');
});

test('贴贴包本地更新版不被内置降级（2026-12-25 真机实锤回归）', async () => {
  const storage = memStorage(); const memory = fakeMemory();
  const newer = JSON.parse(JSON.stringify(TIETIE_PACK));
  newer.version = '9.9.9';
  await installPluginPack(newer, { storage, memory });
  const r = await maybeAutoUpgradeTietie({ storage, memory });
  assert.deepEqual(r, { upgraded: false, reason: 'newer-local' });
  assert.equal(pluginPackStatus(storage).active.version, '9.9.9');
});
