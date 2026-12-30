// M6 llm —— BYOK 接入（契约 docs/backend-modules-contract.md §M6，冻结 v2，与契约同版）
//
// 职责：用户自备模型 API（OpenAI 兼容 /chat/completions）的配置、流式聊天、
// 错误分类、首 delta 前重试、中断带 partial 恢复。记忆库本体不出手机，
// 发给模型的只有当次对话 + 调用方拼好的召回片段（组装归门面/前端）。
//
// 依赖（契约 §5 依赖图，无环）：errors（SaError/ERR）、security（secureStore/
// redact/validateEndpoint/classifyHost）静态 import 单一真相源（R2 P1：
// 动态兜底双真相源已拆——明文存 key 的兜底存储/错误表/脱敏全部移出
// 生产代码，模块缺失就显式加载失败，不降级假装）。
// llm.dependencyFallback 恒 []（兼容旧读法），后端诚实分级看 storageBackend。
//
// 产品隐私原则（用户 2026-12-21 15:14，进安全席账）：
//   - App 层不加额外内容审查/说教层：本模块对 messages 与模型回复逐字透传，
//     不做内容过滤、不改写拒答、不把拒答转成错误。限制只来自用户所选的
//     模型提供方，App 不叠加。错误分类只描述传输/鉴权/限流等通道状态，
//     永不评判内容。
//   - 私密模式（llm.setPrivateMode，状态落 llm_cfg.privateMode 为全仓单一
//     真相源，M8 assertRemoteAllowed 同闸）：只走本地模型端点（localBase 强制
//     本机/局域网，本地端点可免 key 或用独立 localKey，远程 key 永不发往
//     本地端点）；未设本地端点时拒绝发送，绝不偷偷走远程。并置 memoryWritePaused 信号——
//     门面/抽取层写入记忆前须查 llm.memoryWritePaused / isMemoryWritePaused()
//     或订阅 onPrivateModeChange；本模块只提供信号，不越界改记忆模块。
//
// 安全纪律：
//   - key 只经 secureStore 落盘；旧 localStorage 明文 key（sa_llm_v1）迁移
//     成功后抹除，迁移失败保留旧值并在 llm.lastError 明说（不毁用户配置）。
//   - 本模块不写任何 console 日志；所有错误信息过 redact + 精确 key 替换，
//     服务端回显 key 也进不了 error / lastError。
//   - 公网 http 端点 fail-closed：save 拒绝、chatStream 拒绝，key 永不明文
//     发往公网；https 正常，http 仅 localhost/局域网且带 warning（契约 M8）。
//   - 真 key 不索要、不硬编码；验收全走本地 mock（tests/llm.test.mjs）。
//
// 流式状态机：
//   attempt ──首 delta 前可重试错误(429/5xx/网络/idle 超时/空响应)──▶ 退避重试
//           ──首 delta 后任何中断──▶ 抛 LLM_STREAM_BROKEN 带 partial，永不重发
//           ──外部 AbortSignal──▶ LLM_ABORTED 带 partial（用户取消，不重试）
//           ──总超时──▶ LLM_TIMEOUT 带 partial（deadline 覆盖重试与退避）
//   idle 超时（无字节到达）与总超时分离：慢速滴流能重置 idle，但逃不过总超时。

const LEGACY_KEY = 'sa_llm_v1'; // 旧版明文配置（迁移源，迁移后抹除）

// 模型预设（2026-12-21 一手核 CCP 注册表 registry/models.yaml + ccp ping 实测）：
// CCP 的 minimax/deepseek 都是 Anthropic 协议端点，不是 OpenAI 格式，
// 所以预设带 protocol，llm 模块双协议。MiniMax 两模型 ping 均 OK；
// deepseek-flash 当日 ping 返回 402 余额不足，预设保留但不作默认。
// 另实测（同日）：MiniMax 端点本身也供应 deepseek-flash（CCP 注册表未登记，
// 最小请求 200、响应模型名 DeepSeek-Flash），故有 minimax-deepseek-flash
// 一档——用 MiniMax 的 key 走 DeepSeek Flash，绕开 DeepSeek 账户余额。
// 预设只预填厂商/base/model，用户只需填自己的 key（不内置任何 key）。
export const MODEL_PRESETS = [
  {
    id: 'minimax-flash', label: 'MiniMax Flash（小模型档）', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.cn/anthropic',
    model: 'MiniMax-M3.1-Flash',
    note: '小模型档，只在你主动选时用；填 MiniMax 国内站的 key。',
  },
  {
    id: 'minimax-m4', label: 'MiniMax-M4 旗舰（推荐）', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.cn/anthropic',
    model: 'MiniMax-M4',
    note: '旗舰大模型档，默认选它；填 MiniMax 国内站的 key。',
  },
  {
    id: 'minimax-deepseek-flash', label: 'MiniMax 通道 · DeepSeek Flash', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.cn/anthropic',
    model: 'deepseek-flash',
    note: 'MiniMax 家供应的 DeepSeek Flash（实测通）；填 MiniMax 的 key，不用 DeepSeek 余额。',
  },
  {
    id: 'deepseek-flash', label: 'DeepSeek Flash', vendor: 'DeepSeek',
    protocol: 'anthropic', base: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-flash',
    note: '填 DeepSeek 的 key（注意账户余额）。',
  },
  {
    id: 'custom-openai', label: '自定义（OpenAI 兼容）', vendor: '自定义',
    protocol: 'openai', base: '', model: '',
    note: '其它 OpenAI 兼容服务，自己填地址与模型名。',
  },
];
export const DEFAULT_PRESET_ID = 'minimax-m4';

import { SaError, ERR } from './errors.js';
// 线 L：供应商目录+上游模型自动发现（纯逻辑在 providers.js，此处只接线：
// 私密闸同闸、端点安全校验、列表缓存随 llm_cfg 落安全区）。
import {
  PROVIDERS, DEFAULT_PROVIDER_ID, providerById, providerByBase,
  discoverModels as discoverModelsPure, DiscoveryError, authHeaders,
  modelsCacheKey, isCacheFresh, sanitizeModelsCache, pickDefaultModel, keyFingerprint,
  MODELS_CACHE_TTL_MS, readBodyCapped, cancelResponseBody, SseLineBuffer,
  isPrivateBase, resolveProtocolForBase,
} from './providers.js';
import { resolveOutboundFetch } from './native-http.js';
export { PROVIDERS, DEFAULT_PROVIDER_ID, DiscoveryError };
import {
  secureStore, SECURE_KEYS, redact as redactFn,
  validateEndpoint as validateEndpointFn, classifyHost,
} from './security.js';

// secureStore 内的配置键：与 M8 SECURE_KEYS.LLM_CFG 同一真相源（其水合
// knownKeys 与旧明文自动迁移都认这个键，换名会导致重启后读不到已保存配置）。
const SECURE_KEY = SECURE_KEYS.LLM_CFG;
const dependencyFallback = []; // 兜底已拆，恒空；保留 getter 兼容旧读法

function isPrivateHost(host) {
  return ['loopback', 'private', 'link-local'].includes(classifyHost(host));
}

// ---------------------------------------------------------------- 配置状态
// cache 是同步读的真相源（前端 llm.cfg / configured 同步语义，契约 §M6）：
// save/clear 先同步改 cache 再异步落盘，前端不 await 也能立刻读到新值。
let cache = {};
let lastError = null;
let generation = 0; // save/clear 自增，水合不得覆盖更新的用户操作
// 私密闸确证态（R2 P1 fail-closed）：水合完成或本会话 save/clear 后才确证；
// 配置损坏/安全区读失败置 gateUnknown——暂停记忆写入、拒绝出站，不默认放行。
let hydrated = false;
let gateUnknown = false;
let gateUnknownReason = null;

function stripEndpointSuffix(url) {
  // 用户常把完整 endpoint 粘进来，剥掉后缀避免 /chat/completions/chat/completions
  // Anthropic 同理：base 认到 .../anthropic 为止，/v1/messages 由模块拼。
  return url.replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '')
    .replace(/\/v1\/messages$/, '')
    .replace(/\/+$/, '');
}

function normalizeProtocol(value, fallback = 'openai') {
  return value === 'anthropic' || value === 'openai' ? value : fallback;
}

// 已保存模型列表（2026-12-22 用户反馈：保存后切换太麻烦）：每次
// save 成功过的配置自动进列表，一键点选切换，不用重填地址/key。
// profile 与当前配置同存 llm_cfg 安全区（key 不另开存储、不出手机）；
// 身份 = base+model+protocol，同身份更新 key/provider 并置顶。
const MAX_PROFILES = 12;
function profileIdOf({ base, model, protocol }) {
  const s = `${base}|${model}|${protocol}`;
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return `p${h.toString(36)}`;
}
function sanitizeProfile(raw, existingById) {
  if (!raw || typeof raw !== 'object') return null;
  const base = stripEndpointSuffix(String(raw.base || '').trim());
  const model = String(raw.model || '').trim();
  if (!base || !model || /\s/.test(model) || model.length > 128) return null;
  const protocol = normalizeProtocol(raw.protocol);
  const id = profileIdOf({ base, model, protocol });
  let key = typeof raw.key === 'string' ? raw.key.trim() : '';
  if (/^•+$/.test(key)) key = existingById?.get(id)?.key || '';
  const providerId = String(raw.providerId || raw.presetId || '').trim();
  return { id, base, key, model, protocol, providerId, presetId: providerId };
}
function sanitizeProfiles(input, existing = []) {
  const existingById = new Map((Array.isArray(existing) ? existing : [])
    .map((p) => [p?.id, p]));
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(input) ? input : []) {
    const p = sanitizeProfile(raw, existingById);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= MAX_PROFILES) break;
  }
  return out;
}
function upsertProfile(profiles, cfg) {
  const current = sanitizeProfile(cfg);
  if (!current) return profiles;
  return [current, ...profiles.filter((p) => p.id !== current.id)]
    .slice(0, MAX_PROFILES);
}
function profileLabel(p) {
  let host = '';
  try { host = new URL(p.base).host; } catch { /* 地址异常只显模型名 */ }
  const vendor = providerById(p.providerId)?.label || '';
  return { label: p.model, sub: vendor && !vendor.startsWith('自定义') ? vendor : host };
}

