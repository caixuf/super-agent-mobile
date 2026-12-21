// 供应商目录 + 上游模型自动发现（线 L，2026-12-21 用户需求：
// 「接入 Hermes 供应商，也不用选择模型，接入就能自动出现上游列表」）。
//
// 目录来源（一手核，不臆造，2026-12-21 查证）：
//   - source='ccp'：家里 WSL CCP 注册表 registry/models.yaml 实登记
//     （deepseek / minimax / ark 等 api_base + endpoint_kind），其中
//     MiniMax 国内、DeepSeek 已有 ping 实测（见 llm.js MODEL_PRESETS 注释）。
//   - source='hermes'：Hermes 原生 provider 插件目录
//     plugins/model-providers/*/  的 ProviderProfile（base_url/api_mode/
//     auth_type），本机 hermes-v100 源码实查；未逐家真 key 实测，
//     verified=false 的条目 UI/文档明说「未实测」，发现失败有手动兜底。
//   - CCP 里的个人中转（qpcmqam/aiweber/trae 本地）与需额外请求头的
//     opencode（x-opencode-session）不进内置目录：前者是私人地址不该
//     随包分发，后者本模块不发额外头、接了也通不了——都走「自定义」
//     或等额外头支持，README 明说。
//
// OAuth：Hermes 里 MiniMax/Anthropic/Qwen/Codex 有 OAuth 登录流，但那是
// 桌面浏览器流程，移动端未接（无回调/令牌保管实现）；本目录一律走
// API key，UI 明说，不假装支持 OAuth。
//
// 发现口径：GET {base}/v1/models（base 已以 /vN 结尾则 {base}/models），
// Anthropic 协议带 x-api-key + anthropic-version，OpenAI 兼容带 Bearer。
// 请求只带鉴权必需头，不带对话/记忆/设备信息；key 不进 URL/日志/错误。
// 本文件是纯逻辑（目录/URL/解析/分类/默认选中/缓存策略），私密闸与
// 落盘在 llm.js 接线层——发现请求与聊天同闸（fail-closed）。
// R4 线 N 硬化：纯 discoverModels 自带端点安全闸（公网 http/非 http(s)
// 拒绝、剥 userinfo/query、redirect:'error' 防 x-api-key 跨源转发），
// 不靠调用方自觉；模型 id 过 secret 形态/本此 key 过滤（服务端回显
// key 不许落缓存/上屏）；缓存条目绑 key 指纹（换 key 不吃新鲜缓存掩盖
// 鉴权失败）、fetchedAt 未来毒化丢弃。key 绑定来源不变量（已存 key
// 只发已存 origin）在 llm.js 接线层，契约 M11/§9.12。
import { isSecretLike, validateEndpoint } from './security.js';

