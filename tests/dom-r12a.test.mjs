// R12 修复线 1 回归（fe-engineering P2/P3）：
// registry 条目体深度 0 成员白名单 fail-closed（后置 spread/计算
// 键/getter/方法/unicode 键覆盖 file/mounts 七式 + file 值反斜杠
// 转义两式全红，真值/元数据键不误报）、变异守卫 ??=/Object
// ['assign'] 残口 + 假对账信息、moduleExports 除法后正则伪
// export、importsSpecifier 成员空格绕过、stateExempt 锚定 kill
// 目标复合选择器、ctx.ui preventExtensions 陷阱 + ctx.p/config()
// 只读视图。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountConnect, readOnlyUiView } = await import('../src/components/connect.js');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  extractSpecifiers, rewriteSpecifiers, importsSpecifier,
  moduleExports, registryMountErrors,
} = await import('../scripts/import-graph.mjs');

const violationsOf = (css) => auditTapCss(css).violations;
const registryCodes = (body) => new Map([
  ['app/assembly.js', `const REGISTRY = {\n${body}\n};`],
  ['components/home.js', 'export function mountHome() {}'],
  ['components/me.js', 'export function mountMe() {}'],
]);
const assemblyCodes = (assembly) => new Map([
  ['app/assembly.js', assembly],
  ['components/home.js', 'export function mountHome() {}'],
  ['components/me.js', 'export function mountMe() {}'],
]);
const BASE = "file:'components/home.js', mounts:['mountHome']";

test('R12 registry 条目体后置覆盖七式全红（P2 白名单终局）', () => {
  for (const body of [
    `home: { ${BASE}, ...evil },`,
    `home: { ${BASE}, ['file']:'components/me.js' },`,
    `home: { ${BASE}, ['mounts']:['mountMe'] },`,
    `home: { ${BASE}, get file(){ return 'components/me.js'; } },`,
    `home: { ${BASE}, get mounts(){ return ['mountMe']; } },`,
    `home: { ${BASE}, file(){ return 'components/me.js'; } },`,
    `home: { ${BASE}, fil\\u0065:'components/me.js' },`,
  ]) {
    const errors = registryMountErrors(registryCodes(body));
    assert.equal(errors.length, 1, body);
    assert.match(errors[0], /条目体成员非白名单/, body);
  }
  // 同族非白名单形态一并 fail-closed，不逐形态漏
  for (const body of [
    `home: { ${BASE}, set file(v){} },`,
    `home: { ${BASE}, async file(){ return 'components/me.js'; } },`,
    `home: { ${BASE}, *file(){ yield 'components/me.js'; } },`,
    `home: { ${BASE}, file },`,
    `home: { ${BASE}, 'fil\\u0065':'components/me.js' },`,
    `home: { ${BASE}, __proto__:{ file:'components/me.js' } },`,
    `home: { ${BASE}, 0:'x' },`,
    `home: { file:'components/home.js' + '', mounts:['mountHome'] },`,
    `home: { file:'components/home.js', mounts:['mountHome'].concat('mountMe') },`,
    `home: { ${BASE}, file:'components/me.js' },`,
    `home: { ...{ ${BASE} } },`,
  ]) {
    const errors = registryMountErrors(registryCodes(body));
    assert.equal(errors.length, 1, body);
    assert.match(errors[0], /非静态字面量形态/, body);
  }
});