function normalizeCfg(input, base = {}) {
  const out = { ...base };
  if (!input || typeof input !== 'object') return out;
  for (const field of ['base', 'key', 'model', 'localBase', 'localModel', 'localKey']) {
    if (input[field] === undefined) continue; // 未传 = 保持原值；传 '' = 明确清空
    out[field] = typeof input[field] === 'string' ? input[field].trim() : '';
  }
  if (input.privateMode !== undefined) out.privateMode = !!input.privateMode;
  // 自动记住默认开（用户 2026-12-21 拍板）：未设置过 = true，
  // 显式关才切回逐条确认模式。
  if (input.memoryAutoRemember !== undefined) out.memoryAutoRemember = !!input.memoryAutoRemember;
  if (input.protocol !== undefined) out.protocol = normalizeProtocol(input.protocol, out.protocol);
  if (input.presetId !== undefined) {
    out.presetId = typeof input.presetId === 'string' ? input.presetId.trim() : '';
  }
  // 线 L：providerId 与旧 presetId 互为镜像（旧预设 id 经 providerById
  // 别名表认供应商），任一传入都同步另一边，老配置不丢选择。
  if (input.providerId !== undefined) {
    out.providerId = typeof input.providerId === 'string' ? input.providerId.trim() : '';
    if (out.providerId) out.presetId = out.providerId;
  } else if (out.presetId && !out.providerId) {
    out.providerId = providerById(out.presetId)?.id || out.presetId;
  }
  if (input.modelsCache !== undefined) {
    out.modelsCache = sanitizeModelsCache(input.modelsCache);
  } else if (out.modelsCache !== undefined) {
    out.modelsCache = sanitizeModelsCache(out.modelsCache);
  }
  // 前端掩码回填（••••）不是真 key，保留已存 key（门面也处理，这里双保险）
  if (typeof out.key === 'string' && /^•+$/.test(out.key)) out.key = base.key || '';
  if (typeof out.localKey === 'string' && /^•+$/.test(out.localKey)) out.localKey = base.localKey || '';
  if (out.base) out.base = stripEndpointSuffix(out.base);
  // 双协议自愈（2026-12-22 真机缺陷）：私有/局域网地址默认 OpenAI
  // 兼容，用户在 Anthropic 供应商名下改地址不许把 anthropic 协议
  // 带过去；明确选 custom-anthropic 的尊重。供应商名同步切自定义，
  // 不让 MiniMax 名下挂局域网地址误导后续发现/缓存身份。
  if (out.base && resolveProtocolForBase({
      base: out.base, protocol: out.protocol,
      providerId: out.providerId || out.presetId,
    }) === 'openai' && out.protocol === 'anthropic'
    && out.providerId !== 'custom-anthropic' && out.presetId !== 'custom-anthropic') {
    out.protocol = 'openai';
    if (out.providerId !== 'custom-openai') {
      out.providerId = 'custom-openai';
      out.presetId = 'custom-openai';
    }
  }
  if (out.localBase) out.localBase = stripEndpointSuffix(out.localBase);
  // 已保存列表：显式传入认传入，未传保留存量；当前配置自动入列
  // （存量单槽配置水合即成第一条，老用户不用重存就能一键切）。
  const profiles = upsertProfile(
    sanitizeProfiles(input.profiles !== undefined ? input.profiles : out.profiles,
      out.profiles),
    { base: out.base, key: out.key, model: out.model,
      protocol: normalizeProtocol(out.protocol),
      providerId: out.providerId || out.presetId });
  // 只保留已知字段，未知字段不落盘（防把杂物/凭据副本带进安全区）
  return {
    base: out.base || '', key: out.key || '', model: out.model || '',
    protocol: normalizeProtocol(out.protocol),
    presetId: out.presetId || '',
    providerId: out.providerId || '',
    profiles,
    // 模型列表缓存（无 key，只有模型 id+时间戳）：随 llm_cfg 进安全区，
    // 清配置/清痕一并清掉，不另开存储键。sanitize 带当前 key 列表
    // （R5 P2 E4）：存量缓存里嵌入/base64/倒序回显的 id 读时自愈过滤。
    modelsCache: sanitizeModelsCache(out.modelsCache, Date.now(),
      [out.key, out.localKey, ...profiles.map((x) => x.key)].filter(Boolean)),
    localBase: out.localBase || '', localModel: out.localModel || '',
    localKey: out.localKey || '',
    privateMode: !!out.privateMode,
    memoryAutoRemember: out.memoryAutoRemember !== false,
  };
}

// 私密模式生效配置：privateMode 且设了 localBase 时切本地端点，且只带
// 独立 localKey（可空）——远程 key 永不发往本地/局域网端点（评审 E4）。
// privateMode 无 localBase：base 置空，configured=false，runChat 显式拒绝
// 发送（与 dataFlowManifest「无本地模型时拒绝发送」同一口径）。
function effectiveCfg() {
  if (gateUnknown) {
    return { base: '', model: '', key: '', protocol: 'openai',
      privateMode: !!cache.privateMode, local: false, gateUnknown: true };
  }
  const local = !!(cache.privateMode && cache.localBase);
  return {
    base: cache.privateMode ? (cache.localBase || '') : (cache.base || ''),
    model: (local ? (cache.localModel || cache.model) : cache.model) || '',
    key: local ? (cache.localKey || '') : (cache.privateMode ? '' : (cache.key || '')),
    // 私密本地端点按 OpenAI 兼容口径（Ollama 等）；远程认配置的
    // protocol，但私有/局域网 base 自愈 openai（存量坏配置不重存
    // 也能聊，custom-anthropic 明确选择除外）。
    protocol: local ? 'openai' : resolveProtocolForBase({
      base: cache.base, protocol: normalizeProtocol(cache.protocol),
      providerId: cache.providerId || cache.presetId,
    }),
    presetId: cache.presetId || '',
    providerId: local ? '' : (cache.providerId || ''),
    privateMode: !!cache.privateMode,
    local,
  };
}

function isLocalEndpoint(url) {
  try { return isPrivateHost(new URL(url).hostname); } catch { return false; }
}

function readLegacy() {
  try {
    const raw = globalThis.localStorage?.getItem(LEGACY_KEY);
    if (!raw) return null;
    const cfg = normalizeCfg(JSON.parse(raw));
    return (cfg.base || cfg.key || cfg.model) ? cfg : null;
  } catch { return null; }
}
function eraseLegacy() {
  try { globalThis.localStorage?.removeItem(LEGACY_KEY); } catch { /* 抹除失败不阻断主流程 */ }
}

// 同步种子：旧明文配置先顶上（水合完成前 configured 以缓存为准，契约 §M6）；
// secureStore 若能同步返回（浏览器兜底）也直接种子，保持旧版同步读体验。
const legacyAtLoad = readLegacy();
if (legacyAtLoad) cache = legacyAtLoad;
let secureRawPromise = null;
try {
  const r = secureStore.get(SECURE_KEY);
  if (typeof r === 'string' && r) {
    try { cache = normalizeCfg(JSON.parse(r)); } catch {
      gateUnknown = true;
      gateUnknownReason = '已保存的模型配置损坏，无法确证私密模式状态';
    }
  } else if (r && typeof r.then === 'function') {
    secureRawPromise = r;
    secureRawPromise.catch(() => {}); // 水合会再 await 并处理，这里只防 unhandled
  }
} catch {
  gateUnknown = true;
  gateUnknownReason = '读取模型配置失败，无法确证私密模式状态';
}

// 落盘串行队列：save/clear/迁移的 secureStore 写按序执行，防竞态互相覆盖。
let persistQueue = Promise.resolve();
function enqueuePersistRaw(fn) {
  const run = persistQueue.then(fn, fn);
  persistQueue = run.catch(() => {});
  return run;
}
function enqueuePersist(fn) {
  const gen = generation;
  return enqueuePersistRaw(async () => {
    // 清痕/新配置已 bump 代际：旧落盘作废，防 pending 把已清 key 写回（P0-1）。
    // save 后紧跟 save 时旧写跳过无妨（新写覆盖）；clear 的 remove 是新代际照跑。
    if (gen !== generation) return;
    return fn();
  });
}

function redactText(text) {
  let s = String(text ?? '');
  for (const key of [cache.key, cache.localKey,
    ...(cache.profiles || []).map((p) => p.key)]) {
    if (key && key.length >= 4) s = s.split(key).join('•••'); // 精确 key 先抹，格式再怪也不漏
  }
  try { return String(redactFn(s)); } catch { return '•••'; } // 脱敏失败宁可全掩，不回退弱兜底
}

function sanitizeCause(cause) {
  if (cause === undefined || cause === null) return undefined;
  if (cause instanceof Error) {
    const clean = new Error(redactText(cause.message));
    clean.name = cause.name;
    if (cause.code !== undefined) clean.code = cause.code;
    return clean;
  }
  return new Error(redactText(String(cause)));
}

function makeError(code, message, { retryable = false, cause, partial, ...extra } = {}) {
  const err = new SaError(code, redactText(message), {
    retryable, cause: sanitizeCause(cause), partial,
  });
  if (!err.code) err.code = code;
  if (typeof err.retryable !== 'boolean') err.retryable = retryable;
  if (partial !== undefined && err.partial === undefined) err.partial = partial;
  Object.assign(err, extra);
  return err;
}

function validateEndpointSafe(url) {
  try {
    const v = validateEndpointFn(url);
    return {
      ok: !!v?.ok,
      warnings: Array.isArray(v?.warnings) ? v.warnings.map(String) : [],
      scheme: v?.scheme ?? null,
      hostClass: v?.hostClass ?? null,
      normalized: typeof v?.normalized === 'string' ? v.normalized : null,
    };
  } catch {
    // 校验器抛错 = 无法确证端点安全，fail-closed 拒绝（不回退弱校验放行）
    return { ok: false, warnings: ['端点校验失败，已拒绝（无法确证安全性）'],
      scheme: null, hostClass: null, normalized: null };
  }
}

// LLM 端点只接受 http/https（M8 校验放行 ws/wss 是给同步等其它用途的）
function endpointRejection(url) {
  const v = validateEndpointSafe(url);
  if (v.ok && v.scheme && !['http', 'https'].includes(v.scheme)) {
    return { ...v, ok: false, warnings: [...v.warnings, `模型 API 不支持 ${v.scheme}:// 协议，请用 https`] };
  }
  return v;
}

async function hydrate() {
  const gen = generation;
  try {
    if (secureStore.ready) await secureStore.ready;
    // getAsync（M8 权威读）优先：同步 get 只读水合缓存，未知键/未水合会误报不存在
    const raw = secureRawPromise ? await secureRawPromise
      : typeof secureStore.getAsync === 'function'
        ? await secureStore.getAsync(SECURE_KEY)
        : await secureStore.get(SECURE_KEY);
    if (gen !== generation) return; // 用户已 save/clear，水合让位
    if (raw) {
      let parsed;
      try { parsed = normalizeCfg(JSON.parse(raw)); } catch {
        // 损坏显式报错且不覆盖原数据（契约：禁止静默吞错返回空）。
        // 终态：gateUnknown+原因+hydrated（R3 P0：所有分支必须落终态，
        // 漏置 hydrated 会让回头客每次重启记忆写入被静默暂停）。
        gateUnknown = true;
        gateUnknownReason = '已保存的模型配置损坏，无法确证私密模式状态';
        hydrated = true;
        lastError = makeError(ERR.STORAGE_CORRUPT, '已保存的模型配置损坏，未覆盖原数据，请在「我的 → 模型 API」重新填写');
        return;
      }
      cache = parsed;
      eraseLegacy(); // 安全区已有配置，旧明文残留一律抹除
      // 终态（R3 P0）：安全区命中是回头客主路径，必须置 hydrated 并清
      // 同步种子阶段可能残留的 gateUnknown，否则写入恒暂停且无明说。
      gateUnknown = false; gateUnknownReason = null; hydrated = true;
      return;
    }
    const legacy = readLegacy();
    if (legacy) {
      cache = legacy;
      await enqueuePersist(async () => {
        if (gen !== generation) return; // 排队期间用户已改配置，不许迁移覆盖
        await secureStore.set(SECURE_KEY, JSON.stringify(legacy));
        eraseLegacy(); // 迁移成功后才抹除明文
      });
    }
    // 终态：缺失/旧明文迁移成功同样清种子残留 gateUnknown（R3 P0）
    gateUnknown = false; gateUnknownReason = null; hydrated = true;
  } catch (e) {
    // ready 永不 reject（前端 await 它不该炸），失败进 lastError 明说；
    // 旧明文保留，用户配置不丢，下次启动再迁。私密闸 unknown fail-closed：
    // 读不到配置时不默认放行出站/记忆写入（P1）。
    gateUnknown = true;
    gateUnknownReason = '模型配置安全存储不可用，无法确证私密模式状态';
    hydrated = true;
    lastError = makeError(ERR.STORAGE_UNAVAILABLE,
      `模型配置安全存储不可用（${e?.message || e}），旧配置未删除`, { cause: e });
  }
}
const ready = hydrate();

const privateModeListeners = new Set();
function notifyPrivateMode() {
  for (const cb of [...privateModeListeners]) {
    try { cb(!!cache.privateMode); } catch { /* 监听者错误不阻断模式切换 */ }
  }
}

function originOf(url) {
  try { return new URL(String(url || '').trim()).origin; } catch { return ''; }
}

