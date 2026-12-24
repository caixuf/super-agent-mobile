// voice — 语音核心层（voice-spike 子任务 A，2026-12-22）
// 纯 JS 状态机 + 模型下载编排 + 音色映射 + 原生桥契约 + RMS
// 律动，不碰 DOM、不碰 android/、不碰 UI；原生推理（sherpa-onnx
// Zipformer ASR / Kokoro TTS / Silero VAD）在原生线，JS 只通过
// Capacitor 插件 Voice 与之对话（与 HttpStream 同风格：
// addListener('voiceEvent') 事件流 + 方法调用）。
//
// 诚实口径（与全仓一致）：
// - Web/无原生插件时明说不可用（voice/native-unavailable），
//   绝不假装能听能说；UI 据此隐藏/置灰语音入口并显示人话原因。
// - 模型未下载齐时明说缺哪个、还差多少 MB，不假成功、不静默
//   降级成「听不见」；下载走原生层断点续传，JS 只编排状态。
// - 模型清单体积/sha256 已按上游资产实测钉版（2026-12-23
//   模拟器全链），校验做文件齐全 + 下载包 sha256 对账。
//
// 错误码：本地 VOICE_ERR（'voice/*'），尚未登记进 errors.js
// 冻结契约表（改表须协调者批准）；登记前 SaError.code 仍可
// 分类，UI 按 code 分支不受影响。

import { customPersonaStore, VOICE_STYLE_PRESET } from './custom-persona.js';
import { SaError } from './errors.js';

export const VOICE_ERR = Object.freeze({
  NATIVE_UNAVAILABLE: 'voice/native-unavailable',
  MODELS_MISSING: 'voice/models-missing',
  METERED_NETWORK: 'voice/metered-network',
  DOWNLOAD_FAILED: 'voice/download-failed',
  VERIFY_FAILED: 'voice/verify-failed',
  BAD_TRANSITION: 'voice/bad-transition',
  MIC_DENIED: 'voice/mic-denied',
  ASR_FAILED: 'voice/asr-failed',
  TTS_FAILED: 'voice/tts-failed',
});

// ----------------------------------------------------------------
// ① 语音状态机
// ----------------------------------------------------------------

export const VOICE_STATES = Object.freeze(['idle', 'listening', 'thinking', 'speaking']);

// VAD 判停：说话后连续静音达到此时长即判一句说完（任务钉 450ms）。
export const VAD_SILENCE_MS = 450;
// 一直没开口的超时：进 listening 后这么久没检测到语音，回 idle
// 并明说原因，避免麦克风开着假装在听。
export const LISTEN_NO_SPEECH_TIMEOUT_MS = 8000;
// 单句最长聆听：防 VAD 一直误判有声把一句拖无限长。
export const LISTEN_MAX_MS = 60000;
// 打断（barge-in）：speaking 中检测到用户语音持续达到此时长才
// 打断，太短会被咳嗽/回声误触发；speaking 头部一小段时间内
// 忽略 VAD（TTS 起播回声最容易在这时被麦克风拾到）。
export const BARGE_IN_MIN_SPEECH_MS = 180;
export const BARGE_IN_ECHO_GUARD_MS = 350;

// avatar-stage 状态集是 idle|thinking|speaking|happy（无
// listening）。联动接口：语音态 -> 形象态；listening 映射 idle
// 并以 listening 标志单独暴露，UI 线据此加「耳朵竖起/声波」
// 类，不在本层发明形象状态。happy 是情绪叠加态，语音层不产生、
// 只透传调用方传入的 happy 标志（且 speaking/thinking 优先，
// 说话时不切开心图打断律动）。
export function deriveAvatarState(voiceState, { happy = false } = {}) {
  switch (voiceState) {
    case 'speaking': return 'speaking';
    case 'thinking': return 'thinking';
    case 'listening':
    case 'idle': return happy ? 'happy' : 'idle';
    default:
      throw new RangeError(
        `voice: deriveAvatarState 不认识的语音状态 ${JSON.stringify(voiceState)}`);
  }
}

export function deriveAvatarView(snapshot, opts = {}) {
  const state = deriveAvatarState(snapshot.state, opts);
  return {
    state,
    listening: snapshot.state === 'listening',
    // 说话律动强度 0..1（RMS 平滑后），UI 写 CSS 变量驱动缩放/光晕。
    level: snapshot.state === 'speaking' ? snapshot.level : 0,
    // 聆听时用户音量 0..1，UI 可画声波条；非聆听恒 0 不残留。
    inputLevel: snapshot.state === 'listening' ? snapshot.inputLevel : 0,
  };
}

