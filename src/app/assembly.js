// 组件装配与发送编排（评审 M1/M2/M3）：CSS 全部由 index.html 静态 <link>
// 按固定顺序加载，此处不再 fetch 探活/动态注入；组件 JS 懒 import，失败走
// 壳错误占位可重试。toast/confirm 单份走 C12 states，输入栏单份走 C06。
import { toast, confirmDialog } from '../components/states.js';
import { visionSupport } from '../modules/providers.js';
import { themeMeta } from '../components/app-shell.js';
import { createProps, ROUTE_DEPS } from './props.js';
import { createUpdateRouter, editingInScreen } from './update-router.js';
import { computeCounts, readLocalTasks } from './counts.js';
import { coalesceChatStream } from './stream-coalesce.js';
import { mountVoiceUi, createUnavailableVoiceAdapter } from './voice-ui.js';
import { createVoiceFacade } from './voice-facade.js';
import { voiceBridgeOrNull, validateVoicePlugin } from '../modules/voice.js';
import { clearTraces as securityClearTraces, secureStore, privateModeGateState } from '../modules/security.js';
import { avatarStore, imageToSquareDataUrl, MAX_IMAGE_DATA_URL } from '../modules/avatar.js';
import { emotion } from '../modules/emotion.js';
import { parseChatIntent, createChatToolExecutor } from '../modules/chat-tools.js';
import { createMoments, scenePrompt } from '../modules/moments.js';
import { anchorCandidates } from '../modules/identity-anchor.js';
import { createIntimacy, clearPersonaTraces } from '../modules/persona.js';
import { setAppIcon } from '../modules/app-icon.js';
import { createProactive } from '../modules/proactive.js';
import { createGreeting, formatGreetingLedger, proactiveSpeakGate } from '../modules/greeting.js';
import { loadJealousy, loadThread, appendProactiveMessage } from '../modules/chat-threads.js';
import { showGreetingCard } from '../components/greeting-card.js';
import { readContext } from '../modules/context-signals.js';
import {
  generateAvatarImages, estimateAvatarSetCost, imageGenCapability,
} from '../modules/image-gen.js';
import { createToolLayer, deriveAvatarState } from '../modules/tool-layer.js';
import { lineGen } from '../modules/line-gen.js';
import { createPhoneControl } from '../modules/phone-control.js';
import {
  createDefaultLocalLlm, readLocalLlmPref, routeChatWithLocalFallback,
} from '../modules/local-llm.js';

const REGISTRY = {
  home: { file: 'components/home.js', mounts: ['mountHome'] },
  chat: { file: 'components/chat-stream.js', mounts: ['mountChatStream', 'mountChat'] },
  memory: { file: 'components/memory-panel.js', mounts: ['mountMemoryPanel', 'mountMemory'] },
  tasks: { file: 'components/tasks.js', mounts: ['mountTasks'] },
  me: { file: 'components/settings.js', mounts: ['mountSettings', 'mountMe'] },
  secretary: { file: 'components/secretary.js', mounts: ['mountSecretary'] },
  connect: { file: 'components/connect.js', mounts: ['mountConnect'] },
  avatar: { file: 'components/avatar-picker.js', mounts: ['mountAvatarPicker'] },
  'user-avatar': { file: 'components/avatar-picker.js', mounts: ['mountAvatarPicker'] },
  moments: { file: 'components/moments.js', mounts: ['mountMoments'] },
};