// 线 L 发现目标解析 + R4 P0 key 绑定来源不变量：
//   已存 key 只许发往已存 base 的 origin。provider/base/protocol/key
//   不再各自回退拼凑——换供应商（provider 显式不同）时 base 取目录
//   地址、不回退已存地址；未新填 key 时不复用已存 key（keyWithheld
//   明说，调用方拒绝出站）；显式传入的 key 若与已存 key 相同而目标
//   origin 不同，同样拒绝（kind=key-mismatch），除非调用方显式
//   confirmKeyReuse（用户确认同一把 key 确实通用，settings 不自动传）。
//   新填的 key 与显式 base 的配对是用户当场意志，放行。
// 私密模式同闸（与 runChat 一致 fail-closed）：只许本地端点+localKey，
// 远程 key 永不发往本地、本地发现也不许偷走远程；无本地端点拒绝。
function resolveDiscoveryTarget({ providerId, base, protocol, key, confirmKeyReuse } = {}) {
  if (cache.privateMode) {
    if (!cache.localBase) {
      throw new DiscoveryError('private',
        '私密模式开着且未设置本地模型端点：已拒绝拉模型列表（不走远程）；设置本地端点或关掉私密模式后再试',
        { hint: '本地模型名可手动填。' });
    }
    return {
      // 私密本地发现不冒用远程供应商 id 拼缓存键（身份标注诚实）
      providerId: 'local', provider: null,
      base: stripEndpointSuffix(String(cache.localBase).trim()),
      protocol: 'openai',
      key: cache.localKey || '', // 远程 key 永不发往本地端点
      keyWithheld: false,
    };
  }
  const savedProvider = providerById(cache.providerId || cache.presetId);
  const explicitProvider = providerId !== undefined && providerId !== ''
    ? providerById(providerId) : null;
  const providerChanged = !!(explicitProvider && savedProvider
    && explicitProvider.id !== savedProvider.id);
  const hasBase = base !== undefined && String(base).trim() !== '';
  let targetBase;
  if (hasBase) targetBase = String(base).trim();
  else if (providerChanged || (explicitProvider && !cache.base)) {
    // 换供应商没给地址：用目录地址，绝不回退已存供应商的地址
    // （DeepSeek key 发 MiniMax 地址的反向探针在此切断）。
    targetBase = explicitProvider.base || '';
  } else targetBase = cache.base || explicitProvider?.base || '';
  targetBase = stripEndpointSuffix(targetBase);
  const provider = explicitProvider
    || providerByBase(targetBase, protocol)
    || (originOf(targetBase) && originOf(targetBase) === originOf(cache.base)
      ? savedProvider : null);
  const sameOriginAsSaved = !!targetBase && !!cache.base
    && originOf(targetBase) === originOf(cache.base);
  const targetProtocol = resolveProtocolForBase({
    base: targetBase,
    protocol: normalizeProtocol(
      protocol !== undefined ? protocol
        : (providerChanged ? explicitProvider.protocol
          : providerByBase(targetBase)?.protocol
            || (sameOriginAsSaved ? cache.protocol : provider?.protocol)),
      provider?.protocol || 'openai'),
    providerId: explicitProvider?.id || provider?.id || providerId || '',
  });
  const typedKey = key !== undefined && typeof key === 'string' ? key.trim() : '';
  let targetKey = '';
  let keyWithheld = false;
  if (typedKey) {
    if (cache.key && typedKey === cache.key && !sameOriginAsSaved && !confirmKeyReuse) {
      throw new DiscoveryError('key-mismatch',
        '已保存的 key 只绑定原来的地址，不会发给新地址：换供应商请填这家的 key',
        { hint: '填上这家的 key 后模型列表会自动出现。' });
    }
    targetKey = typedKey;
  } else if (cache.key && sameOriginAsSaved && !providerChanged) {
    targetKey = cache.key; // 同 origin 同供应商：复用已存 key 合法
  } else if (cache.key && targetBase) {
    keyWithheld = true; // 有已存 key 但目标已换：扣住不发，明说
  }
  return {
    providerId: provider?.id || providerId || '',
    provider,
    base: targetBase,
    protocol: targetProtocol,
    key: targetKey,
    keyWithheld,
  };
}

// 在途发现取消注册表（R5 P2-2）：settings 在 base/key 编辑、切家、
// 销毁时调 llm.cancelDiscovery()，在途请求真 abort、旧结果不返回
// 不落缓存（代际丢弃是第二道）。只登记真正出站的发现。
const inflightDiscoveries = new Set();

