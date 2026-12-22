// greeting —— 进 App / 切回前台主动问候（2026-12-22 用户需求）
//
// 与 proactive（系统通知，默认关）分工：问候是 App 内卡片，默认开、
// 设置可关（形象页「主动惦记」组），不发通知、不读未授权数据——
// 日程/天气情境只在用户已逐项开启对应 proactive 信号时由装配层喂入。
// 频率闸防烦：同日每时段至多一次、两次问候间隔 ≥2 小时、每日 ≤4 次；
// 切后台几分钟回来不打扰（离开 <30 分钟且本时段已问候过直接跳过），
// 久未聊（≥4 小时没打开）或新的一天/新时段才主动开口。
// bot 为中心（docs/bot-centered.md）：问候账（上次问候/时段/日上限/
// 日志）按 bot 分账——小桃早上问候过不挡澜姐开口；lastSeenAt 是
// App 在场打点（用户级）全局一份。旧版平铺状态迁移归默认 bot。
// 文案走 BYOK 大模型按人设+情绪+场景现生成（line-gen 注入
// generateLine，evaluateAsync）；persona 问候/miss 句池只作离线/
// 失败兜底，兜底在 decision.source 明说 + chips 标「离线文案」。
// 情境事实句（日程/提醒/天气）确定性拼接不经模型改写防改数，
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

