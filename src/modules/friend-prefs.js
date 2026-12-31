// friend-prefs — 多好友偏好适配层（线 D 接口，合并波统一真源）。
// 置顶/免打扰真源只有一个：线 E friend-model 的 conversationMeta
// （sa_friend_model_v1）。本模块只保留 D 线接口形态给资料页/通讯录
// 调用，pinned/muted 读写直达 E；addedAt（加入时间）仍存
// sa_friend_prefs_v1，它不是置顶/免打扰，不构成第二真源。
// 旧账折入：迁移前 D 线写进 prefs 的 pinned/muted，在 E 已迁移且
// 好友在表内时一次性折入 E 并从旧账剥掉，之后旧账不再有这两项。
// E 未迁移/好友未入表（刚创建还没装配 upsert）时暂存旧账，
// 好友入表后下一次读写自动折入——不丢、不假报。
import { createFriendStore } from './friend-model.js';

export const FRIEND_PREFS_KEY = 'sa_friend_prefs_v1';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* 降级内存 */ }
  return memStorage();
}

const cleanId = (id) => (typeof id === 'string' && id.trim() ? id.trim().slice(0, 80) : '');

function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const out = {
    pinned: e.pinned === true,
    muted: e.muted === true,
    addedAt: Number.isFinite(Number(e.addedAt)) && Number(e.addedAt) > 0
      ? Math.floor(Number(e.addedAt)) : 0,
  };
  return (out.pinned || out.muted || out.addedAt) ? out : null;
}

