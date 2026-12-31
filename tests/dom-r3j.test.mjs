// R3 修复线 J 定向测试：secretary 签名假绿 / N3 三残洞 / 热区扩审 /
// toast 优先级 / connect 分区 / settings 主题契约 / shell destroy /
// keyframes 收敛 / 共享时间函数 / 撤销窗口同源。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSecretary } = await import('../src/components/secretary.js');
const { mountConnect } = await import('../src/components/connect.js');
const { mountSettings } = await import('../src/components/settings.js');
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');
const states = await import('../src/components/states.js');
const prim = await import('../src/components/primitives.js');
const { createUpdateRouter } = await import('../src/app/update-router.js');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');

function freshRoot(id = 'screen-home') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}

test('secretary 浅比较真早退：同分钟 now 毫秒不同不重建（R3 P1 假绿）', () => {
  const root = freshRoot('screen-secretary');
  const base = new Date('2026-12-21T09:30:10.100');
  const props = {
    now: base, online: true,
    snapshot: { items: [], needYou: [], notifications: null, permissions: [], timeline: [] },
  };
  const handle = mountSecretary(root, props);
  const hero = root.querySelector('.sec-hero');
  assert.ok(hero);
  handle.update({ ...props, now: new Date('2026-12-21T09:30:59.900') });
  assert.equal(root.querySelector('.sec-hero'), hero, '同分钟同数据 update 节点不变');
  handle.update({ ...props, now: new Date('2026-12-21T09:31:00.000') });
  assert.notEqual(root.querySelector('.sec-hero'), hero, '跨分钟才刷新');
  handle.destroy();
});

test('update-router N3 残洞：延帧复查编辑态 / relatedTarget=null 延帧 / force 尊重编辑', () => {
  const frames = [];
  let editing = false;
  let props = { v: 1 };
  const delivered = [];
  const router = createUpdateRouter({
    getRoute: () => 'memory', isEditing: () => editing,
    schedule: fn => frames.push(fn),
  });
  router.register('memory', { update: p => delivered.push(p.v) }, () => props, ['counts']);
  const screen = document.createElement('main');
  const btn = document.createElement('button');
  screen.append(btn);
  document.body.append(screen);

  // ① relatedTarget=null（iOS 点按钮不聚焦）也延到 click 后
  props = { v: 2 };
  assert.equal(router.flushRoute('memory', { relatedTarget: null, screenEl: screen }), false);
  assert.deepEqual(delivered, [], 'null relatedTarget 不再同步 deliver');
  // ② 延帧期间用户重新聚焦输入框：deliver 前复查，不冲编辑态
  editing = true;
  frames.splice(0).forEach(fn => fn());
  assert.deepEqual(delivered, [], '延帧后已在编辑，不 deliver');
  assert.equal(router.isDirty('memory'), true, '标脏待失焦补送');
  editing = false;
  assert.equal(router.flushRoute('memory'), true);
  assert.deepEqual(delivered, [2]);

  // ③ force 不绕编辑保护
  props = { v: 3 };
  editing = true;
  assert.equal(router.flushRoute('memory', { force: true }), false, 'force 编辑中延后');
  assert.deepEqual(delivered, [2]);
  editing = false;
  assert.equal(router.flushRoute('memory', { force: true }), true, '失焦后 force 补送');
  assert.deepEqual(delivered, [2, 3]);
});

test('热区审计扩审：7 类构造违规全抓，合规不误报', () => {
  const cases = {
    后代覆盖缩小: '.wrap .x-btn{height:20px}',
    修饰类缩小: '.x-btn--small{min-height:20px}',
    width过小: '.x-btn{width:20px;min-height:44px}',
    未知button尾缀: '.foo__button{cursor:pointer;padding:4px}',
    padding加小字号: '.x-btn{padding:12px;font-size:12px}',
    height低于min: '.x-btn{min-height:44px;height:20px}',
    media内缩小: '.x-btn{min-height:44px}@media (max-width:380px){.x-btn{min-height:20px}}',
  };
  for (const [name, css] of Object.entries(cases)) {
    assert.ok(auditTapCss(css).violations.length >= 1, `${name} 应被抓`);
  }
  assert.equal(auditTapCss('.x-btn{min-height:44px;min-width:44px}').violations.length, 0);
  assert.equal(auditTapCss('.x-btn{padding:14px 16px;font-size:14px}').violations.length, 0,
    'padding+行高达标不误报');
});

