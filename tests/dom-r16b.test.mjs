// R16 修复线 2 回归（工程守卫/账面，评审 fe-engineering 必须改）：
// 热区审计 BEM 连字符元素末词入判（抽屉三件进审计面、盲区 50
// 类名处置）、bindScrollFade 重挂重观察/重绑换轴、抽屉关闭
// 焦点救援、home needYou 分项下限、home 死 prop onAsk 清理。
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
const { bindScrollFade, refreshScrollFade } = await import('../src/components/primitives.js');
const { auditTapCss, auditTapTargets } = await import('../scripts/audit-tap-targets.mjs');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const violationsOf = (css) => auditTapCss(css).violations;

test('R16 热区审计末词入判：抽屉 row/chip/close 缩高必红（探针回归）', () => {
  const css = read('src/components/app-shell.css');
  assert.deepEqual(auditTapCss(css, 'app-shell.css').violations, [],
    '现行抽屉三件合规');
  // 评审探针原样：抽屉行 min-height 3.9rem→1.9rem（≈30px）
  const shrunkRow = css.replace('min-height: 3.9rem', 'min-height: 1.9rem');
  assert.notEqual(shrunkRow, css, '探针替换须命中');
  assert.ok(violationsOf(shrunkRow)
    .some((v) => v.includes('.app-shell__drawer-row') && v.includes('< 44px')),
  '缩抽屉行高审计必红（R16 前 checked=0 全盲 PASS）');
  const shrunkChip = css.replace(
    /(\.app-shell__drawer-chip \{[^}]*?)min-height: var\(--tap\)/,
    '$1min-height: 1.9rem');
  assert.notEqual(shrunkChip, css);
  assert.ok(violationsOf(shrunkChip)
    .some((v) => v.includes('.app-shell__drawer-chip')));
  const shrunkClose = css.replace(
    'min-width: var(--tap); min-height: var(--tap)',
    'min-width: 1.9rem; min-height: 1.9rem');
  assert.notEqual(shrunkClose, css);
  assert.ok(violationsOf(shrunkClose)
    .some((v) => v.includes('.app-shell__drawer-close')));
});

test('R16 热区审计盲区处置：真按钮入判、容器/徽标 allowlist 明说', () => {
  // 连字符末词真按钮类小热区必抓（存量盲区代表）
  for (const cls of ['prim-chip', 'settings__theme-opt', 'tasks__need-row',
    'app-shell__mode-seg', 'sec-check', 'connect__manual-toggle',
    'chat-stream__guide-cta', 'composer__pop-item']) {
    const v = violationsOf(`.${cls} { min-height: 20px; }`);
    assert.ok(v.some((x) => x.includes(`.${cls}`)), `${cls} 应入判被抓`);
  }
  // kill 证据面与尺寸面同一谓词：抽屉行 pointer-events:none 必抓
  assert.ok(violationsOf(
    '.app-shell__drawer-row { min-height: 62px; pointer-events: none; }')
    .some((v) => v.includes('pointer-events')));
  // 容器/徽标/文案走 ALLOWLIST 明说，不误报也不默默逃逸
  for (const cls of ['app-shell__drawer-pill', 'prim-card', 'sec-item',
    'mem-item', 'connect__need-item', 'settings__theme-thumb',
    'settings__backup-summary', 'sec-chip--warn']) {
    assert.deepEqual(violationsOf(`.${cls} { min-height: 20px; }`), [],
      `${cls} 应为 allowlist 明说豁免`);
  }
  // 全仓审计：checked 自 259 涨至 306（盲区入判），零违规
  const { checked, violations } = auditTapTargets(join(root, 'src/components'));
  assert.deepEqual(violations, []);
  assert.ok(checked >= 306, `checked 应 ≥306，实测 ${checked}`);
});

