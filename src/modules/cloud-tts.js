// 云端 TTS 适配器（2026-12-24 用户拍板）：朗读默认走 MiniMax
// 云端真人音色，Kokoro 端侧只做离线兜底（断网/无 key/额度
// 耗尽/私密模式时顶上，见 voice-facade 路由）。
// 已核通路（platform.minimax.cn 同步语音合成文档，2026-12-23
// 查证）：POST https://api.minimax.cn/v1/t2a_v2，同一把
// MiniMax 国内 key Bearer 鉴权；model=speech-2.8-hd（当前
// 旗舰，支持语气词标签）；voice_setting.voice_id 系统音色；
// output_format=hex 时 data.audio 为 hex 编码 mp3，
// extra_info.usage_characters 为计费字数。文本上限 10000 字，
// 本模块只喂切句后的短句（≤60 字），首音不等整段。
// 计费：按字计费走用户自己的 MiniMax 额度（与聊天/生图同
// 账户）；额度耗尽/限流时上游报错，门面据此回落 Kokoro 并
// 明说，不静默哑火、也不自动重试重复扣费（单次 POST 零重试）。
// 私密模式 fail-closed：朗读文本要发给远程服务，privateMode
// 开着直接拒绝（门面回落本地 Kokoro），不偷走远程。
// key 只进 Authorization 头：不进 URL/日志/错误（detail 过
// scrub），与 image-gen 同口径。出站走 native-http 原生桥
// （绕 CORS），注入 fetchImpl 明说 transport='injected'。

import { customPersonaStore, VOICE_STYLE_PRESET } from './custom-persona.js';
import { providerById, providerByBase, readBodyCapped, cancelResponseBody } from './providers.js';
import { resolveOutboundFetch } from './native-http.js';
import { validateEndpoint } from './security.js';

export const CLOUD_TTS_MODEL = 'speech-2.8-hd';
// 单句合成超时：短句正常数秒回，30 秒没回按失败回落本地，
// 不让朗读队列无限等云端。
export const CLOUD_TTS_TIMEOUT_MS = 30_000;
// 响应 JSON 上限：hex 音频约音频字节 2 倍，60 字短句 mp3
// 约 100~200KB、hex 约 400KB，4MiB 足够且有界。
const RESPONSE_MAX_BYTES = 4 * 1024 * 1024;

// 八形象云端音色（MiniMax 系统音色表，2026-12-23 官方音色
// 管理页核实 id 存在；听感未真机试听定版，回调只改本表）。
// 与 Kokoro PERSONA_VOICES 同 presetId 口径，speed 沿用各
// 形象语速档。避开女童类音色（lovely_girl 等）。
export const PERSONA_CLOUD_VOICES = Object.freeze({
  xiaotao: Object.freeze({ // 小桃 甜妹
    name: '小桃', voiceId: 'tianxin_xiaoling', voiceName: '甜心小玲', speed: 1.02,
  }),
  lanjie: Object.freeze({ // 澜姐 御姐
    name: '澜姐', voiceId: 'female-yujie', voiceName: '御姐音色', speed: 0.95,
  }),
  'tu-er': Object.freeze({ // 绒绒 兔耳软萌
    name: '绒绒', voiceId: 'qiaopi_mengmei', voiceName: '俏皮萌妹', speed: 1.08,
  }),
  'xiao-emo': Object.freeze({ // 夜魅 小恶魔
    name: '夜魅', voiceId: 'wumei_yujie', voiceName: '妩媚御姐', speed: 0.92,
  }),
  qingchun: Object.freeze({ // 晴晴 清纯日常
    name: '晴晴', voiceId: 'female-shaonv', voiceName: '少女音色', speed: 0.98,
  }),
  tangtang: Object.freeze({ // 糖糖 粉裙甜心
    name: '糖糖', voiceId: 'female-tianmei', voiceName: '甜美女性音色', speed: 1.06,
  }),
  shuangxu: Object.freeze({ // 霜序 冷艳科技
    name: '霜序', voiceId: 'danya_xuejie', voiceName: '淡雅学姐', speed: 1.0,
  }),
  nuanjie: Object.freeze({ // 暖姐 治愈
    name: '暖姐', voiceId: 'Chinese (Mandarin)_Warm_Bestie', voiceName: '温暖闺蜜', speed: 0.96,
  }),
});

export const DEFAULT_CLOUD_VOICE_ID = 'xiaotao';

