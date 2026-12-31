// M10 secretary —— 贴身秘书（后端/原生桥，2026-12-21 新增模块线）
//
// 定位（用户拍板）：「app 就主要是能力范围内都能干嘛，让用户当成贴身秘书」。
// 本模块是秘书的本地引擎：提醒/日程、任务跟进与「需要你」确认队列、快速捕获、
// 拍照记事（附件+OCR 接口）、语音输入/播报接口、位置提醒、通知汇总。
// 前端组件不在本线范围；本模块只给契约 API，组件按 API 接。
//
// 诚实边界（不假装）：
// - 无原生桥（浏览器/插件未注册）时提醒只在 App 打开时 tick 触发，syncNativeAlarms
//   明说 mode:'in-app-only'；绝不宣称已设系统闹钟。
// - OCR 本机无离线引擎（ML Kit 需新增依赖，离线 Maven 未预取）：ocrStatus 明说
//   'unavailable'，只留注入式 adapter 契约（主机/视觉模型后续接），不编造识别文本。
// - 地理围栏走 Android 框架 LocationManager proximity alert（无 GMS 依赖），
//   精度/耗电弱于 Play Services geofencing；无桥时围栏只是本地记录、不会触发，明说。
// - 通知监听是特殊权限（系统设置手动开），默认只汇总计数；内容捕获默认关、
//   且只对用户 allowlist 的 App 存标题/正文（截断+脱敏+7 天滚动删除），永不上传。
// - 权限逐项申请、用途明说、拒绝降级（见 PERMISSION_CATALOG.degrade），不打包索要。
//
// 依赖：只依赖 errors.js（冻结契约）。存储/原生/OCR/记忆落点全部注入，
// 避免与 M1/M4/M8 并行线耦合；secretary/* 错误码已于集成收口并入
// errors.js 冻结枚举，SECRETARY_ERR 为其别名（SecretaryError extends SaError）。
import { SaError, ERR } from './errors.js';
// M8 单一真相源：secret 判据 + 私密闸（llm_cfg.privateMode，语音/TTS
// 系统服务出站面同闸，R5 P1 E3；不自持第二份私密开关状态）。
import { isSecretLike, privateModeGateState } from './security.js';

export const SECRETARY_ERR = Object.freeze({
  INVALID: ERR.SECRETARY_INVALID,
  INVALID_TIME: ERR.SECRETARY_INVALID_TIME,
  NOT_FOUND: ERR.SECRETARY_NOT_FOUND,
  BAD_TRANSITION: ERR.SECRETARY_BAD_TRANSITION,
  ALREADY_DECIDED: ERR.SECRETARY_ALREADY_DECIDED,
  CONFIRM_REQUIRED: ERR.SECRETARY_CONFIRM_REQUIRED,
  PERMISSION_DENIED: ERR.SECRETARY_PERMISSION_DENIED,
  NATIVE_UNAVAILABLE: ERR.SECRETARY_NATIVE_UNAVAILABLE,
  OCR_UNAVAILABLE: ERR.SECRETARY_OCR_UNAVAILABLE,
  SPEECH_UNAVAILABLE: ERR.SECRETARY_SPEECH_UNAVAILABLE,
  STORE_CORRUPT: ERR.SECRETARY_STORE_CORRUPT,
  QUOTA: ERR.SECRETARY_QUOTA,
  // 未 load 写守卫专用码（R3 P2）：已并入 errors.js 冻结枚举，单一来源。
  NOT_LOADED: ERR.SECRETARY_NOT_LOADED,
});

export class SecretaryError extends SaError {
  constructor(code, message, opts = {}) {
    super(code, message, opts);
    this.name = 'SecretaryError';
  }
}

const fail = (code, msg, opts) => { throw new SecretaryError(code, msg, opts); };

export const SECRETARY_LIMITS = Object.freeze({
  reminders: 500, tasks: 1000, captures: 500, confirmations: 200,
  attachments: 500, geofences: 50, notifications: 500, audit: 200,
  titleChars: 120, textChars: 4000, noteChars: 1000,
  snoozeMaxMinutes: 24 * 60, snoozeMaxCount: 20,
  notificationRetentionMs: 7 * 24 * 3600 * 1000,
  captureDedupeWindowMs: 10 * 60 * 1000,
  // 语音当场确认证据有效窗（R6 E2）：确认后 60 秒内用一次，过期/重放作废。
  speechConfirmWindowMs: 60 * 1000,
});

export const STORE_KEY = 'sa_secretary_v1';
export const STORE_QUARANTINE_KEY = 'sa_secretary_v1_quarantine';

// ---------------------------------------------------------------- 权限目录
// 逐项申请：permissionPlan 保证一次只申请一项；special 类只能跳系统设置，
// 不存在运行时弹窗，文案必须提前跟用户说清。degrade = 拒绝后还能怎么用。
export const PERMISSION_CATALOG = Object.freeze([
  Object.freeze({
    id: 'notifications', kind: 'runtime', android: ['android.permission.POST_NOTIFICATIONS'],
    title: '通知', purpose: '提醒到点时弹通知叫你；不发营销、不推广告',
    when: '第一次创建提醒时', degrade: '提醒仍保存，App 打开时会显示到期，但后台不会叫你',
  }),
  Object.freeze({
    id: 'exact-alarm', kind: 'special', android: ['android.permission.SCHEDULE_EXACT_ALARM'],
    title: '精确闹钟', purpose: '让提醒在设定分钟准时响，而不是被系统省电推迟',
    when: '第一次创建提醒且系统要求时（跳系统设置手动开）',
    degrade: '改用非精确闹钟，可能迟到几分钟；App 内到期显示不受影响',
  }),
  Object.freeze({
    id: 'microphone', kind: 'runtime', android: ['android.permission.RECORD_AUDIO'],
    title: '麦克风', purpose: '语音速记：说一句话记成事项；只在你点语音时用，不后台录音',
    when: '你点开启或第一次用语音速记时', degrade: '语音速记不可用，打字记事照常；可去系统设置里再开',
  }),
  Object.freeze({
    id: 'camera', kind: 'runtime', android: ['android.permission.CAMERA'],
    title: '相机', purpose: '拍照记事：拍票据、白板、包裹面单记下来；只在你点拍照时用',
    when: '你点开启或第一次拍照记事时', degrade: '不能直接拍，可从相册选图或分享图片进来；可去系统设置里再开',
  }),
  Object.freeze({
    id: 'location', kind: 'runtime',
    android: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
    title: '位置（使用时）', purpose: '到家/到公司附近时提醒你带东西、办事情；只做围栏判断，不记录轨迹',
    when: '第一次设置位置提醒时', degrade: '位置提醒不会触发，时间提醒照常',
  }),
  Object.freeze({
    id: 'location-background', kind: 'runtime', android: ['android.permission.ACCESS_BACKGROUND_LOCATION'],
    title: '位置（后台）', purpose: 'App 没打开时也能在到达地点时提醒；这是最敏感的一项，单独申请',
    when: '已给「使用时位置」且你明确要后台触发时，单独再申请',
    degrade: '只有打开 App 时才检查位置，路过地点不会主动提醒',
    requires: 'location',
  }),
  Object.freeze({
    id: 'calendar', kind: 'runtime', android: ['android.permission.READ_CALENDAR'],
    title: '本地日历', purpose: '读今日日程与下一场会议，提前预告、聊天时知道你忙不忙；只读不改',
    when: '你打开「日历情境」时单独申请', degrade: '没有日程预告，提醒与聊天照常',
    privacy: '日程只在手机本地读、本地摘要；聊天情境只带下一场标题与时间给你的模型，不上传日历库。',
  }),
  Object.freeze({
    id: 'sms', kind: 'runtime', android: ['android.permission.READ_SMS'],
    title: '短信摘要', purpose: '本地识别快递/账单/重要短信并提醒你看；验证码只提示有、不显示内容',
    when: '你打开「短信情境」时单独申请，这是敏感权限，不想给完全没问题',
    degrade: '没有短信提醒，其余秘书功能不受影响',
    privacy: '短信只在手机本地分类计数，正文与验证码永不上传、永不进模型上下文；摘要只说类别。',
  }),
  Object.freeze({
    id: 'notification-listener', kind: 'special', android: [],
    title: '通知读取', purpose: '把各 App 通知汇总成一份简报（快递/会议/账单），省得逐个翻',
    when: '你主动打开「通知汇总」时（跳系统设置手动开，系统会二次警告）',
    degrade: '没有通知汇总，其余秘书功能不受影响',
    privacy: '默认只统计每个 App 几条、不存内容；内容捕获默认关，开了也只存你 allowlist 的 App、'
      + '标题正文截断并脱敏验证码/密钥形态、7 天自动删、只存本机加密区、永不上传。'
      + '这是 Android 最敏感权限之一，不想给完全没问题。',
  }),
  Object.freeze({
    id: 'boot', kind: 'install', android: ['android.permission.RECEIVE_BOOT_COMPLETED'],
    title: '开机恢复提醒', purpose: '手机重启后把已设提醒重新挂上系统闹钟，不用你打开 App',
    when: '安装时自动授予，无弹窗', degrade: '重启后要打开一次 App 提醒才会恢复',
  }),
]);

const PERM_BY_ID = new Map(PERMISSION_CATALOG.map((p) => [p.id, p]));

/** 逐项申请计划：返回有序单项步骤；background location 必须排在 location 之后。 */
export function permissionPlan(ids) {
  if (!Array.isArray(ids) || ids.length === 0) fail(SECRETARY_ERR.INVALID, '权限计划不能为空');
  const seen = new Set(); const steps = [];
  for (const id of ids) {
    const p = PERM_BY_ID.get(id);
    if (!p) fail(SECRETARY_ERR.INVALID, `未知权限: ${id}`);
    if (seen.has(id)) continue;
    seen.add(id);
    steps.push({ id: p.id, kind: p.kind, title: p.title, purpose: p.purpose, degrade: p.degrade,
      ...(p.privacy ? { privacy: p.privacy } : {}), oneAtATime: true });
  }
  steps.sort((a, b) => (a.id === 'location-background' ? 1 : 0) - (b.id === 'location-background' ? 1 : 0));
  return steps;
}

