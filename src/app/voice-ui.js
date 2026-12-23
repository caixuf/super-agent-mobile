// 语音 spike 子任务 C：聊天页「按住说话」UI（听 / 想 / 说三态）。
//
// 语音核心接口（集成收口已接线：assembly 真桥在场时把
// voice-facade 门面挂 window.__saVoice，本文件只依赖这一面）：
//   const core = window.__saVoice || window.SaVoice;
//   core.getModelState() -> { status:'ready'|'missing'|'downloading'|'error',
//                             sizeBytes, downloadedBytes, progress }（可 Promise）
//   core.downloadModel({ onProgress }) -> Promise；core.cancelDownload()
//   core.startListening({ onPartial(text), onLevel(0..1) })
//   core.stopListening() -> Promise<{ text } | string>；core.cancelListening()
//   core.speak(text, { onLevel(0..1), onEnd() })；core.stopSpeaking()
// 常见别名（modelState/download/start/stop/cancel/tts/interrupt 等）在适配层兜底。
// 也兼容 modules/voice.js 的原生桥契约形状（Capacitor.Plugins.Voice：
// modelStatus() 状态表 + addListener('voiceEvent') 事件流 + speak({text})）
// 作兜底；逐模型下载编排在 voice-facade 门面里，downloadModel 真下。
//
// 核心未接入时用 mock 适配层（明说）：模拟识别/朗读/下载，sheet 底部带
// 「演示识别」小字，模型体积为占位数值；核心一挂上 window.__saVoice 即自动切真实现，
// UI 代码零改动。mock 的「已下载」状态存 localStorage，仅为 spike 演示连续性。
//
// 挂载方式：assembly 在 composer 装配后调 mountVoiceUi(#voiceMount, props)。
// 麦克风钮由本文件注入 composer 表单（发送钮左侧），不改 composer 组件本身；
// sheet 挂到 .phone 内做底部浮层。去面板化：无卡片堆叠，一颗圆钮 + 一行状态
// + 波形 + 一句提示，双主题全走 C01 token（voice-ui.css 零硬编码色）。

import { icon as primIcon } from '../components/primitives.js';
import { privateModeGateState } from '../modules/security.js';

export const VOICE_UI_STATES = Object.freeze([
  'idle', 'guide', 'downloading', 'ready', 'listening',
  'thinking', 'speaking', 'error',
]);

// 与 modules/voice.js 模型清单对齐的约数：VAD 2MB + ASR 42MB + TTS 125MB。
// 真核心接入后体积以 getModelState() 回报为准，此值仅 mock 演示用。
const MOCK_MODEL_BYTES = 253 * 1024 * 1024; // 与真清单总量同量级（实测约 253MB）
const MOCK_MODEL_KEY = 'sa_voice_mock_model_v1';

// 按住说话容错参数（真机反馈「按钮不灵敏、按着太容易松」后
// 重做，2026-12-23）。旧实现三处病根：①长按 240ms 才开听，
// 开口头一截被吃、体感迟钝；②进 listening 后 render 把正
// 按着的大钮 hidden 掉，浏览器对 display:none 元素发
// pointercancel，旧代码直接当取消——按着按着自己就松了；
// ③松手/pointercancel 立即截断，手指滑一下、系统手势抢一
// 下整句就没了。现口径：
// - sheet 大钮按下即开听（无点按语义，不等长按阈值）；
//   composer 麦钮保留点按开 sheet，长按阈值 240->160ms。
// - 按下防抖：同一指针重复 down、第二根手指、90ms 内连点
//   全部忽略，不重复开麦。
// - 松开延迟确认：松手（pointerup）后 350ms 宽限，录音不停
//   （尾字也收），宽限内按回原钮无缝继续说；超时才真发送/取消。
// - pointercancel（系统手势/来电横幅抢指针）不是松手：同样
//   给 350ms 按回续录的宽限，但超时绝不自动发送——停录后把
//   已识别文字留作草稿，用户点「发送这句」才发、点「丢弃」
//   就扔（上滑已武装取消时则直接取消，不复活草稿）。
//   pointerleave 滑出（未被 pointer capture 锁住时）同 pointerup
//   走宽限续录，容忍「按着太容易松」。
// - 滑移容忍：只有上滑取消；横滑/下滑/滑出按钮一律容忍
//   继续录（pointer capture 保证事件不断）。上滑 36px 进
//   预警（提示变色「再上滑取消」）、72px 武装取消、回落
//   到 48px 以下才解除（迟滞防边界抖动反复横跳）。
// - 误触短按：按下不足 550ms 且没识别出字 = 误触，丢弃
//   并人话提示，不发送、不进报错页；已识别出字则照发
//   （「好」这种短句不误杀）。
export const HOLD_TOLERANCE = Object.freeze({
  micHoldMs: 160, // composer 麦钮：点按/长按分界
  pressDebounceMs: 90, // 连点/重复 down 防抖窗
  releaseGraceMs: 350, // 松开后可按回继续的宽限
  cancelWarnPx: 36, // 上滑预警线
  cancelSlidePx: 72, // 上滑取消武装线
  cancelDisarmPx: 48, // 回落解除线（迟滞）
  driftTolerancePx: 56, // 横/下滑超过此值只提示不取消
  minRecordMs: 550, // 短于此且无识别字 = 误触
  maxRecordMs: 60000, // 与状态机 LISTEN_MAX_MS 对齐，到点自动发送
});
const HOLD_MS = HOLD_TOLERANCE.micHoldMs;
const CANCEL_SLIDE_PX = HOLD_TOLERANCE.cancelSlidePx;

// TTS 朗读模式：auto=语音回复自动朗读（旧行为）；manual=
// 回复先出文字，点「朗读这条」才出声。持久化本机，默认 auto。
export const TTS_MODE_KEY = 'sa_voice_tts_mode_v1';
export const normalizeTtsMode = (v) => (v === 'manual' ? 'manual' : 'auto');
export function loadTtsMode(storage = globalThis.localStorage) {
  try { return normalizeTtsMode(storage?.getItem(TTS_MODE_KEY)); }
  catch { return 'auto'; }
}
export function saveTtsMode(mode, storage = globalThis.localStorage) {
  const m = normalizeTtsMode(mode);
  try { storage?.setItem(TTS_MODE_KEY, m); } catch { /* 存不下只影响下次打开，本次照常生效 */ }
  return m;
}

// TTS 外放隐私出口：朗读走 USAGE_MEDIA，插耳机走耳机、没插
// 就是扬声器外放，旁边人听得见。出口人话按真实路由说：
// 原生 audioRoute() 能测（有线/蓝牙/USB 耳机），测不到就
// 明说测不到，不编造「走耳机」。默认克制：一行小字，不弹窗吓人。
export function normalizeAudioRoute(raw) {
  const r = typeof raw === 'string' ? raw : raw?.route;
  if (r === 'headset' || raw?.headset === true) return 'headset';
  if (r === 'speaker') return 'speaker';
  return 'unknown';
}
export function ttsPrivacyNotice(route) {
  if (route === 'headset') return '已连耳机，朗读走耳机';
  if (route === 'speaker') return '朗读会从扬声器出声，旁边人能听见';
  return '朗读会出声（扬声器或耳机，测不到当前走哪边），留意周围';
}
// 自动朗读闸：手动模式不自动读；私密模式开启/状态未知
// （fail-closed，与出站闸同口径）不自动读，只出文字等用户
// 亲手点「朗读这条」。确证未开私密 + auto 才自动出声。
export function shouldAutoSpeak({ mode, privateState } = {}) {
  return normalizeTtsMode(mode) === 'auto' && privateState === 'off';
}

/**
 * 滑移分区（纯函数）：dx/dy 为相对按下点的位移（dy 向下为正）。
 * wasArmed 参与迟滞判定。返回 zone: hold|warn|cancel，
 * drifted=手指滑远（横/下）但容忍中，progress=上滑进度 0..1。
 */
export function classifyHoldSlide(dx, dy, wasArmed = false) {
  const up = -Number(dy || 0);
  const side = Math.abs(Number(dx || 0));
  const armed = wasArmed
    ? up > HOLD_TOLERANCE.cancelDisarmPx
    : up > HOLD_TOLERANCE.cancelSlidePx;
  const zone = armed ? 'cancel'
    : up > HOLD_TOLERANCE.cancelWarnPx ? 'warn' : 'hold';
  return {
    zone,
    cancelArmed: armed,
    drifted: !armed && (side > HOLD_TOLERANCE.driftTolerancePx
      || Number(dy || 0) > HOLD_TOLERANCE.driftTolerancePx),
    progress: Math.min(1, Math.max(0, up / HOLD_TOLERANCE.cancelSlidePx)),
  };
}

