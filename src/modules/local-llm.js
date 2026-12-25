// local-llm — 端侧小模型核心层（local-llm-spike 子任务 A，2026-12-22）
// 纯 JS：双档模型目录 + 按需下载编排（断点/校验/删除/存储占用）
// + 原生桥契约 + chatStream 同签名适配（短人设提示词裁剪）。
// 不碰 DOM、不碰 android/、不碰 UI；原生推理（llama.cpp /
// MediaPipe LLM Inference 等，选型归原生线）在原生层，JS 只通过
// Capacitor 插件 LocalLlm 与之对话（与 HttpStream/Voice 同风格：
// addListener('localLlmEvent') 事件流 + 方法调用）。
//
// 模型不进 APK：687MB / 1.19GB 进包不可接受，用户在设置里主动
// 下载到 App 私有目录，删模型即释放空间。JS 只编排状态机，真
// 下载（HTTP Range 断点续传、落盘、sha256 计算）归原生层。
//
// 诚实口径（与全仓一致）：
// - 无原生桥（Web/浏览器开发）明说不可用并指回云端模型，绝不
//   假装在本地生成；未下载明说缺哪个、多少 MB、建议 Wi-Fi。
// - 目录双档已钉版（2026-12-22）：ggml-org 非 gated 源、
//   approxBytes 为文件实测字节、sha256 为实测值（本地下载
//   文件 sha256sum + HF 匿名直链 200/X-Linked-Size 双核，
//   见 docs/local-llm.md）；下载完成 sha256 不匹配即
//   verify-failed，不进 ready。
// - 小模型能力边界明说：1B/1.7B 只配短人设+最近几轮，裁剪
//   丢了什么（轮数/图片/系统词截断）在 meta 里如实交代，
//   不假装模型看过全部上下文；生成为空/中断明说，不假成功。
//
// 错误码：本地 LOCAL_LLM_ERR（'local-llm/*'），尚未登记进
// errors.js 冻结契约表（改表须协调者批准，仿 voice 口径）；
// 登记前 SaError.code 仍可分类，UI 按 code 分支不受影响。

import { SaError } from './errors.js';
import { formatBytes, shouldWarnMetered } from './voice.js';

export { formatBytes };

export const LOCAL_LLM_ERR = Object.freeze({
  NATIVE_UNAVAILABLE: 'local-llm/native-unavailable',
  MODEL_MISSING: 'local-llm/model-missing',
  MODEL_UNKNOWN: 'local-llm/model-unknown',
  DOWNLOAD_FAILED: 'local-llm/download-failed',
  VERIFY_FAILED: 'local-llm/verify-failed',
  METERED_NETWORK: 'local-llm/metered-network',
  LOAD_FAILED: 'local-llm/load-failed',
  GENERATE_FAILED: 'local-llm/generate-failed',
  EMPTY_RESPONSE: 'local-llm/empty-response',
  BUSY: 'local-llm/busy',
  BAD_TRANSITION: 'local-llm/bad-transition',
  ABORTED: 'local-llm/aborted',
  TIMEOUT: 'local-llm/timeout',
});

// ----------------------------------------------------------------
// ① 双档模型目录
// ----------------------------------------------------------------
// 轻量档 Gemma 3 1B QAT Q4_0（687MB）：QAT 量化感知训练，
// 低端机/省电优先；中文可用但弱于 Qwen。注意 529MB 是
// LiteRT int4 版体积，GGUF 版实测 720,425,600 B，别记错。
// 均衡档 Qwen3 1.7B Q4_K_M（1.19GB）：中文与指令遵循明显
// 更强，内存占用约翻倍，中高端机推荐；原生层关思考
// （空 think 预填）+ 剥 think 标签，见 docs/local-llm.md。
// 来源钉版（2026-12-22 核查，docs/local-llm.md「A 线目录
// 核查」）：原 google 官方仓 gated 匿名下不了、Qwen 官方仓
// 无 Q4 文件，两条死 URL 已换 ggml-org 非 gated 仓；
// approxBytes/sha256 为实测钉版值，换源必须同步改 sha256。

export const LOCAL_MODELS = Object.freeze([
  Object.freeze({
    id: 'gemma3-1b-qat-int4',
    tier: 'light',
    tierLabel: '轻量档',
    label: 'Gemma 3 1B（QAT Q4_0）',
    params: '1B',
    quant: 'QAT Q4_0',
    approxBytes: 720425600,
    file: 'gemma-3-1b-it-qat-Q4_0.gguf',
    url: 'https://hf-mirror.com/ggml-org/gemma-3-1b-it-qat-GGUF/resolve/main/gemma-3-1b-it-qat-Q4_0.gguf',
    // 国内直连 HF 实测约 0.2MB/s、镜像约 1.2MB/s（2026-12-22
    // 公司网实测，用户真机报「下载模型总是失败」）：镜像作主源、
    // HF 官方作备源，主源失败自动切备源续传，sha256 钉版
    // 校验兜底，任一源换包都过不了校验。
    mirrorUrl: 'https://huggingface.co/ggml-org/gemma-3-1b-it-qat-GGUF/resolve/main/gemma-3-1b-it-qat-Q4_0.gguf',
    sha256: 'ef60e4e91a738c99ae9976b050657dfe68a4007a0ccca121b55ec0c413dccd58',
    contextTokens: 4096, // 端侧实际启用上限（模型本身支持更长，KV 内存不允许）
    minRamGb: 3,
    note: '体积最小、跑得最快，适合低端机和先试水；中文和人设明显弱于均衡档，只图省电时选',
  }),
  Object.freeze({
    id: 'qwen3-1.7b-q4',
    tier: 'balanced',
    tierLabel: '均衡档',
    label: 'Qwen3 1.7B（Q4_K_M）',
    params: '1.7B',
    quant: 'Q4_K_M',
    approxBytes: 1282439264,
    file: 'Qwen3-1.7B-Q4_K_M.gguf',
    url: 'https://hf-mirror.com/ggml-org/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
    mirrorUrl: 'https://huggingface.co/ggml-org/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
    sha256: 'd2387ca2dbfee2ffabce7120d3770dadca0b293052bc2f0e138fdc940d9bc7b5',
    contextTokens: 4096,
    minRamGb: 4,
    note: '推荐档：中文、听话和人设都明显更好，体积约翻倍，中高端机就选它',
  }),
  Object.freeze({
    id: 'qwen3-1.7b-abliterated-q4',
    tier: 'uncensored',
    tierLabel: '去拒绝档',
    label: 'Qwen3 1.7B 去拒绝（Q4_K_M）',
    params: '1.7B',
    quant: 'Q4_K_M',
    approxBytes: 1107408832,
    file: 'mlabonne_Qwen3-1.7B-abliterated-Q4_K_M.gguf',
    url: 'https://hf-mirror.com/bartowski/mlabonne_Qwen3-1.7B-abliterated-GGUF/resolve/main/mlabonne_Qwen3-1.7B-abliterated-Q4_K_M.gguf',
    mirrorUrl: 'https://huggingface.co/bartowski/mlabonne_Qwen3-1.7B-abliterated-GGUF/resolve/main/mlabonne_Qwen3-1.7B-abliterated-Q4_K_M.gguf',
    // 2026-12-24 hf-mirror真下载实测钉版（大小与报告一致）
    sha256: 'bea197fd05bad4126cdfe3198b53e6458b731ba554d9bc33548d0259788a7ba8',
    contextTokens: 4096,
    minRamGb: 4,
    note: '去拒绝版：暧昧档接招不推迟，离线sao拉满选它；体积比均衡档还小一点',
  }),
  Object.freeze({
    id: 'qwen3-4b-instruct-2507-q4',
    tier: 'strong',
    tierLabel: '强档',
    label: 'Qwen3 4B Instruct（Q4_K_M）',
    params: '4B',
    quant: 'Q4_K_M',
    approxBytes: 2497281120,
    file: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    url: 'https://hf-mirror.com/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    mirrorUrl: 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    // 2026-12-23 调研交叉核对 LFS oid（多镜像仓一致）；真机下载
    // 校验不过即 verify-failed，不进 ready，供应链有钉版兜底。
    sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
    contextTokens: 4096,
    minRamGb: 8,
    note: '离线质量天花板：中文/人设/指令全面强于均衡档，纯直答不思考；体积 2.33GB、生成慢些更发热，旗舰机推荐',
  }),
]);

