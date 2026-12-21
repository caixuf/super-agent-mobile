// M2 embedding —— 本地推理、LRU 缓存、批量、诚实降级、延迟统计
// 契约：docs/backend-modules-contract.md §4 M2（冻结 v2，与契约同版）
// 依赖：errors.js（唯一跨模块依赖）。门面 src/embed.js re-export 本模块
//       embedLocal / embedState / warmupEmbed（签名兼容旧版，warmupEmbed 现返回
//       Promise<boolean>，旧调用方忽略返回值不受影响）。
//
// 口径不变（recall@1 0.95 实测口径，docs/embedding-selection.md）：
//   查询侧拼官方指令前缀、事实侧不拼；CLS pooling；L2 归一化；分词 NFKC+小写+
//   CJK/标点单字切分 + BERT WordPiece，上限 512 token；ORT WASM numThreads=1
//   （本机实测单线程 p95 稳定，多线程抖动，见 selection 文档）。
//
// 诚实降级（契约 §3 原则）：
//   - embedLocal/embedBatch 只返回真模型向量或 null，绝不偷偷返回哈希向量冒充
//     语义向量；哈希兜底由门面显式调用 hashEmbed 并在 UI 明说（embedState）。
//   - 模型加载失败退避重试 1 次后「定格降级」：backend='hash-fallback'、
//     degraded=true、error/error_code 明说原因，此后不再重试（不烧电、不刷屏），
//     embedLocal 立即返回 null。定格前（未尝试/加载中）degraded=false，
//     与「已确认降级」可区分，UI 不会把「加载中」误报成「已降级」。
//   - 推理连续失败 3 次同样定格降级（session 已坏时继续重试只是烧电）；
//     单次失败只让该批返回 null 并记 error_code='embed/infer-failed'，
//     成功一次即清零连续失败计数。
//
// 缓存：LRU 256 条，key=cyrb53(isQuery+text)，条目内保留原文并在命中时校验
//   全等——哈希碰撞只会变成一次 miss，绝不返回错向量。返回向量均为拷贝，
//   调用方改动不污染缓存。并发同文本请求经 in-flight 表合并为一次推理。
//
// 批量等价口径：真批量推理（分块 32）与逐条推理语义等价但非逐值相等——
//   量化模型动态量化尺度跨 batch 计算，实测同文本批量 vs 单条余弦 0.988–0.996
//   （同长批量亦然，非仅 padding 效应；单条重复推理逐值确定）。36 事实批量
//   嵌入 + 20 查询逐条嵌入的 recall@1 0.95 / @5 1.00 与基线一致，排序不受
//   影响。若未来要求逐值等价，须改逐条推理，批量吞吐约减半（本机 WASM
//   实测批量约 62ms/条 vs 单条 p50 约 87–133ms，共享 CPU 抖动大）。
//
// 统计口径（embedState）：
//   calls        非空文本请求条数（批量按条计，空/非字符串不计）
//   cache_hits   LRU 命中条数；dedup_hits 批内重复+并发合并条数
//   inferred     由本请求实际推理产出的条数；failed 返回 null 的条数
//   不变量：calls = cache_hits + dedup_hits + inferred + failed
//   last_ms/avg_ms  最近一次 / 累计平均的「单次推理调用」耗时（批量一调用含
//   多条；缓存命中不计入，避免把 0ms 混进推理延迟）。load_ms 为模型加载耗时。
//
// 原生 ORT 评估结论（本模块只评估不落地，量化证据见交付回报）：
//   契约触发条件 = 真机 WASM 单条 p50 >150ms 或启动加载 >3s。本线不碰设备，
//   真机数字未测 → 触发条件未判定，不落地。且包体账已变：契约引的 AAR
//   27,867,924 B 是 onnxruntime-android 1.20.0；与现 web 版对齐的 1.31.1
//   AAR 实测 55,138,794 B，arm64-v8a 单 .so 34,208,680 B（deflate 后
//   12,887,815 B），远超契约估的 arm64-only +7–9MB。替换 WASM（wasm+mjs
//   gzip 合计约 3.83MB）后 APK 净增约 +9MB（.so 压缩存放）至 +30MB
//   （.so 不压缩直映）。未触发前优化 WASM 路径：本模块的缓存/批量/合并即是。
import { ERR, SaError } from './errors.js';