export const llm = {
  get presets() { return MODEL_PRESETS.map((p) => ({ ...p })); },
  // 线 L 供应商目录（Hermes 式：选供应商+填 key，模型列表自动发现）
  get providers() { return PROVIDERS.map((p) => ({ ...p, fallbackModels: [...p.fallbackModels] })); },
  get modelsCacheTtlMs() { return MODELS_CACHE_TTL_MS; },
  // 已缓存的模型列表（不发请求）：UI 进屏先展示+时间戳，过期明说。
  // 读路径永不抛（R4 P1：私密无本地时旧实现抛 private，settings
  // 进屏即炸、关私密的恢复路径被堵死）——无缓存/私密拒绝一律 null，
  // 出站拒绝仍由 discoverModels 明说。
  cachedModels({ providerId, base, protocol, key } = {}) {
    try {
      const target = resolveDiscoveryTarget({ providerId, base, protocol, key });
      const entry = (cache.modelsCache || {})[modelsCacheKey(target)];
      if (!entry) return null;
      // 展示绑 key 指纹（R5 P2-9）：有 key 上下文时（显式传 key/
      // 同 origin 复用已存 key/已存 key 被绑定扣住）指纹不一致的
      // 旧账号列表不展示，防点选+保存配错账号。无任何 key 上下文
      // （刚用 typed key 拉过、尚未保存）照常展示但标未验。
      const hasKeyContext = !!(target.key || target.keyWithheld);
      const keyFpVerified = (entry.keyFp || '') === keyFingerprint(target.key);
      if (hasKeyContext && !keyFpVerified) return null;
      return { ...entry, models: [...entry.models], keyFpVerified,
        fresh: isCacheFresh(entry), stale: !isCacheFresh(entry) };
    } catch { return null; }
  },
  get cfg() { return { ...cache }; }, // 副本：外部改返回值不污染内部状态
  // 已保存模型列表（掩码版：不带 key，UI 点选切换用 switchProfile）
  get profiles() {
    const curId = cache.base && cache.model ? profileIdOf({
      base: cache.base, model: cache.model,
      protocol: normalizeProtocol(cache.protocol),
    }) : '';
    return (cache.profiles || []).map((p) => ({
      id: p.id, ...profileLabel(p), model: p.model, base: p.base,
      protocol: p.protocol, providerId: p.providerId,
      hasKey: !!p.key, current: p.id === curId,
    }));
  },
  // 生效配置（私密模式切本地端点后的实际去向），前端展示实际模型用
  get effectiveCfg() { return effectiveCfg(); },
  get configured() {
    const eff = effectiveCfg();
    // 本地端点可免 key（Ollama 等本机服务常无鉴权）；远程必须有 key
    return !!(eff.base && eff.model && (eff.key || isLocalEndpoint(eff.base)));
  },
  get privateMode() { return !!cache.privateMode; },
  // 自动记住开关（默认开）：聊天抽取无冲突直接生效，关则逐条确认。
  get memoryAutoRemember() { return cache.memoryAutoRemember !== false; },
  // 私密闸未知（配置损坏/读失败/未水合且无种子）：fail-closed 明说（P1）
  get privateModeUnknown() { return gateUnknown || !hydrated; },
  get privateModeUnknownReason() {
    return gateUnknown ? gateUnknownReason
      : !hydrated ? '模型配置尚未水合完成，无法确证私密模式状态' : null;
  },
  // 暂停记忆写入信号：私密模式或闸未知/未水合时不落记忆（fail-closed）
  get memoryWritePaused() { return !!cache.privateMode || gateUnknown || !hydrated; },
  // 暂停原因+恢复路径（R3 P1 用户面明说）：区分真私密与状态未确证，
  // 禁止 UI 把未确证误报成「私密模式开着」。未暂停时 reason/recovery 为 null。
  get memoryWritePauseInfo() { return memoryWritePauseInfo(); },
  onPrivateModeChange(cb) {
    if (typeof cb !== 'function') throw new TypeError('onPrivateModeChange 需要函数');
    privateModeListeners.add(cb);
    return () => privateModeListeners.delete(cb);
  },
  get storageBackend() {
    try { return secureStore.backend || 'unknown'; } catch { return 'unknown'; }
  },
  // 当前默认出站通道明说（R16 P3）：native-bridge/web-fetch/
  // none，与 syncState.transport/health.transport 同口径；
  // 单次注入 fetchImpl 的调用以其 err.transport='injected' 为准。
  get transport() { return resolveOutboundFetch().transport; },
  get endpointWarnings() {
    const eff = effectiveCfg();
    const warnings = eff.base ? validateEndpointSafe(eff.base).warnings : [];
    // LAN http 明说：原生 cleartext 已放行（JS 层仍拒公网 http），
    // 局域网明文同网段可嗅探，风险明说不假装安全。
    for (const [label, url] of [['模型端点', cache.base], ['私密模式本地端点', cache.localBase]]) {
      if (!url) continue;
      const v = validateEndpointSafe(url);
      if (v.scheme === 'http' && v.hostClass && v.hostClass !== 'loopback') {
        warnings.push(`${label}是局域网明文 http：同网段可嗅探内容与 key，家里自用可接受，出门请改 https 或 Tailscale`);
      }
    }
    if (gateUnknown) {
      warnings.push(`私密模式状态无法确证（${gateUnknownReason}）：已暂停记忆写入并拒绝出站（fail-closed）；请在设置里重新保存模型配置`);
    }
    if (cache.privateMode && !cache.localBase) {
      warnings.push('私密模式已开但未设置本地模型端点：聊天将被拒绝发送（不走远程），记忆写入已暂停；请设置本地端点或关掉私密模式');
    }
    return warnings;
  },
  get dependencyFallback() { return [...dependencyFallback]; },
  ready,
  get lastError() { return lastError; },

  // 同步更新缓存（前端不 await 立刻 fillCfg 的语义），再异步落安全区；
  // 落盘失败 reject + lastError，缓存保留本会话可用，明说不假装已保存。
  async save(input = {}) {
    if (!input || typeof input !== 'object') throw new TypeError('llm.save 需要配置对象');
    const next = normalizeCfg(input, cache);
    // key 绑定来源不变量·保存路径（R4 P0 同族）：换 base origin 后
    // 留空/掩码 key 保存，不许把已存 key 重新绑定到新供应商——必须
    // 新填 key，或显式 confirmKeyReuse（用户确认同一把通用）。
    // localKey/localBase 同口径。内部 save（私密开关/点选模型）不换
    // origin，不触发。
    for (const [baseField, keyField, label] of [
      ['base', 'key', 'API 地址'], ['localBase', 'localKey', '本地端点地址'],
    ]) {
      // 留空/掩码/未传 = 复用已存 key，换 origin 拒绝重新绑定。
      // 显式带 key（含与已存同值重填）= 当场配对意志，放行——
      // 唯一例外孤儿 key（有 key 无 base，R5 P2-3）：key 从未绑过
      // origin，留空/透传已存同值两路都拒绝换绑（透传与重填在此
      // 层无从区分，孤儿态本身异常，明说先清除再填）；显式带异值
      // 新 key 正常配对。
      const typed = typeof input[keyField] === 'string'
        && input[keyField].trim() && !/^•+$/.test(input[keyField].trim());
      const reusesSavedKey = cache[keyField] && next[keyField] === cache[keyField]
        && (!typed || !cache[baseField]);
      // 局域网本地端点免 key：换到私有地址留空保存时直接丢弃
      // 已存远程 key（不带过去、不拒绝保存），本地服务用不上它。
      if (baseField === 'base' && reusesSavedKey && next.base
        && isPrivateBase(next.base)
        && originOf(next.base) !== originOf(cache.base)) {
        next.key = '';
        continue;
      }
      if (reusesSavedKey
        && next[baseField]
        && originOf(next[baseField]) !== originOf(cache[baseField])
        && input.confirmKeyReuse !== true) {
        const err = makeError(ERR.GOV_REJECTED,
          `换了${label}但没填新 key：已保存的 key 只绑定原来的地址，不会自动带到新地址，未保存；请填这家的 key 再保存（同一把 key 确实通用时，先清除已保存配置再填）`);
        lastError = err;
        throw err;
      }
    }
    if (next.base) {
      const v = endpointRejection(next.base);
      if (!v.ok) {
        const err = makeError(ERR.SEC_INSECURE_URL,
          `模型 API 地址不安全，未保存：${v.warnings.join('；') || '请使用 https'}`);
        lastError = err;
        throw err;
      }
      // 落盘用 normalized：剥 userinfo/query/fragment，凭据不进 base
      if (v.normalized) next.base = normalizeCfg({ base: v.normalized }, next).base;
    }
    if (next.localBase) {
      const v = endpointRejection(next.localBase);
      // 私密模式的本地端点必须真本地：公网地址冒充本地会让私密承诺落空
      const trulyLocal = ['loopback', 'private', 'link-local'].includes(v.hostClass)
        || isLocalEndpoint(next.localBase);
      if (!v.ok || !trulyLocal) {
        const err = makeError(ERR.SEC_INSECURE_URL,
          '私密模式本地端点必须是本机/局域网地址，未保存'
          + (v.warnings.length ? `：${v.warnings.join('；')}` : ''));
        lastError = err;
        throw err;
      }
      if (v.normalized) next.localBase = normalizeCfg({ localBase: v.normalized }, next).localBase;
    }
    cache = next;
    generation += 1;
    hydrated = true; gateUnknown = false; gateUnknownReason = null; // 用户重存=确证态恢复
    lastError = null;
    const snapshot = { ...next };
    try {
      await enqueuePersist(async () => {
        await secureStore.set(SECURE_KEY, JSON.stringify(snapshot));
        eraseLegacy();
      });
    } catch (e) {
      const err = makeError(ERR.STORAGE_UNAVAILABLE,
        `模型配置未能落盘（${e?.message || e}），本会话可用，重启后需重新填写`, { cause: e });
      lastError = err;
      throw err;
    }
  },

  async clear() {
    cache = {};
    generation += 1;
    hydrated = true; gateUnknown = false; gateUnknownReason = null;
    lastError = null;
    try {
      await enqueuePersist(async () => {
        await secureStore.remove(SECURE_KEY);
        eraseLegacy();
      });
    } catch (e) {
      const err = makeError(ERR.STORAGE_UNAVAILABLE,
        `模型配置未能从安全存储删除（${e?.message || e}）`, { cause: e });
      lastError = err;
      throw err;
    }
  },

  // 私密模式开关：同步生效（记忆暂停信号与端点切换立即成立）再落盘。
  // 可同时传 {localBase, localModel} 设置本地端点。切换通知订阅者，
  // 门面据此暂停/恢复记忆写入与抽取落盘。
  async setPrivateMode(on, localCfg) {
    const was = !!cache.privateMode;
    const pending = llm.save({ ...(localCfg || {}), privateMode: !!on });
    // save 同步段已更新缓存（校验失败则缓存不变）；先通知再等落盘，
    // 记忆暂停不被落盘延迟拖住
    if (was !== !!cache.privateMode) notifyPrivateMode();
    await pending;
  },

  // 自动记住开关：同步生效再落盘（与私密开关同口径）。
  async setMemoryAutoRemember(on) {
    await llm.save({ memoryAutoRemember: !!on });
  },

  // 线 L 模型自动发现：选供应商+填 key → 拉 /v1/models 自动出列表。
  // 同闸口径与聊天一致：未水合等确证、闸未知 fail-closed、私密只走本地
  // 端点（远程 key 不外发）、公网 http 拒绝带 key 出站、redirect 拒绝。
  // R4 P0 两条不变量：①key 绑定来源（resolveDiscoveryTarget，已存 key
  // 只发已存 origin，换供应商未填新 key 不自动发现）；②代际+私密复检
  // ——发起捕获 generation，完成落缓存/返回前校验，clear/换配置/开
  // 私密后结果丢弃不落盘、kind 明说（aborted/private），清痕后
  // llm_cfg 不许以只剩 modelsCache 的形态复活。
  // 缓存：24h 内新鲜且 key 指纹一致直接用（force 强制重拉；换 key
  // 不吃新鲜缓存掩盖鉴权失败）；过期先拉新，拉失败保留旧列表并以
  // stale+error 明说；无缓存且拉失败 → 抛 DiscoveryError，UI 手填兜底。
  // 返回 {models, providerId, base, protocol, fetchedAt, fromCache, stale,
  //       defaultModel, defaultReason, error?}；不自动改已保存 model，
  //       点选走 selectModel（不丢 key/会话）。opts.signal 可取消。
  // 取消全部在途发现（base/key 编辑、切供应商、销毁时调用）：
  // 返回取消个数。被取消的发现以 kind=aborted 结束，不落缓存。
  cancelDiscovery() {
    let n = 0;
    for (const ctrl of [...inflightDiscoveries]) { ctrl.abort(); n += 1; }
    return n;
  },

  async discoverModels(opts = {}) {
    if (!hydrated) await ready;
    if (gateUnknown) {
      throw new DiscoveryError('private',
        `私密模式状态无法确证（${gateUnknownReason}）：已拒绝拉模型列表（fail-closed）；请重新保存模型配置后再试`);
    }
    const gen = generation;
    const wasPrivate = !!cache.privateMode;
    const target = resolveDiscoveryTarget(opts);
    if (!target.base) {
      throw new DiscoveryError('no-base', '还没填 API 地址，先选供应商或填地址');
    }
    // 自动发现绑定（R5 P2-1）：opts.boundOrigin = typed key 填写时
    // 的地址 origin；防抖窗口内改 base 到新 origin 不自动外发，
    // 也不拿旧缓存冒充新地址结果。手动刷新不传 boundOrigin。
    if (opts.boundOrigin && !opts.confirmKeyReuse
      && originOf(target.base) !== originOf(opts.boundOrigin)) {
      throw new DiscoveryError('key-mismatch',
        '地址已改动：为原地址填的 key 不会自动发给新地址；确认新地址无误后点「刷新列表」手动拉',
        { hint: '手动刷新或保存才算确认新地址。' });
    }
    const check = endpointRejection(target.base);
    if (!check.ok) {
      throw new DiscoveryError('insecure',
        `模型 API 地址不安全，已拒绝带 key 拉列表：${check.warnings.join('；') || '请使用 https'}`);
    }
    const baseForUrl = check.normalized
      ? normalizeCfg({ base: check.normalized }, cache).base : target.base;
    const cacheId = modelsCacheKey({ ...target, base: baseForUrl });
    const cached = (cache.modelsCache || {})[cacheId] || null;
    const nowMs = typeof opts.now === 'function' ? opts.now() : Date.now();
    const finish = (entry, extra) => {
      const pick = pickDefaultModel(entry.models, {
        current: opts.currentModel ?? cache.model ?? '',
        fallbackModels: target.provider?.fallbackModels || [],
      });
      return {
        models: [...entry.models], providerId: target.providerId,
        base: baseForUrl, protocol: target.protocol,
        fetchedAt: entry.fetchedAt, defaultModel: pick.model,
        defaultReason: pick.reason, ...extra,
      };
    };
    // 完成时复检（落缓存与返回之前各一次）：代际已变（clear/清痕/
    // 换配置/私密开关都 bump）→ 丢弃；发起后新开私密且目标是远程
    // → 丢弃。请求已出站不可召回，但落盘与返回必须停。
    const assertStillValid = () => {
      if (!wasPrivate && cache.privateMode && !isLocalEndpoint(baseForUrl)) {
        throw new DiscoveryError('private',
          '拉取期间开了私密模式：远程模型列表已丢弃、没有保存',
          { hint: '关掉私密模式后可重新拉；本地模型名可手动填。' });
      }
      if (gen !== generation) {
        throw new DiscoveryError('aborted',
          '配置已变化或已清除：这次拉到的模型列表已丢弃、没有保存',
          { hint: '确认当前配置后再刷新列表。' });
      }
    };
    const keyFp = keyFingerprint(target.key);
    // 缓存可用须指纹一致（新鲜与过期兜底同口径，R5 P2-9）：无指纹
    // 旧条目/换账号旧列表不冒充本次 key 的结果。keyWithheld（已存
    // key 被扣住、无本次 key）时旧列表同样不展示。
    const cachedUsable = cached && !target.keyWithheld
      && (cached.keyFp || '') === keyFp ? cached : null;
    if (cachedUsable && !opts.force && isCacheFresh(cachedUsable, nowMs)) {
      // 缓存命中本次未出站：transport=null 明说，不冒充通道。
      return finish(cachedUsable, { fromCache: true, stale: false, transport: null });
    }
    // 本地端点可免 key 发现（与 configured 口径一致，非私密亦然）；
    // 远程无 key：已存 key 被绑定不变量扣住时明说，不拿旧 key 试。
    const allowNoKey = isLocalEndpoint(baseForUrl);
    if (!target.key && !allowNoKey) {
      const err = new DiscoveryError('no-key', target.keyWithheld
        ? '换了供应商还没填这家的 key：不会拿已保存的旧 key 去试，填上这家的 key 后列表会自动出现'
        : '还没填 key：填上 key 就能自动拉模型列表');
      if (cachedUsable) {
        return finish(cachedUsable, {
          fromCache: true, stale: true, transport: null,
          error: { kind: err.kind, message: err.message },
        });
      }
      throw err;
    }
    // 在途取消注册（R5 P2-2）：外部 signal 与 cancelDiscovery()
    // 都汇到内部 ctrl，纯发现层 body 阶段同样可取消。
    const ctrl = new AbortController();
    const onExternalAbort = () => ctrl.abort();
    opts.signal?.addEventListener?.('abort', onExternalAbort, { once: true });
    if (opts.signal?.aborted) ctrl.abort();
    inflightDiscoveries.add(ctrl);
    // R6 E1：本次 discover 的 set 是否可能已落盘（set 调用前置位，
    // 含 set 抛错但原生侧已写的含糊失败）。落盘后校验失败
    // （aborted/private）时据此排队回滚写，见 catch。
    let persistMayHaveLanded = false;
    try {
      // 预 abort 不出站（arch P2-6 llm 侧：纯层不自查 signal，
      // 本层出站前先查，fetchImpl 忽略 signal 也不会真发请求）。
      if (ctrl.signal.aborted) {
        throw new DiscoveryError('aborted', '已取消拉取模型列表');
      }
      const { models, transport: discTransport } = await discoverModelsPure({
        base: baseForUrl, protocol: target.protocol, key: target.key,
        allowNoKey, boundOrigin: opts.boundOrigin,
        fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs, signal: ctrl.signal,
        maxBodyBytes: opts.maxBodyBytes,
      });
      assertStillValid();
      const entry = {
        models, fetchedAt: nowMs, providerId: target.providerId,
        base: baseForUrl, protocol: target.protocol,
        ...(keyFp ? { keyFp } : {}),
      };
      // 落盘窗口（R5 P0 E1）：校验通过前绝不 mutate 共享 cache——
      // 旧实现先 mutate 再落盘，落盘 IPC 窗口内开私密/换配置时，
      // 后续 save 的 snapshot 继承已污染的 modelsCache 落盘，
      // 「已丢弃、没有保存」成假报。现口径：persist 用局部
      // snapshot，落盘前在队列内复检代际/私密（排队期间变化则
      // 真丢弃、根本不 set），落盘后复检通过才 commit 内存；
      // set 已在途时开私密，私密 save 排队在后、snapshot 不含
      // 远程列表，最终落盘状态与「没有保存」文案一致。clear 同
      // 窗口：remove 排队在后覆盖，最终为空。
      // R6 E1 变体补下半场：set 已在途时取消（无后续 save 覆盖）
      // 或开私密但私密 save 落盘失败（覆盖落空）时，磁盘残留
      // 远程列表与「没有保存」文案不符——catch 里排队回滚写
      // 当前 cache 把磁盘拉回与内存一致（见 catch 注释）。
      let cachePersisted = true;
      try {
        await enqueuePersist(async () => {
          assertStillValid(); // 落盘前复检：排队期间开私密/换配置/清痕 → 丢弃不 set
          if (ctrl.signal.aborted) {
            throw new DiscoveryError('aborted', '已取消拉取模型列表');
          }
          const nextCache = sanitizeModelsCache(
            { ...(cache.modelsCache || {}), [cacheId]: entry }, nowMs,
            [target.key, cache.key, cache.localKey, ...(cache.profiles || []).map((x) => x.key)].filter(Boolean));
          const snapshot = { ...cache, modelsCache: nextCache };
          persistMayHaveLanded = true; // set 一旦发出即可能落盘
          await secureStore.set(SECURE_KEY, JSON.stringify(snapshot));
        });
      } catch (e) {
        if (e instanceof DiscoveryError) throw e; // 复检丢弃不是落盘失败
        cachePersisted = false; // 落盘失败不吞：列表照常返回但明说
      }
      assertStillValid(); // 落盘等待期间 clear/开私密：结果丢弃明说
      if (ctrl.signal.aborted) {
        throw new DiscoveryError('aborted', '已取消拉取模型列表');
      }
      // 复检通过才 commit 内存（与当前 cache 合并，防并发发现互覆）
      cache = { ...cache, modelsCache: sanitizeModelsCache(
        { ...(cache.modelsCache || {}), [cacheId]: entry }, nowMs,
        [target.key, cache.key, cache.localKey, ...(cache.profiles || []).map((x) => x.key)].filter(Boolean)) };
      return finish(entry, {
        fromCache: false, stale: false, cachePersisted, transport: discTransport ?? null,
      });
    } catch (e) {
      const err = e instanceof DiscoveryError ? e
        : new DiscoveryError('network', '连不上对方拉模型列表：检查网络与地址',
          { detail: redactText(e?.message || e) });
      // 代际/私密丢弃与用户取消不走过期缓存兜底（旧列表也不许复活上屏）
      if (err.kind === 'aborted' || err.kind === 'private') {
        // R6 E1 回滚写：本次 set 可能已落盘而落盘后校验失败时，
        // 排队重写当前 cache（clear 后 cache 为空则 remove），使
        // 磁盘最终态与「已丢弃、没有保存」一致、重启不复活远程
        // 列表。语义要点：①写执行时刻的当前 cache 而非入队时
        // snapshot——更新的合法 save 无论排在回滚前（其配置已在
        // cache 里，回滚写同值）还是回滚后（其落盘排队在后覆盖）
        // 都不会被旧值覆盖，故回滚走 raw 队列不带代际守卫（带
        // 守卫反而会在私密 save 失败时被代际跳过、兜底落空）；
        // ②await 回滚完成才抛错，调用方看到拒绝时磁盘已拉回；
        // ③回滚本身失败不掩盖原错误，但明说进 message（文案
        // 不许继续假报「没有保存」）。set 未发出（排队期复检
        // 丢弃/出站前取消）时 persistMayHaveLanded 为 false，
        // 磁盘未被本次污染，不做多余写。
        if (persistMayHaveLanded) {
          try {
            await enqueuePersistRaw(async () => {
              if (!cache || Object.keys(cache).length === 0) {
                await secureStore.remove(SECURE_KEY);
                eraseLegacy();
              } else {
                await secureStore.set(SECURE_KEY, JSON.stringify({ ...cache }));
              }
            });
          } catch {
            err.rollbackFailed = true;
            err.message += '（且回滚落盘失败，重启后可能仍看到这次列表，请重新保存一次模型配置）';
          }
        }
        throw err;
      }
      assertStillValid();
      if (cachedUsable) {
        // 过期缓存兜底：旧列表可用但明说过期+刷新失败原因
        return finish(cachedUsable, {
          fromCache: true, stale: true, transport: err.transport ?? null,
          error: {
            kind: err.kind, message: err.message, status: err.status,
            transport: err.transport ?? null,
          },
        });
      }
      throw err;
    } finally {
      inflightDiscoveries.delete(ctrl);
      opts.signal?.removeEventListener?.('abort', onExternalAbort);
    }
  },

  // 点选模型：只换 model，key/base/协议/私密态原样保留（会话不丢归
  // 前端，本层不碰对话状态）。走 save 同一落盘/校验路径。
  async selectModel(model) {
    const name = typeof model === 'string' ? model.trim() : '';
    if (!name || /\s/.test(name)) throw new TypeError('模型名不能为空或带空格');
    await llm.save({ model: name });
    return { model: name };
  },

  // 一键切换已保存模型：地址/key/协议整套换，不用重填。走 save
  // 同一校验/落盘路径（key 与地址是保存时配对的，显式整套传入）。
  async switchProfile(id) {
    const p = (cache.profiles || []).find((x) => x.id === id);
    if (!p) throw new TypeError('这个已保存模型不存在了，刷新列表再试');
    await llm.save({
      base: p.base, key: p.key, model: p.model, protocol: p.protocol,
      providerId: p.providerId, presetId: p.providerId,
    });
    return llm.profiles.find((x) => x.id === id) || { id, model: p.model };
  },

  // 删一条已保存（当前正在用的不删，先切走再删，防删完又被
  // 当前配置自动入列复活、用户以为没删掉）。
  async removeProfile(id) {
    const list = cache.profiles || [];
    const target = list.find((x) => x.id === id);
    if (!target) return { removed: false };
    const cur = llm.profiles.find((x) => x.id === id);
    if (cur?.current) throw new TypeError('正在用的模型不能删，先切到别的再删');
    await llm.save({ profiles: list.filter((x) => x.id !== id) });
    return { removed: true };
  },

  // scope=all 清后内存失效（装配层调用，P0-1）：cfg 缓存清、代际 bump 使
  // 排队落盘失效、安全区键排队删除（覆盖 pending 旧写）。不走 save 语义。
  async _invalidateAfterClear() {
    const was = !!cache.privateMode;
    cache = {};
    generation += 1;
    hydrated = true; gateUnknown = false; gateUnknownReason = null;
    lastError = null;
    if (was) notifyPrivateMode();
    await enqueuePersist(async () => {
      await secureStore.remove(SECURE_KEY);
      eraseLegacy();
    }).catch(() => {}); // 删除失败由清痕后端复扫兜底明说，此处不吞报告
    return { invalidated: true, generation };
  },
};

