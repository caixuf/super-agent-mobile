// 主动性冲 9.0 A 线（2026-12-23）：频率账透明+暂停今天 /
// 主动话落聊天流 / 通知唯一 id 不覆盖 / 主动出声闸 /
// 原生预约触发后回 App 落流。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGreeting, formatGreetingLedger, proactiveSpeakGate,
} from '../src/modules/greeting.js';
import { createProactive, formatProactiveLedger } from '../src/modules/proactive.js';
import {
  appendProactiveMessage, loadThread,
} from '../src/modules/chat-threads.js';

const memStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};
const at = (h, min = 0, day = 23) => new Date(2026, 11, day, h, min).getTime();

// ---------------------------------------------------------------- 1 频率账
test('greeting 账本：次数/上限/最早下次/静默一行人话', () => {
  const g = createGreeting({ storage: memStorage() });
  const d = g.evaluate({
    now: at(14), trigger: 'silence', lastChatAt: at(13, 30),
    persona: 'xiaotao', mode: 'companion',
  });
  assert.equal(d.greet, true);
  const led = g.ledger('xiaotao', at(14, 10));
  assert.equal(led.countToday, 1);
  assert.equal(led.dailyCap, 6);
  assert.equal(led.remaining, 5);
  assert.equal(led.nextEarliestAt, at(14, 45)); // 触发间隔 45 分钟
  assert.equal(led.quietStart, 23);
  assert.equal(led.quietEnd, 7);
  const line = formatGreetingLedger(led, at(14, 10));
  assert.match(line, /今天她主动找过你 1 次/);
  assert.doesNotMatch(line, /1\/6/, '内部账不上屏');
  assert.match(line, /最早 今天 14:45 后再开口/);
  assert.match(line, /深夜 23:00–07:00 不打扰/);
  // 别的 bot 账独立，不串
  assert.equal(g.ledger('lanjie', at(14, 10)).countToday, 0);
});

test('greeting 账本：静默中下次最早=静默结束；关着明说', () => {
  const g = createGreeting({ storage: memStorage() });
  const led = g.ledger('xiaotao', at(23, 30));
  assert.equal(led.inQuiet, true);
  assert.equal(led.nextEarliestAt, at(7, 0, 24));
  g.updateSettings({ enabled: false });
  const off = g.ledger('xiaotao', at(14));
  assert.equal(off.nextEarliestAt, null);
  assert.match(formatGreetingLedger(off, at(14)), /关着/);
});

test('暂停今天：进 App 问候与触发都停，恢复/跨日自动恢复', () => {
  const g = createGreeting({ storage: memStorage() });
  g.pauseToday(at(10));
  assert.equal(g.isPausedToday(at(12)), true);
  const boot = g.evaluate({ now: at(12), trigger: 'boot', persona: 'xiaotao' });
  assert.equal(boot.greet, false);
  assert.equal(boot.reason, 'paused-today');
  const tick = g.evaluate({
    now: at(14), trigger: 'silence', lastChatAt: at(13), persona: 'xiaotao',
  });
  assert.equal(tick.reason, 'paused-today');
  assert.match(formatGreetingLedger(g.ledger('xiaotao', at(12)), at(12)), /今天已暂停/);
  // 跨日自动恢复（不用记得开回来）
  assert.equal(g.isPausedToday(at(9, 0, 24)), false);
  const nextDay = g.evaluate({ now: at(9, 0, 24), trigger: 'boot', persona: 'xiaotao' });
  assert.equal(nextDay.greet, true);
  // 手动恢复
  g.pauseToday(at(10, 0, 24));
  g.resumeToday();
  assert.equal(g.isPausedToday(at(11, 0, 24)), false);
});

