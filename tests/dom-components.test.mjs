// DOM 组件测试（评审 M5）：真 mount app-shell / composer / states / chat-stream，
// 覆盖键盘、焦点、composition、流式合并、二级屏 tab 可达、dialog 焦点归还。
// DOM 为 tests/dom-shim.mjs 最小实现；视觉/布局仍由真 Chromium E2E 验收。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
const { mountComposer } = await import('../src/components/composer.js');
const states = await import('../src/components/states.js');
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { coalesceChatStream } = await import('../src/app/stream-coalesce.js');

function freshPhone() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  return buildPhone(document);
}
function makeStore(route = 'home') {
  return createStore({
    route, theme: 'xiaotao', online: true, llmConfigured: false, modelName: null,
    embed: { ready: false, error: null }, syncConfigured: false,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
    chatBusy: false,
  });
}

test('app-shell mount/update/destroy + 角标 needYou 单口径展示', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  assert.ok(phone.querySelector('#tab-home'), 'tabbar 已渲染');
  assert.equal(phone.querySelector('#tab-home').tabIndex, 0);
  store.set({ unreadTotal: 3, counts: { memoryActive: 3, memoryCandidate: 2, tasksOpen: 4, tasksOverdue: 1, needYou: 3, momentsUnread: 1 } });
  // 四格底栏：记忆/日程不再占 tab，未读只挂消息角标、发现红点
  assert.equal(phone.querySelector('#tab-tasks'), null);
  assert.equal(phone.querySelector('#tab-memory'), null);
  assert.ok(phone.querySelector('#tab-avatar'), '通讯录升 tab');
  assert.ok(phone.querySelector('#tab-discover'), '发现 tab');
  const homeBadge = phone.querySelector('#tab-home .app-shell__badge');
  assert.equal(homeBadge.hidden, false);
  assert.equal(homeBadge.textContent, '3', '消息角标只数未读');
  const dot = phone.querySelector('#tab-discover .app-shell__badge');
  assert.equal(dot.hidden, false, '朋友圈未读发现红点');
  assert.equal(dot.textContent, '', '发现只红点不计数');
  // store 冻结：外部改 counts 不生效（M16）
  assert.throws(() => { store.get().counts.needYou = 99; }, TypeError);
  shell.destroy();
  store.set({ route: 'chat' });
  assert.equal(phone.querySelector('#screen-chat').hidden, true, 'destroy 后不再响应 store');
});

test('二级屏 tablist 键盘可达：恰一个 tab 可 Tab，方向键可导航（M9）', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  shell.navigate('avatar');
  shell.navigate('secretary'); // 二级屏
  const tabs = phone.querySelectorAll('.app-shell__tab');
  const reachable = tabs.filter(t => t.tabIndex === 0);
  assert.equal(reachable.length, 1, '二级屏时恰一个 tab 可聚焦');
  assert.equal(reachable[0].id, 'tab-avatar', '保留离开前的 tab');
  assert.ok(tabs.every(t => t.getAttribute('aria-selected') === 'false'));
  reachable[0].focus();
  dom.keydown(reachable[0], 'ArrowRight');
  assert.equal(store.get().route, 'discover');
  dom.keydown(document.activeElement, 'ArrowRight');
  assert.equal(store.get().route, 'me');
  assert.equal(document.activeElement.id, 'tab-me');
  dom.keydown(document.activeElement, 'Home');
  assert.equal(store.get().route, 'home');
  shell.destroy();
});

test('抽屉键盘：打开聚焦关闭钮 + Tab 陷阱 + Esc 焦点归还（M9，B 版替菜单）', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  const drawerBtn = phone.querySelector('[aria-label="打开侧边栏"]');
  drawerBtn.focus();
  dom.fire(drawerBtn, 'click', {});
  const drawer = phone.querySelector('.app-shell__drawer');
  assert.ok(drawer.classList.contains('is-open'));
  const closeBtn = phone.querySelector('.app-shell__drawer-close');
  assert.equal(document.activeElement, closeBtn, '打开即聚焦关闭钮');
  const focusables = drawer.querySelectorAll('button');
  const last = focusables[focusables.length - 1];
  last.focus();
  dom.keydown(last, 'Tab');
  assert.equal(document.activeElement, closeBtn, 'Tab 在抽屉内循环不漏出');
  dom.keydown(closeBtn, 'Tab', { shiftKey: true });
  assert.equal(document.activeElement, last, 'Shift+Tab 反向循环');
  dom.fire(document, 'keydown', { key: 'Escape' });
  assert.ok(!drawer.classList.contains('is-open'), 'Esc 关闭抽屉');
  assert.equal(document.activeElement, drawerBtn, 'Esc 后焦点还给抽屉钮');
  shell.destroy();
});

