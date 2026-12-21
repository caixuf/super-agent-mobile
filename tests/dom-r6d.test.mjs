// R6 修复线 D 回归：构建假绿清零（import 图改写/坏 import）、热区
// 扩审（scale/zoom/matrix/min/clamp/pt/vh/:where/@layer/后代属性/
// --tap 前缀/allowlist 跨行+注释）、force 生产形态护 click、
// APK 证书指纹解析。真产物对账在 smoke，真渲染量测在 e2e-gate。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './dom-shim.mjs';

installDom();
const { auditTapCss, auditAllowlistJs } = await import('../scripts/audit-tap-targets.mjs');
const {
  rewriteSpecifiers, unrewriteCode, renamedRel, unrenameRel, extractSpecifiers,
} = await import('../scripts/import-graph.mjs');
const { createUpdateRouter } = await import('../src/app/update-router.js');
const { parseCertDigests, EXPECTED_CERT_SHA256 } = await import('../scripts/verify-apk.mjs');

test('R6 热区扩审：15 类构造全抓', () => {
  const bad = {
    scale独立属性: '.x-btn{min-height:44px;min-width:44px;scale:.5}',
    zoom: '.x-btn{min-height:44px;zoom:.5}',
    zoom百分比: '.x-btn{min-height:44px;zoom:50%}',
    scaleY: '.x-btn{min-height:44px;transform:scaleY(.5)}',
    scaleX: '.x-btn{min-height:44px;min-width:44px;transform:scaleX(.5)}',
    matrix: '.x-btn{min-height:44px;transform:matrix(.5,0,0,.5,0,0)}',
    tap前缀误判: '.x-btn{height:var(--tap-small)}',
    tapSmall定义: ':root{--tap-small:20px}.x-btn{height:var(--tap-small)}',
    tap重定义: '.x-btn{--tap:20px;min-height:var(--tap)}',
    calc减法: '.x-btn{height:calc(var(--tap) - 24px)}',
    whereButton: '.wrap :where(button){height:20px}',
    whereClass: ':where(.x-btn){height:20px}',
    isClass: ':is(.x-btn,.y){height:20px}',
    通配后代: '.wrap *{height:20px}',
    通配裸: '*{min-height:20px}',
    layer内: '@layer base{.x-btn{min-height:20px}}',
    layer语句: '@layer a,b; @layer a{.x-btn{min-height:20px}}',
    后代属性: '.wrap [data-kind]{height:20px}',
    后代role: '.wrap [role=button]{height:20px}',
    后代type: '.wrap [type=button]{height:20px}',
    min函数: '.x-btn{cursor:pointer;padding:20px;height:min(20px,44px)}',
    clamp函数: '.x-btn{cursor:pointer;padding:20px;height:clamp(10px,3vh,44px)}',
    pt单位: '.x-btn{cursor:pointer;padding:20px;height:15pt}',
    vh单位: '.x-btn{cursor:pointer;padding:20px;height:3vh}',
    vw宽度: '.x-btn{min-height:44px;width:5vw}',
    container内: '@container (min-width:300px){.x-btn{min-height:20px}}',
  };
  for (const [name, css] of Object.entries(bad)) {
    assert.ok(auditTapCss(css).violations.length >= 1, `${name} 应被抓: ${css}`);
  }
});

test('R6 热区扩审：合规形态不误报', () => {
  const good = {
    active瞬态scale: '.x-btn{min-height:44px;min-width:44px}.x-btn:active{scale:.92}',
    max函数: '.x-btn{height:max(20px,44px)}',
    clamp达标: '.x-btn{height:clamp(44px,10vh,60px)}',
    pt达标: '.x-btn{height:33pt}',
    vh达标: '.x-btn{height:6vh}',
    大基数scale: '.x-btn{height:100px;width:100px;transform:scale(.5)}',
    通配重置: '.connect > *{flex:none;min-height:0}',
    flex重置: '.x-tab{flex:1;min-width:0;min-height:52px}',
    whereCursor基线: '.sec :where(button){cursor:pointer;font:inherit}',
    button基线: 'button{cursor:pointer;padding:0}',
    百分比宽度: '.x-btn{min-height:44px;width:100%}',
    tap精确名: '.x-btn{min-height:var(--tap,44px);min-width:var(--tap)}',
    allowlist装饰: '.sec-chip{height:20px}',
  };
  for (const [name, css] of Object.entries(good)) {
    assert.deepEqual(auditTapCss(css).violations, [], `${name} 不应误报`);
  }
});

test('R6 allowlist 对账：跨行抓、注释 companion 不算、真 companion 放行', () => {
  const bad = {
    跨行创建: "el('button',\n  'sec-chip',\n  'x')",
    行注释companion: "el('button','sec-chip') // prim-btn 伴随\n",
    块注释companion: "el('button', /* prim-btn */ 'sec-chip')",
    模板button: '<button class="sec-chip">x</button>',
    模板跨行: '<button\n class="sec-chip">x</button>',
    roleDiv: "el('div',{class:'sec-chip',role:'button'})",
  };
  for (const [name, js] of Object.entries(bad)) {
    assert.ok(auditAllowlistJs(js).length >= 1, `${name} 应被抓`);
  }
  const good = {
    companion跨行: "el('button',\n 'prim-btn sec-chip')",
    模板companion: '<button class="prim-btn sec-chip">x</button>',
    装饰div: "el('div','sec-chip','徽标')",
  };
  for (const [name, js] of Object.entries(good)) {
    assert.deepEqual(auditAllowlistJs(js), [], `${name} 不应误报`);
  }
});

