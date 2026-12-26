// M1 storage —— 存储与迁移（契约 docs/backend-modules-contract.md §4 M1，冻结版 v2，与契约同版）
//
// 后端选择：
//   Capacitor 原生插件 SecureStore 在场 → SQLite + 字段级 AES-256-GCM（Android Keystore 托管密钥）
//     backend = 'sqlite-aesgcm-keystore'
//   浏览器/无插件 → localStorage 明文，backend = 'localstorage-plain'（明说，不假装加密）
//   Node/无 localStorage → 内存 Map，backend = 'memory-test'（测试与降级兜底）
// 取舍依据（契约）：SQLCipher AAR 6.3MB 全 ABI、离线预取成本高；本应用为单信封 JSON + KV，
// 整包字段级加密与页级加密保密等价，残差仅 DB 元数据（行数/大小/时间戳）可见。
//
// 可靠性：DB 双槽轮换（main/bak）+ 信封 checksum（cyrb53，非密码学，明说）+ item.hash 校验；
// 主槽损坏 → 备份槽恢复并在 stats/audit 明说；双槽全坏 → 隔离损坏原文、空库 + 显式 error 状态，
// 绝不静默返回空库（旧 load() 的病）。容量：items(active+candidate) 上限 2000、信封软上限 4MB；
// 超限经 prune hook（M4/门面注入，避免 M1→M4 依赖）回收后重试一次，再失败抛 STORAGE_QUOTA。
//
// 原生写路径：同步缓存 + write-through 防抖 300ms 合并（最长滞留 2s）；flush() 强制落盘。
// 切后台/进程被杀前未 flush 的写入可能丢失最近 ≤2s 的变更——门面应在 visibilitychange 时 flush。
import { SaError, ERR } from './errors.js';
import {
  redact, isSecretLike, ABSOLUTE_RULE_RE, INJECTION_RE, STATE_FRAGMENT_RE,
} from './security.js'; // M8 脱敏/secret/有害文本判据单一真相源（R3 判据收敛）
import {
  sanitizeSoul, trimSoulToBudget, soulCounts, applySoul, sliceChars,
} from './soul-backup.js'; // soul 段（形象/人设/覆盖/亲密度）清洗裁剪单源

export const STORAGE_LIMITS = Object.freeze({
  maxItems: 2000, // active + candidate（活条目名额）
  // 生命周期上限（R7 arch P1-2）：与备份入境上限同口径对齐——
  // items 总数（含 superseded/expired）、tombstones、edges 在
  // saveDb 时 prune 到上限，DB 不再长过自家备份入境线。
  // 墓碑防复活窗口明说：只保留最新 2000 座墓碑（按 version/at），
  // 更旧的被忘内容若经远古备份/sync 再入境，不再有墓碑挡它——
  // 这是有界存储的既定取舍，prune 计数记 audit 明说不静默。
  maxTotalItems: 2000,
  maxTombstones: 2000,
  maxEdges: 2000,
  maxBytes: 4 * 1024 * 1024, // 信封软上限（localStorage 实际配额约 5MB）
  maxTextChars: 2000,
  auditCap: 200,
  historyCap: 5,
});

// 备份入境上限（R6 arch P2-1：入境有界推广到 import）。合法备份
// ≤2000 条 / 4MB 信封，超限必是伪造/损坏文件，引擎层明说拒绝
// （SaError storage/import-invalid）、本地库不动，不靠 UI 文件限兜底
// （粘贴路无上限、最小条目构造可在文件限内塞 15 万条）。
// R7 P1-2：入境上限与 DB 生命周期上限（STORAGE_LIMITS）同源对齐，
// 自家库 merge 累积不再长过入境线；存量超限库导出时裁剪并在
// meta.export_trimmed 记数（见 exportBackup 自检）。
export const BACKUP_LIMITS = Object.freeze({
  maxPayloadBytes: STORAGE_LIMITS.maxBytes, // payload UTF-8 字节上限
  maxItems: STORAGE_LIMITS.maxTotalItems,
  maxTombstones: STORAGE_LIMITS.maxTombstones,
  maxEdges: STORAGE_LIMITS.maxEdges,
});
// 外层文本预解析上限：合法外层 = payload 转义后 ≤ 约 2×payload，
// 16MiB 给足余量，只挡粘贴路的无界大文本在 JSON.parse 前吃内存。
// 单一真相源（R11-3④）：settings-backup UI 帽引用此常量，
// 不再两处手写 16MiB 防漂移。
export const BACKUP_MAX_OUTER_BYTES = 16 * 1024 * 1024;
// 入境时间未来钳制（R6 arch P2-5）：容忍设备时钟偏差 3h，
// created/updated 等超出 now+3h 一律钳到该界，+10 年不落库。
export const IMPORT_FUTURE_SKEW_MS = 3 * 3600e3;
const clampFuture = (ts, now) => Math.min(ts, now + IMPORT_FUTURE_SKEW_MS);
// valid_until 合法时效窗口（R7 arch P2）：非 state 条目时效最远
// now+5 年（证件/合同类长时效够用），+10 年远期不落库、钳到窗口
// 界；state-fragment 仍钳 created+7d（clampValidUntil）。导出侧
// 同口径预钳，备份文件本身也不带远期时效。
export const VALID_UNTIL_MAX_HORIZON_MS = Math.round(5 * 365.25 * 86400e3);
// hits 入境上限（R7 arch P2 同行）：自报 1e15 不落库。
export const MAX_HITS = 1_000_000;

const KEY_MAIN = 'sa_mem_v2';
const KEY_BAK = 'sa_mem_v2_bak';
const KEY_QUARANTINE = 'sa_mem_v2_quarantine';
const KEY_V1 = 'sa_mem_v1';
const KEY_V1_BACKUP = 'sa_mem_v1_backup';
const KEY_DEVICE = 'sa_device_id';
// 全部已知原生键登记表（R3 P0 写闸全键）：记忆信封/秘书状态/同步配置与
// 队列/安全区 sec: 凭据键同住一个原生库。水合逐键 get 登记 slotError；
// info/keys 探测失败时对全表登记 + 全局 writeBlock，任一模块的空状态写
// 都不许覆盖读不到的原文。新增落盘键须同步登记此处（与 M8
// NATIVE_ALL_KEYS 同账）。
export const ALL_NATIVE_KEYS = Object.freeze([
  KEY_MAIN, KEY_BAK, KEY_QUARANTINE, `${KEY_QUARANTINE}_bak`,
  KEY_V1, KEY_V1_BACKUP, KEY_DEVICE,
  'sa_secretary_v1', 'sa_secretary_v1_quarantine',
  'sa_sync_v1', 'sa_sync_queue_v1',
  'sec:llm_cfg', 'sec:sync_cfg', 'sec:sa_sync_token_v1',
  'sec:sa_sync_queue_v1', 'sec:connect_cfg_v1',
]);
const KNOWN_KEYS = ALL_NATIVE_KEYS;
const DEBOUNCE_MS = 300;
// Lamport 防毒化单一口径（M7 sync / M4 governance 引用此处，不再各写一份）：
// 远端/导入 version 须 ≤ 本地时钟 + LAMPORT_MAX_SKEW 且 ≤ LAMPORT_ABSOLUTE_MAX。
// 相对窗防单条毒化，绝对上限防贴窗棘轮无限推进（棘轮到顶即饱和并显式拒绝新毒条）。
export const LAMPORT_MAX_SKEW = 1_000_000;
export const LAMPORT_ABSOLUTE_MAX = 100_000_000;
export const MAX_ID_CHARS = 128;
export const MAX_VEC_DIM = 4096;
/** 入境 version 上限：相对窗与绝对上限取小。 */
export function lamportEntryCap(localLamport) {
  const cur = Number.isFinite(localLamport) ? Math.max(0, Math.floor(localLamport)) : 0;
  return Math.min(cur + LAMPORT_MAX_SKEW, LAMPORT_ABSOLUTE_MAX);
}
/**
 * int8 量化 vec 形态校验（dim/d 一致性）：d 必须是 dim 字节的规范 base64
 * （长度 4*ceil(dim/3)、padding 与 dim%3 对齐），否则整 vec 丢弃待懒重嵌，
 * 防超长 d 存储 DoS 与 dim 谎报。合法返回清洗后对象，非法返回 null。
 */
export function sanitizeVecShape(vec) {
  if (!vec || typeof vec !== 'object' || Array.isArray(vec)) return null;
  if (typeof vec.model !== 'string' || !vec.model || vec.q !== 'i8') return null;
  if (!Number.isInteger(vec.dim) || vec.dim <= 0 || vec.dim > MAX_VEC_DIM) return null;
  if (typeof vec.d !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(vec.d)) return null;
  if (vec.d.length !== 4 * Math.ceil(vec.dim / 3)) return null;
  const pad = vec.dim % 3 === 1 ? '==' : vec.dim % 3 === 2 ? '=' : '';
  if (pad ? !vec.d.endsWith(pad) : vec.d.includes('=')) return null;
  return { model: vec.model.slice(0, 64), dim: vec.dim, q: 'i8', d: vec.d };
}
const MAX_PENDING_MS = 2000;

// ---------------- 基础工具 ----------------

/** cyrb53（非密码学哈希，完整性/墓碑比对用）。返回 14 位 hex 字符串。 */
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

/** item/tombstone 完整性哈希：cyrb53(text + id)（契约 §2）。 */
export function itemHash(text, id) {
  return cyrb53(String(text) + String(id));
}

/**
 * 纯文本 hash（墓碑 thash）：cyrb53('t:'+normalizeText(text))，与
 * M4 governance memoryTextHash 同口径。M4 import 本模块的 cyrb53，
 * 本模块不能反向 import M4（无环），规范化正则在此镜像、须与
 * governance.normalizeText 逐字一致（迁移路径同镜像，集成测试
 * 交叉守卫）。import 墓碑同文收紧（R4 P1）用它与 sync 对齐。
 */
