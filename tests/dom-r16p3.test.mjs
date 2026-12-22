// R16 修复线 1（体验 P3）回归：
// P3-1 异常细提示叠加态高度预算——长段+短段叠加默认合并摘要条
//   （真渲染量测：私密+降级 390 宽 130→54px、三叠 320×568
//   182→61px hero 完整、四叠 234→61px、横屏 57→46px，双主题
//   同值，见汇报）；展开才渲染全文、收起回摘要，焦点不丢。
// P3-2 按压弹簧 .m-press* 真接线（prim-btn/chip、壳 iconbtn/tab/
//   抽屉 chip/modeBar 段、首页今天行），motion 选择器带 button
//   提特异性盖过组件 ease-out（计算样式 transform 首项为
//   cubic-bezier(0.34,1.35,0.64,1) 弹簧，真渲染量测见汇报）。
// P3-3 抽屉副文案与 pill 去重 + 不再省略号截断；首页总结句
//   防劈词/孤行（短句+不可拆词组+balance/keep-all，真渲染
//   逐行量测 390/320 三行干净、412 两行，见汇报）。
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
const prim = await import('../src/components/primitives.js');

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(rootDir, p), 'utf8');

function freshPhone() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  dom.localStorage.clear();
  return buildPhone(document);
}

const PAUSE_PRIVATE = {
  paused: true, kind: 'private',
  reason: '私密模式开着，记忆写入已暂停',
  recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
};
const COUNTS = {
  memoryActive: 128, memoryCandidate: 2, tasksOpen: 3, tasksOverdue: 1, needYou: 3,
};
function makeStore(patch = {}) {
  return createStore({
    route: 'home', theme: 'xiaotao', online: true,
    llmConfigured: true, llmSavedConfigured: true, privateMode: false,
    modelName: 'deepseek-chat', embed: { ready: true, error: null },
    syncConfigured: false, connectState: 'unpaired', hostPending: 0,
    writePause: null, counts: { ...COUNTS }, chatBusy: false,
    ...patch,
  });
}

test('P3-1 私密+降级叠加：合并摘要条全报异常短名，展开全文/收起回摘要', () => {
  const phone = freshPhone();
  const store = makeStore({
    llmConfigured: false, privateMode: true, writePause: PAUSE_PRIVATE, online: false,
    embed: { ready: false, error: 'load failed' },
  });
  const shell = mountAppShell(phone, { store });
  const bar = () => phone.querySelector('.app-shell__modebar');
  const stacked = bar().querySelector('.is-stacked');
  assert.ok(stacked, '叠加态合并成一条摘要');
  assert.equal(bar().querySelectorAll('.app-shell__mode-seg').length, 1,
    '折叠态只占一条细提示高度');
  assert.match(stacked.textContent, /私密暂停远程与写入 · 现在没网/);
  assert.match(stacked.textContent, /展开详情/);
  assert.equal(stacked.getAttribute('aria-expanded'), 'false');
  assert.match(stacked.getAttribute('aria-label'),
    /关掉私密模式（我的 → 数据与私密）后就能记/,
    '折叠态 aria 带恢复路径全文，读屏不藏');
  assert.equal(bar().querySelector('.is-long'), null, '折叠态长段全文不占屏');
  // 展开：全文段一字不少 + 收起钮，焦点落收起钮
  dom.fire(stacked, 'click', {});
  assert.match(bar().textContent, /模型已配置 · 私密模式暂停远程与记忆写入/);
  assert.match(bar().textContent, /已有记忆照常可查，没有丢 · 点这里去处理/);
  assert.match(bar().textContent, /现在没网 · 本地记忆照常可用/);
  assert.doesNotMatch(bar().textContent, /语义模型|关键词兜底/, '语义降级收抽屉，首屏不展示');
  const collapse = bar().querySelector('.is-toggle');
  assert.ok(collapse, '展开态有收起钮');
  assert.equal(collapse.getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, collapse, '展开后焦点不丢');
  // 收起：回摘要条，焦点回摘要钮
  dom.fire(collapse, 'click', {});
  const back = bar().querySelector('.is-stacked');
  assert.ok(back, '收起回摘要条');
  assert.equal(document.activeElement, back, '收起后焦点回摘要钮');
  shell.destroy();
});

