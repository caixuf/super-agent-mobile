// R8 修复线 4 回归（fe-experience P2-1/P3 + fe-engineering P3）：
// 横屏私密长状态段换行不截断 + chips 渐隐提示（CSS 静态断言，
// 真渲染量测在门禁外实测）、registry mounts 静态对账（home↔me
// 互换 build/smoke 双红的函数口径）、路径样文案字符串误报收窄
// （只对账 registry 形态）、热区 all:unset/pointer-events:none/
// content-visibility:hidden 三构造抓。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  rewriteSpecifiers, extractSpecifiers, registryMountErrors, moduleExports,
} = await import('../scripts/import-graph.mjs');

const KNOWN = new Set([
  'app.js', 'app/assembly.js', 'app/counts.js',
  'components/home.js', 'components/settings.js',
]);

function srcModuleCodes() {
  const codes = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        codes.set(p.slice('src/'.length), readFileSync(join(root, p), 'utf8'));
      }
    }
  };
  walk('src');
  return codes;
}

test('R8 registry mounts 对账：真仓 REGISTRY 与各目标 export 绑定', () => {
  assert.deepEqual(registryMountErrors(srcModuleCodes()), []);
});

test('R8 registry mounts 对账：home↔me 互换双条报错（修前 build+smoke 双绿）', () => {
  const codes = srcModuleCodes();
  const swapped = codes.get('app/assembly.js')
    .replace("home: { file: 'components/home.js', mounts: ['mountHome']",
      "home: { file: 'components/settings.js', mounts: ['mountHome']")
    .replace("me: { file: 'components/settings.js', mounts: ['mountSettings'",
      "me: { file: 'components/home.js', mounts: ['mountSettings'");
  assert.notEqual(swapped, codes.get('app/assembly.js'), '互换须真生效');
  codes.set('app/assembly.js', swapped);
  const errors = registryMountErrors(codes);
  assert.equal(errors.length, 2, errors.join('\n'));
  assert.match(errors[0], /registry home: mounts \[mountHome\] 与目标 components\/settings\.js export 不绑定/);
  assert.match(errors[1], /registry me: mounts \[mountSettings, mountMe\] 与目标 components\/home\.js export 不绑定/);
});

test('R8 registry mounts 对账：拼错/目标缺失/非静态形态/空表显式报错不跳过', () => {
  const base = new Map([
    ['components/home.js', 'export function mountHome() {}'],
    ['components/settings.js', 'export function mountSettings() {}'],
  ]);
  const withAssembly = (body) => new Map([
    ...base, ['app/assembly.js', `const REGISTRY = {\n${body}\n};`],
  ]);
  // mounts 拼错
  assert.match(
    registryMountErrors(withAssembly(
      "  home: { file: 'components/home.js', mounts: ['mountHmoe'] },")).join(' '),
    /不绑定/);
  // 备选名缺席但首选在：与运行时 find 同口径放行
  assert.deepEqual(registryMountErrors(withAssembly(
    "  me: { file: 'components/settings.js', mounts: ['mountSettings', 'mountMe'] },")), []);
  // file 目标不存在
  assert.match(
    registryMountErrors(withAssembly(
      "  home: { file: 'components/nope.js', mounts: ['mountHome'] },")).join(' '),
    /目标不存在/);
  // mounts 非静态字面量
  assert.match(
    registryMountErrors(withAssembly(
      "  home: { file: 'components/home.js', mounts: MOUNTS },")).join(' '),
    /非静态字面量/);
  // 空表/无 REGISTRY 不静默跳过
  assert.ok(registryMountErrors(withAssembly('')).length >= 1);
  assert.ok(registryMountErrors(new Map([['app/assembly.js', 'export const x = 1;']])).length >= 1);
  assert.ok(registryMountErrors(new Map()).length >= 1);
  // dist 形态：file 带整图指纹仍对账（smoke 口径）
  assert.deepEqual(registryMountErrors(withAssembly(
    "  home: { file: 'components/home.abcd1234.js', mounts: ['mountHome'] },")), []);
  // 再导出计入 export 表
  const reexport = new Map([
    ['app/assembly.js',
      "const REGISTRY = {\n  me: { file: 'components/settings.js', mounts: ['mountSettings'] },\n};"],
    ['components/settings.js',
      "export { mountSettings } from './settings-main.js';"],
  ]);
  assert.deepEqual(registryMountErrors(reexport), []);
  assert.ok(moduleExports('export { a, b as c } from "./x.js";').has('c'));
});

