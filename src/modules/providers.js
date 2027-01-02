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
//     verified=false 的条目只在供应商详情页人话明说一句（列表不挂黄牌，
//     2027-01-02 模型界面重做），发现失败有手动兜底。
//   - CCP 里的个人中转（qpcmqam/aiweber/trae 本地）不进内置目录：
//     私人地址不该随包分发，走「自定义」。
//   - source='official'：OpenCode Go（2026-12-23 用户 Go 订阅需求）：
//     官方端点 https://opencode.ai/zen/go/v1（OpenAI 兼容），官方
//     要求带 x-opencode-session 稳定会话头（路由/缓存优化），
//     authHeaders 已补；未真 key 实测，verified=false 详情页明说。
//     阿里云 Token Plan（2026-12-23 用户开通个人版）：专属 key
//     （sk-sp- 前缀）必须配专属地址 token-plan.cn-beijing.maas.
//     aliyuncs.com/compatible-mode/v1（仅华北 2 北京），与百炼
//     按量 dashscope 地址/key 都不通用，填错不认/不扣套餐额度；
//     个人版官方用途限 AI 编程工具与 agent 交互式使用，不适用于
//     自动化脚本/应用后端/批量调用，note 明说边界；未真 key
//     实测，verified=false 详情页明说。文本模型清单据官方手册节选，
//     图像/视频/语音模型不走标准文本接口。
//
// OAuth：Hermes 里 MiniMax/Anthropic/Qwen/Codex 有 OAuth 登录流，但那是
// 桌面浏览器流程，移动端未接（无回调/令牌保管实现）；本目录一律走
// API key，UI 明说，不假装支持 OAuth。
//
// 发现口径：GET {base}/v1/models（base 已以 /vN 结尾则 {base}/models），
// 鉴权头走 authHeaders 单一真相源（见下 CORS 口径）。
// 请求只带鉴权必需头，不带对话/记忆/设备信息；key 不进 URL/日志/错误。
// 本文件是纯逻辑（目录/URL/解析/分类/默认选中/缓存策略），私密闸与
// 落盘在 llm.js 接线层——发现请求与聊天同闸（fail-closed）。
// R4 线 N 硬化：纯 discoverModels 自带端点安全闸（公网 http/非 http(s)
// 拒绝、剥 userinfo/query、redirect:'error' 防 x-api-key 跨源转发），
// 不靠调用方自觉；模型 id 过 secret 形态/本此 key 过滤（服务端回显
// key 含大小写/去分隔符/编码变体不许落缓存/上屏/进错误，R8 E5）；
// 缓存条目绑 key 指纹（换 key 不吃新鲜缓存掩盖
// 鉴权失败）、fetchedAt 未来毒化丢弃。key 绑定来源不变量（已存 key
// 只发已存 origin）在 llm.js 接线层，契约 M11/§9.12。
import { isSecretLike, validateEndpoint, classifyHost } from './security.js';
import { resolveOutboundFetch } from './native-http.js';

