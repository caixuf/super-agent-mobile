// 首页 B 版压缩落地回归（2026-12-21 用户拍板，report/home-density-ab/）：
// 首屏只留 hero+一句总结+「今天」两行；次要信息进 308px 左侧抽屉
// （状态/功能/快捷提问/隐私脚注）；猜你想问与「···」菜单删除；
// 异常细提示不藏、正常零占屏；menu 图标进 primitives 注册表；
// Nova hero 爱心 display 覆盖 bug 修复。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
const { mountHome } = await import('../src/components/home.js');
const { icon, ICON_NAMES } = await import('../src/components/primitives.js');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function freshPhone() {
  location.hash = '#/home'; // 波3横幅按路由显隐，隔离上一测的 hash 污染
  document.body.replaceChildren();
  document.activeElement = document.body;
  dom.localStorage.clear();
  return buildPhone(document);
}

const COUNTS = {
  memoryActive: 128, memoryCandidate: 2, tasksOpen: 3, tasksOverdue: 1, needYou: 3,
};

function makeStore(patch = {}) {
  return createStore({
    route: 'home', theme: 'xiaotao', online: true,
    llmConfigured: true, llmSavedConfigured: true, privateMode: false,
    modelName: 'deepseek-chat',
    embed: { ready: true, error: null },
    syncConfigured: false, connectState: 'unpaired', hostPending: 0,
    writePause: null, counts: { ...COUNTS }, chatBusy: false,
    ...patch,
  });
}

test('桃白消息列表：置顶她+服务行，真计数预览，无四宫格/chips/猜你想问', () => {
  const phone = freshPhone();
  const screen = phone.querySelector('#screen-home');
  const gotos = [];
  const home = mountHome(screen, {
    theme: 'xiaotao', greeting: '晚上好', dateLabel: '12月21日 星期一',
    counts: { ...COUNTS }, onGoto: (r) => gotos.push(r),
  });
  assert.doesNotMatch(screen.textContent, /晚上好|12月21日/,
    '微信式消息列表无问候/日期横幅');
  assert.match(screen.textContent, /小桃/);
  // 去假预览：好友行预览只认真最后消息，无真源留空；
  // 服务号只留记忆/日程两行混排，红字计数前缀。
  assert.equal(screen.querySelector('.home-row .home-row__prev').textContent.trim(), '');
  const rows = screen.querySelectorAll('.home-row');
  assert.equal(rows.length, 3, '她+记忆/日程两服务行');
  assert.match(rows[1].textContent, /记忆\[2条待确认\]/);
  assert.match(rows[2].textContent, /日程提醒\[1条通知\] 有 1 件已逾期，今日还剩 3 件/);
  assert.doesNotMatch(screen.textContent, /贴身秘书|连接主机|她的动态|件事需要你/);
  // 旧密度元素全删
  assert.equal(screen.querySelector('.home-grid'), null);
  assert.equal(screen.querySelector('.home-chips'), null);
  assert.equal(screen.querySelector('.home-bubble'), null);
  assert.doesNotMatch(screen.textContent, /猜你想问|模型状态|我的记忆|不出手机/);
  dom.fire(rows[0], 'click', {});
  dom.fire(rows[1], 'click', {});
  dom.fire(rows[2], 'click', {});
  assert.deepEqual(gotos, ['chat', 'memory', 'tasks']);
  home.destroy();
});

