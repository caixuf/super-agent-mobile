// 无障碍状态检测回归（真机 bug：系统设置开了，App 仍显示要开）。
// 根因两层：原生只看服务实例（已改 Settings.Secure 真相源，Java 单测
// AccessibilityStateTest 覆盖解析）；JS 徽章只在挂载时查一次，去系统
// 设置开完回来不重查。本文件覆盖 JS 层：回前台/聚焦重查、已开启待连接
// 与真没开分开说、操控失败文案区分 not-connected / not-enabled。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');
const { createPhoneControl, accessibilityFailure } =
  await import('../src/modules/phone-control.js');

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

test('设置页徽章：回前台/聚焦重查无障碍状态，不停在未开启', async () => {
  let st = { accessibilityEnabled: false, accessibilityConnected: false };
  let statusCalls = 0;
  globalThis.Capacitor = { Plugins: { PhoneControl: {
    status: async () => { statusCalls += 1; return { ...st }; },
    openAccessibilitySettings: async () => ({ ok: true }),
  } } };
  document.body.replaceChildren();
  buildPhone(document);
  const root = document.querySelector('#screen-me');
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: { cfg: {}, privateMode: false, save() {}, clear() {},
      setPrivateMode() {}, cachedModels: () => null },
    sync: { cfg: {}, save() {}, clear() {} },
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  try {
    await tick();
    assert.match(root.textContent, /未开启/, '初始未开启');
    assert.match(root.textContent, /去开无障碍服务/);
    const callsAtMount = statusCalls;
    assert.ok(callsAtMount >= 1, '挂载时查过一次');

    // 用户去系统设置开启（服务实例还没连上）后回前台
    st = { accessibilityEnabled: true, accessibilityConnected: false };
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    assert.ok(statusCalls > callsAtMount, '回前台必须重查');
    assert.match(root.textContent, /已开启·待连接/, '已开启待连接单独说');
    assert.doesNotMatch(root.textContent, /未开启/, '不许再显示未开启');
    assert.match(root.textContent, /去无障碍设置/, '按钮不再叫人去开');

    // 服务连上后窗口聚焦重查 → 已开启
    st = { accessibilityEnabled: true, accessibilityConnected: true };
    dom.window.dispatchEvent(new Event('focus'));
    await tick();
    assert.match(root.textContent, /已开启/);
    assert.doesNotMatch(root.textContent, /待连接/);
  } finally {
    settings.destroy();
    delete globalThis.Capacitor;
  }
  // destroy 后事件不再触发重查（signal 守卫）
  const callsAfterDestroy = statusCalls;
  document.dispatchEvent(new Event('visibilitychange'));
  dom.window.dispatchEvent(new Event('focus'));
  await tick();
  assert.equal(statusCalls, callsAfterDestroy, 'destroy 后不重查');
});

test('操控失败文案：已开启未连接 ≠ 没开', async () => {
  const notConnected = accessibilityFailure('accessibility-not-connected');
  assert.match(notConnected.error, /已开启/);
  assert.doesNotMatch(notConnected.error, /服务没开/);
  const notEnabled = accessibilityFailure('accessibility-not-enabled');
  assert.match(notEnabled.error, /没开/);
  assert.equal(accessibilityFailure('boom'), null);

  const mk = (msg) => createPhoneControl({
    native: { snapshot: async () => { throw new Error(msg); } },
    confirm: async () => true,
    storage: { get: () => null, set: () => {} },
  });
  const r1 = await mk('accessibility-not-connected').snapshot();
  assert.equal(r1.ok, false);
  assert.match(r1.error, /已开启，但还没连上/);
  const r2 = await mk('accessibility-not-enabled').snapshot();
  assert.match(r2.error, /无障碍服务没开/);
});