test('R8 路径样文案误报收窄：只对账 registry 形态，相对形态照抓', () => {
  // 文案裸路径样：不入边、不报错、不改写（修前 build 红）
  for (const code of [
    "const hint = 'docs/guide.js';",
    "const hint = 'components/home.js';", // 恰是真模块路径的文案也不改写
    "const hint = '详见 docs/guide.js 说明';",
  ]) {
    assert.deepEqual(extractSpecifiers(code, KNOWN, 'components/home.js'), [], code);
    const r = rewriteSpecifiers(code, 'components/home.js', 'abcd1234', KNOWN);
    assert.deepEqual(r.errors, [], code);
    assert.equal(r.code, code, '文案字符串不许被改名改写');
  }
  // assembly 内非 file: 位的裸路径文案同样放行
  assert.deepEqual(
    extractSpecifiers("const hint = 'docs/guide.js';", KNOWN, 'app/assembly.js'), []);
  // registry 形态（assembly file: 值位）拼错照红、正确照入边改名
  const typo = "const REGISTRY = { me: { file: 'components/settigns.js', mounts: ['mountSettings'] } };";
  assert.equal(extractSpecifiers(typo, KNOWN, 'app/assembly.js')[0].kind, 'bad-registry');
  assert.ok(rewriteSpecifiers(typo, 'app/assembly.js', 'abcd1234', KNOWN).errors.length >= 1);
  const ok = rewriteSpecifiers(
    "const REGISTRY = { me: { file: 'components/settings.js', mounts: ['mountSettings'] } };",
    'app/assembly.js', 'abcd1234', KNOWN);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.deps, ['components/settings.js']);
  assert.match(ok.code, /components\/settings\.abcd1234\.js/);
  // 相对形态是 specifier 形态：存变量拼错照抓（R7 口径保留）
  assert.equal(
    extractSpecifiers("const p = './components/settigns.js';", KNOWN, 'app.js')[0].kind,
    'bad-registry');
  // 模板 import 例外绑死 reg.file：换任意变量即红
  const regTpl = 'const m = await import(`../${reg.file}`);';
  assert.deepEqual(rewriteSpecifiers(regTpl, 'app/assembly.js', 'abcd1234', KNOWN).errors, []);
  for (const bad of [
    'const m = await import(`../${p}`);',
    'const m = await import(`../${reg.other}`);',
    'const m = await import(`../${route.file}`);',
  ]) {
    assert.ok(rewriteSpecifiers(bad, 'app/assembly.js', 'abcd1234', KNOWN).errors.length >= 1, bad);
  }
  assert.ok(rewriteSpecifiers(regTpl, 'app/counts.js', 'abcd1234', KNOWN).errors.length >= 1,
    '其它文件同形态不放行');
});