export const MODEL_ORT = 'bge-small-zh-v1.5-quantized';
export const MODEL_HASH = 'hash-256';
export const ORT_DIM = 512;
export const HASH_DIM = 256;
export const CACHE_CAPACITY = 256;

// 模型文件完整性清单（R3 收口）：fetch 后先 SHA-256 校验、通过才建 ORT
// session；不符/无法校验一律拒绝加载走定格降级（hash 模式，embedState
// 明说原因），不拿被篡改/损坏的模型冒充语义向量。哈希来源：2026-12-21
// 对仓内 models/bge-small-zh-v1.5/{vocab.txt,onnx/model_quantized.onnx}
// 实测 sha256sum（dist/models/ 副本同哈希）；换模型必须同步更新本清单。
export const MODEL_FILE_SHA256 = Object.freeze({
  'vocab.txt': '45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c',
  'model_quantized.onnx': '15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc',
});

async function sha256Hex(buf) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle?.digest) {
    throw new SaError(ERR.EMBED_LOAD_FAILED,
      '模型文件完整性校验无法完成（当前环境无 SHA-256），拒绝加载语义模型，降级哈希嵌入');
  }
  const digest = await subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 校验 vocab/model 两文件与清单哈希全等；任一不符抛 EMBED_LOAD_FAILED
 * 明说哪份文件不符。入参 ArrayBuffer/Uint8Array 均可。
 */
export async function verifyModelFiles({ vocab, model }) {
  for (const [name, buf] of [['vocab.txt', vocab], ['model_quantized.onnx', model]]) {
    const actual = await sha256Hex(buf);
    if (actual !== MODEL_FILE_SHA256[name]) {
      throw new SaError(ERR.EMBED_LOAD_FAILED,
        `模型文件完整性校验失败（${name} SHA-256 不符），拒绝加载语义模型，降级哈希嵌入`);
    }
  }
  return true;
}

const QUERY_PREFIX = '为这个句子生成表示以用于检索相关文章：';
const MAX_TOKENS = 512;
const INFER_FAIL_LIMIT = 3; // 连续推理失败定格阈值
const DEFAULT_CHUNK = 32;   // 批量分块：界定单次推理内存（hidden 张量随 batch×seq 涨）
const DEFAULT_RETRY_DELAY_MS = 500;

// ---- 可注入配置（测试/Node 真模型回归用；生产门面不调用）----
// loadSession: async () => ({ dim, embed(texts) => Promise<number[][]>, dispose?() })
//   texts 已拼好查询前缀（若 isQuery），适配器只管分词+推理+CLS+归一化。
//   默认适配器走浏览器 vendor/ ORT WASM + models/ 模型文件（见 defaultLoadSession）。
const defaultNow = () => performance.now();
const defaultYield = () => (globalThis.scheduler?.yield
  ? globalThis.scheduler.yield()
  : new Promise((r) => setTimeout(r, 0)));
const config = {
  loadSession: null, // null = 默认 WASM 适配器
  cacheSize: CACHE_CAPACITY,
  chunkSize: DEFAULT_CHUNK,
  retryDelayMs: DEFAULT_RETRY_DELAY_MS,
  now: defaultNow,
  yieldControl: defaultYield,
};

export const embedState = {
  ready: false,          // 真模型可用
  loading: false,        // 加载尝试进行中
  degraded: false,       // 已定格降级（区别于未尝试/加载中）
  error: '',             // 最近一次错误的人话说明（'' = 无）
  error_code: null,      // ERR.EMBED_* | null
  backend: 'hash-fallback', // 'ort-wasm' | 'hash-fallback'：当前实际产出方
  model: MODEL_HASH,     // 与 backend 对应，quantizeVec 打戳依据
  dim: HASH_DIM,
  calls: 0,
  cache_hits: 0,
  dedup_hits: 0,
  inferred: 0,
  failed: 0,
  infer_calls: 0,        // 推理调用次数（批量一调用算一次）
  last_ms: 0,
  avg_ms: 0,
  load_attempts: 0,
  load_ms: 0,
  cache_size: 0,
};

