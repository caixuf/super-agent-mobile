// 门面（集成收口）：本地记忆引擎组装 M1 storage + M2 embedding + M3 recall +
// M4 governance + M5 extraction 注入 + M6 私密模式信号 + M7 同步入队。
// 前端冻结签名（docs/frontend-components-contract.md §4，不得破坏）：
//   memory.add(text,{kind,source,status}) -> Promise<item|null>
//   memory.list(status='active') / recall(q,limit) / forget(id) /
//   correct(id,text) / approve(id) / stats()->{active,candidate,tombstones,bytes,...}
//   extractByRules(text) / embedState（旧签名 string[] 为前端冻结签名保留，
//   只返回 chat-rule 档；装配层已切 extractByRulesDetailed 按档 admit，
//   转发/引用降 import 档进 candidate 真生效，见 extraction.js）
// 旧中文 source（手动/聊天/自动抽取/撤销恢复）在此映射到治理枚举。
//
// 组装纪律（集成清单）：
//   - storage.setPruneHook(governance.prune)：容量超限回收走治理策略；
//   - 启动 govern 预热：首次载入后跑一轮 govern（过期/转正/悬空边/非法态修复）；
//   - configureExtraction 注入 chat(M6)/isSecretLike(M8)/existingTexts(本库 active)；
//   - 私密模式 isMemoryWritePaused 接线：暂停时 add/correct/approve 一律不写
//     （add 返回 null、correct/approve 返回 false，stats.write_paused 明说，
//     聊天层据此不假报「记下来啦」）；forget 是删除用户数据，私密模式下照常；
//   - 切后台 flush：visibilitychange(hidden)/pagehide 时 storage.flush() 强制
//     原生 write-through 落盘（防抖窗口内杀进程丢写）；
//   - 变更入队 M7：add/approve/correct/govern/启动预热一律以变更前版本快照
//     diff 入队（受影响条目全覆盖：冲突对手 superseded、吸收转正、govern
//     过期/合并/转正、prune 删除转 forget op；无版本变化的 superseded-
//     absorbed 返回不入队），forget 入墓碑 op；未连主机时队列留存（提案
//     端点未实现不假成功）；入队失败记 stats 不吞。
//   - syncNow 组装：flush 队列 + mergeRemote 合并远端 + 落盘，app 层在
//     连接成功/回前台/联网恢复时触发；私密模式暂停出站（不 flush）。
import {
  storage, loadDb, saveDb, setPruneHook, exportBackup, importBackup, previewBackup, emptyDb,
  ALL_NATIVE_KEYS,
} from './modules/storage.js';
import {
  embedLocal, embedState, hashEmbed, quantizeVec, warmupEmbed,
} from './modules/embedding.js';
import {
  rankItems, planLazyReembed, createRecallWriteback, runLazyReembedBackground,
} from './modules/recall.js';
import { reinforceCoactivation } from './modules/synapse.js';
import {
  admit, approve as govApprove, forget as govForget, correct as govCorrect,
  govern, governChanged, prune, normalizeSource, lamportHealth, promoteAutoRememberCandidates,
} from './modules/governance.js';
import { extractByRules, extractByRulesDetailed, configureExtraction } from './modules/extraction.js';
import { chatStream, isMemoryWritePaused, isMemoryAutoRemember } from './modules/llm.js';
import { isSecretLike } from './modules/security.js';
import { collectSoul, defaultSoulStorage } from './modules/soul-backup.js';
import {
  enqueueOp, enqueueOps, syncNow as syncNowEngine, sync as syncEngine,
} from './modules/sync.js';
import { memoryVisibleTo } from './modules/friend-scope.js';

export { extractByRules, extractByRulesDetailed, embedState, hashEmbed, warmupEmbed };

const SOURCE_ALIASES = {
  '手动': 'manual', '聊天': 'chat-rule', '自动抽取': 'llm-extract',
  '撤销恢复': 'undo-restore', // 独立来源枚举，trusted 同 manual（墓碑保留防复活）
};
const mapSource = (s) => SOURCE_ALIASES[s] || normalizeSource(s);

setPruneHook((db, limits) => prune(db, limits));