test('R12 registry file 值反斜杠转义两式全红，extractSpecifiers 同口径', () => {
  for (const body of [
    "home: { file:'components\\/home.js', mounts:['mountHome'] },",
    "home: { file:'components/hom\\u0065.js', mounts:['mountHome'] },",
  ]) {
    const errors = registryMountErrors(registryCodes(body));
    assert.equal(errors.length, 1, body);
    assert.match(errors[0], /file 值含反斜杠转义/, body);
  }
  // extractSpecifiers：assembly file 位转义路径样 = bad-registry，
  // rewrite 显式报错不产出未改名路径；相对形态转义同红
  const known = new Set(['components/home.js']);
  for (const code of [
    "const r = { file: 'components\\/home.js' };",
    "const r = { file: 'components/hom\\u0065.js' };",
  ]) {
    const found = extractSpecifiers(code, known, 'app/assembly.js');
    assert.equal(found.length, 1, code);
    assert.equal(found[0].kind, 'bad-registry', code);
    const rw = rewriteSpecifiers(code, 'app/assembly.js', 'abcd1234', known);
    assert.equal(rw.errors.length, 1, code);
  }
  assert.equal(extractSpecifiers(
    "const s = '.\\/home.js';", known, 'components/x.js')[0].kind, 'bad-registry');
  // 非 assembly 文件裸转义路径样是文案口径，不入审不误报（R9 收窄保留）
  assert.deepEqual(extractSpecifiers(
    "const s = 'components\\/home.js';", known, 'components/x.js'), []);
  // 真 file 值照常入边改名
  const ok = extractSpecifiers(
    "const r = { file: 'components/home.js' };", known, 'app/assembly.js');
  assert.deepEqual(ok.map(f => [f.kind, f.target]),
    [['registry', 'components/home.js']]);
});

test('R12 registry 白名单真值不误报：裸键/引号键/元数据键/诱饵在场', () => {
  for (const body of [
    `home: { ${BASE} },`,
    "home: { 'file':'components/home.js', \"mounts\":['mountHome'] },",
    `home: { note:"file:'components/me.js'", ${BASE} },`,
    `home: { note:/file:'components\\/me.js'/, ${BASE} },`,
    'home: { note:`file:\'components/me.js\'`, ' + BASE + ' },',
    `home: { /* file:'components/me.js' */ ${BASE} },`,
    `home: { get:1, async:2, meta:{ tier:'home', tags:['a'] }, ${BASE}, },`,
    `home: { note: cond ? file : x.file, ${BASE} },`,
    "home: { file: /* 旧值 */ 'components/home.js', mounts: /* 名 */ ['mountHome'] },",
    `home: Object.freeze({ ${BASE} }),`,
  ]) {
    assert.deepEqual(registryMountErrors(registryCodes(body)), [], body);
  }
  // 真互换仍抓（白名单不放水对账本身）
  const swapped = registryMountErrors(registryCodes(
    "home: { file:'components/me.js', mounts:['mountHome'] },"));
  assert.equal(swapped.length, 1);
  assert.match(swapped[0], /export 不绑定/);
});

test('R12 REGISTRY 变异守卫残口：??=/Object[\'assign\'] 全红，无假对账信息', () => {
  const base = `const REGISTRY = { home: { ${BASE} } };\n`;
  for (const tail of [
    "REGISTRY.extra ??= { file:'components/me.js', mounts:['mountMe'] };",
    'REGISTRY.extra ||= {};',
    'REGISTRY.home &&= {};',
    "Object['assign'](REGISTRY, { extra: {} });",
    'Object["defineProperty"](REGISTRY, "extra", { value: {} });',
    "Reflect['set'](REGISTRY, 'extra', {});",
    'Object[fn](REGISTRY, {});',
    'Object.assign?.(REGISTRY, {});',
  ]) {
    const errors = registryMountErrors(assemblyCodes(base + tail));
    assert.equal(errors.length, 1, tail);
    assert.match(errors[0], /REGISTRY 定义后变异/, tail);
    assert.doesNotMatch(errors[0], /条目数对账不一致/, tail);
  }
  // 读取/freeze（含计算成员形态）不误报
  assert.deepEqual(registryMountErrors(assemblyCodes(
    base + "const reg = REGISTRY[route]; Object.freeze(REGISTRY);"
    + " Object['freeze'](REGISTRY);"
    + " if (REGISTRY.home.file === 'components/home.js') use(reg);")), []);
});

