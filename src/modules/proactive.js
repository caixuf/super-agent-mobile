// proactive —— 主动关怀信号源（P0-③，后端 proactive 框架轻量移植）
//
// 后端框架：信号 → 审议 → 闸门 → 投递，默认关、授权审计。
// 手机轻量版同构：
//   signals   四路信号源：久未聊 idle / 提醒到期 reminder /
//             后台任务完成 task / 深夜情境 late-night（催睡）
//   deliberate 审议：多信号同时命中按优先级只选一条，不连发
//   gate      闸门：总开关（默认关）→ 分信号开关 → 深夜静默 →
//             每日上限 → 最小间隔 → 同信号同日去重
//   delivery  投递：本地通知（原生 Secretary.postCare，低打扰渠道）；
//             无原生桥时回落 App 内 toast 口径由调用方处理，本模块
//             只产决策并记审计账（log 上限 50，可查）。
//
// 边界：不操纵情感依赖——文案只惦记/提醒，不贬低现实关系、
// 不索取、不阻止离开；用户随时可关总开关/分信号，清痕删两键。
// 纯逻辑 + 注入 storage/now，Node 可测；通知投递注入 deliver。
import { normalizeMode, proactiveLine, resolvePersona } from './persona.js';

export const PROACTIVE_SETTINGS_KEY = 'sa_proactive_v1';
export const PROACTIVE_STATE_KEY = 'sa_proactive_state_v1';

export const PROACTIVE_SIGNALS = Object.freeze(['idle', 'reminder', 'task', 'late-night']);
// 审议优先级：要办的事 > 后台结果 > 催睡 > 想念
const PRIORITY = Object.freeze({ reminder: 0, task: 1, 'late-night': 2, idle: 3 });

export const PROACTIVE_DEFAULTS = Object.freeze({
  enabled: false, // 默认关，用户主动开（与 persona PROACTIVE_DEFAULT_ENABLED 同口径）
  signals: Object.freeze({ idle: true, reminder: true, task: true, 'late-night': true }),
  quietStart: 23, // 深夜静默 23:00–07:00（late-night 催睡在静默前 22:30 窗口发）
  quietEnd: 7,
  dailyCap: 3,
  minGapMs: 2 * 60 * 60 * 1000,
  idleAfterMs: 8 * 60 * 60 * 1000,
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

function clampHour(v, fallback) {
  return Number.isFinite(v) ? ((Math.floor(v) % 24) + 24) % 24 : fallback;
}

export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const signals = {};
  for (const id of PROACTIVE_SIGNALS) {
    signals[id] = s.signals?.[id] !== false; // 缺省开，总开关才是主闸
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
  };
}

/** 深夜静默判定：[quietStart, quietEnd) 跨夜区间；起止相同=不静默。 */
export function inQuietHours(hour, settings) {
  const { quietStart, quietEnd } = normalizeSettings(settings);
  if (quietStart === quietEnd) return false;
  const h = clampHour(hour, 12);
  return quietStart < quietEnd
    ? h >= quietStart && h < quietEnd
    : h >= quietStart || h < quietEnd;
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
  const name = p.name;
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
        body: mode === 'companion' ? `「${t}」到时间啦，别忘了哦` : `「${t}」到时间了`,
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
    default:
      return { title: name, body: '' };
  }
}

// ---------------------------------------------------------------- 信号源
// 每路信号产出候选 {signal, key, ctx} 或 null；key 用于同日去重。
function collectSignals(input, settings) {
  const { now, lastChatAt, reminders = [], taskEvent = null } = input;
  const hour = new Date(now).getHours();
  const out = [];

  // 提醒到期：已到期未处理（2 小时内）或 30 分钟内将到期，取最近一条
  const due = reminders
    .filter((r) => r && Number.isFinite(r.at) && r.status !== 'done' && r.status !== 'cancelled')
    .filter((r) => r.at <= now + 30 * 60 * 1000 && r.at >= now - 2 * 60 * 60 * 1000)
    .sort((a, b) => a.at - b.at)[0];
  if (due) out.push({ signal: 'reminder', key: `reminder:${due.id || due.at}`, reminder: due });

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

  // 久未聊：超过阈值且不在静默时段（静默由闸门统一拦，这里只产信号）
  if (Number.isFinite(lastChatAt) && lastChatAt > 0
    && now - lastChatAt >= settings.idleAfterMs) {
    out.push({ signal: 'idle', key: `idle:${dateKey(now)}` });
  }
  return out;
}