export function memoryTextHashLocal(text) {
  return cyrb53('t:' + String(text ?? '').toLowerCase()
    .replace(/[\s，。、；：？！·…—\-_~`'\"“”‘’《》〈〉【】\[\]（）(){}<>|\\/@#$%^&*+=]+/g, ''));
}

const utf8Len = (s) => {
  // TextEncoder 在浏览器与 Node ≥11 均可用；兜底按 UTF-16 长度估算
  try { return new TextEncoder().encode(s).length; } catch { return s.length; }
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}

/**
 * 旧版 vec 浮点数组 → int8 量化（契约 §2 vec 形状，与 M2 quantizeVec 同格式）。
 * 约定：分量 clamp 到 [-1,1] 后 ×127 取整（L2 归一化向量分量 ≤1）；
 * 余弦对正标量缩放不变，M2 dequantizeVec 口径即使差一个常数因子也不影响排序。
 */
function quantizeVecArray(vec) {
  if (!Array.isArray(vec) || vec.length === 0 || vec.length > MAX_VEC_DIM) return null;
  const bytes = new Uint8Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    const x = Number(vec[i]);
    if (!Number.isFinite(x)) return null;
    const q = Math.max(-127, Math.min(127, Math.round(Math.max(-1, Math.min(1, x)) * 127)));
    bytes[i] = q & 0xff;
  }
  const dim = vec.length;
  const model = dim === 512 ? 'bge-small-zh-v1.5-quantized'
    : dim === 256 ? 'hash-256' : `unknown-${dim}`;
  return { model, dim, q: 'i8', d: bytesToBase64(bytes) };
}

function newDeviceId(now) {
  return 'dev-' + now.toString(36) + Math.random().toString(36).slice(2, 8);
}

function pushAudit(db, op, id, detail, now) {
  db.audit.push({ at: now, op, id: id ?? null, detail: detail ?? null });
  if (db.audit.length > STORAGE_LIMITS.auditCap) {
    db.audit.splice(0, db.audit.length - STORAGE_LIMITS.auditCap);
  }
}

/** 空信封（契约 §2 DB 信封）。 */
export function emptyDb(deviceId, now = Date.now()) {
  return {
    schema: 2,
    device_id: deviceId || newDeviceId(now),
    lamport: 0,
    items: [],
    tombstones: [],
    edges: [],
    audit: [],
    meta: { created_at: now, migrated_from: null, last_govern_at: null },
  };
}

// ---------------- 信封序列化 / 校验 ----------------
// 落盘格式：{"checksum":"<cyrb53>","schema":2,...}，checksum 覆盖去掉 checksum 字段后的
// 精确字节串，校验时按原文重构比对——不依赖键序规范化，无 JSON-in-JSON 膨胀。

export function serializeEnvelope(db) {
  const { checksum: _drop, ...body } = db;
  const bodyJson = JSON.stringify(body);
  const checksum = cyrb53(bodyJson);
  db.checksum = checksum;
  return `{"checksum":"${checksum}",` + bodyJson.slice(1);
}

const CHECKSUM_RE = /^\{"checksum":"([0-9a-f]{14})",/;

/**
 * 解析并校验信封原文。成功返回 db；失败抛 SaError(STORAGE_CORRUPT) 并说明原因。
 * 校验项：JSON 可解析、checksum 匹配、schema=2、四数组齐全、每条 item.hash 匹配。
 * 墓碑若带明文 text（旧版/外来数据）当场抹除并记 audit（隐私优先于原文一致性，
 * 下一次 saveDb 后 checksum 重新对齐）。
 */
export function parseEnvelope(raw, now = Date.now()) {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new SaError(ERR.STORAGE_CORRUPT, '存储槽为空');
  }
  const m = CHECKSUM_RE.exec(raw);
  if (!m) throw new SaError(ERR.STORAGE_CORRUPT, '信封缺 checksum');
  const bodyJson = '{' + raw.slice(m[0].length);
  if (cyrb53(bodyJson) !== m[1]) {
    throw new SaError(ERR.STORAGE_CORRUPT, '信封 checksum 不匹配（数据损坏或被篡改）');
  }
  let db;
  try { db = JSON.parse(raw); } catch (e) {
    throw new SaError(ERR.STORAGE_CORRUPT, '信封 JSON 解析失败', { cause: e });
  }
  if (!db || typeof db !== 'object' || db.schema !== 2
      || !Array.isArray(db.items) || !Array.isArray(db.tombstones)
      || !Array.isArray(db.edges) || !Array.isArray(db.audit)) {
    throw new SaError(ERR.STORAGE_CORRUPT, '信封结构非法（schema/数组字段）');
  }
  if (typeof db.device_id !== 'string' || !db.device_id) db.device_id = newDeviceId(now);
  db.lamport = Number.isFinite(db.lamport)
    ? Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(db.lamport))) : 0;
  if (!db.meta || typeof db.meta !== 'object') {
    db.meta = { created_at: now, migrated_from: null, last_govern_at: null };
  }
  for (const it of db.items) {
    if (!it || typeof it.id !== 'string' || typeof it.text !== 'string'
        || it.hash !== itemHash(it.text, it.id)) {
      throw new SaError(ERR.STORAGE_CORRUPT, `记忆条目完整性校验失败（id=${it?.id ?? '?'}）`);
    }
  }
  let scrubbed = 0;
  for (const t of db.tombstones) {
    if (t && 'text' in t) { delete t.text; scrubbed++; }
  }
  if (scrubbed > 0) pushAudit(db, 'tombstone-plaintext-scrubbed', null, `count=${scrubbed}`, now);
  return db;
}

function assertEnvelopeShape(db) {
  if (!db || typeof db !== 'object' || db.schema !== 2
      || !Array.isArray(db.items) || !Array.isArray(db.tombstones)
      || !Array.isArray(db.edges) || !Array.isArray(db.audit)) {
    throw new SaError(ERR.STORAGE_CORRUPT, 'saveDb 入参不是合法 v2 信封（schema/数组字段）');
  }
}

// ---------------- 存储后端实例 ----------------

function mapNativeError(e, fallbackMsg) {
  const code = e?.code || e?.errorCode;
  const msg = e?.message || fallbackMsg;
  if (code === ERR.STORAGE_CORRUPT) return new SaError(ERR.STORAGE_CORRUPT, `原生存储数据损坏：${msg}`, { cause: e });
  if (code === ERR.STORAGE_QUOTA) return new SaError(ERR.STORAGE_QUOTA, `原生存储空间不足：${msg}`, { cause: e });
  if (code === ERR.STORAGE_UNAVAILABLE) {
    return new SaError(ERR.STORAGE_UNAVAILABLE, `原生安全存储不可用：${msg}`, { cause: e, retryable: true });
  }
  return new SaError(ERR.STORAGE_UNAVAILABLE, `${fallbackMsg}：${msg}`, { cause: e, retryable: true });
}

function mapLocalError(e) {
  const name = e?.name || '';
  if (name === 'QuotaExceededError' || e?.code === 22 || e?.code === 1014) {
    return new SaError(ERR.STORAGE_QUOTA, 'localStorage 配额已满（约 5MB 上限）', { cause: e });
  }
  return new SaError(ERR.STORAGE_UNAVAILABLE, `localStorage 写入失败：${e?.message || e}`, { cause: e, retryable: true });
}

/**
 * 创建存储实例（默认单例 `storage` 自动探测环境；测试注入假后端）。
 * @param {{nativePlugin?: object|null, localStorage?: object|null, debounceMs?: number}} [env]
 *   nativePlugin: Capacitor SecureStore 插件（get/set/remove/info[/keys]）
 *   两者都传时原生优先；都不传且无全局 localStorage 时落 memory-test。
 */
export function createStorage(env = {}) {
  const plugin = env.nativePlugin ?? null;
  const ls = env.localStorage ?? null;
  const debounceMs = env.debounceMs ?? DEBOUNCE_MS;
  const mem = new Map();
  const cache = new Map(); // key -> string（已水合/已写入的同步读缓存）
  const slotErrors = new Map(); // key -> SaError（水合时解密/读取失败，明说不吞）
  let backend = plugin ? 'sqlite-aesgcm-keystore' : ls ? 'localstorage-plain' : 'memory-test';
  let hydrated = !plugin;
  let lastError = null;
  let nativeDbBytes = null;
  let downgradedFromNative = false; // B线降级段：原生不可用降明文时 stats 明说
  // 写闸（评审 E3）：双槽损坏且原文未能隔离时置位，saveDb 一律显式拒绝，
  // 绝不让空库覆盖原生主槽本体。隔离成功后清除（原文在 quarantine 可对账）。
  let writeBlock = null; // {reason} | null

  const noteError = (err) => { lastError = `${err.code}: ${err.message}`; };

  // ---- 原生 write-through 防抖合并 ----
  const pending = new Map(); // key -> {value: string|null, waiters: [{resolve,reject}]}
  let flushTimer = null;
  let firstPendingAt = 0;
  let flushing = null;

  function scheduleFlush() {
    const now = Date.now();
    if (!firstPendingAt) firstPendingAt = now;
    if (flushTimer) clearTimeout(flushTimer);
    const wait = Math.min(debounceMs, Math.max(0, MAX_PENDING_MS - (now - firstPendingAt)));
    flushTimer = setTimeout(() => { flushTimer = null; void doFlush().catch(() => {}); }, wait);
    if (typeof flushTimer.unref === 'function') flushTimer.unref();
  }

  async function doFlush() {
    if (flushing) return flushing;
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    firstPendingAt = 0;
    flushing = (async () => {
      let firstErr = null;
      // 按插入序顺序落盘：保证 saveDb 的 bak→main 轮换顺序不被打乱。
      // flush 期间新入队的写入一并落盘（循环到 pending 清空或首个错误）。
      while (pending.size > 0 && !firstErr) {
        for (const [key, entry] of [...pending]) {
          const value = entry.value;
          const waiters = entry.waiters.splice(0);
          try {
            if (value === null) await plugin.remove({ key });
            else await plugin.set({ key, value });
            // 落盘期间该键又被改写（新值/新 waiter）：保留条目下一轮再写，不误删
            if (entry.value === value && entry.waiters.length === 0) pending.delete(key);
            for (const w of waiters) w.resolve();
          } catch (e) {
            const err = mapNativeError(e, '原生存储写入失败');
            noteError(err);
            if (!firstErr) firstErr = err;
            for (const w of waiters) w.reject(err);
            // 条目保留在 pending，flush()/下次 set 可重试
          }
        }
      }
      if (firstErr) throw firstErr;
    })();
    try { await flushing; } finally { flushing = null; }
  }

  function queueNative(key, value) {
    cacheWrite(key, value);
    let entry = pending.get(key);
    if (!entry) { entry = { value, waiters: [] }; pending.set(key, entry); }
    entry.value = value;
    const p = new Promise((resolve, reject) => entry.waiters.push({ resolve, reject }));
    p.catch(() => {}); // 调用方不 await 也不产生 unhandled rejection；await 者仍收到拒绝
    scheduleFlush();
    return p;
  }

  function cacheWrite(key, value) {
    if (value === null) cache.delete(key); else cache.set(key, value);
    slotErrors.delete(key);
  }

  // 同步后端写入：成功才更新缓存（缓存不与磁盘分叉），失败抛 SaError
  function writeSync(key, value) {
    try {
      if (backend === 'localstorage-plain') {
        if (value === null) ls.removeItem(key); else ls.setItem(key, value);
      } else { // memory-test
        if (value === null) mem.delete(key); else mem.set(key, value);
      }
    } catch (e) {
      const err = mapLocalError(e);
      noteError(err);
      throw err;
    }
    cacheWrite(key, value);
  }

  const instance = {
    get backend() { return backend; },
    ready: null, // 下方赋值
    _hydrated: () => hydrated,
    _slotError: (key) => slotErrors.get(key) || null,
    _noteError: noteError,
    _writeBlock: () => writeBlock,
    _setWriteBlock: (reason) => { writeBlock = reason ? { reason } : null; },
    // 清痕后解除写闸残留（R3 P2）：scope=all 已确认删除全部键后调用，
    // 旧 writeBlock/slotErrors 不得继续拒清后首次真实写入。删除本身走
    // remove 不受闸拦；本方法只由清痕失效路径调用（memory 门面）。
    _clearWriteGate() {
      writeBlock = null;
      slotErrors.clear();
    },
    // 内部强制写：仅供 bak 恢复修复主槽 / quarantine 隔离原文等已确认有
    // 完好副本或隔离目的的路径，绕过 slotError 写闸；外部调用方不得用。
    _setForce(key, value) {
      if (backend === 'sqlite-aesgcm-keystore') return queueNative(key, value);
      writeSync(key, value);
      return null;
    },

    /** 同步读缓存。原生后端水合完成前未知键返回 null——调用方应先 await ready。 */
    get(key) {
      if (cache.has(key)) return cache.get(key);
      if (backend === 'localstorage-plain') {
        let v = null;
        try { v = ls.getItem(key); } catch (e) { noteError(mapLocalError(e)); }
        if (v !== null && v !== undefined) cache.set(key, v);
        return v ?? null;
      }
      if (backend === 'memory-test') return mem.get(key) ?? null;
      return null;
    },

    /** 异步读：缓存未命中时向原生插件取并回填（M6/M7 配置键水合外读取用）。 */
    async getAsync(key) {
      const hit = instance.get(key);
      if (hit !== null) return hit;
      if (backend !== 'sqlite-aesgcm-keystore') return null;
      try {
        const res = await plugin.get({ key });
        const v = res?.value ?? null;
        if (v !== null) cache.set(key, v);
        return v;
      } catch (e) {
        const err = mapNativeError(e, '原生存储读取失败');
        noteError(err);
        throw err;
      }
    },

    /**
     * 写缓存 + 落盘。同步后端在返回前已落盘（失败以 rejected promise 报告）；
     * 原生后端防抖合并后落盘，promise 在真正落盘后 resolve、失败 reject 且条目保留待重试。
     */
    set(key, value) {
      // 写闸：该键水合时解密/读取失败（原文读不到）时拒绝覆盖——空状态
      // 写回会毁掉原生本体（记忆库/秘书状态同型，评审 E3）。全局
      // writeBlock（info/keys 探测失败、quarantine 未确认）在场时全键
      // 拒绝（R3 P0：秘书/同步空状态写同闸）。删除（remove）是清痕
      // 补救路径，不拦；恢复/隔离走内部 _setForce。
      if (writeBlock) {
        const err = new SaError(ERR.STORAGE_CORRUPT,
          `存储写闸关闭，拒绝写入 ${key}（${writeBlock.reason}）：原文可能仍在原生层，`
          + '请重启重试或经清痕流程处理，绝不以空状态覆盖');
        noteError(err);
        const p = Promise.reject(err);
        p.catch(() => {});
        return p;
      }
      if (slotErrors.has(key)) {
        const err = new SaError(ERR.STORAGE_CORRUPT,
          `拒绝覆盖读不到的存储键 ${key}（${slotErrors.get(key).message}）：原文可能仍在原生层，`
          + '请重启重试或经清痕流程处理，绝不以空状态覆盖');
        noteError(err);
        const p = Promise.reject(err);
        p.catch(() => {});
        return p;
      }
      if (typeof value !== 'string') {
        const p = Promise.reject(new SaError(ERR.IMPORT_INVALID, `storage.set 值必须是 string（key=${key}）`));
        p.catch(() => {});
        return p;
      }
      if (backend === 'sqlite-aesgcm-keystore') return queueNative(key, value);
      try { writeSync(key, value); return Promise.resolve(); }
      catch (e) { const p = Promise.reject(e); p.catch(() => {}); return p; }
    },

    remove(key) {
      if (backend === 'sqlite-aesgcm-keystore') return queueNative(key, null);
      try { writeSync(key, null); return Promise.resolve(); }
      catch (e) { const p = Promise.reject(e); p.catch(() => {}); return p; }
    },

    // saveDb 内部用：同步后端同步抛错（供 quota 重试逻辑），原生后端入队返回 promise
    _setOrThrow(key, value) {
      if (writeBlock) {
        throw new SaError(ERR.STORAGE_CORRUPT,
          `存储写闸关闭，拒绝写入 ${key}（${writeBlock.reason}）：绝不以空状态覆盖原生本体`);
      }
      if (slotErrors.has(key)) {
        throw new SaError(ERR.STORAGE_CORRUPT,
          `拒绝覆盖读不到的存储键 ${key}（${slotErrors.get(key).message}）：先 loadDb 恢复/隔离，绝不以空状态覆盖原生本体`);
      }
      if (backend === 'sqlite-aesgcm-keystore') return queueNative(key, value);
      writeSync(key, value);
      return null;
    },

    /** 强制落盘所有待写条目（切后台/测试用）。失败抛首个错误，失败条目保留可重试。 */
    async flush() {
      if (backend !== 'sqlite-aesgcm-keystore') return;
      await doFlush();
    },

    stats() {
      let bytes = 0;
      for (const v of cache.values()) bytes += utf8Len(v);
      return {
        backend,
        bytes,
        keys: cache.size,
        last_error: lastError,
        pending: pending.size,
        ...(writeBlock ? { write_blocked: writeBlock.reason } : {}),
        ...(downgradedFromNative ? { degraded_from_native: true,
          warning: '原生安全存储不可用，已降级明文后端；原生恢复时明文数据将回迁加密区并抹除' } : {}),
        ...(nativeDbBytes !== null ? { native_db_bytes: nativeDbBytes } : {}),
      };
    },
  };

  // ---- 原生水合 ----（B线降级段：降级不分叉，评审 E7）
  if (plugin) {
    instance.ready = (async () => {
      let info;
      try {
        info = await plugin.info();
      } catch (e) {
        const err = mapNativeError(e, '原生安全存储探测失败');
        if (err.code === ERR.STORAGE_UNAVAILABLE) {
          // 降级明文只许在「原生库确为空」时：经 keys() 枚举证实无任何键
          // （如 API<23 从未写过原生库）。枚举失败或库里有数据（Keystore
          // 瞬时故障）一律 fail-closed 保持原生后端显式报错——降明文会写出
          // 分叉副本，原生恢复后降级期数据「消失」且明文永久残留。
          let nativeKeys = null;
          if (typeof plugin.keys === 'function') {
            try {
              const res = await plugin.keys();
              if (Array.isArray(res?.keys)) nativeKeys = res.keys;
            } catch { nativeKeys = null; }
          }
          if (nativeKeys !== null && nativeKeys.length === 0) {
            backend = ls ? 'localstorage-plain' : 'memory-test';
            downgradedFromNative = true;
            noteError(new SaError(ERR.STORAGE_UNAVAILABLE,
              `原生安全存储不可用且原生库为空，已降级为 ${backend}（明文）：${err.message}`));
            hydrated = true;
            return;
          }
          const closed = new SaError(ERR.STORAGE_UNAVAILABLE,
            '原生安全存储探测失败且无法确认原生库为空：拒绝降级明文（防数据分叉与明文残留），'
            + `请重启 App 重试：${err.message}`, { retryable: true });
          noteError(closed);
          hydrated = true; // 保持原生后端，loadDb 走显式 error 状态
          // R3 P0 写闸全键：探测失败时全部已知原生键登记 slotError +
          // 全局 writeBlock——秘书/同步/凭据键的空状态写同闸拒绝，
          // 不只主槽（旧实现只登记 KEY_MAIN，秘书原文被空写覆盖实测）。
          for (const k of ALL_NATIVE_KEYS) slotErrors.set(k, closed);
          writeBlock = { reason: closed.message };
          return;
        }
        noteError(err);
        hydrated = true; // 保持原生后端，loadDb 走显式 error 状态，不静默切明文
        for (const k of ALL_NATIVE_KEYS) slotErrors.set(k, err);
        writeBlock = { reason: err.message };
        return;
      }
      if (Number.isFinite(info?.db_bytes)) nativeDbBytes = info.db_bytes;
      let keys = KNOWN_KEYS;
      if (typeof plugin.keys === 'function') {
        try {
          const res = await plugin.keys();
          if (Array.isArray(res?.keys)) keys = [...new Set([...res.keys, ...KNOWN_KEYS])];
          else throw new Error('keys() 返回形状非法');
        } catch (e) {
          // keys 探测失败（R3 P0）：已知键逐个 get 仍可读，但未知键
          // 无法证明不存在——全局 writeBlock 关闭全键写闸，读照常，
          // 写拒绝明说，重启重试。keys() 缺失（旧原生）退回登记表
          // 逐键水合（新增键必须登记 ALL_NATIVE_KEYS 的契约兜底）。
          const err = mapNativeError(e, '原生存储键枚举失败');
          noteError(err);
          writeBlock = { reason: `原生存储键枚举失败，无法证明无未知键：${err.message}` };
        }
      }
      for (const key of keys) {
        try {
          const res = await plugin.get({ key });
          const v = res?.value ?? null;
          if (v !== null) cache.set(key, v);
        } catch (e) {
          // 解密失败（密钥失效/数据损坏）：记 slot error 明说，绝不返回空串冒充无数据
          const err = mapNativeError(e, `原生存储读取失败（key=${key}）`);
          slotErrors.set(key, err);
          noteError(err);
        }
      }
      // 明文回迁：降级期写进 localStorage 的 sa_* 键（记忆信封/秘书状态等）
      // 原生恢复后搬回加密区并抹明文。原生已有同键且内容不同 = 分叉副本，
      // 明文版加密保存到 <key>_plain_fork 待人工对账后抹明文，绝不静默丢弃
      // 也不留明文残留。
      if (ls) {
        const plainKeys = [];
        try {
          for (let i = 0; i < ls.length; i++) {
            const k = ls.key(i);
            // 只回迁 storage 自有键；sa_chat_v1/sa_theme 等本就住 localStorage 的键不动
            if (k && (k.startsWith('sa_mem_') || k.startsWith('sa_secretary_v1')
              || k === KEY_DEVICE)) plainKeys.push(k);
          }
        } catch { /* 枚举失败不阻断水合，明文残留由 clearTraces 账目兜底 */ }
        for (const k of plainKeys) {
          let plain = null;
          try { plain = ls.getItem(k); } catch { plain = null; }
          if (plain === null) continue;
          try {
            if (!cache.has(k)) {
              await plugin.set({ key: k, value: plain });
              cache.set(k, plain);
            } else if (cache.get(k) !== plain) {
              await plugin.set({ key: `${k}_plain_fork`, value: plain });
              noteError(new SaError(ERR.STORAGE_UNAVAILABLE,
                `明文分叉副本已加密隔离到 ${k}_plain_fork（原生版为准，明文已抹除，待人工对账）`));
            }
            try { ls.setItem(k, '0'.repeat(plain.length)); } catch { /* 覆写尽力而为 */ }
            ls.removeItem(k);
          } catch (e) {
            noteError(mapNativeError(e, `明文回迁失败（key=${k}），明文保留未抹`));
          }
        }
      }
      hydrated = true;
    })();
  } else {
    instance.ready = Promise.resolve();
  }
  return instance;
}

function detectEnv() {
  const plugin = globalThis.Capacitor?.Plugins?.SecureStore;
  let ls = null;
  try { ls = globalThis.localStorage ?? null; } catch { ls = null; }
  return {
    nativePlugin: plugin && typeof plugin.get === 'function' && typeof plugin.set === 'function'
      ? plugin : null,
    localStorage: ls,
  };
}

/** 默认单例（自动探测原生插件 / localStorage / 内存）。 */
export const storage = createStorage(detectEnv());

// persist=false 时只生成内存 id 不落盘：库状态未确认（损坏/解密失败）时
// 写 device_id 会覆盖原生原值（评审 E3），确认空库/迁移成功后才许写。
function getOrCreateDeviceId(store, now, { persist = true } = {}) {
  let id = store.get(KEY_DEVICE);
  if (!id) {
    id = newDeviceId(now);
    if (persist && !store._slotError(KEY_DEVICE)) {
      void store.set(KEY_DEVICE, id).catch(() => {});
    }
  }
  return id;
}

// ---------------- v1 → v2 迁移 ----------------

const SOURCE_MAP = {
  '手动': 'manual', '聊天': 'chat-rule', '自动抽取': 'llm-extract',
  chat: 'chat-rule', manual: 'manual', 'chat-rule': 'chat-rule',
  '撤销恢复': 'undo-restore', 'undo-restore': 'undo-restore',
  'llm-extract': 'llm-extract', dream: 'dream', import: 'import',
  sync: 'sync', test: 'test',
};
// confidence 按 source 标定（契约 M4 上限表；迁移不通胀）
const CONF_BY_SOURCE = {
  manual: 0.95, 'undo-restore': 0.95, 'chat-rule': 0.85, test: 0.50, import: 0.70,
  'llm-extract': 0.60, dream: 0.60, sync: 0.60,
};
const KNOWN_SOURCES = new Set(Object.keys(CONF_BY_SOURCE));
const KINDS = new Set(['fact', 'preference', 'relation', 'state', 'rule']);
const STATUSES = new Set(['candidate', 'active', 'superseded', 'expired']);

function dayStr(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function migrateItem(raw, deviceId, now) {
  const text0 = typeof raw?.text === 'string' ? raw.text : '';
  if (!text0.trim()) return null;
  let text = text0;
  const truncated = text.length > STORAGE_LIMITS.maxTextChars;
  if (truncated) text = sliceChars(text, STORAGE_LIMITS.maxTextChars);
  const id = typeof raw.id === 'string' && raw.id && raw.id.length <= MAX_ID_CHARS
    ? raw.id : 'm' + cyrb53(text + (raw.created || now)).slice(0, 10);
  // 迁移套导入清洗口径（评审 E6）：flags 入境重算、不可信来源强制
  // candidate、secret/harmful/state 降级、undo-restore 不按 trusted 保真；
  // 与备份导入唯一差别：v1 是本机旧数据，manual 干净条目保留 verified。
  const mapped = SOURCE_MAP[raw.source];
  const source = mapped || (KNOWN_SOURCES.has(raw.source) ? raw.source : 'unknown');
  const trusted = source === 'manual' || source === 'chat-rule';
  const flags = scanImportedFlags(text, source, trusted);
  if (truncated) flags.push('truncated');
  let status = STATUSES.has(raw.status) ? raw.status : 'candidate';
  if (!trusted && status === 'active') status = 'candidate';
  if (flags.some((f) => ['secret-like', 'harmful-suspect', 'state-fragment'].includes(f))
      && status === 'active') status = 'candidate';
  let cap = CONF_BY_SOURCE[source] ?? 0.50;
  if (source === 'undo-restore') cap = Math.min(cap, 0.60);
  if (flags.includes('secret-like') || flags.includes('absolute-rule')
      || flags.includes('harmful-suspect')) cap = Math.min(cap, 0.5);
  if (flags.includes('state-fragment')) cap = Math.min(cap, 0.6);
  const created = clampFuture(Number.isFinite(raw.created) ? raw.created : now, now);
  const updated = clampFuture(Number.isFinite(raw.updated) ? raw.updated : created, now);
  // valid_until 同入境钳制口径（R3 P1-3）：state 钳 created+7d、
  // 已过期/非法即 expired，不洗永生。
  const validUntil = clampValidUntil(raw.valid_until, {
    created, now, isState: flags.includes('state-fragment'),
  });
  if (validUntil !== null && validUntil <= now
      && (status === 'active' || status === 'candidate')) status = 'expired';
  return {
    id,
    text,
    kind: KINDS.has(raw.kind) ? raw.kind : 'fact',
    source,
    status,
    confidence: cap,
    verified: source === 'manual' && status === 'active' && !flags.includes('secret-like'),
    cluster: null,
    created,
    updated,
    valid_from: created,
    valid_until: validUntil,
    supersedes: null,
    superseded_by: null,
    conflict_with: [],
    evidence: 1,
    evidence_sources: [source],
    evidence_days: [dayStr(created)],
    // 佐证记账种子：迁移入境只记自身来源，via=migrate 不作 trusted 背书
    evidence_ledger: [{ source, day: dayStr(created), via: 'migrate' }],
    hits: Number.isFinite(raw.hits) ? Math.max(0, Math.floor(raw.hits)) : 0,
    last_recalled: null,
    vec: quantizeVecArray(raw.vec),
    flags,
    history: [],
    version: 0, // 下方按 updated 顺序统一赋 Lamport 版本
    origin: deviceId,
    hash: itemHash(text, id),
  };
}

/**
 * v1 原文 → v2 信封（纯变换，不落盘）。墓碑明文在此抹除、只留 hash。
 * 解析失败抛 MIGRATION_FAILED，调用方保证不毁原数据。
 */
export function migrateV1(rawV1, { deviceId, now = Date.now() } = {}) {
  let v1;
  try { v1 = JSON.parse(rawV1); } catch (e) {
    throw new SaError(ERR.MIGRATION_FAILED, 'v1 记忆数据 JSON 解析失败，原数据已保留未动', { cause: e });
  }
  if (!v1 || typeof v1 !== 'object' || !Array.isArray(v1.items)) {
    throw new SaError(ERR.MIGRATION_FAILED, 'v1 记忆数据结构非法（缺 items 数组），原数据已保留未动');
  }
  const db = emptyDb(deviceId || newDeviceId(now), now);
  db.meta.migrated_from = KEY_V1;

  const seen = new Set();
  const tombById = new Map();
  const addTombstone = (id, text, at) => {
    if (!id || tombById.has(id)) return;
    // thash 与 M4 governance textHash 同口径 cyrb53('t:'+normalizeText(text))，
    // 规范化正则须与 governance.normalizeText 逐字一致（集成测试交叉守卫）；
    // 迁移时明文还在，算完 thash 后明文不落盘，防换 id 再蒸馏。
    const thash = text ? cyrb53('t:' + String(text).toLowerCase()
      .replace(/[\s，。、；：？！·…—\-_~`'\"“”‘’《》〈〉【】\[\]（）(){}<>|\\/@#$%^&*+=]+/g, '')) : null;
    tombById.set(id, {
      id, hash: text ? itemHash(text, id) : cyrb53(id),
      ...(thash ? { thash } : {}),
      at: Number.isFinite(at) ? at : now, version: 0, origin: db.device_id,
    });
  };
  for (const t of Array.isArray(v1.tombstones) ? v1.tombstones : []) {
    if (t && typeof t.id === 'string') addTombstone(t.id, typeof t.text === 'string' ? t.text : null, t.at);
  }

  let skipped = 0;
  for (const raw of v1.items) {
    if (raw?.status === 'forgotten') { // forgotten 不落 item，只留墓碑
      addTombstone(raw.id, typeof raw.text === 'string' ? raw.text : null, raw.updated);
      continue;
    }
    const item = migrateItem(raw, db.device_id, now);
    if (!item) { skipped++; continue; }
    if (seen.has(item.id)) { skipped++; continue; }
    seen.add(item.id);
    db.items.push(item);
  }
  // 墓碑胜过同 id item（防复活）
  const before = db.items.length;
  db.items = db.items.filter((i) => !tombById.has(i.id));
  db.tombstones = [...tombById.values()];

  // Lamport 版本按时间序赋予，db.lamport 为最大值
  const ordered = [
    ...db.items.map((i) => ({ ref: i, t: i.updated })),
    ...db.tombstones.map((t) => ({ ref: t, t: t.at })),
  ].sort((a, b) => a.t - b.t);
  ordered.forEach((e, idx) => { e.ref.version = idx + 1; });
  db.lamport = ordered.length;

  pushAudit(db, 'migrate-v1-v2', null,
    `items=${db.items.length} tombstones=${db.tombstones.length} skipped=${skipped} tombstoned_items=${before - db.items.length}`,
    now);
  return db;
}

// ---------------- loadDb / saveDb ----------------

let pruneHook = null;
/**
 * 注册容量回收钩子（M4 prune / 门面组装时注入，避免 M1→M4 循环依赖）。
 * saveDb 超限/quota 时调用一次：hook(db, {maxItems, maxBytes}) 应就地删条目并返回 {removed}。
 */
export function setPruneHook(fn) { pruneHook = typeof fn === 'function' ? fn : null; }

function tryParseSlot(store, key, now) {
  const slotErr = store._slotError(key);
  if (slotErr) return { db: null, raw: null, error: slotErr };
  const raw = store.get(key);
  if (raw === null) return { db: null, raw: null, error: null };
  try { return { db: parseEnvelope(raw, now), raw, error: null }; }
  catch (e) { return { db: null, raw, error: e }; }
}

/**
 * 读 DB：校验 checksum；主槽坏 → 备份槽恢复 → v1 迁移 → 空库 + 显式 error 状态。
 * 原生后端水合未完成时抛 STORAGE_UNAVAILABLE（retryable），防止拿空缓存覆盖真数据；
 * 调用方应先 await storage.ready。
 * @param {{store?: object, now?: number}} [opts] store 仅测试注入用
 */
export function loadDb(opts = {}) {
  const store = opts.store || storage;
  const now = opts.now ?? Date.now();
  if (store.backend === 'sqlite-aesgcm-keystore' && !store._hydrated()) {
    throw new SaError(ERR.STORAGE_UNAVAILABLE,
      '原生安全存储水合未完成，请先 await storage.ready 再读库', { retryable: true });
  }

  const main = tryParseSlot(store, KEY_MAIN, now);
  if (main.db) return main.db;

  const bak = tryParseSlot(store, KEY_BAK, now);
  if (bak.db) {
    const detail = main.error ? `main: ${main.error.code} ${main.error.message}` : 'main missing';
    store._noteError(new SaError(ERR.STORAGE_CORRUPT, `主存储槽损坏，已从备份槽恢复（${detail}）`));
    pushAudit(bak.db, 'storage-recover-backup', null, detail, now);
    void Promise.resolve(store._setForce(KEY_MAIN, bak.raw)).catch(() => {}); // 修复主槽（bak 为完好副本，绕写闸），失败已记 last_error
    return bak.db;
  }

  // v1 迁移（主/备槽均无可用 v2 时）
  const rawV1 = store.get(KEY_V1);
  if (rawV1 !== null) {
    // 迁移前原样备份（已有备份不覆盖，保留最早一份）
    if (store.get(KEY_V1_BACKUP) === null) {
      try { store._setOrThrow(KEY_V1_BACKUP, rawV1); }
      catch (e) {
        throw new SaError(ERR.MIGRATION_FAILED, '迁移前备份 v1 数据失败，已中止迁移且未动原数据', { cause: e });
      }
    }
    const db = migrateV1(rawV1, { deviceId: getOrCreateDeviceId(store, now), now });
    try {
      saveDb(db, { store, now });
    } catch (e) {
      throw new SaError(ERR.MIGRATION_FAILED, '迁移后写入 v2 存储失败，v1 原数据已保留', { cause: e });
    }
    // v2 已落盘：删除 v1 明文（含墓碑明文），并抹除备份里的墓碑明文与 forgotten 条目
    // （被用户忘掉的内容不得以任何槽位残留；其余条目保留供回滚）
    void store.remove(KEY_V1).catch(() => {});
    try {
      const backup = JSON.parse(store.get(KEY_V1_BACKUP) || 'null');
      if (backup && typeof backup === 'object') {
        if (Array.isArray(backup.tombstones)) {
          for (const t of backup.tombstones) if (t) delete t.text;
        }
        if (Array.isArray(backup.items)) {
          backup.items = backup.items.filter((i) => i?.status !== 'forgotten');
        }
        void store.set(KEY_V1_BACKUP, JSON.stringify(backup)).catch(() => {});
      }
    } catch { /* 备份解析失败不阻断迁移完成，原文仍在 */ }
    return db;
  }

  // 全新安装 vs 双槽全坏：后者显式 error + 隔离损坏原文，绝不静默空库。
  // 写闸（评审 E3）：原文隔离成功（双槽 raw 均已入 quarantine）才允许
  // 后续 saveDb 写新库；解密失败拿不到原文时置 writeBlock，saveDb 与
  // 一切写操作显式拒绝，绝不让空库覆盖原生主槽本体。
  const corruptRaw = main.raw ?? bak.raw;
  const slotErr = main.error || bak.error;
  const confirmedEmpty = corruptRaw === null && !slotErr;
  const db = emptyDb(getOrCreateDeviceId(store, now, { persist: confirmedEmpty }), now);
  if (!confirmedEmpty) {
    const msg = slotErr ? `${slotErr.code}: ${slotErr.message}` : 'storage/corrupt: 双槽均不可读';
    db.meta.load_error = msg;
    // 双槽原文分别隔离（主槽 quarantine、备槽 quarantine_bak），不互相覆盖。
    // R3 P0：隔离落盘确认后才开写闸。原生后端 _setForce 是防抖队列
    // promise——同步报 quarantined 会让隔离落盘失败时空库覆盖主槽、
    // quarantine 无原文（双失实测）。故先置 writeBlock，全部隔离
    // promise resolve 后才清闸 + meta.quarantined；任一失败保持
    // writeBlock 明说。同步后端 _setForce 返回 null=已落盘，立即确认。
    const quarantineWrites = [];
    let quarantineSyncFailed = false;
    for (const [key, raw] of [[KEY_QUARANTINE, main.raw], [`${KEY_QUARANTINE}_bak`, bak.raw]]) {
      if (raw === null) continue;
      try {
        const r = store._setForce(key, raw);
        if (r && typeof r.then === 'function') quarantineWrites.push(r);
      } catch (e) {
        quarantineSyncFailed = true;
        store._noteError(new SaError(ERR.STORAGE_CORRUPT,
          `损坏原文隔离失败（${key}），写闸保持关闭：${e.message}`));
      }
    }
    const hasRaw = corruptRaw !== null;
    if (hasRaw && !quarantineSyncFailed && quarantineWrites.length === 0) {
      db.meta.quarantined = true; // 同步后端隔离已落盘确认
      store._setWriteBlock(null);
    } else {
      store._setWriteBlock(hasRaw
        ? `损坏原文隔离未确认落盘，写闸关闭防空库覆盖：${msg}` : msg);
      if (hasRaw && !quarantineSyncFailed) {
        db.meta.quarantine_pending = true;
        Promise.all(quarantineWrites).then(() => {
          db.meta.quarantined = true;
          delete db.meta.quarantine_pending;
          store._setWriteBlock(null); // 隔离原文已确认在场，才许新库覆盖
          store._noteError(new SaError(ERR.STORAGE_CORRUPT,
            `存储损坏原文已隔离确认（quarantine），写闸开启：${msg}`));
        }, (e) => {
          delete db.meta.quarantine_pending;
          store._noteError(new SaError(ERR.STORAGE_CORRUPT,
            `损坏原文隔离落盘失败，写闸保持关闭（原文未隔离，绝不空库覆盖）：${e?.message || e}`));
        });
      }
    }
    const quarantinedNow = db.meta.quarantined === true;
    store._noteError(new SaError(ERR.STORAGE_CORRUPT,
      quarantinedNow
        ? `存储损坏且无可用备份，原文已隔离（quarantine）并以空库启动：${msg}`
        : hasRaw
          ? `存储损坏且无可用备份，原文隔离落盘确认中，确认前写闸关闭：${msg}`
          : `存储损坏且原文读不到（解密失败），已关闭写闸防空库覆盖原生本体：${msg}`));
    pushAudit(db, 'storage-corrupt-empty', null,
      `${msg} quarantined=${quarantinedNow} quarantine_pending=${!!db.meta.quarantine_pending}`, now);
  }
  return db;
}

/**
 * 写 DB：双槽轮换（bak=上一版完好主槽），audit 滚动上限 200。
 * 容量超限（items>2000 或信封>4MB）或后端 quota 时触发 prune hook 回收后重试一次，
 * 再失败抛 STORAGE_QUOTA。原生后端为防抖 write-through，落盘确认用 storage.flush()。
 * @param {object} db v2 信封（就地更新 db.checksum / db.audit 截断）
 * @param {{store?: object, now?: number, limits?: {maxItems?: number, maxBytes?: number}}} [opts]
 */
/**
 * bak 轮换净化（B线 bak 段）：旧主槽进 bak 前剔除——
 * ① 新库墓碑 id 的条目（被忘内容）；② 新库同 id 已改文的旧条目（纠正前
 * 原文）；③ 全部条目 history（可能含旧文）；④ 墓碑 text 字段；
 * ⑤ audit detail 中出现的被剔明文片段。返回重新序列化的信封原文。
 * 代价明说：主槽损坏恢复 bak 时，被忘/被纠正条目不在 bak 里（隐私优先）。
 */
function scrubBakEnvelope(oldDb, newDb) {
  const tombIds = new Set((newDb.tombstones || []).map((t) => t?.id).filter(Boolean));
  const newTextById = new Map((newDb.items || []).map((i) => [i.id, i.text]));
  const forbidden = [];
  const items = [];
  for (const it of oldDb.items || []) {
    const changed = newTextById.has(it.id) && newTextById.get(it.id) !== it.text;
    if (tombIds.has(it.id) || changed) {
      if (typeof it.text === 'string' && it.text) forbidden.push(it.text);
      continue;
    }
    const copy = { ...it, history: [] };
    items.push(copy);
  }
  for (const it of oldDb.items || []) {
    for (const h of it.history || []) {
      for (const v of Object.values(h || {})) {
        if (typeof v === 'string' && v.length >= 4) forbidden.push(v);
      }
    }
  }
  const audit = (oldDb.audit || []).map((a) => {
    if (!a || typeof a.detail !== 'string') return a;
    let detail = a.detail;
    for (const f of forbidden) if (f && detail.includes(f)) detail = detail.split(f).join('[scrubbed]');
    return detail === a.detail ? a : { ...a, detail };
  });
  const bak = {
    ...oldDb,
    items,
    tombstones: (oldDb.tombstones || []).map((t) => {
      if (!t || !('text' in t)) return t;
      const { text: _drop, ...rest } = t;
      return rest;
    }),
    audit,
  };
  return serializeEnvelope(bak);
}

/**
 * 生命周期 prune（R7 arch P1-2）：tombstones/edges/items 总数与
 * 备份入境上限同口径，saveDb 落盘前就地裁剪——merge/sync/forget
 * 累积不再把库长过自家备份入境线（导出可导入不变量的第一道）。
 * 取舍明说：墓碑保最新（version→at）2000 座，防复活窗口即此；
 * edges 保最新 created 2000 条；items 超总数先丢最旧
 * superseded/expired（活条目超额仍走 quota/prune hook 明说，
 * 不在此静默删活记忆）。重复 id 墓碑/重复三元组边去重保新。
 * 裁剪计数记 audit（storage-lifecycle-prune），不静默。
 */
function keepNewest(list, cap, keyOf) {
  if (list.length <= cap) return { list, dropped: 0 };
  const ranked = list.map((x, idx) => ({ x, idx, k: keyOf(x) }))
    .sort((a, b) => (b.k[0] - a.k[0]) || (b.k[1] - a.k[1]) || (b.idx - a.idx));
  const keepIdx = new Set(ranked.slice(0, cap).map((r) => r.idx));
  return { list: list.filter((_, idx) => keepIdx.has(idx)), dropped: list.length - cap };
}
const numOr0 = (v) => (Number.isFinite(v) ? v : 0);
function pruneLifecycle(db, limits, now) {
  const counts = { items: 0, tombstones: 0, edges: 0 };
  // 墓碑重复 id 去重保高 version（同 import 去重口径）
  const tombById = new Map();
  const tombs = [];
  for (const t of db.tombstones) {
    if (!t || typeof t.id !== 'string' || !t.id) { tombs.push(t); continue; }
    const prev = tombById.get(t.id);
    if (!prev) { tombById.set(t.id, t); tombs.push(t); continue; }
    counts.tombstones++;
    if (numOr0(t.version) > numOr0(prev.version)
        || (numOr0(t.version) === numOr0(prev.version) && numOr0(t.at) > numOr0(prev.at))) {
      tombs[tombs.indexOf(prev)] = t;
      tombById.set(t.id, t);
    }
  }
  const tombCap = keepNewest(tombs, limits.maxTombstones,
    (t) => [numOr0(t?.version), numOr0(t?.at)]);
  db.tombstones = tombCap.list;
  counts.tombstones += tombCap.dropped;
  // edges 重复三元组去重保首条（同 sanitizeEdges 口径），再 cap 保最新
  const edgeSeen = new Set();
  const edges = [];
  for (const e of db.edges) {
    if (e && typeof e.from === 'string' && typeof e.to === 'string'
        && typeof e.rel === 'string') {
      const key = `${e.from}\0${e.to}\0${e.rel}`;
      if (edgeSeen.has(key)) { counts.edges++; continue; }
      edgeSeen.add(key);
    }
    edges.push(e);
  }
  const edgeCap = keepNewest(edges, limits.maxEdges, (e) => [numOr0(e?.created), 0]);
  db.edges = edgeCap.list;
  counts.edges += edgeCap.dropped;
  // items 总数超限：只丢最旧非活条目（superseded/expired/未知态）
  if (db.items.length > limits.maxTotalItems) {
    const excess = db.items.length - limits.maxTotalItems;
    const droppable = db.items.map((it, idx) => ({ it, idx }))
      .filter(({ it }) => it?.status !== 'active' && it?.status !== 'candidate')
      .sort((a, b) => (numOr0(a.it?.updated) - numOr0(b.it?.updated))
        || (numOr0(a.it?.version) - numOr0(b.it?.version)) || (a.idx - b.idx));
    const dropIdx = new Set(droppable.slice(0, excess).map((d) => d.idx));
    if (dropIdx.size > 0) {
      db.items = db.items.filter((_, idx) => !dropIdx.has(idx));
      counts.items += dropIdx.size;
    }
  }
  if (counts.items + counts.tombstones + counts.edges > 0) {
    pushAudit(db, 'storage-lifecycle-prune', null,
      `items=${counts.items} tombstones=${counts.tombstones} edges=${counts.edges}`
      + ` caps=${limits.maxTotalItems}/${limits.maxTombstones}/${limits.maxEdges}`, now);
  }
  return counts;
}

export function saveDb(db, opts = {}) {
  const store = opts.store || storage;
  const now = opts.now ?? Date.now();
  const limits = { ...STORAGE_LIMITS, ...(opts.limits || {}) };
  assertEnvelopeShape(db);
  if (store.backend === 'sqlite-aesgcm-keystore' && !store._hydrated()) {
    throw new SaError(ERR.STORAGE_UNAVAILABLE,
      '原生安全存储水合未完成，拒绝写库以防覆盖真数据', { retryable: true });
  }
  // 写闸（评审 E3）：load_error 且原文未隔离时拒绝一切写库（fail-closed
  // 到写路径）；隔离成功（meta.quarantined）后才允许以新库覆盖，原文
  // 在 quarantine 保留对账。store 级 writeBlock 同样拦（防换 db 对象绕过）。
  const block = typeof store._writeBlock === 'function' ? store._writeBlock() : null;
  if (block || (db.meta?.load_error && !db.meta?.quarantined)) {
    throw new SaError(ERR.STORAGE_CORRUPT,
      `存储损坏未隔离，拒绝写库防空库覆盖原生本体（${block?.reason || db.meta.load_error}）：`
      + '请重启重试，或经清痕/恢复流程处理后再写');
  }
  if (db.meta?.load_error && db.meta?.quarantined) {
    db.meta.recovered_load_error = db.meta.load_error;
    delete db.meta.load_error;
    delete db.meta.quarantined;
  }
  if (db.audit.length > limits.auditCap) db.audit.splice(0, db.audit.length - limits.auditCap);

  let pruned = false;
  const tryPrune = () => {
    if (pruned || !pruneHook) return false;
    pruned = true;
    const r = pruneHook(db, { maxItems: limits.maxItems, maxBytes: limits.maxBytes });
    pushAudit(db, 'storage-prune', null, `removed=${r?.removed ?? '?'}`, now);
    return true;
  };

  for (;;) {
    // R7 P1-2 生命周期上限与入境对齐；prune hook 删条留墓碑后
    // 重试轮同样复裁，落盘信封恒在入境线内。
    pruneLifecycle(db, limits, now);
    const raw = serializeEnvelope(db);
    const liveCount = db.items.reduce(
      (n, i) => n + (i.status === 'active' || i.status === 'candidate' ? 1 : 0), 0);
    const bytes = utf8Len(raw);
    if (liveCount > limits.maxItems || bytes > limits.maxBytes) {
      if (tryPrune()) continue;
      throw new SaError(ERR.STORAGE_QUOTA,
        `记忆库超容量上限（active+candidate=${liveCount}/${limits.maxItems}，信封=${bytes}/${limits.maxBytes}B），`
        + (pruneHook ? 'prune 回收后仍超限' : '未注册 prune hook 无法自动回收'));
    }
    try {
      // 轮换：仅当现主槽完好时才覆盖 bak（主槽已坏时保留旧 bak 这个最后完好版本）。
      // bak 写入失败（配额紧时双槽翻倍占用）不拖死主槽保存：降级明说，主槽优先落盘。
      // B线 bak 段（评审 E8）：bak 不得保留被忘/被纠正的旧明文——轮换前按
      // 新库墓碑与改文剔除（scrubBakEnvelope），「忘掉」是真清痕不是逻辑删除。
      const curMain = tryParseSlot(store, KEY_MAIN, now);
      if (curMain.db && curMain.raw !== raw) {
        try { store._setOrThrow(KEY_BAK, scrubBakEnvelope(curMain.db, db)); }
        catch (e) {
          store._noteError(new SaError(e.code || ERR.STORAGE_UNAVAILABLE,
            `备份槽轮换失败（主槽继续保存，bak 保持旧版）：${e.message}`));
        }
      }
      store._setOrThrow(KEY_MAIN, raw);
      return;
    } catch (e) {
      if (e instanceof SaError && e.code === ERR.STORAGE_QUOTA && tryPrune()) continue;
      throw e;
    }
  }
}

// ---------------- 导出 / 导入 ----------------

// 导出纵深（R6 安全席 E3 + R7 安全席 N3）：白名单导出为第一层——
// 信封外字段（植入的 auth/cookie/session 等）根本不进备份；
// 白名单字段再验值类型（N3）：evidence:{otp…}/text:{…}/cluster:{pin}
// 等非标量不原样导出，清洗/丢弃并计数（meta.export_trimmed.
// sanitized_fields），保证不靠剔除正则的覆盖面；stripSecrets
// 扩正则 + 全字符串 redact 为第二层；device_id 与条目 origin
// （=设备标识）不随备份外发，正文/audit 里出现的本机 device_id
// 子串一并抹除。导入侧容忍 device_id 缺失、保留本机 id（旧备份带
// device_id 时同样忽略，不克隆身份）。
// otp/pin/seed/private 用词界锚定：superseded_by 含 "seed" 子串
// 不得误伤（(^|_)seed(_|$) 不命中 superseded）。
const SECRET_KEY_RE = /key|token|secret|password|passwd|pwd|credential|auth|authorization|cookie|session|bearer|(^|_)(otp|pin|seed|private)(_|$)/i;
const DEVICE_ID_PLACEHOLDER = 'exported-device';

function stripSecrets(value, deviceId) {
  if (typeof value === 'string') {
    let s = redact(value);
    if (deviceId && s.includes(deviceId)) s = s.split(deviceId).join(DEVICE_ID_PLACEHOLDER);
    return s;
  }
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v, deviceId));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY_RE.test(k)) continue;
      out[k] = stripSecrets(v, deviceId);
    }
    return out;
  }
  return value;
}

const isPlainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- 导出值类型收口（N3）：present-but-invalid 计入 bad.n 明说 ----
function expStr(v, max, bad) {
  if (typeof v !== 'string') {
    if (v !== undefined && v !== null) bad.n++;
    return undefined;
  }
  if (v.length > max) { bad.n++; return sliceChars(v, max); }
  return v;
}
function expStrOrNull(v, max, bad) {
  if (v === null || v === undefined) return null;
  return expStr(v, max, bad) ?? null;
}
function expNum(v, bad) {
  if (Number.isFinite(v)) return v;
  if (v !== undefined && v !== null) bad.n++;
  return undefined;
}
function expInt(v, min, max, bad) {
  const n = expNum(v, bad);
  if (n === undefined) return undefined;
  const clamped = Math.min(max, Math.max(min, Math.floor(n)));
  if (clamped !== n) bad.n++;
  return clamped;
}
function expTime(v, now, bad) {
  const n = expNum(v, bad);
  if (n === undefined) return undefined;
  const clamped = clampFuture(n, now);
  if (clamped !== n) bad.n++;
  return clamped;
}
function expStrArr(v, maxItems, maxChars, bad) {
  if (!Array.isArray(v)) {
    if (v !== undefined && v !== null) bad.n++;
    return [];
  }
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') { bad.n++; continue; }
    if (out.length >= maxItems) { bad.n++; continue; }
    out.push(x.length > maxChars ? (bad.n++, sliceChars(x, maxChars)) : x);
  }
  return out;
}
function expValidUntil(v, now, bad) {
  if (v === null || v === undefined) return null;
  if (v === 0) return 0; // 已过期标记保真
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
    bad.n++;
    return 0; // 非标量/非法时效 fail-closed 按已过期，绝不洗成 null 永生
  }
  const cap = now + VALID_UNTIL_MAX_HORIZON_MS;
  if (v > cap) { bad.n++; return cap; }
  return v;
}

