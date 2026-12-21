// M10 secretary 独立测试：node --test tests/secretary.test.mjs
// 覆盖：提醒规则/重复/贪睡/错过策略/幂等、任务状态机守卫、确认队列幂等与高风险、
// 捕获去重/时间建议/secret 标记、拍照附件+OCR 诚实不可用、语音降级、
// 围栏本地降级、通知汇总隐私把关、权限逐项计划、持久化往返与损坏隔离、
// 原生桥注入（闹钟计划/drain 幂等/权限分步）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createSecretary, nextOccurrence, validateRule, parseCaptureIntent,
  summarizeNotifications, redactSensitive, permissionPlan, assessPermissions,
  PERMISSION_CATALOG, SECRETARY_ERR, SECRETARY_LIMITS, STORE_KEY, STORE_QUARANTINE_KEY, isSecretLikeText,
} from '../src/modules/secretary.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 本地时间构造，避免时区漂移：2026-12-21（周一）09:00 本地
const T0 = new Date(2026, 11, 21, 9, 0, 0, 0).getTime();
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
let seq = 0;
const idGen = (p) => `${p}-test-${++seq}`;
function memKv() {
  const m = new Map();
  return { backend: 'memory-test', map: m,
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, v); }, remove: (k) => m.delete(k) };
}
const mk = (env = {}) => createSecretary({ kv: memKv(), idGen, now: () => T0, ...env });
const throwsCode = (fn, code) => assert.throws(fn, (e) => e.code === code);

// ---------------------------------------------------------------- 规则引擎
test('nextOccurrence daily/weekly/monthly/interval/once 严格大于 after', () => {
  assert.equal(nextOccurrence({ type: 'daily', time: '09:30' }, T0), T0 + 30 * MIN);
  assert.equal(nextOccurrence({ type: 'daily', time: '09:00' }, T0), T0 + DAY); // 等于 after → 明天
  assert.equal(nextOccurrence({ type: 'weekly', time: '10:00', weekdays: [1] }, T0), T0 + HOUR); // 周一
  assert.equal(nextOccurrence({ type: 'weekly', time: '08:00', weekdays: [1] }, T0), T0 + 7 * DAY - HOUR);
  // monthly 31 号在 2 月钳到月末
  const feb1 = new Date(2027, 1, 1, 0, 0).getTime();
  const feb = nextOccurrence({ type: 'monthly', time: '09:00', day: 31 }, feb1);
  assert.equal(new Date(feb).getDate(), 28);
  assert.equal(nextOccurrence({ type: 'interval', everyMs: HOUR, anchorAt: T0 }, T0), T0 + HOUR);
  assert.equal(nextOccurrence({ type: 'interval', everyMs: HOUR, anchorAt: T0 - 90 * MIN }, T0), T0 + 30 * MIN);
  assert.equal(nextOccurrence({ type: 'once', at: T0 - 1 }, T0), null);
});
test('validateRule 拒绝脏输入', () => {
  throwsCode(() => validateRule({ type: 'daily', time: '25:00' }), SECRETARY_ERR.INVALID_TIME);
  throwsCode(() => validateRule({ type: 'weekly', time: '09:00', weekdays: [] }), SECRETARY_ERR.INVALID);
  throwsCode(() => validateRule({ type: 'interval', everyMs: 1000 }), SECRETARY_ERR.INVALID);
  throwsCode(() => validateRule({ type: 'yearly' }), SECRETARY_ERR.INVALID);
});

