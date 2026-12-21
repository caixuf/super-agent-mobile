// R10 修复线 1 回归（fe-engineering P2/P3 清零）：
// registry 引号键解析对账/计算键与异形态显式报错/条目数对账、
// 热区 display:none 入 kill、@MEDIA 大写、:not() 不误豁免、
// kill 值 var() 不可证判违规、moduleExports 关键字后正则伪
// export、file: >2000 字注释不逃逸、smoke SUBMODULES 陈旧
// 豁免报错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  extractSpecifiers, moduleExports, registryMountErrors,
} = await import('../scripts/import-graph.mjs');

const violationsOf = (css) => auditTapCss(css).violations;
const registryCodes = (body) => new Map([
  ['app/assembly.js', `const REGISTRY = {\n${body}\n};`],
  ['components/home.js', 'export function mountHome() {}'],
  ['components/settings.js', 'export function mountSettings() {}'],
]);

test('R10 registry 引号键正常解析对账：互换报错、正确放行', () => {
  // 引号键 + file 互换 + mounts 不绑定：旧解析器整条跳过返回零错误
  const swapped = registryMountErrors(registryCodes(
    "'home': { file: 'components/settings.js', mounts: ['mountHome'] },\n"
    + "me: { file: 'components/settings.js', mounts: ['mountSettings'] },"));
  assert.equal(swapped.length, 1);
  assert.match(swapped[0], /registry home: mounts \[mountHome\] 与目标 components\/settings\.js export 不绑定/);
  // 双引号键 + 正确绑定放行；引号 file/mounts 键同口径
  assert.deepEqual(registryMountErrors(registryCodes(
    '"home": { "file": \'components/home.js\', "mounts": [\'mountHome\'] },')), []);
  // 引号键 file 目标不存在同样报错（不是跳过）
  const missing = registryMountErrors(registryCodes(
    "'home': { file: 'components/hmoe.js', mounts: ['mountHome'] },"));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /registry home: file 目标不存在/);
});

test('R10 registry 计算键/spread/异形态显式报错，不静默跳过', () => {
  for (const [body, pattern] of [
    ["['home']: { file: 'components/settings.js', mounts: ['mountHome'] },\n"
      + "me: { file: 'components/settings.js', mounts: ['mountSettings'] },",
      /registry 计算键 \['home'\] 无法静态对账/],
    ["...{ home: { file: 'components/home.js', mounts: ['mountHome'] } },",
      /registry spread 条目.*无法静态对账/],
    ['home,', /registry home: 非「键: \{file, mounts\}」静态形态/],
    ["get home() { return {}; },", /registry get: 非「键: \{file, mounts\}」静态形态/],
    ['home: someRegistryEntry,', /registry home: 条目值非对象字面量/],
    // mounts 混非字符串元素：只取字符串部分是部分解析，同口径报错
    ["home: { file: 'components/home.js', mounts: ['mountHome', extraMount] },",
      /mounts 含非字符串元素/],
    // file 键重复：运行时后者胜、解析取前者，互换假绿同族报错
    ["home: { file: 'components/home.js', file: 'components/settings.js', mounts: ['mountHome'] },",
      /键重复\/嵌套: file/],
  ]) {
    const errors = registryMountErrors(registryCodes(body));
    assert.equal(errors.length, 1, body);
    assert.match(errors[0], pattern, body);
  }
  // 正常多条目 + 注释间隔不误报（条目数对账一致）
  assert.deepEqual(registryMountErrors(registryCodes(
    "home: { file: 'components/home.js', mounts: ['mountHome'] }, // 首页\n"
    + "/* 设置 */ me: { file: 'components/settings.js', mounts: ['mountSettings'] },")), []);
});