let db = null;
let governReport = null;
let lastSyncEnqueueError = null;
let lastSyncResult = null;
let syncInFlight = null;
// 代际校验（R2 P1 门面竞态）：import/clear bump，在途 async 写（add/correct/
// recall 的 await 之后）发现代际已变不得拿旧 store 落盘互覆。
let generation = 0;
// scope=all 清后失效态（P0-1）：ensureDb 返回空库但不读 storage 缓存、
// 不写 device_id，直到首次真实写入（add/import）才解除——清后 flush/stats
// 不把任何旧数据或新键写回，verified 口径干净。
let cleared = false;
let ephemeralDb = null;
// govern 预热失败只读降级（P1）：预热抛错后写操作拒绝、读照常，stats 明说，
// 不 fail-open 拿未修复库继续写。governNow 成功可解除。
let governFailed = null;
// 清痕在途丢弃记账（R3 P0）：清前发起、清后完成的 add/correct/recall/
// syncNow 一律丢弃并在此明说（stats.clear_discard_last），不静默吞、
// 更不把清前文本写回新库或返回给聊天注入。
let lastClearDiscard = null;
function noteClearDiscard(op) {
  lastClearDiscard = { op, at: Date.now(), generation };
  console.error(`[memory] ${op} 在清痕/导入前发起、完成后代际已变，已丢弃不写回`);
}
// recall 写放大治理（R2 P1-7）：hits 内存即时计数、落盘节流合并；
// 懒重嵌后台跑不阻塞召回返回。flush 路径强制落盘未节流 hits。
const recallWriteback = createRecallWriteback();
let lastReembedReport = null;

// 变更快照：id -> {version, hash}。变更后 diff 出全部受影响条目统一入队，
// 杜绝逐调用点漏报（approve 对手 superseded、govern 批量变更等，评审 P0-5）。
function snapshotVersions(store) {
  return new Map(store.items.map((i) => [i.id, { version: i.version, hash: i.hash }]));
}
function enqueueChanged(store, before) {
  const ops = [];
  const seen = new Set();
  for (const item of store.items) {
    seen.add(item.id);
    if (before.get(item.id)?.version !== item.version) {
      ops.push({ type: 'upsert', item, version: item.version });
    }
  }
  for (const [id, prev] of before) {
    if (!seen.has(id)) {
      // govern/prune 删除的条目以 forget op 传播（version 超过被删条目版本）
      ops.push({
        type: 'forget',
        tombstone: {
          id, hash: prev.hash || '', at: Date.now(),
          version: (store.lamport || 0) + 1, origin: store.device_id || 'local',
        },
        version: (store.lamport || 0) + 1,
      });
    }
  }
  if (!ops.length) return;
  try {
    enqueueOps(ops);
    lastSyncEnqueueError = null;
  } catch (e) {
    lastSyncEnqueueError = `${e?.code || 'sync'}: ${e?.message || e}`;
    console.error('[memory] 同步入队失败', e);
  }
}

function ensureDb() {
  if (cleared) {
    if (!ephemeralDb) ephemeralDb = emptyDb('cleared', Date.now());
    return ephemeralDb;
  }
  if (db) return db;
  db = loadDb(); // 原生水合未完成时抛 STORAGE_UNAVAILABLE（retryable），不拿空库冒充
  // 启动 govern 预热：修非法态/过期/自动转正/悬空边；有变更才落盘+入队。
  // 预热失败 -> 只读降级明说（P1），不 fail-open 继续写未修复库。
  try {
    const before = snapshotVersions(db);
    governReport = govern(db, Date.now());
    governFailed = null;
    // 变更判定只认处置计数（R9）：patrol_skipped_*/cos 残差是
    // 纯计数没改库，非零不触发全量 saveDb+audit 落盘（簇构造库
    // 每次启动多一次全量写）；残差仍在 governReport/stats 明说。
    const changed = governChanged(governReport);
    if (changed && !writeBlockedReason(db)) { saveDb(db); enqueueChanged(db, before); }
  } catch (e) {
    governReport = { error: String(e?.message || e) };
    governFailed = governReport.error;
    console.error('[memory] govern 预热失败（记忆库只读降级，写操作拒绝）', e);
  }
  return db;
}

