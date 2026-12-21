// R7 修复线 4 回归：构建假绿残口（registry 拼错/动态拼接 import
// 双绿收口）、热区残漏扩审（clip-path/scale-var/嵌套 CSS/作用域
// 泄漏/逻辑尺寸/flex 封顶/allowlist a 模板+classList）、
// verify-apk 进链口径（--require 无工具链红、standalone SKIP 保留）。
// E2E 私密冷启动步在 tests/integration-e2e.mjs（真 Chromium）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { auditTapCss, auditAllowlistJs } = await import('../scripts/audit-tap-targets.mjs');
const { rewriteSpecifiers, extractSpecifiers } = await import('../scripts/import-graph.mjs');

const KNOWN = new Set([
  'app.js', 'app/assembly.js', 'app/counts.js',
  'components/home.js', 'components/settings.js',
]);

test('R7 registry 路径拼错：bad-registry 显式错误，不静默丢边', () => {
  const typo = "const REGISTRY = { me: { file: 'components/settigns.js' } };";
  const found = extractSpecifiers(typo, KNOWN, 'app/assembly.js');
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, 'bad-registry');
  const r = rewriteSpecifiers(typo, 'app/assembly.js', 'abcd1234', KNOWN);
  assert.ok(r.errors.length >= 1, 'build 改写须报错');
  assert.match(r.errors[0], /settigns/);
  // 相对形态存变量拼错同抓
  const relTypo = "const p = './components/settigns.js';";
  assert.equal(extractSpecifiers(relTypo, KNOWN, 'app.js')[0].kind, 'bad-registry');
  // 正确 registry 入边改名；相对形态存变量入边改写相对目标
  const ok = rewriteSpecifiers(
    "const REGISTRY = { me: { file: 'components/settings.js' } };",
    'app/assembly.js', 'abcd1234', KNOWN);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.deps, ['components/settings.js']);
  assert.match(ok.code, /components\/settings\.abcd1234\.js/);
  const okRel = rewriteSpecifiers(
    "const p = './components/home.js';", 'app.js', 'abcd1234', KNOWN);
  assert.deepEqual(okRel.errors, []);
  assert.match(okRel.code, /'\.\/components\/home\.abcd1234\.js'/);
  // 裸文件名（无 /）不是路径样，不对账（明说口径下限）
  assert.deepEqual(
    extractSpecifiers("const s = 'settings.js 坏了';", KNOWN, 'app.js'), []);
  // URL 不是路径样
  assert.deepEqual(
    extractSpecifiers("const u = 'https://cdn.example.com/lib.js';", KNOWN, 'app.js'), []);
});

test('R7 动态 import 非字面量：拼接/变量/模板显式失败，assembly REGISTRY 模板唯一例外', () => {
  const bad = [
    "const m = await import('./does-' + 'not-exist.js');",
    "const m = await import(someVar);",
    "const m = await import(`./components/${name}.js`);",
    "const m = await import('./components/home.js' + suffix);",
  ];
  for (const code of bad) {
    const r = rewriteSpecifiers(code, 'app/counts.js', 'abcd1234', KNOWN);
    assert.ok(r.errors.length >= 1, `应报错: ${code}`);
    assert.match(r.errors.join(' '), /非字面量/);
  }
  // assembly REGISTRY 模板：目标由 registry 字符串对账，放行
  const reg = "const mod = await import(`../${reg.file}${force ? `?retry=${Date.now()}` : ''}`);";
  const okReg = rewriteSpecifiers(reg, 'app/assembly.js', 'abcd1234', KNOWN);
  assert.deepEqual(okReg.errors, []);
  // 同形态在其它文件不放行
  const otherFile = rewriteSpecifiers(reg, 'app/counts.js', 'abcd1234', KNOWN);
  assert.ok(otherFile.errors.length >= 1);
  // 字面量 + options 放行且改名
  const lit = rewriteSpecifiers(
    "const m = await import('./components/home.js', { with: {} });",
    'app.js', 'abcd1234', KNOWN);
  assert.deepEqual(lit.errors, []);
  assert.match(lit.code, /home\.abcd1234\.js/);
  // 字符串/正则里的 import( 不是调用点，不误报
  assert.deepEqual(rewriteSpecifiers(
    "const s = 'import(x)'; const re = /```(?:json)?/gi;",
    'app/counts.js', 'abcd1234', KNOWN).errors, []);
});