// 门面/抽取层便捷查询：私密模式下禁止把对话写入记忆（规则/LLM 抽取都停）
export function isMemoryWritePaused() {
  return !!cache.privateMode || gateUnknown || !hydrated;
}

// 自动记住是否开启（默认开；私密/闸未知时写入本就暂停，此值不放行写入）
export function isMemoryAutoRemember() {
  return cache.memoryAutoRemember !== false;
}

// 写入暂停的真因（R3 P1）：kind='private' 真私密 / 'unknown' 配置状态
// 未确证（损坏/读失败/未水合）/ null 未暂停。UI 明说必须用它区分，
// 不许拿 writePaused 布尔直接套「私密模式开着」文案（假状态）。
export function memoryWritePauseInfo() {
  if (cache.privateMode) {
    return {
      paused: true, kind: 'private',
      reason: '私密模式开着，记忆写入已暂停',
      recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
    };
  }
  if (gateUnknown) {
    return {
      paused: true, kind: 'unknown',
      reason: `模型配置状态未确证（${gateUnknownReason || '无法确证私密模式状态'}），记忆写入已暂停`,
      recovery: '去「我的 → 模型 API」重新保存模型配置后恢复',
    };
  }
  if (!hydrated) {
    return {
      paused: true, kind: 'unknown',
      reason: '模型配置还没读完，私密模式状态未确证，记忆写入先暂停',
      recovery: '稍等片刻再记；若一直这样，去「我的 → 模型 API」重新保存配置',
    };
  }
  return { paused: false, kind: null, reason: null, recovery: null };
}

// ---------------------------------------------------------------- 错误分类
function getHeader(headers, name) {
  if (!headers) return null;
  try {
    if (typeof headers.get === 'function') return headers.get(name);
  } catch { /* 落到普通对象路径 */ }
  if (headers instanceof Map) {
    for (const [k, v] of headers) if (String(k).toLowerCase() === name) return v;
    return null;
  }
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && String(pair[0]).toLowerCase() === name) return pair[1];
    }
    return null;
  }
  if (typeof headers === 'object') {
    for (const k of Object.keys(headers)) if (k.toLowerCase() === name) return headers[k];
  }
  return null;
}

// Retry-After：秒数或 HTTP-date（RFC 9110）。返回 ms，无法解析返回 undefined。
export function parseRetryAfterMs(value, nowMs = Date.now()) {
  if (value === null || value === undefined || value === '') return undefined;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return Math.max(0, t - nowMs);
  return undefined;
}

function retryAfterFromHeaders(headers, nowMs) {
  const ms = getHeader(headers, 'retry-after-ms');
  if (ms !== null && ms !== undefined && /^\d+(\.\d+)?$/.test(String(ms).trim())) {
    return Math.round(Number(ms));
  }
  return parseRetryAfterMs(getHeader(headers, 'retry-after'), nowMs);
}

