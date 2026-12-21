// R14 收口线回归（体验 P3 斜体吃星号 + 工程 P3 五项残口 +
// 架构 P3 两项）：renderInlineMd 斜体边界、变异守卫 for-await/
// 经典 for 误红、moduleExports 分号/注释伪 export、
// importsSpecifier unicode 绑定名、stateExempt CSS 转义类名、
// readOnlyUiView 深冻结记忆/深嵌套、foldEchoChars ASCII 快路
// 行为不变（同形/NFKC 回显照拦、正常 ASCII id 照放）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { renderInlineMd } = await import('../src/components/primitives.js');
const { readOnlyUiView } = await import('../src/components/connect.js');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  importsSpecifier, moduleExports, registryMountErrors,
  findDynamicImports,
} = await import('../scripts/import-graph.mjs');
const { isUsableModelId, parseModelsPayload } =
  await import('../src/modules/providers.js');

const violationsOf = (css) => auditTapCss(css).violations;
const BASE = "file:'components/home.js', mounts:['mountHome']";
const assemblyCodes = (extra) => new Map([
  ['app/assembly.js',
    `const REGISTRY = { home: { ${BASE} } };\n${extra}`],
  ['components/home.js', 'export function mountHome() {}'],
]);

test('R14 斜体边界：算式/通配/价格星号原样，真斜体照渲染', () => {
  // 体验席探针原句：只许 *重点*/**更重点** 成形，其余星号全留
  assert.equal(
    renderInlineMd('算式 2*3=6，4*5=20；通配 *.log 和 *.txt；'
      + '*重点*和**更重点**；单星 a*b 不闭合；价格 5*折扣*价。'),
    '算式 2*3=6，4*5=20；通配 *.log 和 *.txt；'
      + '<em>重点</em>和<strong>更重点</strong>；单星 a*b 不闭合；'
      + '价格 5*折扣*价。');
  assert.equal(renderInlineMd('算式 3*4*5'), '算式 3*4*5');
  assert.equal(renderInlineMd('a*b*c'), 'a*b*c');
  assert.equal(renderInlineMd('看 *.log 文件'), '看 *.log 文件');
  // 跨分句标点/等号不配对
  assert.equal(renderInlineMd('*a，b*'), '*a，b*');
  assert.equal(renderInlineMd('*a=b*'), '*a=b*');
  assert.equal(renderInlineMd('*12:30*'), '*12:30*');
  // 真斜体/粗体嵌套/流式闭合照常
  assert.equal(renderInlineMd('*轻轻*说'), '<em>轻轻</em>说');
  assert.equal(renderInlineMd('说*重点*好'), '说<em>重点</em>好');
  assert.equal(renderInlineMd('**粗 *斜* 粗**'),
    '<strong>粗 <em>斜</em> 粗</strong>');
  assert.equal(renderInlineMd('你喜欢喝**冰美式**，*对吧*'),
    '你喜欢喝<strong>冰美式</strong>，<em>对吧</em>');
  assert.equal(renderInlineMd('*hello world* ok'),
    '<em>hello world</em> ok');
});

test('R14 变异守卫 for-await 全红，经典 for 读形态不误红', () => {
  for (const extra of [
    'for await (REGISTRY.home of xs) {}',
    'for await ({home: REGISTRY.home} of xs) {}',
    'for (REGISTRY.home of xs) {}',
    'for (REGISTRY.home in obj) {}',
    // 嵌套头变异照抓（经典 for 初始化/增量段箭头函数内 for-of）
    'for (x = (() => { for (REGISTRY.home of ys) {} })(); x in obj;) {}',
    'for (x = 0; x in obj; (() => { for (REGISTRY.home of ys) {} })()) {}',
  ]) {
    const errors = registryMountErrors(assemblyCodes(extra));
    assert.equal(errors.length, 1, extra);
    assert.match(errors[0], /定义后变异/, extra);
  }
  for (const extra of [
    'for (x = REGISTRY.home; x in obj;) {}',
    'for (x = 0; REGISTRY.home in obj; x++) {}',
    'for (x = REGISTRY.home in obj; x;) {}',
    'for await (const x of REGISTRY.home.mounts) {}',
    'for (x of REGISTRY.home.mounts) {}',
    'forawait(REGISTRY.home);',
  ]) {
    assert.deepEqual(registryMountErrors(assemblyCodes(extra)), [], extra);
  }
});

test('R14 moduleExports 分号/注释伪 export 不进表，真 export 不丢', () => {
  for (const code of [
    'const y = a / /x;export{mountHome}/g;',
    'const y = a / /export/*c*/{mountHome}/g;',
    'const y = a / b / /x;export{mountHome}/g;',
  ]) {
    assert.equal(moduleExports(code).has('mountHome'), false, code);
  }
  for (const code of [
    // 正则后除法：第二斜杠是除法，不许吃掉真 export
    'const y = /x/ / b; export function mountHome() {}',
    'const y = a / /x/g / b; export function mountHome() {}',
    'const y = a / b; export function mountHome() {}',
    'export/**/function mountHome() {}',
    'const mountHome = 1; export/*c*/{mountHome};',
  ]) {
    assert.equal(moduleExports(code).has('mountHome'), true, code);
  }
  // 同口径扫描器：除法后正则里的 import( 不算动态 import，
  // 正则后除法不吞真动态 import
  assert.equal(
    findDynamicImports('const y = a / /import(x)/g;').hits.length, 0);
  assert.equal(
    findDynamicImports('const y = /x/ / b; import("./a.js");').hits.length, 1);
});