/** 误触短按判定：太短且没识别出字才丢弃，有字照发。 */
export function isAccidentalShortPress(durationMs, transcript) {
  return Number(durationMs) < HOLD_TOLERANCE.minRecordMs
    && !String(transcript || '').trim();
}

export function formatRecordDuration(ms) {
  const s = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatModelSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '大小待确认';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function normalizeModelState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const status = ['ready', 'missing', 'downloading', 'error'].includes(s.status)
    ? s.status
    : (s.ready === true || s.downloaded === true ? 'ready' : 'missing');
  const sizeBytes = Number(s.sizeBytes ?? s.size ?? s.totalBytes) || 0;
  const downloadedBytes = Number(s.downloadedBytes ?? s.downloaded) || 0;
  let progress = Number(s.progress);
  if (!Number.isFinite(progress)) {
    progress = sizeBytes > 0 ? downloadedBytes / sizeBytes : (status === 'ready' ? 1 : 0);
  }
  return {
    status,
    sizeBytes,
    downloadedBytes,
    progress: Math.min(1, Math.max(0, progress)),
    name: typeof s.name === 'string' ? s.name : '',
  };
}

/**
 * 错误人话化：原生拒绝回的是 {code, message} 普通对象，JS 层
 * 还可能抛英文 TypeError。按 code 先分类；已是人话中文的原样
 * 保留（带细节）；英文/技术串一律换成能照着做的中文，不把
 * "is not a function" 这类话端给用户。
 */
