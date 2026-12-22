// bot 为中心回归（2026-12-22 用户拍板「别搞乱了，我们也是以
// bot 为中心的架构吧」，口径 docs/bot-centered.md）：每形象一个
// bot 实体——线程/亲密度/模式/情绪/人设/提示词/朋友圈未读/
// 问候账/久未聊各记各的，切 bot 不带走对方状态；记忆与能力共享。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAvatarStore } from '../src/modules/avatar.js';
import { getIntimacyMode, setIntimacyMode, createIntimacy } from '../src/modules/persona.js';
import { createEmotionEngine } from '../src/modules/emotion.js';
import { createGreeting } from '../src/modules/greeting.js';
import { createProactive } from '../src/modules/proactive.js';
import { createMoments } from '../src/modules/moments.js';
import { saveThread, loadThread } from '../src/modules/chat-threads.js';
import {
  getSystemPromptOverride, setSystemPromptOverride, effectiveSystemPrompt,
} from '../src/modules/system-prompt.js';

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
}
const H = 3600e3;
const at = (h, min = 0) => new Date(2026, 11, 22, h, min).getTime();

test('相处模式归 bot：小桃开暧昧，澜姐仍是助理档；旧全局值迁移归当前 bot', () => {
  const storage = memStorage();
  const store = createAvatarStore({ storage });
  store.setIntimacy('companion'); // 当前小桃
  store.setPreset('lanjie');
  assert.equal(store.getIntimacy(), 'assistant', '切澜姐不带走小桃的暧昧档');
  assert.doesNotMatch(store.personaPrompt(), /暧昧陪伴档/);
  store.setPreset('xiaotao');
  assert.equal(store.getIntimacy(), 'companion', '切回小桃她的档还在');
  // persona 模块直读同样分账
  assert.equal(getIntimacyMode(storage, 'xiaotao'), 'companion');
  assert.equal(getIntimacyMode(storage, 'lanjie'), 'assistant');
  setIntimacyMode(storage, 'companion', 'lanjie');
  assert.equal(getIntimacyMode(storage, 'lanjie'), 'companion');
  assert.equal(getIntimacyMode(storage, 'qingchun'), 'assistant');

  // 旧版全局纯字符串：归当时当前 bot（澜姐），不串给小桃
  const legacy = memStorage({ sa_intimacy_mode: 'companion',
    sa_avatar_v1: JSON.stringify({ presetId: 'lanjie', assistantKind: 'preset' }) });
  const migrated = createAvatarStore({ storage: legacy });
  assert.equal(migrated.getIntimacy(), 'companion');
  migrated.setPreset('xiaotao');
  assert.equal(migrated.getIntimacy(), 'assistant');
});

test('自定义人设归 bot：写给小桃的不顶澜姐，切回还在', () => {
  const storage = memStorage();
  const store = createAvatarStore({ storage });
  store.setPersonaText('你是只属于小桃的专属人设。');
  assert.match(store.personaPrompt(), /只属于小桃/);
  store.setPreset('lanjie');
  assert.doesNotMatch(store.personaPrompt(), /只属于小桃/);
  assert.equal(store.getState().personaText, '');
  store.setPersonaText('澜姐的专属人设。');
  store.setPreset('xiaotao');
  assert.match(store.personaPrompt(), /只属于小桃/);
  const reloaded = createAvatarStore({ storage });
  assert.match(reloaded.personaPrompt(), /只属于小桃/, '落盘分账不串');
});

test('系统提示词覆盖归 bot；旧全局文本归默认 bot', () => {
  const storage = memStorage();
  setSystemPromptOverride('小桃专属提示词', storage, 'xiaotao');
  assert.equal(effectiveSystemPrompt('澜姐人设', storage, 'lanjie').includes('澜姐人设'), true);
  assert.equal(getSystemPromptOverride(storage, 'lanjie'), '');
  assert.equal(getSystemPromptOverride(storage, 'xiaotao'), '小桃专属提示词');
  const legacy = memStorage({ sa_system_prompt_v1: '旧全局提示词' });
  assert.equal(getSystemPromptOverride(legacy, 'xiaotao'), '旧全局提示词');
  assert.equal(getSystemPromptOverride(legacy, 'lanjie'), '');
});

