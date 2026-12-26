// greeting —— App 内主动开口（进 App/切回前台/沉默/情绪/时段）
//
// 与 proactive（系统通知，默认关）分工：问候是 App 内卡片，默认开、
// 设置可关（形象页「主动惦记」组），不发通知、不读未授权数据——
// 日程/天气情境只在用户已逐项开启对应 proactive 信号时由装配层喂入。
// 触发五路（2026-12-23 主动性拉满，Soul 调研三件：沉默主动开场、
// 时间/情境感知、口语化情绪）：
//   boot/foreground/switch 进 App、切回前台、切形象——新时段/久未聊才开口
//   silence  人在 App 里但 ≥25 分钟没跟她说话，她先开口（同段沉默只喊一次）
//   emotion  她情绪到高点（开心/低落/紧绷/默契区心情好）主动说一句
//   time-context 饭点/下班/清晨/夜里等时段情境到点主动关心
//   tick     装配层前台周期评估，自动选 emotion > time-context > silence
// 频率闸防烦：进 App 问候同日每时段至多一次、间隔 ≥2 小时；
// 沉默/情绪/时段触发间隔 ≥45 分钟且各自同日同类去重；每日总上限 6 次；
// 沉默/情绪/时段触发受静默时段（默认 23:00–07:00）约束，进 App
// 问候是用户主动回来，不被静默拦（深夜回来她催睡）。各触发可单独关。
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
import { emotionPeak, inQuietHours, silenceContext, timeContext } from './context-signals.js';
import { aliveFacts } from './alive.js';

export const GREETING_SETTINGS_KEY = 'sa_greeting_v1';
export const GREETING_STATE_KEY = 'sa_greeting_state_v1';
export const GREETING_DEFAULTS = Object.freeze({
  enabled: true, // App 内问候默认开（用户拍板主动问候，设置可关）
  silence: true, // 沉默主动开场（设置可关）
  emotion: true, // 情绪高点主动发（设置可关）
  timeContext: true, // 时段情境主动关心（设置可关）
  speak: false, // 主动开口出声默认关（克制）：开后还要 TTS 自动朗读开着才念
  quietStart: 23, // 静默时段 23:00–07:00（只拦沉默/情绪/时段触发）
  quietEnd: 7,
  silenceAfterMs: 25 * 60 * 1000, // 没说话这么久算沉默
  minGapMs: 2 * 60 * 60 * 1000, // 进 App 问候间隔
  triggerGapMs: 45 * 60 * 1000, // 沉默/情绪/时段触发间隔
  dailyCap: 6, // 每日主动开口总上限（全部触发合计，归 bot 分账）
  awayMs: 4 * 60 * 60 * 1000, // 离开这么久回来算久未聊
  briefAwayMs: 30 * 60 * 1000, // 短暂切后台不打扰
});

function adaptStorage(storage) {
  if (storage && typeof storage.getItem === 'function') {
    return {
      get: (k) => { try { return storage.getItem(k); } catch { return null; } },
      set: (k, v) => { try { storage.setItem(k, v); return true; } catch { return false; } },
      remove: (k) => { try { storage.removeItem(k); } catch { /* 同上 */ } },
    };
  }
  const mem = new Map();
  return {
    get: (k) => (mem.has(k) ? mem.get(k) : null),
    set: (k, v) => { mem.set(k, v); return true; },
    remove: (k) => mem.delete(k),
  };
}

const dateKey = (now) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** 亲密度影响沉默阈值：心动档（level2）冷场 15 分钟她就先开口，
 *  专属档（level3）10 分钟（与心动档拉开一档）；普通档按设置
 *  （默认 25 分钟）。只缩短不拉长，静默/上限闸不变。设置文案同口径。 */
export function silenceAfterForIntimacy(silenceAfterMs, intimacyLevel) {
  const base = Number.isFinite(silenceAfterMs) ? silenceAfterMs : GREETING_DEFAULTS.silenceAfterMs;
  if (!Number.isFinite(intimacyLevel)) return base;
  if (intimacyLevel >= 3) return Math.round(base * 0.4);
  if (intimacyLevel >= 2) return Math.round(base * 0.6);
  return base;
}

