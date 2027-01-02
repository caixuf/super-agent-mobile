// 主动卡/设置频率账 DOM 钉子（冲 9.0 A 线）：卡面账本行+
// 暂停今天一键停；设置页账本行+暂停/恢复按钮真切换状态。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { showGreetingCard, dismissGreetingCard } =
  await import('../src/components/greeting-card.js');
const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
const { createAvatarStore } = await import('../src/modules/avatar.js');
const { createGreeting } = await import('../src/modules/greeting.js');
const { createProactive } = await import('../src/modules/proactive.js');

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

test('主动卡：账本行可见，点「暂停今天」触发 onPause 且不误触进聊天', () => {
  document.body.replaceChildren();
  let paused = 0;
  let tapped = 0;
  showGreetingCard({
    name: '小桃', body: '人呢，想你了', chips: ['她先开口'],
    foot: '今天她主动找过你 1 次 · 深夜 23:00–07:00 不打扰',
    onTap: () => { tapped += 1; },
    onPause: () => { paused += 1; },
  });
  const card = document.querySelector('.greeting-card');
  assert.ok(card, '卡片已挂载');
  assert.match(card.textContent, /今天她主动找过你 1 次/);
  const pauseBtn = card.querySelector('.greeting-card__pause');
  assert.ok(pauseBtn, '暂停按钮存在');
  pauseBtn.click();
  assert.equal(paused, 1);
  assert.equal(tapped, 0);
  dismissGreetingCard();
});

test('设置页：频率账一行 + 暂停/恢复今天真切换 greeting+proactive 状态', () => {
  document.body.replaceChildren();
  const m = new Map();
  const store = createAvatarStore({
    storage: {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
    },
  });
  const root = document.createElement('main');
  document.body.append(root);
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  openCompanion(root);
  const ledger = root.querySelector('.avatar-picker__ledger');
  assert.ok(ledger, '账本行存在');
  assert.match(ledger.textContent, /今天她(主动找过你 \d+ 次|还没主动找你)/);
  assert.match(ledger.textContent, /深夜 23:00–07:00 不打扰/);
  const btn = root.querySelector('.avatar-picker__pause-today');
  assert.ok(btn, '暂停按钮存在');
  assert.equal(btn.textContent, '暂停今天的主动（问候和通知）');

  btn.click();
  assert.equal(createGreeting({ storage: localStorage }).isPausedToday(), true);
  assert.equal(createProactive({ storage: localStorage }).isPausedToday(), true);
  assert.equal(btn.textContent, '恢复今天的主动（问候和通知）');
  assert.match(ledger.textContent, /今天已暂停/);

  btn.click();
  assert.equal(createGreeting({ storage: localStorage }).isPausedToday(), false);
  assert.equal(btn.textContent, '暂停今天的主动（问候和通知）');
  // 出声开关行存在且默认关
  const speakRow = [...root.querySelectorAll('.avatar-picker__care-row')]
    .find((n) => n.textContent.includes('主动开口时出声'));
  assert.ok(speakRow, '出声开关存在');
  assert.equal(speakRow.getAttribute('aria-checked'), 'false');
});
