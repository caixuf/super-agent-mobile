// H 线 DOM 钉子：非当前形象未读角标、被冷落开关、设置文案与
// 亲密度阈值同口径、出声试听在 tts-manual 时明说不出声原因。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
const { createAvatarStore } = await import('../src/modules/avatar.js');
const { createProactive } = await import('../src/modules/proactive.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
function freshRoot() {
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.append(root);
  return root;
}
const careRow = (root, text) => [...root.querySelectorAll('.avatar-picker__care-row')]
  .find((n) => n.textContent.includes(text));

test('未读角标攒在被冷落形象头像上 + 设置文案阈值同口径 + 后宫开关可关', async () => {
  localStorage.removeItem('sa_proactive_state_v1');
  localStorage.removeItem('sa_proactive_v1');
  const care = createProactive({ storage: localStorage });
  care.noteUnread('lanjie');
  care.noteUnread('lanjie');
  const m = new Map();
  const store = createAvatarStore({
    storage: {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    },
  });
  const root = freshRoot();
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  const tile = root.querySelector('[data-preset="lanjie"]');
  const badge = tile.querySelector('.avatar-picker__tile-badge');
  assert.ok(badge, '澜姐头像有未读角标');
  assert.equal(badge.textContent, '2');
  assert.match(tile.getAttribute('aria-label'), /主动找了你 2 次/);
  // 文案与实际阈值一致：心动档提前明说、专属档再提前
  assert.match(careRow(root, '沉默时她先开口').textContent, /25 分钟.*心动档 15 分钟.*专属档 10 分钟/);
  assert.match(careRow(root, '久未聊想念').textContent, /8 小时.*心动档 5 小时.*专属档 4 小时/);
  // 被冷落开关默认开、点关落盘
  const haremRow = careRow(root, '被冷落的她也会惦记你');
  assert.ok(haremRow, '后宫主动开关存在');
  assert.match(haremRow.textContent, /至少 12 小时没聊.*共用每天上限/);
  assert.equal(haremRow.getAttribute('aria-checked'), 'true');
  haremRow.click();
  await tick();
  assert.equal(createProactive({ storage: localStorage }).settings().haremIdle, false);
  assert.equal(haremRow.getAttribute('aria-checked'), 'false');
});

test('出声试听：tts-manual 时试听照念但明说主动开口只出文字', async () => {
  localStorage.setItem('sa_voice_tts_mode_v1', 'manual');
  const spoken = [];
  globalThis.__saVoice = { speak: async (t) => { spoken.push(t); } };
  const m = new Map();
  const store = createAvatarStore({
    storage: {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    },
  });
  const root = freshRoot();
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  const speakRow = careRow(root, '主动开口时出声');
  assert.match(speakRow.textContent, /手动档不出声，卡片会明说/);
  speakRow.click();
  await tick(); await tick();
  assert.equal(spoken.length, 1, '试听真念了一句');
  assert.match(root.querySelector('.avatar-picker__status').textContent,
    /手动档.*只出文字.*切到自动朗读才会念/);
  delete globalThis.__saVoice;
  localStorage.removeItem('sa_voice_tts_mode_v1');
});