/** 钩子入参归一：字符串（旧口径）或 pickRecentHook 的 {text,key,kind}。 */
export function hookParts(hook) {
  if (typeof hook === 'string') return { text: hook, meta: null };
  if (hook && typeof hook.text === 'string') {
    return { text: hook.text, meta: hook.key ? { key: hook.key, kind: hook.kind || '' } : null };
  }
  return { text: '', meta: null };
}

/** nextEarliest 落进静默时段时推到静默结束（次日 quietEnd:00）：
 *  暂停/上限到明天也不许报 00:00——那还在静默里，她不会开口。 */
export function pushOutOfQuiet(ts, settings) {
  const d = new Date(ts);
  if (!inQuietHours(d.getHours(), settings)) return ts;
  const endDay = d.getHours() >= settings.quietStart ? d.getDate() + 1 : d.getDate();
  return new Date(d.getFullYear(), d.getMonth(), endDay, settings.quietEnd).getTime();
}

export function normalizeGreetingSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const hour = (v, fb) => (Number.isFinite(v) ? ((Math.floor(v) % 24) + 24) % 24 : fb);
  return {
    enabled: s.enabled !== false,
    silence: s.silence !== false,
    emotion: s.emotion !== false,
    timeContext: s.timeContext !== false,
    speak: s.speak === true,
    quietStart: hour(s.quietStart, GREETING_DEFAULTS.quietStart),
    quietEnd: hour(s.quietEnd, GREETING_DEFAULTS.quietEnd),
    silenceAfterMs: Number.isFinite(s.silenceAfterMs)
      ? Math.min(4 * 3600e3, Math.max(5 * 60e3, s.silenceAfterMs))
      : GREETING_DEFAULTS.silenceAfterMs,
    triggerGapMs: Number.isFinite(s.triggerGapMs) && s.triggerGapMs >= 0
      ? s.triggerGapMs : GREETING_DEFAULTS.triggerGapMs,
    dailyCap: Number.isFinite(s.dailyCap)
      ? Math.min(12, Math.max(0, Math.floor(s.dailyCap))) : GREETING_DEFAULTS.dailyCap,
  };
}

/** 情境句 + chips：只用喂入的真数据，没读到的不编。 */
function composeContext({ now, context, reminders, emotionMood, idleMs, peak = null, tc = null }) {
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
  if (peak) {
    chips.push({ joy: '她心情很好', warmth: '她心情不错',
      low: '她有点低落', tense: '她有点紧绷' }[peak.kind] || `她${peak.label}`);
  }
  else if (emotionMood && ['开心', '心情不错'].includes(emotionMood)) {
    chips.push(`她心情${emotionMood === '开心' ? '很好' : '不错'}`);
  }
  if (tc?.triggerable) chips.push(tc.label);
  if (idleMs >= 8 * 3600e3) chips.push(`久未聊 ${Math.floor(idleMs / 3600e3)} 小时`);
  return { sentence, chips: chips.slice(0, 3) };
}

/** 触发类兜底短句（离线/失败才用，source 明说；正常走大模型）。 */
function triggerFallback(triggerKind, mode, { peak, tc, silentMs }) {
  const companion = mode === 'companion';
  if (triggerKind === 'silence') {
    if (silentMs >= 8 * 3600e3) return companion ? '好久没理我了，想你了，在忙什么呢' : '好久不见，在忙吗';
    return companion ? '人呢，突然不说话了，想你了' : '还在吗，忙完喊我一声';
  }
  if (triggerKind === 'emotion') {
    switch (peak?.kind) {
      case 'joy': return companion ? '我现在心情特别好，就想黏你一下' : '心情不错，跟你报个喜';
      case 'low': return companion ? '有点闷闷的，你陪我说两句呗' : '有点低落，跟你说一声';
      case 'tense': return '有点紧绷，陪我说两句缓缓呗';
      default: return companion ? '突然就想惦记你一下' : '想起你了，有事喊我';
    }
  }
  if (triggerKind === 'time-context') {
    switch (tc?.kind) {
      case 'lunch': return '到饭点了，你吃了吗';
      case 'dinner': return companion ? '晚饭吃了没，今天累不累' : '到晚饭点了，先吃饭';
      case 'morning': return companion ? '早呀，今天也黏着你' : '早上好，今天也陪着你';
      case 'dawn': return '起这么早呀，昨晚睡好没';
      case 'evening-commute': return companion ? '下班啦，路上慢点，我等你' : '下班时段了，路上注意安全';
      case 'late-night': return companion ? '不早啦，再聊一会儿就睡好不好' : '不早了，早点休息';
      default: return '想起你了，在忙什么呢';
    }
  }
  return '';
}