test('桃白消息预览变体 + 需要你分项差额明说 + 纯候选直达记忆', () => {
  const phone = freshPhone();
  const screen = phone.querySelector('#screen-home');
  const gotos = [];
  const home = mountHome(screen, {
    theme: 'nova', greeting: '晚上好',
    counts: { memoryActive: 5, memoryCandidate: 2, tasksOpen: 0, tasksOverdue: 0, needYou: 4 },
    onGoto: (r) => gotos.push(r),
  });
  assert.match(screen.textContent, /澜姐/);
  assert.match(screen.textContent, /记忆\[2条待确认\]/,
    '候选数落在记忆服务行红字前缀，不再报总数行');
  home.update({
    counts: { memoryActive: 5, memoryCandidate: 2, tasksOpen: 0, tasksOverdue: 0, needYou: 2 },
  });
  dom.fire(screen.querySelectorAll('.home-row')[1], 'click', {});
  assert.deepEqual(gotos, ['memory'], '记忆行直达记忆屏');
  home.update({
    counts: { memoryActive: 5, memoryCandidate: 0, tasksOpen: 2, tasksOverdue: 0, needYou: 0 },
  });
  assert.doesNotMatch(screen.textContent, /提醒与捕获都安顿好了/);
  assert.match(screen.textContent, /今日还剩 2 件/);
  home.update({
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  assert.doesNotMatch(screen.querySelector('.home-row').textContent, /记住我喜欢/,
    '总结句不冒充好友消息预览');
  assert.match(screen.textContent, /今天没有待办/);
  home.destroy();
});

test('桃白消息错误态：不报数、重试在；加载骨架同形', () => {
  const phone = freshPhone();
  const screen = phone.querySelector('#screen-home');
  let retried = 0;
  const home = mountHome(screen, {
    theme: 'xiaotao', state: 'error', counts: { ...COUNTS },
    onGoto: () => {}, onRetry: () => { retried++; },
  });
  assert.equal(screen.querySelector('.home-msg__list'), null, '错误态计数不可信不报数');
  assert.match(screen.textContent, /消息数据没读出来/);
  dom.fire(screen.querySelector('.home-error__retry'), 'click', {});
  assert.equal(retried, 1);
  home.update({ state: 'loading' });
  assert.ok(screen.querySelector('.home-skel__hero'));
  assert.equal(screen.querySelectorAll('.home-skel__row').length, 2);
  home.destroy();
});

test('顶栏：首页只留抽屉钮+主题钮，无「···」菜单；其它屏保留身份', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  const topbar = phone.querySelector('.app-shell__topbar');
  assert.ok(topbar.classList.contains('is-home'), '首页顶栏压缩态');
  assert.ok(phone.querySelector('.app-shell__drawerbtn'), '抽屉钮常驻');
  assert.equal(phone.querySelector('.app-shell__menu'), null, '··· 菜单已删');
  assert.doesNotMatch(topbar.textContent, /更多操作/);
  store.set({ route: 'chat' });
  assert.ok(!topbar.classList.contains('is-home'), '对话屏保留助理身份');
  shell.destroy();
  assert.equal(phone.querySelector('.app-shell__drawer'), null, 'destroy 拆抽屉');
});

test('抽屉：状态/功能/快捷提问/脚注齐全，动作真接线', () => {
  const phone = freshPhone();
  const store = makeStore();
  const actions = [];
  const asks = [];
  let themeToggles = 0;
  const shell = mountAppShell(phone, {
    store,
    onThemeToggle: () => { themeToggles++; },
    onMenuAction: (a) => actions.push(a),
    onAsk: (t) => asks.push(t),
  });
  const drawer = phone.querySelector('.app-shell__drawer');
  assert.equal(drawer.getAttribute('aria-hidden'), 'true', '初始关闭');
  assert.match(drawer.textContent, /小桃/);
  assert.match(drawer.textContent, /在线 · 随时陪你/);
  for (const h of ['状态', '功能', '快捷提问']) {
    assert.match(drawer.textContent, new RegExp(h));
  }
  const row = (k) => drawer.querySelector(`.app-shell__drawer-row[data-key="${k}"]`);
  assert.match(row('model').textContent, /模型状态/);
  assert.match(row('model').textContent, /deepseek-chat · 已配置/);
  assert.match(row('model').textContent, /正常/);
  assert.match(row('embed').textContent, /本地语义记忆/);
  assert.match(row('embed').textContent, /就绪/);
  assert.match(row('host').textContent, /连接主机/);
  assert.match(row('host').textContent, /未连接 · 可选增强/);
  assert.match(row('memory').textContent, /128 条已记住 · 2 条待确认/);
  assert.equal(row('memory').querySelector('.app-shell__drawer-badge').textContent, '2');
  assert.match(row('secretary').textContent, /贴身秘书/);
  assert.match(row('theme').textContent, /切换深色/);
  assert.match(row('theme').textContent, /当前外观 · 浅色/);
  assert.match(drawer.textContent, /记忆与待办都存在这台手机里，不出手机。/);

  const btn = phone.querySelector('.app-shell__drawerbtn');
  dom.fire(btn, 'click', {});
  assert.ok(drawer.classList.contains('is-open'));
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  // 功能动作：设置/关于/清空对话（原 ··· 菜单三动作不丢）
  dom.fire(row('settings'), 'click', {});
  assert.deepEqual(actions, ['settings']);
  assert.ok(!drawer.classList.contains('is-open'), '动作后关抽屉');
  dom.fire(btn, 'click', {});
  dom.fire(row('about'), 'click', {});
  dom.fire(btn, 'click', {});
  dom.fire(row('clear-chat'), 'click', {});
  assert.deepEqual(actions, ['settings', 'about', 'clear-chat']);
  // 切换主题不关抽屉
  dom.fire(btn, 'click', {});
  dom.fire(row('theme'), 'click', {});
  assert.equal(themeToggles, 1);
  assert.ok(drawer.classList.contains('is-open'), '切主题抽屉保持打开看效果');
  // 快捷提问发送完整文案并关抽屉
  const chip = [...drawer.querySelectorAll('.app-shell__drawer-chip')]
    .find((n) => /陪我聊聊/.test(n.textContent));
  dom.fire(chip, 'click', {});
  assert.deepEqual(asks, ['陪我聊聊今天吧']);
  assert.ok(!drawer.classList.contains('is-open'));
  // 状态行跳转
  dom.fire(btn, 'click', {});
  dom.fire(row('host'), 'click', {});
  assert.equal(store.get().route, 'connect');
  shell.destroy();
});

test('抽屉开合：Esc/遮罩/关闭钮，焦点回抽屉钮', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  const drawer = phone.querySelector('.app-shell__drawer');
  const btn = phone.querySelector('.app-shell__drawerbtn');
  dom.fire(btn, 'click', {});
  assert.equal(document.activeElement,
    phone.querySelector('.app-shell__drawer-close'), '打开焦点进抽屉');
  dom.keydown(drawer, 'Escape');
  assert.ok(!drawer.classList.contains('is-open'), 'Esc 关闭');
  assert.equal(document.activeElement, btn, '焦点回抽屉钮');
  dom.fire(btn, 'click', {});
  dom.fire(phone.querySelector('.app-shell__scrim'), 'click', {});
  assert.ok(!drawer.classList.contains('is-open'), '点遮罩关闭');
  dom.fire(btn, 'click', {});
  dom.fire(phone.querySelector('.app-shell__drawer-close'), 'click', {});
  assert.ok(!drawer.classList.contains('is-open'), '关闭钮关闭');
  shell.destroy();
});

