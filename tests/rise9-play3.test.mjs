// 冲 9.0 第三波 H 线可玩性：后宫非当前 bot 久未聊主动、记忆钩子
// 质量/时效/轮换、专属档区别、触发抖动、tts-manual 卡面明说、
// 深链/角标 JS 层（deliver personaId + 未读账 + 读后清）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createLineGen, pickRecentHook, isQualityHookText, createHookLedger,
  HOOK_MAX_AGE_MS,
} from '../src/modules/line-gen.js';
import {
  createProactive, idleAfterForIntimacy, haremIdleAfterMs, jitterMsFor,
} from '../src/modules/proactive.js';
import {
  silenceAfterForIntimacy, proactiveSpeakGate, speakGateMessage,
} from '../src/modules/greeting.js';

const memStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};
const at = (h, min = 0, day = 23) => new Date(2026, 11, day, h, min).getTime();
const H = 3600e3;

// ---------------------------------------------------------------- 钩子质量
test('钩子质量过滤：短嗯/纯指令/链接/敏感不作钩子，真实话题与记住的事可以', () => {
  for (const bad of ['嗯', '嗯嗯', '好的', '知道了', '哈哈哈', '帮我查一下天气',
    '打开设置', '提醒我明天开会', '记住我喜欢吃辣', '看看 https://x.com 这个',
    '我的密码是 abc12345', '123456']) {
    assert.equal(isQualityHookText(bad), false, bad);
  }
  assert.equal(isQualityHookText('明天要去医院复查，有点紧张'), true);
  assert.equal(isQualityHookText('今天工作好累啊'), true);
  assert.equal(isQualityHookText('帮我分析一下要不要换工作，我纠结很久了'), true,
    '长句带真实处境是指令外壳的话题');
  assert.equal(isQualityHookText('喜欢吃辣'), false, '话题门槛更高');
  assert.equal(isQualityHookText('喜欢吃辣', { kind: 'memory' }), true, '记住的事放宽');
});

test('钩子时效窗 72h：过期话题不带，无时刻话题不带，记忆长期可带', () => {
  const now = at(14);
  const stale = [{ role: 'user', text: '上周去爬山累坏了想休息', at: now - HOOK_MAX_AGE_MS - H }];
  assert.equal(pickRecentHook({ thread: stale, memories: [], now }), null);
  const noAt = [{ role: 'user', text: '明天要去医院复查有点紧张' }];
  assert.equal(pickRecentHook({ thread: noAt, memories: [], now }), null);
  const fresh = [{ role: 'user', text: '明天要去医院复查有点紧张', at: now - 71 * H }];
  assert.equal(pickRecentHook({ thread: fresh, memories: [], now }).kind, 'topic');
  const mem = pickRecentHook({ thread: stale, memories: [{ text: '喜欢吃辣' }], now });
  assert.equal(mem.kind, 'memory');
  assert.match(mem.text, /喜欢吃辣/);
});

test('钩子轮换：话题/记忆交替不永久遮蔽，同一钩子不连带两次，私密不带', () => {
  const now = at(14);
  const thread = [{ role: 'user', text: '明天要去医院复查有点紧张', at: now - H }];
  const memories = [{ text: '喜欢吃辣' }];
  const h1 = pickRecentHook({ thread, memories, now });
  assert.equal(h1.kind, 'topic');
  const h2 = pickRecentHook({ thread, memories, now, lastKey: h1.key, lastKind: h1.kind });
  assert.equal(h2.kind, 'memory', '上次话题这次记忆');
  const h3 = pickRecentHook({ thread, memories, now, lastKey: h2.key, lastKind: h2.kind });
  assert.equal(h3.kind, 'topic', '记忆不永久遮蔽话题');
  // 只剩上次那条：宁可不带，不连带两次
  assert.equal(pickRecentHook({ thread, memories: [], now, lastKey: h1.key, lastKind: 'topic' }), null);
  // 同类多条时换下一条
  const thread2 = [
    { role: 'user', text: '周末想去爬山放松一下', at: now - 2 * H },
    { role: 'user', text: '明天要去医院复查有点紧张', at: now - H },
  ];
  const h4 = pickRecentHook({ thread: thread2, memories: [], now, lastKey: h1.key, lastKind: 'topic' });
  assert.match(h4.text, /爬山/);
  assert.equal(pickRecentHook({ thread, memories, now, privateMode: true }), null);
});

