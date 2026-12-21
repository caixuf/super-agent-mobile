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

export const PROVIDERS = [
  {
    id: 'minimax-cn', label: 'MiniMax 国内', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.cn/anthropic',
    auth: 'api_key', source: 'ccp', verified: true,
    fallbackModels: ['MiniMax-M3.1-Flash', 'MiniMax-M4'],
    note: 'CCP 实登记+ping 实测；填 MiniMax 国内站的 key。Hermes 的 MiniMax OAuth 是桌面浏览器流，手机端未接，这里走 key。',
  },
  {
    id: 'minimax-intl', label: 'MiniMax 国际', vendor: 'MiniMax',
    protocol: 'anthropic', base: 'https://api.minimax.io/anthropic',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes minimax profile 的国际站端点，未实测；填 MiniMax 国际站的 key（与国内站 key 不通用）。',
  },
  {
    id: 'deepseek', label: 'DeepSeek', vendor: 'DeepSeek',
    protocol: 'anthropic', base: 'https://api.deepseek.com/anthropic',
    auth: 'api_key', source: 'ccp', verified: true,
    fallbackModels: ['deepseek-flash'],
    note: 'CCP 实登记（Anthropic 协议口）；填 DeepSeek 的 key，注意账户余额。Hermes 另有 OpenAI 口 api.deepseek.com/v1，可走自定义。',
  },
  {
    id: 'kimi-cn', label: 'Kimi 国内', vendor: 'Moonshot',
    protocol: 'openai', base: 'https://api.moonshot.cn/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes kimi-coding-cn 端点，未实测；填 Moonshot 国内站的 key。',
  },
  {
    id: 'kimi-intl', label: 'Kimi 国际', vendor: 'Moonshot',
    protocol: 'openai', base: 'https://api.moonshot.ai/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes kimi 目录里的国际站端点，未实测；填 Moonshot 国际站的 key。',
  },
  {
    id: 'anthropic', label: 'Anthropic Claude', vendor: 'Anthropic',
    protocol: 'anthropic', base: 'https://api.anthropic.com',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes anthropic profile 端点，未实测；填 Anthropic API key（Claude 订阅 OAuth 手机端未接）。',
  },
  {
    id: 'openai', label: 'OpenAI', vendor: 'OpenAI',
    protocol: 'openai', base: 'https://api.openai.com/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes 代码里的 OpenAI 官方端点，未实测；填 OpenAI API key（ChatGPT 订阅 OAuth 手机端未接）。',
  },
  {
    id: 'alibaba-cn', label: '阿里百炼国内', vendor: 'Alibaba',
    protocol: 'openai', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes alibaba-cn（DashScope 国内）端点，未实测；填百炼的 key。',
  },
  {
    id: 'zai', label: 'Z.AI GLM', vendor: 'Z.AI',
    protocol: 'openai', base: 'https://api.z.ai/api/paas/v4',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: ['glm-5.2', 'glm-5', 'glm-4-9b'],
    note: 'Hermes zai profile 端点，未实测；填 Z.AI 的 key。',
  },
  {
    id: 'ark', label: '火山方舟', vendor: 'Volcengine',
    protocol: 'anthropic', base: 'https://ark.cn-beijing.volces.com/api/plan',
    auth: 'api_key', source: 'ccp', verified: false,
    fallbackModels: ['ark-code-latest'],
    note: 'CCP 注册表实登记，未 ping 实测；填火山方舟的 key。',
  },
  {
    id: 'openrouter', label: 'OpenRouter', vendor: 'OpenRouter',
    protocol: 'openai', base: 'https://openrouter.ai/api/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: 'Hermes openrouter profile 端点，未实测；填 OpenRouter 的 key。',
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
  return !!entry && Array.isArray(entry.models) && entry.models.length > 0
    && Number.isFinite(entry.fetchedAt)
    && nowMs - entry.fetchedAt < MODELS_CACHE_TTL_MS;
}

// 落盘前清洗缓存（llm_cfg.modelsCache）：只留模型 id/时间戳/身份三件套，
// 绝不带 key；形态不对的条目丢弃不报错（缓存坏了重拉即可，不毁配置）。
export function sanitizeModelsCache(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  const entries = Object.entries(input)
    .filter(([, v]) => v && typeof v === 'object'
      && Array.isArray(v.models) && Number.isFinite(v.fetchedAt))
    .sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)
    .slice(0, MODELS_CACHE_MAX_ENTRIES);
  for (const [k, v] of entries) {
    const models = [...new Set(v.models
      .filter((m) => typeof m === 'string' && m.trim() && m.length <= 200)
      .map((m) => m.trim()))].slice(0, MODELS_CACHE_MAX_MODELS);
    if (!models.length) continue;
    out[String(k).slice(0, 300)] = {
      models,
      fetchedAt: v.fetchedAt,
      providerId: typeof v.providerId === 'string' ? v.providerId.slice(0, 64) : '',
      base: typeof v.base === 'string' ? v.base.slice(0, 300) : '',
      protocol: v.protocol === 'anthropic' ? 'anthropic' : 'openai',
    };
  }
  return out;
}

