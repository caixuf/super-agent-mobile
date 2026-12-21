// M7 sync —— 可选主机同步（客户端契约 + 合并引擎 + 离线队列）
// 契约: docs/backend-modules-contract.md §M7（冻结 v1）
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
// 依赖注入（并行线地基未落地时的诚实接法）:
// 契约依赖图 sync ─▶ errors/security(M8)/storage(M1)/governance(M4)，但派单时
// src/modules/ 下尚无 errors.js/security.js/storage.js，静态 import 会让本模块
// 独立不可测。故依赖经 configureSync({storage, secureStore, fetchImpl, now, random})
// 注入：协调者组装门面时注入 M1 storage + M8 secureStore 即获得加密后端；
// 未注入时降级 localStorage（storageBackend 明说 'localstorage-plain'，不假装加密），
// Node/无 localStorage 时为 'memory-test'（不持久，明说）。
// SaError/ERR 为与冻结契约同码同形的本地实现，errors.js 落地后由协调者统一替换 import。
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
const TEXT_CAP = 2000;
const AUDIT_CAP = 200;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_CAP_MS = 60000;

// ---------- 工具 ----------

// cyrb53（非密码学，完整性/墓碑比对用，明说）。口径与契约 §2 及 M1 storage /
// M4 governance 完全一致：itemHash(text, id) = cyrb53(text + id)，14 位 hex。
// 不静态 import storage.js（其模块加载带后端探测副作用），算法复制并由测试交叉验证。
export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}
export function itemHash(text, id) {
  return cyrb53(String(text) + String(id));
}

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
};

const nowMs = () => (deps?.now ? deps.now() : Date.now());
const fetchImpl = () => deps?.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);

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