test('proactive 账本+暂停：通知次数/上限/最早下次，暂停不发不预约', async () => {
  const sent = [];
  const p = createProactive({
    storage: memStorage(),
    deliver: async (n) => { sent.push(n); return 'native'; },
  });
  p.updateSettings({ enabled: true });
  p.noteChat(at(9));
  const r = await p.evaluate({ now: at(18), persona: 'xiaotao', mode: 'companion' });
  assert.equal(r.send, true);
  const led = p.ledger(at(18, 30));
  assert.equal(led.sentToday, 1);
  assert.equal(led.dailyCap, 3);
  assert.equal(led.nextEarliestAt, at(20)); // 最小间隔 2 小时
  assert.match(formatProactiveLedger(led, at(18, 30)), /主动通知今天发了 1 条/);
  assert.match(formatProactiveLedger(led, at(18, 30)), /最早 今天 20:00 后再发/);

  p.pauseToday(at(19));
  const blocked = await p.evaluate({
    now: at(21), persona: 'xiaotao',
    reminders: [{ id: 'r9', title: '开会', at: at(21, 10), status: 'scheduled' }],
  });
  assert.equal(blocked.send, false);
  assert.equal(blocked.reason, 'paused-today');
  assert.equal(p.nextWake({ now: at(19), persona: 'xiaotao' }), null);
  assert.equal(sent.length, 1);
  p.resumeToday();
  assert.equal(p.isPausedToday(at(19)), false);
});

// ---------------------------------------------------------------- 2 落聊天流
test('主动话落对应 bot 聊天流：持久化/去重/不串线/私密 fail-closed', () => {
  const storage = memStorage();
  const msg = { id: 'greet-xiaotao-1-silence', text: '人呢，想你了', at: at(14), kind: 'silence' };
  // 没显式放行（私密口径）一律不落
  assert.equal(appendProactiveMessage(storage, 'xiaotao', msg).added, false);
  assert.equal(appendProactiveMessage(storage, 'xiaotao', msg,
    { allowPersist: false }).reason, 'not-allowed');
  assert.equal(loadThread(storage, 'xiaotao').length, 0);

  const r = appendProactiveMessage(storage, 'xiaotao', msg, { allowPersist: true });
  assert.equal(r.added, true);
  assert.equal(r.message.role, 'assistant');
  assert.equal(r.message.proactive, true);
  assert.equal(r.message.footnote, '她主动找你的');
  // 重放同 id 不重复落
  assert.equal(appendProactiveMessage(storage, 'xiaotao', msg,
    { allowPersist: true }).reason, 'deduped');
  // 重启读回（新读存储）在记录里；别的 bot 线程没有，不串
  const thread = loadThread(storage, 'xiaotao');
  assert.equal(thread.length, 1);
  assert.equal(thread[0].text, '人呢，想你了');
  assert.equal(loadThread(storage, 'lanjie').length, 0);
});

test('greeting 决策带落流 id/persona/时刻，落流后可回复上下文在', () => {
  const storage = memStorage();
  const g = createGreeting({ storage: memStorage() });
  const d = g.evaluate({
    now: at(14), trigger: 'silence', lastChatAt: at(13, 30),
    persona: 'xiaotao', mode: 'companion',
  });
  assert.equal(d.greet, true);
  assert.equal(d.personaId, 'xiaotao');
  assert.equal(d.at, at(14));
  assert.match(d.id, /^greet-xiaotao-/);
  const r = appendProactiveMessage(storage, d.personaId,
    { id: d.id, text: d.body, at: d.at, kind: d.triggerKind },
    { allowPersist: true });
  assert.equal(r.added, true);
  assert.equal(loadThread(storage, 'xiaotao')[0].text, d.body);
});

