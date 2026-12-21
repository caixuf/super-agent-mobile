// C10 日程 / 任务 / 需要你 — components/tasks.js
// 契约: docs/frontend-components-contract.md §3 C10 / §2.3 / §2.4
//
// 职责: 今日进度(真完成率) · 本地待办 CRUD(添加解析 HH:MM 标题 / 勾选 /
//       编辑 / 删除可撤销 / 逾期高亮) · 「需要你」聚合(候选记忆入口 +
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

const TKEY = 'sa_tasks_v1';
const HOST_TIMEOUT_MS = 10000;
const HOST_RENDER_CAP = 20;

// 旧版假种子(app.js 旧 renderTasks 的默认值)。仅当存量与它逐条完全一致
// (顺序/时间/标题/备注/完成态)才清除, 用户改过任何一条都视为真数据保留。
const LEGACY_SEEDS = [
  { t: '10:00', b: '产品评审会', s: '会议室 A', done: true },
  { t: '15:00', b: '客户沟通', s: '线上会议 · 提前10分钟提醒', done: false },
  { t: '18:30', b: '健身打卡', s: '带水杯', done: false },
];

// 静态图标(无用户数据插值, currentColor 跟随 token)。sprite 里没有的
// pencil/trash/clock/refresh/alert 在此内联, 不改 C02 维护的 index.html。
const ICONS = {
  cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Zm4 3.5a2.2 2.2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.8 4.2a2.1 2.1 0 0 1 3 3L8 19l-4.2 1.2L5 16Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m14.5 6.5 3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 6.5h15M9.5 6V4.5A1.5 1.5 0 0 1 11 3h2a1.5 1.5 0 0 1 1.5 1.5V6m3 0-.8 13a2 2 0 0 1-2 1.9H9.3a2 2 0 0 1-2-1.9L6.5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 10.5v6M14 10.5v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 3.5V8h-4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 2.8 20h18.4Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 10v4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.1" fill="currentColor"/></svg>',
  brain: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4a3.5 3.5 0 0 0-3.4 4.3A4 4 0 0 0 7 15.8V18a2 2 0 0 0 2 2h1V5.2A3.6 3.6 0 0 0 9 4Zm6 0a3.5 3.5 0 0 1 3.4 4.3A4 4 0 0 1 17 15.8V18a2 2 0 0 1-2 2h-1V5.2A3.6 3.6 0 0 1 15 4Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4Z" fill="currentColor"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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

// 任务的到期时刻(Date)或 null(无时间任务永不逾期)
function dueAt(task) {
  const mins = timeMinutes(task.t);
  if (mins == null) return null;
  const [y, mo, d] = String(task.date || dateKey(new Date())).split('-').map(Number);
  if (!y || !mo || !d) return null;
  return new Date(y, mo - 1, d, Math.floor(mins / 60), mins % 60);
}
const isOverdue = (task, now) => !task.done && dueAt(task) != null && dueAt(task) < now;

function relLabel(task, now) {
  if (task.done) return '已完成';
  const due = dueAt(task);
  if (!due) return '想起来就做';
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

// 添加输入解析: "18:30 健身" / "18:30健身" / "18：30 健身" / 纯标题(无时间)。
// 形似时间但越界(25:99)显式报错, 不静默当标题吞掉 —— 多半是手误。
function parseAddInput(raw) {
  const v = String(raw || '').trim();
  if (!v) return { error: '先写一条待办吧，比如「18:30 健身」。' };
  const m = /^(\d{1,2})[:：](\d{2})\s*(.+)$/.exec(v);
  if (m) {
    if (+m[1] > 23 || +m[2] > 59) return { error: `时间「${m[1]}:${m[2]}」不对，要在 00:00–23:59 之间。` };
    return { t: `${pad(+m[1])}:${m[2]}`, b: m[3].trim() };
  }
  if (/^\d{1,2}[:：]\d{2}\s*$/.test(v)) return { error: '只有时间没有标题，补上要做的事吧。' };
  return { t: '--:--', b: v };
}

function isExactLegacySeeds(list) {
  return Array.isArray(list) && list.length === LEGACY_SEEDS.length
    && list.every((x, i) => x && x.t === LEGACY_SEEDS[i].t && x.b === LEGACY_SEEDS[i].b
      && (x.s || '') === LEGACY_SEEDS[i].s && !!x.done === LEGACY_SEEDS[i].done);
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
  blocked: ['被阻塞', 'danger'], needs_input: ['需要你', 'danger'], awaiting_input: ['需要你', 'danger'],
  failed: ['失败', 'danger'], error: ['失败', 'danger'], cancelled: ['已取消', 'muted'], canceled: ['已取消', 'muted'],
};
function normalizeHost(payload) {
  const raw = Array.isArray(payload) ? payload
    : Array.isArray(payload?.tasks) ? payload.tasks
    : Array.isArray(payload?.items) ? payload.items
    : Array.isArray(payload?.data) ? payload.data : null;
  if (!raw) throw new Error('主机返回的数据看不懂（不是任务列表）');
  return raw.map((x) => {
    const o = x && typeof x === 'object' ? x : {};
    const title = String(o.title || o.name || o.text || o.summary || '').trim() || '（无标题主机任务）';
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

function h(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function iconSpan(name, cls) {
  const s = h('span', cls || 'tasks__ic');
  s.innerHTML = ICONS[name]; // 静态图标串, 无用户数据
  s.setAttribute('aria-hidden', 'true');
  return s;
}

export function mountTasks(el, props = {}) {
  if (!el) throw new Error('mountTasks: 缺少挂载点');
  const ac = new AbortController();
  const { signal } = ac;
  let current = { ...props };
  let destroyed = false;
  let editingId = null;
  let hostSeq = 0;
  let undoState = null; // {snapshot, timer}
  let feedbackTimer = null;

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
      if (isExactLegacySeeds(parsed)) {
        tasks = [];
        notice = '已清除旧版示例待办（产品评审会等 3 条假数据），现在这张清单只属于你。';
        try { localStorage.setItem(TKEY, '[]'); } catch { /* 下方保存失败统一明示 */ }
      } else {
        const norm = normalizeStored(parsed, today);
        tasks = norm.tasks;
        if (norm.dropped) notice = `有 ${norm.dropped} 条本地待办数据不完整，已跳过；其余 ${tasks.length} 条完好。`;
      }
    }
  } catch {
    corrupt = true;
    tasks = [];
    notice = '本地待办数据读不出来（可能已损坏）。原数据没有被覆盖；你添加新待办后会重新保存一份。';
  }

  // ---- 静态骨架(无用户数据) ----
  const root = h('section', 'tasks');
  root.innerHTML = `
    <header class="tasks__head">
      <div class="tasks__head-tx">
        <h2 class="tasks__title"></h2>
        <p class="tasks__date"></p>
      </div>
      <span class="tasks__head-ic" aria-hidden="true">${ICONS.cal}</span>
    </header>
    <div class="tasks__notice" role="status" hidden>
      <span class="tasks__notice-tx"></span>
      <button type="button" class="tasks__notice-x" data-act="notice-x" aria-label="知道了，关闭说明">${ICONS.x}</button>
    </div>
    <section class="tasks__progress" aria-labelledby="tasks-progress-h">
      <div class="tasks__ring-wrap">
        <svg class="tasks__ring" viewBox="0 0 72 72" role="progressbar"
             aria-labelledby="tasks-progress-h" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <circle class="tasks__ring-track" cx="36" cy="36" r="30"></circle>
          <circle class="tasks__ring-bar" cx="36" cy="36" r="30"></circle>
        </svg>
        <span class="tasks__ring-pct" aria-hidden="true">–</span>
      </div>
      <div class="tasks__progress-tx">
        <h3 id="tasks-progress-h" class="tasks__progress-h">今日进度</h3>
        <p class="tasks__progress-main"></p>
        <p class="tasks__progress-sub"></p>
      </div>
    </section>
    <section class="tasks__need" aria-labelledby="tasks-need-h">
      <div class="tasks__sec-head">
        <h3 id="tasks-need-h" class="tasks__sec-h"><span class="tasks__ic">${ICONS.bell}</span>需要你</h3>
        <span class="tasks__badge" hidden></span>
      </div>
      <div class="tasks__need-body"></div>
    </section>
    <section class="tasks__local" aria-labelledby="tasks-local-h">
      <div class="tasks__sec-head">
        <h3 id="tasks-local-h" class="tasks__sec-h"><span class="tasks__ic">${ICONS.check}</span>本地待办</h3>
        <button type="button" class="tasks__text-btn" data-act="clear-done" hidden></button>
      </div>
      <div class="tasks__list-wrap"></div>
      <form class="tasks__add" novalidate>
        <label class="tasks__sr" for="tasks-new">添加待办，可带时间，如 18:30 健身</label>
        <span class="tasks__field">
          <span class="tasks__ic" aria-hidden="true">${ICONS.plus}</span>
          <input id="tasks-new" class="tasks__input" type="text" maxlength="120"
                 placeholder="加一条待办，如：18:30 健身" autocomplete="off" enterkeyhint="done">
        </span>
        <button type="submit" class="tasks__add-btn">添加</button>
      </form>
      <p class="tasks__form-err" role="alert" hidden></p>
      <p class="tasks__feedback" role="status" aria-live="polite"></p>
    </section>
    <section class="tasks__host" aria-labelledby="tasks-host-h" hidden>
      <div class="tasks__sec-head">
        <h3 id="tasks-host-h" class="tasks__sec-h"><span class="tasks__ic">${ICONS.spark}</span>主机任务</h3>
        <span class="tasks__src-tag">来源：已配置主机 · 只读</span>
        <button type="button" class="tasks__icon-btn" data-act="host-refresh" aria-label="刷新主机任务">${ICONS.refresh}</button>
      </div>
      <div class="tasks__host-body"></div>
    </section>
    <section class="tasks__save-note" aria-label="本地保存说明">
      <span class="tasks__save-ic" aria-hidden="true">${ICONS.bell}</span>
      <div class="tasks__save-tx">
        <b>本地保存</b>
        <small class="tasks__save-sub"></small>
      </div>
      <button type="button" class="tasks__text-btn tasks__save-cta" data-act="goto-me" hidden>去配置</button>
    </section>
    <div class="tasks__undo" role="status" hidden>
      <span class="tasks__undo-tx"></span>
      <button type="button" class="tasks__undo-btn" data-act="undo">撤销</button>
    </div>
    <p class="tasks__sr" role="status" aria-live="polite" data-live></p>`;
  el.replaceChildren(root);

  const $ = (sel) => root.querySelector(sel);
  const refs = {
    title: $('.tasks__title'), date: $('.tasks__date'),
    notice: $('.tasks__notice'), noticeTx: $('.tasks__notice-tx'),
    ring: $('.tasks__ring'), ringBar: $('.tasks__ring-bar'), ringPct: $('.tasks__ring-pct'),
    progMain: $('.tasks__progress-main'), progSub: $('.tasks__progress-sub'),
    badge: $('.tasks__badge'), needBody: $('.tasks__need-body'),
    clearDone: $('[data-act="clear-done"]'), listWrap: $('.tasks__list-wrap'),
    addForm: $('.tasks__add'), input: $('.tasks__input'),
    formErr: $('.tasks__form-err'), feedback: $('.tasks__feedback'),
    hostSec: $('.tasks__host'), hostBody: $('.tasks__host-body'),
    hostRefresh: $('[data-act="host-refresh"]'),
    saveSub: $('.tasks__save-sub'), saveCta: $('[data-act="goto-me"]'),
    undo: $('.tasks__undo'), undoTx: $('.tasks__undo-tx'),
    live: $('[data-live]'),
  };
  const RING_C = 2 * Math.PI * 30;
  refs.ringBar.style.strokeDasharray = String(RING_C);
  refs.ringBar.style.strokeDashoffset = String(RING_C);

  const candidateCount = () => {
    const n = Number(current.counts?.memoryCandidate);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  function computeCounts(now = new Date()) {
    const overdue = tasks.filter((t) => isOverdue(t, now)).length;
    const done = tasks.filter((t) => t.done).length;
    return {
      tasksTotal: tasks.length, tasksDone: done,
      tasksOpen: tasks.length - done, tasksOverdue: overdue,
      needYou: candidateCount() + overdue,
    };
  }
  function emitCounts() {
    if (typeof current.onCountsChange === 'function') {
      try { current.onCountsChange(computeCounts()); } catch { /* 宿主回调异常不拖垮组件 */ }
    }
  }
  function announce(msg) { refs.live.textContent = msg; }
  function feedback(msg) {
    refs.feedback.textContent = msg;
    announce(msg);
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { refs.feedback.textContent = ''; }, 4000);
  }

  // 保存: 失败显式明示(不假成功), 返回是否落盘
  function persist() {
    try {
      localStorage.setItem(TKEY, JSON.stringify(tasks));
      corrupt = false;
      return true;
    } catch {
      feedback('保存失败：这台设备的浏览器存储不可用，刷新后可能丢失。');
      return false;
    }
  }

  // ---- 渲染: 头部 / 进度 ----
  function renderHead(now) {
    refs.title.textContent = '今日待办';
    refs.date.textContent = `${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'[now.getDay()]} · 本地待办`;
  }
  function renderProgress(now) {
    const c = computeCounts(now);
    const pct = c.tasksTotal ? Math.round((c.tasksDone / c.tasksTotal) * 100) : 0;
    refs.ring.setAttribute('aria-valuenow', String(pct));
    refs.ring.setAttribute('aria-valuetext',
      c.tasksTotal ? `已完成 ${c.tasksDone} 条，共 ${c.tasksTotal} 条` : '还没有待办');
    refs.ringBar.style.strokeDashoffset = String(RING_C * (1 - pct / 100));
    refs.ringPct.textContent = c.tasksTotal ? `${pct}%` : '–';
    refs.progMain.textContent = c.tasksTotal
      ? `已完成 ${c.tasksDone} / ${c.tasksTotal} 条` : '还没有待办';
    refs.progSub.textContent = !c.tasksTotal
      ? '在下方加第一条，进度会按真实勾选计算。'
      : c.tasksOverdue ? `有 ${c.tasksOverdue} 条已逾期，先处理它们吧。`
      : c.tasksOpen === 0 ? '今天的待办都清完啦，安心休息。'
      : `还剩 ${c.tasksOpen} 条，按时间排好了。`;
  }

  // ---- 渲染: 需要你(候选记忆 + 逾期) ----
  function renderNeed(now) {
    const cand = candidateCount();
    const overdue = tasks.filter((t) => isOverdue(t, now))
      .sort((a, b) => dueAt(a) - dueAt(b));
    const total = cand + overdue.length;
    refs.badge.hidden = total === 0;
    refs.badge.textContent = total > 99 ? '99+' : String(total);
    refs.badge.setAttribute('aria-label', `共 ${total} 项需要你处理`);

    const frag = document.createDocumentFragment();
    if (total === 0) {
      const calm = h('p', 'tasks__need-calm');
      calm.append(iconSpan('check', 'tasks__need-calm-ic'),
        h('span', '', '暂时没有需要你拍板的事。'));
      frag.append(calm);
    }
    if (cand > 0) {
      const row = h('button', 'tasks__need-row');
      row.type = 'button';
      row.dataset.act = 'goto-memory';
      const tx = h('span', 'tasks__need-tx');
      tx.append(h('b', '', `${cand} 条记忆待确认`),
        h('small', '', '助理新学到的事，等你确认后才会正式记住'));
      row.append(iconSpan('brain', 'tasks__need-ic'), tx, iconSpan('chev', 'tasks__need-chev'));
      frag.append(row);
    }
    for (const t of overdue) {
      const row = h('div', 'tasks__need-row tasks__need-row--overdue');
      const tx = h('span', 'tasks__need-tx');
      tx.append(h('b', '', t.b), h('small', '', `${t.t} · ${relLabel(t, now)}`));
      const doneBtn = h('button', 'tasks__need-done', '完成');
      doneBtn.type = 'button';
      doneBtn.dataset.act = 'toggle';
      doneBtn.dataset.id = t.id;
      doneBtn.setAttribute('aria-label', `标记完成：${t.b}`);
      row.append(iconSpan('clock', 'tasks__need-ic'), tx, doneBtn);
      frag.append(row);
    }
    refs.needBody.replaceChildren(frag);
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
    face.innerHTML = ICONS.check;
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
    const editBtn = h('button', 'tasks__icon-btn');
    editBtn.type = 'button';
    editBtn.dataset.act = 'edit';
    editBtn.dataset.id = t.id;
    editBtn.setAttribute('aria-label', `编辑：${t.b}`);
    editBtn.title = '编辑';
    editBtn.innerHTML = ICONS.pencil;
    const delBtn = h('button', 'tasks__icon-btn tasks__icon-btn--danger');
    delBtn.type = 'button';
    delBtn.dataset.act = 'delete';
    delBtn.dataset.id = t.id;
    delBtn.setAttribute('aria-label', `删除：${t.b}`);
    delBtn.title = '删除';
    delBtn.innerHTML = ICONS.trash;
    ops.append(editBtn, delBtn);

    li.append(checkLabel, time, main, ops);
    return li;
  }

  function editRow(t) {
    const li = h('li', 'tasks__item is-editing');
    li.dataset.id = t.id;
    const form = h('form', 'tasks__edit');
    form.dataset.id = t.id;
    form.noValidate = true;

    const timeLabel = h('label', 'tasks__edit-field');
    timeLabel.append(h('span', 'tasks__edit-label', '时间（可空）'));
    const timeInput = h('input', 'tasks__edit-input tasks__edit-time');
    timeInput.type = 'time';
    timeInput.value = t.t === '--:--' ? '' : t.t;
    timeInput.name = 'time';
    timeLabel.append(timeInput);

    const titleLabel = h('label', 'tasks__edit-field tasks__edit-field--grow');
    titleLabel.append(h('span', 'tasks__edit-label', '标题'));
    const titleInput = h('input', 'tasks__edit-input');
    titleInput.type = 'text';
    titleInput.name = 'title';
    titleInput.maxLength = 120;
    titleInput.value = t.b;
    titleInput.autocomplete = 'off';
    titleLabel.append(titleInput);

    const noteLabel = h('label', 'tasks__edit-field tasks__edit-field--grow');
    noteLabel.append(h('span', 'tasks__edit-label', '备注（可空）'));
    const noteInput = h('input', 'tasks__edit-input');
    noteInput.type = 'text';
    noteInput.name = 'note';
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
    top.append(timeLabel, titleLabel);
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
      if (input) { input.focus(); input.select(); }
    } else if (focusId) {
      const row = refs.listWrap.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
      if (row) {
        row.classList.add('is-new');
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  // ---- 渲染: 主机任务 ----
  function renderHost() {
    const configured = !!current.syncConfigured;
    refs.hostSec.hidden = !configured;
    refs.saveCta.hidden = configured;
    refs.saveSub.textContent = configured
      ? '待办保存在手机里，杀进程不丢；系统通知提醒尚未接入，不假装已开启。主机任务为只读展示，改动请在主机上操作。'
      : '待办保存在手机里，杀进程不丢；系统通知提醒尚未接入，不假装已开启。主机任务未接入——在「我的」配置同步后，这里会多一区只读的主机任务。';
    if (!configured) return;

    refs.hostRefresh.disabled = host.status === 'loading';
    refs.hostRefresh.classList.toggle('is-spinning', host.status === 'loading');
    refs.hostSec.setAttribute('aria-busy', String(host.status === 'loading'));

    const frag = document.createDocumentFragment();
    if (host.status === 'loading' || host.status === 'idle') {
      const wrap = h('div', 'tasks__skeleton-wrap');
      wrap.setAttribute('aria-label', '正在加载主机任务');
      for (let i = 0; i < 3; i += 1) {
        const row = h('div', 'tasks__skeleton');
        row.append(h('span', 'tasks__sk tasks__sk--title'), h('span', 'tasks__sk tasks__sk--meta'));
        wrap.append(row);
      }
      frag.append(wrap, h('p', 'tasks__host-note', '正在向已配置主机要任务列表…'));
    } else if (host.status === 'error') {
      const box = h('div', 'tasks__error');
      const tx = h('span', 'tasks__need-tx');
      tx.append(h('b', '', '主机任务没拉下来'),
        h('small', '', `${host.error}。本地待办不受影响。`));
      const retry = h('button', 'tasks__add-btn tasks__error-retry', '重试');
      retry.type = 'button';
      retry.dataset.act = 'host-refresh';
      box.append(iconSpan('alert', 'tasks__error-ic'), tx, retry);
      frag.append(box);
    } else if (!host.items.length) {
      frag.append(h('p', 'tasks__host-note',
        `主机上暂无任务。${host.fetchedAt ? `（${pad(host.fetchedAt.getHours())}:${pad(host.fetchedAt.getMinutes())} 已刷新）` : ''}`));
    } else {
      const ul = h('ul', 'tasks__list tasks__list--host');
      ul.setAttribute('aria-label', '主机任务（只读）');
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
          fill.style.width = `${item.progress}%`;
          bar.append(fill);
          main.append(bar);
        }
        li.append(iconSpan('spark', 'tasks__host-ic'), main);
        ul.append(li);
      }
      frag.append(ul);
      const notes = [];
      if (host.items.length > HOST_RENDER_CAP) notes.push(`只显示前 ${HOST_RENDER_CAP} 条，主机上共 ${host.items.length} 条`);
      if (host.fetchedAt) notes.push(`${pad(host.fetchedAt.getHours())}:${pad(host.fetchedAt.getMinutes())}:${pad(host.fetchedAt.getSeconds())} 已刷新`);
      if (notes.length) frag.append(h('p', 'tasks__host-note', notes.join(' · ')));
    }
    refs.hostBody.replaceChildren(frag);
  }

  function renderAll(focusId = null) {
    const now = new Date();
    renderHead(now);
    renderProgress(now);
    renderNeed(now);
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
      if (typeof fetcher !== 'function') throw new Error('主机任务接口未接入');
      const payload = await Promise.race([
        fetcher(),
        new Promise((_, reject) => setTimeout(
          () => reject(new Error(`主机响应超时（${HOST_TIMEOUT_MS / 1000} 秒）`)), HOST_TIMEOUT_MS)),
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
    }
    renderHost();
  }

  // ---- 撤销条(删除 / 清除已完成) ----
  function showUndo(msg, snapshot) {
    clearTimeout(undoState?.timer);
    undoState = {
      snapshot,
      timer: setTimeout(() => { refs.undo.hidden = true; undoState = null; }, 6000),
    };
    refs.undoTx.textContent = msg;
    refs.undo.hidden = false;
    announce(`${msg}，6 秒内可撤销。`);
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

  refs.addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseAddInput(refs.input.value);
    if (parsed.error) {
      refs.formErr.textContent = parsed.error;
      refs.formErr.hidden = false;
      refs.input.setAttribute('aria-invalid', 'true');
      refs.input.focus();
      return;
    }
    refs.formErr.hidden = true;
    refs.input.removeAttribute('aria-invalid');
    const task = {
      id: uid(), t: parsed.t, b: parsed.b.slice(0, 120), s: '',
      done: false, date: dateKey(new Date()), createdAt: Date.now(), doneAt: null,
    };
    tasks.push(task);
    const saved = persist();
    refs.input.value = '';
    renderAll(task.id);
    emitCounts();
    if (saved) {
      feedback(isOverdue(task, new Date())
        ? `已添加「${task.b}」，但 ${task.t} 已经过了，标为逾期了。`
        : `已添加 ${task.t === '--:--' ? '' : `${task.t} `}「${task.b}」`);
    }
    refs.input.focus();
  }, { signal });

  refs.input.addEventListener('input', () => {
    if (!refs.formErr.hidden) {
      refs.formErr.hidden = true;
      refs.input.removeAttribute('aria-invalid');
    }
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
    const title = form.elements.title.value.trim();
    const err = form.querySelector('.tasks__form-err');
    if (!title) {
      err.textContent = '标题不能空着。';
      err.hidden = false;
      form.elements.title.focus();
      return;
    }
    t.b = title.slice(0, 120);
    t.s = form.elements.note.value.trim().slice(0, 120);
    t.t = normTime(form.elements.time.value);
    editingId = null;
    persist();
    renderAll();
    emitCounts();
    feedback(`已保存「${t.b}」`);
  }, { signal });

  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editingId) {
      editingId = null;
      renderAll();
      feedback('已取消编辑');
    }
  }, { signal });

  root.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-act]');
    if (!btn || btn.disabled) return;
    const { act, id } = btn.dataset;
    if (act === 'toggle') toggleTask(id);
    else if (act === 'edit') { editingId = id; renderAll(); }
    else if (act === 'edit-cancel') { editingId = null; renderAll(); }
    else if (act === 'delete') {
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
      refs.input.scrollIntoView({ block: 'center', behavior: 'smooth' });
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
    renderNeed(now);
    renderList(now);
    emitCounts();
  }, 60000);

  renderAll();
  emitCounts();
  if (current.syncConfigured) refreshHost();

  return {
    update(nextProps = {}) {
      const wasConfigured = !!current.syncConfigured;
      current = { ...current, ...nextProps };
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
      clearTimeout(undoState?.timer);
      ac.abort();
      el.replaceChildren();
    },
  };
}