export const PROVIDERS = [
  {
    id: 'minimax-cn', label: 'MiniMax 国内', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.cn/anthropic',
    auth: 'api_key', source: 'ccp', verified: true,
    fallbackModels: ['MiniMax-M3.1-Flash', 'MiniMax-M4'],
    note: '填 MiniMax 国内站的 key（国内/国际站 key 不通用）。',
  },
  {
    id: 'minimax-intl', label: 'MiniMax 国际', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.io/anthropic',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 MiniMax 国际站的 key（国内/国际站 key 不通用）。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'deepseek', label: 'DeepSeek', vendor: 'DeepSeek',
    protocol: 'anthropic', base: 'https://api.deepseek.com/anthropic',
    auth: 'api_key', source: 'ccp', verified: true,
    fallbackModels: ['deepseek-flash'],
    note: '填 DeepSeek 的 key，注意账户余额。',
  },
  {
    id: 'kimi-cn', label: 'Kimi 国内', vendor: 'Moonshot',
    protocol: 'openai', base: 'https://api.moonshot.cn/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 Kimi（Moonshot）国内站的 key。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'kimi-intl', label: 'Kimi 国际', vendor: 'Moonshot',
    protocol: 'openai', base: 'https://api.moonshot.ai/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 Kimi（Moonshot）国际站的 key。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'anthropic', label: 'Anthropic Claude', vendor: 'Anthropic',
    protocol: 'anthropic', base: 'https://api.anthropic.com',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 Anthropic 的 API key（订阅账号不能直接用，要 API key）。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'openai', label: 'OpenAI', vendor: 'OpenAI',
    protocol: 'openai', base: 'https://api.openai.com/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 OpenAI 的 API key（订阅账号不能直接用，要 API key）。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'alibaba-cn', label: '阿里百炼国内', vendor: 'Alibaba',
    protocol: 'openai', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填阿里百炼的 key。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'zai', label: 'Z.AI GLM', vendor: 'Z.AI',
    protocol: 'openai', base: 'https://api.z.ai/api/paas/v4',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: ['glm-5.2', 'glm-5', 'glm-4-9b'],
    note: '填 Z.AI 的 key。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'ark', label: '火山方舟', vendor: 'Volcengine',
    protocol: 'anthropic', base: 'https://ark.cn-beijing.volces.com/api/plan',
    auth: 'api_key', source: 'ccp', verified: false,
    fallbackModels: ['ark-code-latest'],
    note: '填火山方舟的 key。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'openrouter', label: 'OpenRouter', vendor: 'OpenRouter',
    protocol: 'openai', base: 'https://openrouter.ai/api/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 OpenRouter 的 key。未实测：列表拉不到可手填模型名。',
  },
  {
    id: 'custom-openai', label: '自定义（OpenAI 兼容）', vendor: '自定义',
    protocol: 'openai', base: '',
    auth: 'api_key', source: 'custom', verified: false,
    fallbackModels: [],
    note: '其它 OpenAI 兼容服务，自己填地址；填 key 后同样自动拉模型列表，拉不到可手填模型名。',
  },
  {
    id: 'custom-anthropic', label: '自定义（Anthropic 兼容）', vendor: '自定义',
    protocol: 'anthropic', base: '',
    auth: 'api_key', source: 'custom', verified: false,
    fallbackModels: [],
    note: '其它 Anthropic 兼容服务，自己填地址；填 key 后同样自动拉模型列表，拉不到可手填模型名。',
  },
];
export const DEFAULT_PROVIDER_ID = 'minimax-cn';

// 旧模型预设 id → 供应商 id（已保存配置的 presetId 迁移读法，不丢选择）
export const PROVIDER_ID_ALIASES = {
  'minimax-flash': 'minimax-cn',
  'minimax-m4': 'minimax-cn',
  'minimax-deepseek-flash': 'minimax-cn',
  'deepseek-flash': 'deepseek',
};

export function providerById(id) {
  const canonical = PROVIDER_ID_ALIASES[id] || id;
  return PROVIDERS.find((p) => p.id === canonical) || null;
}

// 按 base+protocol 反查目录（用户手填地址时也能认出是哪家）
export function providerByBase(base, protocol) {
  const norm = String(base || '').replace(/\/+$/, '');
  if (!norm) return null;
  return PROVIDERS.find((p) => p.base && p.base === norm
    && (!protocol || p.protocol === protocol)) || null;
}

// 列表缓存过期策略：24 小时内算新鲜（直接用、不发请求）；过期先展示
// 旧列表+时间戳并尝试刷新，刷新失败保留旧列表并明说过期——不假装
// 新鲜、不因刷新失败把列表清空。手动「刷新列表」永远强制重拉。
export const MODELS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MODELS_CACHE_MAX_ENTRIES = 8;
export const MODELS_CACHE_MAX_MODELS = 200;

export function modelsCacheKey({ providerId = '', base = '', protocol = '' } = {}) {
  return `${providerId || 'custom'}|${String(base).replace(/\/+$/, '')}|${protocol}`;
}

export function isCacheFresh(entry, nowMs = Date.now()) {
  if (!entry || !Array.isArray(entry.models) || !entry.models.length
    || !Number.isFinite(entry.fetchedAt)) return false;
  const age = nowMs - entry.fetchedAt;
  // fetchedAt 在未来（存量毒化/时钟回拨）不算新鲜：负 age 恒真会让
  // 缓存永生、鉴权失败被掩盖（R4 P1）。
  return age >= 0 && age < MODELS_CACHE_TTL_MS;
}