// 发现地址：base 已以 /vN 结尾（OpenAI 兼容常见）→ {base}/models；
// 否则 → {base}/v1/models（Anthropic 协议与裸域名同口径）。
// 用户把完整 endpoint 粘进来时先剥后缀，避免拼出双层路径。
export function modelsUrl(base) {
  const norm = String(base || '').trim().replace(/\/+$/, '')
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
  constructor(kind, message, { status, hint } = {}) {
    super(message);
    this.name = 'DiscoveryError';
    this.kind = kind; // auth|balance|rate-limit|not-supported|server|http|
    // network|timeout|empty|bad-shape|no-base|no-key|insecure|private|aborted
    if (status !== undefined) this.status = status;
    this.hint = hint || '也可以在下面手动填模型名，不影响保存。';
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
export function parseModelsPayload(payload) {
  let list = null;
  if (Array.isArray(payload)) list = payload;
  else if (Array.isArray(payload?.data)) list = payload.data;
  else if (Array.isArray(payload?.models)) list = payload.models;
  if (!list) {
    throw new DiscoveryError('bad-shape',
      '对方返回了，但不是模型列表格式（没有 data/models 数组）');
  }
  const ids = [...new Set(list
    .map((m) => (typeof m === 'string' ? m : (m?.id || m?.name || '')))
    .filter((x) => typeof x === 'string' && x.trim() && x.length <= 200)
    .map((x) => x.trim()))];
  if (!ids.length) {
    throw new DiscoveryError('empty',
      '对方返回了空模型列表：这个 key 可能没有可用模型，或列表接口不对外');
  }
  return ids.slice(0, 500);
}

function classifyStatus(status, detail, key) {
  const suffix = detail ? `（${scrub(detail, key).slice(0, 160)}）` : '';
  if (status === 401 || status === 403) {
    return new DiscoveryError('auth',
      `key 被拒绝了（${status}）：检查有没有粘全、是不是这家的 key、是否已过期${suffix}`,
      { status });
  }
  if (status === 402) {
    return new DiscoveryError('balance',
      `账户余额不足（402）：去服务商后台充值后再拉列表${suffix}`, { status });
  }
  if (status === 429) {
    return new DiscoveryError('rate-limit',
      `被限流了（429）：等一分钟再刷新列表${suffix}`, { status });
  }
  if (status === 404 || status === 405 || status === 501) {
    return new DiscoveryError('not-supported',
      `这家没有开放模型列表接口（${status}）：地址或协议可能不对，或上游不支持自动发现${suffix}`,
      { status });
  }
  if (status >= 500) {
    return new DiscoveryError('server',
      `对方服务出错（${status}）：不是你的配置问题，稍后刷新${suffix}`, { status });
  }
  return new DiscoveryError('http',
    `对方拒绝了列表请求（${status}）：核对地址、协议与 key 是否属于这家${suffix}`,
    { status });
}

// 纯发现：只发一个 GET，只带鉴权必需头。私密闸/端点安全校验/缓存
// 落盘由 llm.js 在调用前做完（同闸口径），这里不越界读配置。
export async function discoverModels({
  base, protocol = 'openai', key = '', allowNoKey = false,
  fetchImpl, timeoutMs = 10000, signal,
} = {}) {
  const url = modelsUrl(base);
  if (!url) throw new DiscoveryError('no-base', '还没填 API 地址，先选供应商或填地址');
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
      `连不上对方拉模型列表（${scrub(e?.message || e, key).slice(0, 160)}）：可能是地址不对、服务没开，或被跨域拦截`);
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
  return { models: parseModelsPayload(payload), url, status: res.status };
}
