// friend-prefs — 多好友偏好账（线 D）：置顶 / 免打扰 / 加入时间。
// 真源 sa_friend_prefs_v1 {v:1, prefs:{[friendId]:{pinned,muted,addedAt}}}。
// 消费方约定（docs/friend-line-d-interface.md）：
// - 线 A 消息列表排序：pinned 先，其余按最后消息时间倒序；
//   新好友 addedAt 与第一条招呼 at 同刻，天然在顶部。
// - muted：不弹通知、角标降为灰点（未读账照记，点开清）。
// - 资料页（线 D）写，列表/通知（线 A/B）读；本模块不碰聊天线。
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
  function patch(id, fn) {
    const clean = cleanId(id);
    if (!clean) throw new Error('好友 id 不对，没存上');
    const prefs = load();
    const next = fn({ pinned: false, muted: false, addedAt: 0, ...(prefs[clean] || {}) });
    const entry = sanitizeEntry(next);
    if (entry) prefs[clean] = entry; else delete prefs[clean];
    save(prefs);
    return entry || { pinned: false, muted: false, addedAt: 0 };
  }
  return {
    get(id) {
      const clean = cleanId(id);
      return { pinned: false, muted: false, addedAt: 0, ...(clean ? load()[clean] : null) };
    },
    all: () => load(),
    setPinned: (id, pinned) => patch(id, (e) => ({ ...e, pinned: pinned === true })),
    setMuted: (id, muted) => patch(id, (e) => ({ ...e, muted: muted === true })),
    /** 加好友完成时记加入时间（已有不覆盖，防重复创建刷新排序）。 */
    markAdded(id, at = now()) {
      return patch(id, (e) => ({ ...e, addedAt: e.addedAt || Math.floor(at) }));
    },
    /** 删好友时清账，不留孤儿偏好。 */
    remove(id) {
      const clean = cleanId(id);
      if (!clean) return false;
      const prefs = load();
      if (!prefs[clean]) return false;
      delete prefs[clean];
      save(prefs);
      return true;
    },
  };
}

export const friendPrefs = createFriendPrefs();

/**
 * 列表排序键（线 A 可直接用）：置顶 > 最后消息时间 > 加入时间。
 * rows: [{id,lastAt}]，返回新数组，不改入参。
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