function exportItemShape(it, now, bad) {
  if (!isPlainObj(it)) { bad.n++; return null; }
  const id = typeof it.id === 'string' && it.id && it.id.length <= MAX_ID_CHARS
    ? it.id : null;
  if (!id || typeof it.text !== 'string' || !it.text.trim()) { bad.n++; return null; }
  let text = it.text;
  if (text.length > STORAGE_LIMITS.maxTextChars) {
    bad.n++;
    text = sliceChars(text, STORAGE_LIMITS.maxTextChars); // 不劈代理对
  }
  const out = { id, text };
  const put = (k, v) => { if (v !== undefined) out[k] = v; };
  put('kind', expStr(it.kind, 64, bad));
  put('source', expStr(it.source, 64, bad));
  put('status', expStr(it.status, 64, bad));
  const conf = expNum(it.confidence, bad);
  if (conf !== undefined) out.confidence = Math.min(1, Math.max(0, conf));
  if (typeof it.verified === 'boolean') out.verified = it.verified;
  else if (it.verified !== undefined && it.verified !== null) bad.n++;
  out.cluster = expStrOrNull(it.cluster, 128, bad);
  put('created', expTime(it.created, now, bad));
  put('updated', expTime(it.updated, now, bad));
  put('valid_from', expTime(it.valid_from, now, bad));
  out.valid_until = expValidUntil(it.valid_until, now, bad);
  out.supersedes = expStrOrNull(it.supersedes, MAX_ID_CHARS, bad);
  out.superseded_by = expStrOrNull(it.superseded_by, MAX_ID_CHARS, bad);
  out.conflict_with = expStrArr(it.conflict_with, 16, MAX_ID_CHARS, bad);
  put('evidence', expInt(it.evidence, 0, MAX_HITS, bad));
  out.evidence_sources = expStrArr(it.evidence_sources, 16, 64, bad);
  out.evidence_days = expStrArr(it.evidence_days, 64, 32, bad);
  put('hits', expInt(it.hits, 0, MAX_HITS, bad));
  out.last_recalled = it.last_recalled === null || it.last_recalled === undefined
    ? null : (expTime(it.last_recalled, now, bad) ?? null);
  out.flags = expStrArr(it.flags, 16, 64, bad);
  out.version = expInt(it.version, 0, Number.MAX_SAFE_INTEGER, bad) ?? 0;
  put('hash', expStr(it.hash, 64, bad));
  // origin 不导出（设备标识）；vec 严格形状校验，非法丢弃待懒重嵌
  out.vec = sanitizeVecShape(it.vec);
  if (it.vec !== null && it.vec !== undefined && !out.vec) bad.n++;
  if (Array.isArray(it.history)) {
    const entries = [];
    for (const h of it.history) {
      if (!isPlainObj(h) || typeof h.text !== 'string') { bad.n++; continue; }
      const entry = {
        text: h.text.length > STORAGE_LIMITS.maxTextChars
          ? (bad.n++, sliceChars(h.text, STORAGE_LIMITS.maxTextChars)) : h.text,
      };
      const at = expTime(h.at, now, bad);
      if (at !== undefined) entry.at = at;
      const by = expStr(h.by, 64, bad);
      if (by !== undefined) entry.by = by;
      entries.push(entry);
    }
    if (entries.length > STORAGE_LIMITS.historyCap) {
      bad.n += entries.length - STORAGE_LIMITS.historyCap;
    }
    out.history = entries.slice(-STORAGE_LIMITS.historyCap);
  } else {
    if (it.history !== undefined && it.history !== null) bad.n++;
    out.history = [];
  }
  if (Array.isArray(it.evidence_ledger)) {
    const entries = [];
    for (const e of it.evidence_ledger) {
      if (!isPlainObj(e)) { bad.n++; continue; }
      const entry = {};
      for (const k of ['source', 'day', 'via', 'thash']) {
        const v = expStr(e[k], 64, bad);
        if (v !== undefined) entry[k] = v;
      }
      entries.push(entry);
    }
    if (entries.length > 32) bad.n += entries.length - 32;
    out.evidence_ledger = entries.slice(-32);
  } else {
    if (it.evidence_ledger !== undefined && it.evidence_ledger !== null) bad.n++;
    out.evidence_ledger = [];
  }
  return out;
}

