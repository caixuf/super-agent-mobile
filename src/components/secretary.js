// C16 贴身秘书 secretary-ui — 秘书首页主动卡 / 快速捕获 / 提醒与日程 /
// 权限申请引导 / 任务跟进时间线。
//
// 定位(docs/capability-roadmap-muse-benchmark.md「贴身秘书」):
// 能力范围内全干, 秘书感靠主动性与记忆, 不靠功能堆砌; 权限逐项申请、
// 用途明说、拒绝可降级。本组件只做呈现与事件上抛, 不私藏真相源:
// 全部数据经 props 注入, 全部动作经 props 回调交给宿主(M10 secretary)。
//
// ---- 与 M10 secretary 模块的接口对齐(契约假设声明) ----
// M10 尚未落地(src/modules/ 无 secretary.js), 以下为本组件按路线图与
// 前端契约 §2.3/§2.4 冻结的假设接口, M10 落地时以此为对齐基线,
// 若 M10 字段不同, 由装配层(C02)做一层映射, 不改本组件:
//   props.snapshot  = M10 getSnapshot() 的返回(也可平铺传同名字段):
//     {
//       items: [{ id, title, at /*ms|ISO*/, kind:'reminder'|'schedule'|'task',
//                 status:'pending'|'done'|'overdue'|'snoozed', detail?, source? }],
//       needYou: [{ id, title, detail?, kind:'memory-candidate'|'overdue'|
//                   'confirm'|'host', actionLabel?, route? }],
//       notifications: null | { total, important, updatedAt,
//                        groups:[{ app, count, latest? }] },
//         // null = 未接入或未授权, 本组件明说缺席, 绝不编造 0 条假摘要
//       permissions: [{ key, status:'granted'|'denied'|'prompt'|'unavailable' }],
//       capabilities: { text:{available,reason?}, voice:{...}, photo:{...} },
//       timeline: [{ id, at, title, detail?,
//                    status:'done'|'doing'|'waiting'|'failed'|'need-you' }],
//     }
//   回调(可返回 Promise; 失败抛 Error, 本组件显式呈现不吞):
//     onCapture(kind:'text'|'voice'|'photo')
//     onItemToggle(id, done) / onItemSnooze(id)
//     onNeedYou(item) / onGoto(route)
//     onRequestPermission(key) -> 'granted'|'denied'|{status} (系统弹窗归 M10)
//     onOpenSettings(key)      // 已拒绝时去系统设置(归 M10 原生层)
//     onRetry()                // state:'error' 时
//   顶层 props: { theme, now, online, state:'ready'|'loading'|'error',
//                 error, assistantName, avatarSrc, snapshot, ...回调 }
//
// 红线(前端契约 §1.1/§3): 无真数据源一律优雅缺席或明说未接入——
// 通知摘要为 null 时不显示假计数; 捕获能力不可用时三键明说原因并禁用,
// 不做点了没反应的死按钮; 未传回调的动作不渲染或禁用明说。
// 纪律: 用户文本一律 textContent; innerHTML 仅静态 SVG 图标串;
// 颜色只引用 C01 token(见 secretary.css), 无主题分支, 无 emoji 图标。

// ------------------------------------------------------------------ 图标
// M4 收敛：全部图标走 C14 primitives 单份注册表（含 hand/mic/camera/pin，
// R2 集成收口已收编），本组件不私藏路径。
import { el, iconEl } from './primitives.js';

const ICON_ALIAS = {
  spark: 'sparkles', cal: 'calendar', chev: 'chevron-right', chevD: 'chevron-down',
  alert: 'alert-triangle', wifiOff: 'wifi-off', snooze: 'moon', host: 'server',
};

function icon(name, cls) {
  return iconEl(ICON_ALIAS[name] || name, { size: 24, className: cls || '' });
}

// ------------------------------------------------------------------ 权限目录
// 用途与拒绝降级文案归组件(产品口径), 状态归 M10 注入; M10 只传
// {key,status} 即可, 也可传 purpose/fallback 覆盖文案。
export const PERMISSION_CATALOG = Object.freeze([
  {
    key: 'notifications', icon: 'bell', name: '通知提醒',
    purpose: '到点的提醒和需要你确认的事，能第一时间喊你。',
    fallback: '不开也能用：提醒只在打开 App 时看得到，锁屏不会响。',
  },
  {
    key: 'exact-alarm', icon: 'clock', name: '准时提醒',
    purpose: '让提醒在你定的那一分钟准时响，不被系统省电推迟。',
    fallback: '不开也能用：提醒可能迟到几分钟，打开 App 时看到的到期状态不受影响。',
  },
  {
    key: 'microphone', icon: 'mic', name: '麦克风',
    purpose: '语音速记：说一句话就记成事项，不用打字。',
    fallback: '不开也能用：快速捕获的语音键会停用，文字记事照常。',
  },
  {
    key: 'camera', icon: 'camera', name: '相机',
    purpose: '拍照记事：拍下票据、白板、包裹面单，我帮你记下来。',
    fallback: '不开也能用：拍照键停用，可改用文字描述或从相册选图（若已接入）。',
  },
  {
    key: 'location', icon: 'pin', name: '位置',
    purpose: '到地方再提醒你，比如到公司提醒交材料、到家提醒拿快递。',
    fallback: '不开也能用：位置提醒不会触发，定时提醒照常。位置只在本机判断。',
  },
  {
    key: 'location-background', icon: 'pin', name: '后台位置',
    purpose: 'App 没打开时，到地方也能提醒你，比如到家提醒拿快递。',
    fallback: '不开也能用：只有打开 App 时才检查位置，路过地点不会主动提醒。位置只在本机判断。',
  },
  {
    key: 'notification-access', icon: 'inbox', name: '通知摘要（通知使用权）',
    purpose: '把各 App 的通知在本机汇总成摘要，重要的先给你看。',
    fallback: '不开也能用：这里不显示通知摘要，其它功能不受影响。摘要只在本机生成。',
  },
  {
    key: 'boot', icon: 'refresh', name: '开机恢复提醒',
    purpose: '手机重启后，把已经设好的提醒重新挂上，不用你先打开 App。',
    fallback: '不开也能用：重启后打开一次 App，提醒就会恢复。',
  },
]);