test('R12 moduleExports 除法后正则伪 export 四式不进表，真 export 不丢', () => {
  for (const code of [
    'foo() /export function mountHome()/g',
    'x /export function mountHome()/',
    'a[0] /export function mountHome()/',
    'x++ /export function mountHome()/',
    'x-- /export const mountHome = 1/',
  ]) {
    assert.ok(!moduleExports(code).has('mountHome'), code);
  }
  for (const code of [
    'const y = a / b; export function mountReal() {}',
    'const y=a/b;export function mountReal(){};const z=c/d;',
    'const y = foo(x) / 2; export function mountReal() {}',
    'const y = a / b / c; export function mountReal() {}',
  ]) {
    assert.deepEqual([...moduleExports(code)], ['mountReal'], code);
  }
});

test('R12 importsSpecifier 成员空格绕过全堵，真 import 照认', () => {
  const spec = './settings-provider.js';
  for (const code of [
    "obj. from('./settings-provider.js')",
    "obj .from('./settings-provider.js')",
    "obj /* 分区 */ . from('./settings-provider.js')",
    "obj\n. from('./settings-provider.js')",
    "obj?.from('./settings-provider.js')",
    "obj. import('./settings-provider.js')",
  ]) {
    assert.equal(importsSpecifier(code, spec), false, code);
  }
  for (const code of [
    "import { mountProviderSection } from './settings-provider.js';",
    "import './settings-provider.js';",
    "const m = await import('./settings-provider.js');",
    "export { x } from './settings-provider.js';",
  ]) {
    assert.equal(importsSpecifier(code, spec), true, code);
  }
});