function exportShape(db, now, trimmed, bad) {
  const items = [];
  for (const it of db.items) {
    const shaped = exportItemShape(it, now, bad);
    if (shaped) items.push(shaped); else trimmed.items++;
  }
  const tombstones = [];
  for (const t of db.tombstones) {
    if (!isPlainObj(t) || typeof t.id !== 'string' || !t.id
        || t.id.length > MAX_ID_CHARS) { bad.n++; trimmed.tombstones++; continue; }
    const out = { id: t.id };
    const hash = expStr(t.hash, 64, bad);
    if (hash !== undefined) out.hash = hash;
    const thash = expStr(t.thash, 64, bad);
    if (thash !== undefined) out.thash = thash;
    out.at = expTime(t.at, now, bad) ?? now;
    out.version = expInt(t.version, 0, Number.MAX_SAFE_INTEGER, bad) ?? 0;
    tombstones.push(out); // 无明文 text、无 origin
  }
  const edges = [];
  for (const e of db.edges) {
    if (!isPlainObj(e) || typeof e.from !== 'string' || typeof e.to !== 'string'
        || typeof e.rel !== 'string') { bad.n++; trimmed.edges++; continue; }
    const out = { from: e.from, to: e.to, rel: e.rel };
    const created = expNum(e.created, bad);
    if (created !== undefined) out.created = created;
    edges.push(out);
  }
  const audit = [];
  for (const a of db.audit) {
    if (!isPlainObj(a)) { bad.n++; trimmed.audit++; continue; }
    const out = {};
    const at = expNum(a.at, bad);
    if (at !== undefined) out.at = at;
    const op = expStr(a.op, 64, bad);
    if (op !== undefined) out.op = op;
    out.id = expStrOrNull(a.id, MAX_ID_CHARS, bad);
    out.detail = expStrOrNull(a.detail, 1000, bad);
    audit.push(out);
  }
  const metaIn = isPlainObj(db.meta) ? db.meta : {};
  if (db.meta !== undefined && db.meta !== null && !isPlainObj(db.meta)) bad.n++;
  const meta = {
    created_at: Number.isFinite(metaIn.created_at) ? metaIn.created_at
      : (metaIn.created_at == null ? null : (bad.n++, null)),
    migrated_from: expStrOrNull(metaIn.migrated_from, 64, bad),
    last_govern_at: Number.isFinite(metaIn.last_govern_at) ? metaIn.last_govern_at
      : (metaIn.last_govern_at == null ? null : (bad.n++, null)),
  };
  return {
    schema: 2,
    // device_id / checksum 不进备份
    lamport: expInt(db.lamport, 0, LAMPORT_ABSOLUTE_MAX, bad) ?? 0,
    items,
    tombstones,
    edges,
    audit,
    meta,
  };
}

// 导出 payload 目标留回导入信封膨胀余量（origin/device_id/audit
// 等入境补齐字段）：自家备份 replace 回空库时 saveDb 信封不超
// 4MiB，往返不变量在字节面同样成立。
const EXPORT_REIMPORT_HEADROOM_BYTES = 256 * 1024;
const ITEM_KEEP_RANK = { active: 0, candidate: 1, superseded: 2, expired: 3 };
const itemKeepRank = (it) => ITEM_KEEP_RANK[it.status] ?? 4;

/**
 * 导出备份：JSON + schema + checksum，不含凭据字段、secret 原文与
 * device_id（白名单+值类型收口 + 字段深剔除 + 全字符串 redact，
 * 墓碑无明文）。被 redact 的条目回导入时 hash 按脱敏文本重算，
 * secret 本体不恢复——这是刻意的不可逆。记忆明文本身随备份导出
 * （功能本身），保管警告归 UI 文案。
 *
 * 往返不变量（R7 arch P1-2）：任意可达 DB 状态 export→import
 * （replace 回空库 / merge 回本机）必通。saveDb 生命周期 prune
 * 已把库压在入境线内；存量超限库（旧版累积/直构造对象）导出
 * 当场自检裁剪到入境线内，裁剪数记 meta.export_trimmed 并经
 * previewBackup counts.trimmed / import audit 明说，绝不产出
 * 「可导出不可导入」的备份。裁剪序（保核心、舍可再生）：
 * audit → history/ledger（入境重种子）→ vec（懒重嵌）→
 * 最旧 edges → 最旧墓碑（防复活窗口保最新 2000）→
 * expired/superseded/candidate/active 最旧条目。
 * version 超空库入境窗（>1e6）时保序重编号，计数明说。
 * 自检仍超限（理论不可达）抛 STORAGE_QUOTA 当场明说不可恢复，
 * 不产出坏备份。
 * 格式：{kind:'sa-memory-backup', schema:2, exported_at, checksum, payload:<信封JSON串>}
 */
