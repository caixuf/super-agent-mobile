// R12 修复线 2 回归（be-reliability-security R12-2④）：
// readOnlyUiView 嵌套 Date.setTime 等自带 mutator 的非普通对象
// 绕过面——拒绝进视图当场抛错；普通对象方法 this 绑视图、
// Set/Map 读面不漏本体元素、descriptor/freeze 不漏不冻本体。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { readOnlyUiView } = await import('../src/components/connect.js');

test('R12-2④ readOnlyUiView 嵌套 Date/类实例拒绝进视图，本体不被改', () => {
  const when = new Date(1_700_000_000_000);
  class Draft { constructor() { this.n = 0; } bump() { this.n += 1; } }
  const draft = new Draft();
  const ui = { tier: 'home', when, draft, nested: { at: when } };
  const view = readOnlyUiView(ui);
  assert.equal(view.tier, 'home', '标量活读照旧');
  // Date：访问即抛错明说，setTime 无从下手，本体时间不变
  assert.throws(() => view.when, /非普通对象/);
  assert.throws(() => view.when.setTime(0), /非普通对象/);
  assert.throws(() => view.nested.at, /非普通对象/, '深层嵌套同样拦');
  assert.equal(when.getTime(), 1_700_000_000_000, '本体 Date 未被改');
  // 类实例同口径
  assert.throws(() => view.draft, /非普通对象/);
  assert.throws(() => view.draft.bump(), /非普通对象/);
  assert.equal(draft.n, 0, '本体类实例未被改');
  // RegExp/Map 值里的 Date 同样不漏
  const ui2 = { re: /x/g, byKey: new Map([['at', when]]) };
  const view2 = readOnlyUiView(ui2);
  assert.throws(() => view2.re, /非普通对象/);
  assert.throws(() => view2.byKey.get('at'), /非普通对象/,
    'Map.get 返回值再包装校验，不漏本体 Date');
});

test('R12-2④ readOnlyUiView 方法 this 绑视图、集合读面不漏本体', () => {
  const ui = {
    n: 1,
    inc() { this.n += 1; },
    formErrors: { address: '地址不对' },
    items: [{ id: 'a' }, { id: 'b' }],
    done: new Set([{ key: 'detect' }]),
    byId: new Map([['a', { id: 'a', n: 1 }]]),
  };
  const view = readOnlyUiView(ui);
  // 普通对象方法 this=视图：this.n 写走 set 陷阱抛错，本体不变
  assert.throws(() => view.inc(), /分区 ui 只读/);
  assert.equal(ui.n, 1);
  // 数组 map/forEach 元素是包装值，改元素抛错
  assert.deepEqual(view.items.map((x) => x.id), ['a', 'b']);
  assert.throws(() => view.items.forEach((x) => { x.id = 'z'; }),
    /分区 ui 只读/);
  assert.equal(ui.items[0].id, 'a');
  // Set 迭代/forEach、Map get/entries 元素包装
  for (const v of view.done) {
    assert.throws(() => { v.key = 'z'; }, /分区 ui 只读/);
  }
  view.done.forEach((v) => {
    assert.throws(() => { v.key = 'z'; }, /分区 ui 只读/);
  });
  assert.throws(() => { view.byId.get('a').n = 2; }, /分区 ui 只读/);
  for (const [, v] of view.byId.entries()) {
    assert.throws(() => { v.n = 2; }, /分区 ui 只读/);
  }
  assert.equal(ui.byId.get('a').n, 1, '本体 Map 元素未被改');
  // 活读照旧：本体写后视图跟随
  ui.formErrors = { address: '' };
  ui.items.push({ id: 'c' });
  assert.equal(view.formErrors.address, '');
  assert.equal(view.items.length, 3);
  assert.equal(view.done.size, 1);
});

test('R12-2④ readOnlyUiView descriptor/freeze 不漏本体不冻本体', () => {
  const ui = { formErrors: { address: 'x' }, tier: 'home' };
  const view = readOnlyUiView(ui);
  const desc = Object.getOwnPropertyDescriptor(view, 'formErrors');
  assert.notEqual(desc.value, ui.formErrors, 'descriptor.value 不漏本体');
  assert.throws(() => { desc.value.address = ''; }, /分区 ui 只读/);
  assert.equal(ui.formErrors.address, 'x');
  assert.throws(() => Object.freeze(view), /分区 ui 只读/);
  ui.tier = 'cloud'; // 本体未被 freeze，自身写照旧
  assert.equal(view.tier, 'cloud');
});