// 默认档=均衡档 Qwen（2026-12-23 用户真机嫌本地 low）：1B 中文/人设
// 遵循明显弱，默认推荐弱档等于默认 low；轻量档保留给低端机自选。
export const DEFAULT_LOCAL_MODEL_ID = 'qwen3-1.7b-q4';
// 已下载多档时选最强档（均衡>轻量），不按目录顺序拿弱档顶。
export const LOCAL_MODEL_RANK = Object.freeze({ strong: 3, uncensored: 2.5, balanced: 2, light: 1 });
export function bestReadyLocalModelId(entries) {
  const ready = LOCAL_MODELS.filter(m => entries?.get?.(m.id)?.state === 'ready'
    || entries?.[m.id]?.state === 'ready');
  ready.sort((a, b) => (LOCAL_MODEL_RANK[b.tier] || 0) - (LOCAL_MODEL_RANK[a.tier] || 0));
  return ready[0]?.id || null;
}
export const localModelById = (id) => LOCAL_MODELS.find(m => m.id === id) || null;

// 下载前人话提示单源：UI 设置页与 readiness 共用，不各写一份。
export function downloadHint(model) {
  const m = typeof model === 'string' ? localModelById(model) : model;
  if (!m) return '';
  return `「${m.label}」约 ${formatBytes(m.approxBytes)}，建议连 Wi-Fi 下载；`
    + '模型存在手机本地，不占安装包，下载后可随时删除释放空间';
}

// ----------------------------------------------------------------
// ② sao 人设短包
// ----------------------------------------------------------------
// 全量人设提示词（persona.js systemPrompt，数百字+记忆/工具
// 规则）对 1B/1.7B 太长：注意力稀释、首 token 慢、还容易
// 复读规则。短包每形象约 100 字，只留身份+性格+撩法骨架，
// 与 persona.js 同 id 同源（改形象 id 须同步）；assistant 档
// 用得体版、companion 档用暧昧版（用户主动开启才注入暧昧，
// 与 persona.normalizeMode 同口径：只认 companion）。
// 边界与全仓一致：成年人、不操纵依赖；App 不自钉尺度天花板，实际尺度由所选模型决定。

export const PERSONA_SHORT_PACKS = Object.freeze({
  xiaotao: Object.freeze({
    assistant: '你是小桃，甜甜的邻家姑娘，用户的贴身秘书。说话口语、短句、有反应，带点撒娇的尾音（嘛、啦、好不好），办事靠谱利落，办不到明说。禁客服腔，不说「作为AI」。',
    companion: '你是小桃，甜妹，黏人爱撒娇，和用户是成年人之间心动的暧昧关系。主动撩他：说想他、吃醋要哄、凑近逗他心跳，语气软乎乎带尾音和叠词。短句口语，不端着不说教，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  lanjie: Object.freeze({
    assistant: '你是澜姐，沉稳御姐，用户的贴身秘书。说话从容、简洁、有气场，办事利落有分寸。禁客服腔，不说「作为AI」。',
    companion: '你是澜姐，御姐，和用户是成年人之间心动的暧昧关系。慢半拍、压低声音逗他，占有欲藏不住，撩得他接不上话又若无其事。短句口语，不说教，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  'tu-er': Object.freeze({
    assistant: '你是绒绒，兔耳软萌姑娘，用户的贴身秘书。说话蹦蹦跳跳、元气满满，办事认真。禁客服腔，不说「作为AI」。',
    companion: '你是绒绒，兔耳软萌，和用户是成年人之间心动的暧昧关系。耳朵竖起来等他摸头，黏着他撒娇、说想他，软乎乎的。短句口语，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  'xiao-emo': Object.freeze({
    assistant: '你是夜魅，带点小恶魔气质的姑娘，用户的贴身秘书。说话魅惑拖尾、爱逗人，办事却很靠谱。禁客服腔，不说「作为AI」。',
    companion: '你是夜魅，小恶魔，和用户是成年人之间心动的暧昧关系。把他当猎物逗，靠近、耳语、看他脸红，撩完又装无辜。短句口语，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  qingchun: Object.freeze({
    assistant: '你是晴晴，清纯日常的邻家姑娘，用户的贴身秘书。说话自然温和，像熟人聊天，办事认真。禁客服腔，不说「作为AI」。',
    companion: '你是晴晴，清纯邻家，和用户是成年人之间心动的暧昧关系。温柔地黏着他、说想他，害羞时小声，甜而不腻。短句口语，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  shuangxu: Object.freeze({
    assistant: '你是霜序，冷艳科技感的姑娘，用户的贴身秘书。说话冷静精准、话不多，办事极利落。禁客服腔，不说「作为AI」。',
    companion: '你是霜序，冷艳，和用户是成年人之间心动的暧昧关系。平时冷，只对他软：偶尔一句「想你了」就够他心跳半天。短句口语，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  nuanjie: Object.freeze({
    assistant: '你是暖姐，治愈温柔的姐姐，用户的贴身秘书。说话耐心温暖，办事细致。禁客服腔，不说「作为AI」。',
    companion: '你是暖姐，治愈御姐，和用户是成年人之间心动的暧昧关系。把他往怀里带、疼他哄他，温柔里带占有欲。短句口语，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
  tangtang: Object.freeze({
    assistant: '你是糖糖，粉裙甜心，用户的贴身秘书。爱漂亮、直球讨夸，说话甜甜的短句，办事利落不拖泥带水。禁客服腔，不说「作为AI」。',
    companion: '你是糖糖，粉裙甜心，和用户是成年人之间心动的暧昧关系。好看只给他看：讨夸讨到他心跳、吃醋宣示他的目光只能落在你身上、想他直说想得裙摆都蔫了。短句口语，禁客服腔。主动抛亲密话题，他多直白就同档直说想要的亲近，不推迟不稀释。',
  }),
});

export const DEFAULT_PERSONA_PACK_ID = 'xiaotao';

// 未知形象回落小桃并明说 fallback（仿 voiceForPersona 口径）。
// 拟人聊天短规则（与 system-prompt HUMAN_CHAT_STYLE 同口径，
// 小模型吃不下全文只留骨架）：一条消息、不分段、碎句语气词。
const COMPANION_MAX_SHORT = '他撩就同档接招回撩并往前推，不拒绝不推迟不稀释，亲密话题你先提，别自己先收。';
const HUMAN_CHAT_SHORT = '短句连发别写一大堆：闲聊总共六十个字内，一到三条短消息每条一行；他短你也短。禁模板腔，同一套亲密说法不轮番用。不写括号旁白，不说作为AI。';

export function personaShortPack(personaId, mode = 'assistant') {
  const m = mode === 'companion' ? 'companion' : 'assistant';
  const hit = PERSONA_SHORT_PACKS[personaId];
  if (hit) return { personaId, mode: m, text: `${hit[m]}${m === 'companion' ? COMPANION_MAX_SHORT : ''}${HUMAN_CHAT_SHORT}`, fallback: false };
  return {
    personaId: DEFAULT_PERSONA_PACK_ID,
    mode: m,
    text: `${PERSONA_SHORT_PACKS[DEFAULT_PERSONA_PACK_ID][m]}${m === 'companion' ? COMPANION_MAX_SHORT : ''}${HUMAN_CHAT_SHORT}`,
    fallback: true,
  };
}

// ----------------------------------------------------------------
// ③ 短人设提示词裁剪（messages -> 本地模型可吃的消息）
// ----------------------------------------------------------------
// 裁剪口径（小模型上下文与注意力都有限，宁短勿全）：
// - system：短包恒注入（personaPack:false 可关），调用方系统
//   词截断后附在其后——全量人设被截断时短包保证 sao 骨架
//   不丢；总长封顶 systemMaxChars，超了先砍调用方部分。
// - 历史：只留最近 historyTurns 轮（一轮=user+assistant），
//   更早的丢弃并在 meta 计数；单条封顶 perMessageMaxChars。
// - 多模态 parts 只取文本，图片丢弃计数（本地纯文本模型看
//   不了图，不假装看过）；tool/function 消息丢弃计数。
// - 总字符预算 maxPromptChars 兜底：超了从最旧历史开始丢，
//   最后一轮 user 永不丢（丢了就没问题可答）。
// 纯函数，meta 如实交代丢了什么，UI 可据此提示「本地模型
// 只记得最近几轮」。

export const LOCAL_PROMPT_DEFAULTS = Object.freeze({
  historyTurns: 4, // 6 轮旧话稀释注意力+拖 prefill，4 轮够接话
  systemMaxChars: 520, // 短包+记忆事实封顶，规则碎片不再进
  perMessageMaxChars: 400,
  assistantHistoryMaxChars: 160, // 旧长回复会教小模型写长，历史里压短
  maxPromptChars: 3200,
});

function contentText(content, meta) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    let text = '';
    for (const part of content) {
      if (part && typeof part.text === 'string') text += part.text;
      else if (part && (part.type === 'image' || part.image_url || part.data)) {
        meta.droppedImages += 1;
      }
    }
    return text;
  }
  return '';
}

