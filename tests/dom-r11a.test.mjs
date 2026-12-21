// R11 修复线 1 回归（fe-engineering P2/P3）：
// registry 条目体注释/字符串/正则诱饵不盖真值（提取与
// dupKeys 同口径）、REGISTRY freeze 包裹支持 + 定义后变异
// 守卫、moduleExports export default / 控制头后正则伪
// export、热区 stateExempt 本体位锚定、all:var() 入审、
// smoke 父 import 判定剥注释/字符串诱饵。集成收口补：connect
// ctx.ui 分区只读 Proxy 视图（活读转发、写/删抛错）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { readOnlyUiView } = await import('../src/components/connect.js');

const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  importsSpecifier, moduleExports, registryMountErrors,
} = await import('../scripts/import-graph.mjs');

const violationsOf = (css) => auditTapCss(css).violations;
const registryCodes = (body) => new Map([
  ['app/assembly.js', `const REGISTRY = {\n${body}\n};`],
  ['components/home.js', 'export function mountHome() {}'],
  ['components/settings.js', 'export function mountSettings() {}'],
]);
const assemblyCodes = (assembly) => new Map([
  ['app/assembly.js', assembly],
  ['components/home.js', 'export function mountHome() {}'],
  ['components/settings.js', 'export function mountSettings() {}'],
]);

test('R11 registry 注释/字符串诱饵三式不盖真互换（P2）', () => {
  // 注释 file 诱饵 + 真 file 互换：旧提取取注释首命中假绿
  for (const body of [
    "home: { /* file:'components/home.js' */ file:'components/settings.js', mounts:['mountHome'] },",
    "home: { file:'components/settings.js', /* mounts:['mountSettings'] */ mounts:['mountHome'] },",
    'home: { note:"file:\'components/home.js\'", file:\'components/settings.js\', mounts:[\'mountHome\'] },',
    // 同族：行注释/正则/模板诱饵
    "home: { // file:'components/home.js'\n file:'components/settings.js', mounts:['mountHome'] },",
    "home: { note:/file:'components\\/home.js'/, file:'components/settings.js', mounts:['mountHome'] },",
    "home: { note:`file:'components/home.js'`, file:'components/settings.js', mounts:['mountHome'] },",
  ]) {
    const errors = registryMountErrors(registryCodes(body));
    assert.equal(errors.length, 1, body);
    assert.match(errors[0], /registry home: mounts \[mountHome\] 与目标 components\/settings\.js export 不绑定/, body);
  }
});

test('R11 registry 诱饵在场但真值正确放行，旧 file 注释掉改新值不误报', () => {
  for (const body of [
    "home: { /* file:'components/settings.js' */ file:'components/home.js', mounts:['mountHome'] },",
    "home: { file:'components/home.js', /* mounts:['mountSettings'] */ mounts:['mountHome'] },",
    'home: { note:"file:\'components/settings.js\'", file:\'components/home.js\', mounts:[\'mountHome\'] },',
    // file/mounts 键与值间隔注释照常读真值
    "home: { file: /* 旧值 settings */ 'components/home.js', mounts: /* 名 */ ['mountHome'] },",
    // 引号键 + 诱饵同口径
    "'home': { /* 'file':'components/settings.js' */ 'file':'components/home.js', 'mounts':['mountHome'] },",
    // 三元/成员里的 file 不是键，不误计重复
    "home: { note: cond ? file : x.file, file:'components/home.js', mounts:['mountHome'] },",
  ]) {
    assert.deepEqual(registryMountErrors(registryCodes(body)), [], body);
  }
  // 嵌套 file/mounts（spread 展开）不冒充顶层真值
  const nested = registryMountErrors(registryCodes(
    "home: { ...{ file:'components/home.js', mounts:['mountHome'] } },"));
  assert.equal(nested.length, 1);
  assert.match(nested[0], /键重复\/嵌套: file,mounts/);
});

