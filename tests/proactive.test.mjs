import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProactive, normalizeSettings, inQuietHours, PROACTIVE_DEFAULTS,
} from '../src/modules/proactive.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
  };
}
// 2026-12-22 周二，本地时区构造
const at = (h, min = 0) => new Date(2026, 11, 22, h, min).getTime();
const H = 3600e3;

function engine({ deliver } = {}) {
  const sent = [];
  const p = createProactive({
    storage: memStorage(),
    deliver: deliver ?? (async (n) => { sent.push(n); return 'native'; }),
  });
  return { p, sent };
}

test('默认关：未开启一律不发', async () => {
  const { p, sent } = engine();
  p.noteChat(at(9));
  const r = await p.evaluate({ now: at(20), persona: 'xiaotao', mode: 'companion' });
  assert.equal(r.send, false);
  assert.equal(r.reason, 'disabled');
  assert.equal(sent.length, 0);
  assert.equal(PROACTIVE_DEFAULTS.enabled, false);
});

test('久未聊：超 8 小时发想念，同日去重', async () => {
  const { p, sent } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(9));
  const r1 = await p.evaluate({ now: at(18), persona: 'xiaotao', mode: 'companion' });
  assert.equal(r1.send, true);
  assert.equal(r1.signal, 'idle');
  assert.equal(sent.length, 1);
  assert.ok(r1.title.includes('小桃'));
  const r2 = await p.evaluate({ now: at(21), persona: 'xiaotao', mode: 'companion' });
  assert.equal(r2.send, false); // 同日去重 + 未响应退避阈值拉长，不再发
});

test('未久未聊不发想念（饭点时段情境另算）；助理档文案不调情', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true, signals: { 'time-context': false } });
  p.noteChat(at(9));
  assert.equal((await p.evaluate({ now: at(12) })).reason, 'no-signal');
  const r = await p.evaluate({ now: at(18), persona: 'xiaotao', mode: 'assistant' });
  assert.equal(r.send, true);
  assert.ok(!/想你|亲爱|宝贝/.test(r.body));
});

test('提醒到期优先于久未聊，文案带标题', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(9));
  const r = await p.evaluate({
    now: at(18), persona: 'xiaotao', mode: 'assistant',
    reminders: [{ id: 'r1', title: '交周报', at: at(18, 10), status: 'scheduled' }],
  });
  assert.equal(r.signal, 'reminder');
  assert.ok(r.body.includes('交周报'));
});

test('后台任务完成报信；未完成不发', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(17));
  assert.equal((await p.evaluate({
    now: at(17, 20), taskEvent: { id: 't1', title: 'CI 修复', status: 'running' },
  })).reason, 'no-signal');
  const r = await p.evaluate({
    now: at(18), persona: 'lanjie', mode: 'companion',
    taskEvent: { id: 't1', title: 'CI 修复', status: 'done' },
  });
  assert.equal(r.signal, 'task');
  assert.ok(r.body.includes('CI 修复'));
});

test('深夜静默：23 点后久未聊/任务完成一律拦', async () => {
  const { p, sent } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(10));
  const r = await p.evaluate({
    now: at(23, 30), taskEvent: { id: 't9', title: '夜任务', status: 'done' },
  });
  assert.equal(r.send, false);
  assert.equal(r.reason, 'quiet-hours');
  assert.equal(sent.length, 0);
  assert.equal(inQuietHours(23, null), true);
  assert.equal(inQuietHours(6, null), true);
  assert.equal(inQuietHours(7, null), false);
  assert.equal(inQuietHours(22, null), false);
});

test('深夜情境：22:30 催睡窗口、今晚聊过才发', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(22, 10));
  const r = await p.evaluate({ now: at(22, 40), persona: 'xiaotao', mode: 'companion' });
  assert.equal(r.send, true);
  assert.equal(r.signal, 'late-night');
  // 今晚没聊过（lastChat 很久前）→ 不催睡（久未聊信号另算，但 22:40 已超阈值会走 idle）
  const { p: p2 } = engine();
  p2.updateSettings({ enabled: true, signals: { idle: false } });
  p2.noteChat(at(9));
  assert.equal((await p2.evaluate({ now: at(22, 40) })).reason, 'no-signal');
});