// ---------------------------------------------------------------- 提醒
test('提醒 once：创建→tick 到期→幂等→贪睡→再到期→完成', async () => {
  const s = mk(); await s.load();
  const r = s.createReminder({ title: '吃药', rule: { type: 'once', at: T0 + HOUR } }, T0);
  assert.equal(s.tick(T0 + 30 * MIN).deliveries.length, 0);
  const d1 = s.tick(T0 + HOUR);
  assert.equal(d1.deliveries.length, 1);
  assert.equal(d1.deliveries[0].deliveryId, `${r.id}@${T0 + HOUR}`);
  assert.equal(s.tick(T0 + HOUR).deliveries.length, 0); // 幂等，不重复投递
  assert.equal(s.needsYou(T0 + HOUR).filter((x) => x.type === 'reminder').length, 1);
  s.snoozeReminder(r.id, 10, T0 + HOUR);
  assert.equal(s.tick(T0 + HOUR + 9 * MIN).deliveries.length, 0);
  assert.equal(s.tick(T0 + HOUR + 10 * MIN).deliveries[0].snoozed, true);
  s.completeReminder(r.id, T0 + HOUR + 10 * MIN);
  assert.equal(s.listReminders('done').length, 1);
  throwsCode(() => s.snoozeReminder(r.id, 10, T0), SECRETARY_ERR.BAD_TRANSITION);
});
test('提醒过去时间拒绝，allowImmediate 立刻 due', async () => {
  const s = mk(); await s.load();
  throwsCode(() => s.createReminder({ title: 'x', rule: { type: 'once', at: T0 - 1 } }, T0),
    SECRETARY_ERR.INVALID_TIME);
  const r = s.createReminder({ title: '现在', rule: { type: 'once', at: T0 - 1 }, allowImmediate: true }, T0);
  assert.equal(r.status, 'due');
});
test('重复提醒完成本次系列继续；cancel 幂等', async () => {
  const s = mk(); await s.load();
  const r = s.createReminder({ title: '站会', rule: { type: 'daily', time: '09:30' } }, T0);
  s.tick(T0 + 30 * MIN);
  const after = s.completeReminder(r.id, T0 + 30 * MIN);
  assert.equal(after.status, 'scheduled');
  assert.equal(after.nextFire, T0 + DAY + 30 * MIN);
  s.cancelReminder(r.id, T0); s.cancelReminder(r.id, T0);
  assert.equal(s.listReminders('cancelled').length, 1);
});
test('错过策略 fire 补发一次合并 / skip 跳过 / expire 过期', async () => {
  const s = mk(); await s.load();
  s.createReminder({ title: '补发', rule: { type: 'interval', everyMs: HOUR, anchorAt: T0 + HOUR },
    missedPolicy: 'fire', graceMs: 0 }, T0);
  s.createReminder({ title: '跳过', rule: { type: 'daily', time: '09:30' },
    missedPolicy: 'skip', graceMs: 0 }, T0);
  const once = s.createReminder({ title: '过期', rule: { type: 'once', at: T0 + HOUR },
    missedPolicy: 'expire', graceMs: 0 }, T0);
  const res = s.tick(T0 + 5 * HOUR); // App 关了 5 小时后打开
  assert.equal(res.deliveries.length, 1);
  assert.equal(res.deliveries[0].title, '补发');
  assert.equal(res.missed.length, 2);
  assert.equal(s.listReminders().find((r) => r.id === once.id).status, 'expired');
  const interval = s.listReminders().find((r) => r.title === '补发');
  assert.ok(interval.missedCount >= 3); // 中间几期合并计数，不连环补发
  assert.ok(interval.nextFire > T0 + 5 * HOUR);
});
test('贪睡上限与分钟数校验', async () => {
  const s = mk(); await s.load();
  const r = s.createReminder({ title: 'x', rule: { type: 'once', at: T0 + HOUR } }, T0);
  throwsCode(() => s.snoozeReminder(r.id, 0, T0), SECRETARY_ERR.INVALID);
  throwsCode(() => s.snoozeReminder(r.id, 99999, T0), SECRETARY_ERR.INVALID);
});
test('无原生桥 syncNativeAlarms 明说 in-app-only，不假装已设闹钟', async () => {
  const s = mk(); await s.load();
  s.createReminder({ title: 'x', rule: { type: 'daily', time: '09:30' } }, T0);
  const res = await s.syncNativeAlarms();
  assert.equal(res.mode, 'in-app-only'); assert.equal(res.scheduled, 0); assert.equal(res.planned, 1);
  assert.match(res.warning, /不会后台叫你/);
  assert.equal(s.stats().reminderMode, 'in-app-only');
});
test('原生桥在场：闹钟计划下发，exact 未授权降级明说', async () => {
  let got = null;
  const native = { scheduleReminders: async (p) => { got = p; return { scheduled: p.reminders.length, exact: false }; } };
  const s = mk({ native }); await s.load();
  s.createReminder({ title: 'x', rule: { type: 'daily', time: '09:30' } }, T0);
  const res = await s.syncNativeAlarms();
  assert.equal(got.reminders[0].fireAt, T0 + 30 * MIN);
  assert.equal(res.exact, false); assert.match(res.warning, /非精确/);
});

// ---------------------------------------------------------------- 任务状态机
test('任务状态机守卫：非法转移拒绝，waiting/needs_you 必须带信息', async () => {
  const s = mk(); await s.load();
  const t = s.createTask({ title: '等报价' }, T0);
  throwsCode(() => s.transitionTask(t.id, 'waiting', {}, T0), SECRETARY_ERR.BAD_TRANSITION); // inbox→waiting
  s.transitionTask(t.id, 'todo', {}, T0);
  throwsCode(() => s.transitionTask(t.id, 'waiting', {}, T0), SECRETARY_ERR.INVALID);
  throwsCode(() => s.transitionTask(t.id, 'needs_you', {}, T0), SECRETARY_ERR.INVALID);
  s.transitionTask(t.id, 'waiting', { waitingOn: '供应商', followUpAt: T0 + DAY }, T0);
  const moved = s.tickTasks(T0 + DAY);
  assert.equal(moved.length, 1);
  assert.equal(moved[0].status, 'needs_you');
  assert.match(moved[0].question, /供应商/);
  assert.equal(s.needsYou(T0 + DAY).filter((x) => x.type === 'task').length, 1);
  s.transitionTask(t.id, 'done', {}, T0 + DAY);
  throwsCode(() => s.transitionTask(t.id, 'doing', {}, T0), SECRETARY_ERR.BAD_TRANSITION);
  s.transitionTask(t.id, 'todo', { note: 'reopen' }, T0); // done→todo 允许重开
});

// ---------------------------------------------------------------- 确认队列
test('确认队列：dedupe、决定幂等不翻案、高风险需二次确认、过期', async () => {
  const s = mk(); await s.load();
  const a = s.enqueueConfirmation({ kind: 'send', title: '发消息?', dedupeKey: 'k1' }, T0);
  const b = s.enqueueConfirmation({ kind: 'send', title: '发消息?', dedupeKey: 'k1' }, T0);
  assert.equal(b.deduped, true); assert.equal(a.confirmation.id, b.confirmation.id);
  const hi = s.enqueueConfirmation({ kind: 'pay', title: '付款?', risk: 'high' }, T0).confirmation;
  throwsCode(() => s.decideConfirmation(hi.id, 'approved', {}, T0), SECRETARY_ERR.CONFIRM_REQUIRED);
  s.decideConfirmation(hi.id, 'approved', { confirmed: true }, T0);
  const again = s.decideConfirmation(hi.id, 'rejected', {}, T0);
  assert.equal(again.alreadyDecided, true);
  assert.equal(again.confirmation.status, 'approved');
  const exp = s.enqueueConfirmation({ title: '会过期', expiresAt: T0 + HOUR }, T0).confirmation;
  s.tick(T0 + HOUR);
  assert.equal(s.decideConfirmation(exp.id, 'approved', {}, T0 + HOUR).confirmation.status, 'expired');
});

