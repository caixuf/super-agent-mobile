// 语音 spike 集成收口：把 modules/voice.js 的状态机 + 模型下载
// 管理器适配成 voice-ui.js 认的 window.__saVoice 门面形状
// （getModelState/downloadModel/startListening/stopListening/
// speak/stopSpeaking）。装配层（assembly.js）只在真桥在场时
// 挂载；无桥不挂，UI 自动走 mock 演示并明说，不冒充真语音。
//
// 分工：原生桥（VoicePlugin）管录音/推理/播放/落盘；
// createVoiceSession 管听/想/说状态机与判停/打断；
// createModelManager 管逐模型下载编排；本文件只做形状适配
// 与事件转发，不复制任何一层的逻辑。

import {
  createVoiceSession, createModelManager, wireVoiceEvents, subscribeVoiceEvents,
  voiceForPersona, levelFromRms, VOICE_MODELS, totalApproxBytes,
  VAD_SILENCE_MS,
} from '../modules/voice.js';

// 浏览器 Network Information API 粗判计量网络：cellular 才拦
// 大下载确认；wifi/ethernet 放行；读不到回 unknown（不拦、
// 不冒充 Wi-Fi，口径与 createModelManager 一致）。
// 朗读切句：原生 Kokoro 整句合成完才回调出声（实测单句
// RTF 约 2、首音延迟=整句合成时长），长回复整段合成首音
// 要等十几秒。按句末标点切分逐句送原生，第一句先出声、
// 后面边播边合成；无标点长句按长度硬切兜底。
export function splitSpeakSentences(text, maxLen = 60) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const parts = clean.match(/[^。！？!?；;…]+[。！？!?；;…]*/g) || [clean];
  const out = [];
  for (const part of parts) {
    let rest = part.trim();
    while (rest.length > maxLen) {
      const cut = Math.max(rest.lastIndexOf('，', maxLen), rest.lastIndexOf(',', maxLen));
      const at = cut > maxLen / 2 ? cut + 1 : maxLen;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) out.push(rest);
  }
  return out.filter(Boolean);
}

export function detectNetworkType(nav = globalThis.navigator) {
  const type = nav?.connection?.type;
  if (type === 'cellular') return 'cellular';
  if (type === 'wifi' || type === 'ethernet') return 'wifi';
  return 'unknown';
}

// 管理器逐模型快照 -> UI 单条模型状态。体积以原生回报为准，
// 缺报时回落清单约数（totalBytes 在管理器内已做此回落）。
export function aggregateModelState(snapshot = {}) {
  const rows = VOICE_MODELS.map(m => snapshot[m.id] || { state: 'missing' });
  const sizeBytes = rows.reduce(
    (s, r, i) => s + (Number(r.totalBytes) || VOICE_MODELS[i].approxBytes), 0);
  const downloadedBytes = rows.reduce((s, r, i) => {
    const total = Number(r.totalBytes) || VOICE_MODELS[i].approxBytes;
    return s + Math.min(Number(r.downloadedBytes) || 0, total);
  }, 0);
  const status = rows.every(r => r.state === 'ready') ? 'ready'
    : rows.some(r => r.state === 'downloading' || r.state === 'verifying')
      ? 'downloading'
      : rows.some(r => r.state === 'failed') ? 'error' : 'missing';
  return {
    status,
    sizeBytes: sizeBytes || totalApproxBytes(),
    downloadedBytes: status === 'ready' ? sizeBytes : downloadedBytes,
    progress: sizeBytes > 0 ? Math.min(1, downloadedBytes / sizeBytes) : 0,
  };
}

/**
 * createVoiceFacade({ bridge, getPresetId, confirmMetered, networkType })
 * bridge: Capacitor.Plugins.Voice（voiceBridgeOrNull 探测结果），
 *         为 null 返回 null（装配层据此不挂 __saVoice）。
 * getPresetId: () -> 当前形象 presetId（音色表选声，缺省小桃）。
 * confirmMetered: (message) -> Promise<boolean> 蜂窝大下载确认，
 *         缺省拒绝（不擅自用流量，明说原因抛给 UI）。
 */