test('P3-1 三叠/四叠摘要全报、异常变化重置展开、单长段与纯短段不合并', () => {
  const phone = freshPhone();
  const store = makeStore({
    llmConfigured: false, llmSavedConfigured: false, privateMode: true,
    modelName: null, writePause: PAUSE_PRIVATE,
    embed: { ready: false, error: 'load failed' },
  });
  const shell = mountAppShell(phone, { store });
  const bar = () => phone.querySelector('.app-shell__modebar');
  assert.match(bar().querySelector('.is-stacked').textContent,
    /记忆写入已暂停 · 模型还没配好/, '叠加短名全报不藏（语义降级已收抽屉）');
  dom.fire(bar().querySelector('.is-stacked'), 'click', {});
  assert.ok(bar().querySelector('.is-toggle'), '已展开');
  store.set({ online: false }); // 四叠：异常集合变化
  assert.match(bar().querySelector('.is-stacked').textContent,
    /记忆写入已暂停 · 模型还没配好 · 现在没网/, '叠加短名全报');
  assert.equal(bar().querySelector('.is-toggle'), null,
    '异常变化重置折叠，高度预算不被旧展开态吃掉');
  // 单长段（私密已配置、无其它异常）：全文整行口径不变
  store.set({
    online: true, llmSavedConfigured: true,
    embed: { ready: true, error: null },
  });
  assert.equal(bar().querySelector('.is-stacked'), null, '单长段不合并');
  assert.match(bar().querySelector('.is-long').textContent,
    /模型已配置 · 私密模式暂停远程与记忆写入/);
  // 纯短段（未配置+离线）：等分并排口径不变（语义降级已收抽屉）
  store.set({
    privateMode: false, writePause: null, llmSavedConfigured: false, online: false,
    embed: { ready: false, error: 'load failed' },
  });
  assert.equal(bar().querySelector('.is-stacked'), null, '纯短段不合并');
  assert.equal(bar().querySelectorAll('.app-shell__mode-seg').length, 2);
  shell.destroy();
});

test('P3-1 CSS：叠加摘要整行/展开短段等分/等分口径排除摘要条', () => {
  const css = read('src/components/app-shell.css');
  assert.match(css, /\.app-shell__mode-seg\.is-stacked\s*\{[^}]*flex: 1 1 100%/,
    '摘要条整行一条');
  assert.match(css, /\.app-shell__mode-brief\s*\{[^}]*word-break: keep-all/,
    '摘要整词折行不碎词');
  assert.match(css,
    /modebar:has\(\.app-shell__mode-seg\.is-toggle\)\s*\n\s*\.app-shell__mode-seg:not\(\.is-long\):not\(\.is-toggle\)\s*\{[^}]*flex: 1 1 0/,
    '展开态短段等分并排不逐行堆高');
  assert.match(css,
    /:not\(:has\(\.app-shell__mode-seg\.is-long\)\):not\(:has\(\.app-shell__mode-seg\.is-stacked\)\)/,
    'warn 等分口径排除摘要条（整行合并件不是短段并排）');
});

test('P3-2 按压弹簧接线：prim 构建器/壳/首页真按钮带 m-press 类', () => {
  assert.match(prim.button({ label: '主按钮' }), /class="prim-btn prim-btn--primary m-press"/);
  assert.match(prim.button({ variant: 'icon', icon: 'x', ariaLabel: '关' }),
    /prim-btn--icon m-press-icon/);
  assert.match(prim.btnClass('ghost'), /prim-btn prim-btn--ghost m-press/);
  assert.match(prim.btnClass('icon-plain'), /m-press-icon/);
  assert.match(prim.chip({ label: '芯片' }), /class="prim-chip m-press"/);

  const phone = freshPhone();
  const store = makeStore({
    llmConfigured: false, privateMode: true, writePause: PAUSE_PRIVATE, online: false,
    embed: { ready: false, error: 'load failed' },
  });
  const shell = mountAppShell(phone, { store });
  for (const sel of ['.app-shell__drawerbtn', '.app-shell__drawer-close']) {
    assert.ok(phone.querySelector(sel).classList.contains('m-press-icon'), `${sel} 图标弹簧`);
  }
  assert.ok(phone.querySelector('.app-shell__tab').classList.contains('m-press'), 'tab 弹簧');
  assert.ok(phone.querySelector('.app-shell__drawer-chip').classList.contains('m-press'),
    '抽屉 chip 弹簧');
  assert.ok(phone.querySelector('.is-stacked').classList.contains('m-press-soft'),
    'modeBar 摘要段弹簧');
  shell.destroy();

  const homeRoot = phone.querySelector('#screen-home');
  const home = mountHome(homeRoot, { theme: 'xiaotao', counts: { ...COUNTS }, onGoto() {} });
  assert.ok(homeRoot.querySelector('.home-today__row').classList.contains('m-press-soft'),
    '首页今天行弹簧');
  home.destroy();
});

