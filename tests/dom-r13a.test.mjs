// R13 收口线 1 回归（fe-engineering P3 五项 + be-reliability-
// security R13-1/2/3 + be-architecture P3 两项）：
// 变异守卫解构/for/括号/unicode 形态、moduleExports export{}
// 无空格除法正则残口、stateExempt 函数伪类并集、importsSpecifier
// 裸 from()、ctx 只读视图数组迭代器/constructor 原型污染口/
// 冻结嵌套 invariant、NFKC 兼容字形折叠、SseLineBuffer 帽
// 恰界 CRLF 跨 chunk + onLine 抛错契约。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { readOnlyUiView } = await import('../src/components/connect.js');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');
const {
  importsSpecifier, moduleExports, registryMountErrors,
} = await import('../scripts/import-graph.mjs');
const {
  isUsableModelId, discoverModels, SseLineBuffer,
} = await import('../src/modules/providers.js');

const violationsOf = (css) => auditTapCss(css).violations;
const BASE = "file:'components/home.js', mounts:['mountHome']";
const assemblyCodes = (extra) => new Map([
  ['app/assembly.js',
    `const REGISTRY = { home: { ${BASE} } };\n${extra}`],
  ['components/home.js', 'export function mountHome() {}'],
  ['components/me.js', 'export function mountMe() {}'],
]);

test('R13 变异守卫解构/for/括号/unicode 形态全红，读形态不误报', () => {
  for (const extra of [
    '({home: REGISTRY.home} = evil);',
    '[REGISTRY.home] = [evil];',
    '[REGISTRY.home, other] = evil;',
    '({home: REGISTRY.home, other: x} = evil);',
    '({a: {b: REGISTRY.home}} = evil);',
    'for (REGISTRY.home of xs) {}',
    'for (REGISTRY.home in obj) {}',
    'for ({home: REGISTRY.home} of xs) {}',
    'for ([REGISTRY.home] of xs) {}',
    'Object.assign((REGISTRY), evil);',
    'Object.assign((0, REGISTRY), evil);',
    'Object.assign(((REGISTRY)), evil);',
    "Reflect.set((REGISTRY), 'home', evil);",
    "Object['assign']((REGISTRY), evil);",
    "REGISTR\\u0059.home.file = 'components/me.js';",
    'Object.\\u0061ssign(REGISTRY, evil);',
    'Obj\\u0065ct.assign(REGISTRY, evil);',
    "Obj\\u0065ct['assign'](REGISTRY, evil);",
    '(REGISTRY.home) = evil;',
    'delete (REGISTRY.home);',
    '++REGISTRY.home;',
  ]) {
    const errors = registryMountErrors(assemblyCodes(extra));
    assert.equal(errors.length, 1, extra);
    assert.match(errors[0], /定义后变异/, extra);
  }
  // 读形态不误报：字面量读/for 源位/assign 源位/freeze/比较
  for (const extra of [
    'const o = {home: REGISTRY.home}; const a = [REGISTRY.home, other];',
    'for (const x of REGISTRY.home.mounts) {}',
    'for (const k in REGISTRY) {}',
    'for (x of REGISTRY.home.mounts) {}',
    'Object.assign({}, REGISTRY); Object.assign(foo, REGISTRY);',
    'Object.freeze(REGISTRY);',
    'const f = REGISTRY[route].file;',
    'if (REGISTRY.home) { x = 1; }',
    'const y = REGISTRY.home === other;',
    'const z = [REGISTRY.home].length;',
  ]) {
    assert.deepEqual(registryMountErrors(assemblyCodes(extra)), [], extra);
  }
});

test('R13 moduleExports export{} 无空格除法正则伪 export 不进表', () => {
  for (const code of [
    'const y = a / /export{mountHome}/g;',
    'const y = a / /export{x as mountHome}/g;',
    'foo() /export{mountHome}/g;',
  ]) {
    assert.equal(moduleExports(code).has('mountHome'), false, code);
  }
  // 真 export{} 无空格照认，除法语句后真 export 不丢
  assert.equal(moduleExports('const mountHome = 1; export{mountHome};')
    .has('mountHome'), true);
  assert.equal(moduleExports('const y = a / b; export function mountHome() {}')
    .has('mountHome'), true);
  // 集成：home 目标只有伪 export，mounts 对账红
  const codes = new Map([
    ['app/assembly.js', `const REGISTRY = { home: { ${BASE} } };`],
    ['components/home.js', 'const y = a / /export{mountHome}/g;'],
  ]);
  const errors = registryMountErrors(codes);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /export 不绑定/);
});