async function hydrate() {
  warnings = [];
  cfgCache = {};
  queue = []; attempts = 0; nextRetryAt = 0; authBlocked = false;
  const rawCfg = parseJsonSafe(await deps.storage.get(CFG_KEY)) || {};
  if (typeof rawCfg.base === 'string') cfgCache.base = rawCfg.base;
  if (typeof rawCfg.device_id === 'string') cfgCache.device_id = rawCfg.device_id;

  if (deps.secureStore) {
    let token = await deps.secureStore.get(TOKEN_KEY);
    if (!token && typeof rawCfg.token === 'string' && rawCfg.token) {
      // 旧版 token 明文在 localStorage：迁入安全区后抹除明文副本
      token = rawCfg.token;
      await deps.secureStore.set(TOKEN_KEY, token);
      const { token: _drop, ...rest } = rawCfg;
      await deps.storage.set(CFG_KEY, JSON.stringify(rest));
      warnings.push('legacy-token-migrated-to-secure-store');
    }
    if (token) cfgCache.token = token;
  } else if (typeof rawCfg.token === 'string' && rawCfg.token) {
    cfgCache.token = rawCfg.token;
    warnings.push('token-plain-localstorage-no-secure-store');
  }
  if (cfgCache.base) {
    const v = (deps.validateEndpoint || validateSyncEndpoint)(cfgCache.base);
    warnings.push(...v.warnings);
  }

  const rawQ = parseJsonSafe(await queueStore().get(QUEUE_KEY));
  if (rawQ && Array.isArray(rawQ.ops)) {
    queue = rawQ.ops.filter((o) => isObj(o) && typeof o.op_id === 'string');
    attempts = Math.max(0, Math.floor(num(rawQ.attempts)));
    nextRetryAt = Math.max(0, num(rawQ.next_retry_at));
    authBlocked = rawQ.auth_blocked === true;
  } else if (rawQ !== null) {
    syncState.last_error = new SyncError(ERR.SYNC_CONFLICT, '同步队列数据损坏，已按空队列启动（原数据未覆盖，待人工检查）', { detail: 'queue-corrupt' });
  }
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
  };
  readyPromise = hydrate().catch((e) => {
    syncState.last_error = e instanceof BaseSaError ? e
      : new SyncError(ERR.SYNC_OFFLINE, '同步配置水合失败', { cause: e, detail: 'hydrate-failed' });
  });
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
  get queueLength() { return queue.length; },

  // 同步更新缓存（前端不 await 也能立刻读到），异步落盘；返回 Promise 供需要确认者 await。
  save(cfg = {}) {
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
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => ctl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) ctl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let res;
  try {
    res = await f(`${connectionBase() || cfgCache.base}${path}`, {
      method,
      headers: {
        ...(await authHeaders()),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: ctl.signal,
    });
  } catch (e) {
    if (signal?.aborted) throw new SyncError(ERR.SYNC_OFFLINE, '请求已取消', { cause: e, detail: 'aborted' });
    if (ctl.signal.aborted) {
      throw new SyncError(ERR.SYNC_OFFLINE, `连接主机超时（${timeoutMs}ms）`, { retryable: true, cause: e, detail: 'timeout' });
    }
    throw new SyncError(ERR.SYNC_OFFLINE, '连接主机失败（离线或主机不可达）', { retryable: true, cause: e, detail: 'network' });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  if (!res.ok) {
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
  try {
    return await res.json();
  } catch (e) {
    throw new SyncError(ERR.SYNC_SERVER, '主机响应不是合法 JSON', { cause: e, detail: 'bad-response' });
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
  if (!isObj(t) || typeof t.id !== 'string' || !t.id) return null;
  const version = Math.floor(num(t.version, -1));
  if (version < 0) return null;
  // 墓碑禁止存明文 text（旧版病灶）：只留 id+hash+thash+version+origin+at。
  // thash=纯文本 hash（M4 governance forget 同形）：集成裁决保留它跨设备传播，
  // 否则被忘内容换新 id 再蒸馏回来时本机墓碑文本防线（admit tombstoned-text）失效。
  const tomb = {
    id: t.id.slice(0, 128),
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
const SOURCE_MAP = { '手动': 'manual', '聊天': 'chat-rule', '自动抽取': 'llm-extract', 'sync-remote-dream': 'dream' };
// 信任标定（与 M4 表同口径，跨设备不许放大）：source → {cap, forceCandidate}
const TRUST = {
  manual: { cap: 0.95, forceCandidate: false },
  'chat-rule': { cap: 0.85, forceCandidate: false },
  import: { cap: 0.70, forceCandidate: true },
  'llm-extract': { cap: 0.60, forceCandidate: true },
  dream: { cap: 0.60, forceCandidate: true },
  sync: { cap: 0.60, forceCandidate: true },
  test: { cap: 0.50, forceCandidate: true },
};
const SECRET_RE = /(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|api[_-]?key\s*[:=]\s*\S+|bearer\s+[A-Za-z0-9._-]{16,}|密码\s*[:：=]\s*\S+)/i;
const ABSOLUTE_RE = /(必须|永远|不许|禁止|只能)/;

function isSecretLike(text) {
  return deps?.isSecretLike ? !!deps.isSecretLike(text) : SECRET_RE.test(text);
}

/**
* 净化一条远端 item（远端输入一律不可信）：字段白名单、类型/长度钳制、
* 信任标定（dream/llm 永不直达 active、conf 钳制）、secret/absolute 标记、
* hash 本地重算不信远端、vec 形态不合规直接丢弃（门面懒重嵌）。
* 不合法（无 id/text/version）返回 null，由调用方计 skipped。
*/
export function sanitizeRemoteItem(raw, now = nowMs()) {
  if (!isObj(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 128) return null;
  if (raw.id.includes('#sync-conflict-')) return null; // 影子 id 为本地保留命名空间，远端不许伪造
  if (typeof raw.text !== 'string' || !raw.text.trim()) return null;
  const version = Math.floor(num(raw.version, -1));
  if (version < 0) return null;

  const flags = new Set(Array.isArray(raw.flags) ? raw.flags.filter((f) => KNOWN_FLAGS.has(f)) : []);
  let text = raw.text.trim();
  if (text.length > TEXT_CAP) { text = text.slice(0, TEXT_CAP); flags.add('truncated'); }

  const sourceRaw = typeof raw.source === 'string' ? (SOURCE_MAP[raw.source] || raw.source) : 'unknown';
  const trust = TRUST[sourceRaw] || { cap: 0.50, forceCandidate: true };
  const source = TRUST[sourceRaw] ? sourceRaw : 'sync';

  let status = STATUSES.has(raw.status) ? raw.status : 'candidate';
  // 已转正态保留（集成裁决）：用户在另一台设备面板确认（verified）或自动转正
  // 达标（evidence>=3 且 >=2 佐证日，M4 govern 合法转正同口径）的 active 条目，
  // 跨设备不得被打回 candidate——否则用户确认在同步后丢失。未达标的
  // dream/llm active 仍强制 candidate（放大器防线不变）；secret/absolute
  // 标记在下方仍可降级（verified 条目 absolute 不降，见下）。
  const evidenceN = Math.min(999, Math.max(0, Math.floor(num(raw.evidence))));
  const evidenceDaysN = Array.isArray(raw.evidence_days)
    ? new Set(raw.evidence_days.filter((d) => typeof d === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(d))).size : 0;
  // 转正形态须与 M4 产出一致才认：面板确认 conf∈[0.85,0.95]（approve/correct
  // 的合法值域，conf=1.0 是系统内不可能值=伪造）；自动转正 conf=0.7 定值。
  const rawConf = clamp01(raw.confidence);
  const promoted = status === 'active'
    && ((raw.verified === true && rawConf >= 0.85 && rawConf <= 0.95)
      || (evidenceN >= 3 && evidenceDaysN >= 2 && rawConf >= 0.6 && rawConf <= 0.7));
  let confidence = Math.min(clamp01(raw.confidence),
    promoted && raw.verified === true ? 0.95 : promoted ? Math.max(trust.cap, 0.7) : trust.cap);
  let verified = raw.verified === true && (source === 'manual' || promoted);
  if (trust.forceCandidate && status === 'active' && !promoted) status = 'candidate';
  if (status === 'candidate') verified = false;

  if (isSecretLike(text)) {
    flags.add('secret-like');
    if (status === 'active') status = 'candidate';
    confidence = Math.min(confidence, 0.5);
    verified = false;
  }
  if (ABSOLUTE_RE.test(text) && source !== 'manual' && source !== 'chat-rule' && !verified) {
    flags.add('absolute-rule');
    confidence = Math.min(confidence, 0.5);
    if (status === 'active') status = 'candidate';
    verified = false;
  }

  const validUntil = raw.valid_until == null ? null : Math.max(0, num(raw.valid_until, 0)) || null;
  if (validUntil !== null && validUntil <= now && (status === 'active' || status === 'candidate')) {
    status = 'expired';
  }

  let vec = null;
  if (isObj(raw.vec) && typeof raw.vec.model === 'string' && raw.vec.q === 'i8'
    && Number.isInteger(raw.vec.dim) && raw.vec.dim > 0 && raw.vec.dim <= 4096
    && typeof raw.vec.d === 'string' && raw.vec.d.length <= 8192
    && /^[A-Za-z0-9+/=]+$/.test(raw.vec.d)) {
    vec = { model: raw.vec.model.slice(0, 64), dim: raw.vec.dim, q: 'i8', d: raw.vec.d };
  } // 旧版数组 vec / 形态不合规 → null，不混存，靠门面懒重嵌

  return {
    id: raw.id,
    text,
    kind: KINDS.has(raw.kind) ? raw.kind : 'fact',
    source,
    status,
    confidence,
    verified,
    cluster: typeof raw.cluster === 'string' && raw.cluster ? raw.cluster.slice(0, 128) : null,
    created: Math.max(0, num(raw.created, now)),
    updated: Math.max(0, num(raw.updated, now)),
    valid_from: Math.max(0, num(raw.valid_from, num(raw.created, now))),
    valid_until: validUntil,
    supersedes: typeof raw.supersedes === 'string' ? raw.supersedes.slice(0, 128) : null,
    superseded_by: typeof raw.superseded_by === 'string' ? raw.superseded_by.slice(0, 128) : null,
    conflict_with: Array.isArray(raw.conflict_with)
      ? [...new Set(raw.conflict_with.filter((x) => typeof x === 'string' && x !== raw.id))].slice(0, 20) : [],
    evidence: Math.min(999, Math.max(0, Math.floor(num(raw.evidence)))),
    evidence_days: Array.isArray(raw.evidence_days)
      ? [...new Set(raw.evidence_days.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].slice(0, 366) : [],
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
    // 本地 item 同样过净化白名单（防把 vec 数组/超长文本/凭据形态塞进队列文件），
    // 但本地 manual/chat-rule 信任口径与远端一致，不额外降级。
    const item = sanitizeRemoteItem(op.item, at);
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
  const { next, result } = applyEntry(queue, buildEntry(op));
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
  db.lamport = Math.max(0, Math.floor(num(db.lamport))) + 1;
  return db.lamport;
}
export function observeLamport(db, version) {
  const v = Math.floor(num(version, 0));
  if (v > num(db.lamport)) db.lamport = v; // 下一次 tick 必超已见最大值
  return db.lamport;
}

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
  db.lamport = Math.max(0, Math.floor(num(db.lamport)));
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
    observeLamport(db, item.version);
    remotes.push(item);
  }
  remotes.sort((a, b) => a.id.localeCompare(b.id) || compareVersionTuple(a, b));

  for (const remote of remotes) {
    const tomb = tombById.get(remote.id);
    if (tomb && tomb.version >= remote.version) {
      counts.skipped += 1; // 墓碑防复活：低/同 version upsert 直接拒
      audit(db, now, 'sync-revival-blocked', remote.id, `item v${remote.version} <= tomb v${tomb.version}`);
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
    // 远端胜出：整条替换（已净化钳制），保留本地 hits/evidence 累计不被远端旧值冲掉
    const merged = {
      ...remote,
      hits: Math.max(num(local.hits), remote.hits),
      evidence: Math.max(num(local.evidence), remote.evidence),
      evidence_days: [...new Set([...(local.evidence_days || []), ...remote.evidence_days])].slice(0, 366),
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
    audit(db, now, 'sync-updated', remote.id, `v${local.version}->v${remote.version} ${remote.source}/${remote.status}`);
  }

  // 3) edges：端点都存在才收，悬空丢弃计数（guanguan 悬空边教训）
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