// createVoiceSession：单轮/连续对话状态机。
// 依赖注入（便于单测与原生线接线）：
//   bridge   原生桥（可为 null = Web 环境，startListening 明说不可用）
//   now      时钟，默认 Date.now
//   schedule(fn, ms) -> cancelFn，默认 setTimeout 包装
//   onEvent  事件回调 {type, ...}：state/partial/utterance-end/
//            barge-in/no-speech/timeout/error/speaking-end
//   continuous  speaking 结束后自动回 listening（免手连续对话）
export function createVoiceSession({
  bridge = null,
  now = () => Date.now(),
  schedule = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
  onEvent = () => {},
  vadSilenceMs = VAD_SILENCE_MS,
  noSpeechTimeoutMs = LISTEN_NO_SPEECH_TIMEOUT_MS,
  listenMaxMs = LISTEN_MAX_MS,
  bargeInMinSpeechMs = BARGE_IN_MIN_SPEECH_MS,
  bargeInEchoGuardMs = BARGE_IN_ECHO_GUARD_MS,
  continuous = false,
} = {}) {
  let state = 'idle';
  let level = 0; // TTS 输出律动 0..1
  let inputLevel = 0; // 麦克风输入 0..1
  let partialText = '';
  let heardSpeech = false; // 本句是否已检测到语音
  let silenceSince = null; // 当前静音段起点（ms）
  let listenStartedAt = 0;
  let speakingStartedAt = 0;
  let bargeSpeechSince = null; // speaking 中用户语音段起点
  let cancelTimers = [];
  const subs = new Set();

  const snapshot = () => ({
    state, level, inputLevel, partialText, heardSpeech, continuous,
  });
  function emit(ev) {
    try { onEvent(ev); } catch (e) { console.error('[voice] onEvent failed', e); }
  }
  function notify() {
    const snap = snapshot();
    for (const fn of [...subs]) {
      try { fn(snap); } catch (e) { console.error('[voice] subscriber failed', e); }
    }
  }
  function clearTimers() {
    for (const cancel of cancelTimers) { try { cancel(); } catch { /* 已触发 */ } }
    cancelTimers = [];
  }
  function later(ms, fn) { cancelTimers.push(schedule(fn, ms)); }

  function setState(next, reason = '') {
    const prev = state;
    state = next;
    if (next !== 'speaking') level = 0;
    if (next !== 'listening') inputLevel = 0;
    emit({ type: 'state', state: next, prev, reason });
    notify();
  }
  function badTransition(action) {
    return new SaError(VOICE_ERR.BAD_TRANSITION,
      `现在是「${state}」状态，不能${action}`);
  }

  function armListenTimers() {
    clearTimers();
    // 无语音超时：只在本句还没开口时生效，开口后由判停/上限管。
    later(noSpeechTimeoutMs, () => {
      if (state !== 'listening' || heardSpeech) return;
      clearTimers();
      setState('idle', 'no-speech');
      emit({ type: 'no-speech' });
    });
    later(listenMaxMs, () => {
      if (state !== 'listening') return;
      endUtterance('max-duration');
    });
  }

  function endUtterance(reason) {
    clearTimers();
    const text = partialText;
    partialText = '';
    silenceSince = null;
    setState('thinking', reason);
    emit({ type: 'utterance-end', reason, partialText: text });
  }

  const api = {
    getSnapshot: snapshot,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    get state() { return state; },

    // idle -> listening。桥不在场/模型未齐由调用方先查
    // readiness；这里再守一道桥存在性，Web 环境明说不可用。
    startListening() {
      if (state !== 'idle') throw badTransition('开始聆听');
      if (!bridge) {
        throw new SaError(VOICE_ERR.NATIVE_UNAVAILABLE,
          '这个环境没有语音原生能力（网页版听不了也说不了），请在 App 里用语音');
      }
      heardSpeech = false;
      partialText = '';
      silenceSince = null;
      bargeSpeechSince = null;
      listenStartedAt = now();
      setState('listening', 'user');
      armListenTimers();
      return snapshot();
    },

    // VAD 帧输入（原生 Silero VAD 事件转发）：speech 布尔 +
    // 可选 rms。listening 中驱动判停；speaking 中驱动打断；
    // 其它状态忽略（迟到帧不该搅乱状态机），返回是否被消费。
    feedVad({ speech, rms = null, at = now() } = {}) {
      if (typeof speech !== 'boolean') {
        throw new TypeError('voice.feedVad 需要 { speech: boolean }');
      }
      if (rms != null) {
        const lv = levelFromRms(rms);
        if (state === 'listening') inputLevel = lv;
      }
      if (state === 'listening') {
        if (speech) {
          heardSpeech = true;
          silenceSince = null;
          notify();
          return true;
        }
        if (!heardSpeech) return true; // 还没开口，静音不判停（无语音超时管）
        if (silenceSince == null) {
          silenceSince = at;
          // 判停定时器：静音持续满 vadSilenceMs 且中途没再开口
          // 才收句；feedVad 的时间戳路径与定时器路径共用同一
          // silenceSince，开口即清零使定时器失效。
          const since = silenceSince;
          later(vadSilenceMs, () => {
            if (state === 'listening' && silenceSince === since) {
              endUtterance('vad-silence');
            }
          });
          return true;
        }
        if (at - silenceSince >= vadSilenceMs) endUtterance('vad-silence');
        return true;
      }
      if (state === 'speaking') {
        if (!speech) { bargeSpeechSince = null; return true; }
        if (at - speakingStartedAt < bargeInEchoGuardMs) return true; // 起播回声窗
        if (bargeSpeechSince == null) bargeSpeechSince = at;
        if (at - bargeSpeechSince >= bargeInMinSpeechMs) api.bargeIn();
        return true;
      }
      return false;
    },

    // ASR 中间结果（listening 中）：只更新展示文本，不判停——
    // 判停归 VAD，文本稳定与否不冒充说完。
    feedPartial(text) {
      if (state !== 'listening') return false;
      partialText = String(text ?? '');
      if (partialText) heardSpeech = true;
      emit({ type: 'partial', text: partialText });
      notify();
      return true;
    },

    // ASR 最终结果先于 VAD 判停到达（原生端点检测）：直接收句。
    feedFinal(text) {
      if (state !== 'listening') return false;
      partialText = String(text ?? '');
      endUtterance('asr-final');
      return true;
    },

    // thinking -> speaking（TTS 首帧音频就绪时调用）。
    beginSpeaking() {
      if (state !== 'thinking' && state !== 'idle') throw badTransition('开始说话');
      clearTimers();
      speakingStartedAt = now();
      bargeSpeechSince = null;
      setState('speaking', 'tts-start');
      return snapshot();
    },

    // TTS 播完：continuous 回 listening 继续听，否则回 idle。
    speakingDone() {
      if (state !== 'speaking') return false;
      emit({ type: 'speaking-end' });
      if (continuous) {
        heardSpeech = false;
        partialText = '';
        silenceSince = null;
        listenStartedAt = now();
        setState('listening', 'continuous');
        armListenTimers();
      } else {
        setState('idle', 'tts-done');
      }
      return true;
    },

    // 打断：speaking -> listening，通知原生停播。用户手动点
    // 「打断」与 VAD barge-in 共用此入口。
    bargeIn() {
      if (state !== 'speaking') return false;
      try { bridge?.stopSpeaking?.(); } catch { /* 原生已停 */ }
      heardSpeech = true; // 打断即已开口，不再走无语音超时
      partialText = '';
      silenceSince = null;
      bargeSpeechSince = null;
      listenStartedAt = now();
      setState('listening', 'barge-in');
      emit({ type: 'barge-in' });
      armListenTimers();
      return true;
    },

    // TTS 输出电平（原生播放回调 RMS）：驱动说话律动。
    feedOutputRms(rms) {
      if (state !== 'speaking') return false;
      level = smoother.push(rms);
      notify();
      return true;
    },

    // 任意状态取消回 idle（用户关语音/页面切走）。停播停听
    // 都通知原生，失败不拦 JS 侧收尾。
    cancel(reason = 'user') {
      clearTimers();
      if (state === 'speaking') { try { bridge?.stopSpeaking?.(); } catch { /* 已停 */ } }
      if (state === 'listening') { try { bridge?.stopListening?.(); } catch { /* 已停 */ } }
      partialText = '';
      silenceSince = null;
      bargeSpeechSince = null;
      if (state !== 'idle') setState('idle', reason);
      return snapshot();
    },

    // 原生错误转发：收回 idle 并明说，不停在假状态里。
    fail(err) {
      clearTimers();
      const e = err instanceof SaError ? err
        : new SaError(VOICE_ERR.ASR_FAILED, String(err?.message || err || '语音出错了'));
      if (state !== 'idle') setState('idle', 'error');
      emit({ type: 'error', error: e });
      return e;
    },
  };

  const smoother = createLevelSmoother();
  return api;
}

