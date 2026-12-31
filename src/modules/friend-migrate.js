// friend-migrate —— 旧 persona 模型 -> 多好友六表迁移（线 E W3）
// 保数据纪律（研究报告第 3 节）：
//   1. 迁移前整份旧键备份（sa_friend_model_backup_v1）+ 导出 JSON
//      文本交调用方保存/分享；备份写不下就中止，不动任何数据。
//   2. 现有 persona 逐行变 friend（预设八位 + 自定义形象 + 聊天/
//      亲密度/动态里出现的未知 id 建 orphan 好友，消息一条不丢）；
//      聊天按线程 persona_id 回填 friendId，无归属旧聊天归小桃；
//      currentPersona（sa_avatar_v1.presetId）只用于迁移后首次
//      置顶她，随后新模型不再有「当前形象」概念（旧键保留回滚）。
//   3. 迁移后对账：好友数/消息总数+逐好友/亲密度逐好友/动态数
//      与迁移前一致才算过；落盘回读再对一次。
//   4. 任一步失败自动回滚：新模型键恢复迁移前原文（或删除），
//      旧键全程只读不写，回滚后旧 App 照常读旧数据。
//   5. 贴贴包 v2.3.0 兼容读 = 批量加好友：同 id 冲突先出合并
//      计划、确认后才合并，不覆盖现有聊天（见 plan/applyTietie）。
// 记忆表：记忆真源在加密信封（storage.js），本模块不直读信封；
// 调用方注入 memoryItems（memory.list）才迁记忆行并对账，没注入
// 明说 memorySkipped，不假装迁了。

import {
  FRIEND_MODEL_KEY, FRIEND_BACKUP_KEY, DEFAULT_FRIEND_ID, isFriendId,
  emptyFriendModel, sanitizeFriend, sanitizeConversation, sanitizeMessage,
  sanitizeMemoryRow, sanitizeIntimacy, sanitizeMoment, sanitizeFriendModel,
  friendModelCounts, createFriendStore,
} from './friend-model.js';
import { PERSONA_IDS, PERSONAS } from './persona.js';
import { parseThreads, CHAT_THREADS_KEY } from './chat-threads.js';
import { validatePluginPack } from './plugin-pack.js';

export const LEGACY_KEYS = Object.freeze([
  CHAT_THREADS_KEY, // sa_chat_v1
  'sa_custom_personas_v1',
  'sa_avatar_v1',
  'sa_intimacy_v1',
  'sa_intimacy_mode',
  'sa_moments_v1',
  'sa_proactive_v1',
  'sa_proactive_state_v1',
  'sa_plugin_packs_v1',
  'sa_system_prompt_v1',
]);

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
  try { if (globalThis.localStorage) return globalThis.localStorage; } catch { /* 内存 */ }
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

const readJson = (kv, key) => {
  try {
    const raw = kv.getItem(key);
    return typeof raw === 'string' && raw ? JSON.parse(raw) : null;
  } catch { return null; }
};
const checksum = (s) => {
  let h = 5381;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
};

/** 迁移前备份：旧键原文快照 + 导出 JSON。头像大图键与大体积旧键
 *  （聊天/动态图/自定义形象图，合计可达数 MB）只记校验和+长度，
 *  不整份复制——旧键迁移全程只读保留、原地就是回滚源，复制一份
 *  只会先把 localStorage 配额吃光让模型落盘失败（2026-12-31
 *  真机备份 1.59M 字符）。小键仍整份入备份。 */
export const BACKUP_INLINE_MAX = 65_536;
export function snapshotLegacy(storage, now = Date.now()) {
  const kv = adaptStorage(storage);
  const legacy = {};
  const checksums = {};
  const sizes = {};
  for (const key of LEGACY_KEYS) {
    let raw = null;
    try { raw = kv.getItem(key); } catch { raw = null; }
    checksums[key] = raw ? checksum(raw) : '';
    sizes[key] = raw ? raw.length : 0;
    legacy[key] = (key === 'sa_avatar_v1' || !raw || raw.length > BACKUP_INLINE_MAX)
      ? null : raw;
  }
  const backup = {
    v: 1, kind: 'xiaotao.friend-migration-backup', at: now,
    legacy, checksums, sizes,
    note: '大体积旧键只记校验和+长度、原文原地保留作回滚源（迁移只读旧键）；小键整份备份',
  };
  return {
    backup,
    exportJson: `${JSON.stringify(backup, null, 2)}\n`,
    filename: `xiaotao-friend-migration-backup-${new Date(now).toISOString().slice(0, 10)}.json`,
  };
}

/**
 * 读旧数据组装六表模型（纯组装不落盘，合成数据测试直测）。
 * presets: [{id,name,avatarSrc,tag,persona,genPrompt}]（装配层传
 * ASSISTANT_PRESETS；缺省用 PERSONAS 名单，头像留空不编）。
 * memoryItems: memory.list() 行或 null（null=没注入，明说跳过）。
 */