// ---------------------------------------------------------------- 捕获
test('parseCaptureIntent 有限解析：明天/下午点半/已过不建议', () => {
  const a = parseCaptureIntent('明天上午10点开会', T0);
  assert.equal(a.kind, 'reminder-candidate');
  assert.equal(new Date(a.suggestion.at).getDate(), 22);
  assert.equal(new Date(a.suggestion.at).getHours(), 10);
  const b = parseCaptureIntent('下午3点半取快递', T0);
  assert.equal(new Date(b.suggestion.at).getHours(), 15);
  assert.equal(new Date(b.suggestion.at).getMinutes(), 30);
  assert.equal(parseCaptureIntent('买牛奶', T0).suggestion, null);
  assert.equal(parseCaptureIntent('今天8点已经过了', T0).suggestion, null);
});
test('captureText 去重、时间建议进确认队列不擅自建提醒、secret 标记', async () => {
  const s = mk(); await s.load();
  const r1 = s.captureText({ text: '明天下午3点取快递', source: 'share' }, T0);
  assert.ok(r1.suggestion.confirmationId);
  assert.equal(s.listReminders().length, 0); // 只建议，未确认不建
  assert.equal(s.needsYou(T0).filter((x) => x.type === 'confirmation').length, 1);
  const r2 = s.captureText({ text: '明天下午3点取快递', source: 'share' }, T0 + MIN);
  assert.equal(r2.deduped, true);
  const sec = s.captureText({ text: 'key 是 sk-abcdefgh12345678 明天9点用', source: 'share' }, T0);
  assert.deepEqual(sec.capture.flags, ['secret-like']);
  assert.equal(sec.suggestion, null);
});
test('拍照记事：附件落收件箱、OCR 无引擎明说 unavailable 不编造、入记忆走 sink', async () => {
  const sunk = [];
  const s = mk({ memorySink: async (e) => sunk.push(e) }); await s.load();
  const att = await s.capturePhoto({ uri: 'file:///cache/a.jpg', note: '快递单' }, T0);
  assert.equal(att.ocrStatus, 'unavailable');
  assert.match(att.ocrError, /无离线 OCR/);
  assert.equal(att.memoryLinked, true); assert.equal(sunk.length, 1);
  await assert.rejects(() => s.runOcr(att.id, T0), (e) => e.code === SECRETARY_ERR.OCR_UNAVAILABLE);
  await assert.rejects(() => s.capturePhoto({ uri: 'x', mime: 'text/plain' }, T0),
    (e) => e.code === SECRETARY_ERR.INVALID);
});
test('OCR adapter 注入后真跑，失败显式 failed', async () => {
  const ok = mk({ ocr: { recognize: async () => ({ text: '单号 123' }) } }); await ok.load();
  const a1 = await ok.capturePhoto({ uri: 'file:///a.jpg' }, T0);
  assert.equal(a1.ocrStatus, 'pending');
  assert.equal((await ok.runOcr(a1.id, T0)).ocrText, '单号 123');
  const bad = mk({ ocr: { recognize: async () => { throw new Error('engine down'); } } }); await bad.load();
  const a2 = await bad.capturePhoto({ uri: 'file:///b.jpg' }, T0);
  await assert.rejects(() => bad.runOcr(a2.id, T0), /OCR 失败/);
  assert.equal(bad.listAttachments()[0].ocrStatus, 'failed');
});

