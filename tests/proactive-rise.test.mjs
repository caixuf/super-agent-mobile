// 主动性拉满回归（2026-12-23）：沉默主动开场 / 情绪高点 /
// 时段情境 / 久未聊追问，频率闸+静默时段+设置可关，
// 文案走大模型、模板仅明说兜底（source/chips）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  timeContext, nextTimeContextWindow, emotionPeak, silenceContext, inQuietHours,
} from '../src/modules/context-signals.js';
import { createGreeting, normalizeGreetingSettings } from '../src/modules/greeting.js';
import { createProactive } from '../src/modules/proactive.js';

const memStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};
const at = (h, min = 0) => new Date(2026, 11, 23, h, min).getTime();
const JOY = { pleasure: 0.6, arousal: 0.2, affinity: 10, mood: 'happy', moodLabel: '开心' };
const CALM = { pleasure: 0.15, arousal: 0.1, affinity: 0, mood: 'calm', moodLabel: '平静' };

// ---------------------------------------------------------------- 情境判定
test('timeContext：饭点/下班/深夜窗口与可触发标记', () => {
  assert.equal(timeContext(at(11, 45)).kind, 'lunch');
  assert.equal(timeContext(at(11, 45)).isMeal, true);
  assert.equal(timeContext(at(18, 0)).kind, 'evening-commute');
  assert.equal(timeContext(at(19, 0)).kind, 'dinner');
  assert.equal(timeContext(at(14)).triggerable, false);
  assert.equal(timeContext(at(2)).kind, 'deep-night');
  assert.equal(timeContext(at(22, 45)).kind, 'late-night');
  const win = nextTimeContextWindow(at(10, 30));
  assert.equal(win.kind, 'lunch');
  assert.equal(win.fireAt, at(11, 30));
  assert.equal(nextTimeContextWindow(at(21)).kind, 'morning'); // 次日早上，不抢催睡槽
});

test('emotionPeak：高点阈值与 moodOf 同口径，平常心情不触发', () => {
  assert.equal(emotionPeak(JOY).kind, 'joy');
  assert.equal(emotionPeak({ pleasure: -0.4, arousal: 0.2 }).kind, 'low');
  assert.equal(emotionPeak({ pleasure: 0.1, arousal: 0.7 }).kind, 'tense');
  assert.equal(emotionPeak({ pleasure: 0.35, affinity: 80 }).kind, 'warmth');
  assert.equal(emotionPeak({ pleasure: 0.35, affinity: 10 }), null); // 心情不错≠高点
  assert.equal(emotionPeak(CALM), null);
  assert.equal(emotionPeak('开心').kind, 'joy');
  assert.equal(emotionPeak('心情不错'), null);
  assert.equal(emotionPeak(null), null);
  assert.ok(!/\d/.test(emotionPeak(JOY).fact), '事实不带 PAD 数值');
});

test('silenceContext/inQuietHours：未知不编造、跨夜静默', () => {
  assert.equal(silenceContext({ now: at(14), lastChatAt: 0 }).level, 'none');
  assert.equal(silenceContext({ now: at(14), lastChatAt: at(13, 50) }).level, 'brief');
  assert.equal(silenceContext({ now: at(14), lastChatAt: at(13, 30) }).level, 'silence');
  assert.equal(silenceContext({ now: at(18), lastChatAt: at(13) }).level, 'long');
  assert.equal(inQuietHours(23, null), true);
  assert.equal(inQuietHours(6, null), true);
  assert.equal(inQuietHours(7, null), false);
  assert.equal(inQuietHours(22, { quietStart: 22, quietEnd: 22 }), false); // 起止相同=不静默
});

