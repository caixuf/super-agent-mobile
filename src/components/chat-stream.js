// C04 聊天流 — 契约 docs/frontend-components-contract.md §3 C04
// props: { theme, avatarSrc, llmConfigured, online,
//          onNeedSettings(), onCountsChange(), onBusyChange(busy)?, onGotoMemory()?,
//          deps? }  // deps 为测试缝/可选增强注入，缺省用冻结后端签名（§4）
// 方法: send(text) -> Promise<boolean> / clear() / update(nextProps) / destroy() / isBusy()
//
// 发送编排：本地指令 → 规则抽取落盘 → 相关记忆注入 → 流式 → 模型抽取进候选。
// 后端可选增强降级：chatStream 三参（AbortSignal）未落地前不显示停止钮、
// 不假装可取消（契约 §4）；SaError.code/partial 在场时用，不在场按文案兜底。
// 持久化：localStorage sa_chat_v1 v2 按形象分线程（多形象独立会话，
// 旧 v1 迁移归当前形象），每线上限 100 条含时间戳；杀进程恢复，
// 中断的 streaming/typing 恢复为 error 可重试（不丢已生成部分）。
// 私密对话只进本形象上下文；共享事实走全局记忆底座。

import { memory as defaultMemory, extractByRulesDetailed as defaultExtractByRulesDetailed } from '../memory.js';
import { chatStream as defaultChatStream, extractByLLM as defaultExtractByLLM } from '../llm.js';
import { memoryWritePauseInfo, isMemoryAutoRemember, llm as llmModule } from '../modules/llm.js';
import {
  toolsForProtocol, availableToolSchemas, parseJsonIntent, toolPromptSection,
} from '../modules/tool-layer.js';
import { createPiToolLoop } from '../modules/pi-agent.js';
import { llm as llmCore } from '../modules/llm.js';
import { visionStore, parseDataUrl, visionCandidateText, currentVisionSupport } from '../modules/vision.js';
import { mountMessageBubble } from './message-bubble.js';
import { normalizeWidgets } from '../modules/web-widget.js';
import { stripMemoryPrefix } from './memory-item.js';
import { effectiveSystemPrompt } from '../modules/system-prompt.js';
import { cleanAssistantText, cleanHistoryForModel, stripStageDirections, guardFakeToolReceipt, ensureReplyText, isTemplateRefusal, refusalFallbackText } from '../modules/chat-hygiene.js';
import { splitBubbles, burstDelays, isSeriousRequest } from '../modules/human-chat.js';
import { emotion } from '../modules/emotion.js';
import { touchSummary } from '../modules/touch-memory.js';
import { openThreadGuidance } from '../modules/alive.js';
import { receiptLine, createIntimacy, personaTurnGuide } from '../modules/persona.js';
import { lineGen } from '../modules/line-gen.js';
// 记住回执：大模型预生成微台词优先，模板池仅离线兜底
function rememberedLine(state, n) {
  const micro = lineGen.microLine(state.presetId, state.intimacyMode,
    'remembered', '', new Date().getDate());
  return micro.source === 'model' && micro.text
    ? `${micro.text}（${n} 条）`
    : receiptLine(state.presetId, 'remembered', state.intimacyMode, n);
}
import { contentEventState } from '../modules/avatar-state.js';
import { latestEmotion, avatarStateForEmotion } from '../modules/expression.js';
import { readContext, contextGuidance } from '../modules/context-signals.js';
import { createProactive } from '../modules/proactive.js';
import { icon as primIcon, dayLabel } from './primitives.js';

import { loadThread, saveThread, appendProactiveMessage } from '../modules/chat-threads.js';
import { capsuleCardModel, imageGenProgress } from '../modules/chat-friend.js';
import { toast as statesToast } from './states.js';
const MAX_MESSAGES = 100;
const MAX_INPUT = 2000;

// M4 收敛：图标走 C14 primitives 单份。
const ICON_DOWN = primIcon('arrow-down', { size: 20 });
const ICON_KEY = primIcon('key', { size: 20 });

const THEME_META = {
  xiaotao: { name: '小桃', initial: '桃', emptyTitle: '和小桃聊聊吧', persona: '你是用户的个人助理小桃，甜美灵动、结论先行、活泼接话。用户开玩笑就顺着聊、机灵回嘴。' },
  nova: { name: '澜姐', initial: '澜', emptyTitle: '和澜姐聊聊', persona: '你是用户的个人助理澜姐，成熟御姐气质：从容、干练，语气利落，带一点不动声色的宠溺感；结论先行，把事情安排得明明白白，活泼接话。' },
};

const EMPTY_CHIPS = ['记住我喜欢喝冰美式', '你记得我什么', '我喜欢喝什么？'];
const LOCAL_QUERY_RE = /你记得我什么|查记忆|我的记忆/;
const QUESTION_RE = /[？?]|什么|吗$|哪|谁|怎么|多少|几点/;

function uid() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 日期分隔线标签走 primitives dayLabel 单份（今天/昨天/跨年带年份，R3 收口）。
// 后端错误 → 人话。优先 SaError.code，否则按状态码/文案兜底。
// 技术详情不直出（2026-12-22 真机发图把内部契约报错原样端给
// 用户）：原始错误只进 console 可查，屏面只给人话+下一步；
// 本就是人话的中文提示（图片太大/模型返回空内容等）原样保留。
// 注意 TypeError 不等于断网——内部拼装错误也是 TypeError，
// 按断网报会误导用户去查网络。
const TECH_DETAIL_RE = /pi\b|messages|user|assistant|TypeError|undefined|null|stack|fetch|https?:|内容块|消息块|base64|协议|JSON|tool/i;
function friendlyError(e) {
  const code = e && e.code;
  const msg = String((e && e.message) || e || '未知错误');
  // 原始详情留痕可查，但不上屏
  try { console.warn('[chat-stream] 发送失败', code || '', msg); } catch { /* 无 console 环境 */ }
  if (code === 'llm/auth' || /\b(401|403)\b/.test(msg)) {
    return '模型 API 拒绝了请求，多半是 key 不对或没权限。去「我的 → 模型 API」检查一下，记忆本地都还在。';
  }
  if (code === 'llm/rate-limit' || /\b429\b/.test(msg)) {
    return '模型 API 限流了（请求太频繁），稍等一会儿再重试。';
  }
  if (code === 'llm/timeout' || /timeout|超时/i.test(msg)) {
    return '模型响应超时了，网络或服务可能不稳，点重试再试一次。';
  }
  if (code === 'llm/server' || /\b5\d\d\b/.test(msg)) {
    return '模型服务暂时不可用（服务端错误），稍后重试。';
  }
  if (code === 'llm/network' || /fetch|network|load failed/i.test(msg)) {
    return '连不上模型 API，检查网络和「我的 → 模型 API」里的地址。记忆本地都还在。';
  }
  if (code === 'llm/bad-response' || code === 'llm/stream-broken') {
    return '模型返回中断了，已生成的内容保留在上面，点重试可重新生成。';
  }
  if (/图片块不合法|不支持的消息内容块/.test(msg)) {
    return '这张图我读不了，换一张 jpeg/png 图片再发试试。';
  }
  // 已是人话的中文提示原样给用户（可操作信息不吞）；带技术词
  // 的内部报错收敛成通用人话，详情已进 console。
  if (/[一-鿿]/.test(msg) && msg.length <= 80 && !TECH_DETAIL_RE.test(msg)) {
    return msg.endsWith('。') || msg.endsWith('！') ? msg : `${msg}。点重试再试一次。`;
  }
  return '这条没发成功，点重试再试一次；记忆本地都还在。';
}

