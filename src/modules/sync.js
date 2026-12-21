// M7 sync —— 可选主机同步（客户端契约 + 合并引擎 + 离线队列）
// 契约: docs/backend-modules-contract.md §M7（冻结 v2）
//
// 现状明说（不冒充已通）:
// 主机 super-agent 目前记忆同步端点。已一手核实的真实端点只有
// GET /api/tasks、GET /api/tasks/pending、GET /api/memories/recall、
// GET /api/memories/lifecycle、POST /api/chat/stream（2026-12-21, main d028f337）。
// 本模块的 flushSync/syncNow 打的是POST /api/memories/sync，
// 待主机侧实现；主机返回 404 时队列留存、错误明说「提案端点未实现」，绝不假成功。
// 提案请求: { schema:1, device_id, ops:[{op_id,type:'upsert'|'forget',item?/tombstone,version,at}]}
// 提案响应: { accepted_op_ids:[...], remote:{items,tombstones,edges,lamport}, server_lamport}
// 200 但无 accepted_op_ids 视为协议错误，整队留存（不猜测已送达）。
//
// 依赖注入：storage/secureStore/connection 经
// configureSync({storage, secureStore, fetchImpl, now, random})
// 注入（组装门面注入 M1 storage + M8 secureStore 即获得加密后端；
// 未注入时降级 localStorage，storageBackend 明说
// 'localstorage-plain' 不假装加密；Node/无 localStorage 时为
// 'memory-test' 不持久明说）。
// 出站通道（迁桥波）：注入 fetchImpl 优先；缺省按请求解析原生
// HttpStream 桥（与 llm/providers/connect 同通道，不受主机 CORS
// 头约束，消 settings 测试通≠sync 实际通裂缝），桥不可用
// （Web 环境）诚实回落全局 fetch 且受 CORS 约束，
// syncState.transport 明说当前通道。真主机联调仍未做。
//
// 与 M9 connect 的分工（2026-12-21 补充，连接升为一等功能）:
//   M9 管连接/配对/派单/健康度，M7 只是其记忆增量同步子集：只管增量队列、
//   合并裁决、墓碑。连接状态由 M9 经 configureSync({connection}) 注入，sync 不自维护
//   连接健康度：M9 报 offline/unpaired/connecting 时 flush 留队不发请求；
//   M9 报 auth-failed 时停队且不落自己的 auth_blocked（恢复归 M9，状态转 connected
//   后自动续发）；请求 base/鉴权头优先取 M9（getBase/getAuthHeaders）。
//   注入的 connection 形状为对齐提案（M9 契约未冻结，待协调者裁定后收敛）:
//     { getState()|state, configured?, base?|getBase(), token?|getAuthHeaders(), onAuthFailure?() }
//   契约冲突（待协调者裁定）：冻结契约 M7 原有 sync.cfg/save/clear 自持配置，
//   与「连接状态由 M9 提供」双头管理。当前处理：注入 connection 时 cfg/configured
//   以 M9 为准，save/clear 仅作旧门面兼容（落本地缓存 + warning），前端配对应改走 M9；
//   fetchHostTasks/fetchHostRecall 按旧签名保留，是否迁 M9 派单面待裁定。

import { SaError as BaseSaError, ERR } from './errors.js';
import {
  isSecretLike as securityIsSecretLike,
  ABSOLUTE_RULE_RE, INJECTION_RE, STATE_FRAGMENT_RE,
} from './security.js'; // M8 判据单一真相源（secret+三正则）
import { memoryTextHash, lamportHealth } from './governance.js'; // thash/Lamport 健康口径单源（M4）
export { lamportHealth };
import {
  cyrb53, itemHash, sanitizeVecShape,
  LAMPORT_MAX_SKEW, LAMPORT_ABSOLUTE_MAX, lamportEntryCap,
} from './storage.js'; // cyrb53/Lamport 口径单一来源（M1）
import { readBodyCapped, cancelResponseBody } from './providers.js'; // 逐块读帽单一真相源（R9-1/R10-1）
import {
  resolveOutboundFetch, NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL,
} from './native-http.js'; // M12 默认出站通道（桥优先/Web 回落明说）
export { cyrb53, itemHash, LAMPORT_MAX_SKEW, LAMPORT_ABSOLUTE_MAX };

export { ERR };
export const SaError = BaseSaError;

// 冻结 SaError 无 detail 字段；sync 的错误细分（endpoint-not-implemented/timeout/
// connection-offline 等）靠 detail 区分，故子类补齐，instanceof BaseSaError 仍成立。
export class SyncError extends BaseSaError {
  constructor(code, message, opts = {}) {
    super(code, message, opts);
    this.name = 'SyncError';
    if (opts.detail !== undefined) this.detail = opts.detail;
  }
}

export const SYNC_PROTOCOL = Object.freeze({
  endpoint: 'POST /api/memories/sync',
  status: 'proposed-not-implemented-on-host', // 提案契约，主机尚无此端点
  verifiedHostEndpoints: Object.freeze([
    'GET /api/tasks',
    'GET /api/tasks/pending',
    'GET /api/memories/recall',
    'GET /api/memories/lifecycle',
    'POST /api/chat/stream',
  ]),
  request: '{schema:1, device_id, ops:[{op_id,type,item?/tombstone,version,at}]}',
  response: '{accepted_op_ids:[], remote:{items,tombstones,edges,lamport}, server_lamport}',
});

const CFG_KEY = 'sa_sync_v1'; // 与旧 api.js 同键，兼容既有配置/迁移
const TOKEN_KEY = 'sa_sync_token_v1'; // secureStore 内的 token 键
const QUEUE_KEY = 'sa_sync_queue_v1';
const QUEUE_CAP = 2000; // 与 items 上限同量级；超限显式报错，不静默丢
// 主机响应体帽（R10-1）：旧口径 res.json() 整包无界且 timer 在
// headers 后已清、body 挂死永不 settle。与 connect JSON_CAP 同
// 口径 2MiB 逐块帽，超限明说拒绝（队列留存、不假成功）。
export const SYNC_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
const TEXT_CAP = 2000;
const AUDIT_CAP = 200;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_CAP_MS = 60000;
// Lamport 防毒化口径在 M1 storage 单一定义并在此 re-export：相对窗
// LAMPORT_MAX_SKEW 防单条毒化，LAMPORT_ABSOLUTE_MAX 防贴窗棘轮无限推进。

// ---------- 工具 ----------

// cyrb53/itemHash 单一来源 M1 storage（文件头 import 并 re-export），不再持副本。
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp01 = (v) => Math.min(1, Math.max(0, num(v, 0)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- endpoint 校验（M8 validateEndpoint 注入优先，此为兜底同口径） ----------
// https 放行；http 仅 localhost/局域网/Tailscale CGNAT(100.64/10) 且 warning；公网 http 拒绝。
export function validateSyncEndpoint(url) {
  if (typeof url !== 'string' || !url.trim()) return { ok: false, warnings: ['empty-url'] };
  let u;
  try { u = new URL(url.trim()); } catch { return { ok: false, warnings: ['invalid-url'] }; }
  if (u.username || u.password) return { ok: false, warnings: ['url-credentials-forbidden'] };
  if (u.protocol === 'https:') return { ok: true, warnings: [] };
  if (u.protocol !== 'http:') return { ok: false, warnings: [`unsupported-protocol:${u.protocol}`] };
  const host = u.hostname.toLowerCase();
  const priv = host === 'localhost' || host === '::1' || host.endsWith('.local')
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host); // Tailscale 100.64.0.0/10
  return priv
    ? { ok: true, warnings: ['http-private-network-only'] }
    : { ok: false, warnings: ['http-public-forbidden'] };
}

// ---------- 存储适配 ----------

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      return {
        backend: 'localstorage-plain',
        get: (k) => localStorage.getItem(k),
        set: (k, v) => localStorage.setItem(k, v),
        remove: (k) => localStorage.removeItem(k),
      };
    }
  } catch { /* localStorage 不可用则落 memory，明说 */ }
  const m = new Map();
  return {
    backend: 'memory-test',
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => m.set(k, String(v)),
    remove: (k) => m.delete(k),
  };
}

// ---------- 模块状态 ----------