// ---------------------------------------------------------------- greeting 三触发
test('沉默开场：25 分钟没说话她先开口，同段只喊一次，新一段再喊', () => {
  const g = createGreeting({ storage: memStorage() });
  const brief = g.evaluate({ now: at(14), trigger: 'silence', lastChatAt: at(13, 50) });
  assert.equal(brief.greet, false);
  assert.equal(brief.reason, 'no-signal');
  const d = g.evaluate({
    now: at(14), trigger: 'silence', lastChatAt: at(13, 30),
    persona: 'xiaotao', mode: 'companion',
  });
  assert.equal(d.greet, true);
  assert.equal(d.reason, 'silence');
  assert.match(d.body, /想你了/);
  assert.equal(d.source, 'fallback'); // 同步路径=离线兜底明说
  assert.ok(d.chips.includes('离线文案'));
  assert.ok(d.chips.includes('她先开口'));
  // 同一段沉默（lastChatAt 没变）不再喊
  const again = g.evaluate({ now: at(15), trigger: 'silence', lastChatAt: at(13, 30) });
  assert.equal(again.reason, 'deduped');
  // 聊过之后的新一段沉默可以再喊
  const next = g.evaluate({
    now: at(15, 40), trigger: 'silence', lastChatAt: at(15, 10), mode: 'companion',
  });
  assert.equal(next.greet, true);
});

test('情绪高点主动发：开心触发、同日同类去重、设置可关', () => {
  const g = createGreeting({ storage: memStorage() });
  assert.equal(g.evaluate({ now: at(15), trigger: 'emotion', emotion: CALM }).reason, 'no-signal');
  const d = g.evaluate({ now: at(15), trigger: 'emotion', emotion: JOY, mode: 'companion' });
  assert.equal(d.greet, true);
  assert.equal(d.reason, 'emotion-peak');
  assert.match(d.body, /心情特别好/);
  assert.ok(d.chips.some((c) => c.includes('心情很好')));
  assert.equal(g.evaluate({ now: at(16), trigger: 'emotion', emotion: JOY }).reason, 'deduped');

  const g2 = createGreeting({ storage: memStorage() });
  g2.updateSettings({ emotion: false });
  assert.equal(g2.evaluate({ now: at(15), trigger: 'emotion', emotion: JOY }).reason,
    'trigger-disabled');
});

test('时段情境：饭点主动关心、同日同窗口去重、非窗口不发', () => {
  const g = createGreeting({ storage: memStorage() });
  const d = g.evaluate({ now: at(11, 45), trigger: 'time-context', mode: 'assistant' });
  assert.equal(d.greet, true);
  assert.equal(d.reason, 'time-context');
  assert.match(d.body, /吃了吗/);
  assert.ok(d.chips.includes('午饭点'));
  assert.equal(g.evaluate({ now: at(12, 30), trigger: 'time-context' }).reason, 'deduped');
  assert.equal(g.evaluate({ now: at(14), trigger: 'time-context' }).reason, 'no-signal');
  const g2 = createGreeting({ storage: memStorage() });
  g2.updateSettings({ timeContext: false });
  assert.equal(g2.evaluate({ now: at(11, 45), trigger: 'time-context' }).reason,
    'trigger-disabled');
});

test('tick 自动选路：情绪 > 时段 > 沉默；无信号不打扰', () => {
  const g1 = createGreeting({ storage: memStorage() });
  const d1 = g1.evaluate({
    now: at(11, 45), trigger: 'tick', emotion: JOY, lastChatAt: at(11),
  });
  assert.equal(d1.triggerKind, 'emotion');
  const g2 = createGreeting({ storage: memStorage() });
  const d2 = g2.evaluate({ now: at(11, 45), trigger: 'tick', emotion: CALM, lastChatAt: at(11, 20) });
  assert.equal(d2.triggerKind, 'time-context');
  const g2b = createGreeting({ storage: memStorage() });
  assert.equal(g2b.evaluate({ now: at(11, 45), trigger: 'tick', emotion: JOY, lastChatAt: at(11, 44) }).reason, 'no-signal', '热聊中不插卡');
  const g3 = createGreeting({ storage: memStorage() });
  const d3 = g3.evaluate({ now: at(14), trigger: 'tick', emotion: CALM, lastChatAt: at(13, 30) });
  assert.equal(d3.triggerKind, 'silence');
  const g4 = createGreeting({ storage: memStorage() });
  assert.equal(g4.evaluate({
    now: at(14), trigger: 'tick', emotion: CALM, lastChatAt: at(13, 55),
  }).reason, 'no-signal');
});

