import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLink, pruneSnapshot, maskSensitive, hardStopReason,
  createPhoneControl, PHONE_TOOLS,
} from '../src/modules/phone-control.js';
import { validateToolCall, availableToolSchemas } from '../src/modules/tool-layer.js';

test('L1 深链库：预填类留最后一步，危险 scheme 拒绝', () => {
  const sms = buildLink('sms', { number: '13800000000', body: '你好' });
  assert.equal(sms.ok, true);
  assert.equal(sms.spec.uri, 'smsto:13800000000');
  assert.equal(sms.spec.extras.sms_body, '你好');
  assert.equal(buildLink('browser', { url: 'javascript:alert(1)' }).ok, false);
  assert.equal(buildLink('nope').ok, false);
  assert.equal(buildLink('alipay_paycode').hardStopAfterOpen, true);
  const alarm = buildLink('alarm', { hour: 7, minute: 30 });
  assert.equal(alarm.spec.extras['android.intent.extra.alarm.SKIP_UI'], false);
});

test('快照裁剪脱敏：密码不外传、卡号手机号打码、封顶', () => {
  const snap = pruneSnapshot({ package: 'com.example', nodes: [
    { id: 0, text: '密码123456', password: true, editable: true, bounds: [0, 0, 10, 10] },
    { id: 1, text: '卡 6222021234567890123 手机13812345678', clickable: true, bounds: [0, 0, 10, 10] },
    { id: 2, text: '', clickable: false, editable: false },
  ] });
  assert.equal(snap.nodes[0].text, '');
  assert.match(snap.nodes[1].text, /已打码/);
  assert.equal(snap.nodes.length, 2);
  assert.match(maskSensitive('验证码 123456'), /已打码/);
});

test('硬停：银行包名与密码页特征', () => {
  assert.ok(hardStopReason({ package: 'com.eg.android.AlipayGphone', nodes: [] }));
  assert.ok(hardStopReason({ package: 'com.example', nodes: [{ text: '请输入支付密码', desc: '' }] }));
  assert.equal(hardStopReason({ package: 'com.android.settings', nodes: [{ text: 'WLAN', desc: '' }] }), null);
});

function fakeNative(pages) {
  let i = 0;
  const calls = [];
  return { calls,
    openLink: async (spec) => { calls.push(['openLink', spec]); return { ok: true }; },
    snapshot: async () => pages[Math.min(i, pages.length - 1)],
    tap: async (a) => { calls.push(['tap', a]); i += 1; return { ok: true }; },
    swipe: async () => { i += 1; return { ok: true }; },
    typeText: async (a) => { calls.push(['type', a]); i += 1; return { ok: true }; },
    globalAction: async () => { i += 1; return { ok: true }; },
    startSession: async () => ({ ok: true }), stopSession: async () => ({ ok: true }),
  };
}
const settingsPage = { package: 'com.android.settings', nodes: [
  { id: 0, text: 'WLAN', clickable: true, bounds: [0, 100, 500, 200] },
  { id: 1, text: '搜索设置', editable: true, bounds: [0, 0, 500, 80] },
] };
const wlanPage = { package: 'com.android.settings', nodes: [
  { id: 0, text: 'Wi-Fi 已开启', clickable: false, bounds: [0, 100, 500, 200] },
] };

test('L2 全链：会话确认→点按→验证变化→审计落账', async () => {
  const native = fakeNative([settingsPage, wlanPage]);
  let confirms = 0;
  const pc = createPhoneControl({ native, confirm: async () => { confirms += 1; return true; },
    storage: { _m: new Map(), get(k) { return this._m.get(k) ?? null; }, set(k, v) { this._m.set(k, v); } } });
  pc.startSession({ goal: '打开 WLAN 看看', targetPackage: 'com.android.settings', maxSteps: 5 });
  const r = await pc.execute('phone_tap', { nodeId: '0' });
  assert.equal(r.ok, true);
  assert.equal(r.verified, true);
  assert.equal(confirms, 1);
  assert.ok(pc.audit().some((a) => a.action === 'tap' && a.result === 'verified'));
});