test('R12 热区 stateExempt 锚定 kill 目标：兄弟/并集/祖先 disabled 不误豁免', () => {
  for (const css of [
    '.is-hidden + .x-btn{display:none;min-height:44px}',
    '.is-hidden ~ .x-btn{display:none;min-height:44px}',
    '.x-btn:is(.is-hidden,.other){display:none;min-height:44px}',
    '[disabled] .x-btn{display:none;min-height:44px}',
    '.is-disabled .x-btn{display:none;min-height:44px}',
    '[aria-disabled="true"] .x-btn{display:none;min-height:44px}',
    '.wrap:is(.is-hidden,.other) .x-btn{display:none;min-height:44px}',
    '.is-hidden .wrap + .x-btn{display:none;min-height:44px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
    assert.match(violationsOf(css)[0], /display:none 使热区不渲染不可点/, css);
  }
  // 本体状态/祖先确隐藏/fieldset 禁用照常豁免
  for (const css of [
    '.x-btn.is-hidden{display:none;min-height:44px}',
    '.x-btn[disabled]{display:none;min-height:44px}',
    '.is-hidden .x-btn{display:none;min-height:44px}',
    '[hidden] .x-btn{display:none;min-height:44px}',
    '.is-hidden > .x-btn{display:none;min-height:44px}',
    'fieldset[disabled] .x-btn{display:none;min-height:44px}',
    'fieldset:disabled .x-btn{display:none;min-height:44px}',
    '.x-btn:is(.is-hidden){display:none;min-height:44px}',
    '.x-btn:is(.is-hidden,.is-disabled){display:none;min-height:44px}',
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

test('R12 ctx 只读视图 preventExtensions/freeze 抛错且不 sabotage 本体', () => {
  const ui = { tier: 'home', guideDone: new Set(['detect']) };
  const view = readOnlyUiView(ui);
  assert.throws(() => Object.preventExtensions(view), /分区 ui 只读/);
  assert.throws(() => Object.freeze(view), /分区 ui 只读/);
  assert.throws(() => Object.preventExtensions(view.guideDone), /分区 ui 只读/);
  // 本体未被改成不可扩展，后续加字段照常
  assert.equal(Object.isExtensible(ui), true);
  ui.newField = 1;
  assert.equal(view.newField, 1, '活读跟随本体新字段');
  assert.equal(Object.isFrozen(ui), false);
});

test('R12 ctx.p/config 只读视图：写/删/嵌套变异抛错，活读跟随', () => {
  const p = {
    status: 'connected',
    config: { address: 'http://192.168.1.20:8765', hostName: '家里主机' },
    tasks: [{ id: 't1', title: '修 CI' }],
  };
  const pView = readOnlyUiView(p, 'p');
  const cfgView = readOnlyUiView(p.config, 'config');
  assert.equal(pView.status, 'connected');
  assert.equal(cfgView.address, 'http://192.168.1.20:8765');
  assert.equal(pView.tasks[0].title, '修 CI');
  assert.throws(() => { pView.status = 'degraded'; }, /分区 p 只读/);
  assert.throws(() => { cfgView.address = 'http://evil'; }, /分区 config 只读/);
  assert.throws(() => { pView.config.address = 'http://evil'; }, /分区 p 只读/);
  assert.throws(() => { delete pView.status; }, /分区 p 只读/);
  assert.throws(() => pView.tasks.push({ id: 't2' }), /分区 p 只读/);
  assert.throws(() => { pView.tasks[0].title = '改'; }, /分区 p 只读/);
  assert.throws(() => pView.tasks.map((t) => { t.title = '改'; }), /分区 p 只读/);
  assert.throws(() => Object.freeze(pView), /分区 p 只读/);
  assert.equal(p.status, 'connected', '抛错写未落本体');
  assert.equal(p.config.address, 'http://192.168.1.20:8765');
  assert.equal(p.tasks[0].title, '修 CI');
  assert.equal(Object.isExtensible(p), true);
  // ctx 构造处真给只读视图，不直交 p/config 原引用
  const body = readFileSync(
    new URL('../src/components/connect.js', import.meta.url), 'utf8');
  assert.match(body, /ui: readOnlyUiView\(ui\)/, 'ctx.ui 是只读视图');
  assert.match(body, /get p\(\) \{ return readOnlyOf\(p, 'p'\); \}/,
    'ctx.p 是只读视图');
  assert.match(body, /config: \(\) => readOnlyOf\(p\.config \|\| emptyConfig, 'config'\)/,
    'ctx.config() 是只读视图');
  assert.doesNotMatch(body, /get p\(\) \{ return p; \}/, 'ctx.p 不直交原引用');
});

test('R12 connect 真挂载：分区经 ctx.p/config 只读视图渲染，update 跟随', () => {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  const root = document.querySelector('#screen-connect');
  const handle = mountConnect(root, {
    theme: 'xiaotao', status: 'connected', tier: 'home',
    config: { address: 'http://192.168.1.20:8765', addressKind: 'lan',
      tokenSaved: true, hostName: '家里主机' },
    health: { latencyMs: 12, version: '1.0', checks: [] },
    tasks: [{ id: 't1', title: '修 CI', botName: '主机', status: 'running',
      stage: '跑测试', progress: 40, updatedAt: Date.now() }],
    needYou: [],
    onDispatch: async () => {}, onTaskOpen() {}, onDisconnect() {},
    onForgetHost() {},
  });
  assert.match(root.textContent, /家里主机/, 'config() 只读视图活读渲染');
  assert.match(root.textContent, /修 CI/, 'ctx.p 只读视图活读渲染');
  handle.update({
    config: { address: 'http://192.168.1.20:8765', addressKind: 'lan',
      tokenSaved: true, hostName: '新主机名' },
    tasks: [{ id: 't2', title: '新任务', botName: '主机', status: 'running',
      stage: '跑测试', progress: 10, updatedAt: Date.now() }],
  });
  assert.match(root.textContent, /新主机名/, 'update 后 config 视图跟随新引用');
  assert.match(root.textContent, /新任务/, 'update 后 p 视图跟随新引用');
  handle.destroy();
});
