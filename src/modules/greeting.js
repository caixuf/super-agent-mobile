// greeting —— 进 App / 切回前台主动问候（2026-12-22 用户需求）
//
// 与 proactive（系统通知，默认关）分工：问候是 App 内卡片，默认开、
// 设置可关（形象页「主动惦记」组），不发通知、不读未授权数据——
// 日程/天气情境只在用户已逐项开启对应 proactive 信号时由装配层喂入。
// 频率闸防烦：同日每时段至多一次、两次问候间隔 ≥2 小时、每日 ≤4 次；
// 切后台几分钟回来不打扰（离开 <30 分钟且本时段已问候过直接跳过），
// 久未聊（≥4 小时没打开）或新的一天/新时段才主动开口。
// 文案人设口吻：时段问候走 persona greetingFor（双档），久未聊走
// miss 句池；情境句只拼一句最要紧的（日程 > 提醒 > 天气），
// 其余情境以小字 chips 呈现，不编造没读到的数据。
import { greetingFor, normalizeMode, periodForHour, pickLine, resolvePersona } from './persona.js';

export const GREETING_SETTINGS_KEY = 'sa_greeting_v1';
export const GREETING_STATE_KEY = 'sa_greeting_state_v1';
export const GREETING_DEFAULTS = Object.freeze({
  enabled: true, // App 内问候默认开（用户拍板主动问候，设置可关）
  minGapMs: 2 * 60 * 60 * 1000,
  dailyCap: 4,
  awayMs: 4 * 60 * 60 * 1000, // 离开这么久回来算久未聊
  briefAwayMs: 30 * 60 * 1000, // 短暂切后台不打扰
});

function adaptStorage(storage) {
  if (storage && typeof storage.getItem === 'function') {
    return {
      get: (k) => { try { return storage.getItem(k); } catch { return null; } },
      set: (k, v) => { try { storage.setItem(k, v); } catch { /* 存不下不抛 */ } },
      remove: (k) => { try { storage.removeItem(k); } catch { /* 同上 */ } },
    };
  }
  const mem = new Map();
  return {
    get: (k) => (mem.has(k) ? mem.get(k) : null),
    set: (k, v) => mem.set(k, v),
    remove: (k) => mem.delete(k),
  };
}

const dateKey = (now) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

export function normalizeGreetingSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return { enabled: s.enabled !== false };
}

/** 情境句 + chips：只用喂入的真数据，没读到的不编。 */
function composeContext({ now, context, reminders, emotionMood, idleMs }) {
  const chips = [];
  let sentence = '';
  const next = context?.calendar?.status === 'ok' ? context.calendar.next : null;
  if (next && Number.isFinite(next.minutesUntil) && next.minutesUntil <= 180) {
    const when = next.minutesUntil <= 5 ? '马上开始'
      : next.minutesUntil < 60 ? `还有 ${next.minutesUntil} 分钟`
        : `还有约 ${Math.round(next.minutesUntil / 60 * 10) / 10} 小时`;
    sentence = `「${next.title || '下一场日程'}」${when}${next.location ? `，在${next.location}` : ''}，别迟到。`;
    chips.push('日程');
  }
  const due = (reminders || [])
    .filter((r) => r && Number.isFinite(r.at) && r.at > now && r.at <= now + 2 * 3600e3)
    .sort((a, b) => a.at - b.at)[0];
  if (due) {
    if (!sentence) {
      const mins = Math.max(1, Math.round((due.at - now) / 60e3));
      sentence = `「${due.title || '有件事'}」${mins < 60 ? `还有 ${mins} 分钟` : '快到时间了'}，我帮你盯着。`;
    }
    chips.push('提醒');
  }
  const advice = context?.weather?.status === 'ok' ? context.weather.advice : '';
  if (advice) {
    if (!sentence) sentence = advice.endsWith('。') ? advice : `${advice}。`;
    chips.push('天气');
  }
  if (emotionMood && ['开心', '心情不错'].includes(emotionMood)) {
    chips.push(`她心情${emotionMood === '开心' ? '很好' : '不错'}`);
  }
  if (idleMs >= 8 * 3600e3) chips.push(`久未聊 ${Math.floor(idleMs / 3600e3)} 小时`);
  return { sentence, chips: chips.slice(0, 3) };
}

