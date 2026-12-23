// 装配层计数单口径（评审 M1/M6）：needYou 只在一处定义，与 tasks 组件
// computeCounts 及首页文案一致——候选记忆 + 逾期待办。秘书确认队列、主机
// 待处理在各自屏内展示，不进 tab 角标，避免角标与任务页数字对不上。
// 本地待办真源是 sa_tasks_v1（tasks 组件自有键，装配层只读 + 秘书勾选回写）。

export const TASKS_KEY = 'sa_tasks_v1';

// 旧版假种子：与 tasks 组件迁移规则一致，逐条完全一致才视为假数据，
// 否则秘书/角标会把三条假待办当真事项（假数与假零同罪）。
/** 旧版假种子唯一真源（tasks 组件应 import 本表，勿再私造一份）。 */
export const LEGACY_TASK_SEEDS = [
  { t: '10:00', b: '产品评审会', s: '会议室 A', done: true },
  { t: '15:00', b: '客户沟通', s: '线上会议 · 提前10分钟提醒', done: false },
  { t: '18:30', b: '健身打卡', s: '带水杯', done: false },
];
/** 假种子判定唯一实现（tasks 迁移规则与此一致，改口径只改这里）。 */
export const isLegacyTaskSeeds = list => Array.isArray(list) && list.length === LEGACY_TASK_SEEDS.length
  && list.every((x, i) => x && x.t === LEGACY_TASK_SEEDS[i].t && x.b === LEGACY_TASK_SEEDS[i].b
    && (x.s || '') === LEGACY_TASK_SEEDS[i].s && !!x.done === LEGACY_TASK_SEEDS[i].done);
const isLegacySeeds = isLegacyTaskSeeds;

const pad = n => String(n).padStart(2, '0');
export const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function timeMinutes(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return (+m[1]) * 60 + (+m[2]);
}

// 到期时刻唯一实现（tasks 组件 dueAt 应 import 本函数）：
// date 缺失按今天，--:--/无时间永不逾期。
export function localTaskDueAt(task, now = new Date()) {
  const mins = timeMinutes(task?.t);
  if (mins == null) return null;
  const [y, mo, d] = String(task.date || dateKey(now)).split('-').map(Number);
  if (!y || !mo || !d) return null;
  return new Date(y, mo - 1, d, Math.floor(mins / 60), mins % 60);
}

/** 读 sa_tasks_v1 并归一化；坏 JSON/非数组/假种子一律空表，不编造。 */
export function readLocalTasks(storage, now = new Date()) {
  let list = [];
  try { list = JSON.parse(storage?.getItem(TASKS_KEY)) || []; } catch { list = []; }
  if (!Array.isArray(list) || isLegacySeeds(list)) return [];
  const today = dateKey(now);
  return list
    .filter(x => x && typeof x.b === 'string' && x.b.trim())
    .map((x, i) => {
      const task = {
        id: typeof x.id === 'string' && x.id ? x.id : `local-${i}`,
        t: timeMinutes(x.t) == null ? '--:--' : `${pad(Math.floor(timeMinutes(x.t) / 60))}:${pad(timeMinutes(x.t) % 60)}`,
        b: x.b.trim(),
        s: typeof x.s === 'string' ? x.s : '',
        done: !!x.done,
        date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : today,
      };
      const due = localTaskDueAt(task, now);
      return { ...task, dueAt: due, overdue: !task.done && due != null && due < now };
    });
}

/** 秘书屏本地待办条目（修秘书假零：此前只读秘书自有任务，今日待办全漏）。 */
export function localTaskItems(tasks) {
  return tasks.filter(t => !t.done).map(t => ({
    id: `local-task:${t.id}`,
    title: t.b,
    at: t.dueAt ? t.dueAt.getTime() : null,
    kind: 'task',
    status: t.overdue ? 'overdue' : 'pending',
    detail: t.s || '来自今日待办',
    source: 'local-tasks',
  }));
}

/** 秘书勾选本地待办回写 sa_tasks_v1；找不到/写失败显式返回 false。 */
export function setLocalTaskDone(storage, itemId, done) {
  const rawId = String(itemId || '').replace(/^local-task:/, '');
  let list = [];
  try { list = JSON.parse(storage?.getItem(TASKS_KEY)) || []; } catch { return false; }
  if (!Array.isArray(list)) return false;
  const hit = list.find(x => x && x.id === rawId);
  if (!hit) return false;
  hit.done = !!done;
  hit.doneAt = done ? Date.now() : null;
  try { storage.setItem(TASKS_KEY, JSON.stringify(list)); return true; } catch { return false; }
}

/** 全 App 唯一计数口径。needYou = 候选记忆 + 逾期待办（契约 §2.4）。 */
export function computeCounts({ memoryActive = 0, memoryCandidate = 0, tasks = [], momentsUnread = 0, proactiveUnread = 0 } = {}) {
  const tasksOpen = tasks.filter(t => !t.done).length;
  const tasksOverdue = tasks.filter(t => t.overdue).length;
  return {
    memoryActive: memoryActive || 0,
    memoryCandidate: memoryCandidate || 0,
    tasksOpen,
    tasksOverdue,
    needYou: (memoryCandidate || 0) + tasksOverdue,
    momentsUnread: momentsUnread || 0,
    proactiveUnread: proactiveUnread || 0,
  };
}

/** tasks 组件 dueAt 的统一别名出口（线 D 改引用时用此名，公式同 localTaskDueAt）。 */
export const taskDueAt = localTaskDueAt;
/** 逾期判定唯一公式：未完成且到期时刻已过。 */
export const isTaskOverdue = (task, now = new Date()) => {
  const due = localTaskDueAt(task, now);
  return !task?.done && due != null && due < now;
};
