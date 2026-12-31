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
 * 多好友会话行（W4 会话机制，线A friendId 化）。friends/personas:
 * [{id,name,avatarSrc,addedAt?}]；threads: {[friendId]: messages[]}；
 * unreadByBot: 主动未读账；conversationMeta: friend-model
 * conversationMeta()（置顶/免打扰/草稿/归档/标未读），缺省空。
 * 排序：置顶区在上（后置顶的在前），其余按 last_msg_at 倒序，
 * 无消息按 addedAt 垫后。无 currentPersona/current/lv 字段：
 * 点谁聊谁，亲密度等游戏化信息不上列表表面（用户定版）。
 * 草稿预览红字优先于最后消息（previewKind='draft'，UI 染红）；
 * 免打扰未读角标变灰点（badge='dot'）；归档默认不进列表。
 */
export function buildConversations({
  friends = null, personas = [], threads = {}, unreadByBot = {},
  conversationMeta = {}, includeArchived = false,
  privateMode = false, now = new Date(),
} = {}) {
  const rows = (friends || personas)
    .filter((p) => p && p.id && p.name)
    .map((p, idx) => {
      const meta = conversationMeta[p.id] || {};
      const last = lastMessage(threads[p.id]);
      const at = last && Number.isFinite(Number(last.at)) && Number(last.at) > 0
        ? Number(last.at) : (Number(meta.lastMsgAt) > 0 ? Number(meta.lastMsgAt) : 0);
      const markedUnread = meta.markedUnread === true;
      const unread = Math.max(
        Math.max(0, Math.floor(Number(unreadByBot[p.id]) || 0)),
        Math.max(0, Math.floor(Number(meta.unread) || 0)),
        markedUnread ? 1 : 0,
      );
      const draft = !privateMode && typeof meta.draft === 'string'
        ? meta.draft.trim() : '';
      const muted = meta.muted === true;
      return {
        id: p.id,
        friendId: p.id,
        name: p.name,
        avatarSrc: p.avatarSrc || '',
        hasMessages: !!last,
        preview: privateMode
          ? (last || draft ? '私密模式 · 点开查看' : '')
          : draft ? `[草稿] ${draft}` : previewText(last),
        previewKind: draft ? 'draft' : last ? 'message' : 'empty',
        draft: draft || '',
        hasDraft: !!draft,
        lastAt: at,
        timeLabel: at ? formatMessageTime(at, now) : '',
        unread,
        markedUnread,
        pinned: meta.pinned === true,
        pinnedAt: Number(meta.pinnedAt) || 0,
        muted,
        badge: unread > 0 ? (muted ? 'dot' : 'count') : 'none',
        archived: meta.archived === true,
        _sortAt: at || (Number(p.addedAt) > 0 ? Number(p.addedAt) : 0),
        _idx: idx,
      };
    })
    .filter((r) => includeArchived || !r.archived);
  rows.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinned && b.pinned && a.pinnedAt !== b.pinnedAt) {
      return b.pinnedAt - a.pinnedAt;
    }
    if (a.hasMessages !== b.hasMessages) return a.hasMessages ? -1 : 1;
    if (a._sortAt !== b._sortAt) return b._sortAt - a._sortAt;
    return a._idx - b._idx;
  });
  return rows.map(({ _idx, _sortAt, ...r }) => r);
}

/** 总未读（顶栏标题/底栏角标）：免打扰与归档不计入（微信口径，
 * 免打扰只在行内留灰点）。入参为 buildConversations 行。 */
export function totalUnread(rows = []) {
  return (Array.isArray(rows) ? rows : []).reduce(
    (sum, r) => sum + (r && !r.muted && !r.archived
      ? Math.max(0, Math.floor(Number(r.unread) || 0)) : 0), 0);
}

/** 命中高亮区间（UI 染陶土红/加粗用）：大小写不敏感全部出现位置。 */
export function highlightRanges(text, query) {
  const hay = String(text || '').toLowerCase();
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  let i = hay.indexOf(q);
  while (i >= 0 && out.length < 20) {
    out.push({ start: i, end: i + q.length });
    i = hay.indexOf(q, i + q.length);
  }
  return out;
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
    thread.forEach((m, messageIndex) => {
      const text = previewText(m);
      if (!text) return;
      const messageId = typeof m.id === 'string' && m.id ? m.id : '';
      out.push({
        kind: 'chat', personaId, friendId: personaId, goto: 'chat',
        title: nameOf.get(personaId), text,
        at: Number(m.at) > 0 ? Number(m.at) : 0,
        // 搜索定位：点命中直达她会话并滚到这条（下标兜底无 id 旧消息）
        messageId, messageIndex,
        locate: { friendId: personaId, messageId, index: messageIndex },
      });
    });
  }
  for (const item of memories || []) {
    const text = String(item?.text || '').trim();
    if (!text) continue;
    out.push({
      kind: 'memory', goto: 'memory', title: '记忆', text,
      friendId: item.friendId || item.personaId || null,
      at: Number(item.created ?? item.ts) > 0 ? Number(item.created ?? item.ts) : 0,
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
      // 有 messageId 的聊天命中逐条定位不去重（同文两条是两个位置）；
      // 无 id 的旧条目仍同文去重防刷屏。
      const key = e.messageId
        ? `${e.kind}|${e.personaId || ''}|${e.messageId}`
        : `${e.kind}|${e.personaId || ''}|${e.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map((e) => ({ ...e, highlights: highlightRanges(e.text, q) }));
}