test('R7 热区残漏扩审：clip-path/scale-var/嵌套/作用域/逻辑尺寸/flex 全抓', () => {
  const bad = {
    clipInset: '.x-btn{min-height:44px;min-width:44px;clip-path:inset(12px)}',
    clipInsetPct: '.x-btn{min-height:44px;clip-path:inset(27% 0)}',
    clipPolygon: '.x-btn{min-height:44px;clip-path:polygon(0 0,100% 0,50% 100%)}',
    clipVar未知: '.x-btn{min-height:44px;clip-path:inset(var(--c))}',
    scaleVar定义: '.x-btn{--s:.5;min-height:44px;transform:scale(var(--s))}',
    scaleVar未知: '.x-btn{min-height:44px;transform:scale(var(--s))}',
    scaleCalc: '.x-btn{min-height:44px;transform:scale(calc(.5))}',
    zoomVar定义: '.x-btn{--z:.5;min-height:44px;zoom:var(--z)}',
    zoomVar未知: '.x-btn{min-height:44px;zoom:var(--z)}',
    scale属性Var: '.x-btn{--s:.5;min-height:44px;scale:var(--s)}',
    嵌套后代: '.wrap{.x-btn{height:20px}}',
    嵌套Amp: '.x-btn{min-height:44px;&--small{height:20px}}',
    嵌套Media: '.x-btn{min-height:44px;@media (max-width:400px){height:20px}}',
    作用域泄漏: '.x-btn{--h:20px;height:var(--h)}.other{--h:100px}',
    maxBlock: '.x-btn{min-height:44px;max-block-size:20px}',
    blockSize: '.x-btn{block-size:20px}',
    minInline: '.x-btn{min-height:44px;min-inline-size:20px}',
    flex封顶: '.x-btn{min-height:44px;flex:0 0 20px}',
    flexBasis: '.x-btn{min-height:44px;flex-basis:20px}',
    flexBasisGrow0: '.x-btn{min-height:44px;flex-grow:0;flex-basis:20px}',
  };
  for (const [name, css] of Object.entries(bad)) {
    assert.ok(auditTapCss(css).violations.length >= 1, `${name} 应被抓: ${css}`);
  }
});

test('R7 热区扩审：合规形态不误报', () => {
  const good = {
    clipInset0: '.x-btn{min-height:44px;min-width:44px;clip-path:inset(0)}',
    clipNone: '.x-btn{min-height:44px;clip-path:none}',
    clip大盒: '.x-btn{height:100px;width:100px;clip-path:inset(12px)}',
    scaleVar达标: '.x-btn{--s:1;min-height:44px;min-width:44px;transform:scale(var(--s))}',
    scaleCalc达标: '.x-btn{min-height:44px;min-width:44px;transform:scale(calc(1))}',
    zoomVar达标: '.x-btn{--z:1;min-height:44px;zoom:var(--z)}',
    嵌套达标: '.wrap{.x-btn{min-height:44px}}',
    全局Var: ':root{--h:44px}.x-btn{height:var(--h)}',
    body全局Var: 'body{--h:44px}.x-btn{height:var(--h)}',
    maxBlock达标: '.x-btn{min-height:44px;max-block-size:60px}',
    flexGrow: '.x-btn{min-height:44px;flex:1}',
    flexBasisGrow: '.x-btn{min-height:44px;flex-grow:1;flex-basis:20px}',
    flexBasisPct: '.x-btn{min-height:44px;flex:0 0 50%}',
    srOnlyClip: '.x-sr{position:absolute;width:1px;height:1px;clip-path:inset(50%)}',
  };
  for (const [name, css] of Object.entries(good)) {
    assert.deepEqual(auditTapCss(css).violations, [], `${name} 不应误报`);
  }
});

test('R7 allowlist 对账：<a> 模板与 classList 后补类', () => {
  const bad = {
    a模板: '<a class="sec-chip" href="#/x">x</a>',
    a模板Role: '<a class="sec-chip" role="button">x</a>',
    classList变量: "const b = el('button', 'x'); b.classList.add('sec-chip');",
    classList链: "el('button', 'x').classList.add('sec-chip');",
    classListToggle: "const b = el('a', 'x'); b.classList.toggle('sec-chip');",
  };
  for (const [name, js] of Object.entries(bad)) {
    assert.ok(auditAllowlistJs(js).length >= 1, `${name} 应被抓`);
  }
  const good = {
    a无href: '<a class="sec-chip">x</a>',
    aCompanion: '<a class="prim-btn sec-chip" href="#/x">x</a>',
    classListSpan: "const s = el('span', 'x'); s.classList.add('sec-chip');",
    classListCompanion: "const b = el('button', 'prim-btn'); b.classList.add('sec-chip');",
  };
  for (const [name, js] of Object.entries(good)) {
    assert.deepEqual(auditAllowlistJs(js), [], `${name} 不应误报`);
  }
});

test('R7 verify-apk 进链口径：--require 无工具链红，standalone SKIP 保留', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const env = { ...process.env, PATH: '/nonexistent', SA_VERIFY_APK_NO_TOOLCHAIN: '1' };
  delete env.APKSIGNER; delete env.ANDROID_HOME; delete env.ANDROID_SDK_ROOT;
  delete env.SA_VERIFY_APK_REQUIRE;
  const standalone = spawnSync(process.execPath,
    ['scripts/verify-apk.mjs', 'package.json'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(standalone.status, 0, standalone.stdout + standalone.stderr);
  assert.match(standalone.stdout, /SKIP/);
  const required = spawnSync(process.execPath,
    ['scripts/verify-apk.mjs', '--require', 'package.json'],
    { cwd: root, env, encoding: 'utf8' });
  assert.notEqual(required.status, 0, '进链无工具链必须红');
  assert.match(required.stderr, /--require.*未验|未验.*假绿/);
});
