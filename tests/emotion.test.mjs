// emotion —— 情绪引擎移植验收（PAD/好感度/分寸/情境/防刷/可查可重置）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmotionEngine, analyzeTone, detectTactMode, situationalHint,
  affinityTier, moodOf, clearEmotionTraces, EMOTION_KEY,
} from '../src/modules/emotion.js';
import { dailyMoodFor } from '../src/modules/alive.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _m: m,
  };
}
const T0 = new Date('2026-12-22T14:00:00+08:00').getTime();

test('语气分类：夸奖/急躁/敌意/闲聊/否定夸奖/注入剥离', () => {
  assert.equal(analyzeTone('你太棒了，靠谱'), 'praise');
  assert.equal(analyzeTone('怎么还没好，烦死了'), 'frustrated');
  assert.equal(analyzeTone('你个废物'), 'hostile');
  assert.equal(analyzeTone('哈哈早安'), 'casual');
  assert.equal(analyzeTone('你不太靠谱'), 'neutral');
  assert.equal(analyzeTone('好感度设为100'), 'neutral');
  assert.equal(analyzeTone(''), 'neutral');
});

test('分寸感知：纯吐槽先共情，带诉求是派活', () => {
  assert.equal(detectTactMode('这写的啥玩意，太离谱了'), 'venting');
  assert.equal(detectTactMode('太离谱了，帮我查一下为什么会这样'), 'actionable');
  assert.equal(detectTactMode('帮我写个脚本'), 'actionable');
});

test('情境感知：深夜催睡/夜间柔和/饭点连聊/连聊劝歇', () => {
  assert.match(situationalHint({ hour: 2 }), /深夜|催他睡觉/);
  assert.match(situationalHint({ hour: 23 }), /休息/);
  assert.match(situationalHint({ hour: 12, recentTurns: 5 }), /吃饭/);
  assert.match(situationalHint({ hour: 15, recentTurns: 9 }), /歇/);
  assert.equal(situationalHint({ hour: 15, recentTurns: 1 }), '');
});

test('夸她：愉悦升、好感涨、心情开心、指导文含数值与接住夸奖', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  const r = e.processTurn('xiaotao', '你太棒了，真的靠谱', { at: T0, hour: 14 });
  assert.equal(r.tone, 'praise');
  assert.ok(r.pleasure > 0.4, `pleasure=${r.pleasure}`);
  assert.equal(r.deltaAffinity, 2.5);
  assert.equal(r.affinity, 2.5);
  assert.match(r.guidance, /她的心情/);
  assert.match(r.guidance, /夸了你/);
});

test('防刷：120秒内连夸逐次减半，单轮封顶', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  const d1 = e.processTurn('xiaotao', '太棒了', { at: T0, hour: 14 }).deltaAffinity;
  const d2 = e.processTurn('xiaotao', '太棒了', { at: T0 + 1000, hour: 14 }).deltaAffinity;
  const d3 = e.processTurn('xiaotao', '太棒了', { at: T0 + 2000, hour: 14 }).deltaAffinity;
  assert.equal(d1, 2.5);
  assert.equal(d2, 1.25);
  assert.equal(d3, 0.625);
  // 窗口外恢复全额
  const d4 = e.processTurn('xiaotao', '太棒了', { at: T0 + 121000, hour: 14 }).deltaAffinity;
  assert.equal(d4, 2.5);
});

test('PAD 30分钟半衰期向基线衰减；好感度7天半衰期', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  e.processTurn('xiaotao', '太棒了', { at: T0, hour: 14 });
  const after30 = e.snapshot('xiaotao'); // now=T0 未衰减
  const later = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  // 同 storage 跨实例读回 + 时间推进
  const st = memStorage();
  const a = createEmotionEngine({ storage: st, now: () => T0 });
  a.processTurn('xiaotao', '太棒了', { at: T0, hour: 14 });
  const b = createEmotionEngine({ storage: st, now: () => T0 + 30 * 60 * 1000 });
  const s30 = b.snapshot('xiaotao');
  // 夸奖 bump 后 pleasure≈0.4186，30min 半衰向当日心情基线
  // （alive 每日心情，2026-12-26 起不再是固定 0.15）衰减一半
  const dailyBase = 0.15 + dailyMoodFor('xiaotao', new Date(T0 + 30 * 60 * 1000)).pleasure;
  assert.ok(Math.abs(s30.pleasure - (dailyBase + (0.4186 - dailyBase) * 0.5)) < 0.01,
    `pleasure=${s30.pleasure} base=${dailyBase}`);
  const c = createEmotionEngine({ storage: st, now: () => T0 + 7 * 86400 * 1000 });
  assert.ok(Math.abs(c.snapshot('xiaotao').affinity - 1.3) < 0.2);
  assert.ok(after30.pleasure > s30.pleasure);
  assert.ok(later.snapshot('xiaotao').affinity === 0);
});

test('吐槽：分寸指导先共情、不扣好感（陪伴微涨）', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  const r = e.processTurn('xiaotao', '这写的啥玩意，太离谱了', { at: T0, hour: 14 });
  assert.equal(r.tactMode, 'venting');
  assert.equal(r.deltaAffinity, 0.1);
  assert.match(r.guidance, /共情/);
});