test('R16 bindScrollFade：摘除后重挂重观察、重绑换轴生效', async () => {
  const counts = { moObs: 0, roObs: 0, moDisc: 0, roDisc: 0 };
  const prevMO = globalThis.MutationObserver;
  const prevRO = globalThis.ResizeObserver;
  globalThis.MutationObserver = class {
    observe() { counts.moObs++; }
    disconnect() { counts.moDisc++; }
  };
  globalThis.ResizeObserver = class {
    observe() { counts.roObs++; }
    disconnect() { counts.roDisc++; }
  };
  try {
    const tick = async () => { dom.flushRaf(); };
    const node = {
      dataset: {}, isConnected: true,
      scrollWidth: 600, clientWidth: 300, scrollLeft: 0,
      scrollHeight: 300, clientHeight: 300, scrollTop: 0,
      addEventListener: () => {},
    };
    bindScrollFade(node, 'x');
    await tick();
    assert.equal(node.dataset.scrollFade, 'x');
    assert.equal(node.dataset.fade, 'end', 'x 轴尾部还有内容');
    assert.equal(counts.moObs, 1);
    assert.equal(counts.roObs, 1);
    // 摘除：观察器断开（不钉旧节点）
    node.isConnected = false;
    refreshScrollFade(node);
    await tick();
    assert.equal(counts.moDisc, 1);
    assert.equal(counts.roDisc, 1);
    // 同节点重挂再 bind：必须重观察（R16 前 moObs/roObs 停在 1）
    node.isConnected = true;
    bindScrollFade(node, 'x');
    await tick();
    assert.equal(counts.moObs, 2, '重挂后 MO 重观察');
    assert.equal(counts.roObs, 2, '重挂后 RO 重观察');
    // 重绑换轴：dataset 与渐隐按新轴重算（y 轴不可滚 → 清空）
    bindScrollFade(node, 'y');
    await tick();
    assert.equal(node.dataset.scrollFade, 'y', '换轴不许静默忽略');
    assert.equal(node.dataset.fade, '', '按 y 轴重算：不可滚不渐隐');
    node.scrollHeight = 900;
    refreshScrollFade(node);
    await tick();
    assert.equal(node.dataset.fade, 'end', 'y 轴尾部还有内容');
  } finally {
    if (prevMO === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = prevMO;
    if (prevRO === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = prevRO;
  }
});

function freshPhone() {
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
    modelName: 'deepseek-chat', embed: { ready: true, error: null },
    syncConfigured: false, connectState: 'unpaired', hostPending: 0,
    writePause: null, counts: { ...COUNTS }, chatBusy: false, ...patch,
  });
}

test('R16 抽屉焦点救援：goto/快捷问/外部路由关闭不滞留 aria-hidden 区', () => {
  const phone = freshPhone();
  const store = makeStore();
  const asks = [];
  const shell = mountAppShell(phone, { store, onAsk: (t) => asks.push(t) });
  const drawer = phone.querySelector('.app-shell__drawer');
  const btn = phone.querySelector('.app-shell__drawerbtn');
  const row = (k) => drawer.querySelector(`.app-shell__drawer-row[data-key="${k}"]`);

  // goto 行：焦点在行上点击，关闭后给抽屉钮（R16 前滞留抽屉内）
  dom.fire(btn, 'click', {});
  row('memory').focus();
  dom.fire(row('memory'), 'click', {});
  assert.ok(!drawer.classList.contains('is-open'));
  assert.equal(drawer.getAttribute('aria-hidden'), 'true');
  assert.equal(document.activeElement, btn, 'goto 后焦点不滞留');
  assert.equal(store.get().route, 'memory');

  // 快捷问 chip：同口径
  dom.fire(btn, 'click', {});
  const chip = drawer.querySelector('.app-shell__drawer-chip');
  chip.focus();
  dom.fire(chip, 'click', {});
  assert.deepEqual(asks, ['陪我聊聊今天吧']);
  assert.equal(document.activeElement, btn, '快捷问后焦点不滞留');

  // 外部路由变更（hash/装配层 navigate）：抽屉开着、焦点在内
  dom.fire(btn, 'click', {});
  row('host').focus();
  store.set({ route: 'tasks' });
  assert.ok(!drawer.classList.contains('is-open'), '路由变更关抽屉');
  assert.equal(document.activeElement, btn, '外部路由后焦点不滞留');

  // 切主题不关抽屉：焦点留在抽屉内原行（救援不误伤）
  dom.fire(btn, 'click', {});
  row('theme').focus();
  dom.fire(row('theme'), 'click', {});
  assert.ok(drawer.classList.contains('is-open'), '切主题抽屉保持打开');
  assert.ok(drawer.contains(document.activeElement), '主题行焦点仍在抽屉内');
  shell.destroy();
});

test('R16 home needYou 小于分项和：取分项和下限，总数分项对账', () => {
  const phone = freshPhone();
  const screen = phone.querySelector('#screen-home');
  const home = mountHome(screen, {
    theme: 'xiaotao',
    counts: {
      memoryActive: 5, memoryCandidate: 3, tasksOpen: 2, tasksOverdue: 2, needYou: 1,
    },
    onGoto: () => {},
  });
  const row = screen.querySelector('.home-today__row');
  assert.match(row.textContent, /需要你 5 件事/,
    'needYou=1 < 候选3+逾期2，总数取 5（R16 前报 1 与分项对不上）');
  assert.match(row.textContent, /3 条记忆等你确认 · 2 条待办已逾期/);
  assert.doesNotMatch(row.textContent, /其它待确认/);
  assert.match(screen.querySelector('.home-hero__summary').textContent,
    /有 5 件事需要你/);
  home.destroy();
});

test('R16 home 死 prop onAsk 清理：装配层不再传、壳抽屉 onAsk 保留', () => {
  const props = read('src/app/props.js');
  assert.doesNotMatch(props, /onAsk:\s*cb\.onAsk/, 'home props 不再传死 prop');
  assert.doesNotMatch(props, /onAsk:\s*text\s*=>/, 'cb 死回调一并清');
  assert.match(read('src/app.js'), /onAsk:/, '壳抽屉快捷提问 onAsk 保留');
  assert.doesNotMatch(read('src/components/home.js'), /onAsk/,
    'home 组件本就不消费 onAsk');
});