test('静默时段拦主动触发，进 App 问候不拦（深夜回来她催睡）', () => {
  const g = createGreeting({ storage: memStorage() });
  const d = g.evaluate({ now: at(23, 30), trigger: 'silence', lastChatAt: at(23) });
  assert.equal(d.greet, false);
  assert.equal(d.reason, 'quiet-hours');
  assert.equal(g.evaluate({
    now: at(6, 30), trigger: 'tick', emotion: JOY, lastChatAt: at(6),
  }).reason, 'quiet-hours');
  const boot = g.evaluate({ now: at(23, 30), trigger: 'boot', persona: 'xiaotao' });
  assert.equal(boot.greet, true);
});

test('频率闸：触发间隔 45 分钟 + 每日上限 + 总开关', () => {
  const g = createGreeting({ storage: memStorage() });
  assert.equal(g.evaluate({
    now: at(14), trigger: 'silence', lastChatAt: at(13, 30),
  }).greet, true);
  assert.equal(g.evaluate({ now: at(14, 20), trigger: 'emotion', emotion: JOY }).reason,
    'min-gap');
  assert.equal(g.evaluate({ now: at(14, 50), trigger: 'emotion', emotion: JOY }).greet, true);

  const g2 = createGreeting({ storage: memStorage() });
  g2.updateSettings({ dailyCap: 1 });
  assert.equal(g2.evaluate({
    now: at(14), trigger: 'silence', lastChatAt: at(13, 30),
  }).greet, true);
  assert.equal(g2.evaluate({ now: at(16), trigger: 'emotion', emotion: JOY }).reason,
    'daily-cap');

  const g3 = createGreeting({ storage: memStorage() });
  g3.updateSettings({ enabled: false });
  assert.equal(g3.evaluate({
    now: at(14), trigger: 'tick', emotion: JOY, lastChatAt: at(13),
  }).reason, 'disabled');
  assert.deepEqual(
    (({ silence, emotion, timeContext: tc, quietStart, quietEnd }) =>
      ({ silence, emotion, tc, quietStart, quietEnd }))(normalizeGreetingSettings(null)),
    { silence: true, emotion: true, tc: true, quietStart: 23, quietEnd: 7 });
});

test('文案走大模型：沉默场景+事实+短句上限；失败回落明说', async () => {
  const calls = [];
  const g = createGreeting({
    storage: memStorage(),
    generateLine: async (a) => {
      calls.push(a);
      return { text: '人呢，我想你了，忙完陪我一下。', source: 'model' };
    },
  });
  const d = await g.evaluateAsync({
    now: at(14), trigger: 'silence', lastChatAt: at(13, 30),
    persona: 'xiaotao', mode: 'companion', emotion: CALM,
  });
  assert.equal(d.greet, true);
  assert.equal(d.source, 'model');
  assert.match(d.body, /我想你了/);
  assert.ok(!d.chips.includes('离线文案'));
  assert.equal(calls[0].scene, 'proactive-idle');
  assert.match(calls[0].facts, /30 分钟没跟你说话/);
  assert.equal(calls[0].maxChars, 60);

  const g2 = createGreeting({
    storage: memStorage(),
    generateLine: async (a) => ({ text: a.fallback, source: 'fallback', reason: 'no-model' }),
  });
  const d2 = await g2.evaluateAsync({
    now: at(15), trigger: 'emotion', emotion: JOY, mode: 'companion',
  });
  assert.equal(d2.source, 'fallback');
  assert.ok(d2.chips.includes('离线文案'));
});

// ---------------------------------------------------------------- proactive 两信号
function careEngine(opts = {}) {
  const sent = [];
  const p = createProactive({
    storage: memStorage(),
    deliver: async (n) => { sent.push(n); return 'native'; },
    ...opts,
  });
  p.updateSettings({ enabled: true });
  return { p, sent };
}

