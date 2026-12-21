// R9 修复线 4 回归（fe-engineering P3②③④⑥⑦）：
// 热区大小写绕过（NONE/HIDDEN/UNSET）、all:unset !important
// 假恢复、visibility:hidden/opacity:0 入审；registry file:
// 值位误报收窄（只认 app/assembly.js）、长注释不逃逸、
// moduleExports 字符串伪 export 不算。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  extractSpecifiers, rewriteSpecifiers, moduleExports, registryMountErrors,
} = await import('../scripts/import-graph.mjs');

const violationsOf = (css) => auditTapCss(css).violations;

test('R9 热区大小写绕过：NONE/HIDDEN/UNSET 与大写属性名/!IMPORTANT 全抓', () => {
  for (const css of [
    '.x-btn{min-height:44px;pointer-events:NONE}',
    '.x-btn{min-height:44px;POINTER-EVENTS:None !IMPORTANT}',
    '.x-btn{min-height:44px;content-visibility:HIDDEN}',
    '.x-btn{min-height:44px;all:UNSET}',
    '.x-btn{ALL:unset}',
    '.x-btn{cursor:POINTER;min-height:44px;pointer-events:NoNe}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  // 大写合法形态不误报：UNSET 后同权重恢复高度
  assert.deepEqual(violationsOf('.x-btn{all:UNSET;MIN-HEIGHT:44PX}'), []);
});

test('R9 all:unset !important 假恢复：普通高度救不回，同权重才算恢复', () => {
  const fake = violationsOf('.x-btn{all:unset !important;min-height:44px}');
  assert.equal(fake.length, 1);
  assert.match(fake[0], /all:unset 清掉热区尺寸且未以同等\/更高权重恢复/);
  assert.deepEqual(
    violationsOf('.x-btn{all:unset !important;min-height:44px !important}'), []);
  assert.deepEqual(violationsOf('.x-btn{all:unset;min-height:44px}'), []);
  // 普通 all 配 important 高度任意位置真恢复
  assert.deepEqual(violationsOf('.x-btn{min-height:44px !important;all:unset}'), []);
  // important 高度在 important all 之前仍被清（同权重后者胜）
  assert.equal(
    violationsOf('.x-btn{min-height:44px !important;all:unset !important}').length, 1);
});

test('R9 visibility:hidden/opacity:0 入审，隐藏态形态豁免，末值/权重胜出', () => {
  for (const css of [
    '.x-btn{min-height:44px;visibility:hidden}',
    '.x-btn{min-height:44px;visibility:COLLAPSE}',
    '.x-btn{min-height:44px;opacity:0}',
    '.x-btn{min-height:44px;opacity:0%}',
    '.x-btn{min-height:44px;opacity:.0}',
    '.home-chip{min-height:44px;opacity:0}', // 连字符尾缀真可点类
    '.x-btn{min-height:44px;opacity:1;opacity:0 !important;opacity:1}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  for (const css of [
    '.x-btn{min-height:44px;opacity:.5}',
    '.x-btn{min-height:44px;opacity:0;opacity:1}',
    '.x-btn.is-hidden{min-height:44px;opacity:0;visibility:hidden}',
    '.x-btn[hidden]{min-height:44px;opacity:0}',
    '.x-btn:disabled{min-height:44px;opacity:0}',
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

const KNOWN = new Set(['app/assembly.js', 'components/home.js', 'components/settings.js']);

test('R9 registry file: 值位误报收窄：非 registry 文件普通数据对象不红不改写', () => {
  for (const code of [
    "const x = { file: 'docs/guide.js' };",
    "const x = { file: 'components/home.js' };", // 已知路径也不入边不改写
    "const x = { file: 'components/hmoe.js', mounts: ['mountHome'] };",
  ]) {
    assert.deepEqual(extractSpecifiers(code, KNOWN, 'components/home.js'), [], code);
    const r = rewriteSpecifiers(code, 'components/home.js', 'abcd1234', KNOWN);
    assert.deepEqual(r.errors, [], code);
    assert.equal(r.code, code, '非 registry file: 值不许被改名改写');
  }
});

test('R9 registry file: assembly 内仍对账，长注释间隔不逃逸', () => {
  const bad = "home: { file: 'components/hmoe.js', mounts: ['mountHome'] }";
  assert.equal(extractSpecifiers(bad, KNOWN, 'app/assembly.js')[0].kind, 'bad-registry');
  const longGap = `home: { file: /* ${'x'.repeat(300)} */ 'components/hmoe.js' }`;
  assert.equal(
    extractSpecifiers(longGap, KNOWN, 'app/assembly.js')[0].kind, 'bad-registry',
    'file: 与值间隔超 40 字符长注释不许逃逸');
  const lineGap = "home: { file: // 注释\n 'components/hmoe.js' }";
  assert.equal(extractSpecifiers(lineGap, KNOWN, 'app/assembly.js')[0].kind, 'bad-registry');
  const good = "home: { file: 'components/home.js', mounts: ['mountHome'] }";
  assert.equal(extractSpecifiers(good, KNOWN, 'app/assembly.js')[0].kind, 'registry');
  // mounts 对账同口径：assembly 内 file 长注释仍解析
  const codes = new Map([
    ['app/assembly.js',
      `const REGISTRY = {\n home: { file: /* ${'y'.repeat(200)} */ 'components/home.js', mounts: ['mountHome'] },\n};`],
    ['components/home.js', 'export function mountHome() {}'],
  ]);
  assert.deepEqual(registryMountErrors(codes), []);
});

test('R9 moduleExports 字符串/模板/注释/正则伪 export 不算，真 export 不误剥', () => {
  assert.deepEqual(
    [...moduleExports('const s = "export function mountFake(){}"; export function mountReal() {}')],
    ['mountReal']);
  assert.deepEqual(
    [...moduleExports("const s = 'export const mountFake = 1'; export const mountReal = 1;")],
    ['mountReal']);
  assert.deepEqual(
    [...moduleExports('const s = `export function mountFake(){}`; export { a as mountReal };')],
    ['mountReal']);
  assert.deepEqual(
    [...moduleExports('// export function mountFake(){}\n/* export function mountFake2(){} */\nexport default 1;')],
    ['default']);
  assert.deepEqual(
    [...moduleExports('const r = /export function mountFake/; export function mountReal() {}')],
    ['mountReal']);
  // 除法后真 export 不被当正则剥掉；字符串内转义引号不提前结束
  assert.deepEqual(
    [...moduleExports('const x = a / b; export function mountReal() {}')], ['mountReal']);
  assert.deepEqual(
    [...moduleExports('const s = "a\\" export function mountFake(){}"; export function mountReal() {}')],
    ['mountReal']);
  // 伪 export 不能让 mounts 互换假绿
  const codes = new Map([
    ['app/assembly.js',
      "const REGISTRY = {\n home: { file: 'components/settings.js', mounts: ['mountHome'] },\n};"],
    ['components/settings.js',
      'const s = "export function mountHome(){}"; export function mountSettings() {}'],
  ]);
  const errors = registryMountErrors(codes);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /mounts \[mountHome\] 与目标 components\/settings\.js export 不绑定/);
});