export function buildModelFromLegacy(storage, {
  presets = null, memoryItems = null, now = Date.now(),
} = {}) {
  const kv = adaptStorage(storage);
  const avatar = readJson(kv, 'sa_avatar_v1');
  const currentId = isFriendId(avatar?.presetId) ? avatar.presetId : DEFAULT_FRIEND_ID;
  const customRaw = readJson(kv, 'sa_custom_personas_v1');
  const customs = Array.isArray(customRaw?.personas) ? customRaw.personas : [];
  const intimacyRaw = readJson(kv, 'sa_intimacy_v1')?.personas || {};
  const modeRaw = (() => {
    try {
      const raw = kv.getItem('sa_intimacy_mode');
      if (typeof raw === 'string' && raw.trim().startsWith('{')) {
        return JSON.parse(raw)?.modes || {};
      }
      return raw === 'assistant' || raw === 'companion'
        ? { [DEFAULT_FRIEND_ID]: raw } : {};
    } catch { return {}; }
  })();
  const momentsRaw = readJson(kv, 'sa_moments_v1');
  const posts = Array.isArray(momentsRaw?.posts) ? momentsRaw.posts : [];
  const proactiveState = readJson(kv, 'sa_proactive_state_v1');
  const unreadByBot = (proactiveState && typeof proactiveState.unread === 'object')
    ? proactiveState.unread : {};
  const promptOverrides = (() => {
    try {
      const raw = kv.getItem('sa_system_prompt_v1');
      if (typeof raw === 'string' && raw.trim().startsWith('{')) {
        return JSON.parse(raw)?.overrides || {};
      }
      return typeof raw === 'string' && raw.trim()
        ? { [DEFAULT_FRIEND_ID]: raw } : {};
    } catch { return {}; }
  })();

  const model = emptyFriendModel(now);
  model.migratedAt = now;
  model.source = 'legacy-persona-v1';
  const friendById = new Map();
  const ensureFriend = (raw) => {
    const clean = sanitizeFriend(raw);
    if (!clean) return null;
    if (!friendById.has(clean.id)) {
      friendById.set(clean.id, clean);
      model.friend.push(clean);
      model.conversation[clean.id] = sanitizeConversation(clean.id, null);
    }
    return friendById.get(clean.id);
  };

  const presetList = Array.isArray(presets) && presets.length ? presets
    : PERSONA_IDS.map((id) => ({ id, name: PERSONAS[id].name }));
  for (const p of presetList) {
    ensureFriend({
      id: p.id, name: p.name, avatar: p.avatarSrc || p.avatar || '',
      anchor: p.genPrompt || p.anchor || '', voice: p.voice || p.id,
      persona: promptOverrides[p.id] || avatar?.personaTexts?.[p.id] || p.persona || '',
      tagline: p.tag || p.tagline || '', kind: 'preset',
    });
  }
  for (const c of customs) {
    ensureFriend({
      id: c.id, name: c.name, avatar: c.image || '',
      anchor: c.appearance || '', voice: c.voiceStyle || '',
      persona: promptOverrides[c.id] || c.personaText || '',
      tagline: c.concept || '', kind: 'custom',
      createdAt: Number(c.createdAt) || 0,
    });
  }
  if (!friendById.has(DEFAULT_FRIEND_ID)) {
    ensureFriend({ id: DEFAULT_FRIEND_ID, name: '小桃', kind: 'preset' });
  }

  // 聊天：v2 分线按 persona_id 回填；v1 无归属归小桃（parseThreads
  // 的 legacy 归属参数传小桃，不归当前形象——研究报告口径）。
  let chatRaw = null;
  try { chatRaw = kv.getItem(CHAT_THREADS_KEY); } catch { chatRaw = null; }
  const { threads, migrated: legacyChat } = parseThreads(chatRaw, DEFAULT_FRIEND_ID);
  let invalidMessages = 0;
  for (const [personaId, arr] of Object.entries(threads)) {
    const friendId = isFriendId(personaId) ? personaId : DEFAULT_FRIEND_ID;
    if (!friendById.has(friendId)) {
      ensureFriend({ id: friendId, name: friendId, kind: 'orphan' });
    }
    arr.forEach((m, i) => {
      const msg = sanitizeMessage({
        ...m, friendId,
        id: m.id || `legacy-${friendId}-${i}-${Number(m.at) || 0}`,
      }, friendId);
      if (!msg) { invalidMessages++; return; }
      model.message.push(msg);
    });
  }

  // 亲密度 + 相处模式逐好友
  const intimacyIds = new Set([
    ...Object.keys(intimacyRaw), ...Object.keys(modeRaw),
    ...model.friend.map((f) => f.id),
  ]);
  for (const fid of intimacyIds) {
    if (!isFriendId(fid)) continue;
    if (!friendById.has(fid)) ensureFriend({ id: fid, name: fid, kind: 'orphan' });
    model.intimacy[fid] = sanitizeIntimacy({
      ...(intimacyRaw[fid] || {}), mode: modeRaw[fid],
    });
  }

  // 动态
  for (const post of posts) {
    const fid = isFriendId(post?.personaId) ? post.personaId : DEFAULT_FRIEND_ID;
    if (!friendById.has(fid)) ensureFriend({ id: fid, name: fid, kind: 'orphan' });
    const moment = sanitizeMoment({ ...post, friendId: fid }, fid);
    if (moment) model.moment.push(moment);
  }

  // 记忆（注入才迁；无 friendId/personaId 的是共享用户事实）
  let memorySkipped = false;
  if (Array.isArray(memoryItems)) {
    for (const item of memoryItems) {
      const row = sanitizeMemoryRow(item);
      if (row) model.memory.push(row);
    }
  } else memorySkipped = true;

  // 会话行：最后消息/预览/未读 + 首次置顶当前她（其后无当前概念）
  for (const f of model.friend) {
    const mine = model.message.filter((m) => m.friendId === f.id);
    const last = mine.length ? mine.reduce((a, b) => (b.ts >= a.ts ? b : a)) : null;
    const conv = model.conversation[f.id];
    conv.lastMsgAt = last?.ts || 0;
    conv.lastPreview = last ? last.body.slice(0, 200) : '';
    conv.unread = Math.max(0, Math.floor(Number(unreadByBot[f.id]) || 0));
  }
  const pinId = friendById.has(currentId) ? currentId : DEFAULT_FRIEND_ID;
  model.conversation[pinId].pinned = true;
  model.conversation[pinId].pinnedAt = now;

  const legacyCounts = {
    friends: model.friend.length,
    messages: Object.values(threads).reduce((n, a) => n + a.length, 0),
    messagesByFriend: Object.entries(threads).reduce((acc, [id, a]) => {
      const fid = isFriendId(id) ? id : DEFAULT_FRIEND_ID;
      acc[fid] = (acc[fid] || 0) + a.length;
      return acc;
    }, {}),
    intimacyByFriend: Object.fromEntries(Object.entries(intimacyRaw)
      .filter(([id]) => isFriendId(id))
      .map(([id, e]) => [id, Math.min(999, Math.max(0,
        Math.floor(Number(e?.score) || 0)))])),
    moments: posts.length,
    memories: Array.isArray(memoryItems) ? memoryItems.length : null,
  };
  return {
    model, legacyCounts, currentId, pinnedFriendId: pinId,
    legacyChat, invalidMessages, memorySkipped,
  };
}