let session = null;        // 已加载适配器 {dim, embed, dispose?}
let loadingPromise = null; // 并发加载合并
let consecutiveInferFails = 0;
let totalInferMs = 0;
const cache = new Map();   // key -> {text, isQuery, vec}，Map 序即 LRU 序
const inflight = new Map(); // key -> Promise<number[]|null>（并发同文本合并）
let inferChain = Promise.resolve(); // 推理串行化：ORT Web session 不保证并发 run 安全

function resetState() {
  if (session?.dispose) { try { session.dispose(); } catch { /* 释放失败不阻塞重置 */ } }
  session = null;
  loadingPromise = null;
  consecutiveInferFails = 0;
  totalInferMs = 0;
  cache.clear();
  inflight.clear();
  inferChain = Promise.resolve();
  Object.assign(embedState, {
    ready: false, loading: false, degraded: false, error: '', error_code: null,
    backend: 'hash-fallback', model: MODEL_HASH, dim: HASH_DIM,
    calls: 0, cache_hits: 0, dedup_hits: 0, inferred: 0, failed: 0,
    infer_calls: 0, last_ms: 0, avg_ms: 0, load_attempts: 0, load_ms: 0,
    cache_size: 0,
  });
}

/**
 * 注入配置并重置全部状态（缓存/统计/session）。仅供测试与 Node 回归；
 * 生产路径不调用，走默认 WASM 适配器。传空对象恢复默认。
 */
export function configureEmbedding(opts = {}) {
  config.loadSession = opts.loadSession ?? null;
  config.cacheSize = opts.cacheSize ?? CACHE_CAPACITY;
  config.chunkSize = opts.chunkSize ?? DEFAULT_CHUNK;
  config.retryDelayMs = opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  config.now = opts.now ?? defaultNow;
  config.yieldControl = opts.yieldControl ?? defaultYield;
  resetState();
  return embedState;
}

// ---- 哈希兜底（自 memory.js 原样迁入，输出逐值不变，旧存量 vec 兼容）----
export function hashEmbed(text) {
  const v = new Float32Array(HASH_DIM);
  const s = String(text).toLowerCase().replace(/\s+/g, '');
  for (let i = 0; i < s.length; i++) {
    for (const n of [1, 2]) {
      if (i + n > s.length) continue;
      const g = s.slice(i, i + n);
      let h = 2166136261;
      for (let j = 0; j < g.length; j++) { h ^= g.charCodeAt(j); h = Math.imul(h, 16777619); }
      v[Math.abs(h) % HASH_DIM] += n === 2 ? 1.0 : 0.4;
    }
  }
  let norm = 0; for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return Array.from(v, x => +(x / norm).toFixed(4));
}

// ---- int8 量化（冻结数据模型 vec:{model,dim,q:'i8',d}）----
// 形状里没有 scale 字段，故方案为无尺度量化：先 L2 归一化（余弦口径只认方向，
// 模长本就丢弃），分量 ∈[-1,1] 以步长 1/127 量化。512 维往返余弦误差实测
// ~0.001 量级（验收线 <0.01，tests/embedding.test.mjs 有量化断言）。
// 512 维 d 为 684 字符 base64（旧 JSON 数组 ~3.6KB，约 5.3 倍压缩）。
export function quantizeVec(v, modelOverride) {
  if (!v || typeof v.length !== 'number' || v.length === 0) {
    throw new SaError(ERR.EMBED_INFER_FAILED, 'quantizeVec: 向量为空');
  }
  let norm = 0;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) {
      throw new SaError(ERR.EMBED_INFER_FAILED, `quantizeVec: 分量 ${i} 非有限数`);
    }
    norm += v[i] * v[i];
  }
  norm = Math.sqrt(norm);
  const bytes = new Int8Array(v.length);
  if (norm > 0) {
    for (let i = 0; i < v.length; i++) {
      const x = Math.max(-1, Math.min(1, v[i] / norm));
      bytes[i] = Math.round(x * 127);
    }
  } // 零向量 → 全零字节（迁移不因单条坏 vec 崩；余弦侧由 recall 守卫）
  // 打戳：显式 override 优先；否则按维度认已知产出方，防止哈希 vec 被误标
  // 为 bge（契约病灶「新旧 vec 混存」）。未来同维新模型必须传 override。
  const model = modelOverride
    ?? (v.length === HASH_DIM ? MODEL_HASH
      : v.length === ORT_DIM ? MODEL_ORT
        : embedState.model);
  return { model, dim: v.length, q: 'i8', d: bytesToBase64(bytes) };
}