// 鉴权头单一真相源（聊天/发现/测试连接共用，CORS 修复
// 2026-12-21 模拟器实测）：真机/模拟器出站走原生流式桥
// （native-http.js）本不受 CORS 约束；浏览器兜底时请求头集合
// 决定预检生死——MiniMax（cn/io）预检只放行 Authorization/
// Content-Type/Accept，不含 x-api-key/anthropic-version，旧头
// 集合在 WebView 必挂；DeepSeek/Kimi/DashScope/Z.AI 预检放行
// authorization+content-type。实测 Bearer 对 MiniMax
// deepseek-flash 列表/流式/最小消息均 200，DeepSeek Bearer
// 返回 402 余额（鉴权被接受，非 401）。故 Anthropic 协议
// 默认 Bearer 单头；仅 Anthropic 官方端点保留
// x-api-key+anthropic-version 并带官方直连浏览器头
// anthropic-dangerous-direct-browser-access（其预检对
// https://localhost 返回 403，Web 兜底大概率仍挂、原生桥
// 不受影响，未实测明说）。OpenAI/方舟预检连 Authorization
// 都不放行，只能靠原生桥，换头救不了。
// OpenCode Go 官方要求 x-opencode-session：每会话一个稳定 id
// （路由/提示缓存优化）。只生成随机串、不含设备/账号信息；
// 本进程内稳定，重启换新——不落盘、不当标识符用。
let opencodeSessionId = '';
function opencodeHeaders(providerId, base) {
  let host = '';
  try { host = new URL(base).hostname; } catch { host = ''; }
  if (providerId !== 'opencode-go' && host !== 'opencode.ai') return {};
  if (!opencodeSessionId) {
    opencodeSessionId = globalThis.crypto?.randomUUID?.()
      || `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return { 'x-opencode-session': opencodeSessionId };
}

export function authHeaders({ protocol = 'openai', providerId = '', base = '', key = '' } = {}) {
  if (!key) return {};
  if (protocol !== 'anthropic') {
    return { Authorization: `Bearer ${key}`, ...opencodeHeaders(providerId, base) };
  }
  let host = '';
  try { host = new URL(base).hostname; } catch { host = ''; }
  if (providerId === 'anthropic' || host === 'api.anthropic.com') {
    return {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }
  return { Authorization: `Bearer ${key}`, ...opencodeHeaders(providerId, base) };
}

// 私有/局域网端点判定（llama.cpp/Ollama 等本地服务）：loopback/private/
// link-local（含 Tailscale CGNAT 100.64/10、.local、单标签内网名）。
export function isPrivateBase(base) {
  try {
    return ['loopback', 'private', 'link-local']
      .includes(classifyHost(new URL(String(base || '').trim()).hostname));
  } catch { return false; }
}

// 双协议自动判定（2026-12-22 真机缺陷）：用户在 MiniMax（Anthropic）
// 名下把地址改成家里局域网 llama.cpp，协议还挂 anthropic → 拉列表/
// 聊天全错口径。私有地址默认 OpenAI 兼容（llama.cpp/Ollama/vLLM
// 全是这口径），除非用户明确选了「自定义（Anthropic 兼容）」。
export function resolveProtocolForBase({ base = '', protocol = 'openai', providerId = '' } = {}) {
  // 回环尊重显式协议（本机开发代理/mock 可跑任一口径）；局域网/
  // Tailscale 私有地址才自愈 openai。
  let hostClass = '';
  try { hostClass = classifyHost(new URL(String(base || '').trim()).hostname); } catch { /* 非法地址不自愈 */ }
  if (['private', 'link-local'].includes(hostClass)
    && providerId !== 'custom-anthropic') return 'openai';
  return protocol === 'anthropic' ? 'anthropic' : 'openai';
}

export const PROVIDERS = [
  {
    id: 'minimax-cn', label: 'MiniMax 国内', vendor: 'MiniMax', region: 'cn',
    protocol: 'anthropic', base: 'https://api.minimax.cn/anthropic',
    auth: 'api_key', source: 'ccp', verified: true,
    fallbackModels: ['MiniMax-M4', 'MiniMax-M3.1-Flash'],
    note: '填 MiniMax 国内站的 key（国内/国际站 key 不通用）。同一把 key 还管画图和云端朗读（默认真人音色，按字走额度）。',
    imageGen: { supported: true, model: 'MiniMax-H3-Image', adapter: 'minimax', costPerImageCny: 0.143, note: '同一把 key 可以画图，约 ¥0.143/张（1K），无透明背景。' },
    vision: { supported: true, note: 'MiniMax-M3.1-Flash/M4/deepseek-flash 已真 key 探活识图通（2026-12-22）。' },
  },
  {
    id: 'minimax-intl', label: 'MiniMax 国际', vendor: 'MiniMax', region: 'intl',
    protocol: 'anthropic', base: 'https://api.minimax.io/anthropic',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 MiniMax 国际站的 key（国内/国际站 key 不通用）。',
    imageGen: { supported: false, model: 'MiniMax-H3-Image', note: '国际站暂时画不了图。' },
    vision: { supported: 'unknown', note: '国际站识图未实测，可试发，失败明说。' },
  },
  {
    id: 'deepseek', label: 'DeepSeek', vendor: 'DeepSeek', region: 'cn',
    protocol: 'anthropic', base: 'https://api.deepseek.com/anthropic',
    auth: 'api_key', source: 'ccp', verified: true,
    fallbackModels: ['deepseek-flash'],
    note: '填 DeepSeek 的 key，注意账户余额。',
    imageGen: { supported: false, note: 'DeepSeek 画不了图；想画图就换 MiniMax 国内的 key。' },
    vision: { supported: 'unknown', note: 'DeepSeek 官方识图未实测，可试发；MiniMax 通道的 deepseek-flash 已探活通。' },
  },
  {
    id: 'kimi-cn', label: 'Kimi 国内', vendor: 'Moonshot', region: 'cn',
    protocol: 'openai', base: 'https://api.moonshot.cn/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 Kimi（Moonshot）国内站的 key。',
    imageGen: { supported: false, note: 'Kimi 画不了图；想画图就换 MiniMax 国内的 key。' },
    vision: { supported: 'unknown', note: 'Kimi 视觉模型（vision 后缀）可试发，未实测。' },
  },
  {
    id: 'kimi-intl', label: 'Kimi 国际', vendor: 'Moonshot', region: 'intl',
    protocol: 'openai', base: 'https://api.moonshot.ai/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 Kimi（Moonshot）国际站的 key。',
    imageGen: { supported: false, note: 'Kimi 画不了图；想画图就换 MiniMax 国内的 key。' },
    vision: { supported: 'unknown', note: 'Kimi 视觉模型（vision 后缀）可试发，未实测。' },
  },
  {
    id: 'anthropic', label: 'Anthropic Claude', vendor: 'Anthropic', region: 'intl',
    protocol: 'anthropic', base: 'https://api.anthropic.com',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 Anthropic 的 API key（订阅账号不能直接用，要 API key）。',
    imageGen: { supported: false, note: 'Claude 画不了图；想画图就换 MiniMax 国内的 key。' },
    vision: { supported: true, note: 'Claude 3/4 系支持识图（官方能力，未真 key 实测）。' },
  },
  {
    id: 'openai', label: 'OpenAI', vendor: 'OpenAI', region: 'intl',
    protocol: 'openai', base: 'https://api.openai.com/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 OpenAI 的 API key（订阅账号不能直接用，要 API key）。',
    imageGen: { supported: false, note: 'OpenAI 画图还没接好。' },
    vision: { supported: true, note: 'GPT-4o/5 系支持识图（官方能力，未真 key 实测）。' },
  },
  {
    id: 'alibaba-cn', label: '阿里百炼国内', vendor: 'Alibaba', region: 'cn',
    protocol: 'openai', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填阿里百炼的 key。',
    imageGen: { supported: false, note: '阿里百炼画图还没接好。' },
    vision: { supported: 'unknown', note: '通义 Qwen-VL 系可试发，未实测。' },
  },
  {
    id: 'aliyun-token-plan', label: '阿里云 Token Plan', vendor: 'Alibaba', region: 'cn',
    protocol: 'openai', base: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    auth: 'api_key', source: 'official', verified: false,
    fallbackModels: ['qwen3.7-max', 'deepseek-v4-pro', 'glm-5.2', 'kimi-k2.7-code', 'qwen3.7-plus', 'deepseek-v4-flash', 'qwen3.6-flash'],
    note: '填 Token Plan 专属 key（sk-sp- 开头），和阿里百炼按量的 key/地址都不通用（仅北京地域）。注意个人版官方用途限 AI 编程工具与 agent 交互式使用，不适用于自动化脚本、应用后端或批量调用，超范围可能停订阅或封 key。',
    imageGen: { supported: false, note: 'Token Plan 的图像/语音模型不走文本接口，本版未适配；想画图就换 MiniMax 国内的 key。' },
    vision: { supported: 'unknown', note: '取决于所选文本模型是否带视觉，可试发，未实测。' },
  },
  {
    id: 'zai', label: 'Z.AI GLM', vendor: 'Z.AI', region: 'intl',
    protocol: 'openai', base: 'https://api.z.ai/api/paas/v4',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: ['glm-5.2', 'glm-5', 'glm-4-9b'],
    note: '填 Z.AI 的 key。',
    imageGen: { supported: false, note: 'Z.AI 画图还没接好。' },
    vision: { supported: 'unknown', note: 'GLM-4V 系可试发，未实测。' },
  },
  {
    id: 'ark', label: '火山方舟', vendor: 'Volcengine', region: 'cn',
    protocol: 'anthropic', base: 'https://ark.cn-beijing.volces.com/api/plan',
    auth: 'api_key', source: 'ccp', verified: false,
    fallbackModels: ['ark-code-latest'],
    note: '填火山方舟的 key。',
    imageGen: { supported: false, note: '火山方舟画图还没接好。' },
    vision: { supported: 'unknown', note: '豆包视觉系可试发，未实测。' },
  },
  {
    id: 'openrouter', label: 'OpenRouter', vendor: 'OpenRouter', region: 'intl',
    protocol: 'openai', base: 'https://openrouter.ai/api/v1',
    auth: 'api_key', source: 'hermes', verified: false,
    fallbackModels: [],
    note: '填 OpenRouter 的 key。',
    imageGen: { supported: false, note: 'OpenRouter 画图还没接好。' },
    vision: { supported: 'unknown', note: '取决于所选模型是否带 vision，可试发。' },
  },
  {
    id: 'opencode-go', label: 'OpenCode Go', vendor: 'OpenCode', region: 'intl',
    protocol: 'openai', base: 'https://opencode.ai/zen/go/v1',
    auth: 'api_key', source: 'official', verified: false,
    fallbackModels: ['glm-5.2', 'deepseek-v4-pro', 'kimi-k2.6'],
    note: '填 OpenCode Go 订阅的 key（opencode.ai 登录后复制），模型列表自动拉。其中 MiniMax/Qwen 系走另一套接口，选了聊不通就换 GLM/Kimi/DeepSeek 系。',
    imageGen: { supported: false, note: 'OpenCode Go 画图暂未开放；想画图就换 MiniMax 国内的 key。' },
    vision: { supported: 'unknown', note: '取决于所选模型是否带视觉，可试发，未实测。' },
  },
  {
    id: 'opendesign-cn', label: 'OpenDesign 中国站', vendor: 'OpenDesign', region: 'cn',
    protocol: 'openai', base: 'https://api.opendesign.cn/v1',
    auth: 'api_key', source: 'official', verified: true,
    fallbackModels: ['deepseek-v4.1-flash', 'glm-5.3-flash', 'kimi-k3', 'minimax-m4', 'qwen3.8-max'],
    note: '填 OpenDesign 中国站订阅的 key（sk-amr- 开头），模型列表自动拉。2026-12-25 真 key 实测清单 35 个：聊天含 DeepSeek/GLM/Kimi/MiniMax/Qwen/MiMo 多模态系，另有 Seedream 画图与 Seedance/Wan 视频模型在清单内。',
    imageGen: { supported: true, model: 'seedream-5.0-flash', adapter: 'seedream', costPerImageCny: 0.12, note: '同一把 key 可以画图，走 Seedream 5.0-flash 便宜档（钉死不走 pro/旗舰），预估约 ¥0.12/张（1K，实际以 OpenDesign 账单为准），参考图锁脸同接口。' },
    vision: { supported: 'unknown', note: '清单声明多款模型支持图片/视频输入，识图可试发，真机样本待验。' },
  },
  {
    id: 'custom-openai', label: '自定义（OpenAI 兼容）', vendor: '自定义', region: 'custom',
    protocol: 'openai', base: '',
    auth: 'api_key', source: 'custom', verified: false,
    fallbackModels: [],
    note: '其它 OpenAI 兼容服务，自己填地址；家里 llama.cpp/Ollama 局域网地址填这里，key 可留空或任意填，模型列表自动拉。',
    imageGen: { supported: false, note: '自定义服务画图还没接好。' },
    vision: { supported: 'unknown', note: '自定义服务识图取决于模型，可试发。' },
  },
  {
    id: 'custom-anthropic', label: '自定义（Anthropic 兼容）', vendor: '自定义', region: 'custom',
    protocol: 'anthropic', base: '',
    auth: 'api_key', source: 'custom', verified: false,
    fallbackModels: [],
    note: '其它 Anthropic 兼容服务，自己填地址；填 key 后同样自动拉模型列表，拉不到可手填模型名。',
    imageGen: { supported: false, note: '自定义服务画图还没接好。' },
    vision: { supported: 'unknown', note: '自定义服务识图取决于模型，可试发。' },
  },
];
export const DEFAULT_PROVIDER_ID = 'minimax-cn';

// 字母牌区分字（R5 UI）：同 vendor/同首字不许同牌并列——
// 阿里两家、MiniMax/Kimi 国内国际、Open 四家、自定义两家
// 各带区分字；其余取名称首字。列表/详情/状态卡共用一份。
const PROVIDER_TILE_TEXT = {
  'minimax-cn': 'M·国', 'minimax-intl': 'M·际',
  'kimi-cn': 'K·国', 'kimi-intl': 'K·际',
  'alibaba-cn': '阿·百', 'aliyun-token-plan': '阿·云',
  openai: 'OA', openrouter: 'OR', 'opencode-go': 'OC',
  'opendesign-cn': 'OD',
  'custom-openai': '自·O', 'custom-anthropic': '自·A',
};
export function providerTileText(provider) {
  if (!provider) return '?';
  return PROVIDER_TILE_TEXT[provider.id]
    || String(provider.label || '?').trim().charAt(0).toUpperCase() || '?';
}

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

// 回显变体归一化（R8 P2 E5 + R10-3 全角 + R11-3 西里尔同形字
// + R12-2① 希腊/切罗基同形字 + R13-2 NFKC 兼容字形）：大小写
// 翻转、去横线、分隔符换成 _/./斜杠、编码串里插分隔符分段、
// 全角字母数字（ｓｋａｂｃ…照着读就能拼回）——截图观众照样能
// 拼回 key。比对前双方都压成「小写 + 只留字母数字」再查子串，
// 一口径覆盖 key 本体与全部编码形态的上述变体（base64 的
// +/=、base64url 的 -_ 在归一化里同被剥掉，hex 大写与小写
// 同形，全角先折半角）。
// 兼容字形折叠（R13-2）：数学粗体（𝐚𝐁𝐜）、圈字（ⓐⒷⓒ）、
// 上标/罗马数字/连字等照着读能拼回，与全角同档——逐码点
// NFKC 一次全覆盖，不逐字枚举。NFKC 可展开一字多字（ﬁ→fi、
// Ⅷ→VIII），scrub 投影按码点迭代并记源串起止下标，不漂移。
// 同形字折叠：西里尔 а/е/о/р/с/х、希腊 α/ο/ρ/χ/ν/υ 等、切罗基
// Ꭺ/Ꭼ/Ꮯ 等与拉丁字母同形、照着读能拼回 key，与全角同档。只折
// 同形字，真西里尔/希腊/切罗基词里的非同形字母不动，正常
// 模型名不误伤（折叠只影响与 key 的比对，不改 id 本体）。
// 枚举边界明说：亚美尼亚等其它文字的同形字未折（R12 残差候选），
// 碎片线（31）与 secret 形态闸仍在，不冒充全文字覆盖。
const HOMOGLYPHS = {
  // 西里尔（R11-3③）
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x',
  'у': 'y', 'к': 'k', 'м': 'm', 'н': 'h', 'т': 't', 'в': 'b',
  'ѕ': 's', 'і': 'i', 'ј': 'j', 'һ': 'h',
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H',
  'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'У': 'Y',
  'Ѕ': 'S', 'І': 'I', 'Ј': 'J', 'Һ': 'H',
  // 希腊（R12-2①）：α/ε/ι/κ/ν/ο/ρ/τ/υ/χ/ω/μ/ϲ + 大写同形 + µ
  'α': 'a', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o',
  'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w', 'μ': 'u',
  'ϲ': 'c', 'µ': 'u',
  'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I',
  'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T',
  'Χ': 'X', 'Υ': 'Y', 'Ϲ': 'C',
  // 切罗基（R12-2①）：Ꭺ/Ꭼ/Ꮯ/Ꮋ/Ꭹ/Ꮢ/Ꮩ/Ꮪ/Ꮤ/Ꭰ/Ꮮ/Ꮟ 及小写形
  // （U+AB70 段与大写同形），用转义写防字形混淆改错码位。
  '\u13aa': 'A', '\u13ac': 'E', '\u13df': 'C', '\u13bb': 'H',
  '\u13a9': 'Y', '\u13d2': 'R', '\u13d9': 'V', '\u13da': 'S',
  '\u13d4': 'W', '\u13a0': 'D', '\u13de': 'L', '\u13cf': 'B',
  '\uab7a': 'A', '\uab7c': 'E', '\uabaf': 'C', '\uab8b': 'H',
  '\uab79': 'Y', '\uaba2': 'R', '\uaba9': 'V', '\uabaa': 'S',
  '\uaba4': 'W', '\uab70': 'D', '\uabae': 'L', '\uab9f': 'B',
};
// 字符类由映射表键单源生成：加同形字只改表，不再手抄第二份类。
const HOMOGLYPH_RE = new RegExp(`[${Object.keys(HOMOGLYPHS).join('')}]`, 'g');
function foldEchoChars(s) {
  // ASCII 快路（R14 架构 P3）：同形表无 ASCII 键、ASCII 的
  // NFKC 是恒等，纯 ASCII 串（模型 id/编码形态绝大多数）直通，
  // 不逐码点跑两次同形正则+normalize（200 id 探针 38ms 的大头）；
  // 混合串逐码点时 ASCII 码点同样直通，只折非 ASCII。
  const str = String(s);
  if (!/[^\x00-\x7F]/.test(str)) return str;
  // 逐码点 NFKC（R13-2）：数学字形是代理对，逐码元折叠永远
  // 折不到；全角同被 NFKC 折半角，不再单列全角分支。NFKC 后
  // 再过同形字表（µ NFKC→μ，表内 μ→u 同样命中）。
  let out = '';
  for (const ch of str) {
    if (ch.codePointAt(0) <= 0x7f) { out += ch; continue; }
    // 同形表过两次：NFKC 会把个别同形字变形态（ϲ→ς、Ϲ→Σ），
    // 先折原形再 NFKC，NFKC 产物（µ→μ）再折一次。
    out += ch.replace(HOMOGLYPH_RE, (c) => HOMOGLYPHS[c])
      .normalize('NFKC')
      .replace(HOMOGLYPH_RE, (c) => HOMOGLYPHS[c]);
  }
  return out;
}
function normalizeEcho(s) {
  return foldEchoChars(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}
// 归一化子串比对的最小长度：归一化后不足 8 的 key 只做大小写
// 不敏感精确匹配，不做去分隔符比对——否则 key='claude-3' 会
// 误伤正常模型名 'claude3-sonnet'（归一化含 claude3）。
// 真实 API key 远长于此，短 key 的去分隔符回显是明说取舍。
const ECHO_NORM_MIN = 8;

// key 的编码回显形态（R5 P2 E4 纵深）：服务端已持有 key，把它
// base64/base64url/hex/倒序后塞进模型 id，截图观众可解码还原——
// 与原样/嵌入回显同口径过滤。只生成足够长的形态（短串误伤正常 id）。
// 大小写/去分隔符变体不在此枚举，由 normalizeEcho 比对层覆盖。
function keyEchoForms(key) {
  const forms = [];
  if (!key || key.length < 8) return forms;
  forms.push([...key].reverse().join(''));
  try {
    const bytes = new TextEncoder().encode(key);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const b64 = btoa(bin);
    forms.push(b64, b64.replace(/=+$/, ''),
      b64.replace(/\+/g, '-').replace(/\//g, '_'),
      b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    forms.push([...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''));
  } catch { /* 编码不可用时只剩原样/倒序过滤，不假装全防 */ }
  return forms.filter((f) => f.length >= 12);
}

// 碎片线与 scrub 对齐（R10-2）：scrub 抹 ≥31 字符的 key 碎片，
// 模型 id 里嵌同等长度碎片（任意偏移、带前后缀、编码形态碎片）
// 同样拒绝——旧口径只查全文 norm 子串，31–39 字符碎片作 id 放行，
// 与 scrub 的 31 线自相矛盾。<31 碎片与 scrub 同取舍明说放行
// （secret 形态另由 isSecretLike 拦）。
const ECHO_FRAGMENT_MIN = 31;
function containsEchoFragment(sNorm, norm) {
  if (sNorm.length < ECHO_FRAGMENT_MIN || norm.length < ECHO_FRAGMENT_MIN) {
    return false;
  }
  // id norm ≤200 字符，滑 31-gram 查 norm 子串有界便宜。
  for (let i = 0; i + ECHO_FRAGMENT_MIN <= sNorm.length; i++) {
    if (norm.includes(sNorm.slice(i, i + ECHO_FRAGMENT_MIN))) return true;
  }
  return false;
}

// 模型 id 可用性（R4 P1 E2 + R5 P2 E4 + R8 P2 E5）：服务端把本次
// key（原样/嵌入/base64/hex/倒序，及各自的大小写/去横线/换分隔符/
// 全角变体）或 secret 形态串回显成模型 id 时一律丢弃，不许落缓存、
// 不许上屏（截图/分享面泄漏）。key 可传单个或数组（sanitize 存量
// 清洗带当前全部 key，见下）。
export function isUsableModelId(id, key = '') {
  if (typeof id !== 'string') return false;
  const s = id.trim();
  if (!s || s.length > 200 || /\s/.test(s)) return false;
  const keys = (Array.isArray(key) ? key : [key])
    .filter((k) => typeof k === 'string' && k.length >= 4);
  const sLower = foldEchoChars(s).toLowerCase();
  const sNorm = normalizeEcho(s);
  for (const k of keys) {
    // 大小写不敏感精确子串（短 key 也查：'CLAUDE-3' 回显照拦）
    if (sLower.includes(foldEchoChars(k).toLowerCase())) return false;
    const kNorm = normalizeEcho(k);
    if (kNorm.length >= ECHO_NORM_MIN && sNorm.includes(kNorm)) return false;
    if (containsEchoFragment(sNorm, kNorm)) return false;
    for (const form of keyEchoForms(k)) {
      if (sLower.includes(form.toLowerCase())) return false;
      const fNorm = normalizeEcho(form);
      if (fNorm.length >= ECHO_NORM_MIN && sNorm.includes(fNorm)) return false;
      if (containsEchoFragment(sNorm, fNorm)) return false;
    }
  }
  if (isSecretLike(s)) return false;
  return true;
}

// 落盘前清洗缓存（llm_cfg.modelsCache）：只留模型 id/时间戳/身份/
// key 指纹，绝不带 key 本体；形态不对的条目丢弃不报错（缓存坏了
// 重拉即可，不毁配置）。fetchedAt 超过 now+5min（时钟偏差容忍）的
// 条目按毒化丢弃，不钳成「刚拉的」冒充新鲜；secret 形态模型 id
// 同样丢弃（存量毒化缓存读时自愈）。keys=当前已存 key 列表（R5 P2
// E4）：存量缓存里嵌入/编码回显的 id 靠它过滤——不传 key 时嵌入
// 形态无从识别，调用方（llm normalizeCfg/discover）必须传。
export function sanitizeModelsCache(input, nowMs = Date.now(), keys = []) {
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
      .filter((m) => isUsableModelId(m, keys))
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

// 默认选中策略（2026-12-22 用户定死：有 BYOK 大模型永远优先
// 大模型，小模型只在列表里全是小模型时兜底，绝不优先）：
// 已选模型还在列表里 → 不动（用户选的小模型也尊重）；否则目录
// 推荐档（fallbackModels 按大到小排）；再否则列表里第一个非
// 小模型；全是 flash/mini/haiku/lite/nano 类小模型才选首个。
const SMALL_PATTERNS = [
  /flash/i, /(^|[-_/])mini(?!max)([-_/]|$)/i, /haiku/i, /lite/i, /nano/i,
];
const isSmallModel = (m) => SMALL_PATTERNS.some((pat) => pat.test(m));
export function pickDefaultModel(models, { current = '', fallbackModels = [] } = {}) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (!list.length) return { model: '', reason: 'empty' };
  if (current && list.includes(current)) return { model: current, reason: 'current' };
  for (const fb of fallbackModels) {
    if (list.includes(fb)) return { model: fb, reason: 'fallback' };
  }
  const big = list.find((m) => !isSmallModel(m));
  if (big) return { model: big, reason: 'flagship' };
  return { model: list[0], reason: 'small-only' };
}

export class DiscoveryError extends Error {
  constructor(kind, message, { status, hint, detail, transport } = {}) {
    super(message);
    this.name = 'DiscoveryError';
    this.kind = kind; // auth|balance|rate-limit|not-supported|server|http|
    // network|timeout|empty|bad-shape|too-large|no-base|no-key|insecure|
    // private|aborted|key-mismatch（已存 key 与目标地址不绑定，拒绝复用）
    if (status !== undefined) this.status = status;
    this.hint = hint || '也可以手动填模型名，不影响保存。';
    // 上游原文只进 detail（已 scrub），不拼进 message 上屏（R4 体验：
    // Failed to fetch / invalid api key 这类英文串不给用户看）。
    if (detail) this.detail = String(detail).slice(0, 160);
    // 出站通道明说（R16 P3 五处一口径）：实际发出请求的错误带
    // transport（native-bridge/web-fetch/injected/none），出站前
    // 拒绝（no-base/insecure 等）不带——没出站不冒充通道。
    if (transport !== undefined) this.transport = transport;
  }
}

// 分段归一化抹除（R9-2）：norm 超 512 时旧口径回落精确匹配，去横线
// 变体整段漏抹、detail 截断后仍泄前段（JWT 形长凭据可触界）。改锚点
// 分段：norm 切 16 字符块，在 s 的归一化投影里找块、双向扩张到最长
// 连续命中，再按原串下标映射抹掉整段（含段内分隔符）。完整变体、
// 截断前段、任意偏移的 ≥31 字符碎片必含一整块被锚定扩张全抹；
// <31 字符碎片可能漏，与短 key 取舍同族明说。≤512 的形态也补这一
// 刀：正则要全文命中，截断碎片回显靠分段扩张兜底。
const SCRUB_BLOCK = 16;
function scrubNormFragments(s, norm) {
  // 短 norm（8–15）锚块取全文长：全角变体正则路径不认，靠投影
  // 折叠全角后整段锚定抹除（R10-3）；长 norm 仍 16 字符分段。
  const blockLen = Math.min(SCRUB_BLOCK, norm.length);
  let sNorm = '';
  const idx = []; // sNorm 下标 -> 原串起始下标
  const idxEnd = []; // sNorm 下标 -> 原串结束下标（代理对/NFKC 展开）
  // 按码点迭代（R13-2）：数学字形代理对逐码元永远折不到；
  // 一码点 NFKC 展开多字（ﬁ→fi）时每字都映射同一源串区间。
  for (let i = 0; i < s.length;) {
    const ch = String.fromCodePoint(s.codePointAt(i));
    const folded = foldEchoChars(ch).toLowerCase();
    for (const c of folded) {
      if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
        sNorm += c;
        idx.push(i);
        idxEnd.push(i + ch.length);
      }
    }
    i += ch.length;
  }
  if (sNorm.length < blockLen) return s;
  const spans = []; // sNorm 坐标 [a, b)
  for (let off = 0; off + blockLen <= norm.length; off += blockLen) {
    const block = norm.slice(off, off + blockLen);
    let pos = sNorm.indexOf(block);
    while (pos !== -1) {
      let a = pos; let b = pos + blockLen;
      let na = off; let nb = off + blockLen;
      while (a > 0 && na > 0 && sNorm[a - 1] === norm[na - 1]) { a -= 1; na -= 1; }
      while (b < sNorm.length && nb < norm.length && sNorm[b] === norm[nb]) { b += 1; nb += 1; }
      spans.push([a, b]);
      pos = sNorm.indexOf(block, b); // 已抹区间内不再重复锚定
    }
  }
  if (!spans.length) return s;
  spans.sort((x, y) => x[0] - y[0]);
  let out = '';
  let cursor = 0; // 原串坐标
  let [curA, curB] = spans[0];
  const flush = () => {
    out += s.slice(cursor, idx[curA]) + '•••';
    cursor = idxEnd[curB - 1];
  };
  for (let i = 1; i < spans.length; i++) {
    const [a, b] = spans[i];
    if (a <= curB) { curB = Math.max(curB, b); } else { flush(); curA = a; curB = b; }
  }
  flush();
  return out + s.slice(cursor);
}

// 错误 detail 脱敏（R8 P2 E5 与列表同口径）：key 本体与编码形态的
// 大小写/去横线/换分隔符/分段插入变体一律抹掉，不进 error.detail。
// 归一化足够长的形态用「字符间可插任意非字母数字」的正则匹配
// （与 isUsableModelId 的 normalizeEcho 子串口径等义）；短形态只
// 做大小写不敏感精确匹配，防把正常英文短语抹花。detail 是诊断面
// 非用户文案，宁可多抹不可漏抹。
// scrub 输入上限（R10-3）：detail 最终只留 160 字符（DiscoveryError
// 构造截断），先截 8KiB 再抹——旧口径对 1MiB detail 全文跑
// forms×分段投影耗时 ~0.6–1s，恶意端点 401+巨体可卡 UI。
// 8KiB 内全抹后再截 160：碎片跨 8KiB 边界时锚块扩张抹到截断
// 尾、160 内不泄；160 后被抹段拉入的字符也在 8KiB 抹除范围内。
const SCRUB_INPUT_CAP = 8192;
function scrub(text, key) {
  let s = String(text ?? '').slice(0, SCRUB_INPUT_CAP);
  if (!key || key.length < 4) return s;
  const seen = new Set();
  const forms = [key, ...keyEchoForms(key)]
    .sort((a, b) => normalizeEcho(b).length - normalizeEcho(a).length);
  for (const form of forms) {
    const norm = normalizeEcho(form);
    if (seen.has(norm)) continue;
    seen.add(norm);
    if (norm.length >= ECHO_NORM_MIN && norm.length <= 512) {
      s = s.replace(new RegExp([...norm].join('[^A-Za-z0-9]*'), 'gi'), '•••');
    } else if (norm.length < ECHO_NORM_MIN) {
      s = s.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '•••');
    }
    // norm > 512 不再回落精确匹配（R9-2 漏抹根源），只走分段归一化。
    // norm ≥8 即走投影抹除：全角变体正则不认、投影折叠后锚定（R10-3）。
    if (norm.length >= ECHO_NORM_MIN) s = scrubNormFragments(s, norm);
  }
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

// 发现响应体上限（R5 P1）：模型列表最多留 500 个 id×200 字符，
// 1MiB 足够任何正常上游；超限明说拒绝，不全量吞进内存。
export const MODELS_RESPONSE_MAX_BYTES = 1024 * 1024;

// 逐块读帽（R9-1，三处整包读统一口径：llm 错误体/非流式、settings
// 测试连接、providers 发现）：先 res.text()/res.json() 全量入内存再判
// 上限，恶意/失控端点可在判定前灌爆内存——桥 2MiB 队列界是窗口界
// 不是总量界，消费者跟得上永不超限。统一 reader 逐块计数：累计超
// cap 只保留帽内前缀并 cancel 断流，单块也只切帽内部分入账不整块
// 拼接，保留量 ≤ cap。返回 { text, bytes, truncated, source }，
// truncated=true 表示超帽已截断+cancel，调用方按各自口径拒绝/摘要。
// cancel 只发出不等 settle：异常流用挂死 cancel 反卡调用方不许。
// 无 reader 的环境（fake/旧 WebView）回落 text() 后立即裁帽：保留量
// 有界，但生产侧全量字符串已生成不可控——生产 fetch/原生桥恒有
// getReader，此路径只作兼容兜底，明说不冒充有界。
// race：调用方注入超时/取消竞速；onChunk(bytes)：每块入账后回调。
export async function readBodyCapped(res, capBytes, { race = (p) => p, onChunk } = {}) {
  const cap = Number.isFinite(capBytes) && capBytes >= 0 ? Math.floor(capBytes) : Infinity;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const parts = [];
  let bytes = 0;
  let truncated = false;
  const cancelQuiet = (p) => { try { p?.catch?.(() => {}); } catch { /* 已断开 */ } };
  // 入账一块；返回 false 表示已超帽截断，调用方停读并 cancel。
  const take = (value) => {
    if (value == null) return true;
    const room = cap - bytes;
    if (typeof value === 'string') {
      if (!value) return true;
      // 先按字符切到 room 以内再编码（每字符 ≥1 字节，编码量有界），
      // 不对超大字符串块整块 encode 复制。
      const prefix = value.length > room ? value.slice(0, room) : value;
      const encoded = encoder.encode(prefix);
      if (encoded.length > room) {
        if (room > 0) parts.push(decoder.decode(encoded.subarray(0, room), { stream: true }));
        bytes = cap; truncated = true; return false;
      }
      parts.push(prefix);
      bytes += encoded.length;
      if (prefix.length < value.length) { truncated = true; return false; }
      return true;
    }
    const view = value instanceof ArrayBuffer ? new Uint8Array(value)
      : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : null;
    const len = view ? view.byteLength : (value.byteLength ?? value.length ?? 0);
    if (!len) return true;
    if (len > room) {
      if (view && room > 0) parts.push(decoder.decode(view.subarray(0, room), { stream: true }));
      bytes = cap; truncated = true; return false;
    }
    bytes += len;
    parts.push(view ? decoder.decode(view, { stream: true }) : String(value));
    return true;
  };
  const finish = (source) => {
    const tail = decoder.decode();
    if (tail) parts.push(tail);
    return { text: parts.join(''), bytes, truncated, source };
  };
  if (res?.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await race(reader.read());
        if (done) break;
        const ok = take(value);
        onChunk?.(bytes);
        if (!ok) { cancelQuiet(reader.cancel()); break; }
      }
    } catch (e) {
      cancelQuiet(reader.cancel());
      throw e;
    } finally {
      try { reader.releaseLock?.(); } catch { /* 已释放 */ }
    }
    return finish('reader');
  }
  if (res?.body && typeof res.body[Symbol.asyncIterator] === 'function') {
    const it = res.body[Symbol.asyncIterator]();
    try {
      for (;;) {
        const { done, value } = await race(it.next());
        if (done) break;
        const ok = take(value);
        onChunk?.(bytes);
        if (!ok) { cancelQuiet(it.return?.()); break; }
      }
    } catch (e) {
      cancelQuiet(it.return?.());
      throw e;
    }
    return finish('iterator');
  }
  if (typeof res?.text === 'function') {
    take(String(await race(res.text()) ?? ''));
    onChunk?.(bytes);
    return finish('text');
  }
  return finish('none');
}

// 不读 body 时主动断流（content-length 预检超限/错误状态不读体）：
// 不让桥连接与队列悬着等超时。同样只发出不等 settle。
export function cancelResponseBody(res) {
  try {
    if (typeof res?.body?.cancel === 'function') {
      res.body.cancel()?.catch?.(() => {});
      return;
    }
    if (typeof res?.body?.getReader === 'function') {
      const reader = res.body.getReader();
      try { reader.cancel()?.catch?.(() => {}); } catch { /* 已断开 */ }
      try { reader.releaseLock?.(); } catch { /* 已释放 */ }
    }
  } catch { /* 已锁定/已断开，尽力而为 */ }
}

// SSE 增量行缓冲（R12-1，llm/dispatch 两解析器单源）：旧口径每
// chunk `buf += chunk` 后 indexOf('\n') 全量扫描，行未凑齐时余串
// 就是整条部分行，V8 rope 每 chunk 展平 O(已累积长)——2MiB 长行
// 1KiB chunk 喂入 6.5s CPU、桥上限 16KiB chunk 也 367ms，端点慢
// 滴小 flush 即可强制（与 R9-1/R10-1/R11-1 同族第三面）。现口径：
// 未凑齐部分存 parts 数组、只扫新到文本找换行（余串已知无换行，
// 每字符只扫一次），凑齐行时 join 一次；parts 几何合并（末两段
// 前段 ≤ 后段即合并，二进制计数器式）使段长严格递减、段数有界，
// 1 字节慢滴也不攒百万段。单行帽：凑齐行（剥 \r 后）与未凑齐
// 累积长双查，超帽抛调用方 makeOversize() 的错误明说拒绝。
// 恰帽 CRLF 跨 chunk（R13-3②/架构 P3）：行恰为帽长、chunk 切在
// \r 与 \n 之间时 pending=帽+1（含未剥 \r），pending 查帽给
// 尾随 \r 留 1 字符余量（它可能是 CRLF 的一半、成行时剥掉），
// 同一合法行不因切分点不同一拒一放；下一 chunk 不是 \n 时
// \r 成行内字符，后续 pending/成行查帽照常抓。takeRest 余串
// 同理可为帽+1 且尾随 \r，两调用方都剥尾 \r 后用。
// 行尾口径：只认 LF 切分、CRLF 剥 \r；CR-only 行尾不切分
// （SSE 规范允许 CR，实际端点用 LF/CRLF，明说下限）。
// onLine 抛错契约（架构 P3）：push 内 onLine 抛错即整 push
// 作废——同 chunk 剩余行与尾段直接丢弃、已交付行不重放、
// 缓冲停在该行已清状态。调用方必须把抛错当断流处理（现两
// 解析器 oversize/stream-broken 均断流），不许容错续读同一
// 缓冲指望余文还在。makeOversize 抛错同口径。
export class SseLineBuffer {
  constructor(maxLineChars, makeOversize) {
    this.maxLineChars = maxLineChars;
    this.makeOversize = makeOversize;
    this.parts = [];
    this.pendingChars = 0; // 未凑齐部分总长（parts 各段之和）
  }

  push(text, onLine) {
    let start = 0;
    let idx;
    while ((idx = text.indexOf('\n', start)) >= 0) {
      const seg = text.slice(start, idx);
      let line = this.parts.length ? this.parts.join('') + seg : seg;
      this.parts.length = 0;
      this.pendingChars = 0;
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line.length > this.maxLineChars) throw this.makeOversize();
      onLine(line);
      start = idx + 1;
    }
    if (start < text.length) {
      const tail = start === 0 ? text : text.slice(start);
      this.parts.push(tail);
      this.pendingChars += tail.length;
      while (this.parts.length >= 2
        && this.parts[this.parts.length - 2].length
          <= this.parts[this.parts.length - 1].length) {
        const last = this.parts.pop();
        this.parts[this.parts.length - 1] += last;
      }
      // 尾随 \r 可能是跨 chunk CRLF 的一半，成行时剥掉，不计
      // 入 pending 帽（恰帽行切分点决定生死，R13-3②）。
      const effective = this.pendingChars - (tail.endsWith('\r') ? 1 : 0);
      if (effective > this.maxLineChars) throw this.makeOversize();
    }
  }

  // 流结束取未凑齐余串（无换行尾行），取后清空；无余串返回 ''。
  takeRest() {
    const rest = this.parts.join('');
    this.parts.length = 0;
    this.pendingChars = 0;
    return rest;
  }
}

// 纯发现：只发一个 GET，只带鉴权必需头。私密闸/缓存落盘由 llm.js
// 接线层做（同闸口径）；端点安全闸本函数自带（R4 P1：不靠调用方
// 自觉，settings fake-store 兜底直调也不许公网 http 带 key 出站）。
// 超时/取消罩 fetch 头 + body 全程（R5 P1，与聊天总超时同口径：
// 上游慢滴/挂死 body 不许让发现永不 settle），body 有大小上限。
export async function discoverModels({
  base, protocol = 'openai', key = '', allowNoKey = false,
  fetchImpl, timeoutMs = 10000, signal, boundOrigin = '',
  maxBodyBytes = MODELS_RESPONSE_MAX_BYTES,
} = {}) {
  const url = modelsUrl(base);
  if (!url) throw new DiscoveryError('no-base', '还没填 API 地址，先选供应商或填地址');
  // 自动发现绑定（R5 P2）：typed key 是为 boundOrigin 填的，防抖
  // 窗口内地址被改到新 origin 时不自动外发（手动刷新/保存才是
  // 当场意志，调用方不传 boundOrigin）。零 fetch 拒绝明说。
  if (boundOrigin) {
    let bound = '';
    try { bound = new URL(boundOrigin).origin; } catch { bound = ''; }
    let target = '';
    try { target = new URL(url).origin; } catch { target = ''; }
    if (!bound || bound !== target) {
      throw new DiscoveryError('key-mismatch',
        '地址已改动：为原地址填的 key 不会自动发给新地址；确认新地址无误后点「刷新列表」手动拉',
        { hint: '手动刷新或保存才算确认新地址。' });
    }
  }
  const check = validateEndpoint(url);
  if (!check.ok || !['http', 'https'].includes(check.scheme)) {
    throw new DiscoveryError('insecure',
      `模型 API 地址不安全，已拒绝带 key 拉列表：${check.warnings.join('；') || '请使用 https'}`);
  }
  if (!key && !allowNoKey) {
    throw new DiscoveryError('no-key', '还没填 key：填上 key 就能自动拉模型列表');
  }
  const headers = {
    Accept: 'application/json',
    ...authHeaders({ protocol, base, key }),
  };
  // 通道明说（R16 P3）：注入优先明说 injected，缺省走
  // resolveOutboundFetch 单源（桥优先/Web 回落/none），结果与
  // 错误都带 transport，与 sync/connect 同口径不静默回落。
  const outbound = typeof fetchImpl === 'function'
    ? { fetchImpl, transport: 'injected' } : resolveOutboundFetch();
  const doFetch = outbound.fetchImpl;
  const transport = outbound.transport;
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); },
    Math.min(Math.max(timeoutMs, 1), 2147483647));
  // 不 unref：被 await 的超时/落盘定时器须 ref 住事件循环，
  // 否则 Node 下进程可在 promise pending 时退出（全量测试 cancelled 根因）。
  const onAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onAbort, { once: true });
  if (signal?.aborted) ctrl.abort();
  const cap = Number.isFinite(maxBodyBytes) && maxBodyBytes > 0
    ? Math.floor(maxBodyBytes) : MODELS_RESPONSE_MAX_BYTES;
  const tooLarge = () => new DiscoveryError('too-large',
    `对方返回的模型列表过大（超过 ${Math.round(cap / 1024)}KB 上限），已拒绝解析：核对地址是不是填错了服务`);
  // body 读取同样在 timer/abort 保护圈内（R5 P1）：真 fetch 靠
  // ctrl.signal 断流；无 reader 的 fake/兜底 res 用 race 保证
  // 超时/取消一定 settle，不裸 await res.json()/res.text()。
  // 单个共享 abort promise（R6 arch P2-6）：每 chunk race 不再
  // 累积监听器；预 abort 时立即拒绝。
  const abortPromise = new Promise((_, reject) => {
    const fail = () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    };
    if (ctrl.signal.aborted) { fail(); return; }
    ctrl.signal.addEventListener('abort', fail, { once: true });
  });
  abortPromise.catch(() => {}); // 无 race 消费时不 unhandled
  const raceAbort = (p) => Promise.race([p, abortPromise]);
  const utf8Bytes = (str) => new TextEncoder().encode(String(str)).byteLength;
  async function readBody(res) {
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > cap) {
      cancelResponseBody(res);
      ctrl.abort();
      throw tooLarge();
    }
    // 逐块读帽统一走 readBodyCapped（R9-1 单一真相源）：reader/
    // iterator/text 兜底同口径，超帽已 cancel 断流，这里再 abort
    // 请求并明说 too-large。
    const { text, truncated, source } = await readBodyCapped(res, cap, { race: raceAbort });
    if (truncated) {
      ctrl.abort();
      throw tooLarge();
    }
    if (source !== 'none') return { text };
    if (typeof res.json === 'function') {
      const payload = await raceAbort(res.json());
      if (utf8Bytes(JSON.stringify(payload) ?? '') > cap) throw tooLarge();
      return { payload };
    }
    return { text: '' };
  }
  const classifyAbort = (e) => {
    if (timedOut) {
      return new DiscoveryError('timeout',
        `${Math.round(timeoutMs / 1000)} 秒没拉到模型列表（超时）：检查网络/代理，境外服务直连常会这样`);
    }
    if (signal?.aborted || e?.name === 'AbortError') {
      return new DiscoveryError('aborted', '已取消拉取模型列表');
    }
    return null;
  };
  try {
    // 预 abort 不出站（R6 arch P2-6）：fetchImpl 忽略 signal 也不真发。
    if (ctrl.signal.aborted) {
      const e = new Error('aborted'); e.name = 'AbortError';
      throw classifyAbort(e);
    }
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
      throw classifyAbort(e) || new DiscoveryError('network',
        '连不上对方拉模型列表：可能是地址不对、服务没开，或被跨域拦截',
        { detail: scrub(e?.message || e, key) });
    }
    if (!res.ok) {
      let detail = '';
      try {
        const { text, payload } = await readBody(res);
        if (payload !== undefined) detail = payload?.error?.message || '';
        else {
          try { detail = JSON.parse(text)?.error?.message || ''; }
          catch { detail = String(text).replace(/\s+/g, ' ').trim(); }
        }
      } catch (e) {
        // 错误体阶段超时/取消照样明说；其它读失败不掩盖状态分类
        const abortErr = classifyAbort(e);
        if (abortErr) throw abortErr;
      }
      throw classifyStatus(res.status, detail, key);
    }
    let payload;
    try {
      const body = await readBody(res);
      payload = body.payload !== undefined ? body.payload : JSON.parse(body.text);
    } catch (e) {
      if (e instanceof DiscoveryError) throw e; // too-large 明说
      const abortErr = classifyAbort(e);
      if (abortErr) throw abortErr;
      throw new DiscoveryError('bad-shape', '对方返回 200，但内容不是 JSON，认不出模型列表');
    }
    return {
      models: parseModelsPayload(payload, { key }), url, status: res.status,
      transport,
    };
  } catch (e) {
    if (e instanceof DiscoveryError && e.transport === undefined) {
      e.transport = transport;
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
}

// 识图能力判定（P0-②）：供应商目录 vision 标记 + 模型名启发。
// supported: true 已探活/官方明示；'unknown' 未实测可试发（UI 明说）；
// false 已知纯文本模型，人话明说换模型，不发注定失败的请求。
const VISION_MODEL_RE = /(vision|vl|gpt-4o|gpt-5|claude|gemini|minimax-m|deepseek-flash|glm-4v|qwen.*vl|doubao.*vision|kimi-k2|moonshot.*vision)/i;
const TEXT_ONLY_MODEL_RE = /(embedding|whisper|tts|rerank|moderation)/i;
export function visionSupport(providerId = '', model = '') {
  const provider = providerById(providerId);
  const m = String(model || '');
  if (TEXT_ONLY_MODEL_RE.test(m)) {
    return { supported: false, note: `模型 ${m} 不是聊天/识图模型，换一个视觉模型再发图。` };
  }
  if (provider?.vision?.supported === true) {
    return { supported: true, note: provider.vision.note };
  }
  if (VISION_MODEL_RE.test(m)) {
    return { supported: provider?.vision?.supported === false ? false : 'unknown',
      note: provider?.vision?.note || '该模型名像视觉模型，未实测，可试发。' };
  }
  if (provider?.vision) return { supported: provider.vision.supported, note: provider.vision.note };
  return { supported: 'unknown', note: '当前供应商识图未实测，可试发，失败会明说。' };
}
