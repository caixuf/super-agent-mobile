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

export const VOICE_UI_STATES = Object.freeze([
  'idle', 'guide', 'downloading', 'ready', 'listening',
  'thinking', 'speaking', 'error',
]);

// 与 modules/voice.js 模型清单对齐的约数：VAD 2MB + ASR 42MB + TTS 125MB。
// 真核心接入后体积以 getModelState() 回报为准，此值仅 mock 演示用。
const MOCK_MODEL_BYTES = 253 * 1024 * 1024; // 与真清单总量同量级（实测约 253MB）
const MOCK_MODEL_KEY = 'sa_voice_mock_model_v1';
const HOLD_MS = 240; // 长按阈值：短于此为点按（打开 sheet），达到即开听
const CANCEL_SLIDE_PX = 72; // 按住上滑超过此距离 = 松开取消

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
          evt.speakLevel = opts.onLevel || null;
          evt.speakEnd = opts.onEnd || null;
          return bridgeShaped ? speak({ text }) : speak(text, opts);
        }
      : async () => { throw new Error('语音核心未提供朗读入口'); },
    stopSpeaking: stopSpeaking || (() => {}),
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
      const levelTimer = levelWave(onLevel, 0.5);
      const ms = Math.min(9000, Math.max(1600, String(text || '').length * 180));
      speakTimer = later(() => { stopTimer(levelTimer); onEnd?.(); }, ms);
      this._speakLevelTimer = levelTimer;
      this._speakOnEnd = onEnd;
    },
    stopSpeaking() {
      if (speakTimer) { stopTimer(speakTimer); speakTimer = null; }
      if (this._speakLevelTimer) stopTimer(this._speakLevelTimer);
    },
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
 *          isBusy?()->boolean, adapter?（测试注入） }
 * onTranscript 返回回复文本时进入「说」态朗读；返回 null 且为真核心时
 * 不朗读（回复文本回传归聊天层接线，UI 不编造）；mock 时用演示回复走完三态。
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
  let interrupted = false;
  let raf = 0;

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
  const downloadBtn = el('button', 'voice-btn voice-btn--primary');
  downloadBtn.type = 'button';
  const interruptBtn = el('button', 'voice-btn voice-btn--interrupt');
  interruptBtn.type = 'button';
  interruptBtn.textContent = '打断';
  const cancelBtn = el('button', 'voice-btn voice-btn--ghost');
  cancelBtn.type = 'button';
  const retryBtn = el('button', 'voice-btn voice-btn--primary');
  retryBtn.type = 'button';
  retryBtn.textContent = '再试一次';
  actions.append(holdBtn, downloadBtn, interruptBtn, retryBtn, cancelBtn);

  const demoNote = el('p', 'voice-demo-note',
    isMock ? '演示识别 · 语音核心未接入，识别与朗读均为模拟' : '');
  demoNote.hidden = !isMock;

  sheet.append(closeBtn, orbWrap, status, transcriptEl, wave, guide, hint, actions, demoNote);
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

  function render() {
    overlay.hidden = state === 'idle';
    sheet.dataset.state = state;
    micBtn.classList.toggle('is-listening', state === 'listening');
    const sizeText = formatModelSize(model.sizeBytes);
    const show = (node, on) => { node.hidden = !on; };

    show(guide, state === 'guide' || state === 'downloading');
    show(wave, ['ready', 'listening', 'speaking'].includes(state));
    show(holdBtn, state === 'ready');
    show(downloadBtn, state === 'guide' && !isUnavailable);
    show(interruptBtn, state === 'thinking' || state === 'speaking');
    show(retryBtn, state === 'error');
    show(cancelBtn, ['guide', 'downloading', 'ready', 'listening', 'error'].includes(state));
    thinkDots.hidden = state !== 'thinking';
    orbMic.hidden = state === 'thinking' || state === 'speaking';
    orbSpeak.hidden = state !== 'speaking';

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
      status.textContent = `${name()}在听`;
      transcriptEl.textContent = transcript || '按住下面的按钮，说句话试试';
      transcriptEl.classList.toggle('is-placeholder', !transcript);
      hint.textContent = '松开发送 · 上滑取消';
      cancelBtn.textContent = '关闭';
    } else if (state === 'listening') {
      status.textContent = cancelArmed ? '松开取消' : '正在听你说…';
      transcriptEl.textContent = transcript || '说吧，我听着呢';
      transcriptEl.classList.toggle('is-placeholder', !transcript);
      hint.textContent = cancelArmed ? '现在松开，这句就不发了' : '松开发送 · 上滑取消';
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
      hint.textContent = '想插话就点打断';
    } else if (state === 'error') {
      status.textContent = errorTitle;
      transcriptEl.textContent = errorText || '刚才没识别到声音，再说一次试试。';
      transcriptEl.classList.remove('is-placeholder');
      hint.textContent = '';
      cancelBtn.textContent = '关闭';
    }
    setBars();
  }
  function setState(next) {
    state = next;
    render();
    if (next === 'listening' || next === 'speaking') startLevelLoop();
  }

  // ---------- 流程 ----------
  async function refreshModel() {
    try { model = normalizeModelState(await adapter.getModelState()); }
    catch { model = normalizeModelState({ status: 'missing', sizeBytes: model.sizeBytes }); }
    return model;
  }

  async function openSheet() {
    if (destroyed) return;
    interrupted = false;
    await refreshModel();
    if (model.status === 'downloading') setState('downloading');
    else if (model.status !== 'ready') setState('guide');
    else setState('ready');
  }

  function closeSheet() {
    if (state === 'listening') { try { adapter.cancelListening(); } catch { /* 已停 */ } }
    if (state === 'speaking') { try { adapter.stopSpeaking(); } catch { /* 已停 */ } }
    level = 0; levelTarget = 0; cancelArmed = false;
    setState('idle');
  }

  async function startDownload() {
    setState('downloading');
    try {
      const done = await adapter.downloadModel({
        onProgress: (p) => { model = normalizeModelState(p); if (state === 'downloading') render(); },
      });
      model = normalizeModelState(done || { status: 'ready', sizeBytes: model.sizeBytes });
      transcript = '';
      setState('ready');
      status.textContent = '下载好啦，按住说话';
    } catch (e) {
      if (state !== 'downloading') return; // 用户已取消并离开
      errorTitle = '下载没完成';
      errorText = humanVoiceError(e, '模型没下载下来，检查网络后再试，打字聊天不受影响。');
      setState('error');
    }
  }

  async function beginListening() {
    if (props.isBusy?.()) {
      errorTitle = '稍等一下';
      errorText = '上一条还在回复，等它说完再用语音，或者先打字。';
      setState('error');
      return;
    }
    await refreshModel();
    if (model.status !== 'ready') { setState(model.status === 'downloading' ? 'downloading' : 'guide'); return; }
    transcript = '';
    cancelArmed = false;
    interrupted = false;
    setState('listening');
    try {
      await adapter.startListening({
        onPartial: (text) => { transcript = String(text || ''); if (state === 'listening') render(); },
        onLevel: (v) => { levelTarget = Math.min(1, Math.max(0, Number(v) || 0)); },
      });
    } catch (e) {
      errorTitle = '没能开始听';
      errorText = humanVoiceError(e, '没能开始听，可以检查麦克风权限，或先打字。');
      setState('error');
    }
  }

  async function finishListening() {
    if (state !== 'listening') return;
    if (cancelArmed) {
      try { adapter.cancelListening(); } catch { /* 已停 */ }
      cancelArmed = false;
      transcript = '';
      setState('ready');
      return;
    }
    let text = transcript.trim();
    try {
      const r = await adapter.stopListening();
      text = String((typeof r === 'string' ? r : r?.text) || text).trim();
    } catch (e) {
      errorTitle = '没听清';
      errorText = humanVoiceError(e, '识别没完成，再说一次试试。');
      setState('error');
      return;
    }
    if (!text) {
      errorTitle = '没听清';
      errorText = '刚才没识别到声音，靠近一点再说一次试试。';
      setState('error');
      return;
    }
    transcript = text;
    interrupted = false;
    setState('thinking');
    let reply = null;
    try {
      reply = await props.onTranscript?.(text);
    } catch (e) {
      if (!interrupted) {
        errorTitle = '没发出去';
        errorText = humanVoiceError(e, '这句没发出去，可以打字重试。');
        setState('error');
      }
      return;
    }
    if (interrupted || destroyed) return;
    if (typeof reply !== 'string' || !reply.trim()) {
      reply = isMock ? adapter.mockReply : null;
    }
    if (!reply) { closeSheet(); return; } // 真核心但聊天层未回传文本：不编造朗读
    replyText = reply.trim();
    setState('speaking');
    try {
      await adapter.speak(replyText, {
        onLevel: (v) => { levelTarget = Math.min(1, Math.max(0, Number(v) || 0)); },
        onEnd: () => { if (state === 'speaking' && !interrupted) setTimeout(closeSheet, 500); },
      });
    } catch (e) {
      if (!interrupted) {
        errorTitle = '没能读出来';
        errorText = humanVoiceError(e, '回复没能读出来，文字回复已经在聊天里了。');
        setState('error');
      }
    }
  }

  function interrupt() {
    interrupted = true;
    if (state === 'speaking') { try { adapter.stopSpeaking(); } catch { /* 已停 */ } }
    // thinking 态打断只关 UI：已发出的聊天请求不在本层取消（聊天层自有停止生成）。
    closeSheet();
  }

  // ---------- 按住手势（composer 麦克风钮 + sheet 大钮共用） ----------
  function bindHold(button, { tapOpensSheet }) {
    let holdTimer = 0;
    let startY = 0;
    let holding = false;
    let holdFired = false;
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      holding = true;
      holdFired = false;
      startY = e.clientY;
      try { button.setPointerCapture?.(e.pointerId); } catch { /* 合成/已失效指针不阻塞长按 */ }
      holdTimer = setTimeout(() => {
        holdFired = true;
        beginListening();
      }, HOLD_MS);
    }, { signal });
    button.addEventListener('pointermove', (e) => {
      if (!holding || state !== 'listening') return;
      const armed = startY - e.clientY > CANCEL_SLIDE_PX;
      if (armed !== cancelArmed) { cancelArmed = armed; render(); }
    }, { signal });
    const release = () => {
      if (!holding) return;
      holding = false;
      clearTimeout(holdTimer);
      if (holdFired) finishListening();
      else if (tapOpensSheet) openSheet();
    };
    button.addEventListener('pointerup', release, { signal });
    button.addEventListener('pointercancel', () => {
      holding = false;
      clearTimeout(holdTimer);
      if (state === 'listening') {
        cancelArmed = true;
        finishListening();
      }
    }, { signal });
    button.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    // 键盘可达：Enter/空格触发 click（无 pointer 序列）时切换听/停。
    button.addEventListener('click', (e) => {
      if (e.detail !== 0) return; // 鼠标/触摸 click 已由 pointer 流程处理
      if (state === 'listening') finishListening();
      else if (tapOpensSheet && state === 'idle') openSheet();
      else beginListening();
    }, { signal });
  }
  bindHold(micBtn, { tapOpensSheet: true });
  bindHold(holdBtn, { tapOpensSheet: false });

  downloadBtn.addEventListener('click', startDownload, { signal });
  interruptBtn.addEventListener('click', interrupt, { signal });
  retryBtn.addEventListener('click', () => {
    if (model.status !== 'ready') openSheet();
    else setState('ready');
  }, { signal });
  cancelBtn.addEventListener('click', () => {
    if (state === 'downloading') {
      try { adapter.cancelDownload(); } catch { /* 已停 */ }
      setState('guide');
    } else if (state === 'listening') {
      cancelArmed = true;
      finishListening();
    } else closeSheet();
  }, { signal });
  closeBtn.addEventListener('click', closeSheet, { signal });
  scrim.addEventListener('click', () => {
    if (state !== 'listening') closeSheet();
  }, { signal });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state !== 'idle') closeSheet();
  }, { signal });

  render();
  refreshModel().then(() => { if (state !== 'idle') render(); });

  const handle = {
    adapterKind: adapter.kind,
    open: openSheet,
    close: closeSheet,
    getState: () => state,
    update(next = {}) {
      if (next.assistantName !== undefined) assistantName = next.assistantName || '';
      if (state !== 'idle') render();
    },
    destroy() {
      destroyed = true;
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