// ----------------------------------------------------------------
// ⑤ RMS 能量 -> 说话律动
// ----------------------------------------------------------------

// Float32/普通数组采样 -> RMS（0..1 量级，非法输入回 0 不抛，
// 电平是展示量不是业务量，坏帧不该炸状态机）。
export function rmsOf(samples) {
  if (!samples || typeof samples.length !== 'number' || samples.length === 0) return 0;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Number(samples[i]);
    if (Number.isFinite(v)) { sum += v * v; n += 1; }
  }
  return n ? Math.sqrt(sum / n) : 0;
}

// RMS -> 0..1 律动强度：dB 域映射，floor 以下视为静音，ceil
// 以上封顶。人声 RMS 常见 -40..-12 dBFS，默认窗 [-45,-12]。
export function levelFromRms(rms, { floorDb = -45, ceilDb = -12 } = {}) {
  const v = Number(rms);
  if (!Number.isFinite(v) || v <= 0) return 0;
  const db = 20 * Math.log10(v);
  const t = (db - floorDb) / (ceilDb - floorDb);
  return Math.min(1, Math.max(0, t));
}

// 平滑器：attack 快（跟上音节起音）、release 慢（不抖），
// 输出 level 及可直接写 CSS 的 scale/glow 建议值（UI 线可
// 不用，只取 level 自己映射）。
export function createLevelSmoother({ attack = 0.55, release = 0.18 } = {}) {
  let level = 0;
  return {
    push(rms) {
      const target = levelFromRms(rms);
      const k = target > level ? attack : release;
      level += (target - level) * k;
      if (level < 0.001) level = 0;
      return level;
    },
    decay() { // 无新帧时逐帧衰减（UI rAF 或定时器调用）
      level *= (1 - release);
      if (level < 0.001) level = 0;
      return level;
    },
    reset() { level = 0; },
    get level() { return level; },
    // 律动参数投影：缩放 1..1.045、光晕强度 0..1。
    motion() {
      return { level, scale: 1 + level * 0.045, glow: level };
    },
  };
}