test('频率闸：最小间隔 + 每日上限', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true, dailyCap: 2, minGapMs: 2 * H });
  p.noteChat(at(8));
  const task = (id) => ({ id, title: id, status: 'done' });
  assert.equal((await p.evaluate({ now: at(10), taskEvent: task('a') })).send, true);
  const gap = await p.evaluate({ now: at(11), taskEvent: task('b') });
  assert.equal(gap.reason, 'min-gap');
  assert.equal((await p.evaluate({ now: at(12, 30), taskEvent: task('b') })).send, true);
  const cap = await p.evaluate({ now: at(16), taskEvent: task('c') });
  assert.equal(cap.reason, 'daily-cap');
});

test('分信号开关：关 idle 只剩其它信号', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true, signals: { idle: false, 'time-context': false } });
  p.noteChat(at(9));
  assert.equal((await p.evaluate({ now: at(18) })).reason, 'no-signal');
  const r = await p.evaluate({
    now: at(18), reminders: [{ id: 'r2', title: '开会', at: at(18, 20), status: 'scheduled' }],
  });
  assert.equal(r.signal, 'reminder');
});

test('投递失败不记账，可重试；审计 log 可查', async () => {
  let fail = true;
  const { p } = engine({ deliver: async () => { if (fail) throw new Error('no'); return 'native'; } });
  p.updateSettings({ enabled: true });
  p.noteChat(at(9));
  assert.equal((await p.evaluate({ now: at(18) })).reason, 'deliver-failed');
  fail = false;
  assert.equal((await p.evaluate({ now: at(18) })).send, true);
  const log = p.state().log;
  assert.equal(log.length, 1);
  assert.equal(log[0].signal, 'idle');
});

test('设置归一与清痕', () => {
  assert.equal(normalizeSettings({ enabled: 'yes' }).enabled, false);
  assert.equal(normalizeSettings({ dailyCap: 99 }).dailyCap, 10);
  const { p } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(9));
  p.clearTraces();
  assert.equal(p.settings().enabled, false);
  assert.equal(p.state().lastChatAt, 0);
});

test('前台抑制：人在 App 里 idle/催睡不发，任务报信照发', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true });
  p.noteChat(at(9));
  assert.equal((await p.evaluate({ now: at(18), foreground: true })).reason, 'no-signal');
  const r = await p.evaluate({ now: at(18), foreground: true,
    taskEvent: { id: 'tf', title: '活', status: 'done' } });
  assert.equal(r.signal, 'task');
});

test('任务入队：被间隔闸拦下不丢，下轮合并报信', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true, minGapMs: 2 * H });
  p.noteChat(at(17));
  assert.equal((await p.evaluate({ now: at(18), taskEvent: { id: 'a', title: '甲', status: 'done' } })).send, true);
  assert.equal((await p.evaluate({ now: at(19), taskEvent: { id: 'b', title: '乙', status: 'done' } })).reason, 'min-gap');
  const r = await p.evaluate({ now: at(20, 30) });
  assert.equal(r.signal, 'task');
  assert.ok(r.body.includes('乙'));
  assert.equal(p.state().pendingTasks.length, 0);
});

test('闸门饥饿修复：reminder 已发去重不堵 idle', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true, minGapMs: 0 });
  p.noteChat(at(9));
  const rem = [{ id: 'r9', title: '会', at: at(18, 20), status: 'scheduled' }];
  assert.equal((await p.evaluate({ now: at(18), reminders: rem })).signal, 'reminder');
  assert.equal((await p.evaluate({ now: at(18, 5), reminders: rem })).signal, 'idle');
});

test('未响应退避 + nextWake 原生预约', async () => {
  const { p } = engine();
  p.updateSettings({ enabled: true, minGapMs: 0 });
  p.noteChat(at(9));
  const wake = p.nextWake({ now: at(12), persona: 'xiaotao', mode: 'companion' });
  assert.equal(wake.signal, 'idle');
  // 触发时刻带确定性小抖动（防背作息表）：17:00 起 20 分钟内
  assert.ok(wake.fireAt >= at(17) && wake.fireAt < at(17, 20), `fireAt=${wake.fireAt}`);
  assert.ok(wake.body.length > 0);
  await p.evaluate({ now: at(18) }); // 发想念，没回
  assert.equal(p.state().idleStreak, 1);
  p.noteChat(at(19));
  assert.equal(p.state().idleStreak, 0);
});