test('toast：error 不被 info 挤掉，丢弃计数上报', async () => {
  document.body.replaceChildren();
  const droppedBefore = states.droppedToastCount();
  const handles = [];
  // 先填满可见 3 + 队列 3（info），再来 error：应挤掉最旧 info 而非被丢
  for (let i = 0; i < 6; i++) handles.push(states.toast(`info-${i}`, { timeout: 80 }));
  handles.push(states.toast('关键错误', { type: 'error', timeout: 80 }));
  handles.push(states.toast('又一条 info', { timeout: 80 }));
  assert.ok(states.droppedToastCount() > droppedBefore, '丢弃有计数');
  const host = document.querySelector('.states-toasts');
  const visibleText = host.textContent;
  // 关掉可见的，队列补上：error 必须最终上屏
  for (const h of handles.slice(0, 3)) h.dismiss();
  await new Promise(r => setTimeout(r, 260)); // 退场动画后队列补上
  assert.match(document.querySelector('.states-toasts').textContent, /关键错误/,
    `error 上屏（此前可见：${visibleText}）`);
  for (const h of handles) h.dismiss();
});

test('connect 分区签名：latency 变化只重建 health 区', () => {
  const root = freshRoot('screen-connect');
  const props = {
    status: 'connected', tier: 'home', online: true,
    config: { address: 'http://192.168.1.2:8765', hostName: '家里主机' },
    health: { latencyMs: 10, version: '1.0', checks: [] },
    tasks: [], needYou: [],
    onDispatch: async () => {},
  };
  const handle = mountConnect(root, props);
  const health = root.querySelector('.connect__health');
  const dispatch = root.querySelector('.connect__dispatch')
    || [...root.querySelectorAll('section')].at(-2);
  const head = root.querySelector('.connect__head');
  assert.ok(health && dispatch && head);
  handle.update({ health: { latencyMs: 11, version: '1.0', checks: [] } });
  assert.notEqual(root.querySelector('.connect__health'), health, 'health 区重建');
  assert.match(root.querySelector('.connect__health').textContent, /11 ms/);
  assert.equal(root.querySelector('.connect__head'), head, 'header 区 identity 不变');
  const dispatchAfter = root.querySelector('.connect__dispatch')
    || [...root.querySelectorAll('section')].at(-2);
  assert.equal(dispatchAfter, dispatch, 'dispatch 区 identity 不变');
  handle.destroy();
});