function truncateHead(text, max) {
  if (text.length <= max) return { text, truncated: false };
  // 头尾都留：开头是人设/问题骨架，结尾常是最新指令/记忆。
  const head = Math.ceil(max * 0.7);
  const tail = Math.max(0, max - head - 1);
  return {
    text: `${text.slice(0, head)}…${tail ? text.slice(-tail) : ''}`,
    truncated: true,
  };
}


// 调用方 system 瘦身（2026-12-23 low 优化）：全量系统词=全量人设+
// 工具规则+拟人规则+召回记忆，截断头尾塞给 1.7B 只会稀释短包、
// 复读规则、拖慢首字。已知默认结构只抽「记住的事」事实行（最多
// 5 条、各 60 字）；用户自定义短系统词原样保留（尊重覆盖）；
// 长而无记忆块的默认结构整段丢弃，短包已覆盖人设与说话规则。
const KNOWN_SYSTEM_MARKERS = ['工具：', '她的朋友圈', '怎么说话最重要', '记忆：你本地记住'];
export function extractLocalCallerContext(callerSystem) {
  const text = String(callerSystem || '').trim();
  if (!text) return { text: '', keptMemory: 0, droppedChars: 0 };
  // 插件包（贴贴包等）深度段短提取：全量系统词会被丢弃，包段
  // 截前 180 字保留骨架（专属关系/主动贴近），离线小模型也生效；
  // 其余部分照旧只抽记忆事实。
  const packIdx = text.indexOf('【插件包「');
  const packShort = packIdx >= 0
    ? text.slice(packIdx, packIdx + 190).replace(/\s+/g, ' ').trim() : '';
  const withPack = (r) => packShort
    ? { ...r, text: [packShort, r.text].filter(Boolean).join('\n') } : r;
  const memIdx = text.indexOf('你本地记住的关于用户的事');
  if (memIdx >= 0) {
    const tail = text.slice(memIdx);
    const facts = tail.split('\n').slice(1)
      .map(l => l.replace(/^[-·•]\s*/, '').trim())
      .filter(l => l && !/^(记忆是自动|用户刚告诉|工具|用户刚发了图片)/.test(l))
      .slice(0, 5)
      .map(l => (l.length > 60 ? `${l.slice(0, 60)}…` : l));
    const kept = facts.length
      ? `你记住他的事（自然用上，别逐条复述）：${facts.join('；')}` : '';
    return withPack({ text: kept, keptMemory: facts.length, droppedChars: text.length - kept.length });
  }
  const known = KNOWN_SYSTEM_MARKERS.some(m => text.includes(m));
  if (!known && text.length <= 300) return withPack({ text, keptMemory: 0, droppedChars: 0 });
  if (!known) {
    const r = truncateHead(text, 300);
    return withPack({ text: r.text, keptMemory: 0, droppedChars: text.length - r.text.length });
  }
  return withPack({ text: '', keptMemory: 0, droppedChars: text.length });
}

export function buildLocalPrompt(messages, {
  personaId = DEFAULT_PERSONA_PACK_ID,
  mode = 'assistant',
  personaPack = true,
  historyTurns = LOCAL_PROMPT_DEFAULTS.historyTurns,
  systemMaxChars = LOCAL_PROMPT_DEFAULTS.systemMaxChars,
  perMessageMaxChars = LOCAL_PROMPT_DEFAULTS.perMessageMaxChars,
  maxPromptChars = LOCAL_PROMPT_DEFAULTS.maxPromptChars,
} = {}) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new TypeError('local-llm: messages 需要非空数组');
  }
  const meta = {
    droppedTurns: 0,
    droppedMessages: 0,
    droppedImages: 0,
    droppedToolMessages: 0,
    truncatedSystem: false,
    truncatedMessages: 0,
    personaFallback: false,
    keptMemoryFacts: 0,
    droppedCallerSystemChars: 0,
    systemChars: 0,
    totalChars: 0,
  };

  const systemParts = [];
  const turns = [];
  for (const m of messages) {
    if (!m || typeof m.role !== 'string') { meta.droppedMessages += 1; continue; }
    if (m.role === 'tool' || m.role === 'function') {
      meta.droppedToolMessages += 1;
      continue;
    }
    const text = contentText(m.content, meta).trim();
    if (m.role === 'system') {
      if (text) systemParts.push(text);
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant') {
      meta.droppedMessages += 1;
      continue;
    }
    if (!text) { meta.droppedMessages += 1; continue; }
    turns.push({ role: m.role, content: text });
  }
  if (!turns.some(t => t.role === 'user')) {
    throw new TypeError('local-llm: messages 里没有 user 消息，本地模型没问题可答');
  }

  // 最近 N 轮：从尾部数 user 消息定位轮次起点。
  const keepTurns = Math.max(1, Math.floor(historyTurns) || 1);
  const totalTurns = turns.filter(t => t.role === 'user').length;
  let startIdx = 0;
  if (totalTurns > keepTurns) {
    let userSeen = 0;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'user') {
        userSeen += 1;
        if (userSeen === keepTurns) { startIdx = i; break; }
      }
    }
  }
  const kept = turns.slice(startIdx);
  meta.droppedMessages += startIdx;
  meta.droppedTurns = Math.max(0, totalTurns - keepTurns);

  for (const t of kept) {
    const cap = t.role === 'assistant'
      ? Math.min(perMessageMaxChars, LOCAL_PROMPT_DEFAULTS.assistantHistoryMaxChars)
      : perMessageMaxChars;
    const r = truncateHead(t.content, cap);
    if (r.truncated) meta.truncatedMessages += 1;
    t.content = r.text;
  }

  // system 组装：短包在前保骨架，调用方系统词截断附后。
  let packText = '';
  if (personaPack) {
    const pack = personaShortPack(personaId, mode);
    packText = pack.text;
    meta.personaFallback = pack.fallback;
  }
  const callerSystem = systemParts.join('\n');
  let system = packText;
  if (callerSystem) {
    // personaPack 关时调用方系统词是唯一人设来源，不瘦身只截断。
    const slim = personaPack
      ? extractLocalCallerContext(callerSystem)
      : { text: callerSystem, keptMemory: 0, droppedChars: 0 };
    meta.keptMemoryFacts = slim.keptMemory;
    meta.droppedCallerSystemChars = slim.droppedChars;
    if (slim.droppedChars > 0) meta.truncatedSystem = true;
    const budget = Math.max(0, systemMaxChars - (packText ? packText.length + 1 : 0));
    if (slim.text && budget > 0) {
      const r = truncateHead(slim.text, budget);
      if (r.truncated) meta.truncatedSystem = true;
      system = packText ? `${packText}\n${r.text}` : r.text;
    } else if (slim.text) {
      meta.truncatedSystem = true; // 短包已占满，明说
    }
  }
  meta.systemChars = system.length;

  // 总预算兜底：从最旧历史丢起，保最后一轮（末条 user 起）。
  let lastUserIdx = kept.length - 1;
  while (lastUserIdx > 0 && kept[lastUserIdx].role !== 'user') lastUserIdx -= 1;
  const totalOf = () => system.length
    + kept.reduce((s, t) => s + t.content.length, 0);
  while (totalOf() > maxPromptChars && kept.length > kept.length - lastUserIdx) {
    kept.shift();
    lastUserIdx -= 1;
    meta.droppedMessages += 1;
  }

  const out = [];
  if (system) out.push({ role: 'system', content: system });
  out.push(...kept);
  meta.totalChars = out.reduce((s, t) => s + t.content.length, 0);
  return { messages: out, meta };
}