export function exportBackup(db, opts = {}) {
  assertEnvelopeShape(db);
  const now = opts.now ?? Date.now();
  const trimmed = {
    items: 0, live_items: 0, tombstones: 0, edges: 0, audit: 0,
    history_entries: 0, evidence_ledger_entries: 0, vec: 0,
    version_renumbered: 0,
  };
  const bad = { n: 0 };
  const clean = stripSecrets(exportShape(db, now, trimmed, bad),
    typeof db.device_id === 'string' && db.device_id ? db.device_id : null);

  // 重复 id 去重保高 version（与入境同判法，raw 条数先压线内）
  const dedupItems = dedupeById(clean.items, 'updated');
  trimmed.items += dedupItems.dropped;
  clean.items = dedupItems.list;
  const dedupTombs = dedupeById(clean.tombstones, 'at');
  trimmed.tombstones += dedupTombs.dropped;
  clean.tombstones = dedupTombs.list;

  // 条数上限裁剪：items 保活条目+最新，墓碑保最新（防复活窗口）
  if (clean.items.length > BACKUP_LIMITS.maxItems) {
    const ranked = clean.items.map((it, idx) => ({ it, idx }))
      .sort((a, b) => (itemKeepRank(a.it) - itemKeepRank(b.it))
        || (numOr0(b.it.updated) - numOr0(a.it.updated))
        || (numOr0(b.it.version) - numOr0(a.it.version)) || (b.idx - a.idx));
    const keepIdx = new Set(ranked.slice(0, BACKUP_LIMITS.maxItems).map((r) => r.idx));
    for (const [idx, it] of clean.items.entries()) {
      if (!keepIdx.has(idx)) {
        trimmed.items++;
        if (it.status === 'active' || it.status === 'candidate') trimmed.live_items++;
      }
    }
    clean.items = clean.items.filter((_, idx) => keepIdx.has(idx));
  }
  const tombCap = keepNewest(clean.tombstones, BACKUP_LIMITS.maxTombstones,
    (t) => [numOr0(t.version), numOr0(t.at)]);
  trimmed.tombstones += tombCap.dropped;
  clean.tombstones = tombCap.list;
  // edges 与入境同判法（rel 白名单/禁自环/悬空/去重）后 cap 保最新
  const liveIds = new Set(clean.items.map((i) => i.id));
  const saneEdges = sanitizeEdges(clean.edges, liveIds, now);
  trimmed.edges += clean.edges.length - saneEdges.length;
  const edgeCap = keepNewest(saneEdges, BACKUP_LIMITS.maxEdges,
    (e) => [numOr0(e.created), 0]);
  trimmed.edges += edgeCap.dropped;
  clean.edges = edgeCap.list;
  if (clean.audit.length > STORAGE_LIMITS.auditCap) {
    trimmed.audit += clean.audit.length - STORAGE_LIMITS.auditCap;
    clean.audit = clean.audit.slice(-STORAGE_LIMITS.auditCap);
  }

  // version 保序重编号：超空库入境窗（本地时钟 0 + 1e6）时压缩
  // 到 1..n，相对序不变，空库 restore 不被 version 上限拒条。
  let maxVersion = 0;
  for (const x of [...clean.items, ...clean.tombstones]) {
    if (numOr0(x.version) > maxVersion) maxVersion = numOr0(x.version);
  }
  if (maxVersion > LAMPORT_MAX_SKEW) {
    const versions = [...new Set(
      [...clean.items, ...clean.tombstones].map((x) => numOr0(x.version)))]
      .sort((a, b) => a - b);
    const remap = new Map(versions.map((v, i) => [v, v === 0 ? 0 : i + (versions[0] === 0 ? 0 : 1)]));
    for (const x of [...clean.items, ...clean.tombstones]) {
      const mapped = remap.get(numOr0(x.version));
      if (mapped !== numOr0(x.version)) trimmed.version_renumbered++;
      if (x.version !== undefined) x.version = mapped;
    }
    maxVersion = Math.max(0, ...remap.values());
    clean.lamport = maxVersion;
  } else if (clean.lamport > LAMPORT_MAX_SKEW) {
    clean.lamport = maxVersion;
  }

  // 字节自检：payload 压到入境上限内（含回导入余量），逐级舍弃
  const syncTrimmedMeta = () => {
    const total = Object.values(trimmed).reduce((n, v) => n + v, 0) + bad.n;
    if (total > 0) {
      clean.meta.export_trimmed = { ...trimmed, sanitized_fields: bad.n };
    } else {
      delete clean.meta.export_trimmed;
    }
  };
  const targetBytes = BACKUP_LIMITS.maxPayloadBytes - EXPORT_REIMPORT_HEADROOM_BYTES;
  const measure = () => { syncTrimmedMeta(); return JSON.stringify(clean); };
  let payload = measure();
  const overTarget = () => utf8Len(payload) > targetBytes;
  if (overTarget() && clean.audit.length > 0) {
    trimmed.audit += clean.audit.length;
    clean.audit = [];
    payload = measure();
  }
  if (overTarget()) {
    for (const it of clean.items) {
      trimmed.history_entries += it.history.length;
      trimmed.evidence_ledger_entries += it.evidence_ledger.length;
      it.history = [];
      it.evidence_ledger = [];
    }
    payload = measure();
  }
  if (overTarget()) {
    for (const it of clean.items) {
      if (it.vec) { trimmed.vec++; it.vec = null; }
    }
    payload = measure();
  }
  // 批量舍弃：按单元素字节估算一次丢够 excess，避免逐条重序列化
  const shedBatch = (list, dropOrderIdx) => {
    const excess = utf8Len(payload) - targetBytes;
    const dropIdx = new Set();
    let freed = 0;
    for (const idx of dropOrderIdx) {
      if (freed >= excess) break;
      dropIdx.add(idx);
      freed += utf8Len(JSON.stringify(list[idx])) + 1;
    }
    return { list: list.filter((_, idx) => !dropIdx.has(idx)), dropped: dropIdx.size };
  };
  const shedUntilFit = (getList, setList, orderOf, countKey, onDrop) => {
    for (let round = 0; round < 4 && overTarget() && getList().length > 0; round++) {
      const list = getList();
      const order = list.map((x, idx) => ({ x, idx })).sort(orderOf).map((r) => r.idx);
      const { list: next, dropped } = shedBatch(list, order);
      if (onDrop) onDrop(list, next);
      trimmed[countKey] += dropped;
      setList(next);
      payload = measure();
    }
  };
  shedUntilFit(() => clean.edges, (v) => { clean.edges = v; },
    (a, b) => (numOr0(a.x.created) - numOr0(b.x.created)) || (a.idx - b.idx), 'edges');
  shedUntilFit(() => clean.tombstones, (v) => { clean.tombstones = v; },
    (a, b) => (numOr0(a.x.version) - numOr0(b.x.version))
      || (numOr0(a.x.at) - numOr0(b.x.at)) || (a.idx - b.idx), 'tombstones');
  shedUntilFit(() => clean.items, (v) => { clean.items = v; },
    (a, b) => (itemKeepRank(b.x) - itemKeepRank(a.x))
      || (numOr0(a.x.updated) - numOr0(b.x.updated))
      || (numOr0(a.x.version) - numOr0(b.x.version)) || (a.idx - b.idx), 'items',
    (before, after) => {
      const kept = new Set(after);
      for (const it of before) {
        if (!kept.has(it) && (it.status === 'active' || it.status === 'candidate')) {
          trimmed.live_items++;
        }
      }
    });

  // 终检：仍超入境线即当场明说不可恢复，绝不产出坏备份
  if (clean.items.length > BACKUP_LIMITS.maxItems
      || clean.tombstones.length > BACKUP_LIMITS.maxTombstones
      || clean.edges.length > BACKUP_LIMITS.maxEdges
      || utf8Len(payload) > BACKUP_LIMITS.maxPayloadBytes) {
    throw new SaError(ERR.STORAGE_QUOTA,
      '导出自检失败：备份仍超过入境上限（条数/字节），已拒绝产出不可恢复的备份；'
      + '请先在记忆库中清理条目后重试');
  }
  const outer = {
    kind: 'sa-memory-backup',
    schema: 2,
    exported_at: now,
    checksum: cyrb53(payload),
    payload,
  };
  // soul 段（2026-12-26）：形象/人设/系统提示词覆盖/亲密度随备份
  // 一并完整，独立字符串字段 + 独立 checksum，老版本忽略未知字段
  // 只导记忆。记忆优先：soul 按外层入境帽剩余预算裁剪（计数随段
  // 旅行明说）；裁到只剩文本仍超则抛错让用户先清理再导，绝不
  // 静默产出缺 soul 的「完整备份」。
  if (opts.soul) {
    const { soul: cleanSoul, invalid } = sanitizeSoul(opts.soul);
    if (cleanSoul) {
      if (invalid > 0) {
        const prev = cleanSoul.meta?.trimmed || {};
        cleanSoul.meta = { trimmed: { generated_images: 0, user_images: 0,
          custom_personas: 0, all: 0, ...prev,
          invalid: (prev.invalid || 0) + invalid } };
      }
      const baseBytes = utf8Len(JSON.stringify(outer));
      // soul 字符串进外层 JSON 转义膨胀（文本引号/反斜杠翻倍，
      // base64 几乎无转义），预算按 0.9 系数留余量，终检再验。
      const budget = Math.floor(
        (BACKUP_MAX_OUTER_BYTES - baseBytes - 4096) * 0.9);
      const { soul: fitted } = trimSoulToBudget(cleanSoul, Math.max(0, budget));
      if (!fitted) {
        throw new SaError(ERR.STORAGE_QUOTA,
          '导出没成：记忆本身已接近备份上限，形象人设（soul）放不进同一份备份；'
          + '现有数据没动。先清理一些旧记忆或旧生成图，再重新导出',
          { retryable: true });
      }
      const soulStr = JSON.stringify(fitted);
      outer.soul = soulStr;
      outer.soul_checksum = cyrb53(soulStr);
    }
  }
  const text = JSON.stringify(outer);
  // 导出完整性自检（checksum 回读）：产出当场按入境同一管线解析
  // 校验，条数/soul 对不上就抛可重试错误，绝不把坏备份交到用户
  // 手里让他卸载后才发现。UI 另做文件落盘回读（settings-backup）。
  try {
    const check = parseBackupFull(text);
    if (check.db.items.length !== clean.items.length
        || check.db.tombstones.length !== clean.tombstones.length
        || check.db.edges.length !== clean.edges.length
        || (outer.soul && !check.soul)) {
      throw new Error('export self-check count mismatch');
    }
  } catch (e) {
    throw new SaError(ERR.STORAGE_UNAVAILABLE,
      '导出自检没通过（备份完整性校验失败），没有产出备份文件；'
      + '现有记忆没动，重启 App 后重新导出再试',
      { retryable: true, cause: e });
  }
  return text;
}

const CONF_CAP = {
  manual: 0.95, 'undo-restore': 0.95, 'chat-rule': 0.85, test: 0.85, import: 0.70,
  'llm-extract': 0.60, dream: 0.60, sync: 0.60,
};
// 状态保真口径（评审 P0-3，明说）：只有 manual/chat-rule 的 active 随
// 备份恢复保留（跨设备保真靠 source 本身，文件被攻陷=失守，属既定信任
// 边界）；但 verified 永不随入境——远端/文件自报 verified 不作数，本机
// 面板确认（approve/correct）才 verified。undo-restore 是本机用户意志
// 枚举，入境一律不可信：强制 candidate + verified=false + conf≤0.6，
// 且不删本机墓碑（见 importBackup merge 墓碑防复活对 undo-restore 特判）。
const TRUSTED_IMPORT_SOURCES = new Set(['manual', 'chat-rule']);
// flags 入境重算（不信文件自报）：secret/absolute/injection/state 判据
// 全走 M8 单一真相源（R3 判据镜像收敛，旧 IMPORT_* 镜像已删）。
function scanImportedFlags(text, source, trusted) {
  const flags = [];
  if (isSecretLike(text)) flags.push('secret-like');
  if (!trusted && ABSOLUTE_RULE_RE.test(text)) flags.push('absolute-rule');
  if (INJECTION_RE.test(text)) flags.push('harmful-suspect');
  if (STATE_FRAGMENT_RE.test(text)) flags.push('state-fragment');
  return flags;
}

// valid_until 入境钳制（R3 P1-3 + R7 arch P2，三入口同口径）：
//   state-fragment 钳 created+7d（且不超 now+7d，防 created 伪造未来）；
//   非 state 合法时效窗口最远 now+5 年（VALID_UNTIL_MAX_HORIZON_MS，
//   证件/合同类长时效够用），+10 年远期钳到窗口界不落库；
//   已过期入境即 expired（不靠启动 govern 才修，list 窗口期不撒谎）；
//   非法值（0/负数/字符串/NaN 等在场但不可用）按已过期处理，
//   绝不洗成 null 永生；缺失（null/undefined）才为 null（state 除外）。
const STATE_FRAGMENT_TTL_MS = 7 * 86400e3;
function clampValidUntil(rawVu, { created, now, isState }) {
  const stateCap = Math.min(created + STATE_FRAGMENT_TTL_MS, now + STATE_FRAGMENT_TTL_MS);
  if (rawVu === null || rawVu === undefined) {
    return isState ? stateCap : null;
  }
  if (typeof rawVu !== 'number' || !Number.isFinite(rawVu) || rawVu <= 0) {
    return now; // 非法在场值 = 已过期（调用方据 vu<=now 置 expired）
  }
  return isState ? Math.min(rawVu, stateCap)
    : Math.min(rawVu, now + VALID_UNTIL_MAX_HORIZON_MS);
}