test('R14 importsSpecifier unicode 绑定名照认，裸 from 照拒', () => {
  const spec = './connect-sections.js';
  for (const code of [
    `import 助手 from '${spec}';`,
    `import { café } from '${spec}';`,
    `import * as 助手 from '${spec}';`,
    `import def, { a as 助手 } from '${spec}';`,
    `export { café } from '${spec}';`,
    `import 𐀀助手 from '${spec}';`,
    `import { a } from '${spec}';`,
  ]) {
    assert.equal(importsSpecifier(code, spec), true, code);
  }
  for (const code of [
    `from('${spec}');`,
    `const 助手 = from('${spec}');`,
    `obj.from('${spec}');`,
  ]) {
    assert.equal(importsSpecifier(code, spec), false, code);
  }
});

test('R14 stateExempt CSS 转义类名豁免，字面点/尾缀不假豁免', () => {
  for (const css of [
    '.x-btn.is\\-hidden{display:none;min-height:44px}',
    '.x-btn.is\\2dhidden{display:none;min-height:44px}',
    '.x-btn.is\\2d hidden{display:none;min-height:44px}',
    '.x-btn.\\69s-hidden{display:none;min-height:44px}',
    '.x-btn:dis\\61 bled{display:none;min-height:44px}',
    '.wrap.is\\-hidden .x-btn{display:none;min-height:44px}',
    '.x-btn:is(.is\\-hidden){display:none;min-height:44px}',
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
  for (const css of [
    '.x-btn.is-hidden-x{display:none;min-height:44px}',
    '.x-btn.is\\-hidden-x{display:none;min-height:44px}',
    // \\. 是类名含字面点，不是状态类
    '.x-btn\\.is-hidden{display:none;min-height:44px}',
    '.x-btn[data-x=".is-hidden"]{display:none;min-height:44px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
});

test('R14 readOnlyUiView 深冻结记忆/深嵌套不爆栈，假结论不记', () => {
  // 5000 层深冻结：迭代判定原样返回，不 RangeError
  let deep = Object.freeze({ v: 1 });
  for (let i = 0; i < 5000; i++) deep = Object.freeze({ a: deep });
  assert.equal(readOnlyUiView({ cfg: deep }).cfg, deep);
  // 宽树重复 get 恒同一本体（记忆命中，不全树重走）
  const wide = {};
  for (let i = 0; i < 2000; i++) wide[`k${i}`] = Object.freeze({ n: i });
  Object.freeze(wide);
  const wideView = readOnlyUiView({ cfg: wide });
  for (let i = 0; i < 100; i++) assert.equal(wideView.cfg, wide);
  // 循环深冻结读通
  const cyc = { n: 1 };
  cyc.self = cyc;
  Object.freeze(cyc);
  assert.equal(readOnlyUiView({ c: cyc }).c, cyc);
  // 假结论不记忆：锁定属性指向可变对象先抛错，补冻后可读
  const inner = { y: 1 };
  const locked = {};
  Object.defineProperty(locked, 'cfg', {
    value: inner, writable: false, configurable: false,
  });
  const lockedView = readOnlyUiView(locked);
  assert.throws(() => lockedView.cfg, /锁定只读属性/);
  Object.freeze(inner);
  assert.equal(lockedView.cfg.y, 1);
  // 浅冻结仍克隆包装、嵌套写抛错（记忆不误放行）
  const shallow = Object.freeze({ inner: { y: 1 } });
  const shallowView = readOnlyUiView({ cfg: shallow });
  assert.notEqual(shallowView.cfg, shallow);
  assert.throws(() => { shallowView.cfg.inner.y = 2; }, /分区 ui 只读/);
  assert.equal(shallow.inner.y, 1);
});

test('R14 foldEchoChars ASCII 快路行为不变：回显照拦正常照放', () => {
  const key = `sk-${'aeikvoptuxwc'.repeat(3)}0123456789`;
  // 纯 ASCII：正常 id 放行、key 本体/碎片回显拒绝
  assert.equal(isUsableModelId('DeepSeek-Flash', key), true);
  assert.equal(isUsableModelId('MiniMax-M3.1-Flash', key), true);
  assert.equal(isUsableModelId(key, key), false);
  // 混合串：ASCII 段直通、非 ASCII 段照折（全角/同形回显拒绝）
  const fullWidth = [...key].map((ch) => (ch >= '!' && ch <= '~'
    ? String.fromCharCode(ch.charCodeAt(0) + 0xfee0) : ch)).join('');
  assert.equal(isUsableModelId(fullWidth, key), false);
  assert.equal(isUsableModelId('model-①-flash', key), true);
  // 200 个 ASCII id 批量解析全留（快路不丢不误伤）
  const payload = {
    data: Array.from({ length: 200 }, (_, i) => ({ id: `model-${i}-flash` })),
  };
  assert.equal(parseModelsPayload(payload, { key }).length, 200);
});