// ----------------------------------------------------------------
// ③ 八形象音色映射（Kokoro v1.1-zh sherpa 版，2026-12-23 升级）
// ----------------------------------------------------------------
// 旧 v1.0 只有 4 个中文女声、八形象被迫复用 + playbackRate
// 变调拉区分度，变调同时变速、听感发假（用户真机评「low」）。
// v1.1-zh（kokoro-int8-multi-lang-v1_1）103 说话人、中文女声
// zf_* 55 个（sid 3..57，sherpa 官方映射表核实），八形象各
// 配独立音色，pitch 恒 1.0 不再变调，只靠音色本体 + 轻微
// speed 区分。选声依据：zf_001 自然清晰（社区多处推荐为
// 默认女声）、zf_094 自然温柔、zf_073 柔和、zf_002 旁白
// 清晰；其余按本机 sherpa-onnx 同模型合成实测基频（F0）
// 分档选（御姐/恶魔取低 F0、软萌/甜心取高 F0），样本与
// 数据见 report/kokoro11-20261223/。真机试听后可回调本表，
// 只改 sid/voice 一处。

export const KOKORO_ZH_FEMALE_VOICES = Object.freeze([
  Object.freeze({ voice: 'zf_001', sid: 3, note: '自然清晰，社区默认推荐女声' }),
  Object.freeze({ voice: 'zf_002', sid: 4, note: '旁白清晰' }),
  Object.freeze({ voice: 'zf_008', sid: 10, note: '低基频' }),
  Object.freeze({ voice: 'zf_028', sid: 20, note: '高基频甜亮' }),
  Object.freeze({ voice: 'zf_047', sid: 30, note: '中低基频冷静' }),
  Object.freeze({ voice: 'zf_073', sid: 40, note: '柔和高基频' }),
  Object.freeze({ voice: 'zf_094', sid: 56, note: '自然温柔，社区推荐' }),
  Object.freeze({ voice: 'zf_099', sid: 57, note: '最低基频档' }),
]);

// presetId 与 avatar.js ASSISTANT_PRESETS 同源（xiaotao/lanjie/
// tu-er/xiao-emo/qingchun/tangtang/shuangxu/nuanjie），改形象 id 须同步。
// pitch 恒 1.0：独立音色已拉开区分度，不再 playbackRate 变调
// （变调=变速+共振峰漂移，是旧版发假的主因之一）。
export const PERSONA_VOICES = Object.freeze({
  xiaotao: Object.freeze({ // 小桃 甜妹
    name: '小桃', voice: 'zf_001', sid: 3, speed: 1.02, pitch: 1.0,
    note: '自然清晰默认女声，灵动小秘书',
  }),
  lanjie: Object.freeze({ // 澜姐 御姐
    name: '澜姐', voice: 'zf_099', sid: 57, speed: 0.95, pitch: 1.0,
    note: '低基频 + 慢半拍，从容有气场',
  }),
  'tu-er': Object.freeze({ // 绒绒 兔耳软萌
    name: '绒绒', voice: 'zf_073', sid: 40, speed: 1.08, pitch: 1.0,
    note: '柔和高基频 + 略快，蹦蹦跳跳',
  }),
  'xiao-emo': Object.freeze({ // 夜魅 小恶魔
    name: '夜魅', voice: 'zf_008', sid: 10, speed: 0.92, pitch: 1.0,
    note: '低基频更慢，魅惑拖尾',
  }),
  qingchun: Object.freeze({ // 晴晴 清纯日常
    name: '晴晴', voice: 'zf_002', sid: 4, speed: 0.98, pitch: 1.0,
    note: '旁白清晰原速，邻家自然',
  }),
  tangtang: Object.freeze({ // 糖糖 粉裙甜心
    name: '糖糖', voice: 'zf_028', sid: 20, speed: 1.06, pitch: 1.0,
    note: '高基频甜亮 + 略快，爱展示讨夸',
  }),
  shuangxu: Object.freeze({ // 霜序 冷艳科技
    name: '霜序', voice: 'zf_047', sid: 30, speed: 1.0, pitch: 1.0,
    note: '中低基频原速，冷静精准',
  }),
  nuanjie: Object.freeze({ // 暖姐 治愈
    name: '暖姐', voice: 'zf_094', sid: 56, speed: 0.96, pitch: 1.0,
    note: '自然温柔微慢，温柔耐心',
  }),
});

export const DEFAULT_PERSONA_VOICE_ID = 'xiaotao';