test('R8 热区三构造：all:unset/pointer-events:none/content-visibility:hidden 全抓', () => {
  const bad = {
    allUnset: '.x-btn{min-height:44px;min-width:44px;all:unset}',
    allUnset单独: '.x-btn{all:unset}',
    allInitial: '.x-btn{min-height:44px;all:initial}',
    allInherit: '.wrap .x-btn{all:inherit}',
    all恢复不足: '.x-btn{all:unset;min-height:20px}',
    pointerNone: '.x-btn{min-height:44px;min-width:44px;pointer-events:none}',
    pointerNone后代: '.wrap .x-chip{pointer-events:none}',
    pointerNoneImportant: '.x-btn{min-height:44px;pointer-events:none !important;pointer-events:auto}',
    cvHidden: '.x-btn{min-height:44px;content-visibility:hidden}',
    cvHidden后代: '.wrap .x-card{min-height:44px;content-visibility:hidden}',
    cursorPointerNone: '.x-thing{cursor:pointer;min-height:44px;pointer-events:none}',
    buttonAllUnset: 'button{all:unset}',
    universalPointerNone: '*{pointer-events:none}',
  };
  for (const [name, css] of Object.entries(bad)) {
    assert.ok(auditTapCss(css).violations.length >= 1, `${name} 应被抓: ${css}`);
  }
});

test('R8 热区三构造：合规/禁用隐藏态/装饰层不误报', () => {
  const good = {
    all恢复达标: '.x-btn{all:unset;min-height:44px;min-width:44px;cursor:pointer}',
    all恢复Var: '.x-btn{all:unset;min-height:var(--tap)}',
    pointerAuto: '.x-btn{min-height:44px;pointer-events:auto}',
    pointer末值Auto: '.x-btn{min-height:44px;pointer-events:none;pointer-events:auto}',
    cvAuto: '.x-btn{min-height:44px;content-visibility:auto}',
    cvVisible: '.x-btn{min-height:44px;content-visibility:visible}',
    禁用态: '.x-btn{min-height:44px}.x-btn[disabled]{pointer-events:none}',
    禁用伪类: '.x-btn{min-height:44px}.x-btn:disabled{pointer-events:none}',
    禁用类: '.x-btn{min-height:44px}.x-btn.is-disabled{pointer-events:none}',
    隐藏类: '.x-btn{min-height:44px}.x-btn.is-hidden{content-visibility:hidden}',
    hidden属性: '.x-btn{min-height:44px}.x-btn[hidden]{content-visibility:hidden}',
    装饰层: '.x-glow{position:absolute;inset:0;pointer-events:none}',
    装饰图: '.x-hero__img{pointer-events:none}',
    allowlist徽标: '.sec-chip{pointer-events:none}',
  };
  for (const [name, css] of Object.entries(good)) {
    assert.deepEqual(auditTapCss(css).violations, [], `${name} 不应误报`);
  }
});

test('R8 横屏 CSS：长状态段换行不截断 + chips 渐隐 + 长段在场压缩', () => {
  const shell = readFileSync(join(root, 'src/components/app-shell.css'), 'utf8');
  const home = readFileSync(join(root, 'src/components/home.css'), 'utf8');
  const landShell = shell.slice(shell.lastIndexOf('@media (orientation: landscape)'));
  const longRule = /\.app-shell__mode-seg\.is-long\s*\{([^}]*)\}/.exec(landShell)?.[1] || '';
  assert.match(longRule, /white-space:\s*normal/, '横屏长段须换行，不许 nowrap 横滑截断');
  assert.doesNotMatch(longRule, /white-space:\s*nowrap/);
  assert.match(longRule, /flex:\s*1 1 auto/, '长段收缩占剩余宽，短段全可见');
  assert.match(longRule, /min-width:\s*0/);
  assert.match(landShell, /\.app-shell__mode-seg\.is-long > span\s*\{[^}]*overflow-wrap:\s*anywhere/);
  const landHome = home.slice(home.lastIndexOf('@media (orientation: landscape)'));
  assert.match(landHome, /\.home-chips:not\(\.home-chips--guess\)\s*\{[^}]*mask-image:\s*linear-gradient\(to right/,
    '横屏 chips 右缘渐隐滚动提示');
  assert.match(landHome, /\.phone:has\(\.app-shell__mode-seg\.is-long\) \.home-hero/,
    '长段在场首页让高，四宫格仍首屏');
  assert.match(landHome, /\.phone:has\(\.app-shell__mode-seg\.is-long\) \.home-card__sub\s*\{\s*display:\s*none/);
});