test('P3-2 motion 特异性：button.m-press 盖过组件 ease-out，reduced 同档关闭', () => {
  const motion = read('src/styles/motion.css');
  // motion.css 级联排在组件 CSS 之前，同特异性会被组件 transition
  // 盖掉——选择器必须带 button 提一档，弹簧才到得了手上。
  assert.match(motion,
    /button\.m-press,\s*\nbutton\.m-press-soft,\s*\nbutton\.m-press-icon\s*\{[^}]*transition:\s*\n\s*transform var\(--dur-2\) var\(--ease-spring\)/,
    '松手弹簧回弹为 transform 首项过渡');
  const reduced = motion.slice(motion.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /button\.m-press,[\s\S]*?transition: none/,
    'reduced 同特异性关弹簧过渡');
  assert.match(reduced, /button\.m-press:active,[\s\S]*?transform: none/,
    'reduced 按下不缩放');
});

test('P3-3 抽屉副文案与 pill 去重：pill 说状态、副文案说补充', () => {
  const phone = freshPhone();
  const store = makeStore({
    llmConfigured: false, llmSavedConfigured: false, modelName: null,
    embed: { ready: false, error: 'load failed' },
  });
  const shell = mountAppShell(phone, { store });
  const row = (k) => phone.querySelector(`.app-shell__drawer-row[data-key="${k}"]`);
  const sub = (k) => row(k).querySelector('.app-shell__drawer-rowsub').textContent;
  const pill = (k) => row(k).querySelector('.app-shell__drawer-pill').textContent;
  assert.equal(pill('model'), '未配置');
  assert.equal(sub('model'), '填自己的 API', '副文案不复读未配置');
  assert.equal(pill('embed'), '降级');
  assert.equal(sub('embed'), '关键词兜底中', '副文案说兜底方式不复读降级');
  store.set({
    llmSavedConfigured: true, privateMode: true, modelName: 'deepseek-chat',
    writePause: PAUSE_PRIVATE, embed: { ready: true, error: null },
    connectState: 'connected',
  });
  assert.equal(pill('model'), '私密暂停');
  assert.equal(sub('model'), 'deepseek-chat · 远程与写入暂停',
    '副文案说暂停范围不复读私密');
  assert.equal(pill('host'), '已连接');
  assert.equal(sub('host'), '可选增强，点开管理', '副文案不复读已连接');
  shell.destroy();
});

test('P3-3 抽屉副文案不再省略号截断、总结句不可拆词组+balance', () => {
  const shellCss = read('src/components/app-shell.css');
  const rowsub = /\.app-shell__drawer-rowsub\s*\{([^}]*)\}/.exec(shellCss)[1];
  assert.doesNotMatch(rowsub, /white-space: nowrap|text-overflow: ellipsis/,
    '副文案折行全可见，不截成「填自…」');
  assert.match(rowsub, /word-break: keep-all/);

  const phone = freshPhone();
  const homeRoot = phone.querySelector('#screen-home');
  const home = mountHome(homeRoot, {
    theme: 'nova',
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
    onGoto() {},
  });
  const summary = homeRoot.querySelector('.home-hero__summary');
  assert.match(summary.textContent, /跟我说「记住我喜欢…」，我替你存进本地记忆。/ /* v1.1 澜姐御姐口吻，不带哦～ */);
  const keeps = summary.querySelectorAll('.home-hero__summary-keep')
    .map((n) => n.textContent);
  assert.deepEqual(keeps, ['「记住我喜欢…」，', '记忆。'],
    '引语与句尾不可拆，不劈喜欢不留孤行（澜姐口吻无哦～）');
  home.destroy();

  const homeCss = read('src/components/home.css');
  const sum = /\.home-hero__summary\s*\{([^}]*)\}/.exec(homeCss)[1];
  assert.match(sum, /text-wrap: balance/);
  assert.match(sum, /word-break: keep-all/);
  assert.match(homeCss, /\.home-hero__summary-keep\s*\{\s*white-space: nowrap/);
});
