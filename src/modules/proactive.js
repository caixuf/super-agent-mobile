// proactive —— 主动关怀信号源（P0-③，后端 proactive 框架轻量移植）
//
// 后端框架：信号 → 审议 → 闸门 → 投递，默认关、授权审计。
// 手机轻量版同构：
//   signals   信号源：久未聊 idle / 提醒到期 reminder / 后台任务
//             task / 深夜催睡 late-night / 情绪高点 emotion /
//             时段情境 time-context（饭点/下班）/ 情境四路
//             calendar/sms/weather/place（逐项授权才读）
//   deliberate 审议：多信号同时命中按优先级只选一条，不连发
//   gate      闸门：总开关（默认关）→ 分信号开关 → 深夜静默 →
//             每日上限 → 最小间隔 → 同信号同日去重
//   delivery  投递：本地通知（原生 Secretary.postCare，低打扰渠道）；
//             无原生桥时回落 App 内 toast 口径由调用方处理，本模块
//             只产决策并记审计账（log 上限 50，可查）。
//
// bot 为中心（docs/bot-centered.md）：久未聊/未响应退避/想念·催睡
// 去重/投递日志按 bot 分账——跟小桃聊不算理过澜姐。提醒/日程/短信/
// 天气/位置/任务是共享能力信号，去重全局一份（通知过一次不换人重发）；
// 每日上限与最小间隔是用户级防打扰闸，全局一份。设置是用户偏好，全局。
// 文案走 BYOK 大模型按人设+场景现生成（line-gen 注入
// generateLine）；copyFor 模板只作离线/失败兜底，决策与审计账
// 带 source 明说。事实信号（提醒/日程/任务）校验必含标题，
// 模型改掉事实即判废回落。
// 边界：不操纵情感依赖——文案只惦记/提醒，不贬低现实关系、
// 不索取、不阻止离开；用户随时可关总开关/分信号，清痕删两键。
// 纯逻辑 + 注入 storage/now，Node 可测；通知投递注入 deliver。
import { normalizeMode, proactiveLine, resolvePersona } from './persona.js';

// 多好友（线 E W5）：好友 id 原样分账（自定义/导入好友不塌回小桃），
// 只有非法 id 才回落小桃。resolvePersona 只管预设人设文案。
export const friendIdOf = (id) => (typeof id === 'string'
  && /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id
  : (id && typeof id === 'object' && typeof id.id === 'string'
    && /^[a-zA-Z0-9_-]{1,64}$/.test(id.id) ? id.id : 'xiaotao'));
import {
  emotionPeak, inQuietHours, nextTimeContextWindow, timeContext,
} from './context-signals.js';
import { humanTime, pushOutOfQuiet, hookParts } from './greeting.js';
import { aliveFacts } from './alive.js';

export { inQuietHours }; // 静默判定单源在 context-signals，此处转出兼容旧引用

export const PROACTIVE_SETTINGS_KEY = 'sa_proactive_v1';
export const PROACTIVE_STATE_KEY = 'sa_proactive_state_v1';

export const PROACTIVE_SIGNALS = Object.freeze(
  ['idle', 'reminder', 'task', 'late-night', 'emotion', 'time-context',
    'calendar', 'sms', 'weather', 'place']);
// 审议优先级：要办的事 > 日程 > 重要短信 > 后台结果 > 天气/位置 >
// 情绪高点 > 催睡 > 想念 > 时段情境（情绪转瞬即逝排想念前；
// 时段情境最泛，不抢久未聊想念的头条）
const PRIORITY = Object.freeze({
  reminder: 0, calendar: 1, sms: 2, task: 3, weather: 4, place: 5,
  emotion: 6, 'late-night': 7, idle: 8, 'time-context': 9,
});

export const PROACTIVE_DEFAULTS = Object.freeze({
  enabled: false, // 默认关，用户主动开（与 persona PROACTIVE_DEFAULT_ENABLED 同口径）
  // 情境四路（日历/短信/天气/位置）默认关：涉及本地数据读取，
  // 必须用户逐项主动开并授权，老用户升级不静默新增。
  // emotion/time-context 不读本地数据（她的情绪快照+时钟），
  // 与原四路同口径缺省开，总开关仍是主闸；设置可逐项关。
  signals: Object.freeze({ idle: true, reminder: true, task: true, 'late-night': true,
    emotion: true, 'time-context': true,
    calendar: false, sms: false, weather: false, place: false }),
  quietStart: 23, // 深夜静默 23:00–07:00（late-night 催睡在静默前 22:30 窗口发）
  quietEnd: 7,
  dailyCap: 3,
  minGapMs: 2 * 60 * 60 * 1000,
  idleAfterMs: 8 * 60 * 60 * 1000,
  // 被冷落的非当前形象也能久未聊主动（后宫一路）：默认克制开，
  // 只走 idle、至少 12 小时没聊、与当前形象共用全形象总账上限/
  // 间隔/静默/暂停/私密闸；总开关默认关仍是主闸，设置可单独关。
  // 吃醋联动不强制开（独立开关，默认关）。
  haremIdle: true,
  // 每好友独立主动（W5）：friends:{[friendId]:{enabled,dailyCap,muted}}
  // 缺省 enabled=true、dailyCap=null（只受全局上限）、muted=false。
  friends: Object.freeze({}),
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

function clampHour(v, fallback) {
  return Number.isFinite(v) ? ((Math.floor(v) % 24) + 24) % 24 : fallback;
}

/** 每好友主动设置归一：非法 id/字段丢弃明说靠计数外，值钳制。 */
export function normalizeFriendSettings(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, f] of Object.entries(raw)) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !f || typeof f !== 'object') continue;
    out[id] = {
      enabled: f.enabled !== false,
      dailyCap: Number.isFinite(f.dailyCap)
        ? Math.min(10, Math.max(0, Math.floor(f.dailyCap))) : null,
      muted: f.muted === true,
    };
  }
  return out;
}

export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const signals = {};
  for (const id of PROACTIVE_SIGNALS) {
    // 原四路缺省开（总开关是主闸）；情境四路缺省关（读本地数据须逐项同意）
    signals[id] = PROACTIVE_DEFAULTS.signals[id]
      ? s.signals?.[id] !== false
      : s.signals?.[id] === true;
  }
  return {
    enabled: s.enabled === true,
    signals,
    quietStart: clampHour(s.quietStart, PROACTIVE_DEFAULTS.quietStart),
    quietEnd: clampHour(s.quietEnd, PROACTIVE_DEFAULTS.quietEnd),
    dailyCap: Number.isFinite(s.dailyCap)
      ? Math.min(10, Math.max(0, Math.floor(s.dailyCap))) : PROACTIVE_DEFAULTS.dailyCap,
    minGapMs: Number.isFinite(s.minGapMs) && s.minGapMs >= 0
      ? s.minGapMs : PROACTIVE_DEFAULTS.minGapMs,
    idleAfterMs: Number.isFinite(s.idleAfterMs) && s.idleAfterMs > 0
      ? s.idleAfterMs : PROACTIVE_DEFAULTS.idleAfterMs,
    haremIdle: s.haremIdle !== false,
    friends: normalizeFriendSettings(s.friends),
  };
}

/** 亲密度影响久未聊阈值：心动档（level2）5 小时没聊就惦记，
 *  专属档（level3）4 小时（与心动档拉开一档）；普通档按设置
 *  （默认 8 小时）。退避倍数与静默/上限闸不变。设置文案同口径。 */