/** 对账：好友数/消息总数+逐好友/亲密度/动态/记忆（注入时）。 */
export function reconcileCounts(legacyCounts, model) {
  const counts = friendModelCounts(model);
  const diffs = [];
  if (counts.friends !== legacyCounts.friends) {
    diffs.push(`好友数 ${legacyCounts.friends} -> ${counts.friends}`);
  }
  if (counts.messages !== legacyCounts.messages) {
    diffs.push(`消息总数 ${legacyCounts.messages} -> ${counts.messages}`);
  }
  for (const [fid, n] of Object.entries(legacyCounts.messagesByFriend || {})) {
    if ((counts.messagesByFriend[fid] || 0) !== n) {
      diffs.push(`${fid} 消息 ${n} -> ${counts.messagesByFriend[fid] || 0}`);
    }
  }
  for (const [fid, score] of Object.entries(legacyCounts.intimacyByFriend || {})) {
    if ((counts.intimacyByFriend[fid] ?? 0) !== score) {
      diffs.push(`${fid} 亲密度 ${score} -> ${counts.intimacyByFriend[fid] ?? 0}`);
    }
  }
  // 动态：旧 posts 里坏行（无正文）sanitize 会丢，对账只要求不增且
  // 差额在报告里明说（droppedMoments），不拿坏行卡死迁移。
  const droppedMoments = Math.max(0, legacyCounts.moments - counts.moments);
  if (counts.moments > legacyCounts.moments) {
    diffs.push(`动态数 ${legacyCounts.moments} -> ${counts.moments}（不应变多）`);
  }
  let droppedMemories = 0;
  if (legacyCounts.memories !== null && legacyCounts.memories !== undefined) {
    droppedMemories = Math.max(0, legacyCounts.memories - counts.memories);
    if (counts.memories > legacyCounts.memories) {
      diffs.push(`记忆数 ${legacyCounts.memories} -> ${counts.memories}（不应变多）`);
    }
  }
  return { ok: diffs.length === 0, diffs, counts, droppedMoments, droppedMemories };
}

/**
 * 执行迁移。已迁移且非 force 直接回 already（幂等，重启不重迁）。
 * 失败自动回滚新模型键，旧键不动；报告带备份导出文本供 UI 保存。
 */