/** grantedMap: {id:'granted'|'denied'|'unknown'} → 每项状态 + 降级说明（拒绝不装没事）。 */
export function assessPermissions(grantedMap = {}) {
  return PERMISSION_CATALOG.map((p) => {
    const status = p.kind === 'delegated' ? 'not-required' : (grantedMap[p.id] || 'unknown');
    return { id: p.id, title: p.title, kind: p.kind, status,
      purpose: p.purpose, degrade: (status === 'granted' || status === 'not-required') ? null : p.degrade,
      ...(p.privacy ? { privacy: p.privacy } : {}) };
  });
}

// ---------------------------------------------------------------- 基础工具
let fallbackSeq = 0;
const defaultId = (prefix) => `${prefix}${Date.now().toString(36)}${(fallbackSeq++).toString(36)}`
  + Math.random().toString(36).slice(2, 8);

export function hashText(s) { // cyrb53，非密码学，只作去重键
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57; const str = String(s);
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

// secret 判据单源 M8 security.isSecretLike（原 SECRET_PATTERNS 补充表
// 已并入 M8 SECRET_SUPPLEMENT_RES，R3 P1）；redactSensitive 是脱敏
// 替换表（打码口径）而非判据表，保留本地。
export const isSecretLikeText = (t) => isSecretLike(String(t || ''));

/** 通知/捕获摘要脱敏：验证码、密钥形态一律打码，摘要里不留可直接使用的凭据。 */
export function redactSensitive(text) {
  return String(text || '')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-***')
    .replace(/\b(api[_-]?key|token|secret)\s*[:=]\s*\S+/gi, '$1=***')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/g, 'Bearer ***')
    .replace(/(验证码|校验码|动态码|otp|code)[^\d]{0,6}(\d{4,8})/gi, '$1 ***')
    .replace(/(密码|password)\s*[:：=]\s*\S+/gi, '$1=***');
}

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
function requireText(v, max, label) {
  const t = clean(v, max);
  if (!t) fail(SECRETARY_ERR.INVALID, `${label}不能为空`);
  return t;
}
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------------------------------------------------------------- 提醒规则
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
function parseTimeOfDay(time) {
  const m = TIME_RE.exec(String(time || ''));
  if (!m) fail(SECRETARY_ERR.INVALID_TIME, `时间格式应为 HH:mm，收到: ${time}`);
  return { h: Number(m[1]), min: Number(m[2]) };
}

export function validateRule(rule) {
  if (!rule || typeof rule !== 'object') fail(SECRETARY_ERR.INVALID, '提醒规则不能为空');
  switch (rule.type) {
    case 'once':
      if (!isFiniteNum(rule.at)) fail(SECRETARY_ERR.INVALID_TIME, '一次性提醒需要 at（ms 时间戳）');
      return { type: 'once', at: rule.at };
    case 'daily': parseTimeOfDay(rule.time); return { type: 'daily', time: rule.time };
    case 'weekly': {
      parseTimeOfDay(rule.time);
      const days = [...new Set(rule.weekdays || [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      if (!days.length) fail(SECRETARY_ERR.INVALID, '每周提醒需要 weekdays（0=周日..6=周六）');
      return { type: 'weekly', time: rule.time, weekdays: days.sort() };
    }
    case 'monthly': {
      parseTimeOfDay(rule.time);
      if (!Number.isInteger(rule.day) || rule.day < 1 || rule.day > 31) {
        fail(SECRETARY_ERR.INVALID, '每月提醒需要 day（1..31，月末自动钳到最后一天）');
      }
      return { type: 'monthly', time: rule.time, day: rule.day };
    }
    case 'interval': {
      if (!isFiniteNum(rule.everyMs) || rule.everyMs < 60_000) {
        fail(SECRETARY_ERR.INVALID, '间隔提醒 everyMs 至少 60000（1 分钟，防闹钟风暴）');
      }
      const anchorAt = isFiniteNum(rule.anchorAt) ? rule.anchorAt : null;
      return { type: 'interval', everyMs: rule.everyMs, anchorAt };
    }
    default: fail(SECRETARY_ERR.INVALID, `未知提醒类型: ${rule.type}`);
  }
}

/** 严格大于 afterMs 的下一次触发（本地时区语义）；once 已过返回 null。 */
export function nextOccurrence(ruleInput, afterMs) {
  const rule = validateRule(ruleInput);
  if (!isFiniteNum(afterMs)) fail(SECRETARY_ERR.INVALID_TIME, 'afterMs 必须是时间戳');
  if (rule.type === 'once') return rule.at > afterMs ? rule.at : null;
  if (rule.type === 'interval') {
    const anchor = rule.anchorAt ?? afterMs;
    if (anchor > afterMs) return anchor;
    const k = Math.floor((afterMs - anchor) / rule.everyMs) + 1;
    return anchor + k * rule.everyMs;
  }
  const { h, min } = parseTimeOfDay(rule.time);
  const at = (d) => { const x = new Date(d); x.setHours(h, min, 0, 0); return x.getTime(); };
  if (rule.type === 'daily') {
    const today = at(afterMs);
    return today > afterMs ? today : at(afterMs + 24 * 3600 * 1000);
  }
  if (rule.type === 'weekly') {
    for (let i = 0; i <= 7; i++) {
      const cand = at(afterMs + i * 24 * 3600 * 1000);
      if (cand > afterMs && rule.weekdays.includes(new Date(cand).getDay())) return cand;
    }
    return null; // 不可达：weekdays 非空时 8 天内必命中
  }
  // monthly：逐月找，day 超月末钳到最后一天（如 31 号 → 2 月 28/29）
  const base = new Date(afterMs);
  for (let i = 0; i <= 13; i++) {
    const y = base.getFullYear(); const mo = base.getMonth() + i;
    const lastDay = new Date(y, mo + 1, 0).getDate();
    const cand = new Date(y, mo, Math.min(rule.day, lastDay), h, min, 0, 0).getTime();
    if (cand > afterMs) return cand;
  }
  return null;
}

// ---------------------------------------------------------------- 捕获意图解析
// 只做有限、确定性的中文时间短语解析，产出「建议」进确认队列，绝不擅自建提醒。
export function parseCaptureIntent(text, now = Date.now()) {
  const t = String(text || '');
  const rel = /(\d+|[一二两三四五六七八九十半])\s*(分钟|小时)后/.exec(t)
    || /过\s*(\d+|[一二两三四五六七八九十半])\s*(分钟|小时)/.exec(t);
  if (rel) {
    const cn = { 一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,半:0.5 };
    const n = /^\d+$/.test(rel[1]) ? Number(rel[1]) : cn[rel[1]];
    const at = now + n * (rel[2] === '小时' ? 3600e3 : 60e3);
    return { kind: 'reminder-candidate', explicitTime: true, suggestion: { rule: { type: 'once', at }, at } };
  }
  const dayOffset = /后天/.test(t) ? 2 : /明天|明早|明晚/.test(t) ? 1 : /今晚|今早|今天|下午|晚上|上午/.test(t) ? 0 : null;
  const weekday = /周([一二三四五六日天])|星期([一二三四五六日天])/.exec(t);
  let h = null; let min = 0;
  const hm = /(\d{1,2})[:：](\d{2})/.exec(t);
  const cn = /(\d{1,2})\s*点(半|一刻|三刻|\d{1,2}分)?/.exec(t);
  const cnHour = /([一二两三四五六七八九十]{1,3})\s*点(半|一刻|三刻)?/.exec(t);
  if (hm) { h = Number(hm[1]); min = Number(hm[2]); }
  else if (cn) { h = Number(cn[1]); min = cn[2] === '半' ? 30 : cn[2] === '一刻' ? 15 : cn[2] === '三刻' ? 45 : cn[2] ? Number(cn[2].replace('分','')) : 0; }
  else if (cnHour) {
    const map = { 一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,十一:11,十二:12 };
    h = map[cnHour[1]] ?? null;
    min = cnHour[2] === '半' ? 30 : cnHour[2] === '一刻' ? 15 : cnHour[2] === '三刻' ? 45 : 0;
  }
  if (h !== null && (h > 23 || min > 59)) return { kind: 'note', suggestion: null, reason: '时间不合法' };
  if (h !== null && /下午|晚上|今晚|明晚/.test(t) && h < 12) h += 12;
  if (dayOffset === null && !weekday && h === null) return { kind: 'note', suggestion: null };
  const d = new Date(now);
  if (weekday) {
    const map = { 一:1,二:2,三:3,四:4,五:5,六:6,日:0,天:0 };
    const target = map[weekday[1] || weekday[2]];
    let add = (target - d.getDay() + 7) % 7;
    if (/下周|下星期/.test(t)) {
      const toNextMonday = ((8 - d.getDay()) % 7) || 7;
      add = toNextMonday + ((target + 6) % 7);
    }
    d.setDate(d.getDate() + add);
  } else d.setDate(d.getDate() + (dayOffset ?? 0));
  d.setHours(h ?? 9, min, 0, 0);
  let at = d.getTime();
  if (at <= now && weekday) at += 7 * 24 * 3600 * 1000;
  else if (at <= now && dayOffset === null) at += 24 * 3600 * 1000;
  if (at <= now) return { kind: 'note', suggestion: null, reason: '解析出的时间已过去，不建议建提醒' };
  return { kind: 'reminder-candidate', explicitTime: h !== null,
    suggestion: { rule: { type: 'once', at }, at } };
}

// ---------------------------------------------------------------- 通知汇总
const NOTIF_PRIORITY = [
  [/快递|包裹|取件|驿站|外卖|骑手/, '物流'],
  [/会议|日程|开会|面试|航班|高铁|火车/, '日程'],
  [/账单|还款|扣款|到账|转账|支付/, '账单'],
  [/验证码|校验码/, '验证码（已打码）'],
];
export function summarizeNotifications(items, { now = Date.now(), sinceMs = null } = {}) {
  const list = (items || []).filter((n) => n && (sinceMs === null || (n.postedAt || 0) >= sinceMs));
  const byApp = new Map(); const highlights = [];
  for (const n of list) {
    const app = clean(n.appLabel || n.packageName || '未知应用', 60) || '未知应用';
    const bucket = byApp.get(app) || { app, count: 0, latestAt: 0 };
    bucket.count++; bucket.latestAt = Math.max(bucket.latestAt, n.postedAt || 0);
    byApp.set(app, bucket);
    const text = redactSensitive(`${n.title || ''} ${n.text || ''}`).trim();
    const hit = NOTIF_PRIORITY.find(([re]) => re.test(text));
    if (hit && text) highlights.push({ app, category: hit[1], summary: text.slice(0, 80), postedAt: n.postedAt || now });
  }
  highlights.sort((a, b) => b.postedAt - a.postedAt);
  return {
    total: list.length,
    // 数据真源时间（最新一条通知的 postedAt），非构造时间——装配层签名去重
    // 靠它判脏，用 Date.now() 会恒脏全量重建（FE 工程 N4）。无数据为 null。
    updatedAt: list.length ? Math.max(...list.map((n) => n.postedAt || 0)) || null : null,
    byApp: [...byApp.values()].sort((a, b) => b.count - a.count || b.latestAt - a.latestAt),
    highlights: highlights.slice(0, 20),
    note: '汇总只在本机生成；验证码/密钥形态已打码；无内容捕获权限时只有计数、没有摘要。',
  };
}

// ---------------------------------------------------------------- 状态机定义
export const TASK_TRANSITIONS = Object.freeze({
  inbox: Object.freeze(['todo', 'doing', 'cancelled']),
  todo: Object.freeze(['doing', 'waiting', 'needs_you', 'done', 'cancelled']),
  doing: Object.freeze(['todo', 'waiting', 'needs_you', 'done', 'cancelled']),
  waiting: Object.freeze(['doing', 'needs_you', 'done', 'cancelled']),
  needs_you: Object.freeze(['todo', 'doing', 'waiting', 'done', 'cancelled']),
  done: Object.freeze(['todo']),       // reopen
  cancelled: Object.freeze(['todo']),  // reopen
});

function emptyState() {
  return { schema: 1, reminders: [], tasks: [], confirmations: [], captures: [],
    attachments: [], geofences: [], notifications: [],
    notificationPrefs: { contentCapture: false, allowlist: [] },
    audit: [], lastError: null };
}

export const SECRETARY_SCHEMA_VERSION = 1;

/**
 * schema 迁移入口（R2 P0-2 预留）：load 一律经此，未来升版在此逐级迁移，
 * 不认识的未来版本抛错走隔离+禁写，绝不拿空状态覆盖新版数据。
 * v0（无 schema 字段的早期形状）补齐缺省字段升 v1；v1 原样校验。
 */
export function migrateSecretaryState(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail(SECRETARY_ERR.STORE_CORRUPT, '秘书数据不是对象，无法迁移');
  }
  const schema = parsed.schema ?? 0;
  if (!Number.isInteger(schema) || schema < 0 || schema > SECRETARY_SCHEMA_VERSION) {
    fail(SECRETARY_ERR.STORE_CORRUPT,
      `秘书数据 schema=${parsed.schema} 不认识（本版最高 v${SECRETARY_SCHEMA_VERSION}），已隔离未覆盖；请升级 App`);
  }
  // v0 -> v1：字段补齐（缺数组补空、prefs 补缺省），已有数据逐字保留
  const base = emptyState();
  const out = { ...base, ...parsed, schema: SECRETARY_SCHEMA_VERSION,
    notificationPrefs: { ...base.notificationPrefs, ...(parsed.notificationPrefs || {}) } };
  for (const k of ['reminders', 'tasks', 'confirmations', 'captures',
    'attachments', 'geofences', 'notifications', 'audit']) {
    if (!Array.isArray(out[k])) {
      fail(SECRETARY_ERR.STORE_CORRUPT, `秘书数据字段 ${k} 形态损坏，无法迁移`);
    }
  }
  return out;
}

function memoryKv() {
  const m = new Map();
  return { backend: 'memory-test', get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, v); }, remove: (k) => { m.delete(k); } };
}
function localStorageKv() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return null;
    return { backend: 'localstorage-plain', get: (k) => ls.getItem(k),
      set: (k, v) => ls.setItem(k, v), remove: (k) => ls.removeItem(k) };
  } catch { return null; }
}

