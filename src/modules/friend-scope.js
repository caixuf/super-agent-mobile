// friend-scope —— 多好友命名空间隔离 + 系统会话混排信号（线C，2026-12-31）
// 口径：动态按 friendId 归属分账（feed 可聚合）；记忆有归属只对该好友
// 可见/可召回，无归属或 scope:'shared' 是脱敏用户事实共享；日程共享，
// companionId 只记谁陪你记着。系统会话（她的动态/记忆/日程提醒）产出
// 与 conversations.js 行同形的信号供线A按 lastAt 混排，私密不带正文。
// 零 DOM、零 storage，纯函数可测。
import { formatMessageTime } from './conversations.js';
import { isTaskOverdue } from '../app/counts.js';

export function normalizeFriendId(id) {
  return typeof id === 'string' ? id.trim().slice(0, 64) : '';
}
export function postFriendId(post) {
  return normalizeFriendId(post?.friendId) || normalizeFriendId(post?.personaId);
}
export function momentsForFriend(posts, friendId) {
  const fid = normalizeFriendId(friendId);
  if (!fid) return [];
  return (Array.isArray(posts) ? posts : [])
    .filter((p) => p && postFriendId(p) === fid)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
export function isSharedMemory(item) {
  if (!item) return false;
  if (item.scope === 'shared') return true;
  return !normalizeFriendId(item.friendId);
}
export function memoryVisibleTo(item, friendId) {
  if (!item) return false;
  if (isSharedMemory(item)) return true;
  const fid = normalizeFriendId(friendId);
  return !!fid && normalizeFriendId(item.friendId) === fid;
}
export function memoriesForFriend(items, friendId) {
  return (Array.isArray(items) ? items : []).filter((i) => memoryVisibleTo(i, friendId));
}

export const MEMORY_CATEGORIES = Object.freeze(['全部', '口味', '日常', '情绪', '目标', '家里']);
const CATEGORY_HINTS = [
  ['口味', /吃|喝|排骨|汤|辣|甜|咸|咖啡|茶|饭|菜|口味|忌口|过敏/],
  ['家里', /妈妈|爸爸|父母|家里|猫|狗|老家|复查|医院|医保/],
  ['目标', /考研|目标|计划|想考|想去|梦想|刷题|复习|工作|升职/],
  ['情绪', /难过|开心|累|压力|焦虑|生气|委屈|想哭|心情|不喜欢被/],
];
export function memoryCategory(item) {
  const cat = String(item?.category || '').trim();
  if (MEMORY_CATEGORIES.includes(cat) && cat !== '全部') return cat;
  const tags = Array.isArray(item?.tags) ? item.tags : [];
  for (const t of tags) if (MEMORY_CATEGORIES.includes(t) && t !== '全部') return t;
  const text = String(item?.text || '');
  for (const [name, re] of CATEGORY_HINTS) if (re.test(text)) return name;
  if (item?.kind === 'preference') return '口味';
  return '日常';
}

const pad = (n) => String(n).padStart(2, '0');
export const dateKeyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function weekStrip(tasks, now = new Date(), selectedKey = '') {
  const has = new Set((Array.isArray(tasks) ? tasks : [])
    .filter((t) => t && !t.done && t.date).map((t) => t.date));
  const todayKey = dateKeyOf(now);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((now.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const key = dateKeyOf(d);
    return {
      key, day: d.getDate(), week: '一二三四五六日'[i],
      today: key === todayKey, selected: key === (selectedKey || todayKey),
      hasTasks: has.has(key),
    };
  });
}

export function scheduleGroups(tasks, now = new Date()) {
  const todayKey = dateKeyOf(now);
  const tomorrowKey = dateKeyOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const byDay = new Map();
  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (!t) continue;
    const key = /^\d{4}-\d{2}-\d{2}$/.test(t.date || '') ? t.date : todayKey;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(t);
  }
  return [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, items]) => {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const label = key === todayKey ? `今天 · ${m}月${d}日 ${WEEK_CN[date.getDay()]}`
      : key === tomorrowKey ? `明天 · ${m}月${d}日 ${WEEK_CN[date.getDay()]}`
        : key < todayKey ? `${m}月${d}日 ${WEEK_CN[date.getDay()]} · 已过期`
          : `${m}月${d}日 ${WEEK_CN[date.getDay()]}`;
    const sorted = [...items].sort((a, b) =>
      (a.done === b.done ? String(a.t || '').localeCompare(String(b.t || ''))
        : a.done ? 1 : -1));
    return { key, label, isToday: key === todayKey, items: sorted };
  });
}