test('无会话写操作先确认开会话，拒绝即停；预算耗尽自动停', async () => {
  const native = fakeNative([settingsPage, wlanPage, settingsPage, wlanPage]);
  const pcDeny = createPhoneControl({ native, confirm: async () => false,
    storage: { get: () => null, set: () => {} } });
  assert.equal((await pcDeny.execute('phone_tap', { nodeId: '0' })).ok, false);
  const pc = createPhoneControl({ native, confirm: async () => true,
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: 'x', maxSteps: 1 });
  assert.equal((await pc.execute('phone_tap', { nodeId: '0' })).ok, true);
  const r2 = await pc.execute('phone_tap', { nodeId: '0' });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /预算/);
});

test('不可逆按钮逐步确认，拒绝即停不绕', async () => {
  const page = { package: 'com.example.chat', nodes: [
    { id: 0, text: '发送', clickable: true, bounds: [0, 0, 100, 50] }] };
  const native = fakeNative([page, page]);
  const pc = createPhoneControl({ native, confirm: async ({ tier }) => tier !== 'irreversible',
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: '发消息' });
  const r = await pc.execute('phone_tap', { nodeId: '0' });
  assert.equal(r.ok, false);
  assert.equal(native.calls.filter((c) => c[0] === 'tap').length, 0);
});

test('硬停页 snapshot 与写操作全拒；验证码不经手填', async () => {
  const bank = { package: 'com.icbc', nodes: [{ id: 0, text: '转账', clickable: true, bounds: [0, 0, 9, 9] }] };
  const pc = createPhoneControl({ native: fakeNative([bank]), confirm: async () => true,
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: 'x' });
  assert.equal((await pc.execute('phone_snapshot')).hardStop, true);
  assert.equal((await pc.execute('phone_tap', { nodeId: '0' })).ok, false);

  const codePage = { package: 'com.example', nodes: [
    { id: 0, text: '验证码', editable: true, bounds: [0, 0, 100, 50] }] };
  const pc2 = createPhoneControl({ native: fakeNative([codePage, codePage]), confirm: async () => true,
    storage: { get: () => null, set: () => {} } });
  pc2.startSession({ goal: 'x' });
  assert.equal((await pc2.execute('phone_type', { nodeId: '0', text: '123456' })).hardStop, true);
});

test('急停后写操作全拒；跑偏目标 App 停下', async () => {
  const native = fakeNative([settingsPage, settingsPage]);
  const pc = createPhoneControl({ native, confirm: async () => true,
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: 'x', targetPackage: 'com.android.deskclock' });
  const r = await pc.execute('phone_tap', { nodeId: '0' });
  assert.equal(r.ok, false);
  assert.match(r.error, /不在会话目标/);
  pc.emergencyStop();
  assert.equal(pc.session, null);
});

test('注册表：phone 工具进 pi 工具表且串行，参数校验拒未知字段', () => {
  const schemas = availableToolSchemas().filter((t) => t.name.startsWith('phone_'));
  assert.equal(schemas.length, PHONE_TOOLS.length);
  assert.ok(schemas.every((t) => t.executionMode === 'sequential'));
  assert.equal(validateToolCall('phone_tap', { nodeId: '0', evil: 1 }).ok, false);
  assert.equal(validateToolCall('phone_open_link', { link: 'sms', params: { number: '1' } }).ok, true);
  assert.equal(validateToolCall('phone_swipe', { direction: 'up', count: 5 }).ok, true);
});

test('未启用原生桥明说降级不假成功', async () => {
  const pc = createPhoneControl({ native: null, storage: { get: () => null, set: () => {} } });
  const r = await pc.execute('phone_open_link', { link: 'dial', params: { number: '10086' } });
  assert.equal(r.ok, false);
  assert.match(r.forModel, /打不开|如实/);
});

