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
//
// 给装配层/D 线的接线点（本文件已暴露，装配只需调用）：
// - 主动出声：window.__saVoice.speak(text)（闸门在调用方，
//   见 greeting.proactiveSpeakGate；未知 ttsMode 应按不念）。
// - 主动出声停止（卡面「别念了」等）：window.__saVoice
//   .stopSpeaking()，幂等，朗读异步准备期调也生效（世代
//   作废，准备回来不许开口）；voice-ui 句柄同名方法
//   __saVoiceUi.stopSpeaking() 还会把 sheet 收回 ready，
//   卡面在聊天页时优先调 UI 句柄、兜底调门面。
// - 出声设备变化：facade.onAudioRouteChange(cb) 订阅
//   （cb(route)）；朗读中设备变化门面先自行停播再通知，
//   不等 UI 反应（耳机拔掉变外放是隐私事故，先停再说）。

import {
  createVoiceSession, createModelManager, wireVoiceEvents, subscribeVoiceEvents,
  voiceForPersona, levelFromRms, VOICE_MODELS, totalApproxBytes,
  VAD_SILENCE_MS,
} from '../modules/voice.js';
import {
  classifySentenceEmotion, avatarStateForEmotion,
} from '../modules/expression.js';

// 浏览器 Network Information API 粗判计量网络：cellular 才拦
// 大下载确认；wifi/ethernet 放行；读不到回 unknown（不拦、
// 不冒充 Wi-Fi，口径与 createModelManager 一致）。
// 朗读切句：原生 Kokoro 整句合成完才回调出声（实测单句
// RTF 约 2、首音延迟=整句合成时长），长回复整段合成首音
// 要等十几秒。按句末标点切分逐句送原生，第一句先出声、
// 后面边播边合成；无标点长句按长度硬切兜底。
/**
 * 朗读文本清洗：回复是 markdown 时不把强调/标题/代码符号和链接地址念出来。
 * 代码块整段跳过（念代码没意义且极长），行内代码保留内容，
 * 链接保留文字，图片 alt 保留，标题/引用/列表符号去掉，
 * emoji 与装饰符号去掉。清洗后为空 = 没有能朗读的文字，
 * 调用方明说失败，不假装读过。
 */