export function overdueLabel(task, now = new Date()) {
  if (!task || task.done) return '';
  const key = /^\d{4}-\d{2}-\d{2}$/.test(task.date || '') ? task.date : dateKeyOf(now);
  const [y, m, d] = key.split('-').map(Number);
  const mm = /^(\d{1,2}):(\d{2})$/.exec(task.t || '');
  const due = new Date(y, m - 1, d, mm ? Number(mm[1]) : 23, mm ? Number(mm[2]) : 59);
  const diff = now.getTime() - due.getTime();
  if (diff <= 0) return '';
  const days = Math.floor(diff / 86400000);
  if (days >= 1) return `已逾期 ${days} 天`;
  const hours = Math.floor(diff / 3600000);
  return hours >= 1 ? `已逾期 ${hours} 小时` : '刚刚到期';
}

const clip = (s, n = 42) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 系统会话混排信号（与线A buildConversations 行同形），无真信号不产出行。 */
export function buildSystemSignals({
  momentsPosts = [], momentsUnread = 0, friendNames = {},
  memoryCandidates = [], tasks = [], reminders = [],
  privateMode = false, now = new Date(),
} = {}) {
  const rows = [];
  const nowMs = now.getTime();
  const posts = (Array.isArray(momentsPosts) ? momentsPosts : [])
    .filter((p) => p && p.createdAt > 0)
    .sort((a, b) => b.createdAt - a.createdAt);
  const unreadMoments = typeof momentsUnread === 'object' && momentsUnread !== null
    ? Object.values(momentsUnread).reduce((s, n) => s + Math.max(0, Math.floor(Number(n) || 0)), 0)
    : Math.max(0, Math.floor(Number(momentsUnread) || 0));
  if (posts.length) {
    const last = posts[0];
    const who = friendNames[postFriendId(last)] || '';
    rows.push({
      id: 'sys-moments', kind: 'system', systemKind: 'moments',
      name: '她的动态', goto: 'moments',
      preview: privateMode ? '私密模式 · 点开查看'
        : clip(who ? `${who}：${last.text}` : last.text),
      lastAt: last.createdAt, timeLabel: formatMessageTime(last.createdAt, now),
      unread: unreadMoments, hasMessages: true, current: false,
    });
  }
  const cands = (Array.isArray(memoryCandidates) ? memoryCandidates : [])
    .filter((i) => i && String(i.text || '').trim())
    .sort((a, b) => (b.created || b.updated || 0) - (a.created || a.updated || 0));
  if (cands.length) {
    const last = cands[0];
    const at = Number(last.created || last.updated) || 0;
    rows.push({
      id: 'sys-memory', kind: 'system', systemKind: 'memory',
      name: '记忆', goto: 'memory',
      preview: privateMode ? '私密模式 · 点开查看'
        : clip(`她想确认一下：「${last.text}」`),
      lastAt: at, timeLabel: at ? formatMessageTime(at, now) : '',
      unread: cands.length, hasMessages: true, current: false,
    });
  }
  const sched = [];
  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (!t || t.done) continue;
    const key = /^\d{4}-\d{2}-\d{2}$/.test(t.date || '') ? t.date : dateKeyOf(now);
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.t || '');
    const [y, mo, d] = key.split('-').map(Number);
    const at = new Date(y, mo - 1, d, m ? Number(m[1]) : 9, m ? Number(m[2]) : 0).getTime();
    // 逾期口径与日程页/角标单源（counts.js）：无时间待办永不逾期
    sched.push({ title: t.b || t.title || '', at, overdue: isTaskOverdue(t, now) });
  }
  for (const r of Array.isArray(reminders) ? reminders : []) {
    if (!r || !['scheduled', 'due'].includes(r.status)) continue;
    const at = Number(r.fireAt || r.nextFireAt || r.at) || 0;
    if (at) sched.push({ title: r.title || '', at, overdue: r.status === 'due' || at < nowMs });
  }
  if (sched.length) {
    sched.sort((a, b) => Math.abs(a.at - nowMs) - Math.abs(b.at - nowMs));
    const near = sched[0];
    // 徽标单源（波5）：红徽标只数已逾期，与日程页逾期数同一数字；
    // 今天还没到的待办不挂红（此前主界面 3 条 vs 日程页 2 条逾期打架）
    const dueCount = sched.filter((s) => s.overdue).length;
    rows.push({
      id: 'sys-schedule', kind: 'system', systemKind: 'schedule',
      name: '日程提醒', goto: 'tasks',
      preview: privateMode ? '私密模式 · 点开查看'
        : clip(near.overdue ? `已逾期：${near.title}` : near.title),
      lastAt: near.at, timeLabel: formatMessageTime(near.at, now),
      unread: dueCount, hasMessages: true, current: false,
    });
  }
  return rows.sort((a, b) => b.lastAt - a.lastAt);
}

export function mergeConversationRows(friendRows = [], systemRows = []) {
  return [...friendRows, ...systemRows]
    .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
}