/**
 * 导入条目白名单清洗：字段逐个校验、confidence 按 source 钳制、不可信来源强制
 * candidate、flags 入境重算、evidence 钳 1 且佐证日只记导入日（转正资格不随
 * 备份文件旅行，评审 P0-2/E2）。manual active 亦须过 secret 复扫，命中降
 * candidate。hash 重算不信任文件。非法条目返回 null。
 */
// 返回清洗后 item；非法返回 null；version 超入境上限返回 {__overCap:true}
// 哨兵供 importBackup 单独计数明说（拒绝而非钳制，防毒条目混入裁决）。
function sanitizeImportedItem(raw, now, versionCap = LAMPORT_ABSOLUTE_MAX) {
  if (!raw || typeof raw.id !== 'string' || !raw.id || raw.id.length > MAX_ID_CHARS
      || typeof raw.text !== 'string' || !raw.text.trim()) return null;
  const version = Math.max(0, Math.floor(Number.isFinite(raw.version) ? raw.version : 0));
  if (version > versionCap) return { __overCap: true };
  let text = raw.text;
  const truncated = text.length > STORAGE_LIMITS.maxTextChars;
  if (truncated) text = text.slice(0, STORAGE_LIMITS.maxTextChars);
  const mapped = SOURCE_MAP[raw.source];
  const source = mapped || (KNOWN_SOURCES.has(raw.source) ? raw.source : 'unknown');
  const trusted = TRUSTED_IMPORT_SOURCES.has(source);
  const flags = scanImportedFlags(text, source, trusted);
  if (truncated) flags.push('truncated');
  let status = STATUSES.has(raw.status) ? raw.status : 'candidate';
  if (!trusted && status === 'active') status = 'candidate';
  // secret/harmful/state 强制 candidate（manual 自报 verified 也不豁免 secret 复扫）
  if (flags.some((f) => ['secret-like', 'harmful-suspect', 'state-fragment'].includes(f))
      && status === 'active') status = 'candidate';
  let cap = CONF_CAP[source] ?? 0.50;
  if (source === 'undo-restore') cap = Math.min(cap, 0.60); // 入境不可信，见上口径
  if (flags.includes('secret-like') || flags.includes('absolute-rule')
      || flags.includes('harmful-suspect')) cap = Math.min(cap, 0.5);
  if (flags.includes('state-fragment')) cap = Math.min(cap, 0.6);
  // 未来时间钳制（R6 P2-5）：created/updated/valid_from/last_recalled/
  // history.at 超 now+3h 钳界，防 +10 年条目污染排序与时效判断。
  const created = clampFuture(Number.isFinite(raw.created) ? raw.created : now, now);
  const validUntil = clampValidUntil(raw.valid_until, {
    created, now, isState: flags.includes('state-fragment'),
  });
  // 已过期（含非法 vu 按过期）入境即 expired；superseded 保持原态
  if (validUntil !== null && validUntil <= now
      && (status === 'active' || status === 'candidate')) status = 'expired';
  const vec = sanitizeVecShape(raw.vec); // dim/d 一致性校验，非法丢弃待懒重嵌
  const num = (v, dflt) => (Number.isFinite(v) ? v : dflt);
  return {
    id: raw.id,
    text,
    kind: KINDS.has(raw.kind) ? raw.kind : 'fact',
    source,
    status,
    confidence: Math.min(cap, Math.max(0, num(raw.confidence, cap))),
    verified: false, // verified 不随入境，本机确认才 verified（见上口径）
    cluster: typeof raw.cluster === 'string' ? raw.cluster.slice(0, 128) : null,
    created,
    updated: clampFuture(num(raw.updated, created), now),
    valid_from: clampFuture(num(raw.valid_from, created), now),
    valid_until: validUntil,
    supersedes: typeof raw.supersedes === 'string' && raw.supersedes.length <= MAX_ID_CHARS
      ? raw.supersedes : null,
    superseded_by: typeof raw.superseded_by === 'string' && raw.superseded_by.length <= MAX_ID_CHARS
      ? raw.superseded_by : null,
    conflict_with: Array.isArray(raw.conflict_with)
      ? raw.conflict_with.filter((x) => typeof x === 'string' && x.length <= MAX_ID_CHARS).slice(0, 16) : [],
    // 佐证入境归一：自报 evidence/evidence_days/evidence_sources/ledger
    // 全不采信，只记自身来源一条记账（via=import 不作 trusted 背书）
    evidence: 1,
    evidence_sources: [source],
    evidence_days: [dayStr(now)],
    evidence_ledger: [{ source, day: dayStr(now), via: 'import' }],
    hits: Math.min(MAX_HITS, Math.max(0, Math.floor(num(raw.hits, 0)))),
    last_recalled: Number.isFinite(raw.last_recalled)
      ? clampFuture(raw.last_recalled, now) : null,
    vec,
    flags,
    history: Array.isArray(raw.history)
      ? raw.history.filter((h) => h && typeof h.text === 'string')
        .slice(-STORAGE_LIMITS.historyCap)
        .map((h) => ({ text: sliceChars(h.text, STORAGE_LIMITS.maxTextChars), at: clampFuture(num(h.at, now), now), by: String(h.by ?? 'import') }))
      : [],
    version,
    origin: typeof raw.origin === 'string' && raw.origin ? raw.origin.slice(0, 64) : 'import',
    hash: itemHash(text, raw.id),
  };
}

function sanitizeImportedTombstone(raw, now, versionCap = LAMPORT_ABSOLUTE_MAX) {
  if (!raw || typeof raw.id !== 'string' || !raw.id || raw.id.length > MAX_ID_CHARS) return null;
  const version = Math.max(0, Math.floor(Number.isFinite(raw.version) ? raw.version : 0));
  if (version > versionCap) return { __overCap: true };
  return {
    id: raw.id,
    hash: typeof raw.hash === 'string' && raw.hash
      ? raw.hash.slice(0, 64)
      : (typeof raw.text === 'string' ? itemHash(raw.text, raw.id) : cyrb53(raw.id)),
    at: clampFuture(Number.isFinite(raw.at) ? raw.at : now, now),
    version,
    origin: typeof raw.origin === 'string' && raw.origin ? raw.origin.slice(0, 64) : 'import',
    ...(typeof raw.thash === 'string' && /^[0-9a-f]{8,64}$/.test(raw.thash)
      ? { thash: raw.thash } : {}),
    // 明文 text 永不落盘
  };
}

// ---------------- 备份入境：解析上限 / 清洗管线 / preview / import 单源 ----------------
// previewBackup 与 importBackup 共用 parseBackupFull + cleanIncomingBackup
// （R6 arch P2-3：预览不再在 UI 重写一份解析/计数，口径不分叉）。

const EDGE_RELS = new Set(['supersedes', 'conflicts', 'same-cluster', 'related']);

/** edges 同判法（replace/merge/preview 共用，R6 arch P2-2）：rel 白名单、
 * 禁自环、端点须为落地条目、(from,to,rel) 去重保首条、created 未来钳制。 */