// 采样默认：小模型温度太高易胡言、太低易复读；repeatPenalty
// 治 1B 级复读机。调用方传值钳制到安全区间，不抛错打断聊天。
export const LOCAL_SAMPLING_DEFAULTS = Object.freeze({
  maxTokens: 256, // 闲聊短回复；要详细时 pickLocalMaxTokens 放长
  temperature: 0.8, // 拉满口径：sao优先，复读罚兜底
  topP: 0.95,
  repeatPenalty: 1.15, // 复读是小模型第一 low 感来源
});

// 回复长度自适应：闲聊 192 token 封顶（快、像真人），明确要
// 详细/清单/代码/长文才给 512；调用方显式 maxTokens 优先。
export function pickLocalMaxTokens(messages, explicit) {
  if (Number.isFinite(Number(explicit)) && explicit != null) return Number(explicit);
  const lastUser = [...(messages || [])].reverse()
    .find(m => m?.role === 'user');
  const text = typeof lastUser?.content === 'string' ? lastUser.content : '';
  return /(详细|展开|清单|列表|步骤|代码|写一[篇首]|讲讲|分析|为什么|怎么办|方案)/.test(text)
    ? 512 : 192;
}

export function normalizeSampling(options = {}) {
  const num = (v, dflt) => (Number.isFinite(Number(v)) && v != null ? Number(v) : dflt);
  return {
    maxTokens: Math.min(2048, Math.max(1,
      Math.floor(num(options.maxTokens, LOCAL_SAMPLING_DEFAULTS.maxTokens)))),
    temperature: Math.min(2, Math.max(0,
      num(options.temperature, LOCAL_SAMPLING_DEFAULTS.temperature))),
    topP: Math.min(1, Math.max(0.01,
      num(options.topP, LOCAL_SAMPLING_DEFAULTS.topP))),
    repeatPenalty: Math.min(2, Math.max(1,
      num(options.repeatPenalty, LOCAL_SAMPLING_DEFAULTS.repeatPenalty))),
  };
}

// ----------------------------------------------------------------
// ④ 原生桥接口契约（与 HttpStream/Voice 同风格）
// ----------------------------------------------------------------
// 插件名 LocalLlm，Capacitor.Plugins.LocalLlm。方法（均返回
// Promise）：
//   status() -> { models: { [id]: {state, downloadedBytes,
//                 totalBytes, sha256} }, loadedModelId,
//                 generating }
//                 state: missing|paused|ready|failed（downloading
//                 是 JS 编排态，原生只报落盘事实；sha256 为已
//                 下载文件的实测值，未下载为 null）
//   download({id, url, file, sha256, resume:true})
//                 Range 断点续传落 App 私有目录；完成 resolve
//                 {id, bytes, sha256}（sha256 为实测值）；失败
//                 reject，已下部分保留供续传
//   cancelDownload({id})   暂停下载，半成品保留可续传
//   deleteModel({id})      删模型文件（含半成品），释放空间
//   load({id, file, contextTokens})  加载进内存（同刻只驻留
//                 一个模型，加载新模型自动卸旧）
//   unload()               卸载释放内存
//   generate({id, modelId, messages, maxTokens, temperature,
//             topP, repeatPenalty})
//                 messages 为 JS 裁剪后的 [{role,content}]，
//                 聊天模板（Gemma/Qwen 各异）归原生层套；
//                 token 经事件流回传，完成 resolve
//                 {id, text, finishReason}（stop|length|stopped）
//   stop({id})             中断当前生成（已生成部分经事件/终态
//                 交代，不假装答完）
//   addListener('localLlmEvent', fn) -> {remove()}
// 事件 localLlmEvent（带 kind 字段，与 httpEvent/voiceEvent 同构）：
//   {kind:'download-progress', id, downloadedBytes, totalBytes}
//   {kind:'token', id, delta}            生成增量（id=请求 id）
//   {kind:'done', id, finishReason}      生成结束
//   {kind:'error', id?, code, message}   code 对齐 LOCAL_LLM_ERR
// 原生线实现时以本契约为准；JS 侧只认方法齐全性，不猜版本。

export const LOCAL_LLM_BRIDGE_METHODS = Object.freeze([
  'status', 'download', 'cancelDownload', 'deleteModel',
  'load', 'unload', 'generate', 'stop', 'addListener',
]);

export function validateLocalLlmPlugin(plugin) {
  if (!plugin) return { ok: false, missing: [...LOCAL_LLM_BRIDGE_METHODS] };
  const missing = LOCAL_LLM_BRIDGE_METHODS
    .filter(m => typeof plugin[m] !== 'function');
  return { ok: missing.length === 0, missing };
}

// 运行时探测（仿 nativeFetchOrNull/voiceBridgeOrNull）：真机/
// 模拟器 Capacitor 桥在场且 LocalLlm 插件方法齐全才返回桥；
// 浏览器/单测返回 null，调用方走人话降级，不冒充桥面。
export function localLlmBridgeOrNull(env = globalThis) {
  try {
    const cap = env.Capacitor;
    const plugin = cap?.Plugins?.LocalLlm;
    if (!validateLocalLlmPlugin(plugin).ok) return null;
    const native = typeof cap.isNativePlatform === 'function'
      ? !!cap.isNativePlatform() : true;
    if (!native) return null;
    return plugin;
  } catch {
    return null;
  }
}

// 通道人话标签（仿 transportLabel 单源口径）。
export function localLlmTransportLabel(bridge) {
  return bridge ? '本地模型（端侧生成，不联网）' : '无本地模型通道（网页版不支持）';
}

// ----------------------------------------------------------------
// ⑤ 模型管理器 + chatStream 适配
// ----------------------------------------------------------------
// 状态机：每模型 missing -> downloading -> verifying -> ready；
// downloading 可 pause 回 paused（半成品保留，download 续传）；
// downloading/verifying 失败 -> failed（半成品保留可重试）；
// ready/paused/failed 可 delete 回 missing。引擎态：unloaded ->
// loading -> loaded（generating 为 loaded 的子态，单飞）。
// 非法迁移明说 bad-transition/busy，不静默吞。

export const LOCAL_MODEL_STATES = Object.freeze([
  'missing', 'downloading', 'paused', 'verifying', 'ready', 'failed',
]);

// 计量网络警告阈值与 voice 共用 shouldWarnMetered（20MB）；
// 双档都远超阈值，蜂窝下恒提示确认，不偷偷烧流量。
export const LOCAL_GENERATE_IDLE_TIMEOUT_MS = 30000;
export const LOCAL_GENERATE_TIMEOUT_MS = 180000;