test('R11 REGISTRY freeze 包裹支持：顶层/条目级，互换照抓', () => {
  assert.deepEqual(registryMountErrors(assemblyCodes(
    "const REGISTRY = Object.freeze({ home: { file:'components/home.js', mounts:['mountHome'] } });")), []);
  assert.deepEqual(registryMountErrors(registryCodes(
    "home: Object.freeze({ file:'components/home.js', mounts:['mountHome'] }),")), []);
  const swapped = registryMountErrors(assemblyCodes(
    "const REGISTRY = Object.freeze({ home: { file:'components/settings.js', mounts:['mountHome'] } });"));
  assert.equal(swapped.length, 1);
  assert.match(swapped[0], /export 不绑定/);
  // 字符串/注释里的假 REGISTRY 不算定义，真表互换照抓
  const decoy = registryMountErrors(assemblyCodes(
    'const s = "REGISTRY = { home: { file:\'components/home.js\', mounts:[\'mountHome\'] } }";\n'
    + "const REGISTRY = { home: { file:'components/settings.js', mounts:['mountHome'] } };"));
  assert.equal(decoy.length, 1);
  assert.match(decoy[0], /export 不绑定/);
});

test('R11 REGISTRY 定义后变异显式报错，读取/freeze 不误报', () => {
  const base = "const REGISTRY = { home: { file:'components/home.js', mounts:['mountHome'] } };\n";
  for (const tail of [
    "REGISTRY.home = { file:'components/settings.js', mounts:['mountHome'] };",
    "REGISTRY.home.file = 'components/settings.js';",
    "REGISTRY['home'] = { file:'components/settings.js', mounts:['mountHome'] };",
    'Object.assign(REGISTRY, { home: {} });',
    "Object.defineProperty(REGISTRY, 'home', { value: {} });",
    'delete REGISTRY.home;',
    'REGISTRY = {};',
  ]) {
    const errors = registryMountErrors(assemblyCodes(base + tail));
    assert.ok(errors.some(e => /REGISTRY (定义后变异|重赋值)/.test(e)), tail);
  }
  assert.deepEqual(registryMountErrors(assemblyCodes(
    base + 'const reg = REGISTRY[route]; Object.freeze(REGISTRY);'
    + " if (REGISTRY.home.file === 'components/home.js') use(reg);")), []);
});

test('R11 moduleExports：export default/控制头后正则伪 export 不算', () => {
  for (const code of [
    'export default /export function mountHome()/',
    "if (x) /export function mountHome()/.test('')",
    "while (x) /export function mountHome()/.test('')",
    "for (;;) /export function mountHome()/.test('')",
    "else if (x) /export function mountHome()/.test('')",
    "with (o) /export function mountHome()/.test('')",
  ]) {
    assert.ok(!moduleExports(code).has('mountHome'), code);
  }
  assert.ok(moduleExports('export default /x/').has('default'));
  // 除法不误剥：真 export 不丢
  for (const code of [
    'const y = (a + b) / c; export function mountReal() {}',
    'const y = foo(x) / 2; export function mountReal() {}',
    'const y = obj.if(x) / 2; export function mountReal() {}',
    'if (x) y(); export function mountReal() {}',
  ]) {
    assert.deepEqual([...moduleExports(code)], ['mountReal'], code);
  }
});