test('proactive 情绪高点发通知：刚聊完不发、前台抑制、同日去重', async () => {
  const { p, sent } = careEngine();
  p.noteChat(at(14));
  // 刚聊完 10 分钟：她已在聊天里表达，不发通知
  assert.equal((await p.evaluate({ now: at(14, 10), emotion: JOY })).reason, 'no-signal');
  const r = await p.evaluate({
    now: at(14, 20), emotion: JOY, persona: 'xiaotao', mode: 'companion',
  });
  assert.equal(r.send, true);
  assert.equal(r.signal, 'emotion');
  assert.match(r.body, /心情特别好/);
  assert.equal(sent.length, 1);
  // 同日同类情绪去重（间隔已过也不重发）
  assert.equal((await p.evaluate({ now: at(16, 30), emotion: JOY })).reason, 'deduped');
  // 前台抑制：人在 App 里走 greeting 卡片，不发系统通知
  const { p: p2 } = careEngine();
  p2.noteChat(at(14));
  assert.equal((await p2.evaluate({
    now: at(14, 20), emotion: JOY, foreground: true,
  })).reason, 'no-signal');
  // 分信号可关
  const { p: p3 } = careEngine();
  p3.updateSettings({ signals: { emotion: false } });
  p3.noteChat(at(14));
  assert.equal((await p3.evaluate({ now: at(14, 20), emotion: JOY })).reason, 'no-signal');
});

test('proactive 时段情境：饭点发通知、刚聊过不发、可关、静默拦情绪', async () => {
  const { p } = careEngine();
  p.noteChat(at(10));
  const r = await p.evaluate({ now: at(11, 45), persona: 'xiaotao', mode: 'assistant' });
  assert.equal(r.send, true);
  assert.equal(r.signal, 'time-context');
  assert.match(r.body, /吃了吗/);

  const { p: p2 } = careEngine();
  p2.noteChat(at(11, 30));
  assert.equal((await p2.evaluate({ now: at(11, 45) })).reason, 'no-signal');

  const { p: p3 } = careEngine();
  p3.updateSettings({ signals: { 'time-context': false } });
  p3.noteChat(at(10));
  assert.equal((await p3.evaluate({ now: at(11, 45) })).reason, 'no-signal');

  const { p: p4 } = careEngine();
  p4.noteChat(at(22));
  const quiet = await p4.evaluate({ now: at(23, 30), emotion: JOY });
  assert.equal(quiet.send, false);
  assert.equal(quiet.reason, 'quiet-hours');
});

test('proactive 情绪文案走大模型：场景+事实+短句；nextWake 时段兜底预约', async () => {
  const calls = [];
  const { p } = careEngine({
    generateLine: async (a) => {
      calls.push(a);
      return { text: '我现在心情特别好，想你了，快回来陪我。', source: 'model' };
    },
  });
  p.noteChat(at(14));
  const r = await p.evaluate({
    now: at(14, 20), emotion: JOY, persona: 'xiaotao', mode: 'companion',
  });
  assert.equal(r.source, 'model');
  assert.equal(calls[0].scene, 'proactive-emotion');
  assert.match(calls[0].facts, /心情特别好/);
  assert.equal(calls[0].maxChars, 60);
  assert.equal(p.state().log.at(-1).source, 'model');

  // 无 idle/催睡预约时，时段窗口作原生预约兜底
  const { p: p2 } = careEngine();
  p2.updateSettings({ signals: { idle: false, 'late-night': false } });
  p2.noteChat(at(10));
  const wake = p2.nextWake({ now: at(10, 30), persona: 'xiaotao', mode: 'assistant' });
  assert.equal(wake.signal, 'time-context');
  assert.ok(wake.fireAt >= at(11, 30) && wake.fireAt < at(11, 45), `fireAt=${wake.fireAt}`); // 窗口起 15 分钟内抖动
  assert.match(wake.body, /吃了吗/);
});