export function cleanSpeakText(text) {
  let t = String(text || '');
  t = t.replace(/```[\s\S]*?```/g, ' '); // 代码块不念
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1'); // 图片留 alt
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); // 链接留文字
  t = t.replace(/`([^`]+)`/g, '$1'); // 行内代码留内容
  t = t.replace(/^\s{0,3}#{1,6}\s+/gm, ''); // 标题
  t = t.replace(/^\s*>\s?/gm, ''); // 引用
  t = t.replace(/^\s*(?:[-*+]|\d+[.、)])\s+/gm, ''); // 列表
  t = t.replace(/(\*\*|__|~~|\*|_)/g, ''); // 强调符号
  t = t.replace(/https?:\/\/\S+/g, ''); // 裸链接不念地址
  // emoji/装饰符号不念（保留中英文、数字、常用标点）
  t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '');
  return t.replace(/\s+/g, ' ').trim();
}

export function splitSpeakSentences(text, maxLen = 60) {
  const clean = cleanSpeakText(text);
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
  onSegment = null, // 逐句情绪段回调 {emotion,state,text,index,total}
  getPresetId = () => '',
  confirmMetered = async () => false,
  networkType = () => detectNetworkType(),
  doc = globalThis.document, // 测试注入；切后台收口监听对象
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
  let preparePromise = null; // prepare 在途/结果缓存（下载后失效重备）
  let speakInterrupted = false; // 切句队列打断标志
  let speakGen = 0; // 朗读世代：新读/停止顶掉旧读，旧队列不再送句
  let speakActiveGen = 0; // 正在准备/朗读的世代（路由变化停播判定）
  let listenGen = 0; // 开听世代：取消/关 sheet 后异步启动回来立即停麦
  let listenOwner = 0; // 最近一次真正进原生开麦的世代（旧启动清理不许停新麦）
  const routeChangeCbs = new Set();
  const isHidden = () => !!doc?.hidden;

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
  // 停播/取消实现先于事件订阅定义：路由变化/切后台监听在
  // 门面对象组装完之前触发也不能踩空引用。
  function stopSpeakingImpl() {
    speakGen += 1;
    speakInterrupted = true;
    speakLevelCb = null;
    speakEndCb = null;
    try { bridge.stopSpeaking(); } catch { /* 原生已停 */ }
    if (session.state === 'speaking') session.cancel('interrupt');
  }
  function cancelListeningImpl() {
    listenGen += 1; // 作废在途开听，回来自停（listenOwner 不清：见 startListening）
    finalText = '';
    finalWaiter = null;
    partialCb = null;
    levelCb = null;
    session.cancel('user');
    // session 已 idle 但原生可能刚开麦（启动竞态）：直停原生兜底。
    try { bridge.stopListening(); } catch { /* 已停 */ }
  }

  subscribeVoiceEvents(bridge, (ev) => {
    if (!ev) return;
    if (ev.kind === 'vad') levelCb?.(levelFromRms(ev.rms));
    // 旧读电平不串到新读：回调带世代，过期直接丢。
    else if (ev.kind === 'level' && speakLevelCb?.gen === speakGen) {
      speakLevelCb.cb(levelFromRms(ev.rms));
    } else if (ev.kind === 'audio-route') {
      // 出声设备变了（耳机插拔/蓝牙断开）：朗读中先停播
      // 再通知 UI 明说，不赌新路由还是耳机（拔耳机变外放
      // 是隐私事故）。非朗读期只通知刷新明示小字。
      const route = ev.route === 'headset' || ev.headset === true
        ? 'headset' : ev.route === 'speaker' ? 'speaker' : 'unknown';
      if (speakActiveGen && speakActiveGen === speakGen) stopSpeakingImpl();
      for (const cb of [...routeChangeCbs]) {
        try { cb(route); } catch { /* 订阅方异常不拖垮事件流 */ }
      }
    }
  });
  // 切后台收口（idle 异步准备期也算）：开听/朗读还在
  // prepare 时切后台，世代作废，准备回来不许自己开麦/
  // 开口。旧实现只靠 voice-ui 在非 idle 态关 sheet，门面
  // 直调（主动出声等）与 idle 准备期都漏。
  const onVisibility = () => {
    if (!isHidden()) return;
    cancelListeningImpl();
    stopSpeakingImpl();
  };
  doc?.addEventListener?.('visibilitychange', onVisibility);
  session.subscribe((snap) => {
    if (snap.state === 'listening') partialCb?.(snap.partialText);
  });

  // 模型加载（下载就绪后、开麦/朗读前）。结果缓存；缺模型
  // 明说缺哪边，不假装能听/能说。prepare 拒绝（路径非法等）
  // 原样抛给 UI 人话展示。
  function ensurePrepared() {
    // 并发开听/朗读共用同一次 prepare：旧实现两个调用各
    // 发一次原生 prepare、后回的覆盖缓存，竞态面无谓变大。
    if (!preparePromise) {
      preparePromise = Promise.resolve(
        bridge.prepare({ vadSilenceMs: VAD_SILENCE_MS }))
        .catch((e) => { preparePromise = null; throw e; });
    }
    return preparePromise;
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
        preparePromise = null; // 新模型落盘，下次开麦/朗读重新 prepare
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
      // 后台不开麦：入口就拒，不进 prepare 异步准备期。
      if (isHidden()) {
        const e = new Error('App 在后台，不开麦；回到前台再按住说话');
        e.code = 'voice/background';
        throw e;
      }
      const gen = ++listenGen;
      const prep = await ensurePrepared();
      // 准备途中被取消/关 sheet/切后台：不许回来自己开麦。
      if (gen !== listenGen) return;
      if (isHidden()) {
        const e = new Error('App 在后台，不开麦；回到前台再按住说话');
        e.code = 'voice/background';
        throw e;
      }
      if (!prep?.asrReady) {
        throw new Error('识别模型还没下载好，先下载语音模型再开麦（打字不受影响）');
      }
      if (session.state !== 'idle') session.cancel('restart');
      finalText = '';
      partialCb = onPartial || null;
      levelCb = onLevel || null;
      session.startListening();
      listenOwner = gen; // 本世代接管原生麦（旧启动据此让路）
      try {
        await bridge.startListening({ vadSilenceMs: VAD_SILENCE_MS });
      } catch (e) {
        if (gen === listenGen) session.fail(e);
        throw e;
      }
      if (gen !== listenGen && listenOwner === gen) {
        // 原生开麦在途时被取消、且没有新一轮开听接管：刚开
        // 起来立刻停，不留活麦。已有新麦接管（双开麦旧启动
        // 迟到落地）绝不停——旧实现无条件 stopListening +
        // session.cancel，会把新麦掐死（评审 P2）。
        try { await bridge.stopListening(); } catch { /* 已停 */ }
        if (session.state === 'listening') session.cancel('stale-start');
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

    cancelListening: cancelListeningImpl,

    // 出声设备连接态（诚实口径）：原生只能测「连着耳机/
    // 没连耳机」，测不到媒体流当前实际走哪条（蓝牙连着
    // 但系统选了扬声器等情形存在）。'headset' 只表示连着
    // 耳机，UI 文案必须说「走哪条以系统为准」，不冒充
    // 「朗读走耳机」。旧包无 audioRoute 回 unknown 明说。
    async audioRoute() {
      return (await facade.audioRouteInfo()).connected;
    },
    async audioRouteInfo() {
      if (typeof bridge.audioRoute !== 'function') {
        return { connected: 'unknown', actualRouteKnown: false };
      }
      try {
        const r = await bridge.audioRoute();
        const route = typeof r === 'string' ? r : (r?.connected || r?.route);
        const connected = route === 'headset' || r?.headset === true
          ? 'headset' : route === 'speaker' ? 'speaker' : 'unknown';
        return {
          connected,
          // 原生若将来能回报实际路由（AudioTrack routed
          // device）才为 true；现在恒 false，不冒充测到。
          actualRouteKnown: r?.actualRouteKnown === true,
        };
      } catch { return { connected: 'unknown', actualRouteKnown: false }; }
    },
    // 出声设备变化订阅（原生 audio-route 事件）：朗读中
    // 门面已先停播，cb(route) 供 UI 明说/刷新小字。
    // 返回退订函数。
    onAudioRouteChange(cb) {
      if (typeof cb !== 'function') return () => {};
      routeChangeCbs.add(cb);
      return () => routeChangeCbs.delete(cb);
    },

    // 当前形象音色（UI 明示用谁的声音读；未知形象回落小桃
    // 且 fallback 明说，不冒充专属音色）。
    voiceInfo() {
      return voiceForPersona(getPresetId());
    },

    // 朗读回复：音色按当前形象选（voiceForPersona）。播完
    // onEnd；被打断/被新一句顶掉不调 onEnd（不冒充播完）。
    // 清洗后无可朗读文字/合成模型未就绪明说失败，不假成功。
    async speak(text, { onLevel, onEnd, onSegment: onSegCall } = {}) {
      // 先校验后占世代：空文本/纯代码符号明说失败，但绝不
      // 掐正在读的旧读（旧实现先 ++speakGen，空调用把旧读
      // 世代作废、队列停送，等于无声打断）。
      const sentences = splitSpeakSentences(text);
      if (!sentences.length) {
        const e = new Error('这条回复没有能朗读的文字（可能只有代码或符号）');
        e.code = 'voice/tts-failed';
        throw e;
      }
      // 后台不开口：主动出声等直调在后台一律不念，并停掉
      // 可能还在响的旧读（切后台监听漏网时的兜底）。
      if (isHidden()) {
        stopSpeakingImpl();
        return { interrupted: true, voice: null, reason: 'background' };
      }
      // 世代在校验后、await 前同步占位（准备途中点停止/
      // 新读顶掉，回来照样开口串话的旧病不复发）。
      const gen = ++speakGen;
      speakActiveGen = gen;
      const prep = await ensurePrepared().catch((e) => {
        if (speakActiveGen === gen) speakActiveGen = 0;
        throw e;
      });
      if (gen !== speakGen) {
        if (speakActiveGen === gen) speakActiveGen = 0;
        return { interrupted: true, voice: null };
      }
      if (isHidden()) { // 准备途中切后台：回来不开口
        if (speakActiveGen === gen) speakActiveGen = 0;
        return { interrupted: true, voice: null, reason: 'background' };
      }
      if (!prep?.ttsReady) {
        if (speakActiveGen === gen) speakActiveGen = 0;
        const e = new Error('合成模型还没下载好，现在只能看文字回复');
        e.code = 'voice/models-missing';
        throw e;
      }
      const voice = voiceForPersona(getPresetId());
      if (session.state === 'listening' || session.state === 'speaking') {
        session.cancel('speak'); // 新一句顶掉旧态（原生 speak 同口径）
      }
      speakLevelCb = onLevel ? { gen, cb: onLevel } : null;
      speakEndCb = onEnd || null;
      speakInterrupted = false;
      session.beginSpeaking();
      try {
        // 逐句送原生（切句理由见 splitSpeakSentences）：任一
        // 句被打断/被新读顶掉即停队列，不再送后面的句子。
        let interrupted = false;
        for (let i = 0; i < sentences.length; i++) {
          const sentence = sentences[i];
          if (speakInterrupted || gen !== speakGen) { interrupted = true; break; }
          // 逐句表情：播哪句切哪张脸（回调抛错不掐朗读）
          const segCb = onSegCall || onSegment;
          if (typeof segCb === 'function') {
            const emotion = classifySentenceEmotion(sentence);
            try {
              segCb({
                emotion, state: avatarStateForEmotion(emotion),
                text: sentence, index: i, total: sentences.length,
              });
            } catch { /* 表情回调失败不挡出声 */ }
          }
          // eslint-disable-next-line no-await-in-loop
          const r = await bridge.speak({
            text: sentence,
            voice: voice.voice, sid: voice.sid,
            speed: voice.speed, pitch: voice.pitch,
          });
          if (r?.interrupted || speakInterrupted || gen !== speakGen) {
            interrupted = true; break;
          }
        }
        if (!interrupted && gen === speakGen) {
          if (session.state === 'speaking') session.speakingDone();
          speakEndCb?.();
        }
        return { interrupted, voice };
      } catch (e) {
        // 旧读失败不许把新读的状态机打回 idle。
        if (gen === speakGen && session.state === 'speaking') {
          session.cancel('tts-error');
        }
        throw e;
      } finally {
        if (speakActiveGen === gen) speakActiveGen = 0;
        if (gen === speakGen) {
          speakLevelCb = null;
          speakEndCb = null;
        }
      }
    },

    // 打断：停播 + 状态机回 idle。thinking 态也调得（回复
    // 还没回来就打断时，UI 不再朗读，聊天请求本身不取消）。
    // D 线卡面「停止主动出声」直接调这里（幂等）。
    stopSpeaking: stopSpeakingImpl,
    isSpeaking: () => !!speakActiveGen && speakActiveGen === speakGen,

    // 拆门面（切账号/测试）：摘切后台监听、停麦停播。
    destroy() {
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      routeChangeCbs.clear();
      cancelListeningImpl();
      stopSpeakingImpl();
    },
  };
  return facade;
}