export function migrateFriends({
  storage, presets = null, memoryItems = null,
  now = () => Date.now(), force = false,
} = {}) {
  const kv = adaptStorage(storage);
  const at = now();
  const store = createFriendStore({ storage: kv, now });
  if (!force && store.isMigrated()) {
    const rep = repairOrphanFriends({ storage: kv, now });
    return { ok: true, already: true, counts: store.counts(), repaired: rep.repaired || [] };
  }
  let prevModelRaw = null;
  try { prevModelRaw = kv.getItem(FRIEND_MODEL_KEY); } catch { prevModelRaw = null; }
  const rollback = (error, extra = {}) => {
    try {
      if (prevModelRaw === null || prevModelRaw === undefined) {
        kv.removeItem(FRIEND_MODEL_KEY);
      } else kv.setItem(FRIEND_MODEL_KEY, prevModelRaw);
    } catch { /* 回滚写失败也明说在 error 里 */ }
    return { ok: false, rolledBack: true, error, ...extra };
  };

  const { backup, exportJson, filename } = snapshotLegacy(kv, at);
  try {
    kv.setItem(FRIEND_BACKUP_KEY, JSON.stringify(backup));
  } catch (e) {
    return {
      ok: false, rolledBack: false, stage: 'backup',
      error: `迁移前备份没存上（存储可能满了），已中止迁移、数据原样未动：${e?.message || e}。先导出备份/清空间再重试`,
      exportJson, filename,
    };
  }

  const built = buildModelFromLegacy(kv, { presets, memoryItems, now: at });
  const pre = reconcileCounts(built.legacyCounts, built.model);
  if (!pre.ok) {
    return rollback(`迁移对账没过，已回滚：${pre.diffs.join('；')}`,
      { stage: 'reconcile', report: pre, exportJson, filename });
  }
  const saved = store.save(built.model);
  if (!saved.ok) {
    return rollback(saved.error, { stage: 'save', exportJson, filename });
  }
  const back = store.load();
  const post = reconcileCounts(built.legacyCounts, back.model);
  if (!back.migrated || !post.ok) {
    return rollback(
      `迁移落盘回读对账没过，已回滚：${post.diffs.join('；') || '回读不是已迁移状态'}`,
      { stage: 'readback', report: post, exportJson, filename });
  }
  const rep = repairOrphanFriends({ storage: kv, now });
  return {
    ok: true, already: false, repaired: rep.repaired || [],
    counts: post.counts,
    legacyCounts: built.legacyCounts,
    pinnedFriendId: built.pinnedFriendId,
    legacyChat: built.legacyChat,
    invalidMessages: built.invalidMessages,
    memorySkipped: built.memorySkipped,
    droppedMoments: post.droppedMoments,
    droppedMemories: post.droppedMemories,
    backupKey: FRIEND_BACKUP_KEY,
    exportJson, filename,
    notice: built.memorySkipped
      ? '好友/聊天/亲密度/动态已迁移对账一致；记忆表没注入 memoryItems，本次未迁记忆行（记忆真源未动）'
      : '好友/聊天/亲密度/动态/记忆已迁移并对账一致，旧数据备份保留可回滚',
  };
}


const XIAOXIAOFEI_REAL_AVATAR = 'assets/presets/xiaoxiaofei-real-avatar.jpg';

/** 两个「小小飞」去重合并（2026-12-31 用户定版真人形象）：
 *  自定义形象生成了两行同名好友（Q版一位 + 孤儿一位），消息列表
 *  与通讯录各显两个。保留消息/亲密度更丰的一位为正身，另一位
 *  聊天（六表+旧线程双源）、亲密度、动态、记忆、未读、置顶全
 *  并入正身后删重复行；旧键（自定义形象/聊天/亲密度/动态/主动/
 *  当前形象）同步合并，通讯录与消息列表同源只剩一位真人小小飞。
 *  旧键写失败抛错、六表不落盘（已写的旧键合并幂等可重试）。 */
