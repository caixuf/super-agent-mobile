// C10 日程 / 待办 — components/tasks.js
// 契约: docs/frontend-components-contract.md §3 C10 / §2.3 / §2.4
//
// 职责: 今日进度(真完成率) · 本地待办 CRUD(添加解析 HH:MM 标题 / 勾选 /
//       编辑 / 删除可撤销 / 逾期高亮) · 单列表(波5 删镜像区，候选记忆一行入口 +
//       逾期任务, 计数经 onCountsChange 与角标对账) · 主机任务区
//       (仅 sync 已配置时出现: loading 骨架 / 错误可重试 / 来源标注 / 只读) ·
//       本地保存说明(系统通知未接入明说, 无假开关)。
//
// props: { counts, syncConfigured, onGoto(route), onCountsChange(patch),
//          fetchHostTasks? }  // fetchHostTasks 可选注入(测试/联调), 缺省用 api.js
// 返回: { update(nextProps), destroy(), refreshHost(), getCounts() }
//
// 数据: localStorage `sa_tasks_v1`(前端自有键)。新装默认空 —— 旧版三条假
// 种子若与种子完全一致则一次性清除并明示(迁移逻辑归本组件, §3 C10)。
// 条目结构向后兼容旧版 {t,b,s,done}, 新增 id/date/createdAt/doneAt;
// 旧条目无 date 时按「今天」理解(无法追溯真实日期, 首次保存时落盘)。
//
// 纪律: 用户文本一律 textContent 渲染(不拼 innerHTML); 异步三态齐全;
// 主机返回防御式解析(数组或 {tasks:[...]}, title/name/status 容错),
// 失败显式报错不吞; 颜色只引用 C01 token(见 tasks.css)。
import { fetchHostTasks as defaultFetchHostTasks } from '../api.js';
import { el as h, icon as primIcon, dotsHintSeen, markDotsHintSeen, dotsHintRow } from './primitives.js';
// 计数/到期/假种子公式唯一源在 src/app/counts.js（线 C 维护）：
// 本组件只引用，不再双份实现（M1/M6）。
import {
  TASKS_KEY, dateKey, localTaskDueAt, isTaskOverdue, isLegacyTaskSeeds,
  computeCounts as computeCountsShared,
} from '../app/counts.js';

const TKEY = TASKS_KEY;
const HOST_TIMEOUT_MS = 10000;
const HOST_RENDER_CAP = 20;

// M4 收敛：图标走 C14 primitives 单份（静态串无用户数据）。
const ICON_ALIAS = { cal: 'calendar', chev: 'chevron-right', spark: 'sparkles', alert: 'alert-triangle' };
const iconSvg = (name, size = 20) => primIcon(ICON_ALIAS[name] || name, { size });