test('settings onThemeChange 必填：无回调禁用明说，不静默不一致', () => {
  const root = freshRoot('screen-me');
  const fake = () => ({
    cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; },
    setPrivateMode() {},
  });
  const handle = mountSettings(root, {
    theme: 'xiaotao', llm: fake(), sync: fake(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  const novaBtn = root.querySelector('[data-theme-pick="nova"]');
  assert.equal(novaBtn.disabled, true, '无回调主题钮禁用');
  assert.match(root.textContent, /onThemeChange/, '明说缺回调');
  assert.match(root.textContent, /当前：浅色/, '当前主题如实');
  novaBtn.click();
  assert.match(root.textContent, /当前：浅色/, '点击不假装已切深空');
  handle.destroy();
});

test('shell destroy 拆自有 DOM；装配失败英文串只进详情', () => {
  document.body.replaceChildren();
  const phone = buildPhone(document);
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true, llmConfigured: false,
    modelName: null, embed: { ready: false, error: null },
    syncConfigured: false, chatBusy: false,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  const shell = mountAppShell(phone, { store });
  shell.setScreenState('memory', 'error', {
    error: 'Failed to fetch dynamically imported module: http://x/memory-panel.js',
    onRetry: () => {},
  });
  const err = phone.querySelector('#screen-memory .states-error');
  const detail = err.querySelector('.states-error__detail');
  assert.ok(detail, '技术详情折叠区存在');
  assert.match(detail.textContent, /Failed to fetch/);
  const surface = err.querySelector('.states-error__text p').textContent;
  assert.doesNotMatch(surface, /Failed to fetch/, '屏面文案无英文技术串');
  shell.destroy();
  assert.equal(phone.querySelector('.app-shell__topbar'), null, 'topbar 已拆');
  assert.equal(phone.querySelector('.app-shell__tabbar'), null, 'tabbar 已拆');
  assert.equal(phone.querySelector('.app-shell__modebar'), null, 'modebar 已拆');
});

test('共享时间函数单份 + 撤销窗口文案同源', () => {
  assert.equal(prim.greetingForHour(9), '早上好');
  assert.equal(prim.greetingForHour(9, true), '早上好呀');
  assert.equal(prim.greetingForHour(23, true), '夜深了');
  const now = new Date('2026-12-21T12:00:00');
  assert.equal(prim.dayLabel(new Date('2026-12-21T08:00:00'), now), '今天');
  assert.equal(prim.dayLabel(new Date('2026-12-22T08:00:00'), now), '明天');
  assert.equal(prim.fmtWhen(now.getTime() - 5 * 60000, now.getTime()), '5 分钟前');
  assert.equal(prim.fmtTime(now.getTime(), now), '12:00');
  assert.equal(prim.UNDO_WINDOW_MS, 10000);
  const item = readFileSync(new URL('../src/components/memory-item.js', import.meta.url), 'utf8');
  assert.match(item, /UNDO_WINDOW_MS \/ 1000/, '忘掉文案由常量生成');
  assert.doesNotMatch(item, /6 秒内可撤销/, '6 秒旧文案已清');
  const panel = readFileSync(new URL('../src/components/memory-panel.js', import.meta.url), 'utf8');
  assert.match(panel, /timeout: actionLabel \? UNDO_WINDOW_MS/, '撤销条 timeout 同源，普通提示不久占屏');
});

test('keyframes 收敛：组件 CSS 零私有 keyframes，motion 单份齐全（R3 收口）', () => {
  const dir = new URL('../src/components/', import.meta.url);
  const withKf = readdirSync(dir).filter(f => f.endsWith('.css'))
    .filter(f => /@keyframes/.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(withKf, [],
    '组件 keyframes 全收 motion（chat-stream-pop/composer-spin 亦已收，R3 收口）');
  const motion = readFileSync(new URL('../src/styles/motion.css', import.meta.url), 'utf8');
  for (const name of ['m-rise', 'm-shimmer-x', 'm-spin', 'm-pulse-opacity',
    'm-pop-rise', 'm-pulse-ring', 'm-flow-dot', 'm-pop-up']) {
    assert.match(motion, new RegExp(`@keyframes ${name} \\{`), `motion 有 ${name}`);
  }
});

test('用户气泡有头像，复制+时间在 ops 内（长按/悬停显现）', () => {
  const root = freshRoot('screen-chat');
  const el = document.createElement('div');
  root.append(el);
  const handle = mountMessageBubble(el, { role: 'user', text: '你好', at: Date.now() });
  assert.ok(el.querySelector('.message-bubble__avatar--user'), '用户头像存在');
  const ops = el.querySelector('.message-bubble__ops');
  assert.ok(ops.querySelector('.message-bubble__op'), '复制钮在 ops 内');
  assert.ok(ops.querySelector('.message-bubble__time'), '时间在 ops 内');
  handle.destroy();
});