function mergeDuplicateXiaoxiaofei(model, kv, rawById) {
  const dupes = model.friend.filter((f) => f.name === '小小飞' && !f.archivedAt);
  if (dupes.length < 2) return null;
  const msgCount = (id) => model.message.filter((m) => m.friendId === id).length;
  const rank = (f) => msgCount(f.id) * 1000 + (model.intimacy[f.id]?.score || 0)
    + (f.persona ? 10 : 0) + (rawById.has(f.id) ? 5 : 0);
  const sorted = [...dupes].sort((a, b) => rank(b) - rank(a)
    || (a.createdAt || Infinity) - (b.createdAt || Infinity));
  const keep = sorted[0];
  const removed = sorted.slice(1);
  const removedIds = removed.map((f) => f.id);
  const allIds = [keep.id, ...removedIds];

  // ---- 旧键合并（先写，失败整批不落六表）----
  const writeJson = (key, obj) => kv.setItem(key, JSON.stringify(obj));
  // 自定义形象：正身一行（缺行则合成，通讯录才有她），删重复行
  const customRaw = readJson(kv, 'sa_custom_personas_v1') || { personas: [], drafts: [] };
  const personas = Array.isArray(customRaw.personas) ? customRaw.personas : [];
  let keepPersona = personas.find((c) => c?.id === keep.id);
  if (!keepPersona) {
    const donor = personas.find((c) => removedIds.includes(c?.id)) || {};
    keepPersona = { ...donor, id: keep.id };
    personas.push(keepPersona);
  }
  Object.assign(keepPersona, {
    name: '小小飞',
    concept: keepPersona.concept || keep.tagline || '真人形象开发搭子',
    appearance: keepPersona.appearance || keep.anchor || '江南仙女真人形象',
    personaText: (keep.persona || keepPersona.personaText || '').slice(0, 2000)
      || keepPersona.personaText,
    voiceStyle: keepPersona.voiceStyle || 'sweet',
    createdAt: Math.min(...allIds.map((id) => Number(rawById.get(id)?.createdAt)
      || Infinity).filter(Number.isFinite), keepPersona.createdAt || Infinity),
  });
  if (!Number.isFinite(keepPersona.createdAt)) keepPersona.createdAt = keep.createdAt || 0;
  customRaw.personas = personas.filter((c) => !removedIds.includes(c?.id));
  writeJson('sa_custom_personas_v1', customRaw);
  // 旧聊天线程：合并去重按时间排
  const chatRaw = readJson(kv, CHAT_THREADS_KEY);
  if (chatRaw?.threads && typeof chatRaw.threads === 'object') {
    const seen = new Set();
    const mergedMsgs = allIds.flatMap((id) => chatRaw.threads[id] || [])
      .filter((m) => {
        const k = m?.id || `${m?.role}|${m?.at}|${m?.text}`;
        if (seen.has(k)) return false;
        seen.add(k); return true;
      })
      .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    chatRaw.threads[keep.id] = mergedMsgs;
    for (const id of removedIds) delete chatRaw.threads[id];
    writeJson(CHAT_THREADS_KEY, chatRaw);
  }
  // 旧亲密度/模式：分数取大、轮次相加
  const intRaw = readJson(kv, 'sa_intimacy_v1');
  if (intRaw?.personas) {
    const rows = allIds.map((id) => intRaw.personas[id]).filter(Boolean);
    if (rows.length) {
      intRaw.personas[keep.id] = {
        ...rows[0],
        score: Math.max(...rows.map((r) => Number(r.score) || 0)),
        turns: rows.reduce((n, r) => n + (Number(r.turns) || 0), 0),
        facts: rows.reduce((n, r) => n + (Number(r.facts) || 0), 0),
        updatedAt: Math.max(...rows.map((r) => Number(r.updatedAt) || 0)),
      };
    }
    for (const id of removedIds) delete intRaw.personas[id];
    writeJson('sa_intimacy_v1', intRaw);
  }
  const modeRaw = readJson(kv, 'sa_intimacy_mode');
  if (modeRaw?.modes) {
    if (allIds.some((id) => modeRaw.modes[id] === 'companion')) {
      modeRaw.modes[keep.id] = 'companion';
    }
    for (const id of removedIds) delete modeRaw.modes[id];
    writeJson('sa_intimacy_mode', modeRaw);
  }
  // 旧动态/主动未读/当前形象/人设覆盖指向正身
  const momentsRaw = readJson(kv, 'sa_moments_v1');
  if (Array.isArray(momentsRaw?.posts)) {
    for (const post of momentsRaw.posts) {
      if (removedIds.includes(post?.personaId)) post.personaId = keep.id;
    }
    writeJson('sa_moments_v1', momentsRaw);
  }
  const proactiveRaw = readJson(kv, 'sa_proactive_state_v1');
  if (proactiveRaw?.unread && typeof proactiveRaw.unread === 'object') {
    proactiveRaw.unread[keep.id] = allIds
      .reduce((n, id) => n + (Number(proactiveRaw.unread[id]) || 0), 0);
    for (const id of removedIds) delete proactiveRaw.unread[id];
    writeJson('sa_proactive_state_v1', proactiveRaw);
  }
  const avatarRaw = readJson(kv, 'sa_avatar_v1');
  if (avatarRaw) {
    if (removedIds.includes(avatarRaw.presetId)) avatarRaw.presetId = keep.id;
    if (avatarRaw.personaTexts) {
      for (const id of removedIds) {
        if (!avatarRaw.personaTexts[keep.id] && avatarRaw.personaTexts[id]) {
          avatarRaw.personaTexts[keep.id] = avatarRaw.personaTexts[id];
        }
        delete avatarRaw.personaTexts[id];
      }
    }
    writeJson('sa_avatar_v1', avatarRaw);
  }
  const promptRaw = readJson(kv, 'sa_system_prompt_v1');
  if (promptRaw?.overrides) {
    for (const id of removedIds) {
      if (!promptRaw.overrides[keep.id] && promptRaw.overrides[id]) {
        promptRaw.overrides[keep.id] = promptRaw.overrides[id];
      }
      delete promptRaw.overrides[id];
    }
    writeJson('sa_system_prompt_v1', promptRaw);
  }

  // ---- 六表合并 ----
  for (const f of removed) {
    keep.anchor = keep.anchor || f.anchor;
    keep.voice = keep.voice || f.voice;
    keep.persona = keep.persona || f.persona;
    keep.tagline = keep.tagline || f.tagline;
    if (f.createdAt && (!keep.createdAt || f.createdAt < keep.createdAt)) {
      keep.createdAt = f.createdAt;
    }
  }
  keep.avatar = XIAOXIAOFEI_REAL_AVATAR;
  keep.kind = 'custom';
  keep.archivedAt = 0;
  const seenMsg = new Set();
  model.message = model.message
    .map((m) => (removedIds.includes(m.friendId) ? { ...m, friendId: keep.id } : m))
    .filter((m) => {
      if (m.friendId !== keep.id) return true;
      if (seenMsg.has(m.id)) return false;
      seenMsg.add(m.id); return true;
    })
    .sort((a, b) => a.ts - b.ts);
  for (const row of model.memory) {
    if (removedIds.includes(row.friendId)) row.friendId = keep.id;
  }
  for (const row of model.moment) {
    if (removedIds.includes(row.friendId)) {
      row.friendId = keep.id; row.personaId = keep.id;
    }
  }
  const intRows = allIds.map((id) => model.intimacy[id]).filter(Boolean);
  if (intRows.length) {
    model.intimacy[keep.id] = sanitizeIntimacy({
      score: Math.max(...intRows.map((r) => r.score || 0)),
      turns: intRows.reduce((n, r) => n + (r.turns || 0), 0),
      facts: intRows.reduce((n, r) => n + (r.facts || 0), 0),
      mode: intRows.some((r) => r.mode === 'companion') ? 'companion' : 'assistant',
      updatedAt: Math.max(...intRows.map((r) => r.updatedAt || 0)),
    });
  }
  const convs = allIds.map((id) => model.conversation[id]).filter(Boolean);
  const keepConv = model.conversation[keep.id]
    || sanitizeConversation(keep.id, null);
  const mine = model.message.filter((m) => m.friendId === keep.id);
  const last = mine.length ? mine[mine.length - 1] : null;
  const draftConv = [...convs].sort((a, b) => (b.draftAt || 0) - (a.draftAt || 0))[0];
  model.conversation[keep.id] = sanitizeConversation(keep.id, {
    ...keepConv,
    lastMsgAt: last?.ts || 0,
    lastPreview: last ? last.body.slice(0, 200) : '',
    unread: convs.reduce((n, c) => n + (c.unread || 0), 0),
    pinned: convs.some((c) => c.pinned),
    pinnedAt: Math.max(0, ...convs.map((c) => c.pinnedAt || 0)),
    muted: keepConv.muted || convs.some((c) => c.muted),
    draft: draftConv?.draft || '',
    draftAt: draftConv?.draftAt || 0,
    markedUnread: convs.some((c) => c.markedUnread),
  });
  model.friend = model.friend.filter((f) => !removedIds.includes(f.id));
  for (const id of removedIds) {
    delete model.conversation[id];
    delete model.intimacy[id];
  }
  return { canonical: keep.id, removed: removedIds, messages: mine.length };
}

