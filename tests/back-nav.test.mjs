import test from 'node:test';
import assert from 'node:assert/strict';
import { decideBack, pushRoute } from '../src/modules/back-nav.js';

test('浮层先关', () => {
  assert.equal(decideBack({ overlayOpen: true, route: 'touch' }).action, 'close-overlay');
});
test('子页回上一页不退桌面', () => {
  assert.deepEqual(decideBack({ route: 'touch', stack: ['home', 'chat', 'touch'] }),
    { action: 'navigate', route: 'chat' });
});
test('无栈子页回首页', () => {
  assert.deepEqual(decideBack({ route: 'me', stack: ['me'] }), { action: 'navigate', route: 'home' });
});
test('首页第一次提示第二次退出', () => {
  assert.equal(decideBack({ route: 'home', stack: ['home'], now: 1000 }).action, 'toast-exit');
  assert.equal(decideBack({ route: 'home', stack: ['home'], lastExitAt: 1000, now: 2500 }).action, 'exit');
  assert.equal(decideBack({ route: 'home', stack: ['home'], lastExitAt: 1000, now: 4000 }).action, 'toast-exit');
});
test('pushRoute 去重封顶', () => {
  assert.deepEqual(pushRoute(['home'], 'home'), ['home']);
  assert.deepEqual(pushRoute(['home'], 'chat'), ['home', 'chat']);
});
test('子页原生返回先回上一级不退桌面', () => {
  assert.deepEqual(decideBack({ subviewOpen: true, route: 'me', stack: ['me'] }),
    { action: 'subview-back' });
  assert.equal(decideBack({ overlayOpen: true, subviewOpen: true }).action, 'close-overlay');
});