test('原生预约触发后回 App 落流：未到点不取、只取一次、计入通知账', () => {
  const p = createProactive({ storage: memStorage() });
  p.updateSettings({ enabled: true });
  const wake = p.noteScheduledWake(
    { signal: 'idle', fireAt: at(18), title: '小桃', body: '好久没理我了' }, 'xiaotao');
  assert.match(wake.id, /^care-wake-xiaotao-idle-/);
  assert.equal(p.drainFiredWake(at(17)), null); // 未到点
  const fired = p.drainFiredWake(at(19));
  assert.equal(fired.body, '好久没理我了');
  assert.equal(fired.personaId, 'xiaotao');
  assert.equal(p.drainFiredWake(at(20)), null); // 只取一次不重复落
  assert.equal(p.ledger(at(19)).sentToday, 1);
  // 落进她的聊天流
  const storage = memStorage();
  const r = appendProactiveMessage(storage, fired.personaId,
    { id: fired.id, text: fired.body, at: fired.fireAt, kind: fired.signal },
    { allowPersist: true });
  assert.equal(r.added, true);
  assert.equal(loadThread(storage, 'xiaotao')[0].at, at(18));
});

test('暂停/私密丢弃待触发预约：不落流不计数', () => {
  const p = createProactive({ storage: memStorage() });
  p.noteScheduledWake({ signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  p.pauseToday(at(17));
  assert.equal(p.drainFiredWake(at(19)), null);
  p.resumeToday();
  p.noteScheduledWake({ signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  p.dropPendingWake(); // 私密开启口径
  assert.equal(p.drainFiredWake(at(19)), null);
  assert.equal(p.ledger(at(19)).sentToday, 0);
});

// ---------------------------------------------------------------- 3 通知不覆盖
test('多条主动通知 id 唯一：同信号多次不互相覆盖', async () => {
  const sent = [];
  const p = createProactive({
    storage: memStorage(),
    deliver: async (n) => { sent.push(n); return 'native'; },
  });
  p.updateSettings({ enabled: true, minGapMs: 0, dailyCap: 10 });
  const r1 = await p.evaluate({
    now: at(14), persona: 'xiaotao',
    reminders: [{ id: 'r1', title: '交周报', at: at(14, 10), status: 'scheduled' }],
  });
  const r2 = await p.evaluate({
    now: at(15), persona: 'xiaotao',
    reminders: [{ id: 'r2', title: '开会', at: at(15, 10), status: 'scheduled' }],
  });
  assert.equal(r1.send, true);
  assert.equal(r2.send, true);
  assert.equal(sent.length, 2);
  assert.ok(sent[0].id && sent[1].id);
  assert.notEqual(sent[0].id, sent[1].id);
  assert.notEqual(sent[0].id, 'reminder'); // 不再是 signal 单槽
  assert.equal(r1.id, sent[0].id);
  assert.equal(r1.personaId, 'xiaotao');
});

// ---------------------------------------------------------------- 4 出声闸
test('主动出声默认克制：开关/TTS手动/静默/私密/后台任一不过不念', () => {
  const g = createGreeting({ storage: memStorage() });
  assert.equal(g.settings().speak, false); // 默认关
  g.updateSettings({ speak: true });
  assert.equal(g.settings().speak, true);

  const base = {
    speakEnabled: true, ttsMode: 'auto', inQuiet: false,
    privateMode: false, foreground: true,
  };
  assert.deepEqual(proactiveSpeakGate(base), { speak: true, reason: 'ok' });
  assert.equal(proactiveSpeakGate({ ...base, speakEnabled: false }).reason, 'speak-off');
  assert.equal(proactiveSpeakGate({ ...base, speakEnabled: undefined }).reason, 'speak-off');
  assert.equal(proactiveSpeakGate({ ...base, ttsMode: 'manual' }).reason, 'tts-manual');
  assert.equal(proactiveSpeakGate({ ...base, ttsMode: null }).reason, 'tts-unknown');
  assert.equal(proactiveSpeakGate({ ...base, ttsMode: '垃圾值' }).speak, false);
  assert.equal(proactiveSpeakGate({ ...base, inQuiet: true }).reason, 'quiet-hours');
  assert.equal(proactiveSpeakGate({ ...base, privateMode: true }).reason, 'private');
  assert.equal(proactiveSpeakGate({ ...base, foreground: false }).reason, 'background');
});