// 六类主分类（401/403 auth、429 rate-limit、5xx server、408 timeout、
// 其余 4xx/3xx bad-response）+ status/retryAfterMs 可观测字段。
// detail 为服务端错误摘要（调用方已截断），此处再过 redact。
export function classifyHttpError(status, headers, detail = '', nowMs = Date.now()) {
  const suffix = detail ? `（${String(detail).slice(0, 240)}）` : '';
  const retryAfterMs = retryAfterFromHeaders(headers, nowMs);
  const extra = { status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  if (status === 401 || status === 403) {
    return makeError(ERR.LLM_AUTH,
      `模型 API 鉴权失败（${status}），检查 key 是否正确/有权限${suffix}`, { ...extra });
  }
  if (status === 402) {
    return makeError(ERR.LLM_AUTH,
      `模型账户余额不足（402），去服务商后台充值后再试${suffix}`, { ...extra });
  }
  if (status === 429) {
    return makeError(ERR.LLM_RATE_LIMIT,
      `模型 API 限流（429），稍后自动重试${suffix}`, { retryable: true, ...extra });
  }
  if (status === 408) {
    return makeError(ERR.LLM_TIMEOUT,
      `模型 API 请求超时（408）${suffix}`, { retryable: true, timeoutKind: 'server', ...extra });
  }
  if (status >= 500 && status <= 599) {
    const retryable = [500, 502, 503, 504].includes(status);
    return makeError(ERR.LLM_SERVER,
      `模型服务暂时不可用（${status}）${retryable ? '，稍后自动重试' : ''}${suffix}`,
      { retryable, ...extra });
  }
  return makeError(ERR.LLM_BAD_RESPONSE,
    `模型 API 拒绝请求（${status}），检查模型名与接口地址${suffix}`, { ...extra });
}

// 流内 error 事件 / 非流式 error 体：尽量映射回同一套分类。
function classifyProviderError(errorObj) {
  const message = typeof errorObj?.message === 'string' ? errorObj.message : '';
  const rawCode = errorObj?.code ?? errorObj?.type ?? '';
  const numeric = Number(errorObj?.status ?? errorObj?.status_code ?? rawCode);
  if (Number.isInteger(numeric) && numeric >= 400 && numeric <= 599) {
    return classifyHttpError(numeric, null, message);
  }
  const codeStr = String(rawCode).toLowerCase();
  if (/insufficient.*balance|balance.*insufficient|payment/.test(`${codeStr} ${message.toLowerCase()}`)) {
    return makeError(ERR.LLM_AUTH,
      `模型账户余额不足，去服务商后台充值后再试${message ? `（${message.slice(0, 240)}）` : ''}`,
      { status: 402 });
  }
  if (/rate.?limit|too_many_requests|quota/.test(codeStr)) {
    return makeError(ERR.LLM_RATE_LIMIT, `模型 API 限流${message ? `（${message.slice(0, 240)}）` : ''}`,
      { retryable: true, status: 429 });
  }
  if (/invalid_api_key|authentication|unauthorized|permission/.test(codeStr)) {
    return makeError(ERR.LLM_AUTH, `模型 API 鉴权失败${message ? `（${message.slice(0, 240)}）` : ''}`,
      { status: 401 });
  }
  if (/server_error|overloaded|service_unavailable/.test(codeStr)) {
    return makeError(ERR.LLM_SERVER, `模型服务暂时不可用${message ? `（${message.slice(0, 240)}）` : ''}`,
      { retryable: true, status: 503 });
  }
  if (/context_length|invalid_request|model_not_found/.test(codeStr)) {
    return makeError(ERR.LLM_BAD_RESPONSE,
      `模型 API 拒绝请求${message ? `（${message.slice(0, 240)}）` : ''}`, { status: 400 });
  }
  // 未知流内错误：首 delta 前允许有界重试（瞬时故障常见），之后由上层转 stream-broken
  return makeError(ERR.LLM_BAD_RESPONSE,
    `模型返回错误${message ? `（${message.slice(0, 240)}）` : ''}`, { retryable: true });
}

// ---------------------------------------------------------------- SSE 解析
// 容忍 \r\n、多行 data、注释 keepalive、chunk 任意切分；同时容忍不发空行
// 分隔的非标准服务端（data 一旦构成完整 JSON 立即派发）。
// R11-1：旧口径每行 data 全量 join+JSON.parse 试凑齐、无事件总帽，
// 永不凑齐的多行 data 二次方 CPU（416KB 同步冻 25.6s，8MiB 总帽内
// 分钟级、定时器无法抢占）。现三件套：①事件累积总帽 2Mi 字符
// （与 dispatch SSE_EVENT_CAP 同口径），超帽明说拒绝、由 consumeStream
// cancel 断流；②增量括号/字符串扫描（每字符只扫一次）判断 JSON
// 对象是否凑齐，只在括号归零那一刻试 parse 一次，parse 失败即标记
// 本事件不再试凑（等空行标准派发，届时由 onEvent 明说坏 JSON），
// 杜绝逐行全量 join/parse；③单行有界，防无换行巨行无界累积。
// R12-1：③的旧实现 buf+=chunk+indexOf 全量扫描在小 chunk 长行
// 下仍二次方（2MiB 行 1KiB chunk 6.5s），换 providers 单源
// SseLineBuffer：parts 数组+只扫新文本，凑齐行 join 一次，线性。
const SSE_EVENT_MAX_CHARS = 2 * 1024 * 1024;
// 单行上限：合法 data 行 ≤ 事件帽+字段前缀；注释/event 行同帽，
// 超限同属失控端点，明说拒绝不断言假成功。
const SSE_LINE_MAX_CHARS = SSE_EVENT_MAX_CHARS + 1024;

class SseParser {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.lines = new SseLineBuffer(SSE_LINE_MAX_CHARS, () => this.oversize('单行'));
    this.resetEvent();
  }

  resetEvent() {
    this.dataLines = [];
    this.dataChars = 0; // 当前事件 data 累积总长（含 join 换行）
    this.eventType = '';
    // 增量 JSON 凑齐扫描状态（仅 data 以 { 开头时启用）
    this.scanStarted = false; // 已见首个非空白字符
    this.scanJson = false;    // 首字符是 {，值得扫括号
    this.scanDead = false;    // 已判不可能靠续行凑齐，不再试 parse
    this.depth = 0;
    this.inString = false;
    this.escaped = false;
  }

  oversize(what) {
    return makeError(ERR.LLM_BAD_RESPONSE,
      `模型流式响应${what}超过上限（单个事件 ${SSE_EVENT_MAX_CHARS} 字符），已中断拒绝并保留已生成内容`,
      { retryable: false, detail: 'oversize-event' });
  }

  push(text) {
    this.lines.push(text, (line) => this.line(line));
  }

  // 增量扫一段 data 文本（joined 口径：行间补 \n），返回 true 表示
  // 括号刚归零、疑似凑齐完整 JSON 对象，值得试 parse 一次。
  scan(text) {
    let balanced = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (!this.scanStarted) {
        if (c === ' ' || c === '\t' || c === '\r' || c === '\n') continue;
        this.scanStarted = true;
        this.scanJson = c === '{';
        if (!this.scanJson) { this.scanDead = true; return false; }
      }
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === '\\') this.escaped = true;
        else if (c === '"') this.inString = false;
        continue;
      }
      if (c === '"') this.inString = true;
      else if (c === '{' || c === '[') this.depth += 1;
      else if (c === '}' || c === ']') {
        this.depth -= 1;
        if (this.depth === 0) balanced = true;
        else if (this.depth < 0) { this.scanDead = true; return false; }
      } else if (this.depth === 0 && c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n') {
        // 对象已闭合后又来非空白：续行只会拼出两个对象/尾巴，
        // 不可能再凑成单个 JSON，等空行派发由 onEvent 明说。
        this.scanDead = true;
        return false;
      }
    }
    return balanced && this.depth === 0 && !this.inString;
  }

  line(line) {
    if (line === '') { this.dispatch(); return; }
    if (line.startsWith(':')) return; // keepalive 注释
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') {
      this.dataChars += value.length + 1; // +1 为 join 换行
      if (this.dataChars > SSE_EVENT_MAX_CHARS) throw this.oversize('单个事件');
      this.dataLines.push(value);
      if (this.dataLines.length === 1 && value.trim() === '[DONE]') {
        this.dispatch();
        return;
      }
      if (this.scanDead) return;
      // joined 口径扫描：本行 + 行间换行，每字符只扫一次。
      if (this.scan(value) || this.scan('\n')) {
        // 只用 parse 成功与否判断是否凑齐；dispatch 的错误
        // （流内 error 事件、onDelta 抛错）必须原样上抛，绝不能被吞。
        let complete = true;
        try { JSON.parse(this.dataLines.join('\n')); } catch { complete = false; }
        if (complete) this.dispatch();
        else this.scanDead = true; // 括号归零却 parse 不过：续行救不回，不再试
      }
    } else if (field === 'event') {
      this.eventType = value.trim().slice(0, 128);
    }
    // id/retry 等字段与聊天无关，忽略
  }

  dispatch() {
    if (!this.dataLines.length) { this.resetEvent(); return; }
    const data = this.dataLines.join('\n');
    const eventType = this.eventType;
    this.resetEvent();
    this.onEvent(data, eventType);
  }

  flush() {
    const rest = this.lines.takeRest();
    if (rest) this.line(rest.replace(/\r$/, ''));
    this.dispatch();
  }
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