// 未知形象回落小桃并明说 fallback（与 voiceForPersona 同口径）。
export function cloudVoiceForPersona(presetId) {
  // 自定义形象按 voice_style 映射现有音色目录
  if (typeof presetId === 'string' && presetId.startsWith('custom_')) {
    try {
      const c = customPersonaStore.get(presetId);
      const mapped = c ? VOICE_STYLE_PRESET[c.voiceStyle] : null;
      if (mapped && PERSONA_CLOUD_VOICES[mapped]) return { presetId, ...PERSONA_CLOUD_VOICES[mapped], name: c.name, fallback: false, engine: 'minimax-cloud' };
    } catch { /* 注册表读不到回落默认 */ }
  }
  const hit = PERSONA_CLOUD_VOICES[presetId];
  if (hit) return { presetId, ...hit, fallback: false, engine: 'minimax-cloud' };
  return {
    presetId: DEFAULT_CLOUD_VOICE_ID,
    ...PERSONA_CLOUD_VOICES[DEFAULT_CLOUD_VOICE_ID],
    fallback: true, engine: 'minimax-cloud',
  };
}

// 逐句情绪 -> MiniMax emotion（只透传官方枚举里确证的四档，
// 其余不传、让模型按文本自然读，不猜枚举值挨 400）。
const EMOTION_MAP = Object.freeze({
  happy: 'happy', laugh: 'happy', sad: 'sad',
  angry: 'angry', surprised: 'surprised',
});
export const cloudEmotionFor = (emotion) => EMOTION_MAP[emotion] || '';

export class CloudTtsError extends Error {
  constructor(kind, message, { status, detail, transport } = {}) {
    super(message);
    this.name = 'CloudTtsError';
    // kind: auth|balance|rate-limit|timeout|not-supported|private|
    // no-key|bad-input|insecure|network|server|http|bad-shape|aborted
    this.kind = kind;
    if (status !== undefined) this.status = status;
    if (detail) this.detail = String(detail).slice(0, 160);
    if (transport !== undefined) this.transport = transport;
  }
}

function cfgBase(cfg) {
  return String(cfg?.base || cfg?.baseUrl || '').trim();
}
function cfgKey(cfg) {
  return String(cfg?.key || cfg?.apiKey || '').trim();
}

// 与 image-gen 同认法：providerId 优先，其次 base 反查，
// 再按 host 兜底（手填 api.minimax.cn 任意路径也认）。
function resolveProvider(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const byId = providerById(cfg.providerId || cfg.presetId);
  if (byId) return byId;
  const base = cfgBase(cfg);
  const byBase = providerByBase(base.replace(/\/+$/, ''), cfg.protocol);
  if (byBase) return byBase;
  try {
    const host = new URL(base).hostname;
    if (host === 'api.minimax.cn') return providerById('minimax-cn');
    if (host === 'api.minimax.io') return providerById('minimax-intl');
  } catch { /* 非 URL 形态认不出 */ }
  return null;
}

// 云端朗读能力判定（门面路由单源）：只有 MiniMax 国内 +
// 有 key + 非私密才走云端；其余明说原因，门面回落 Kokoro。
export function cloudTtsCapability(cfg) {
  if (cfg?.privateMode) {
    return {
      supported: false, providerId: resolveProvider(cfg)?.id || '',
      reason: '私密模式开着：云端朗读要把文字发给 MiniMax，已拒绝，改用手机本地音色。',
    };
  }
  const provider = resolveProvider(cfg);
  if (!provider || provider.id !== 'minimax-cn') {
    return {
      supported: false, providerId: provider?.id || '',
      reason: '还没配 MiniMax 国内的 key：云端真人音色走 MiniMax，'
        + '在「我的 → 模型 API」保存一把 MiniMax 国内 key 后自动启用；现在先用手机本地音色。',
    };
  }
  if (!cfgKey(cfg)) {
    return {
      supported: false, providerId: provider.id,
      reason: 'MiniMax key 还没填：填上后朗读自动走云端真人音色；现在先用手机本地音色。',
    };
  }
  return {
    supported: true, providerId: provider.id, model: CLOUD_TTS_MODEL,
    reason: '朗读默认走 MiniMax 云端真人音色（按字走你的 MiniMax 额度），断网/额度不够时自动换手机本地音色。',
  };
}