export function createGreeting({ storage, now = () => Date.now(), generateLine = null } = {}) {
  const kv = adaptStorage(storage
    ?? (typeof localStorage !== 'undefined' ? localStorage : undefined));

  function loadSettings() {
    try { return normalizeGreetingSettings(JSON.parse(kv.get(GREETING_SETTINGS_KEY) || 'null')); }
    catch { return normalizeGreetingSettings(null); }
  }
  const emptyBot = () => ({
    lastGreetAt: 0, greetDate: '', greetPeriods: [], countToday: 0, log: [],
    lastSilenceChatAt: 0, // 上次沉默喊话对应的 lastChatAt（同段沉默只喊一次）
    triggerKeys: [], // 当日已触发的 emotion:/time: 去重键（跨日清）
  });
  const normBot = (b) => (b && typeof b === 'object' ? {
    lastGreetAt: Number.isFinite(b.lastGreetAt) ? b.lastGreetAt : 0,
    greetDate: typeof b.greetDate === 'string' ? b.greetDate : '',
    greetPeriods: Array.isArray(b.greetPeriods) ? b.greetPeriods : [],
    countToday: Number.isFinite(b.countToday) ? b.countToday : 0,
    log: Array.isArray(b.log) ? b.log.slice(-20) : [],
    lastSilenceChatAt: Number.isFinite(b.lastSilenceChatAt) ? b.lastSilenceChatAt : 0,
    triggerKeys: Array.isArray(b.triggerKeys)
      ? b.triggerKeys.filter((k) => typeof k === 'string') : [],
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
          // 暂停今天是用户级一份（所有 bot 一起停），存日期串跨日自动恢复
          pausedDate: typeof s.pausedDate === 'string' ? s.pausedDate : '',
          bots,
        };
      }
    } catch { /* 脏数据回默认 */ }
    return { v: 2, lastSeenAt: 0, pausedDate: '', bots: {} };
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
      // 沉默开场借 proactive-idle 场景（想你了主动发）；其余走
      // greeting 场景，触发事实在 facts 里说清。拟人短句 ≤60 字。
      const gen = await generateLine({
        personaId: d.personaId, mode: d.mode,
        scene: d.triggerKind === 'silence' ? 'proactive-idle' : 'greeting',
        hook: hookParts(input.hook).text, hookMeta: hookParts(input.hook).meta,
        intimacyLevel: input.intimacyLevel,
        emotion: input.emotion?.moodLabel || input.emotionMood || d.peak?.label || '',
        facts: [
          d.tc?.hint || `时段：${d.period}`,
          d.triggerKind === 'silence'
            ? (d.silentMs >= 3600e3
              ? `你们约 ${Math.floor(d.silentMs / 3600e3)} 小时没说话了，你先开口打破沉默`
              : `他已经 ${Math.max(1, Math.floor(d.silentMs / 60e3))} 分钟没跟你说话了，你先开口打破沉默`)
            : d.triggerKind === 'emotion' ? d.peak?.fact
              : d.triggerKind === 'time-context' ? '你主动关心他一句，别像系统提醒'
                : d.idleMs >= 3600e3
                  ? `你们约 ${Math.floor(d.idleMs / 3600e3)} 小时没聊了` : '你们刚聊过不久',
          d.reason === 'first' ? '这是你第一次主动跟他打招呼' : '',
          aliveFacts(d.personaId, new Date(d.at)),
        ].filter(Boolean).join('；'),
        fallback: d.fallbackGreeting,
        maxChars: 60,
      });
      // 出口复查（生成 await 期间用户可能开私密/点暂停/切形象）：
      // 装配层 guardExit 逐出口查，拦下不记账不出卡不落流不出声；
      // guard 抛错 fail-closed（状态读不到按拦下，不放行）。
      let guard = null;
      try {
        guard = typeof input.guardExit === 'function' ? input.guardExit() : null;
      } catch { return { greet: false, reason: 'guard-unknown' }; }
      if (guard && guard.ok === false) return { greet: false, reason: guard.reason || 'exit-blocked' };
      const body = d.sentence
        ? `${gen.text}${/[。！？…]$/.test(gen.text) ? '' : '。'}${d.sentence}`
        : gen.text;
      return this.commit(d, body, gen.source);
    },
    /**
     * 过闸判定（不记问候账）：greet 时产出 commit 所需全部上下文。
     * trigger: boot/foreground/switch（进 App 问候）/ silence /
     * emotion / time-context（显式触发）/ tick（前台周期自动选）。
     * input.emotion 为 emotion.snapshot()，emotionMood 字符串兼容。
     */
    decide(input = {}) {
      const at = Number.isFinite(input.now) ? input.now : now();
      const settings = loadSettings();
      const state = loadState();
      const { bot } = botOf(state, input.persona);
      const awayMs = state.lastSeenAt ? at - state.lastSeenAt : Infinity;
      state.lastSeenAt = at;
      const deny = (reason) => { saveState(state); return { greet: false, reason }; };
      if (!settings.enabled) return deny('disabled');
      if (state.pausedDate === dateKey(at)) return deny('paused-today');
      const today = dateKey(at);
      if (bot.greetDate !== today) {
        bot.greetDate = today; bot.greetPeriods = []; bot.countToday = 0;
        bot.triggerKeys = [];
      }
      const period = periodForHour(new Date(at).getHours());
      const idleMs = Number.isFinite(input.lastChatAt) && input.lastChatAt > 0
        ? at - input.lastChatAt
        : (Number.isFinite(awayMs) ? awayMs : 0); // 首次打开不算久未聊
      const firstEver = !bot.lastGreetAt;
      const newPeriod = !bot.greetPeriods.includes(period);
      const longAway = awayMs >= GREETING_DEFAULTS.awayMs || idleMs >= GREETING_DEFAULTS.awayMs;
      const tc = timeContext(at);
      const peak = emotionPeak(input.emotion ?? input.emotionMood);
      const silence = silenceContext({
        now: at, lastChatAt: input.lastChatAt,
        silenceAfterMs: silenceAfterForIntimacy(settings.silenceAfterMs, input.intimacyLevel),
      });
      const trigger = input.trigger || 'boot';
      const presence = ['boot', 'foreground', 'switch'].includes(trigger);

      // 触发判定：显式触发校验条件+开关+去重；tick 自动选一路
      let triggerKind = presence ? 'presence' : null;
      let dedupeKey = null;
      const emotionKey = peak ? `emotion:${peak.kind}` : null;
      const timeKey = `time:${tc.kind}`;
      const silenceReady = settings.silence && silence.level !== 'none'
        && silence.level !== 'brief' && bot.lastSilenceChatAt !== input.lastChatAt;
      // 刚聊过守卫（体验席 P0）：热聊中不插卡，情绪/时段需 ≥15 分钟没说话
      const recentlyChatted = Number.isFinite(input.lastChatAt) && at - input.lastChatAt < 15 * 60 * 1000;
      if (!presence) {
        if (trigger === 'tick') {
          if (!recentlyChatted && settings.emotion && peak && !bot.triggerKeys.includes(emotionKey)) {
            triggerKind = 'emotion'; dedupeKey = emotionKey;
          } else if (!recentlyChatted && settings.timeContext && tc.triggerable
            && !bot.triggerKeys.includes(timeKey)) {
            triggerKind = 'time-context'; dedupeKey = timeKey;
          } else if (silenceReady) {
            triggerKind = 'silence';
          } else return deny('no-signal');
        } else if (trigger === 'silence') {
          if (!settings.silence) return deny('trigger-disabled');
          if (silence.level === 'none' || silence.level === 'brief') return deny('no-signal');
          if (bot.lastSilenceChatAt === input.lastChatAt) return deny('deduped');
          triggerKind = 'silence';
        } else if (trigger === 'emotion') {
          if (!settings.emotion) return deny('trigger-disabled');
          if (!peak) return deny('no-signal');
          if (recentlyChatted) return deny('recently-chatted');
          if (bot.triggerKeys.includes(emotionKey)) return deny('deduped');
          triggerKind = 'emotion'; dedupeKey = emotionKey;
        } else if (trigger === 'time-context') {
          if (!settings.timeContext) return deny('trigger-disabled');
          if (!tc.triggerable) return deny('no-signal');
          if (recentlyChatted) return deny('recently-chatted');
          if (bot.triggerKeys.includes(timeKey)) return deny('deduped');
          triggerKind = 'time-context'; dedupeKey = timeKey;
        } else return deny('no-signal');
        // 静默时段只拦主动触发；进 App 问候是用户主动回来，不拦
        if (inQuietHours(new Date(at).getHours(), settings)) return deny('quiet-hours');
      }

      // 防烦闸：短暂切后台不打扰（仅进 App 问候）；间隔/上限硬闸
      if (presence && !firstEver && awayMs < GREETING_DEFAULTS.briefAwayMs && !newPeriod) {
        return deny('brief-away');
      }
      const gapMs = presence ? GREETING_DEFAULTS.minGapMs : settings.triggerGapMs;
      if (bot.lastGreetAt && at - bot.lastGreetAt < gapMs) return deny('min-gap');
      if (bot.countToday >= settings.dailyCap) return deny('daily-cap');
      if (presence && !firstEver && !newPeriod && !longAway) {
        return deny('already-greeted');
      }

      const p = resolvePersona(input.persona);
      const mode = normalizeMode(input.mode);
      const seed = new Date(at).getDate() * 10 + new Date(at).getHours();
      let greeting;
      if (!presence) {
        greeting = triggerFallback(triggerKind, mode,
          { peak, tc, silentMs: silence.silentMs });
      } else if (idleMs >= 8 * 3600e3 && mode === 'companion') {
        greeting = pickLine(p, 'miss', seed) || greetingFor(p, new Date(at).getHours(), mode);
      } else {
        greeting = greetingFor(p, new Date(at).getHours(), mode);
        if (idleMs >= 8 * 3600e3) greeting = `好久不见。${greeting}`;
      }
      const composed = composeContext({
        now: at, context: input.context, reminders: input.reminders,
        emotionMood: input.emotionMood || input.emotion?.moodLabel, idleMs, peak, tc,
      });
      const chips = triggerKind === 'silence'
        ? [...composed.chips, '她先开口'].slice(0, 3) : composed.chips;
      const sentence = composed.sentence;
      const fallbackBody = sentence
        ? `${greeting}${greeting.endsWith('。') || greeting.endsWith('！') ? '' : '。'}${sentence}`
        : greeting;
      const reason = presence
        ? (firstEver ? 'first' : longAway ? 'long-away' : 'new-period')
        : triggerKind === 'silence'
          ? (silence.silentMs >= GREETING_DEFAULTS.awayMs ? 'long-away' : 'silence')
          : triggerKind === 'emotion' ? 'emotion-peak' : 'time-context';
      return {
        greet: true, at, period, idleMs, chips, sentence, tc, peak,
        silentMs: silence.silentMs, dedupeKey, lastChatAt: input.lastChatAt || 0,
        personaId: p.id, mode, title: p.name,
        fallbackGreeting: greeting, fallbackBody, reason, trigger, triggerKind,
        _state: state, _bot: bot,
      };
    },
    /**
     * 记账并产出展示决策；source 明说模型/兜底，兜底 chips 标注。
     * 出口守卫：decide 到 commit 之间隔着模型生成 await，期间用户
     * 点的暂停/关总开关必须赢——commit 重读最新状态合并记账，
     * 绝不用 decide 时的旧快照冲掉途中暂停；已暂停/已关/上限
     * 已被另一条占满时整条作废不记账（greet:false 明说 reason）。
     */
    commit(d, body, source) {
      const settings = loadSettings();
      if (!settings.enabled) return { greet: false, reason: 'disabled' };
      const state = loadState();
      if (state.pausedDate === dateKey(d.at)) {
        return { greet: false, reason: 'paused-today' };
      }
      const { bot } = botOf(state, d.personaId);
      const today = dateKey(d.at);
      if (bot.greetDate !== today) {
        bot.greetDate = today; bot.greetPeriods = []; bot.countToday = 0;
        bot.triggerKeys = [];
      }
      if (bot.countToday >= settings.dailyCap) {
        return { greet: false, reason: 'daily-cap' };
      }
      state.lastSeenAt = Math.max(state.lastSeenAt, d.at);
      bot.lastGreetAt = Math.max(bot.lastGreetAt, d.at);
      bot.greetPeriods = [...new Set([...bot.greetPeriods, d.period])];
      bot.countToday += 1;
      if (d.dedupeKey) bot.triggerKeys = [...new Set([...bot.triggerKeys, d.dedupeKey])];
      if (d.triggerKind === 'silence') bot.lastSilenceChatAt = d.lastChatAt;
      bot.log = [...bot.log,
        { at: d.at, period: d.period, trigger: d.trigger, reason: d.reason, body, source }]
        .slice(-20);
      saveState(state);
      return {
        greet: true, reason: d.reason, title: d.title, body,
        // 落聊天流的确定性 id：同一次主动开口重放/重评估不重复落两条
        id: `greet-${d.personaId}-${d.at}-${d.triggerKind}`,
        personaId: d.personaId, at: d.at,
        chips: source === 'fallback' ? [...d.chips, '离线文案'].slice(0, 4) : d.chips,
        period: d.period, source, trigger: d.trigger, triggerKind: d.triggerKind,
      };
    },
    /** 一键暂停今天（用户级，所有 bot）；跨日自动恢复，不用记得开回来。 */
    /** 返回 {ok, pausedDate}：落盘后回读验证，存不下 ok:false 明说不假成功。 */
    pauseToday(at = now()) {
      const s = loadState();
      s.pausedDate = dateKey(at);
      const wrote = saveState(s);
      const ok = wrote !== false && loadState().pausedDate === s.pausedDate;
      return { ok, pausedDate: s.pausedDate };
    },
    resumeToday() {
      const s = loadState();
      s.pausedDate = '';
      const wrote = saveState(s);
      const ok = wrote !== false && loadState().pausedDate === '';
      return { ok, pausedDate: '' };
    },
    isPausedToday(at = now()) {
      return loadState().pausedDate === dateKey(at);
    },
    /**
     * 频率账（设置/主动卡明示用）：今天已主动几次/上限、距下次
     * 最早时刻、静默时段、暂停态。nextEarliestAt=null 表示关着
     * （没有下次）；等于 at 表示现在就可能开口（仍受信号/去重闸）。
     */
    ledger(personaId = 'xiaotao', at = now()) {
      const settings = loadSettings();
      const s = loadState();
      const bot = normBot(s.bots[resolvePersona(personaId).id]);
      const today = dateKey(at);
      const countToday = bot.greetDate === today ? bot.countToday : 0;
      const pausedToday = s.pausedDate === today;
      const hour = new Date(at).getHours();
      const quiet = inQuietHours(hour, settings);
      const tomorrow = (() => {
        const d = new Date(at);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      })();
      // 全形象合计（上限口径明说：dailyCap 按每位形象算，合计另报）
      const totalToday = Object.values(s.bots)
        .reduce((n, b) => n + (b.greetDate === today ? b.countToday : 0), 0);
      let nextEarliestAt = null;
      if (settings.enabled) {
        if (pausedToday || countToday >= settings.dailyCap) {
          // 次日静默结束（07:00）后才可能开口，不报午夜假时刻
          nextEarliestAt = pushOutOfQuiet(tomorrow, settings);
        } else {
          const earliest = bot.lastGreetAt
            ? bot.lastGreetAt + settings.triggerGapMs : at;
          nextEarliestAt = pushOutOfQuiet(Math.max(at, earliest), settings);
        }
      }
      return {
        enabled: settings.enabled, pausedToday, countToday, totalToday,
        dailyCap: settings.dailyCap, capScope: 'per-bot',
        remaining: Math.max(0, settings.dailyCap - countToday),
        lastGreetAt: bot.lastGreetAt, nextEarliestAt,
        quietStart: settings.quietStart, quietEnd: settings.quietEnd,
        inQuiet: quiet, speak: settings.speak,
      };
    },
    clearTraces() {
      kv.remove(GREETING_SETTINGS_KEY);
      kv.remove(GREETING_STATE_KEY);
    },
  };
}