test('急停熔断含读屏与深链，重新确认才解除', async () => {
  const native = fakeNative([settingsPage, wlanPage]);
  let allow = true; let t = 100000;
  const pc = createPhoneControl({ native, confirm: async () => allow, now: () => t,
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: 'x' });
  pc.emergencyStop();
  assert.equal(pc.fused, true);
  // 急停后 8s 内同轮重试：不弹确认、明说解除路径（让停先停住）
  const cool = await pc.execute('phone_snapshot');
  assert.equal(cool.ok, false);
  assert.match(cool.forModel, /解除急停/);
  // 冷却过后拒恢复：熔断保持，深链同样拒
  t += 9000; allow = false;
  assert.equal((await pc.execute('phone_open_link', { link: 'dial', params: { number: '10086' } })).ok, false);
  assert.equal(pc.fused, true);
});

test('误触急停：说继续→读屏弹恢复确认→同意解除续办（不卡死）', async () => {
  const native = fakeNative([settingsPage]);
  let t = 200000; const confirms = [];
  const pc = createPhoneControl({ native, now: () => t,
    confirm: async (c) => { confirms.push(c.title); return true; },
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: '刷抖音' });
  pc.emergencyStop();
  t += 9000; // 用户回聊天说「误触了帮我看」，模型先调读屏
  const r = await pc.execute('phone_snapshot');
  assert.equal(r.ok, true);
  assert.equal(pc.fused, false);
  assert.ok(pc.session);
  assert.match(confirms.at(-1), /恢复操控/);
});

test('拒恢复确认 60s 内不连弹；设置页 resume 只清熔断仍走会话确认', async () => {
  const native = fakeNative([settingsPage]);
  let t = 300000; let confirmCount = 0; let allow = false;
  const pc = createPhoneControl({ native, now: () => t,
    confirm: async () => { confirmCount += 1; return allow; },
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: 'x' });
  pc.emergencyStop();
  t += 9000;
  assert.equal((await pc.execute('phone_snapshot')).ok, false);
  assert.equal(confirmCount, 1);
  t += 10000; // 拒后 60s 内模型再调：不连弹确认
  const again = await pc.execute('phone_swipe', { direction: 'up' });
  assert.equal(again.ok, false);
  assert.equal(confirmCount, 1);
  assert.match(again.forModel, /解除急停/);
  // 设置页按钮解除：清熔断但不开会话，下一次动作仍弹会话确认
  assert.equal(pc.resume('设置页按钮').ok, true);
  assert.equal(pc.fused, false);
  assert.equal(pc.session, null);
  allow = true;
  assert.equal((await pc.execute('phone_snapshot')).ok, true);
  assert.equal(confirmCount, 2);
});

test('硬停收窄：设置菜单词不误停，凭据上下文仍停', () => {
  assert.equal(hardStopReason({ package: 'com.android.settings',
    nodes: [{ text: '密码与安全', desc: '' }, { text: '卸载', desc: '' }] }), null);
  assert.ok(hardStopReason({ package: 'com.example',
    nodes: [{ text: '请输入支付密码', desc: '' }] }));
  assert.ok(hardStopReason({ package: 'com.example',
    nodes: [{ text: '输入短信验证码', desc: '' }] }));
});