export function createVoiceFacade({
  bridge = null,
  getPresetId = () => '',
  confirmMetered = async () => false,
  networkType = () => detectNetworkType(),
} = {}) {
  if (!bridge) return null;

  const session = createVoiceSession({ bridge });
  const models = createModelManager({ bridge });

  let finalText = '';
  let finalWaiter = null;
  let partialCb = null;
  let levelCb = null;
  let speakLevelCb = null;
  let speakEndCb = null;
  let prepared = null; // prepare 结果缓存（模型下载后失效重备）
  let speakInterrupted = false; // 切句队列打断标志

  wireVoiceEvents(bridge, session, {
    onFinal: (text) => {
      finalText = text;
      finalWaiter?.(text);
      finalWaiter = null;
    },
  });
  // 电平直通 UI（session 只在 speech 帧 notify，律动要每帧）；
  // partial 以 session 快照为准（feedPartial 已过滤非 listening 帧）。
  // 真机 addListener 同步回 {remove} 非 Promise，必须经归一
  // helper 订阅，直接 .catch 链式调用会在装配期同步抛错。
  subscribeVoiceEvents(bridge, (ev) => {
    if (!ev) return;
    if (ev.kind === 'vad') levelCb?.(levelFromRms(ev.rms));
    else if (ev.kind === 'level') speakLevelCb?.(levelFromRms(ev.rms));
  });
  session.subscribe((snap) => {
    if (snap.state === 'listening') partialCb?.(snap.partialText);
  });

  // 模型加载（下载就绪后、开麦/朗读前）。结果缓存；缺模型
  // 明说缺哪边，不假装能听/能说。prepare 拒绝（路径非法等）
  // 原样抛给 UI 人话展示。
  async function ensurePrepared() {
    if (!prepared) {
      prepared = await bridge.prepare({ vadSilenceMs: VAD_SILENCE_MS });
    }
    return prepared;
  }

  const facade = {
    kind: 'core',
    session,
    models,

    async getModelState() {
      const snap = models.getSnapshot();
      // 下载中不对账：原生 modelStatus 只看落盘（半成品报
      // paused），会把管理器 downloading 态冲掉。
      const busy = Object.values(snap).some(
        e => e.state === 'downloading' || e.state === 'verifying');
      // 对账失败（原生 modelStatus 拒绝等）不拖垮打开界面：
      // 按内存态/清单约数回报 missing，UI 照常给下载引导，
      // 真下载时再把原生错误人话摆出来，不静默假装已就绪。
      if (!busy) {
        try { await models.refresh(); }
        catch (e) { console.error('[voice] 模型状态对账失败，按未下载引导', e); }
      }
      return aggregateModelState(models.getSnapshot());
    },

    // UI 一键下载：管理器顺序下三模型，进度聚合回 UI；
    // 蜂窝大体积先经 confirmMetered 确认，拒绝明说不下。
    async downloadModel({ onProgress } = {}) {
      const unsub = models.subscribe(
        snap => onProgress?.(aggregateModelState(snap)));
      try {
        let r = await models.ensure({ networkType: networkType() });
        if (!r.ok && r.reason === 'metered') {
          const ok = await confirmMetered(r.message);
          if (!ok) throw new Error('已取消：移动网络下没下载语音模型，连 Wi-Fi 后再下');
          r = await models.ensure({ networkType: networkType(), allowMetered: true });
        }
        if (!r.ok) throw r.error || new Error(r.readiness?.message || '语音模型没下载完');
        prepared = null; // 新模型落盘，下次开麦/朗读重新 prepare
        return aggregateModelState(models.getSnapshot());
      } finally { unsub(); }
    },

    async cancelDownload() {
      const snap = models.getSnapshot();
      await Promise.all(VOICE_MODELS
        .filter(m => snap[m.id]?.state === 'downloading')
        .map(m => models.cancel(m.id)));
    },

    async startListening({ onPartial, onLevel } = {}) {
      const prep = await ensurePrepared();
      if (!prep?.asrReady) {
        throw new Error('识别模型还没下载好，先下载语音模型再开麦（打字不受影响）');
      }
      if (session.state !== 'idle') session.cancel('restart');
      finalText = '';
      partialCb = onPartial || null;
      levelCb = onLevel || null;
      session.startListening();
      try {
        await bridge.startListening({ vadSilenceMs: VAD_SILENCE_MS });
      } catch (e) {
        session.fail(e);
        throw e;
      }
    },

    // 松开：停录后等原生 final 事件（尾音 flush 的残句也走
    // final）；VAD 已提前判停时 finalText 已在手，直接回。
    // 超时回已识别的 partial，不编造、也不无限等。
    async stopListening() {
      try { await bridge.stopListening(); } catch { /* 原生已停 */ }
      if (finalText) return { text: finalText };
      const partial = session.getSnapshot().partialText;
      const text = await Promise.race([
        new Promise(res => { finalWaiter = res; }),
        new Promise(res => setTimeout(() => res(''), 1500)),
      ]);
      finalWaiter = null;
      if (session.state === 'listening') session.cancel('stop-timeout');
      return { text: text || partial || '' };
    },

    cancelListening() {
      finalText = '';
      finalWaiter = null;
      session.cancel('user');
    },

    // 朗读回复：音色按当前形象选（voiceForPersona，未知形象
    // 回落小桃并在返回值明说 fallback）。播完 onEnd；被打断
    // 不调 onEnd（UI 打断路径自己关 sheet，不冒充播完）。
    async speak(text, { onLevel, onEnd } = {}) {
      const prep = await ensurePrepared();
      if (!prep?.ttsReady) {
        throw new Error('合成模型还没下载好，现在只能看文字回复');
      }
      const voice = voiceForPersona(getPresetId());
      if (session.state === 'listening' || session.state === 'speaking') {
        session.cancel('speak'); // 新一句顶掉旧态（原生 speak 同口径）
      }
      speakLevelCb = onLevel || null;
      speakEndCb = onEnd || null;
      speakInterrupted = false;
      session.beginSpeaking();
      try {
        // 逐句送原生（切句理由见 splitSpeakSentences）：任一
        // 句被打断即停队列，不再送后面的句子。
        let interrupted = false;
        for (const sentence of splitSpeakSentences(text)) {
          if (speakInterrupted) { interrupted = true; break; }
          // eslint-disable-next-line no-await-in-loop
          const r = await bridge.speak({
            text: sentence,
            voice: voice.voice, sid: voice.sid,
            speed: voice.speed, pitch: voice.pitch,
          });
          if (r?.interrupted || speakInterrupted) { interrupted = true; break; }
        }
        if (!interrupted) {
          if (session.state === 'speaking') session.speakingDone();
          speakEndCb?.();
        }
        return { interrupted, voice };
      } catch (e) {
        if (session.state === 'speaking') session.cancel('tts-error');
        throw e;
      } finally {
        speakLevelCb = null;
        speakEndCb = null;
      }
    },

    // 打断：停播 + 状态机回 idle。thinking 态也调得（回复
    // 还没回来就打断时，UI 不再朗读，聊天请求本身不取消）。
    stopSpeaking() {
      speakInterrupted = true;
      try { bridge.stopSpeaking(); } catch { /* 原生已停 */ }
      if (session.state === 'speaking') session.cancel('interrupt');
    },
  };
  return facade;
}