/** 写闸：load_error 未隔离、storage 全局 writeBlock 或 govern 预热失败时拒绝写。 */
function writeBlockedReason(store) {
  const block = typeof storage._writeBlock === 'function' ? storage._writeBlock() : null;
  if (block) return `存储写闸关闭（${block.reason}），禁止写覆盖原文；请重启 App 重试或经清痕处理`;
  if (store?.meta?.load_error && !store?.meta?.quarantined) {
    return `记忆库读取失败（${store.meta.load_error}），原文可能还在，禁止写覆盖；请重启 App 重试`;
  }
  if (governFailed) return `记忆治理预热失败（${governFailed}），记忆库只读降级；请重启 App 或稍后重试 govern`;
  return null;
}

// 原生后端：水合完成后预载 DB（浏览器 localStorage 同步可用，ready 立即 resolve）
const ready = storage.ready.then(() => { ensureDb(); });
ready.catch(() => { /* ensureDb 抛错时调用方经 memory.ready 可见，防 unhandled */ });

configureExtraction({
  chat: (messages, onDelta, opts) => chatStream(messages, onDelta, opts),
  isSecretLike,
  existingTexts: () => {
    try { return ensureDb().items.filter((i) => i.status === 'active').map((i) => i.text); }
    catch { return []; }
  },
});

// 切后台强制落盘（原生防抖 write-through 的最后一公里）
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const flush = () => {
    try {
      if (recallWriteback.flush().needsPersist && db && !cleared && !writeBlockedReason(db)) saveDb(db);
    } catch (e) { console.error('[memory] hits 强制落盘失败', e); }
    storage.flush().catch((e) => console.error('[memory] flush 失败', e));
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  if (typeof window !== 'undefined') window.addEventListener('pagehide', flush);
}

async function embedQuantized(text, isQuery = false) {
  try {
    const v = await embedLocal(text, isQuery);
    if (v) return quantizeVec(v);
  } catch { /* embedState 明说降级，下面走哈希兜底并打 hash 模型戳 */ }
  return quantizeVec(hashEmbed(text));
}

function enqueue(itemOrTomb, type) {
  try {
    if (type === 'forget') enqueueOp({ type, tombstone: itemOrTomb, version: itemOrTomb.version });
    else enqueueOp({ type: 'upsert', item: itemOrTomb, version: itemOrTomb.version });
    lastSyncEnqueueError = null;
  } catch (e) {
    // 记忆本体已落盘；同步入队失败（队列满等）明说进 stats，不假装已排队
    lastSyncEnqueueError = `${e?.code || 'sync'}: ${e?.message || e}`;
    console.error('[memory] 同步入队失败', e);
  }
}

const publicItem = (item) => (item ? { ...item } : null);