test('闹钟直达生效：打开前确认，文案不假装预填', async () => {
  const built = buildLink('alarm', { hour: 7, minute: 30 });
  assert.equal(built.tier, 'direct');
  assert.equal(built.confirmBeforeOpen, true);
  const native = fakeNative([settingsPage]);
  let confirms = 0;
  const pc = createPhoneControl({ native, confirm: async () => { confirms += 1; return false; },
    storage: { get: () => null, set: () => {} } });
  const denied = await pc.execute('phone_open_link', { link: 'alarm', params: { hour: 7, minute: 30 } });
  assert.equal(denied.ok, false);
  assert.equal(confirms, 1);
  assert.equal(native.calls.filter((c) => c[0] === 'openLink').length, 0);
  const pc2 = createPhoneControl({ native, confirm: async () => true,
    storage: { get: () => null, set: () => {} } });
  const ok = await pc2.execute('phone_open_link', { link: 'alarm', params: { hour: 7, minute: 30 } });
  assert.equal(ok.ok, true);
  assert.match(ok.forModel, /并生效/);
  assert.doesNotMatch(ok.forModel, /最后一步留给用户/);
});

test('确认框没弹出来 ≠ 用户拒绝：无障碍未开说清去开', async () => {
  const native = fakeNative([settingsPage]);
  const pc = createPhoneControl({ native,
    confirm: async () => ({ approved: false, reason: 'accessibility-not-enabled' }),
    storage: { get: () => null, set: () => {} } });
  const r = await pc.execute('phone_snapshot');
  assert.equal(r.ok, false);
  assert.match(r.error, /无障碍服务没开/);
  assert.doesNotMatch(r.error, /用户未同意/);
});

test('快照去重无文本容器；签名看 bounds（滑动可验证）', async () => {
  const { snapshotSignature } = await import('../src/modules/phone-control.js');
  const snap = pruneSnapshot({ package: 'com.android.settings', nodes: [
    { id: 9, text: '', clickable: true, bounds: [0, 1232, 1080, 1463] },
    { id: 32, text: 'Apps', clickable: true, bounds: [0, 1232, 1080, 1463] },
    { id: 33, text: '', clickable: true, bounds: [0, 1463, 1080, 1694] },
  ] });
  assert.deepEqual(snap.nodes.map((n) => n.id), ['32', '33']);
  const a = { package: 'x', nodes: [{ text: 'Apps', desc: '', bounds: [0, 100, 100, 200] }] };
  const b = { package: 'x', nodes: [{ text: 'Apps', desc: '', bounds: [0, 300, 100, 400] }] };
  assert.notEqual(snapshotSignature(a), snapshotSignature(b));
});

test('抖音深链+方向连刷：不用猜坐标，count 一次刷多条', async () => {
  const { computeSwipe } = await import('../src/modules/phone-control.js');
  assert.equal(buildLink('douyin').spec.pkg, 'com.ss.android.ugc.aweme');
  assert.deepEqual(computeSwipe('up', { w: 1000, h: 2000 }), { x1: 500, y1: 1560, x2: 500, y2: 560 });
  const page1 = { package: 'com.ss.android.ugc.aweme', screen: { w: 1080, h: 2400 },
    nodes: [{ id: 0, text: '视频A', clickable: true, bounds: [0, 0, 1080, 2400] }] };
  const page2 = { package: 'com.ss.android.ugc.aweme', screen: { w: 1080, h: 2400 },
    nodes: [{ id: 0, text: '视频B', clickable: true, bounds: [0, 0, 1080, 2400] }] };
  const native = fakeNative([page1, page2]);
  const swipes = [];
  native.swipe = async (a) => { swipes.push(a); return { ok: true }; };
  const pc = createPhoneControl({ native, confirm: async () => true, sleep: async () => {},
    storage: { get: () => null, set: () => {} } });
  pc.startSession({ goal: '刷抖音' });
  const open = await pc.execute('phone_open_link', { link: 'douyin' });
  assert.equal(open.ok, true);
  assert.match(open.forModel, /phone_swipe direction=up/);
  const r = await pc.execute('phone_swipe', { direction: 'up', count: 3 });
  assert.equal(r.ok, true);
  assert.equal(swipes.length, 3);
  assert.equal(swipes[0].x1, 540);
  assert.ok(swipes[0].y1 > swipes[0].y2);
  assert.match(r.forModel, /上滑刷 3 次/);
});