// ---------------------------------------------------------------- 主工厂
/**
 * @param {object} [env]
 * @param {{get,set,remove?,backend?}} [env.kv] 注入存储（协调者接 M1 storage 时传其适配器；
 *        默认 localStorage 明文并在 stats 明说 backend，Node 下内存）
 * @param {object} [env.native] Secretary 原生插件（默认运行时探测 Capacitor.Plugins.Secretary）
 * @param {() => number} [env.now]
 * @param {(prefix:string)=>string} [env.idGen]
 * @param {{recognize:(att)=>Promise<{text:string,confidence?:number}>}} [env.ocr] OCR adapter，未注入=明说不可用
 * @param {(entry:{text:string,attachment?:object,source:string})=>Promise<any>} [env.memorySink]
 *        拍照/捕获入记忆的落点（门面注入 memory.add）；未注入时只存秘书收件箱并在 stats 明说未入记忆
 * @param {object} [env.speech] Web Speech 注入（测试用）；默认探测 globalThis
 * @param {() => ({state:'on'|'off'|'unknown',reason?:string}|boolean)} [env.privateGate]
 *        私密闸注入（测试/组装断言）；缺省查 M8 privateModeGateState 单源
 */
export function createSecretary(env = {}) {
  const kv = env.kv || localStorageKv() || memoryKv();
  const nowFn = env.now || (() => Date.now());
  const idGen = env.idGen || defaultId;
  let state = emptyState();
  let loaded = false;
  let loadFailed = false;
  let persistChain = Promise.resolve();
  let lastPersistError = null;
  // 清痕代际（R2 P0-1）：resetAfterClear bump，清前排队的 persist（捕获了
  // 旧 state 序列化串）执行时跳过，防 flush 把已清秘书数据写回。
  let persistGeneration = 0;

  // 水合守卫（评审 P0-4）：未 load 成功前一切写操作显式拒绝，绝不拿空
  // state 覆盖已持久化数据；load 失败（损坏隔离）后同样禁止写，原数据保留。
  function assertLoaded(op) {
    if (!loaded) {
      fail(loadFailed ? SECRETARY_ERR.STORE_CORRUPT : SECRETARY_ERR.NOT_LOADED,
        loadFailed
          ? `秘书数据 load 失败（已隔离原文），禁止 ${op} 覆盖原数据；请先处理损坏数据`
          : `秘书尚未 load 完成，禁止 ${op}（先 await load()，防覆盖已持久化数据）`);
    }
  }

  const resolveNative = () => env.native
    || globalThis.Capacitor?.Plugins?.Secretary || null;

  // 语音/TTS 私密闸（R5 P1 E3 + R6 E2 旁路收口）：系统语音识别/TTS
  // 引擎可能联网（音频/播报文本经系统服务出设备），属出站面。私密开
  // 或状态未知（fail-closed，与 chat/sync/dispatch 同口径）一律拒绝
  // 明说，不沉默放行。
  // 唯一旁路 = 用户当场确认证据：opts.confirmOnlineSpeech 必须是
  // {confirmedAt:<确认时刻 ms>} 对象，且在 speechConfirmWindowMs 窗口
  // 内、未被用过（WeakSet 一次性，同一对象重放作废）。旧布尔 true
  // 不再放行——布尔可被配置/默认值长期自动传，证据带时间戳则存下来
  // 就过期，逼调用方在用户手势当场现铸。契约口径（受信调用方）：
  // 本模块无法证明那次点击真发生过，证据只能由 UI 在用户当场确认
  // 「知道可能联网仍要用」的 handler 里现铸，禁止持久化、禁止默认
  // 传参、禁止后台/定时任务传参；守卫测试全仓 grep 断言当前无任何
  // 生产调用方传 confirmOnlineSpeech（tests/secretary.test.mjs）。
  const usedSpeechConfirms = new WeakSet();
  function hasFreshSpeechConfirm(opts) {
    const ev = opts?.confirmOnlineSpeech;
    if (!ev || typeof ev !== 'object' || usedSpeechConfirms.has(ev)) return false;
    const at = ev.confirmedAt;
    if (!Number.isFinite(at)) return false;
    const age = nowFn() - at;
    // 未来时间戳只容 5 秒时钟偏差，防预铸远期证据长期有效。
    if (age < -5000 || age > SECRETARY_LIMITS.speechConfirmWindowMs) return false;
    usedSpeechConfirms.add(ev);
    return true;
  }
  function assertSpeechAllowed(opts, what) {
    let gate;
    try {
      const injected = typeof env.privateGate === 'function'
        ? env.privateGate() : null;
      gate = injected == null ? privateModeGateState()
        : typeof injected === 'boolean'
          ? { state: injected ? 'on' : 'off' }
          : injected;
    } catch {
      gate = { state: 'unknown', reason: '私密状态读取失败' };
    }
    if (gate?.state === 'off') return;
    // 闸未放行才消费确认证据：私密关时不浪费用户一次确认。
    if (hasFreshSpeechConfirm(opts)) return;
    fail(SECRETARY_ERR.SPEECH_UNAVAILABLE, gate?.state === 'on'
      ? `私密模式开着：${what}走系统语音服务、可能联网，已拒绝（不经本 App 上传也算出设备）；关掉私密模式再用，或打字记事`
      : `私密模式状态无法确证（${gate?.reason || '未知'}）：${what}可能经系统语音服务联网，已拒绝（fail-closed）；等配置读完或重新保存模型配置后再试`);
  }

  function audit(op, id, detail, now) {
    state.audit.push({ at: now, op, id: id || null, detail: clean(detail, 200) });
    if (state.audit.length > SECRETARY_LIMITS.audit) {
      state.audit.splice(0, state.audit.length - SECRETARY_LIMITS.audit);
    }
  }
  function persist() {
    const raw = JSON.stringify(state);
    const gen = persistGeneration;
    const run = persistChain.then(() => {
      if (gen !== persistGeneration) return; // 清痕后旧写失效，不写回
      return kv.set(STORE_KEY, raw);
    }).then(
      () => {
        lastPersistError = null;
        if (typeof state.lastError === 'string' && state.lastError.startsWith('persist failed')) {
          state.lastError = null;
        }
      },
      (e) => {
        lastPersistError = e;
        state.lastError = `persist failed: ${e?.message || e}`;
        throw e;
      },
    );
    persistChain = run.catch(() => {}); // 链本身不堵后续写；失败由 flush() 报告
    return run;
  }
  // 同步 API 的落盘失败进 lastError + flush() reject（不假成功）；异步 API 用 touchAsync 等落盘。
  const touch = (op, id, detail, now = nowFn()) => {
    audit(op, id, detail, now);
    persist().catch(() => {});
  };
  async function touchAsync(op, id, detail, now = nowFn()) {
    audit(op, id, detail, now);
    await persist();
  }
  async function flush() {
    await persistChain;
    if (lastPersistError) {
      fail(SECRETARY_ERR.STORE_CORRUPT,
        `秘书数据落盘失败，未保存：${lastPersistError?.message || lastPersistError}`,
        { cause: lastPersistError });
    }
  }

  async function load() {
    let raw;
    try { raw = await kv.get(STORE_KEY); } catch (e) {
      loadFailed = true;
      state.lastError = 'store-corrupt';
      fail(SECRETARY_ERR.STORE_CORRUPT, '秘书数据读取失败，禁止写覆盖原数据', { cause: e });
    }
    if (raw === null || raw === undefined || raw === '') {
      // 区分「确为空」与「读不到」（R2 P0-2）：storage fail-closed 时 get
      // 返回 null 但 slotError 在场——那是读不到，loadFailed 禁写，绝不
      // 拿空状态首次写覆盖 sa_secretary_v1 原文。
      let slotErr = null;
      try {
        slotErr = typeof kv.slotError === 'function' ? kv.slotError(STORE_KEY)
          : typeof kv._slotError === 'function' ? kv._slotError(STORE_KEY) : null;
      } catch { slotErr = null; }
      if (slotErr) {
        loadFailed = true;
        state.lastError = 'store-corrupt';
        fail(SECRETARY_ERR.STORE_CORRUPT,
          '秘书数据读不到（存储层 fail-closed，原文可能还在），禁止写覆盖；请重启 App 重试',
          { cause: slotErr instanceof Error ? slotErr : undefined });
      }
      loaded = true; loadFailed = false; return stats();
    }
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      // 损坏绝不静默空库：隔离原文 + 显式抛错（旧 load() 病灶不重犯）
      try { await kv.set(STORE_QUARANTINE_KEY, raw); } catch { /* 隔离失败也照样抛原错 */ }
      loadFailed = true;
      state.lastError = 'store-corrupt';
      fail(SECRETARY_ERR.STORE_CORRUPT,
        `秘书数据损坏，已隔离到 ${STORE_QUARANTINE_KEY}，未覆盖原数据`, { cause: e });
    }
    try {
      state = migrateSecretaryState(parsed);
    } catch (e) {
      try { await kv.set(STORE_QUARANTINE_KEY, raw); } catch { /* 同上 */ }
      loadFailed = true;
      state.lastError = 'store-corrupt';
      throw e;
    }
    loaded = true;
    loadFailed = false;
    return stats();
  }

  /**
   * scope=all 清后内存失效（装配层调用，R2 P0-1）：state 回空、代际 bump
   * 使排队 persist 失效、kv 键排队删除（覆盖 storage pending 旧值）。
   * 清后 loaded=true 空状态可用（等同新装），flush 不写回旧数据。
   */
  async function resetAfterClear() {
    persistGeneration += 1;
    state = emptyState();
    loaded = true;
    loadFailed = false;
    lastPersistError = null;
    const removals = [];
    if (typeof kv.remove === 'function') {
      removals.push(Promise.resolve(kv.remove(STORE_KEY)).catch(() => {}));
      removals.push(Promise.resolve(kv.remove(STORE_QUARANTINE_KEY)).catch(() => {}));
    }
    await Promise.all(removals);
    return { invalidated: true, generation: persistGeneration };
  }

  // ---------------------------------------------------------- 提醒
  function createReminder(input = {}, now = nowFn()) {
    assertLoaded('createReminder');
    if (state.reminders.filter((r) => r.status === 'scheduled' || r.status === 'due').length
        >= SECRETARY_LIMITS.reminders) fail(SECRETARY_ERR.QUOTA, '活跃提醒已达上限 500');
    const title = requireText(input.title, SECRETARY_LIMITS.titleChars, '提醒标题');
    const rule = validateRule(input.rule);
    if (rule.type === 'interval' && rule.anchorAt === null) rule.anchorAt = now + rule.everyMs;
    let nextFire = nextOccurrence(rule, now);
    let status = 'scheduled';
    if (nextFire === null) {
      if (rule.type === 'once' && input.allowImmediate) { nextFire = now; status = 'due'; }
      else fail(SECRETARY_ERR.INVALID_TIME, '提醒时间已过去；要立刻提醒请传 allowImmediate');
    }
    const r = {
      id: idGen('r'), title, note: clean(input.note, SECRETARY_LIMITS.noteChars),
      rule, status, nextFire, snoozeCount: 0, snoozedFire: false,
      firedCount: 0, missedCount: 0, lastFiredAt: null,
      missedPolicy: ['fire', 'skip', 'expire'].includes(input.missedPolicy) ? input.missedPolicy : 'fire',
      graceMs: isFiniteNum(input.graceMs) ? Math.max(0, input.graceMs) : 15 * 60 * 1000,
      source: clean(input.source || 'manual', 30), created: now, updated: now,
      companionId: clean(input.companionId, 64), companionName: clean(input.companionName, 24),
      pendingDelivery: status === 'due'
        ? { deliveryId: null, fireAt: now, deliveredAt: now } : null,
    };
    if (r.pendingDelivery) r.pendingDelivery.deliveryId = `${r.id}@${now}`;
    state.reminders.push(r);
    touch('reminder.create', r.id, title, now);
    return structuredClone(r);
  }

  const findReminder = (id) => {
    const r = state.reminders.find((x) => x.id === id);
    if (!r) fail(SECRETARY_ERR.NOT_FOUND, `提醒不存在: ${id}`);
    return r;
  };

  /** 到期扫描（App 打开/回前台/原生闹钟唤醒时调）。幂等：同一 fireAt 只产一条 delivery。 */
  function tick(now = nowFn()) {
    if (!loaded) {
      return { deliveries: [], missed: [], expiredConfirmations: 0, followUps: [],
        warning: loadFailed ? '秘书 load 失败，tick 未执行（原数据保留）' : '秘书尚未 load，tick 未执行' };
    }
    const deliveries = []; const missed = [];
    for (const r of state.reminders) {
      if (r.status !== 'scheduled' || r.nextFire === null || r.nextFire > now) continue;
      const fireAt = r.nextFire;
      const lateMs = now - fireAt;
      const isMissed = lateMs > r.graceMs;
      if (isMissed && r.missedPolicy !== 'fire') {
        r.missedCount++;
        missed.push({ reminderId: r.id, title: r.title, fireAt, policy: r.missedPolicy });
        if (r.rule.type === 'once' || r.missedPolicy === 'expire') {
          r.status = 'expired'; r.nextFire = null;
        } else {
          r.nextFire = nextOccurrence(r.rule, now); r.snoozedFire = false;
        }
        r.updated = now; continue;
      }
      if (isMissed) { // fire 策略：迟到也补发一次，多期错过合并为一次（不连环轰炸）
        const skipped = r.rule.type === 'interval'
          ? Math.floor(lateMs / r.rule.everyMs) : 0;
        r.missedCount += skipped;
      }
      const delivery = { deliveryId: `${r.id}@${fireAt}`, reminderId: r.id, title: r.title,
        note: r.note, fireAt, deliveredAt: now, lateMs, snoozed: r.snoozedFire };
      deliveries.push(delivery);
      r.firedCount++; r.lastFiredAt = now; r.updated = now;
      if (r.rule.type === 'once' && !r.snoozedFire) {
        r.status = 'due'; r.nextFire = null; r.pendingDelivery = delivery;
      } else if (r.snoozedFire && r.rule.type === 'once') {
        r.status = 'due'; r.nextFire = null; r.snoozedFire = false; r.pendingDelivery = delivery;
      } else {
        // 重复提醒：本次进 pendingDelivery 待确认，系列继续排下一次
        r.pendingDelivery = delivery; r.snoozedFire = false;
        r.nextFire = nextOccurrence(r.rule, Math.max(now, fireAt));
      }
    }
    // 确认队列过期 + 任务跟进到期一并扫描，秘书 tick 一处收口
    const expiredConfirmations = expireConfirmations(now);
    const followUps = tickTasks(now, { persist: false }); // tick 统一 touch 落盘
    if (deliveries.length || missed.length || expiredConfirmations || followUps.length) {
      touch('tick', null, `deliveries=${deliveries.length} missed=${missed.length}`, now);
    }
    return { deliveries, missed, expiredConfirmations, followUps };
  }

  function snoozeReminder(id, minutes = 10, now = nowFn()) {
    assertLoaded('snoozeReminder');
    const r = findReminder(id);
    if (!['due', 'scheduled'].includes(r.status)) {
      fail(SECRETARY_ERR.BAD_TRANSITION, `状态 ${r.status} 的提醒不能贪睡`);
    }
    if (!isFiniteNum(minutes) || minutes < 1 || minutes > SECRETARY_LIMITS.snoozeMaxMinutes) {
      fail(SECRETARY_ERR.INVALID, `贪睡分钟数须在 1..${SECRETARY_LIMITS.snoozeMaxMinutes}`);
    }
    if (r.snoozeCount >= SECRETARY_LIMITS.snoozeMaxCount) {
      fail(SECRETARY_ERR.INVALID, '贪睡次数已达上限，请完成或取消这条提醒');
    }
    r.snoozeCount++; r.status = 'scheduled'; r.snoozedFire = true;
    r.nextFire = now + minutes * 60 * 1000; r.pendingDelivery = null; r.updated = now;
    touch('reminder.snooze', id, `${minutes}m (#${r.snoozeCount})`, now);
    return structuredClone(r);
  }

  function completeReminder(id, now = nowFn()) {
    assertLoaded('completeReminder');
    const r = findReminder(id);
    if (!['due', 'scheduled'].includes(r.status)) {
      fail(SECRETARY_ERR.BAD_TRANSITION, `状态 ${r.status} 的提醒不能完成`);
    }
    r.pendingDelivery = null; r.updated = now;
    if (r.rule.type === 'once') { r.status = 'done'; r.nextFire = null; }
    else { // 完成本次，系列继续
      r.status = 'scheduled'; r.snoozedFire = false;
      r.nextFire = nextOccurrence(r.rule, now);
    }
    touch('reminder.complete', id, r.title, now);
    return structuredClone(r);
  }

  function cancelReminder(id, now = nowFn()) {
    assertLoaded('cancelReminder');
    const r = findReminder(id);
    if (['done', 'cancelled'].includes(r.status)) return structuredClone(r); // 幂等
    r.status = 'cancelled'; r.nextFire = null; r.pendingDelivery = null; r.updated = now;
    touch('reminder.cancel', id, r.title, now);
    return structuredClone(r);
  }

  function rescheduleReminder(id, rule, now = nowFn()) {
    assertLoaded('rescheduleReminder');
    const r = findReminder(id);
    if (['done', 'cancelled', 'expired'].includes(r.status)) {
      fail(SECRETARY_ERR.BAD_TRANSITION, `状态 ${r.status} 的提醒不能改期，请新建`);
    }
    r.rule = validateRule(rule);
    if (r.rule.type === 'interval' && r.rule.anchorAt === null) r.rule.anchorAt = now + r.rule.everyMs;
    const next = nextOccurrence(r.rule, now);
    if (next === null) fail(SECRETARY_ERR.INVALID_TIME, '新时间已过去');
    r.nextFire = next; r.status = 'scheduled'; r.snoozedFire = false;
    r.pendingDelivery = null; r.updated = now;
    touch('reminder.reschedule', id, r.title, now);
    return structuredClone(r);
  }

  const listReminders = (status = null) => state.reminders
    .filter((r) => !status || r.status === status)
    .sort((a, b) => (a.nextFire ?? Infinity) - (b.nextFire ?? Infinity))
    .map((r) => structuredClone(r));

  /** 给原生 AlarmManager 的计划（纯数据，可测）；无桥时明说 in-app-only。 */
  function nativeAlarmPlan() {
    assertLoaded('nativeAlarmPlan'); // 未 load 时 plan=[] 会被误读成「清全部闹钟」
    return state.reminders
      .filter((r) => r.status === 'scheduled' && r.nextFire !== null)
      .map((r) => ({ id: r.id, title: r.title, note: r.note, fireAt: r.nextFire, rule: r.rule }));
  }

  async function syncNativeAlarms() {
    assertLoaded('syncNativeAlarms'); // 未 load 时 plan=[] 下发等于清掉全部原生闹钟（R2 P0-2）
    const native = resolveNative();
    const plan = nativeAlarmPlan();
    if (!native?.scheduleReminders) {
      return { mode: 'in-app-only', scheduled: 0, planned: plan.length,
        warning: '原生桥不在场（浏览器或插件未注册）：提醒只在 App 打开时触发，不会后台叫你' };
    }
    const res = await native.scheduleReminders({ reminders: plan });
    return { mode: res?.mode || 'native', scheduled: res?.scheduled ?? plan.length,
      planned: plan.length, exact: res?.exact ?? null,
      warning: res?.exact === false ? '精确闹钟未授权：已降级非精确，可能迟到几分钟' : null };
  }

  // ---------------------------------------------------------- 任务跟进
  function createTask(input = {}, now = nowFn()) {
    assertLoaded('createTask');
    if (state.tasks.filter((t) => !['done', 'cancelled'].includes(t.status)).length
        >= SECRETARY_LIMITS.tasks) fail(SECRETARY_ERR.QUOTA, '未完成任务已达上限 1000');
    const t = {
      id: idGen('t'), title: requireText(input.title, SECRETARY_LIMITS.titleChars, '任务标题'),
      detail: clean(input.detail, SECRETARY_LIMITS.noteChars),
      status: 'inbox', priority: [1, 2, 3].includes(input.priority) ? input.priority : 2,
      dueAt: isFiniteNum(input.dueAt) ? input.dueAt : null,
      waitingOn: null, followUpAt: null, question: null,
      source: clean(input.source || 'manual', 30),
      companionId: clean(input.companionId, 64), companionName: clean(input.companionName, 24),
      created: now, updated: now, history: [{ at: now, from: null, to: 'inbox', note: '' }],
    };
    state.tasks.push(t);
    touch('task.create', t.id, t.title, now);
    return structuredClone(t);
  }
  const findTask = (id) => {
    const t = state.tasks.find((x) => x.id === id);
    if (!t) fail(SECRETARY_ERR.NOT_FOUND, `任务不存在: ${id}`);
    return t;
  };
  function transitionTask(id, to, opts = {}, now = nowFn()) {
    assertLoaded('transitionTask');
    const t = findTask(id);
    if (!TASK_TRANSITIONS[t.status]?.includes(to)) {
      fail(SECRETARY_ERR.BAD_TRANSITION, `任务不能从 ${t.status} 转到 ${to}`);
    }
    if (to === 'waiting' && !opts.waitingOn && !isFiniteNum(opts.followUpAt)) {
      fail(SECRETARY_ERR.INVALID, '进入 waiting 必须说明在等谁（waitingOn）或何时跟进（followUpAt）');
    }
    if (to === 'needs_you' && !clean(opts.question, 200)) {
      fail(SECRETARY_ERR.INVALID, '进入 needs_you 必须带 question（要用户拍板什么）');
    }
    const from = t.status;
    t.status = to; t.updated = now;
    if (to === 'waiting') {
      t.waitingOn = clean(opts.waitingOn, 80) || null;
      t.followUpAt = isFiniteNum(opts.followUpAt) ? opts.followUpAt : null;
    }
    if (to === 'needs_you') t.question = clean(opts.question, 200);
    if (['doing', 'done', 'cancelled', 'todo'].includes(to)) { t.question = null; }
    if (to === 'done' || to === 'cancelled') { t.waitingOn = null; t.followUpAt = null; }
    t.history.push({ at: now, from, to, note: clean(opts.note, 200) });
    if (t.history.length > 50) t.history.splice(0, t.history.length - 50);
    touch('task.transition', id, `${from}->${to}`, now);
    return structuredClone(t);
  }
  function tickTasks(now = nowFn(), { persist = true } = {}) {
    assertLoaded('tickTasks'); // 未 load 静默空跑+变更不落盘是假成功温床（R2 P0-2）
    const moved = [];
    for (const t of state.tasks) {
      if (t.status === 'waiting' && t.followUpAt !== null && t.followUpAt <= now) {
        t.status = 'needs_you'; t.updated = now;
        t.question = `跟进到期：${t.waitingOn ? `还在等「${t.waitingOn}」` : '等待事项'}，要催一下还是改期？`;
        t.history.push({ at: now, from: 'waiting', to: 'needs_you', note: 'follow-up due' });
        moved.push(structuredClone(t));
      }
    }
    if (moved.length && persist) touch('task.followup-due', null, `moved=${moved.length}`, now);
    return moved;
  }
  const listTasks = (status = null) => state.tasks
    .filter((t) => !status || t.status === status)
    .sort((a, b) => a.priority - b.priority || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity))
    .map((t) => structuredClone(t));

  // ---------------------------------------------------------- 需要你确认队列
  function enqueueConfirmation(input = {}, now = nowFn()) {
    assertLoaded('enqueueConfirmation');
    const dedupeKey = clean(input.dedupeKey, 120) || null;
    if (dedupeKey) {
      const existing = state.confirmations.find((c) => c.dedupeKey === dedupeKey && c.status === 'pending');
      if (existing) return { confirmation: structuredClone(existing), deduped: true };
    }
    if (state.confirmations.filter((c) => c.status === 'pending').length
        >= SECRETARY_LIMITS.confirmations) fail(SECRETARY_ERR.QUOTA, '待确认队列已满 200，请先处理');
    const c = {
      id: idGen('c'), kind: clean(input.kind || 'generic', 40),
      title: requireText(input.title, SECRETARY_LIMITS.titleChars, '确认标题'),
      detail: clean(input.detail, SECRETARY_LIMITS.noteChars),
      risk: ['low', 'medium', 'high'].includes(input.risk) ? input.risk : 'low',
      payloadRef: clean(input.payloadRef, 200) || null, dedupeKey,
      status: 'pending', created: now,
      expiresAt: isFiniteNum(input.expiresAt) ? input.expiresAt : null,
      decidedAt: null, decision: null,
    };
    state.confirmations.push(c);
    touch('confirmation.enqueue', c.id, c.title, now);
    return { confirmation: structuredClone(c), deduped: false };
  }
  function expireConfirmations(now) {
    let n = 0;
    for (const c of state.confirmations) {
      if (c.status === 'pending' && c.expiresAt !== null && c.expiresAt <= now) {
        c.status = 'expired'; c.decidedAt = now; n++;
      }
    }
    return n;
  }
  function decideConfirmation(id, decision, opts = {}, now = nowFn()) {
    assertLoaded('decideConfirmation');
    const c = state.confirmations.find((x) => x.id === id);
    if (!c) fail(SECRETARY_ERR.NOT_FOUND, `确认项不存在: ${id}`);
    if (!['approved', 'rejected'].includes(decision)) {
      fail(SECRETARY_ERR.INVALID, 'decision 只能是 approved / rejected');
    }
    if (c.status !== 'pending') { // 幂等：已决不翻案，回报原决定
      return { confirmation: structuredClone(c), alreadyDecided: true };
    }
    if (c.risk === 'high' && decision === 'approved' && opts.confirmed !== true) {
      fail(SECRETARY_ERR.CONFIRM_REQUIRED, '高风险操作需要显式 confirmed:true（前端二次确认后传）');
    }
    c.status = decision; c.decision = decision; c.decidedAt = now;
    touch('confirmation.decide', id, decision, now);
    return { confirmation: structuredClone(c), alreadyDecided: false };
  }
  /** 「需要你」一屏：待确认 + needs_you 任务 + 到期未确认提醒，按紧迫排序。 */
  function needsYou(now = nowFn()) {
    const items = [];
    for (const c of state.confirmations.filter((x) => x.status === 'pending')) {
      items.push({ type: 'confirmation', id: c.id, title: c.title, detail: c.detail,
        risk: c.risk, at: c.expiresAt ?? c.created, created: c.created });
    }
    for (const t of state.tasks.filter((x) => x.status === 'needs_you')) {
      items.push({ type: 'task', id: t.id, title: t.title, detail: t.question || '',
        risk: t.priority === 1 ? 'high' : 'low', at: t.dueAt ?? t.updated, created: t.created });
    }
    for (const r of state.reminders.filter((x) => x.pendingDelivery)) {
      items.push({ type: 'reminder', id: r.id, title: r.title, detail: r.note,
        risk: 'low', at: r.pendingDelivery.fireAt, created: r.created });
    }
    const riskRank = { high: 0, medium: 1, low: 2 };
    return items.sort((a, b) => riskRank[a.risk] - riskRank[b.risk] || a.at - b.at || a.created - b.created);
  }

  // ---------------------------------------------------------- 快速捕获
  function captureText(input = {}, now = nowFn()) {
    assertLoaded('captureText');
    const text = requireText(input.text, SECRETARY_LIMITS.textChars, '捕获内容');
    const source = clean(input.source || 'manual', 30);
    const hash = hashText(text);
    const dup = state.captures.find((c) => c.hash === hash && c.source === source
      && now - c.created < SECRETARY_LIMITS.captureDedupeWindowMs);
    if (dup) return { capture: structuredClone(dup), deduped: true, suggestion: null };
    if (state.captures.length >= SECRETARY_LIMITS.captures) {
      // 淘汰最旧的已处理捕获；全未处理则显式报错，不静默丢新捕获
      const idx = state.captures.findIndex((c) => c.status === 'processed');
      if (idx === -1) fail(SECRETARY_ERR.QUOTA, '捕获收件箱已满 500 且无已处理项可淘汰');
      state.captures.splice(idx, 1);
    }
    const secretLike = isSecretLikeText(text);
    const intent = secretLike ? { kind: 'note', suggestion: null } : parseCaptureIntent(text, now);
    const cap = {
      id: idGen('cap'), kind: 'text', text, source,
      url: clean(input.url, 500) || null, hash,
      nativeId: clean(input.nativeId, 120) || null,
      flags: secretLike ? ['secret-like'] : [],
      status: 'inbox', created: now,
    };
    state.captures.push(cap);
    let suggestion = null;
    if (intent.suggestion) {
      const { confirmation } = enqueueConfirmation({
        kind: 'create-reminder', title: `要建提醒吗：${text.slice(0, 40)}`,
        detail: `解析时间 ${new Date(intent.suggestion.at).toISOString()}，确认后由前端调 createReminder`,
        payloadRef: cap.id, dedupeKey: `reminder-suggest:${cap.id}`,
      }, now);
      suggestion = { ...intent.suggestion, confirmationId: confirmation.id };
    }
    touch('capture.text', cap.id, source, now);
    return { capture: structuredClone(cap), deduped: false, suggestion };
  }

  function processCapture(id, now = nowFn()) {
    assertLoaded('processCapture');
    const cap = state.captures.find((c) => c.id === id);
    if (!cap) fail(SECRETARY_ERR.NOT_FOUND, `捕获不存在: ${id}`);
    cap.status = 'processed';
    touch('capture.process', id, '', now);
    return structuredClone(cap);
  }

  /** 拍照/选图记事：附件元数据入收件箱；OCR 无 adapter 明说 unavailable；入记忆走注入 sink。 */
  async function capturePhoto(input = {}, now = nowFn()) {
    assertLoaded('capturePhoto');
    const gen = persistGeneration; // R3 P0：清前发起、清后完成一律丢弃
    const uri = requireText(input.uri, 1000, '图片 uri');
    const mime = clean(input.mime || 'image/jpeg', 60);
    if (!mime.startsWith('image/')) fail(SECRETARY_ERR.INVALID, `只接受图片附件，收到 ${mime}`);
    if (state.attachments.length >= SECRETARY_LIMITS.attachments) {
      fail(SECRETARY_ERR.QUOTA, '附件元数据已达上限 500');
    }
    const att = {
      id: idGen('att'), uri, mime,
      sizeBytes: isFiniteNum(input.sizeBytes) ? input.sizeBytes : null,
      source: clean(input.source || 'camera', 30),
      note: clean(input.note, SECRETARY_LIMITS.noteChars),
      ocrStatus: env.ocr ? 'pending' : 'unavailable',
      ocrText: null, ocrError: env.ocr ? null
        : '本机无离线 OCR 引擎（未引入 ML Kit 依赖）；图片已存附件，识别待主机/视觉模型 adapter',
      nativeId: clean(input.nativeId, 120) || null,
      memoryLinked: false, memoryLinkNote: null, created: now,
    };
    state.attachments.push(att);
    if (env.memorySink) {
      // 分享来源 note 是第三方文本：source 标 secretary-share-photo，门面映射
      // import/candidate，绝不直达 manual/verified（评审 P0-4）。用户相机/
      // 自选图 + 自写 note 才走 secretary-photo（manual）。
      const sinkSource = att.source === 'share' ? 'secretary-share-photo' : 'secretary-photo';
      const sunk = await env.memorySink({ text: att.note || '拍照记事（图片附件）',
        attachment: structuredClone(att), source: sinkSource });
      // memoryLinked 以 sink 返回值判定：null/false/undefined = 未入记忆
      // （如私密模式暂停写入），明说不假报（评审 E6b）。
      att.memoryLinked = sunk != null && sunk !== false;
      att.memoryLinkNote = att.memoryLinked ? null
        : '未入记忆（私密模式暂停写入或记忆层拒绝），附件已存秘书收件箱';
    } else {
      att.memoryLinkNote = '未注入 memorySink：附件只存秘书收件箱，未入记忆';
    }
    if (gen !== persistGeneration) {
      // 清痕已换空 state：att 只在旧 state 里，不 touch/不落盘写回
      return { ...structuredClone(att), discardedAfterClear: true,
        memoryLinkNote: '清痕期间发起的捕获已作废丢弃，未入收件箱/记忆' };
    }
    await touchAsync('capture.photo', att.id, att.source, now);
    return structuredClone(att);
  }

  async function runOcr(attachmentId, now = nowFn()) {
    assertLoaded('runOcr');
    const att = state.attachments.find((a) => a.id === attachmentId);
    if (!att) fail(SECRETARY_ERR.NOT_FOUND, `附件不存在: ${attachmentId}`);
    if (!env.ocr?.recognize) {
      att.ocrStatus = 'unavailable';
      fail(SECRETARY_ERR.OCR_UNAVAILABLE,
        'OCR 不可用：本机无离线引擎且未注入 adapter；图片附件完好，未编造识别文本');
    }
    try {
      const res = await env.ocr.recognize(structuredClone(att));
      att.ocrText = clean(res?.text, SECRETARY_LIMITS.textChars) || null;
      att.ocrStatus = att.ocrText ? 'done' : 'empty';
      att.ocrError = null;
    } catch (e) {
      att.ocrStatus = 'failed'; att.ocrError = clean(e?.message || e, 300);
      touch('ocr.failed', att.id, att.ocrError, now);
      fail(SECRETARY_ERR.OCR_UNAVAILABLE, `OCR 失败: ${att.ocrError}`, { cause: e });
    }
    touch('ocr.done', att.id, att.ocrStatus, now);
    return structuredClone(att);
  }

  // ---------------------------------------------------------- 语音
  async function recognizeOnce(opts = {}) {
    assertSpeechAllowed(opts, '语音识别');
    const native = resolveNative();
    if (native?.recognizeSpeech) {
      // preferOffline：原生侧 EXTRA_PREFER_OFFLINE（偏好非保证，
      // 无离线包时系统仍可能联网——所以私密闸在上面先行拒绝）。
      const res = await native.recognizeSpeech(
        { lang: opts.lang || 'zh-CN', preferOffline: true });
      const text = clean(res?.text, SECRETARY_LIMITS.textChars);
      if (!text) fail(SECRETARY_ERR.SPEECH_UNAVAILABLE, '系统语音识别没听清（空结果）');
      return { text, engine: res.engine || 'android-recognizer-intent',
        note: '已要求系统优先离线识别（偏好非保证，无离线包时仍可能联网），音频不经本 App 上传' };
    }
    const SR = env.speech?.SpeechRecognition || globalThis.SpeechRecognition
      || globalThis.webkitSpeechRecognition;
    if (SR) {
      return new Promise((resolve, reject) => {
        const rec = new SR(); rec.lang = opts.lang || 'zh-CN'; rec.interimResults = false;
        rec.onresult = (e) => resolve({ text: e.results[0][0].transcript, engine: 'web-speech' });
        rec.onerror = (e) => reject(new SecretaryError(
          SECRETARY_ERR.SPEECH_UNAVAILABLE, `语音识别失败: ${e.error || 'unknown'}`));
        rec.start();
      });
    }
    fail(SECRETARY_ERR.SPEECH_UNAVAILABLE,
      '语音识别不可用：无原生桥且浏览器无 SpeechRecognition；请打字或在 App 内使用');
  }

  async function speak(text, opts = {}) {
    const t = requireText(text, 1000, '播报文本');
    assertSpeechAllowed(opts, '语音播报');
    const native = resolveNative();
    if (native?.speak) {
      const res = await native.speak({ text: t, lang: opts.lang || 'zh-CN', rate: opts.rate || 1 });
      return { spoken: true, engine: res?.engine || 'android-tts' };
    }
    const synth = env.speech?.speechSynthesis || globalThis.speechSynthesis;
    if (synth) {
      const U = env.speech?.SpeechSynthesisUtterance || globalThis.SpeechSynthesisUtterance;
      const u = new U(t); u.lang = opts.lang || 'zh-CN'; u.rate = opts.rate || 1;
      synth.speak(u);
      return { spoken: true, engine: 'web-speech' };
    }
    fail(SECRETARY_ERR.SPEECH_UNAVAILABLE, '语音播报不可用：无原生桥且浏览器无 speechSynthesis');
  }

  // ---------------------------------------------------------- 位置提醒
  async function createGeofence(input = {}, now = nowFn()) {
    assertLoaded('createGeofence');
    const label = requireText(input.label, 60, '地点名');
    const { lat, lng } = input;
    if (!isFiniteNum(lat) || lat < -90 || lat > 90 || !isFiniteNum(lng) || lng < -180 || lng > 180) {
      fail(SECRETARY_ERR.INVALID, '经纬度不合法');
    }
    const radiusM = isFiniteNum(input.radiusM) ? input.radiusM : 200;
    if (radiusM < 50 || radiusM > 5000) fail(SECRETARY_ERR.INVALID, '围栏半径须在 50..5000 米（太小误报、太大无意义）');
    if (state.geofences.length >= SECRETARY_LIMITS.geofences) fail(SECRETARY_ERR.QUOTA, '位置提醒已达上限 50');
    const fence = {
      id: idGen('geo'), label, lat, lng, radiusM,
      trigger: ['enter', 'exit', 'both'].includes(input.trigger) ? input.trigger : 'enter',
      title: clean(input.title || `到${label}了`, SECRETARY_LIMITS.titleChars),
      status: 'local-only', created: now, lastEventAt: null,
    };
    const native = resolveNative();
    if (native?.addGeofence) {
      const res = await native.addGeofence({ ...fence });
      fence.status = res?.status || 'active'; // active | pending-permission
    }
    state.geofences.push(fence);
    touch('geofence.create', fence.id,
      fence.status === 'local-only' ? '无原生桥：仅本地记录，不会触发' : fence.status, now);
    return { ...structuredClone(fence),
      warning: fence.status === 'local-only'
        ? '无原生桥：围栏只存本地、不会触发提醒' : fence.status === 'pending-permission'
          ? '位置权限未给：围栏已存，授权后才会触发' : null };
  }

  function onGeofenceEvent(event = {}, now = nowFn()) {
    assertLoaded('onGeofenceEvent');
    const fence = state.geofences.find((g) => g.id === event.geofenceId);
    if (!fence) fail(SECRETARY_ERR.NOT_FOUND, `围栏不存在: ${event.geofenceId}`);
    if (fence.trigger !== 'both' && event.transition && fence.trigger !== event.transition) {
      return { ignored: true, reason: `触发方向 ${event.transition} 与设定 ${fence.trigger} 不符` };
    }
    fence.lastEventAt = now;
    fence.lastTransition = event.transition || 'enter';
    const { confirmation } = enqueueConfirmation({
      kind: 'geofence', title: fence.title,
      detail: `${event.transition === 'exit' ? '离开' : '到达'}「${fence.label}」`,
      payloadRef: fence.id, dedupeKey: `geo:${fence.id}:${Math.floor(now / 600000)}`,
    }, now);
    touch('geofence.event', fence.id, event.transition || 'enter', now);
    return { ignored: false, confirmationId: confirmation.id, title: fence.title };
  }

  // ---------------------------------------------------------- 通知汇总
  function setNotificationPrefs(prefs = {}, now = nowFn()) {
    assertLoaded('setNotificationPrefs');
    if (typeof prefs.contentCapture === 'boolean') {
      state.notificationPrefs.contentCapture = prefs.contentCapture;
    }
    if (Array.isArray(prefs.allowlist)) {
      state.notificationPrefs.allowlist = [...new Set(prefs.allowlist.map((s) => clean(s, 120)).filter(Boolean))].slice(0, 100);
    }
    touch('notification.prefs', null,
      `content=${state.notificationPrefs.contentCapture} allow=${state.notificationPrefs.allowlist.length}`, now);
    const native = resolveNative();
    if (native?.setNotificationPrefs) {
      // 原生监听服务读保险箱 prefs 把关；同步失败记 lastError 明说，不假装已生效
      Promise.resolve(native.setNotificationPrefs(structuredClone(state.notificationPrefs)))
        .catch((e) => { state.lastError = `notification prefs native sync failed: ${e?.message || e}`; });
    }
    return structuredClone(state.notificationPrefs);
  }

  /** 原生监听 drain 进来后在此二次把关：内容捕获关/不在 allowlist → 只留计数元数据。 */
  function ingestNotifications(items, now = nowFn()) {
    assertLoaded('ingestNotifications');
    const prefs = state.notificationPrefs;
    let added = 0; let stripped = 0;
    const seen = new Set(state.notifications.map((n) => n.key));
    for (const raw of items || []) {
      if (!raw?.packageName) continue;
      const key = clean(raw.key || `${raw.packageName}:${raw.postedAt}:${raw.title || ''}`, 200);
      if (seen.has(key)) continue;
      seen.add(key);
      const keepContent = prefs.contentCapture && prefs.allowlist.includes(raw.packageName);
      if (!keepContent && (raw.title || raw.text)) stripped++;
      state.notifications.push({
        key, packageName: clean(raw.packageName, 120),
        appLabel: clean(raw.appLabel, 60) || null,
        title: keepContent ? redactSensitive(clean(raw.title, 120)) : null,
        text: keepContent ? redactSensitive(clean(raw.text, 300)) : null,
        category: clean(raw.category, 40) || null,
        postedAt: isFiniteNum(raw.postedAt) ? raw.postedAt : now,
      });
      added++;
    }
    const cutoff = now - SECRETARY_LIMITS.notificationRetentionMs;
    state.notifications = state.notifications
      .filter((n) => n.postedAt >= cutoff)
      .sort((a, b) => a.postedAt - b.postedAt)
      .slice(-SECRETARY_LIMITS.notifications);
    if (added) touch('notification.ingest', null, `added=${added} stripped=${stripped}`, now);
    return { added, stripped, total: state.notifications.length };
  }

  const notificationSummary = (opts = {}) =>
    summarizeNotifications(state.notifications, { now: nowFn(), ...opts });

  // ---------------------------------------------------------- 原生捕获 drain
  /**
   * 分享菜单/小组件/快捷方式/通知监听/围栏事件统一入口；nativeId 幂等。
   * 两阶段（评审 P1-7）：① drainCaptures 只 peek 不清保险箱；② JS 入账并
   * flush 落盘确认后才 ackCaptures 清原生队列。落盘/处理失败不 ack，
   * 下次 drain 重读并以 nativeId/通知 key 去重——崩溃不丢捕获。
   * 旧原生无 ackCaptures（读后即清的旧语义）：明说 ackMode legacy。
   */
  async function drainNative(now = nowFn()) {
    assertLoaded('drainNative');
    // R3 P0 代际校验：清前发起的 drain 清后完成一律丢弃——不入账
    // 清前捕获、不 ack、不落盘；明说 discarded。
    const gen = persistGeneration;
    const discarded = () => ({ mode: 'discarded-after-clear', captures: 0,
      notifications: 0, actions: [], failed: [], ackMode: 'not-acked-cleared',
      warning: 'drain 在清痕前发起，清前捕获已作废丢弃（未入账、未 ack）' });
    const native = resolveNative();
    if (!native?.drainCaptures) {
      return { mode: 'no-native', captures: 0, notifications: 0, actions: [],
        warning: '原生桥不在场：分享/小组件/快捷方式捕获无从读取' };
    }
    const res = await native.drainCaptures();
    if (gen !== persistGeneration) return discarded();
    let captures = 0; const actions = []; const failed = [];
    const ackIds = [];
    for (const item of res?.captures || []) {
      if (gen !== persistGeneration) return discarded();
      try {
        if (item.nativeId && (state.captures.some((c) => c.nativeId === item.nativeId)
            || state.attachments.some((a) => a.nativeId === item.nativeId))) {
          ackIds.push(item.nativeId); // 已入账（上次 ack 失败重读）：可清
          continue;
        }
        if (item.kind === 'image' && item.uri) {
          await capturePhoto({ uri: item.uri, mime: item.mime, source: item.source || 'share',
            // 图片分享 note 截断 4000 对齐文本分享（P2；原生侧同截，JS 纵深）
            note: String(item.text || '').slice(0, SECRETARY_LIMITS.textChars),
            nativeId: item.nativeId }, now);
          captures++;
        } else if (item.text) {
          captureText({ text: item.text, source: item.source || 'share',
            url: item.url, nativeId: item.nativeId }, now);
          captures++;
        } else if (item.action) {
          actions.push(item.action); // widget/shortcut 动作交前端路由（capture/voice/photo/today）
        }
        if (item.nativeId) ackIds.push(item.nativeId);
      } catch (e) {
        // 单条失败不 ack 该条（原生保留待重试），其余照常入账
        failed.push({ nativeId: item.nativeId || null, error: clean(e?.message || e, 200) });
      }
    }
    const notifItems = res?.notifications || [];
    const notif = ingestNotifications(notifItems, now);
    const ackNotifKeys = notifItems.map((n) => n?.key).filter((k) => typeof k === 'string');
    for (const ev of res?.geofenceEvents || []) {
      try {
        onGeofenceEvent(ev, now);
        if (ev.nativeId) ackIds.push(ev.nativeId);
      } catch { /* 未知围栏事件丢弃并 ack，不阻断 drain */ if (ev.nativeId) ackIds.push(ev.nativeId); }
    }
    if (gen !== persistGeneration) return discarded();
    // 落盘确认后才 ack：flush 失败抛错且不 ack，原生捕获保留
    await flush();
    if (gen !== persistGeneration) return discarded();
    let ackMode = 'two-phase';
    let ackWarning = null;
    if (typeof native.ackCaptures === 'function') {
      try {
        await native.ackCaptures({ nativeIds: ackIds, notificationKeys: ackNotifKeys });
      } catch (e) {
        ackMode = 'ack-failed';
        ackWarning = `原生 ack 失败（${clean(e?.message || e, 120)}）：捕获已入账落盘，下次 drain 去重后重试 ack`;
      }
    } else {
      ackMode = 'legacy-drain-cleared-on-read';
      ackWarning = '原生桥无 ackCaptures（旧版读后即清）：本次捕获已入账，但崩溃窗口不保证不丢，请升级原生层';
    }
    return { mode: 'native', captures, notifications: notif.added, actions,
      failed, ackMode, ...(ackWarning ? { warning: ackWarning } : {}) };
  }

  // ---------------------------------------------------------- 权限申请（逐项）
  async function requestPermission(id) {
    const p = PERM_BY_ID.get(id);
    if (!p) fail(SECRETARY_ERR.INVALID, `未知权限: ${id}`);
    const base = { id, title: p.title, purpose: p.purpose, degrade: p.degrade,
      ...(p.privacy ? { privacy: p.privacy } : {}) };
    if (p.kind === 'install') return { ...base, status: 'granted', note: '安装时自动授予' };
    if (p.kind === 'delegated') {
      return { ...base, status: 'not-required',
        note: '系统委托路线（相机/语音识别弹窗），App 不申请此权限' };
    }
    const native = resolveNative();
    if (!native?.requestPermission) {
      return { ...base, status: 'unavailable',
        note: '无原生桥，无法申请；相关功能按降级说明运行' };
    }
    if (id === 'location-background') {
      const st = native.permissionStatus ? await native.permissionStatus() : {};
      if (st.location !== 'granted') {
        return { ...base, status: 'blocked',
          note: '须先授予「使用时位置」，后台位置单独第二步申请（Android 强制分开）' };
      }
    }
    const res = await native.requestPermission({ id, kind: p.kind });
    return { ...base, status: res?.status || 'unknown',
      note: res?.status === 'settings-opened'
        ? '已跳系统设置页，请手动开启；回来后状态会自动刷新' : res?.note || null };
  }

  /** 拒绝后跳系统设置手动开（special 类走各自设置页，运行时类跳 App 详情页）。 */
  async function openPermissionSettings(id) {
    const p = PERM_BY_ID.get(id);
    if (!p) fail(SECRETARY_ERR.INVALID, `未知权限: ${id}`);
    if (p.kind === 'special') return requestPermission(id);
    const native = resolveNative();
    if (!native?.openAppSettings) {
      return { id, status: 'unavailable', note: '无原生桥，无法跳系统设置；请在系统设置→应用里手动开启' };
    }
    const res = await native.openAppSettings();
    return { id, status: res?.status || 'settings-opened',
      note: '已跳系统设置，请手动开启；回来后状态会自动刷新' };
  }

  async function permissionStatus() {
    const native = resolveNative();
    const granted = native?.permissionStatus ? await native.permissionStatus() : {};
    return assessPermissions(granted || {});
  }

  /** 系统相机拍照 → 附件入收件箱（无桥显式报错，前端降级为选图/分享进来）。 */
  async function takePhoto(opts = {}, now = nowFn()) {
    assertLoaded('takePhoto');
    const native = resolveNative();
    if (!native?.capturePhoto) {
      fail(SECRETARY_ERR.NATIVE_UNAVAILABLE,
        '拍照不可用：无原生桥；可从相册选图或用分享菜单把图片发进来');
    }
    const shot = await native.capturePhoto();
    return capturePhoto({ uri: shot.uri, mime: shot.mime || 'image/jpeg',
      sizeBytes: shot.sizeBytes, source: 'camera', note: opts.note }, now);
  }

  async function updateWidget(text) {
    const native = resolveNative();
    if (!native?.updateWidget) return { updated: false, warning: '无原生桥：桌面小组件不存在' };
    await native.updateWidget({ text: clean(text, 120) });
    return { updated: true };
  }

  async function publishShortcuts() {
    const native = resolveNative();
    if (!native?.publishShortcuts) return { published: 0, warning: '无原生桥：App 快捷方式不存在' };
    return native.publishShortcuts();
  }

  async function removeGeofence(id, now = nowFn()) {
    assertLoaded('removeGeofence');
    const idx = state.geofences.findIndex((g) => g.id === id);
    if (idx === -1) fail(SECRETARY_ERR.NOT_FOUND, `围栏不存在: ${id}`);
    state.geofences.splice(idx, 1);
    const native = resolveNative();
    if (native?.removeGeofence) await native.removeGeofence({ id });
    touch('geofence.remove', id, '', now);
    return { removed: true };
  }

  // ---------------------------------------------------------- 状态/统计
  function stats() {
    const native = resolveNative();
    return {
      loaded, storageBackend: kv.backend || 'injected',
      nativeBridge: Boolean(native),
      reminderMode: native?.scheduleReminders ? 'native-alarm' : 'in-app-only',
      ocr: env.ocr ? 'adapter-injected' : 'unavailable（无离线引擎，附件照存）',
      memorySink: Boolean(env.memorySink),
      reminders: { scheduled: state.reminders.filter((r) => r.status === 'scheduled').length,
        due: state.reminders.filter((r) => r.status === 'due').length },
      tasks: { open: state.tasks.filter((t) => !['done', 'cancelled'].includes(t.status)).length,
        needsYou: state.tasks.filter((t) => t.status === 'needs_you').length },
      confirmationsPending: state.confirmations.filter((c) => c.status === 'pending').length,
      capturesInbox: state.captures.filter((c) => c.status === 'inbox').length,
      attachments: state.attachments.length,
      geofences: state.geofences.length,
      notificationsStored: state.notifications.length,
      notificationContentCapture: state.notificationPrefs.contentCapture,
      lastError: state.lastError,
    };
  }

  return {
    load, flush, stats, resetAfterClear,
    createReminder, listReminders, tick, snoozeReminder, completeReminder,
    cancelReminder, rescheduleReminder, nativeAlarmPlan, syncNativeAlarms,
    createTask, listTasks, transitionTask, tickTasks,
    enqueueConfirmation, decideConfirmation, needsYou,
    captureText, processCapture, capturePhoto, runOcr,
    listCaptures: () => state.captures.map((c) => structuredClone(c)),
    listAttachments: () => state.attachments.map((a) => structuredClone(a)),
    recognizeOnce, speak,
    createGeofence, onGeofenceEvent,
    listGeofences: () => state.geofences.map((g) => structuredClone(g)),
    /** 最近一次围栏事件（位置情境信号源）：无事件返回 null，不编造。 */
    lastPlaceEvent: () => {
      const hit = state.geofences.filter((g) => g.lastEventAt)
        .sort((a, b) => b.lastEventAt - a.lastEventAt)[0];
      return hit ? { geofenceId: hit.id, transition: hit.lastTransition || 'enter', at: hit.lastEventAt } : null;
    },
    setNotificationPrefs, ingestNotifications, notificationSummary,
    drainNative, requestPermission, openPermissionSettings, permissionStatus,
    takePhoto, updateWidget, publishShortcuts, removeGeofence,
    _state: () => structuredClone(state), // 测试/导出用，不作前端契约
  };
}

/** 默认单例（前端接线用；kv 默认 localStorage 明文并在 stats 明说，协调者可改注入 M1）。 */
export const secretary = createSecretary();
