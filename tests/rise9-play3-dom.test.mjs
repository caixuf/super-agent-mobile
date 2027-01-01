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

// 12-31 多好友/微信式重组：陪伴开关不在通讯录表面，
// 走真用户流程：点好友行进资料页 → 点「陪伴与主动」展开。
function openCompanion(root) {
  root.querySelector('[data-preset="xiaotao"]').click();
  const entry = [...root.querySelectorAll('.avatar-picker__row')]
    .find((n) => n.textContent.includes('陪伴与主动'));
  assert.ok(entry, '资料页有陪伴与主动入口');
  entry.click();
  assert.equal(root.querySelector('.companion-settings').hidden, false,
    '陪伴区已展开');
}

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
  // 微信式通讯录 aria：资料+未读条数（亲密度/主动次数不上表面）
  assert.match(tile.getAttribute('aria-label'), /澜姐的资料，2 条未读/);
  openCompanion(root);
  // 表面文案去游戏化：只说基础阈值+聊得越久越惦记，
  // 亲密度档位阈值（15/10 分钟、5/4 小时）留在模块逻辑里不上表面
  assert.match(careRow(root, '沉默时她先开口').textContent, /25 分钟.*聊得越久她越惦记你.*深夜 23 点后静默/);
  assert.match(careRow(root, '久未聊想念').textContent, /8 小时.*聊得越久她越早惦记你/);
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
  openCompanion(root);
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