export function createGreeting({ storage, now = () => Date.now() } = {}) {
  const kv = adaptStorage(storage
    ?? (typeof localStorage !== 'undefined' ? localStorage : undefined));

  function loadSettings() {
    try { return normalizeGreetingSettings(JSON.parse(kv.get(GREETING_SETTINGS_KEY) || 'null')); }
    catch { return normalizeGreetingSettings(null); }
  }
  function loadState() {
    try {
      const s = JSON.parse(kv.get(GREETING_STATE_KEY) || 'null');
      if (s && typeof s === 'object') {
        return {
          lastGreetAt: Number.isFinite(s.lastGreetAt) ? s.lastGreetAt : 0,
          lastSeenAt: Number.isFinite(s.lastSeenAt) ? s.lastSeenAt : 0,
          greetDate: typeof s.greetDate === 'string' ? s.greetDate : '',
          greetPeriods: Array.isArray(s.greetPeriods) ? s.greetPeriods : [],
          countToday: Number.isFinite(s.countToday) ? s.countToday : 0,
          log: Array.isArray(s.log) ? s.log.slice(-20) : [],
        };
      }
    } catch { /* 脏数据回默认 */ }
    return { lastGreetAt: 0, lastSeenAt: 0, greetDate: '', greetPeriods: [], countToday: 0, log: [] };
  }
  const saveState = (s) => kv.set(GREETING_STATE_KEY, JSON.stringify(s));

  return {
    settings: loadSettings,
    updateSettings(patch) {
      const next = normalizeGreetingSettings({ ...loadSettings(), ...(patch || {}) });
      kv.set(GREETING_SETTINGS_KEY, JSON.stringify(next));
      return next;
    },
    state: loadState,
    /** 记录在场（切后台/关 App 前打点，算离开时长）。 */
    noteSeen(at = now()) {
      const s = loadState();
      s.lastSeenAt = Math.max(s.lastSeenAt, at);
      saveState(s);
    },
    /**
     * 进 App/回前台评估：input {persona, mode, context, reminders,
     * emotionMood, lastChatAt, trigger:'boot'|'foreground'}
     * 返回 {greet, reason, title?, body?, chips?, period?}；
     * greet 时已记账（频率闸），调用方只负责展示卡片。
     */
    evaluate(input = {}) {
      const at = Number.isFinite(input.now) ? input.now : now();
      const state = loadState();
      const awayMs = state.lastSeenAt ? at - state.lastSeenAt : Infinity;
      state.lastSeenAt = at;
      if (!loadSettings().enabled) { saveState(state); return { greet: false, reason: 'disabled' }; }
      const today = dateKey(at);
      if (state.greetDate !== today) {
        state.greetDate = today; state.greetPeriods = []; state.countToday = 0;
      }
      const period = periodForHour(new Date(at).getHours());
      const idleMs = Number.isFinite(input.lastChatAt) && input.lastChatAt > 0
        ? at - input.lastChatAt
        : (Number.isFinite(awayMs) ? awayMs : 0); // 首次打开不算久未聊
      const firstEver = !state.lastGreetAt;
      const newPeriod = !state.greetPeriods.includes(period);
      const longAway = awayMs >= GREETING_DEFAULTS.awayMs || idleMs >= GREETING_DEFAULTS.awayMs;
      // 防烦闸：短暂切后台不打扰；间隔/上限硬闸
      if (!firstEver && awayMs < GREETING_DEFAULTS.briefAwayMs && !newPeriod) {
        saveState(state); return { greet: false, reason: 'brief-away' };
      }
      if (state.lastGreetAt && at - state.lastGreetAt < GREETING_DEFAULTS.minGapMs) {
        saveState(state); return { greet: false, reason: 'min-gap' };
      }
      if (state.countToday >= GREETING_DEFAULTS.dailyCap) {
        saveState(state); return { greet: false, reason: 'daily-cap' };
      }
      if (!firstEver && !newPeriod && !longAway) {
        saveState(state); return { greet: false, reason: 'already-greeted' };
      }

      const p = resolvePersona(input.persona);
      const mode = normalizeMode(input.mode);
      const seed = new Date(at).getDate() * 10 + new Date(at).getHours();
      let body;
      if (idleMs >= 8 * 3600e3 && mode === 'companion') {
        body = pickLine(p, 'miss', seed) || greetingFor(p, new Date(at).getHours(), mode);
      } else {
        body = greetingFor(p, new Date(at).getHours(), mode);
        if (idleMs >= 8 * 3600e3) body = `好久不见。${body}`;
      }
      const { sentence, chips } = composeContext({
        now: at, context: input.context, reminders: input.reminders,
        emotionMood: input.emotionMood, idleMs,
      });
      if (sentence) body = `${body}${body.endsWith('。') || body.endsWith('！') ? '' : '。'}${sentence}`;

      state.lastGreetAt = at;
      state.greetPeriods = [...new Set([...state.greetPeriods, period])];
      state.countToday += 1;
      state.log = [...state.log, { at, period, trigger: input.trigger || 'boot', body }].slice(-20);
      saveState(state);
      return {
        greet: true,
        reason: firstEver ? 'first' : longAway ? 'long-away' : 'new-period',
        title: p.name, body, chips, period,
      };
    },
    clearTraces() {
      kv.remove(GREETING_SETTINGS_KEY);
      kv.remove(GREETING_STATE_KEY);
    },
  };
}