// key 指纹（cyrb53，非密码学）：缓存条目只记指纹不记 key 本体，
// 新鲜命中须指纹与本次 key 一致——同供应商换账号/换错 key 不吃
// 旧列表免请求（R4 P1）。指纹与 key 同住 llm_cfg 安全区，不新增
// 暴露面；空 key（本地免鉴权）指纹为空串。
export function keyFingerprint(key) {
  const s = String(key || '');
  if (!s) return '';
  let h1 = 0xdeadbeef; let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

// 模型 id 可用性（R4 P1 E2）：服务端把本次 key/secret 形态串回显成
// 模型 id 时一律丢弃，不许落缓存、不许上屏（截图/分享面泄漏）。
export function isUsableModelId(id, key = '') {
  if (typeof id !== 'string') return false;
  const s = id.trim();
  if (!s || s.length > 200 || /\s/.test(s)) return false;
  if (key && key.length >= 4 && s.includes(key)) return false;
  if (isSecretLike(s)) return false;
  return true;
}

// 落盘前清洗缓存（llm_cfg.modelsCache）：只留模型 id/时间戳/身份/
// key 指纹，绝不带 key 本体；形态不对的条目丢弃不报错（缓存坏了
// 重拉即可，不毁配置）。fetchedAt 超过 now+5min（时钟偏差容忍）的
// 条目按毒化丢弃，不钳成「刚拉的」冒充新鲜；secret 形态模型 id
// 同样丢弃（存量毒化缓存读时自愈）。
export function sanitizeModelsCache(input, nowMs = Date.now()) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  const entries = Object.entries(input)
    .filter(([, v]) => v && typeof v === 'object'
      && Array.isArray(v.models) && Number.isFinite(v.fetchedAt)
      && v.fetchedAt <= nowMs + 5 * 60 * 1000)
    .sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)
    .slice(0, MODELS_CACHE_MAX_ENTRIES);
  for (const [k, v] of entries) {
    const models = [...new Set(v.models
      .filter((m) => isUsableModelId(m))
      .map((m) => m.trim()))].slice(0, MODELS_CACHE_MAX_MODELS);
    if (!models.length) continue;
    out[String(k).slice(0, 300)] = {
      models,
      fetchedAt: Math.min(v.fetchedAt, nowMs),
      providerId: typeof v.providerId === 'string' ? v.providerId.slice(0, 64) : '',
      base: typeof v.base === 'string' ? v.base.slice(0, 300) : '',
      protocol: v.protocol === 'anthropic' ? 'anthropic' : 'openai',
      ...(typeof v.keyFp === 'string' && /^[0-9a-f]{16}$/.test(v.keyFp)
        ? { keyFp: v.keyFp } : {}),
    };
  }
  return out;
}

// 发现地址：base 已以 /vN 结尾（OpenAI 兼容常见）→ {base}/models；
// 否则 → {base}/v1/models（Anthropic 协议与裸域名同口径）。
// 用户把完整 endpoint 粘进来时先剥后缀，避免拼出双层路径。
export function modelsUrl(base) {
  let raw = String(base || '').trim();
  // 纯层直调也剥 userinfo/query/fragment（R4 P2：带 ?key= 的 base
  // 不许拼出 ?key=abc/v1/models，凭据不进 URL）。
  try {
    const u = new URL(raw);
    u.username = ''; u.password = ''; u.search = ''; u.hash = '';
    raw = u.toString();
  } catch { /* 非 URL 形态交给上层校验拒绝，这里只做字符串剥后缀 */ }
  const norm = raw.replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '')
    .replace(/\/v1\/messages$/, '')
    .replace(/\/+$/, '');
  if (!norm) return '';
  if (/\/models$/.test(norm)) return norm;
  return /\/v\d+$/.test(norm) ? `${norm}/models` : `${norm}/v1/models`;
}