export function mountChatStream(el, props = {}) {
  const deps = {
    memory: props.deps?.memory || defaultMemory,
    // 按档 admit（R3 收口）：detailed 带 source；旧签名 deps.extractByRules
    // 注入仅作测试缝兼容（包装为 chat-rule 档），生产缺省走 detailed。
    extractByRulesDetailed: props.deps?.extractByRulesDetailed
      || (props.deps?.extractByRules
        ? (t) => (props.deps.extractByRules(t) || []).map((text) => ({ text, source: 'chat-rule' }))
        : defaultExtractByRulesDetailed),
    chatStream: props.deps?.chatStream || defaultChatStream,
    // 聊天驱动配置（v1.1）：装配层注入 handleChatTool(text)->回执|null；
    // 命中本地指令真执行并回执，不走模型；未注入/未命中走正常聊天。
    chatTool: typeof props.deps?.chatTool === 'function' ? props.deps.chatTool : null,
    personaDraftAction: typeof props.deps?.personaDraftAction === 'function' ? props.deps.personaDraftAction : null,
    extractByLLM: props.deps?.extractByLLM || defaultExtractByLLM,
    // 工具层（A 方案）：装配层注入；未注入则纯聊天（测试/降级不假装有后台）。
    toolLayer: props.deps?.toolLayer || null,
    chatWithTools: props.deps?.chatWithTools || null,
    connect: props.deps?.connect || null,
    visionStore: props.deps?.visionStore || visionStore,
    visionSupport: props.deps?.visionSupport
      || (() => currentVisionSupport(llmCore.effectiveCfg || {})),
  };
  // 取消能力探测：冻结契约 chatStream(messages,onDelta,{signal}) 支持
  // AbortSignal；默认实现因默认参数 length 为 1，不能只看 arity——
  // 未注入 deps 时默认可取消，注入的自定义实现须三参才算支持，
  // 两参实现不显示停止钮、不假装可取消（R2 P2 停止真可用）。
  const abortSupported = typeof deps.chatStream === 'function'
    && (!props.deps?.chatStream || deps.chatStream.length >= 3);

  const state = {
    theme: props.theme === 'nova' ? 'nova' : 'xiaotao',
    avatarSrc: props.avatarSrc || '',
    // 形象单源注入（modules/avatar.js）：名字/人设/用户头像随形象走，
    // 缺省回落 THEME_META（独立挂载/旧测试不炸）。
    assistantName: props.assistantName || '',
    assistantInitial: props.assistantInitial || '',
    persona: props.persona || '',
    emotionPersonaId: props.emotionPersonaId || (props.theme === 'nova' ? 'lanjie' : 'xiaotao'),
    presetId: props.assistant?.presetId || props.emotionPersonaId || (props.theme==='nova'?'lanjie':'xiaotao'),
    intimacyMode: props.intimacy || 'assistant',
    userAvatarSrc: props.userAvatarSrc || '',
    userName: props.userName || '',
    llmConfigured: !!props.llmConfigured,
    // 已保存配置与生效态分开（R4 P1）：私密暂停远程时 configured=false
    // 但配置还在，引导卡/回执禁止说「还没接/填好 key」。
    llmSavedConfigured: !!props.llmSavedConfigured,
    privateMode: !!props.privateMode,
    online: props.online !== false,
    // 本地小模型离线兜底已开启（armed）：离线/未配云端时放行
    // 到传输层路由走本地，不再死在离线错误气泡。私密闸不变。
    localLlmEnabled: !!props.localLlmEnabled,
    // 多好友：friendId 是线程键（缺省回落 presetId 旧口径）
    friendId: props.friendId || props.assistant?.presetId || '',
    friends: Array.isArray(props.friends) ? props.friends : [],
  };
  const threadId = () => state.friendId || state.presetId;
  const notify = (msg, opts) => {
    if (typeof props.toast === 'function') props.toast(msg, opts);
    else statesToast(msg, opts);
  };
  let { onNeedSettings, onCountsChange, onBusyChange, onGotoMemory, onPhaseChange, onTurnEnd, onAvatarEvent, onExpression } = props;

  let messages = loadMessages();
  const views = new Map(); // id -> bubble handle
  const capsuleActionEls = new Map(); // id -> unknown 胶囊按钮行
  let busy = false;
  let stick = true; // 是否贴底：用户上翻后不抢滚
  let generation = 0; // clear/destroy 后旧流回调作废
  let abortCtl = null;
  let activePiLoop = null; // pi 工具循环（steering/follow-up/中止入口）
  // 插话分段（2026-12-22 三席评审）：activeRun 跟踪本轮助手气泡
  // 分段与已排插话；插话气泡即时上屏，pi 注入时切新助手段，
  // 持久化/history 顺序恒为 user→插话→回复段。pendingQueue 是
  // 无 pi 循环（纯聊天/循环未起）时的排队，当前条回完续跑。
  let activeRun = null;
  let pendingQueue = [];
  let destroyed = false;
  // 本轮助理回复正文（语音朗读回传用）：assistantReply 与流式
  // 落点统一记这里，send() 返回它；无回复回 ''，不编造。
  let lastReplyText = '';
  let saveTimer = 0;

  el.classList.add('chat-stream');
  el.innerHTML = '';

  const scroller = document.createElement('div');
  scroller.className = 'chat-stream__scroll';
  scroller.setAttribute('role', 'log');
  scroller.setAttribute('aria-label', '对话记录');

  const guide = document.createElement('section');
  guide.className = 'chat-stream__guide';
  guide.setAttribute('aria-label', '状态引导');

  const empty = document.createElement('section');
  empty.className = 'chat-stream__empty';

  const list = document.createElement('div');
  list.className = 'chat-stream__list';

  scroller.append(guide, empty, list);

  const downBtn = document.createElement('button');
  downBtn.type = 'button';
  downBtn.className = 'chat-stream__down';
  downBtn.innerHTML = ICON_DOWN;
  downBtn.setAttribute('aria-label', '回到底部');
  downBtn.hidden = true;

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'chat-stream__stop';
  stopBtn.textContent = '停止生成';
  stopBtn.hidden = true;

  // 离线横幅（屏 33）：网络不太稳，她先把话记在本地，好了自动发
  const offlineBar = document.createElement('div');
  offlineBar.className = 'chat-stream__offline';
  offlineBar.setAttribute('role', 'status');
  const offlineTx = document.createElement('span');
  offlineTx.innerHTML = primIcon('wifi-off', { size: 16 });
  const offlineLabel = document.createElement('span');
  offlineLabel.textContent = '网络不太稳，她先把话记在本地，好了自动发';
  const offlineRetry = document.createElement('button');
  offlineRetry.type = 'button';
  offlineRetry.textContent = '重试';
  offlineRetry.addEventListener('click', () => { void drainOfflineQueue(true); });
  offlineBar.append(offlineTx, offlineLabel, offlineRetry);
  offlineBar.hidden = state.online;
  el.append(offlineBar, scroller, downBtn, stopBtn);

  // ---- 持久化 ----
  function loadMessages(personaId = threadId()) {
    try {
      const arr = loadThread(localStorage, personaId, threadId());
      return arr
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
        .slice(-MAX_MESSAGES)
        .map((m) => ({
          id: m.id || uid(),
          role: m.role,
          text: m.text,
          at: m.at || Date.now(),
          // 杀进程时未完成的流：保留已生成部分，标 error 可重试。
          status: m.status === 'streaming' || m.status === 'typing' ? 'error' : (m.status || 'done'),
          footnote: m.footnote || '',
          footnoteBase: m.footnoteBase || '',
          memRefs: Array.isArray(m.memRefs) ? m.memRefs.filter((x) => typeof x === 'string') : [],
          retryText: m.retryText || '', capsuleId: m.capsuleId || '', capsulePhase: m.capsulePhase || '',
          proactive: m.proactive === true, proactiveKind: m.proactiveKind || '',
          capsuleRaw: typeof m.capsuleRaw === 'string' ? m.capsuleRaw.slice(0, 3000) : '',
          capsuleLine: typeof m.capsuleLine === 'string' ? m.capsuleLine.slice(0, 500) : '',
          retryText: m.retryText || '',
          imageIds: Array.isArray(m.imageIds) ? m.imageIds.filter((x) => typeof x === 'string') : [],
          webWidgets: normalizeWidgets(m.webWidgets),
          retryImageIds: Array.isArray(m.retryImageIds) ? m.retryImageIds.filter((x) => typeof x === 'string') : [],
          personaDraftId: typeof m.personaDraftId === 'string' ? m.personaDraftId : '',
          personaDraftDone: m.personaDraftDone === true,
          quote: m.quote && typeof m.quote.text === 'string'
            ? { name: String(m.quote.name || ''), text: m.quote.text } : null,
          voice: m.voice && Number.isFinite(m.voice.durationSec)
            ? { durationSec: m.voice.durationSec,
                transcript: String(m.voice.transcript || ''),
                unread: m.voice.unread === true } : null,
          kind: typeof m.kind === 'string' ? m.kind : '',
          sendState: typeof m.sendState === 'string' ? m.sendState : '',
          failKind: typeof m.failKind === 'string' ? m.failKind : '',
          capsuleSteps: Array.isArray(m.capsuleSteps) ? m.capsuleSteps : [],
        }));
    } catch {
      return [];
    }
  }

  function save(immediate = false) {
    const write = () => {
      try {
        saveThread(localStorage, threadId(), messages.slice(-MAX_MESSAGES));
      } catch {
        // 配额不足：砍半重试一次，仍失败明说（console），不假装已持久化。
        try {
          saveThread(localStorage, threadId(), messages.slice(-50));
        } catch (e) {
          console.warn('[chat-stream] 对话持久化失败', e);
        }
      }
    };
    if (immediate) {
      clearTimeout(saveTimer);
      write();
    } else {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(write, 400);
    }
  }

  // ---- 渲染 ----
  function meta() {
    const base = THEME_META[state.theme];
    if (!state.assistantName && !state.persona) return base;
    const name = state.assistantName || base.name;
    return {
      ...base, name,
      initial: state.assistantInitial || name.charAt(0) || base.initial,
      emptyTitle: `和${name}聊聊`,
      persona: state.persona || base.persona,
    };
  }

  function renderGuide() {
    guide.replaceChildren();
    const cards = [];
    // 模型/私密异常只留壳 modeBar 一处，聊天面不再叠引导卡（微信式）
    guide.hidden = true;
    return;
    if (!state.llmConfigured) {
      const pause = pauseInfo();
      const privateSaved = state.llmSavedConfigured
        && (state.privateMode || pause.kind === 'private');
      cards.push({
        kind: 'setup',
        icon: ICON_KEY,
        title: privateSaved ? '模型已配置 · 私密模式暂停远程与记忆写入' : '模型还没配好',
        // 写入暂停时不宣称记记忆正常（R3 P1 明说一致性）
        body: privateSaved
          ? `${pause.recovery || '关掉私密模式（我的 → 数据与私密）后就能记'}；已有记忆照常可查，记忆不出手机。配置没有丢，不用重新填 key。`
          : pause.paused
            ? `${String(pause.reason || '').replace(/[，；]记忆写入已暂停$/, '')}，记忆写入已暂停。${pause.recovery}；已有记忆照常可查，记忆不出手机。`
            : state.localLlmEnabled
              ? '云端还没配，不过本地小模型兜底开着，现在就能离线聊（回复短一些）；配好云端大模型会更聪明。'
              : '配好就能真聊；现在记 / 查本地记忆都正常，记忆不出手机。',
        cta: onNeedSettings ? (privateSaved ? '去处理' : '去设置') : '',
        onCta: onNeedSettings,
      });
    }
    // 离线提示只留壳层 modeBar 一处（R2 P1-4），聊天屏不再叠横幅；
    // 离线发送的诚实回执仍在消息流里明说。
    guide.hidden = cards.length === 0;
    for (const card of cards) {
      const row = document.createElement('div');
      row.className = 'chat-stream__guide-card';
      row.dataset.kind = card.kind;
      const ic = document.createElement('span');
      ic.className = 'chat-stream__guide-icon';
      ic.innerHTML = card.icon;
      const tx = document.createElement('div');
      tx.className = 'chat-stream__guide-text';
      const b = document.createElement('b');
      b.textContent = card.title;
      const p = document.createElement('p');
      p.textContent = card.body;
      tx.append(b, p);
      row.append(ic, tx);
      if (card.cta) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-stream__guide-cta';
        btn.textContent = card.cta;
        btn.addEventListener('click', () => card.onCta && card.onCta());
        row.append(btn);
      }
      guide.append(row);
    }
  }

  function renderEmpty() {
    empty.replaceChildren();
    empty.hidden = messages.length > 0;
    if (empty.hidden) return;
    const img = document.createElement('img');
    img.className = 'chat-stream__empty-img';
    img.width = 76;
    img.height = 76;
    img.alt = '';
    img.decoding = 'async';
    if (state.avatarSrc) img.src = state.avatarSrc;
    else img.hidden = true;
    const h = document.createElement('h2');
    h.textContent = meta().emptyTitle;
    const p = document.createElement('p');
    p.textContent = state.llmSavedConfigured && state.privateMode
      ? '模型已配置，私密模式暂停远程与记忆写入；已有记忆照常可查。'
      : state.llmConfigured || state.llmSavedConfigured
        ? '说「记住我喜欢…」我会存进手机本地记忆。'
        : '说「记住我喜欢…」我会存进手机本地记忆；配好模型就能真聊。';
    const chips = document.createElement('div');
    chips.className = 'chat-stream__chips';
    for (const text of EMPTY_CHIPS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chat-stream__chip';
      chip.textContent = text;
      chip.addEventListener('click', () => { void send(text); });
      chips.append(chip);
    }
    empty.append(img, h, p, chips);
  }

  function bubbleProps(m) {
    return {
      role: m.role,
      text: m.text,
      at: m.at,
      status: m.status,
      footnote: m.footnote === '她主动找你的' ? '' : m.footnote,
      avatarSrc: m.role === 'user' ? state.userAvatarSrc : state.avatarSrc,
      avatarAlt: m.role === 'user'
        ? (state.userName || '我').charAt(0) : meta().initial,
      capsulePhase: m.capsulePhase || '',
      quote: m.quote || null,
      voice: m.voice || null,
      kind: m.kind || '',
      progress: m.kind === 'image-gen' && m.genStartedAt
        ? imageGenProgress(m.genStartedAt) : null,
      capsuleCard: m.capsuleId ? capsuleCardModel({
        phase: m.capsulePhase, line: m.capsuleLine || m.text,
        stepLines: m.capsuleSteps || [],
      }) : null,
      sendState: m.sendState || '',
      onLongPress: m.kind === 'image-gen' ? undefined
        : () => openMessageMenu(m),
      onSendRetry: m.sendState === 'failed'
        ? () => { void retryFailedUser(m.id); } : undefined,
      onRetry: m.status === 'error' && m.retryText ? () => { void retry(m.id); } : undefined,
      onFootnote: m.capsulePhase === 'queued' && deps.toolLayer
        ? () => {
          void (async () => {
            const r = await deps.toolLayer.cancelQueued(m.capsuleId);
            if (r && r.ok === false) {
              m.footnote = r.human || '取消没成，还在排队';
              syncView(m); save(true);
            }
          })();
        }
        : m.capsulePhase === 'needs-you' && deps.onOpenHost
          ? () => { deps.onOpenHost(); }
          : m.capsulePhase === 'unknown'
            ? undefined // unknown 走胶囊下面三按钮，脚注不冒充展开原文
            : m.capsuleRaw
            ? () => {
              m.capsuleExpanded = !m.capsuleExpanded;
              m.footnote = m.capsuleExpanded ? '点按收起原文' : '办完啦 · 点按看原文';
              m.text = m.capsuleLine + (m.capsuleExpanded ? `\n\n原文：\n${m.capsuleRaw}` : '');
              syncView(m); save(true);
            }
            : (m.role === 'assistant' && m.footnote && onGotoMemory && !m.capsuleId
              ? () => onGotoMemory() : undefined),
      images: (m.imageIds || []).map((id) => ({
        id, src: deps.visionStore.get(id)?.dataUrl || null,
      })),
      webWidgets: m.webWidgets || [],
      onDeleteImage: (id) => {
        deps.visionStore.remove(id);
        for (const msg of messages) syncView(msg);
      },
    };
  }

  function appendView(m, { animate = true } = {}) {
    const prev = messages[messages.indexOf(m) - 1];
    if (!prev || dayLabel(prev.at) !== dayLabel(m.at)) {
      const divider = document.createElement('div');
      divider.className = 'chat-stream__day';
      divider.dataset.day = dayLabel(m.at);
      const span = document.createElement('span');
      span.textContent = dayLabel(m.at);
      divider.append(span);
      list.append(divider);
    }
    const row = document.createElement('div');
    if (!animate) row.style.animation = 'none';
    list.append(row);
    if (m.kind === 'system') {
      // 居中系统注胶囊（屏 02 记住注 / 07 生成中注 / 33 模型注）
      row.className = 'chat-stream__sysnote';
      const pill = document.createElement('span');
      pill.textContent = m.text;
      row.append(pill);
      const sysView = {
        update(next = {}) {
          if (next.text !== undefined) { m.text = next.text; pill.textContent = next.text; }
        },
        destroy() { row.replaceChildren(); },
      };
      views.set(m.id, sysView);
      const actions = document.createElement('div');
      actions.className = 'chat-stream__capsule-actions';
      actions.style.display = 'none';
      row.append(actions);
      capsuleActionEls.set(m.id, actions);
      return sysView;
    }
    const view = mountMessageBubble(row, bubbleProps(m));
    if (!animate) row.style.removeProperty('animation');
    views.set(m.id, view);
    const actions = document.createElement('div');
    actions.className = 'chat-stream__capsule-actions';
    actions.style.display = 'none';
    actions.style.gap = '8px';
    actions.style.flexWrap = 'wrap';
    actions.style.padding = '2px 12px 6px 44px';
    row.append(actions);
    capsuleActionEls.set(m.id, actions);
    updateCapsuleActions(m);
    return view;
  }

  function renderAll() {
    for (const view of views.values()) view.destroy();
    views.clear();
    capsuleActionEls.clear();
    list.replaceChildren();
    for (const m of messages) appendView(m, { animate: false });
    renderGuide();
    renderEmpty();
  }

  function syncView(m) {
    const view = views.get(m.id);
    if (view) view.update(bubbleProps(m));
    updateCapsuleActions(m);
  }

  // unknown 胶囊按钮出口（冲9.0 C线 P1）：查进度/确认重派/算了
  // 清账真接 tool-layer 动作。重派与清账两步确认防误触；重派
  // 确认走 confirmRetryUnknown 发放的一次性令牌（模型自填不算）。
  // 回执人话写回气泡，失败明说、按钮保留可再试。
  function hasUnknownActions() {
    const t = deps.toolLayer;
    return !!(t?.checkUnknown && t?.confirmRetryUnknown
      && t?.retryUnknown && t?.clearUnknown);
  }
  function updateCapsuleActions(m) {
    const elx = capsuleActionEls.get(m.id);
    if (!elx) return;
    // 新形象预览卡按钮：就她了（入库切线）/ 不要了（删草稿）
    if (m.personaDraftId && !m.personaDraftDone && deps.personaDraftAction) {
      elx.replaceChildren();
      elx.style.display = 'flex';
      for (const [action, label] of [['commit', '就她了'], ['discard', '不要了']]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-stream__chip';
        btn.dataset.personaDraftAction = action;
        btn.textContent = m.personaDraftBusy ? '处理中…' : label;
        btn.disabled = !!m.personaDraftBusy;
        btn.addEventListener('click', () => { void doPersonaDraftAction(m, action); });
        elx.append(btn);
      }
      return;
    }
    // 失败重试 chips（屏 33）：重试 / 换个描述 / 先不生了
    if (m.status === 'error' && m.retryText && !m.capsuleId) {
      elx.replaceChildren();
      elx.style.display = 'flex';
      const isGen = m.failKind === 'image-gen';
      const defs = [
        ['retry', isGen ? '重试生图' : '重试'],
        ['rephrase', isGen ? '换个描述' : '换个说法'],
        ['dismiss', isGen ? '先不生了' : '先不发了'],
      ];
      for (const [action, label] of defs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-stream__chip chat-stream__chip--retry';
        btn.dataset.failAction = action;
        btn.textContent = label;
        btn.addEventListener('click', () => {
          if (action === 'retry') void retry(m.id);
          else if (action === 'dismiss') removeMessage(m.id);
          else {
            // 换个描述：原文填回输入栏待编辑，不冒充已发送
            try { document.dispatchEvent(new CustomEvent('sa:composer-prefill',
              { detail: { text: m.retryText } })); } catch { /* 通道不可用 */ }
            removeMessage(m.id);
          }
        });
        elx.append(btn);
      }
      return;
    }
    const show = m.capsulePhase === 'unknown' && m.capsuleId && hasUnknownActions();
    elx.replaceChildren();
    elx.style.display = show ? 'flex' : 'none';
    if (!show) return;
    const mode = m.capsuleActionMode || '';
    const defs = mode === 'retry-confirm'
      ? [['check', '查进度'], ['retry-confirm', '真重派，可能干两遍'], ['cancel-mode', '先不重派']]
      : mode === 'clear-confirm'
        ? [['check', '查进度'], ['clear-confirm', '真清账，不再对它'], ['cancel-mode', '先不清']]
        : [['check', '查进度'], ['retry', '确认重派'], ['clear', '算了清账']];
    for (const [action, label] of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-stream__chip';
      btn.dataset.capsuleAction = action;
      btn.textContent = m.capsuleActionBusy && action === 'check' ? '查进度中…' : label;
      btn.disabled = !!m.capsuleActionBusy;
      btn.addEventListener('click', () => { void doUnknownAction(m, action); });
      elx.append(btn);
    }
  }
  async function doPersonaDraftAction(m, action) {
    if (m.personaDraftBusy || !deps.personaDraftAction) return;
    m.personaDraftBusy = true;
    syncView(m);
    try {
      const r = await deps.personaDraftAction(action, m.personaDraftId);
      m.personaDraftDone = true;
      m.personaDraftBusy = false;
      syncView(m); save(true);
      if (r?.switched) {
        // 切到新形象线后她的问候落新线
        await new Promise(res => (typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => requestAnimationFrame(res)) : setTimeout(res, 50)));
        if (!destroyed) assistantReply(String(r.text || '我来啦。'));
      } else {
        assistantReply(String(r?.text || '好。'));
      }
    } catch (e) {
      m.personaDraftBusy = false;
      syncView(m);
      assistantReply(`这步没办成：${String(e?.message || e).slice(0, 120)}。预览还在，可以再点一次。`);
    }
  }
  async function doUnknownAction(m, action) {
    if (m.capsuleActionBusy || !hasUnknownActions()) return;
    if (action === 'retry' || action === 'clear') {
      m.capsuleActionMode = action === 'retry' ? 'retry-confirm' : 'clear-confirm';
      syncView(m);
      return;
    }
    if (action === 'cancel-mode') {
      m.capsuleActionMode = '';
      syncView(m);
      return;
    }
    const base = m.capsuleLine || m.text.split('\n')[0];
    const baseLine = m.capsuleLine || '';
    // 私密拒绝（tool-layer 同源闸）：账原样保留，脚注明说，不冒充查过/派过
    const failFootnote = (r, fallback) => (r?.error === 'private-paused'
      ? '私密模式开着 · 账还留着，关掉私密再处理' : fallback);
    m.capsuleActionBusy = true;
    syncView(m);
    try {
      if (action === 'check') {
        const r = await deps.toolLayer.checkUnknown(m.capsuleId);
        if (m.capsulePhase === 'unknown' && (m.capsuleLine || '') === baseLine) {
          m.text = `${base}\n${r.human || '查过了，还是状态未明，没重复派。'}`;
          m.footnote = failFootnote(r, '状态未明 · 刚查过，点下面按钮处理');
        }
      } else if (action === 'retry-confirm') {
        const grant = deps.toolLayer.confirmRetryUnknown(m.capsuleId);
        if (!grant.ok) {
          m.text = `${base}\n${grant.human}`;
          m.footnote = failFootnote(grant, '状态未明 · 没重派，点下面按钮处理');
        } else {
          const r = await deps.toolLayer.retryUnknown(m.capsuleId,
            { confirmationToken: grant.token });
          // 回执可能已先到（派发被拒恢复旧账/终态落胶囊）：胶囊行
          // 已被回执改过就以回执为准，不覆盖成「已重派」假成功。
          if ((m.capsuleLine || '') !== baseLine) {
            // 以回执为准，不动文本/阶段
          } else if (r.ok) {
            // 只报「已提交、正在派」：派发途中开私密被拒会恢复旧账
            // 并落 unknown 回执把按钮带回来，不先报已重派。
            m.capsulePhase = 'running';
            m.text = `${base}\n已提交重派，正在派给后台，主机可能干两遍；派不出去旧账会恢复，结果看下面新胶囊。`;
            m.footnote = '重派中 · 结果看下面新胶囊';
          } else {
            m.text = `${base}\n${r.human || r.forModel || '重派没成，账还留着。'}`;
            m.footnote = failFootnote(r, '状态未明 · 没重派成，点下面按钮处理');
          }
        }
      } else if (action === 'clear-confirm') {
        const r = await deps.toolLayer.clearUnknown(m.capsuleId);
        if (!r.ok && m.capsulePhase === 'unknown') {
          m.text = `${base}\n${r.human || '清账没成，账还留着。'}`;
          m.footnote = failFootnote(r, '状态未明 · 没清成，点下面按钮处理');
        }
        // 成功时 tool-layer 回执已把胶囊落 cleared 并写人话。
      }
    } catch (e) {
      if (m.capsulePhase === 'unknown') {
        m.text = `${base}\n这步没办成（${String(e?.message || e || '出错了')}），账还留着，没重复派。`;
        m.footnote = '状态未明 · 点下面按钮处理';
      }
    } finally {
      m.capsuleActionBusy = false;
      m.capsuleActionMode = '';
      syncView(m);
      save(true);
      maybeScroll();
    }
  }

  // 胶囊状态同步（真机缺陷）：候选在面板确认/拒绝后，聊天脚注不残留
  // 「待你确认」。带 memRefs 的按条目真实状态重算；旧消息无 refs 时，
  // 候选已清零则把待确认改已记住。
  function reconcileFootnotes() {
    let byId = null;
    let candTotal = null;
    let dirty = false;
    for (const m of messages) {
      if (!m.footnote || !m.footnote.includes('待你确认') && !m.memRefs?.length) continue;
      if (m.memRefs?.length) {
        if (!byId) {
          byId = new Map();
          for (const st of ['active', 'candidate', 'superseded', 'expired']) {
            try { for (const i of deps.memory.list(st, { friendId: threadId() })) byId.set(i.id, i.status); } catch { /* 读失败不改脚注 */ }
          }
        }
        const active = m.memRefs.filter((id) => byId.get(id) === 'active').length;
        const cand = m.memRefs.filter((id) => byId.get(id) === 'candidate').length;
        // 规则段与抽取段各报「已记住 N 条」会读成记了两遍：base 头段
        // 的条数并进抽取段合并报（旧消息已持久化的双段脚注也由此修正）。
        let base = m.footnoteBase || '';
        let activeTotal = active;
        const baseMatch = active ? base.match(/^已记住 (\d+) 条(?: · (.*))?$/) : null;
        if (baseMatch) {
          activeTotal += Number(baseMatch[1]);
          base = baseMatch[2] || '';
        }
        const seg = [
          activeTotal ? `已记住 ${activeTotal} 条` : '',
          cand ? `${cand} 条待你确认` : '',
        ].filter(Boolean).join(' · ');
        const next = [base, seg].filter(Boolean).join(' · ');
        if (next && next !== m.footnote) { m.footnote = next; syncView(m); dirty = true; }
      } else if (m.footnote.includes('待你确认')) {
        if (candTotal === null) {
          try { candTotal = deps.memory.stats?.().candidate ?? null; } catch { candTotal = null; }
        }
        if (candTotal === 0) {
          m.footnote = m.footnote.replace(/学到 (\d+) 条新记忆 · 待你确认/g, '已记住 $1 条')
            .replace(/(\d+) 条待你确认/g, '已记住 $1 条');
          syncView(m); dirty = true;
        }
      }
    }
    if (dirty) save(true);
  }

  function addMessage(m) {
    messages.push(m);
    if (messages.length > MAX_MESSAGES) {
      const dropped = messages.splice(0, messages.length - MAX_MESSAGES);
      for (const d of dropped) {
        views.get(d.id)?.destroy();
        views.delete(d.id);
      }
      renderAll();
    } else {
      appendView(m);
      renderEmpty();
    }
    save();
    return m;
  }

  function removeMessage(id) {
    messages = messages.filter((m) => m.id !== id);
    views.get(id)?.destroy();
    views.delete(id);
    renderAll();
    save(true);
  }

  // ---- 长按菜单（屏 10）：复制 / 引用回复 / 让她记住这句 /
  // 转发给好友 / 删除，底部 sheet + 取消 ----
  let menuEl = null;
  function closeMessageMenu() {
    menuEl?.remove();
    menuEl = null;
  }
  function openMessageMenu(m) {
    closeMessageMenu();
    const overlay = document.createElement('div');
    overlay.className = 'chat-stream__menu-overlay';
    const sheet = document.createElement('div');
    sheet.className = 'chat-stream__menu';
    sheet.setAttribute('role', 'menu');
    sheet.setAttribute('aria-label', '消息操作');
    const grip = document.createElement('div');
    grip.className = 'chat-stream__menu-grip';
    sheet.append(grip);
    const item = (iconName, label, fn, danger = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chat-stream__menu-item${danger ? ' is-danger' : ''}`;
      btn.setAttribute('role', 'menuitem');
      const ic = document.createElement('span');
      ic.innerHTML = primIcon(iconName, { size: 20 });
      const tx = document.createElement('span');
      tx.textContent = label;
      btn.append(ic, tx);
      btn.addEventListener('click', () => { closeMessageMenu(); fn(); });
      sheet.append(btn);
      return btn;
    };
    const plainText = m.voice?.transcript || m.text || '';
    item('copy', '复制', async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(plainText); ok = true; }
      catch { ok = false; }
      notify(ok ? '已复制' : '复制失败，长按选中文字再复制',
        ok ? { type: 'success' } : { type: 'error' });
    });
    item('reply', '引用回复', () => {
      try {
        document.dispatchEvent(new CustomEvent('sa:composer-quote', {
          detail: {
            name: m.role === 'user' ? (state.userName || '我') : meta().name,
            text: plainText.slice(0, 120),
          },
        }));
      } catch { /* 通道不可用 */ }
    });
    item('heart', '让她记住这句', async () => {
      try {
        const saved = await deps.memory.add(plainText, { source: '聊天', friendId: threadId() });
        notify(saved ? '记对了，她下次会想起来' : '这句没存上，记忆写入可能暂停了',
          saved ? { type: 'success' } : { type: 'error' });
        if (saved && onCountsChange) onCountsChange();
      } catch {
        notify('这句没存上，再试一次', { type: 'error' });
      }
    });
    const others = state.friends.filter((f) => f.id !== threadId());
    if (others.length) {
      const target = others[0];
      item('forward', `转发给${target.name}`, () => forwardMessage(m, target));
      if (others.length > 1) {
        item('forward', '转发给其他好友…', () => openForwardPicker(m, others));
      }
    }
    item('trash', '删除', () => {
      const idx = messages.indexOf(m);
      removeMessage(m.id);
      notify('已删除这条', {
        type: 'success', actionLabel: '撤销',
        onAction: () => {
          messages.splice(Math.min(idx, messages.length), 0, m);
          renderAll(); save(true);
        },
      });
    }, true);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'chat-stream__menu-cancel';
    cancel.textContent = '取消';
    cancel.addEventListener('click', closeMessageMenu);
    sheet.append(cancel);
    overlay.append(sheet);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeMessageMenu();
    });
    el.append(overlay);
    menuEl = overlay;
    sheet.querySelector('.chat-stream__menu-item')?.focus?.();
  }
  function openForwardPicker(m, others) {
    closeMessageMenu();
    const overlay = document.createElement('div');
    overlay.className = 'chat-stream__menu-overlay';
    const sheet = document.createElement('div');
    sheet.className = 'chat-stream__menu';
    sheet.setAttribute('role', 'menu');
    sheet.setAttribute('aria-label', '转发给好友');
    const grip = document.createElement('div');
    grip.className = 'chat-stream__menu-grip';
    sheet.append(grip);
    for (const f of others) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-stream__menu-item';
      btn.setAttribute('role', 'menuitem');
      if (f.avatarSrc) {
        const img = document.createElement('img');
        img.className = 'chat-stream__menu-av';
        img.src = f.avatarSrc; img.alt = '';
        btn.append(img);
      }
      const tx = document.createElement('span');
      tx.textContent = f.name;
      btn.append(tx);
      btn.addEventListener('click', () => {
        closeMessageMenu();
        forwardMessage(m, f);
      });
      sheet.append(btn);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'chat-stream__menu-cancel';
    cancel.textContent = '取消';
    cancel.addEventListener('click', closeMessageMenu);
    sheet.append(cancel);
    overlay.append(sheet);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeMessageMenu();
    });
    el.append(overlay);
    menuEl = overlay;
  }
  // 转发：真落进对方好友的独立线程（她那边看得到），不串当前线。
  function forwardMessage(m, target) {
    try {
      const thread = loadThread(localStorage, target.id, target.id);
      thread.push({
        id: uid(), role: 'user',
        text: m.voice?.transcript || m.text || '',
        at: Date.now(), status: 'done',
        footnote: `转发自与${meta().name}的对话`,
        sendState: 'sent',
      });
      saveThread(localStorage, target.id, thread.slice(-MAX_MESSAGES));
      notify(`已转发给${target.name}`, { type: 'success' });
    } catch {
      notify(`没转发成，本地存储不可用`, { type: 'error' });
    }
  }
  // 发送失败的用户气泡点重试（屏 33）：原地重跑回复段
  async function retryFailedUser(id) {
    if (busy || destroyed) return false;
    const m = messages.find((x) => x.id === id);
    if (!m) return false;
    m.sendState = 'sent';
    syncView(m); save(true);
    setBusy(true);
    lastReplyText = '';
    try {
      await runAssistant(m.text, { skipRules: true, imageIds: m.imageIds || [], userMsgId: m.id });
      await drainPendingQueue();
    } finally {
      if (!destroyed) setBusy(false);
    }
    return true;
  }
  // 离线队列（屏 33）：话先存本地，联网自动发；手动重试明说状态
  let drainingOffline = false;
  async function drainOfflineQueue(manual = false) {
    if (drainingOffline || busy || destroyed) return;
    const queued = messages.filter((m) => m.role === 'user'
      && m.sendState === 'queued');
    if (!state.online) {
      if (manual) notify('还没联网，话存本地，好了自动发', { type: 'error' });
      return;
    }
    if (!queued.length) return;
    drainingOffline = true;
    setBusy(true);
    try {
      for (const m of queued) {
        m.sendState = 'sent';
        syncView(m); save(true);
        await runAssistant(m.text, { skipRules: true, imageIds: m.imageIds || [], userMsgId: m.id });
      }
      await drainPendingQueue();
    } finally {
      drainingOffline = false;
      if (!destroyed) setBusy(false);
    }
  }
  function systemNote(text) {
    const m = addMessage({
      id: uid(), role: 'assistant', text, at: Date.now(),
      status: 'done', footnote: '', retryText: '', kind: 'system',
    });
    maybeScroll(); save(true);
    return m;
  }

  // ---- 滚动策略 ----
  function nearBottom() {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;
  }
  function scrollToBottom(smooth = false) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  }
  function maybeScroll() {
    if (stick) scrollToBottom(false);
    else downBtn.hidden = false;
  }
  scroller.addEventListener('scroll', () => {
    stick = nearBottom();
    downBtn.hidden = stick || messages.length === 0;
  }, { passive: true });
  downBtn.addEventListener('click', () => {
    stick = true;
    downBtn.hidden = true;
    scrollToBottom(true);
  });
  stopBtn.addEventListener('click', () => {
    if (!abortCtl || stopBtn.disabled) return;
    stopBtn.disabled = true;
    stopBtn.textContent = '停止中…';
    abortCtl.abort();
    activePiLoop?.abort();
  });

  function setBusy(next) {
    busy = next;
    if (!busy) { stopBtn.disabled = false; stopBtn.textContent = '停止生成'; }
    stopBtn.hidden = !(busy && abortSupported);
    if (onBusyChange) onBusyChange(busy);
  }

  function assistantReply(text, { footnote = '', status = 'done', retryText = '', retryImageIds = [], imageIds = [], personaDraftId = '', webWidgets = [], failKind = '', voice = null } = {}) {
    lastReplyText = String(text || '');
    const m = addMessage({ id: uid(), role: 'assistant', text, at: Date.now(), status, footnote, retryText, retryImageIds, imageIds, personaDraftId, failKind, voice, webWidgets: normalizeWidgets(webWidgets) });
    maybeScroll();
    save(true);
    return m;
  }

  // 写入暂停真因（R3 P1）：注入优先，缺省读 llm 终态；区分真私密/未确证。
  function pauseInfo() {
    try {
      return props.deps?.writePauseInfo?.() || deps.memory.writePauseInfo
        || memoryWritePauseInfo();
    } catch { return { paused: false, kind: null, reason: null, recovery: null }; }
  }
  // 没存上脚注：不靠模型口头回复蒙混（R3 P0 假成功观感根治）。
  function notSavedFootnote(pause) {
    return pause.kind === 'private'
      ? '这条没存上 · 私密模式开着，记忆写入已暂停'
      : `这条没存上 · ${pause.reason || '记忆写入已暂停'}；${pause.recovery || ''}`;
  }

  // 本地记忆直答（未填 key / 离线时）：诚实标注来源，不冒充模型回答。
  async function localRecallAnswer(text) {
    try {
      const raw = await deps.memory.recall(text, 5, { friendId: threadId() });
      // 直答展示门槛收紧（R3 P2）：recall 阈值 0.08 偏松（modules/recall.js
      // RECALL_THRESHOLD），问「我喜欢喝什么」会把「妈妈生日…」带进来。
      // 展示层只留真相关：关键词命中 / 语义 cos 高 / 总分高；无 parts
      // 的注入实现保持兼容不误杀。注入 prompt 的召回不受此过滤影响。
      const hits = raw.filter((i) => {
        const p = i.parts;
        if (!p) return true;
        return p.keyword > 0 || p.cos >= 0.35 || (i.score ?? 0) >= 0.3;
      });
      if (!hits.length) return null;
      return {
        text: `我记得这些：\n${hits.map((i) => `· ${stripMemoryPrefix(i.text)}`).join('\n')}`,
        footnote: `从本地记忆里找到 ${hits.length} 条`,
      };
    } catch {
      return null;
    }
  }

  // 插话注入点切段：注入前的 delta 留在旧段（插话气泡上方），
  // 注入后的回复进新段（插话气泡下方）。旧段为空（纯工具轮）
  // 直接撤掉，不留双 typing 气泡。
  function onSteerInjected(text) {
    if (!activeRun || destroyed) return;
    const entry = activeRun.pendingSteers.find((s) => !s.injected && s.text === text)
      || activeRun.pendingSteers.find((s) => !s.injected);
    if (!entry) return;
    entry.injected = true;
    entry.msg.footnote = '';
    syncView(entry.msg);
    const prev = activeRun.current;
    if (prev && !prev.text.trim()) {
      activeRun.segments = activeRun.segments.filter((s) => s !== prev);
      removeMessage(prev.id);
    } else if (prev) {
      prev.status = 'done';
      prev.retryText = '';
      syncView(prev);
    }
    const seg = addMessage({
      id: uid(), role: 'assistant', text: '', at: Date.now(),
      status: 'typing', footnote: '', retryText: activeRun.userText,
    });
    activeRun.segments.push(seg);
    activeRun.current = seg;
    maybeScroll();
    save(true);
  }

  // busy 插话入口（composer 发送钮 busy 态走这里）：pi 循环在跑
  // 走 steering 下一轮生效；无循环排队当前条回完续跑。气泡即时
  // 上屏+脚注明说状态，不假装已生效；非 busy 返回 false 由
  // 调用方走正常 send。
  function steerOrQueue(raw, kind = 'steer') {
    const text = String(raw || '').trim().slice(0, MAX_INPUT);
    if (!text || !busy || destroyed) return false;
    stick = true;
    downBtn.hidden = true;
    const viaPi = kind === 'followUp'
      ? activePiLoop?.followUp(text) : activePiLoop?.steer(text);
    const msg = addMessage({
      id: uid(), role: 'user', text, at: Date.now(), status: 'done',
      footnote: viaPi
        ? (kind === 'followUp' ? '排队中 · 这条回完就接' : '插话 · 下一轮生效')
        : '排队中 · 这条回完就接',
      retryText: '',
    });
    if (viaPi) {
      // activeRun 与 pi 循环同生共死（循环起前建、收尾后清），
      // viaPi 为真时必有 activeRun 记账注入切段。
      activeRun?.pendingSteers.push({ msg, text, injected: false });
    } else {
      pendingQueue.push({ msg, text });
    }
    scrollToBottom(true);
    save(true);
    // 插话记忆抽取（复评残差）：插话也是用户原话，规则抽取同正常
    // 发送口径（疑问句不抽、私密/暂停不存），不因 busy 丢记忆。
    void (async () => {
      try {
        if (QUESTION_RE.test(text) || pauseInfo().paused) return;
        const detailed = (deps.extractByRulesDetailed(text) || [])
          .map((r) => ({ text: stripMemoryPrefix(r.text), source: r.source }))
          .filter((r) => r.text);
        let saved = 0;
        for (const r of detailed) {
          const item = await deps.memory.add(r.text,
            { source: r.source === 'import' ? 'import' : '聊天', friendId: threadId() });
          if (item) saved += 1;
        }
        if (saved && !destroyed) {
          msg.footnote = `${msg.footnote} · 已记住 ${saved} 条`;
          syncView(msg); save(true);
          if (onCountsChange) onCountsChange();
        }
      } catch { /* 抽取失败不打断插话，记忆面板无此条即事实 */ }
    })();
    return true;
  }

  // 工具循环（A 方案 + pi-agent-core 吸收）：循环本体（steering/
  // follow-up 队列、中止、事件流、并行工具、schema 校验）归 pi；
  // 传输走自定义 streamFn 接现有 chatWithTools/chatStream（原生桥
  // 绕 CORS、BYOK 双协议），执行走 toolLayer.execute（权限闸/胶囊/
  // 断连队列单源）。原生不支持降级 JSON 意图、意图不上屏、防打转
  // 上限（3 轮/4 调用/派单 1 次）语义与旧手写循环一致，见
  // src/modules/pi-agent.js。
  async function runToolLoop(sys, history, onDelta) {
    const cfg = (() => {
      try { return llmModule.effectiveCfg || {}; } catch { return {}; }
    })();
    const protocol = cfg.protocol || 'openai';
    const toolImages = []; // run_code 等本地工具出的图（dataUrl）
    const toolWebWidgets = []; // show_web 互动页面（沙箱 iframe）
    const loop = createPiToolLoop({
      chatWithTools: deps.chatWithTools,
      chatStream: deps.chatStream,
      protocol,
      protocolTools: toolsForProtocol(protocol),
      tools: availableToolSchemas(),
      executeTool: async (call) => {
        const r = await deps.toolLayer.execute(call);
        // 工具图只进气泡不进模型上下文（forModel 已是人话结论）
        if (Array.isArray(r?.webWidgets)) {
          for (const w of normalizeWidgets(r.webWidgets)) {
            if (toolWebWidgets.length < 2) toolWebWidgets.push(w);
          }
        }
        if (Array.isArray(r?.images)) {
          for (const d of r.images) {
            if (typeof d === 'string' && d.startsWith('data:image/')
              && toolImages.length < 4) toolImages.push(d);
          }
        }
        return r;
      },
      parseJsonIntent,
      modelName: cfg.model || 'byok',
      // 不支持原生 tools 的缓存键：供应商配置身份，绝不含 key
      providerKey: [protocol, cfg.providerId || cfg.presetId || '',
        cfg.base || '', cfg.model || ''].join('|'),
      onEvent: (event) => {
        if (event.type === 'message_start' && event.message?.role === 'user') {
          const text = typeof event.message.content === 'string'
            ? event.message.content
            : (event.message.content || []).map((p) => p?.text || '').join('');
          onSteerInjected(text);
        }
      },
    });
    activePiLoop = loop;
    // 循环未起时排队的插话转入 pi steering（气泡已上屏、history
    // 已排除，注入时切段）；转入失败的留在 pendingQueue 回完续跑。
    if (pendingQueue.length && activeRun) {
      const remain = [];
      for (const item of pendingQueue) {
        if (loop.steer(item.text)) {
          item.msg.footnote = '插话 · 下一轮生效';
          syncView(item.msg);
          activeRun.pendingSteers.push({ msg: item.msg, text: item.text, injected: false });
        } else remain.push(item);
      }
      pendingQueue = remain;
      save(true);
    }
    try {
      const res = await loop.run({
        systemPrompt: sys, messages: history, onDelta, signal: abortCtl?.signal,
      });
      return { text: res.text, executedTools: res.executedTools || [], images: toolImages, webWidgets: toolWebWidgets };
    } finally {
      if (activePiLoop === loop) activePiLoop = null;
    }
  }

  function markUserRead(userText, userMsgId = '') {
    const m = (userMsgId && messages.find((x) => x.id === userMsgId))
      || [...messages].reverse()
        .find((x) => x.role === 'user' && x.text === userText
          && x.sendState !== 'failed');
    if (m && m.sendState !== 'read') {
      m.sendState = 'read';
      syncView(m); save(true);
    }
  }
  function markUserFailed(userText, userMsgId = '') {
    const m = (userMsgId && messages.find((x) => x.id === userMsgId))
      || [...messages].reverse()
        .find((x) => x.role === 'user' && x.text === userText);
    if (m) {
      m.sendState = 'failed';
      syncView(m); save(true);
    }
  }

  async function runAssistant(userText, { skipRules = false, imageIds = [], userMsgId = '' } = {}) {
    const gen = generation;
    const alive = () => !destroyed && gen === generation;

    // 1) 本地指令：查记忆（离线可用，不走模型）
    if (!imageIds.length && LOCAL_QUERY_RE.test(userText)) {
      const items = deps.memory.list('active', { friendId: threadId() });
      const cand = deps.memory.stats?.().candidate || 0;
      assistantReply(
        items.length
          ? `我本地记住了 ${items.length} 条：\n${items.slice(0, 8).map((i) => `· ${stripMemoryPrefix(i.text)}`).join('\n')}${items.length > 8 ? `\n…还有 ${items.length - 8} 条，在记忆面板看全部` : ''}`
          : '我还没记住什么呢，跟我说「记住我喜欢…」试试。',
        { footnote: cand ? `另有 ${cand} 条待你确认` : '' },
      );
      return;
    }

    // 1.5) 聊天驱动配置：换形象/主题/模式/昵称/生成形象等本地指令
    // 先于规则抽取与模型执行（指令不进记忆本体），回执即助理气泡，
    // 界面经 avatar 单源订阅即变。生成类费用确认闸在装配层执行器内。
    if (!imageIds.length && deps.chatTool) {
      let receipt = null;
      const presetBefore = state.presetId;
      // 生图进度卡（屏 07）：真等待计时 + 估算进度，好了换成图
      const isImageGen = /拍一张|发(张|个)?(照片|自拍|图)|生图|画一(张|个)|生成.{0,6}(图|照片|形象)|看看你现在/.test(userText);
      let genMsg = null;
      let genTimer = 0;
      if (isImageGen) {
        genMsg = addMessage({
          id: uid(), role: 'assistant', text: '正在生成', at: Date.now(),
          status: 'typing', footnote: '', retryText: '', kind: 'image-gen',
          genStartedAt: Date.now(),
        });
        systemNote('生成中可继续聊天，好了她会发过来');
        maybeScroll();
        genTimer = setInterval(() => {
          if (!destroyed && messages.includes(genMsg)) syncView(genMsg);
        }, 1000);
      }
      try { receipt = await deps.chatTool(userText); }
      catch (e) {
        try { console.warn('[chat-stream] 本地指令失败', e); } catch { /* 同 friendlyError */ }
        receipt = '这条指令没执行成，界面没动，你再说一次试试。';
      } finally {
        clearInterval(genTimer);
        if (genMsg) removeMessage(genMsg.id);
      }
      // 换形象指令经 store->router 延一帧才 update() 换线：回执若抢先
      // 落旧线，换线后就被藏起来（e2e 实锤）。等两帧让换线落定，
      // 回执投递到当前（新形象）线；同形象 generation 变化（清痕）
      // 仍丢弃，destroyed 一律丢弃。
      if (receipt != null) {
        await new Promise(r => (typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => requestAnimationFrame(r))
          : setTimeout(r, 50)));
      }
      if (destroyed) return;
      if (!alive() && state.presetId === presetBefore) return;
      if (receipt != null) {
        // 带图回执（她发照片）：图落本地图片仓（与用户发图同仓，
        // 可删/淘汰明说），气泡真显图；存不进明说，不假装发了。
        if (typeof receipt === 'object' && Array.isArray(receipt.images)) {
          const imageIds = [];
          let saveFailed = false;
          for (const d of receipt.images.slice(0, 4)) {
            try { imageIds.push(deps.visionStore.put(d).id); }
            catch { saveFailed = true; }
          }
          assistantReply(String(receipt.text || '')
            + (saveFailed && !imageIds.length
              ? '（照片生成了但没存进手机本地存储，删点旧图再让我发一次。）' : ''),
          { imageIds, personaDraftId: receipt.personaDraft?.draftId || '', webWidgets: receipt.webWidgets || [] });
          return;
        }
        const receiptText = String(receipt);
        const genFailed = isImageGen
          && /没(生成|画|发)成|生成失败|生图失败|不支持生图|还没配|没配好|先不发|取消/.test(receiptText);
        if (genFailed) {
          assistantReply(receiptText, {
            status: 'error', retryText: userText, failKind: 'image-gen',
          });
        } else assistantReply(receiptText);
        return;
      }
    }

    // 2) 规则抽取先落盘（不依赖模型）。疑问句不抽，避免「我喜欢喝什么？」被存成记忆。
    let ruled = [];
    let ruledSaved = 0;
    // 脚注按成因明说（R7 fe P2）：admit_outcome 区分真记住/静默吸收/
    // 近重待确认/冲突待确认/转发待确认/先前候选被取代。旧口径只看
    // status 猜：近重候选误标「转发内容」、吸收报「已记住」条数没涨。
    // 注入实现无 admit_outcome 时按来源档+conflict_with 兜底推断，
    // 用户原话的候选永不标转发。
    const oc = {
      remembered: 0, absorbed: 0, exactDup: 0, nearCand: 0, conflictCand: 0,
      forwardedCand: 0, otherCand: 0, clearedCand: 0, supersededActive: 0,
    };
    const noteOutcome = (item, detailedSource) => {
      const o = item.admit_outcome;
      if (o) {
        for (const s of o.superseded || []) {
          if (s.status === 'candidate') oc.clearedCand++;
          else if (s.status === 'active') oc.supersededActive++;
        }
        if (o.action === 'deduped' && o.reason !== 'trusted-corroboration-promoted') {
          oc.absorbed++;
          if (o.reason === 'exact-duplicate') oc.exactDup++;
          return;
        }
        if (item.status === 'candidate') {
          if (o.reason === 'semantic-near-dup-candidate') oc.nearCand++;
          else if (o.reason === 'conflict-marked') oc.conflictCand++;
          else if (detailedSource === 'import') oc.forwardedCand++;
          else oc.otherCand++;
          return;
        }
        oc.remembered++;
        return;
      }
      if (item.status === 'candidate') {
        if (detailedSource === 'import') oc.forwardedCand++;
        else if (Array.isArray(item.conflict_with) && item.conflict_with.length) oc.nearCand++;
        else oc.otherCand++;
      } else oc.remembered++;
    };
    const candTotal = () => oc.nearCand + oc.conflictCand + oc.forwardedCand + oc.otherCand;
    const savedFootnote = (suffix = ' · 存在手机本地') => {
      const segs = [
        oc.remembered ? rememberedLine(state, oc.remembered) : '',
        oc.supersededActive ? '取代了旧说法' : '',
        oc.absorbed > oc.exactDup ? '和已记住的太像，没重复记' : '',
        oc.exactDup ? '已经记着了，没重复记' : '',
        oc.nearCand ? `和已记住的太像，${oc.nearCand} 条待你确认` : '',
        oc.conflictCand ? `和已记住的说法冲突，${oc.conflictCand} 条待你确认` : '',
        oc.forwardedCand ? `转发内容 ${oc.forwardedCand} 条待你确认` : '',
        oc.otherCand ? `${oc.otherCand} 条待你确认` : '',
        oc.clearedCand ? `先前待确认的 ${oc.clearedCand} 条已被新说法取代，不用再确认了` : '',
      ].filter(Boolean);
      return segs.join(' · ')
        + ((oc.remembered || candTotal()) && segs.length ? suffix : '');
    };
    // 无模型/离线回执正文同样按成因，不拿「记下来啦/转发内容」套所有档。
    const savedLead = () => {
      if (oc.remembered) return '记下来啦，已存进手机本地记忆。';
      if (oc.nearCand) {
        return '这条和已记住的太像，我先放成待确认了，没让两条并存；去记忆面板确认（合并成一条）或拒绝（保留旧的）。';
      }
      if (oc.conflictCand) {
        return '这条和已记住的说法冲突，我先放成待确认了；去记忆面板裁决，确认后才取代旧说法。';
      }
      if (oc.forwardedCand) {
        return '这是转发内容，我先存成待确认，没直接当你的话记住；去记忆面板确认后才算数。';
      }
      if (oc.absorbed) {
        return oc.exactDup === oc.absorbed
          ? '这条已经记着了，我没重复记。'
          : '这条和已记住的太像，我没重复记，记忆里还是原来那条。';
      }
      return '这条先存成待确认了，去记忆面板确认后才算数。';
    };
    if (!skipRules && !QUESTION_RE.test(userText) && (!imageIds.length || /记住|记下|别忘了/.test(userText))) {
      try {
        // 祈使前缀(记住/别忘了…)不进记忆本体(R1 P1): 落盘前剥掉,
        // 否则面板展示和 prompt 注入都带着「记住我喜欢…」。
        const detailed = (deps.extractByRulesDetailed(userText) || [])
          .map((r) => ({ text: stripMemoryPrefix(r.text), source: r.source }))
          .filter((r) => r.text);
        ruled = detailed.map((r) => r.text);
        for (const r of detailed) {
          const item = await deps.memory.add(r.text,
            { source: r.source === 'import' ? 'import' : '聊天', friendId: threadId() });
          if (item) {
            ruledSaved++;
            noteOutcome(item, r.source);
          }
        }
        if (ruledSaved && onCountsChange) onCountsChange();
      } catch (e) {
        console.warn('[chat-stream] 规则抽取落盘失败', e);
        ruled = [];
        ruledSaved = 0;
        for (const k of Object.keys(oc)) oc[k] = 0;
      }
    }
    const pause = pauseInfo();
    // 情绪引擎（P0-①）：路径分叉前更新——未填 key/离线也算数；
    // 私密 fail-closed（privateMode 或 pause 私密/未知一律不更新不留痕）；
    // 重试（skipRules）不重复计情绪。guidance 拼系统提示词之后。
    const emotionTurn = (state.privateMode || pause.kind === 'private' || skipRules) ? null : (() => {
      try { return emotion.processTurn(state.emotionPersonaId, userText, { mode: state.intimacyMode }); }
      catch (e) { console.warn('[chat-stream] 情绪引擎失败（聊天不受影响）', e); return null; }
    })();
    const emotionFootnote = emotionTurn && emotionTurn.tone === 'praise'
      ? `她心情变好了 · 好感 +${emotionTurn.deltaAffinity}` : '';
    const writePaused = ruled.length > 0 && ruledSaved === 0
      && (pause.paused || deps.memory.writePaused === true
        || deps.memory.stats?.().write_paused === true);
    if (!alive()) return;

    // 3) 未填 key：回执 / 本地记忆直答 / 引导，状态明说
    if (imageIds.length && !state.llmConfigured) {
      assistantReply('图我收到了，存在手机本地了。识图要走你配置的视觉模型——先去「我的 → 模型 API」填好 key，回来点重试我就能看图了。',
        { status: 'error', retryText: userText, retryImageIds: imageIds, footnote: '图片已存手机本地，可在气泡里删除' });
      return;
    }
    // 本地兜底已开启且非私密暂停、无图：未配云端也放行，传输层
    // 路由走本地小模型（私密 fail-closed 不变，图本地看不了）。
    const localFallbackArmed = state.localLlmEnabled && !imageIds.length;
    if (!state.llmConfigured && !(localFallbackArmed && !writePaused)) {
      if (writePaused) {
        assistantReply(pause.kind === 'private'
          ? '私密模式开着，这条我没有往记忆里存。关掉私密模式（我的 → 数据与私密）再跟我说一次，我就记下来。'
          : `这条没存上：${pause.reason || '记忆写入已暂停'}。${pause.recovery || ''}，再跟我说一次我就记下来。`, {
          footnote: notSavedFootnote(pause),
        });
        return;
      }
      if (ruledSaved) {
        assistantReply(savedLead()
          + (state.llmSavedConfigured
            ? '\n模型已配置，当前暂停远程；关掉私密模式就能真聊。'
            : '\n填好「我的 → 模型 API」我就能真聊了；现在记 / 查记忆都正常。'), {
          footnote: savedFootnote(),
        });
        return;
      }
      const local = QUESTION_RE.test(userText) ? await localRecallAnswer(userText) : null;
      if (!alive()) return;
      if (local) {
        assistantReply(`${local.text}\n这是从本地记忆里找的，${state.llmSavedConfigured && state.privateMode ? '模型已配置，私密模式暂停远程，关掉后我能聊得更自然' : '配好模型后我能聊得更自然'}。`, { footnote: local.footnote });
        return;
      }
      assistantReply(state.llmSavedConfigured && state.privateMode
        ? '模型已配置 · 私密模式暂停远程与记忆写入，配置没有丢。关掉私密模式（我的 → 数据与私密）就能真聊；已有记忆照常可查。'
        : '我还没配好模型呢——点上方「去设置」配好就能真聊。现在我可以先帮你记东西，说「记住…」就行，记忆都在手机本地。');
      return;
    }

    // 4) 离线：规则已落盘；能本地记忆直答就直答，否则 error 气泡可重试
    if (imageIds.length && !state.online) {
      assistantReply('现在离线，图看不了——图片已存手机本地，联网后点重试我接着看。',
        { status: 'error', retryText: userText, retryImageIds: imageIds, footnote: '图片已存手机本地' });
      return;
    }
    if (!state.online && !localFallbackArmed) {
      const local = QUESTION_RE.test(userText) ? await localRecallAnswer(userText) : null;
      if (!alive()) return;
      if (local) {
        assistantReply(`${local.text}\n当前离线，这是从本地记忆里找的，联网后我能聊得更自然。`, { footnote: local.footnote });
        return;
      }
      // 离线队列（屏 33）：话先存本地待发送，联网自动发，不叠错误气泡。
      // 规则已落盘的先回执记住，聊天段排队；写入暂停明说没存上。
      const userMsg = [...messages].reverse()
        .find((m) => m.role === 'user' && m.text === userText);
      if (userMsg) {
        userMsg.sendState = 'queued';
        syncView(userMsg); save(true);
      }
      if (writePaused) {
        assistantReply(
          `这条没存上：${pause.reason || '记忆写入已暂停'}。${pause.recovery || ''}。话我先排队，联网后自动发。`,
          { footnote: notSavedFootnote(pause) },
        );
      } else if (ruledSaved) {
        assistantReply(savedLead() + '聊天这句先排队，联网后我接着聊。',
          { footnote: savedFootnote() });
      } else {
        systemNote('话先存本地，联网后自动发');
      }
      return;
    }

    // 5) 相关记忆注入 + 流式
    let recalled = [];
    try {
      // harmful-suspect 不进 system 注入（评审 E9 纵深：recall 层已排除，
      // 注入 deps 的实现若漏过滤，这里再挡一道）
      recalled = (await deps.memory.recall(userText, 5, { friendId: threadId() }))
        .filter((i) => !(Array.isArray(i.flags) && i.flags.includes('harmful-suspect')));
    } catch {
      recalled = [];
    }
    if (!alive()) return;
    const autoRemember = (() => { try { return isMemoryAutoRemember(); } catch { return true; } })();
    const justSaved = ruledSaved ? ruled : [];
    // 本地情境感知（日历/短信摘要/天气/位置标签）：10 分钟缓存；
    // 私密模式不读不拼；短信只类别计数、位置只标签（context-signals 硬线）。
    let ctxGuide = '';
    if (!state.privateMode) {
      try {
        const cache = globalThis.__saContextCache;
        if (cache && Date.now() - cache.at < 10 * 60e3) ctxGuide = cache.guide;
        else {
          // 与主动惦记同一份逐项开关：没开的路绝不读（同意语义一致）；
          // 800ms 超时截断，情境读取永不拖住发送。
          const sig = createProactive().settings().signals;
          const snap = await Promise.race([
            readContext({
              native: globalThis.Capacitor?.Plugins?.Secretary,
              sources: { calendar: sig.calendar, sms: sig.sms, weather: sig.weather, place: sig.place },
            }),
            new Promise((r) => setTimeout(() => r(null), 800)),
          ]);
          ctxGuide = snap ? contextGuidance(snap) : '';
          if (snap) globalThis.__saContextCache = { at: Date.now(), guide: ctxGuide };
        }
      } catch { ctxGuide = ''; }
    }
    const priorAssistant = [...messages].reverse()
      .find((m) => m.role === 'assistant' && m.status === 'done' && m.text.trim());
    const personaGuide = personaTurnGuide(state.presetId, userText, {
      mode: state.intimacyMode,
      shareLife: !priorAssistant || Date.now() - Number(priorAssistant.at || 0) > 6 * 3600e3,
      recentTexts: messages.filter((m) => m.role === 'assistant' && m.text).slice(-4).map((m) => m.text),
    });
    // 记得昨天（alive 未完话题）：跨天/久别才回扣，私密不注入。
    const openGuide = state.privateMode ? '' : openThreadGuidance(messages, {
      lastChatAt: priorAssistant ? Number(priorAssistant.at || 0) : 0,
    });
    const sys = effectiveSystemPrompt(meta().persona, undefined, state.presetId)
      + (personaGuide ? `\n${personaGuide}` : '') + ctxGuide
      + (openGuide ? `\n${openGuide}` : '')
      + (emotionTurn ? `\n${emotionTurn.guidance}` : '')
      + (!state.privateMode && touchSummary(localStorage, state.presetId)
        ? `\n${touchSummary(localStorage, state.presetId)}` : '')
      + (recalled.length
        // 召回片段进注入前剥舞台指示并去重：记忆里若混进旧回复的
        // 括号旁白/复读段，不许原样回喂教模型继续演（真机缺陷）。
        ? `\n你本地记住的关于用户的事（自然用上，别逐条复述）：\n${[...new Set(recalled
          .map((i) => stripStageDirections(stripMemoryPrefix(i.text)))
          .filter(Boolean))].map((t) => `- ${t}`).join('\n')}`
        : '')
      + (justSaved.length && !writePaused
        ? `\n用户刚告诉你的这些已经存进本地记忆了：${justSaved.map((t) => `「${t}」`).join('、')}。自然接话确认已记住即可，绝不要让用户再说一遍「记住…」，也不要索要确认。`
        : '')
      + (autoRemember && !writePaused
        ? '\n记忆是自动记住模式：用户顺带提到的事实系统会自动存好，你不要让用户重复说「记住…」，不要说「待你确认/去确认一下」这类话。'
        : '')
      + (deps.toolLayer
        ? `\n${toolPromptSection({
          connected: deps.connect?.state === 'connected',
          configured: !!deps.connect?.configured,
        })}`
        : '')
      + (imageIds.length
        ? '\n用户刚发了图片给你看：先以你的人设身份给真实反应（惊讶、馋、调侃、关心），不要罗列画面元素写说明文；结合你记住的他的事自然接话，最后可自然追问一句。但若是截图/票据/报错，立刻切专业模式：结构化提取关键信息、给解法，不嬉皮。'
        : '');
    const queuedIds = new Set(pendingQueue.map((q) => q.msg.id));
    if (imageIds.length) {
      const vs = deps.visionSupport();
      if (vs.supported === false) {
        assistantReply(`这张图我看不了：${vs.note}图片已存手机本地，换个视觉模型后点重试就能看。`,
          { status: 'error', retryText: userText, retryImageIds: imageIds, footnote: '当前模型不支持识图' });
        return;
      }
    }
    const history = cleanHistoryForModel(messages
      // 胶囊原文不进模型历史：后台产物不污染人格上下文（评审 P1）；
      // 排队插话气泡也不进本轮 history（pi 注入/回完续跑时才算
      // 数，进了会与注入消息重复、顺序也错）。
      // 助理历史再过卫生清洗：旧括号舞台指示与整段复读不回喂
      // 模型（显示原文不动），断自我复制回路（2026-12-22 真机）。
      .filter((m) => m.status === 'done' && m.text.trim() && !m.capsuleId
        && !queuedIds.has(m.id))
      .slice(-12)
      .map((m) => ({
        role: m.role,
        content: m.quote?.text
          ? `（引用${m.quote.name || '她'}：${m.quote.text}）${m.text}`
          : m.text,
      })));
    // 追问带图：本轮没发图但最近用户消息带图时继续挂最近一张，连聊不断片
    let carryIds = imageIds;
    if (!carryIds.length) {
      const recent = [...messages].reverse()
        .filter((m) => m.role === 'user').slice(0, 2)
        .find((m) => m.imageIds?.length);
      if (recent && messages.indexOf(recent) < messages.length - 1) {
        carryIds = recent.imageIds.slice(-1);
      }
    }
    if (carryIds.length && history.length) {
      const parts = [];
      for (const id of carryIds) {
        const parsed = parseDataUrl(deps.visionStore.get(id)?.dataUrl || '');
        if (parsed) parts.push({ type: 'image', mediaType: parsed.mediaType, data: parsed.data });
      }
      if (!parts.length && imageIds.length) {
        assistantReply('图片已经不在手机本地了（可能被删除或淘汰），重新发一张吧。',
          { status: 'error', retryText: userText });
        return;
      }
      if (parts.length) {
        const last = history[history.length - 1];
        history[history.length - 1] = {
          role: last.role,
          content: [...parts, { type: 'text', text: last.content }],
        };
      }
    }

    let out = addMessage({
      id: uid(), role: 'assistant', text: '', at: Date.now(),
      status: 'typing', footnote: '', retryText: userText, retryImageIds: imageIds,
    });
    activeRun = {
      userText,
      segments: [out],
      current: out,
      pendingSteers: [],
      capsuleIdsBefore: new Set(messages.filter((m) => m.capsuleId).map((m) => m.capsuleId)),
    };
    maybeScroll();
    let acc = '';
    let lastExprState = '';
    if (onExpression) onExpression(null); // 新一轮不带上一句的脸
    abortCtl = abortSupported ? new AbortController() : null;
    setBusy(true); // 刷新停止钮可见性（abortCtl 就绪后）
    try {
      const onDelta = (d) => {
        if (!alive()) return;
        if (!acc && onPhaseChange) onPhaseChange('speaking'); // 首字到达=她开口了
        acc += d;
        // 逐句表情（muse-talk 机制）：当前句情绪变了才切脸，
        // 无强线索回 idle 不夸张；说话律动由舞台 speaking 叠加层保住。
        if (onExpression) {
          const st = avatarStateForEmotion(latestEmotion(acc));
          if (st !== lastExprState) { lastExprState = st; onExpression(st); }
        }
        const seg = activeRun?.current || out;
        if (seg._burstFull) seg.text = seg._burstFull; // 连发截断前的全文
        // pi 轮间分隔换行只对单气泡有意义，新段开头不留空行
        seg.text += seg.text ? d : d.replace(/^\n+/, '');
        // 闲聊短句连发（2026-12-25「一大堆很固定」）：流式只露
        // 第一条短气泡，后面的定稿后随机停顿逐条蹦，不先堆一屏。
        // 认真办事/识图/插话分段照常整段流式。
        if (!isSeriousRequest(userText) && !imageIds.length
          && (activeRun?.segments?.length || 1) === 1) {
          const fullSeg = seg.text;
          const nl = fullSeg.indexOf('\n');
          const sent = fullSeg.search(/[。！？…]/);
          const cut = nl > 0 ? nl : sent > 0 ? sent + 1 : Math.min(fullSeg.length, 30);
          seg.text = fullSeg.slice(0, cut);
          seg._burstFull = fullSeg;
        }
        seg.status = 'streaming';
        syncView(seg);
        save();
        maybeScroll();
      };
      let full;
      let executedTools = [];
      let toolImages = [];
      let toolWebWidgets = [];
      if (deps.toolLayer && deps.chatWithTools) {
        const loopRes = await runToolLoop(sys, history, onDelta);
        full = loopRes.text; executedTools = loopRes.executedTools || [];
        toolImages = loopRes.images || [];
        toolWebWidgets = loopRes.webWidgets || [];
      } else {
        full = abortSupported
          ? await deps.chatStream([{ role: 'system', content: sys }, ...history], onDelta, { signal: abortCtl.signal })
          : await deps.chatStream([{ role: 'system', content: sys }, ...history], onDelta);
      }
      if (!alive()) return;
      let rawFinal = String(full || acc || '').trim();
      // 模板拒绝/空回复重试换招（2026-12-27 绒绒连环罐头拒绝）：
      // 罐头句不落盘，重试时明说上一句作废、按人设自然接话；
      // 历史已由 cleanHistoryForModel 去毒。只重试一次，仍罐头
      // 走人话兜底，禁模板拒绝上屏。
      if (!rawFinal || isTemplateRefusal(rawFinal)) {
        try {
          acc = '';
          for (const seg of activeRun?.segments || [out]) { seg.text = ''; delete seg._burstFull; }
          syncView(out);
          const retrySys = `${sys}\n上一句回复作废，不要道歉、不要说无法提供或没有找到结果，就按你的人设自然接住用户这句话，短句真人腔。`;
          let retryFull;
          if (deps.toolLayer && deps.chatWithTools) {
            const r = await runToolLoop(retrySys, history, onDelta);
            retryFull = r.text; executedTools = r.executedTools || executedTools;
            toolImages = [...toolImages, ...(r.images || [])].slice(0, 4);
          toolWebWidgets = [...toolWebWidgets, ...(r.webWidgets || [])].slice(0, 2);
          } else {
            retryFull = abortSupported
              ? await deps.chatStream([{ role: 'system', content: retrySys }, ...history], onDelta, { signal: abortCtl.signal })
              : await deps.chatStream([{ role: 'system', content: retrySys }, ...history], onDelta);
          }
          if (!alive()) return;
          const retryText = String(retryFull || acc || '').trim();
          rawFinal = (!retryText || isTemplateRefusal(retryText))
            ? refusalFallbackText(state.presetId, userText) : retryText;
        } catch {
          if (!alive()) return;
          rawFinal = refusalFallbackText(state.presetId, userText);
        }
      }
      // 定稿卫生：括号舞台指示与段内复读不落盘、不进下一轮历史
      // （流式过程已上屏，定稿替换为干净版）。剥到只剩旁白时
      // 给一句人话，不把舞台指示端给用户。假成功后闸先行：模型
      // 路径没真调发照片/朋友圈工具，谎称发好/仿写计费回执换成
      // 明说没真发（2026-12-23 P1）。
      const finalText = ensureReplyText(cleanAssistantText(guardFakeToolReceipt(rawFinal, userText, executedTools, state.presetId)), userText, state.presetId)
        || '嗯，我在听，你继续说。';
      // 分段定稿：单段保持旧口径整段 finalText；多段（插话切段）
      // 逐段 trim、空段撤掉，脚注/抽取落末段，顺序不回填合并。
      const segments = activeRun?.segments?.length ? [...activeRun.segments] : [out];
      if (segments.length === 1) {
        out.text = finalText;
      } else {
        for (const seg of segments) seg.text = cleanAssistantText(guardFakeToolReceipt(seg.text, userText, executedTools));
        const kept = segments.filter((s) => s.text);
        for (const seg of segments) {
          if (!seg.text) removeMessage(seg.id);
        }
        out = kept[kept.length - 1] || out;
        if (!kept.length) {
          out = addMessage({
            id: uid(), role: 'assistant', text: finalText, at: Date.now(),
            status: 'done', footnote: '', retryText: '',
          });
        }
        if (activeRun) {
          activeRun.segments = kept.length ? kept : [out];
          activeRun.current = out;
        }
      }
      // 短句连发定稿：闲聊拆 1–4 条短气泡，随机停顿逐条蹦
      // （typing 气泡先占位）；认真/识图/插话分段不拆。内容不丢，
      // 脚注与抽取仍按全文 finalText，脚注落末条气泡。
      if ((activeRun?.segments?.length || 1) === 1) {
        const bubbles = splitBubbles(finalText,
          { serious: isSeriousRequest(userText) || imageIds.length > 0 });
        if (bubbles.length > 1) {
          out.text = bubbles[0];
          out.status = 'done';
          syncView(out); save(true); maybeScroll();
          const reduced = (() => {
            try { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
            catch { return false; }
          })();
          const delays = burstDelays(bubbles);
          for (let i = 1; i < bubbles.length; i++) {
            const next = addMessage({
              id: uid(), role: 'assistant', text: '', at: Date.now(),
              status: 'typing', footnote: '', retryText: '',
            });
            if (activeRun) {
              activeRun.segments.push(next);
              activeRun.current = next;
            }
            maybeScroll();
            if (!reduced && delays[i] > 0) {
              await new Promise((r) => setTimeout(r, delays[i]));
            }
            next.text = bubbles[i];
            next.status = 'done';
            if (alive()) { syncView(next); save(true); maybeScroll(); }
            out = next;
          }
        } else {
          out.text = bubbles[0] || finalText;
        }
        delete out._burstFull;
      }
      if (toolImages.length) {
        const ids = [];
        let saveFailed = false;
        for (const d of toolImages.slice(0, 4)) {
          try { ids.push(deps.visionStore.put(d).id); }
          catch { saveFailed = true; }
        }
        if (ids.length) out.imageIds = [...(out.imageIds || []), ...ids];
        if (saveFailed && !ids.length) {
          out.text = `${out.text}（图画好了但没存进手机本地存储，删点旧图再让我画一次。）`;
        }
      }
      if (toolWebWidgets.length) {
        out.webWidgets = normalizeWidgets([...(out.webWidgets || []), ...toolWebWidgets]);
      }
      lastReplyText = finalText;
      // 定稿末句表情再对一次（清洗后文本为准，流式尾巴可能被剥）
      if (onExpression) onExpression(avatarStateForEmotion(latestEmotion(finalText)));
      out.status = 'done';
      markUserRead(userText, userMsgId);
      if (onTurnEnd) onTurnEnd(true); // 真成功才开心，失败/中止不假阳性
      out.retryText = '';
      for (const seg of activeRun?.segments || [out]) {
        seg.status = 'done';
        seg.retryText = '';
        syncView(seg);
      }
      // 成功收尾仍未注入的插话（极窄竞态）转排队续跑，不静默丢
      for (const s of activeRun?.pendingSteers || []) {
        if (!s.injected) {
          s.msg.footnote = '排队中 · 这条回完就接';
          syncView(s.msg);
          pendingQueue.push({ msg: s.msg, text: s.text });
        }
      }
      if (activeRun) activeRun.pendingSteers = [];
      // 记住失败必须脚注明说（R3 P1）：模型口头说「记下了」不算数，
      // 脚注纠正假成功观感；成功才报已记住。
      if (writePaused) out.footnote = notSavedFootnote(pause);
      else if (ruledSaved) out.footnote = savedFootnote();
      if (emotionFootnote) out.footnote = [out.footnote, emotionFootnote].filter(Boolean).join(' · ');
      syncView(out);
      save(true);
      maybeScroll();

      // 6) 模型抽取：自动记住默认开则无冲突直接生效；关则进候选确认。冲突/近重仍候选。
      try {
        const autoMode = (() => { try { return isMemoryAutoRemember(); } catch { return true; } })();
        const candBefore = deps.memory.stats?.().candidate ?? null;
        const activeBefore = deps.memory.stats?.().active ?? null;
        let facts = (await deps.extractByLLM(userText, finalText)) || [];
        // 识图结果进记忆候选（P0-②）：图片内容是模型转述可能看错，
        // 不走自动记住，用户确认后才生效。
        if (imageIds.length) {
          const cand = visionCandidateText(finalText, imageIds.length);
          if (cand && !facts.some((f) => String(f).includes(cand.slice(12, 32)))) {
            facts = [...facts, cand];
          }
        }
        if (!alive()) return;
        let added = 0;
        // 规则记住与抽取候选同内容去重（R4 P2）：「我喜欢喝冰美式」
        // 与抽取的「用户喜欢喝冰美式」是同一条，归一后比对，
        // 不再各记一份、脚注不重复报数。
        const normFact = (t) => String(t || '')
          .replace(/^(用户|我)(?=[^，。；：、\s])/, '')
          .replace(/[\s，。；：、,.!?！？「」『』"']/g, '');
        const seenFacts = new Set(ruled.map(normFact));
        for (const rawFact of facts) {
          const f = stripMemoryPrefix(rawFact);
          if (!f || seenFacts.has(normFact(f))) continue;
          seenFacts.add(normFact(f));
          const item = await deps.memory.add(f, {
            source: imageIds.length ? '识图' : '自动抽取', friendId: threadId(),
            ...(autoMode && !imageIds.length
              ? { autoRemember: true }
              : { status: 'candidate', autoRemember: false }),
          });
          if (item) { added += 1; if (item.id) (out.memRefs ||= []).push(item.id); }
        }
        // 同文去重时 add 返回旧条目不新增：以候选总数差为准，不重复报「新学到」。
        let candAdded = 0;
        let activeAdded = 0;
        if (candBefore !== null) {
          candAdded = Math.max(0, (deps.memory.stats?.().candidate ?? candBefore) - candBefore);
        }
        if (activeBefore !== null) {
          activeAdded = Math.max(0, (deps.memory.stats?.().active ?? activeBefore) - activeBefore);
        }
        added = candAdded + activeAdded;
        // 候选被暂停挡下不静默丢（R3 P0/P1）：抽到了却一条没存上，
        // 脚注明说没存上+原因，用户恢复后可重说。
        const candDropped = !added && seenFacts.size > ruled.length
          && (pauseInfo().paused || deps.memory.writePaused === true);
        if (added || candDropped) {
          // 候选产生必须在聊天内明说(R1 P1: 不能只让角标悄悄变);
          // 脚注可点跳记忆面板确认, 且贴底滚动保证它在视口内不被折叠线吞掉。
          const base = writePaused ? notSavedFootnote(pause)
            : ruledSaved ? savedFootnote('') : '';
          // 规则段已报「已记住 N 条」时与抽取段合并计数，不双段并列。
          let displayBase = base;
          let activeTotal = activeAdded;
          const baseMatch = activeAdded ? base.match(/^已记住 (\d+) 条(?: · (.*))?$/) : null;
          if (baseMatch) {
            activeTotal += Number(baseMatch[1]);
            displayBase = baseMatch[2] || '';
          }
          const seg = [
            activeTotal ? `已记住 ${activeTotal} 条` : '',
            candAdded ? (activeTotal ? `另有 ${candAdded} 条待你确认` : `学到 ${candAdded} 条新记忆 · 待你确认`) : '',

          ].filter(Boolean).join(' · ');
          out.footnoteBase = base;
          out.footnote = added
            ? [displayBase, seg].filter(Boolean).join(' · ')
            : (base || `学到的 ${seenFacts.size - ruled.length} 条没存上 · ${pauseInfo().reason || '记忆写入已暂停'}`);
          syncView(out);
          save(true);
          maybeScroll();
          if (added && onCountsChange) onCountsChange();
        }
      } catch (e) {
        // 抽取失败不影响已完成的回复，但不静默：console 明说。
        console.warn('[chat-stream] 模型抽取失败（回复不受影响）', e);
      }
    } catch (e) {
      if (!alive()) return;
      const aborted = e?.code === 'llm/aborted' || e?.name === 'AbortError';
      const partial = String(e?.partial || acc || '').trim();
      for (const seg of activeRun?.segments || [out]) delete seg._burstFull;
      const segments = activeRun?.segments?.length ? [...activeRun.segments] : [out];
      // 已派单事实（三席 P1）：胶囊已推/派单已受理时，停止文案
      // 必须明说后台已派出或已排队，不装没派。判据双源：适配层
      // 错误账 delegateDispatched + 本轮新出现的胶囊气泡。
      const newCapsules = messages.filter((m) => m.capsuleId
        && !activeRun?.capsuleIdsBefore?.has(m.capsuleId));
      const dispatched = !!(e?.delegateDispatched || newCapsules.length);
      const dispatchedNote = !dispatched ? ''
        : newCapsules.some((m) => m.capsulePhase === 'queued')
          ? '后台任务已排队，连上就办（看任务胶囊，可点按取消）'
          : '后台任务已经派出去了，停止只是不再等转述（看任务胶囊）';
      if (segments.length > 1) {
        for (const seg of segments) seg.text = seg.text.trim();
        const kept = segments.filter((s) => s.text);
        for (const seg of segments) if (!seg.text) removeMessage(seg.id);
        out = kept[kept.length - 1] || addMessage({
          id: uid(), role: 'assistant', text: '', at: Date.now(),
          status: 'typing', footnote: '', retryText: userText,
        });
        if (activeRun) {
          activeRun.segments = kept.length ? kept : [out];
          activeRun.current = out;
        }
        for (const seg of activeRun?.segments || [out]) {
          if (seg !== out) { seg.status = 'done'; seg.retryText = ''; syncView(seg); }
        }
      }
      if (aborted) {
        if (segments.length === 1) {
          out.text = partial
            ? (dispatchedNote ? `${partial}\n\n（${dispatchedNote}）` : partial)
            : (dispatchedNote ? `已停止生成。${dispatchedNote}。` : '已停止生成。');
        } else if (!out.text) {
          out.text = dispatchedNote ? `已停止生成。${dispatchedNote}。` : '已停止生成。';
        } else if (dispatchedNote) {
          out.text = `${out.text}\n\n（${dispatchedNote}）`;
        }
        out.status = 'done';
        out.footnote = [partial ? '已停止生成 · 以上为已生成部分' : '',
          writePaused ? notSavedFootnote(pause) : ''].filter(Boolean).join(' · ');
        out.retryText = '';
        // 停止后插话/排队不偷偷续跑，脚注明说没赶上
        for (const s of activeRun?.pendingSteers || []) {
          if (!s.injected) {
            s.msg.footnote = '插话没赶上 · 你已停止，这条没发';
            syncView(s.msg);
          }
        }
        for (const q of pendingQueue) {
          q.msg.footnote = '排队没赶上 · 你已停止，这条没发';
          syncView(q.msg);
        }
        pendingQueue = [];
      } else {
        if (writePaused) out.footnote = notSavedFootnote(pause);
        if (segments.length === 1) {
          out.text = partial
            ? `${partial}\n\n（连接中断，以上为已生成部分）\n${friendlyError(e)}`
            : friendlyError(e);
        } else {
          out.text = out.text
            ? `${out.text}\n\n（连接中断，以上为已生成部分）\n${friendlyError(e)}`
            : friendlyError(e);
        }
        if (dispatchedNote) out.text = `${out.text}\n\n（${dispatchedNote}）`;
        out.status = 'error';
        out.retryText = userText;
        markUserFailed(userText, userMsgId);
        // 失败后未注入插话转排队续跑，不静默丢
        for (const s of activeRun?.pendingSteers || []) {
          if (!s.injected) {
            s.msg.footnote = '排队中 · 这条回完就接';
            syncView(s.msg);
            pendingQueue.push({ msg: s.msg, text: s.text });
          }
        }
      }
      if (activeRun) activeRun.pendingSteers = [];
      lastReplyText = out.text;
      syncView(out);
      save(true);
      maybeScroll();
      if (onTurnEnd) onTurnEnd(false);
    } finally {
      abortCtl = null;
      activeRun = null;
    }
  }

  // 排队插话续跑：气泡已在流里，只跑回复段不重复加用户气泡；
  // busy 全程保持，composer 插话态不断档。
  async function drainPendingQueue() {
    while (pendingQueue.length && !destroyed) {
      const item = pendingQueue.shift();
      item.msg.footnote = '';
      syncView(item.msg);
      save(true);
      await runAssistant(item.text, { userMsgId: item.msg?.id || '' });
    }
  }

  async function send(raw, images = [], opts = {}) {
    const text = String(raw || '').trim().slice(0, MAX_INPUT);
    const dataUrls = (Array.isArray(images) ? images : []).filter((d) => parseDataUrl(d));
    if ((!text && !dataUrls.length) || busy || destroyed) return false;
    stick = true;
    downBtn.hidden = true;
    const imageIds = [];
    for (const d of dataUrls.slice(0, 4)) {
      try { imageIds.push(deps.visionStore.put(d).id); }
      catch (e) {
        // 存不上明说并阻止发送，不静默丢图发纯文本（P0 假成功）
        try { console.warn('[chat-stream] 图片存本地失败', e); } catch { /* 同 friendlyError */ }
        assistantReply('图片没存上手机本地，这条没发。删掉几张旧图再试。',
          { status: 'error', retryText: text });
        return false;
      }
    }
    const userMsg = addMessage({
      id: uid(), role: 'user', text: text || '看看这张图', at: Date.now(),
      status: 'done', footnote: '', retryText: '', imageIds,
      quote: opts.quote?.text
        ? { name: String(opts.quote.name || ''), text: String(opts.quote.text) }
        : null,
      voice: opts.voice?.durationSec
        ? { durationSec: opts.voice.durationSec,
            transcript: text, unread: false } : null,
      sendState: 'sent',
    });
    const evState = contentEventState(text);
    if (evState && onAvatarEvent && state.intimacyMode === 'companion') onAvatarEvent(evState); // 暧昧档才害羞/吃醋
    // 亲密度真增长：每轮聊天 +2（私密模式不记，防清痕后残留）
    if (!state.privateMode) {
      try { createIntimacy({}).recordTurn(state.presetId); } catch { /* 记账失败不挡聊天 */ }
    }
    scrollToBottom(true);
    save(true);
    setBusy(true);
    lastReplyText = '';
    try {
      await runAssistant(text || '看看这张图', { imageIds, userMsgId: userMsg.id });
      await drainPendingQueue();
    } finally {
      if (!destroyed) setBusy(false);
    }
    // 返回本轮回复正文（语音朗读回传）；没发出（busy/空）回 false。
    return lastReplyText || true;
  }

  async function retry(errorId) {
    if (busy || destroyed) return false;
    const errMsg = messages.find((m) => m.id === errorId);
    if (!errMsg || !errMsg.retryText) return false;
    const userText = errMsg.retryText;
    const errIdx = messages.indexOf(errMsg);
    const prevUser = [...messages.slice(0, errIdx)].reverse()
      .find((m) => m.role === 'user' && m.text === userText);
    const imageIds = errMsg.retryImageIds?.length ? errMsg.retryImageIds : (prevUser?.imageIds || []);
    removeMessage(errorId);
    stick = true;
    downBtn.hidden = true;
    setBusy(true);
    lastReplyText = '';
    try {
      // 重试不重复规则落盘（首发已落盘，memory.add 同文去重但会涨 hits）。
      await runAssistant(userText, { skipRules: true, imageIds, userMsgId: prevUser?.id || '' });
      await drainPendingQueue();
    } finally {
      if (!destroyed) setBusy(false);
    }
    return lastReplyText || true;
  }

  // 工具层回执 → 任务胶囊消息（小桃口吻、原文可展开、排队可取消）。
  // 同 capsuleId 原地更新不刷屏；终态带原文（转述不篡改）。
  let unsubTools = null;
  if (deps.toolLayer) {
    unsubTools = deps.toolLayer.subscribe((r) => {
      if (destroyed || !r.capsule) return;
      const cap = r.capsule;
      const cid = cap.localId || cap.id;
      let m = messages.find((x) => x.capsuleId === cid);
      const rawFull = ['done', 'failed', 'unknown', 'needs-you', 'ledger-error'].includes(r.type) && r.rawText
        ? String(r.rawText).slice(0, 3000) : '';
      const text = cap.line;
      const footnote = cap.phase === 'queued' ? '排队中 · 点按取消'
        : cap.phase === 'needs-you' ? '等你确认 · 点按去连接页'
          : cap.phase === 'cleared' ? '已清账'
            : r.type === 'ledger-error' ? '账本没存上 · 别重复派，点下面按钮处理'
              : r.type === 'unknown' ? '状态未明 · 不重复派，点下面按钮处理'
                : r.type === 'cancelled' ? '已取消排队'
                  : rawFull && rawFull.length > 600 ? '点按看原文全文'
                    : r.type === 'done' ? '后台办完' : '';
      const terminal = ['done', 'failed', 'unknown', 'needs-you', 'cancelled', 'ledger-error'].includes(r.type);
      if (m && terminal && messages.indexOf(m) < messages.length - 2) {
        // 终态冒泡到底部：办完邀功不能静默改旧气泡（评审 P1）
        messages = messages.filter((x) => x !== m);
        views.get(m.id)?.destroy(); views.delete(m.id);
        renderAll();
        m = null;
      }
      if (!m) {
        m = addMessage({
          id: uid(), role: 'assistant', text, at: Date.now(), status: 'done',
          footnote, retryText: '', capsuleId: cid, capsulePhase: cap.phase,
        });
      } else {
        m.text = text; m.footnote = footnote; m.capsulePhase = cap.phase;
        m.capsuleActionMode = '';
        syncView(m);
      }
      // 真步骤才上清单（工具层回执带 steps/stepLines 时），无则只报阶段不编步数
      const rawSteps = Array.isArray(cap.steps) ? cap.steps
        : Array.isArray(cap.stepLines) ? cap.stepLines : null;
      if (rawSteps) {
        m.capsuleSteps = rawSteps
          .filter((x) => x && typeof (x.label || x.text) === 'string')
          .map((x) => ({
            label: String(x.label || x.text).slice(0, 120),
            state: ['done', 'running', 'todo'].includes(x.state) ? x.state : 'todo',
          }));
      }
      m.capsuleLine = cap.line;
      m.capsuleRaw = rawFull || m.capsuleRaw || '';
      m.capsuleExpanded = false;
      maybeScroll();
      save(true);
    });
  }

  const heartbeat = setInterval(() => {
    if (destroyed) { clearInterval(heartbeat); return; }
    for (const m of messages) {
      if (m.capsuleId && ['running', 'queued'].includes(m.capsulePhase)) {
        const mins = Math.max(0, Math.round((Date.now() - m.at) / 60000));
        const base = m.capsulePhase === 'queued' ? '排队中 · 点按取消' : '在办中';
        m.footnote = mins >= 1 ? `${base} · 已等 ${mins} 分钟，别急` : base;
        syncView(m);
      }
    }
  }, 30000);

  renderAll();
  reconcileFootnotes();
  // 恢复历史直接贴底（无动画），长对话打开即见最新一条。
  // 双 rAF + 延时兜底：头像/图片晚到撑高时仍贴底。
  requestAnimationFrame(() => requestAnimationFrame(() => scrollToBottom(false)));
  setTimeout(() => scrollToBottom(false), 350);

  return {
    send,
    clear() {
      generation += 1;
      if (abortCtl) abortCtl.abort();
      activePiLoop?.abort();
      activeRun = null;
      pendingQueue = [];
      messages = [];
      stick = true;
      downBtn.hidden = true;
      renderAll();
      clearTimeout(saveTimer);
      // 只清当前好友的线（多好友独立记录）；全清痕走装配层后端
      try { saveThread(localStorage, threadId(), []); } catch { /* 清痕层另有验证 */ }
    },
    update(next = {}) {
      if (destroyed) return;
      reconcileFootnotes(); // 面板确认后 counts 变化触发 update，胶囊同步
      let guideDirty = false;
      let avatarDirty = false;
      if (next.theme !== undefined) {
        const t = next.theme === 'nova' ? 'nova' : 'xiaotao';
        if (t !== state.theme) { state.theme = t; guideDirty = true; avatarDirty = true; }
      }
      if (next.avatarSrc !== undefined && next.avatarSrc !== state.avatarSrc) {
        state.avatarSrc = next.avatarSrc || '';
        avatarDirty = true;
      }
      if (Array.isArray(next.friends)) state.friends = next.friends;
      // friendId 切换在下方换线块统一处理：先 save 旧线再改键，
      // 提前改键会把旧线消息写进新好友线程（串话）。
      const nextPersona = next.friendId || next.assistant?.presetId
        || next.emotionPersonaId;
      if (nextPersona && nextPersona !== state.presetId) {
        // 换人聊天：旧线先落盘，在飞的流作废，载入新形象自己的线。
        save(true);
        generation += 1;
        if (abortCtl) abortCtl.abort();
        activePiLoop?.abort();
        activeRun = null;
        pendingQueue = [];
        if (busy) { busy = false; onBusyChange?.(false); }
        state.presetId = nextPersona;
        state.friendId = nextPersona;
        messages = loadMessages(nextPersona);
        stick = true;
        downBtn.hidden = true;
        renderAll();
        requestAnimationFrame(() => scrollToBottom(false));
        guideDirty = true; avatarDirty = true;
      }
      if (next.intimacy) state.intimacyMode = next.intimacy;
      for (const k of ['assistantName', 'assistantInitial', 'persona', 'userAvatarSrc', 'userName', 'emotionPersonaId']) {
        if (next[k] !== undefined && (next[k] || '') !== state[k]) {
          state[k] = next[k] || '';
          avatarDirty = true; guideDirty = true;
        }
      }
      if (next.llmConfigured !== undefined && !!next.llmConfigured !== state.llmConfigured) {
        state.llmConfigured = !!next.llmConfigured;
        guideDirty = true;
      }
      if (next.llmSavedConfigured !== undefined
        && !!next.llmSavedConfigured !== state.llmSavedConfigured) {
        state.llmSavedConfigured = !!next.llmSavedConfigured;
        guideDirty = true;
      }
      if (next.privateMode !== undefined && !!next.privateMode !== state.privateMode) {
        state.privateMode = !!next.privateMode;
        guideDirty = true;
      }
      if (next.online !== undefined && !!next.online !== state.online) {
        state.online = !!next.online;
        offlineBar.hidden = state.online;
        guideDirty = true;
        if (state.online) void drainOfflineQueue();
      }
      if (next.localLlmEnabled !== undefined
        && !!next.localLlmEnabled !== state.localLlmEnabled) {
        state.localLlmEnabled = !!next.localLlmEnabled;
        guideDirty = true;
      }
      if (next.onNeedSettings !== undefined) { onNeedSettings = next.onNeedSettings; guideDirty = true; }
      if (next.onCountsChange !== undefined) onCountsChange = next.onCountsChange;
      if (next.onBusyChange !== undefined) onBusyChange = next.onBusyChange;
      if (next.onPhaseChange !== undefined) onPhaseChange = next.onPhaseChange;
      if (next.onTurnEnd !== undefined) onTurnEnd = next.onTurnEnd;
      if (next.onAvatarEvent !== undefined) onAvatarEvent = next.onAvatarEvent;
      if (next.onExpression !== undefined) onExpression = next.onExpression;
      if (next.onGotoMemory !== undefined) {
        onGotoMemory = next.onGotoMemory;
        for (const m of messages) syncView(m);
      }
      if (guideDirty) { renderGuide(); renderEmpty(); }
      if (avatarDirty) {
        for (const m of messages) syncView(m); // 助理+用户头像全同步
        renderEmpty();
      }
    },
    isBusy: () => busy,
    /**
     * 主动消息落流（装配层调用）：当前 bot 直接进消息流并立即
     * 落盘（卡片收起/杀进程都在）；别的 bot 只写她的线程不串线；
     * 私密态 fail-closed 不落。同 id 去重。
     */
    appendExternal({ personaId, id, text, at, kind } = {}) {
      if (destroyed) return null; // 调用方回落直写存储
      if (state.privateMode) return { added: false, reason: 'private' };
      const body = typeof text === 'string' ? text.trim() : '';
      if (!id || !body) return { added: false, reason: 'invalid' };
      const target = personaId || state.presetId;
      if (target !== state.presetId) {
        return appendProactiveMessage(localStorage, target,
          { id, text: body, at, kind }, { allowPersist: true });
      }
      if (messages.some((m) => m.id === id)) return { added: false, reason: 'deduped' };
      const m = addMessage({
        id, role: 'assistant', text: body,
        at: Number.isFinite(at) ? at : Date.now(), status: 'done',
        footnote: '', proactive: true, proactiveKind: kind || '', // 主动脚注不上聊天面
      });
      save(true);
      // 落盘回读验证（冲9.0 D线）：save 内部吞配额失败，存不上
      // 不许回 added:true 假成功——回滚内存消息，调用方明说+留账重试。
      let persisted = false;
      try {
        persisted = loadThread(localStorage, state.presetId, state.presetId)
          .some((x) => x.id === id);
      } catch { persisted = false; }
      if (!persisted) {
        removeMessage(id);
        return { added: false, reason: 'persist-failed' };
      }
      maybeScroll();
      return { added: true, message: m };
    },
    // busy 插话：pi 循环在跑走 steering/follow-up 下一轮生效并
    // 切段，无循环排队回完续跑；非 busy 返回 false 走正常 send。
    // 语音回复落语音条（屏 02/08）：真 TTS 时长由语音层回传
    appendVoiceReply(text, durationSec) {
      const body = String(text || '').trim();
      if (!body || destroyed) return null;
      const m = [...messages].reverse()
        .find((x) => x.role === 'assistant' && x.text === body);
      if (m) {
        m.voice = {
          durationSec: Math.max(1, Math.round(durationSec || 1)),
          transcript: body, unread: true,
        };
        syncView(m); save(true);
        return m;
      }
      return assistantReply(body, {
        voice: {
          durationSec: Math.max(1, Math.round(durationSec || 1)),
          transcript: body, unread: true,
        },
      });
    },
    systemNote,
    steerOrQueue,
    steer: (text) => steerOrQueue(text, 'steer'),
    followUp: (text) => steerOrQueue(text, 'followUp'),
    destroy() {
      destroyed = true;
      clearInterval(heartbeat);
      if (unsubTools) unsubTools();
      generation += 1;
      if (abortCtl) abortCtl.abort();
      activePiLoop?.abort();
      activeRun = null;
      pendingQueue = [];
      clearTimeout(saveTimer);
      save(true);
      for (const view of views.values()) view.destroy();
      views.clear();
      el.replaceChildren();
      el.classList.remove('chat-stream');
    },
  };
}