test('异常细提示：正常零占屏，离线/未配置/私密人话细提示，语义降级收抽屉不占首屏', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  const bar = () => phone.querySelector('.app-shell__modebar');
  assert.equal(bar().hidden, true, '正常态整条 hidden 零占屏');
  assert.doesNotMatch(bar().textContent, /已接模型|语义记忆就绪/);
  store.set({ online: false });
  assert.equal(bar().hidden, false);
  assert.match(bar().textContent, /现在没网 · 本地记忆照常可用/);
  store.set({ online: true, llmConfigured: false, llmSavedConfigured: false, modelName: null });
  assert.match(bar().textContent, /还没配模型，配好就能聊天 · 点这里陪我配好/);
  assert.doesNotMatch(bar().textContent, /API|语义模型|关键词兜底/, '首屏无技术术语');
  store.set({
    llmSavedConfigured: true, privateMode: true, modelName: 'deepseek-chat',
  });
  assert.match(bar().textContent, /模型已配置 · 私密模式暂停远程/);
  assert.doesNotMatch(bar().textContent, /未填/);
  store.set({
    privateMode: false, llmConfigured: true,
    embed: { ready: false, error: 'load failed' },
  });
  assert.equal(bar().hidden, true, '语义降级是内部状态，首屏不展示（L1）');
  assert.match(phone.querySelector('.app-shell__drawer').textContent, /本地语义记忆/,
    '完整技术状态在抽屉二级入口可查，不藏');
  store.set({ embed: { ready: true, error: null } });
  assert.equal(bar().hidden, true, '恢复正常回到零占屏');
  shell.destroy();
});

test('menu 图标进 primitives 注册表（C14 口径，不私造）', () => {
  assert.ok(ICON_NAMES.includes('menu'));
  assert.match(icon('menu'), /<svg/);
});

test('CSS 静态闸：抽屉 308px/滚动三件套、Nova 爱心、modebar hidden', () => {
  const shellCss = read('src/components/app-shell.css');
  assert.match(shellCss, /\.app-shell__drawer\s*\{[^}]*width:\s*min\(308px, 86vw\)/);
  const body = /\.app-shell__drawer-body\s*\{([^}]*)\}/.exec(shellCss)[1];
  assert.match(body, /overflow-y:\s*auto/);
  assert.match(body, /scrollbar-width:\s*none/);
  assert.match(body, /-ms-overflow-style:\s*none/);
  assert.match(shellCss,
    /\.app-shell__drawer-body::-webkit-scrollbar\s*\{[^}]*display:\s*none;[^}]*width:\s*0;[^}]*height:\s*0/);
  assert.match(shellCss, /#modeBarMount \.app-shell__modebar\[hidden\]\s*\{\s*display:\s*none/);
  assert.doesNotMatch(shellCss, /\.app-shell__menu\b/, '··· 菜单样式已删');
  const homeCss = read('src/components/home.css');
  // Nova 爱心：作用域规则在基础规则之后，不再被 inline-block 覆盖
  const baseAt = homeCss.indexOf('.home-hero__heart {');
  const novaAt = homeCss.indexOf('.home--nova .home-hero__heart { display: none; }');
  assert.ok(baseAt >= 0 && novaAt > baseAt, 'Nova 藏爱心规则须在基础规则之后');
  assert.doesNotMatch(homeCss, /^\.home-hero__heart \{ display: none; \}$/m,
    '无作用域 display:none 旧写法已删');
});