export function dequantizeVec(qv) {
  if (!qv || qv.q !== 'i8' || typeof qv.d !== 'string'
      || !Number.isInteger(qv.dim) || qv.dim <= 0) {
    throw new SaError(ERR.EMBED_INFER_FAILED, 'dequantizeVec: vec 形状不合法（须 {model,dim,q:"i8",d}）');
  }
  const bytes = base64ToBytes(qv.d);
  if (bytes.length !== qv.dim) {
    throw new SaError(ERR.EMBED_INFER_FAILED,
      `dequantizeVec: dim=${qv.dim} 与 d 解码长度 ${bytes.length} 不符（存量数据损坏）`);
  }
  const out = new Array(qv.dim);
  let norm = 0;
  for (let i = 0; i < qv.dim; i++) { out[i] = bytes[i] / 127; norm += out[i] * out[i]; }
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < qv.dim; i++) out[i] /= norm;
  return out;
}

// base64 编解码：btoa/atob 在 WebView 与 Node ≥16 均有，分块防参数栈溢出。
function bytesToBase64(int8) {
  const u8 = new Uint8Array(int8.buffer, int8.byteOffset, int8.length);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) {
    bin += String.fromCharCode(...u8.subarray(i, i + CH));
  }
  return btoa(bin);
}
function base64ToBytes(b64) {
  let bin;
  try { bin = atob(b64); } catch (e) {
    throw new SaError(ERR.EMBED_INFER_FAILED, 'dequantizeVec: d 不是合法 base64', { cause: e });
  }
  const out = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) << 24 >> 24;
  return out;
}

// ---- LRU 缓存 ----
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
const cacheKey = (text, isQuery) => `${isQuery ? 'q' : 'p'}:${cyrb53(text).toString(36)}`;

function cacheGet(key, text, isQuery) {
  const e = cache.get(key);
  if (!e) return null;
  if (e.text !== text || e.isQuery !== isQuery) return null; // 碰撞 → miss，绝不返错向量
  cache.delete(key); cache.set(key, e); // 提升为最近使用
  return e.vec;
}
function cacheSet(key, text, isQuery, vec) {
  cache.delete(key);
  cache.set(key, { text, isQuery, vec: vec.slice() });
  while (cache.size > config.cacheSize) {
    cache.delete(cache.keys().next().value); // 淘汰最久未用
  }
  embedState.cache_size = cache.size;
}

// ---- 默认适配器：ORT WASM（浏览器/WebView）----
// 路径以 import.meta.url 为锚：dist/modules/embedding.js → ../vendor、../models，
// 与页面 URL 无关。Node 下 vendor 不存在 → 加载失败走定格降级（诚实），
// Node 真模型回归经 configureEmbedding 注入适配器（见 tests）。
async function defaultLoadSession() {
  const ort = await import('../vendor/ort.wasm.min.mjs');
  ort.env.wasm.wasmPaths = new URL('../vendor/', import.meta.url).href;
  ort.env.wasm.numThreads = 1;
  const [vocabBuf, modelBuf] = await Promise.all([
    fetch(new URL('../models/vocab.txt', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error('vocab ' + r.status); return r.arrayBuffer(); }),
    fetch(new URL('../models/model_quantized.onnx', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error('model ' + r.status); return r.arrayBuffer(); }),
  ]);
  // 完整性校验通过才建 session（失败抛错走定格降级 hash，明说原因）
  await verifyModelFiles({ vocab: vocabBuf, model: modelBuf });
  const vocabText = new TextDecoder().decode(vocabBuf);
  return createOrtAdapter(ort, modelBuf, vocabText);
}