const pad = (n) => String(n).padStart(2, '0');
const uid = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// "HH:MM" -> 当日分钟数; 无效/无时间返回 null
function timeMinutes(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  if (!m) return null;
  const hh = +m[1]; const mm = +m[2];
  if (hh > 23 || mm > 59) return null;
  return hh * 60 + mm;
}
const normTime = (t) => {
  const mins = timeMinutes(t);
  return mins == null ? '--:--' : `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
};

// 到期/逾期走 counts.js 单源（无时间任务永不逾期，与秘书/角标同口径）。
const dueAt = (task, now = new Date()) => localTaskDueAt(task, now);
const isOverdue = (task, now) => isTaskOverdue(task, now);

function dayWord(task, now) {
  if (!task.date || task.date === dateKey(now)) return '';
  const [y, mo, d] = task.date.split('-').map(Number);
  const day = new Date(y, (mo || 1) - 1, d || 1);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((day - today) / 86400_000);
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff >= 3 && diff <= 6) return `周${'日一二三四五六'[day.getDay()]}`;
  return `${day.getMonth() + 1}月${day.getDate()}日`;
}

function relLabel(task, now) {
  if (task.done) return '已完成';
  const due = dueAt(task);
  const word = dayWord(task, now);
  if (!due) return word ? `${word}随时` : '想起来就做';
  if (word && due > now) return word;
  const diffMin = Math.round((due - now) / 60000);
  const dayPrefix = task.date && task.date !== dateKey(now)
    ? `${due.getMonth() + 1}月${due.getDate()}日 ` : '';
  if (diffMin < 0) {
    const late = -diffMin;
    const human = late < 60 ? `${late} 分钟` : late < 1440
      ? `${Math.floor(late / 60)} 小时${late % 60 ? ` ${late % 60} 分` : ''}`
      : `${Math.floor(late / 1440)} 天`;
    return `${dayPrefix}已逾期 ${human}`;
  }
  if (diffMin === 0) return '就是现在';
  if (diffMin < 60) return `${diffMin} 分钟后`;
  if (diffMin < 1440) return `${Math.floor(diffMin / 60)} 小时${diffMin % 60 ? ` ${diffMin % 60} 分` : ''}后`;
  return `${dayPrefix}${Math.floor(diffMin / 1440)} 天后`;
}

// 添加输入解析: "18:30 健身" / "明天 18:30 健身" / "周五 18:30 接她" /
// "下周一交报告" / "3月5号订花" / 纯标题(无时间)。日期词真解析落盘
// （波5二轮：星期词/具体日期不再静默吞成标题落今天）；认不准的
// 日期说法（下个月/月底/周末/下周…）显式报错明说，不落盘；
// 形似时间但越界(25:99)同样显式报错。
const WEEKDAY = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
function parseAddInput(raw, now = new Date()) {
  let v = String(raw || '').trim();
  if (!v) return { error: '先写一条待办吧，比如「周五 18:30 接她」。' };
  let dayOffset = 0;
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offsetOf = (d) => Math.round((d - today0) / 86400_000);
  // 认不准的日期说法先拦：明说不静默吞成标题落今天（波5三轮补
  // 下个周/下礼拜无星期几、明年无具体日、上周X 已过、前天）
  const fuzzy = /^(下个月|下月|月底|月初|月末|周末|下周末|过几天|过两天|过一阵|前天|上个?(?:周|星期|礼拜)[一二三四五六日天]?|下周(?![一二三四五六日天])|下星期(?![一二三四五六日天])|下礼拜(?![一二三四五六日天])|下个(?:周|星期|礼拜)(?![一二三四五六日天])|明年(?!\d{1,2}月\d{1,2})|今年(?!\d{1,2}月\d{1,2})|\d{1,2}号|\d{1,2}日(?!\d))/.exec(v);
  if (fuzzy) {
    return { error: `「${fuzzy[1]}」我还认不准，没给你记到今天。写成「周五 18:30 接她」或「3月5号 订花」试试。` };
  }
  let dm = /^(今天|今晚|明天|明晚|明早|后天|大后天)\s*/.exec(v);
  if (dm) {
    dayOffset = { 今天: 0, 今晚: 0, 明天: 1, 明晚: 1, 明早: 1, 后天: 2, 大后天: 3 }[dm[1]];
    v = v.slice(dm[0].length).trim();
  } else if ((dm = /^(下个星期|下个礼拜|下个周|下星期|下礼拜|下周|这个星期|这个礼拜|这个周|本星期|本礼拜|本周|这星期|这礼拜|这周|星期|礼拜|周)([一二三四五六日天])\s*/.exec(v))) {
    const target = WEEKDAY[dm[2]];
    const cur = now.getDay();
    if (dm[1].startsWith('下')) {
      // 下周X/下礼拜X/下个周X：下周一为锚（周日算本周末尾，下周一在明天）
      const toNextMon = ((8 - (cur === 0 ? 7 : cur)) % 7) || 7;
      dayOffset = toNextMon + ((target + 6) % 7);
    } else if (/^(本|这)/.test(dm[1])) {
      dayOffset = ((target + 6) % 7) - ((cur + 6) % 7);
      if (dayOffset < 0) {
        return { error: `「${dm[0].trim()}」已经过了，没给你记到今天。写「下${dm[0].trim().slice(1)}」或具体日期试试。` };
      }
    } else {
      // 周X/星期X：最近的那个星期几（含今天）
      dayOffset = (target - cur + 7) % 7;
    }
    v = v.slice(dm[0].length).trim();
  } else if ((dm = /^(?:(\d{4})年|(明年|今年))?(\d{1,2})月(\d{1,2})[号日]?\s*/.exec(v))
    || (dm = /^(\d{4})-(\d{1,2})-(\d{1,2})\s*/.exec(v))) {
    // 明年/今年M月D号真解析（波5三轮）；ISO 形 dm[2] 是月，中文形
    // dm[2] 是明年/今年、月日在 dm[3]/dm[4]，按形取组不混。
    const iso = dm[0].includes('-');
    const hasYear = iso || !!dm[1] || !!dm[2];
    let year = iso || dm[1] ? +dm[1]
      : dm[2] === '明年' ? now.getFullYear() + 1 : now.getFullYear();
    const mo = +(iso ? dm[2] : dm[3]); const day = +(iso ? dm[3] : dm[4]);
    let date = new Date(year, mo - 1, day);
    if (date.getMonth() !== mo - 1 || date.getDate() !== day) {
      return { error: `「${mo}月${day}号」没有这一天，没给你记到今天。` };
    }
    if (!hasYear && offsetOf(date) < 0) { // 今年已过按明年（如生日）
      year += 1; date = new Date(year, mo - 1, day);
    }
    if (offsetOf(date) < 0) {
      return { error: `「${year}年${mo}月${day}号」已经过了，没给你记到今天。` };
    }
    dayOffset = offsetOf(date);
    v = v.slice(dm[0].length).trim();
  }
  if (dm && !v) return { error: '只有日期没有标题，补上要做的事吧。' };
  const m = /^(\d{1,2})[:：](\d{2})\s*(.+)$/.exec(v);
  if (m) {
    if (+m[1] > 23 || +m[2] > 59) return { error: `时间「${m[1]}:${m[2]}」不对，要在 00:00–23:59 之间。` };
    return { t: `${pad(+m[1])}:${m[2]}`, b: m[3].trim(), dayOffset };
  }
  if (/^\d{1,2}[:：]\d{2}\s*$/.test(v)) return { error: '只有时间没有标题，补上要做的事吧。' };
  // 「晚上8点/下午3点半/8点开会」真解析（波5三轮）：时间词不再
  // 吞进标题变随时；越界明说不落盘。
  const tm = /^(早上|上午|中午|下午|傍晚|晚上|夜里|凌晨)?\s*(\d{1,2})点(半|(\d{1,2})分?)?\s*(.+)$/.exec(v);
  if (tm) {
    let hour = +tm[2];
    const minute = tm[3] === '半' ? 30 : +(tm[4] || 0);
    if (hour > 23 || minute > 59) {
      return { error: `时间「${tm[0].slice(0, tm[0].length - tm[5].length).trim()}」不对，换个说法试试。` };
    }
    if (tm[1] && hour <= 12) {
      if (/下午|傍晚|晚上|夜里/.test(tm[1]) && hour < 12) hour += 12;
      else if (tm[1] === '中午' && hour < 11) hour += 12;
      else if (tm[1] === '凌晨' && hour === 12) hour = 0;
    }
    return { t: `${pad(hour)}:${pad(minute)}`, b: tm[5].trim(), dayOffset };
  }
  return { t: '--:--', b: v, dayOffset };
}

// 存量条目防御式归一化: 坏条目丢弃并计数(明示), 好条目补 id/date。
function normalizeStored(list, today) {
  const out = []; let dropped = 0;
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || typeof x.b !== 'string' || !x.b.trim()) { dropped += 1; continue; }
    out.push({
      id: typeof x.id === 'string' && x.id ? x.id : uid(),
      t: normTime(x.t),
      b: x.b.trim().slice(0, 120),
      s: typeof x.s === 'string' ? x.s.slice(0, 120) : '',
      done: !!x.done,
      date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : today,
      createdAt: Number.isFinite(x.createdAt) ? x.createdAt : null,
      doneAt: Number.isFinite(x.doneAt) ? x.doneAt : null,
    });
  }
  return { tasks: out, dropped };
}

// 主机任务防御式解析: 数组 | {tasks} | {items} | {data}; 字段容错。
const HOST_STATUS = {
  done: ['已完成', 'ok'], completed: ['已完成', 'ok'], success: ['已完成', 'ok'], succeeded: ['已完成', 'ok'],
  running: ['进行中', 'accent'], in_progress: ['进行中', 'accent'], active: ['进行中', 'accent'],
  pending: ['待处理', 'warn'], queued: ['排队中', 'warn'], waiting: ['等待中', 'warn'], created: ['待处理', 'warn'],
  blocked: ['被阻塞', 'danger'], needs_input: ['等你确认', 'danger'], awaiting_input: ['等你确认', 'danger'],
  failed: ['失败', 'danger'], error: ['失败', 'danger'], cancelled: ['已取消', 'muted'], canceled: ['已取消', 'muted'],
};
function normalizeHost(payload) {
  const raw = Array.isArray(payload) ? payload
    : Array.isArray(payload?.tasks) ? payload.tasks
    : Array.isArray(payload?.items) ? payload.items
    : Array.isArray(payload?.data) ? payload.data : null;
  if (!raw) throw new Error('同步数据看不懂');
  return raw.map((x) => {
    const o = x && typeof x === 'object' ? x : {};
    const title = String(o.title || o.name || o.text || o.summary || '').trim() || '（无标题任务）';
    const rawStatus = String(o.status || o.state || '').trim();
    const [label, tone] = HOST_STATUS[rawStatus.toLowerCase()]
      || [rawStatus ? rawStatus.slice(0, 16) : '状态未知', 'muted'];
    const stamp = o.updated_at || o.updatedAt || o.created_at || o.createdAt || o.scheduled_at || o.time;
    const when = stamp ? new Date(stamp) : null;
    const progRaw = Number(o.progress ?? o.percent);
    const progress = Number.isFinite(progRaw)
      ? Math.min(100, Math.max(0, progRaw <= 1 && progRaw > 0 ? progRaw * 100 : progRaw)) : null;
    return {
      title: title.slice(0, 120), label, tone, progress,
      when: when && !Number.isNaN(when.getTime()) ? when : null,
    };
  });
}

function iconSpan(name, cls) {
  const s = h('span', cls || 'tasks__ic');
  s.innerHTML = iconSvg(name); // primitives 静态图标串, 无用户数据
  s.setAttribute('aria-hidden', 'true');
  return s;
}

let tasksSeq = 0;

export function mountTasks(el, props = {}) {
  const idPrefix = `tasks-${++tasksSeq}`;
  if (!el) throw new Error('mountTasks: 缺少挂载点');
  const ac = new AbortController();
  const { signal } = ac;
  let current = { ...props };
  let destroyed = false;
  let editingId = null;
  let menuId = null; // 「··」操作菜单展开的待办 id（波4：编辑/删除不常驻外露）
  let hostSeq = 0;
  let undoState = null; // {snapshot, timer}
  let feedbackTimer = null;
  let hostTimer = null;

  const host = { status: 'idle', items: [], error: '', fetchedAt: null };

  // ---- 本地数据载入(含种子迁移 / 损坏明示) ----
  const today = dateKey(new Date());
  let tasks = [];
  let notice = ''; // 一次性说明(种子清除/坏数据), 可关闭
  let corrupt = false;
  try {
    const raw = localStorage.getItem(TKEY);
    if (raw != null) {
      const parsed = JSON.parse(raw);
      if (isLegacyTaskSeeds(parsed)) {
        tasks = [];
        notice = '已清除旧版示例待办（产品评审会等 3 条假数据），现在这张清单只属于你。';
        try { localStorage.setItem(TKEY, '[]'); } catch { /* 下方保存失败统一明示 */ }
      } else {
        const norm = normalizeStored(parsed, today);
        tasks = norm.tasks;
        if (norm.dropped) notice = `有 ${norm.dropped} 条待办不完整，已跳过；其余 ${tasks.length} 条完好。`;
      }
    }
  } catch {
    corrupt = true;
    tasks = [];
    notice = '待办读不出来，原数据没被覆盖；加新待办后会重新保存。';
  }

  // ---- 静态骨架(无用户数据) ----
  const root = h('section', 'tasks');
  root.innerHTML = `
    <header class="tasks__head">
      <div class="tasks__head-tx">
        <h2 class="tasks__title"></h2>
        <p class="tasks__date"></p>
      </div>
      <span class="tasks__head-ic" aria-hidden="true">${iconSvg('cal')}</span>
    </header>
    <div class="tasks__notice" role="status" hidden>
      <span class="tasks__notice-tx"></span>
      <button type="button" class="tasks__notice-x" data-act="notice-x" aria-label="知道了，关闭说明">${iconSvg('x')}</button>
    </div>
    <div class="tasks__hint-slot"></div>
    <section class="tasks__local" aria-labelledby="${idPrefix}-local-h">
      <div class="tasks__sec-head">
        <h3 id="${idPrefix}-local-h" class="tasks__sec-h">待办</h3>
        <button type="button" class="tasks__text-btn" data-act="clear-done" hidden></button>
      </div>
      <div class="tasks__cand" hidden></div>
      <div class="tasks__list-wrap"></div>
    </section>
    <section class="tasks__host" aria-labelledby="${idPrefix}-host-h" hidden>
      <div class="tasks__sec-head">
        <h3 id="${idPrefix}-host-h" class="tasks__sec-h"><span class="tasks__ic">${iconSvg('spark')}</span>同步任务</h3>
        <button type="button" class="tasks__icon-btn" data-act="host-refresh" aria-label="刷新同步任务">${iconSvg('refresh')}</button>
      </div>
      <div class="tasks__host-body"></div>
    </section>
    <div class="tasks__undo" role="status" hidden>
      <span class="tasks__undo-tx"></span>
      <button type="button" class="tasks__undo-btn" data-act="undo">撤销</button>
    </div>
    <div class="tasks__addbar">
      <p class="tasks__form-err" role="alert" hidden></p>
      <p class="tasks__feedback" role="status" aria-live="polite"></p>
      <form class="tasks__add" novalidate>
        <label class="tasks__sr" for="${idPrefix}-new">添加待办，可带日期时间，如周五 18:30 接她，或 3月5号订花</label>
        <span class="tasks__field">
          <input id="${idPrefix}-new" class="tasks__input" type="text" maxlength="120"
                 placeholder="加一条待办，如：周五 18:30 接她" autocomplete="off" enterkeyhint="go">
        </span>
        <button type="submit" class="tasks__add-btn">添加</button>
      </form>
    </div>
    <p class="tasks__sr" role="status" aria-live="polite" data-live></p>`;
  el.replaceChildren(root);

  const $ = (sel) => root.querySelector(sel);
  const refs = {
    title: $('.tasks__title'), date: $('.tasks__date'),
    notice: $('.tasks__notice'), noticeTx: $('.tasks__notice-tx'),
    cand: $('.tasks__cand'), hintSlot: $('.tasks__hint-slot'),
    clearDone: $('[data-act="clear-done"]'), listWrap: $('.tasks__list-wrap'),
    addForm: $('.tasks__add'), input: $('.tasks__input'),
    formErr: $('.tasks__form-err'), feedback: $('.tasks__feedback'),
    hostSec: $('.tasks__host'), hostBody: $('.tasks__host-body'),
    hostRefresh: $('[data-act="host-refresh"]'),
    undo: $('.tasks__undo'), undoTx: $('.tasks__undo-tx'),
    live: $('[data-live]'),
  };

  const candidateCount = () => {
    const n = Number(current.counts?.memoryCandidate);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  function computeCounts(now = new Date()) {
    // 公式走 counts.js 唯一源；本组件只补 total/done 展示数。
    const shared = computeCountsShared({
      memoryCandidate: candidateCount(),
      tasks: tasks.map((t) => ({ done: t.done, overdue: isOverdue(t, now) })),
    });
    return {
      tasksTotal: tasks.length,
      tasksDone: tasks.filter((t) => t.done).length,
      tasksOpen: shared.tasksOpen,
      tasksOverdue: shared.tasksOverdue,
      needYou: shared.needYou,
    };
  }
  function emitCounts() {
    if (typeof current.onCountsChange === 'function') {
      try { current.onCountsChange(computeCounts()); } catch { /* 宿主回调异常不拖垮组件 */ }
    }
  }
  function announce(msg) { refs.live.textContent = msg; }
  function feedback(msg, { visible = true } = {}) {
    // 添加成功只走读屏播报 + 新行高亮，不再行内绿字与 toast 双出（R2 P1-4）。
    if (visible) {
      refs.feedback.textContent = msg;
      clearTimeout(feedbackTimer);
      clearTimeout(hostTimer);
      feedbackTimer = setTimeout(() => { refs.feedback.textContent = ''; }, 4000);
    }
    announce(msg);
  }

  // 保存: 失败显式明示(不假成功), 返回是否落盘
  function persist() {
    try {
      localStorage.setItem(TKEY, JSON.stringify(tasks));
      corrupt = false;
      return true;
    } catch {
      feedback('保存失败，刷新后可能丢失。');
      return false;
    }
  }

  // ---- 渲染: 头部 / 进度 ----
  function renderHead(now) {
    // 波3：顶栏已有「日程提醒」，页内只留日期小灰字+小结一行，
    // 不再挂进度仪表盘大卡。
    refs.title.textContent = `${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'[now.getDay()]}`;
  }
  function renderProgress(now) {
    const c = computeCounts(now);
    refs.date.textContent = !c.tasksTotal ? '还没有待办'
      : c.tasksOverdue ? `${c.tasksOverdue} 条已逾期`
      : c.tasksOpen === 0 ? '都完成啦'
      : `还剩 ${c.tasksOpen} 条`;
  }

  // ---- 渲染: 待确认记忆入口（波5：删镜像区，逾期只在单列表里出现一次；
  // 候选记忆不是待办条目，保留一行入口直达记忆页确认）----
  function renderCand() {
    const cand = candidateCount();
    refs.cand.hidden = cand === 0;
    if (!cand) { refs.cand.replaceChildren(); return; }
    const row = h('button', 'tasks__cand-row');
    row.type = 'button';
    row.dataset.act = 'goto-memory';
    row.setAttribute('aria-label', `${cand} 条记忆待确认，点开去确认`);
    const tx = h('span', 'tasks__need-tx');
    tx.append(h('b', '', `${cand} 条记忆待确认`),
      h('small', '', '确认后她才记住'));
    row.append(iconSpan('brain', 'tasks__need-ic'), tx, iconSpan('chev', 'tasks__need-chev'));
    refs.cand.replaceChildren(row);
  }

  // ---- 渲染: 本地待办列表 ----
  function sortedTasks() {
    const key = (t) => {
      const due = dueAt(t);
      return due ? due.getTime() : Number.MAX_SAFE_INTEGER;
    };
    const open = tasks.filter((t) => !t.done).sort((a, b) => key(a) - key(b));
    const done = tasks.filter((t) => t.done).sort((a, b) => key(a) - key(b));
    return { open, done };
  }

  function taskRow(t, now) {
    const overdue = isOverdue(t, now);
    const li = h('li', `tasks__item${t.done ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}`);
    li.dataset.id = t.id;

    const checkLabel = h('label', 'tasks__check');
    const box = h('input', 'tasks__check-input');
    box.type = 'checkbox';
    box.checked = t.done;
    box.dataset.act = 'toggle-box';
    box.dataset.id = t.id;
    box.setAttribute('aria-label', t.done ? `恢复未完成：${t.b}` : `标记完成：${t.b}`);
    const face = h('span', 'tasks__check-face');
    face.innerHTML = iconSvg('check', 16);
    face.setAttribute('aria-hidden', 'true');
    checkLabel.append(box, face);

    const time = h('span', 'tasks__time', t.t === '--:--' ? '随时' : t.t);
    if (t.t !== '--:--') {
      const timeEl = h('time', '', t.t);
      timeEl.dateTime = `${t.date}T${t.t}`;
      time.replaceChildren(timeEl);
    }

    const main = h('span', 'tasks__item-main');
    main.append(h('b', 'tasks__item-title', t.b));
    // 相对时间在前: meta 单行省略时先保住「多久后/已完成」, 备注尾部可截。
    const metaBits = [relLabel(t, now)];
    if (t.s) metaBits.push(t.s);
    const meta = h('small', 'tasks__item-meta');
    if (overdue) {
      const chip = h('span', 'tasks__chip tasks__chip--danger', relLabel(t, now));
      meta.append(chip);
      if (t.s) meta.append(h('span', '', t.s));
    } else {
      meta.textContent = metaBits.join(' · ');
    }
    main.append(meta);

    const ops = h('span', 'tasks__ops');
    const menuBtn = h('button', 'tasks__menu-btn', '··');
    menuBtn.type = 'button';
    menuBtn.dataset.act = 'menu';
    menuBtn.dataset.id = t.id;
    menuBtn.setAttribute('aria-label', `更多操作：${t.b}`);
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', String(menuId === t.id));
    ops.append(menuBtn);
    if (menuId === t.id) {
      const menu = h('span', 'tasks__menu');
      menu.setAttribute('role', 'menu');
      const mkItem = (act, label, aria) => {
        const b = h('button', `tasks__menu-item${act === 'delete' ? ' tasks__menu-item--danger' : ''}`, label);
        b.type = 'button';
        b.dataset.act = act;
        b.dataset.id = t.id;
        b.setAttribute('role', 'menuitem');
        b.setAttribute('aria-label', aria);
        return b;
      };
      // 波5：「··」展开真能推迟/改时间，不再只有编辑/删除
      menu.append(
        ...(t.done ? [] : [
          mkItem('postpone-hour', '推迟 1 小时', `推迟 1 小时：${t.b}`),
          mkItem('postpone-tomorrow', '推迟到明天', `推迟到明天：${t.b}`),
        ]),
        mkItem('edit', '改时间', `改时间和标题：${t.b}`),
        mkItem('delete', '删除', `删除：${t.b}`),
      );
      ops.append(menu);
    }

    li.append(checkLabel, time, main, ops);
    return li;
  }

  function editRow(t) {
    const li = h('li', 'tasks__item is-editing');
    li.dataset.id = t.id;
    const form = h('form', 'tasks__edit');
    form.dataset.id = t.id;
    form.noValidate = true;

    const dateLabel = h('label', 'tasks__edit-field');
    dateLabel.append(h('span', 'tasks__edit-label', '日期'));
    const dateInput = h('input', 'tasks__edit-input tasks__edit-date');
    dateInput.type = 'date';
    dateInput.value = t.date || dateKey(new Date());
    dateInput.name = 'date';
    dateInput.setAttribute('name', 'date');
    dateLabel.append(dateInput);

    const timeLabel = h('label', 'tasks__edit-field');
    timeLabel.append(h('span', 'tasks__edit-label', '时间（可空）'));
    const timeInput = h('input', 'tasks__edit-input tasks__edit-time');
    timeInput.type = 'time';
    timeInput.value = t.t === '--:--' ? '' : t.t;
    timeInput.name = 'time';
    timeInput.setAttribute('name', 'time');
    timeLabel.append(timeInput);

    const titleLabel = h('label', 'tasks__edit-field tasks__edit-field--grow');
    titleLabel.append(h('span', 'tasks__edit-label', '标题'));
    const titleInput = h('input', 'tasks__edit-input');
    titleInput.type = 'text';
    titleInput.name = 'title';
    titleInput.setAttribute('name', 'title');
    titleInput.maxLength = 120;
    titleInput.value = t.b;
    titleInput.autocomplete = 'off';
    titleLabel.append(titleInput);

    const noteLabel = h('label', 'tasks__edit-field tasks__edit-field--grow');
    noteLabel.append(h('span', 'tasks__edit-label', '备注（可空）'));
    const noteInput = h('input', 'tasks__edit-input');
    noteInput.type = 'text';
    noteInput.name = 'note';
    noteInput.setAttribute('name', 'note');
    noteInput.maxLength = 120;
    noteInput.value = t.s;
    noteInput.autocomplete = 'off';
    noteInput.placeholder = '如：带水杯';
    noteLabel.append(noteInput);

    const err = h('p', 'tasks__form-err');
    err.setAttribute('role', 'alert');
    err.hidden = true;

    const btns = h('div', 'tasks__edit-btns');
    const cancel = h('button', 'tasks__ghost-btn', '取消');
    cancel.type = 'button';
    cancel.dataset.act = 'edit-cancel';
    const save = h('button', 'tasks__add-btn', '保存');
    save.type = 'submit';
    btns.append(cancel, save);

    const top = h('div', 'tasks__edit-top');
    top.append(dateLabel, timeLabel, titleLabel);
    form.append(top, noteLabel, err, btns);
    li.append(form);
    return li;
  }

  function renderList(now, focusId = null) {
    const { open, done } = sortedTasks();
    refs.clearDone.hidden = done.length === 0;
    refs.clearDone.textContent = done.length ? `清除已完成（${done.length}）` : '';

    if (!tasks.length) {
      const empty = h('div', 'tasks__empty');
      const cta = h('button', 'tasks__add-btn tasks__empty-cta', '加第一条待办');
      cta.type = 'button';
      cta.dataset.act = 'focus-add';
      empty.append(
        iconSpan('cal', 'tasks__empty-ic'),
        h('b', 'tasks__empty-title', '今天还没有待办'),
        h('p', 'tasks__empty-sub', '写一条带时间的，比如「18:30 健身」；不带时间也可以，会排在最后。'),
        cta,
      );
      refs.listWrap.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    const buildList = (items, label) => {
      const ul = h('ul', 'tasks__list');
      ul.setAttribute('aria-label', label);
      for (const t of items) ul.append(t.id === editingId ? editRow(t) : taskRow(t, now));
      return ul;
    };
    if (open.length) frag.append(buildList(open, '未完成待办'));
    if (done.length) {
      frag.append(h('p', 'tasks__done-head', `已完成 ${done.length} 条`));
      frag.append(buildList(done, '已完成待办'));
    }
    refs.listWrap.replaceChildren(frag);

    if (editingId) {
      const input = refs.listWrap.querySelector('.tasks__edit input[name="title"]');
      if (input) { input.focus(); input.select?.(); }
    } else if (focusId) {
      const row = refs.listWrap.querySelector(`[data-id="${String(focusId).replace(/["\\]/g, '')}"]`);
      if (row) {
        row.classList.add('is-new');
        row.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  // ---- 渲染: 主机任务 ----
  function renderHost() {
    const configured = !!current.syncConfigured;
    refs.hostSec.hidden = !configured;
    if (!configured) return;

    refs.hostRefresh.disabled = host.status === 'loading';
    refs.hostRefresh.classList.toggle('is-spinning', host.status === 'loading');
    refs.hostSec.setAttribute('aria-busy', String(host.status === 'loading'));

    const frag = document.createDocumentFragment();
    if (host.status === 'loading' || host.status === 'idle') {
      const wrap = h('div', 'tasks__skeleton-wrap');
      wrap.setAttribute('aria-label', '正在同步任务');
      for (let i = 0; i < 3; i += 1) {
        const row = h('div', 'tasks__skeleton');
        row.append(h('span', 'tasks__sk tasks__sk--title'), h('span', 'tasks__sk tasks__sk--meta'));
        wrap.append(row);
      }
      frag.append(wrap, h('p', 'tasks__host-note', '正在同步…'));
    } else if (host.status === 'error') {
      const box = h('div', 'tasks__error');
      const tx = h('span', 'tasks__need-tx');
      tx.append(h('b', '', '同步任务没拉下来'),
        h('small', '', `${host.error}。待办不受影响。`));
      const retry = h('button', 'tasks__add-btn tasks__error-retry', '重试');
      retry.type = 'button';
      retry.dataset.act = 'host-refresh';
      box.append(iconSpan('alert', 'tasks__error-ic'), tx, retry);
      frag.append(box);
    } else if (!host.items.length) {
      frag.append(h('p', 'tasks__host-note',
        `暂无同步任务${host.fetchedAt ? `（${pad(host.fetchedAt.getHours())}:${pad(host.fetchedAt.getMinutes())} 已刷新）` : ''}`));
    } else {
      const ul = h('ul', 'tasks__list tasks__list--host');
      ul.setAttribute('aria-label', '同步任务');
      for (const item of host.items.slice(0, HOST_RENDER_CAP)) {
        const li = h('li', 'tasks__item tasks__item--host');
        const main = h('span', 'tasks__item-main');
        main.append(h('b', 'tasks__item-title', item.title));
        const meta = h('small', 'tasks__item-meta');
        meta.append(h('span', `tasks__chip tasks__chip--${item.tone}`, item.label));
        if (item.when) {
          meta.append(h('span', '', `${item.when.getMonth() + 1}月${item.when.getDate()}日 ${pad(item.when.getHours())}:${pad(item.when.getMinutes())}`));
        }
        if (item.progress != null) meta.append(h('span', '', `${Math.round(item.progress)}%`));
        main.append(meta);
        if (item.progress != null) {
          const bar = h('span', 'tasks__host-bar');
          bar.setAttribute('role', 'progressbar');
          bar.setAttribute('aria-valuemin', '0');
          bar.setAttribute('aria-valuemax', '100');
          bar.setAttribute('aria-valuenow', String(Math.round(item.progress)));
          bar.setAttribute('aria-label', `${item.title} 进度`);
          const fill = h('i', 'tasks__host-bar-fill');
          fill.style.transform = `scaleX(${Math.min(100, Math.max(0, item.progress)) / 100})`;
          bar.append(fill);
          main.append(bar);
        }
        li.append(iconSpan('spark', 'tasks__host-ic'), main);
        ul.append(li);
      }
      frag.append(ul);
      const notes = [];
      if (host.items.length > HOST_RENDER_CAP) notes.push(`只显示前 ${HOST_RENDER_CAP} 条，共 ${host.items.length} 条`);
      if (host.fetchedAt) notes.push(`${pad(host.fetchedAt.getHours())}:${pad(host.fetchedAt.getMinutes())}:${pad(host.fetchedAt.getSeconds())} 已刷新`);
      if (notes.length) frag.append(h('p', 'tasks__host-note', notes.join(' · ')));
    }
    refs.hostBody.replaceChildren(frag);
  }

  function renderAll(focusId = null) {
    if (!dotsHintSeen() && tasks.length && !refs.hintSlot.childNodes.length) {
      refs.hintSlot.append(dotsHintRow('点每条右边的 ··，可以推迟、改时间或删除'));
    }
    const now = new Date();
    renderHead(now);
    renderProgress(now);
    renderCand();
    renderList(now, focusId);
    renderHost();
    refs.notice.hidden = !notice;
    refs.noticeTx.textContent = notice;
  }

  // ---- 主机拉取(可选接入, 失败显式) ----
  async function refreshHost() {
    if (destroyed || !current.syncConfigured) return;
    const seq = ++hostSeq;
    host.status = 'loading';
    host.error = '';
    renderHost();
    const fetcher = typeof current.fetchHostTasks === 'function'
      ? current.fetchHostTasks : defaultFetchHostTasks;
    try {
      if (typeof fetcher !== 'function') throw new Error('同步还没配好');
      clearTimeout(hostTimer);
      const payload = await Promise.race([
        fetcher(),
        new Promise((_, reject) => {
          hostTimer = setTimeout(
            () => reject(new Error(`同步超时（${HOST_TIMEOUT_MS / 1000} 秒）`)), HOST_TIMEOUT_MS);
        }),
      ]);
      if (destroyed || seq !== hostSeq) return; // 过期响应不覆盖新状态
      host.items = normalizeHost(payload);
      host.status = 'ok';
      host.fetchedAt = new Date();
    } catch (e) {
      if (destroyed || seq !== hostSeq) return;
      host.status = 'error';
      host.items = [];
      host.error = String(e?.message || e || '未知错误').slice(0, 120);
    } finally {
      clearTimeout(hostTimer); // M16：成功/失败都清超时 timer，不留悬空回调
      hostTimer = null;
    }
    renderHost();
  }

  // ---- 撤销条(删除 / 清除已完成) ----
  function showUndo(msg, snapshot) {
    clearTimeout(undoState?.timer);
    undoState = {
      snapshot,
      timer: setTimeout(() => { refs.undo.hidden = true; undoState = null; }, 10000),
    };
    refs.undoTx.textContent = msg;
    refs.undo.hidden = false;
    announce(`${msg}，10 秒内可撤销。`);
  }

  // ---- 动作 ----
  function toggleTask(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    t.done = !t.done;
    t.doneAt = t.done ? Date.now() : null;
    persist();
    renderAll();
    emitCounts();
    feedback(t.done ? `已完成「${t.b}」` : `已恢复「${t.b}」为未完成`);
  }

  // 推迟（波5）：+1 小时以到期时刻为基准（已逾期/无时间则从现在起算）；
  // 推迟到明天保留原时间（无时间记为明天随时），日期真落盘。
  function postponeTask(id, mode) {
    const t = tasks.find((x) => x.id === id);
    if (!t || t.done) return;
    const now = new Date();
    if (mode === 'hour') {
      const base = dueAt(t, now);
      const from = base && base > now ? base : now;
      const next = new Date(from.getTime() + 3600_000);
      t.date = dateKey(next);
      t.t = `${pad(next.getHours())}:${pad(next.getMinutes())}`;
      persist(); renderAll(); emitCounts();
      feedback(`「${t.b}」推迟到 ${t.date === dateKey(now) ? '' : `${next.getMonth() + 1}月${next.getDate()}日 `}${t.t}`);
    } else {
      const [y, mo, d] = String(t.date || dateKey(now)).split('-').map(Number);
      const cur = new Date(y, (mo || 1) - 1, d || 1);
      const base = cur > new Date(now.getFullYear(), now.getMonth(), now.getDate()) ? cur : now;
      const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1);
      t.date = dateKey(next);
      persist(); renderAll(); emitCounts();
      feedback(`「${t.b}」推迟到明天${t.t === '--:--' ? '' : ` ${t.t}`}`);
    }
  }

  refs.addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseAddInput(refs.input.value);
    if (parsed.error) {
      // 空/错提交不静默（R10 体验 P3-3）：先清上一条可见反馈
      // （「已添加/已完成…」挂屏会被误读成本次提交的反馈），
      // 轻提示行内明说并滚进视野（表单近屏底时报错在 footer
      // 下方屏外，只 focus 输入框读起来就是静默无反应）。
      clearTimeout(feedbackTimer);
      refs.feedback.textContent = '';
      refs.formErr.textContent = parsed.error;
      refs.formErr.hidden = false;
      refs.input.setAttribute('aria-invalid', 'true');
      refs.input.focus();
      try { refs.formErr.scrollIntoView?.({ block: 'nearest' }); } catch { /* 滚不动不炸提交 */ }
      return;
    }
    refs.formErr.hidden = true;
    refs.input.removeAttribute('aria-invalid');
    const baseDay = new Date();
    const taskDay = new Date(baseDay.getFullYear(), baseDay.getMonth(),
      baseDay.getDate() + (parsed.dayOffset || 0));
    const task = {
      id: uid(), t: parsed.t, b: parsed.b.slice(0, 120), s: '',
      done: false, date: dateKey(taskDay), createdAt: Date.now(), doneAt: null,
    };
    tasks.push(task);
    const saved = persist();
    refs.input.value = '';
    renderAll(task.id);
    emitCounts();
    if (saved) {
      const dayTx = parsed.dayOffset === 1 ? '明天 ' : parsed.dayOffset === 2 ? '后天 '
        : parsed.dayOffset > 2
          // 跨年带年份（波5三轮）：今年已过顺延明年不再悄悄记错年
          ? `${taskDay.getFullYear() !== baseDay.getFullYear() ? `${taskDay.getFullYear()}年` : ''}${taskDay.getMonth() + 1}月${taskDay.getDate()}日周${'日一二三四五六'[taskDay.getDay()]} ` : '';
      feedback(isOverdue(task, new Date())
        ? `已添加「${task.b}」，但 ${task.t} 已经过了，标为逾期了。`
        : `已添加 ${dayTx}${task.t === '--:--' ? '' : `${task.t} `}「${task.b}」`,
      { visible: false });
    }
    refs.input.focus();
  }, { signal });

  refs.input.addEventListener('input', () => {
    if (!refs.formErr.hidden) {
      refs.formErr.hidden = true;
      refs.input.removeAttribute('aria-invalid');
    }
  }, { signal });

  // 回车提交（R9 体验 P3）：不靠 form 隐式提交——移动键盘
  // enterkeyhint=done 等形态下回车只收键盘不触发 submit（评审
  // 真操作回车无反应）。显式绑 Enter 走同一 submit 处理（解析/
  // 报错/反馈单份）；中文输入法选词回车（isComposing）不提交。
  refs.input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
    e.preventDefault();
    if (typeof refs.addForm.requestSubmit === 'function') refs.addForm.requestSubmit();
    else refs.addForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }, { signal });

  root.addEventListener('change', (e) => {
    const box = e.target.closest?.('[data-act="toggle-box"]');
    if (box) toggleTask(box.dataset.id);
  }, { signal });

  root.addEventListener('submit', (e) => {
    const form = e.target.closest?.('.tasks__edit');
    if (!form) return;
    e.preventDefault();
    const t = tasks.find((x) => x.id === form.dataset.id);
    if (!t) { editingId = null; renderAll(); return; }
    const field = (n) => form.querySelector(`[name="${n}"]`);
    const title = field('title').value.trim();
    const err = form.querySelector('.tasks__form-err');
    if (!title) {
      err.textContent = '标题不能空着。';
      err.hidden = false;
      field('title').focus();
      return;
    }
    t.b = title.slice(0, 120);
    t.s = field('note').value.trim().slice(0, 120);
    t.t = normTime(field('time').value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(field('date')?.value || '')) {
      t.date = field('date').value;
    }
    editingId = null;
    persist();
    renderAll();
    emitCounts();
    feedback(`已保存「${t.b}」`);
  }, { signal });

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menuId && !editingId) {
      menuId = null;
      renderAll();
      return;
    }
    if (e.key === 'Escape' && editingId) {
      editingId = null;
      renderAll();
      feedback('已取消编辑');
    }
  }, { signal });

  root.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-act]');
    const { act, id } = btn?.dataset || {};
    if (act === 'menu' && !btn.disabled) {
      menuId = menuId === id ? null : id;
      if (menuId) { markDotsHintSeen(); refs.hintSlot.replaceChildren(); }
      renderAll();
      return;
    }
    // 点菜单外任意处先收菜单；点到别的动作则顺手执行该动作
    if (menuId && !e.target.closest?.('.tasks__menu')) {
      menuId = null;
      if (!btn || btn.disabled) { renderAll(); return; }
    }
    if (!btn || btn.disabled) return;
    if (act === 'toggle') toggleTask(id);
    else if (act === 'postpone-hour' || act === 'postpone-tomorrow') {
      menuId = null;
      postponeTask(id, act === 'postpone-hour' ? 'hour' : 'tomorrow');
    }
    else if (act === 'edit') { menuId = null; editingId = id; renderAll(); }
    else if (act === 'edit-cancel') { editingId = null; renderAll(); }
    else if (act === 'delete') {
      menuId = null;
      const t = tasks.find((x) => x.id === id);
      if (!t) return;
      const snapshot = tasks;
      tasks = tasks.filter((x) => x.id !== id);
      if (editingId === id) editingId = null;
      persist();
      renderAll();
      emitCounts();
      showUndo(`已删除「${t.b}」`, snapshot);
    } else if (act === 'clear-done') {
      const snapshot = tasks;
      const n = tasks.filter((t) => t.done).length;
      tasks = tasks.filter((t) => !t.done);
      persist();
      renderAll();
      emitCounts();
      showUndo(`已清除 ${n} 条已完成待办`, snapshot);
    } else if (act === 'undo' && undoState) {
      tasks = undoState.snapshot;
      clearTimeout(undoState.timer);
      undoState = null;
      refs.undo.hidden = true;
      persist();
      renderAll();
      emitCounts();
      feedback('已撤销，清单恢复了。');
    } else if (act === 'notice-x') {
      notice = '';
      refs.notice.hidden = true;
    } else if (act === 'focus-add') {
      refs.input.focus();
      refs.input.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    } else if (act === 'host-refresh') {
      refreshHost();
    } else if (act === 'goto-memory') {
      current.onGoto?.('memory');
    } else if (act === 'goto-me') {
      current.onGoto?.('me');
    }
  }, { signal });

  // 逾期/相对时间每分钟自刷新; 编辑中不重渲染列表以免丢输入。
  const tick = setInterval(() => {
    if (destroyed || editingId) return;
    const now = new Date();
    renderHead(now);
    renderProgress(now);
    renderCand();
    renderList(now);
    emitCounts();
  }, 60000);

  renderAll();
  emitCounts();
  if (current.syncConfigured) refreshHost();

  return {
    update(nextProps = {}) {
      const wasConfigured = !!current.syncConfigured;
      const prev = current;
      current = { ...current, ...nextProps };
      // 浅比较早退：候选数/同步态/回调都没变就不全量重渲染（M3），
      // 也避免编辑中被无关 update 打断（路由保护之外的第二道）。
      const same = candidateCount() === (Number(prev.counts?.memoryCandidate) > 0
          ? Math.floor(Number(prev.counts.memoryCandidate)) : 0)
        && !!current.syncConfigured === wasConfigured
        && current.onGoto === prev.onGoto
        && current.onCountsChange === prev.onCountsChange
        && current.fetchHostTasks === prev.fetchHostTasks;
      if (same) return;
      renderAll();
      emitCounts();
      if (current.syncConfigured && !wasConfigured) refreshHost();
      if (!current.syncConfigured && wasConfigured) {
        hostSeq += 1; // 作废在途请求
        host.status = 'idle';
        host.items = [];
        renderHost();
      }
    },
    refreshHost,
    getCounts: () => computeCounts(),
    destroy() {
      destroyed = true;
      hostSeq += 1;
      clearInterval(tick);
      clearTimeout(feedbackTimer);
      clearTimeout(hostTimer);
      clearTimeout(undoState?.timer);
      ac.abort();
      el.replaceChildren();
    },
  };
}