let deps = null; // {storage, secureStore, fetchImpl, now, random, validateEndpoint, isSecretLike}
let cfgCache = {}; // {base, token, device_id} 同步读缓存（前端签名兼容根基）
let queue = []; // 待发送 op 数组（已持久化镜像）
let attempts = 0;
let nextRetryAt = 0;
let authBlocked = false; // 401 停队标记，持久化，save/clear 才解除
let warnings = [];
let readyPromise = Promise.resolve();
let flushingPromise = null; // 并发 flush 合并为同一轮，防重复发送
// 清痕代际（R3 P0，仅 flush 在途段）：clear(dropQueue) bump，清前发起
// 的 flush 完成一律丢弃——不 persistQueue 写回队列键、不退避记账、
// 不把 remote 交回合并（memory 侧另有代际闸双保险）。
let flushGeneration = 0;
// 水合竞态（评审 P1）：ready 前 enqueue 的 op 先进 preQueue 缓冲，水合
// 读回持久化队列后重放合并（coalesce 口径一致），hydrate 永不覆盖期间
// 入队；flush/save/clear 在 ready 前排队等水合完成再执行。
let hydrated = false;
let preQueue = [];
let hydrateGen = 0;

export const syncState = {
  last_error: null, // SyncError|null，可观测不静默
  last_sync_at: null,
  host_sync_endpoint: SYNC_PROTOCOL.status,
  get auth_blocked() { return authBlocked; },
  get attempts() { return attempts; },
  get next_retry_at() { return nextRetryAt || null; },
  get warnings() { return [...warnings]; },
  get connection_state() { return connectionState(); },
  get connection_owner() { return deps?.connection ? 'm9-connect' : 'sync-standalone'; },
  // 当前出站通道明说（迁桥波）：native-bridge 不受 CORS 约束；
  // web-fetch 为桥不可用回落（受主机 CORS 约束）；injected 为
  // 测试/组装注入；none 为环境无 fetch 实现。
  get transport() { return outbound().transport; },
};

const nowMs = () => (deps?.now ? deps.now() : Date.now());
// 出站通道按请求解析：注入优先；缺省桥优先、Web 回落全局
// fetch；两者皆无时 fetchImpl=null 保既有 no-fetch 明说分类。
function outbound() {
  if (deps?.fetchImpl) return { fetchImpl: deps.fetchImpl, transport: 'injected' };
  const resolved = resolveOutboundFetch();
  // 'none'（桥与 fetch 皆无，native-http 单源判定）：fetchImpl
  // 置 null 保既有 no-fetch 明说分类，不拿 rejected 冒充通道。
  if (resolved.transport === 'none') {
    return { fetchImpl: null, transport: 'none' };
  }
  return resolved;
}
const fetchImpl = () => outbound().fetchImpl;