export const memory = {
  ready,
  get writePaused() { return isMemoryWritePaused(); },
  get storageBackend() { return storage.backend; },

  // 默认 source='unknown'（governance UNKNOWN_TRUST candidate 档）：调用方
  // 漏传来源不得 trusted 直达 active；显式 manual/聊天等才走 trusted。
  async add(text, { kind = 'fact', source = 'unknown', status, autoRemember, friendId = '', scope, category = '', originQuote = '' } = {}) {
    const clean = String(text ?? '').trim();
    if (!clean) return null;
    if (isMemoryWritePaused()) return null; // 私密模式/闸未知：不落记忆（stats 明说）
    // 代际校验（R3 P0 一票否决项）：清前发起的 add 嵌入 await 期间清痕
    // bump 代际，完成后一律丢弃——绝不解除 cleared 把清前文本写回新库。
    // cleared 自动解除只许清后新发起的写入（发起时代际=当前代际）。
    const gen = generation;
    const vec = await embedQuantized(clean);
    if (gen !== generation) { noteClearDiscard('add'); return null; }
    // TOCTOU 复检（P1）：嵌入 await 期间私密模式开启/闸转未知 -> 不写。
    if (isMemoryWritePaused()) return null;
    if (cleared) { cleared = false; ephemeralDb = null; db = null; } // 清后首次真实写入解除清后态
    const store = ensureDb();
    if (writeBlockedReason(store)) return null; // 只读降级明说在 stats，不假报记下
    const before = snapshotVersions(store);
    const outcome = admit(store, {
      text: clean, kind, source: mapSource(source), status, vec,
      friendId, scope, category, originQuote,
      // 自动记住：调用方显式传或开关开着时 llm-extract 无冲突直达
      // active（治理层判冲突/嫌疑/flag，dream 等来源不放行）。
      autoRemember: autoRemember !== undefined ? !!autoRemember : (isMemoryAutoRemember() && status !== 'candidate'),
    }, Date.now());
    const { item, action } = outcome;
    if (!item || action === 'rejected') return null;
    saveDb(store);
    // diff 入队：新建/吸收转正/冲突对手 superseded 全覆盖；superseded-
    // absorbed 等无版本变化的 deduped 不入队（不当 upsert 复活旧值）
    enqueueChanged(store, before);
    // 成因透传（R7 fe P2）：只回 item 时聊天层只能按 status 猜——近重
    // 待确认被误标「转发内容」、静默吸收报「已记住」。admit_outcome
    // 只挂在返回副本上不落盘，调用方按 action/reason 分文案。
    return {
      ...publicItem(item),
      admit_outcome: {
        action, reason: outcome.reason,
        near_dup_with: outcome.nearDupWith || [],
        conflict_with: outcome.conflictWith || [],
        superseded: outcome.superseded || [],
      },
    };
  },

  list(status = 'active', { friendId } = {}) {
    return ensureDb().items
      .filter((i) => i.status === status)
      .filter((i) => friendId === undefined || memoryVisibleTo(i, friendId))
      .sort((a, b) => b.updated - a.updated)
      .map(publicItem);
  },

  async recall(query, limit = 5, { friendId } = {}) {
    const gen = generation;
    const store = ensureDb();
    const q = String(query ?? '').trim();
    if (!q) return [];
    let qv = null;
    try {
      const v = await embedLocal(q, true);
      if (v) qv = { model: embedState.model, vec: v };
    } catch { /* 降级哈希查询向量 */ }
    if (!qv) qv = { model: 'hash-256', vec: hashEmbed(q) };
    // 代际校验（R3 P1-2）：recall 在途清痕后不返回已清文本（进聊天
    // 注入即假清），返回空并记账明说。清后新发起的 recall 读空库
    // 自然返回空，不算丢弃。
    if (gen !== generation) { noteClearDiscard('recall'); return []; }
    if (cleared) return [];
    const now = Date.now();
    const pool = friendId === undefined ? store.items
      : store.items.filter((i) => memoryVisibleTo(i, friendId));
    const ranked = rankItems(pool, q, qv, { limit, now });
    // await 期间 import/clear 已换库：旧 store 的 hits/重嵌不回写互覆（P1）
    if (gen === generation && !cleared) {
      // hits 内存即时计数不丢，落盘按节流窗合并（不再每轮整信封 saveDb）
      const { needsPersist } = recallWriteback.record(store.items, ranked, now);
      if (!isMemoryWritePaused() && !writeBlockedReason(store)) {
        // 赫布-only 联想条目不反手强化（防自锁）；私密/只读降级不写关联图
        reinforceCoactivation(store.items, ranked.filter((r) => r.parts?.rrf > 0).map((r) => r.id), { now });
      }
      if (needsPersist && !writeBlockedReason(store)) saveDb(store);
      // 懒重嵌后台逐条升级 vec（上限 20），不阻塞召回返回；完成落盘，
      // 失败逐条记账进 stats.reembed_last 并 console 明说，不静默吞。
      const stale = planLazyReembed(store.items, q, qv, { now });
      if (stale.length) {
        void runLazyReembedBackground(stale, (text) => embedQuantized(text), {
          onDone: (report) => {
            lastReembedReport = { at: Date.now(), done: report.done, failed: report.failed };
            if (gen === generation && !cleared && !writeBlockedReason(store)) saveDb(store);
          },
          onError: (id, err) => console.error('[memory] 懒重嵌失败', id, err),
        });
      }
    }
    return ranked; // M3 已返回 item & {score,parts,stale_vec}
  },

  forget(id) {
    if (cleared) return false;
    const store = ensureDb();
    if (store.meta?.load_error) return false; // 读失败时删除落盘会覆盖原文
    // govern 预热失败只读降级下 forget 仍放行：删除用户数据是安全方向
    const ok = govForget(store, id, Date.now());
    if (!ok) return false;
    saveDb(store);
    const tomb = store.tombstones.find((t) => t.id === id);
    if (tomb) enqueue(tomb, 'forget');
    return true;
  },

  async correct(id, text) {
    if (isMemoryWritePaused()) return false;
    if (cleared) return false;
    const gen = generation; // R3 P0：清前发起的 correct 清后完成一律丢弃
    const clean = String(text ?? '');
    const vec = await embedQuantized(clean);
    if (gen !== generation) { noteClearDiscard('correct'); return false; }
    // TOCTOU 复检（P1）：await 期间私密开启不写。
    if (isMemoryWritePaused() || cleared) return false;
    const store = ensureDb();
    if (writeBlockedReason(store)) return false;
    const before = snapshotVersions(store);
    // 新 vec 传入治理判语义嫌疑（R7 correct 旁路收口）：改文后仍与
    // active 近重者降 candidate 交面板，不静默双 active。
    const ok = govCorrect(store, id, clean, Date.now(), vec);
    if (!ok) return false;
    const item = store.items.find((i) => i.id === id);
    if (item && item.status !== 'superseded') item.vec = vec;
    saveDb(store);
    enqueueChanged(store, before); // 本条 + 被 supersede/合并的对手
    return true;
  },

  approve(id) {
    if (isMemoryWritePaused()) return false;
    if (cleared) return false;
    const store = ensureDb();
    if (writeBlockedReason(store)) return false;
    const before = snapshotVersions(store);
    const ok = govApprove(store, id, Date.now());
    if (!ok) return false;
    saveDb(store);
    enqueueChanged(store, before); // 转正条 + 冲突对手 superseded 一并入队
    return true;
  },

  stats() {
    const store = ensureDb();
    const s = storage.stats();
    return {
      active: store.items.filter((i) => i.status === 'active').length,
      candidate: store.items.filter((i) => i.status === 'candidate').length,
      superseded: store.items.filter((i) => i.status === 'superseded').length,
      expired: store.items.filter((i) => i.status === 'expired').length,
      tombstones: store.tombstones.length,
      edges: store.edges.length,
      bytes: s.bytes,
      backend: s.backend,
      storage_error: s.last_error,
      write_paused: isMemoryWritePaused(),
      govern: governReport,
      sync_enqueue_error: lastSyncEnqueueError,
      sync_queue: syncEngine.queueLength,
      sync_last: lastSyncResult,
      load_error: store.meta?.load_error || null,
      govern_failed: governFailed,
      write_blocked: writeBlockedReason(store),
      reembed_last: lastReembedReport,
      recall_pending_hits: recallWriteback.pendingHits,
      // Lamport 健康透传（R3 P2）：棘轮贴绝对顶饱和须显式明说，不静默降级
      ...lamportHealth(store),
      clear_discard_last: lastClearDiscard,
      cleared,
    };
  },

  // 新增能力（前端按需接，冻结签名之外只加不改）
  governNow() {
    if (cleared) {
      governReport = { expired: 0, promoted: 0, merged: 0, pruned: 0, skipped: 'cleared' };
      return governReport; // 清后空库不落盘（P0-1 防写回）
    }
    const store = ensureDb();
    if (store.meta?.load_error) {
      governReport = { error: `记忆库读取失败，govern 未执行：${store.meta.load_error}` };
      return governReport;
    }
    const before = snapshotVersions(store);
    try {
      governReport = govern(store, Date.now());
      governFailed = null; // 重试成功解除只读降级
    } catch (e) {
      governReport = { error: String(e?.message || e) };
      governFailed = governReport.error;
      return governReport;
    }
    saveDb(store);
    enqueueChanged(store, before); // govern 全部变更（转正/过期/合并/prune）入队
    return governReport;
  },
  // 同步一轮：flush 离线队列 + 合并远端 payload + 落盘。私密模式暂停出站；
  // 未配置/离线/提案端点 404 时队列留存、error 明说在返回值与 stats.sync_last。
  async syncNow(opts = {}) {
    if (cleared) {
      return { sent: 0, remaining: 0, error: null, skipped: 'cleared', merge: null };
    }
    if (isMemoryWritePaused()) {
      return {
        sent: 0, remaining: syncEngine.queueLength, error: null,
        skipped: 'private-mode', merge: null,
      };
    }
    if (syncInFlight) return syncInFlight;
    const gen = generation; // R3 P0：清前发起的 syncNow 清后完成一律丢弃
    syncInFlight = (async () => {
      const store = ensureDb();
      const r = await syncNowEngine(store, opts);
      if (gen !== generation || cleared) {
        // 网络返回后整库 saveDb(旧 store) 是清后写回通道：不落盘、
        // 不报 merge，明说丢弃（远端副本不在本机清痕范围，见报告残差）。
        noteClearDiscard('syncNow');
        return {
          sent: 0, remaining: 0, error: null, merge: null,
          skipped: 'cleared-during-sync', discarded: true,
        };
      }
      lastSyncResult = {
        at: Date.now(), sent: r.sent, remaining: r.remaining,
        error: r.error ? `${r.error.code || 'sync'}: ${r.error.message || r.error}` : null,
        merge: r.merge || null,
      };
      if (r.merge || r.server_lamport != null) saveDb(store); // 合并/时钟推进落盘
      return r;
    })().finally(() => { syncInFlight = null; });
    return syncInFlight;
  },
  // soul+记忆一并导出（形象/人设/覆盖/亲密度随备份，凭据/聊天/
  // 贴贴包/照片原图不进，见 soul-backup 文件头边界）
  exportBackup: () => exportBackup(ensureDb(), { soul: collectSoul() }),
  // 预览单源（R6）：带本机 lamport 基准，invalid 计数与实际 import 同口径；
  // cleared 态不 ensureDb（预览不许复活已清库），按空库口径。
  previewBackup: (text) => previewBackup(text,
    cleared ? {} : { localLamport: ensureDb().lamport || 0 }),
  importBackup(str, opts) {
    if (!cleared) ensureDb();
    const r = importBackup(str, { soulStorage: defaultSoulStorage(), ...opts }); // import 自行 load/save + soul 恢复
    generation += 1; // 在途 add/correct/recall 旧 store 作废（P1 代际校验）
    cleared = false; ephemeralDb = null;
    db = null; // 缓存失效，下次读重载
    // 入境当场巡检（R7 import 近重旁路收口）：整包直落不经 admit，
    // 立刻 ensureDb 跑 govern 存量近重巡检（硬近重合并/嫌疑降候选
    // 标记），不等下次启动；巡检结果附在返回值明说，不静默改计数。
    // 巡检失败不推翻已成功的导入，govern_failed 进 stats 明说。
    try {
      ensureDb();
      return { ...r, govern: governReport };
    } catch (e) {
      console.error('[memory] 导入后 govern 巡检失败（导入本身已落盘）', e);
      return { ...r, govern: { error: String(e?.message || e) } };
    }
  },
  // scope=all 清后内存失效（装配层调用，P0-1）：db 缓存丢弃、代际 bump、
  // storage 缓存/pending 经公开 remove 覆盖为删除（旧 envelope pending
  // 值被 null 覆盖，flush 只会删不会写回）、进 cleared 态防 stats 写回。
  async _invalidateAfterClear() {
    generation += 1;
    db = null;
    ephemeralDb = null;
    cleared = true;
    governReport = null;
    governFailed = null;
    lastSyncEnqueueError = null;
    lastSyncResult = null;
    syncInFlight = null;
    // 全部已知原生键经 storage.remove 排队删除：覆盖 pending 旧值、
    // 清 storage 缓存与逐键 slotError（后端 clearTraces 直连 plugin
    // 删除不经 storage 缓存，残留缓存会让秘书/同步读回旧值）。
    await Promise.all(ALL_NATIVE_KEYS.map((k) =>
      Promise.resolve(storage.remove(k)).catch(() => {})));
    // 清后解除 writeBlock/slotErrors 残留（R3 P2）：用户已确认删全部，
    // 旧写闸不得拒清后首次真实写入；后端删除失败由 clearTraces
    // verified=false 明说，不靠写闸假装未清。
    if (typeof storage._clearWriteGate === 'function') storage._clearWriteGate();
    return { invalidated: true, generation };
  },
  // 自动记住开启时存量候选转正（冲突/dream/import 不动）；返回条数。
  promoteAutoCandidates() {
    if (cleared || isMemoryWritePaused() || !isMemoryAutoRemember()) return 0;
    const store = ensureDb();
    if (writeBlockedReason(store)) return 0;
    const before = snapshotVersions(store);
    const n = promoteAutoRememberCandidates(store, Date.now());
    if (n) { saveDb(store); enqueueChanged(store, before); }
    return n;
  },
  flush: () => {
    try {
      if (recallWriteback.flush().needsPersist && db && !cleared && !writeBlockedReason(db)) saveDb(db);
    } catch (e) { console.error('[memory] hits 强制落盘失败', e); }
    return storage.flush();
  },
  _db: () => ensureDb(), // 联调/同步合并用（syncNow(db)），非前端契约
};