// 多模态图片块（P0-②）：内部 canonical part {type:'image', mediaType, data}
// （data 为 base64 本体）；Anthropic 转 image/source 块，OpenAI 转
// image_url data URL。MiniMax Anthropic 端点已真 key 探活通（2026-12-22）。
export const MAX_IMAGES_PER_MESSAGE = 4;
export const MAX_IMAGE_BASE64_CHARS = 4_000_000;
const IMAGE_MEDIA_RE = /^image\/(jpeg|png|webp|gif)$/;
function imagePartOf(part) {
  if (!part || part.type !== 'image') return null;
  let mediaType = part.mediaType || '';
  let data = part.data || '';
  if (!data && typeof part.dataUrl === 'string') {
    const m = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(part.dataUrl);
    if (m) { mediaType = m[1]; data = m[2]; }
  }
  if (mediaType === 'image/jpg') mediaType = 'image/jpeg';
  if (!IMAGE_MEDIA_RE.test(mediaType) || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) {
    throw new TypeError('图片块不合法：只支持 jpeg/png/webp/gif 的 base64 图片');
  }
  if (data.length > MAX_IMAGE_BASE64_CHARS) {
    throw new TypeError('图片太大了（压缩后仍超限），换张小点的图');
  }
  return { mediaType, data };
}
function anthropicContent(content) {
  if (typeof content === 'string') return content;
  const parts = [];
  let images = 0;
  for (const part of content) {
    const img = imagePartOf(part);
    if (img) {
      images += 1;
      if (images > MAX_IMAGES_PER_MESSAGE) throw new TypeError(`一条消息最多发 ${MAX_IMAGES_PER_MESSAGE} 张图`);
      parts.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
    } else if (typeof part?.text === 'string' && part.text) {
      parts.push({ type: 'text', text: part.text });
    } else if (part?.type === 'tool_use' || part?.type === 'tool_result') {
      parts.push(part); // 工具块透传（与 pi 工具层合并口径一致）
    } else if (part) {
      throw new TypeError(`不支持的消息内容块类型：${part.type || '未知'}`);
    }
  }
  return parts.length ? parts : '';
}
function openaiContent(content) {
  if (typeof content === 'string') return content;
  const parts = [];
  let images = 0;
  for (const part of content) {
    const img = imagePartOf(part);
    if (img) {
      images += 1;
      if (images > MAX_IMAGES_PER_MESSAGE) throw new TypeError(`一条消息最多发 ${MAX_IMAGES_PER_MESSAGE} 张图`);
      parts.push({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.data}` } });
    } else if (typeof part?.text === 'string' && part.text) {
      parts.push({ type: 'text', text: part.text });
    } else if (part?.type === 'tool_calls' || part?.type === 'tool') {
      parts.push(part);
    } else if (part) {
      throw new TypeError(`不支持的消息内容块类型：${part.type || '未知'}`);
    }
  }
  return parts.length ? parts : '';
}

function deltaTextOf(json) {
  // Anthropic 流式：content_block_delta 的 text_delta 是正文，
  // thinking_delta 是思考链不混入；message_start/delta/stop 无正文。
  if (json?.type === 'content_block_delta') {
    return json.delta?.type === 'text_delta' && typeof json.delta.text === 'string'
      ? json.delta.text : '';
  }
  if (json?.type === 'content_block_start') {
    return json.content_block?.type === 'text' && typeof json.content_block.text === 'string'
      ? json.content_block.text : '';
  }
  const choice = json?.choices?.[0];
  if (!choice) return '';
  // reasoning_content 是思考链，不混进回答正文
  return contentToText(choice.delta?.content)
    || contentToText(choice.message?.content)
    || (typeof choice.text === 'string' ? choice.text : '');
}

// ---------------------------------------------------------------- 工具调用
// A 方案工具层（2026-12-22）：原生 function calling 双协议累积。
// OpenAI: choices[].delta.tool_calls[] 按 index 分片（id/name 首片、
// arguments 逐片拼）；Anthropic: content_block_start(tool_use) +
// content_block_delta(input_json_delta.partial_json 逐片拼)。
// 产出统一 [{id,name,args}]，args 解析失败保留 __unparsed 交校验层拒绝。
function collectToolDelta(state, json) {
  const tc = json?.choices?.[0]?.delta?.tool_calls;
  if (Array.isArray(tc)) {
    for (const frag of tc) {
      const key = `o${frag?.index ?? state.toolCalls.size}`;
      let cur = state.toolCalls.get(key);
      if (!cur) { cur = { id: '', name: '', argsRaw: '' }; state.toolCalls.set(key, cur); }
      if (frag?.id) cur.id = String(frag.id);
      if (frag?.function?.name) cur.name += String(frag.function.name);
      if (typeof frag?.function?.arguments === 'string') cur.argsRaw += frag.function.arguments;
      state.sawToolCall = true;
    }
  }
  if (json?.type === 'content_block_start' && json.content_block?.type === 'tool_use') {
    const key = `a${json.index ?? state.toolCalls.size}`;
    state.toolCalls.set(key, {
      id: String(json.content_block.id || ''),
      name: String(json.content_block.name || ''),
      argsRaw: '',
      argsObj: json.content_block.input && typeof json.content_block.input === 'object'
        && Object.keys(json.content_block.input).length ? json.content_block.input : null,
    });
    state.sawToolCall = true;
  }
  if (json?.type === 'content_block_delta' && json.delta?.type === 'input_json_delta') {
    const key = `a${json.index ?? 0}`;
    let cur = state.toolCalls.get(key);
    if (!cur) { cur = { id: '', name: '', argsRaw: '' }; state.toolCalls.set(key, cur); }
    if (typeof json.delta.partial_json === 'string') cur.argsRaw += json.delta.partial_json;
    state.sawToolCall = true;
  }
}
function finalizeToolCalls(state) {
  return [...state.toolCalls.values()]
    .filter((c) => c.name)
    .map((c) => {
      let args = c.argsObj || {};
      if (!c.argsObj && c.argsRaw) {
        try { args = JSON.parse(c.argsRaw); }
        catch { args = { __unparsed: c.argsRaw.slice(0, 500) }; }
      }
      return { id: c.id, name: c.name, args };
    });
}
function collectToolJson(state, json) {
  const msg = json?.choices?.[0]?.message;
  if (Array.isArray(msg?.tool_calls)) {
    msg.tool_calls.forEach((c, i) => {
      state.toolCalls.set(`o${i}`, {
        id: String(c?.id || ''), name: String(c?.function?.name || ''),
        argsRaw: typeof c?.function?.arguments === 'string' ? c.function.arguments : '',
        argsObj: c?.function?.arguments && typeof c.function.arguments === 'object'
          ? c.function.arguments : null,
      });
      state.sawToolCall = true;
    });
  }
  if (Array.isArray(json?.content)) {
    json.content.forEach((b, i) => {
      if (b?.type === 'tool_use') {
        state.toolCalls.set(`a${i}`, {
          id: String(b.id || ''), name: String(b.name || ''),
          argsRaw: '', argsObj: b.input ?? {},
        });
        state.sawToolCall = true;
      }
    });
  }
}

// ---------------------------------------------------------------- 请求引擎
const CONSUMER_ERROR = Symbol('llm-consumer-error');

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new TypeError('messages 必须是非空数组');
  }
  for (const m of messages) {
    if (!m || typeof m.role !== 'string' || !m.role
      || (typeof m.content !== 'string' && !Array.isArray(m.content))) {
      throw new TypeError('每条 message 需要 role 与 content（string 或 parts 数组）');
    }
  }
}

// 私有/局域网端点超时放宽（2026-12-22 模拟器实测缺陷）：家里
// llama.cpp 30B 约 9 tok/s，长历史 prompt 处理首字可达分钟级，
// 云端口径总超时 60s/idle 30s 必中断（首轮返回中断、重试响应
// 超时）。私有端点默认总 10 分钟、idle 3 分钟；流式每 chunk
// 重置 idle（consumeStream feed），生成中不断流即续命。调用方
// 显式传 timeoutMs/idleTimeoutMs 时尊重原值不放宽。
export const PRIVATE_TIMEOUT_MS = 600_000;
export const PRIVATE_IDLE_TIMEOUT_MS = 180_000;
export function timeoutsForBase(base, options = {}) {
  if (!isPrivateBase(base)) return {};
  const out = {};
  if (options.timeoutMs === undefined) out.timeoutMs = PRIVATE_TIMEOUT_MS;
  if (options.idleTimeoutMs === undefined) out.idleTimeoutMs = PRIVATE_IDLE_TIMEOUT_MS;
  return out;
}

function validateOptions(options) {
  const o = {
    timeoutMs: 60000, idleTimeoutMs: 30000, retries: 2,
    baseRetryDelayMs: 500, maxRetryDelayMs: 30000,
    // 流式累计上限（P1）：正文字符 + 原始字节双帽，防恶意/失控端点灌爆内存
    maxResponseChars: 1_000_000, maxResponseBytes: 8 * 1024 * 1024,
    ...options,
  };
  for (const k of ['maxResponseChars', 'maxResponseBytes']) {
    if (!(o[k] > 0) && o[k] !== Infinity) throw new TypeError(`${k} 必须为正数`);
  }
  for (const k of ['timeoutMs', 'idleTimeoutMs']) {
    if (!(o[k] > 0) && o[k] !== Infinity) throw new TypeError(`${k} 必须为正数`);
  }
  if (!Number.isInteger(o.retries) || o.retries < 0) {
    throw new TypeError('retries 必须是非负整数');
  }
  o.retries = Math.min(o.retries, 5); // 有界重试，防调用方误传把请求放大
  if (!(o.baseRetryDelayMs >= 0) || !(o.maxRetryDelayMs >= 0)) {
    throw new TypeError('重试退避参数必须是非负数');
  }
  return o;
}

async function readErrorDetail(res) {
  try {
    // 逐块读帽 8KiB（R9-1）：旧口径 res.text() 全量入内存再 slice，
    // 恶意/失控端点 500+大 body 可在超时窗口内灌爆 WebView。超帽
    // 只留帽内前缀并 cancel 断流，摘要口径不变。
    const { text: clipped } = await readBodyCapped(res, 8192);
    if (!clipped) return '';
    try {
      const j = JSON.parse(clipped);
      const msg = j?.error?.message || j?.message || '';
      if (msg) return redactText(String(msg)).slice(0, 240);
    } catch { /* 非 JSON 错误体走原文摘要 */ }
    return redactText(clipped.replace(/\s+/g, ' ').trim()).slice(0, 240);
  } catch (e) {
    if (e?.name === 'AbortError') throw e; // 交给上层按 abort 原因分类
    return '';
  }
}

async function consumeStream(res, state, emit, resetIdle, limits = {}) {
  let sawDone = false;
  const parser = new SseParser((data, eventType) => {
    const trimmed = data.trim();
    if (trimmed === '[DONE]') { sawDone = true; return; }
    if (!trimmed.startsWith('{')) {
      // 非 JSON data 视为 keepalive 噪声；但显式 error 事件要报错
      if (eventType === 'error') {
        throw makeError(ERR.LLM_BAD_RESPONSE,
          `模型返回错误（${trimmed.slice(0, 240)}）`, { retryable: true });
      }
      return;
    }
    let json;
    try { json = JSON.parse(trimmed); } catch (e) {
      throw makeError(ERR.LLM_BAD_RESPONSE, '模型流式响应不是合法 JSON', {
        retryable: true, cause: e,
      });
    }
    if (json?.error) throw classifyProviderError(json.error);
    collectToolDelta(state, json);
    const text = deltaTextOf(json);
    if (text) emit(text);
  });

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let rawBytes = 0;
  const feed = (chunk) => {
    // 字符串 chunk 按 UTF-8 字节数计数（arch P2-6 llm 侧同族：
    // 按字符数计多字节 payload 可超字节上限通过）
    rawBytes += typeof chunk === 'string'
      ? encoder.encode(chunk).length
      : (chunk?.byteLength ?? chunk?.length ?? 0);
    if (rawBytes > (limits.maxResponseBytes ?? Infinity)) {
      throw makeError(ERR.LLM_BAD_RESPONSE,
        `模型流式响应超过累计大小上限（${limits.maxResponseBytes} 字节），已中断并保留已生成内容`,
        { retryable: false });
    }
    resetIdle();
    const text = typeof chunk === 'string'
      ? chunk
      : decoder.decode(chunk, { stream: true });
    if (text) parser.push(text);
  };

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) feed(value);
      }
    } catch (e) {
      try { await reader.cancel(); } catch { /* 已断开 */ }
      throw e;
    } finally {
      try { reader.releaseLock(); } catch { /* 已释放 */ }
    }
  } else if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of res.body) feed(chunk);
  } else if (typeof res.text === 'function') {
    // 无流式 body 的环境兜底（R9-1）：先按字节帽裁再喂解析器，
    // 超帽明说拒绝，不整包入内存后才判（保留量 ≤ 帽）。
    const cap = limits.maxResponseBytes ?? Infinity;
    const { text, truncated } = await readBodyCapped(res, cap);
    if (truncated) {
      throw makeError(ERR.LLM_BAD_RESPONSE,
        `模型流式响应超过累计大小上限（${limits.maxResponseBytes} 字节），已中断并保留已生成内容`,
        { retryable: false });
    }
    feed(text);
  } else {
    throw makeError(ERR.LLM_BAD_RESPONSE, '模型响应没有可读的流式 body', { retryable: true });
  }
  const tail = decoder.decode();
  if (tail) parser.push(tail);
  parser.flush();
  if (!state.full && !state.sawToolCall) {
    throw makeError(ERR.LLM_BAD_RESPONSE,
      sawDone ? '模型返回了空回复' : '模型流式响应提前结束且无内容', { retryable: true });
  }
  return state.full;
}

async function consumeJson(res, resetIdle, limits = {}, state = null) {
  // 逐块读帽（R9-1）：旧口径 res.text() 全量后判 8MiB，判定前内存
  // 无界。reader 逐块按 UTF-8 字节计数（arch P2-6 同族），超帽
  // cancel 断流并明说拒绝；content-length 预检超帽零读直接断。
  // 每块重置 idle 与流式同口径，总超时仍封顶慢滴。
  const maxBytes = limits.maxResponseBytes ?? Infinity;
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(maxBytes) && Number.isFinite(declared) && declared > maxBytes) {
    cancelResponseBody(res);
    throw makeError(ERR.LLM_BAD_RESPONSE,
      `模型响应超过累计大小上限（${limits.maxResponseBytes} 字节），已拒绝`, { retryable: false });
  }
  const { text, truncated } = await readBodyCapped(res, maxBytes, { onChunk: resetIdle });
  if (truncated) {
    throw makeError(ERR.LLM_BAD_RESPONSE,
      `模型响应超过累计大小上限（${limits.maxResponseBytes} 字节），已拒绝`, { retryable: false });
  }
  resetIdle();
  let json;
  try { json = JSON.parse(text); } catch (e) {
    throw makeError(ERR.LLM_BAD_RESPONSE, '模型响应不是合法 JSON', { retryable: true, cause: e });
  }
  if (json?.error) throw classifyProviderError(json.error);
  if (state) collectToolJson(state, json);
  // Anthropic 非流式：content 是 [{type:'text',text}] 块数组，thinking 块不混入
  const anthropicText = Array.isArray(json?.content)
    ? json.content.filter((b) => b?.type === 'text').map((b) => b.text || '').join('')
    : '';
  const content = anthropicText
    || contentToText(json?.choices?.[0]?.message?.content)
    || deltaTextOf(json);
  if (!content && !state?.sawToolCall) {
    throw makeError(ERR.LLM_BAD_RESPONSE, '模型返回了空回复', { retryable: true });
  }
  if (content.length > (limits.maxResponseChars ?? Infinity)) {
    throw makeError(ERR.LLM_BAD_RESPONSE,
      `模型回复超过累计大小上限（${limits.maxResponseChars} 字符），已拒绝`, { retryable: false });
  }
  return content;
}

function normalizeAttemptError(e, { abortKind, state, externalSignal }) {
  if (e?.[CONSUMER_ERROR]) return e.original; // onDelta 自身抛错，原样透传不分类不重试
  const partial = state.full || undefined;
  const hasPartial = state.deltaCount > 0;

  if (abortKind === 'external' || (e?.name === 'AbortError' && externalSignal?.aborted)) {
    return makeError(ERR.LLM_ABORTED, '已取消本次模型请求', { partial });
  }
  if (abortKind === 'total') {
    return makeError(ERR.LLM_TIMEOUT, '模型请求总超时，已保留已生成内容', {
      partial, timeoutKind: 'total',
    });
  }
  if (abortKind === 'idle') {
    if (hasPartial) {
      return makeError(ERR.LLM_STREAM_BROKEN, '模型流式响应长时间无数据，已中断并保留已生成内容', {
        partial, timeoutKind: 'idle',
        cause: makeError(ERR.LLM_TIMEOUT, 'idle 超时', { timeoutKind: 'idle' }),
      });
    }
    return makeError(ERR.LLM_TIMEOUT, '模型长时间无响应（idle 超时）', {
      retryable: true, timeoutKind: 'idle',
    });
  }

  const isClassified = e && typeof e.code === 'string'
    && (e.code.startsWith('llm/') || e.code.startsWith('security/'));
  if (isClassified) {
    if (hasPartial && e.code !== ERR.LLM_STREAM_BROKEN
      && e.code !== ERR.LLM_ABORTED && e.code !== ERR.LLM_TIMEOUT) {
      // 首 delta 后一切失败统一 stream-broken 带 partial，原始分类进 cause
      return makeError(ERR.LLM_STREAM_BROKEN,
        `模型流式响应中断，已保留已生成内容（${e.message}）`,
        { partial, cause: e, ...(e.status ? { status: e.status } : {}) });
    }
    if (partial && e.partial === undefined) e.partial = partial;
    return e;
  }

  // fetch/reader 的裸异常：断网、DNS、连接重置、半截流都落这里。
  // 局域网 http 连不上多半服务没开/IP 变了/不在同一网络，
  // 明说这个可能，不让用户对着「检查网络」干瞪眼（P1）。
  const effBase = effectiveCfg().base;
  const v = effBase ? validateEndpointSafe(effBase) : null;
  const cleartextHint = v?.scheme === 'http' && v.hostClass && v.hostClass !== 'loopback'
    ? '；该端点是局域网地址，确认手机与电脑同一 WiFi、服务开着、IP 没被 DHCP 换掉'
    : '';
  const networkErr = makeError(ERR.LLM_NETWORK,
    `连不上模型 API（${e?.message || e}），检查网络与接口地址${cleartextHint}`,
    { retryable: true, cause: e });
  if (hasPartial) {
    return makeError(ERR.LLM_STREAM_BROKEN,
      '模型流式响应中断，已保留已生成内容', { partial, cause: networkErr });
  }
  return networkErr;
}

async function runChat({ messages: rawMessages, onDelta, options, stream }) {
  // harmful-suspect 不进 system 注入（评审 E9）：带标记消息整条剔除，
  // 其余逐字透传（不做内容审查）。剔除后为空则显式报错，不发空请求。
  const messages = Array.isArray(rawMessages)
    ? rawMessages.filter((m) => !(Array.isArray(m?.flags)
      && m.flags.includes('harmful-suspect')))
      .map((m) => { const { flags: _flags, ...rest } = m; return rest; })
    : rawMessages;
  validateMessages(messages);
  if (onDelta !== null && typeof onDelta !== 'function') {
    throw new TypeError('onDelta 必须是函数');
  }
  const opts = validateOptions(options || {});
  // 出站默认走原生流式桥（绕 WebView CORS，见 native-http.js），
  // 无原生插件时回落全局 fetch；测试注入 fetchImpl 优先不变。
  // 通道明说（R16 P3 五处一口径）：实际通道随错误 err.transport
  // 暴露，成功面经 llm.transport getter 查当前默认通道（chat
  // 返回纯文本契约不变，不塞字段破坏调用方）。
  const outbound = opts.fetchImpl
    ? { fetchImpl: opts.fetchImpl, transport: 'injected' }
    : resolveOutboundFetch();
  const fetchImpl = outbound.fetchImpl;
  const transport = outbound.transport;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const random = typeof opts.random === 'function' ? opts.random : Math.random;
  if (!hydrated) await ready; // 未水合不抢跑出站：等确证私密状态（P1 fail-closed）
  if (gateUnknown) {
    const err = makeError(ERR.GOV_REJECTED,
      `私密模式状态无法确证（${gateUnknownReason}）：已拒绝发送（fail-closed，不默认放行）；请在「我的 → 模型 API」重新保存配置`);
    lastError = err;
    throw err;
  }
  const sleepImpl = typeof opts.sleep === 'function'
    ? opts.sleep
    : (ms) => new Promise((resolve) => {
      setTimeout(resolve, ms); // 不 unref：sleep 被 await，须 ref 住事件循环
    });

  if (!hydrated) await ready; // 未水合不抢跑出站：等确证私密状态（P1 fail-closed）
  if (gateUnknown) {
    const err = makeError(ERR.GOV_REJECTED,
      `私密模式状态无法确证（${gateUnknownReason}）：已拒绝发送（fail-closed，不默认放行）；请在「我的 → 模型 API」重新保存配置`);
    lastError = err;
    throw err;
  }
  if (cache.privateMode && !cache.localBase) {
    const err = makeError(ERR.GOV_REJECTED,
      '私密模式已开启但未设置本地模型端点：已拒绝发送（不走远程模型 API）；请设置本地端点或关掉私密模式');
    lastError = err;
    throw err;
  }
  if (!llm.configured) {
    const err = makeError(ERR.LLM_NOT_CONFIGURED,
      '未配置模型 API：去「我的 → 模型 API」填 base / key / model');
    lastError = err;
    throw err;
  }
  const eff = effectiveCfg();
  const endpointCheck = endpointRejection(eff.base);
  if (!endpointCheck.ok) {
    const err = makeError(ERR.SEC_INSECURE_URL,
      `模型 API 地址不安全，已拒绝发送 key：${endpointCheck.warnings.join('；') || '请使用 https'}`);
    lastError = err;
    throw err;
  }
  if (opts.signal?.aborted) {
    const err = makeError(ERR.LLM_ABORTED, '已取消本次模型请求');
    lastError = err;
    throw err;
  }

  const baseForUrl = endpointCheck.normalized
    ? normalizeCfg({ base: endpointCheck.normalized }, cache).base
    : eff.base;
  // 私有端点放宽超时（见 timeoutsForBase）：本地慢模型长历史不中断。
  Object.assign(opts, timeoutsForBase(baseForUrl, options || {}));
  const anthropic = eff.protocol === 'anthropic';
  const url = anthropic ? `${baseForUrl}/v1/messages` : `${baseForUrl}/chat/completions`;
  const extras = { ...(opts.requestExtras || {}) };
  delete extras.model; delete extras.messages; delete extras.stream; // 核心字段不可被覆盖
  delete extras.system; delete extras.max_tokens;
  delete extras.tools; delete extras.tool_choice; // 工具规格只走 opts.tools 单源
  // messages 逐字透传：App 不做内容审查/改写（隐私原则），限制只来自提供方。
  // Anthropic 协议差异只做格式转换：system 抽到顶层、max_tokens 必填、
  // 只留 user/assistant 轮次，文本内容一字不改。
  let body;
  if (anthropic) {
    const system = messages.filter((m) => m.role === 'system')
      .map((m) => contentToText(m.content)).filter(Boolean).join('\n\n');
    const turns = messages.filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: anthropicContent(m.content) }));
    if (!turns.length) throw new TypeError('Anthropic 协议至少需要一条 user/assistant 消息');
    body = JSON.stringify({
      model: eff.model,
      max_tokens: Number(opts.maxTokens) > 0 ? Number(opts.maxTokens) : 4096,
      ...(system ? { system } : {}),
      messages: turns, stream,
      ...(Array.isArray(opts.tools) && opts.tools.length ? { tools: opts.tools } : {}),
      ...extras,
    });
  } else {
    body = JSON.stringify({
      model: eff.model,
      messages: messages.map((m) => ({ role: m.role, content: openaiContent(m.content) })),
      stream,
      ...(Array.isArray(opts.tools) && opts.tools.length ? { tools: opts.tools } : {}),
      ...extras,
    });
  }

  const state = { full: '', deltaCount: 0, toolCalls: new Map(), sawToolCall: false };
  const emit = (text) => {
    if (state.full.length + text.length > opts.maxResponseChars) {
      throw makeError(ERR.LLM_BAD_RESPONSE,
        `模型流式回复超过累计大小上限（${opts.maxResponseChars} 字符），已中断并保留已生成内容`,
        { retryable: false });
    }
    state.full += text;
    state.deltaCount += 1;
    if (onDelta) {
      try { onDelta(text); } catch (e) {
        const wrapped = new Error('onDelta consumer error');
        wrapped[CONSUMER_ERROR] = true;
        wrapped.original = e;
        throw wrapped;
      }
    }
  };

  const deadline = now() + opts.timeoutMs;
  let currentAbort = null;
  let totalFired = false;
  const totalTimer = opts.timeoutMs === Infinity ? null : setTimeout(() => {
    totalFired = true;
    currentAbort?.('total');
  }, Math.min(opts.timeoutMs, 2147483647));
  // total/idle 超时定时器不 unref：被 await 的请求须 ref 住事件循环。

  const sleepAbortable = async (delay) => {
    const remaining = deadline - now();
    if (remaining <= 0) {
      throw makeError(ERR.LLM_TIMEOUT, '模型请求总超时', { timeoutKind: 'total' });
    }
    const truncated = delay > remaining;
    const wait = Math.min(delay, remaining);
    let onAbort;
    try {
      await Promise.race([
        sleepImpl(wait),
        new Promise((_, reject) => {
          if (!opts.signal) return; // 无外部信号时此 promise 永不 settle，race 靠 sleep
          onAbort = () => reject(makeError(ERR.LLM_ABORTED, '已取消本次模型请求'));
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) opts.signal.removeEventListener('abort', onAbort);
    }
    if (opts.signal?.aborted) throw makeError(ERR.LLM_ABORTED, '已取消本次模型请求');
    if (truncated || totalFired || now() >= deadline) {
      throw makeError(ERR.LLM_TIMEOUT, '模型请求总超时', { timeoutKind: 'total' });
    }
  };

  try {
    for (let attempt = 1; ; attempt += 1) {
      const ctrl = new AbortController();
      let abortKind = null;
      const abortWith = (kind) => {
        if (!abortKind) {
          abortKind = kind;
          try { ctrl.abort(); } catch { /* 已中止 */ }
        }
      };
      currentAbort = abortWith;
      if (totalFired) abortWith('total');
      const onExternal = () => abortWith('external');
      opts.signal?.addEventListener?.('abort', onExternal, { once: true });
      if (opts.signal?.aborted) abortWith('external');

      let idleTimer = null;
      const resetIdle = () => {
        if (opts.idleTimeoutMs === Infinity) return;
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => abortWith('idle'), Math.min(opts.idleTimeoutMs, 2147483647));
      };
      resetIdle(); // 等首字节也算 idle

      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: stream ? 'text/event-stream' : 'application/json',
            // 本地端点免 key 时不发鉴权头；有 key 才发（远程必填，见 configured）。
            // 鉴权头集合走 authHeaders 单一真相源（CORS 口径见
            // providers.js：Anthropic 兼容默认 Bearer 单头）。
            // key 只进请求头，不进 URL/日志。
            ...authHeaders({
              protocol: eff.protocol, providerId: eff.providerId,
              base: baseForUrl, key: eff.key,
            }),
          },
          body,
          signal: ctrl.signal,
          // redirect:'error'（R4 P1 E3）：跨源重定向不剥 x-api-key，
          // key 只许去用户选定的地址，重定向一律拒绝不跟随。
          redirect: 'error',
          credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        resetIdle();
        if (!res.ok) {
          const detail = await readErrorDetail(res);
          throw classifyHttpError(res.status, res.headers, detail, now());
        }
        const full = stream
          ? await consumeStream(res, state, emit, resetIdle, opts)
          : await consumeJson(res, resetIdle, opts, state);
        lastError = null;
        return opts.wantToolCalls
          ? { text: full, toolCalls: finalizeToolCalls(state) }
          : full;
      } catch (e) {
        const err = normalizeAttemptError(e, {
          abortKind, state, externalSignal: opts.signal,
        });
        if (err && typeof err === 'object') {
          err.attempts = attempt;
          err.transport = transport;
        }
        // 重试铁律：首 delta 前 + 可重试 + 有余量 + 非用户取消/总超时
        const canRetry = state.deltaCount === 0 && !state.sawToolCall
          && err?.retryable === true
          && attempt <= opts.retries
          && abortKind !== 'external'
          && abortKind !== 'total';
        if (!canRetry) {
          lastError = err instanceof Error && err.code ? err : lastError;
          throw err;
        }
        const jitter = Math.min(1, Math.max(0, Number(random()) || 0)) * 250;
        const delay = err.retryAfterMs !== undefined
          ? Math.min(opts.maxRetryDelayMs, err.retryAfterMs + jitter)
          : Math.min(opts.maxRetryDelayMs, opts.baseRetryDelayMs * 2 ** (attempt - 1) + jitter);
        await sleepAbortable(delay); // 退避期取消/总超时在此抛出，不再发请求
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
        opts.signal?.removeEventListener?.('abort', onExternal);
        if (currentAbort === abortWith) currentAbort = null;
      }
    }
  } catch (e) {
    if (e && typeof e === 'object' && e.code && lastError !== e) lastError = e;
    throw e;
  } finally {
    if (totalTimer) clearTimeout(totalTimer);
  }
}

// 契约签名：chatStream(messages, onDelta, {signal, timeoutMs, idleTimeoutMs, retries})
// 附加可注入项（测试/抽取用，不破坏契约）：fetchImpl/sleep/now/random/
// baseRetryDelayMs/maxRetryDelayMs/requestExtras。
export async function chatStream(messages, onDelta = () => {}, options = {}) {
  return runChat({ messages, onDelta, options, stream: true });
}

// 非流式补全（M5 抽取等结构化场景）：同一套分类/重试/超时；无 delta 概念，
// 失败可重试不产生用户可见 partial。契约外附加导出，不影响冻结签名。
export async function chatComplete(messages, options = {}) {
  return runChat({ messages, onDelta: null, options, stream: false });
}

// 工具调用通道（A 方案工具层）：options.tools 为协议规格（tool-layer
// toolsForProtocol 生成），返回 {text, toolCalls:[{id,name,args}]}。
// 供应商不支持 tools 时多半回 400——调用方据此降级 JSON 意图兜底，
// 本模块不静默吞掉改走无工具（不假装模型看过工具表）。
export async function chatWithTools(messages, onDelta = () => {}, options = {}) {
  return runChat({
    messages, onDelta, stream: true,
    options: { ...options, wantToolCalls: true },
  });
}