export function createGreeting({ storage, now = () => Date.now(), generateLine = null } = {}) {
  const kv = adaptStorage(storage
    ?? (typeof localStorage !== 'undefined' ? localStorage : undefined));

  function loadSettings() {
    try { return normalizeGreetingSettings(JSON.parse(kv.get(GREETING_SETTINGS_KEY) || 'null')); }
    catch { return normalizeGreetingSettings(null); }
  }
  const emptyBot = () => ({ lastGreetAt: 0, greetDate: '', greetPeriods: [], countToday: 0, log: [] });
  const normBot = (b) => (b && typeof b === 'object' ? {
    lastGreetAt: Number.isFinite(b.lastGreetAt) ? b.lastGreetAt : 0,
    greetDate: typeof b.greetDate === 'string' ? b.greetDate : '',
    greetPeriods: Array.isArray(b.greetPeriods) ? b.greetPeriods : [],
    countToday: Number.isFinite(b.countToday) ? b.countToday : 0,
    log: Array.isArray(b.log) ? b.log.slice(-20) : [],
  } : emptyBot());
  // 状态 v2：{v:2, lastSeenAt, bots:{[personaId]:问候账}}
  function loadState() {
    try {
      const s = JSON.parse(kv.get(GREETING_STATE_KEY) || 'null');
      if (s && typeof s === 'object') {
        const bots = {};
        if (s.bots && typeof s.bots === 'object') {
          for (const [id, b] of Object.entries(s.bots)) bots[id] = normBot(b);
        } else if (Number.isFinite(s.lastGreetAt) || Array.isArray(s.greetPeriods)) {
          bots.xiaotao = normBot(s); // 旧平铺账迁移归默认 bot
        }
        return {
          v: 2,
          lastSeenAt: Number.isFinite(s.lastSeenAt) ? s.lastSeenAt : 0,
          bots,
        };
      }
    } catch { /* 脏数据回默认 */ }
    return { v: 2, lastSeenAt: 0, bots: {} };
  }
  const saveState = (s) => kv.set(GREETING_STATE_KEY, JSON.stringify(s));
  const botOf = (state, personaId) => {
    const id = resolvePersona(personaId).id;
    if (!state.bots[id]) state.bots[id] = emptyBot();
    return { id, bot: state.bots[id] };
  };

  return {
    settings: loadSettings,
    updateSettings(patch) {
      const next = normalizeGreetingSettings({ ...loadSettings(), ...(patch || {}) });
      kv.set(GREETING_SETTINGS_KEY, JSON.stringify(next));
      return next;
    },
    /** 某 bot 的问候账视图（含全局 lastSeenAt）；缺省默认 bot。 */
    state(personaId = 'xiaotao') {
      const s = loadState();
      return { ...normBot(s.bots[resolvePersona(personaId).id]), lastSeenAt: s.lastSeenAt };
    },
    /** 记录在场（切后台/关 App 前打点，算离开时长）。 */
    noteSeen(at = now()) {
      const s = loadState();
      s.lastSeenAt = Math.max(s.lastSeenAt, at);
      saveState(s);
    },
    /**
     * 进 App/回前台评估（同步兜底路径）：input {persona, mode,
     * context, reminders, emotionMood, lastChatAt, trigger}
     * 返回 {greet, reason, title?, body?, chips?, period?, source?}；
     * greet 时已记账（频率闸），调用方只负责展示卡片。
     * 模型生成走 evaluateAsync。
     */
    evaluate(input = {}) {
      const d = this.decide(input);
      if (!d.greet) return d;
      return this.commit(d, d.fallbackBody, 'fallback');
    },
    /**
     * 评估（模型生成路径）：先 decide 过闸（闸住不浪费模型调用），
     * 大模型写问候句，情境事实句确定性拼接；失败回落兜底明说。
     */
    async evaluateAsync(input = {}) {
      const d = this.decide(input);
      if (!d.greet) return d;
      if (typeof generateLine !== 'function') {
        return this.commit(d, d.fallbackBody, 'fallback');
      }
      const gen = await generateLine({
        personaId: d.personaId, mode: d.mode, scene: 'greeting',
        emotion: input.emotionMood || '',
        facts: [
          `时段：${d.period}`,
          d.idleMs >= 3600e3 ? `你们约 ${Math.floor(d.idleMs / 3600e3)} 小时没聊了` : '你们刚聊过不久',
          d.reason === 'first' ? '这是你第一次主动跟他打招呼' : '',
        ].filter(Boolean).join('；'),
        fallback: d.fallbackGreeting,
        maxChars: 90,
      });
      const body = d.sentence
        ? `${gen.text}${/[。！？…]$/.test(gen.text) ? '' : '。'}${d.sentence}`
        : gen.text;
      return this.commit(d, body, gen.source);
    },
    /** 过闸判定（不记问候账）：greet 时产出 commit 所需全部上下文。 */
    decide(input = {}) {
      const at = Number.isFinite(input.now) ? input.now : now();
      const state = loadState();
      const { bot } = botOf(state, input.persona);
      const awayMs = state.lastSeenAt ? at - state.lastSeenAt : Infinity;
      state.lastSeenAt = at;
      if (!loadSettings().enabled) { saveState(state); return { greet: false, reason: 'disabled' }; }
      const today = dateKey(at);
      if (bot.greetDate !== today) {
        bot.greetDate = today; bot.greetPeriods = []; bot.countToday = 0;
      }
      const period = periodForHour(new Date(at).getHours());
      const idleMs = Number.isFinite(input.lastChatAt) && input.lastChatAt > 0
        ? at - input.lastChatAt
        : (Number.isFinite(awayMs) ? awayMs : 0); // 首次打开不算久未聊
      const firstEver = !bot.lastGreetAt;
      const newPeriod = !bot.greetPeriods.includes(period);
      const longAway = awayMs >= GREETING_DEFAULTS.awayMs || idleMs >= GREETING_DEFAULTS.awayMs;
      // 防烦闸：短暂切后台不打扰；间隔/上限硬闸
      if (!firstEver && awayMs < GREETING_DEFAULTS.briefAwayMs && !newPeriod) {
        saveState(state); return { greet: false, reason: 'brief-away' };
      }
      if (bot.lastGreetAt && at - bot.lastGreetAt < GREETING_DEFAULTS.minGapMs) {
        saveState(state); return { greet: false, reason: 'min-gap' };
      }
      if (bot.countToday >= GREETING_DEFAULTS.dailyCap) {
        saveState(state); return { greet: false, reason: 'daily-cap' };
      }
      if (!firstEver && !newPeriod && !longAway) {
        saveState(state); return { greet: false, reason: 'already-greeted' };
      }

      const p = resolvePersona(input.persona);
      const mode = normalizeMode(input.mode);
      const seed = new Date(at).getDate() * 10 + new Date(at).getHours();
      let greeting;
      if (idleMs >= 8 * 3600e3 && mode === 'companion') {
        greeting = pickLine(p, 'miss', seed) || greetingFor(p, new Date(at).getHours(), mode);
      } else {
        greeting = greetingFor(p, new Date(at).getHours(), mode);
        if (idleMs >= 8 * 3600e3) greeting = `好久不见。${greeting}`;
      }
      const { sentence, chips } = composeContext({
        now: at, context: input.context, reminders: input.reminders,
        emotionMood: input.emotionMood, idleMs,
      });
      const fallbackBody = sentence
        ? `${greeting}${greeting.endsWith('。') || greeting.endsWith('！') ? '' : '。'}${sentence}`
        : greeting;
      return {
        greet: true, at, period, idleMs, chips, sentence,
        personaId: p.id, mode, title: p.name,
        fallbackGreeting: greeting, fallbackBody,
        reason: firstEver ? 'first' : longAway ? 'long-away' : 'new-period',
        trigger: input.trigger || 'boot',
        _state: state, _bot: bot,
      };
    },
    /** 记账并产出展示决策；source 明说模型/兜底，兜底 chips 标注。 */
    commit(d, body, source) {
      const { _state: state, _bot: bot } = d;
      bot.lastGreetAt = d.at;
      bot.greetPeriods = [...new Set([...bot.greetPeriods, d.period])];
      bot.countToday += 1;
      bot.log = [...bot.log,
        { at: d.at, period: d.period, trigger: d.trigger, body, source }].slice(-20);
      saveState(state);
      return {
        greet: true, reason: d.reason, title: d.title, body,
        chips: source === 'fallback' ? [...d.chips, '离线文案'].slice(0, 4) : d.chips,
        period: d.period, source,
      };
    },
    clearTraces() {
      kv.remove(GREETING_SETTINGS_KEY);
      kv.remove(GREETING_STATE_KEY);
    },
  };
}