test('R6 import 图：全模块改名改写 + 还原往返 + 坏 import 显式错误', () => {
  const known = new Set(['app.js', 'components/home.js', 'app/assembly.js', 'modules/embedding.js']);
  const code = [
    "import { x } from './components/home.js';",
    "const m = await import('./app/assembly.js');",
    "const reg = { file: 'components/home.js' };",
  ].join('\n');
  const r = rewriteSpecifiers(code, 'app.js', 'abcd1234', known);
  assert.deepEqual(r.errors, []);
  assert.match(r.code, /from '\.\/components\/home\.abcd1234\.js'/);
  assert.match(r.code, /import\('\.\/app\/assembly\.abcd1234\.js'\)/);
  // R9 收窄：registry 改写只认 app/assembly.js 的 file: 值位；
  // 普通文件里的 {file:'components/home.js'} 是普通数据，不改写不报错。
  assert.match(r.code, /file: 'components\/home\.js'/);
  const reg = rewriteSpecifiers(
    "const reg = { file: 'components/home.js' };",
    'app/assembly.js', 'abcd1234', known);
  assert.deepEqual(reg.errors, []);
  assert.match(reg.code, /file: 'components\/home\.abcd1234\.js'/);
  // 还原往返：smoke 现算 graphHash 依赖此恒等
  const renamed = new Set([...known].map(p => renamedRel(p, 'abcd1234')));
  assert.equal(unrewriteCode(r.code, 'abcd1234', renamed), code);
  // vendor ort 入口改名
  const v = rewriteSpecifiers(
    "const ort = await import('../vendor/ort.wasm.min.mjs');",
    'modules/embedding.js', 'abcd1234', known);
  assert.deepEqual(v.errors, []);
  assert.match(v.code, /ort\.wasm\.min\.abcd1234\.mjs/);
  // 坏 import / 裸 specifier / 带 query：显式错误不许进包
  for (const badCode of [
    "import { x } from './does-not-exist.js';",
    "import x from 'lodash';",
    "import { x } from './components/home.js?v=1';",
  ]) {
    const b = rewriteSpecifiers(badCode, 'app.js', 'abcd1234', known);
    assert.ok(b.errors.length >= 1, `应报错: ${badCode}`);
  }
  // 数组字面量 ['from','to'] 不是 specifier，不误报
  assert.deepEqual(
    extractSpecifiers("const k = ['from', 'to', 'rel'];", known), []);
  assert.deepEqual(unrenameRel('components/home.abcd1234.js'),
    { rel: 'components/home.js', hash: 'abcd1234' });
  assert.equal(unrenameRel('components/home.js'), null, '裸名无指纹');
});

test('R6 force 生产形态：deferFrame 延一帧 deliver，click 先落不丢数据', () => {
  const frames = [];
  let props = { v: 1 };
  const delivered = [];
  const router = createUpdateRouter({
    getRoute: () => 'connect', isEditing: () => false,
    schedule: fn => frames.push(fn),
  });
  router.register('connect', { update: p => delivered.push(p.v) }, () => props, ['counts']);
  const screen = document.createElement('main');
  const btn = document.createElement('button');
  screen.append(btn);
  document.body.append(screen);
  props = { v: 2 };
  // 生产形态（assembly flushForce）：force+deferFrame+relatedTarget+screenEl，
  // relatedTarget 为 null（iOS 点按钮不聚焦）也延帧，不同步吞 click
  assert.equal(router.flushRoute('connect', {
    force: true, deferFrame: true, relatedTarget: null, screenEl: screen,
  }), false);
  assert.deepEqual(delivered, [], '异步 force 不得同步 deliver');
  frames.splice(0).forEach(fn => fn());
  assert.deepEqual(delivered, [2], '延帧后补送不丢');
  // 裸 force 同步语义保持（切入补送/单测依赖），不被 deferFrame 误伤
  props = { v: 3 };
  assert.equal(router.flushRoute('connect', { force: true }), true);
  assert.deepEqual(delivered, [2, 3]);
});

test('R6 assembly 生产 force 不许裸传 {force:true}（源扫描防回归）', () => {
  const src = readFileSync(new URL('../src/app/assembly.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /flushRoute\([^)]*\{ force: true \}\)/,
    '生产 force 必须走 flushForce（deferFrame+screenEl）');
  const sites = src.match(/flushForce\('/g) || [];
  assert.ok(sites.length >= 3, `flushForce 调用点应覆盖主机/权限/drain: ${sites.length}`);
  assert.match(src, /for \(const route of Object\.keys\(REGISTRY\)\) flushForce\(route\)/,
    '清痕后全屏 force 同走 flushForce');
});

test('R6 APK 证书解析：恒定期望值 + 多签全量提取', () => {
  assert.equal(EXPECTED_CERT_SHA256,
    '1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75');
  const out = [
    'Signer #1 certificate DN: CN=Android Debug',
    `Signer #1 certificate SHA-256 digest: ${EXPECTED_CERT_SHA256}`,
    'Signer #1 certificate SHA-1 digest: abc',
  ].join('\n');
  assert.deepEqual(parseCertDigests(out), [EXPECTED_CERT_SHA256]);
  assert.deepEqual(parseCertDigests('no certs here'), []);
});