test('R13 stateExempt 函数伪类：并集组每支须状态，nth-of 内里不豁免', () => {
  for (const css of [
    '.x-btn:matches(.is-hidden,.other){display:none;min-height:44px}',
    '.x-btn:-webkit-any(.is-hidden,.other){display:none;min-height:44px}',
    '.x-btn:-moz-any(.is-hidden,.other){display:none;min-height:44px}',
    '.x-btn:nth-child(1 of .is-hidden){display:none;min-height:44px}',
    '.x-btn:nth-last-child(2 of [hidden]){display:none;min-height:44px}',
    '.wrap:matches(.is-hidden,.other) .x-btn{display:none;min-height:44px}',
    '.wrap:nth-child(1 of .is-hidden) .x-btn{display:none;min-height:44px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  for (const css of [
    '.x-btn:matches(.is-hidden){display:none;min-height:44px}',
    '.x-btn:matches(.is-hidden,.is-disabled){display:none;min-height:44px}',
    '.x-btn:-webkit-any(.is-hidden){display:none;min-height:44px}',
    '.x-btn.is-hidden:nth-child(2){display:none;min-height:44px}',
    '.wrap:matches(.is-hidden) .x-btn{display:none;min-height:44px}',
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

test('R13 importsSpecifier 裸 from() 不误认，真 import 四形态照认', () => {
  const spec = './connect-sections.js';
  for (const code of [
    `from('${spec}');`,
    `const x = from('${spec}');`,
    `export const y = from('${spec}');`,
    `obj.from('${spec}');`,
    `return from('${spec}');`,
  ]) {
    assert.equal(importsSpecifier(code, spec), false, code);
  }
  for (const code of [
    `import { a } from '${spec}';`,
    `import def from '${spec}';`,
    `import def, { a } from '${spec}';`,
    `import {\n  a,\n} from '${spec}';`,
    `export { a } from '${spec}';`,
    `export * from '${spec}';`,
    `import '${spec}';`,
    `const m = await import('${spec}');`,
  ]) {
    assert.equal(importsSpecifier(code, spec), true, code);
  }
});

test('R13 ctx 只读视图数组迭代器：展开/values/entries/keys 不误拒不漏本体', () => {
  const ui = { list: [{ id: 'a' }, { id: 'b' }], nums: [1, 2, 3] };
  const view = readOnlyUiView(ui);
  assert.deepEqual([...view.list].map((x) => x.id), ['a', 'b']);
  assert.deepEqual([...view.list.values()].map((x) => x.id), ['a', 'b']);
  assert.deepEqual([...view.list.keys()], [0, 1]);
  assert.deepEqual(
    [...view.list.entries()].map(([i, x]) => [i, x.id]),
    [[0, 'a'], [1, 'b']]);
  const seen = [];
  for (const x of view.list) seen.push(x.id);
  assert.deepEqual(seen, ['a', 'b']);
  const [first] = view.list;
  assert.throws(() => { first.id = 'z'; }, /分区 ui 只读/);
  assert.throws(() => { [...view.list][0].id = 'z'; }, /分区 ui 只读/);
  assert.throws(() => { [...view.list.entries()][0][1].id = 'z'; },
    /分区 ui 只读/);
  assert.equal(ui.list[0].id, 'a', '本体元素未被改');
  // 数组读方法结果形态照常（species 构造真数组）
  assert.deepEqual(view.list.map((x) => x.id), ['a', 'b']);
  assert.deepEqual(view.nums.filter((n) => n > 1), [2, 3]);
  assert.equal(view.nums.reduce((a, b) => a + b, 0), 6);
});

test('R13-1 readOnlyUiView constructor 受控：原型污染口收口、species 保真', () => {
  const ui = { obj: { n: 1 }, arr: [{ id: 'a' }], done: new Set(['x']) };
  const view = readOnlyUiView(ui);
  try {
    assert.throws(() => { view.obj.constructor.prototype.pollutedR13 = 1; });
    assert.throws(() => { view.arr.constructor.prototype.pollutedR13 = 1; });
    assert.throws(() => { view.done.constructor.prototype.pollutedR13 = 1; });
    assert.equal({}.pollutedR13, undefined, 'Object.prototype 未污染');
    assert.equal([].pollutedR13, undefined, 'Array.prototype 未污染');
    assert.notEqual(view.obj.constructor, Object);
    assert.notEqual(view.arr.constructor, Array);
    assert.equal(view.obj.constructor.name, 'Object');
    assert.equal(view.arr.constructor.name, 'Array');
    // 受控构造器可构造新实例，map species 结果是真数组
    const made = new view.arr.constructor(2);
    assert.equal(Array.isArray(made), true);
    assert.equal(made.length, 2);
    assert.deepEqual(view.arr.map((x) => x.id), ['a']);
    assert.equal(Array.isArray(view.arr.slice()), true);
  } finally {
    delete Object.prototype.pollutedR13;
    delete Array.prototype.pollutedR13;
  }
  // 自有 constructor 字段是数据，照常读
  assert.equal(readOnlyUiView({ constructor: 'custom' }).constructor, 'custom');
});

test('R13-3① 冻结嵌套进只读视图：浅冻结克隆包装、深冻结原样、锁定明说', () => {
  const ui = {
    cfg: Object.freeze({ inner: { y: 1 }, n: 2 }),
    deep: Object.freeze({ inner: Object.freeze({ y: 1 }) }),
    list: Object.freeze([{ id: 'a' }]),
  };
  const view = readOnlyUiView(ui);
  // 浅冻结：读/spread/descriptor 不炸，嵌套可变对象仍受保护
  assert.equal(view.cfg.inner.y, 1);
  assert.equal({ ...view.cfg }.n, 2);
  const desc = Object.getOwnPropertyDescriptor(view.cfg, 'inner');
  assert.throws(() => { desc.value.y = 2; }, /分区 ui 只读/);
  assert.throws(() => { view.cfg.inner.y = 2; }, /分区 ui 只读/);
  assert.throws(() => { view.cfg.n = 3; }, /分区 ui 只读/);
  assert.equal(ui.cfg.inner.y, 1, '本体嵌套未被改');
  // 浅冻结克隆包装口径：isFrozen 不保真（明说），不抛 invariant
  assert.equal(Object.isFrozen(view.cfg), false);
  // 深冻结原样返回，isFrozen 保真、写抛错
  assert.equal(view.deep, ui.deep);
  assert.equal(Object.isFrozen(view.deep), true);
  assert.equal(view.deep.inner.y, 1);
  assert.throws(() => { view.deep.inner.y = 2; });
  // 冻结数组：展开读、元素与 push 受保护
  assert.deepEqual([...view.list].map((x) => x.id), ['a']);
  assert.throws(() => { [...view.list][0].id = 'z'; }, /分区 ui 只读/);
  assert.throws(() => view.list.push({ id: 'b' }), /分区 ui 只读/);
  assert.equal(ui.list[0].id, 'a');
  // 锁定只读属性指向可变对象：访问/descriptor 明说抛错不漏本体
  const locked = {};
  Object.defineProperty(locked, 'cfg', {
    value: { inner: { y: 1 } }, writable: false, configurable: false,
  });
  const lockedView = readOnlyUiView(locked);
  assert.throws(() => lockedView.cfg, /锁定只读属性/);
  assert.throws(
    () => Object.getOwnPropertyDescriptor(lockedView, 'cfg'), /锁定只读属性/);
  // 锁定指向深冻结对象可读
  const lockedDeep = {};
  Object.defineProperty(lockedDeep, 'cfg', {
    value: Object.freeze({ y: 1 }), writable: false, configurable: false,
  });
  assert.equal(readOnlyUiView(lockedDeep).cfg.y, 1);
  // getter this 是视图：读跟随、写抛错
  const withGetter = {
    n: 1,
    get doubled() { return this.n * 2; },
    get evil() { this.n = 99; return 0; },
  };
  const gv = readOnlyUiView(withGetter);
  assert.equal(gv.doubled, 2);
  assert.throws(() => gv.evil, /分区 ui 只读/);
  assert.equal(withGetter.n, 1);
});

test('R13-2 NFKC 兼容字形回显：数学粗体/圈字碎片拒绝 + detail 抹除', async () => {
  const key = `sk-${'aeikvoptuxwc'.repeat(3)}0123456789`;
  const norm = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const frag31 = norm.slice(2, 33);
  assert.equal(frag31.length, 31);
  // 数学粗体小写 𝐚(U+1D41A 起)/数字 𝟎(U+1D7CE 起)
  const mathBold = (s) => [...s].map((ch) => {
    if (ch >= 'a' && ch <= 'z') {
      return String.fromCodePoint(0x1d41a + ch.charCodeAt(0) - 97);
    }
    if (ch >= '0' && ch <= '9') {
      return String.fromCodePoint(0x1d7ce + ch.charCodeAt(0) - 48);
    }
    return ch;
  }).join('');
  // 圈字小写 ⓐ(U+24D0 起)/数字 ①(U+2460 起，0 为 ⓪ U+24EA)
  const circled = (s) => [...s].map((ch) => {
    if (ch >= 'a' && ch <= 'z') {
      return String.fromCodePoint(0x24d0 + ch.charCodeAt(0) - 97);
    }
    if (ch >= '1' && ch <= '9') {
      return String.fromCodePoint(0x2460 + ch.charCodeAt(0) - 49);
    }
    if (ch === '0') return '\u24ea';
    return ch;
  }).join('');
  for (const disguise of [mathBold, circled]) {
    assert.equal(isUsableModelId(disguise(frag31), key), false,
      '兼容字形 31 碎片作 id 应拒绝');
    assert.equal(isUsableModelId(disguise(norm), key), false,
      '兼容字形整 key 作 id 应拒绝');
  }
  // 正常兼容字形模型名不误伤（折叠只影响与 key 比对）
  assert.equal(isUsableModelId('model-①-flash', key), true);
  assert.equal(isUsableModelId('𝐦𝐨𝐝𝐞𝐥-1', key), true);
  // detail 抹除：数学粗体碎片（代理对）投影下标不漂移
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({
          error: { message: `bad key ${mathBold(frag31)} end` },
        }),
      }),
    }),
    (e) => {
      assert.ok(!(e.detail || '').includes(mathBold(frag31)),
        `数学粗体回显必须抹除，detail=${e.detail}`);
      assert.ok((e.detail || '').includes('•••'),
        `detail 应有抹除标记，detail=${e.detail}`);
      return true;
    });
});