test('钩子轮换账：generate 过闸才记、只存哈希，闸住不烧钩子', async () => {
  const storage = memStorage();
  const now = at(14);
  const hook = pickRecentHook({
    thread: [{ role: 'user', text: '明天要去医院复查有点紧张', at: now - H }],
    memories: [], now,
  });
  const blocked = createLineGen({ storage, canGenerate: () => ({ ok: false, reason: 'private' }),
    complete: async () => '想你了' });
  await blocked.generate({ personaId: 'xiaotao', scene: 'greeting', hook: hook.text, hookMeta: hook });
  assert.equal(blocked.lastHook('xiaotao').key, '', '私密闸住不记账');
  const lg = createLineGen({ storage, complete: async () => '复查别紧张，我陪你' });
  const r = await lg.generate({ personaId: 'xiaotao', scene: 'greeting', hook: hook.text, hookMeta: hook });
  assert.equal(r.source, 'model');
  assert.equal(lg.lastHook('xiaotao').key, hook.key);
  assert.ok(!storage.getItem('sa_hook_v1').includes('医院'), '账里不存钩子原文');
  const ledger = createHookLedger(storage);
  assert.equal(ledger.last('xiaotao').kind, 'topic');
  ledger.clearTraces();
  assert.equal(ledger.last('xiaotao').key, '');
});

// ---------------------------------------------------------------- 后宫主动
function careEngine(delivered = []) {
  const p = createProactive({
    storage: memStorage(),
    deliver: async (msg) => { delivered.push(msg); return 'native'; },
  });
  p.updateSettings({ enabled: true });
  return { p, delivered };
}

test('非当前 bot 久未聊主动：通知带 persona 深链、未读角标攒她、读后清', async () => {
  const { p, delivered } = careEngine();
  p.noteChat(at(9), 'xiaotao'); // 当前形象刚聊过
  p.noteChat(at(9, 0, 22), 'lanjie'); // 澜姐昨天聊过，冷落 >12h
  const d = await p.evaluate({
    now: at(14), persona: 'xiaotao', mode: 'companion', foreground: true,
    harem: [{ personaId: 'lanjie', mode: 'companion' }],
  });
  assert.equal(d.send, true);
  assert.equal(d.personaId, 'lanjie');
  assert.equal(d.harem, true);
  assert.equal(d.signal, 'idle');
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].personaId, 'lanjie', '深链目标是她不是当前形象');
  assert.deepEqual(p.unreadCounts(), { byBot: { lanjie: 1 }, total: 1 });
  p.clearUnread('lanjie'); // 点开直达她读后清
  assert.equal(p.unreadCounts().total, 0);
});