/**
 * ORT 适配器工厂：默认加载器与 Node 真模型回归共用同一分词/pooling 口径，
 * 避免测试复制一份分词器导致「测的是测试自己」。modelBuf 可为 ArrayBuffer
 * 或 Uint8Array（Node fs 读入）。
 */
export async function createOrtAdapter(ort, modelBuf, vocabText) {
  const vocab = new Map(vocabText.split('\n').map((t, i) => [t.trim(), i]));
  const ortSession = await ort.InferenceSession.create(modelBuf, { executionProviders: ['wasm'] });
  const padId = vocab.get('[PAD]') ?? 0;

  return {
    dim: ORT_DIM,
    async embed(texts) {
      const rows = texts.map((t) => tokenize(t, vocab));
      const seq = Math.max(...rows.map((r) => r.length));
      const batch = rows.length;
      const inputIds = new BigInt64Array(batch * seq).fill(BigInt(padId));
      const attn = new BigInt64Array(batch * seq);
      rows.forEach((ids, b) => {
        ids.forEach((id, i) => { inputIds[b * seq + i] = BigInt(id); attn[b * seq + i] = 1n; });
      });
      const out = await ortSession.run({
        input_ids: new ort.Tensor('int64', inputIds, [batch, seq]),
        attention_mask: new ort.Tensor('int64', attn, [batch, seq]),
        token_type_ids: new ort.Tensor('int64', new BigInt64Array(batch * seq), [batch, seq]),
      });
      const hidden = out.last_hidden_state;
      if (!hidden || hidden.dims[0] !== batch || hidden.dims[2] !== ORT_DIM) {
        throw new Error(`模型输出形状异常: ${hidden?.dims}`);
      }
      const data = hidden.data;
      return rows.map((_, b) => {
        const cls = Array.from(data.slice(b * seq * ORT_DIM, b * seq * ORT_DIM + ORT_DIM));
        let norm = 0; for (const x of cls) norm += x * x;
        norm = Math.sqrt(norm) || 1;
        return cls.map((x) => +(x / norm).toFixed(4));
      });
    },
    dispose() { ortSession.release?.(); },
  };
}

// BERT WordPiece 分词（与旧 embed.js 逐行同口径，勿改：召回基线按此测得）
function tokenize(text, vocab) {
  const s = String(text).normalize('NFKC').toLowerCase();
  const basic = [];
  let cur = '';
  for (const ch of s) {
    if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(ch) || /[^\w]/.test(ch)) {
      if (cur) { basic.push(cur); cur = ''; }
      if (ch.trim()) basic.push(ch);
    } else cur += ch;
  }
  if (cur) basic.push(cur);
  const ids = [vocab.get('[CLS]')];
  for (const tok of basic) {
    if (vocab.has(tok)) { ids.push(vocab.get(tok)); continue; }
    let start = 0, ok = true; const pieces = [];
    while (start < tok.length) {
      let end = tok.length, found = null;
      while (start < end) {
        const sub = (start > 0 ? '##' : '') + tok.slice(start, end);
        if (vocab.has(sub)) { found = sub; break; }
        end--;
      }
      if (!found) { ok = false; break; }
      pieces.push(vocab.get(found)); start = end;
    }
    if (ok) ids.push(...pieces); else ids.push(vocab.get('[UNK]'));
    if (ids.length >= MAX_TOKENS - 2) break;
  }
  ids.push(vocab.get('[SEP]'));
  return ids.slice(0, MAX_TOKENS);
}

// ---- 加载状态机：未尝试 → 加载中 → ready | 定格降级（重试 1 次后）----
function setDegraded(code, message) {
  embedState.ready = false;
  embedState.loading = false;
  embedState.degraded = true;
  embedState.backend = 'hash-fallback';
  embedState.model = MODEL_HASH;
  embedState.dim = HASH_DIM;
  embedState.error_code = code;
  embedState.error = message;
  if (session?.dispose) { try { session.dispose(); } catch { /* 同 resetState */ } }
  session = null;
  console.error(`[embed] ${code}: ${message}`);
}