test('R10 热区 display:none 入 kill：裸藏违规，隐藏态/末值恢复豁免', () => {
  for (const css of [
    '.x-btn{display:none;min-height:44px}',
    '.x-btn{DISPLAY:NONE;min-height:44px}',
    '.home-chip{display:none;min-height:44px}', // 连字符尾缀真可点类
    '.x-btn{display:flex;display:none !important;min-height:44px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
    assert.match(violationsOf(css)[0], /display:none 使热区不渲染不可点/);
  }
  for (const css of [
    '.x-btn[hidden]{display:none;min-height:44px}',
    '.x-btn.is-hidden{display:none;min-height:44px}',
    '.x-btn:disabled{display:none;min-height:44px}',
    '.x-btn{display:none;display:flex;min-height:44px}', // 末值胜出真恢复
    '.x-btn::after{display:none;min-height:44px}', // 伪元素非热区本体
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

test('R10 热区 @MEDIA/@SUPPORTS 大写整块入审（含嵌套）', () => {
  for (const css of [
    '@MEDIA (max-width:600px){.x-btn{pointer-events:none;min-height:44px}}',
    '@SUPPORTS (display:grid){.x-btn{display:none;min-height:44px}}',
    '@Layer base{.x-btn{opacity:0;min-height:44px}}',
    '.x-btn{ @MEDIA (max-width:600px){ display:none; } min-height:44px }',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  // 大写 at-rule 内合法规则不误报
  assert.deepEqual(
    violationsOf('@MEDIA (max-width:600px){.x-btn{min-height:44px}}'), []);
});

test('R10 热区 :not()/:has() 内状态类不误豁免，:is() 本体状态仍豁免', () => {
  for (const css of [
    ':not(.is-hidden) .x-btn{opacity:0;min-height:44px}',
    '.x-btn:not([hidden]){display:none;min-height:44px}',
    '.x-btn:not(.is-disabled){pointer-events:none;min-height:44px}',
    '.x-btn:has(.is-hidden){opacity:0;min-height:44px}',
    '.x-btn[aria-disabled="false"]{opacity:0;min-height:44px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  for (const css of [
    '.x-btn:is(.is-hidden){opacity:0;min-height:44px}',
    '.x-btn.is-hidden:not(.is-on){opacity:0;min-height:44px}',
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

test('R10 热区 kill 值 var() 不可证判违规，可解析按解析值判', () => {
  for (const css of [
    '.x-btn{min-height:44px;pointer-events:var(--pe)}',
    '.x-btn{min-height:44px;opacity:var(--o)}',
    '.x-btn{min-height:44px;visibility:var(--v)}',
    '.x-btn{min-height:44px;display:var(--d)}',
    '.x-btn{min-height:44px;content-visibility:var(--cv)}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
    assert.match(violationsOf(css)[0], /不可证非不可点值/);
  }
  // 同文件可解析：解析为 kill 值判 kill、非 kill 值放行
  assert.equal(violationsOf(
    ':root{--pe:none}.x-btn{min-height:44px;pointer-events:var(--pe)}').length, 1);
  assert.deepEqual(violationsOf(
    ':root{--pe:auto}.x-btn{min-height:44px;pointer-events:var(--pe)}'), []);
  assert.equal(violationsOf(
    '.x-btn{min-height:44px;pointer-events:var(--pe,none)}').length, 1);
  assert.deepEqual(violationsOf(
    '.x-btn{min-height:44px;pointer-events:var(--pe,auto)}'), []);
  assert.deepEqual(violationsOf(
    '.x-btn{min-height:44px;opacity:var(--o,1)}'), []);
  // 隐藏态豁免口径一致
  assert.deepEqual(violationsOf(
    '.x-btn[hidden]{min-height:44px;pointer-events:var(--pe)}'), []);
});

test('R10 moduleExports 关键字后正则伪 export 不算，真 export 不误剥', () => {
  for (const code of [
    'function f() { return /export function mountFake()/; } export function mountReal() {}',
    'switch (x) { case /export function mountFake()/: break; } export function mountReal() {}',
    'const t = typeof /export function mountFake()/; export function mountReal() {}',
    'async function f() { await /export function mountFake()/; } export function mountReal() {}',
    'function* g() { yield /export function mountFake()/; } export function mountReal() {}',
  ]) {
    assert.deepEqual([...moduleExports(code)], ['mountReal'], code);
  }
  // 属性名 return 后的除法、postfix ++ 后的除法不误剥真 export
  assert.deepEqual(
    [...moduleExports('const y = obj.return / b; export function mountReal() {}')],
    ['mountReal']);
  assert.deepEqual(
    [...moduleExports('let a = 1; const y = a++ / b; export function mountReal() {}')],
    ['mountReal']);
  // 伪 export 不能让 mounts 互换假绿（return 正则版）
  const codes = new Map([
    ['app/assembly.js',
      "const REGISTRY = {\n home: { file: 'components/settings.js', mounts: ['mountHome'] },\n};"],
    ['components/settings.js',
      'function f() { return /export function mountHome()/; } export function mountSettings() {}'],
  ]);
  const errors = registryMountErrors(codes);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /export 不绑定/);
});

test('R10 registry file: >2000 字注释间隔不逃逸 extract 改写对账', () => {
  const known = new Set(['components/home.js']);
  const longGap = `home: { file: /* ${'x'.repeat(5000)} */ 'components/hmoe.js' }`;
  assert.equal(
    extractSpecifiers(longGap, known, 'app/assembly.js')[0].kind, 'bad-registry');
  const longGood = `home: { file: /* ${'x'.repeat(5000)} */ 'components/home.js' }`;
  assert.equal(
    extractSpecifiers(longGood, known, 'app/assembly.js')[0].kind, 'registry');
  // file: 与值之间隔真代码不锚定（普通字符串不入边）
  const intervening = "const o = { file: other }; const s = 'components/hmoe.js';";
  assert.deepEqual(extractSpecifiers(intervening, known, 'app/assembly.js'), []);
});

test('R10 smoke SUBMODULES 陈旧豁免报错（文件不存在不静默保留）', () => {
  const root = mkdtempSync(join(tmpdir(), 'sa-r10-smoke-'));
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    mkdirSync(join(root, 'src/components'), { recursive: true });
    for (const f of ['smoke.mjs', 'audit-tap-targets.mjs', 'import-graph.mjs']) {
      copyFileSync(join('scripts', f), join(root, 'scripts', f));
    }
    // 父组件在、拆分件 settings-provider 等全缺：豁免陈旧须在
    // build 前显式红（沙箱无 build.mjs，走到 build 即证未拦）。
    writeFileSync(join(root, 'src/components/settings.js'), 'export {};\n');
    writeFileSync(join(root, 'src/components/connect.js'), 'export {};\n');
    const env = { ...process.env };
    delete env.SA_SMOKE_NO_BUILD;
    const r = spawnSync(process.execPath, ['scripts/smoke.mjs'],
      { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /SUBMODULES 豁免陈旧：settings-provider\.js 不存在/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