test('非当前 bot 克制：未满 12h 不发、从没聊过不发、可关、吃醋不强制', async () => {
  const { p, delivered } = careEngine();
  p.noteChat(at(9), 'xiaotao');
  p.noteChat(at(4), 'lanjie'); // 只冷落 10h
  const early = await p.evaluate({
    now: at(14), persona: 'xiaotao', foreground: true,
    harem: [{ personaId: 'lanjie' }, { personaId: 'qingchun' }],
  });
  assert.equal(early.send, false, '未满阈值/从没聊过都不凭空主动');
  assert.equal(delivered.length, 0);
  // 关掉后宫一路：冷落再久也不发
  p.noteChat(at(9, 0, 21), 'lanjie');
  p.updateSettings({ haremIdle: false });
  const off = await p.evaluate({
    now: at(14), persona: 'xiaotao', foreground: true,
    harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(off.send, false);
  assert.equal(p.settings().haremIdle, false);
});

test('全形象总账不超：上限/间隔/静默/暂停/私密对非当前 bot 同闸', async () => {
  // 每日上限：当前形象已发满 3 条，被冷落的她不再发
  const { p } = careEngine();
  p.updateSettings({ minGapMs: 0 });
  p.noteChat(at(9, 0, 22), 'lanjie');
  p.noteChat(at(9), 'xiaotao');
  for (let i = 0; i < 3; i++) {
    const r = await p.evaluate({
      now: at(10 + i), persona: 'xiaotao',
      taskEvent: { id: `t${i}`, title: `任务${i}`, status: 'done' },
    });
    assert.equal(r.send, true, `第 ${i + 1} 条`);
  }
  const capped = await p.evaluate({
    now: at(14), persona: 'xiaotao', foreground: true,
    harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(capped.send, false);
  assert.equal(p.ledger(at(14)).sentToday, 3, '总账不超上限');

  // 静默/暂停/私密
  const { p: p2, delivered: d2 } = careEngine();
  p2.noteChat(at(9), 'xiaotao');
  p2.noteChat(at(9, 0, 22), 'lanjie');
  const quiet = await p2.evaluate({
    now: at(23, 30), persona: 'xiaotao', harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(quiet.send, false);
  assert.equal(quiet.reason, 'quiet-hours');
  const priv = await p2.evaluate({
    now: at(14), persona: 'xiaotao', privateMode: true,
    harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(priv.reason, 'private');
  p2.pauseToday(at(14));
  const paused = await p2.evaluate({
    now: at(14), persona: 'xiaotao', harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(paused.reason, 'paused-today');
  assert.equal(d2.length, 0);
});

test('非当前 bot 预约：nextWake 选被冷落的她、深链 persona、抖动确定性', () => {
  const { p } = careEngine();
  p.noteChat(at(13), 'xiaotao'); // 当前刚聊，idle 预约在今晚之后
  p.noteChat(at(9, 0, 22), 'lanjie'); // 已逾期
  const wake = p.nextWake({
    now: at(14), persona: 'xiaotao', mode: 'companion',
    harem: [{ personaId: 'lanjie', mode: 'companion' }],
  });
  assert.equal(wake.personaId, 'lanjie');
  assert.equal(wake.harem, true);
  assert.ok(wake.fireAt >= at(14, 15) && wake.fireAt < at(14, 35),
    `逾期 15 分钟起抖动不立刻砸脸 fireAt=${new Date(wake.fireAt)}`);
  const again = p.nextWake({
    now: at(14), persona: 'xiaotao', harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(again.fireAt, wake.fireAt, '同日重复预约时刻不漂移');
  p.noteScheduledWake(wake, 'xiaotao'); // 装配层传当前也以 wake 的她为准
  assert.equal(p.peekFiredWake(wake.fireAt).personaId, 'lanjie');
  const fired = p.ackFiredWake(null, wake.fireAt);
  assert.equal(fired.personaId, 'lanjie');
  assert.equal(p.unreadCounts().byBot.lanjie, 1, '预约触发未读攒她');
});

test('触发抖动：范围有界、同 key 确定、不同 bot 不撞同一时刻表', () => {
  for (const key of ['xiaotao:idle:2026-12-23', 'lanjie:idle:2026-12-23']) {
    const j = jitterMsFor(key);
    assert.ok(j >= 0 && j < 20 * 60e3);
    assert.equal(jitterMsFor(key), j);
  }
  assert.notEqual(
    jitterMsFor('xiaotao:idle:2026-12-23'),
    jitterMsFor('lanjie:idle:2026-12-23'));
});

// ---------------------------------------------------------------- 专属档区别
test('亲密度专属档与心动档拉开：沉默/久未聊阈值与语气各一档', async () => {
  assert.equal(silenceAfterForIntimacy(25 * 60e3, 2), 15 * 60e3);
  assert.equal(silenceAfterForIntimacy(25 * 60e3, 3), 10 * 60e3);
  assert.equal(idleAfterForIntimacy(8 * H, 2), 5 * H);
  assert.equal(idleAfterForIntimacy(8 * H, 3), 4 * H);
  assert.equal(haremIdleAfterMs(8 * H, 3), 12 * H, '非当前形象再亲也至少 12h 克制');
  const prompts = [];
  const lg = createLineGen({
    storage: memStorage(),
    complete: async (msgs) => { prompts.push(msgs[0].content); return '想你了'; },
  });
  await lg.generate({ personaId: 'xiaotao', scene: 'greeting', intimacyLevel: 2 });
  await lg.generate({ personaId: 'xiaotao', scene: 'greeting', intimacyLevel: 3 });
  assert.match(prompts[0], /很亲近/);
  assert.doesNotMatch(prompts[0], /专属关系/);
  assert.match(prompts[1], /专属关系/);
});

// ---------------------------------------------------------------- 出声明说
test('tts-manual 时主动出声卡面明说为何不出声', () => {
  const gate = proactiveSpeakGate({
    speakEnabled: true, ttsMode: 'manual', inQuiet: false,
    privateMode: false, foreground: true,
  });
  assert.equal(gate.speak, false);
  assert.equal(gate.reason, 'tts-manual');
  assert.match(speakGateMessage(gate), /手动档.*只出文字/);
  assert.equal(speakGateMessage({ reason: 'speak-off' }), '', '没开出声不打扰');
  assert.equal(speakGateMessage({ reason: 'ok' }), '');
});