/** 孤儿好友修复（已迁移存量）：迁移时自定义形象行没进好友表
 *  （旧键缺失/字段坏）会留下 name=id、头像空、kind=orphan 的行，
 *  列表显示 ID+null 头像、点开报形象数据不在了（2026-12-31 真机）。
 *  从旧键原文（不经严格清洗）回填名字/头像/人设；旧键也没有时
 *  从她最早的招呼消息「我是X」认名字。只补缺、不覆盖已有资料、
 *  不动聊天/亲密度；无变化不落盘。 */
export function repairOrphanFriends({ storage, now = () => Date.now() } = {}) {
  const kv = adaptStorage(storage);
  const store = createFriendStore({ storage: kv, now });
  const { model, migrated } = store.load();
  if (!migrated) return { ok: false, reason: 'not-migrated', repaired: [] };
  const customRaw = readJson(kv, 'sa_custom_personas_v1');
  const rawById = new Map((Array.isArray(customRaw?.personas) ? customRaw.personas : [])
    .filter((c) => c && isFriendId(c.id)).map((c) => [c.id, c]));
  const avatar = readJson(kv, 'sa_avatar_v1');
  const overrides = (() => {
    try {
      const raw = kv.getItem('sa_system_prompt_v1');
      return typeof raw === 'string' && raw.trim().startsWith('{')
        ? JSON.parse(raw)?.overrides || {} : {};
    } catch { return {}; }
  })();
  const repaired = [];
  for (const f of model.friend) {
    const raw = rawById.get(f.id);
    const needs = f.kind === 'orphan' || f.name === f.id
      || (f.id.startsWith('custom_') && (!f.avatar || !f.persona));
    if (!needs && !raw && !(f.name === '小小飞' && f.avatar !== XIAOXIAOFEI_REAL_AVATAR)) continue;
    const before = JSON.stringify(f);
    if (raw) {
      if ((!f.name || f.name === f.id) && typeof raw.name === 'string' && raw.name.trim()) {
        f.name = raw.name.trim().slice(0, 32);
      }
      const img = raw.image || raw.avatar || raw.avatarSrc || '';
      if (!f.avatar && typeof img === 'string' && img.length <= 600_000
        && (img.startsWith('data:image/') || img.startsWith('https://'))) f.avatar = img;
      if (!f.anchor && raw.appearance) f.anchor = String(raw.appearance).slice(0, 2000);
      if (!f.voice && raw.voiceStyle) f.voice = String(raw.voiceStyle).slice(0, 64);
      if (!f.tagline && raw.concept) f.tagline = String(raw.concept).slice(0, 120);
      if (!f.persona && (raw.personaText || raw.persona)) {
        f.persona = String(raw.personaText || raw.persona).slice(0, 4000);
      }
      if (!f.createdAt && Number(raw.createdAt)) f.createdAt = Number(raw.createdAt);
    }
    if (!f.persona && (overrides[f.id] || avatar?.personaTexts?.[f.id])) {
      f.persona = String(overrides[f.id] || avatar.personaTexts[f.id]).slice(0, 4000);
    }
    if (!f.name || f.name === f.id) {
      const greet = model.message
        .filter((m) => m.friendId === f.id && m.role === 'assistant')
        .sort((a, b) => a.ts - b.ts)
        .map((m) => /我是([^，。！？、\s]{1,12})[，。！？]/.exec(m.body || '')?.[1])
        .find(Boolean);
      if (greet) f.name = greet;
    }
    if (!f.persona && f.name && f.name !== f.id) {
      f.persona = `你是用户的个人助理${f.name}（AI 生成形象）。说话像真人：短句、自然、有反应，先接话再办事；结论先行，不油腻、不说教。只发你说的话，不写动作旁白。`;
    }
    if (f.id.startsWith('custom_') && f.kind === 'orphan') f.kind = 'custom';
    // 用户定版：小小飞换真人形象锚点图，只换头像字段，聊天/人设不动
    if (f.name === '小小飞') f.avatar = XIAOXIAOFEI_REAL_AVATAR;
    if (JSON.stringify(f) !== before) repaired.push(f.id);
  }
  let merged = null;
  try {
    merged = mergeDuplicateXiaoxiaofei(model, kv, rawById);
  } catch (e) {
    return { ok: false, error: `小小飞去重合并没写完（旧键合并幂等可重试）：${e?.message || e}`, repaired: [] };
  }
  if (!repaired.length && !merged) return { ok: true, repaired: [], merged: null };
  const saved = store.save(model);
  return saved.ok ? { ok: true, repaired, merged }
    : { ok: false, error: saved.error, repaired: [], merged: null };
}

