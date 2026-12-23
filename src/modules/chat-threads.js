// 多形象独立会话（2026-12-22 用户拍板「后宫的感觉」）：每形象
// 独立聊天线，切换形象如换人聊天。共享记忆底座（事实记忆全局
// 一份），私密对话只在本形象线程内，不进其他形象的模型上下文。
// 存储仍用 sa_chat_v1 一键（清痕/占用口径不变），v2 结构：
// { v:2, threads:{ [personaId]: messages[] } }。旧 v1 {messages}
// 迁移归当前形象，一条不丢。吃醋联动可选默认关。

export const CHAT_THREADS_KEY = 'sa_chat_v1';
export const JEALOUSY_KEY = 'sa_jealousy_v1';
const MAX_PER_THREAD = 100;

function isMsg(m) {
  return m && (m.role === 'user' || m.role === 'assistant')
    && typeof m.text === 'string';
}

// 解析任意历史形态 -> { threads, migrated }。损坏回落空，不抛。
export function parseThreads(raw, currentPersonaId = 'xiaotao') {
  const empty = { threads: {}, migrated: false };
  if (!raw) return empty;
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return empty; }
  }
  if (data && data.v === 2 && data.threads && typeof data.threads === 'object') {
    const threads = {};
    for (const [id, arr] of Object.entries(data.threads)) {
      if (Array.isArray(arr)) threads[id] = arr.filter(isMsg).slice(-MAX_PER_THREAD);
    }
    return { threads, migrated: false };
  }
  const legacy = Array.isArray(data) ? data : data?.messages;
  if (Array.isArray(legacy)) {
    return {
      threads: { [currentPersonaId]: legacy.filter(isMsg).slice(-MAX_PER_THREAD) },
      migrated: true,
    };
  }
  return empty;
}

export function loadThreads(storage, currentPersonaId) {
  try {
    return parseThreads(storage.getItem(CHAT_THREADS_KEY), currentPersonaId);
  } catch { return { threads: {}, migrated: false }; }
}

export function loadThread(storage, personaId, currentPersonaId = personaId) {
  const { threads } = loadThreads(storage, currentPersonaId);
  return threads[personaId] || [];
}

// 写本形象线程，保留其他形象线程原样（读-改-写，不串线不丢线）。
export function saveThread(storage, personaId, messages, currentPersonaId = personaId) {
  const { threads } = loadThreads(storage, currentPersonaId);
  threads[personaId] = (messages || []).filter(isMsg).slice(-MAX_PER_THREAD);
  storage.setItem(CHAT_THREADS_KEY, JSON.stringify({ v: 2, threads }));
  return threads;
}

export function clearAllThreads(storage) {
  storage.removeItem(CHAT_THREADS_KEY);
}

export function threadCounts(storage, currentPersonaId) {
  const { threads } = loadThreads(storage, currentPersonaId);
  return Object.fromEntries(
    Object.entries(threads).map(([id, arr]) => [id, arr.length]));
}

// 吃醋联动：默认关。开后切走形象时，上一位可能在朋友圈吃醋发一条
// （只感知「你去找别人了」这一事件，不读对方私密对话内容）。
export function loadJealousy(storage) {
  try {
    const raw = JSON.parse(storage.getItem(JEALOUSY_KEY));
    return { enabled: raw?.enabled === true };
  } catch { return { enabled: false }; }
}
export function saveJealousy(storage, enabled) {
  try {
    storage.setItem(JEALOUSY_KEY, JSON.stringify({ enabled: !!enabled }));
  } catch { /* 落盘失败下次回落默认关，不假装已开 */ }
  return !!enabled;
}

/**
 * 主动消息落进对应 bot 聊天流（持久化，重启在）：卡片/通知只是
 * 入口，话本身进她的线程，用户点开能看上下文并回复。
 * fail-closed：allowPersist 必须显式 true（装配层私密闸通过才给），
 * 缺省/私密一律不落；同 id 去重（重评估/重放不重复落两条）；
 * 只写目标 bot 线程，不串其他形象。
 */
export function appendProactiveMessage(storage, personaId, msg, { allowPersist } = {}) {
  if (allowPersist !== true) return { added: false, reason: 'not-allowed' };
  const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
  if (!personaId || !text || !msg?.id) return { added: false, reason: 'invalid' };
  const { threads } = loadThreads(storage, personaId);
  const thread = threads[personaId] || [];
  if (thread.some((m) => m.id === msg.id)) return { added: false, reason: 'deduped' };
  const message = {
    id: msg.id, role: 'assistant', text,
    at: Number.isFinite(msg.at) ? msg.at : Date.now(),
    status: 'done', footnote: msg.footnote || '她主动找你的',
    proactive: true, proactiveKind: msg.kind || '',
  };
  threads[personaId] = [...thread, message].slice(-MAX_PER_THREAD);
  try {
    storage.setItem(CHAT_THREADS_KEY, JSON.stringify({ v: 2, threads }));
  } catch {
    return { added: false, reason: 'persist-failed' };
  }
  return { added: true, message };
}
