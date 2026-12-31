// friend-model —— 多好友六表数据层（线 E W3/W4，2026-12-31）
// 研究报告第 3 节六表落到 localStorage 一键（WebView 无 SQL，表以
// 数组/映射形态存，字段口径与研究报告一致）：
//   friend(id,name,avatar,anchor,voice,persona,created_at,archived_at)
//   conversation(friend_id PK,last_msg_at,last_preview,unread,
//                pinned,muted,draft,+archived/markedUnread)
//   message(id,friend_id,role,body,ts,read_at)
//   memory(id,friend_id NULL=共享用户事实,body,source,ts)
//   intimacy(friend_id PK,score,updated_at,+turns/facts/mode)
//   moment(id,friend_id,body,media,ts)
// JS 侧用 camelCase（friendId/createdAt…），落盘同形；A-D 线只经
// 本模块 API 读写，不直接摸 sa_friend_model_v1 原文。
// 旧键（sa_chat_v1 等）迁移后保留作回滚源，本模块不删旧键。

export const FRIEND_MODEL_KEY = 'sa_friend_model_v1';
export const FRIEND_BACKUP_KEY = 'sa_friend_model_backup_v1';
export const DEFAULT_FRIEND_ID = 'xiaotao';
export const FRIEND_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_MESSAGES_PER_FRIEND = 1000;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
export const isFriendId = (id) => typeof id === 'string' && FRIEND_ID_RE.test(id);

export function emptyFriendModel(now = Date.now()) {
  return {
    v: 1, migratedAt: 0, source: '', updatedAt: now,
    friend: [], conversation: {}, message: [], memory: [],
    intimacy: {}, moment: [],
  };
}

export function sanitizeFriend(raw) {
  if (!isObj(raw) || !isFriendId(raw.id)) return null;
  return {
    id: raw.id,
    name: str(raw.name, 32) || raw.id,
    // 超限头像宁可留空走首字头像，也不能截断成破图 data URL
    avatar: (() => { const a = raw.avatar ?? raw.avatarSrc;
      return typeof a === 'string' && a.length <= 600_000 ? a : ''; })(),
    anchor: str(raw.anchor, 2000),
    voice: str(raw.voice, 64),
    persona: str(raw.persona ?? raw.personaText, 4000),
    tagline: str(raw.tagline, 120),
    kind: ['preset', 'custom', 'imported', 'orphan'].includes(raw.kind)
      ? raw.kind : 'preset',
    createdAt: num(raw.createdAt ?? raw.created_at),
    archivedAt: num(raw.archivedAt ?? raw.archived_at),
  };
}

export function sanitizeConversation(friendId, raw) {
  const c = isObj(raw) ? raw : {};
  return {
    friendId,
    lastMsgAt: num(c.lastMsgAt ?? c.last_msg_at),
    lastPreview: str(c.lastPreview ?? c.last_preview, 200),
    unread: Math.max(0, Math.floor(num(c.unread))),
    pinned: c.pinned === true,
    pinnedAt: num(c.pinnedAt),
    muted: c.muted === true,
    draft: str(c.draft, 2000),
    draftAt: num(c.draftAt),
    archived: c.archived === true,
    archivedAt: num(c.archivedAt),
    markedUnread: c.markedUnread === true,
    markedAt: num(c.markedAt),
  };
}