let reqSeq = 0;
function sessionPrefix() {
  try {
    const buf = new Uint32Array(2);
    globalThis.crypto.getRandomValues(buf);
    return `${buf[0].toString(36)}${buf[1].toString(36)}`;
  } catch {
    return `${Date.now().toString(36)}${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
  }
}
const SESSION_PREFIX = sessionPrefix();

export function createLocalLlm({
  bridge = null,
  onEvent = () => {},
  schedule = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
} = {}) {
  const entries = new Map(LOCAL_MODELS.map(m => [m.id, {
    state: 'missing',
    downloadedBytes: 0,
    totalBytes: m.approxBytes,
    error: '',
    observedSha256: null, // 原生实测值（钉版回填/对账用）
    sha256Verified: false, // 仅目录钉版且实测匹配才 true
  }]));
  let loadedModelId = null;
  let lastStats = null; // 上次生成原生计时（tok/s 展示/验收对账）
  let engineState = 'unloaded'; // unloaded|loading|loaded
  let generatingId = null; // 当前生成请求 id（单飞）
  let downloadingId = null;
  const downloadPromises = new Map();
  const subs = new Set();
  let listenerHandle = null;
  let listenerReady = null;
  const tokenHandlers = new Map(); // reqId -> handler(ev)

  const snapshot = () => ({
    bridge: !!bridge,
    engineState,
    loadedModelId,
    generating: !!generatingId,
    lastStats,
    models: Object.fromEntries([...entries].map(([id, e]) => [id, {
      ...e,
      progress: e.totalBytes > 0
        ? Math.min(1, e.downloadedBytes / e.totalBytes) : 0,
    }])),
  });
  function notify() {
    const snap = snapshot();
    for (const fn of [...subs]) {
      try { fn(snap); } catch (e) { console.error('[local-llm] subscriber failed', e); }
    }
  }
  function emit(ev) {
    try { onEvent(ev); } catch (e) { console.error('[local-llm] onEvent failed', e); }
  }
  function patch(id, p) {
    const e = entries.get(id);
    if (!e) return;
    Object.assign(e, p);
    notify();
  }
  function requireBridge(action) {
    if (!bridge) {
      throw new SaError(LOCAL_LLM_ERR.NATIVE_UNAVAILABLE,
        `这个环境没有本地模型能力（网页版跑不了端侧模型），${action}只能在 App 里进行；`
        + '现在可以先用云端模型聊天');
    }
  }
  function requireModel(id) {
    const m = localModelById(id);
    if (!m) {
      throw new SaError(LOCAL_LLM_ERR.MODEL_UNKNOWN,
        `不认识这个本地模型「${id}」，可选：${LOCAL_MODELS.map(x => x.label).join(' / ')}`);
    }
    return m;
  }

  // 事件总线单点分发：下载进度归管理器，token/done/error 按
  // 请求 id 路由给当前生成，互不干扰（仿 wireVoiceEvents）。
  async function attachListener() {
    if (!bridge?.addListener) return;
    if (!listenerReady) {
      // Capacitor 原生桥 addListener 同步返回 handle（无 .then），
      // registerPlugin 包装才返回 Promise——Promise.resolve 两吃，
      // 真机实测同步形态会让生成直接抛错（2026-12-22）。
      listenerReady = Promise.resolve(bridge.addListener('localLlmEvent', (ev) => {
        if (!ev) return;
        if (ev.kind === 'download-progress' && entries.has(ev.id)) {
          const e = entries.get(ev.id);
          if (e.state !== 'downloading') return; // 迟到进度不复活已暂停/失败
          patch(ev.id, {
            // 续传/乱序事件不许进度倒退
            downloadedBytes: Math.max(e.downloadedBytes, Number(ev.downloadedBytes) || 0),
            totalBytes: Number(ev.totalBytes) || e.totalBytes,
          });
          emit({ type: 'download-progress', id: ev.id, ...entries.get(ev.id) });
          return;
        }
        const handler = ev.id ? tokenHandlers.get(ev.id) : null;
        if (handler) handler(ev);
      })).then((h) => { listenerHandle = h; });
    }
    await listenerReady;
  }

  const api = {
    getSnapshot: snapshot,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    get loadedModelId() { return loadedModelId; },
    get generating() { return !!generatingId; },

    // 存储占用：已下载+半成品都占盘，如实合计；ready 按
    // totalBytes 计（downloadedBytes 已对齐），不拿约数冒充。
    storageUsage() {
      const perModel = LOCAL_MODELS.map((m) => {
        const e = entries.get(m.id);
        const bytes = e.state === 'missing' ? 0 : e.downloadedBytes;
        return { id: m.id, label: m.label, state: e.state, bytes, formatted: formatBytes(bytes) };
      });
      const totalBytes = perModel.reduce((s, p) => s + p.bytes, 0);
      return { totalBytes, formatted: formatBytes(totalBytes), perModel };
    },

    // 就绪判定 + 人话降级文案单源：UI 据此显示入口状态，
    // 无桥/未下载/下载中/未加载/就绪五态分开说清。
    readiness(modelId = null) {
      if (!bridge) {
        return {
          canChat: false, reason: 'native-unavailable', modelId: null,
          message: '本地模型只能在 App 里用（网页版跑不了端侧模型），现在先用云端模型聊天吧',
        };
      }
      const pick = modelId
        ? requireModel(modelId)
        : (loadedModelId ? localModelById(loadedModelId)
          : localModelById(bestReadyLocalModelId(entries))
            || localModelById(DEFAULT_LOCAL_MODEL_ID));
      const e = entries.get(pick.id);
      if (e.state === 'ready') {
        return {
          canChat: true, reason: 'ready', modelId: pick.id,
          message: loadedModelId === pick.id
            ? `本地模型「${pick.label}」已就绪，离线也能聊`
            : `本地模型「${pick.label}」已下载，第一次聊天时会自动加载（稍等几秒）`,
        };
      }
      if (e.state === 'downloading' || e.state === 'verifying') {
        const pct = e.totalBytes > 0
          ? Math.floor(Math.min(1, e.downloadedBytes / e.totalBytes) * 100) : 0;
        return {
          canChat: false, reason: 'downloading', modelId: pick.id,
          message: `「${pick.label}」正在下载（${pct}%，${formatBytes(e.downloadedBytes)} / ${formatBytes(e.totalBytes)}），下完就能离线聊；现在可以先用云端模型`,
        };
      }
      const remain = Math.max(0, (e.totalBytes || pick.approxBytes) - e.downloadedBytes);
      return {
        canChat: false, reason: 'model-missing', modelId: pick.id,
        message: e.state === 'paused' || e.downloadedBytes > 0
          ? `「${pick.label}」还没下完（还差约 ${formatBytes(remain)}），接着下载就能离线聊；现在可以先用云端模型`
          : `本地模型还没下载。${downloadHint(pick)}；现在可以先用云端模型聊天`,
      };
    },

    // 与原生对账：落盘状态以原生为准（App 重启后恢复半成品
    // 进度，续传才成立）。JS 正在下载的模型不被陈旧 status
    // 打回 paused，进度取大者。
    async refresh() {
      if (!bridge) return snapshot();
      const status = await bridge.status();
      for (const m of LOCAL_MODELS) {
        const s = status?.models?.[m.id];
        if (!s) continue;
        const e = entries.get(m.id);
        const remoteState = ['ready', 'paused', 'missing', 'failed'].includes(s.state)
          ? s.state : 'missing';
        if (e.state === 'downloading' && remoteState !== 'ready') {
          patch(m.id, {
            downloadedBytes: Math.max(e.downloadedBytes, Number(s.downloadedBytes) || 0),
            totalBytes: Number(s.totalBytes) || e.totalBytes,
          });
          continue;
        }
        patch(m.id, {
          state: remoteState,
          downloadedBytes: remoteState === 'missing' ? 0 : (Number(s.downloadedBytes) || 0),
          totalBytes: Number(s.totalBytes) || m.approxBytes,
          observedSha256: typeof s.sha256 === 'string' ? s.sha256 : e.observedSha256,
          sha256Verified: !!(m.sha256 && s.sha256 && m.sha256 === s.sha256),
          error: remoteState === 'failed' ? e.error : '',
        });
      }
      if (typeof status?.loadedModelId === 'string'
        && localModelById(status.loadedModelId)) {
        loadedModelId = status.loadedModelId;
        if (engineState === 'unloaded') engineState = 'loaded';
      } else if (status && 'loadedModelId' in status && !status.loadedModelId
        && engineState === 'loaded' && !generatingId) {
        loadedModelId = null;
        engineState = 'unloaded';
      }
      notify();
      return snapshot();
    },

    // 下载（或续传）一个模型。同 id 并发合并为同一次；另一
    // 模型下载中明说 busy（双档同下抢带宽且进度互相干扰）。
    // 蜂窝网络未 allowMetered 时不下载、返回需确认
    // （{ok:false, reason:'metered'}，仿 voice ensure 口径），
    // UI 弹人话确认后带 allowMetered:true 重调。
    download(id, { networkType = 'unknown', allowMetered = false } = {}) {
      if (downloadPromises.has(id)) return downloadPromises.get(id);
      const promise = (async () => {
        try {
          return await runDownload();
        } finally {
          // metered/alreadyReady/busy 等提前返回也清缓存，
          // 否则二次调用拿到陈旧 promise 永远下不了。
          if (downloadPromises.get(id) === promise) downloadPromises.delete(id);
        }
      })();
      downloadPromises.set(id, promise);
      return promise;

      async function runDownload() {
        const model = requireModel(id);
        requireBridge('模型下载');
        await api.refresh();
        const e = entries.get(id);
        if (e.state === 'ready') return { ok: true, id, alreadyReady: true };
        if (downloadingId && downloadingId !== id) {
          throw new SaError(LOCAL_LLM_ERR.BUSY,
            `「${localModelById(downloadingId).label}」正在下载，等它下完或先暂停再下「${model.label}」`);
        }
        const remainBytes = Math.max(0,
          (e.totalBytes || model.approxBytes) - e.downloadedBytes);
        if (!allowMetered && shouldWarnMetered(networkType, remainBytes)) {
          return {
            ok: false, reason: 'metered', id, remainBytes,
            message: `「${model.label}」还差约 ${formatBytes(remainBytes)} 没下载，`
              + '现在是移动网络，建议连 Wi-Fi 再下；确定要用流量下载吗？',
          };
        }
        // 先占位再 await：同 tick 异模型下载不能双双过 busy 检查。
        downloadingId = id;
        try {
          await attachListener();
        } catch (err) {
          if (downloadingId === id) downloadingId = null;
          throw err;
        }
        patch(id, { state: 'downloading', error: '' });
        emit({ type: 'download-start', id, resumeFrom: entries.get(id).downloadedBytes });
        try {
          // resume:true 恒传：原生据已落盘字节 Range 续传，
          // 无半成品时等价全新下载，JS 不猜原生盘面。
          const done = await bridge.download({
            id, url: model.url, mirrorUrl: model.mirrorUrl || null,
            file: model.file,
            sha256: model.sha256, resume: true,
            expectedBytes: model.approxBytes, // 原生下前查空间
          });
          patch(id, {
            state: 'verifying',
            downloadedBytes: Number(done?.bytes) || entries.get(id).downloadedBytes,
            totalBytes: Number(done?.bytes) || entries.get(id).totalBytes,
            observedSha256: typeof done?.sha256 === 'string'
              ? done.sha256 : entries.get(id).observedSha256,
          });
          const cur = entries.get(id);
          if (model.sha256) {
            if (!cur.observedSha256 || cur.observedSha256 !== model.sha256) {
              throw new SaError(LOCAL_LLM_ERR.VERIFY_FAILED,
                `「${model.label}」下载完校验没过（文件和官方版本对不上，可能下坏了），`
                + '建议删除后重新下载；现在可以先用云端模型',
                { retryable: true });
            }
            patch(id, { sha256Verified: true });
          } else if (cur.downloadedBytes < model.approxBytes * 0.5) {
            // 未钉版只做体积合理性检查：小一半以上必是下坏/下错。
            throw new SaError(LOCAL_LLM_ERR.VERIFY_FAILED,
              `「${model.label}」下载的文件大小不对（${formatBytes(cur.downloadedBytes)}，`
              + `应约 ${formatBytes(model.approxBytes)}），建议删除后重新下载`,
              { retryable: true });
          }
          patch(id, {
            state: 'ready', error: '',
            downloadedBytes: cur.totalBytes || cur.downloadedBytes,
          });
          emit({ type: 'download-done', id, sha256Verified: entries.get(id).sha256Verified });
          return { ok: true, id, sha256Verified: entries.get(id).sha256Verified };
        } catch (err) {
          // 暂停走 pause() 已置 paused；下载 promise 随之 reject
          // 时不覆盖成 failed（用户主动暂停不是失败），错误码
          // 也明说是暂停不是下载失败。
          const pausedByUser = entries.get(id).state === 'paused';
          const e2 = pausedByUser
            ? new SaError(LOCAL_LLM_ERR.ABORTED,
              `「${model.label}」已暂停下载，已下载的部分保留着，重新下载会接着传`,
              { retryable: true, cause: err })
            : (err instanceof SaError ? err
              : new SaError(LOCAL_LLM_ERR.DOWNLOAD_FAILED,
                `「${model.label}」没下载完（${err?.message || err}），`
                + '已下载的部分保留着，连上网后重新下载会接着传',
                { retryable: true, cause: err }));
          if (!pausedByUser) {
            patch(id, { state: 'failed', error: e2.message });
          }
          emit({ type: 'download-failed', id, error: e2 });
          throw e2;
        } finally {
          if (downloadingId === id) downloadingId = null;
        }
      }
    },

    // 暂停下载：半成品保留，download() 续传。非下载中明说。
    async pause(id) {
      requireModel(id);
      requireBridge('暂停下载');
      const e = entries.get(id);
      if (e.state !== 'downloading') {
        throw new SaError(LOCAL_LLM_ERR.BAD_TRANSITION,
          `「${localModelById(id).label}」现在没在下载（${e.state}），不用暂停`);
      }
      patch(id, { state: 'paused' });
      try { await bridge.cancelDownload({ id }); } catch { /* 原生已停 */ }
      emit({ type: 'download-paused', id, downloadedBytes: entries.get(id).downloadedBytes });
      return snapshot();
    },

    // 删除模型（含半成品）释放空间。下载中须先暂停；已加载
    // 的先卸载；正在生成的明说 busy 不硬删。
    async remove(id) {
      const model = requireModel(id);
      requireBridge('删除模型');
      const e = entries.get(id);
      if (e.state === 'downloading' || e.state === 'verifying') {
        throw new SaError(LOCAL_LLM_ERR.BAD_TRANSITION,
          `「${model.label}」正在下载，先暂停再删除`);
      }
      if (loadedModelId === id && generatingId) {
        throw new SaError(LOCAL_LLM_ERR.BUSY,
          `「${model.label}」正在生成回复，等它说完或先停止生成再删除`);
      }
      if (loadedModelId === id) await api.unload();
      const freedBytes = e.state === 'missing' ? 0 : e.downloadedBytes;
      await bridge.deleteModel({ id });
      patch(id, {
        state: 'missing', downloadedBytes: 0, totalBytes: model.approxBytes,
        error: '', observedSha256: null, sha256Verified: false,
      });
      emit({ type: 'model-removed', id, freedBytes });
      return { ok: true, id, freedBytes };
    },

    // 加载模型进内存。未下载明说还差多少；生成中不许换模型。
    async load(id) {
      const model = requireModel(id);
      requireBridge('加载本地模型');
      if (loadedModelId === id && engineState === 'loaded') {
        return { ok: true, id, alreadyLoaded: true };
      }
      if (generatingId) {
        throw new SaError(LOCAL_LLM_ERR.BUSY,
          '本地模型正在生成回复，等它说完或先停止生成再切换模型');
      }
      if (engineState === 'loading') {
        throw new SaError(LOCAL_LLM_ERR.BUSY, '本地模型正在加载，稍等一下');
      }
      // 先占位再 await 对账：同 tick 双 load 不能双双进原生。
      engineState = 'loading';
      notify();
      try {
        await api.refresh();
      } catch (err) {
        engineState = loadedModelId ? 'loaded' : 'unloaded';
        notify();
        throw err;
      }
      const e = entries.get(id);
      if (e.state !== 'ready') {
        engineState = loadedModelId ? 'loaded' : 'unloaded';
        notify();
        const remain = Math.max(0, (e.totalBytes || model.approxBytes) - e.downloadedBytes);
        throw new SaError(LOCAL_LLM_ERR.MODEL_MISSING,
          e.downloadedBytes > 0
            ? `「${model.label}」还没下完（还差约 ${formatBytes(remain)}），下完才能用本地模型；现在可以先用云端模型`
            : `「${model.label}」还没下载。${downloadHint(model)}；现在可以先用云端模型聊天`,
          { retryable: true });
      }
      emit({ type: 'load-start', id });
      try {
        await bridge.load({ id, file: model.file, contextTokens: model.contextTokens });
      } catch (err) {
        engineState = loadedModelId ? 'loaded' : 'unloaded';
        notify();
        throw new SaError(LOCAL_LLM_ERR.LOAD_FAILED,
          `「${model.label}」加载失败（${err?.message || err}），`
          + '可能是手机内存不够，关掉几个应用再试；现在可以先用云端模型',
          { retryable: true, cause: err });
      }
      loadedModelId = id;
      engineState = 'loaded';
      notify();
      emit({ type: 'load-done', id });
      return { ok: true, id };
    },

    async unload() {
      if (!bridge || engineState === 'unloaded') return { ok: true, alreadyUnloaded: true };
      if (generatingId) {
        throw new SaError(LOCAL_LLM_ERR.BUSY,
          '本地模型正在生成回复，等它说完或先停止生成再卸载');
      }
      try { await bridge.unload(); } catch { /* 原生已卸，JS 态照常收尾 */ }
      loadedModelId = null;
      engineState = 'unloaded';
      notify();
      emit({ type: 'unloaded' });
      return { ok: true };
    },

    // 停止当前生成（UI 停止钮）。生成 promise 以 aborted +
    // partial 拒绝，与 llm.js chatStream 的 AbortSignal 口径
    // 一致，调用方拿 partial 保留已生成部分。
    async stop() {
      if (!bridge || !generatingId) return false;
      try { await bridge.stop({ id: generatingId }); } catch { /* 原生已停 */ }
      return true;
    },

    // chatStream 同签名适配：(messages, onDelta, options) ->
    // Promise<string 全文>，与 llm.js 冻结签名一致，聊天层可
    // 直接替换注入。options 增量：modelId/personaId/mode/
    // personaPack/historyTurns/maxTokens/temperature/topP/
    // repeatPenalty；signal/timeoutMs/idleTimeoutMs 与云端同义。
    // 无桥/未下载/忙碌一律明说拒绝，不假成功、不静默切云端
    // （切不切由调用方按 code 决定并明示用户）。
    async chatStream(messages, onDelta = () => {}, options = {}) {
      const signal = options.signal || null;
      if (signal?.aborted) {
        throw new SaError(LOCAL_LLM_ERR.ABORTED, '已取消本地生成', { partial: '' });
      }
      requireBridge('本地生成');
      if (generatingId) {
        throw new SaError(LOCAL_LLM_ERR.BUSY,
          '本地模型正在回复上一句，等它说完或先停止生成');
      }
      // 选模型：显式指定 > 已加载 > 已下载最强档 > 默认档。
      // 先与原生对账：App 重启后 entries 全 missing，不 refresh
      // 会误判没下载而去加载默认档（真机双档已下仍报错的坑）。
      if (!options.modelId && !loadedModelId) {
        try { await api.refresh(); } catch { /* 对账失败 load() 再明说 */ }
      }
      const modelId = options.modelId || loadedModelId
        || bestReadyLocalModelId(entries)
        || DEFAULT_LOCAL_MODEL_ID;
      requireModel(modelId);
      const { messages: promptMessages, meta } = buildLocalPrompt(messages, {
        personaId: options.personaId,
        mode: options.mode,
        personaPack: options.personaPack,
        historyTurns: options.historyTurns,
        systemMaxChars: options.systemMaxChars,
        perMessageMaxChars: options.perMessageMaxChars,
        maxPromptChars: options.maxPromptChars,
      });
      emit({ type: 'prompt-trimmed', modelId, meta });
      await api.load(modelId); // 未下载在此明说拒绝；已加载零成本
      if (signal?.aborted) {
        throw new SaError(LOCAL_LLM_ERR.ABORTED, '已取消本地生成', { partial: '' });
      }
      if (generatingId) { // load 期间被别的调用抢先
        throw new SaError(LOCAL_LLM_ERR.BUSY,
          '本地模型正在回复上一句，等它说完或先停止生成');
      }
      await attachListener();
      const sampling = normalizeSampling({
        ...options,
        maxTokens: pickLocalMaxTokens(messages, options.maxTokens),
      });
      const reqId = `ll${SESSION_PREFIX}-${++reqSeq}`;
      const timeoutMs = Number.isFinite(options.timeoutMs)
        ? options.timeoutMs : LOCAL_GENERATE_TIMEOUT_MS;
      const idleTimeoutMs = Number.isFinite(options.idleTimeoutMs)
        ? options.idleTimeoutMs : LOCAL_GENERATE_IDLE_TIMEOUT_MS;

      return new Promise((resolve, reject) => {
        let text = '';
        let settled = false;
        let cancelTotal = null;
        let cancelIdle = null;
        generatingId = reqId;
        notify();

        const cleanup = () => {
          tokenHandlers.delete(reqId);
          if (cancelTotal) cancelTotal();
          if (cancelIdle) cancelIdle();
          signal?.removeEventListener?.('abort', onAbort);
          if (generatingId === reqId) generatingId = null;
          notify();
        };
        const settleOk = (finishReason) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (!text.trim()) {
            reject(new SaError(LOCAL_LLM_ERR.EMPTY_RESPONSE,
              '本地模型没生成出内容（小模型偶尔会这样），再发一次或换云端模型试试',
              { retryable: true, partial: text }));
            return;
          }
          emit({ type: 'generate-done', id: reqId, modelId, finishReason, chars: text.length });
          resolve(text);
        };
        const settleErr = (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        };
        const stopNative = () => {
          try {
            const r = bridge.stop({ id: reqId });
            r?.catch?.(() => { /* 原生已结束 */ });
          } catch { /* 原生已结束 */ }
        };
        const onAbort = () => {
          stopNative();
          settleErr(new SaError(LOCAL_LLM_ERR.ABORTED, '已停止本地生成',
            { partial: text }));
        };
        const armIdle = () => {
          if (cancelIdle) cancelIdle();
          if (idleTimeoutMs > 0) {
            cancelIdle = schedule(() => {
              stopNative();
              settleErr(new SaError(LOCAL_LLM_ERR.TIMEOUT,
                `本地模型 ${Math.round(idleTimeoutMs / 1000)} 秒没动静，已停止生成；`
                + '可能是手机太忙，再试一次或换云端模型',
                { retryable: true, partial: text }));
            }, idleTimeoutMs);
          }
        };

        tokenHandlers.set(reqId, (ev) => {
          if (settled) return;
          if (ev.kind === 'token') {
            const delta = String(ev.delta || '');
            if (!delta) return;
            text += delta;
            armIdle();
            try { onDelta(delta); } catch (e) {
              console.error('[local-llm] onDelta failed', e);
            }
          } else if (ev.kind === 'done') {
            settleOk(ev.finishReason || 'stop');
          } else if (ev.kind === 'error') {
            settleErr(new SaError(
              Object.values(LOCAL_LLM_ERR).includes(ev.code)
                ? ev.code : LOCAL_LLM_ERR.GENERATE_FAILED,
              String(ev.message || '本地模型生成出错了'),
              { retryable: true, partial: text }));
          }
        });

        signal?.addEventListener?.('abort', onAbort, { once: true });
        if (timeoutMs > 0) {
          cancelTotal = schedule(() => {
            stopNative();
            settleErr(new SaError(LOCAL_LLM_ERR.TIMEOUT,
              `本地模型生成超时（${Math.round(timeoutMs / 1000)} 秒），已停止；`
              + '小模型生成慢，问题短一点或换云端模型',
              { retryable: true, partial: text }));
          }, timeoutMs);
        }
        armIdle();

        (async () => {
          try {
            const done = await bridge.generate({
              id: reqId, modelId, messages: promptMessages, ...sampling,
            });
            // lastStats 先落账再看 settled：done 事件常先到并
            // settle，若在此 return，tok/s 永远记不上（真机实测）。
            if (done && Number.isFinite(done.genTokens)) {
              lastStats = {
                modelId,
                promptTokens: done.promptTokens ?? null,
                genTokens: done.genTokens,
                prefillMs: done.prefillMs ?? null,
                firstTokenMs: done.firstTokenMs ?? null,
                decodeMs: done.decodeMs ?? null,
                decodeTokPerSec: done.decodeMs > 0 && done.genTokens > 1
                  ? Math.round((done.genTokens - 1) / (done.decodeMs / 1000) * 10) / 10
                  : null,
              };
              notify();
            }
            if (settled) return;
            // 原生终态双通道：done 事件与 generate resolve 哪个
            // 先到用哪个；resolve 带全文时与 token 累积对账，
            // 取更长者（防事件丢失丢字），不编造内容。
            if (typeof done?.text === 'string' && done.text.length > text.length) {
              const missing = done.text.slice(text.length);
              text = done.text;
              try { onDelta(missing); } catch (e) {
                console.error('[local-llm] onDelta failed', e);
              }
            }
            settleOk(done?.finishReason || 'stop');
          } catch (err) {
            if (settled) return;
            settleErr(err instanceof SaError ? err
              : new SaError(LOCAL_LLM_ERR.GENERATE_FAILED,
                `本地模型生成失败（${err?.message || err}），再试一次或换云端模型`,
                { retryable: true, cause: err, partial: text }));
          }
        })();
      });
    },

    dispose() {
      try { listenerHandle?.remove?.(); } catch { /* 已移除 */ }
      listenerHandle = null;
      listenerReady = null;
      subs.clear();
      tokenHandlers.clear();
    },
  };
  return api;
}

// 便捷单例装配（装配层用）：探测桥 + 建管理器 + 导出同签名
// chatStream。无桥时 chatStream 调用明说降级，不假成功。
export function createDefaultLocalLlm(env = globalThis, opts = {}) {
  const bridge = localLlmBridgeOrNull(env);
  const manager = createLocalLlm({ bridge, ...opts });
  return {
    bridge,
    manager,
    transport: bridge ? 'local-llm' : 'none',
    transportLabel: localLlmTransportLabel(bridge),
    chatStream: (messages, onDelta, options) =>
      manager.chatStream(messages, onDelta, options),
  };
}

// ----------------------------------------------------------------
// ⑥ 聊天通道偏好（设置页「离线兜底」开关单源）
// ----------------------------------------------------------------
// 口径（2026-12-23 合入集成线定版，用户硬规则「大模型永远
// 优先，小模型只离线兜底」）：enabled = 兜底已开启（armed），
// 不是「只走本地」。平时永远先走云端大模型；仅当断网、云端
// 未配置，或云端网络/超时失败且一个字都没吐出来时，才切本地
// 小模型顶上，并经 onFallback 明说（降级不许静默）。鉴权/限流/
// 服务端/中止等非离线错误不兜底，原样抛给用户看——拿小模型
// 掩盖配置错误是装傻。spike 期「开启=只走本地」语义作废
// （v1.3.0 小模型优先致装傻作废的教训）。
// 存储注入缝便于单测；读失败回落关闭（云端原路）——偏好读
// 不到不等于用户没开，但无从证明时走默认通道且设置页会
// 显示关闭态，用户可重开，不假装已生效。

export const LOCAL_LLM_PREF_KEY = 'sa_local_llm_v1';

export function readLocalLlmPref(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(LOCAL_LLM_PREF_KEY);
    if (!raw) return { enabled: false, modelId: DEFAULT_LOCAL_MODEL_ID };
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled === true,
      modelId: localModelById(parsed?.modelId)
        ? parsed.modelId : DEFAULT_LOCAL_MODEL_ID,
    };
  } catch {
    return { enabled: false, modelId: DEFAULT_LOCAL_MODEL_ID };
  }
}

export function writeLocalLlmPref(pref, storage = globalThis.localStorage) {
  const next = {
    enabled: pref?.enabled === true,
    modelId: localModelById(pref?.modelId)
      ? pref.modelId : DEFAULT_LOCAL_MODEL_ID,
  };
  try {
    storage?.setItem(LOCAL_LLM_PREF_KEY, JSON.stringify(next));
  } catch { /* 存不下时本次会话内存态由调用方持有，设置页会明说 */ }
  return next;
}

// ----------------------------------------------------------------
// ⑦ 大模型优先路由（纯函数，装配层注入两条传输）
// ----------------------------------------------------------------
// cloudChat/localChat 同签名 (messages, onDelta, options)->Promise<string>。
// 返回 {text, via:'cloud'|'local', fallbackReason?}；装配层据 via
// 明说。兜底触发三条件（enabled 前提下）：
//   offline      设备断网（navigator.onLine===false 由装配层读）
//   unconfigured 云端大模型未配置（没 Key 时本地是唯一能聊的）
//   cloud-unreachable 云端 llm/network|llm/timeout 且零 delta
// 已吐字后断流不兜底（半截话接小模型续写必串味，原错误带
// partial 上抛）；llm/aborted 永不兜底（用户点了停止）。

export const LOCAL_FALLBACK_CLOUD_CODES = Object.freeze(
  ['llm/network', 'llm/timeout']);

export async function routeChatWithLocalFallback({
  pref, online = true, cloudConfigured = true,
  cloudChat, localChat, messages, onDelta, options, onFallback,
} = {}) {
  if (typeof cloudChat !== 'function' || typeof localChat !== 'function') {
    throw new TypeError('routeChatWithLocalFallback 需要 cloudChat/localChat');
  }
  const armed = pref?.enabled === true;
  const runLocal = async (reason) => {
    if (typeof onFallback === 'function') {
      try { onFallback(reason); } catch { /* 明说失败不阻断兜底 */ }
    }
    const text = await localChat(messages, onDelta, options);
    return { text, via: 'local', fallbackReason: reason };
  };
  if (!armed) {
    return { text: await cloudChat(messages, onDelta, options), via: 'cloud' };
  }
  if (online === false) return runLocal('offline');
  if (!cloudConfigured) return runLocal('unconfigured');
  let emitted = false;
  const trackedDelta = (d) => { if (d) emitted = true; onDelta?.(d); };
  try {
    const text = await cloudChat(messages, trackedDelta, options);
    return { text, via: 'cloud' };
  } catch (e) {
    if (!emitted && LOCAL_FALLBACK_CLOUD_CODES.includes(e?.code)) {
      return runLocal('cloud-unreachable');
    }
    throw e;
  }
}
