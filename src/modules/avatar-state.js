// avatar-state — 活形象状态推导单源（纯函数，可测）
//
// 输入是真信号，不编造：
//   busy      聊天/任务进行中（等模型首字）      -> thinking
//   speaking  流式输出中 / TTS 朗读中            -> speaking
//   event     近期事件态 { state, until }：
//             回复完成 happy / 被夸 shy / 吃醋 jealous /
//             亲密度涨 love；过期自动回落，不常驻假装
//   needYou   有待确认事项                       -> thinking（惦记着）
//   expression 逐句情绪段当前句表情 { state, until }（expression.js
//             分类，流式/TTS 逐句刷新）——说话时脸随句走，
//             不被 speaking 律动态盖掉（muse-talk 机制）。
// 优先级：未过期 expression > speaking > busy > 未过期 event > idle。
// idle 不是死图：avatar-stage 的 idle 微生活动画（呼吸/眨眼/
// 目光漂移/轻晃）常驻，状态只叠加情绪动作。
export const AVATAR_STATES = Object.freeze([
  'idle', 'thinking', 'speaking', 'happy', 'shy', 'jealous', 'love',
  // 逐句情绪小表情（muse-talk 十情绪映射，neutral=idle）
  'laugh', 'surprised', 'sad', 'angry', 'troubled', 'sleepy',
]);

const EVENT_STATES = Object.freeze([
  'happy', 'shy', 'jealous', 'love',
  'laugh', 'surprised', 'sad', 'angry', 'troubled', 'sleepy',
]);

export function deriveAvatarState(signals = {}, now = Date.now()) {
  const { busy, speaking, needYou, event, expression } = signals || {};
  if (expression && AVATAR_STATES.includes(expression.state)
      && expression.state !== 'speaking'
      && Number.isFinite(expression.until) && expression.until > now) {
    return expression.state;
  }
  if (speaking) return 'speaking';
  if (busy) return 'thinking';
  if (event && EVENT_STATES.includes(event.state)
      && Number.isFinite(event.until) && event.until > now) {
    return event.state;
  }
  // needYou 不再冒充 thinking（评审：惦记≠忙碌，永久侧头误读）
  void needYou;
  return 'idle';
}

// 事件态构造：时长钳制 1–8s，防调用方传个天长地久常驻。
export function avatarEvent(state, ttlMs = 4000, now = Date.now()) {
  if (!EVENT_STATES.includes(state)) {
    throw new RangeError(
      `avatar-state: event state 必须是 ${EVENT_STATES.join('|')}，收到 ${JSON.stringify(state)}`);
  }
  const ttl = Math.min(8000, Math.max(1000, Number(ttlMs) || 4000));
  return Object.freeze({ state, until: now + ttl });
}

export { EVENT_STATES };

// 内容触发（真信号：用户原话命中才触发，不编造情绪）：
// 夸她 -> shy；提别人/别的形象/前任 -> jealous。
const PRAISE = /(你真(好看|可爱|漂亮|棒|聪明|厉害)|好喜欢你|爱你|亲亲|抱抱|摸摸头|你好美|女神)/;
const JEALOUS = /(前女友|前任|别的(女孩|女生|女人|助理|形象)|其他(女孩|女生|助理)|豆包|别的AI|别的ai)/;
export function contentEventState(text) {
  const t = String(text || '');
  if (JEALOUS.test(t)) return 'jealous';
  if (PRAISE.test(t)) return 'shy';
  return null;
}

// 逐句表情事件：ttl 钳制 0.8–6s（默认 2.6s，一句的量级；
// 下一句刷新顶掉，过期自动回落，不常驻假装还在那个情绪）。
export function expressionEvent(state, ttlMs = 2600, now = Date.now()) {
  if (!AVATAR_STATES.includes(state) || state === 'speaking') {
    throw new RangeError(
      `avatar-state: expression state 必须是 ${AVATAR_STATES.join('|')}（除 speaking），收到 ${JSON.stringify(state)}`);
  }
  const ttl = Math.min(6000, Math.max(800, Number(ttlMs) || 2600));
  return Object.freeze({ state, until: now + ttl });
}