export function sanitizeMessage(raw, fallbackFriendId = DEFAULT_FRIEND_ID) {
  if (!isObj(raw)) return null;
  const role = raw.role === 'user' || raw.role === 'assistant' ? raw.role : '';
  const body = typeof (raw.body ?? raw.text) === 'string' ? (raw.body ?? raw.text) : '';
  // 空正文行也是真行（error/typing 占位、重试入口挂在它身上）：
  // 丢弃会让迁移对账消息数对不上、整批回滚（2026-12-31 真机
  // 504 条里 2 条空正文 error 行卡死迁移）。只认 role 合法。
  if (!role) return null;
  const friendId = isFriendId(raw.friendId ?? raw.friend_id ?? raw.personaId)
    ? (raw.friendId ?? raw.friend_id ?? raw.personaId) : fallbackFriendId;
  const ts = num(raw.ts ?? raw.at);
  // 白名单字段：不 spread 原行（webWidgets/voice/retry 副本会把
  // 模型撑大数倍，localStorage 配额下迁移落盘先爆）。
  const out = {
    id: str(raw.id, 128) || `m-${friendId}-${ts}-${body.length}`,
    friendId, role, body, text: body, ts, at: ts,
    readAt: num(raw.readAt ?? raw.read_at),
    status: str(raw.status, 32) || 'done',
    imageIds: (Array.isArray(raw.imageIds) ? raw.imageIds : [])
      .filter((x) => typeof x === 'string').slice(0, 9),
  };
  if (raw.footnote) out.footnote = str(raw.footnote, 200);
  if (!body && raw.retryText) out.retryText = str(raw.retryText, 2000);
  return out;
}

export function sanitizeMemoryRow(raw) {
  if (!isObj(raw)) return null;
  const body = typeof (raw.body ?? raw.text) === 'string' ? (raw.body ?? raw.text) : '';
  if (!body.trim()) return null;
  const fid = raw.friendId ?? raw.friend_id ?? raw.personaId;
  return {
    id: str(raw.id, 128) || `mem-${num(raw.ts ?? raw.created)}-${body.length}`,
    friendId: isFriendId(fid) ? fid : null, // null=共享用户事实
    body, text: body,
    source: str(raw.source, 64) || 'manual',
    kind: str(raw.kind, 32),
    ts: num(raw.ts ?? raw.created ?? raw.createdAt),
  };
}

export function sanitizeIntimacy(raw) {
  const e = isObj(raw) ? raw : {};
  return {
    score: Math.min(999, Math.max(0, Math.floor(num(e.score)))),
    turns: Math.max(0, Math.floor(num(e.turns))),
    facts: Math.max(0, Math.floor(num(e.facts))),
    mode: e.mode === 'companion' ? 'companion' : 'assistant',
    updatedAt: num(e.updatedAt ?? e.updated_at),
  };
}

export function sanitizeMoment(raw, fallbackFriendId = DEFAULT_FRIEND_ID) {
  if (!isObj(raw)) return null;
  const body = typeof (raw.body ?? raw.text) === 'string' ? (raw.body ?? raw.text) : '';
  if (!body.trim()) return null;
  const fid = raw.friendId ?? raw.friend_id ?? raw.personaId;
  const ts = num(raw.ts ?? raw.createdAt);
  // 白名单：imageData 是真数据只存一份，未知字段不整行复制进模型。
  return {
    id: str(raw.id, 128) || `moment-${ts}`,
    friendId: isFriendId(fid) ? fid : fallbackFriendId,
    personaId: isFriendId(fid) ? fid : fallbackFriendId,
    body, text: body,
    media: str(raw.media ?? raw.image, 600_000),
    image: str(raw.image, 600_000),
    imageRef: str(raw.imageRef, 32),
    imageData: str(raw.imageData, 600_000),
    images: (Array.isArray(raw.images) ? raw.images : [])
      .filter((x) => typeof x === 'string').slice(0, 9),
    imageStatus: str(raw.imageStatus, 32),
    likes: Array.isArray(raw.likes) ? raw.likes.slice(0, 99) : [],
    comments: Array.isArray(raw.comments) ? raw.comments.slice(0, 99) : [],
    liked: raw.liked === true,
    scene: str(raw.scene, 32),
    location: str(raw.location, 64),
    visibility: str(raw.visibility, 32),
    author: str(raw.author, 32),
    ts, createdAt: ts,
  };
}