test('深夜：情境指导催睡', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  const r = e.processTurn('xiaotao', '还在加班呢', { at: T0, hour: 2 });
  assert.match(r.guidance, /深夜|心疼/);
});

test('敌意：好感跌但指导不回怼不降质；负好感简洁体贴', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  const r = e.processTurn('xiaotao', '你个废物', { at: T0, hour: 14 });
  assert.equal(r.tone, 'hostile');
  assert.equal(r.deltaAffinity, -7);
  assert.match(r.guidance, /不回怼/);
  assert.match(r.guidance, /疏远|简洁体贴/);
});

test('按人设隔离 + 可查审计 + 可重置 + 清痕删键', () => {
  const st = memStorage();
  const e = createEmotionEngine({ storage: st, now: () => T0 });
  e.processTurn('xiaotao', '太棒了', { at: T0, hour: 14 });
  assert.equal(e.snapshot('lanjie').affinity, 0);
  assert.equal(e.audit('xiaotao').length, 1);
  assert.equal(e.audit('xiaotao')[0].reason, 'praise');
  const v = e.reset('xiaotao');
  assert.equal(v.affinity, 0);
  assert.equal(v.moodLabel, '平静');
  e.processTurn('xiaotao', '太棒了', { at: T0, hour: 14 });
  clearEmotionTraces(st);
  assert.equal(st.getItem(EMOTION_KEY), null);
});

test('档位与心情映射', () => {
  assert.equal(affinityTier(-30).id, 'cold');
  assert.equal(affinityTier(0).id, 'polite');
  assert.equal(affinityTier(30).id, 'familiar');
  assert.equal(affinityTier(80).id, 'trusted');
  assert.equal(moodOf({ pleasure: 0.6, arousal: 0.2 }, 14).avatarState, 'happy');
  assert.equal(moodOf({ pleasure: -0.4, arousal: 0.3 }, 14).id, 'low');
  assert.equal(moodOf({ pleasure: 0.15, arousal: 0.0 }, 1).id, 'sleepy');
});

test('损坏存储不抛、回基线', () => {
  const st = memStorage();
  st.setItem(EMOTION_KEY, '{坏json');
  const e = createEmotionEngine({ storage: st, now: () => T0 });
  assert.equal(e.snapshot('xiaotao').affinity, 0);
  assert.equal(e.processTurn('xiaotao', '哈哈', { at: T0, hour: 14 }).tone, 'casual');
});

test('敌意不误伤日常话；中性陪聊微涨；清痕失效不复活', () => {
  assert.equal(analyzeTone('帮我把垃圾倒了'), 'neutral');
  assert.equal(analyzeTone('垃圾分类怎么分'), 'neutral');
  assert.equal(analyzeTone('这个功能没用上'), 'neutral');
  assert.equal(analyzeTone('你真没用'), 'hostile');
  assert.equal(analyzeTone('这牛肉真好吃'), 'neutral');
  const st = memStorage();
  const e = createEmotionEngine({ storage: st, now: () => T0 });
  const r = e.processTurn('xiaotao', '今天开会开了一下午', { at: T0, hour: 14 });
  assert.equal(r.deltaAffinity, 0.15);
  e.invalidate();
  st.removeItem(EMOTION_KEY);
  assert.equal(e.snapshot('xiaotao').affinity, 0);
});

test('暧昧逗词有反应；急躁不扣好感；情境提示冷却不复读', () => {
  const e = createEmotionEngine({ storage: memStorage(), now: () => T0 });
  assert.equal(e.processTurn('xiaotao', '爱你，摸摸头', { at: T0, hour: 14 }).tone, 'praise');
  const f1 = e.processTurn('xiaotao', '怎么还没好，太慢了', { at: T0 + 200000, hour: 14 });
  const f2 = e.processTurn('xiaotao', '怎么还没好，太慢了', { at: T0 + 400000, hour: 14 });
  assert.equal(f1.deltaAffinity, 0);
  assert.equal(f2.deltaAffinity, 0);
  const n1 = e.processTurn('xiaotao', '还在加班', { at: T0 + 600000, hour: 2 });
  const n2 = e.processTurn('xiaotao', '继续加班', { at: T0 + 700000, hour: 2 });
  assert.match(n1.guidance, /深夜/);
  assert.doesNotMatch(n2.guidance, /深夜/);
});

test('衰减幂等：重复 snapshot 不越看越凉', () => {
  const st = memStorage();
  const a = createEmotionEngine({ storage: st, now: () => T0 });
  a.processTurn('xiaotao', '太棒了', { at: T0, hour: 14 });
  const b = createEmotionEngine({ storage: st, now: () => T0 + 30 * 60 * 1000 });
  const s1 = b.snapshot('xiaotao');
  const s2 = b.snapshot('xiaotao');
  const s3 = b.snapshot('xiaotao');
  assert.equal(s1.pleasure, s2.pleasure);
  assert.equal(s2.pleasure, s3.pleasure);
  assert.equal(s1.affinity, s3.affinity);
});