// 默认选中策略（秘书便宜档优先，明说理由）：
// 已选模型还在列表里 → 不动；否则 flash/mini/haiku/lite/nano 类便宜档；
// 再否则目录 fallback 里第一个在列表的；都没有 → 列表首个并明说。
const CHEAP_PATTERNS = [
  /flash/i, /(^|[-_/])mini(?!max)([-_/]|$)/i, /haiku/i, /lite/i, /nano/i,
];
export function pickDefaultModel(models, { current = '', fallbackModels = [] } = {}) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (!list.length) return { model: '', reason: 'empty' };
  if (current && list.includes(current)) return { model: current, reason: 'current' };
  for (const pat of CHEAP_PATTERNS) {
    const hits = list.filter((m) => pat.test(m));
    if (!hits.length) continue;
    // 便宜档里优先目录推荐档（实测 MiniMax 上游同时供 DeepSeek-Flash 与
    // MiniMax-M3.1-Flash，秘书默认应落在自家推荐档而非列表顺序第一）。
    const preferred = fallbackModels.find((fb) => hits.includes(fb));
    return { model: preferred || hits[0], reason: 'cheap' };
  }
  for (const fb of fallbackModels) {
    if (list.includes(fb)) return { model: fb, reason: 'fallback' };
  }
  return { model: list[0], reason: 'first' };
}

export class DiscoveryError extends Error {
  constructor(kind, message, { status, hint, detail } = {}) {
    super(message);
    this.name = 'DiscoveryError';
    this.kind = kind; // auth|balance|rate-limit|not-supported|server|http|
    // network|timeout|empty|bad-shape|no-base|no-key|insecure|private|
    // aborted|key-mismatch（已存 key 与目标地址不绑定，拒绝复用）
    if (status !== undefined) this.status = status;
    this.hint = hint || '也可以手动填模型名，不影响保存。';
    // 上游原文只进 detail（已 scrub），不拼进 message 上屏（R4 体验：
    // Failed to fetch / invalid api key 这类英文串不给用户看）。
    if (detail) this.detail = String(detail).slice(0, 160);
  }
}

function scrub(text, key) {
  let s = String(text ?? '');
  if (key && key.length >= 4) s = s.split(key).join('•••');
  return s;
}

// 上游列表形态：OpenAI {data:[{id}]} / Anthropic {data:[{id,display_name}]}
// / 部分兼容 {models:[{id|name}]} / 裸数组。认不出 → bad-shape 明说，
// 空数组 → empty 明说——两者都不许假装成「没有模型可选」静默。
export function parseModelsPayload(payload, { key = '' } = {}) {
  let list = null;
  if (Array.isArray(payload)) list = payload;
  else if (Array.isArray(payload?.data)) list = payload.data;
  else if (Array.isArray(payload?.models)) list = payload.models;
  if (!list) {
    throw new DiscoveryError('bad-shape',
      '对方返回了，但不是模型列表格式（没有 data/models 数组）');
  }
  const rawIds = list
    .map((m) => (typeof m === 'string' ? m : (m?.id || m?.name || '')))
    .filter((x) => typeof x === 'string' && x.trim());
  // 回显过滤（R4 P1）：含本次 key / secret 形态的 id 不进列表，
  // 更不许随缓存落盘或上屏。
  const ids = [...new Set(rawIds
    .filter((x) => isUsableModelId(x, key))
    .map((x) => x.trim()))];
  if (!ids.length) {
    throw new DiscoveryError('empty', rawIds.length
      ? '对方返回的列表里没有可用模型名（像凭据的内容已过滤掉）：核对地址是不是填错了服务'
      : '对方返回了空模型列表：这个 key 可能没有可用模型，或列表接口不对外');
  }
  return ids.slice(0, 500);
}