/** 任意形态 -> 六表模型。坏行计数 dropped 明说，不静默吞。 */
export function sanitizeFriendModel(raw) {
  const dropped = { friend: 0, message: 0, memory: 0, moment: 0 };
  if (!isObj(raw)) return { model: emptyFriendModel(0), dropped, valid: false };
  const model = emptyFriendModel(num(raw.updatedAt));
  model.migratedAt = num(raw.migratedAt);
  model.source = str(raw.source, 64);
  const seen = new Set();
  for (const f of Array.isArray(raw.friend) ? raw.friend : []) {
    const clean = sanitizeFriend(f);
    if (!clean || seen.has(clean.id)) { dropped.friend++; continue; }
    seen.add(clean.id);
    model.friend.push(clean);
  }
  if (isObj(raw.conversation)) {
    for (const [fid, c] of Object.entries(raw.conversation)) {
      if (isFriendId(fid)) model.conversation[fid] = sanitizeConversation(fid, c);
    }
  }
  for (const f of model.friend) {
    if (!model.conversation[f.id]) {
      model.conversation[f.id] = sanitizeConversation(f.id, null);
    }
  }
  for (const m of Array.isArray(raw.message) ? raw.message : []) {
    const clean = sanitizeMessage(m);
    if (!clean) { dropped.message++; continue; }
    model.message.push(clean);
  }
  for (const m of Array.isArray(raw.memory) ? raw.memory : []) {
    const clean = sanitizeMemoryRow(m);
    if (!clean) { dropped.memory++; continue; }
    model.memory.push(clean);
  }
  if (isObj(raw.intimacy)) {
    for (const [fid, e] of Object.entries(raw.intimacy)) {
      if (isFriendId(fid)) model.intimacy[fid] = sanitizeIntimacy(e);
    }
  }
  for (const m of Array.isArray(raw.moment) ? raw.moment : []) {
    const clean = sanitizeMoment(m);
    if (!clean) { dropped.moment++; continue; }
    model.moment.push(clean);
  }
  return { model, dropped, valid: raw.v === 1 };
}

/** 对账计数（迁移前后同口径比对用）。 */
export function friendModelCounts(model) {
  const messagesByFriend = {};
  for (const m of model.message || []) {
    messagesByFriend[m.friendId] = (messagesByFriend[m.friendId] || 0) + 1;
  }
  const intimacyByFriend = {};
  for (const [fid, e] of Object.entries(model.intimacy || {})) {
    intimacyByFriend[fid] = e.score;
  }
  const momentsByFriend = {};
  for (const m of model.moment || []) {
    momentsByFriend[m.friendId] = (momentsByFriend[m.friendId] || 0) + 1;
  }
  return {
    friends: (model.friend || []).length,
    friendIds: (model.friend || []).map((f) => f.id).sort(),
    messages: (model.message || []).length,
    messagesByFriend,
    memories: (model.memory || []).length,
    sharedMemories: (model.memory || []).filter((m) => !m.friendId).length,
    moments: (model.moment || []).length,
    momentsByFriend,
    intimacyByFriend,
  };
}