function sanitizeEdges(rawEdges, liveIds, now) {
  if (!Array.isArray(rawEdges)) return [];
  const seen = new Set();
  const out = [];
  for (const e of rawEdges) {
    if (!e || typeof e.from !== 'string' || typeof e.to !== 'string'
        || !e.from || !e.to || e.from.length > MAX_ID_CHARS || e.to.length > MAX_ID_CHARS
        || e.from === e.to || !EDGE_RELS.has(e.rel)
        || !liveIds.has(e.from) || !liveIds.has(e.to)) continue;
    const key = `${e.from}\0${e.to}\0${e.rel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      from: e.from, to: e.to, rel: e.rel,
      created: Number.isFinite(e.created) && e.created > 0
        ? clampFuture(e.created, now) : now,
    });
  }
  return out;
}

/** 重复 id 去重（R6 arch P2-2，二选一取「保留高 version 者」）：同 id
 * 比 version、再比 updated/at，全平保首条；落点顺序按 id 首现。
 * 返回 {list, dropped}，dropped 计入 skipped/invalid 明说不静默。 */
function dedupeById(list, tieKey) {
  const byId = new Map();
  let dropped = 0;
  for (const x of list) {
    const prev = byId.get(x.id);
    if (!prev) { byId.set(x.id, x); continue; }
    dropped++;
    if (x.version > prev.version
        || (x.version === prev.version && x[tieKey] > prev[tieKey])) {
      byId.set(x.id, x);
    }
  }
  return { list: [...byId.values()], dropped };
}

/** lamport 取 max 用 reduce 语义的循环（展开 Math.max(...15万条) 会
 * RangeError，R6 arch P2-1；条数上限后仍不展开，纵深）。 */
function lamportMax(base, ...lists) {
  let m = Number.isFinite(base) ? Math.max(0, Math.floor(base)) : 0;
  for (const list of lists) {
    for (const x of list) if (x.version > m) m = x.version;
  }
  return m;
}

const overByteLimit = (s, cap) => s.length > cap || utf8Len(s) > cap;

/**
 * 解析备份外层+payload 并施加入境上限。失败抛 SaError
 * (storage/import-invalid) 明说原因，本地库不动（本函数不碰 store）。
 * 上限：外层文本 16MiB（预解析）、payload 4MiB、items/tombstones/
 * edges 各 2000 条（BACKUP_LIMITS）。device_id 缺失容忍（新导出不带），
 * 旧备份带 device_id 亦只忽略、永不采信为本机身份。
 */
function parseBackupFull(str) {
  if (typeof str !== 'string' || str.length === 0) {
    throw new SaError(ERR.IMPORT_INVALID, '备份内容为空或不是文本，拒绝导入（本地未改动）');
  }
  if (overByteLimit(str, BACKUP_MAX_OUTER_BYTES)) {
    throw new SaError(ERR.IMPORT_INVALID,
      `备份文本超过入境上限 ${BACKUP_MAX_OUTER_BYTES} 字节，拒绝导入（本地未改动）`);
  }
  let outer;
  try { outer = JSON.parse(str); } catch (e) {
    throw new SaError(ERR.IMPORT_INVALID, '备份文件不是合法 JSON', { cause: e });
  }
  if (!outer || outer.kind !== 'sa-memory-backup' || outer.schema !== 2
      || typeof outer.payload !== 'string' || typeof outer.checksum !== 'string') {
    throw new SaError(ERR.IMPORT_INVALID, '备份文件格式不符（kind/schema/payload）');
  }
  if (overByteLimit(outer.payload, BACKUP_LIMITS.maxPayloadBytes)) {
    throw new SaError(ERR.IMPORT_INVALID,
      `备份 payload 超过入境上限 ${BACKUP_LIMITS.maxPayloadBytes} 字节`
      + '（合法备份 ≤4MB 信封），拒绝导入（本地未改动）');
  }
  if (cyrb53(outer.payload) !== outer.checksum) {
    throw new SaError(ERR.IMPORT_INVALID, '备份文件 checksum 不匹配（已损坏或被篡改）');
  }
  let db;
  try { db = JSON.parse(outer.payload); } catch (e) {
    throw new SaError(ERR.IMPORT_INVALID, '备份 payload 解析失败', { cause: e });
  }
  if (!db || !Array.isArray(db.items) || !Array.isArray(db.tombstones)
      || (db.edges !== undefined && !Array.isArray(db.edges))) {
    throw new SaError(ERR.IMPORT_INVALID, '备份 payload 结构非法（缺 items/tombstones 或 edges 非数组）');
  }
  const counts = [
    ['items', db.items.length, BACKUP_LIMITS.maxItems],
    ['tombstones', db.tombstones.length, BACKUP_LIMITS.maxTombstones],
    ['edges', (db.edges ?? []).length, BACKUP_LIMITS.maxEdges],
  ];
  for (const [name, n, cap] of counts) {
    if (n > cap) {
      throw new SaError(ERR.IMPORT_INVALID,
        `备份 ${name} 条数 ${n} 超过入境上限 ${cap} 条`
        + '（合法备份 ≤2000 条），拒绝导入（本地未改动）');
    }
  }
  // soul 段入境校验：有段必验 checksum + 白名单清洗，坏段整包
  // 拒绝（本地未动），不许记忆导了 soul 静默丢。老备份无段=null。
  let soul = null;
  let soulInvalid = 0;
  if (outer.soul !== undefined) {
    if (typeof outer.soul !== 'string' || typeof outer.soul_checksum !== 'string'
        || cyrb53(outer.soul) !== outer.soul_checksum) {
      throw new SaError(ERR.IMPORT_INVALID,
        '备份文件 soul 段 checksum 不匹配（已损坏或被篡改），拒绝导入（本地未改动）');
    }
    let rawSoul;
    try { rawSoul = JSON.parse(outer.soul); } catch (e) {
      throw new SaError(ERR.IMPORT_INVALID, '备份 soul 段解析失败', { cause: e });
    }
    const cleaned = sanitizeSoul(rawSoul);
    soul = cleaned.soul;
    soulInvalid = cleaned.invalid;
  }
  return {
    kind: outer.kind,
    schema: outer.schema,
    exported_at: Number.isFinite(outer.exported_at) ? outer.exported_at : null,
    checksumOk: true, // 不匹配已在上方抛错，返回即校验通过
    soul,
    soulInvalid,
    // 导出裁剪计数（R7 P1-2）：备份 meta 自报，入境只验形状计数
    // 明说（preview/import audit），不作任何裁决依据。
    exportTrimmed: sanitizeExportTrimmed(db.meta),
    db,
  };
}

const EXPORT_TRIMMED_KEYS = [
  'items', 'live_items', 'tombstones', 'edges', 'audit',
  'history_entries', 'evidence_ledger_entries', 'vec',
  'version_renumbered', 'sanitized_fields',
];
function sanitizeExportTrimmed(meta) {
  const raw = isPlainObj(meta) && isPlainObj(meta.export_trimmed)
    ? meta.export_trimmed : null;
  if (!raw) return null;
  const out = {};
  let total = 0;
  for (const k of EXPORT_TRIMMED_KEYS) {
    const v = Number.isFinite(raw[k])
      ? Math.min(1_000_000_000, Math.max(0, Math.floor(raw[k]))) : 0;
    out[k] = v;
    total += v;
  }
  return total > 0 ? out : null;
}
const exportTrimmedDetail = (t) => (t
  ? ` export_trimmed=items:${t.items},live:${t.live_items},tombstones:${t.tombstones},`
    + `edges:${t.edges},sanitized:${t.sanitized_fields}`
  : '');

/**
 * 入境清洗管线单源（preview dry-run 与 import 共用）：白名单清洗 →
 * 重复 id 去重 → 备份内墓碑同 id/同文 thash 过滤（replace 落地口径）
 * → edges 同判法。计数口径：
 *   rejected = version 超入境上限被拒（条目+墓碑）
 *   invalid  = 清洗非法 + rejected + 重复 id 丢弃 + 墓碑挡下条目
 *              （即 raw items+tombstones 中不会落地的总数）
 * merge 另按本地库裁决（本地墓碑/同 id 版本比较），其 added/skipped
 * 在此基础上增减；preview 的 items/edges 为 replace 落地口径，
 * 也是 merge 落地数的上限。
 */
function cleanIncomingBackup(incoming, now, versionCap) {
  let rejected = 0;
  const cleanList = (list, fn) => list.map(fn).filter((x) => {
    if (x && x.__overCap) { rejected++; return false; }
    return !!x;
  });
  const rawItems = cleanList(incoming.items, (i) => sanitizeImportedItem(i, now, versionCap));
  const rawTombs = cleanList(incoming.tombstones, (t) => sanitizeImportedTombstone(t, now, versionCap));
  const sanitizeInvalid = incoming.items.length + incoming.tombstones.length
    - rawItems.length - rawTombs.length - rejected;
  const dedupItems = dedupeById(rawItems, 'updated');
  const dedupTombs = dedupeById(rawTombs, 'at');
  const items = dedupItems.list;
  const tombstones = dedupTombs.list;
  const dupDropped = dedupItems.dropped + dedupTombs.dropped;
  // 同文 thash 收紧（R4 P1，与 sync 对齐）：条目撞任一备份内墓碑
  // id/thash（同 id 或异 id 同文）一律不落地，不与墓碑共存复活。
  const tombIds = new Set(tombstones.map((t) => t.id));
  const tombThashes = new Set(tombstones.map((t) => t.thash).filter(Boolean));
  const landingItems = items.filter((i) => !tombIds.has(i.id)
    && !tombThashes.has(memoryTextHashLocal(i.text)));
  const tombBlocked = items.length - landingItems.length;
  const edges = sanitizeEdges(incoming.edges,
    new Set(landingItems.map((i) => i.id)), now);
  return {
    items, // 去重后、墓碑过滤前（merge 裁决用）
    landingItems, // replace/preview 落地口径
    tombstones,
    edges,
    rejected,
    dupDropped,
    tombBlocked,
    sanitizeInvalid,
    invalid: sanitizeInvalid + rejected + dupDropped + tombBlocked,
  };
}

/** 只读窥本地 lamport（preview 算 version 入境上限用）：直读槽位原文
 * 解析，不 loadDb（无修复/隔离写副作用）；读不到按 0（空库口径）。 */
function peekLocalLamport(store, now) {
  for (const key of [KEY_MAIN, KEY_BAK]) {
    try {
      const raw = typeof store?.get === 'function' ? store.get(key) : null;
      if (raw) return parseEnvelope(raw, now).lamport;
    } catch { /* 该槽损坏试下一槽 */ }
  }
  return 0;
}

/**
 * 只读预览备份（引擎单源，UI 不再自写解析）：dry-run 走与 import
 * 完全相同的解析上限与清洗管线，不写任何存储。
 * @param {string} text 备份文本
 * @param {{now?: number, store?: object, localLamport?: number}} [opts]
 *   version 入境上限基准：localLamport 优先，其次 store 窥本地时钟，
 *   都不给按空库（上限 1e6，与空库 import 同口径）。要与某台已有
 *   数据的机器 import 计数逐字一致，传该机 store 或 localLamport。
 * @returns {{kind: string, schema: number, exported_at: number|null,
 *   counts: {items: number, tombstones: number, edges: number,
 *     active: number, candidate: number, expiredOrSuperseded: number,
 *     invalid: number, trimmed: number},
 *   exportTrimmed: object|null, checksumOk: true}}
 *   counts.items/edges = 清洗去重+墓碑过滤后 replace 落地数
 *   （merge 实际落地可多于此口径：异文高 version 撞墓碑可带回
 *   并删墓碑、边可指向本地独有条目——preview 是 replace 口径，
 *   UI 文案须按此明说，引擎计数单源不冒充 merge 预演）；
 *   active+candidate+expiredOrSuperseded = items；
 *   invalid = raw 条目+墓碑中不会落地数（清洗非法/version 超限/
 *   重复 id/墓碑挡下），与 replace 的 skipped+rejected 相等；
 *   trimmed = 导出当场裁剪的条目+墓碑+边总数（meta.export_trimmed，
 *   R7 P1-2 往返自检计数），exportTrimmed 为分项明细。
 * 校验失败（格式/checksum/超入境上限）抛与 importBackup 同口径
 * SaError(storage/import-invalid)。
 */
export function previewBackup(text, opts = {}) {
  const now = opts.now ?? Date.now();
  const localLamport = Number.isFinite(opts.localLamport)
    ? opts.localLamport
    : (opts.store ? peekLocalLamport(opts.store, now) : 0);
  const { kind, schema, exported_at, checksumOk, exportTrimmed, db, soul, soulInvalid } =
    parseBackupFull(text);
  const clean = cleanIncomingBackup(db, now, lamportEntryCap(localLamport));
  let active = 0, candidate = 0, expiredOrSuperseded = 0;
  for (const i of clean.landingItems) {
    if (i.status === 'active') active++;
    else if (i.status === 'candidate') candidate++;
    else expiredOrSuperseded++; // expired / superseded
  }
  return {
    kind,
    schema,
    exported_at,
    counts: {
      items: clean.landingItems.length,
      tombstones: clean.tombstones.length,
      edges: clean.edges.length,
      active,
      candidate,
      expiredOrSuperseded,
      invalid: clean.invalid,
      trimmed: exportTrimmed
        ? exportTrimmed.items + exportTrimmed.tombstones + exportTrimmed.edges : 0,
      // soul 计数（老备份无段=null，UI 明说不含形象人设）
      soul: soul ? { ...soulCounts(soul), invalid: soulInvalid } : null,
    },
    exportTrimmed,
    checksumOk,
  };
}

/**
 * 导入备份。
 * mode='replace'：整库替换（保留本机 device_id 防身份克隆，条目仍过清洗/钳制）。
 * mode='merge'：按 id 合并——墓碑先行（version≥item 时删条目且防复活），
 *   同 id 比 version、再比 updated，本地胜出计 skipped；added 含新增与被更新版本替换数。
 *   墓碑同文 thash 收紧（R4 P1，与 sync 对齐）：入境条目文本 thash 撞任一
 *   墓碑（同/异 id、不分 source）一律挡且不删墓碑；异文高 version 才算
 *   墓碑后新建并清墓碑。replace 同口径过滤备份内同文条目。
 *   入境墓碑清存量（R7 arch P2）：merge 时入境墓碑 thash 撞本地异 id
 *   同文既存条目一律清掉并计 tombstoned——被忘文本不与墓碑共存
 *   继续被召回（同 id 仍按 version 裁决，防旧备份删墓碑后新建）。
 * 入境上限/重复 id/edges 判法见 parseBackupFull/cleanIncomingBackup；
 * 超限整包拒绝（SaError storage/import-invalid）、本地不动。
 * @returns {{added: number, skipped: number, tombstoned: number, rejected: number}}
 *   rejected = version 超入境上限（本地时钟+1e6 / 绝对 1e8）被拒绝的条目+墓碑数；
 *   skipped 含清洗非法与重复 id 丢弃（replace 另含墓碑挡下），
 *   replace 下 skipped+rejected = previewBackup counts.invalid。
 */
export function importBackup(str, opts = {}) {
  const store = opts.store || storage;
  const now = opts.now ?? Date.now();
  const mode = opts.mode || 'merge';
  if (mode !== 'merge' && mode !== 'replace') {
    throw new SaError(ERR.IMPORT_INVALID, `未知导入模式：${mode}`);
  }
  const { db: incoming, exportTrimmed, soul } = parseBackupFull(str); // 入境上限在此整包拒绝，本地未动
  // 入境 version 上限与 sync 同口径：以本地时钟为基准的相对窗 + 绝对上限
  // （评审 P0-2 变体：导入 version=999,999,999 不得把 db.lamport 拖入毒化区）。
  // 先 load 本地再清洗；load 损坏未隔离时 saveDb 写闸会显式拒绝，不覆盖本体。
  const local0 = loadDb({ store, now });
  const versionCap = lamportEntryCap(local0.lamport);
  const clean = cleanIncomingBackup(incoming, now, versionCap);
  const { rejected } = clean;

  if (mode === 'replace') {
    const local = local0;
    const items = clean.landingItems;
    const db = emptyDb(local.device_id, now); // 本机 device_id 保留，备份侧不采信
    db.items = items;
    db.tombstones = clean.tombstones;
    db.edges = clean.edges;
    db.lamport = lamportMax(local.lamport, items, clean.tombstones);
    db.meta = { created_at: local.meta?.created_at ?? now, migrated_from: 'import-replace', last_govern_at: null };
    const skipped = clean.invalid - rejected;
    pushAudit(db, 'import-replace', null,
      `items=${items.length} tombstones=${clean.tombstones.length} invalid=${skipped} `
      + `rejected_over_cap=${rejected} dup_dropped=${clean.dupDropped} tomb_blocked=${clean.tombBlocked}`
      + exportTrimmedDetail(exportTrimmed),
      now);
    saveDb(db, { store, now });
    return withSoulResult(
      { added: items.length, skipped, tombstoned: clean.tombstones.length, rejected },
      soul, opts, mode);
  }

  // merge
  const db = local0;
  let added = 0;
  let skipped = clean.sanitizeInvalid + clean.dupDropped;
  let tombstoned = 0;
  const tombById = new Map(db.tombstones.map((t) => [t.id, t]));
  const itemById = new Map(db.items.map((i) => [i.id, i]));

  for (const t of clean.tombstones) {
    const localTomb = tombById.get(t.id);
    if (!localTomb || t.version > localTomb.version) tombById.set(t.id, t);
    const victim = itemById.get(t.id);
    if (victim && t.version >= victim.version) {
      itemById.delete(t.id);
      tombstoned++;
    }
    // 入境墓碑清本地异 id 同文既存（R7 arch P2，S5b）：thash 撞
    // 本地存量条目（任意状态）一律清——forget 传播到异 id 副本，
    // 被忘文本不再与墓碑共存被召回。同 id 走上方 version 裁决
    // （墓碑后异文新建不被旧墓碑误删）；异 id 同文无「新建」语义，
    // 文本本身就是被忘内容，不比 version。
    if (t.thash) {
      for (const local of [...itemById.values()]) {
        if (local.id !== t.id
            && memoryTextHashLocal(local.text) === t.thash) {
          itemById.delete(local.id);
          tombstoned++;
        }
      }
    }
  }
  // 墓碑同文 thash 集合（本机+入境墓碑）：入境条目撞任一 thash
  // 一律挡（R4 P1 与 sync 收紧对齐，且异 id 同文同挡——被忘内容
  // 换 id/换管道经备份回来正是 thash 防线要堵的；source 自报
  // manual/dream 都不豁免，本机用户重述走本机 admit）。
  const tombThashes = new Set(
    [...tombById.values()].map((t) => t.thash).filter(Boolean));
  for (const item of clean.items) {
    const tomb = tombById.get(item.id);
    // undo-restore 入境不可信：撞墓碑一律不复活、不删墓碑（哪怕 version 更高，
    // 评审 E2）；本机用户真要恢复走本机 admit/面板，不经备份文件冒充意志。
    if (tomb && item.source === 'undo-restore') { skipped++; continue; }
    if (tombThashes.has(memoryTextHashLocal(item.text))) {
      skipped++; continue; // 同文复活挡下，墓碑不删
    }
    if (tomb && tomb.version >= item.version) { skipped++; continue; } // 墓碑防复活
    if (tomb) tombById.delete(item.id); // 异文高 version=墓碑后新建，清墓碑不共存
    const local = itemById.get(item.id);
    if (!local) { itemById.set(item.id, item); added++; continue; }
    if (item.version > local.version
        || (item.version === local.version && item.updated > local.updated)) {
      itemById.set(item.id, item);
      added++;
    } else {
      skipped++;
    }
  }
  db.items = [...itemById.values()];
  // 墓碑清掉条目后悬空 conflict 引用一并收口
  const survivingIds = new Set(db.items.map((i) => i.id));
  for (const it of db.items) {
    if (Array.isArray(it.conflict_with)) {
      it.conflict_with = it.conflict_with.filter((x) => survivingIds.has(x));
    }
  }
  db.tombstones = [...tombById.values()];
  const liveIds = new Set(db.items.map((i) => i.id));
  const edgeKey = (e) => `${e.from}\0${e.to}\0${e.rel}`;
  // 本地存量 edges 与入境 edges 同判法清洗（毒化存量一并收口）
  const edgeMap = new Map(sanitizeEdges(db.edges, liveIds, now)
    .map((e) => [edgeKey(e), e]));
  for (const e of sanitizeEdges(incoming.edges, liveIds, now)) {
    edgeMap.set(edgeKey(e), e);
  }
  db.edges = [...edgeMap.values()];
  db.lamport = lamportMax(db.lamport, db.items, db.tombstones);
  pushAudit(db, 'import-merge', null,
    `added=${added} skipped=${skipped} tombstoned=${tombstoned} `
    + `rejected_over_cap=${rejected} dup_dropped=${clean.dupDropped}`
    + exportTrimmedDetail(exportTrimmed), now);
  saveDb(db, { store, now });
  return withSoulResult({ added, skipped, tombstoned, rejected }, soul, opts, mode);
}

// 记忆已落盘后恢复 soul：soul 写失败不推翻记忆导入（回滚 soul
// 快照，soul_error 人话明说可重新导入重试）；无 soulStorage 时
// 明说跳过，不假报完整恢复。
function withSoulResult(result, soul, opts, mode) {
  if (!soul) return { ...result, soul: null };
  if (!opts.soulStorage) return { ...result, soul: null, soul_skipped: 'no-storage' };
  try {
    return { ...result, soul: applySoul(opts.soulStorage, soul, mode) };
  } catch (e) {
    return { ...result, soul: null, soul_error: String(e?.message || e) };
  }
}