const PERM_STATUS = {
  granted: { label: '已开启', tone: 'ok' },
  denied: { label: '已拒绝', tone: 'warn' },
  prompt: { label: '未申请', tone: 'neutral' },
  unavailable: { label: '此设备不支持', tone: 'neutral' },
};

const ITEM_KIND = { reminder: '提醒', schedule: '日程', task: '事项' };
const NEED_KIND = {
  'memory-candidate': { icon: 'brain', label: '记忆确认' },
  overdue: { icon: 'clock', label: '已逾期' },
  confirm: { icon: 'hand', label: '等你拍板' },
  host: { icon: 'host', label: '主机跟进' },
};
const TL_STATUS = {
  done: { label: '已完成', tone: 'ok' },
  doing: { label: '跟进中', tone: 'accent' },
  waiting: { label: '等待中', tone: 'neutral' },
  failed: { label: '没办成', tone: 'danger' },
  'need-you': { label: '需要你', tone: 'warn' },
};

const ITEM_CAP = 6;
const TL_CAP = 5;

// ------------------------------------------------------------------ 时间工具
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const sameDay = (a, b) => a.getFullYear() === b.getFullYear()
  && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function dayLabel(d, now) {
  if (sameDay(d, now)) return '今天';
  const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1);
  if (sameDay(d, tmr)) return '明天';
  const yst = new Date(now); yst.setDate(yst.getDate() - 1);
  if (sameDay(d, yst)) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 相对时间人话: 还有 40 分钟 / 已逾期 2 小时 / 明天 09:00。 */
export function relTime(at, now) {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.round((d - now) / 60000);
  if (diffMin >= 0 && diffMin < 60) return diffMin <= 1 ? '马上到点' : `还有 ${diffMin} 分钟`;
  if (diffMin >= 60 && sameDay(d, now)) return `还有 ${Math.floor(diffMin / 60)} 小时${diffMin % 60 ? ` ${diffMin % 60} 分` : ''}`;
  if (diffMin < 0 && diffMin > -60) return `已逾期 ${-diffMin} 分钟`;
  if (diffMin <= -60 && sameDay(d, now)) return `已逾期 ${Math.floor(-diffMin / 60)} 小时`;
  return `${dayLabel(d, now)} ${hm(d)}`;
}

/** 过去时刻人话(通知摘要更新时间等): 12 分钟前 / 2 小时前 / 昨天 21:00。 */
export function agoLabel(at, now) {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.round((now - d) / 60000);
  if (diffMin <= 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  if (sameDay(d, now)) return `${Math.floor(diffMin / 60)} 小时前`;
  return `${dayLabel(d, now)} ${hm(d)}`;
}

function greetingForHour(h) {
  if (h >= 5 && h < 11) return '早上好';
  if (h >= 11 && h < 14) return '中午好';
  if (h >= 14 && h < 18) return '下午好';
  if (h >= 18 && h < 23) return '晚上好';
  return '夜深了';
}

// ------------------------------------------------------------------ 归一化
function toDate(v) {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
const str = (v) => (typeof v === 'string' && v ? v : '');
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
const fn = (v) => (typeof v === 'function' ? v : null);

function normItems(list, now) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x) => x && str(x.title))
    .map((x, i) => {
      const at = toDate(x.at);
      let status = ['pending', 'done', 'overdue', 'snoozed'].includes(x.status) ? x.status : 'pending';
      // 状态缺失时按真实时间推导逾期, 不信任过期快照里的 pending。
      if (status === 'pending' && at && at < now) status = 'overdue';
      const detail = str(x.detail);
      // 来源只上人话：内部英文 id（如本地待办的存储名）不上屏，
      // 与 detail 重复时也不再叠一遍（R2 黑话第二波）。
      const SOURCE_LABEL = { 'local-tasks': '今日待办' };
      let source = SOURCE_LABEL[str(x.source)] || str(x.source);
      if (/^[a-z][a-z0-9_-]*$/i.test(source)) source = '';
      if (source && detail.includes(source)) source = '';
      return {
        id: str(x.id) || `item-${i}`,
        title: x.title,
        at,
        kind: ITEM_KIND[x.kind] ? x.kind : 'task',
        status,
        detail,
        source,
      };
    })
    // 未完成按时间在前(秘书先盯没办的), 已完成按时间沉底; 无时间殿后。
    .sort((a, b) => {
      const rank = (s) => (s === 'done' ? 1 : 0);
      if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
      return (a.at?.getTime() ?? Infinity) - (b.at?.getTime() ?? Infinity);
    });
}

function normNeedYou(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((x) => x && str(x.title)).map((x, i) => ({
    id: str(x.id) || `need-${i}`,
    title: x.title,
    detail: str(x.detail),
    kind: NEED_KIND[x.kind] ? x.kind : 'confirm',
    actionLabel: str(x.actionLabel) || '去处理',
    route: str(x.route),
  }));
}

function normNotifications(n) {
  if (!n || typeof n !== 'object') return null;
  return {
    total: num(n.total),
    important: num(n.important),
    updatedAt: toDate(n.updatedAt),
    groups: (Array.isArray(n.groups) ? n.groups : [])
      .filter((g) => g && str(g.app))
      .map((g) => ({ app: g.app, count: num(g.count), latest: str(g.latest) }))
      .slice(0, 4),
  };
}

function normPermissions(list) {
  const byKey = new Map();
  if (Array.isArray(list)) {
    for (const p of list) {
      if (!p || !str(p.key)) continue;
      // 后端 id 与组件目录 key 的别名在入口收敛，不把内部名带上屏。
      const key = p.key === 'notification-listener' ? 'notification-access' : p.key;
      byKey.set(key, p);
    }
  }
  // 目录内权限恒展示(引导职责); 目录外未知 key 原样追加, 不吞 M10 新权限。
  const out = PERMISSION_CATALOG.map((c) => {
    const p = byKey.get(c.key) || {};
    byKey.delete(c.key);
    return {
      ...c,
      purpose: str(p.purpose) || c.purpose,
      fallback: str(p.fallback) || c.fallback,
      status: PERM_STATUS[p.status] ? p.status : 'prompt',
    };
  });
  for (const p of byKey.values()) {
    out.push({
      key: p.key, icon: 'shield', name: str(p.name) || '其它系统权限',
      purpose: str(p.purpose) || '用途由系统在申请时说明。',
      fallback: str(p.fallback) || '不开启时，相关功能会降级或停用，其它功能不受影响。',
      status: PERM_STATUS[p.status] ? p.status : 'prompt',
    });
  }
  return out;
}