// ---------- M9 connection 适配（连接状态归 M9，sync 只消费） ----------
function connectionState() {
  const c = deps?.connection;
  if (!c) return 'standalone';
  try {
    const st = typeof c.getState === 'function' ? c.getState() : c.state;
    return typeof st === 'string' && st ? st : 'unknown';
  } catch { return 'unknown'; }
}
function connectionBase() {
  const c = deps?.connection;
  if (!c) return null;
  try {
    const b = typeof c.getBase === 'function' ? c.getBase() : c.base;
    return typeof b === 'string' && b ? b.replace(/\/$/, '') : null;
  } catch { return null; }
}
function connectionConfigured() {
  const c = deps?.connection;
  if (!c) return null;
  if (typeof c.configured === 'boolean') return c.configured;
  return !!connectionBase();
}
// M9 状态门：离线/未配对/连接中留队不发请求；auth-failed 停队但恢复归 M9。
// 未知状态词不拦截（M9 词表未冻结，不因词表差异误停同步），仅记录可观测。
function connectionGateError() {
  // 私密模式闸（与 M6/M9 同一真相源 llm_cfg.privateMode，经 M9 connection.privateMode
  // 或 configureSync({isPrivateMode}) 注入）：开启时队列留存、不发任何同步请求。
  let priv = false;
  try {
    priv = typeof deps?.isPrivateMode === 'function' ? !!deps.isPrivateMode()
      : deps?.connection?.privateMode === true;
  } catch (e) {
    // 私密闸读失败 fail-closed（评审 E4）：拒绝出站并明说，绝不默认放行
    return new SyncError(ERR.GOV_REJECTED,
      `私密模式状态读取失败，同步已暂停防误出站（队列留存）：${e?.message || e}`,
      { detail: 'private-mode-unknown' });
  }
  if (priv) {
    return new SyncError(ERR.GOV_REJECTED,
      '私密模式已开启：同步已暂停，队列留存未发出；关掉私密模式后自动续发',
      { detail: 'private-mode-paused' });
  }
  if (!deps?.connection) return null;
  const st = connectionState();
  if (st === 'auth-failed' || st === 'auth_failed') {
    return new SyncError(ERR.SYNC_AUTH, '主机连接鉴权失败（M9 状态），同步停队待重新配对', { detail: 'connection-auth-failed' });
  }
  if (['offline', 'disconnected', 'unpaired', 'connecting', 'pairing'].includes(st)) {
    return new SyncError(ERR.SYNC_OFFLINE, `主机连接未就绪（M9 状态：${st}），队列留存`, { retryable: true, detail: `connection-${st}` });
  }
  return null;
}
async function authHeaders() {
  const c = deps?.connection;
  if (c && typeof c.getAuthHeaders === 'function') {
    const h = await c.getAuthHeaders();
    if (h && typeof h === 'object') return h;
  }
  const token = (c && typeof c.token === 'string' && c.token) ? c.token : cfgCache.token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function parseJsonSafe(s) {
  if (typeof s !== 'string' || !s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

// 队列走 secureStore（op 含记忆明文）优先，否则 storage；后端名诚实暴露。
function queueStore() { return deps.secureStore || deps.storage; }

function persistQueue() {
  const payload = JSON.stringify({
    schema: 1, ops: queue, attempts, next_retry_at: nextRetryAt, auth_blocked: authBlocked,
  });
  const r = queueStore().set(QUEUE_KEY, payload);
  if (r && typeof r.catch === 'function') {
    r.catch((e) => { syncState.last_error = new SyncError(ERR.SYNC_OFFLINE, '同步队列落盘失败', { cause: e, detail: 'queue-persist-failed' }); });
  }
}

async function hydrate(gen, d) {
  // 二次 configure 竞态收口（R3 P2）：水合全程用本地累积 + 代际守卫，
  // 被新一轮 configure 取代的旧水合在每个 await 后自检、绝不回写
  // 全局 queue/cfgCache/warnings 覆盖新状态；缓冲 op 由新轮重放。
  const stale = () => gen !== hydrateGen;
  const nextWarnings = [];
  const nextCfg = {};
  let nextQueue = []; let nextAttempts = 0; let nextRetry = 0; let nextAuthBlocked = false;
  const rawCfg = parseJsonSafe(await d.storage.get(CFG_KEY)) || {};
  if (stale()) return false;
  if (typeof rawCfg.base === 'string') nextCfg.base = rawCfg.base;
  if (typeof rawCfg.device_id === 'string') nextCfg.device_id = rawCfg.device_id;

  if (d.secureStore) {
    let token = await d.secureStore.get(TOKEN_KEY);
    if (stale()) return false;
    if (!token && typeof rawCfg.token === 'string' && rawCfg.token) {
      // 旧版 token 明文在 localStorage：迁入安全区后抹除明文副本
      token = rawCfg.token;
      await d.secureStore.set(TOKEN_KEY, token);
      if (stale()) return false;
      const { token: _drop, ...rest } = rawCfg;
      await d.storage.set(CFG_KEY, JSON.stringify(rest));
      if (stale()) return false;
      nextWarnings.push('legacy-token-migrated-to-secure-store');
    }
    if (token) nextCfg.token = token;
  } else if (typeof rawCfg.token === 'string' && rawCfg.token) {
    nextCfg.token = rawCfg.token;
    nextWarnings.push('token-plain-localstorage-no-secure-store');
  }
  if (nextCfg.base) {
    const v = (d.validateEndpoint || validateSyncEndpoint)(nextCfg.base);
    nextWarnings.push(...v.warnings);
  }

  const rawQ = parseJsonSafe(await (d.secureStore || d.storage).get(QUEUE_KEY));
  if (stale()) return false;
  let queueCorrupt = false;
  if (rawQ && Array.isArray(rawQ.ops)) {
    nextQueue = rawQ.ops.filter((o) => isObj(o) && typeof o.op_id === 'string');
    nextAttempts = Math.max(0, Math.floor(num(rawQ.attempts)));
    nextRetry = Math.max(0, num(rawQ.next_retry_at));
    nextAuthBlocked = rawQ.auth_blocked === true;
  } else if (rawQ !== null) {
    queueCorrupt = true;
  }
  if (stale()) return false;
  warnings = nextWarnings;
  cfgCache = nextCfg;
  queue = nextQueue; attempts = nextAttempts; nextRetryAt = nextRetry; authBlocked = nextAuthBlocked;
  if (queueCorrupt) {
    syncState.last_error = new SyncError(ERR.SYNC_CONFLICT, '同步队列数据损坏，已按空队列启动（原数据未覆盖，待人工检查）', { detail: 'queue-corrupt' });
  }
  return true;
}

// 等当前轮水合完成（含二次 configure 后换轮）：save/clear/flush 共用，
// 防旧 ready resolve 后、旧水合覆盖新状态的窗口里执行写操作。
async function waitHydrated() {
  while (!hydrated) await readyPromise;
}

/**
* 注入依赖并重新水合。协调者组装门面时调用一次：
* configureSync({ storage: M1.storage, secureStore: M8.secureStore, connection: M9.connect })
* 返回 ready Promise；sync.cfg/queueLength 在水合前以空缓存为准（同 M6 口径）。
*/
export function configureSync(injected = {}) {
  deps = {
    storage: injected.storage || defaultStorage(),
    secureStore: injected.secureStore || null,
    fetchImpl: injected.fetchImpl || null,
    now: injected.now || null,
    random: injected.random || Math.random,
    validateEndpoint: injected.validateEndpoint || null,
    isSecretLike: injected.isSecretLike || null,
    connection: injected.connection || null, // M9 connect 注入；null = 独立降级
    isPrivateMode: injected.isPrivateMode || null, // 私密闸注入（缺省经 connection.privateMode）
  };
  const gen = ++hydrateGen;
  hydrated = false;
  readyPromise = (async () => {
    try {
      await hydrate(gen, deps);
    } catch (e) {
      syncState.last_error = e instanceof BaseSaError ? e
        : new SyncError(ERR.SYNC_OFFLINE, '同步配置水合失败', { cause: e, detail: 'hydrate-failed' });
    }
    if (gen !== hydrateGen) return; // 已被新一轮 configure 取代，缓冲由新轮重放
    const buffered = preQueue;
    preQueue = [];
    hydrated = true;
    if (buffered.length) {
      let q = queue;
      for (const entry of buffered) {
        try { q = applyEntry(q, entry).next; } catch (e) {
          syncState.last_error = e; // 队列满等显式记账，不静默丢
        }
      }
      if (q !== queue) {
        try { commitQueue(q); } catch (e) {
          queue = q; // 落盘失败保留内存队列，错误已明说（commitQueue 抛错）
          syncState.last_error = e;
        }
      }
    }
  })();
  return readyPromise;
}
configureSync(); // 默认后端立即水合（localStorage 同步读，缓存即刻可用）

// ---------- sync 门面对象 ----------

export const sync = {
  get cfg() {
    // 注入 M9 时 base 以 M9 为准；token 不回显 M9 的（配对面归 M9），仅旧门面兼容
    const base = connectionBase();
    return base ? { ...cfgCache, base } : { ...cfgCache };
  },
  get configured() {
    const cc = connectionConfigured();
    return cc !== null ? cc : !!cfgCache.base;
  },
  get connectionState() { return connectionState(); },
  get storageBackend() {
    return deps.secureStore ? (deps.secureStore.backend || 'secure-store') : deps.storage.backend;
  },
  get ready() { return readyPromise; },
  get queueLength() { return queue.length + preQueue.length; },
  // 同步状态可查（v1.1）：待同步数/上次同步/端点就绪态，UI 只读呈现
  get state() { return syncState; },

  // 同步更新缓存（前端不 await 也能立刻读到），异步落盘；返回 Promise 供需要确认者 await。
  save(cfg = {}) {
    if (!hydrated) return waitHydrated().then(() => sync.save(cfg)); // 水合后执行，防 hydrate 覆盖
    if (deps.connection) warnings = ['connection-owned-by-m9-save-is-compat-only'];
    const base = typeof cfg.base === 'string' ? cfg.base.trim().replace(/\/$/, '') : '';
    if (base) {
      const v = (deps.validateEndpoint || validateSyncEndpoint)(base);
      if (!v.ok) {
        const err = new SyncError(ERR.SEC_INSECURE_URL, `主机地址不安全或无效：${v.warnings.join(', ')}`, { detail: v.warnings });
        syncState.last_error = err;
        throw err; // 显式拒绝，不静默存下公网 http / 带凭据 URL
      }
      warnings = [...warnings.filter((w) => w.startsWith('connection-owned')), ...v.warnings];
    } else {
      warnings = warnings.filter((w) => w.startsWith('connection-owned'));
    }
    cfgCache = {};
    if (base) cfgCache.base = base;
    if (typeof cfg.token === 'string' && cfg.token) cfgCache.token = cfg.token;
    if (typeof cfg.device_id === 'string' && cfg.device_id) cfgCache.device_id = cfg.device_id;
    // 新配置 = 解除 401 停队与退避（用户已换 token/地址才有重试意义）
    authBlocked = false; attempts = 0; nextRetryAt = 0;
    syncState.last_error = null;

    const p = (async () => {
      if (deps.secureStore) {
        const { token, ...rest } = cfgCache;
        await deps.storage.set(CFG_KEY, JSON.stringify(rest)); // 明文区永不落 token
        if (token) await deps.secureStore.set(TOKEN_KEY, token);
        else await deps.secureStore.remove(TOKEN_KEY);
      } else {
        if (cfgCache.token) warnings = [...warnings, 'token-plain-localstorage-no-secure-store'];
        await deps.storage.set(CFG_KEY, JSON.stringify(cfgCache));
      }
      persistQueue(); // 同步 auth_blocked=false
    })();
    p.catch((e) => { syncState.last_error = new SyncError(ERR.SYNC_OFFLINE, '同步配置落盘失败', { cause: e, detail: 'cfg-persist-failed' }); });
    return p;
  },

  // 清配置不丢队列（已排队 op 是用户数据）；dropQueue 须显式传。
  clear({ dropQueue = false } = {}) {
    if (!hydrated) return waitHydrated().then(() => sync.clear({ dropQueue }));
    flushGeneration += 1; // 在途 flush 作废（R3 P0）
    cfgCache = {};
    authBlocked = false; attempts = 0; nextRetryAt = 0;
    if (dropQueue) queue = [];
    const p = (async () => {
      await deps.storage.remove(CFG_KEY);
      if (deps.secureStore) await deps.secureStore.remove(TOKEN_KEY);
      persistQueue();
    })();
    p.catch((e) => { syncState.last_error = new SyncError(ERR.SYNC_OFFLINE, '同步配置清除落盘失败', { cause: e, detail: 'cfg-clear-failed' }); });
    return p;
  },
};

// ---------- HTTP 层：超时 + 错误分类（token 永不进错误信息/日志） ----------

export function classifySyncHttpError(status, headers) {
  let retryAfterMs;
  const ra = headers?.get ? headers.get('retry-after') : headers?.['retry-after'];
  if (ra != null) {
    const secs = Number(ra);
    if (Number.isFinite(secs)) retryAfterMs = Math.max(0, secs * 1000);
  }
  if (status === 401 || status === 403) {
    return new SyncError(ERR.SYNC_AUTH, `主机鉴权失败（${status}），已停队；请检查 token 后重新保存配置`, { detail: `http-${status}` });
  }
  if (status === 404) {
    return new SyncError(ERR.SYNC_SERVER, '主机无此端点（404）：记忆同步为提案契约，待主机实现，未假装已通', { detail: 'endpoint-not-implemented' });
  }
  if (status === 429) {
    return new SyncError(ERR.SYNC_SERVER, '主机限流（429）', { retryable: true, detail: 'http-429', retryAfterMs });
  }
  if (status >= 500) {
    return new SyncError(ERR.SYNC_SERVER, `主机错误（${status}）`, { retryable: true, detail: `http-${status}`, retryAfterMs });
  }
  return new SyncError(ERR.SYNC_SERVER, `主机返回 ${status}`, { detail: `http-${status}` });
}

async function hostRequest(path, { method = 'GET', body, timeoutMs = 10000, signal } = {}) {
  const gate = connectionGateError();
  if (gate) throw gate;
  if (!sync.configured) {
    throw new SyncError(ERR.SYNC_NOT_CONFIGURED, '未配置主机同步（可选增强，App 独立运行不受影响）');
  }
  // 自有 authBlocked 仅独立模式生效；M9 在场时鉴权恢复归 M9，不双重停队
  if (authBlocked && !deps.connection) {
    throw new SyncError(ERR.SYNC_AUTH, '同步已因鉴权失败停队；请检查 token 后重新保存配置', { detail: 'auth-blocked' });
  }
  const f = fetchImpl();
  if (!f) throw new SyncError(ERR.SYNC_OFFLINE, '当前环境无 fetch 实现', { detail: 'no-fetch' });
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(new Error('timeout')); }, timeoutMs);
  const onAbort = () => ctl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) ctl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  // timer/取消罩 headers+body 全程（R10-1）：旧口径 fetch 返回后
  // finally 清 timer，res.json() 整包无界且 body 挂死永不 settle。
  // 共享 abort 竞速保证 fetchImpl/body 不理 signal 时也 settle。
  const abortPromise = new Promise((_, reject) => {
    const fail = () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    };
    if (ctl.signal.aborted) { fail(); return; }
    ctl.signal.addEventListener('abort', fail, { once: true });
  });
  abortPromise.catch(() => {}); // 无 race 消费时不 unhandled
  const raceAbort = (p) => Promise.race([p, abortPromise]);
  const classifyAbort = (e) => {
    if (signal?.aborted) {
      return new SyncError(ERR.SYNC_OFFLINE, '请求已取消', { cause: e, detail: 'aborted' });
    }
    if (timedOut || ctl.signal.aborted) {
      return new SyncError(ERR.SYNC_OFFLINE, `连接主机超时（${timeoutMs}ms）`,
        { retryable: true, cause: e, detail: 'timeout' });
    }
    return null;
  };
  try {
    let res;
    try {
      const auth = await raceAbort(authHeaders());
      res = await raceAbort(f(`${connectionBase() || cfgCache.base}${path}`, {
        method,
        headers: {
          ...auth,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: ctl.signal,
        // redirect:'error' 全出站收口（R5 P1 E2）：flush 是带记忆
        // 明文 body 的 POST，307/308 会原样转发第三方；recall/tasks
        // GET 同口径。主机自选、重定向目标不是，拒绝不跟随。经
        // 原生桥时 redirect/credentials 字段被桥忽略、原生不跟随
        // 重定向、3xx 原样回 JS 按 http-3xx 分类，与
        // redirect:'error' 等义；Web 回落 fetch 时本字段生效。
        redirect: 'error',
        credentials: 'omit', referrerPolicy: 'no-referrer',
      }));
    } catch (e) {
      const abortErr = classifyAbort(e);
      if (abortErr) throw abortErr;
      // 桥队列超限（headers 前灌入断流）：与 fetch 路逐块帽
      // oversize 同分类，不误报 network 离线。
      if (e?.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL) {
        throw new SyncError(ERR.SYNC_SERVER, '主机响应过大，已拒绝解析（队列留存）',
          { retryable: true, cause: e, detail: 'oversize' });
      }
      throw new SyncError(ERR.SYNC_OFFLINE, '连接主机失败（离线或主机不可达）',
        { retryable: true, cause: e, detail: 'network' });
    }
    if (!res.ok) {
      cancelResponseBody(res); // 错误体不读，主动断流不悬连接（R10-1）
      const err = classifySyncHttpError(res.status, res.headers);
      if (err.code === ERR.SYNC_AUTH) {
        if (deps.connection) {
          // 鉴权状态归 M9：上报回调（若提供），不落自有停队标记
          try { deps.connection.onAuthFailure?.(); } catch { /* M9 回调异常不掩盖原始错误 */ }
        } else {
          authBlocked = true; persistQueue();
        }
      }
      throw err;
    }
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > SYNC_RESPONSE_MAX_BYTES) {
      cancelResponseBody(res);
      throw new SyncError(ERR.SYNC_SERVER, '主机响应过大，已拒绝解析（队列留存）',
        { retryable: true, detail: 'oversize' });
    }
    let text;
    try {
      const r = await readBodyCapped(res, SYNC_RESPONSE_MAX_BYTES, { race: raceAbort });
      if (r.truncated) {
        throw new SyncError(ERR.SYNC_SERVER, '主机响应过大，已拒绝解析（队列留存）',
          { retryable: true, detail: 'oversize' });
      }
      if (r.source === 'none' && typeof res.json === 'function') {
        // 无流式 body 的 fake/旧环境兜底：json() 已全量生成不可
        // 控，明说不冒充有界；序列化超帽仍拒绝，race 保 settle。
        const payload = await raceAbort(res.json());
        if (new TextEncoder().encode(JSON.stringify(payload) ?? '').byteLength
          > SYNC_RESPONSE_MAX_BYTES) {
          throw new SyncError(ERR.SYNC_SERVER, '主机响应过大，已拒绝解析（队列留存）',
            { retryable: true, detail: 'oversize' });
        }
        return payload;
      }
      text = r.text;
    } catch (e) {
      if (e instanceof SyncError) throw e; // oversize 明说
      const abortErr = classifyAbort(e);
      if (abortErr) throw abortErr;
      // 桥队列超限先于逐块帽断流：映射回 oversize 同口径，
      // 不误报 bad-response。
      if (e?.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL) {
        throw new SyncError(ERR.SYNC_SERVER, '主机响应过大，已拒绝解析（队列留存）',
          { retryable: true, cause: e, detail: 'oversize' });
      }
      throw new SyncError(ERR.SYNC_SERVER, '主机响应读取失败', { cause: e, detail: 'bad-response' });
    }
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new SyncError(ERR.SYNC_SERVER, '主机响应不是合法 JSON', { cause: e, detail: 'bad-response' });
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// 签名兼容旧 api.js；新增可选 opts（超时/取消），旧调用零破坏。
export async function fetchHostTasks(opts = {}) {
  return hostRequest('/api/tasks', opts);
}
export async function fetchHostRecall(q, opts = {}) {
  return hostRequest(`/api/memories/recall?q=${encodeURIComponent(String(q ?? ''))}&limit=10`, opts);
}

// ---------- 离线队列 ----------

function sanitizeTombstone(t) {
  if (!isObj(t) || typeof t.id !== 'string' || !t.id || t.id.length > 128) return null;
  const version = Math.floor(num(t.version, -1));
  if (version < 0) return null;
  // 墓碑禁止存明文 text（旧版病灶）：只留 id+hash+thash+version+origin+at。
  // thash=纯文本 hash（M4 governance forget 同形）：集成裁决保留它跨设备传播，
  // 否则被忘内容换新 id 再蒸馏回来时本机墓碑文本防线（admit tombstoned-text）失效。
  const tomb = {
    id: t.id,
    hash: typeof t.hash === 'string' ? t.hash.slice(0, 64) : '',
    at: Math.max(0, num(t.at, nowMs())),
    version,
    origin: typeof t.origin === 'string' && t.origin ? t.origin.slice(0, 64) : 'remote',
  };
  if (typeof t.thash === 'string' && /^[0-9a-f]{8,64}$/.test(t.thash)) tomb.thash = t.thash;
  return tomb;
}

const KINDS = new Set(['fact', 'preference', 'relation', 'state', 'rule']);
const STATUSES = new Set(['candidate', 'active', 'superseded', 'expired']);
const KNOWN_FLAGS = new Set(['secret-like', 'absolute-rule', 'state-fragment', 'truncated', 'harmful-suspect']);
const SOURCE_MAP = { '手动': 'manual', '聊天': 'chat-rule', '自动抽取': 'llm-extract', '撤销恢复': 'undo-restore', 'sync-remote-dream': 'dream' };
// 信任标定（与 M4 表同口径，跨设备不许放大）：source → {cap, forceCandidate}
// 状态保真口径（评审 P0-3，明说）：manual/chat-rule 远端 active 保留
// （跨设备保真靠 source 本身），但 verified 永不随入境——自报 verified
// 不作数，本机面板确认才 verified。undo-restore 是本机用户意志枚举，
// 远端自报一律不可信：强制 candidate + conf≤0.6 + 不删墓碑（merge 特判）。
const TRUST = {
  manual: { cap: 0.95, forceCandidate: false },
  'undo-restore': { cap: 0.60, forceCandidate: true },
  'chat-rule': { cap: 0.85, forceCandidate: false },
  import: { cap: 0.70, forceCandidate: true },
  'llm-extract': { cap: 0.60, forceCandidate: true },
  dream: { cap: 0.60, forceCandidate: true },
  sync: { cap: 0.60, forceCandidate: true },
  test: { cap: 0.50, forceCandidate: true },
};
// ABSOLUTE/INJECTION/STATE 三正则单源在 M8 security（文件头 import），不再持镜像（R3 P1）。

function isSecretLike(text) {
  if (securityIsSecretLike(text)) return true; // M8 单一真相源
  if (deps?.isSecretLike) {
    try { return !!deps.isSecretLike(text); } catch (e) {
      syncState.last_error = new SyncError(ERR.GOV_REJECTED,
        `注入的 secret 判据异常，入境条目按 secret-like 降级：${e?.message || e}`,
        { detail: 'secret-check-failed' });
      return true; // fail-closed：判据坏了宁可降级不放行
    }
  }
  return false;
}

function evidenceSourcesLocal(raw, source) {
  const list = Array.isArray(raw.evidence_sources)
    ? [...new Set(raw.evidence_sources.filter((x) => typeof x === 'string' && TRUST[x]))] : [];
  return list.length ? list : [source];
}
const dayStr = (ts) => {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const LEDGER_VIAS = new Set(['admit', 'approve', 'correct', 'merge', 'import', 'sync', 'migrate', 'legacy']);
// 本机出站保真记账：只保留形态合法的 ledger 条目；无 ledger 的存量条目
// 按自身来源种子 legacy（接收端入境仍会重种子 via=sync，不构成背书）。
function evidenceLedgerLocal(raw, source, now, text) {
  const out = [];
  const seen = new Set();
  const th = memoryTextHash(text);
  if (Array.isArray(raw.evidence_ledger)) {
    for (const e of raw.evidence_ledger) {
      if (!e || typeof e !== 'object' || !TRUST[e.source] && e.source !== 'unknown') continue;
      if (!LEDGER_VIAS.has(e.via) || !/^\d{4}-\d{2}-\d{2}$/.test(e.day || '')) continue;
      // 背书绑文本（R3 P0）：thash 与当前文本不符的记账不出站；
      // 无 thash 的旧记账绑定当前文本出站（接收端入境仍重种子）。
      if (typeof e.thash === 'string' && e.thash !== th) continue;
      const key = `${e.source}|${e.via}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ source: e.source, day: e.day, via: e.via, thash: th });
      if (out.length >= 16) break;
    }
  }
  if (!out.length) out.push({ source, day: dayStr(now), via: 'legacy', thash: th });
  return out;
}

/**
* 净化一条远端 item（远端输入一律不可信）：字段白名单、类型/长度钳制、
* 信任标定（dream/llm/import/sync/unknown 一律 candidate+conf≤cap+
* verified=false+evidence≤1，无转正形状豁免——verified/evidence 是远端
* 自报字段，形状合规≠来源可信，评审 P0-3/E1）、flags 入境重算、
* hash 本地重算不信远端、vec 形态不合规直接丢弃（门面懒重嵌）。
* 跨设备保真只靠 source 本身：manual/chat-rule 可保留 active，但
* verified 永不随入境；undo-restore 远端自报一律 candidate。
* 本函数无「免钳制开关」：本机入队保真走不导出的 sanitizeLocalItem，
* 外部调用方传任何 opts 都按远端口径钳制（评审脚枪拆除）。
* 不合法（无 id/text/version）返回 null，由调用方计 skipped。
*/
export function sanitizeRemoteItem(raw, now = nowMs()) {
  return sanitizeItem(raw, now, false);
}
// 本机入队专用（不导出）：自有 db 已治理数据出站保真，接收端入境再钳制。
function sanitizeLocalItem(raw, now = nowMs()) {
  return sanitizeItem(raw, now, true);
}
function sanitizeItem(raw, now, local) {
  if (!isObj(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 128) return null;
  if (raw.id.includes('#sync-conflict-')) return null; // 影子 id 为本地保留命名空间，远端不许伪造
  if (typeof raw.text !== 'string' || !raw.text.trim()) return null;
  const version = Math.floor(num(raw.version, -1));
  if (version < 0) return null;

  // 本机出站保留治理 flags；远端 flags 自报不采信，下方按文本重算
  const flags = new Set(local && Array.isArray(raw.flags)
    ? raw.flags.filter((f) => KNOWN_FLAGS.has(f)) : []);
  let text = raw.text.trim();
  if (text.length > TEXT_CAP) { text = text.slice(0, TEXT_CAP); flags.add('truncated'); }

  const sourceRaw = typeof raw.source === 'string' ? (SOURCE_MAP[raw.source] || raw.source) : 'unknown';
  const trust = TRUST[sourceRaw] || { cap: 0.50, forceCandidate: true };
  const source = TRUST[sourceRaw] ? sourceRaw : 'sync';

  let status = STATUSES.has(raw.status) ? raw.status : 'candidate';
  // 无转正形状豁免：forceCandidate 来源远端 active 一律打回 candidate，
  // verified 只认 manual 本身；conf 钳来源 cap（dream/llm ≤0.6）。
  let confidence = Math.min(clamp01(raw.confidence), local ? 0.95 : trust.cap);
  let verified = local && raw.verified === true; // verified 不随入境，本机确认才 verified
  if (!local && trust.forceCandidate && status === 'active') status = 'candidate';
  if (status === 'candidate') verified = false;

  if (!local) {
    // flags 入境重算：secret/harmful/state 强制 candidate，absolute 钳 conf；
    // verified 自报不豁免任何一项（E1 的 absolute 豁免一并删除）。
    if (isSecretLike(text)) flags.add('secret-like');
    if (ABSOLUTE_RULE_RE.test(text) && trust.forceCandidate) flags.add('absolute-rule');
    if (INJECTION_RE.test(text)) flags.add('harmful-suspect');
    if (STATE_FRAGMENT_RE.test(text)) flags.add('state-fragment');
    if (flags.has('secret-like') || flags.has('harmful-suspect') || flags.has('state-fragment')) {
      if (status === 'active') status = 'candidate';
      verified = false;
    }
    if (flags.has('secret-like') || flags.has('absolute-rule') || flags.has('harmful-suspect')) {
      confidence = Math.min(confidence, 0.5);
    }
    if (flags.has('state-fragment')) confidence = Math.min(confidence, 0.6);
    if (status === 'candidate') verified = false;
  }

  // valid_until 入境钳制（R3 P1，与 admit/govern 同口径）：
  // - 缺失/null = 无过期；state-fragment 钳 created+7d（自报远未来不洗长寿）；
  // - 非法值（0/负/字符串/NaN）按已过期入境（valid_until=0 标记+expired），
  //   不洗成 null 永生；已过期入境即 expired，不靠 govern 窗口期修复。
  const createdTs = local
    ? Math.max(0, num(raw.created, now))
    : Math.min(now, Math.max(0, num(raw.created, now))); // 远端 created 不许未来日期 evade TTL
  let validUntil;
  if (raw.valid_until == null) validUntil = null;
  else if (typeof raw.valid_until === 'number' && Number.isFinite(raw.valid_until) && raw.valid_until > 0) {
    validUntil = raw.valid_until;
  } else validUntil = 0; // 非法 vu = 已过期标记
  if (flags.has('state-fragment')) {
    const capUntil = createdTs + 7 * 86400e3;
    validUntil = validUntil === null ? capUntil : Math.min(validUntil, capUntil);
  }
  if (validUntil !== null && validUntil <= now && (status === 'active' || status === 'candidate')) {
    status = 'expired';
  }

  // vec dim/d 一致性校验（M1 单一口径）：旧版数组 vec / 形态不合规 → null，
  // 不混存，靠门面懒重嵌；超长 d 存储 DoS 在此挡掉。
  const vec = sanitizeVecShape(raw.vec);

  return {
    id: raw.id,
    text,
    kind: KINDS.has(raw.kind) ? raw.kind : 'fact',
    source,
    status,
    confidence,
    verified,
    cluster: typeof raw.cluster === 'string' && raw.cluster ? raw.cluster.slice(0, 128) : null,
    created: createdTs,
    updated: Math.max(0, num(raw.updated, now)),
    valid_from: Math.max(0, num(raw.valid_from, num(raw.created, now))),
    valid_until: validUntil,
    supersedes: typeof raw.supersedes === 'string' ? raw.supersedes.slice(0, 128) : null,
    superseded_by: typeof raw.superseded_by === 'string' ? raw.superseded_by.slice(0, 128) : null,
    conflict_with: Array.isArray(raw.conflict_with)
      ? [...new Set(raw.conflict_with.filter((x) => typeof x === 'string' && x !== raw.id))].slice(0, 20) : [],
    // 佐证入境钳制：远端 evidence=1、佐证日≤1、记账只种子自身来源
    // via=sync（trusted 自报不构成背书，转正资格只能在本机重新积累）；
    // 本机出站保真原记账清单。
    evidence: local ? evidenceSourcesLocal(raw, source).length : 1,
    evidence_sources: local ? evidenceSourcesLocal(raw, source) : [source],
    evidence_days: local
      ? (Array.isArray(raw.evidence_days)
        ? [...new Set(raw.evidence_days.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(0, 366) : [])
      : (Array.isArray(raw.evidence_days)
        ? [...new Set(raw.evidence_days.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(-1) : []),
    evidence_ledger: local
      ? evidenceLedgerLocal(raw, source, now, text)
      : [{ source, day: dayStr(now), via: 'sync', thash: memoryTextHash(text) }],
    hits: Math.max(0, Math.floor(num(raw.hits))),
    last_recalled: raw.last_recalled == null ? null : Math.max(0, num(raw.last_recalled)) || null,
    vec,
    flags: [...flags],
    history: Array.isArray(raw.history)
      ? raw.history.filter(isObj).slice(-5).map((h) => ({
        text: String(h.text ?? '').slice(0, TEXT_CAP),
        at: Math.max(0, num(h.at, now)),
        by: String(h.by ?? '').slice(0, 64),
      })) : [],
    version,
    origin: typeof raw.origin === 'string' && raw.origin ? raw.origin.slice(0, 64) : 'remote',
    hash: itemHash(text, raw.id),
  };
}

/**
* 入队一个 op。同 id 合并（coalesce）：高 version 胜；同 version forget 胜 upsert；
* 低 version 直接丢弃（已被更高版本覆盖）。队列满显式抛错，绝不静默丢用户数据。
* 返回 {queued, op_id, coalesced}（契约 void 的超集）。
*/
function buildEntry(op) {
  if (!isObj(op) || (op.type !== 'upsert' && op.type !== 'forget')) {
    throw new SyncError(ERR.SYNC_CONFLICT, 'enqueueOp: type 必须是 upsert|forget', { detail: 'invalid-op' });
  }
  const at = Math.max(0, num(op.at, nowMs()));
  let entry;
  if (op.type === 'upsert') {
    // 本地 item 同样过净化白名单（防把 vec 数组/超长文本塞进队列文件）；
    // 本机治理结论（active/verified/佐证清单）出站保真，接收端入境再钳制。
    const item = sanitizeLocalItem(op.item, at); // 本机已治理数据出站保真（内部函数，不导出）
    if (!item) throw new SyncError(ERR.SYNC_CONFLICT, 'enqueueOp: upsert item 不合法（缺 id/text/version）', { detail: 'invalid-op' });
    const version = op.version == null ? item.version : Math.floor(num(op.version, -1));
    if (version < 0) throw new SyncError(ERR.SYNC_CONFLICT, 'enqueueOp: version 不合法', { detail: 'invalid-op' });
    item.version = version;
    entry = { op_id: '', type: 'upsert', item, version, at };
  } else {
    const tombstone = sanitizeTombstone(op.tombstone);
    if (!tombstone) throw new SyncError(ERR.SYNC_CONFLICT, 'enqueueOp: forget tombstone 不合法（缺 id/version）', { detail: 'invalid-op' });
    const version = op.version == null ? tombstone.version : Math.floor(num(op.version, -1));
    if (version < 0) throw new SyncError(ERR.SYNC_CONFLICT, 'enqueueOp: version 不合法', { detail: 'invalid-op' });
    tombstone.version = version;
    entry = { op_id: '', type: 'forget', tombstone, version, at };
  }
  const id = entry.type === 'upsert' ? entry.item.id : entry.tombstone.id;
  const origin = entry.type === 'upsert' ? entry.item.origin : entry.tombstone.origin;
  entry.op_id = typeof op.op_id === 'string' && op.op_id
    ? op.op_id.slice(0, 160) : `${origin}:${id}:${entry.version}:${entry.type}`;
  return entry;
}

const entryId = (o) => (o.type === 'upsert' ? o.item?.id : o.tombstone?.id);

// 纯逻辑：把 entry 合并进队列副本，返回 {next, result}；满队列抛错不静默丢。
function applyEntry(q, entry) {
  const id = entryId(entry);
  const idx = q.findIndex((o) => entryId(o) === id);
  if (idx >= 0) {
    const old = q[idx];
    const wins = entry.version > old.version
      || (entry.version === old.version && entry.type === 'forget' && old.type === 'upsert');
    if (!wins) return { next: q, result: { queued: false, op_id: old.op_id, coalesced: true } };
    const next = [...q];
    next[idx] = entry;
    return { next, result: { queued: true, op_id: entry.op_id, coalesced: true } };
  }
  if (q.length >= QUEUE_CAP) {
    throw new SyncError(ERR.SYNC_CONFLICT, `同步队列已满（${QUEUE_CAP}），拒绝入队而非静默丢弃；请先联网 flush 或检查主机配置`, { detail: 'queue-full' });
  }
  return { next: [...q, entry], result: { queued: true, op_id: entry.op_id, coalesced: false } };
}

export function enqueueOp(op) {
  const entry = buildEntry(op); // 校验先行，非法 op 水合前也显式抛错
  if (!hydrated) {
    const { next, result } = applyEntry(preQueue, entry);
    preQueue = next;
    return { ...result, buffered: true }; // 水合完成后重放进持久化队列
  }
  const { next, result } = applyEntry(queue, entry);
  if (next !== queue) commitQueue(next);
  return result;
}

/**
 * 批量入队：整批先校验、单次落盘（逐条 enqueueOp 每条全量序列化队列，n 条 O(n²)；
 * 首次全量同步/批量导入必须走这里）。任一 op 不合法整批拒绝、队列不动。
 * 返回 {queued, coalesced, queueLength}。
 */
export function enqueueOps(ops) {
  if (!Array.isArray(ops)) {
    throw new SyncError(ERR.SYNC_CONFLICT, 'enqueueOps: 参数必须是数组', { detail: 'invalid-op' });
  }
  const entries = ops.map(buildEntry); // 整批校验先行，原子性
  if (!hydrated) {
    let q = preQueue;
    let queued = 0, coalesced = 0;
    for (const entry of entries) {
      const r = applyEntry(q, entry);
      q = r.next;
      if (r.result.queued) queued += 1;
      if (r.result.coalesced) coalesced += 1;
    }
    preQueue = q;
    return { queued, coalesced, queueLength: queue.length + preQueue.length, buffered: true };
  }
  let q = queue;
  let queued = 0, coalesced = 0;
  for (const entry of entries) {
    const r = applyEntry(q, entry);
    q = r.next;
    if (r.result.queued) queued += 1;
    if (r.result.coalesced) coalesced += 1;
  }
  if (q !== queue) commitQueue(q);
  return { queued, coalesced, queueLength: queue.length };
}

// 先落盘后提交内存：同步后端落盘失败（quota）时内存队列保持原样，错误上抛。
function commitQueue(next) {
  const prev = queue;
  queue = next;
  try {
    persistQueue();
  } catch (e) {
    queue = prev;
    throw new SyncError(ERR.SYNC_OFFLINE, '同步队列落盘失败，op 未入队', { cause: e, detail: 'queue-persist-failed' });
  }
}

function scheduleBackoff(err) {
  attempts += 1;
  const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.min(attempts - 1, 6));
  const jitter = Math.floor((deps.random ? deps.random() : Math.random()) * 250);
  const wait = Math.max(exp + jitter, err?.retryAfterMs || 0);
  nextRetryAt = nowMs() + wait;
  persistQueue();
  return wait;
}

/**
* 发送队列（提案端点）。离线/5xx/429/404 留队退避；401 停队（持久化，
* save 新配置前不再发任何请求）；部分 ack 只删已确认 op。
* 返回 {sent, remaining, error, retryAfterMs?, partial?, remote?, server_lamport?}
*/
export function flushSync(opts = {}) {
  if (flushingPromise) return flushingPromise;
  flushingPromise = flushSyncInner(opts).finally(() => { flushingPromise = null; });
  return flushingPromise;
}
async function flushSyncInner({ force = false, timeoutMs = 10000, signal, allowEmpty = false } = {}) {
  const gen = flushGeneration;
  const discardedAfterClear = () => ({
    sent: 0, remaining: queue.length, merge: null, remote: null,
    discarded: true, skipped: 'cleared-during-flush',
    error: new SyncError(ERR.GOV_REJECTED,
      '同步在清痕前发起，结果已作废丢弃（队列未写回、远端未合并）',
      { detail: 'cleared-during-flush' }),
  });
  await waitHydrated(); // 水合完成（含缓冲重放）前不发请求、不读半成品队列
  if (gen !== flushGeneration) return discardedAfterClear();
  if (queue.length === 0 && !allowEmpty) return { sent: 0, remaining: 0, error: null };
  const gate = connectionGateError();
  if (gate) {
    syncState.last_error = gate;
    return { sent: 0, remaining: queue.length, error: gate };
  }
  if (!sync.configured) {
    const error = new SyncError(ERR.SYNC_NOT_CONFIGURED, '未配置主机同步，队列留存待配置');
    syncState.last_error = error;
    return { sent: 0, remaining: queue.length, error };
  }
  if (authBlocked && !deps.connection) {
    const error = new SyncError(ERR.SYNC_AUTH, '同步已因鉴权失败停队；请检查 token 后重新保存配置', { detail: 'auth-blocked' });
    syncState.last_error = error;
    return { sent: 0, remaining: queue.length, error };
  }
  if (!force && nextRetryAt > nowMs()) {
    return {
      sent: 0, remaining: queue.length,
      error: syncState.last_error, retryAfterMs: nextRetryAt - nowMs(),
    };
  }
  const sending = [...queue];
  let resp;
  try {
    resp = await hostRequest('/api/memories/sync', {
      method: 'POST', timeoutMs, signal,
      body: { schema: 1, device_id: cfgCache.device_id || null, ops: sending },
    });
  } catch (e) {
    if (gen !== flushGeneration) return discardedAfterClear();
    const error = e instanceof BaseSaError ? e
      : new SyncError(ERR.SYNC_OFFLINE, '同步请求失败', { cause: e, detail: 'network' });
    syncState.last_error = error;
    if (error.code === ERR.SYNC_AUTH) {
      if (!deps.connection) { authBlocked = true; persistQueue(); } // M9 在场时停队状态归 M9
      return { sent: 0, remaining: queue.length, error };
    }
    if (error.detail === 'aborted') return { sent: 0, remaining: queue.length, error };
    const wait = scheduleBackoff(error);
    return { sent: 0, remaining: queue.length, error, retryAfterMs: wait };
  }
  if (gen !== flushGeneration) return discardedAfterClear();
  if (!isObj(resp) || !Array.isArray(resp.accepted_op_ids)) {
    const error = new SyncError(ERR.SYNC_SERVER,
      '主机响应缺少 accepted_op_ids（提案协议），整队留存不假成功', { retryable: true, detail: 'bad-response' });
    syncState.last_error = error;
    const wait = scheduleBackoff(error);
    return { sent: 0, remaining: queue.length, error, retryAfterMs: wait };
  }
  const accepted = new Set(resp.accepted_op_ids.filter((x) => typeof x === 'string'));
  const before = queue.length;
  queue = queue.filter((o) => !accepted.has(o.op_id));
  const sent = before - queue.length;
  attempts = 0; nextRetryAt = 0;
  syncState.last_error = null;
  syncState.last_sync_at = nowMs();
  persistQueue();
  return {
    sent,
    remaining: queue.length,
    error: null,
    partial: queue.length > 0,
    remote: isObj(resp.remote) ? resp.remote : null,
    server_lamport: Number.isFinite(resp.server_lamport) ? resp.server_lamport : null,
  };
}

// ---------- Lamport 时钟 ----------

export function tickLamport(db) {
  // 到绝对上限饱和不回绕（棘轮到顶后时钟停住，裁决退化 tie-break，明说）
  db.lamport = Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(num(db.lamport))) + 1);
  return db.lamport;
}
export function observeLamport(db, version) {
  const v = Math.floor(num(version, 0));
  const cur = Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(num(db.lamport))));
  db.lamport = cur;
  // 防毒化：超出本地时钟 + LAMPORT_MAX_SKEW 或绝对上限的远端时钟不采信
  // （单条伪造 version=999,999,999 不拖走时钟；贴窗棘轮到绝对上限为止）
  if (v > cur && v <= lamportEntryCap(cur)) db.lamport = v;
  return db.lamport;
}
const lamportCap = (db) => lamportEntryCap(db.lamport);

// 裁决比较：version 高胜 → updated 晚胜 → origin 字典序大者胜（确定性，与到达顺序无关）
export function compareVersionTuple(a, b) {
  const av = num(a.version), bv = num(b.version);
  if (av !== bv) return av > bv ? 1 : -1;
  const au = num(a.updated, num(a.at)), bu = num(b.updated, num(b.at));
  if (au !== bu) return au > bu ? 1 : -1;
  const ao = String(a.origin || ''), bo = String(b.origin || '');
  if (ao !== bo) return ao > bo ? 1 : -1;
  return 0;
}

// ---------- 合并引擎（纯函数式：只改传入 db，无 IO） ----------

function audit(db, now, op, id, detail) {
  db.audit.push({ at: now, op, id, detail });
  if (db.audit.length > AUDIT_CAP) db.audit.splice(0, db.audit.length - AUDIT_CAP);
}

function shadowId(item) {
  const origin = String(item.origin || 'remote').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32);
  return `${item.id}#sync-conflict-${origin}-${item.version}`;
}

/**
* 合并远端 payload {items, tombstones, edges, lamport} 进 db。
* 裁决：Lamport version → updated → origin 字典序（确定性，payload 顺序无关）。
* 墓碑 version ≥ item version → 删除且永不复活（低 version upsert skipped）；
* item version > 墓碑 = 墓碑之后的新建，合法存活并清墓碑。
* remote candidate 不覆盖 local active；同元组异文无法裁决 → 生成影子 candidate
* + 双向 conflict_with 进面板，不静默丢弃。remote dream/llm 钳 conf≤0.6 强制 candidate。
* 返回 {added, updated, tombstoned, conflicts, skipped}。
*/
export function mergeRemote(db, payload, now = nowMs()) {
  if (!isObj(db)) throw new SyncError(ERR.SYNC_CONFLICT, 'mergeRemote: db 必须是对象', { detail: 'invalid-db' });
  if (!isObj(payload)) throw new SyncError(ERR.SYNC_CONFLICT, 'mergeRemote: payload 必须是对象', { detail: 'invalid-payload' });
  for (const k of ['items', 'tombstones', 'edges', 'audit']) {
    if (db[k] === undefined) db[k] = [];
    if (!Array.isArray(db[k])) throw new SyncError(ERR.SYNC_CONFLICT, `mergeRemote: db.${k} 必须是数组`, { detail: 'invalid-db' });
  }
  if (payload.items !== undefined && !Array.isArray(payload.items)) {
    throw new SyncError(ERR.SYNC_CONFLICT, 'mergeRemote: payload.items 必须是数组', { detail: 'invalid-payload' });
  }
  if (payload.tombstones !== undefined && !Array.isArray(payload.tombstones)) {
    throw new SyncError(ERR.SYNC_CONFLICT, 'mergeRemote: payload.tombstones 必须是数组', { detail: 'invalid-payload' });
  }
  db.lamport = Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(num(db.lamport))));
  const versionCap = lamportCap(db); // 本轮入境上限以合并前本地时钟为准
  observeLamport(db, payload.lamport);
  observeLamport(db, payload.server_lamport);

  const counts = { added: 0, updated: 0, tombstoned: 0, conflicts: 0, skipped: 0 };
  const itemById = new Map(db.items.map((i) => [i.id, i]));
  const tombById = new Map(db.tombstones.map((t) => [t.id, t]));

  const removeItem = (id) => {
    const it = itemById.get(id);
    if (!it) return false;
    itemById.delete(id);
    db.items = db.items.filter((i) => i.id !== id);
    // 清理指向它的冲突引用与影子（影子随主条目一起走，不留悬空）
    for (const other of db.items) {
      if (Array.isArray(other.conflict_with)) {
        other.conflict_with = other.conflict_with.filter((x) => x !== id);
      }
    }
    return true;
  };
  const upsertTomb = (t) => {
    const old = tombById.get(t.id);
    if (!old || compareVersionTuple(t, old) > 0) {
      tombById.set(t.id, t);
      db.tombstones = db.tombstones.filter((x) => x.id !== t.id);
      db.tombstones.push(t);
    }
  };

  // 1) 墓碑先行（按 id/version 确定性排序，与 payload 顺序无关）
  const tombs = (payload.tombstones || [])
    .map(sanitizeTombstone)
    .sort((a, b) => String(a?.id).localeCompare(String(b?.id)) || (a?.version ?? 0) - (b?.version ?? 0));
  for (const t of tombs) {
    if (!t) { counts.skipped += 1; continue; }
    if (t.version > versionCap) {
      counts.skipped += 1;
      audit(db, now, 'sync-version-over-cap', t.id, `tomb v${t.version} > cap ${versionCap}`);
      continue;
    }
    observeLamport(db, t.version);
    const local = itemById.get(t.id);
    if (local && t.version < num(local.version)) {
      counts.skipped += 1; // 旧墓碑打不过新 item，不落墓碑免共存混乱
      audit(db, now, 'sync-tombstone-stale', t.id, `tomb v${t.version} < item v${local.version}`);
      continue;
    }
    const hadItem = removeItem(t.id);
    // 影子冲突条目一并清（主条目已忘，影子不许借尸还魂进面板）
    for (const it of [...db.items]) {
      if (it.id.startsWith(`${t.id}#sync-conflict-`)) removeItem(it.id);
    }
    const oldTomb = tombById.get(t.id);
    upsertTomb(t);
    if (hadItem) {
      counts.tombstoned += 1;
      audit(db, now, 'sync-tombstoned', t.id, `v${t.version} origin=${t.origin}`);
    } else if (!oldTomb || t.version > oldTomb.version) {
      counts.tombstoned += 1; // 新墓碑落账（防未来低 version upsert 复活）
      audit(db, now, 'sync-tombstone-recorded', t.id, `v${t.version} origin=${t.origin}`);
    } else {
      counts.skipped += 1; // 已有同等/更高墓碑，幂等
    }
  }

  // 2) items：先净化+排序（同 id 多条时高元组后处理并胜出，顺序无关）
  const remotes = [];
  for (const raw of payload.items || []) {
    const item = sanitizeRemoteItem(raw, now);
    if (!item) { counts.skipped += 1; continue; }
    if (item.version > versionCap) {
      counts.skipped += 1;
      audit(db, now, 'sync-version-over-cap', item.id, `item v${item.version} > cap ${versionCap}`);
      continue;
    }
    observeLamport(db, item.version);
    remotes.push(item);
  }
  remotes.sort((a, b) => a.id.localeCompare(b.id) || compareVersionTuple(a, b));

  for (const remote of remotes) {
    const tomb = tombById.get(remote.id);
    if (tomb && remote.source === 'undo-restore') {
      // undo-restore 是本机用户意志枚举：远端自报撞墓碑一律不复活、
      // 不删墓碑（哪怕 version 更高，评审 E2）；无墓碑时也只是 candidate。
      counts.skipped += 1;
      audit(db, now, 'sync-undo-restore-blocked', remote.id,
        `item v${remote.version} vs tomb v${tomb.version}，远端 undo-restore 不删墓碑`);
      continue;
    }
    if (tomb && tomb.version >= remote.version) {
      counts.skipped += 1; // 墓碑防复活：低/同 version upsert 直接拒
      audit(db, now, 'sync-revival-blocked', remote.id, `item v${remote.version} <= tomb v${tomb.version}`);
      continue;
    }
    if (tomb?.thash && memoryTextHash(remote.text) === tomb.thash) {
      // manual/chat-rule 撞墓碑收紧（R3 P1，二选一落地口径）：version
      // 严格大于墓碑且文本 thash 与墓碑不同才算墓碑后新建；同文高
      // version 一律挡（source 自报冒充不了「用户重新记住被忘内容」，
      // 本机用户重述走本机 admit，不经 sync 入境）。墓碑无 thash
      // （expired 自然过期）时只比 version，口径不变。
      counts.skipped += 1;
      audit(db, now, 'sync-revival-blocked', remote.id,
        `item v${remote.version} > tomb v${tomb.version} 但文本 thash 与墓碑相同，疑似复活被忘内容`);
      continue;
    }
    const local = itemById.get(remote.id);
    if (!local) {
      if (tomb) { // item version > 墓碑：墓碑之后的新建，清墓碑合法存活
        tombById.delete(remote.id);
        db.tombstones = db.tombstones.filter((x) => x.id !== remote.id);
      }
      db.items.push(remote);
      itemById.set(remote.id, remote);
      counts.added += 1;
      audit(db, now, 'sync-added', remote.id, `v${remote.version} ${remote.source}/${remote.status}`);
      continue;
    }
    const cmp = compareVersionTuple(remote, local);
    if (cmp < 0) { counts.skipped += 1; continue; } // 本地更新，远端旧版丢弃
    if (cmp === 0 && remote.text === local.text) { counts.skipped += 1; continue; } // 幂等

    const downgrade = remote.status === 'candidate' && local.status === 'active';
    if (cmp === 0 || downgrade) {
      // 无法自动裁决（同元组异文 / candidate 撞 active）：影子 candidate 进面板
      const sid = shadowId(remote);
      const existing = itemById.get(sid);
      if (existing && existing.text === remote.text) { counts.skipped += 1; continue; }
      const shadow = {
        ...remote, id: sid, status: 'candidate', source: 'sync',
        confidence: Math.min(remote.confidence, 0.6), verified: false,
        evidence: 1, evidence_sources: ['sync'],
        evidence_ledger: [{ source: 'sync', day: dayStr(now), via: 'sync', thash: memoryTextHash(remote.text) }],
        conflict_with: [local.id], hash: itemHash(remote.text, sid),
      };
      if (existing) {
        Object.assign(existing, shadow);
      } else {
        db.items.push(shadow);
        itemById.set(sid, shadow);
      }
      if (!Array.isArray(local.conflict_with)) local.conflict_with = [];
      if (!local.conflict_with.includes(sid)) local.conflict_with.push(sid);
      counts.conflicts += 1;
      audit(db, now, 'sync-conflict', local.id,
        downgrade ? `remote candidate v${remote.version} vs local active` : `same tuple divergent text v${remote.version}`);
      continue;
    }
    // 远端胜出：整条替换（已净化钳制），保留本地 hits。
    // 背书绑文本（R3 P0）：本地 ledger 只背书同文条目——胜出文本与
    // 本地文本相同才保留本地记账（且只留 thash 相符/旧无 thash 者）；
    // 换文胜出则记账作废、按 via=sync 重种子，远端新文本不得借旧
    // 文本的 trusted 背书被 govern 自动转正。evidence_days 同步重种子，
    // 不继承旧文本的佐证日。
    const sameText = remote.text === local.text;
    const remoteThash = memoryTextHash(remote.text);
    const keptLedger = sameText && Array.isArray(local.evidence_ledger)
      ? local.evidence_ledger
        .filter((e) => e && typeof e === 'object' && (typeof e.thash !== 'string' || e.thash === remoteThash))
        .map((e) => ({ ...e, thash: remoteThash }))
      : [];
    const ledger = keptLedger.length
      ? keptLedger
      : [{ source: remote.source, day: dayStr(now), via: 'sync', thash: remoteThash }];
    const ledgerSources = [...new Set(ledger.map((e) => e.source))];
    const merged = {
      ...remote,
      hits: Math.max(num(local.hits), remote.hits),
      evidence: keptLedger.length ? Math.max(1, ledgerSources.length) : 1,
      evidence_sources: ledgerSources,
      evidence_days: [...new Set(ledger.map((e) => e.day))].slice(0, 366),
      evidence_ledger: ledger,
      conflict_with: [...new Set([...(local.conflict_with || []), ...remote.conflict_with])]
        .filter((x) => x !== remote.id),
    };
    const idx = db.items.findIndex((i) => i.id === remote.id);
    db.items[idx] = merged;
    itemById.set(remote.id, merged);
    // 胜出后旧影子冲突作废清理
    for (const it of [...db.items]) {
      if (it.id.startsWith(`${remote.id}#sync-conflict-`)) removeItem(it.id);
    }
    merged.conflict_with = merged.conflict_with.filter((x) => itemById.has(x));
    counts.updated += 1;
    audit(db, now, 'sync-updated', remote.id, `v${local.version}->v${remote.version} ${remote.source}/${remote.status}${sameText ? '' : ' text-changed-ledger-reseeded'}`);
  }

  // 3) edges：端点都存在才收，悬空丢弃计数（生产记忆库悬空边教训）
  if (Array.isArray(payload.edges)) {
    const RELS = new Set(['supersedes', 'conflicts', 'same-cluster', 'related']);
    const seen = new Set(db.edges.map((e) => `${e.from}\0${e.to}\0${e.rel}`));
    for (const e of payload.edges) {
      if (!isObj(e) || !RELS.has(e.rel) || !itemById.has(e.from) || !itemById.has(e.to)) {
        counts.skipped += 1;
        continue;
      }
      const key = `${e.from}\0${e.to}\0${e.rel}`;
      if (seen.has(key)) { counts.skipped += 1; continue; }
      seen.add(key);
      db.edges.push({ from: e.from, to: e.to, rel: e.rel, created: Math.max(0, num(e.created, now)) });
    }
  }
  return counts;
}

/**
* 一轮完整同步：flush 队列（空队列也发一轮拉取）+ 合并远端 payload。
* 主机提案端点未实现时 error 明说、队列留存、db 不动。
*/
export async function syncNow(db, opts = {}) {
  const flushed = await flushSync({ ...opts, allowEmpty: true });
  let merge = null;
  if (!flushed.error && flushed.remote) {
    merge = mergeRemote(db, flushed.remote, nowMs());
  } else if (!flushed.error && flushed.server_lamport != null && isObj(db)) {
    observeLamport(db, flushed.server_lamport);
  }
  return { ...flushed, merge };
}