// 未知形象（custom/generated 跟随预设，理论上不会传未知 id）
// 回落小桃并明说 fallback，不静默装作配了专属音色。
export function voiceForPersona(presetId) {
  // 自定义形象按 voice_style 映射现有音色目录
  if (typeof presetId === 'string' && presetId.startsWith('custom_')) {
    try {
      const c = customPersonaStore.get(presetId);
      const mapped = c ? VOICE_STYLE_PRESET[c.voiceStyle] : null;
      if (mapped && PERSONA_VOICES[mapped]) return { presetId, ...PERSONA_VOICES[mapped], name: c.name, fallback: false };
    } catch { /* 注册表读不到回落默认 */ }
  }
  const hit = PERSONA_VOICES[presetId];
  if (hit) return { presetId, ...hit, fallback: false };
  return {
    presetId: DEFAULT_PERSONA_VOICE_ID,
    ...PERSONA_VOICES[DEFAULT_PERSONA_VOICE_ID],
    fallback: true,
  };
}

// ----------------------------------------------------------------
// ② 模型按需下载清单与管理器
// ----------------------------------------------------------------
// 体积/sha256 为 2026-12-23 模拟器全链实测钉版（上游资产页
// 字节数 + 本地下载实算 sha256，下载包口径；原生 sidecar 同
// 口径对账）。此前 ASR 文件名漏了日期后缀、上游无此资产，
// 下载必 404；approxBytes 也低估近 100MB（UI 报 169MB、实
// 际约 254MB），一并按实测修正。下载进度以原生回报的
// totalBytes 为准，approxBytes 只用于下载前人话提示。
//
// 下载源顺序：国内直连 GitHub release 实测约 10KB/s 且会
// SocketTimeout（家里模拟器实测），镜像 gh-proxy.com 实测
// 约 550KB/s 且支持 Range 续传，故镜像优先、GitHub 兜底；
// 完整性靠钉版 sha256 对账，镜像给错文件校验必失败并换
// 下一源，不靠信任镜像。urls[0] 与 url 同值（兼容旧读法）。

const MB = 1024 * 1024;
const GH_MIRROR = 'https://gh-proxy.com/';
const withMirror = (url) => Object.freeze([GH_MIRROR + url, url]);

export const VOICE_MODELS = Object.freeze([
  Object.freeze({
    id: 'vad-silero',
    kind: 'vad',
    label: '语音活动检测（Silero VAD）',
    approxBytes: 643854,
    archive: 'silero_vad.onnx',
    files: Object.freeze(['silero_vad.onnx']),
    url: GH_MIRROR + 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
    urls: withMirror('https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'),
    sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
    requiredFor: Object.freeze(['listening', 'barge-in']),
  }),
  Object.freeze({
    id: 'asr-zipformer-zh-int8',
    kind: 'asr',
    label: '语音识别（Zipformer 中文 int8）',
    approxBytes: 132634597,
    archive: 'sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2',
    files: Object.freeze([
      'encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx', 'tokens.txt',
    ]),
    url: GH_MIRROR + 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2',
    urls: withMirror('https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2'),
    sha256: '5a2832047ea1f97dd0dc595b816c230c4bafad65cfc0341fa57517cadc50afd0',
    requiredFor: Object.freeze(['listening']),
  }),
  Object.freeze({
    id: 'tts-kokoro-int8-multi-lang-v1_1',
    kind: 'tts',
    label: '语音合成（Kokoro v1.1-zh int8 真人音色）',
    approxBytes: 147052523,
    archive: 'kokoro-int8-multi-lang-v1_1.tar.bz2',
    files: Object.freeze([
      'model.int8.onnx', 'voices.bin', 'tokens.txt',
      'lexicon-zh.txt', 'lexicon-us-en.txt', 'lexicon-gb-en.txt',
      'phone-zh.fst', 'date-zh.fst', 'number-zh.fst', 'espeak-ng-data',
    ]),
    url: GH_MIRROR + 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2',
    urls: withMirror('https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2'),
    sha256: '259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c',
    requiredFor: Object.freeze(['speaking']),
  }),
]);

export const voiceModelById = (id) => VOICE_MODELS.find(m => m.id === id) || null;

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * MB) return `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB`;
  return `${(n / (1024 * MB)).toFixed(2)} GB`;
}

export const totalApproxBytes = (models = VOICE_MODELS) =>
  models.reduce((s, m) => s + m.approxBytes, 0);

// 计量网络（蜂窝）且待下体积超过阈值时应先提示用户确认；
// Wi-Fi/未知网络不拦（未知不冒充 Wi-Fi，只是不拦，文案另说）。
export const METERED_WARN_BYTES = 20 * MB;
export function shouldWarnMetered(networkType, pendingBytes) {
  return networkType === 'cellular' && pendingBytes > METERED_WARN_BYTES;
}