export function createAssembly(ctx) {
  const {
    store, getShell, memory, embedState, llm, chatStreamRaw, chatWithToolsRaw = null,
    chatCompleteRaw = null,
    // 规则抽取按档 admit（R3 收口）：detailed 带 source 档位；旧签名
    // extractByRules 注入仅作测试缝兼容（包装为 chat-rule 档），生产走 detailed。
    extractByRulesDetailed = ctx.extractByRules
      ? (t) => (ctx.extractByRules(t) || []).map((text) => ({ text, source: 'chat-rule' }))
      : null,
    sync, connect, secretary, parseCaptureIntent, applyTheme,
    // 测试注入缝（缺省真实现）：清痕后端 / drain / 时钟
    clearTracesBackend = securityClearTraces,
    drainSecretary = null, nowFn = () => Date.now(),
  } = ctx;
  const handles = {};
  const loading = {};
  let composerHandle = null;
  let voiceHandle = null;
  let hostCache = { tasks: [], pending: [], at: 0 };
  let hostRefreshing = false;
  let secretaryPerms = null;

  // 台词大模型生成层（line-gen）：全 App 台词走用户 BYOK 模型
  // 按人设+情绪+场景现生成，模板仅离线/失败兜底并明说来源。
  // 私密模式不生成（文案不出站）；没填 key/闸未知同样兜底。
  lineGen.configure({
    complete: typeof chatCompleteRaw === 'function' ? chatCompleteRaw : null,
    canGenerate: () => {
      if (llm.privateMode || llm.privateModeUnknown) return { ok: false, reason: 'private' };
      if (!llm.configured) return { ok: false, reason: 'no-model' };
      return true;
    },
    contextFor: (personaId) => {
      let moodLabel = '';
      try { moodLabel = emotion.snapshot(personaId).moodLabel; } catch { /* 读不到不编 */ }
      let title = '';
      try { title = createIntimacy({}).get(personaId).title; } catch { /* 同上 */ }
      return { moodLabel, title };
    },
  });
  const generateLine = (args) => lineGen.generate(args);
  // 微台词池后台预生成（胶囊/回执/首页问候同步取句不等模型）
  const refreshMicroLines = () => {
    try {
      const a = avatarStore.currentAssistant();
      void lineGen.refreshMicro(a.presetId, avatarStore.getIntimacy());
    } catch { /* 刷新失败保留旧缓存/兜底 */ }
  };

  // 主动关怀（P0-③）：信号→审议→闸门→投递，默认关；投递走原生
  // 低打扰渠道 postCare，无原生桥回落 App 内 toast（明说不假装系统通知）。
  const proactive = ctx.proactive || createProactive({
    generateLine,
    deliver: async ({ id, signal, title, body }) => {
      const native = globalThis.Capacitor?.Plugins?.Secretary;
      if (native?.postCare) {
        // 唯一 id：多条主动通知不互相覆盖（旧版 id=signal 单槽）
        const r = await native.postCare({ id: id || signal, title, body });
        if (r && r.posted === false) throw new Error('通知权限未授予');
        return 'native';
      }
      toast(`${title}：${body}`);
      return 'in-app';
    },
  });
  // 本地情境四路（日历/短信/天气/位置）：逐项同意才读，权限没给的
  // 路 status 明说、不产信号；私密态不读；读失败回 null 不拦其余。
  async function readCareContext() {
    const privGate = (() => { try { return privateModeGateState().state !== 'off'; } catch { return true; } })();
    if (privGate) return null;
    try {
      const sig = proactive.settings().signals;
      if (!sig.calendar && !sig.sms && !sig.weather && !sig.place) return null;
      return await readContext({
        native: globalThis.Capacitor?.Plugins?.Secretary,
        sources: { calendar: sig.calendar, sms: sig.sms, weather: sig.weather, place: sig.place },
        geofences: secretary.listGeofences?.() || [],
        lastPlaceEvent: secretary.lastPlaceEvent?.() || null,
      });
    } catch { return null; }
  }

  // 主动开口（进 App/回前台/沉默/情绪/时段）：App 内卡片，默认开
  // 设置可关；频率闸+静默在 greeting 模块，情境只用已授权信号+
  // 本地提醒+情绪。tick 是前台周期评估（沉默/情绪/时段），不读
  // 本地情境四路（省电+少读数据），只用时钟/情绪/久未聊。
  const greeting = ctx.greeting || createGreeting({ generateLine });

  // 主动消息落聊天流：卡片/通知只是入口，话进对应 bot 线程持久化，
  // 点开看上下文可回复。私密/未确证 fail-closed 不落；聊天组件
  // 在场走 appendExternal（内存+落盘一致），不在场直写她的线程。
  function persistProactive({ personaId, id, text, at, kind }) {
    if (llm.privateMode || llm.privateModeUnknown) return { added: false, reason: 'private' };
    try {
      const viaChat = handles.chat?.appendExternal?.({ personaId, id, text, at, kind });
      if (viaChat) return viaChat;
      return appendProactiveMessage(localStorage, personaId,
        { id, text, at, kind }, { allowPersist: true });
    } catch (e) {
      console.warn('[app] 主动消息落聊天流失败', e?.message || e);
      return { added: false, reason: 'persist-failed' };
    }
  }

  // 主动出声适配（B 线 TTS 接口 window.__saVoice.speak，voice-facade）：
  // 闸门在 greeting.proactiveSpeakGate（开关默认关/TTS 手动不念/
  // 静默不念/私密不念/后台不念）；无 TTS 桥明说 reason 不假装出声。
  function maybeSpeakProactive(body) {
    let ttsMode = null;
    try { ttsMode = localStorage.getItem('sa_voice_tts_mode_v1'); } catch { /* 读不到按 auto 缺省口径，speak 开关仍是主闸 */ }
    const gate = proactiveSpeakGate({
      speakEnabled: greeting.settings().speak,
      ttsMode,
      inQuiet: greeting.ledger(avatarStore.currentAssistant().presetId).inQuiet,
      privateMode: llm.privateMode || llm.privateModeUnknown,
      foreground: typeof document === 'undefined' || !document.hidden,
    });
    if (!gate.speak) return gate;
    const speak = globalThis.__saVoice?.speak;
    if (typeof speak !== 'function') return { speak: false, reason: 'no-tts-bridge' };
    try {
      Promise.resolve(speak(body)).catch((e) =>
        console.warn('[app] 主动出声失败（文字已在聊天里）', e?.message || e));
    } catch (e) {
      console.warn('[app] 主动出声失败（文字已在聊天里）', e?.message || e);
      return { speak: false, reason: 'tts-failed' };
    }
    return gate;
  }

  // 一键暂停今天：问候卡+主动通知一起停，原生预约取消，跨日自动恢复。
  function pauseProactiveToday() {
    greeting.pauseToday();
    proactive.pauseToday();
    scheduleCareWake(); // nextWake 暂停态回 null → 原生预约取消
    toast('好，今天她不再主动找你了，明天自动恢复');
  }

  // App 被杀期间原生预约触发的关怀：回前台/启动取出落聊天流。
  // 私密态 fail-closed：待触发账直接丢弃，不把私密期的话落进记录。
  function drainCareWake() {
    try {
      if (llm.privateMode || llm.privateModeUnknown) { proactive.dropPendingWake(); return null; }
      const wake = proactive.drainFiredWake();
      if (!wake) return null;
      persistProactive({
        personaId: wake.personaId, id: wake.id, text: wake.body,
        at: wake.fireAt, kind: wake.signal,
      });
      return wake;
    } catch (e) {
      console.warn('[app] 预约关怀落聊天流失败', e?.message || e);
      return null;
    }
  }

  let greetingEvaluating = false;
  async function maybeGreet(trigger = 'boot') {
    drainCareWake();
    if (greetingEvaluating || llm.privateMode || llm.privateModeUnknown) return null;
    if (!greeting.settings().enabled) return null;
    greetingEvaluating = true;
    try {
      const context = trigger === 'tick' ? null : await readCareContext();
      let reminders = [];
      try {
        reminders = (secretary.listReminders?.() || [])
          .map(r => ({ title: r.title, at: r.nextFire }));
      } catch { /* 秘书未 load 本轮无提醒情境 */ }
      const a = avatarStore.currentAssistant();
      let emo = null;
      try { emo = emotion.snapshot(a.presetId || 'xiaotao'); } catch { /* 情绪读不到不编 */ }
      const decision = await greeting.evaluateAsync({
        trigger, context, reminders, emotion: emo, emotionMood: emo?.moodLabel || '',
        persona: a.presetId, mode: avatarStore.getIntimacy(),
        lastChatAt: proactive.state(a.presetId).lastChatAt, // 久未聊归当前 bot
      });
      if (decision.greet) {
        // 先落聊天流再出卡：9 秒收起只是入口消失，话在记录里
        persistProactive({
          personaId: decision.personaId || a.presetId, id: decision.id,
          text: decision.body, at: decision.at, kind: decision.triggerKind,
        });
        showGreetingCard({
          name: decision.title, avatarSrc: a.src, body: decision.body,
          chips: decision.chips,
          foot: formatGreetingLedger(greeting.ledger(a.presetId)),
          onTap: () => { location.hash = '#/chat'; },
          onPause: pauseProactiveToday,
        });
        maybeSpeakProactive(decision.body);
      }
      return decision;
    } catch (e) {
      console.warn('[app] 主动问候评估失败（本轮跳过）', e?.message || e);
      return null;
    } finally { greetingEvaluating = false; }
  }

  let careEvaluating = false;
  async function evaluateCare(taskEvent = null) {
    if (careEvaluating || !proactive.settings().enabled || llm.privateMode || llm.privateModeUnknown) return null;
    careEvaluating = true;
    await drainSecretaryNow(); // 先收围栏/捕获事件，位置情境才有新事件
    try {
      let reminders = [];
      try {
        reminders = (secretary.listReminders?.() || [])
          .map(r => ({ id: r.id, title: r.title, at: r.nextFire, status: r.status }));
      } catch { /* 秘书未 load 时本轮无提醒信号，不编造 */ }
      const context = await readCareContext();
      const decision = await proactive.evaluate({
        reminders, taskEvent, context,
        foreground: typeof document !== 'undefined' && !document.hidden,
        persona: avatarStore.currentAssistant().presetId,
        mode: avatarStore.getIntimacy(),
        emotion: (() => { try { return emotion.snapshot(avatarStore.currentAssistant().presetId); } catch { return null; } })(),
      });
      if (decision.send) {
        // 通知只是入口：这句话同时落进她的聊天流，点开能回复
        persistProactive({
          personaId: decision.personaId, id: decision.id,
          text: decision.body, at: decision.at, kind: decision.signal,
        });
        maybeSpeakProactive(decision.body);
      }
      scheduleCareWake();
      return decision;
    } catch (e) {
      console.warn('[app] 主动关怀评估失败（本轮跳过）', e?.message || e);
      return null;
    } finally { careEvaluating = false; }
  }

  // 原生预约：App 被杀后 idle/催睡到点也发（文案预约时预生成）
  function scheduleCareWake() {
    const native = globalThis.Capacitor?.Plugins?.Secretary;
    if (!native?.scheduleCare) return;
    if (llm.privateMode || llm.privateModeUnknown) {
      proactive.dropPendingWake();
      native.scheduleCare({ fireAt: 0 }).catch(() => {});
      return;
    }
    // 预约文案也走大模型现生成（App 被杀后原生直接投递这句），
    // 失败回落模板；异步不挡评估主链。
    void (async () => {
      try {
        const wake = await proactive.nextWakeAsync({
          persona: avatarStore.currentAssistant().presetId,
          mode: avatarStore.getIntimacy(),
        });
        if (llm.privateMode || llm.privateModeUnknown) { proactive.dropPendingWake(); return; }
        if (wake) {
          // 文案先记账：App 被杀触发后回 App 落聊天流；通知 id 唯一不覆盖旧条
          proactive.noteScheduledWake(wake, avatarStore.currentAssistant().presetId);
          await native.scheduleCare({
            id: `wake-${wake.signal}-${wake.fireAt}`,
            fireAt: wake.fireAt, title: wake.title, body: wake.body,
          });
        } else {
          proactive.dropPendingWake();
          await native.scheduleCare({ fireAt: 0 });
        }
      } catch { /* 预约失败不影响 App 内评估 */ }
    })();
  }

  const router = createUpdateRouter({
    getRoute: () => store.get().route,
    isEditing: route => editingInScreen(document, route),
  });

  // 异步来源 force 统一入口（R6 条件 5）：主机/权限/drain/清痕刷新都
  // 是异步落点，用户可能正点屏内按钮——传 screenEl + deferFrame 延
  // 一帧 deliver，click 先落不被重渲染吞；relatedTarget 传当前焦点
  // （屏内按钮聚焦时 router 同样延帧，iOS 不聚焦时靠 deferFrame 兜）。
  // 生产 force 不许再裸传 {force:true} 同步 deliver。
  function flushForce(route) {
    return router.flushRoute(route, {
      force: true,
      deferFrame: true,
      relatedTarget: document.activeElement ?? null,
      screenEl: document.querySelector(`#screen-${route}`),
    });
  }

  // 流式期间关 role=log 的 aria-live，完成后恢复（M10 读屏不逐 token 刷）。
  const setStreamingLive = streaming => {
    const log = document.querySelector('#screen-chat [role="log"]');
    if (log) log.setAttribute('aria-live', streaming ? 'off' : 'polite');
  };
  // 本地模型（local-llm）：桥在场才有真推理。大模型永远优先，
  // 本地小模型只离线兜底（断网/云端未配/云端网络失败零字时，
  // routeChatWithLocalFallback 单源判定，兜底 toast 明说不静默）。
  // 桥探测懒重试：装配时 Capacitor 插件可能还没注入，首次
  // 用到/进设置页时再探，探到真桥后缓存（manager 状态不丢）。
  let localLlmCache = null;
  const getLocalLlm = () => {
    if (!localLlmCache?.bridge) localLlmCache = createDefaultLocalLlm();
    return localLlmCache;
  };
  const localLlm = {
    get manager() { return getLocalLlm().manager; },
    get bridge() { return getLocalLlm().bridge; },
    enabled: () => readLocalLlmPref().enabled,
  };
  // 真机验收/设置页兜底入口（与 __saVoice/__xiaotaoPhoneControl 同例）
  globalThis.__xiaotaoLocalLlm = localLlm;
  const localChat = (pref) => (messages, onDelta, options = {}) =>
    getLocalLlm().manager.chatStream(messages, onDelta, {
      ...options,
      modelId: pref.modelId,
      personaId: avatarStore.currentAssistant().presetId,
      mode: avatarStore.getIntimacy(),
    });
  const fallbackToast = (reason) => toast(
    reason === 'offline' ? '现在离线，先用手机本地小模型陪你聊（回复会短一些）'
      : reason === 'unconfigured' ? '云端模型还没配，先用手机本地小模型陪你聊'
        : '云端连不上，先用手机本地小模型顶一下（回复会短一些）');
  const routeOpts = () => {
    const pref = readLocalLlmPref();
    return {
      pref,
      online: navigator.onLine !== false,
      cloudConfigured: !!llm.configured,
      localChat: localChat(pref),
      onFallback: fallbackToast,
    };
  };
  const chatStreamRouted = async (messages, onDelta, options = {}) => {
    const r = await routeChatWithLocalFallback({
      ...routeOpts(), cloudChat: chatStreamRaw, messages, onDelta, options,
    });
    return r.text;
  };
  // 工具循环传输同口径路由：云端优先带工具；兜底走本地纯文本
  // （toolCalls 空，小模型不跑工具协议、不假装派单）。
  const chatWithToolsRouted = chatWithToolsRaw ? async (messages, onDelta, options = {}) => {
    let cloudRes = null;
    const r = await routeChatWithLocalFallback({
      ...routeOpts(),
      cloudChat: async (m, d, o) => {
        cloudRes = await chatWithToolsRaw(m, d, o);
        return cloudRes?.text || '';
      },
      messages, onDelta, options,
    });
    return r.via === 'cloud'
      ? (cloudRes || { text: r.text, toolCalls: [] })
      : { text: r.text, toolCalls: [] };
  } : null;
  const chatStream = coalesceChatStream(chatStreamRouted, { onStreamingChange: setStreamingLive });
  // 工具层（A 方案）：小桃前台+后端纯能力层。回执推形象状态到壳层；
  // 连上自动冲断连队列。私密闸与 connect 同源（llm.memoryWritePaused
  // 含私密+闸未知 fail-closed）。
  let avatarHoldUntil = 0;
  const syncAvatar = (holdMs = 0) => {
    if (holdMs) avatarHoldUntil = Date.now() + holdMs;
    const st = toolLayer.avatarState({ chatStreaming: store.get().chatBusy === true });
    if (store.get().avatarState !== st) store.set({ avatarState: st });
  };
  // 操控手机 L1+L2：原生桥运行时探测（非安卓/未注册则执行器明说降级）；
  // 确认优先原生悬浮确认（目标 App 前台时 App 内弹窗看不见），否则 App 内确认框。
  const phoneNative = globalThis.Capacitor?.Plugins?.PhoneControl || null;
  const phoneControl = createPhoneControl({
    native: phoneNative,
    confirm: async ({ title, detail, tier }) => {
      if (phoneNative?.confirmAction) {
        // 原样回 {approved, reason}：服务未开/未连时确认框根本弹不出来，
        // 执行器据 reason 说清去开服务，不误报「用户未同意」。
        const r = await phoneNative.confirmAction({ title, detail });
        return { approved: r?.approved === true, reason: r?.reason || '' };
      }
      return confirmDialog({ title, body: detail, okLabel: '同意', cancelLabel: '不要',
        danger: tier === 'irreversible' });
    },
    onEvent: (e) => { if (e.avatar) store.set({ avatarState: e.avatar }); },
  });
  phoneNative?.addListener?.('emergencyStop', () => phoneControl.emergencyStop());
  // 会话开启入口挂全局供设置页/聊天驱动调用（显式会话，用户同意后开）。
  globalThis.__xiaotaoPhoneControl = phoneControl;
  const toolLayer = createToolLayer({
    connect,
    phoneControl,
    personaName: () => themeMeta(store.get().theme).name,
    personaId: () => avatarStore.currentAssistant().presetId,
    personaMode: () => avatarStore.getIntimacy(),
    isPrivatePaused: () => llm.memoryWritePaused === true,
    onReceipt: (r) => {
      // 回执只触发重算（deriveAvatarState 优先级），不直接覆盖状态
      if (r.type === 'done') { store.set({ avatarState: 'happy' }); avatarHoldUntil = Date.now() + 4000; }
      else if (['failed', 'unknown'].includes(r.type)) { store.set({ avatarState: 'sorry' }); avatarHoldUntil = Date.now() + 8000; }
      else if (r.type === 'needs-you') { store.set({ avatarState: 'attention' }); avatarHoldUntil = Date.now() + 30000; }
      else syncAvatar();
      if (['done', 'failed', 'unknown', 'needs-you'].includes(r.type)) {
        const hold = avatarHoldUntil - Date.now();
        setTimeout(() => { if (Date.now() >= avatarHoldUntil) syncAvatar(); }, hold + 100);
      }
    },
  });
  connect.subscribe?.(() => {
    if (connect.state === 'connected') void toolLayer.flushQueue();
    if (Date.now() >= avatarHoldUntil) syncAvatar();
  });
  if (connect.state === 'connected') void toolLayer.flushQueue();

  // 聊天驱动配置真接线（v1.1）：本地规则解析命中即真执行+回执，
  // 界面经 avatarStore 订阅即变（app.js 单源回流）；生成类先过
  // 费用确认弹窗（confirmDialog），未确认绝不调生图。未命中返回
  // null 走正常聊天。执行器 deps 全是真入口，不假成功。
  const compressGenerated = async (dataUrl) => {
    if (typeof dataUrl !== 'string' || !dataUrl) return '';
    if (dataUrl.length <= MAX_IMAGE_DATA_URL && /^data:image\//.test(dataUrl)) {
      try { return await imageToSquareDataUrl(dataUrl); } catch { return dataUrl; }
    }
    return imageToSquareDataUrl(dataUrl);
  };
  // 她的朋友圈：亲密度加分单源落 persona；升级记 pending 庆祝动态
  // （频率闸内顺延补发）；私密闸读 llm.privateMode 单一真相源。
  const moments = createMoments({
    generateLine,
    onGain: (personaId, delta) => {
      const r = createIntimacy({}).add(personaId, delta);
      if (r.leveledUp) moments.queueCelebrate(personaId, r.levelName);
      refreshAll();
    },
  });
  const momentsCtx = () => {
    const a = avatarStore.currentAssistant();
    return {
      personaId: a.presetId, mode: avatarStore.getIntimacy(),
      image: a.heroSrc || a.src || '',
      privateMode: !!llm.privateMode || !!llm.privateModeUnknown,
    };
  };
  // 场景生图（默认开、设置可关、约 ¥0.143/张）：发帖先落预设图，
  // 后台按场景+人设一致性 prompt 走用户 MiniMax H3-Image 生成，
  // 成功回填、失败明说 fallback 保预设图；私密/不支持不调用不扣费。
  let sceneGenBusy = false;
  async function maybeSceneImage(post) {
    if (!post || sceneGenBusy || clearing) return;
    const snap = moments.snapshot();
    if (!snap.sceneImage || llm.privateMode || llm.privateModeUnknown) return;
    const cfg = { ...(llm?.cfg || {}), privateMode: !!llm.privateMode };
    if (!imageGenCapability(cfg).supported || !cfg.key) return;
    sceneGenBusy = true;
    moments.markGenerating(post.id);
    try {
      const referenceImages = await anchorReferenceImages(post.personaId);
      const r = await generateAvatarImages({
        cfg, count: 1, aspectRatio: '4:3', referenceImages,
        prompt: scenePrompt(post.personaId, post.scene,
          { kind: post.kind, mode: avatarStore.getIntimacy(),
            sceneText: post.sceneText || '',
            hasReference: referenceImages.length > 0 }),
      });
      const raw = r.images?.[0]?.dataUrl || '';
      const compressed = raw ? await compressGenerated(raw).catch(() => raw) : '';
      moments.attachSceneImage(post.id, compressed,
        compressed ? 'generated' : 'fallback');
    } catch (e) {
      moments.attachSceneImage(post.id, '', 'fallback');
      console.warn('[app] 朋友圈场景生图失败，回落预设图', e?.message || e);
    } finally {
      sceneGenBusy = false;
      refreshAll();
    }
  }
  const afterMomentPost = (r) => {
    if (r?.ok && r.post) { void maybeSceneImage(r.post); refreshAll(); }
    return r;
  };
  // 触发探测：情绪高点 / 纪念日（记忆事实日期命中）/ 日程节点
  // （提醒 30 分钟内）；任务完成与亲密度升级走事件入队。
  function detectMomentEvent() {
    const a = avatarStore.currentAssistant();
    try {
      const today = new Date();
      const md = `${today.getMonth() + 1}月${today.getDate()}日`;
      const hit = (memory.list?.() || []).find(i =>
        /纪念日|生日/.test(i.text || '') && (i.text || '').includes(md));
      if (hit) return { type: 'anniversary', title: '今天是个值得纪念的日子' };
    } catch { /* 记忆读不到不编纪念日 */ }
    try {
      const due = (secretary.listReminders?.() || [])
        .map(r => ({ title: r.title, at: r.nextFire }))
        .filter(r => Number.isFinite(r.at) && r.at > Date.now()
          && r.at <= Date.now() + 30 * 60e3)
        .sort((x, y) => x.at - y.at)[0];
      if (due) return { type: 'schedule', title: `「${due.title}」快开始啦` };
    } catch { /* 秘书未 load 无日程信号 */ }
    try {
      const s = emotion.snapshot(a.presetId || 'xiaotao');
      if (s.mood === 'happy' && s.pleasure >= 0.55) {
        return { type: 'emotion-high', mood: s.moodLabel };
      }
    } catch { /* 情绪读不到不触发 */ }
    return null;
  }
  const momentsApi = {
    snapshot: () => moments.snapshot(),
    setAuto: on => moments.setAuto(on),
    setSceneImage: on => moments.setSceneImage(on),
    toggleLike: id => moments.toggleLike(id),
    comment: (id, text) => clearing
      ? { ok: false, reason: 'clearing', message: '正在清痕，稍后再评论。' }
      : moments.commentAsync(id, text, {
        ...momentsCtx(),
        mood: (() => { try { return emotion.snapshot(avatarStore.currentAssistant().presetId).moodLabel; } catch { return ''; } })(),
      }),
    remove: id => moments.remove(id),
    postNow: async () => clearing
      ? { ok: false, reason: 'clearing', message: '正在清痕，稍后再发。' }
      : afterMomentPost(await moments.postAsync({
        ...momentsCtx(), source: 'manual',
        mood: (() => { try { return emotion.snapshot(avatarStore.currentAssistant().presetId).moodLabel; } catch { return ''; } })(),
      })),
    maybeAuto: async () => {
      if (clearing) return { ok: false, reason: 'clearing' };
      try {
      let mood = '';
      try {
        mood = emotion.snapshot(avatarStore.currentAssistant().presetId).moodLabel;
      } catch { /* 情绪读不到场景按类型选 */ }
      return afterMomentPost(await moments.maybeAutoAsync({
        ...momentsCtx(), event: detectMomentEvent(), mood,
      }));
      } catch (e) {
        console.warn('[app] 朋友圈自动发失败（本轮跳过）', e?.message || e);
        return { ok: false, reason: 'error' };
      }
    },
    markSeen: () => moments.markSeen(avatarStore.currentAssistant().presetId),
  };
  // 私密态确证（llm 水合）后补发当前形象动态：启动时 unknown 闸
  // 挡住的首条不在朋友圈留下旧形象署名顶在最前。
  try {
    llm.ready?.then(() => {
      try { momentsApi.maybeAuto(); refreshMicroLines(); refreshAll(); } catch { /* 不挡启动 */ }
    });
  } catch { /* ready 缺失走进屏/回前台补发 */ }
  // 生图 cfg 选源：当前聊天模型不支持生图（如本地 glimmer）时，
  // 从已保存模型档案里找 MiniMax 国内的 key 生图——发照片不该
  // 因为聊天切了本地模型就哑火。私密模式照常 fail-closed，
  // 费用确认弹窗明示走 MiniMax。找不到才回当前 cfg 明说原因。
  const imageGenCfg = () => {
    const cfg = { ...(llm?.cfg || {}) };
    if (typeof llm?.privateMode === 'boolean') cfg.privateMode = llm.privateMode;
    if (cfg.privateMode) return cfg;
    if (imageGenCapability(cfg).supported && cfg.key) return cfg;
    const saved = (Array.isArray(cfg.profiles) ? cfg.profiles : [])
      .find((p) => p?.key && imageGenCapability(p).supported);
    return saved ? { ...saved, privateMode: false } : cfg;
  };
  // 形象固定化锚点加载（identity-anchor 单源）：canonical 当前
  // 形象图 > modern 预设 hero > fallback 预设 avatar，双锚走
  // edits 防漂移；预设图是 assets 路径，fetch 本地资产转 dataUrl
  // 并按 src 缓存。读不到的锚跳过，全读不到回 [] 靠身份子句
  // 描述锚定，不拦生图、不假装一致。发照片与朋友圈场景图共用。
  const anchorRefCache = new Map();
  const loadAnchorRef = async (src) => {
    if (!src) return '';
    if (src.startsWith('data:image/')) return src;
    if (anchorRefCache.has(src)) return anchorRefCache.get(src);
    try {
      const blob = await (await fetch(src)).blob();
      const raw = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('reference read failed'));
        r.readAsDataURL(blob);
      });
      const dataUrl = await compressGenerated(raw).catch(() => raw);
      if (dataUrl.startsWith('data:image/')) {
        anchorRefCache.set(src, dataUrl);
        return dataUrl;
      }
    } catch { /* 资产读不到跳过该锚 */ }
    return '';
  };
  const anchorReferenceImages = async (personaId) => {
    const refs = [];
    for (const src of anchorCandidates(personaId, avatarStore.currentAssistant())) {
      const dataUrl = await loadAnchorRef(src);
      if (dataUrl && !refs.includes(dataUrl)) refs.push(dataUrl);
    }
    return refs.slice(0, 2);
  };
  const photoReferenceImages = async () =>
    anchorReferenceImages(avatarStore.currentAssistant().presetId);
  const chatToolExecutor = createChatToolExecutor({
    avatar: {
      setPreset: id => avatarStore.setPreset(id),
      setCustom: async (dataUrl, meta) => {
        const imgs = meta?.images?.length ? meta.images : [{ dataUrl }];
        const srcs = [];
        for (const img of imgs) {
          const raw = typeof img === 'string' ? img : img?.dataUrl || '';
          if (raw) srcs.push(await compressGenerated(raw));
        }
        if (!srcs.length) throw new Error('生成图没存上：图片数据不可用');
        avatarStore.addGenerated(srcs, { prompt: meta?.description || '', select: true });
      },
      setUserAvatar: async dataUrl =>
        avatarStore.setUserGenerated(await compressGenerated(dataUrl)),
      setUserName: name => avatarStore.setUserName(name),
      setTheme: theme => applyTheme(theme),
      setIcon: icon => setAppIcon(icon),
      setAnimationEnabled: enabled => {
        try { localStorage.setItem('sa_animation_v1', enabled ? 'on' : 'off'); } catch { /* 存不下也先切本次 */ }
        store.set({ animationEnabled: !!enabled });
      },
    },
    persona: {
      getCurrent: () => ({
        id: avatarStore.currentAssistant().presetId,
        mode: avatarStore.getIntimacy(),
      }),
      setMode: mode => avatarStore.setIntimacy(mode),
      // 不传 setPersona：setPreset 已内同步人设（avatar 单源），防双写
    },
    imageGen: {
      generateAvatarImages,
      estimateAvatarSetCost,
      capability: imageGenCapability,
      get cfg() { return imageGenCfg(); },
    },
    photo: { referenceImages: photoReferenceImages },
    secretary,
    moments: {
      post: async ({ kind, text, scene }) => clearing
        ? { ok: false, reason: 'clearing', message: '正在清痕，稍后再发。' }
        : afterMomentPost(await moments.postAsync({ ...momentsCtx(), kind, text, sceneText: scene || '', source: 'chat' })),
    },
    readClipboard: async () => {
      if (!navigator.clipboard?.readText) throw new Error('clipboard unavailable');
      return navigator.clipboard.readText();
    },
    confirm: info => confirmDialog(info.tool === 'send_photo' ? {
      title: '发照片？',
      body: `走 MiniMax 生图给你发 ${info.count} 张我现在的照片${info.args?.scene ? `（${info.args.scene}）` : ''}，约 ¥${info.costCny}`
        + '（1K 按张估算，实际以供应商账单为准）。确认后立即生成并计费，照片只存手机本地。',
      okLabel: '确认发', cancelLabel: '先不发',
    } : {
      title: '确认生成？',
      body: `生成 ${info.count} 张「${info.args?.description || ''}」，约 ¥${info.costCny}`
        + '（1K 按张估算，实际以供应商账单为准）。确认后立即调用并计费，图片只存手机本地。',
      okLabel: '确认生成', cancelLabel: '先不生成',
    }),
  });
  // 回执契约：纯文本回 string；带图（send_photo）回
  // {text, images:[dataUrl]}，聊天层落本地图片仓进气泡。
  const handleChatTool = async (text) => {
    const intent = parseChatIntent(text);
    if (!intent) return null;
    const r = await chatToolExecutor.execute(intent);
    return r.images?.length ? { text: r.receipt, images: r.images } : r.receipt;
  };

  const propsFor = createProps({
    store,
    navigate: route => getShell().navigate(route),
    refreshAll, refreshHost, refreshSecretaryPerms,
    sendText, toast, confirmDlg: confirmDialog, applyTheme, clearTraces,
    memory, llm, sync, connect, secretary, parseCaptureIntent, chatStream,
    chatWithTools: chatWithToolsRouted, toolLayer, localLlm,
    getHostCache: () => hostCache,
    resetHostCache: () => { hostCache = { tasks: [], pending: [], at: 0 }; },
    getSecretaryPerms: () => secretaryPerms,
    chatTool: handleChatTool, moments: momentsApi,
  });

  function refreshCounts() {
    let s = { active: 0, candidate: 0 };
    try { s = memory.stats(); } catch (e) { console.error('[app] memory.stats failed', e); }
    const counts = computeCounts({
      memoryActive: s.active, memoryCandidate: s.candidate,
      tasks: readLocalTasks(localStorage),
      momentsUnread: moments.unreadCount(avatarStore.currentAssistant().presetId),
    });
    const cur = store.get().counts;
    if (Object.keys(counts).some(k => counts[k] !== cur[k])) store.set({ counts });
  }
  function refreshEnv() {
    const embed = { ready: !!embedState.ready, error: embedState.error || null };
    const cur = store.get().embed;
    // 已保存配置 ≠ 当前生效（R4 体验 P1）：私密模式无本地端点时
    // llm.configured=false（生效态拒绝远程），但用户填的配置还在。
    // UI 必须分开读这两个状态，禁止把私密暂停说成「未填/还没接」。
    let cfg = {};
    try { cfg = llm.cfg || {}; } catch { cfg = {}; }
    const llmSavedConfigured = !!llm.configured
      || !!(cfg.base && cfg.model && cfg.key);
    // writePause 等值守卫（R4 工程 P2-6）：memoryWritePauseInfo 每读
    // 新建对象，不守卫则 store 按引用恒通知、shell/router 空转。
    // reason 尾巴「，记忆写入已暂停」剥掉：modeBar/健康度模板自带
    // 前缀，不剥就是同义重复（R4 体验 P2-1）。
    const rawPause = llm.memoryWritePauseInfo || null;
    const nextPause = rawPause ? {
      paused: !!rawPause.paused, kind: rawPause.kind || null,
      reason: rawPause.reason
        ? String(rawPause.reason).replace(/[，；]记忆写入已暂停$/, '') : null,
      recovery: rawPause.recovery || null,
    } : null;
    const curPause = store.get().writePause;
    const pauseSame = JSON.stringify(curPause || null) === JSON.stringify(nextPause);
    store.set({
      online: navigator.onLine,
      llmConfigured: !!llm.configured,
      llmSavedConfigured,
      privateMode: !!llm.privateMode,
      modelName: llmSavedConfigured ? (cfg.model || null) : null,
      // 写入暂停状态透传（R3 P1）：modeBar 渲染在 app-shell，状态先通到 store
      ...(pauseSame ? {} : { writePause: nextPause }),
      syncConfigured: !!sync.configured,
      localLlmEnabled: readLocalLlmPref().enabled,
      connectState: connect.state,
      ...(embed.ready === cur.ready && embed.error === cur.error ? {} : { embed }),
    });
  }
  // 吃醋联动（默认关）：切走形象且刚聊过，上一位在朋友圈吃醋
  // 发一条；只感知切换事件，不读对方私密对话。
  let lastPresetId = avatarStore.currentAssistant().presetId;
  function checkJealousySwitch() {
    const cur = avatarStore.currentAssistant().presetId;
    const prev = lastPresetId;
    lastPresetId = cur;
    if (!prev || prev === cur) return;
    // bot 为中心：换人后新 bot 按自己的账主动问候（本时段问候过/
    // 间隔内被 greeting 闸挡下，不刷屏）；上一位吃醋仍默认关。
    maybeGreet('switch');
    refreshMicroLines();
    try {
      if (!loadJealousy(localStorage).enabled) return;
      if (llm.privateMode || llm.privateModeUnknown) return;
      const thread = loadThread(localStorage, prev, cur);
      const lastAt = thread.at(-1)?.at || 0;
      if (Date.now() - lastAt > 2 * 3600e3) return;
      moments.queueEvent(prev, 'jealous', '');
      momentsApi.maybeAuto();
    } catch { /* 吃醋联动失败不挡切换 */ }
  }
  function refreshAll() { checkJealousySwitch(); refreshEnv(); refreshCounts(); }

  async function refreshHost() {
    if (hostRefreshing || connect.state !== 'connected') return;
    hostRefreshing = true;
    try {
      const [t, p] = await Promise.all([connect.listTasks(), connect.pendingTasks()]);
      const hadCache = hostCache.at > 0;
      const prevPending = new Set(hostCache.pending.map(x => x.id));
      const fresh = p.tasks.filter(x => !prevPending.has(x.id));
      // 后台任务完成信号：上轮未终态、本轮 done 的任务喂主动关怀
      const prevStatus = new Map(hostCache.tasks.map(x => [x.id, x.status]));
      const justDone = hadCache
        ? t.tasks.find(x => x.status === 'done' && prevStatus.get(x.id) !== 'done')
        : null;
      hostCache = { tasks: t.tasks, pending: p.tasks, at: Date.now() };
      if (justDone) {
        evaluateCare({ id: justDone.id, title: justDone.title, status: 'done' });
        try {
          moments.queueEvent(avatarStore.currentAssistant().presetId,
            'task-done', `「${String(justDone.title || '一件事').slice(0, 40)}」办完啦`);
          momentsApi.maybeAuto();
        } catch { /* 朋友圈事件失败不挡任务刷新 */ }
      }
      // 需要你推送（App 内）：新出现的待拍板项即时通知，不等用户进连接页
      if (fresh.length && hadCache) {
        toast(`主机有 ${fresh.length} 件事需要你：${String(fresh[0].title || '待确认').slice(0, 40)}`,
          { type: 'warn' });
      }
      store.set({ hostPending: p.tasks.length });
      refreshCounts();
      flushForce('connect');
    } catch (e) {
      console.warn('[app] 主机任务拉取失败（保留缓存）', e?.message || e);
    } finally { hostRefreshing = false; }
  }

  async function refreshSecretaryPerms() {
    try {
      const list = await secretary.permissionStatus();
      secretaryPerms = list.map(p => ({
        key: p.id === 'notification-listener' ? 'notification-access' : p.id,
        status: p.status === 'granted' ? 'granted' : p.status === 'denied' || p.status === 'blocked' ? 'denied'
          : p.status === 'unavailable' ? 'unavailable' : 'prompt',
      }));
      flushForce('secretary');
    } catch { /* 权限状态读不到时组件按未申请展示，不编造已授权 */ }
  }

  async function ensureComponent(route, force = false) {
    if (handles[route]) { router.flushRoute(route); return handles[route]; }
    if (loading[route]) return loading[route];
    const reg = REGISTRY[route];
    const shell = getShell();
    shell.setScreenState(route, 'loading');
    loading[route] = (async () => {
      try {
        const mod = await import(`../${reg.file}${force ? `?retry=${Date.now()}` : ''}`);
        const mount = reg.mounts.map(n => mod[n]).find(f => typeof f === 'function');
        if (!mount) throw new Error(`${reg.file} 没有导出契约 mount 函数`);
        const screen = document.querySelector(`#screen-${route}`);
        screen.replaceChildren();
        handles[route] = mount(screen, propsFor(route)) || {};
        router.register(route, handles[route], () => propsFor(route), ROUTE_DEPS[route] || []);
        shell.setScreenState(route, 'ready');
        refreshAll();
        return handles[route];
      } catch (e) {
        console.error(`[app] ${route} 装配失败`, e);
        shell.setScreenState(route, 'error', {
          error: e?.message || String(e),
          onRetry: () => ensureComponent(route, true),
        });
        return null;
      } finally { delete loading[route]; }
    })();
    return loading[route];
  }

  async function ensureComposer() {
    try {
      const mod = await import('../components/composer.js');
      const mountEl = document.querySelector('#composerMount');
      mountEl.replaceChildren();
      composerHandle = mod.mountComposer(mountEl, {
        theme: store.get().theme, busy: store.get().chatBusy,
        placeholder: composerPlaceholder(),
        onSend: (text, images) => sendText(text, images),
        onAttachError: (msg) => toast(msg),
        visionNote: (() => { const eff = llm.effectiveCfg || {}; const vs = visionSupport(eff.providerId, eff.model);
          return vs.supported === true ? `图片只存手机本地，发送时发给 ${eff.model || '你配置的模型'} 识图`
            : vs.supported === false ? vs.note
            : `当前模型识图未实测，可试发；图片只存手机本地，发送时发给 ${eff.model || '你配置的模型'}`; })(),
      }) || {};
      // 语音 spike 集成：真桥在场（App 内 Voice 插件齐全）才把
      // 状态机+下载管理器门面挂 window.__saVoice，UI 走真实现
      // （模型未下载打开即下载引导）；原生无桥（旧包）给说明
      // 入口，网页无桥不注入麦钮。
      // 识别文本走同一条 sendText 链路，回复文本经 onTranscript
      // 返回值回传 UI 朗读；打断由 UI 经门面 stopSpeaking 停播。
      // 语音装配失败只降级语音、明说，不拖垮输入栏。
      try {
        const bridge = voiceBridgeOrNull();
        if (bridge && !window.__saVoice) {
          window.__saVoice = createVoiceFacade({
            bridge,
            getPresetId: () => avatarStore.currentAssistant().presetId,
            confirmMetered: message => confirmDialog({
              title: '用移动网络下载？', body: message,
              okLabel: '用流量下载', cancelLabel: '连 Wi-Fi 再下',
            }),
          });
        }
        const voiceProps = {
          assistantName: store.get().assistant?.name || '',
          isBusy: () => store.get().chatBusy,
          onTranscript: async text => sendText(text),
        };
        if (bridge) {
          voiceHandle = mountVoiceUi(document.querySelector('#voiceMount'), voiceProps);
        } else if (globalThis.Capacitor?.isNativePlatform?.()) {
          // 原生平台却无真桥 = 旧安装包没带 Voice 插件（或方法
          // 不齐）：入口照常给，打开明说更新 App，不注入假聆听/
          // 假下载，也不静默没钮让用户以为语音被砍了。网页版
          // 无桥仍不注入（禁止假入口，评审 P0）。
          console.error('[app] 原生平台无 Voice 桥，缺方法',
            validateVoicePlugin(globalThis.Capacitor?.Plugins?.Voice).missing);
          voiceHandle = mountVoiceUi(document.querySelector('#voiceMount'), {
            ...voiceProps,
            adapter: createUnavailableVoiceAdapter(
              '这个安装包还没有语音功能，更新 App 后就能按住说话了。'),
          });
        }
      } catch (e) {
        console.error('[app] voice-ui 装配失败', e);
        // 装配失败也留诚实入口：点麦钮打开说明页（重启/更新），
        // 不只剩一句 toast 后入口消失；说明页都挂不上才 toast。
        try {
          // 清掉半挂载残留（overlay/麦钮），再挂说明页不叠层。
          document.querySelectorAll('.voice-overlay, .voice-mic')
            .forEach(n => n.remove());
          voiceHandle = mountVoiceUi(document.querySelector('#voiceMount'), {
            assistantName: store.get().assistant?.name || '',
            adapter: createUnavailableVoiceAdapter(
              '语音界面刚才没打开，重启 App 再试；还不行就更新 App。'),
          });
          toast('语音界面没打开，点麦克风看说明，先打字聊天也不耽误', { type: 'error' });
        } catch (e2) {
          console.error('[app] voice-ui 说明页也装配失败', e2);
          toast('语音界面没打开，先打字聊天，重启 App 再试', { type: 'error' });
        }
      }
    } catch (e) {
      // C06 是唯一输入栏（删壳兜底后）：装配失败显式报错，不静默无输入框。
      console.error('[app] composer 装配失败', e);
      getShell().showError(`输入栏没装配成功：${e?.message || e}。本地记忆和待办都还在，可以重新加载。`);
    }
  }

  function composerPlaceholder() {
    const s = store.get();
    return s.assistant?.name
      ? `和${s.assistant.name}说点什么…` : themeMeta(s.theme).composerPh;
  }
  function updateComposer() {
    const s = store.get();
    try {
      composerHandle?.update?.({ theme: s.theme, busy: s.chatBusy, placeholder: composerPlaceholder() });
    } catch (e) { console.error('[app] composer.update failed', e); }
  }

  // 清痕单入口（R2 P0-1 一票否决项）：scope 透传 M8 security.clearTraces
  // 真实现，绝不降级。session = 对话痕迹（chat 组件 clear 同步内存态 +
  // 后端清 sa_chat_v1/sessionStorage 并回读验证，口径一致）；
  // all = 全部本机数据：先失效全部内存态（memory db / llm cfg / secretary
  // state / connect·sync 配置 / secureStore 缓存与 pending 队列）再后端
  // 全清，flush 后复扫——清后任何 flush 都不许把旧数据写回，写回即
  // verified=false 明说，不假报清净。
  let clearing = false;
  async function clearTraces(opts = {}) {
    const scope = opts?.scope ?? 'session';
    if (scope === 'session') {
      let removed;
      if (handles.chat && typeof handles.chat.clear === 'function') {
        try { removed = JSON.parse(localStorage.getItem('sa_chat_v1'))?.messages?.length; } catch { removed = undefined; }
        handles.chat.clear(); // 同步 chat 内存态（其 save 写空记录，后端随后删键验证）
      }
      const report = await clearTracesBackend({ scope: 'session' });
      return { ...report, ...(removed !== undefined ? { removed } : {}) };
    }
    if (scope !== 'all') {
      // 非法 scope 交后端抛 TypeError 明说，不自作主张降级 session
      return clearTracesBackend(opts);
    }
    if (opts.confirm !== true) {
      return clearTracesBackend({ scope: 'all', confirm: opts.confirm }); // 后端拒绝并明说
    }
    if (clearing) throw new Error('清痕进行中，请等这次清完');
    clearing = true;
    const invalidated = [];
    const invalidateFailed = [];
    const step = async (name, fn) => {
      try { await fn(); invalidated.push(name); }
      catch (e) { invalidateFailed.push({ key: `invalidate:${name}`,
        error: { name: 'Error', code: 'storage/unavailable',
          message: `内存态失效失败：${e?.message || e}` } }); }
    };
    try {
      // ① chat 内存态先清（防其 saveTimer 把对话写回）
      if (handles.chat && typeof handles.chat.clear === 'function') {
        await step('chat', () => handles.chat.clear());
      }
      // ② connect/sync 配置失效（unpair/clear 会落盘删除，先于后端全清；
      //    sync 队列一并丢弃，清痕后不许旧 op 出站或写回）
      await step('connect', async () => { if (connect.unpair) await connect.unpair(); });
      await step('sync', async () => { if (sync.clear) await sync.clear({ dropQueue: true }); });
      // ③ 各内存态失效 + pending 队列代际作废
      await step('memory', () => memory._invalidateAfterClear?.());
      await step('llm', () => llm._invalidateAfterClear?.());
      await step('secretary', () => secretary.resetAfterClear?.());
      await step('proactive', () => proactive.clearTraces());
      await step('greeting', () => greeting.clearTraces());
      await step('secureStore', () => secureStore._invalidateAfterClear?.());
      await step('emotion', () => emotion.invalidate());
      await step('moments', () => moments.clearAll());
      await step('lineGen', () => lineGen.clearTraces());
      await step('avatar', () => { avatarStore.invalidateAfterClear?.(); clearPersonaTraces(); });
      await step('phoneControl', async () => { await phoneControl.stopSession?.('清痕'); phoneControl.clearAudit?.(); });
      await step('localLlm', async () => {
        // 本地模型文件在 filesDir/models，清痕全清一并删（偏好键
        // sa_local_llm_v1 已登记 ALL_LOCAL_KEYS 后端清）
        try { await localLlm.manager.unload(); } catch { /* 未加载 */ }
        for (const m of ['gemma3-1b-qat-int4', 'qwen3-1.7b-q4']) {
          try { await localLlm.manager.remove(m); } catch { /* 未下载/无桥 */ }
        }
      });
      await step('careWake', async () => { await globalThis.Capacitor?.Plugins?.Secretary?.scheduleCare?.({ fireAt: 0 }); });
      hostCache = { tasks: [], pending: [], at: 0 };
      secretaryPerms = null;
      // ④ flush 全部队列（pending 只剩删除类写入）后后端全清+回读验证
      await memory.flush?.().catch(() => {});
      await secretary.flush?.().catch(() => {});
      const report = await clearTracesBackend({ scope: 'all', confirm: true });
      // ⑤ 清后 flush 复扫：flush 若写回，后端第二遍会清出实物 -> 明说
      //    writeback 且 verified=false（数据已再清，但不假装一次清净）
      await memory.flush?.().catch(() => {});
      await secretary.flush?.().catch(() => {});
      await secureStore.flush?.().catch(() => {});
      const rescan = await clearTracesBackend({ scope: 'all', confirm: true });
      const writeback = (rescan.cleared || []).filter((k) =>
        k !== 'sessionStorage' && !k.startsWith('native:secretary-')
        && !k.startsWith('native:secure-store-')); // 原生 clearAll 报告项每遍都在，非写回
      const failed = [...(report.failed || []), ...invalidateFailed];
      if (writeback.length) {
        failed.push({ key: 'writeback-after-clear',
          error: { name: 'Error', code: 'storage/unavailable',
            message: `清后 flush 写回了 ${writeback.join('、')}，已二次清除；请重启 App 后再清一次确认` } });
      }
      const verified = report.verified === true && rescan.verified === true
        && failed.length === 0;
      refreshAll();
      for (const route of Object.keys(REGISTRY)) flushForce(route);
      return {
        ...report, cleared: [...new Set([...(report.cleared || []), ...(rescan.cleared || [])])],
        failed, verified, invalidated,
        restartRequired: false, // 内存态已全失效，无需强制重启才算清
      };
    } finally { clearing = false; }
  }

  // 原生捕获 drain + 周期 govern（R2 P0-3）：secretaryReady 后与回前台
  // 调用；drain 到捕获/通知就刷新计数与秘书屏。govern 启动预热在门面，
  // 周期触发在此：距上次 govern ≥6h 且回前台/定时检查时跑一轮。
  let lastGovernAt = nowFn();
  let draining = false;
  async function drainSecretaryNow() {
    if (draining) return null;
    draining = true;
    try {
      const r = drainSecretary
        ? await drainSecretary()
        : await secretary.drainNative();
      if (r && (r.captures > 0 || r.notifications > 0 || (r.actions || []).length)) {
        refreshAll();
        flushForce('secretary');
      }
      return r;
    } catch (e) {
      console.error('[app] drain 原生捕获失败（捕获保留待重试）', e);
      return { mode: 'error', captures: 0, notifications: 0, actions: [],
        warning: `原生捕获处理失败：${e?.message || e}（已保留，下次回前台重试）` };
    } finally { draining = false; }
  }
  function maybeGovernNow() {
    const now = nowFn();
    if (now - lastGovernAt < 6 * 3600 * 1000) return null;
    lastGovernAt = now;
    try {
      const report = memory.governNow();
      refreshAll();
      return report;
    } catch (e) {
      console.error('[app] 周期 govern 失败', e);
      return { error: String(e?.message || e) };
    }
  }
  async function onForeground() {
    refreshAll();
    try { momentsApi.maybeAuto(); } catch { /* 自动发失败不挡回前台 */ }
    refreshMicroLines();
    try { secretary.tick(); } catch (e) { console.warn('[app] secretary tick 失败', e); }
    await drainSecretaryNow();
    maybeGovernNow();
    refreshHost();
    evaluateCare();
    maybeGreet('foreground');
  }

  // 返回本轮回复正文（语音 onTranscript 朗读用）；无回复回 null。
  async function sendText(text, images = []) {
    const value = String(text || '').trim();
    if (!value && !images.length) return null;
    if (store.get().chatBusy) {
      if (images.length) { toast('正在生成中，图片等这条回完再发', { type: 'error' }); return null; }
      getShell().navigate('chat');
      const chat = handles.chat || (await ensureComponent('chat'));
      if (chat?.steerOrQueue?.(value)) return null;
      toast('正在生成中，这条没发出去，等这条回完再发', { type: 'error' });
      return null;
    }
    if (!llm.privateMode && !llm.privateModeUnknown) {
      proactive.noteChat(Date.now(), avatarStore.currentAssistant().presetId);
      scheduleCareWake();
    }
    getShell().navigate('chat');
    const chat = handles.chat || (await ensureComponent('chat'));
    if (chat && typeof chat.send === 'function') {
      store.set({ chatBusy: true });
      try {
        const reply = await chat.send(value, images);
        return typeof reply === 'string' && reply.trim() ? reply : null;
      } catch (e) {
        getShell().showError(`发送失败：${e?.message || e}。可以重试。`);
        return null;
      } finally { store.set({ chatBusy: false }); refreshAll(); }
    }
    if (/你记得我什么|查记忆|我的记忆/.test(value)) {
      const items = memory.list();
      await confirmDialog({
        title: items.length ? `我本地记住了 ${items.length} 条` : '还没记住什么',
        body: items.length ? items.slice(0, 8).map(i => `· ${i.text}`).join('\n') : '跟我说「记住我喜欢…」试试，记忆只存在这台手机里。',
        okLabel: '知道了',
      });
      return null;
    }
    const ruled = extractByRulesDetailed ? extractByRulesDetailed(value) : [];
    if (ruled.length) {
      let active = 0; let candidate = 0; let nearCand = 0; let otherCand = 0; let absorbed = 0;
      for (const r of ruled) {
        // 按档 admit：用户原话 chat-rule 直达；转发/引用 import 档只进
        // candidate 待确认，不冒充用户原话（治理层 untrusted 口径）。
        const item = await memory.add(r.text, { source: r.source === 'import' ? 'import' : '聊天' });
        const o = item?.admit_outcome;
        if (o?.action === 'deduped') absorbed++;
        else if (item?.status === 'candidate') {
          if (o?.reason === 'semantic-near-dup-candidate') nearCand++;
          else if (r.source === 'import') candidate++;
          else otherCand++;
        } else if (item) active++;
      }
      refreshAll();
      const candSegs = [
        nearCand ? `和已记住的太像，${nearCand} 条待你确认` : '',
        candidate ? `转发内容 ${candidate} 条待你确认` : '',
        otherCand ? `${otherCand} 条待你确认` : '',
      ].filter(Boolean).join('，');
      if (active && candSegs) toast(`记下来啦 ${active} 条，另有${candSegs}`);
      else if (candSegs) toast(`已存成待确认：${candSegs}，没直接当你的话记住`);
      else if (active) toast('记下来啦，已存进本地记忆');
      else if (absorbed) toast('和已记住的太像，没重复记');
      else toast('这条没存上，记忆写入可能暂停了，去「我的」检查一下', { type: 'error' });
    } else {
      toast('对话组件还没装配完成，这条没有发出去', { type: 'error' });
    }
    return null;
  }

  async function onMenuAction(action) {
    if (action === 'settings') { getShell().navigate('me'); return; }
    if (action === 'clear-chat') {
      const ok = await confirmDialog({
        title: '清空对话记录？', body: '只清对话记录，本地记忆和待办不受影响。', okLabel: '清空', danger: true,
      });
      if (!ok) return;
      await clearTraces({ scope: 'session' });
      toast('对话记录已清空');
      return;
    }
    if (action === 'about') {
      const s = memory.stats();
      await confirmDialog({
        title: '关于本地记忆',
        body: `记忆库本体只存在这台手机里，不出手机。\n已记住 ${s.active} 条 · 待确认 ${s.candidate} 条 · 占用约 ${s.bytes} 字节。\n填了模型 API 时，发给模型的只有当次对话与本地召回片段。`,
        okLabel: '知道了',
      });
    }
  }

  // store 变化 -> 选择性更新（M3）；路由变化装配/补脏；composer 只跟 theme/busy。
  function onStoreChange(s, changed) {
    if (changed.includes('route')) { refreshEnv(); ensureComponent(s.route); }
    router.notify(changed);
    if (changed.includes('theme') || changed.includes('chatBusy')) updateComposer();
    if (changed.includes('chatBusy') && Date.now() >= avatarHoldUntil) syncAvatar();
    if (changed.includes('theme') || changed.includes('assistant')) {
      voiceHandle?.update?.({ assistantName: s.assistant?.name || '' });
    }
  }
  // 编辑失焦后补上被延后的 update（N3 全链路）：透传 relatedTarget 与
  // 屏元素，焦点仍落屏内按钮时 router 延一帧 flush，click 不被重渲染吞。
  function onFocusOut(e) {
    const route = store.get().route;
    const relatedTarget = e?.relatedTarget ?? null;
    const screenEl = document.querySelector(`#screen-${route}`);
    requestAnimationFrame(() => router.flushRoute(route, { relatedTarget, screenEl }));
  }

  // 后台任务实时可见：已连接时 15s 轮询任务/需要你（前台才拉，
  // 离线靠 connect 退避重连，恢复后 connect 订阅立即 refreshHost）。
  const hostPollTimer = setInterval(() => {
    if (connect.state === 'connected'
      && (typeof document === 'undefined' || !document.hidden)) {
      refreshHost();
    }
  }, 15_000);
  try { hostPollTimer?.unref?.(); } catch { /* 浏览器 timer 无 unref */ }
  // 主动关怀周期评估：15 分钟一轮（久未聊/催睡窗口/提醒到期），
  // 闸门在 proactive 内（默认关/静默/频率），这里只负责叫醒评估。
  const careTimer = setInterval(() => { evaluateCare(); }, 15 * 60_000);
  try { careTimer?.unref?.(); } catch { /* 同上 */ }
  // App 内主动开口周期评估：前台每 5 分钟一轮沉默/情绪/时段判定，
  // 闸门（间隔/上限/静默/去重）在 greeting 内，这里只叫醒；
  // 后台不评估（系统通知归 proactive 15 分钟轮+原生预约）。
  const greetTickTimer = setInterval(() => {
    // 正在生成回复时不插卡打断；lastChatAt 由 sendText 打点，
    // 正常聊天发送即刷新，沉默判定不会误伤热聊中。
    if ((typeof document === 'undefined' || !document.hidden)
      && !store.get().chatBusy) maybeGreet('tick');
  }, 5 * 60_000);
  try { greetTickTimer?.unref?.(); } catch { /* 同上 */ }

  return {
    refreshAll, refreshHost, refreshSecretaryPerms, ensureComponent, ensureComposer,
    sendText, onMenuAction, onStoreChange, onFocusOut,
    clearTraces, drainSecretaryNow, maybeGovernNow, onForeground, maybeGreet,
    noteSeen: () => greeting.noteSeen(),
  };
}
