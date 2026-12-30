// 消息列表真数据（桃白两席硬伤修复）：多形象行 / 真最后一条 /
// 真时间 / 真未读 / 真搜索索引，全部纯函数可测，装配层只喂真源。
// 真源：chat-threads（sa_chat_v1 按形象分线，消息带 at）+
// proactive unreadCounts().byBot（主动消息未读账，读后清）+
// memory.list + sa_tasks_v1。没有真源就不编：无消息行明说还没聊过，
// 无时间不显示时间，未读只认主动账（普通回复用户在场即读）。
// 私密模式：预览与搜索索引一律不带消息/记忆正文，只留行与计数。

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const pad = (n) => String(n).padStart(2, '0');

/** 消息正文 -> 一行预览：去 markdown 记号/换行，图片占位明说。 */
export function previewText(msg) {
  if (!msg) return '';
  const raw = String(msg.text || '');
  const hasImage = Array.isArray(msg.imageIds) && msg.imageIds.length > 0;
  const clean = raw
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' [图片] ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const body = clean || (hasImage ? '[图片]' : '');
  if (!body) return '';
  return msg.role === 'user' ? `我：${body}` : body;
}

/** QQ/微信式时间：今天 HH:mm / 昨天 / 星期X / M月D日 / YYYY年M月D日。 */
export function formatMessageTime(at, now = new Date()) {
  const t = Number(at);
  if (!Number.isFinite(t) || t <= 0) return '';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '';
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days <= 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (days === 1) return '昨天';
  if (days < 7) return WEEK[d.getDay()];
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function lastMessage(thread) {
  if (!Array.isArray(thread)) return null;
  for (let i = thread.length - 1; i >= 0; i--) {
    const m = thread[i];
    if (m && (m.role === 'user' || m.role === 'assistant')
      && (String(m.text || '').trim() || (Array.isArray(m.imageIds) && m.imageIds.length))) return m;
  }
  return null;
}

/**
 * 多形象会话行。personas: [{id,name,avatarSrc,lv?}]（预设+自定义，
 * 装配层组装）；threads: {[personaId]: messages[]}；
 * unreadByBot: {[personaId]: n}。
 * 排序：当前形象置顶，其余有消息按最后时间倒序，无消息按传入序垫后。
 */
export function buildConversations({
  personas = [], threads = {}, unreadByBot = {}, currentId = '',
  privateMode = false, now = new Date(),
} = {}) {
  const rows = personas
    .filter((p) => p && p.id && p.name)
    .map((p, idx) => {
      const last = lastMessage(threads[p.id]);
      const at = last && Number.isFinite(Number(last.at)) && Number(last.at) > 0
        ? Number(last.at) : 0;
      const unread = Math.max(0, Math.floor(Number(unreadByBot[p.id]) || 0));
      return {
        id: p.id,
        name: p.name,
        avatarSrc: p.avatarSrc || '',
        lv: p.lv || '',
        current: p.id === currentId,
        hasMessages: !!last,
        preview: privateMode
          ? (last ? '私密模式 · 点开查看' : '')
          : previewText(last),
        lastAt: at,
        timeLabel: at ? formatMessageTime(at, now) : '',
        unread,
        _idx: idx,
      };
    });
  rows.sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    if (a.hasMessages !== b.hasMessages) return a.hasMessages ? -1 : 1;
    if (a.lastAt !== b.lastAt) return b.lastAt - a.lastAt;
    return a._idx - b._idx;
  });
  return rows.map(({ _idx, ...r }) => r);
}

/**
 * 真搜索索引：聊天正文（逐条）+ 记忆 + 日程。条目
 * {kind:'chat'|'memory'|'task', title, text, at, personaId?, goto}。
 * 私密模式返回空索引（搜索框在私密下只筛行名，文案由 UI 明说）。
 */
export function buildSearchIndex({
  personas = [], threads = {}, memories = [], tasks = [], privateMode = false,
} = {}) {
  if (privateMode) return [];
  const nameOf = new Map(personas.filter((p) => p?.id).map((p) => [p.id, p.name || '']));
  const out = [];
  for (const [personaId, thread] of Object.entries(threads || {})) {
    if (!nameOf.has(personaId) || !Array.isArray(thread)) continue;
    for (const m of thread) {
      const text = previewText(m);
      if (!text) continue;
      out.push({
        kind: 'chat', personaId, goto: 'chat',
        title: nameOf.get(personaId), text,
        at: Number(m.at) > 0 ? Number(m.at) : 0,
      });
    }
  }
  for (const item of memories || []) {
    const text = String(item?.text || '').trim();
    if (!text) continue;
    out.push({
      kind: 'memory', goto: 'memory', title: '记忆', text,
      at: Number(item.created) > 0 ? Number(item.created) : 0,
    });
  }
  for (const t of tasks || []) {
    const text = [t?.b, t?.s].filter(Boolean).join(' · ').trim();
    if (!text) continue;
    out.push({
      kind: 'task', goto: 'tasks', title: '日程提醒', text,
      at: t.dueAt ? new Date(t.dueAt).getTime() : 0,
    });
  }
  return out;
}

/** 搜索：子串命中（大小写不敏感），新到旧，同文去重，上限 30。 */
export function searchIndex(index, query, limit = 30) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || !Array.isArray(index)) return [];
  const seen = new Set();
  return index
    .filter((e) => e && (`${e.title} ${e.text}`).toLowerCase().includes(q))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .filter((e) => {
      const key = `${e.kind}|${e.personaId || ''}|${e.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}