async function ensureLoaded() {
  if (session) return true;
  if (embedState.degraded) return false; // 定格：不再重试
  if (loadingPromise) return loadingPromise;
  embedState.loading = true;
  loadingPromise = (async () => {
    const t0 = config.now();
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) { // 首试 + 退避重试 1 次
      embedState.load_attempts = attempt;
      try {
        const s = await (config.loadSession ?? defaultLoadSession)();
        if (!s || typeof s.embed !== 'function' || !Number.isInteger(s.dim) || s.dim <= 0) {
          throw new Error('embedding 适配器形状不合法');
        }
        session = s;
        embedState.ready = true;
        embedState.loading = false;
        embedState.degraded = false;
        embedState.backend = 'ort-wasm';
        embedState.model = MODEL_ORT;
        embedState.dim = s.dim;
        embedState.error = '';
        embedState.error_code = null;
        embedState.load_ms = +(config.now() - t0).toFixed(2);
        return true;
      } catch (e) {
        lastErr = e;
        if (attempt === 1 && config.retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, config.retryDelayMs));
        }
      }
    }
    embedState.load_ms = +(config.now() - t0).toFixed(2);
    setDegraded(ERR.EMBED_LOAD_FAILED,
      `语义模型加载失败（已重试 1 次），降级哈希嵌入：${lastErr?.message || lastErr}`);
    return false;
  })();
  try { return await loadingPromise; } finally { loadingPromise = null; }
}

/** 预热：触发加载，resolve true=真模型就绪，false=已定格降级（原因见 embedState）。 */
export function warmupEmbed() {
  return ensureLoaded();
}

// 单次推理调用（串行化 + 计时 + 失败计数）。texts 已拼前缀。
function inferOnce(texts) {
  const run = async () => {
    const t0 = config.now();
    try {
      const vecs = await session.embed(texts);
      if (!Array.isArray(vecs) || vecs.length !== texts.length
          || vecs.some((v) => !v || v.length !== session.dim
            || v.some((x) => !Number.isFinite(x)))) {
        throw new Error('模型输出形状/数值异常');
      }
      const ms = config.now() - t0;
      embedState.infer_calls++;
      embedState.last_ms = +ms.toFixed(2);
      totalInferMs += ms;
      embedState.avg_ms = +(totalInferMs / embedState.infer_calls).toFixed(2);
      consecutiveInferFails = 0;
      // error 不在此清：批量中途失败后后续块成功会把部分失败抹掉。
      // 清/留由 embedBatch 收尾按「本次操作有无失败」统一裁定。
      return vecs;
    } catch (e) {
      const ms = config.now() - t0;
      embedState.infer_calls++;
      embedState.last_ms = +ms.toFixed(2);
      totalInferMs += ms;
      embedState.avg_ms = +(totalInferMs / embedState.infer_calls).toFixed(2);
      consecutiveInferFails++;
      if (consecutiveInferFails >= INFER_FAIL_LIMIT) {
        setDegraded(ERR.EMBED_INFER_FAILED,
          `语义模型连续推理失败 ${consecutiveInferFails} 次，定格降级哈希嵌入：${e?.message || e}`);
      } else {
        embedState.error_code = ERR.EMBED_INFER_FAILED;
        embedState.error = `语义模型推理失败（本批降级）：${e?.message || e}`;
        console.error(`[embed] ${ERR.EMBED_INFER_FAILED}: ${embedState.error}`);
      }
      return null;
    }
  };
  const p = inferChain.then(run, run);
  inferChain = p.then(() => {}, () => {});
  return p;
}

const isEmbeddable = (t) => typeof t === 'string' && t.trim().length > 0;

/**
 * 批量嵌入：批内去重 + LRU 缓存 + 并发合并 + 分块推理（块间让出主线程）。
 * 返回与入参等长数组，失败/空文本条目为 null，其余照常产出（部分成功明说：
 * 失败原因在 embedState.error/error_code，计数在 embedState.failed）。
 */
