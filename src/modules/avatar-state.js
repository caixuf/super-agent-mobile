// avatar-state — 活形象状态推导单源（纯函数，可测）
//
// 输入是真信号，不编造：
//   busy      聊天/任务进行中（等模型首字）      -> thinking
//   speaking  流式输出中 / TTS 朗读中            -> speaking
//   event     近期事件态 { state, until }：
//             回复完成 happy / 被夸 shy / 吃醋 jealous /
//             亲密度涨 love；过期自动回落，不常驻假装
//   needYou   有待确认事项                       -> thinking（惦记着）
// 优先级：speaking > busy > 未过期 event > needYou > idle。
// idle 不是死图：avatar-stage 的 idle 微生活动画（呼吸/眨眼/
// 目光漂移/轻晃）常驻，状态只叠加情绪动作。
import { AVATAR_STATES } from '../components/avatar-stage.js';

const EVENT_STATES = Object.freeze(['happy', 'shy', 'jealous', 'love']);

export function deriveAvatarState(signals = {}, now = Date.now()) {
  const { busy, speaking, needYou, event } = signals || {};
  if (speaking) return 'speaking';
  if (busy) return 'thinking';
  if (event && EVENT_STATES.includes(event.state)
      && Number.isFinite(event.until) && event.until > now) {
    return event.state;
  }
  if (needYou) return 'thinking';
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

export { AVATAR_STATES, EVENT_STATES };