export function humanVoiceError(e, fallback = '语音出了点问题，再试一次，或先打字聊天。') {
  const code = String(e?.code || '');
  const msg = String(e?.message || e || '').trim();
  if (code === 'voice/mic-denied' || /permission|RECORD_AUDIO/i.test(msg)) {
    return '麦克风权限还没给，去系统设置里允许这个 App 用麦克风，再回来试。';
  }
  if (code === 'voice/models-missing') {
    return '语音模型还没下载好，先下载模型再用语音，打字不受影响。';
  }
  if (code === 'voice/native-unavailable') {
    return '这个安装包还没有语音功能，更新 App 后再试，先打字聊天。';
  }
  if (code === 'voice/tts-failed') {
    // 朗读失败明说没出声、文字还在，不假装读过了；中文细节保留。
    const detail = /[\u4e00-\u9fff]/.test(msg)
      && !/TypeError|is not a function|undefined|\[object/i.test(msg) ? msg : '';
    return detail
      ? `${detail}。刚才没出声，文字回复在聊天里，可以点「再读一次」。`
      : '刚才没能读出声，文字回复在聊天里，可以点「再读一次」。';
  }
  if (code === 'voice/asr-failed') {
    const detail = /[\u4e00-\u9fff]/.test(msg)
      && !/TypeError|is not a function|undefined|\[object/i.test(msg) ? msg : '';
    return detail || '刚才没识别出来，再说一次试试，或先打字。';
  }
  if (code === 'voice/download-failed' || code === 'voice/verify-failed') {
    // 原生细节人话化：SocketTimeoutException 这类英文异常名
    // 不端给用户（模拟器实测错误页原文带异常类名）。
    const human = msg
      .replace(/SocketTimeoutException[:：]?\s*timeout/gi, '网络超时')
      .replace(/UnknownHostException[^）)]*/gi, '网络不通')
      .replace(/ConnectException[^）)]*/gi, '连不上下载服务器');
    return /[\u4e00-\u9fff]/.test(human) ? human
      : '模型没下载下来，检查网络后再试，已下载的部分保留着会接着传。';
  }
  if (/[\u4e00-\u9fff]/.test(msg)
    && !/TypeError|is not a function|undefined|\[object/i.test(msg)) return msg;
  return fallback;
}

const pick = (obj, names) => {
  for (const n of names) if (typeof obj?.[n] === 'function') return obj[n].bind(obj);
  return null;
};

/** 把 window 层语音核心归一成 UI 需要的适配器形状；无核心返回 null。 */
export function adaptVoiceCore(core) {
  if (!core || typeof core !== 'object') return null;
  const getModelState = pick(core, ['getModelState', 'modelState', 'getState']);
  const downloadModel = pick(core, ['downloadModel', 'download', 'ensureModel']);
  const startListening = pick(core, ['startListening', 'startListen', 'start']);
  const stopListening = pick(core, ['stopListening', 'stopListen', 'stop']);
  const cancelListening = pick(core, ['cancelListening', 'cancelListen', 'cancel']);
  const speak = pick(core, ['speak', 'tts', 'say']);
  const stopSpeaking = pick(core, ['stopSpeaking', 'stopTts', 'interrupt', 'stopSpeak']);
  const cancelDownload = pick(core, ['cancelDownload', 'cancelModelDownload']);
  if (!startListening && !getModelState) return null; // 不是语音核心，别误认
  // 原生桥形状（modules/voice.js 契约）：事件流 + modelStatus 状态表。
  const bridgeShaped = typeof core.addListener === 'function'
    && typeof core.modelStatus === 'function';
  const evt = { partial: null, level: null, speakLevel: null, speakEnd: null,
    finalText: '', finalWaiter: null, downloadProgress: null, downloads: new Map() };
  let subscribed = false;
  const rmsToLevel = (rms) => Math.min(1, Math.max(0, (Number(rms) || 0) * 3));
  function subscribe() {
    if (subscribed || !bridgeShaped) return;
    subscribed = true;
    // 真机 addListener 同步回 {remove} 且可能同步抛错：归一成
    // Promise 并兜住同步异常，订阅失败只降级事件流不打挂 UI。
    let handleOrPromise;
    try { handleOrPromise = core.addListener('voiceEvent', (e) => {
      if (!e) return;
      if (e.kind === 'partial') evt.partial?.(String(e.text || ''));
      else if (e.kind === 'vad') evt.level?.(rmsToLevel(e.rms));
      else if (e.kind === 'level') evt.speakLevel?.(rmsToLevel(e.rms));
      else if (e.kind === 'final') {
        evt.finalText = String(e.text || '');
        evt.finalWaiter?.(evt.finalText);
        evt.finalWaiter = null;
      } else if (e.kind === 'tts-end') evt.speakEnd?.();
      else if (e.kind === 'download-progress') {
        evt.downloads.set(e.id, { done: Number(e.downloadedBytes) || 0, total: Number(e.totalBytes) || 0 });
        const all = [...evt.downloads.values()];
        evt.downloadProgress?.(normalizeModelState({
          status: 'downloading',
          sizeBytes: all.reduce((s, x) => s + x.total, 0) || MOCK_MODEL_BYTES,
          downloadedBytes: all.reduce((s, x) => s + x.done, 0),
        }));
      }
    }); } catch { subscribed = false; return; }
    Promise.resolve(handleOrPromise).catch(() => { subscribed = false; });
  }
  return {
    kind: 'core',
    async getModelState() {
      if (getModelState) return normalizeModelState(await getModelState());
      if (bridgeShaped) {
        const map = await core.modelStatus();
        const rows = Object.values(map || {});
        const sizeBytes = rows.reduce((s, r) => s + (Number(r?.totalBytes) || 0), 0);
        return normalizeModelState({
          status: rows.length && rows.every(r => r?.state === 'ready') ? 'ready'
            : rows.some(r => r?.state === 'downloading') ? 'downloading' : 'missing',
          sizeBytes: sizeBytes || MOCK_MODEL_BYTES,
          downloadedBytes: rows.reduce((s, r) => s + (Number(r?.downloadedBytes) || 0), 0),
        });
      }
      return normalizeModelState({ status: 'ready' });
    },
    downloadModel: downloadModel
      ? async (opts = {}) => {
          subscribe();
          evt.downloadProgress = opts.onProgress || null;
          try { return await downloadModel(opts); }
          finally { evt.downloadProgress = null; }
        }
      : async () => { throw new Error('语音核心未提供模型下载入口'); },
    cancelDownload: cancelDownload || (() => {}),
    startListening: startListening
      ? (opts = {}) => {
          subscribe();
          evt.partial = opts.onPartial || null;
          evt.level = opts.onLevel || null;
          evt.finalText = '';
          return startListening(opts);
        }
      : () => { throw new Error('语音核心未提供识别入口'); },
    stopListening: async () => {
      const r = stopListening ? await stopListening() : null;
      const text = String((typeof r === 'string' ? r : r?.text) || '');
      if (text || !bridgeShaped) return { text };
      if (evt.finalText) return { text: evt.finalText };
      // 桥面 final 走事件：等一小会儿，超时按空结果明说（UI 提示没听清）。
      return {
        text: await Promise.race([
          new Promise(res => { evt.finalWaiter = res; }),
          new Promise(res => setTimeout(() => res(''), 1500)),
        ]),
      };
    },
    cancelListening: cancelListening || (() => { evt.finalText = ''; }),
    speak: speak
      ? (text, opts = {}) => {
          subscribe();
          // 世代守卫：新读顶掉旧读时旧 Promise 立刻以 interrupted
          // 收尾，旧 tts-end/onEnd 不许复活旧读、也不串到新读。
          evt.speakToken = (evt.speakToken || 0) + 1;
          const token = evt.speakToken;
          evt.pendingSpeakResolve?.({ interrupted: true });
          evt.pendingSpeakResolve = null;
          const myLevel = (v) => {
            if (token === evt.speakToken) opts.onLevel?.(v);
          };
          const myEnd = () => {
            if (token !== evt.speakToken) return; // 旧读的结束事件
            opts.onEnd?.();
            evt.pendingSpeakResolve?.({ interrupted: false });
            evt.pendingSpeakResolve = null;
          };
          evt.speakLevel = myLevel;
          evt.speakEnd = myEnd;
          // 回调式核心调的是传入的 onEnd/onLevel：必须把本世代
          // 守卫版回调传进去（旧实现传原 opts，Promise 永不
          // resolve、旧 onEnd 直达调用方串话）。
          const r = bridgeShaped ? speak({ text }) : speak(text, {
            ...opts,
            onLevel: myLevel,
            onEnd: myEnd,
          });
          if (r && typeof r.then === 'function') return r;
          // 回调式核心（不回 Promise）等 onEnd 才算播完，
          // 不在刚开口时就假装读完了。
          return new Promise(res => { evt.pendingSpeakResolve = res; });
        }
      : async () => { throw new Error('语音核心未提供朗读入口'); },
    stopSpeaking: () => {
      evt.speakToken = (evt.speakToken || 0) + 1;
      evt.pendingSpeakResolve?.({ interrupted: true });
      evt.pendingSpeakResolve = null;
      evt.speakLevel = null;
      evt.speakEnd = null;
      stopSpeaking?.();
    },
    // 当前出声路由（原生 audioRoute 可选方法；旧包没有回
    // unknown，UI 明说测不到，不编造耳机状态）。
    audioRoute: typeof core.audioRoute === 'function'
      ? async () => {
          try { return normalizeAudioRoute(await core.audioRoute()); }
          catch { return 'unknown'; }
        }
      : async () => 'unknown',
    // 当前形象音色（门面 voiceInfo）：UI 明示用谁的声音读；
    // 核心没提供回 null，UI 不编造音色名。
    voiceInfo: typeof core.voiceInfo === 'function'
      ? () => { try { return core.voiceInfo(); } catch { return null; } }
      : () => null,
  };
}

/** mock 适配层：核心未接入时的演示实现，行为形状与真核心一致。 */
export function createMockVoiceAdapter(storage = globalThis.localStorage) {
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const every = (fn, ms) => { const t = setInterval(fn, ms); timers.add(t); return t; };
  const stopTimer = (t) => { clearTimeout(t); clearInterval(t); timers.delete(t); };
  let modelReady = false;
  try { modelReady = storage?.getItem(MOCK_MODEL_KEY) === 'ready'; } catch { /* 读不到按未下载 */ }
  let downloadTimer = null;
  let listenTimers = [];
  let speakTimer = null;
  const levelWave = (onLevel, base = 0.45) => {
    const t0 = Date.now();
    return every(() => {
      const t = (Date.now() - t0) / 1000;
      const v = base + 0.32 * Math.sin(t * 5.1) + 0.18 * Math.sin(t * 11.7 + 1.3);
      onLevel?.(Math.min(1, Math.max(0.04, v)));
    }, 50);
  };
  return {
    kind: 'mock',
    mockReply: '这是演示模式，我还没真听见你说话，也没记下任何事。装上带语音的包再跟我说话吧。',
    async getModelState() {
      return normalizeModelState({
        status: modelReady ? 'ready' : 'missing',
        sizeBytes: MOCK_MODEL_BYTES,
        downloadedBytes: modelReady ? MOCK_MODEL_BYTES : 0,
      });
    },
    downloadModel({ onProgress } = {}) {
      return new Promise((resolve, reject) => {
        let done = 0;
        downloadTimer = every(() => {
          done = Math.min(MOCK_MODEL_BYTES, done + MOCK_MODEL_BYTES * (0.05 + Math.random() * 0.05));
          onProgress?.(normalizeModelState({
            status: 'downloading', sizeBytes: MOCK_MODEL_BYTES, downloadedBytes: done,
          }));
          if (done >= MOCK_MODEL_BYTES) {
            stopTimer(downloadTimer); downloadTimer = null;
            modelReady = true;
            try { storage?.setItem(MOCK_MODEL_KEY, 'ready'); } catch { /* 演示态存不下不阻塞 */ }
            resolve(normalizeModelState({ status: 'ready', sizeBytes: MOCK_MODEL_BYTES }));
          }
        }, 160);
        this._rejectDownload = reject;
      });
    },
    cancelDownload() {
      if (downloadTimer) { stopTimer(downloadTimer); downloadTimer = null; }
      this._rejectDownload?.(new Error('已取消下载'));
    },
    startListening({ onPartial, onLevel } = {}) {
      const script = ['帮我记一下', '帮我记一下，明天上午', '帮我记一下，明天上午十点提醒我', '帮我记一下，明天上午十点提醒我给妈妈打电话'];
      listenTimers = [levelWave(onLevel)];
      script.forEach((text, i) => listenTimers.push(later(() => onPartial?.(text), 450 * (i + 1))));
      this._finalText = script[script.length - 1];
    },
    async stopListening() {
      listenTimers.forEach(stopTimer); listenTimers = [];
      return { text: this._finalText || '' };
    },
    cancelListening() {
      listenTimers.forEach(stopTimer); listenTimers = [];
      this._finalText = '';
    },
    speak(text, { onLevel, onEnd } = {}) {
      // 世代守卫：新读先停旧读（旧 Promise interrupted 收尾、
      // 旧定时器清掉），旧 onEnd 不复活、不串话。
      this.stopSpeaking();
      const gen = (this._speakGen || 0) + 1;
      this._speakGen = gen;
      const levelTimer = levelWave(
        (v) => { if (gen === this._speakGen) onLevel?.(v); }, 0.5);
      const ms = Math.min(9000, Math.max(1600, String(text || '').length * 180));
      this._speakLevelTimer = levelTimer;
      return new Promise(res => {
        this._speakResolve = res;
        speakTimer = later(() => {
          if (gen !== this._speakGen) return;
          stopTimer(levelTimer); onEnd?.(); res({ interrupted: false });
        }, ms);
      });
    },
    stopSpeaking() {
      this._speakGen = (this._speakGen || 0) + 1;
      if (speakTimer) { stopTimer(speakTimer); speakTimer = null; }
      if (this._speakLevelTimer) stopTimer(this._speakLevelTimer);
      this._speakResolve?.({ interrupted: true });
      this._speakResolve = null;
    },
    async audioRoute() { return 'unknown'; }, // 演示测不到路由，明说
    voiceInfo() { return null; }, // 演示无真音色，不编造
    _resetModel() {
      modelReady = false;
      try { storage?.removeItem(MOCK_MODEL_KEY); } catch { /* ignore */ }
    },
  };
}

/**
 * 不可用适配器：原生平台但 Voice 插件不在场/不齐（旧安装包）
 * 或装配失败时用。入口照常打开 sheet 明说原因与下一步，
 * 不注入假下载/假聆听，也不静默没入口让用户猜。
 */
export function createUnavailableVoiceAdapter(reason) {
  const text = String(reason || '这个安装包还没有语音功能，更新 App 后再试。');
  const fail = () => { throw new Error(text); };
  return {
    kind: 'unavailable',
    reason: text,
    async getModelState() {
      return normalizeModelState({ status: 'missing', sizeBytes: 0 });
    },
    downloadModel: fail,
    cancelDownload() {},
    startListening: fail,
    async stopListening() { return { text: '' }; },
    cancelListening() {},
    speak: fail,
    stopSpeaking() {},
    async audioRoute() { return 'unknown'; },
    voiceInfo() { return null; },
  };
}

export function resolveVoiceAdapter(win = globalThis) {
  return adaptVoiceCore(win.__saVoice || win.SaVoice || win.voiceCore
    || win.Capacitor?.Plugins?.Voice)
    || createMockVoiceAdapter(win.localStorage);
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/**
 * mountVoiceUi(anchorEl, props)
 * props: { assistantName?, onTranscript(text)->Promise<string|null>,
 *          isBusy?()->boolean, adapter?（测试注入）,
 *          ttsMode?('auto'|'manual'), storage?（TTS 模式持久化注入） }
 * onTranscript 返回回复文本时按 TTS 模式处理：auto 直接朗读，
 * manual 出文字 +「朗读这条」手动出声；返回 null 且为真核心时
 * 不朗读（回复文本回传归聊天层接线，UI 不编造）；mock 时用演示回复走完三态。
 * 句柄另暴露 speakReply(text)/stopSpeaking()/setTtsMode()，
 * 供聊天层将来给任意回复挂手动朗读（本层不侵入气泡组件）。
 */
export function mountVoiceUi(anchor, props = {}) {
  // 单例挂载：重复装配（ensureComposer 重跑/失败回落重挂）先拆
  // 旧的，不叠两个麦钮/两层 sheet。
  try { globalThis.__saVoiceUi?.destroy?.(); } catch { /* 旧句柄已失效 */ }
  const adapter = props.adapter || resolveVoiceAdapter();
  const isMock = adapter.kind === 'mock';
  const isUnavailable = adapter.kind === 'unavailable';
  let assistantName = props.assistantName || '';
  const name = () => assistantName
    || (document.body?.dataset?.theme === 'nova' ? '澜姐' : '小桃');

  const phone = anchor?.closest?.('.phone') || anchor?.parentElement || document.body;
  const ac = new AbortController();
  const { signal } = ac;
  let destroyed = false;
  let state = 'idle';
  let model = normalizeModelState({ status: 'missing', sizeBytes: isMock ? MOCK_MODEL_BYTES : 0 });
  let transcript = '';
  let replyText = '';
  let errorText = '';
  let errorTitle = '没听清';
  let level = 0;
  let levelTarget = 0;
  let cancelArmed = false;
  let cancelWarn = false; // 上滑预警区（未武装取消）
  let drifted = false; // 手指滑远容忍中
  let interrupted = false;
  let raf = 0;
  // TTS：模式 + 失败重试语境（errorKind='tts' 时重试钮=再读一次）
  let ttsMode = props.ttsMode !== undefined
    ? normalizeTtsMode(props.ttsMode) : loadTtsMode(props.storage);
  let errorKind = '';
  let speakSeq = 0; // 朗读世代：停止/新读顶掉旧读的收尾
  // 录音反馈：起点/峰值音量/计时器（时长 + 音量人话）
  let listenStartedAt = 0;
  let peakLevel = 0;
  let recordTimer = 0;
  let beginPromise = null; // 开听异步中（松手先到时等它落地）
  let finishSeq = 0; // finish 世代：宽限按回/取消使旧 finish 失效
  let noticeText = ''; // ready 态一次性人话提示（误触/已取消等）
  let releaseGrace = false; // 松开宽限中（录音不停，可按回继续）
  let graceOutcome = 'send'; // 宽限超时去向：send=松手发送 draft=被抢指针留草稿
  let draftText = ''; // pointercancel 留下的待确认草稿（绝不自动发）
  let audioRoute = 'unknown'; // headset|speaker|unknown（外放明示）
  let sheetGen = 0; // 关 sheet/销毁世代：异步启动回来已关就立即停麦/停播
  let privateOverride; // update({privateMode}) 注入；undefined=查私密闸单源
  // 私密态：props.isPrivateMode 注入优先，其次 update 注入，
  // 缺省查 security 私密闸（llm_cfg.privateMode 单一真相源，
  // 未知 fail-closed 不自动朗读）。
  function privateState() {
    try {
      if (typeof props.isPrivateMode === 'function') {
        return props.isPrivateMode() ? 'on' : 'off';
      }
      if (props.privateMode !== undefined) return props.privateMode ? 'on' : 'off';
      if (privateOverride !== undefined) return privateOverride ? 'on' : 'off';
      return privateModeGateState().state;
    } catch { return 'unknown'; }
  }
  async function refreshAudioRoute() {
    try {
      const r = normalizeAudioRoute(await adapter.audioRoute?.());
      if (r !== audioRoute) { audioRoute = r; if (state !== 'idle') render(); }
    } catch { /* 测不到保持 unknown 明说 */ }
    return audioRoute;
  }

  // ---------- DOM ----------
  const overlay = el('div', 'voice-overlay');
  overlay.hidden = true;
  const scrim = el('div', 'voice-scrim');
  const sheet = el('section', 'voice-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'false');
  sheet.setAttribute('aria-label', '语音对话');

  const closeBtn = el('button', 'voice-close');
  closeBtn.type = 'button';
  closeBtn.innerHTML = primIcon('x', { size: 18 }) || '×';
  closeBtn.setAttribute('aria-label', '关闭语音');

  const orbWrap = el('div', 'voice-orb-wrap');
  const ring1 = el('span', 'voice-ring');
  const ring2 = el('span', 'voice-ring voice-ring--late');
  const orb = el('div', 'voice-orb');
  const orbMic = el('span', 'voice-orb__icon');
  orbMic.innerHTML = primIcon('mic', { size: 34 });
  const orbSpeak = el('span', 'voice-orb__icon');
  orbSpeak.innerHTML = primIcon('activity', { size: 36 });
  orbSpeak.hidden = true;
  orb.append(orbMic, orbSpeak);
  const thinkDots = el('span', 'voice-think-dots');
  thinkDots.innerHTML = '<i></i><i></i><i></i>';
  orb.append(thinkDots);
  orbWrap.append(ring1, ring2, orb);

  const status = el('h2', 'voice-status');
  status.setAttribute('aria-live', 'polite');
  const transcriptEl = el('p', 'voice-transcript');
  const wave = el('div', 'voice-wave');
  wave.setAttribute('aria-hidden', 'true');
  const bars = Array.from({ length: 28 }, () => {
    const b = el('i', 'voice-bar');
    wave.append(b);
    return b;
  });
  const hint = el('p', 'voice-hint');
  // 录音时长 + 音量反馈行（聆听中可见，tabular 数字不抖）
  const recordMeta = el('p', 'voice-record-meta');
  recordMeta.hidden = true;
  // TTS 模式开关行：自动朗读开/关（关=手动点「朗读这条」）
  const ttsRow = el('div', 'voice-tts-row');
  const ttsToggle = el('button', 'voice-tts-toggle');
  ttsToggle.type = 'button';
  ttsToggle.setAttribute('aria-label', '回复自动朗读开关');
  const voiceNameEl = el('span', 'voice-tts-voice');
  // 外放明示小字：开关旁常驻，朗读前就知道会不会扬声器出声。
  const ttsRouteEl = el('span', 'voice-tts-voice voice-tts-route');
  ttsRow.append(ttsToggle, voiceNameEl, ttsRouteEl);

  // 下载引导（模型未下载）：体积明示 + 一次下载 + 本地识别说明
  const guide = el('div', 'voice-guide');
  const guideDesc = el('p', 'voice-guide__desc');
  const guideMeta = el('p', 'voice-guide__meta');
  const progressWrap = el('div', 'voice-progress');
  progressWrap.setAttribute('role', 'progressbar');
  progressWrap.setAttribute('aria-label', '语音模型下载进度');
  const progressBar = el('i', 'voice-progress__bar');
  progressWrap.append(progressBar);
  const progressText = el('p', 'voice-progress__text');
  guide.append(guideDesc, guideMeta, progressWrap, progressText);

  const actions = el('div', 'voice-actions');
  const holdBtn = el('button', 'voice-btn voice-btn--primary voice-hold');
  holdBtn.type = 'button';
  holdBtn.textContent = '按住说话';
  const downloadBtn = el('button', 'voice-btn voice-btn--primary voice-download-btn');
  downloadBtn.type = 'button';
  const interruptBtn = el('button', 'voice-btn voice-btn--interrupt');
  interruptBtn.type = 'button';
  interruptBtn.textContent = '打断';
  const cancelBtn = el('button', 'voice-btn voice-btn--ghost');
  cancelBtn.type = 'button';
  const retryBtn = el('button', 'voice-btn voice-btn--primary');
  retryBtn.type = 'button';
  retryBtn.textContent = '再试一次';
  const speakBtn = el('button', 'voice-btn voice-btn--ghost voice-speak-btn');
  speakBtn.type = 'button';
  speakBtn.textContent = '朗读这条';
  // 被系统抢指针留下的草稿：用户亲手确认才发，绝不自动发。
  const draftSendBtn = el('button', 'voice-btn voice-btn--primary voice-draft-send');
  draftSendBtn.type = 'button';
  draftSendBtn.textContent = '发送这句';
  const draftDiscardBtn = el('button', 'voice-btn voice-btn--ghost voice-draft-discard');
  draftDiscardBtn.type = 'button';
  draftDiscardBtn.textContent = '丢弃';
  actions.append(holdBtn, draftSendBtn, draftDiscardBtn, speakBtn,
    downloadBtn, interruptBtn, retryBtn, cancelBtn);

  const demoNote = el('p', 'voice-demo-note',
    isMock ? '演示识别 · 语音核心未接入，识别与朗读均为模拟' : '');
  demoNote.hidden = !isMock;

  sheet.append(closeBtn, orbWrap, status, transcriptEl, wave, recordMeta,
    guide, hint, ttsRow, actions, demoNote);
  overlay.append(scrim, sheet);
  phone.append(overlay);

  // ---------- 麦克风钮：注入 composer 表单（发送钮左侧） ----------
  const micBtn = el('button', 'voice-mic');
  micBtn.type = 'button';
  micBtn.innerHTML = primIcon('mic', { size: 21 });
  micBtn.setAttribute('aria-label', '按住说话，点按打开语音');
  let micObserver = null;
  function attachMic() {
    const form = phone.querySelector('.composer__form');
    if (!form || form.contains(micBtn)) return;
    const send = form.querySelector('.composer__send');
    form.insertBefore(micBtn, send || null);
  }
  attachMic();
  if (typeof MutationObserver === 'function') {
    micObserver = new MutationObserver(attachMic);
    micObserver.observe(phone, { childList: true, subtree: true });
  }

  // ---------- 渲染 ----------
  function setBars() {
    bars.forEach((b, i) => {
      const phase = 0.55 + 0.45 * Math.sin(i * 1.7);
      const h = state === 'listening' || state === 'speaking'
        ? 0.12 + level * phase * 0.88
        : 0.14 + 0.05 * Math.sin(i * 1.7);
      b.style.setProperty('--h', h.toFixed(3));
    });
    orb.style.setProperty('--orb-scale', (1 + level * 0.1).toFixed(3));
  }
  function levelLoop() {
    level += (levelTarget - level) * 0.35;
    levelTarget *= 0.82; // 无新 RMS 时自然回落
    setBars();
    if (state === 'listening' || state === 'speaking') raf = requestAnimationFrame(levelLoop);
  }
  function startLevelLoop() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(levelLoop);
  }

  // 当前形象音色名（门面 voiceInfo；mock/无核心回 null 不编造）
  function voiceLabel() {
    try {
      const v = adapter.voiceInfo?.();
      return v?.name ? `${v.name}的音色` : '';
    } catch { return ''; }
  }
  // 录音时长 + 音量人话（聆听计时器与 render 共用）
  function recordMetaText(nowMs = Date.now()) {
    const elapsed = listenStartedAt ? nowMs - listenStartedAt : 0;
    const remain = HOLD_TOLERANCE.maxRecordMs - elapsed;
    let vol = '音量正常';
    if (elapsed > 1500 && peakLevel < 0.08) vol = '没听到声音，靠近一点说';
    else if (elapsed > 1500 && peakLevel < 0.2) vol = '声音有点小';
    const tail = remain <= 5000 && remain > 0
      ? ` · 还能说 ${Math.ceil(remain / 1000)} 秒` : '';
    return `● ${formatRecordDuration(elapsed)} · ${vol}${tail}`;
  }

  function render() {
    overlay.hidden = state === 'idle';
    sheet.dataset.state = state;
    sheet.dataset.cancel = cancelArmed ? 'armed' : cancelWarn ? 'warn' : '';
    micBtn.classList.toggle('is-listening', state === 'listening');
    const sizeText = formatModelSize(model.sizeBytes);
    const show = (node, on) => { node.hidden = !on; };

    show(guide, state === 'guide' || state === 'downloading');
    show(wave, ['ready', 'listening', 'speaking'].includes(state));
    show(recordMeta, state === 'listening');
    // 聆听中大钮绝不隐藏：正被手指按着，display:none 会触发
    // pointercancel 把整句取消（真机「按着太容易松」病根）。
    show(holdBtn, state === 'ready' || state === 'listening');
    holdBtn.classList.toggle('is-holding', state === 'listening');
    holdBtn.classList.toggle('is-cancel-armed', state === 'listening' && cancelArmed);
    holdBtn.textContent = state !== 'listening' ? '按住说话'
      : cancelArmed ? '松开取消' : '正在听…松开发送';
    show(speakBtn, state === 'ready' && !!replyText.trim() && !draftText);
    show(draftSendBtn, state === 'ready' && !!draftText);
    show(draftDiscardBtn, state === 'ready' && !!draftText);
    show(downloadBtn, state === 'guide' && !isUnavailable);
    show(interruptBtn, state === 'thinking' || state === 'speaking');
    interruptBtn.textContent = state === 'speaking' ? '停止朗读' : '打断';
    show(retryBtn, state === 'error');
    retryBtn.textContent = errorKind === 'tts' && replyText.trim()
      ? '再读一次' : '再试一次';
    show(cancelBtn, ['guide', 'downloading', 'ready', 'listening', 'error'].includes(state));
    // TTS 开关在能聊天的态常驻；下载/不可用时不给假开关。
    show(ttsRow, ['ready', 'listening', 'thinking', 'speaking'].includes(state)
      && !isUnavailable);
    ttsToggle.textContent = ttsMode === 'auto'
      ? '自动朗读：开' : '自动朗读：关（手动朗读）';
    ttsToggle.setAttribute('aria-pressed', String(ttsMode === 'auto'));
    ttsToggle.classList.toggle('is-on', ttsMode === 'auto');
    const vl = voiceLabel();
    voiceNameEl.textContent = vl ? `· ${vl}` : '';
    // 私密态自动朗读已关闸，明说原因不装开关失效；外放路由常驻明示。
    ttsRouteEl.textContent = privateState() !== 'off' && ttsMode === 'auto'
      ? '· 私密模式不自动朗读，点「朗读这条」才出声'
      : `· ${ttsPrivacyNotice(audioRoute)}`;
    thinkDots.hidden = state !== 'thinking';
    orbMic.hidden = state === 'thinking' || state === 'speaking';
    orbSpeak.hidden = state !== 'speaking';
    orb.classList.toggle('is-cancel-armed', state === 'listening' && cancelArmed);
    orb.classList.toggle('is-cancel-warn', state === 'listening' && cancelWarn && !cancelArmed);

    if (state === 'guide' && isUnavailable) {
      status.textContent = '语音还没准备好';
      transcriptEl.textContent = '';
      guideDesc.textContent = adapter.reason;
      guideMeta.textContent = '打字聊天不受影响';
      progressWrap.hidden = true;
      progressText.hidden = true;
      hint.textContent = '';
      cancelBtn.textContent = '先打字';
    } else if (state === 'guide') {
      status.textContent = '先把语音模型带回家';
      transcriptEl.textContent = '';
      guideDesc.textContent = `下载一次，之后${name()}在手机本地听你说话，不上传录音。`;
      guideMeta.textContent = `模型约 ${sizeText} · 建议连 Wi-Fi 下载`;
      downloadBtn.textContent = `下载模型（约 ${sizeText}）`;
      progressWrap.hidden = true;
      progressText.hidden = true;
      hint.textContent = '';
      cancelBtn.textContent = '先打字';
    } else if (state === 'downloading') {
      const pct = Math.round(model.progress * 100);
      status.textContent = '正在下载语音模型…';
      transcriptEl.textContent = '';
      guideDesc.textContent = '下载完就能按住说话，期间可以先关掉这个页面。';
      guideMeta.textContent = `模型约 ${sizeText}`;
      progressWrap.hidden = false;
      progressWrap.setAttribute('aria-valuenow', String(pct));
      progressBar.style.width = `${pct}%`;
      progressText.hidden = false;
      progressText.textContent = `已下载 ${formatModelSize(model.downloadedBytes)} / ${sizeText} · ${pct}%`;
      hint.textContent = '';
      cancelBtn.textContent = '取消下载';
    } else if (state === 'ready') {
      status.textContent = noticeText || (replyText ? '回复好了' : `${name()}在听`);
      transcriptEl.textContent = draftText || replyText || transcript
        || '按住下面的按钮，说句话试试';
      transcriptEl.classList.toggle('is-placeholder',
        !draftText && !replyText && !transcript);
      hint.textContent = draftText
        ? '刚才被打断了，这句还没发。确认没问题点「发送这句」，不要就丢弃'
        : replyText
          ? (ttsMode === 'manual' || privateState() !== 'off'
            ? `点「朗读这条」听回复（${ttsPrivacyNotice(audioRoute)}），或按住继续说`
            : '点「朗读这条」再听一遍，或按住继续说')
          : '按住说话，松开发送 · 上滑取消';
      cancelBtn.textContent = '关闭';
    } else if (state === 'listening') {
      status.textContent = cancelArmed ? '松开取消'
        : cancelWarn ? '再上滑就取消' : '正在听你说…';
      transcriptEl.textContent = transcript || '说吧，我听着呢';
      transcriptEl.classList.toggle('is-placeholder', !transcript);
      hint.textContent = releaseGrace
        ? (cancelArmed
          ? '已松开，马上按回继续说；不按就取消这句'
          : graceOutcome === 'draft'
            ? '刚才被系统打断了，马上按回继续说；不按就先留着，不会自动发'
            : '已松开，马上按回继续说；不按就发送')
        : cancelArmed ? '现在松开，这句就不发了；滑回来继续说'
        : cancelWarn ? '继续上滑到变红，松开取消；滑回来继续说'
        : drifted ? '手指滑远了也没关系，还在录；松开发送，上滑取消'
        : '松开发送 · 上滑取消（滑出按钮也还在录）';
      recordMeta.textContent = recordMetaText();
      cancelBtn.textContent = '取消';
    } else if (state === 'thinking') {
      status.textContent = `${name()}想一想…`;
      transcriptEl.textContent = transcript;
      transcriptEl.classList.remove('is-placeholder');
      hint.textContent = '等不及可以打断，回到打字';
    } else if (state === 'speaking') {
      status.textContent = `${name()}正在说`;
      transcriptEl.textContent = replyText;
      transcriptEl.classList.remove('is-placeholder');
      hint.textContent = `${ttsPrivacyNotice(audioRoute)}`
        + `${vl ? ` · 用${vl}朗读` : ''} · 想停就点「停止朗读」`;
    } else if (state === 'error') {
      status.textContent = errorTitle;
      transcriptEl.textContent = errorText || '刚才没识别到声音，再说一次试试。';
      transcriptEl.classList.remove('is-placeholder');
      hint.textContent = errorKind === 'tts' && replyText.trim()
        ? '文字回复已经在聊天里了' : '';
      cancelBtn.textContent = '关闭';
    }
    setBars();
  }
  function setState(next) {
    state = next;
    if (next !== 'listening') stopRecordTimer();
    render();
    if (next === 'listening' || next === 'speaking') startLevelLoop();
  }
  function stopRecordTimer() {
    if (recordTimer) { clearInterval(recordTimer); recordTimer = 0; }
  }
  function startRecordTimer() {
    stopRecordTimer();
    recordTimer = setInterval(() => {
      if (state !== 'listening') { stopRecordTimer(); return; }
      recordMeta.textContent = recordMetaText();
      // 到最长时长自动发送，不等状态机判停后 UI 还停在聆听。
      if (listenStartedAt
        && Date.now() - listenStartedAt >= HOLD_TOLERANCE.maxRecordMs) {
        stopRecordTimer();
        finishListening({ pressDurationMs: HOLD_TOLERANCE.maxRecordMs });
      }
    }, 200);
  }

  // ---------- 流程 ----------
  async function refreshModel() {
    try { model = normalizeModelState(await adapter.getModelState()); }
    catch { model = normalizeModelState({ status: 'missing', sizeBytes: model.sizeBytes }); }
    return model;
  }

  async function openSheet() {
    if (destroyed) return;
    const gen = ++sheetGen;
    interrupted = false;
    noticeText = '';
    refreshAudioRoute();
    await refreshModel();
    // 打开途中被关掉/销毁：不许异步回来把 sheet 复活。
    if (destroyed || gen !== sheetGen) return;
    if (model.status === 'downloading') setState('downloading');
    else if (model.status !== 'ready') setState('guide');
    else setState('ready');
  }

  // 关 sheet/切页/切形象共用收口：世代递增作废一切在途异步
  // （开听/朗读/打开），麦克风与朗读必停、录音状态清零；
  // 异步启动回来发现世代已变会自己再停一次（见 beginListening）。
  function closeSheet() {
    sheetGen += 1;
    finishSeq += 1;
    speakSeq += 1;
    clearGrace();
    press = null;
    // 不只 listening 态：开听异步中（beginPromise 在途）也要停，
    // 否则启动落地后麦开着没人关。cancel 幂等，已停无害。
    try { adapter.cancelListening(); } catch { /* 已停 */ }
    try { adapter.stopSpeaking(); } catch { /* 已停 */ }
    level = 0; levelTarget = 0;
    cancelArmed = false; cancelWarn = false; drifted = false;
    transcript = ''; draftText = ''; replyText = '';
    listenStartedAt = 0; peakLevel = 0;
    noticeText = '';
    if (!destroyed) setState('idle');
    else state = 'idle';
  }

  async function startDownload() {
    setState('downloading');
    try {
      const done = await adapter.downloadModel({
        onProgress: (p) => { model = normalizeModelState(p); if (state === 'downloading') render(); },
      });
      model = normalizeModelState(done || { status: 'ready', sizeBytes: model.sizeBytes });
      transcript = '';
      noticeText = '下载好啦，按住说话';
      setState('ready');
    } catch (e) {
      if (state !== 'downloading') return; // 用户已取消并离开
      errorKind = 'download';
      errorTitle = '下载没完成';
      errorText = humanVoiceError(e, '模型没下载下来，检查网络后再试，打字聊天不受影响。');
      setState('error');
    }
  }

  function vibrate(ms) {
    try { globalThis.navigator?.vibrate?.(ms); } catch { /* 无震动硬件不阻塞 */ }
  }

  // 开听。beginPromise 供 finish 等待：按下后立刻松手时旧实现
  // finish 先跑（state 还不是 listening 直接返回）、begin 后
  // 落地把麦开着没人关；现 finish 等 begin 落地再收尾。
  function beginListening() {
    if (beginPromise) return beginPromise;
    // 按住说话打断正在朗读的回复：旧朗读收尾不许覆盖聆听态。
    if (state === 'speaking') stopSpeaking();
    const gen = sheetGen;
    const stale = () => destroyed || gen !== sheetGen;
    beginPromise = (async () => {
      if (stale()) return false;
      if (props.isBusy?.()) {
        errorKind = 'busy';
        errorTitle = '稍等一下';
        errorText = '上一条还在回复，等它说完再用语音，或者先打字。';
        setState('error');
        return false;
      }
      // 模型已确认 ready 时不重复对账（原生 modelStatus 一来一回
      // 就是开口延迟）；未知/未下载才刷新并给引导。
      if (model.status !== 'ready') await refreshModel();
      // 关 sheet/切页/切形象后异步回来：绝不开麦，状态保持已清零。
      if (stale()) return false;
      if (model.status !== 'ready') {
        setState(model.status === 'downloading' ? 'downloading' : 'guide');
        return false;
      }
      transcript = '';
      replyText = '';
      draftText = '';
      noticeText = '';
      cancelArmed = false; cancelWarn = false; drifted = false;
      releaseGrace = false;
      interrupted = false;
      peakLevel = 0;
      listenStartedAt = Date.now();
      setState('listening');
      startRecordTimer();
      vibrate(15);
      try {
        await adapter.startListening({
          onPartial: (text) => {
            if (stale()) return; // 已关 sheet 的旧回调不写状态
            transcript = String(text || '');
            if (state === 'listening') render();
          },
          onLevel: (v) => {
            if (stale()) return;
            levelTarget = Math.min(1, Math.max(0, Number(v) || 0));
            if (levelTarget > peakLevel) peakLevel = levelTarget;
          },
        });
        if (stale()) {
          // 启动在途时被关：麦刚开起来，立刻停掉不留活麦。
          try { adapter.cancelListening(); } catch { /* 已停 */ }
          return false;
        }
        return state === 'listening';
      } catch (e) {
        if (stale()) return false;
        if (state === 'listening') {
          errorKind = 'asr';
          errorTitle = '没能开始听';
          errorText = humanVoiceError(e, '没能开始听，可以检查麦克风权限，或先打字。');
          setState('error');
        }
        return false;
      }
    })().finally(() => { beginPromise = null; });
    return beginPromise;
  }

  // 朗读一条回复（自动/手动共用）。失败明说进 error 态可
  // 「再读一次」，绝不假装读过；播完/停止回 ready 保留回复
  // 文本可重听、可继续按住说，不再自动关 sheet。
  async function speakReply(text) {
    const clean = String(text || '').trim();
    if (!clean) {
      errorKind = 'tts';
      errorTitle = '没能读出来';
      errorText = '这条回复没有能朗读的文字，文字回复在聊天里。';
      setState('error');
      return { ok: false, reason: 'empty' };
    }
    replyText = clean;
    draftText = '';
    const seq = ++speakSeq;
    interrupted = false;
    refreshAudioRoute(); // 出声前对一次路由，明示跟得上插拔耳机
    setState('speaking');
    try {
      const r = await adapter.speak(clean, {
        // 旧读电平回调不串到新读（快速切换消息/连点停止）。
        onLevel: (v) => {
          if (seq !== speakSeq) return;
          levelTarget = Math.min(1, Math.max(0, Number(v) || 0));
        },
        onEnd: () => {},
      });
      if (seq !== speakSeq || destroyed) return { ok: false, reason: 'interrupted' };
      if (r?.interrupted) return { ok: false, reason: 'interrupted' };
      noticeText = '';
      setState('ready'); // 播完停在 ready：可重听、可继续说
      return { ok: true, voice: r?.voice || null };
    } catch (e) {
      if (seq !== speakSeq || destroyed) return { ok: false, reason: 'interrupted' };
      errorKind = 'tts';
      errorTitle = '没能读出来';
      errorText = humanVoiceError(e, '刚才没能读出声，文字回复在聊天里，可以点「再读一次」。');
      setState('error');
      return { ok: false, reason: 'failed', error: e };
    }
  }

  // 停止朗读：停播回 ready（回复保留可重听），不关 sheet。
  // 非 speaking 态也递增世代：朗读还在异步准备（刷新模型/
  // 合成首帧）时点停止，准备回来不许自己开口。快速连点
  // 停止幂等，旧回调靠世代守卫不复活。
  function stopSpeaking() {
    speakSeq += 1;
    interrupted = true;
    try { adapter.stopSpeaking(); } catch { /* 已停 */ }
    if (state !== 'speaking') return false;
    level = 0; levelTarget = 0;
    noticeText = '已停止朗读';
    setState('ready');
    return true;
  }

  async function finishListening({ pressDurationMs = null, outcome = 'send' } = {}) {
    // 已不在聆听（如到时自动发送后才松手）直接返回，不递增
    // 世代作废正在处理回复的那次 finish。
    if (state !== 'listening' && !beginPromise) return;
    const seq = ++finishSeq;
    // 开听还在路上（按下立刻松手）：等它落地再收尾，不留开着的麦。
    if (beginPromise) await beginPromise;
    if (seq !== finishSeq || destroyed) return;
    if (state !== 'listening') return;
    releaseGrace = false;
    const durationMs = pressDurationMs
      ?? (listenStartedAt ? Date.now() - listenStartedAt : 0);
    if (cancelArmed) {
      try { adapter.cancelListening(); } catch { /* 已停 */ }
      cancelArmed = false; cancelWarn = false; drifted = false;
      transcript = '';
      noticeText = '已取消，这句没发';
      vibrate(25);
      setState('ready');
      return;
    }
    // 误触短按：太短且没识别出字，丢弃不发送、不报错页。
    // 先停录拿 final 再判（宽限里说出的字也算数），有字照发。
    let text = transcript.trim();
    try {
      const r = await adapter.stopListening();
      text = String((typeof r === 'string' ? r : r?.text) || text).trim();
    } catch (e) {
      if (seq !== finishSeq) return;
      errorKind = 'asr';
      errorTitle = '没听清';
      errorText = humanVoiceError(e, '识别没完成，再说一次试试。');
      setState('error');
      return;
    }
    if (seq !== finishSeq || destroyed) return;
    if (outcome === 'draft') {
      // 系统抢指针：停录留草稿待用户确认，绝不自动发送。
      // 没识别出字就明说被打断，不留空草稿假装有内容。
      cancelArmed = false; cancelWarn = false; drifted = false;
      if (!text) {
        transcript = '';
        noticeText = '刚才被打断了，没听清，再按住说一次';
      } else {
        draftText = text;
        transcript = text;
        noticeText = '刚才被打断了，这句还没发';
      }
      vibrate(25);
      setState('ready');
      return;
    }
    if (isAccidentalShortPress(durationMs, text)) {
      transcript = '';
      noticeText = '太短啦，按住说完再松开';
      setState('ready');
      return;
    }
    if (!text) {
      errorKind = 'asr';
      errorTitle = '没听清';
      errorText = peakLevel < 0.08
        ? '刚才几乎没听到声音，靠近一点、声音大一点再说一次。'
        : '刚才没识别到声音，再说一次试试。';
      setState('error');
      return;
    }
    await deliverTranscript(text, seq);
  }

  // 发送一条已确认的识别文本（松手发送/草稿点「发送这句」共用）：
  // 回复回来后自动朗读过私密闸——私密开启/未知或手动模式只出
  // 文字，用户亲手点「朗读这条」才出声。
  async function deliverTranscript(text, seq) {
    transcript = text;
    draftText = '';
    interrupted = false;
    setState('thinking');
    let reply = null;
    try {
      reply = await props.onTranscript?.(text);
    } catch (e) {
      if (!interrupted && seq === finishSeq) {
        errorKind = 'send';
        errorTitle = '没发出去';
        errorText = humanVoiceError(e, '这句没发出去，可以打字重试。');
        setState('error');
      }
      return;
    }
    if (interrupted || destroyed || seq !== finishSeq) return;
    if (typeof reply !== 'string' || !reply.trim()) {
      reply = isMock ? adapter.mockReply : null;
    }
    if (!reply) { closeSheet(); return; } // 真核心但聊天层未回传文本：不编造朗读
    replyText = reply.trim();
    if (!shouldAutoSpeak({ mode: ttsMode, privateState: privateState() })) {
      noticeText = ttsMode === 'manual' ? '' : '私密模式不自动朗读';
      setState('ready');
      return;
    }
    await speakReply(replyText);
  }

  function interrupt() {
    if (state === 'speaking') { stopSpeaking(); return; }
    interrupted = true;
    // thinking 态打断只关 UI：已发出的聊天请求不在本层取消（聊天层自有停止生成）。
    closeSheet();
  }

  // ---------- 按住手势（composer 麦克风钮 + sheet 大钮共用） ----------
  // 共享一份 press 状态：两钮同一时刻只认一根手指，第二根
  // 手指/重复 down/90ms 内连点全部忽略（防抖），松开走
  // 350ms 宽限（录音不停、按回继续），pointercancel 同宽限
  // 不直取消。滑移只认上滑取消（预警/武装/迟滞解除），
  // 横滑下滑滑出按钮一律容忍。
  let press = null; // {button,pointerId,startX,startY,startedAt,holdFired,tapOpensSheet,holdTimer}
  let graceTimer = 0;
  let lastPressAt = 0;
  const samePointer = (e) => !press
    || e.pointerId === undefined || press.pointerId === undefined
    || e.pointerId === press.pointerId;

  function clearGrace() {
    if (graceTimer) { clearTimeout(graceTimer); graceTimer = 0; }
    releaseGrace = false;
    graceOutcome = 'send';
  }

  function onPressDown(button, tapOpensSheet, e) {
    if (destroyed) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.isPrimary === false) return; // 第二根手指不抢
    const now = Date.now();
    // 宽限内按回：无缝继续录，不重启识别、不丢已说的话。
    if (releaseGrace && graceTimer) {
      const resumedDuration = press?.resumedDuration || 0;
      clearGrace();
      finishSeq += 1;
      press = {
        button, pointerId: e.pointerId,
        startX: e.clientX || 0, startY: e.clientY || 0,
        startedAt: now - resumedDuration,
        holdFired: true, tapOpensSheet, holdTimer: 0, resumedDuration,
      };
      try { button.setPointerCapture?.(e.pointerId); } catch { /* 已失效指针不阻塞 */ }
      button.classList.add('is-pressing');
      if (state === 'listening') render();
      return;
    }
    if (press) return; // 已有手指按着
    if (now - lastPressAt < HOLD_TOLERANCE.pressDebounceMs) return; // 连点防抖
    lastPressAt = now;
    press = {
      button, pointerId: e.pointerId,
      startX: e.clientX || 0, startY: e.clientY || 0,
      startedAt: now, holdFired: false, tapOpensSheet, holdTimer: 0,
      resumedDuration: 0,
    };
    try { button.setPointerCapture?.(e.pointerId); } catch { /* 合成/已失效指针不阻塞长按 */ }
    button.classList.add('is-pressing');
    if (tapOpensSheet) {
      // composer 麦钮：点按开 sheet，长按 160ms 开听。
      const mine = press;
      press.holdTimer = setTimeout(() => {
        if (press !== mine) return;
        mine.holdFired = true;
        beginListening();
      }, HOLD_MS);
    } else {
      // sheet 大钮无点按语义：按下即开听，不等阈值吃字。
      press.holdFired = true;
      beginListening();
    }
  }

  function onPressMove(e) {
    if (!press?.holdFired || !samePointer(e)) return;
    if (state !== 'listening' && !beginPromise) return;
    const slide = classifyHoldSlide(
      (e.clientX || 0) - press.startX, (e.clientY || 0) - press.startY,
      cancelArmed);
    const warn = slide.zone === 'warn';
    if (slide.cancelArmed !== cancelArmed || warn !== cancelWarn
      || slide.drifted !== drifted) {
      if (slide.cancelArmed && !cancelArmed) vibrate(20);
      cancelArmed = slide.cancelArmed;
      cancelWarn = warn;
      drifted = slide.drifted;
      if (state === 'listening') render();
    }
  }

  function onPressRelease(e, viaCancel) {
    if (!press || !samePointer(e)) return;
    const mine = press;
    press = null;
    clearTimeout(mine.holdTimer);
    mine.button.classList.remove('is-pressing');
    const durationMs = Date.now() - mine.startedAt;
    if (!mine.holdFired) {
      // 点按（未达长按阈值）：开 sheet；被系统取消则什么都不做。
      if (mine.tapOpensSheet && !viaCancel) openSheet();
      return;
    }
    // 松开延迟确认：宽限内录音不停（尾字收进来），按回继续。
    // pointerup（用户松手）超时发送/上滑取消；pointercancel
    // （系统抢指针）超时只留草稿待确认，绝不自动发半句——
    // 上滑已武装取消时仍取消，不把用户不要的句子复活成草稿。
    releaseGrace = true;
    graceOutcome = viaCancel && !cancelArmed ? 'draft' : 'send';
    const outcome = graceOutcome;
    press = { resumedDuration: durationMs }; // 供按回续算时长
    if (state === 'listening') render();
    graceTimer = setTimeout(() => {
      graceTimer = 0;
      releaseGrace = false;
      graceOutcome = 'send';
      press = null;
      finishListening({ pressDurationMs: durationMs, outcome });
    }, HOLD_TOLERANCE.releaseGraceMs);
  }

  // 滑出按钮（pointerleave）：被 pointer capture 锁住时滑出
  // 不算松手（横滑容忍继续录）；没锁住时手指已离开按钮，
  // 同松手走宽限——按回续录，超时发送，不一滑出就截断。
  function onPressLeave(button, e) {
    if (!press?.holdFired || !samePointer(e)) return;
    try {
      if (button.hasPointerCapture?.(e.pointerId)) return;
    } catch { /* 查不到按未锁住处理 */ }
    onPressRelease(e, false);
  }

  function bindHold(button, { tapOpensSheet }) {
    button.addEventListener('pointerdown',
      (e) => onPressDown(button, tapOpensSheet, e), { signal });
    button.addEventListener('pointermove', onPressMove, { signal });
    button.addEventListener('pointerup',
      (e) => onPressRelease(e, false), { signal });
    button.addEventListener('pointercancel',
      (e) => onPressRelease(e, true), { signal });
    button.addEventListener('pointerleave',
      (e) => onPressLeave(button, e), { signal });
    button.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    // 键盘可达：Enter/空格触发 click（无 pointer 序列）时切换听/停。
    // 切换模式不是误触短按，不走短按丢弃。
    button.addEventListener('click', (e) => {
      if (e.detail !== 0) return; // 鼠标/触摸 click 已由 pointer 流程处理
      if (state === 'listening') {
        clearGrace();
        finishListening({ pressDurationMs: HOLD_TOLERANCE.minRecordMs });
      } else if (tapOpensSheet && state === 'idle') openSheet();
      else beginListening();
    }, { signal });
  }
  bindHold(micBtn, { tapOpensSheet: true });
  bindHold(holdBtn, { tapOpensSheet: false });

  downloadBtn.addEventListener('click', startDownload, { signal });
  interruptBtn.addEventListener('click', interrupt, { signal });
  speakBtn.addEventListener('click', () => { speakReply(replyText); }, { signal });
  ttsToggle.addEventListener('click', () => {
    ttsMode = saveTtsMode(ttsMode === 'auto' ? 'manual' : 'auto', props.storage);
    render();
  }, { signal });
  retryBtn.addEventListener('click', () => {
    if (errorKind === 'tts' && replyText.trim()) { speakReply(replyText); return; }
    noticeText = '';
    if (model.status !== 'ready') openSheet();
    else setState('ready');
  }, { signal });
  cancelBtn.addEventListener('click', () => {
    if (state === 'downloading') {
      try { adapter.cancelDownload(); } catch { /* 已停 */ }
      setState('guide');
    } else if (state === 'listening') {
      clearGrace();
      cancelArmed = true;
      finishListening({ pressDurationMs: HOLD_TOLERANCE.minRecordMs });
    } else closeSheet();
  }, { signal });
  draftSendBtn.addEventListener('click', () => {
    if (!draftText || state !== 'ready') return;
    const text = draftText;
    deliverTranscript(text, ++finishSeq);
  }, { signal });
  draftDiscardBtn.addEventListener('click', () => {
    draftText = '';
    transcript = '';
    noticeText = '已丢弃，这句没发';
    setState('ready');
  }, { signal });
  closeBtn.addEventListener('click', closeSheet, { signal });
  scrim.addEventListener('click', () => {
    if (state !== 'listening') closeSheet();
  }, { signal });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state !== 'idle') closeSheet();
  }, { signal });
  // 切页/切后台：麦克风与朗读必停，不留后台活麦/外放。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state !== 'idle') closeSheet();
  }, { signal });

  render();
  refreshModel().then(() => { if (state !== 'idle') render(); });

  const handle = {
    adapterKind: adapter.kind,
    open: openSheet,
    close: closeSheet,
    getState: () => state,
    // 手动朗读任意回复（聊天层将来挂气泡朗读钮走这里）：
    // 打开 sheet 进 speaking，失败明说不假装；停止回 ready。
    async speakReply(text) {
      if (destroyed) return { ok: false, reason: 'destroyed' };
      // 世代在入口同步占位：刷新模型途中点停止/关 sheet/
      // 新朗读顶掉，回来不许自己开口（停止竞态）。
      const seq = ++speakSeq;
      if (state === 'idle') {
        await refreshModel();
        if (destroyed || seq !== speakSeq) {
          return { ok: false, reason: 'interrupted' };
        }
        if (model.status !== 'ready') {
          setState(model.status === 'downloading' ? 'downloading' : 'guide');
          return { ok: false, reason: 'models-missing' };
        }
      }
      return speakReply(text);
    },
    getDraft: () => draftText,
    getAudioRoute: () => audioRoute,
    isSpeaking: () => state === 'speaking',
    stopSpeaking,
    getTtsMode: () => ttsMode,
    setTtsMode(mode) {
      ttsMode = saveTtsMode(mode, props.storage);
      if (state !== 'idle') render();
      return ttsMode;
    },
    update(next = {}) {
      const nameChanged = next.assistantName !== undefined
        && (next.assistantName || '') !== assistantName;
      if (next.assistantName !== undefined) assistantName = next.assistantName || '';
      if (next.ttsMode !== undefined) ttsMode = normalizeTtsMode(next.ttsMode);
      if (next.privateMode !== undefined) privateOverride = !!next.privateMode;
      // 切形象：旧形象的录音/朗读必停、状态清零，不串音色不留麦。
      if (nameChanged && (state === 'listening' || state === 'speaking'
        || beginPromise)) {
        closeSheet();
        return;
      }
      // 私密模式中途开启：正在自动朗读的立刻停（手动点读的
      // 用户在场知情，不强停——以 notice 区分太脆，统一停播
      // 回 ready 可再手动点，克制优先）。
      if (next.privateMode === true && state === 'speaking') stopSpeaking();
      if (state !== 'idle') render();
    },
    destroy() {
      destroyed = true;
      closeSheet(); // 停麦/停播/清状态，异步启动回来靠世代自停
      clearGrace();
      stopRecordTimer();
      if (press?.holdTimer) clearTimeout(press.holdTimer);
      press = null;
      ac.abort();
      micObserver?.disconnect();
      cancelAnimationFrame(raf);
      micBtn.remove();
      overlay.remove();
      if (globalThis.__saVoiceUi === handle) delete globalThis.__saVoiceUi;
    },
    // 截图/验收用：冻结到指定状态（含确定性波形），不走真实流程。
    debugSet(next, opts = {}) {
      if (opts.model) model = normalizeModelState(opts.model);
      if (opts.transcript !== undefined) transcript = opts.transcript;
      if (opts.reply !== undefined) replyText = opts.reply;
      if (opts.error !== undefined) errorText = opts.error;
      cancelArmed = !!opts.cancelArmed;
      cancelWarn = !!opts.cancelWarn;
      drifted = !!opts.drifted;
      releaseGrace = !!opts.releaseGrace;
      if (opts.ttsMode !== undefined) ttsMode = normalizeTtsMode(opts.ttsMode);
      if (opts.notice !== undefined) noticeText = opts.notice;
      if (opts.listenStartedAt !== undefined) listenStartedAt = opts.listenStartedAt;
      if (opts.peakLevel !== undefined) peakLevel = opts.peakLevel;
      level = opts.level ?? (next === 'listening' ? 0.72 : next === 'speaking' ? 0.58 : 0);
      levelTarget = level;
      setState(next);
      cancelAnimationFrame(raf); // 冻结波形，截图可复现
      setBars();
    },
    debugResetModel() { adapter._resetModel?.(); return refreshModel(); },
  };
  globalThis.__saVoiceUi = handle;
  return handle;
}