export async function embedBatch(texts, isQuery = false) {
  const failedBefore = embedState.failed;
  const out = await embedBatchInner(texts, isQuery);
  // error 语义 = 最近一次完成的操作是否有失败：本次有失败则保留/补记原因
  // （部分成功不许被后续成功块抹掉），本次全成功则清掉旧的推理错误。
  // 累计真相在 embedState.failed 计数，error 只是最近一次的说明。
  if (embedState.failed > failedBefore) {
    if (!embedState.error_code) {
      embedState.error_code = ERR.EMBED_INFER_FAILED;
      embedState.error = '语义模型推理失败（部分条目降级）';
    }
  } else if (embedState.error_code === ERR.EMBED_INFER_FAILED) {
    embedState.error = '';
    embedState.error_code = null;
  }
  return out;
}

async function embedBatchInner(texts, isQuery) {
  if (!Array.isArray(texts)) {
    throw new SaError(ERR.EMBED_INFER_FAILED, 'embedBatch: texts 须为数组');
  }
  const results = new Array(texts.length).fill(null);
  // 唯一化：key -> {text, indices[]}
  const uniques = new Map();
  texts.forEach((t, i) => {
    if (!isEmbeddable(t)) return; // 空/非字符串 → null，不计 calls
    embedState.calls++;
    const key = cacheKey(t, isQuery);
    const u = uniques.get(key);
    if (u && u.text === t) u.indices.push(i);
    else if (!u) uniques.set(key, { text: t, indices: [i] });
    else uniques.set(`${key}#${i}`, { text: t, indices: [i] }); // 哈希碰撞的异文独立成组
  });
  if (uniques.size === 0) return results;

  const misses = [];
  for (const [key, u] of uniques) {
    const hit = cacheGet(key, u.text, isQuery);
    if (hit) {
      embedState.cache_hits += u.indices.length;
      for (const i of u.indices) results[i] = hit.slice();
    } else misses.push([key, u]);
  }
  if (misses.length === 0) return results;

  if (!(await ensureLoaded())) {
    for (const [, u] of misses) embedState.failed += u.indices.length;
    return results; // null + embedState 明说降级，不假装
  }

  // 同步段（无 await，JS 单线程保证原子）：复查缓存/in-flight，划分自有与合并。
  // ensureLoaded 的 await 期间并发请求可能已填缓存或登记 in-flight。
  const own = [];
  const joins = [];
  for (const [key, u] of misses) {
    const hit = cacheGet(key, u.text, isQuery);
    if (hit) {
      embedState.cache_hits += u.indices.length;
      for (const i of u.indices) results[i] = hit.slice();
      continue;
    }
    const pending = inflight.get(key);
    if (pending) {
      joins.push(pending.then((vec) => {
        if (vec) {
          embedState.dedup_hits += u.indices.length;
          for (const i of u.indices) results[i] = vec.slice();
        } else embedState.failed += u.indices.length;
      }));
      continue;
    }
    let resolve;
    const p = new Promise((r) => { resolve = r; });
    inflight.set(key, p);
    own.push({ key, u, resolve });
  }

  // 自有 miss 分块推理；块间让出主线程，避免长批量卡 UI。
  for (let c = 0; c < own.length; c += config.chunkSize) {
    if (c > 0) await config.yieldControl();
    const chunk = own.slice(c, c + config.chunkSize);
    if (!session) { // 推理失败定格后 session 被摘除：剩余块直接失败，不再烧电
      for (const { key, u, resolve } of chunk) {
        embedState.failed += u.indices.length;
        inflight.delete(key); resolve(null);
      }
      continue;
    }
    const vecs = await inferOnce(chunk.map(({ u }) => (isQuery ? QUERY_PREFIX + u.text : u.text)));
    chunk.forEach(({ key, u, resolve }, j) => {
      const vec = vecs ? vecs[j] : null;
      if (vec) {
        cacheSet(key, u.text, isQuery, vec);
        embedState.inferred += 1;
        embedState.dedup_hits += u.indices.length - 1;
        for (const i of u.indices) results[i] = vec.slice();
      } else {
        embedState.failed += u.indices.length;
      }
      inflight.delete(key);
      resolve(vec);
    });
  }
  await Promise.all(joins);
  return results;
}

/** 单条嵌入：真模型向量或 null（失败原因见 embedState）。空文本返回 null。 */
export async function embedLocal(text, isQuery = false) {
  if (!isEmbeddable(text)) return null;
  const [vec] = await embedBatch([text], isQuery);
  return vec;
}