// 能力不可用原因只上人话：宿主传来的「原生语音/相机桥」类内部说法
// 在入口翻译成「App 内可用」，不把实现词甩给用户（R2 黑话第二波）。
function humanReason(reason) {
  return String(reason || '')
    .replace(/浏览器无原生(语音|相机)桥[，,、]?\s*/g, '')
    .replace(/原生语音桥/g, 'App 内语音')
    .replace(/原生相机桥/g, 'App 内相机')
    .trim();
}

function normCapabilities(caps, permissions, hasCapture) {
  const perm = (k) => permissions.find((p) => p.key === k)?.status;
  const one = (kind, permKey, unavailableReason) => {
    const c = (caps && typeof caps === 'object' && caps[kind]) || {};
    if (!hasCapture) return { available: false, reason: '捕获入口未接入' };
    if (c.available === false) return { available: false, reason: humanReason(c.reason) || unavailableReason };
    const st = permKey ? perm(permKey) : 'granted';
    if (st === 'unavailable') return { available: false, reason: unavailableReason };
    return {
      available: true,
      permState: st, // granted / prompt / denied: 决定副文案, 点击仍上抛给 M10 走申请流
      reason: humanReason(c.reason),
    };
  };
  return {
    text: one('text', null, '文字捕获不可用'),
    voice: one('voice', 'microphone', '此设备不支持语音识别'),
    photo: one('photo', 'camera', '此设备不支持拍照'),
  };
}

export function normalizeSecretaryProps(props = {}) {
  const snap = (props.snapshot && typeof props.snapshot === 'object') ? props.snapshot : {};
  const get = (k) => (props[k] !== undefined ? props[k] : snap[k]);
  const now = toDate(props.now) || new Date();
  const permissions = normPermissions(get('permissions'));
  const onCapture = fn(props.onCapture);
  return {
    theme: props.theme === 'nova' ? 'nova' : 'xiaotao',
    now,
    online: props.online !== false,
    state: ['loading', 'error'].includes(props.state) ? props.state : 'ready',
    error: str(props.error) || '秘书数据没读出来，本地事项都还在，稍后重试。',
    assistantName: str(props.assistantName) || (props.theme === 'nova' ? 'Nova' : '小桃'),
    avatarSrc: str(props.avatarSrc),
    items: normItems(get('items'), now),
    needYou: normNeedYou(get('needYou')),
    notifications: normNotifications(get('notifications')),
    permissions,
    capabilities: normCapabilities(get('capabilities'), permissions, Boolean(onCapture)),
    timeline: (Array.isArray(get('timeline')) ? get('timeline') : [])
      .filter((x) => x && str(x.title))
      .map((x, i) => ({
        id: str(x.id) || `tl-${i}`,
        at: toDate(x.at),
        title: x.title,
        detail: str(x.detail),
        status: TL_STATUS[x.status] ? x.status : 'waiting',
      }))
      .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0)),
    onCapture,
    onBack: fn(props.onBack),
    onItemToggle: fn(props.onItemToggle),
    onItemSnooze: fn(props.onItemSnooze),
    onNeedYou: fn(props.onNeedYou),
    onGoto: fn(props.onGoto),
    onRequestPermission: fn(props.onRequestPermission),
    onOpenSettings: fn(props.onOpenSettings),
    onRetry: fn(props.onRetry),
  };
}

/**
 * 主动简报: 只由真实快照推导, 一句说清「今天有什么、下一步是什么」。
 * 纯函数, 供装配层/测试复用; 无数据时说清爽, 不编造事项。
 */
export function deriveBriefing(p) {
  const open = p.items.filter((i) => i.status !== 'done');
  // 今日事项含无时间未完成待办（R2 P1-1 假零根治）：无时间待办就是
  // 今天要盯的事，与首页今日待办、日程列表同一口径，不再报 0。
  const todayOpen = open.filter((i) => !i.at || sameDay(i.at, p.now));
  const untimed = open.filter((i) => !i.at);
  const overdue = open.filter((i) => i.status === 'overdue');
  const next = open.filter((i) => i.at && i.at >= p.now)
    .sort((a, b) => a.at - b.at)[0] || null;
  const parts = [];
  if (overdue.length) parts.push(`有 ${overdue.length} 件已经逾期，先处理它们`);
  if (p.needYou.length) parts.push(`${p.needYou.length} 件事等你拍板`);
  if (next) parts.push(`下一件是 ${hm(next.at)}「${next.title}」`);
  if (untimed.length) parts.push(`还有 ${untimed.length} 件没定时间的待办，想起来就做`);
  if (p.notifications?.important) parts.push(`通知里有 ${p.notifications.important} 条重要的`);
  let headline;
  if (parts.length) headline = `${parts.join('；')}。`;
  else if (p.items.length && p.items.every((i) => i.status === 'done')) headline = '今天的事都办完了，剩下的交给我盯着。';
  else if (!p.items.length && !p.needYou.length) headline = '今天很清爽，暂时没有事项。有事随手记给我，我来盯着。';
  else if (open.length) headline = `还有 ${open.length} 件未完成，我盯着，有变化第一时间告诉你。`;
  else headline = '暂时没有要紧事，我盯着，有变化第一时间告诉你。';
  return {
    headline,
    counts: {
      today: todayOpen.length,
      untimed: untimed.length,
      reminders: open.filter((i) => i.kind === 'reminder').length,
      needYou: p.needYou.length,
      overdue: overdue.length,
      notifImportant: p.notifications ? p.notifications.important : null,
    },
    next,
  };
}