export function idleAfterForIntimacy(idleAfterMs, intimacyLevel) {
  const base = Number.isFinite(idleAfterMs) ? idleAfterMs : PROACTIVE_DEFAULTS.idleAfterMs;
  if (!Number.isFinite(intimacyLevel)) return base;
  if (intimacyLevel >= 3) return Math.round(base * 0.5);
  if (intimacyLevel >= 2) return Math.round(base * 0.625);
  return base;
}

/** 非当前形象久未聊阈值：比当前形象克制——至少 12 小时没聊，
 *  或当前阈值的 1.5 倍取大；亲密度再高也不提前到跟当前抢人。 */
export function haremIdleAfterMs(idleAfterMs, intimacyLevel) {
  return Math.max(12 * 3600e3,
    Math.round(idleAfterForIntimacy(idleAfterMs, intimacyLevel) * 1.5));
}

/** 触发时刻小抖动（防背作息表）：同 bot/信号/日期确定性抖动，
 *  重复预约不漂移；[0, maxMs)。 */
export function jitterMsFor(key, maxMs = 20 * 60e3) {
  let h = 5381;
  const str = String(key || '');
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return maxMs > 0 ? h % Math.floor(maxMs) : 0;
}

function dateKey(now) {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// ---------------------------------------------------------------- 文案
// 小桃口吻：assistant 档平常惦记，companion 档更黏；标题用人设名。
function copyFor(signal, ctx) {
  const p = resolvePersona(ctx.persona);
  const mode = normalizeMode(ctx.mode);
  const seed = ctx.seed ?? new Date(ctx.now).getDate();
  // 通知标题带她名字：自定义/导入好友传 personaName，不塌回小桃
  const name = (typeof ctx.personaName === 'string' && ctx.personaName.trim())
    ? ctx.personaName.trim().slice(0, 32) : p.name;
  switch (signal) {
    case 'idle': {
      const line = proactiveLine(p.id, mode, new Date(ctx.now).getHours(), seed)
        || (mode === 'companion' ? '好久没理我了，在忙什么呢' : '在忙吗，有事随时喊我');
      return { title: name, body: line };
    }
    case 'reminder': {
      const t = ctx.reminder?.title || '有件事到时间了';
      return {
        title: `${name}提醒你`,
        body: mode === 'companion' ? `「${t}」快到啦，先准备一下哦` : `「${t}」快到时间了`,
      };
    }
    case 'task': {
      const t = ctx.task?.title || '后台任务';
      return {
        title: `${name}给你报个信`,
        body: mode === 'companion'
          ? `「${t}」办完啦，快回来看看` : `「${t}」已完成，结果在聊天里`,
      };
    }
    case 'late-night': {
      const line = proactiveLine(p.id, mode, 22, seed) || '不早了，早点休息';
      return { title: name, body: line };
    }
    case 'calendar': {
      const n = ctx.calendar?.next;
      const t = n?.title || '下一场日程';
      const mins = Number.isFinite(n?.minutesUntil) ? n.minutesUntil : null;
      const when = mins === null ? '快开始了' : mins <= 5 ? '马上开始' : `还有 ${mins} 分钟`;
      return {
        title: `${name}提醒你`,
        body: mode === 'companion'
          ? `「${t}」${when}啦，别迟到哦${n?.location ? `，在${n.location}` : ''}`
          : `「${t}」${when}${n?.location ? `，地点 ${n.location}` : ''}`,
      };
    }
    case 'sms': {
      const c = ctx.sms?.counts || {};
      const bits = [];
      if (c.express) bits.push('快递到了');
      if (c.important) bits.push('有重要短信');
      if (c.bill) bits.push('有账单短信');
      if (c.travel) bits.push('有出行短信');
      return {
        title: `${name}给你报个信`,
        body: mode === 'companion'
          ? `${bits.join('、') || '有新短信'}，记得看一眼哦`
          : `${bits.join('、') || '有新短信'}，在短信里查看`,
      };
    }
    case 'weather': {
      return { title: name, body: ctx.weather?.advice || '出门前看一眼天气' };
    }
    case 'place': {
      const pl = ctx.place || {};
      const body = pl.place === 'home'
        ? (mode === 'companion' ? '到家啦，今天辛苦了，先歇会儿' : '到家了，今天辛苦了')
        : pl.place === 'commute'
          ? (mode === 'companion' ? '出门啦，路上小心，我陪着你' : '已出发，路上注意安全')
          : '位置变了，有事喊我';
      return { title: name, body };
    }
    case 'emotion': {
      const kind = ctx.peak?.kind;
      const body = kind === 'joy'
        ? (mode === 'companion' ? '我现在心情特别好，就想黏你一下' : '心情不错，跟你报个喜')
        : kind === 'low'
          ? (mode === 'companion' ? '有点闷闷的，你陪我说两句呗' : '有点低落，跟你说一声')
          : kind === 'tense' ? '有点紧绷，陪我说两句缓缓呗'
            : (mode === 'companion' ? '突然就想惦记你一下' : '想起你了，有事喊我');
      return { title: name, body };
    }
    case 'time-context': {
      const kind = ctx.timeKind || timeContext(ctx.now).kind;
      const body = {
        lunch: '到饭点了，你吃了吗',
        dinner: mode === 'companion' ? '晚饭吃了没，今天累不累' : '到晚饭点了，先吃饭',
        morning: mode === 'companion' ? '早呀，今天也黏着你' : '早上好，今天也陪着你',
        dawn: '起这么早呀，昨晚睡好没',
        'evening-commute': mode === 'companion' ? '下班啦，路上慢点，我等你' : '下班时段了，路上注意安全',
      }[kind] || '想起你了，在忙什么呢';
      return { title: name, body };
    }
    default:
      return { title: name, body: '' };
  }
}

/** 模型生成用的真事实 + 必含校验 token（防模型改掉标题/时间）。 */
function factsFor(signal, ctx) {
  switch (signal) {
    case 'reminder': {
      const t = ctx.reminder?.title || '有件事到时间了';
      return { facts: `提醒事项：「${t}」，还有不到半小时`, mustInclude: [t] };
    }
    case 'task': {
      const t = ctx.task?.title || '后台任务';
      return { facts: `刚办完的任务：「${t}」`, mustInclude: [t] };
    }
    case 'calendar': {
      const n = ctx.calendar?.next;
      const t = n?.title || '下一场日程';
      const mins = Number.isFinite(n?.minutesUntil) ? n.minutesUntil : null;
      return {
        facts: `下一场日程：「${t}」${mins === null ? '' : `，还有 ${mins} 分钟`}`
          + `${n?.location ? `，地点 ${n.location}` : ''}`,
        mustInclude: [t],
      };
    }
    case 'sms': {
      const c = ctx.sms?.counts || {};
      const bits = [];
      if (c.express) bits.push('快递到了');
      if (c.important) bits.push('有重要短信');
      if (c.bill) bits.push('有账单短信');
      if (c.travel) bits.push('有出行短信');
      return { facts: `新短信类别：${bits.join('、') || '有新短信'}（不知道正文）`, mustInclude: [] };
    }
    case 'weather':
      return { facts: `天气建议：${ctx.weather?.advice || '出门前看一眼天气'}`, mustInclude: [] };
    case 'place':
      return { facts: ctx.place?.place === 'home' ? '他刚到家' : '他刚出门', mustInclude: [] };
    case 'late-night':
      return { facts: '现在快到休息时间了，他今晚还在用手机', mustInclude: [] };
    case 'emotion':
      return { facts: ctx.peak?.fact || '你想主动跟他说句话', mustInclude: [] };
    case 'time-context': {
      const tc = ctx.timeKind
        ? { hint: { lunch: '现在到午饭点了，可以问一句他吃没吃',
            dinner: '现在到晚饭点了，可以问一句他吃没吃、今天累不累',
            morning: '现在是早上，出门上班前的时段',
            dawn: '现在是清晨，天刚亮不久',
            'evening-commute': '现在是下班时段，他可能在回家的路上',
          }[ctx.timeKind] || '你主动关心他一句' }
        : timeContext(ctx.now);
      return { facts: `${tc.hint}，你主动关心他一句，别像系统提醒`, mustInclude: [] };
    }
    case 'idle': {
      const hrs = Number.isFinite(ctx.idleHours) ? Math.floor(ctx.idleHours) : null;
      return {
        facts: hrs
          ? `你们已经约 ${hrs} 小时没说话了，你主动惦记他一句（别提他最近在陪谁，别吃醋施压）`
          : '你们已经好几个小时没说话了',
        mustInclude: [],
      };
    }
    default:
      return { facts: '你们已经好几个小时没说话了', mustInclude: [] };
  }
}

// ---------------------------------------------------------------- 信号源
// 每路信号产出候选 {signal, key, ctx} 或 null；key 用于同日去重。
function collectSignals(input, settings) {
  const { now, lastChatAt, reminders = [], taskEvent = null, idleStreak = 0, context = null, emotion = null } = input;
  const hour = new Date(now).getHours();
  const out = [];

  // 提醒预告：只做提前 5–30 分钟温柔预告；到点通知归秘书原生闹钟
  // （IMPORTANCE_HIGH），care 不双发、不提前谎报「到时间了」。
  const due = reminders
    .filter((r) => r && Number.isFinite(r.at) && r.status !== 'done' && r.status !== 'cancelled')
    .filter((r) => r.at > now + 5 * 60 * 1000 && r.at <= now + 30 * 60 * 1000)
    .sort((a, b) => a.at - b.at)[0];
  if (due) out.push({ signal: 'reminder', key: `reminder:${due.id || ''}:${due.at}`, reminder: due });

  // 本地情境四路（context-signals 快照）：日历/短信/天气/位置。
  // 只消费摘要（短信无正文、位置无坐标），权限没给时 status 非 ok 不产信号。
  const ctxSnap = context && typeof context === 'object' ? context : null;
  if (ctxSnap?.calendar?.status === 'ok' && ctxSnap.calendar.next) {
    const n = ctxSnap.calendar.next;
    // 下一场 15–60 分钟内预告（太早不打扰，临场归日历自身提醒）
    if (n.minutesUntil >= 15 && n.minutesUntil <= 60) {
      out.push({ signal: 'calendar', key: `calendar:${n.id || n.title}:${n.begin}`, calendar: ctxSnap.calendar });
    }
  }
  if (ctxSnap?.sms?.status === 'ok' && ctxSnap.sms.alert) {
    const stamp = Math.max(ctxSnap.sms.latestImportantAt || 0, ctxSnap.sms.latestExpressAt || 0);
    out.push({ signal: 'sms', key: `sms:${stamp}`, sms: ctxSnap.sms });
  }
  if (ctxSnap?.weather?.status === 'ok' && ctxSnap.weather.advice) {
    // 天气建议只在白天出门时段（7–10 点）或降水当下；同日一次
    const advice = ctxSnap.weather.advice;
    if ((hour >= 7 && hour < 10) || /带伞|下雨|雨/.test(advice)) {
      out.push({ signal: 'weather', key: `weather:${dateKey(now)}:${advice.slice(0, 12)}`, weather: ctxSnap.weather });
    }
  }
  if (ctxSnap?.place?.status === 'ok' && ctxSnap.place.since
    && now - ctxSnap.place.since < 20 * 60e3
    && (ctxSnap.place.place === 'home' || ctxSnap.place.place === 'commute')) {
    out.push({ signal: 'place', key: `place:${ctxSnap.place.place}:${ctxSnap.place.since}`, place: ctxSnap.place });
  }

  // 后台任务完成：事件驱动，调用方在任务终态时喂进来
  if (taskEvent && taskEvent.status === 'done') {
    out.push({ signal: 'task', key: `task:${taskEvent.id || taskEvent.title || now}`, task: taskEvent });
  }

  // 深夜情境：22:30–23:00 催睡窗口（静默开始前），且今晚聊过（在用手机）
  const mins = hour * 60 + new Date(now).getMinutes();
  const quietStartMins = settings.quietStart * 60;
  if (mins >= quietStartMins - 30 && mins < quietStartMins
    && Number.isFinite(lastChatAt) && now - lastChatAt < 3 * 60 * 60 * 1000) {
    out.push({ signal: 'late-night', key: `late-night:${dateKey(now)}` });
  }

  // 情绪高点：她开心/低落/紧绷时主动发。刚聊完（<15 分钟）她已
  // 在聊天里表达过，不再发通知重复；没聊过不编造情绪触发。
  const peak = emotionPeak(emotion);
  if (peak && Number.isFinite(lastChatAt) && lastChatAt > 0
    && now - lastChatAt >= 15 * 60e3) {
    out.push({ signal: 'emotion', key: `emotion:${dateKey(now)}:${peak.kind}`, peak });
  }

  // 时段情境：饭点/下班/早上到点主动关心。刚聊过（<30 分钟）不打扰；
  // late-night 窗口归催睡信号，深夜归静默闸，这里不重复产。
  const tc = timeContext(now);
  if (tc.triggerable && tc.kind !== 'late-night'
    && Number.isFinite(lastChatAt) && lastChatAt > 0
    && now - lastChatAt >= 30 * 60e3) {
    out.push({ signal: 'time-context', key: `time:${dateKey(now)}:${tc.kind}`, timeKind: tc.kind });
  }

  // 久未聊：超过阈值且不在静默时段（静默由闸门统一拦，这里只产信号）
  // 未响应退避：连发想念没回，阈值逐级拉长（最高 3 倍），不日课式打扰
  const idleThreshold = settings.idleAfterMs * Math.min(3, 1 + idleStreak);
  if (Number.isFinite(lastChatAt) && lastChatAt > 0
    && now - lastChatAt >= idleThreshold) {
    out.push({ signal: 'idle', key: `idle:${dateKey(now)}` });
  }
  return out;
}

// ---------------------------------------------------------------- 引擎
export function createProactive({ storage, now = () => Date.now(), deliver = null, generateLine = null } = {}) {
  const kv = adaptStorage(storage
    ?? (typeof localStorage !== 'undefined' ? localStorage : undefined));

  function loadSettings() {
    try { return normalizeSettings(JSON.parse(kv.get(PROACTIVE_SETTINGS_KEY) || 'null')); }
    catch { return normalizeSettings(null); }
  }
  // 状态 v2：全局防打扰账 {sentDate,sentToday,lastSentAt,sentKeys(共享信号),
  // pendingTasks} + bots:{[personaId]:{lastChatAt,idleStreak,sentKeys,log}}
  const emptyBot = () => ({ lastChatAt: 0, idleStreak: 0, sentKeys: [], log: [], sentDate: '', sentToday: 0 });
  const normBot = (b) => (b && typeof b === 'object' ? {
    lastChatAt: Number.isFinite(b.lastChatAt) ? b.lastChatAt : 0,
    idleStreak: Number.isFinite(b.idleStreak) ? b.idleStreak : 0,
    sentKeys: Array.isArray(b.sentKeys) ? b.sentKeys.filter((k) => typeof k === 'string') : [],
    log: Array.isArray(b.log) ? b.log.slice(-50) : [],
    sentDate: typeof b.sentDate === 'string' ? b.sentDate : '',
    sentToday: Number.isFinite(b.sentToday) ? Math.max(0, Math.floor(b.sentToday)) : 0,
  } : emptyBot());
  const BOT_KEY_SIGNALS = new Set(['idle', 'late-night', 'emotion', 'time-context']); // bot 自有信号，去重归 bot
  function loadState() {
    const base = { v: 2, lastSentAt: 0, sentDate: '', sentToday: 0,
      sentKeys: [], pendingTasks: [], bots: {},
      pausedDate: '', // 暂停今天（用户级，跨日自动恢复）
      unread: {}, // 未读主动消息计数（按 bot，读后清；抽屉/形象入口角标）
      pendingWake: null }; // 已预约未触发的原生关怀（触发后回 App 落聊天流）
    try {
      const s = JSON.parse(kv.get(PROACTIVE_STATE_KEY) || 'null');
      if (s && typeof s === 'object') {
        base.lastSentAt = Number.isFinite(s.lastSentAt) ? s.lastSentAt : 0;
        base.sentDate = typeof s.sentDate === 'string' ? s.sentDate : '';
        base.sentToday = Number.isFinite(s.sentToday) ? s.sentToday : 0;
        base.sentKeys = Array.isArray(s.sentKeys)
          ? s.sentKeys.filter((k) => typeof k === 'string') : [];
        base.pendingTasks = Array.isArray(s.pendingTasks) ? s.pendingTasks.slice(-10) : [];
        base.pausedDate = typeof s.pausedDate === 'string' ? s.pausedDate : '';
        if (s.unread && typeof s.unread === 'object') {
          for (const [id, n] of Object.entries(s.unread)) {
            if (Number.isFinite(n) && n > 0) base.unread[id] = Math.floor(n);
          }
        }
        const pw = s.pendingWake;
        base.pendingWake = pw && typeof pw === 'object'
          && Number.isFinite(pw.fireAt) && typeof pw.body === 'string' && pw.body
          ? { id: String(pw.id || ''), signal: String(pw.signal || ''),
              fireAt: pw.fireAt, title: String(pw.title || ''), body: pw.body,
              personaId: friendIdOf(pw.personaId) }
          : null;
        if (s.bots && typeof s.bots === 'object') {
          for (const [id, b] of Object.entries(s.bots)) base.bots[id] = normBot(b);
        } else if (Number.isFinite(s.lastChatAt) || Array.isArray(s.log)) {
          // 旧平铺账迁移归默认 bot；共享去重键留全局，bot 自有键进她的账
          const bot = normBot(s);
          bot.sentKeys = base.sentKeys.filter((k) => /^(idle|late-night|emotion|time):/.test(k));
          base.sentKeys = base.sentKeys.filter((k) => !/^(idle|late-night|emotion|time):/.test(k));
          base.bots.xiaotao = bot;
        }
      }
    } catch { /* 脏数据回默认 */ }
    return base;
  }
  function saveState(s) { return kv.set(PROACTIVE_STATE_KEY, JSON.stringify(s)); }
  const botOf = (state, personaId) => {
    const id = friendIdOf(personaId);
    if (!state.bots[id]) state.bots[id] = emptyBot();
    return { id, bot: state.bots[id] };
  };

  return {
    settings: loadSettings,
    /** 某好友主动设置（缺省 enabled/无单独上限/未免打扰）。 */
    friendSettings(friendId) {
      const f = loadSettings().friends[friendIdOf(friendId)];
      return f || { enabled: true, dailyCap: null, muted: false };
    },
    updateSettings(patch) {
      const cur = loadSettings();
      const friends = { ...cur.friends };
      for (const [fid, f] of Object.entries(patch?.friends || {})) {
        friends[fid] = { ...(friends[fid] || {}), ...(f || {}) };
      }
      const next = normalizeSettings({ ...cur, ...(patch || {}), friends,
        signals: { ...cur.signals, ...(patch?.signals || {}) } });
      kv.set(PROACTIVE_SETTINGS_KEY, JSON.stringify(next));
      return next;
    },
    /** 聊天活动打点（归当前 bot）：久未聊与深夜情境的信号源。 */
    noteChat(at = now(), personaId = 'xiaotao') {
      const s = loadState();
      const { bot } = botOf(s, personaId);
      bot.lastChatAt = at;
      bot.idleStreak = 0; // 回来了，她的未响应退避清零（不替别人清）
      saveState(s);
    },
    /** 某 bot 视图：她的 lastChatAt/idleStreak/log + 全局防打扰账。 */
    state(personaId = 'xiaotao') {
      const s = loadState();
      const bot = normBot(s.bots[friendIdOf(personaId)]);
      return { ...s, ...bot,
        sentKeys: [...s.sentKeys, ...bot.sentKeys] };
    },
    /**
     * 评估一轮：input {reminders, taskEvent, persona, mode}
     * 返回决策 {send, signal?, title?, body?, reason}；send 时已投递
     * （deliver 注入）并记账。闸门拦截也记 reason 不记账（防刷屏审计只记投递）。
     */
    async evaluateOne(input = {}, { harem = false } = {}) {
      const at = Number.isFinite(input.now) ? input.now : now();
      const settings = loadSettings();
      const state = loadState();
      if (input.privateMode) return { send: false, reason: 'private' };
      // 任务完成事件先入队（被闸拦下也不丢，下轮合并报信）；非当前
      // 形象一路不消费共享任务事件（报信归当前形象，不串人）
      if (!harem && input.taskEvent && input.taskEvent.status === 'done'
        && !state.pendingTasks.some((t) => t.id === input.taskEvent.id)) {
        state.pendingTasks = [...state.pendingTasks,
          { id: input.taskEvent.id, title: input.taskEvent.title }].slice(-10);
        saveState(state);
      }
      if (!settings.enabled) return { send: false, reason: 'disabled' };
      if (state.pausedDate === dateKey(at)) return { send: false, reason: 'paused-today' };
      const { id: botId, bot } = botOf(state, input.persona);
      const today = dateKey(at);
      if (state.sentDate !== today) {
        state.sentDate = today; state.sentToday = 0; state.sentKeys = [];
        for (const b of Object.values(state.bots)) b.sentKeys = [];
      }

      // 每好友独立主动（W5）：她关了/免打扰/她今日上限先于信号审议；
      // 全局每日上限仍在下方统一闸（防八个人一起吵）。
      const friendCfg = settings.friends[botId]
        || { enabled: true, dailyCap: null, muted: false };
      const friendMuted = friendCfg.muted || input.muted === true;
      if (!friendCfg.enabled) return { send: false, reason: 'friend-disabled', friendId: botId };
      if (bot.sentDate !== today) { bot.sentDate = today; bot.sentToday = 0; }
      const friendCap = Number.isFinite(input.friendDailyCap)
        ? Math.max(0, Math.floor(input.friendDailyCap)) : friendCfg.dailyCap;
      if (friendCap !== null && friendCap !== undefined
        && bot.sentToday >= friendCap) {
        return { send: false, reason: 'friend-daily-cap', friendId: botId,
          friendSentToday: bot.sentToday, friendDailyCap: friendCap };
      }
      const queuedTask = state.pendingTasks.length
        ? { id: state.pendingTasks.map((t) => t.id).join('+'),
            title: state.pendingTasks.length > 1
              ? `${state.pendingTasks[0].title} 等 ${state.pendingTasks.length} 件`
              : state.pendingTasks[0].title,
            status: 'done' }
        : null;
      const candidates = collectSignals(
        { now: at, lastChatAt: bot.lastChatAt, reminders: input.reminders,
          taskEvent: queuedTask, idleStreak: bot.idleStreak, context: input.context,
          emotion: input.emotion ?? input.emotionMood },
        { ...settings,
          idleAfterMs: harem
            ? haremIdleAfterMs(settings.idleAfterMs, input.intimacyLevel)
            : idleAfterForIntimacy(settings.idleAfterMs, input.intimacyLevel) },
      ).filter((c) => settings.signals[c.signal])
        // 非当前形象只走久未聊一路（提醒/日程等共享信号不换人重发）
        .filter((c) => !harem || c.signal === 'idle')
        // 前台抑制：人就在 App 里，当前形象 idle/催睡/情绪/时段走
        // greeting 卡片不发通知砸脸；被冷落的她不在眼前，通知+未读
        // 角标正是入口，前台也发（总账/间隔/静默闸照常约束）
        .filter((c) => harem || !(input.foreground && ['idle', 'late-night', 'weather', 'place', 'sms', 'emotion', 'time-context'].includes(c.signal)))
        .sort((a, b) => PRIORITY[a.signal] - PRIORITY[b.signal]);
      if (!candidates.length) return { send: false, reason: 'no-signal' };
      if (inQuietHours(new Date(at).getHours(), settings)) {
        return { send: false, reason: 'quiet-hours', signal: candidates[0].signal };
      }
      // 逐候选过闸：最高优先级被去重不堵死低优先级
      const seenKeys = new Set([...state.sentKeys, ...bot.sentKeys]);
      const pick = candidates.find((c) => !seenKeys.has(c.key));
      if (!pick) return { send: false, reason: 'deduped', signal: candidates[0].signal };
      // 高价值信号（提醒/日历）不被低价值的间隔/配额顶掉：
      // 豁免 min-gap，每日上限放宽 +2（仍受静默与去重约束）。
      const highValue = pick.signal === 'reminder' || pick.signal === 'calendar';
      // 免打扰：普通主动不发通知；提醒/日程这类要紧事照发但带
      // muted 标记给投递层静默（原生不支持静默时装配层明说）。
      if (friendMuted && !highValue) {
        return { send: false, reason: 'muted-friend', signal: pick.signal, friendId: botId };
      }
      if (state.sentToday >= settings.dailyCap + (highValue ? 2 : 0)) {
        return { send: false, reason: 'daily-cap', signal: pick.signal };
      }
      if (!highValue && state.lastSentAt && at - state.lastSentAt < settings.minGapMs) {
        return { send: false, reason: 'min-gap', signal: pick.signal };
      }

      const copyCtx = {
        persona: input.persona, personaName: input.friendName || input.personaName,
        mode: input.mode, now: at,
        idleHours: bot.lastChatAt ? (at - bot.lastChatAt) / 3600e3 : null,
        reminder: pick.reminder, task: pick.task, seed: input.seed,
        calendar: pick.calendar, sms: pick.sms, weather: pick.weather, place: pick.place,
        peak: pick.peak, timeKind: pick.timeKind,
      };
      const fallbackCopy = copyFor(pick.signal, copyCtx);
      const title = fallbackCopy.title;
      let body = fallbackCopy.body;
      let source = 'fallback';
      if (typeof generateLine === 'function') {
        const { facts, mustInclude } = factsFor(pick.signal, copyCtx);
        const gen = await generateLine({
          personaId: botId, mode: input.mode,
          scene: `proactive-${pick.signal}`,
          facts: ['idle', 'late-night', 'emotion', 'time-context'].includes(pick.signal)
            ? `${facts}；${aliveFacts(botId, new Date(at))}` : facts,
          hook: hookParts(input.hook).text, hookMeta: hookParts(input.hook).meta,
          intimacyLevel: input.intimacyLevel,
          emotion: input.emotion?.moodLabel || input.emotionMood || pick.peak?.label || '',
          fallback: body,
          // 拟人短句：陪伴类信号 ≤60 字，事实类（提醒/日程）留 90
          maxChars: ['idle', 'late-night', 'emotion', 'time-context'].includes(pick.signal) ? 60 : 90,
          mustInclude,
        });
        body = gen.text;
        source = gen.source;
      }
      // 出口复查（生成 await 期间用户可能开私密/点暂停/切形象/
      // 关总开关）：任一命中整条作废，不发通知不记账不明说假消息。
      // guard 本身抛错 fail-closed（读不到状态按拦下，不放行）。
      const checkExit = () => {
        try {
          const g = typeof input.guardExit === 'function' ? input.guardExit(botId) : null;
          if (g && g.ok === false) return g.reason || 'exit-blocked';
        } catch { return 'guard-unknown'; }
        if (!loadSettings().enabled) return 'disabled';
        if (loadState().pausedDate === dateKey(at)) return 'paused-today';
        return null;
      };
      const blockedBefore = checkExit();
      if (blockedBefore) {
        return { send: false, reason: blockedBefore, signal: pick.signal };
      }
      // 通知唯一 id：同信号多次主动不互相覆盖（旧版 id=signal 单槽）
      const msgId = `care-${botId}-${pick.signal}-${at}`;
      let delivered = 'none';
      if (deliver) {
        try { delivered = await deliver({ id: msgId, signal: pick.signal, title, body, personaId: botId, friendId: botId, friendName: title, muted: friendMuted, deepLink: `xiaotao://chat/${botId}` }) || 'ok'; }
        catch { return { send: false, reason: 'deliver-failed', signal: pick.signal }; }
      }
      // 投递后复查（G线 P1）：deliver await 期间用户点暂停/开
      // 私密/切形象/关总开关——通知可能已经发出去了，收不回；
      // 但记账/未读/落流/出卡一律停，明说不一致，不假装没发过、
      // 也不假装完整送达。装配层据 suppressedAfterDeliver 明说。
      const blockedAfter = checkExit();
      if (blockedAfter) {
        return {
          send: false, reason: blockedAfter, signal: pick.signal,
          id: msgId, personaId: botId, at, title, body, delivered,
          suppressedAfterDeliver: true,
          notice: delivered !== 'none'
            ? '这条主动通知已经发出去了，但你刚暂停/开了私密/切了形象，我没把它记账、也没落进聊天记录，通知和记录对不上是这么回事'
            : '这条主动刚要发，你刚暂停/开了私密/切了形象，已经拦下，没发也没记账',
        };
      }
      // 竞态合并：投递期间 noteChat 可能已落盘，重读取该 bot lastChatAt 最大值
      const fresh = loadState();
      const freshBot = botOf(fresh, botId).bot;
      fresh.sentDate = today;
      fresh.sentToday = (fresh.sentDate === state.sentDate ? Math.max(fresh.sentToday, state.sentToday) : state.sentToday) + 1;
      if (BOT_KEY_SIGNALS.has(pick.signal)) {
        freshBot.sentKeys = [...new Set([...freshBot.sentKeys, ...bot.sentKeys, pick.key])];
      } else {
        fresh.sentKeys = [...new Set([...(fresh.sentDate === today ? fresh.sentKeys : []), ...state.sentKeys, pick.key])];
      }
      fresh.lastSentAt = at;
      if (freshBot.sentDate !== today) { freshBot.sentDate = today; freshBot.sentToday = 0; }
      freshBot.sentToday = Math.max(freshBot.sentToday, bot.sentToday) + 1;
      freshBot.lastChatAt = Math.max(freshBot.lastChatAt, bot.lastChatAt);
      if (pick.signal === 'task') fresh.pendingTasks = [];
      if (pick.signal === 'idle') freshBot.idleStreak = (freshBot.idleStreak || 0) + 1;
      freshBot.log = [...freshBot.log,
        { id: msgId, at, personaId: botId, signal: pick.signal, title, body, delivered, source }].slice(-50);
      fresh.unread = { ...(fresh.unread || {}),
        [botId]: ((fresh.unread || {})[botId] || 0) + 1 };
      // 任务队列合并：入队落盘失败/投递期间新入队的任务不许被
      // fresh 重读冲掉（本轮报的任务已清，其余保留下轮报）。
      if (pick.signal !== 'task' && state.pendingTasks.length) {
        const have = new Set(fresh.pendingTasks.map((t) => t.id));
        fresh.pendingTasks = [...fresh.pendingTasks,
          ...state.pendingTasks.filter((t) => !have.has(t.id))].slice(-10);
      }
      // 记账落盘回读验证（I线 P2）：存不下不假 send——通知已发
      // 的明说不一致（装配层 toast），没发的整条拦下；不落流
      // 不出卡不计未读，账面与用户所见一致。
      const wrote = saveState(fresh);
      const persisted = wrote !== false
        && (loadState().bots[botId]?.log || []).some((e) => e.id === msgId);
      if (!persisted) {
        return {
          send: false, reason: 'persist-failed', signal: pick.signal,
          id: msgId, personaId: botId, at, title, body, delivered,
          suppressedAfterDeliver: true,
          notice: delivered !== 'none'
            ? '这条主动通知已经发出去了，但记账没存上（存储可能满了），我没把它落进聊天记录，通知和记录对不上是这么回事'
            : '这条主动刚要发，但记账没存上（存储可能满了），已经拦下，没发也没记账',
        };
      }
      return { send: true, id: msgId, personaId: botId, friendId: botId,
        deepLink: `xiaotao://chat/${botId}`, muted: friendMuted, at, harem,
        signal: pick.signal, title, body, delivered, source, reason: 'sent' };
    },
    /**
     * 评估一轮（对外）：先当前形象；她没发（无信号/已去重）且设置
     * 允许时，再轮到被冷落的非当前形象久未聊一路（input.harem =
     * [{personaId, mode, intimacyLevel, hook}]，装配层喂全形象）。
     * 全形象共用总账：每日上限/最小间隔/静默/暂停/私密任一命中，
     * 非当前形象同样不发，不刷屏；每轮至多发一条。未读角标与
     * persona 深链由投递/记账既有通路带（unread 按 bot、deliver
     * 带 personaId），点开直达她。
     */
    async evaluate(input = {}) {
      const first = await this.evaluateOne(input);
      if (first.send) return first;
      // 投递途中被抑制（切形象/暂停/私密/记账失败）：通知可能
      // 已经发出去了，notice 必须原样交回装配层明说，绝不
      // fallthrough 让被冷落的她再投递一条（双投递+吞 notice）。
      if (first.suppressedAfterDeliver) return first;
      const settings = loadSettings();
      if (!settings.haremIdle || !settings.signals.idle) return first;
      // fallthrough 白名单（I线 P1）：只有「当前形象没信号/
      // 已去重」才轮到被冷落的她；superseded/persona-switched/
      // guard-unknown/private/paused/quiet/cap/min-gap/投递失败
      // 等一律不双投递——黑名单漏一个 reason 就双发，白名单兜底。
      if (!['no-signal', 'deduped'].includes(first.reason)) return first;
      const currentId = friendIdOf(input.persona);
      const state = loadState();
      const candidates = (Array.isArray(input.harem) ? input.harem : [])
        .map((c) => (typeof c === 'string' ? { personaId: c } : c))
        .filter((c) => c?.personaId && friendIdOf(c.personaId) !== currentId)
        .map((c) => ({ ...c, personaId: friendIdOf(c.personaId),
          lastChatAt: state.bots[friendIdOf(c.personaId)]?.lastChatAt || 0 }))
        .filter((c) => c.lastChatAt > 0) // 从没聊过的她不凭空主动
        .sort((a, b) => a.lastChatAt - b.lastChatAt); // 冷落最久的先
      for (const cand of candidates) {
        const r = await this.evaluateOne({
          ...input, persona: cand.personaId, mode: cand.mode,
          intimacyLevel: cand.intimacyLevel, hook: cand.hook,
          taskEvent: null, reminders: [], context: null,
          // 情绪各归各（I线 P2）：当前形象的 emotion/emotionMood
          // 不许串给她；候选自带才用自带的，没有就空着不编。
          emotion: cand.emotion ?? null,
          emotionMood: cand.emotionMood ?? null,
          friendName: cand.friendName || cand.name, muted: cand.muted,
          friendDailyCap: cand.friendDailyCap,
        }, { harem: true });
        if (r.send) return r;
        if (!['no-signal', 'deduped'].includes(r.reason)) return r;
      }
      return first;
    },
    /**
     * 下一次原生预约（App 被杀也能发）：idle 阈值时刻 / 今晚催睡窗口，
     * 取最近一个未来时刻并预生成文案；闸门近似在预约时评估
     * （开关/静默/上限），触发时原生直接投递。无候选返回 null。
     */
    nextWake(input = {}) {
      const at = Number.isFinite(input.now) ? input.now : now();
      const settings = loadSettings();
      if (!settings.enabled || input.privateMode) return null;
      const state = loadState();
      if (state.pausedDate === dateKey(at)) return null;
      const { id: currentId, bot } = botOf(state, input.persona);
      if (state.sentDate === dateKey(at) && state.sentToday >= settings.dailyCap) return null;
      const curCfg = settings.friends[currentId];
      const curMuted = curCfg?.muted || input.muted === true;
      const curOff = curCfg?.enabled === false || curMuted
        || (curCfg?.dailyCap !== null && curCfg?.dailyCap !== undefined
          && bot.sentDate === dateKey(at) && bot.sentToday >= curCfg.dailyCap);
      const options = [];
      // 触发时刻小抖动防背作息表；落进静默推到静默结束不丢预约，
      // 推迟后保留同一份抖动（I线 P2）：不许全挤在静默结束
      // 整点（如 07:00:00）一起响，作息表照样背得出来。
      const settle = (base, key, maxJitter = 20 * 60e3) => {
        const jitter = jitterMsFor(key, maxJitter);
        const pushed = pushOutOfQuiet(base + jitter, settings);
        return pushed === base + jitter ? pushed : pushed + jitter;
      };
      if (!curOff && settings.signals.idle && bot.lastChatAt > 0) {
        const threshold = idleAfterForIntimacy(settings.idleAfterMs, input.intimacyLevel)
          * Math.min(3, 1 + bot.idleStreak);
        const base = Math.max(at + 60e3, bot.lastChatAt + threshold);
        const fireAt = settle(base, `${currentId}:idle:${dateKey(base)}`);
        if (!bot.sentKeys.includes(`idle:${dateKey(fireAt)}`)) {
          options.push({ signal: 'idle', fireAt, personaId: currentId,
            mode: input.mode, intimacyLevel: input.intimacyLevel, hook: input.hook,
            emotion: input.emotion ?? null, emotionMood: input.emotionMood ?? null });
        }
      }
      // 被冷落的非当前形象：App 被杀后她也能久未聊叫你（克制阈值，
      // 已逾期则 15 分钟后起抖动，不立刻砸脸；总账上限上面已闸）
      if (settings.haremIdle && settings.signals.idle) {
        for (const cand of (Array.isArray(input.harem) ? input.harem : [])) {
          const c = typeof cand === 'string' ? { personaId: cand } : cand;
          if (!c?.personaId) continue;
          const pid = friendIdOf(c.personaId);
          if (pid === currentId) continue;
          const herCfg = settings.friends[pid];
          if (herCfg?.enabled === false || herCfg?.muted || c.muted === true) continue;
          const her = state.bots[pid];
          if (!her?.lastChatAt) continue;
          const threshold = haremIdleAfterMs(settings.idleAfterMs, c.intimacyLevel)
            * Math.min(3, 1 + (her.idleStreak || 0));
          const base = Math.max(at + 15 * 60e3, her.lastChatAt + threshold);
          const fireAt = settle(base, `${pid}:idle:${dateKey(base)}`);
          if ((her.sentKeys || []).includes(`idle:${dateKey(fireAt)}`)) continue;
          // 她自己心情随候选走（J线 P2）：预约文案不串当前形象
          options.push({ signal: 'idle', fireAt, personaId: pid, harem: true,
            friendName: c.friendName || c.name,
            mode: c.mode, intimacyLevel: c.intimacyLevel, hook: c.hook,
            emotion: c.emotion ?? null, emotionMood: c.emotionMood ?? null });
        }
      }
      if (!curOff && settings.signals['late-night'] && settings.quietStart > 0) {
        const d = new Date(at);
        const fire = new Date(d.getFullYear(), d.getMonth(), d.getDate(),
          settings.quietStart - 1, 30).getTime();
        const base = fire > at ? fire : fire + 24 * 3600e3;
        // 催睡窗口内抖动（22:30 起 20 分钟内），不越进静默
        const fireAt = base + jitterMsFor(`${currentId}:late-night:${dateKey(base)}`);
        if (bot.lastChatAt && at - bot.lastChatAt < 3 * 3600e3
          && !bot.sentKeys.includes(`late-night:${dateKey(fireAt)}`)) {
          options.push({ signal: 'late-night', fireAt, personaId: currentId,
            mode: input.mode, intimacyLevel: input.intimacyLevel, hook: input.hook,
            emotion: input.emotion ?? null, emotionMood: input.emotionMood ?? null });
        }
      }
      // 时段情境预约只作兜底：原生只有一个预约槽，idle/催睡优先，
      // 没有这两路时才预约下一个饭点/下班窗口（App 被杀也能关心）。
      if (!curOff && !options.length && settings.signals['time-context'] && bot.lastChatAt > 0) {
        const win = nextTimeContextWindow(at);
        if (win) {
          const fireAt = settle(win.fireAt,
            `${currentId}:time:${dateKey(win.fireAt)}:${win.kind}`, 15 * 60e3);
          if (!bot.sentKeys.includes(`time:${dateKey(fireAt)}:${win.kind}`)) {
            options.push({ signal: 'time-context', fireAt, timeKind: win.kind,
              personaId: currentId, mode: input.mode,
              intimacyLevel: input.intimacyLevel, hook: input.hook,
              emotion: input.emotion ?? null, emotionMood: input.emotionMood ?? null });
          }
        }
      }
      options.sort((a, b) => a.fireAt - b.fireAt);
      if (!options.length) return null;
      const pick = options[0];
      const { title, body } = copyFor(pick.signal, {
        persona: pick.personaId,
        personaName: pick.friendName || input.friendName,
        mode: pick.mode, now: pick.fireAt,
        timeKind: pick.timeKind,
      });
      return { ...pick, title, body };
    },
    /**
     * 预约文案模型版：nextWake 定时刻/信号，大模型按触发时刻
     * 场景写文案；失败回落模板并带 source 明说。App 被杀后原生
     * 直接投递这句，所以生成发生在预约时（装配层 fire-and-forget）。
     */
    async nextWakeAsync(input = {}) {
      const wake = this.nextWake(input);
      if (!wake || typeof generateLine !== 'function') {
        return wake ? { ...wake, source: 'fallback' } : null;
      }
      const wakePersona = wake.personaId || input.persona;
      const herBot = loadState().bots[friendIdOf(wakePersona)];
      const { facts, mustInclude } = factsFor(wake.signal, {
        timeKind: wake.timeKind, now: wake.fireAt,
        idleHours: herBot?.lastChatAt ? (wake.fireAt - herBot.lastChatAt) / 3600e3 : null,
      });
      const gen = await generateLine({
        personaId: wakePersona, mode: wake.mode || input.mode,
        scene: `proactive-${wake.signal}`,
        facts: `${facts}；${aliveFacts(wakePersona, new Date(wake.fireAt))}`,
        hook: hookParts(wake.hook ?? input.hook).text,
        hookMeta: hookParts(wake.hook ?? input.hook).meta,
        intimacyLevel: wake.intimacyLevel ?? input.intimacyLevel,
        // 心情归预约的那位（J线 P2）：harem 候选自带才用自带的，
        // 当前形象心情不串给她；没有就空着不编。
        emotion: wake.emotion?.moodLabel || wake.emotionMood || '',
        fallback: wake.body, maxChars: 90, mustInclude,
      });
      // 出口复查：生成期间暂停/私密/切形象，预约整条作废不落原生；
      // guard 抛错 fail-closed 同样作废。
      let guard = null;
      try {
        guard = typeof input.guardExit === 'function' ? input.guardExit(friendIdOf(wakePersona)) : null;
      } catch { return null; }
      if (guard && guard.ok === false) return null;
      if (!loadSettings().enabled || this.isPausedToday()) return null;
      return { ...wake, body: gen.text, source: gen.source };
    },
    /** 一键暂停今天（用户级）；跨日自动恢复。暂停窗内（今天）
     *  到期的预约账清掉（装配层同步取消原生）；明天及以后才
     *  到期的预约保留账+原生（暂停跨日自动恢复，不误清明日
     *  09:00 的预约，I线 P1）。 */
    /** 返回 {ok, pausedDate, retainedWake}：落盘回读验证。 */
    pauseToday(at = now()) {
      const s = loadState();
      s.pausedDate = dateKey(at);
      const d = new Date(at);
      const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const retainedWake = !!(s.pendingWake && s.pendingWake.fireAt >= tomorrow);
      if (!retainedWake) s.pendingWake = null;
      const wrote = saveState(s);
      const ok = wrote !== false && loadState().pausedDate === s.pausedDate;
      return { ok, pausedDate: s.pausedDate, retainedWake };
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
     * 通知频率账（设置明示）：今天已发几次/上限、距下次最早、
     * 静默时段、暂停态。nextEarliestAt=null 表示关着。
     */
    ledger(at = now()) {
      const settings = loadSettings();
      const s = loadState();
      const today = dateKey(at);
      const sentToday = s.sentDate === today ? s.sentToday : 0;
      const pausedToday = s.pausedDate === today;
      const hour = new Date(at).getHours();
      const quiet = inQuietHours(hour, settings);
      const d = new Date(at);
      const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      let nextEarliestAt = null;
      if (settings.enabled) {
        if (pausedToday || sentToday >= settings.dailyCap) {
          // 次日静默结束（07:00）后才可能发，不报午夜假时刻
          nextEarliestAt = pushOutOfQuiet(tomorrow, settings);
        } else {
          const earliest = s.lastSentAt ? s.lastSentAt + settings.minGapMs : at;
          nextEarliestAt = pushOutOfQuiet(Math.max(at, earliest), settings);
        }
      }
      const byFriend = {};
      for (const [fid, b] of Object.entries(s.bots || {})) {
        const cfg = settings.friends[fid]
          || { enabled: true, dailyCap: null, muted: false };
        byFriend[fid] = {
          sentToday: b.sentDate === today ? (b.sentToday || 0) : 0,
          dailyCap: cfg.dailyCap, enabled: cfg.enabled, muted: cfg.muted,
        };
      }
      return {
        enabled: settings.enabled, pausedToday, sentToday, byFriend,
        dailyCap: settings.dailyCap, capScope: 'all-bots', highValueExtra: 2,
        remaining: Math.max(0, settings.dailyCap - sentToday),
        lastSentAt: s.lastSentAt, nextEarliestAt,
        quietStart: settings.quietStart, quietEnd: settings.quietEnd,
        inQuiet: quiet,
      };
    },
    /**
     * 记下已预约的原生关怀（装配层 scheduleCare 成功后调用）：
     * App 被杀触发时只有系统通知，文案先存账，回 App 后
     * drainFiredWake 取出落进对应 bot 聊天流，不蒸发。
     */
    noteScheduledWake(wake, personaId) {
      if (!wake || !Number.isFinite(wake.fireAt) || !wake.body) return null;
      const s = loadState();
      const pid = friendIdOf(wake.personaId || personaId);
      s.pendingWake = {
        id: `care-wake-${pid}-${wake.signal}-${wake.fireAt}`,
        signal: wake.signal, fireAt: wake.fireAt,
        title: wake.title || '', body: wake.body,
        personaId: pid,
      };
      // 落盘回读验证：存不下 persisted:false 明说，装配层据此
      // 取消原生预约，不留「通知会响但回 App 落不了流」的孤账。
      const wrote = saveState(s);
      const persisted = wrote !== false
        && loadState().pendingWake?.id === s.pendingWake.id;
      return { ...s.pendingWake, persisted };
    },
    /** 预约取消/被新预约顶掉/私密开启：清掉待触发账（不落流、不计数）。
     *  只许显式取消通路用（原生同步取消）；drain 通路走
     *  dropFiredWake，未到期不误清。 */
    dropPendingWake() {
      const s = loadState();
      if (s.pendingWake) { s.pendingWake = null; saveState(s); }
    },
    /** 待触发预约账原样看（未到期也看）：装配层判断暂停时
     *  明日预约是否保留、要不要取消原生。 */
    peekPendingWake() {
      return loadState().pendingWake;
    },
    /**
     * drain 只 drop 已到期预约（I线 P1）：暂停/私密时到点的
     * 预约不落流不计数清账；未到期的保留账（原生还 armed，
     * 暂停跨日恢复/私密关闭后照常触发落流），不误清。
     * 返回是否真清掉（落盘失败 false，账还在下次再对）。
     */
    dropFiredWake(at = now()) {
      const s = loadState();
      if (!s.pendingWake || s.pendingWake.fireAt > at) return false;
      s.pendingWake = null;
      return saveState(s) !== false;
    },
    /**
     * peek 已到点触发的预约关怀：只看不清账不计数。装配层先
     * 落聊天流，成功才 ackFiredWake 清账计数；落流失败账留着
     * 下次重试，不蒸发不误计数（ack 顺序守卫）。
     */
    peekFiredWake(at = now()) {
      const wake = loadState().pendingWake;
      return wake && wake.fireAt <= at ? wake : null;
    },
    /** ack 已落流的预约关怀：清账+计入当日通知账+bot 日志+未读+1。 */
    ackFiredWake(wakeId, at = now()) {
      const s = loadState();
      const wake = s.pendingWake;
      if (!wake || wake.fireAt > at) return null;
      if (wakeId && wake.id !== wakeId) return null;
      s.pendingWake = null;
      const { bot } = botOf(s, wake.personaId);
      const fireDate = dateKey(wake.fireAt);
      if (s.sentDate !== fireDate) {
        // 跨日触发：账归触发日；若已是新的一天不污染今天的计数
        if (fireDate === dateKey(at)) { s.sentDate = fireDate; s.sentToday = 0; }
      }
      if (fireDate === dateKey(at)) s.sentToday += 1;
      s.lastSentAt = Math.max(s.lastSentAt, wake.fireAt);
      bot.log = [...bot.log, { id: wake.id, at: wake.fireAt,
        personaId: wake.personaId, signal: wake.signal, title: wake.title,
        body: wake.body, delivered: 'native-wake', source: 'scheduled' }].slice(-50);
      s.unread = { ...(s.unread || {}),
        [wake.personaId]: ((s.unread || {})[wake.personaId] || 0) + 1 };
      // 落盘回读验证：清账/计数没存上 persisted:false 明说，
      // 账还留着（旧 pendingWake 还在盘上），下次 drain 再对
      // 一次（落流按 id 去重，不重复落两条），不假装清了。
      const wrote = saveState(s);
      const persisted = wrote !== false && loadState().pendingWake === null;
      return { ...wake, persisted };
    },
    /** 兼容旧口径：peek+ack 一步（新装配层走 peek→落流→ack）。
     *  暂停今天查：暂停期间到点的预约不落流不计数，账清掉
     *  （通知原生可能已响，落流这步尊重暂停，不事后补塞）。 */
    drainFiredWake(at = now()) {
      if (loadState().pausedDate === dateKey(at)) {
        this.dropFiredWake(at); // 只清已到期，未到期保留账不误清
        return null;
      }
      const wake = this.peekFiredWake(at);
      return wake ? this.ackFiredWake(wake.id, at) : null;
    },
    /** 未读主动账：noteUnread（问候卡落流）/ unreadCounts / clearUnread（读后清）。 */
    noteUnread(personaId) {
      // friendIdOf 原样分账（含 custom_ 自定义好友，线 D 加好友招呼
      // 未读不记到小桃头上；线 E 真源 superset D 的 custom_ 直通）。
      const id = friendIdOf(personaId);
      const s = loadState();
      s.unread = { ...(s.unread || {}), [id]: ((s.unread || {})[id] || 0) + 1 };
      saveState(s);
      return s.unread[id];
    },
    unreadCounts() {
      const byBot = { ...(loadState().unread || {}) };
      return { byBot, total: Object.values(byBot).reduce((n, v) => n + v, 0) };
    },
    clearUnread(personaId) {
      const s = loadState();
      if (!s.unread || !Object.keys(s.unread).length) return;
      if (personaId) delete s.unread[friendIdOf(personaId)];
      else s.unread = {};
      saveState(s);
    },
    /** 私密清痕：删设置+状态两键。 */
    clearTraces() {
      kv.remove(PROACTIVE_SETTINGS_KEY);
      kv.remove(PROACTIVE_STATE_KEY);
    },
  };
}

/** 通知频率账一行人话（设置明示，低密度）。quiet:false 时
 *  不报静默段——两本账同屏时静默只报一遍（J线 P2，形象页
 *  问候账已报静默，通知账不再重复同一时段）。 */
export function formatProactiveLedger(ledger, at = Date.now(), { quiet: showQuiet = true } = {}) {
  if (!ledger?.enabled) return '主动通知关着';
  const quiet = showQuiet
    ? `${String(ledger.quietStart).padStart(2, '0')}:00–${String(ledger.quietEnd).padStart(2, '0')}:00 静默` : '';
  if (ledger.pausedToday) return '主动通知今天已暂停';
  const next = ledger.nextEarliestAt === null ? ''
    : ledger.nextEarliestAt <= at + 5 * 60000 ? '现在就可能发'
      : `下次最早${humanTime(ledger.nextEarliestAt, at)}发通知`;
  const today = ledger.sentToday > 0
    ? `主动通知今天发了 ${ledger.sentToday} 条` : '主动通知开着，今天还没发';
  return [today, next,
    quiet ? `深夜 ${quiet.replace(' 静默', '')} 不打扰` : '']
    .filter(Boolean).join(' · ');
}