// 就绪判定（纯函数）：statusMap: { [modelId]: 'ready'|其它 }。
// 缺模型时给人话降级文案：能听不能说/能说不能听分开说清，
// 不笼统报「语音不可用」。
export function voiceReadiness(statusMap = {}) {
  const missing = VOICE_MODELS.filter(m => statusMap[m.id] !== 'ready');
  const missingKinds = new Set(missing.map(m => m.kind));
  const canListen = !missingKinds.has('asr') && !missingKinds.has('vad');
  const canSpeak = !missingKinds.has('tts');
  let message = '';
  if (!missing.length) message = '语音模型已就绪';
  else if (!canListen && !canSpeak) {
    message = `语音模型还没下载（约 ${formatBytes(totalApproxBytes(missing))}），`
      + '下载后才能用语音聊天；现在可以先打字';
  } else if (!canListen) {
    message = '识别模型还没下载，现在听不了你说话，但可以朗读回复；'
      + `补下载约 ${formatBytes(totalApproxBytes(missing))} 后就能语音输入`;
  } else {
    message = '合成模型还没下载，现在能听你说话，但回复只能看文字；'
      + `补下载约 ${formatBytes(totalApproxBytes(missing))} 后就能出声`;
  }
  return {
    ready: missing.length === 0,
    canListen, canSpeak,
    missing: missing.map(m => m.id),
    missingBytes: totalApproxBytes(missing),
    message,
  };
}

// 真机形状钉子（2026-12-22 真机「语音界面没装配成功」根因）：
// Capacitor 原生注入的 Plugins.Voice.addListener 同步返回普通
// 对象 {remove}，不是 Promise（JSExport 生成的 t.addListener 转
// Capacitor.addListener，native-bridge 直接回 {remove}）；只有
// @capacitor/core registerPlugin 代理才回 Promise。本仓不打包
// core、直用 Plugins.*，对 addListener 结果直接 .then/.catch
// 会在真机同步抛 TypeError，把整个语音装配打挂（假桥写成 async
// 的单测掩盖了这点）。所有 voiceEvent 订阅统一经此归一：
// 同步返回 / Promise / 同步抛错都不外抛，失败明说日志回 null，
// 调用方据此降级，不假装已订阅。
export function subscribeVoiceEvents(bridge, fn) {
  try {
    return Promise.resolve(bridge.addListener('voiceEvent', fn))
      .catch(e => { console.error('[voice] 事件订阅失败', e); return null; });
  } catch (e) {
    console.error('[voice] 事件订阅失败', e);
    return Promise.resolve(null);
  }
}