export function createFriendPrefs({ storage, now = () => Date.now() } = {}) {
  const store = storage || defaultStorage();
  const friends = () => createFriendStore({ storage: store, now });

  function load() {
    try {
      const raw = JSON.parse(store.getItem(FRIEND_PREFS_KEY) || 'null');
      const prefs = {};
      if (raw && typeof raw === 'object' && raw.prefs && typeof raw.prefs === 'object') {
        for (const [id, e] of Object.entries(raw.prefs)) {
          const clean = cleanId(id);
          const entry = clean && sanitizeEntry(e);
          if (entry) prefs[clean] = entry;
        }
      }
      return prefs;
    } catch { return {}; }
  }
  function save(prefs) {
    try {
      store.setItem(FRIEND_PREFS_KEY, JSON.stringify({ v: 1, prefs }));
    } catch {
      throw new Error('本地存储空间不够，好友设置没存上');
    }
  }
  function patchLegacy(id, fn) {
    const clean = cleanId(id);
    if (!clean) throw new Error('好友 id 不对，没存上');
    const prefs = load();
    const next = fn({ pinned: false, muted: false, addedAt: 0, ...(prefs[clean] || {}) });
    const entry = sanitizeEntry(next);
    if (entry) prefs[clean] = entry; else delete prefs[clean];
    save(prefs);
    return entry || { pinned: false, muted: false, addedAt: 0 };
  }

  // E 真源快照：未迁移返回 null（走旧账暂存）。
  function metaOf() {
    try {
      const fs = friends();
      if (!fs.isMigrated()) return null;
      return { fs, meta: fs.conversationMeta(), known: new Set(fs.listFriends({ includeArchived: true }).map((f) => f.id)) };
    } catch { return null; }
  }

  // 旧账 pinned/muted 折入 E（仅好友已入表者），折入后从旧账剥掉。
  function foldLegacy(snap) {
    if (!snap) return;
    const prefs = load();
    let changed = false;
    for (const [id, e] of Object.entries(prefs)) {
      if (!snap.known.has(id) || (!e.pinned && !e.muted)) continue;
      const meta = snap.meta[id] || {};
      let ok = true;
      if (e.pinned && !meta.pinned) ok = snap.fs.setPinned(id, true).ok && ok;
      if (e.muted && !meta.muted) ok = snap.fs.setMuted(id, true).ok && ok;
      if (!ok) continue;
      const rest = sanitizeEntry({ addedAt: e.addedAt });
      if (rest) prefs[id] = rest; else delete prefs[id];
      changed = true;
    }
    if (changed) {
      try { save(prefs); } catch { /* 剥不掉下次再折，E 已是真源读数不变 */ }
      snap.meta = snap.fs.conversationMeta();
    }
  }

  function entryOf(id, snap, prefs) {
    const legacy = prefs[id] || { pinned: false, muted: false, addedAt: 0 };
    if (snap && snap.known.has(id)) {
      const meta = snap.meta[id] || {};
      return { pinned: meta.pinned === true, muted: meta.muted === true, addedAt: legacy.addedAt || 0 };
    }
    return { pinned: legacy.pinned === true, muted: legacy.muted === true, addedAt: legacy.addedAt || 0 };
  }

  function setFlag(id, flag, on) {
    const clean = cleanId(id);
    if (!clean) throw new Error('好友 id 不对，没存上');
    const snap = metaOf();
    foldLegacy(snap);
    if (snap && snap.known.has(clean)) {
      const r = flag === 'pinned' ? snap.fs.setPinned(clean, on === true)
        : snap.fs.setMuted(clean, on === true);
      if (!r.ok) throw new Error(r.error || '好友设置没存上');
      // E 已落账，旧账同项清掉防回读串账
      const prefs = load();
      if (prefs[clean] && prefs[clean][flag]) {
        const rest = sanitizeEntry({ ...prefs[clean], [flag]: false });
        if (rest) prefs[clean] = rest; else delete prefs[clean];
        save(prefs);
      }
      return entryOf(clean, metaOf(), load());
    }
    // 未迁移/未入表：暂存旧账，入表后 foldLegacy 折入 E
    return patchLegacy(clean, (e) => ({ ...e, [flag]: on === true }));
  }

  return {
    get(id) {
      const clean = cleanId(id);
      if (!clean) return { pinned: false, muted: false, addedAt: 0 };
      const snap = metaOf();
      foldLegacy(snap);
      return entryOf(clean, snap, load());
    },
    all() {
      const snap = metaOf();
      foldLegacy(snap);
      const prefs = load();
      const out = {};
      const ids = new Set([...Object.keys(prefs), ...(snap ? snap.known : [])]);
      for (const id of ids) {
        const entry = entryOf(id, snap, prefs);
        if (entry.pinned || entry.muted || entry.addedAt) out[id] = entry;
      }
      return out;
    },
    setPinned: (id, pinned) => setFlag(id, 'pinned', pinned),
    setMuted: (id, muted) => setFlag(id, 'muted', muted),
    /** 加好友完成时记加入时间（已有不覆盖，防重复创建刷新排序）。 */
    markAdded(id, at = now()) {
      return patchLegacy(id, (e) => ({ ...e, addedAt: e.addedAt || Math.floor(at) }));
    },
    /** 删好友时清账，不留孤儿偏好（E 会话账由 deleteFriend 级联）。 */
    remove(id) {
      const clean = cleanId(id);
      if (!clean) return false;
      const prefs = load();
      const had = !!prefs[clean];
      if (had) { delete prefs[clean]; save(prefs); }
      return had;
    },
  };
}

export const friendPrefs = createFriendPrefs();

/**
 * 列表排序键：置顶 > 最后消息时间 > 加入时间。
 * rows: [{id,lastAt}]，返回新数组，不改入参。
 * （消息列表真排序在 conversations.buildConversations 读 E meta；
 * 本函数供通讯录墙排序，prefs 入参来自 all() 即 E 真源读数。）
 */
export function sortByFriendPrefs(rows, prefs = {}) {
  return [...(rows || [])].sort((a, b) => {
    const pa = prefs[a?.id] || {};
    const pb = prefs[b?.id] || {};
    if (!!pa.pinned !== !!pb.pinned) return pa.pinned ? -1 : 1;
    const ta = Math.max(Number(a?.lastAt) || 0, Number(pa.addedAt) || 0);
    const tb = Math.max(Number(b?.lastAt) || 0, Number(pb.addedAt) || 0);
    return tb - ta;
  });
}