function adaptStorage(storage) {
  if (storage && typeof storage.getItem === 'function') return storage;
  if (storage && typeof storage.get === 'function') {
    return {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => (typeof storage.remove === 'function'
        ? storage.remove(k) : storage.set(k, null)),
    };
  }
  try { if (globalThis.localStorage) return globalThis.localStorage; } catch { /* 内存兜底 */ }
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

/**
 * 六表 store。所有写走读-改-写 + 落盘回读；写失败返回
 * {ok:false,error} 不假报。未迁移时 load() 返回空模型 +
 * migrated:false，调用方先跑 friend-migrate.migrateFriends。
 */
export function createFriendStore({ storage, now = () => Date.now() } = {}) {
  const kv = adaptStorage(storage);

  function load() {
    let raw = null;
    try { raw = kv.getItem(FRIEND_MODEL_KEY); } catch { raw = null; }
    if (!raw) return { model: emptyFriendModel(0), migrated: false, dropped: null };
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const { model, dropped, valid } = sanitizeFriendModel(parsed);
      return { model, migrated: valid && model.migratedAt > 0, dropped };
    } catch {
      return { model: emptyFriendModel(0), migrated: false, dropped: null, corrupted: true };
    }
  }

  function save(model) {
    model.updatedAt = now();
    try {
      kv.setItem(FRIEND_MODEL_KEY, JSON.stringify(model));
    } catch (e) {
      return { ok: false, error: `好友数据没存上（存储可能满了）：${e?.message || e}` };
    }
    // 回读验证：存不下/被截断不假报成功
    const back = load();
    if (!back.migrated && model.migratedAt > 0) {
      return { ok: false, error: '好友数据落盘回读对不上，已明说失败' };
    }
    return { ok: true, model: back.model };
  }

  function mutate(fn) {
    const { model, migrated } = load();
    if (!migrated) return { ok: false, reason: 'not-migrated', error: '好友数据还没迁移，先跑 migrateFriends' };
    const value = fn(model);
    if (value && value.__abort) return value.result;
    const saved = save(model);
    return saved.ok ? { ok: true, value, model: saved.model } : saved;
  }
  const abort = (result) => ({ __abort: true, result });

  const convOf = (model, friendId) => {
    if (!model.conversation[friendId]) {
      model.conversation[friendId] = sanitizeConversation(friendId, null);
    }
    return model.conversation[friendId];
  };
  const friendExists = (model, friendId) => model.friend.some((f) => f.id === friendId);

  function patchConversation(friendId, patch) {
    if (!isFriendId(friendId)) return { ok: false, reason: 'bad-friend-id' };
    return mutate((model) => {
      if (!friendExists(model, friendId)) {
        return abort({ ok: false, reason: 'unknown-friend', friendId });
      }
      const conv = convOf(model, friendId);
      Object.assign(conv, typeof patch === 'function' ? patch(conv) : patch);
      return { ...conv };
    });
  }

  return {
    load, save,
    isMigrated: () => load().migrated,
    counts: () => friendModelCounts(load().model),
    listFriends({ includeArchived = false } = {}) {
      return load().model.friend
        .filter((f) => includeArchived || !f.archivedAt)
        .map((f) => ({ ...f }));
    },
    getFriend(friendId) {
      const f = load().model.friend.find((x) => x.id === friendId);
      return f ? { ...f } : null;
    },
    /** 加好友/更新资料。同 id 默认不覆盖已有 persona/avatar（合并语义），
     *  overwrite:true 才整行替换（资料页编辑用）。 */
    upsertFriend(raw, { overwrite = false } = {}) {
      const clean = sanitizeFriend(raw);
      if (!clean) return { ok: false, reason: 'bad-friend' };
      return mutate((model) => {
        const idx = model.friend.findIndex((f) => f.id === clean.id);
        if (idx < 0) {
          clean.createdAt = clean.createdAt || now();
          model.friend.push(clean);
          convOf(model, clean.id);
          if (!model.intimacy[clean.id]) model.intimacy[clean.id] = sanitizeIntimacy(null);
          return { friend: { ...clean }, added: true };
        }
        const cur = model.friend[idx];
        model.friend[idx] = overwrite ? { ...clean, createdAt: cur.createdAt || clean.createdAt }
          : {
            ...cur,
            name: clean.name !== clean.id ? clean.name : cur.name,
            avatar: cur.avatar || clean.avatar,
            anchor: cur.anchor || clean.anchor,
            voice: cur.voice || clean.voice,
            persona: cur.persona || clean.persona,
            tagline: cur.tagline || clean.tagline,
          };
        return { friend: { ...model.friend[idx] }, added: false };
      });
    },
    archiveFriend(friendId) {
      return mutate((model) => {
        const f = model.friend.find((x) => x.id === friendId);
        if (!f) return abort({ ok: false, reason: 'unknown-friend', friendId });
        f.archivedAt = now();
        convOf(model, friendId).archived = true;
        convOf(model, friendId).archivedAt = f.archivedAt;
        return { ...f };
      });
    },
    restoreFriend(friendId) {
      return mutate((model) => {
        const f = model.friend.find((x) => x.id === friendId);
        if (!f) return abort({ ok: false, reason: 'unknown-friend', friendId });
        f.archivedAt = 0;
        const conv = convOf(model, friendId);
        conv.archived = false; conv.archivedAt = 0;
        return { ...f };
      });
    },
    /** 删好友（资料页二次确认后调用）：聊天/记忆/动态/亲密度一并删，
     *  返回各表删除计数供 UI 明说不可恢复。共享记忆（friendId=null）不动。 */
    deleteFriend(friendId) {
      return mutate((model) => {
        if (!friendExists(model, friendId)) {
          return abort({ ok: false, reason: 'unknown-friend', friendId });
        }
        const before = friendModelCounts(model);
        model.friend = model.friend.filter((f) => f.id !== friendId);
        delete model.conversation[friendId];
        delete model.intimacy[friendId];
        model.message = model.message.filter((m) => m.friendId !== friendId);
        model.memory = model.memory.filter((m) => m.friendId !== friendId);
        model.moment = model.moment.filter((m) => m.friendId !== friendId);
        const after = friendModelCounts(model);
        return {
          deleted: {
            messages: before.messages - after.messages,
            memories: before.memories - after.memories,
            moments: before.moments - after.moments,
          },
        };
      });
    },
    // ---- W4 会话机制 ----
    conversation(friendId) {
      const c = load().model.conversation[friendId];
      return c ? { ...c } : null;
    },
    /** 供 conversations.buildConversations 的 conversationMeta 入参。 */
    conversationMeta() {
      const { model } = load();
      return Object.fromEntries(Object.entries(model.conversation)
        .map(([fid, c]) => [fid, { ...c }]));
    },
    setPinned(friendId, pinned) {
      if (!pinned) return patchConversation(friendId, { pinned: false, pinnedAt: 0 });
      // 后置顶在前：同毫秒也单调递增，不靠消息时间决胜负
      const maxPinnedAt = Math.max(0, ...Object.values(
        load().model.conversation).map((c) => c.pinnedAt || 0));
      return patchConversation(friendId,
        { pinned: true, pinnedAt: Math.max(now(), maxPinnedAt + 1) });
    },
    setMuted: (friendId, muted) => patchConversation(friendId, { muted: !!muted }),
    /** 草稿：空文本=清草稿。列表预览红字 [草稿] 优先由 conversations 层做。 */
    setDraft(friendId, draft) {
      const text = typeof draft === 'string' ? draft.slice(0, 2000) : '';
      return patchConversation(friendId,
        { draft: text.trim() ? text : '', draftAt: text.trim() ? now() : 0 });
    },
    clearDraft: (friendId) => patchConversation(friendId, { draft: '', draftAt: 0 }),
    /** 左滑归档：列表消失、数据全留、可恢复（与删好友分开）。 */
    archiveConversation: (friendId) => patchConversation(friendId,
      { archived: true, archivedAt: now() }),
    restoreConversation: (friendId) => patchConversation(friendId,
      { archived: false, archivedAt: 0 }),
    /** 标为未读：不伪造消息，未读显示至少 1（微信式）。 */
    markUnread: (friendId) => patchConversation(friendId,
      { markedUnread: true, markedAt: now() }),
    /** 进会话清未读：真未读+标记未读一起清。 */
    markRead(friendId, at = now()) {
      return mutate((model) => {
        if (!friendExists(model, friendId)) {
          return abort({ ok: false, reason: 'unknown-friend', friendId });
        }
        const conv = convOf(model, friendId);
        conv.unread = 0; conv.markedUnread = false; conv.markedAt = 0;
        for (const m of model.message) {
          if (m.friendId === friendId && !m.readAt) m.readAt = at;
        }
        return { ...conv };
      });
    },
    addUnread(friendId, n = 1) {
      return patchConversation(friendId, (conv) => ({
        unread: Math.max(0, conv.unread + Math.floor(n || 0)),
      }));
    },
    // ---- 消息 ----
    messagesFor(friendId) {
      return load().model.message
        .filter((m) => m.friendId === friendId)
        .sort((a, b) => a.ts - b.ts)
        .map((m) => ({ ...m }));
    },
    /** 落一条消息进她会话（主动/借能力结果/新好友招呼共用）。
     *  同 id 去重；更新 conversation 预览/时间；unreadDelta 由调用方定
     *  （用户在场看她会话时传 0）。 */
    appendMessage(friendId, raw, { unreadDelta = 0 } = {}) {
      const msg = sanitizeMessage({ ...raw, friendId }, friendId);
      if (!msg || !isFriendId(friendId)) return { ok: false, reason: 'bad-message' };
      if (!msg.ts) msg.ts = msg.at = now();
      return mutate((model) => {
        if (!friendExists(model, friendId)) {
          return abort({ ok: false, reason: 'unknown-friend', friendId });
        }
        if (model.message.some((m) => m.id === msg.id)) {
          return abort({ ok: true, added: false, reason: 'deduped', message: msg });
        }
        model.message.push(msg);
        const mine = model.message.filter((m) => m.friendId === friendId);
        if (mine.length > MAX_MESSAGES_PER_FRIEND) {
          const dropIds = new Set(mine.slice(0, mine.length - MAX_MESSAGES_PER_FRIEND)
            .map((m) => m.id));
          model.message = model.message.filter((m) => !dropIds.has(m.id));
        }
        const conv = convOf(model, friendId);
        if (msg.ts >= conv.lastMsgAt) {
          conv.lastMsgAt = msg.ts;
          conv.lastPreview = msg.body.slice(0, 200);
        }
        if (unreadDelta) conv.unread = Math.max(0, conv.unread + unreadDelta);
        // 归档会话收到新消息自动回列表（微信式），数据不丢
        if (conv.archived && msg.role === 'assistant') {
          conv.archived = false; conv.archivedAt = 0;
        }
        return { added: true, message: { ...msg } };
      });
    },
    /** 搜索定位：命中带 friendId/messageId/她会话内下标，UI 点开滚到那条。 */
    searchMessages(query, { limit = 30, privateMode = false } = {}) {
      if (privateMode) return [];
      const q = String(query || '').trim().toLowerCase();
      if (!q) return [];
      const { model } = load();
      const nameOf = new Map(model.friend.map((f) => [f.id, f.name]));
      const indexByFriend = {};
      const hits = [];
      const sorted = [...model.message].sort((a, b) => a.ts - b.ts);
      for (const m of sorted) {
        const idx = indexByFriend[m.friendId] || 0;
        indexByFriend[m.friendId] = idx + 1;
        if (!m.body.toLowerCase().includes(q)) continue;
        hits.push({
          kind: 'chat', friendId: m.friendId, personaId: m.friendId,
          friendName: nameOf.get(m.friendId) || m.friendId,
          messageId: m.id, messageIndex: idx, at: m.ts,
          text: m.body.slice(0, 200),
          locate: { friendId: m.friendId, messageId: m.id, index: idx },
        });
      }
      return hits.sort((a, b) => b.at - a.at).slice(0, limit);
    },
    // ---- 亲密度 / 记忆 / 动态 ----
    intimacyOf(friendId) {
      return sanitizeIntimacy(load().model.intimacy[friendId]);
    },
    setIntimacy(friendId, patch) {
      return mutate((model) => {
        if (!friendExists(model, friendId)) {
          return abort({ ok: false, reason: 'unknown-friend', friendId });
        }
        model.intimacy[friendId] = sanitizeIntimacy({
          ...model.intimacy[friendId], ...patch, updatedAt: now(),
        });
        return { ...model.intimacy[friendId] };
      });
    },
    memoriesFor(friendId, { includeShared = true } = {}) {
      return load().model.memory
        .filter((m) => m.friendId === friendId || (includeShared && !m.friendId))
        .map((m) => ({ ...m }));
    },
    momentsFor(friendId) {
      return load().model.moment
        .filter((m) => !friendId || m.friendId === friendId)
        .sort((a, b) => b.ts - a.ts)
        .map((m) => ({ ...m }));
    },
  };
}