// createModelManager：下载编排。原生桥负责真下载（HTTP Range
// 断点续传、落盘、解包、校验），JS 负责状态机与人话：
//   bridge.modelStatus() -> { [id]: {state, downloadedBytes, totalBytes} }
//   bridge.downloadModel({id, url, archive, resume:true,
//                         sha256, expectedBytes})
//        事件 voiceEvent {kind:'download-progress', id, downloadedBytes, totalBytes}
//        完成 resolve {id, bytes}；失败 reject（已下部分保留供续传）
//   bridge.cancelDownload({id})
//   bridge.verifyModel({id, files, sha256}) -> {ok, detail}
// 无桥（Web）时 ensure() 明说不可用，不假装在下载。
export function createModelManager({
  bridge = null,
  onEvent = () => {},
} = {}) {
  // id -> {state: missing|downloading|verifying|ready|failed|paused,
  //         downloadedBytes, totalBytes, error}
  const entries = new Map(VOICE_MODELS.map(m => [m.id, {
    state: 'missing', downloadedBytes: 0, totalBytes: m.approxBytes, error: '',
  }]));
  const subs = new Set();
  let listenerHandle = null;
  let ensuring = null; // 并发 ensure 合并为同一次

  const snapshot = () => Object.fromEntries(
    [...entries].map(([id, e]) => [id, { ...e }]));
  function notify() {
    const snap = snapshot();
    for (const fn of [...subs]) {
      try { fn(snap); } catch (e) { console.error('[voice] model subscriber failed', e); }
    }
  }
  function emit(ev) {
    try { onEvent(ev); } catch (e) { console.error('[voice] model onEvent failed', e); }
  }
  function patch(id, p) {
    const e = entries.get(id);
    if (!e) return;
    Object.assign(e, p);
    notify();
  }

  async function attachProgressListener() {
    if (!bridge?.addListener || listenerHandle) return;
    listenerHandle = await subscribeVoiceEvents(bridge, (ev) => {
      if (!ev || ev.kind !== 'download-progress' || !entries.has(ev.id)) return;
      const e = entries.get(ev.id);
      patch(ev.id, {
        state: 'downloading',
        // 续传/乱序事件不许进度倒退
        downloadedBytes: Math.max(e.downloadedBytes, Number(ev.downloadedBytes) || 0),
        totalBytes: Number(ev.totalBytes) || e.totalBytes,
      });
      emit({ type: 'download-progress', id: ev.id, ...entries.get(ev.id) });
    });
  }

  const api = {
    getSnapshot: snapshot,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    readiness() {
      const map = {};
      for (const [id, e] of entries) map[id] = e.state;
      return voiceReadiness(map);
    },

    // 与原生对账：已下载/半成品状态以原生落盘为准，JS 内存
    // 态只是投影（App 重启后靠这个恢复进度，续传才成立）。
    async refresh() {
      if (!bridge) return api.readiness();
      const status = await bridge.modelStatus();
      for (const m of VOICE_MODELS) {
        const s = status?.[m.id];
        if (!s) continue;
        patch(m.id, {
          state: ['ready', 'paused', 'missing', 'failed'].includes(s.state)
            ? s.state : 'missing',
          downloadedBytes: Number(s.downloadedBytes) || 0,
          totalBytes: Number(s.totalBytes) || m.approxBytes,
          error: '',
        });
      }
      return api.readiness();
    },

    // 确保模型齐全。networkType: 'wifi'|'cellular'|'unknown'；
    // 蜂窝且体积大且未 allowMetered 时不下载、返回需确认
    // （ok:false, reason:'metered'），UI 弹人话确认后再带
    // allowMetered:true 重调。下载顺序 VAD->ASR->TTS（先小
    // 后大，先能听后能说，中断也有部分能力且明说）。
    ensure({ networkType = 'unknown', allowMetered = false } = {}) {
      if (ensuring) return ensuring;
      ensuring = (async () => {
        if (!bridge) {
          throw new SaError(VOICE_ERR.NATIVE_UNAVAILABLE,
            '这个环境没有语音原生能力，模型下载只能在 App 里进行');
        }
        await api.refresh();
        const pending = VOICE_MODELS.filter(m => entries.get(m.id).state !== 'ready');
        if (!pending.length) return { ok: true, readiness: api.readiness() };
        const pendingBytes = pending.reduce((s, m) => {
          const e = entries.get(m.id);
          return s + Math.max(0, (e.totalBytes || m.approxBytes) - e.downloadedBytes);
        }, 0);
        if (!allowMetered && shouldWarnMetered(networkType, pendingBytes)) {
          return {
            ok: false,
            reason: 'metered',
            pendingBytes,
            message: `语音模型还差约 ${formatBytes(pendingBytes)} 没下载，`
              + '现在是移动网络，建议连 Wi-Fi 再下；确定要用流量下载吗？',
            readiness: api.readiness(),
          };
        }
        await attachProgressListener();
        for (const m of pending) {
          const e = entries.get(m.id);
          patch(m.id, { state: 'downloading', error: '' });
          emit({ type: 'download-start', id: m.id, resumeFrom: e.downloadedBytes });
          // 逐源尝试（镜像优先、GitHub 兜底）：源失败或校验
          // 不过换下一源，半成品 .part 保留、Range 续传接着
          // 传（各源同文件同字节，sha256 钉版对账兜底）。
          const sources = m.urls?.length ? m.urls : [m.url];
          let lastErr = null;
          let doneOk = false;
          for (const url of sources) {
            try {
              // resume:true 恒传：原生据已落盘字节 Range 续传，
              // 无半成品时等价全新下载，JS 不猜原生盘面。
              // eslint-disable-next-line no-await-in-loop
              const done = await bridge.downloadModel({
                id: m.id, url, archive: m.archive, resume: true,
                // 钉版 sha/字节数一并给原生：.part 已下满时
                // 原生本地校验定夺，不再带 Range 续传吃 416
                // 卡死 100%（2026-12-24 真机 Kokoro 实锤）。
                sha256: m.sha256, expectedBytes: m.approxBytes,
              });
              patch(m.id, {
                state: 'verifying',
                downloadedBytes: Number(done?.bytes) || entries.get(m.id).downloadedBytes,
              });
              // eslint-disable-next-line no-await-in-loop
              const verdict = await bridge.verifyModel({
                id: m.id, files: [...m.files], sha256: m.sha256,
              });
              if (!verdict?.ok) {
                throw new SaError(VOICE_ERR.VERIFY_FAILED,
                  `「${m.label}」下载完校验没过（${verdict?.detail || '文件不完整'}）`);
              }
              doneOk = true;
              break;
            } catch (err) {
              lastErr = err;
              patch(m.id, { state: 'downloading', error: '' });
              emit({ type: 'download-source-failed', id: m.id, url, error: err });
            }
          }
          if (doneOk) {
            patch(m.id, { state: 'ready', error: '' });
            emit({ type: 'download-done', id: m.id });
            continue;
          }
          const err = lastErr;
          const e2 = err instanceof SaError ? err
            : new SaError(VOICE_ERR.DOWNLOAD_FAILED,
              `「${m.label}」没下载完（${err?.message || err}）`,
              { retryable: true, cause: err });
          // 续传说明只说一遍：原生文案已带「保留着可续传」
          // 时不再叠一层（实测错误页出现过两遍同一句话）。
          if (!/保留|接着传|续传/.test(e2.message)) {
            e2.message += '，已下载的部分保留着，连上网后重新下载会接着传';
          }
          patch(m.id, { state: 'failed', error: e2.message });
          emit({ type: 'download-failed', id: m.id, error: e2 });
          // 一个失败即停：后面的大模型在同等网络下大概率也
          // 失败，先把人话原因交回 UI，不连环报错刷屏。
          return { ok: false, reason: 'failed', error: e2, readiness: api.readiness() };
        }
        return { ok: true, readiness: api.readiness() };
      })().finally(() => { ensuring = null; });
      return ensuring;
    },

    async cancel(id) {
      if (!bridge || !entries.has(id)) return false;
      try { await bridge.cancelDownload({ id }); } catch { /* 原生已停 */ }
      if (entries.get(id).state === 'downloading') {
        patch(id, { state: 'paused' }); // 半成品保留，可续传
      }
      return true;
    },

    dispose() {
      try { listenerHandle?.remove?.(); } catch { /* 已移除 */ }
      listenerHandle = null;
      subs.clear();
    },
  };
  return api;
}