test('占位走 C12 states：loading 骨架 / error 空态可重试', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  shell.setScreenState('memory', 'loading');
  assert.ok(phone.querySelector('#screen-memory .states-skel'), '骨架来自 states');
  let retried = 0;
  shell.setScreenState('memory', 'error', { error: 'boom', onRetry: () => { retried++; } });
  const empty = phone.querySelector('#screen-memory .states-error');
  assert.ok(empty, '错误占位来自 states renderError');
  assert.match(empty.textContent, /boom/);
  empty.querySelector('[data-action="retry"]').click();
  assert.equal(retried, 1);
  shell.destroy();
});

test('composer composition 中 Enter 不发送，正常 Enter 发送（核心链路）', () => {
  freshPhone();
  const mount = document.querySelector('#composerMount');
  const sent = [];
  const handle = mountComposer(mount, { theme: 'xiaotao', busy: false, onSend: t => sent.push(t) });
  const textarea = mount.querySelector('textarea');
  textarea.value = '记住我喜欢冰美式';
  dom.fire(textarea, 'compositionstart');
  dom.keydown(textarea, 'Enter');
  assert.deepEqual(sent, [], '拼音组合中 Enter 不得发送');
  dom.fire(textarea, 'compositionend');
  dom.keydown(textarea, 'Enter');
  assert.deepEqual(sent, ['记住我喜欢冰美式']);
  handle.update({ busy: true });
  textarea.value = '第二条';
  dom.keydown(textarea, 'Enter');
  assert.deepEqual(sent, ['记住我喜欢冰美式', '第二条'],
    'busy 时 Enter 是插话发送（steering 入口），不再禁发丢弃');
  handle.destroy();
  assert.equal(mount.children.length, 0, 'destroy 清空挂载点');
});

test('states toast 单份：同文案去重、动作回调、关闭', () => {
  freshPhone();
  let acted = 0;
  states.toast('记下来啦', { actionLabel: '撤销', onAction: () => { acted++; } });
  states.toast('记下来啦', { actionLabel: '撤销', onAction: () => { acted += 10; } });
  const toasts = document.body.querySelectorAll('.states-toast');
  assert.equal(toasts.length, 1, '同文案去重不叠爆');
  toasts[0].querySelector('.states-toast__action').click();
  assert.equal(acted, 1);
});

test('states confirmDialog：危险默认聚焦取消，Esc 归还焦点', async () => {
  freshPhone();
  const opener = document.createElement('button');
  opener.textContent = '打开';
  document.body.append(opener);
  opener.focus();
  const pending = states.confirmDialog({ title: '清空？', body: '不可恢复', okLabel: '清空', danger: true });
  await new Promise(r => setTimeout(r, 0));
  const dlg = document.body.querySelector('.states-dialog');
  assert.ok(dlg, 'dialog 已挂载');
  assert.equal(document.activeElement.getAttribute('data-action'), 'cancel', '危险确认默认聚焦取消');
  dom.fire(dlg, 'cancel');
  assert.equal(await pending, false);
  assert.equal(document.activeElement, opener, '关闭后焦点归还打开者');
});

test('states confirmDialog：note 小字行可选渲染，不传不渲染', async () => {
  freshPhone();
  const pending = states.confirmDialog({
    title: '想看我现在的样子吗？', body: '我现在就拍给你看，等我一下下。',
    note: '生图约 ¥0.143/张', okLabel: '发给我看', cancelLabel: '先不要',
  });
  await new Promise(r => setTimeout(r, 0));
  const dlg = document.body.querySelector('.states-dialog');
  const note = dlg.querySelector('.states-dialog__note');
  assert.ok(note, 'note 小字行已渲染');
  assert.equal(note.textContent, '生图约 ¥0.143/张');
  assert.match(note.getAttribute('style') || '', /font-size:0\.75rem/);
  dlg.querySelector('[data-action="ok"]').click();
  assert.equal(await pending, true);

  const plain = states.confirmDialog({ title: '确认？', body: '正文' });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(document.body.querySelector('.states-dialog__note'), null,
    '不传 note 不渲染小字行');
  document.body.querySelector('.states-dialog [data-action="cancel"]').click();
  assert.equal(await plain, false);
});