// T2A 端点：目录 base 是聊天口径（.../anthropic），合成在同
// origin 的 /v1/t2a_v2。剥已知后缀再拼，防手填完整 endpoint
// 拼双层（与 imageGenUrl 同口径）。
export function cloudTtsUrl(base) {
  let raw = String(base || '').trim();
  try {
    const u = new URL(raw);
    u.username = ''; u.password = ''; u.search = ''; u.hash = '';
    raw = u.toString();
  } catch { /* 非 URL 交上层 validateEndpoint 拒绝 */ }
  const norm = raw.replace(/\/+$/, '')
    .replace(/\/t2a_v2$/, '')
    .replace(/\/chat\/completions$/, '')
    .replace(/\/v1\/messages$/, '')
    .replace(/\/anthropic$/, '')
    .replace(/\/v\d+$/, '')
    .replace(/\/+$/, '');
  if (!norm) return '';
  return `${norm}/v1/t2a_v2`;
}

function scrub(text, key) {
  let s = String(text ?? '');
  if (key && key.length >= 4) s = s.split(key).join('•••');
  return s.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer •••');
}

function classifyStatus(status, detail, key) {
  const opts = { status, detail: detail ? scrub(detail, key) : undefined };
  if (status === 401 || status === 403) {
    return new CloudTtsError('auth',
      `MiniMax key 被拒绝了（${status}）：检查有没有粘全、是不是国内站的 key`, opts);
  }
  if (status === 402) {
    return new CloudTtsError('balance',
      'MiniMax 余额/额度不足（402）：云端朗读先停，充值后自动恢复', opts);
  }
  if (status === 429) {
    return new CloudTtsError('rate-limit',
      'MiniMax 限流了（429）：云端朗读等一分钟再试', opts);
  }
  if (status === 404 || status === 405 || status === 501) {
    return new CloudTtsError('not-supported',
      `这家没有语音合成接口（${status}）：云端朗读只走 MiniMax 国内`, opts);
  }
  if (status >= 500) {
    return new CloudTtsError('server',
      `MiniMax 服务出错（${status}）：不是你的配置问题，稍后再试`, opts);
  }
  return new CloudTtsError('http',
    `MiniMax 拒绝了朗读请求（${status}）`, opts);
}

// base_resp 非零：HTTP 200 也可能业务失败（额度/参数等），
// 按 status_msg 关键词粗分，原文只进 detail 不上屏。
function classifyBaseResp(code, msg, key) {
  const detail = scrub(msg, key);
  const opts = { status: code, detail };
  const m = String(msg || '').toLowerCase();
  if (/balance|quota|insufficient|额度|余额/.test(m)) {
    return new CloudTtsError('balance',
      'MiniMax 额度不够了：云端朗读先停，额度恢复后自动回来', opts);
  }
  if (/rate|limit|too many|限流|频繁/.test(m)) {
    return new CloudTtsError('rate-limit',
      'MiniMax 限流了：云端朗读等一分钟再试', opts);
  }
  if (/auth|token|api.?key|unauthorized|鉴权/.test(m)) {
    return new CloudTtsError('auth',
      'MiniMax key 没通过鉴权：检查 key 有没有粘全、是不是国内站的', opts);
  }
  return new CloudTtsError('server',
    `MiniMax 没合成出来（业务码 ${code}）`, opts);
}