// ---------------------------------------------------------------- 语音/围栏降级
test('语音无桥无 WebSpeech 显式不可用；注入原生桥走系统识别/TTS', async () => {
  const s = mk({ speech: {} }); await s.load();
  await assert.rejects(() => s.recognizeOnce(), (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  await assert.rejects(() => s.speak('你好'), (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  const native = { recognizeSpeech: async () => ({ text: '明天提醒我开会' }),
    speak: async () => ({ engine: 'android-tts' }) };
  const s2 = mk({ native }); await s2.load();
  assert.equal((await s2.recognizeOnce()).text, '明天提醒我开会');
  assert.equal((await s2.speak('好的')).engine, 'android-tts');
});
test('围栏无桥 local-only 明说不会触发；事件方向过滤与去重确认', async () => {
  const s = mk(); await s.load();
  const f = await s.createGeofence({ label: '家', lat: 31.2, lng: 121.4, radiusM: 200 }, T0);
  assert.equal(f.status, 'local-only'); assert.match(f.warning, /不会触发/);
  assert.equal(s.onGeofenceEvent({ geofenceId: f.id, transition: 'exit' }, T0).ignored, true);
  const ev = s.onGeofenceEvent({ geofenceId: f.id, transition: 'enter' }, T0);
  assert.equal(ev.ignored, false);
  await assert.rejects(() => s.createGeofence({ label: 'x', lat: 999, lng: 0 }, T0),
    (e) => e.code === SECRETARY_ERR.INVALID);
  await assert.rejects(() => s.createGeofence({ label: 'x', lat: 0, lng: 0, radiusM: 10 }, T0),
    (e) => e.code === SECRETARY_ERR.INVALID);
});

// ---------------------------------------------------------------- 通知汇总隐私
test('通知 ingest 默认只留计数元数据，内容被剥；allowlist+开关才存且脱敏', async () => {
  const s = mk(); await s.load();
  const item = { packageName: 'com.bank', appLabel: '银行', title: '验证码 123456',
    text: '您的验证码是 123456', postedAt: T0, key: 'n1' };
  const r = s.ingestNotifications([item], T0);
  assert.equal(r.stripped, 1);
  let sum = s.notificationSummary();
  assert.equal(sum.total, 1); assert.equal(sum.highlights.length, 0); // 无内容→无摘要
  s.setNotificationPrefs({ contentCapture: true, allowlist: ['com.bank'] }, T0);
  s.ingestNotifications([{ ...item, key: 'n2' }], T0);
  sum = s.notificationSummary();
  assert.equal(sum.highlights.length, 1);
  assert.doesNotMatch(sum.highlights[0].summary, /123456/); // 验证码打码
  // 不在 allowlist 的 App 即使开了内容捕获也剥
  const r2 = s.ingestNotifications([{ packageName: 'com.chat', title: 'hi', text: 'secret',
    postedAt: T0, key: 'n3' }], T0);
  assert.equal(r2.stripped, 1);
  // 7 天滚动删除
  s.ingestNotifications([{ packageName: 'com.x', postedAt: T0 + 8 * DAY, key: 'n4' }], T0 + 8 * DAY);
  assert.equal(s.notificationSummary().total, 1);
});
test('summarizeNotifications 分组计数+类目高亮+脱敏', () => {
  const sum = summarizeNotifications([
    { appLabel: '快递', title: '包裹到驿站', text: '取件码 8888', postedAt: T0 },
    { appLabel: '快递', title: '已签收', text: '', postedAt: T0 },
    { appLabel: '日历', title: '会议提醒', text: '10 点开会', postedAt: T0 },
  ], { now: T0 });
  assert.equal(sum.total, 3);
  assert.equal(sum.byApp[0].count, 2);
  assert.ok(sum.highlights.some((h) => h.category === '物流'));
  assert.equal(redactSensitive('sk-abcdefgh12345678'), 'sk-***');
});

// ---------------------------------------------------------------- 权限
test('权限目录逐项：每项有用途+降级，通知监听带隐私说明，后台位置单独且排后', () => {
  for (const p of PERMISSION_CATALOG) {
    assert.ok(p.purpose.length > 8, p.id);
    assert.ok(p.degrade.length > 8, p.id);
  }
  const listener = PERMISSION_CATALOG.find((p) => p.id === 'notification-listener');
  assert.match(listener.privacy, /永不上传/);
  assert.match(listener.privacy, /默认只统计/);
  const plan = permissionPlan(['location-background', 'location', 'notifications']);
  assert.deepEqual(plan.map((x) => x.id), ['location', 'notifications', 'location-background']);
  assert.ok(plan.every((x) => x.oneAtATime));
  assert.throws(() => permissionPlan(['nope']), (e) => e.code === SECRETARY_ERR.INVALID);
  const assessed = assessPermissions({ notifications: 'denied' });
  assert.match(assessed.find((x) => x.id === 'notifications').degrade, /后台不会叫你/);
});
test('requestPermission 无桥 unavailable 明说；后台位置未给前置权限 blocked', async () => {
  const s = mk(); await s.load();
  assert.equal((await s.requestPermission('camera')).status, 'unavailable',
    '相机运行时权限无桥明说不可用，不假装已开启');
  assert.equal((await s.requestPermission('microphone')).status, 'unavailable',
    '麦克风运行时权限无桥明说不可用');
  assert.equal((await s.requestPermission('boot')).status, 'granted');
  const native = { permissionStatus: async () => ({ location: 'denied' }),
    requestPermission: async () => ({ status: 'granted' }) };
  const s2 = mk({ native }); await s2.load();
  assert.equal((await s2.requestPermission('location-background')).status, 'blocked');
  const native2 = { permissionStatus: async () => ({ location: 'granted' }),
    requestPermission: async ({ id }) => ({ status: id === 'notification-listener' ? 'settings-opened' : 'granted' }) };
  const s3 = mk({ native: native2 }); await s3.load();
  assert.equal((await s3.requestPermission('notification-listener')).status, 'settings-opened');
  // 麦克风/相机运行时申请真走原生桥，拒绝后跳 App 设置
  const calls = [];
  const native3 = {
    permissionStatus: async () => ({ microphone: 'prompt', camera: 'denied' }),
    requestPermission: async ({ id }) => { calls.push(id); return { status: 'granted' }; },
    openAppSettings: async () => { calls.push('open-settings'); return { status: 'settings-opened' }; },
  };
  const s4 = mk({ native: native3 }); await s4.load();
  assert.equal((await s4.requestPermission('microphone')).status, 'granted');
  assert.equal((await s4.requestPermission('camera')).status, 'granted');
  assert.equal((await s4.openPermissionSettings('camera')).status, 'settings-opened');
  assert.deepEqual(calls, ['microphone', 'camera', 'open-settings']);
});

// ---------------------------------------------------------------- 持久化/原生 drain
test('持久化往返 + 损坏隔离不静默空库', async () => {
  const kv = memKv();
  const s = createSecretary({ kv, idGen, now: () => T0 }); await s.load();
  s.createReminder({ title: '持久', rule: { type: 'daily', time: '09:30' } }, T0);
  s.createTask({ title: '任务' }, T0);
  await s.flush();
  const s2 = createSecretary({ kv, idGen, now: () => T0 }); await s2.load();
  assert.equal(s2.listReminders().length, 1);
  assert.equal(s2.listTasks().length, 1);
  kv.map.set(STORE_KEY, '{broken json');
  const s3 = createSecretary({ kv, idGen, now: () => T0 });
  await assert.rejects(() => s3.load(), (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
  assert.equal(kv.map.get(STORE_QUARANTINE_KEY), '{broken json'); // 原文隔离保留
});
test('drainNative 分享/小组件动作/通知统一入口且 nativeId 幂等', async () => {
  const payload = { captures: [
    { kind: 'text', text: '分享来的链接说明', source: 'share', nativeId: 'sh1' },
    { kind: 'image', uri: 'file:///cache/x.jpg', mime: 'image/jpeg', source: 'share', nativeId: 'sh2' },
    { action: 'voice' },
  ], notifications: [{ packageName: 'com.a', postedAt: T0, key: 'nn1' }], geofenceEvents: [] };
  const native = { drainCaptures: async () => structuredClone(payload) };
  const s = mk({ native }); await s.load();
  const r1 = await s.drainNative(T0);
  assert.equal(r1.captures, 2); assert.deepEqual(r1.actions, ['voice']); assert.equal(r1.notifications, 1);
  const r2 = await s.drainNative(T0 + MIN);
  assert.equal(r2.captures, 0); // 文本+图片 nativeId 均幂等
  const noBridge = mk(); await noBridge.load();
  assert.equal((await noBridge.drainNative(T0)).mode, 'no-native');
});

// ---------------------------------------------------------------- 原生清单校验（APK 构建相关）
test('AndroidManifest 秘书组件/权限齐全且 allowBackup 仍关', () => {
  const manifest = readFileSync(join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const needle of [
    'POST_NOTIFICATIONS', 'SCHEDULE_EXACT_ALARM', 'RECEIVE_BOOT_COMPLETED',
    'ACCESS_FINE_LOCATION', 'ACCESS_BACKGROUND_LOCATION',
    'ShareCaptureActivity', 'SecretaryActionActivity', 'ReminderReceiver',
    'BootReceiver', 'SecretaryNotificationListener', 'SecretaryWidgetProvider',
    'BIND_NOTIFICATION_LISTENER_SERVICE', 'android.intent.action.SEND',
    'APPWIDGET_UPDATE', 'allowBackup="false"',
  ]) assert.ok(manifest.includes(needle), `manifest 缺 ${needle}`);
  // 秘书不得偷偷加宽备份/明文；相机/麦克风运行时权限真声明真申请
  // （2026-12-21 真机反馈委托路线开启按钮无反馈，改运行时申请）
  assert.ok(!manifest.includes('allowBackup="true"'));
  assert.ok(manifest.includes('android.permission.CAMERA'), '声明 CAMERA');
  assert.ok(manifest.includes('android.permission.RECORD_AUDIO'), '声明 RECORD_AUDIO');
  const filePaths = readFileSync(join(ROOT, 'android/app/src/main/res/xml/file_paths.xml'), 'utf8');
  assert.ok(!filePaths.includes('<external-path'), 'file_paths 不暴露整个外部存储');
  assert.ok(filePaths.includes('secretary-photos/') && filePaths.includes('secretary-attachments/'));
  const notif = readFileSync(join(ROOT,
    'android/app/src/main/java/top/caixuf/superagent/secretary/SecretaryNotifications.java'), 'utf8');
  assert.ok(notif.includes('VISIBILITY_PRIVATE'), '锁屏通知不显示标题/备注');
});
test('原生秘书源文件齐全（插件/接收器/小组件/监听/分享/围栏）', () => {
  const base = 'android/app/src/main/java/top/caixuf/superagent/secretary';
  for (const f of ['SecretaryPlugin.java', 'SecretaryVault.java', 'ReminderReceiver.java',
    'BootReceiver.java', 'ShareCaptureActivity.java', 'SecretaryActionActivity.java',
    'SecretaryNotificationListener.java', 'SecretaryWidgetProvider.java',
    'GeofenceReceiver.java', 'SecretaryNotifications.java']) {
    assert.ok(existsSync(join(ROOT, base, f)), `缺 ${f}`);
  }
  for (const f of ['android/app/src/main/res/layout/widget_secretary.xml',
    'android/app/src/main/res/xml/widget_secretary_info.xml',
    'android/app/src/main/res/values/secretary_strings.xml']) {
    assert.ok(existsSync(join(ROOT, f)), `缺 ${f}`);
  }
  const plugin = readFileSync(join(ROOT, base, 'SecretaryPlugin.java'), 'utf8');
  assert.match(plugin, /@CapacitorPlugin\(name = "Secretary"/);
  assert.match(plugin, /ocrImage/); // OCR 接口预留且明说不可用
  assert.match(plugin, /secretary\/ocr-unavailable/);
});

// ---------------------------------------------------------------- 评审 R1 对抗
test('对抗: 未 load 先写显式拒绝，不覆盖已持久化数据', async () => {
  const kv = memKv();
  const s1 = createSecretary({ kv, idGen, now: () => T0 }); await s1.load();
  s1.createReminder({ title: '旧提醒', rule: { type: 'daily', time: '09:30' } }, T0);
  await s1.flush();
  const s2 = createSecretary({ kv, idGen, now: () => T0 });
  // 未 load 直接写：必须抛错且原数据完好（评审 P0-4 探针）
  assert.throws(() => s2.createReminder({ title: '新提醒', rule: { type: 'daily', time: '10:00' } }, T0),
    (e) => e.code === SECRETARY_ERR.NOT_LOADED); // R3 P2: not-loaded 语义码
  assert.equal(SECRETARY_ERR.NOT_LOADED, 'secretary/not-loaded');
  assert.throws(() => s2.captureText({ text: 'x' }, T0), (e) => e.code === SECRETARY_ERR.NOT_LOADED);
  await s2.load();
  assert.equal(s2.listReminders().length, 1);
  assert.equal(s2.listReminders()[0].title, '旧提醒');
});

test('对抗: load 损坏后写操作禁止覆盖原数据', async () => {
  const kv = memKv();
  kv.map.set(STORE_KEY, '{broken');
  const s = createSecretary({ kv, idGen, now: () => T0 });
  await assert.rejects(() => s.load(), (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
  assert.throws(() => s.createTask({ title: 'x' }, T0),
    (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
  assert.equal(kv.map.get(STORE_KEY), '{broken', '原数据未被覆盖');
});

test('对抗: flush 落盘失败 reject 不假成功（评审 E6a）', async () => {
  const kv = memKv();
  kv.set = () => Promise.reject(new Error('disk full'));
  const s = createSecretary({ kv, idGen, now: () => T0 }); await s.load();
  s.createReminder({ title: '吃药', rule: { type: 'daily', time: '09:30' } }, T0);
  await assert.rejects(() => s.flush(), /落盘失败/);
  assert.match(s.stats().lastError, /persist failed/);
});

test('对抗: capturePhoto memoryLinked 以 sink 返回值判定（评审 E6b）', async () => {
  const paused = mk({ memorySink: async () => null }); await paused.load();
  const att = await paused.capturePhoto({ uri: 'file:///a.jpg', note: '快递单' }, T0);
  assert.equal(att.memoryLinked, false, 'sink 返回 null（私密暂停）不得报已入记忆');
  assert.match(att.memoryLinkNote, /未入记忆/);
  const ok = mk({ memorySink: async () => ({ id: 'm1' }) }); await ok.load();
  assert.equal((await ok.capturePhoto({ uri: 'file:///b.jpg' }, T0)).memoryLinked, true);
});

test('对抗: 分享图片 note 以 secretary-share-photo 入 sink，不冒充 manual', async () => {
  const sunk = [];
  const s = mk({ memorySink: async (e) => { sunk.push(e); return { id: 'm' }; } });
  await s.load();
  await s.capturePhoto({ uri: 'file:///s.jpg', source: 'share', note: '第三方写的说明' }, T0);
  await s.capturePhoto({ uri: 'file:///c.jpg', source: 'camera', note: '我自己拍的' }, T0);
  assert.equal(sunk[0].source, 'secretary-share-photo');
  assert.equal(sunk[1].source, 'secretary-photo');
});

test('对抗: drain 两阶段——落盘确认后才 ack，ack 失败重读去重', async () => {
  const payload = { captures: [
    { kind: 'text', text: '分享文本', source: 'share', nativeId: 'sh1' },
  ], notifications: [{ packageName: 'com.a', postedAt: T0, key: 'nn1' }], geofenceEvents: [] };
  const ackCalls = [];
  const native = {
    drainCaptures: async () => structuredClone(payload),
    ackCaptures: async (a) => { ackCalls.push(a); return { removed: 2 }; },
  };
  const s = mk({ native }); await s.load();
  const r = await s.drainNative(T0);
  assert.equal(r.ackMode, 'two-phase');
  assert.deepEqual(ackCalls, [{ nativeIds: ['sh1'], notificationKeys: ['nn1'] }]);
  // ack 失败：捕获已入账，下次 drain 去重不重复入账且重试 ack
  const native2 = {
    drainCaptures: async () => structuredClone(payload),
    ackCaptures: async () => { throw new Error('bridge down'); },
  };
  const s2 = mk({ native: native2 }); await s2.load();
  const r2 = await s2.drainNative(T0);
  assert.equal(r2.ackMode, 'ack-failed');
  assert.match(r2.warning, /去重/);
  const r3 = await s2.drainNative(T0 + MIN);
  assert.equal(r3.captures, 0, '重读去重不重复入账');
});

test('对抗: drain 落盘失败不 ack，原生捕获保留', async () => {
  const kv = memKv();
  const s = createSecretary({ kv, idGen, now: () => T0,
    native: {
      drainCaptures: async () => ({ captures: [
        { kind: 'text', text: '别丢', source: 'share', nativeId: 'sh9' }],
        notifications: [], geofenceEvents: [] }),
      ackCaptures: async () => { throw new Error('不应被调用'); },
    } });
  await s.load();
  kv.set = () => Promise.reject(new Error('disk full'));
  await assert.rejects(() => s.drainNative(T0), /落盘失败/);
});

// ---------------------------------------------------------------- R2 修复线 B
test('R2 P0-2: load 读不到（slotError）与确为空区分，loadFailed 禁写不覆盖', async () => {
  // 确为空：get null 且无 slotError -> loaded 空状态可写
  const empty = mk(); await empty.load();
  assert.equal(empty.stats().loaded, true);
  // 读不到：get null 但 slotError 在场（storage fail-closed）-> 禁写
  const kv = memKv();
  kv.slotError = (k) => (k === STORE_KEY ? new Error('storage/unavailable fail-closed') : null);
  const s = createSecretary({ kv, idGen, now: () => T0 });
  await assert.rejects(() => s.load(), (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
  assert.equal(s.stats().loaded, false);
  assert.throws(() => s.createReminder({ title: 'x', rule: { type: 'once', at: T0 + HOUR } }),
    (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
  assert.equal(kv.map.has(STORE_KEY), false, '未拿空状态覆盖原文');
});

test('R2 P0-2: syncNativeAlarms/tickTasks/nativeAlarmPlan 未 load 显式拒绝', async () => {
  let scheduled = null;
  const native = { scheduleReminders: async (plan) => { scheduled = plan; return { scheduled: 0 }; } };
  const s = mk({ native });
  await assert.rejects(() => s.syncNativeAlarms(), /尚未 load/);
  assert.equal(scheduled, null, '未 load 时 plan=[] 不得下发原生清闹钟');
  assert.throws(() => s.tickTasks(T0), /尚未 load/);
  assert.throws(() => s.nativeAlarmPlan(), /尚未 load/);
  await s.load();
  const res = await s.syncNativeAlarms();
  assert.equal(res.planned, 0);
  assert.deepEqual(s.tickTasks(T0), []);
});

test('R2 P0-2: schema migrate 预留——v0 补齐升 v1，未来版本隔离禁写', async () => {
  const kv = memKv();
  kv.map.set(STORE_KEY, JSON.stringify({ reminders: [], tasks: [] })); // v0 无 schema
  const s = createSecretary({ kv, idGen, now: () => T0 });
  await s.load();
  assert.equal(s.stats().loaded, true);
  assert.equal(s._state().schema, 1);
  const kv2 = memKv();
  const future = JSON.stringify({ schema: 99, reminders: [] });
  kv2.map.set(STORE_KEY, future);
  const s2 = createSecretary({ kv: kv2, idGen, now: () => T0 });
  await assert.rejects(() => s2.load(), (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
  assert.equal(kv2.map.get(STORE_KEY), future, '未来版本原文未覆盖');
  assert.equal(kv2.map.get(STORE_QUARANTINE_KEY), future, '已隔离');
  assert.throws(() => s2.captureText({ text: 'x' }), (e) => e.code === SECRETARY_ERR.STORE_CORRUPT);
});

test('R2 P0-1: resetAfterClear 后 flush 不写回旧秘书数据', async () => {
  const kv = memKv();
  const s = createSecretary({ kv, idGen, now: () => T0 });
  await s.load();
  s.createReminder({ title: '清前提醒', rule: { type: 'once', at: T0 + HOUR } }, T0);
  s.captureText({ text: '清前捕获' }, T0);
  // 不等 persist 落盘直接 reset（排队旧写应被代际作废）
  await s.resetAfterClear();
  await s.flush();
  assert.equal(kv.map.has(STORE_KEY), false, 'flush 未把旧 state 写回');
  assert.equal(s.listReminders().length, 0);
  assert.equal(s.stats().loaded, true, '清后空状态可用');
  // 清后新写照常（新代际）
  s.captureText({ text: '清后新捕获' }, T0);
  await s.flush();
  assert.ok(kv.map.get(STORE_KEY).includes('清后新捕获'));
  assert.ok(!kv.map.get(STORE_KEY).includes('清前捕获'));
});

test('R2 N4: notificationSummary.updatedAt 取数据真源时间非构造时间', async () => {
  const s = mk(); await s.load();
  assert.equal(s.notificationSummary().updatedAt, null, '无数据为 null 不编造');
  s.ingestNotifications([
    { packageName: 'com.a', appLabel: 'A', postedAt: T0 - HOUR },
    { packageName: 'com.b', appLabel: 'B', postedAt: T0 - 5 * MIN },
  ], T0);
  assert.equal(s.notificationSummary().updatedAt, T0 - 5 * MIN);
  assert.equal(s.notificationSummary().updatedAt, s.notificationSummary().updatedAt, '两次构造签名稳定');
});

test('R2 P2: drain 图片分享 note 截断（不灌爆保险箱/记忆）', async () => {
  const sunk = [];
  const native = {
    drainCaptures: async () => ({ captures: [{
      nativeId: 'img1', kind: 'image', uri: 'file:///tmp/a.jpg', mime: 'image/jpeg',
      source: 'share', text: '长'.repeat(9000),
    }], notifications: [] }),
    ackCaptures: async () => {},
  };
  const s = mk({ native, memorySink: async (e) => { sunk.push(e); return { id: 'm' }; } });
  await s.load();
  const r = await s.drainNative(T0);
  assert.equal(r.captures, 1);
  assert.ok(s.listAttachments()[0].note.length <= 4000, 'note 已截断');
  assert.ok(sunk[0].text.length <= 4000, '入记忆文本已截断');
});

test('R3 P1: secretary secret 判据走 M8 单源（含补充表形态）', () => {
  assert.equal(isSecretLikeText('验证码是123456'), true);
  assert.equal(isSecretLikeText('身份证 110101199001011234'), true);
  assert.equal(isSecretLikeText('用户喜欢喝茶'), false);
});

test('R3 P0: drain 在途清痕——清前捕获不入账不 ack 不落盘', async () => {
  let resolveDrain;
  let acked = false;
  const kv = memKv();
  const native = {
    drainCaptures: () => new Promise((resolve) => {
      resolveDrain = () => resolve({
        captures: [{ nativeId: 'cap-clear', text: '清前分享文本', source: 'share' }],
        notifications: [],
      });
    }),
    ackCaptures: async () => { acked = true; },
  };
  const s = createSecretary({ kv, idGen, now: () => T0, native });
  await s.load();
  const draining = s.drainNative(T0);
  await s.resetAfterClear(); // drain 在途时清痕
  resolveDrain();
  const r = await draining;
  assert.equal(r.mode, 'discarded-after-clear');
  assert.equal(r.captures, 0);
  assert.equal(acked, false, '清后不 ack');
  assert.deepEqual(s.listCaptures(), [], '清前捕获未入账');
  await s.flush();
  assert.equal(kv.map.has(STORE_KEY), false, '清后 flush 不写回秘书键');
});

test('R5 P1 语音/TTS 私密闸：私密开/未知拒绝明说，确认才放行，离线偏好下传', async () => {
  let nativeCalls = [];
  const native = {
    recognizeSpeech: async (opts) => { nativeCalls.push(['rec', opts]);
      return { text: '记一下' }; },
    speak: async (opts) => { nativeCalls.push(['speak', opts]);
      return { engine: 'android-tts' }; },
  };
  const priv = mk({ native, privateGate: () => ({ state: 'on', reason: '私密模式已开启' }) });
  await priv.load();
  await assert.rejects(() => priv.recognizeOnce(),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE && /私密模式开着/.test(e.message));
  await assert.rejects(() => priv.speak('你好'),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE && /私密模式开着/.test(e.message));
  assert.equal(nativeCalls.length, 0, '私密态根本不调系统语音服务');
  // R6 E2 旁路收口：旧布尔 true 不再放行（可被默认值长期自动传）
  await assert.rejects(() => priv.recognizeOnce({ confirmOnlineSpeech: true }),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE && /私密模式开着/.test(e.message));
  await assert.rejects(() => priv.speak('你好', { confirmOnlineSpeech: true }),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  // 过期证据（超窗口）与远期预铸证据同样不放行
  const win = SECRETARY_LIMITS.speechConfirmWindowMs;
  await assert.rejects(
    () => priv.recognizeOnce({ confirmOnlineSpeech: { confirmedAt: T0 - win - 1 } }),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  await assert.rejects(
    () => priv.recognizeOnce({ confirmOnlineSpeech: { confirmedAt: T0 + 60_000 } }),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  await assert.rejects(
    () => priv.recognizeOnce({ confirmOnlineSpeech: { confirmedAt: 'now' } }),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  assert.equal(nativeCalls.length, 0, '无效证据一律不调系统语音服务');
  // 当场确认证据（窗口内时间戳）放行 + preferOffline 下传原生
  const evidence = { confirmedAt: T0 };
  const r = await priv.recognizeOnce({ confirmOnlineSpeech: evidence });
  assert.equal(r.text, '记一下');
  assert.equal(nativeCalls[0][1].preferOffline, true);
  assert.match(r.note, /优先离线/);
  // 一次性：同一证据对象重放作废，再用须用户重新当场确认
  await assert.rejects(() => priv.recognizeOnce({ confirmOnlineSpeech: evidence }),
    (e) => e.code === SECRETARY_ERR.SPEECH_UNAVAILABLE);
  assert.equal(nativeCalls.length, 1, '重放证据不二次调原生');

  const unknown = mk({ native,
    privateGate: () => ({ state: 'unknown', reason: '配置未水合' }) });
  await unknown.load();
  await assert.rejects(() => unknown.recognizeOnce(),
    (e) => /无法确证/.test(e.message) && /fail-closed/.test(e.message));
  await assert.rejects(() => unknown.speak('你好'), /无法确证/);

  const off = mk({ native, privateGate: () => ({ state: 'off' }) });
  await off.load();
  assert.equal((await off.speak('好的')).engine, 'android-tts');

  // 私密关时不消费确认证据：关→开后同一证据仍可用一次
  let gateState = 'off';
  const flip = mk({ native, privateGate: () => ({ state: gateState }) });
  await flip.load();
  const ev = { confirmedAt: T0 };
  await flip.speak('好的', { confirmOnlineSpeech: ev });
  gateState = 'on';
  assert.equal((await flip.recognizeOnce({ confirmOnlineSpeech: ev })).text, '记一下',
    'off 态未消费证据');
});

test('R6 E2 守卫：无生产调用方自动传 confirmOnlineSpeech（全仓 grep 断言）', () => {
  // 契约：确认证据只能由 UI 在用户当场确认 handler 里现铸；当前生产
  // 代码零传参（props.js recognizeOnce() 无参）。谁将来接确认 UI，
  // 必须先改这条守卫并说明手势来源——不许悄悄加自动传参绕过私密闸。
  const srcDir = join(ROOT, 'src');
  const offenders = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.js')
        && full !== join(srcDir, 'modules', 'secretary.js')
        && readFileSync(full, 'utf8').includes('confirmOnlineSpeech')) {
        offenders.push(full.slice(ROOT.length + 1));
      }
    }
  };
  walk(srcDir);
  assert.deepEqual(offenders, [], '生产代码不得传 confirmOnlineSpeech');
});