test('chat-stream 流式增量经 rAF 合并不重建气泡（M10 核心链路）', async () => {
  freshPhone();
  dom.localStorage.clear();
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;
  let deltaFn = null;
  const frames = [];
  const rawStream = async (messages, onDelta, opts) => {
    deltaFn = onDelta;
    // 模拟模型逐 token 喷 50 个 delta（同一帧内）
    for (let i = 0; i < 50; i++) onDelta('字');
    return '字'.repeat(50);
  };
  const coalesced = coalesceChatStream(rawStream, {
    schedule: fn => { frames.push(fn); return frames.length; },
    cancel: () => {},
  });
  assert.equal(coalesced.length, 3, '三参签名保留可取消判定');
  const added = [];
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: {
        list: () => [], stats: () => ({ active: 0, candidate: 0 }),
        add: async (text) => { added.push(text); return { id: 'm1', text }; },
        recall: async () => [],
      },
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: coalesced,
    },
  });
  const sendPromise = chat.send('你好');
  await new Promise(r => setTimeout(r, 0));
  // flush 前：50 个 delta 只排了一帧，气泡文本未被逐 token 刷
  assert.equal(frames.length, 1, '50 delta 合并为一帧');
  frames.splice(0).forEach(fn => fn());
  await sendPromise;
  assert.match(screen.textContent, /字{50}/, '合并后全文完整上屏');
  const bubblesBefore = screen.querySelectorAll('.bubble, [class*="bubble"]').length;
  chat.update({ theme: 'xiaotao', llmConfigured: true, online: true });
  assert.equal(screen.querySelectorAll('.bubble, [class*="bubble"]').length, bubblesBefore, '同值 update 不重建');
  chat.destroy();
});

test('modeBar 热区静态审计：可点段 min-height 达 --tap(44px)（评审 M13）', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/components/app-shell.css', import.meta.url), 'utf8');
  const seg = /\.app-shell__mode-seg\s*\{([^}]*)\}/.exec(css);
  assert.ok(seg, 'mode-seg 规则存在');
  assert.match(seg[1], /min-height:\s*var\(--tap\)/, 'mode-seg 热区须达 44px');
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  assert.match(tokens, /--tap:\s*44px/);
  // settings 不直写私密模式存储键（单一真相源 llm_cfg.privateMode）
  const settings = readFileSync(new URL('../src/components/settings.js', import.meta.url), 'utf8');
  assert.ok(!/localStorage\.setItem\(\s*'sa_private_v1'/.test(settings), 'settings 禁直写 sa_private_v1');
  assert.ok(!/localStorage\.getItem\(\s*'sa_private_v1'/.test(settings), 'settings 禁直读 sa_private_v1');
});

test('modeBar 写入暂停段（R3 P1 收口）：原因+恢复路径常驻明说，未暂停不占位', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  const bar = () => phone.querySelector('.app-shell__modebar');
  assert.ok(!/记忆写入已暂停/.test(bar().textContent), '未暂停无暂停段');
  store.set({ writePause: {
    paused: true, kind: 'unknown',
    reason: '模型配置状态未确证（配置损坏），记忆写入已暂停',
    recovery: '去「我的 → 模型 API」重新保存模型配置后恢复',
  } });
  // R16 P3-1 叠加态（暂停长段+未配置短段）默认合并摘要条：
  // 异常短名全报、全文在 aria-label，点「展开详情」才渲染全文段。
  const stacked = bar().querySelector('.is-stacked');
  assert.ok(stacked, '叠加态合并摘要条');
  assert.match(stacked.textContent, /记忆写入已暂停 · 没配模型/);
  assert.match(stacked.textContent, /展开详情/);
  assert.equal(stacked.getAttribute('aria-expanded'), 'false');
  assert.match(stacked.getAttribute('aria-label'), /重新保存模型配置后恢复/,
    '折叠态 aria 带恢复路径全文');
  dom.fire(stacked, 'click', {});
  assert.match(bar().textContent, /记忆写入已暂停：模型配置状态未确证/);
  assert.match(bar().textContent, /重新保存模型配置后恢复/);
  assert.match(bar().textContent, /已有记忆照常可查，没有丢/);
  assert.ok(!/私密模式开着/.test(bar().textContent), 'unknown 档不套私密文案（假状态）');
  const seg = bar().querySelectorAll('.app-shell__mode-seg')
    .find(n => /记忆写入已暂停/.test(n.textContent));
  assert.ok(seg && seg.tagName === 'BUTTON', '暂停段可点去处理');
  dom.fire(seg, 'click', {});
  assert.equal(store.get().route, 'me', '点暂停段去「我的」');
  store.set({ writePause: { paused: false, kind: null, reason: null, recovery: null } });
  assert.ok(!/记忆写入已暂停/.test(bar().textContent), '恢复后暂停段消失');
  shell.destroy();
});