// hex -> base64（分块，防大字符串 spread 爆栈）。
export function hexToBase64(hex) {
  const s = String(hex || '').trim();
  if (!s || s.length % 2 || /[^0-9a-fA-F]/.test(s)) return '';
  const bytes = new Uint8Array(s.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  }
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// 合成一句：返回 {audioBase64, mime, model, voiceId,
// usageCharacters, transport}。零自动重试（重试=重复计费）。
export async function synthesizeCloudTts({
  cfg, text, presetId = '', emotion = '', prosody = null, fetchImpl,
  timeoutMs = CLOUD_TTS_TIMEOUT_MS, signal,
} = {}) {
  const sentence = String(text || '').trim();
  if (!sentence) {
    throw new CloudTtsError('bad-input', '没有要朗读的文字');
  }
  if (cfg?.privateMode) {
    throw new CloudTtsError('private',
      '私密模式开着：云端朗读要把文字发给 MiniMax，已拒绝');
  }
  const capability = cloudTtsCapability(cfg);
  if (!capability.supported) {
    throw new CloudTtsError(
      cfgKey(cfg) ? 'not-supported' : 'no-key', capability.reason);
  }
  const key = cfgKey(cfg);
  const voice = cloudVoiceForPersona(presetId);
  const url = cloudTtsUrl(cfgBase(cfg) || 'https://api.minimax.cn');
  const check = validateEndpoint(url);
  if (!check.ok || check.scheme !== 'https') {
    throw new CloudTtsError('insecure',
      `云端朗读地址不安全，已拒绝带 key 出站：${check.warnings.join('；') || '请使用 https'}`);
  }
  const cloudEmotion = cloudEmotionFor(emotion);
  const body = {
    model: CLOUD_TTS_MODEL,
    text: sentence,
    stream: false,
    voice_setting: {
      voice_id: voice.voiceId,
      speed: Math.min(2, Math.max(0.5, voice.speed * (prosody?.speedFactor || 1))),
      vol: 1,
      pitch: Math.min(12, Math.max(-12, Math.round(prosody?.pitchShift || 0))),
      ...(cloudEmotion ? { emotion: cloudEmotion } : {}),
    },
    audio_setting: {
      sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1,
    },
    output_format: 'hex',
    language_boost: 'Chinese',
  };
  const outbound = typeof fetchImpl === 'function'
    ? { fetchImpl, transport: 'injected' } : resolveOutboundFetch();
  const doFetch = outbound.fetchImpl;
  const transport = outbound.transport;

  const ctrl = new AbortController();
  let timedOut = false;
  const budget = Math.min(Math.max(timeoutMs, 1), 2147483647);
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, budget);
  // 不 unref：被 await 的超时/落盘定时器须 ref 住事件循环，
  // 否则 Node 下进程可在 promise pending 时退出（全量测试 cancelled 根因）。
  const onAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onAbort, { once: true });
  if (signal?.aborted) ctrl.abort();
  const abortPromise = new Promise((_, reject) => {
    const fail = () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    };
    if (ctrl.signal.aborted) { fail(); return; }
    ctrl.signal.addEventListener('abort', fail, { once: true });
  });
  abortPromise.catch(() => {});
  const raceAbort = (p) => Promise.race([p, abortPromise]);
  const classifyAbort = (e) => {
    if (timedOut) {
      return new CloudTtsError('timeout',
        `云端朗读 ${Math.round(budget / 1000)} 秒没合成出来（超时）`);
    }
    if (signal?.aborted || e?.name === 'AbortError') {
      return new CloudTtsError('aborted', '已取消云端朗读');
    }
    return null;
  };

  try {
    if (ctrl.signal.aborted) throw classifyAbort(new Error('aborted'));
    let res;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
        redirect: 'error', cache: 'no-store',
        credentials: 'omit', referrerPolicy: 'no-referrer',
      });
    } catch (e) {
      throw classifyAbort(e) || new CloudTtsError('network',
        '连不上 MiniMax 云端朗读：可能是断网或代理问题',
        { detail: scrub(e?.message || e, key) });
    }
    let payload = null;
    let rawText = '';
    try {
      const read = await readBodyCapped(res, RESPONSE_MAX_BYTES,
        { race: raceAbort });
      rawText = read.text;
      if (read.truncated) {
        throw new CloudTtsError('bad-shape', '云端朗读返回过大，已拒绝解析');
      }
      try { payload = JSON.parse(rawText); } catch { payload = null; }
    } catch (e) {
      if (e instanceof CloudTtsError) throw e;
      const abortErr = classifyAbort(e);
      if (abortErr) throw abortErr;
      if (!res.ok) throw classifyStatus(res.status, '', key);
      throw new CloudTtsError('bad-shape', 'MiniMax 返回了，但内容认不出音频结果');
    }
    if (!res.ok) {
      const detail = payload?.error?.message
        || payload?.base_resp?.status_msg
        || String(rawText).replace(/\s+/g, ' ').trim();
      throw classifyStatus(res.status, detail, key);
    }
    if (!payload) {
      throw new CloudTtsError('bad-shape', 'MiniMax 返回 200，但内容不是 JSON，认不出音频结果');
    }
    const baseResp = payload.base_resp || {};
    if (Number(baseResp.status_code || 0) !== 0) {
      throw classifyBaseResp(
        Number(baseResp.status_code), baseResp.status_msg || '', key);
    }
    const audioBase64 = hexToBase64(payload.data?.audio);
    if (!audioBase64) {
      throw new CloudTtsError('bad-shape',
        'MiniMax 返回了，但没有音频数据（data.audio 为空或不是 hex）');
    }
    return {
      audioBase64,
      mime: 'audio/mpeg',
      model: CLOUD_TTS_MODEL,
      voiceId: voice.voiceId,
      voiceName: voice.voiceName,
      usageCharacters: Number(payload.extra_info?.usage_characters) || sentence.length,
      transport,
    };
  } catch (e) {
    if (e instanceof CloudTtsError && e.transport === undefined) {
      e.transport = transport;
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
}