// ------------------------------------------------------------------ 组件
// update 浅比较签名：归一化 props 的数据面（回调按引用另比、now 按分钟），
// 同签名不全量重建（M3 组件内早退，不只靠路由签名挡）。
function secretarySig(p) {
  return JSON.stringify(p, (k, v) => {
    if (typeof v === 'function') return undefined;
    if (k === 'now' && v instanceof Date) return Math.floor(v.getTime() / 60000);
    if (v instanceof Date) return v.getTime();
    return v;
  });
}
const CALLBACK_KEYS = ['onCapture', 'onBack', 'onItemToggle', 'onItemSnooze',
  'onNeedYou', 'onGoto', 'onRequestPermission', 'onOpenSettings', 'onRetry'];

let secretarySeq = 0;

export function mountSecretary(root, props = {}) {
  const uid = `sec-${++secretarySeq}`;
  if (!root) throw new Error('mountSecretary: 挂载点不存在');
  let rawProps = props;
  let p = normalizeSecretaryProps(props);
  let destroyed = false;

  // 组件内 UI 状态(非真相源): 展开/忙碌/提示/权限结果覆盖。
  const ui = {
    itemsExpanded: false,
    tlExpanded: false,
    permExpanded: false, // 默认折叠只露已开启 x/8（R2 P1-3 首屏密度）
    busy: new Set(),
    notice: null, // {tone:'ok'|'danger'|'neutral', text}
    permOverride: new Map(), // 回调明确返回 status 时才覆盖, 不假装已授权
  };

  root.classList.add('sec');

  function permStatus(perm) {
    return ui.permOverride.get(perm.key) || perm.status;
  }

  function chip(text, tone = 'neutral') {
    return el('span', `sec-chip sec-chip--${tone}`, text);
  }

  function sectionHead(iconName, title, sub, extra) {
    const head = el('div', 'sec-sec__head');
    const ic = el('span', 'sec-sec__ic');
    ic.append(icon(iconName, 'sec-sec__svg'));
    head.append(ic);
    const titles = el('div', 'sec-sec__titles');
    titles.append(el('h2', 'sec-sec__title', title));
    if (sub) titles.append(el('p', 'sec-sec__sub', sub));
    head.append(titles);
    if (extra) head.append(extra);
    return head;
  }

  // ---- 主动卡 ----
  function hero(brief) {
    const sec = el('section', 'sec-hero');
    sec.setAttribute('aria-label', '秘书简报');
    const top = el('div', 'sec-hero__top');
    if (p.avatarSrc) {
      const img = el('img', 'sec-hero__avatar');
      img.src = p.avatarSrc;
      img.alt = '';
      img.width = 44; img.height = 44;
      img.decoding = 'async';
      img.addEventListener('error', () => img.remove(), { once: true });
      top.append(img);
    } else {
      const av = el('span', 'sec-hero__avatar sec-hero__avatar--icon');
      av.append(icon('spark', 'sec-hero__avatar-svg'));
      top.append(av);
    }
    const titles = el('div', 'sec-hero__titles');
    const nameGap = /^[A-Za-z]/.test(p.assistantName) ? ' ' : '';
    titles.append(el('h1', 'sec-hero__greet', `${greetingForHour(p.now.getHours())}，我是${nameGap}${p.assistantName}`));
    titles.append(el('p', 'sec-hero__date',
      `${p.now.getMonth() + 1}月${p.now.getDate()}日 ${'星期日星期一星期二星期三星期四星期五星期六'.slice(p.now.getDay() * 3, p.now.getDay() * 3 + 3)} · 你的贴身秘书`));
    top.append(titles);
    const pill = el('span', `sec-hero__pill${p.online ? '' : ' is-offline'}`);
    pill.append(el('i', 'sec-hero__dot'));
    pill.append(el('span', '', p.online ? '在线盯着' : '本地盯着'));
    top.append(pill);
    sec.append(top);

    const briefEl = el('p', 'sec-hero__brief', brief.headline);
    briefEl.setAttribute('role', 'status');
    sec.append(briefEl);

    // 四格真计数: 点按滚到对应区块(组件内真实行为, 非死按钮)。
    const stats = [
      { key: 'items', label: '今日事项', value: String(brief.counts.today), sub: brief.counts.overdue ? `${brief.counts.overdue} 件逾期` : brief.counts.untimed ? `${brief.counts.untimed} 件没定时间` : '未完成', warn: brief.counts.overdue > 0 },
      { key: 'items', label: '提醒待响', value: String(brief.counts.reminders), sub: '含日程提醒' },
      { key: 'need', label: '需要你', value: String(brief.counts.needYou), sub: brief.counts.needYou ? '等你拍板' : '暂无待确认', warn: brief.counts.needYou > 0 },
      {
        key: 'notif', label: '通知摘要',
        value: brief.counts.notifImportant == null ? '未接入' : String(brief.counts.notifImportant),
        sub: brief.counts.notifImportant == null ? '授权后汇总' : '条重要的',
        warn: (brief.counts.notifImportant || 0) > 0,
      },
    ];
    const grid = el('div', 'sec-hero__stats');
    for (const s of stats) {
      const b = el('button', `sec-stat${s.warn ? ' is-warn' : ''}`);
      b.type = 'button';
      b.dataset.action = 'goto-section';
      b.dataset.target = s.key;
      b.dataset.focusKey = `stat-${s.label}`;
      b.setAttribute('aria-label', `${s.label}：${s.value}，${s.sub}，查看详情`);
      b.append(el('span', 'sec-stat__label', s.label));
      b.append(el('strong', 'sec-stat__value', s.value));
      b.append(el('span', 'sec-stat__sub', s.sub));
      grid.append(b);
    }
    sec.append(grid);
    return sec;
  }

  // ---- 快速捕获 ----
  // 首屏密度（R2 P1-3）：不可用的捕获方式不占黄金位卡面，
  // 合并成一行明说原因；可用的照常大卡。明说不假装、也不藏。
  function capture() {
    const sec = el('section', 'sec-sec');
    sec.setAttribute('aria-label', '快速捕获');
    sec.append(sectionHead('spark', '随手记给我', '想到什么就丢过来，剩下的我来整理跟进'));
    const tiles = [
      { kind: 'text', icon: 'pencil', label: '文字记事', ready: '打字记一件' },
      { kind: 'voice', icon: 'mic', label: '语音速记', ready: '说一句话就记', permName: '麦克风' },
      { kind: 'photo', icon: 'camera', label: '拍照记事', ready: '拍下来我记', permName: '相机' },
    ];
    const usable = tiles.filter((t) => p.capabilities[t.kind].available);
    const unusable = tiles.filter((t) => !p.capabilities[t.kind].available);
    if (usable.length) {
      const row = el('div', `sec-capture${usable.length === 1 ? ' sec-capture--single' : ''}`);
      for (const t of usable) {
        const cap = p.capabilities[t.kind];
        const busy = ui.busy.has(`capture-${t.kind}`);
        const b = el('button', 'sec-capture__tile');
        b.type = 'button';
        b.dataset.action = 'capture';
        b.dataset.kind = t.kind;
        b.dataset.focusKey = `capture-${t.kind}`;
        let sub;
        if (busy) {
          b.disabled = true;
          b.setAttribute('aria-busy', 'true');
          sub = '正在打开…';
        } else if (cap.permState === 'prompt') sub = `点开申请${t.permName}权限`;
        else if (cap.permState === 'denied') sub = `${t.permName}已拒绝，点开去开启`;
        else sub = t.ready;
        b.setAttribute('aria-label', `${t.label}：${sub}`);
        const ic = el('span', 'sec-capture__ic');
        ic.append(icon(t.icon, 'sec-capture__svg'));
        b.append(ic, el('span', 'sec-capture__label', t.label), el('span', 'sec-capture__sub', sub));
        row.append(b);
      }
      sec.append(row);
    }
    if (unusable.length) {
      const reasons = [...new Set(unusable.map((t) => p.capabilities[t.kind].reason).filter(Boolean))];
      const note = el('p', 'sec-capture__note');
      note.append(icon('info', 'sec-capture__note-ic'));
      note.append(el('span', '',
        `${unusable.map((t) => t.label).join('和')}${reasons.length ? `：${reasons.join('；')}` : '暂时用不了'}。`));
      sec.append(note);
    }
    return sec;
  }

  // ---- 需要你 ----
  function needYou() {
    const sec = el('section', 'sec-sec');
    sec.id = `${uid}-need`;
    sec.dataset.sec = 'need';
    sec.setAttribute('aria-label', '需要你');
    const badge = p.needYou.length ? chip(`${p.needYou.length} 件`, 'warn') : chip('已清零', 'ok');
    sec.append(sectionHead('hand', '需要你', '只有你能拍板的事，我都攒在这里', badge));
    if (!p.needYou.length) {
      const empty = el('div', 'sec-empty');
      empty.append(icon('check', 'sec-empty__ic'));
      empty.append(el('p', '', '暂时没有需要你确认的事，放心忙你的。'));
      sec.append(empty);
      return sec;
    }
    const list = el('ul', 'sec-need');
    for (const item of p.needYou) {
      const li = el('li', 'sec-need__row');
      const meta = NEED_KIND[item.kind];
      const ic = el('span', 'sec-need__ic');
      ic.append(icon(meta.icon, 'sec-need__svg'));
      li.append(ic);
      const body = el('div', 'sec-need__body');
      const titleRow = el('div', 'sec-need__titlerow');
      titleRow.append(el('b', 'sec-need__title', item.title));
      titleRow.append(chip(meta.label, item.kind === 'overdue' ? 'danger' : 'warn'));
      body.append(titleRow);
      if (item.detail) body.append(el('p', 'sec-need__detail', item.detail));
      li.append(body);
      const canAct = p.onNeedYou || (item.route && p.onGoto);
      if (canAct) {
        const busy = ui.busy.has(`need-${item.id}`);
        const b = el('button', 'sec-btn sec-btn--soft');
        b.type = 'button';
        b.dataset.action = 'need-you';
        b.dataset.id = item.id;
        b.dataset.focusKey = `need-${item.id}`;
        b.disabled = busy;
        if (busy) b.setAttribute('aria-busy', 'true');
        b.append(el('span', '', busy ? '处理中…' : item.actionLabel));
        b.append(icon('chev', 'sec-btn__chev'));
        li.append(b);
      }
      list.append(li);
    }
    sec.append(list);
    return sec;
  }

  // ---- 提醒与日程 ----
  function items() {
    const sec = el('section', 'sec-sec');
    sec.id = `${uid}-items`;
    sec.dataset.sec = 'items';
    sec.setAttribute('aria-label', '提醒与日程');
    const open = p.items.filter((i) => i.status !== 'done').length;
    sec.append(sectionHead('cal', '提醒与日程',
      p.items.length ? `${open} 件未完成，按时间排好` : '还没有事项，记一件给我吧'));
    if (!p.items.length) {
      const empty = el('div', 'sec-empty');
      empty.append(icon('cal', 'sec-empty__ic'));
      empty.append(el('p', '', '空空的。用上面的文字、语音或拍照，随手记第一件。'));
      sec.append(empty);
      return sec;
    }
    const shown = ui.itemsExpanded ? p.items : p.items.slice(0, ITEM_CAP);
    const list = el('ul', 'sec-items');
    for (const item of shown) {
      const li = el('li', `sec-item is-${item.status}`);
      const time = el('div', 'sec-item__time');
      time.append(el('strong', '', item.at ? hm(item.at) : '--:--'));
      time.append(el('span', '', item.at ? dayLabel(item.at, p.now) : '随时'));
      li.append(time);
      li.append(el('span', 'sec-item__rail'));
      const body = el('div', 'sec-item__body');
      const titleRow = el('div', 'sec-item__titlerow');
      titleRow.append(el('b', 'sec-item__title', item.title));
      titleRow.append(chip(ITEM_KIND[item.kind], item.kind === 'reminder' ? 'accent' : 'neutral'));
      if (item.status === 'overdue') titleRow.append(chip('已逾期', 'danger'));
      if (item.status === 'snoozed') titleRow.append(chip('已延后', 'neutral'));
      if (item.status === 'done') titleRow.append(chip('已完成', 'ok'));
      body.append(titleRow);
      const meta = [item.at && item.status !== 'done' ? relTime(item.at, p.now) : '', item.detail, item.source]
        .filter(Boolean).join(' · ');
      if (meta) body.append(el('p', 'sec-item__meta', meta));
      li.append(body);

      const ops = el('div', 'sec-item__ops');
      if (p.onItemSnooze && item.status !== 'done') {
        const busy = ui.busy.has(`snooze-${item.id}`);
        const b = el('button', 'sec-iconbtn');
        b.type = 'button';
        b.dataset.action = 'snooze';
        b.dataset.id = item.id;
        b.dataset.focusKey = `snooze-${item.id}`;
        b.disabled = busy;
        b.setAttribute('aria-label', `延后提醒「${item.title}」`);
        b.append(icon('snooze', 'sec-iconbtn__svg'));
        ops.append(b);
      }
      if (p.onItemToggle) {
        const done = item.status === 'done';
        const busy = ui.busy.has(`toggle-${item.id}`);
        const b = el('button', `sec-check${done ? ' is-done' : ''}`);
        b.type = 'button';
        b.dataset.action = 'toggle';
        b.dataset.id = item.id;
        b.dataset.focusKey = `toggle-${item.id}`;
        b.disabled = busy;
        b.setAttribute('aria-pressed', done ? 'true' : 'false');
        b.setAttribute('aria-label', done ? `把「${item.title}」改回未完成` : `完成「${item.title}」`);
        b.append(icon('check', 'sec-check__svg'));
        ops.append(b);
      }
      if (ops.childNodes.length) li.append(ops);
      list.append(li);
    }
    sec.append(list);
    if (p.items.length > ITEM_CAP) {
      const b = el('button', 'sec-more');
      b.type = 'button';
      b.dataset.action = 'toggle-items';
      b.dataset.focusKey = 'toggle-items';
      b.setAttribute('aria-expanded', ui.itemsExpanded ? 'true' : 'false');
      b.append(el('span', '', ui.itemsExpanded ? '收起' : `还有 ${p.items.length - ITEM_CAP} 件，展开看`));
      b.append(icon('chevD', `sec-more__chev${ui.itemsExpanded ? ' is-up' : ''}`));
      sec.append(b);
    }
    return sec;
  }

  // ---- 通知摘要 ----
  function notifications() {
    const sec = el('section', 'sec-sec');
    sec.id = `${uid}-notif`;
    sec.dataset.sec = 'notif';
    sec.setAttribute('aria-label', '通知摘要');
    const n = p.notifications;
    const access = p.permissions.find((x) => x.key === 'notification-access');
    const accessStatus = access ? permStatus(access) : 'prompt';
    sec.append(sectionHead('inbox', '通知摘要',
      n ? `共 ${n.total} 条，重要的 ${n.important} 条${n.updatedAt ? ` · ${agoLabel(n.updatedAt, p.now)}更新` : ''}`
        : '把各 App 的通知攒成一页，重要的先看'));
    if (!n) {
      // 未接入/未授权: 明说降级, 不显示假 0 条。
      const box = el('div', 'sec-degraded');
      box.append(icon('shield', 'sec-degraded__ic'));
      const body = el('div', 'sec-degraded__body');
      body.append(el('b', '', accessStatus === 'denied' ? '通知使用权已拒绝，摘要暂停' : '还没开启通知摘要'));
      body.append(el('p', '', '开启后我只在本机汇总，不上传。不开也不影响提醒、日程和记忆。'));
      box.append(body);
      if (accessStatus !== 'unavailable' && (p.onRequestPermission || p.onOpenSettings)) {
        const b = el('button', 'sec-btn sec-btn--soft');
        b.type = 'button';
        b.dataset.action = accessStatus === 'denied' && p.onOpenSettings ? 'perm-settings' : 'perm-request';
        b.dataset.key = 'notification-access';
        b.dataset.focusKey = 'notif-enable';
        b.disabled = ui.busy.has('perm-notification-access');
        b.append(el('span', '', accessStatus === 'denied' ? '去开启' : '开启摘要'));
        box.append(b);
      }
      sec.append(box);
      return sec;
    }
    if (!n.groups.length) {
      const empty = el('div', 'sec-empty');
      empty.append(icon('check', 'sec-empty__ic'));
      empty.append(el('p', '', n.total ? '通知都看过了，没有需要你留意的。' : '暂时没有新通知，清净。'));
      sec.append(empty);
      return sec;
    }
    const list = el('ul', 'sec-notif');
    for (const g of n.groups) {
      const li = el('li', 'sec-notif__row');
      li.append(el('span', 'sec-notif__app', g.app));
      if (g.latest) li.append(el('span', 'sec-notif__latest', g.latest));
      li.append(chip(`${g.count} 条`, g.count >= 5 ? 'warn' : 'neutral'));
      list.append(li);
    }
    sec.append(list);
    return sec;
  }

  // ---- 权限引导 ----
  function permissions() {
    const sec = el('section', 'sec-sec');
    sec.id = `${uid}-perm`;
    sec.dataset.sec = 'perm';
    sec.setAttribute('aria-label', '权限');
    const granted = p.permissions.filter((x) => permStatus(x) === 'granted').length;
    const pending = p.permissions.length - granted;
    const expanded = ui.permExpanded;
    const toggle = el('button', 'sec-more sec-more--inline');
    toggle.type = 'button';
    toggle.dataset.action = 'toggle-perm';
    toggle.dataset.focusKey = 'toggle-perm';
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    toggle.append(el('span', '', expanded ? '收起' : '展开'));
    toggle.append(icon('chevD', `sec-more__chev${expanded ? ' is-up' : ''}`));
    sec.append(sectionHead('shield', '权限，逐项说清',
      pending ? `已开启 ${granted}/${p.permissions.length}，剩下的不用全开，按需来` : '需要的都开好了，随时可在系统设置里关',
      toggle));
    if (!expanded) return sec;

    const list = el('ul', 'sec-perm');
    for (const perm of p.permissions) {
      const status = permStatus(perm);
      const meta = PERM_STATUS[status];
      const li = el('li', `sec-perm__row is-${status}`);
      const ic = el('span', 'sec-perm__ic');
      ic.append(icon(perm.icon, 'sec-perm__svg'));
      li.append(ic);
      const body = el('div', 'sec-perm__body');
      const titleRow = el('div', 'sec-perm__titlerow');
      titleRow.append(el('b', 'sec-perm__name', perm.name));
      titleRow.append(chip(meta.label, meta.tone));
      body.append(titleRow);
      body.append(el('p', 'sec-perm__purpose', perm.purpose));
      if (status !== 'granted') {
        body.append(el('p', 'sec-perm__fallback', perm.fallback));
      }
      li.append(body);

      const busy = ui.busy.has(`perm-${perm.key}`);
      if (status === 'prompt' && p.onRequestPermission) {
        const b = el('button', 'sec-btn sec-btn--primary');
        b.type = 'button';
        b.dataset.action = 'perm-request';
        b.dataset.key = perm.key;
        b.dataset.focusKey = `perm-${perm.key}`;
        b.disabled = busy;
        if (busy) b.setAttribute('aria-busy', 'true');
        b.append(el('span', '', busy ? '申请中…' : '开启'));
        li.append(b);
      } else if (status === 'denied' && p.onOpenSettings) {
        const b = el('button', 'sec-btn sec-btn--soft');
        b.type = 'button';
        b.dataset.action = 'perm-settings';
        b.dataset.key = perm.key;
        b.dataset.focusKey = `perm-${perm.key}`;
        b.disabled = busy;
        b.append(el('span', '', busy ? '打开中…' : '去设置'));
        li.append(b);
      } else if (status === 'granted') {
        const ok = el('span', 'sec-perm__ok');
        ok.append(icon('check', 'sec-perm__ok-svg'));
        li.append(ok);
      } else if (status !== 'unavailable') {
        // 无回调 = 宿主未接入申请流, 明说而不是放死按钮。
        li.append(chip('申请入口未接入', 'neutral'));
      }
      list.append(li);
    }
    sec.append(list);
    sec.append(el('p', 'sec-sec__foot', '每一项都可以拒绝，拒绝后上面写了会降级成什么样，不会偷偷再申请。'));
    return sec;
  }

  // ---- 跟进时间线 ----
  function timeline() {
    const sec = el('section', 'sec-sec');
    sec.setAttribute('aria-label', '任务跟进');
    sec.append(sectionHead('clock', '跟进动态', '你交代的事，我办到哪一步都记在这里'));
    if (!p.timeline.length) {
      const empty = el('div', 'sec-empty');
      empty.append(icon('clock', 'sec-empty__ic'));
      empty.append(el('p', '', '还没有跟进记录。交代我一件事，这里就会开始记。'));
      sec.append(empty);
      return sec;
    }
    const shown = ui.tlExpanded ? p.timeline : p.timeline.slice(0, TL_CAP);
    const list = el('ol', 'sec-tl');
    for (const entry of shown) {
      const meta = TL_STATUS[entry.status];
      const li = el('li', `sec-tl__row is-${entry.status}`);
      li.append(el('span', 'sec-tl__dot'));
      const body = el('div', 'sec-tl__body');
      const titleRow = el('div', 'sec-tl__titlerow');
      titleRow.append(el('b', 'sec-tl__title', entry.title));
      titleRow.append(chip(meta.label, meta.tone));
      body.append(titleRow);
      const metaText = [entry.at ? `${dayLabel(entry.at, p.now)} ${hm(entry.at)}` : '', entry.detail]
        .filter(Boolean).join(' · ');
      if (metaText) body.append(el('p', 'sec-tl__meta', metaText));
      li.append(body);
      list.append(li);
    }
    sec.append(list);
    if (p.timeline.length > TL_CAP) {
      const b = el('button', 'sec-more');
      b.type = 'button';
      b.dataset.action = 'toggle-tl';
      b.dataset.focusKey = 'toggle-tl';
      b.setAttribute('aria-expanded', ui.tlExpanded ? 'true' : 'false');
      b.append(el('span', '', ui.tlExpanded ? '收起' : `还有 ${p.timeline.length - TL_CAP} 条动态`));
      b.append(icon('chevD', `sec-more__chev${ui.tlExpanded ? ' is-up' : ''}`));
      sec.append(b);
    }
    return sec;
  }

  function skeleton() {
    const wrap = el('div', 'sec-skel');
    wrap.setAttribute('aria-hidden', 'true');
    for (const cls of ['sec-skel__hero', 'sec-skel__row', 'sec-skel__card', 'sec-skel__card']) {
      wrap.append(el('div', cls));
    }
    return wrap;
  }

  function backBar() {
    // 二级屏返回钮(R1 P2): 不再只能点 tab 离开。优先 onBack, 其次 onGoto('me'),
    // 都没有时走 hash 路由(壳层 hashchange 接管)。
    const bar = el('div', 'sec-backbar');
    const b = el('button', 'sec-back');
    b.type = 'button';
    b.dataset.action = 'back';
    b.dataset.focusKey = 'back';
    b.setAttribute('aria-label', '返回上一页');
    const ic = icon('chev', 'sec-back__ic');
    b.append(ic, el('span', '', '返回'));
    bar.append(b);
    return bar;
  }

  function render() {
    const active = document.activeElement;
    const focusKey = active && root.contains(active) ? active.dataset?.focusKey : '';
    root.classList.add('sec');
    root.classList.toggle('sec--nova', p.theme === 'nova');
    root.classList.toggle('sec--xiaotao', p.theme !== 'nova');
    root.setAttribute('aria-busy', p.state === 'loading' ? 'true' : 'false');
    root.replaceChildren();
    root.append(backBar());

    if (p.state === 'loading') {
      const sr = el('p', 'sec-sr', '正在整理今天的事项…');
      sr.setAttribute('role', 'status');
      root.append(sr, skeleton());
      return;
    }

    if (ui.notice) {
      const note = el('div', `sec-notice sec-notice--${ui.notice.tone}`);
      note.setAttribute('role', ui.notice.tone === 'danger' ? 'alert' : 'status');
      note.append(icon(ui.notice.tone === 'danger' ? 'alert' : 'check', 'sec-notice__ic'));
      note.append(el('p', '', ui.notice.text));
      const close = el('button', 'sec-notice__close');
      close.type = 'button';
      close.dataset.action = 'dismiss-notice';
      close.dataset.focusKey = 'dismiss-notice';
      close.setAttribute('aria-label', '关闭提示');
      close.append(icon('chev', 'sec-notice__close-svg'));
      note.append(close);
      root.append(note);
    }

    if (p.state === 'error') {
      const box = el('section', 'sec-error');
      box.setAttribute('role', 'alert');
      box.append(icon('alert', 'sec-error__ic'));
      const body = el('div', 'sec-error__body');
      body.append(el('b', '', '秘书数据没读出来'));
      body.append(el('p', '', p.error));
      box.append(body);
      if (p.onRetry) {
        const b = el('button', 'sec-btn sec-btn--soft');
        b.type = 'button';
        b.dataset.action = 'retry';
        b.dataset.focusKey = 'retry';
        b.append(icon('refresh', 'sec-btn__ic'));
        b.append(el('span', '', '重试'));
        box.append(b);
      }
      root.append(box);
      // 错误时仍给捕获入口: 记事不该被读失败挡住。
      root.append(capture());
    } else {
      root.append(hero(deriveBriefing(p)), capture(), needYou(), items(), notifications(), permissions(), timeline());
    }
    root.append(el('p', 'sec-foot', '事项、记忆与通知摘要都只存在这台手机里；连上自部署主机后，也只在你自己的机器间流动。'));

    if (focusKey) {
      const next = root.querySelector(`[data-focus-key="${focusKey.replace(/["\\]/g, '')}"]`);
      if (next && !next.disabled) next.focus({ preventScroll: true });
    }
  }

  // ---- 异步动作: busy 防重 + 成功/失败显式提示, 禁止静默失败 ----
  async function runAction(busyKey, fnCall, { okText, failText } = {}) {
    if (ui.busy.has(busyKey)) return;
    ui.busy.add(busyKey);
    render();
    try {
      const result = await fnCall();
      if (okText) ui.notice = { tone: 'ok', text: typeof okText === 'function' ? okText(result) : okText };
      return result;
    } catch (err) {
      ui.notice = {
        tone: 'danger',
        text: `${failText || '这一步没办成'}：${err?.message || '未知错误'}。事项都还在，可以再试一次。`,
      };
      return undefined;
    } finally {
      ui.busy.delete(busyKey);
      if (!destroyed) render();
    }
  }

  function onClick(e) {
    const b = e.target.closest('button[data-action]');
    if (!b || !root.contains(b) || b.disabled) return;
    const { action, id, key, kind, target } = b.dataset;
    switch (action) {
      case 'back':
        if (p.onBack) p.onBack();
        else if (p.onGoto) p.onGoto('me');
        else location.hash = 'me';
        break;
      case 'goto-section': {
        const dest = root.querySelector(`[data-sec="${target}"]`);
        dest?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'capture':
        runAction(`capture-${kind}`, () => p.onCapture(kind), {
          failText: '捕获没打开',
        });
        break;
      case 'need-you': {
        const item = p.needYou.find((x) => x.id === id);
        if (!item) break;
        if (p.onNeedYou) runAction(`need-${id}`, () => p.onNeedYou(item), { failText: '这件事没处理成' });
        else if (item.route && p.onGoto) p.onGoto(item.route);
        break;
      }
      case 'toggle': {
        const item = p.items.find((x) => x.id === id);
        if (item && p.onItemToggle) {
          runAction(`toggle-${id}`, () => p.onItemToggle(id, item.status !== 'done'), {
            failText: '状态没更新成',
          });
        }
        break;
      }
      case 'snooze':
        if (p.onItemSnooze) {
          runAction(`snooze-${id}`, () => p.onItemSnooze(id), {
            okText: '好，我延后再提醒你。',
            failText: '延后没设置成',
          });
        }
        break;
      case 'perm-request': {
        const perm = p.permissions.find((x) => x.key === key);
        if (!perm || !p.onRequestPermission) break;
        runAction(`perm-${key}`, () => p.onRequestPermission(key), {
          okText: (result) => {
            const status = typeof result === 'string' ? result : result?.status;
            if (PERM_STATUS[status]) {
              ui.permOverride.set(key, status);
              return status === 'granted'
                ? `${perm.name}已开启，谢谢信任。`
                : `没关系，${perm.name}先不开，降级方式写在下面了。`;
            }
            return '申请已发出，等系统结果，回来这里会更新。';
          },
          failText: `${perm.name}申请没发出去`,
        });
        break;
      }
      case 'perm-settings': {
        const perm = p.permissions.find((x) => x.key === key);
        if (perm && p.onOpenSettings) {
          runAction(`perm-${key}`, () => p.onOpenSettings(key), {
            okText: '已打开系统设置，回来这里会更新状态。',
            failText: '系统设置没打开',
          });
        }
        break;
      }
      case 'toggle-items': ui.itemsExpanded = !ui.itemsExpanded; render(); break;
      case 'toggle-tl': ui.tlExpanded = !ui.tlExpanded; render(); break;
      case 'toggle-perm':
        ui.permExpanded = !ui.permExpanded;
        render();
        break;
      case 'dismiss-notice': ui.notice = null; render(); break;
      case 'retry': p.onRetry?.(); break;
      default: break;
    }
  }

  root.addEventListener('click', onClick);
  render();

  return {
    update(nextProps = {}) {
      if (destroyed) return;
      const prev = p;
      rawProps = { ...rawProps, ...nextProps };
      // 快照更新后权限以 M10 为准, 清掉旧覆盖, 避免状态说谎。
      const hadOverride = ui.permOverride.size > 0;
      if (nextProps.snapshot || nextProps.permissions) ui.permOverride.clear();
      p = normalizeSecretaryProps(rawProps);
      const sameData = secretarySig(p) === secretarySig(prev);
      const sameCallbacks = CALLBACK_KEYS.every((k) => p[k] === prev[k]);
      if (sameData && sameCallbacks && !hadOverride) return; // 浅比较早退
      render();
    },
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      root.replaceChildren();
      root.classList.remove('sec', 'sec--xiaotao', 'sec--nova');
    },
  };
}