/** 时刻人话：今天 HH:MM / 明天 HH:MM / M月D日 HH:MM。 */
export function humanTime(at, nowAt) {
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (t) => { const x = new Date(t); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
  const diff = Math.round((day(at) - day(nowAt)) / 86400e3);
  if (diff === 0) return `今天 ${hm}`;
  if (diff === 1) return `明天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/**
 * 频率账一行人话（设置/主动卡共用，低密度不堆数）：
 * 「今天她主动了 2/6 次 · 最早今天 15:45 后再开口 · 23:00–07:00 静默」
 */
export function formatGreetingLedger(ledger, at = Date.now(), { short = false } = {}) {
  if (!ledger?.enabled) return '主动问候关着，她不会先开口';
  // 卡面简化版：只报今天第几次，账本细节（上限口径/静默/下次）放设置
  if (short) return `今天她第 ${ledger.countToday} 次主动找你`;
  const quiet = `${String(ledger.quietStart).padStart(2, '0')}:00–${String(ledger.quietEnd).padStart(2, '0')}:00 静默`;
  const total = Number.isFinite(ledger.totalToday) && ledger.totalToday > ledger.countToday
    ? `全形象合计 ${ledger.totalToday} 次（上限按每位形象算）` : '';
  if (ledger.pausedToday) {
    return [`今天已暂停主动，明天 ${String(ledger.quietEnd).padStart(2, '0')}:00 后恢复`,
      `今天主动了 ${ledger.countToday}/${ledger.dailyCap} 次`, total]
      .filter(Boolean).join(' · ');
  }
  const next = ledger.nextEarliestAt === null ? ''
    : ledger.nextEarliestAt <= at ? '现在就可能开口'
      : `最早 ${humanTime(ledger.nextEarliestAt, at)} 后再开口`;
  return [`今天她主动了 ${ledger.countToday}/${ledger.dailyCap} 次`, total, next, quiet]
    .filter(Boolean).join(' · ');
}

/**
 * 主动出声闸（纯判定，装配层适配 TTS）：四条件全过才念——
 * 用户开了「主动开口出声」+ TTS 自动朗读开着（manual 不念，
 * 尊重手动模式）+ 不在静默时段 + 非私密 + App 在前台。
 * 默认克制：speak 设置缺省关，任何一环未知都按不念处理。
 */
export function proactiveSpeakGate({
  speakEnabled, ttsMode, inQuiet, privateMode, foreground,
} = {}) {
  if (speakEnabled !== true) return { speak: false, reason: 'speak-off' };
  if (privateMode) return { speak: false, reason: 'private' };
  if (ttsMode !== 'auto') return { speak: false, reason: ttsMode === 'manual' ? 'tts-manual' : 'tts-unknown' }; // 未知按不念
  if (inQuiet) return { speak: false, reason: 'quiet-hours' };
  if (foreground !== true) return { speak: false, reason: 'background' };
  return { speak: true, reason: 'ok' };
}

/**
 * TTS 朗读模式解析（出声闸 fail-closed，G线 P1）：与 voice-ui
 * loadTtsMode 同口径——从未设置（null/undefined）默认 auto；
 * 存了 auto/manual 照存的；垃圾值/存储损坏/读失败一律
 * 'unknown'，未知不自动出声（manual 偏好损坏不许被当 auto
 * 念出来），装配层明说让用户去语音设置重新选。
 */
export const TTS_MODE_KEY = 'sa_voice_tts_mode_v1';
export function resolveTtsMode(raw) {
  if (raw === null || raw === undefined) return 'auto'; // 未设置默认 auto
  if (raw === 'auto' || raw === 'manual') return raw;
  return 'unknown'; // 垃圾值/损坏：不猜
}
export function readTtsMode(storage) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return 'unknown';
    return resolveTtsMode(storage.getItem(TTS_MODE_KEY));
  } catch { return 'unknown'; } // 读失败不猜 auto
}
/** 出声闸原因人话（卡面明说为何不出声，不静默）：speak 开着却被
 *  tts-manual 等拦下时装配层把这句挂卡面；speak-off 是用户没开，
 *  不打扰回 ''。 */
export function speakGateMessage(gate) {
  switch (gate?.reason) {
    case 'tts-manual':
      return '主动出声开着，但自动朗读是手动档，这句只出文字；切到自动朗读她就会念出来';
    case 'tts-unknown':
      return '朗读模式读不出来（设置可能损坏），这句没出声，文字在聊天里；去语音里点自动朗读开关重新选一下';
    case 'quiet-hours':
      return '深夜静默时段，这句只出文字不出声';
    case 'background':
      return 'App 不在前台，这句只出文字不出声';
    default:
      return '';
  }
}