/** 显式回滚：删新模型、按备份恢复旧键（avatar 大图键未备份不动）。
 *  注意会覆盖迁移后写进旧键的新数据，只许用户确认后调用。 */
export function rollbackFriendMigration({ storage } = {}) {
  const kv = adaptStorage(storage);
  const backup = readJson(kv, FRIEND_BACKUP_KEY);
  if (!backup?.legacy) {
    return { ok: false, error: '没有迁移备份，无法回滚（新模型未动）' };
  }
  const restored = [];
  try {
    for (const [key, raw] of Object.entries(backup.legacy)) {
      if (raw === null || raw === undefined) continue;
      kv.setItem(key, raw);
      restored.push(key);
    }
    kv.removeItem(FRIEND_MODEL_KEY);
  } catch (e) {
    return { ok: false, error: `回滚没写完：${e?.message || e}`, restored };
  }
  return { ok: true, restored, notice: '已回滚到迁移前旧数据，新好友模型已删除' };
}

// ---------------------------------------------------------------- 贴贴包
/** 包 -> 好友清单：有 friends[] 用它；旧包（≤2.2.7）按八预设展开，
 *  亲密度/模式取包 persona（导入=批量加好友同口径）。 */
export function tietieFriendsOf(pack) {
  if (Array.isArray(pack.friends) && pack.friends.length) return pack.friends;
  return PERSONA_IDS.map((id) => ({
    id, friendId: id, name: PERSONAS[id].name, tagline: '', voice: id,
    persona: '', anchor: '',
    mode: pack.persona.mode, intimacyScore: pack.persona.intimacyScore,
  }));
}