// ---------------------------------------------------------------- 引擎
export function createProactive({ storage, now = () => Date.now(), deliver = null } = {}) {
  const kv = adaptStorage(storage
    ?? (typeof localStorage !== 'undefined' ? localStorage : undefined));

  function loadSettings() {
    try { return normalizeSettings(JSON.parse(kv.get(PROACTIVE_SETTINGS_KEY) || 'null')); }
    catch { return normalizeSettings(null); }
  }
  function loadState() {
    try {
      const s = JSON.parse(kv.get(PROACTIVE_STATE_KEY) || 'null');
      if (s && typeof s === 'object') {
        return {
          lastChatAt: Number.isFinite(s.lastChatAt) ? s.lastChatAt : 0,
          lastSentAt: Number.isFinite(s.lastSentAt) ? s.lastSentAt : 0,
          sentDate: typeof s.sentDate === 'string' ? s.sentDate : '',
          sentToday: Number.isFinite(s.sentToday) ? s.sentToday : 0,
          sentKeys: Array.isArray(s.sentKeys) ? s.sentKeys.filter((k) => typeof k === 'string') : [],
          log: Array.isArray(s.log) ? s.log.slice(-50) : [],
        };
      }
    } catch { /* 脏数据回默认 */ }
    return { lastChatAt: 0, lastSentAt: 0, sentDate: '', sentToday: 0, sentKeys: [], log: [] };
  }
  function saveState(s) { kv.set(PROACTIVE_STATE_KEY, JSON.stringify(s)); }

  return {
    settings: loadSettings,
    updateSettings(patch) {
      const next = normalizeSettings({ ...loadSettings(), ...(patch || {}),
        signals: { ...loadSettings().signals, ...(patch?.signals || {}) } });
      kv.set(PROACTIVE_SETTINGS_KEY, JSON.stringify(next));
      return next;
    },
    /** 聊天活动打点：久未聊与深夜情境的信号源。 */
    noteChat(at = now()) {
      const s = loadState();
      s.lastChatAt = at;
      saveState(s);
    },
    state: loadState,
    /**
     * 评估一轮：input {reminders, taskEvent, persona, mode}
     * 返回决策 {send, signal?, title?, body?, reason}；send 时已投递
     * （deliver 注入）并记账。闸门拦截也记 reason 不记账（防刷屏审计只记投递）。
     */
    async evaluate(input = {}) {
      const at = Number.isFinite(input.now) ? input.now : now();
      const settings = loadSettings();
      if (!settings.enabled) return { send: false, reason: 'disabled' };

      const state = loadState();
      const today = dateKey(at);
      if (state.sentDate !== today) { state.sentDate = today; state.sentToday = 0; state.sentKeys = []; }

      const candidates = collectSignals(
        { now: at, lastChatAt: state.lastChatAt, reminders: input.reminders, taskEvent: input.taskEvent },
        settings,
      ).filter((c) => settings.signals[c.signal])
        .sort((a, b) => PRIORITY[a.signal] - PRIORITY[b.signal]);
      if (!candidates.length) return { send: false, reason: 'no-signal' };
      const pick = candidates[0];

      // 闸门：深夜静默（催睡窗口在静默前，天然不撞；其余一律拦）
      if (inQuietHours(new Date(at).getHours(), settings)) {
        return { send: false, reason: 'quiet-hours', signal: pick.signal };
      }
      if (state.sentKeys.includes(pick.key)) {
        return { send: false, reason: 'deduped', signal: pick.signal };
      }
      if (state.sentToday >= settings.dailyCap) {
        return { send: false, reason: 'daily-cap', signal: pick.signal };
      }
      if (state.lastSentAt && at - state.lastSentAt < settings.minGapMs) {
        return { send: false, reason: 'min-gap', signal: pick.signal };
      }

      const { title, body } = copyFor(pick.signal, {
        persona: input.persona, mode: input.mode, now: at,
        reminder: pick.reminder, task: pick.task, seed: input.seed,
      });
      let delivered = 'none';
      if (deliver) {
        try { delivered = await deliver({ signal: pick.signal, title, body }) || 'ok'; }
        catch { return { send: false, reason: 'deliver-failed', signal: pick.signal }; }
      }
      state.lastSentAt = at;
      state.sentToday += 1;
      state.sentKeys.push(pick.key);
      state.log = [...state.log, { at, signal: pick.signal, title, body, delivered }].slice(-50);
      saveState(state);
      return { send: true, signal: pick.signal, title, body, delivered, reason: 'sent' };
    },
    /** 私密清痕：删设置+状态两键。 */
    clearTraces() {
      kv.remove(PROACTIVE_SETTINGS_KEY);
      kv.remove(PROACTIVE_STATE_KEY);
    },
  };
}