// ----------------------------------------------------------------
// ④ 原生桥接口契约（与 HttpStream 同风格）
// ----------------------------------------------------------------
// 插件名 Voice，Capacitor.Plugins.Voice。方法（均返回 Promise）：
//   prepare({asrDir, ttsDir, vadPath})   加载模型（下载就绪后）
//   startListening({vadSilenceMs})       开麦 + VAD + ASR 流式
//   stopListening()
//   speak({text, voice, sid, speed, pitch})  合成并播放一句
//   stopSpeaking()                       立即停播（打断用）
//   modelStatus() / downloadModel({id,url,archive,resume})
//   cancelDownload({id}) / verifyModel({id,files,sha256})
//   addListener('voiceEvent', fn) -> {remove()}（真机同步返回普通
//   对象、非 Promise，订阅一律走 subscribeVoiceEvents 归一）
// 事件 voiceEvent（带 kind 字段，与 httpEvent 同构）：
//   {kind:'vad', speech, rms}            VAD 帧
//   {kind:'partial', text}               ASR 中间结果
//   {kind:'final', text}                 ASR 最终结果
//   {kind:'level', rms}                  TTS 播放电平（律动）
//   {kind:'tts-end'}                     一句播完
//   {kind:'download-progress', id, downloadedBytes, totalBytes}
//   {kind:'error', code, message}        code 对齐 VOICE_ERR
// 原生线实现时以本契约为准；JS 侧只认方法齐全性，不猜版本。

export const VOICE_BRIDGE_METHODS = Object.freeze([
  'prepare', 'startListening', 'stopListening', 'speak', 'stopSpeaking',
  'modelStatus', 'downloadModel', 'cancelDownload', 'verifyModel',
  'addListener',
]);

export function validateVoicePlugin(plugin) {
  if (!plugin) return { ok: false, missing: [...VOICE_BRIDGE_METHODS] };
  const missing = VOICE_BRIDGE_METHODS.filter(m => typeof plugin[m] !== 'function');
  return { ok: missing.length === 0, missing };
}

// 运行时探测（仿 nativeFetchOrNull）：真机/模拟器 Capacitor
// 桥在场且 Voice 插件方法齐全才返回桥；浏览器/单测返回
// null，调用方走人话降级，不冒充桥面。
export function voiceBridgeOrNull(env = globalThis) {
  try {
    const cap = env.Capacitor;
    const plugin = cap?.Plugins?.Voice;
    if (!validateVoicePlugin(plugin).ok) return null;
    const native = typeof cap.isNativePlatform === 'function'
      ? !!cap.isNativePlatform() : true;
    if (!native) return null;
    return plugin;
  } catch {
    return null;
  }
}

// 通道人话标签（仿 transportLabel 单源口径）。
export function voiceTransportLabel(bridge) {
  return bridge ? '原生语音（端侧识别与合成）' : '无语音通道（网页版不支持）';
}

// 把原生 voiceEvent 接到状态机：单点分发，UI/装配层只调
// 这一个函数，不各写一份事件映射漂移。返回解绑函数。
export function wireVoiceEvents(bridge, session, { onFinal = () => {} } = {}) {
  if (!bridge?.addListener) {
    throw new SaError(VOICE_ERR.NATIVE_UNAVAILABLE,
      '这个环境没有语音原生能力，无法接语音事件');
  }
  let handle = null;
  let disposed = false;
  const ready = subscribeVoiceEvents(bridge, (ev) => {
    if (!ev || disposed) return;
    switch (ev.kind) {
      case 'vad':
        session.feedVad({ speech: !!ev.speech, rms: ev.rms });
        break;
      case 'partial':
        session.feedPartial(ev.text);
        break;
      case 'final': {
        const text = String(ev.text ?? '');
        if (session.feedFinal(text)) onFinal(text);
        break;
      }
      case 'level':
        session.feedOutputRms(ev.rms);
        break;
      case 'tts-end':
        session.speakingDone();
        break;
      case 'error':
        session.fail(new SaError(
          Object.values(VOICE_ERR).includes(ev.code) ? ev.code : VOICE_ERR.ASR_FAILED,
          String(ev.message || '语音出错了')));
        break;
      default:
        break; // download-progress 等归模型管理器，互不干扰
    }
  }).then((h) => { handle = h; if (disposed) h?.remove?.(); });
  return {
    ready,
    dispose() {
      disposed = true;
      try { handle?.remove?.(); } catch { /* 已移除 */ }
    },
  };
}