test('R13-3② SseLineBuffer 帽恰界 CRLF 跨 chunk 与单 chunk 同口径', () => {
  const oversize = () => new Error('oversize');
  const collect = (chunks, cap = 5) => {
    const lines = [];
    const buf = new SseLineBuffer(cap, oversize);
    for (const c of chunks) buf.push(c, (l) => lines.push(l));
    return { lines, rest: buf.takeRest() };
  };
  // 恰帽行 CRLF：单 chunk 与切在 \r|\n 之间都接受
  assert.deepEqual(collect(['12345\r\n']).lines, ['12345']);
  assert.deepEqual(collect(['12345\r', '\n']).lines, ['12345']);
  assert.deepEqual(collect(['12', '345\r', '\n', 'ab\n']).lines,
    ['12345', 'ab']);
  // 恰帽行无 \r 跨 chunk 照常；超帽行两种切法都拒
  assert.deepEqual(collect(['12345', '\n']).lines, ['12345']);
  assert.throws(() => collect(['123456\r\n']), /oversize/);
  assert.throws(() => collect(['123456\r', '\n']), /oversize/);
  assert.throws(() => collect(['12345\r', 'x\n']), /oversize/,
    '尾随 \\r 后跟非 \\n 是行内字符，超帽照抓');
  assert.throws(() => collect(['12345\r', 'x']), /oversize/);
  // 流结束余串恰帽+\r：takeRest 原样交调用方剥 \r
  assert.equal(collect(['12345\r']).rest, '12345\r');
});

test('架构 P3 SseLineBuffer onLine 抛错整 push 作废契约', () => {
  const buf = new SseLineBuffer(100, () => new Error('oversize'));
  const lines = [];
  assert.throws(
    () => buf.push('a\nb\ntail', (l) => {
      lines.push(l);
      throw new Error('consumer boom');
    }),
    /consumer boom/);
  assert.deepEqual(lines, ['a'], '抛错行已交付不重放');
  // 同 chunk 剩余行/尾段丢弃：缓冲无余串（调用方须断流不续读）
  assert.equal(buf.takeRest(), '');
});