test('主动问候账归 bot：小桃早上问候过，澜姐同日同时段照样开口', () => {
  const g = createGreeting({ storage: memStorage() });
  assert.equal(g.evaluate({ now: at(9), persona: 'xiaotao', mode: 'assistant' }).greet, true);
  const lanjie = g.evaluate({ now: at(9, 30), persona: 'lanjie', mode: 'assistant' });
  assert.equal(lanjie.greet, true, '不被小桃的问候账挡住');
  assert.equal(lanjie.title, '澜姐');
  // 同一位 bot 间隔内不连发（她自己的闸还在）
  const again = g.evaluate({ now: at(10), persona: 'xiaotao', mode: 'assistant' });
  assert.equal(again.greet, false);
  assert.equal(g.state('xiaotao').countToday, 1);
  assert.equal(g.state('lanjie').countToday, 1);
  assert.equal(g.state('qingchun').countToday, 0);
});

test('主动发久未聊归 bot：跟小桃聊不算理过澜姐，退避各记各的', async () => {
  const storage = memStorage();
  const p = createProactive({ storage });
  p.updateSettings({ enabled: true });
  p.noteChat(at(9), 'xiaotao');
  p.noteChat(at(9), 'lanjie');
  p.noteChat(at(19), 'xiaotao'); // 晚上只理小桃
  const r = await p.evaluate({ now: at(20), persona: 'lanjie', mode: 'companion' });
  assert.equal(r.send, true, '澜姐久未聊 11 小时，她想念照发');
  assert.equal(r.signal, 'idle');
  assert.equal(p.state('lanjie').idleStreak, 1);
  assert.equal(p.state('xiaotao').idleStreak, 0, '退避不串给小桃');
  assert.equal(p.state('xiaotao').lastChatAt, at(19));
  assert.equal(p.state('lanjie').lastChatAt, at(9));
  // 小桃刚聊过，不产久未聊信号
  const r2 = await p.evaluate({ now: at(20, 30), persona: 'xiaotao', mode: 'companion' });
  assert.equal(r2.send, false);
});

test('朋友圈未读归 bot：角标只数当前 bot，已读不带走对方', () => {
  let t = at(9);
  const mm = createMoments({ storage: memStorage(), now: () => t });
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual', text: '小桃的日常' }).ok, true);
  t = at(10);
  assert.equal(mm.post({ personaId: 'lanjie', source: 'manual', text: '澜姐的日常' }).ok, true);
  assert.equal(mm.unreadCount('xiaotao'), 1);
  assert.equal(mm.unreadCount('lanjie'), 1);
  assert.equal(mm.unreadCount(), 2, '不传数全 feed（兼容）');
  t = at(11);
  mm.markSeen('xiaotao');
  assert.equal(mm.unreadCount('xiaotao'), 0);
  assert.equal(mm.unreadCount('lanjie'), 1, '看过小桃的不清澜姐未读');
});

test('线程/亲密度/情绪分账总钉：切 bot 全套状态互不串', () => {
  const storage = memStorage();
  saveThread(storage, 'xiaotao', [{ role: 'user', text: '只跟小桃说的话', at: 1 }]);
  assert.deepEqual(loadThread(storage, 'lanjie'), []);
  assert.equal(loadThread(storage, 'xiaotao')[0].text, '只跟小桃说的话');

  const intimacy = createIntimacy({ storage });
  intimacy.recordTurn('xiaotao');
  intimacy.recordTurn('xiaotao');
  assert.ok(intimacy.get('xiaotao').score > 0);
  assert.equal(intimacy.get('lanjie').score, 0);

  const emotion = createEmotionEngine({ storage });
  emotion.processTurn('xiaotao', '谢谢你，你太棒了，喜欢你');
  assert.notEqual(emotion.snapshot('xiaotao').affinity, emotion.snapshot('lanjie').affinity);
  assert.equal(emotion.snapshot('lanjie').affinity, 0);
});