test('R11 热区 stateExempt 本体位锚定：边界误豁免全抓', () => {
  for (const css of [
    '.x-btn.is-hidden-x{display:none;min-height:44px}',
    '.x-btn.is-disabled-x{display:none;min-height:44px}',
    '.x-aria-disabled-btn{display:none;min-height:44px}',
    '.x-btn[data-aria-disabled]{display:none;min-height:44px}',
    '.x-btn[data-x=".is-hidden"]{display:none;min-height:44px}',
    '.x-btn[data-x="].is-hidden"]{display:none;min-height:44px}',
    '.x-btn[aria-disabled="false"]{display:none;min-height:44px}',
    '.x-btn[hidden=false]{display:none;min-height:44px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
    assert.match(violationsOf(css)[0], /display:none 使热区不渲染不可点/, css);
  }
  // 真状态形态照常豁免
  for (const css of [
    '.x-btn.is-hidden{display:none;min-height:44px}',
    '.x-btn.is-disabled{display:none;min-height:44px}',
    '.x-btn[aria-disabled]{display:none;min-height:44px}',
    '.x-btn[aria-disabled="true"]{display:none;min-height:44px}',
    '.x-btn[hidden]{display:none;min-height:44px}',
    '.x-btn[disabled]{display:none;min-height:44px}',
    '.x-btn:disabled{display:none;min-height:44px}',
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

test('R11 热区 all:var() 入审：解析重置/不可证/恢复同口径', () => {
  for (const css of [
    ':root{--a:unset}.x-btn{min-height:44px;all:var(--a)}',
    '.x-btn{min-height:44px;all:var(--a,unset)}',
    '.x-btn{--a:initial;all:var(--a)}',
  ]) {
    const v = violationsOf(css);
    assert.equal(v.length, 1, css);
    assert.match(v[0], /all:(unset|initial) 清掉热区尺寸/, css);
  }
  const unprovable = violationsOf('.x-btn{min-height:44px;all:var(--unknown)}');
  assert.equal(unprovable.length, 1);
  assert.match(unprovable[0], /all: var\(--unknown\) 不可证非重置值/);
  // 重置后同权重恢复高度放行（var 解析/不可证同口径）
  assert.deepEqual(violationsOf(':root{--a:unset}.x-btn{all:var(--a);min-height:44px;min-width:44px;cursor:pointer}'), []);
  assert.deepEqual(violationsOf('.x-btn{all:var(--unknown);min-height:44px;min-width:44px;cursor:pointer}'), []);
  // 解析出非 CSS-wide 关键字是无效声明，不判
  assert.deepEqual(violationsOf('.x-btn{all:var(--a,block);min-height:44px;min-width:44px;cursor:pointer}'), []);
});

test('R11 smoke 父 import 判定剥注释/字符串诱饵', () => {
  const spec = './settings-provider.js';
  for (const code of [
    "// from './settings-provider.js'",
    "/* import x from './settings-provider.js' */",
    'const s = "from \'./settings-provider.js\'";',
    "const s = `import './settings-provider.js'`;",
    "const re = /from '.\\/settings-provider.js'/;",
    "const o = { from: './settings-provider.js' };",
  ]) {
    assert.equal(importsSpecifier(code, spec), false, code);
  }
  for (const code of [
    "import { mountProviderSection } from './settings-provider.js';",
    "import './settings-provider.js';",
    "const m = await import('./settings-provider.js');",
    "export { x } from './settings-provider.js';",
    "import {\n  a,\n} from /* 分区 */ './settings-provider.js';",
  ]) {
    assert.equal(importsSpecifier(code, spec), true, code);
  }
});

test('R11 集成 ctx.ui 只读视图：分区写/删抛错，活读跟随本体', () => {
  const ui = {
    tier: 'home', guideStep: 0, guideDone: new Set(['detect']),
    formErrors: {}, formWarnings: [], pairCode: '',
  };
  const view = readOnlyUiView(ui);
  // 活读：本体（connect.js 自身）写 ui 不受影响，视图跟随新值
  ui.tier = 'cloud'; ui.guideStep = 2; ui.pairCode = 'sa-pair://v1?x';
  ui.guideDone.add('install');
  ui.formErrors = { address: '地址不对' };
  ui.formWarnings.push('提醒');
  assert.equal(view.tier, 'cloud');
  assert.equal(view.guideStep, 2);
  assert.equal(view.pairCode, 'sa-pair://v1?x');
  assert.equal(view.guideDone.has('install'), true, '嵌套 Set 活读');
  assert.equal(view.formErrors.address, '地址不对', '嵌套对象活读');
  assert.deepEqual(view.formWarnings.map((w) => w), ['提醒'], '嵌套数组活读');
  // 分区写/删/定义/嵌套变异一律抛错，且不落本体
  assert.throws(() => { view.tier = 'home'; }, /分区 ui 只读/);
  assert.throws(() => { view.newField = 1; }, /分区 ui 只读/);
  assert.throws(() => { delete view.tier; }, /分区 ui 只读/);
  assert.throws(() => Object.defineProperty(view, 'tier', { value: 'x' }),
    /分区 ui 只读/);
  assert.throws(() => { view.formErrors.address = ''; }, /分区 ui 只读/);
  assert.throws(() => { delete view.formErrors.address; }, /分区 ui 只读/);
  assert.throws(() => view.guideDone.add('pair'), /分区 ui 只读/);
  assert.throws(() => view.guideDone.delete('detect'), /分区 ui 只读/);
  assert.throws(() => view.formWarnings.push('x'), /分区 ui 只读/);
  assert.equal(ui.tier, 'cloud', '抛错写未落本体');
  assert.equal(ui.guideDone.has('pair'), false);
  assert.deepEqual(ui.formWarnings, ['提醒']);
  // ctx 构造处真给只读视图，不直交可写 ui
  const body = readFileSync(
    new URL('../src/components/connect.js', import.meta.url), 'utf8');
  assert.match(body, /ui: readOnlyUiView\(ui\)/, 'ctx.ui 是只读视图');
  assert.doesNotMatch(body, /const ctx = \{\s*\n\s*uid, ui,/,
    'ctx 不直交可写 ui');
});