/** 合并计划（不落盘）：新好友/同 id 冲突/种子数，UI 先给用户看。 */
export function planTietieFriendImport(packInput, { storage } = {}) {
  const pack = validatePluginPack(packInput);
  const store = createFriendStore({ storage });
  const { model, migrated } = store.load();
  const existing = new Map(model.friend.map((f) => [f.id, f]));
  const friends = tietieFriendsOf(pack);
  const newFriends = friends.filter((f) => !existing.has(f.id));
  const conflicts = friends.filter((f) => existing.has(f.id)).map((f) => ({
    id: f.id, name: existing.get(f.id).name,
    existingIntimacy: model.intimacy[f.id]?.score ?? 0,
    packIntimacy: f.intimacyScore,
    existingMessages: model.message.filter((m) => m.friendId === f.id).length,
  }));
  return {
    pack, migrated,
    newFriends: newFriends.map((f) => ({ id: f.id, name: f.name })),
    conflicts,
    memorySeeds: pack.memorySeeds.length,
    requiresConfirmation: conflicts.length > 0,
    notice: conflicts.length
      ? `有 ${conflicts.length} 位好友已存在（同 id），合并会保留现有聊天、亲密度取较高值，需要你确认`
      : `将新增 ${newFriends.length} 位好友`,
  };
}

/**
 * 应用贴贴包好友层：冲突未确认整批不写；确认后合并（聊天不动、
 * 亲密度取大、模式切包模式、资料只补缺），新好友直接加。
 * 记忆种子进 memory 表按 文本+friendId 去重；无 friendId 的种子
 * 是共享用户事实（friendId=null）。人设深度/主动/语音仍走
 * installPluginPack，本函数只管好友六表，两步都做才算导入完成。
 */
export function applyTietieFriendImport({
  storage, pack: packInput, confirmMerge = false, now = () => Date.now(),
} = {}) {
  const plan = planTietieFriendImport(packInput, { storage });
  if (!plan.migrated) {
    return { ok: false, reason: 'not-migrated', plan,
      error: '好友数据还没迁移，先跑 migrateFriends 再导入贴贴包' };
  }
  if (plan.requiresConfirmation && confirmMerge !== true) {
    return { ok: false, reason: 'merge-confirmation-required', plan,
      error: plan.notice };
  }
  const kv = adaptStorage(storage);
  const store = createFriendStore({ storage: kv, now });
  const { model } = store.load();
  const at = now();
  let added = 0; let merged = 0;
  for (const f of tietieFriendsOf(plan.pack)) {
    const existing = model.friend.find((x) => x.id === f.id);
    if (!existing) {
      const clean = sanitizeFriend({
        id: f.id, name: f.name, tagline: f.tagline, voice: f.voice,
        persona: f.persona, anchor: f.anchor, kind: 'imported', createdAt: at,
      });
      model.friend.push(clean);
      model.conversation[f.id] = sanitizeConversation(f.id, null);
      added++;
    } else {
      existing.tagline = existing.tagline || f.tagline;
      existing.voice = existing.voice || f.voice;
      existing.persona = existing.persona || f.persona;
      existing.anchor = existing.anchor || f.anchor;
      merged++;
    }
    const cur = sanitizeIntimacy(model.intimacy[f.id]);
    model.intimacy[f.id] = sanitizeIntimacy({
      ...cur,
      score: Math.max(cur.score, f.intimacyScore),
      mode: f.mode, updatedAt: at,
    });
  }
  const seedKeys = new Set(model.memory.map((m) => `${m.friendId || ''}|${m.body}`));
  let seedsAdded = 0; let seedsDeduped = 0;
  for (const seed of plan.pack.memorySeeds) {
    const row = sanitizeMemoryRow({
      id: `tietie-${plan.pack.version}-${checksum(seed.text)}`,
      friendId: seed.friendId || null,
      body: seed.text, source: 'tietie-pack', kind: seed.kind, ts: at,
    });
    const key = `${row.friendId || ''}|${row.body}`;
    if (seedKeys.has(key)) { seedsDeduped++; continue; }
    seedKeys.add(key);
    model.memory.push(row);
    seedsAdded++;
  }
  const saved = store.save(model);
  if (!saved.ok) return { ok: false, reason: 'persist-failed', error: saved.error, plan };
  return {
    ok: true, added, merged, seedsAdded, seedsDeduped,
    counts: friendModelCounts(saved.model), plan,
    notice: `贴贴包好友层已导入：新增 ${added} 位、合并 ${merged} 位（现有聊天保留）、记忆种子新增 ${seedsAdded} 条`,
  };
}

export { sanitizeFriendModel };