function classifyStatus(status, detail, key) {
  const opts = (extra = {}) => ({ ...extra, detail: detail ? scrub(detail, key) : undefined });
  if (status === 401 || status === 403) {
    return new DiscoveryError('auth',
      `key 被拒绝了（${status}）：检查有没有粘全、是不是这家的 key、是否已过期`,
      opts({ status }));
  }
  if (status === 402) {
    return new DiscoveryError('balance',
      `账户余额不足（402）：去服务商后台充值后再拉列表`, opts({ status }));
  }
  if (status === 429) {
    return new DiscoveryError('rate-limit',
      `被限流了（429）：等一分钟再刷新列表`, opts({ status }));
  }
  if (status === 404 || status === 405 || status === 501) {
    return new DiscoveryError('not-supported',
      `这家没有开放模型列表接口（${status}）：地址或协议可能不对，或这家不支持自动发现`,
      opts({ status }));
  }
  if (status >= 500) {
    return new DiscoveryError('server',
      `对方服务出错（${status}）：不是你的配置问题，稍后刷新`, opts({ status }));
  }
  return new DiscoveryError('http',
    `对方拒绝了列表请求（${status}）：核对地址、协议与 key 是否属于这家`,
    opts({ status }));
}

// 纯发现：只发一个 GET，只带鉴权必需头。私密闸/缓存落盘由 llm.js
// 接线层做（同闸口径）；端点安全闸本函数自带（R4 P1：不靠调用方
// 自觉，settings fake-store 兜底直调也不许公网 http 带 key 出站）。
export async function discoverModels({
  base, protocol = 'openai', key = '', allowNoKey = false,
  fetchImpl, timeoutMs = 10000, signal,
} = {}) {
  const url = modelsUrl(base);
  if (!url) throw new DiscoveryError('no-base', '还没填 API 地址，先选供应商或填地址');
  const check = validateEndpoint(url);
  if (!check.ok || !['http', 'https'].includes(check.scheme)) {
    throw new DiscoveryError('insecure',
      `模型 API 地址不安全，已拒绝带 key 拉列表：${check.warnings.join('；') || '请使用 https'}`);
  }
  if (!key && !allowNoKey) {
    throw new DiscoveryError('no-key', '还没填 key：填上 key 就能自动拉模型列表');
  }
  const anthropic = protocol === 'anthropic';
  const headers = { Accept: 'application/json' };
  if (anthropic) {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  const doFetch = typeof fetchImpl === 'function'
    ? fetchImpl : (...a) => globalThis.fetch(...a);
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); },
    Math.min(Math.max(timeoutMs, 1), 2147483647));
  timer.unref?.();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onAbort, { once: true });
  if (signal?.aborted) ctrl.abort();
  let res;
  try {
    res = await doFetch(url, {
      method: 'GET', headers, signal: ctrl.signal,
      // redirect:'error'（R4 P1 E3）：跨源重定向时浏览器只剥
      // Authorization、不剥 x-api-key 自定义头——key 的去向只许是
      // 用户选定的这个地址，重定向一律拒绝不跟随。
      redirect: 'error',
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
  } catch (e) {
    if (timedOut) {
      throw new DiscoveryError('timeout',
        `${Math.round(timeoutMs / 1000)} 秒没拉到模型列表（超时）：检查网络/代理，境外服务直连常会这样`);
    }
    if (signal?.aborted || e?.name === 'AbortError') {
      throw new DiscoveryError('aborted', '已取消拉取模型列表');
    }
    throw new DiscoveryError('network',
      '连不上对方拉模型列表：可能是地址不对、服务没开，或被跨域拦截',
      { detail: scrub(e?.message || e, key) });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const text = typeof res.text === 'function' ? await res.text() : '';
      try { detail = JSON.parse(text)?.error?.message || ''; }
      catch { detail = String(text).replace(/\s+/g, ' ').trim(); }
    } catch { /* 错误体读不到不掩盖状态分类 */ }
    throw classifyStatus(res.status, detail, key);
  }
  let payload;
  try {
    payload = typeof res.json === 'function' ? await res.json() : null;
  } catch {
    throw new DiscoveryError('bad-shape', '对方返回 200，但内容不是 JSON，认不出模型列表');
  }
  return { models: parseModelsPayload(payload, { key }), url, status: res.status };
}
