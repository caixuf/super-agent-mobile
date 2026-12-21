// C04 聊天流 — 契约 docs/frontend-components-contract.md §3 C04
// props: { theme, avatarSrc, llmConfigured, online,
//          onNeedSettings(), onCountsChange(), onBusyChange(busy)?, onGotoMemory()?,
//          deps? }  // deps 为测试缝/可选增强注入，缺省用冻结后端签名（§4）
// 方法: send(text) -> Promise<boolean> / clear() / update(nextProps) / destroy() / isBusy()
//
// 发送编排：本地指令 → 规则抽取落盘 → 相关记忆注入 → 流式 → 模型抽取进候选。
// 后端可选增强降级：chatStream 三参（AbortSignal）未落地前不显示停止钮、
// 不假装可取消（契约 §4）；SaError.code/partial 在场时用，不在场按文案兜底。
// 持久化：localStorage sa_chat_v1，上限 100 条含时间戳；杀进程恢复，
// 中断的 streaming/typing 恢复为 error 可重试（不丢已生成部分）。

import { memory as defaultMemory, extractByRulesDetailed as defaultExtractByRulesDetailed } from '../memory.js';
import { chatStream as defaultChatStream, extractByLLM as defaultExtractByLLM } from '../llm.js';
import { memoryWritePauseInfo, isMemoryAutoRemember, llm as llmModule } from '../modules/llm.js';
import {
  toolsForProtocol, parseJsonIntent, toolPromptSection,
} from '../modules/tool-layer.js';
import { mountMessageBubble } from './message-bubble.js';
import { stripMemoryPrefix } from './memory-item.js';
import { icon as primIcon, dayLabel } from './primitives.js';

const CHAT_KEY = 'sa_chat_v1';
const MAX_MESSAGES = 100;
const MAX_INPUT = 2000;

// M4 收敛：图标走 C14 primitives 单份。
const ICON_DOWN = primIcon('arrow-down', { size: 20 });
const ICON_KEY = primIcon('key', { size: 20 });

const THEME_META = {
  xiaotao: { name: '小桃', initial: '桃', emptyTitle: '和小桃聊聊吧', persona: '你是用户的个人助理小桃，甜美灵动、结论先行、活泼接话。用户开玩笑就顺着聊、机灵回嘴，不要说教、不要自加审查、不要板着脸拒绝玩笑；尺度只受模型自身规则约束，App 不叠加限制。' },
  nova: { name: 'Nova', initial: 'N', emptyTitle: '与 Nova 对话', persona: '你是用户的超级智能体 Nova，冷静精准、结论先行。活泼接话不说教，不自加审查；尺度只受模型自身规则约束。' },
};

const EMPTY_CHIPS = ['记住我喜欢喝冰美式', '你记得我什么', '我喜欢喝什么？'];
const LOCAL_QUERY_RE = /你记得我什么|查记忆|我的记忆/;
const QUESTION_RE = /[？?]|什么|吗$|哪|谁|怎么|多少|几点/;

function uid() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 日期分隔线标签走 primitives dayLabel 单份（今天/昨天/跨年带年份，R3 收口）。
// 后端错误 → 人话。优先 SaError.code（后端 M6 落地后），否则按状态码/文案兜底；
// 原始详情保留在括号里可查，不吞错、不假成功。
function friendlyError(e) {
  const code = e && e.code;
  const msg = String((e && e.message) || e || '未知错误');
  let head = '';
  if (code === 'llm/auth' || /\b(401|403)\b/.test(msg)) {
    head = '模型 API 拒绝了请求，多半是 key 不对或没权限。去「我的 → 模型 API」检查一下，记忆本地都还在。';
  } else if (code === 'llm/rate-limit' || /\b429\b/.test(msg)) {
    head = '模型 API 限流了（请求太频繁），稍等一会儿再重试。';
  } else if (code === 'llm/timeout' || /timeout|超时/i.test(msg)) {
    head = '模型响应超时了，网络或服务可能不稳，点重试再试一次。';
  } else if (code === 'llm/server' || /\b5\d\d\b/.test(msg)) {
    head = '模型服务暂时不可用（服务端错误），稍后重试。';
  } else if (code === 'llm/network' || e instanceof TypeError || /fetch|network|load failed/i.test(msg)) {
    head = '连不上模型 API，检查网络和「我的 → 模型 API」里的地址。记忆本地都还在。';
  } else if (code === 'llm/bad-response' || code === 'llm/stream-broken') {
    head = '模型返回中断了，已生成的内容保留在上面，点重试可重新生成。';
  } else {
    head = '这条没发成功，点重试再试一次；记忆本地都还在。';
  }
  const detail = msg.length > 140 ? msg.slice(0, 140) + '…' : msg;
  return detail && !head.includes(detail) ? `${head}\n（详情：${detail}）` : head;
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
    extractByLLM: props.deps?.extractByLLM || defaultExtractByLLM,
    // 工具层（A 方案）：装配层注入；未注入则纯聊天（测试/降级不假装有后台）。
    toolLayer: props.deps?.toolLayer || null,
    chatWithTools: props.deps?.chatWithTools || null,
    connect: props.deps?.connect || null,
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
    llmConfigured: !!props.llmConfigured,
    // 已保存配置与生效态分开（R4 P1）：私密暂停远程时 configured=false
    // 但配置还在，引导卡/回执禁止说「还没接/填好 key」。
    llmSavedConfigured: !!props.llmSavedConfigured,
    privateMode: !!props.privateMode,
    online: props.online !== false,
  };
  let { onNeedSettings, onCountsChange, onBusyChange, onGotoMemory } = props;

  let messages = loadMessages();
  const views = new Map(); // id -> bubble handle
  let busy = false;
  let stick = true; // 是否贴底：用户上翻后不抢滚
  let generation = 0; // clear/destroy 后旧流回调作废
  let abortCtl = null;
  let destroyed = false;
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

  el.append(scroller, downBtn, stopBtn);

  // ---- 持久化 ----
  function loadMessages() {
    try {
      const raw = JSON.parse(localStorage.getItem(CHAT_KEY));
      const arr = Array.isArray(raw) ? raw : raw?.messages;
      if (!Array.isArray(arr)) return [];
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
          capsuleRaw: typeof m.capsuleRaw === 'string' ? m.capsuleRaw.slice(0, 3000) : '',
          capsuleLine: typeof m.capsuleLine === 'string' ? m.capsuleLine.slice(0, 500) : '',
        }));
    } catch {
      return [];
    }
  }

  function save(immediate = false) {
    const write = () => {
      try {
        localStorage.setItem(CHAT_KEY, JSON.stringify({ v: 1, messages: messages.slice(-MAX_MESSAGES) }));
      } catch {
        // 配额不足：砍半重试一次，仍失败明说（console），不假装已持久化。
        try {
          localStorage.setItem(CHAT_KEY, JSON.stringify({ v: 1, messages: messages.slice(-50) }));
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
    return THEME_META[state.theme];
  }

  function renderGuide() {
    guide.replaceChildren();
    const cards = [];
    if (!state.llmConfigured) {
      const pause = pauseInfo();
      const privateSaved = state.llmSavedConfigured
        && (state.privateMode || pause.kind === 'private');
      cards.push({
        kind: 'setup',
        icon: ICON_KEY,
        title: privateSaved ? '模型已配置 · 私密模式暂停远程与记忆写入' : '还没接模型 API',
        // 写入暂停时不宣称记记忆正常（R3 P1 明说一致性）
        body: privateSaved
          ? `${pause.recovery || '关掉私密模式（我的 → 数据与私密）后就能记'}；已有记忆照常可查，记忆不出手机。配置没有丢，不用重新填 key。`
          : pause.paused
            ? `${String(pause.reason || '').replace(/[，；]记忆写入已暂停$/, '')}，记忆写入已暂停。${pause.recovery}；已有记忆照常可查，记忆不出手机。`
            : '填好你自己的 key 就能真聊；现在记 / 查本地记忆都正常，记忆不出手机。',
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
        : '说「记住我喜欢…」我会存进手机本地记忆；填好模型 API 就能真聊。';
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
      footnote: m.footnote,
      capsulePhase: m.capsulePhase || '',
      avatarSrc: state.avatarSrc,
      avatarAlt: meta().initial,
      onRetry: m.status === 'error' && m.retryText ? () => { void retry(m.id); } : undefined,
      onFootnote: m.capsulePhase === 'queued' && deps.toolLayer
        ? () => { deps.toolLayer.cancelQueued(m.capsuleId); }
        : m.capsulePhase === 'needs-you' && deps.onOpenHost
          ? () => { deps.onOpenHost(); }
          : m.capsuleRaw
            ? () => {
              m.capsuleExpanded = !m.capsuleExpanded;
              m.footnote = m.capsuleExpanded ? '点按收起原文' : '点按看原文全文';
              m.text = m.capsuleLine + (m.capsuleExpanded
                ? `\n\n原文：\n${m.capsuleRaw}`
                : `\n\n原文预览：\n${m.capsuleRaw.slice(0, 600)}${m.capsuleRaw.length > 600 ? '\n…（点脚注看全文）' : ''}`);
              syncView(m); save(true);
            }
            : (m.footnote && onGotoMemory && !m.capsuleId ? () => onGotoMemory() : undefined),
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
    const view = mountMessageBubble(row, bubbleProps(m));
    if (!animate) row.style.removeProperty('animation');
    views.set(m.id, view);
    return view;
  }

  function renderAll() {
    for (const view of views.values()) view.destroy();
    views.clear();
    list.replaceChildren();
    for (const m of messages) appendView(m, { animate: false });
    renderGuide();
    renderEmpty();
  }

  function syncView(m) {
    const view = views.get(m.id);
    if (view) view.update(bubbleProps(m));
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
            try { for (const i of deps.memory.list(st)) byId.set(i.id, i.status); } catch { /* 读失败不改脚注 */ }
          }
        }
        const active = m.memRefs.filter((id) => byId.get(id) === 'active').length;
        const cand = m.memRefs.filter((id) => byId.get(id) === 'candidate').length;
        const seg = [
          active ? `已记住 ${active} 条` : '',
          cand ? `${cand} 条待你确认` : '',
        ].filter(Boolean).join(' · ');
        const next = [m.footnoteBase, seg].filter(Boolean).join(' · ');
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
  });

  function setBusy(next) {
    busy = next;
    if (!busy) { stopBtn.disabled = false; stopBtn.textContent = '停止生成'; }
    stopBtn.hidden = !(busy && abortSupported);
    if (onBusyChange) onBusyChange(busy);
  }

  function assistantReply(text, { footnote = '', status = 'done', retryText = '' } = {}) {
    const m = addMessage({ id: uid(), role: 'assistant', text, at: Date.now(), status, footnote, retryText });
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
      const raw = await deps.memory.recall(text, 5);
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

  // 工具循环（A 方案）：原生工具调用优先，供应商不支持（400 且提及
  // tool）降级普通聊天+JSON 意图兜底；最多 3 轮防模型打转。
  // JSON 意图流式闸：回复以 { 或 ``` 开头时先缓冲，确认不是意图再放行，
  // 免得把 {"tool":...} 刷到用户脸上。
  async function runToolLoop(sys, history, onDelta, getAcc, setAcc, out) {
    const protocol = (() => {
      try { return llmModule.effectiveCfg?.protocol || 'openai'; } catch { return 'openai'; }
    })();
    const tools = toolsForProtocol(protocol);
    let msgs = [{ role: 'system', content: sys }, ...history];
    let lastText = '';
    let totalCalls = 0;
    let delegateCount = 0;
    for (let round = 0; round < 3; round += 1) {
      let held = '';
      let gateOpen = round > 0; // 意图只认第 0 轮，后续轮纯转述/原生
      const gatedDelta = (d) => {
        if (gateOpen) { onDelta(d); return; }
        held += d;
        const t = held.trimStart();
        if (t.length < 3) return;
        // 只缓冲疑似意图前缀（{ 或 ```json/{）；普通代码块立即放行不冻屏
        if (t.startsWith('{')) return;
        if (t.startsWith('```')) {
          const rest = t.slice(3);
          if ('json'.startsWith(rest.trim()) || /^json\s*\{/.test(rest) || rest.trimStart().startsWith('{')) return;
        }
        gateOpen = true;
        onDelta(held);
        held = '';
      };
      let res;
      try {
        res = await deps.chatWithTools(msgs, gatedDelta, {
          signal: abortCtl?.signal, tools,
        });
      } catch (e) {
        const toolUnsupported = round === 0 && !getAcc()
          && (e?.code === 'llm/bad-response' || e?.status === 400)
          && /tool/i.test(String(e?.message || ''));
        if (!toolUnsupported) throw e;
        // 降级：普通聊天，回复走 JSON 意图解析（提示词已注入约定）。
        const plain = await deps.chatStream(msgs, gatedDelta, { signal: abortCtl?.signal });
        res = { text: plain, toolCalls: [] };
      }
      lastText = String(res?.text || '');
      let calls = Array.isArray(res?.toolCalls) ? res.toolCalls : [];
      let intent = null;
      if (!calls.length && round === 0) {
        intent = parseJsonIntent(lastText);
        if (intent) {
          calls = [intent];
          // 意图 JSON 不进展示：gate 未放行时 acc 未污染；已放行
          // （正文在前 JSON 在后）则从展示文本里 scrub 掉 JSON 段。
          held = '';
          if (intent.raw && getAcc().includes(intent.raw)) {
            const cleaned = getAcc().replace(intent.raw, '').replace(/```(?:json)?\s*```/g, '').trim();
            setAcc(cleaned);
            out.text = cleaned;
            out.status = cleaned ? 'streaming' : 'typing';
            syncView(out);
          }
          lastText = '';
        } else if (held) {
          onDelta(held);
          held = '';
        }
      } else if (held) {
        onDelta(held);
        held = '';
      }
      if (!calls.length) return getAcc() || lastText;
      // 执行工具（串行，权限闸在 tool-layer 内），结果喂回模型转述。
      const results = [];
      for (const call of calls) {
        totalCalls += 1;
        if (totalCalls > 4 || (call.name === 'delegate_task' && delegateCount >= 1)) {
          results.push({ call, r: { ok: false, error: 'call-cap', forModel: '这轮工具调用太多了，我先停一下，告诉用户一次办一件。' } });
          continue;
        }
        if (call.name === 'delegate_task') delegateCount += 1;
        const r = await deps.toolLayer.execute(call);
        results.push({ call, r });
      }
      const resultText = results.map(({ call, r }) =>
        `[${call.name}] ${r.forModel || r.error || (r.ok ? '已完成' : '失败')}`).join('\n');
      if (intent) {
        msgs = [...msgs,
          { role: 'assistant', content: '（我去后台办一下）' },
          { role: 'user', content: `后台工具结果：\n${resultText}\n用你的口吻告诉用户结果，不要提工具名和后台术语。` }];
      } else if (protocol === 'anthropic') {
        msgs = [...msgs,
          {
            role: 'assistant',
            content: calls.map((c) => ({
              type: 'tool_use', id: c.id || `tu_${c.name}`, name: c.name, input: c.args || {},
            })),
          },
          {
            role: 'user',
            content: results.map(({ call, r }) => ({
              type: 'tool_result', tool_use_id: call.id || `tu_${call.name}`,
              content: r.forModel || r.error || '已完成',
            })),
          }];
      } else {
        msgs = [...msgs,
          {
            role: 'assistant', content: lastText || '',
            tool_calls: calls.map((c) => ({
              id: c.id || `call_${c.name}`, type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.args || {}) },
            })),
          },
          ...results.map(({ call, r }) => ({
            role: 'tool', tool_call_id: call.id || `call_${call.name}`,
            content: r.forModel || r.error || '已完成',
          }))];
      }
      // 下一轮转述与已展示文本之间补换行，避免粘连
      if (getAcc() && !getAcc().endsWith('\n')) onDelta('\n');
    }
    return getAcc() || lastText || '后台的事我已经处理了，详情看上面的胶囊。';
  }

  async function runAssistant(userText, { skipRules = false } = {}) {
    const gen = generation;
    const alive = () => !destroyed && gen === generation;

    // 1) 本地指令：查记忆（离线可用，不走模型）
    if (LOCAL_QUERY_RE.test(userText)) {
      const items = deps.memory.list();
      const cand = deps.memory.stats?.().candidate || 0;
      assistantReply(
        items.length
          ? `我本地记住了 ${items.length} 条：\n${items.slice(0, 8).map((i) => `· ${stripMemoryPrefix(i.text)}`).join('\n')}${items.length > 8 ? `\n…还有 ${items.length - 8} 条，在记忆面板看全部` : ''}`
          : '我还没记住什么呢，跟我说「记住我喜欢…」试试。',
        { footnote: cand ? `另有 ${cand} 条待你确认` : '' },
      );
      return;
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
        oc.remembered ? `已记住 ${oc.remembered} 条` : '',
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
    if (!skipRules && !QUESTION_RE.test(userText)) {
      try {
        // 祈使前缀(记住/别忘了…)不进记忆本体(R1 P1): 落盘前剥掉,
        // 否则面板展示和 prompt 注入都带着「记住我喜欢…」。
        const detailed = (deps.extractByRulesDetailed(userText) || [])
          .map((r) => ({ text: stripMemoryPrefix(r.text), source: r.source }))
          .filter((r) => r.text);
        ruled = detailed.map((r) => r.text);
        for (const r of detailed) {
          const item = await deps.memory.add(r.text,
            { source: r.source === 'import' ? 'import' : '聊天' });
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
    const writePaused = ruled.length > 0 && ruledSaved === 0
      && (pause.paused || deps.memory.writePaused === true
        || deps.memory.stats?.().write_paused === true);
    if (!alive()) return;

    // 3) 未填 key：回执 / 本地记忆直答 / 引导，状态明说
    if (!state.llmConfigured) {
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
        assistantReply(`${local.text}\n（这是从本地记忆里找的；${state.llmSavedConfigured && state.privateMode ? '模型已配置，私密模式暂停远程，关掉后我能聊得更自然' : '填好模型 API 后我能聊得更自然'}）`, { footnote: local.footnote });
        return;
      }
      assistantReply(state.llmSavedConfigured && state.privateMode
        ? '模型已配置 · 私密模式暂停远程与记忆写入，配置没有丢。关掉私密模式（我的 → 数据与私密）就能真聊；已有记忆照常可查。'
        : '我还没接模型 API 呢——点上方「去设置」填你自己的 key 就能真聊。现在我可以先帮你记东西，说「记住…」就行，记忆都在手机本地。');
      return;
    }

    // 4) 离线：规则已落盘；能本地记忆直答就直答，否则 error 气泡可重试
    if (!state.online) {
      const local = QUESTION_RE.test(userText) ? await localRecallAnswer(userText) : null;
      if (!alive()) return;
      if (local) {
        assistantReply(`${local.text}\n（当前离线，这是从本地记忆里找的；联网后我能聊得更自然）`, { footnote: local.footnote });
        return;
      }
      assistantReply(
        writePaused
          ? `这条没存上：${pause.reason || '记忆写入已暂停'}。${pause.recovery || ''}。现在还离线，联网后点重试我接着聊。`
          : ruledSaved
            ? savedLead() + '现在离线，聊天需要联网，联网后点重试我接着聊。'
            : '现在离线，聊天需要联网；记忆我都本地存着，查记忆随时可以。联网后点重试。',
        {
          status: 'error', retryText: userText,
          footnote: writePaused ? notSavedFootnote(pause)
            : ruledSaved ? savedFootnote() : '',
        },
      );
      return;
    }

    // 5) 相关记忆注入 + 流式
    let recalled = [];
    try {
      // harmful-suspect 不进 system 注入（评审 E9 纵深：recall 层已排除，
      // 注入 deps 的实现若漏过滤，这里再挡一道）
      recalled = (await deps.memory.recall(userText, 5))
        .filter((i) => !(Array.isArray(i.flags) && i.flags.includes('harmful-suspect')));
    } catch {
      recalled = [];
    }
    if (!alive()) return;
    const autoRemember = (() => { try { return isMemoryAutoRemember(); } catch { return true; } })();
    const justSaved = ruledSaved ? ruled : [];
    const sys = meta().persona
      + (recalled.length
        ? `\n你本地记住的关于用户的事（自然用上，别逐条复述）：\n${recalled.map((i) => `- ${stripMemoryPrefix(i.text)}`).join('\n')}`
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
        : '');
    const history = messages
      // 胶囊原文不进模型历史：后台产物不污染人格上下文（评审 P1）
      .filter((m) => m.status === 'done' && m.text.trim() && !m.capsuleId)
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.text }));

    const out = addMessage({
      id: uid(), role: 'assistant', text: '', at: Date.now(),
      status: 'typing', footnote: '', retryText: userText,
    });
    maybeScroll();
    let acc = '';
    abortCtl = abortSupported ? new AbortController() : null;
    setBusy(true); // 刷新停止钮可见性（abortCtl 就绪后）
    try {
      const onDelta = (d) => {
        if (!alive()) return;
        acc += d;
        out.text = acc;
        out.status = 'streaming';
        syncView(out);
        save();
        maybeScroll();
      };
      let full;
      if (deps.toolLayer && deps.chatWithTools) {
        full = await runToolLoop(sys, history, onDelta, () => acc, (v) => { acc = v; }, out);
      } else {
        full = abortSupported
          ? await deps.chatStream([{ role: 'system', content: sys }, ...history], onDelta, { signal: abortCtl.signal })
          : await deps.chatStream([{ role: 'system', content: sys }, ...history], onDelta);
      }
      if (!alive()) return;
      const finalText = String(full || acc || '').trim();
      if (!finalText) throw new Error('模型返回了空内容');
      out.text = finalText;
      out.status = 'done';
      out.retryText = '';
      // 记住失败必须脚注明说（R3 P1）：模型口头说「记下了」不算数，
      // 脚注纠正假成功观感；成功才报已记住。
      if (writePaused) out.footnote = notSavedFootnote(pause);
      else if (ruledSaved) out.footnote = savedFootnote();
      syncView(out);
      save(true);
      maybeScroll();

      // 6) 模型抽取：自动记住默认开则无冲突直接生效；关则进候选确认。冲突/近重仍候选。
      try {
        const autoMode = (() => { try { return isMemoryAutoRemember(); } catch { return true; } })();
        const candBefore = deps.memory.stats?.().candidate ?? null;
        const activeBefore = deps.memory.stats?.().active ?? null;
        const facts = (await deps.extractByLLM(userText, finalText)) || [];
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
            source: '自动抽取',
            ...(autoMode ? { autoRemember: true } : { status: 'candidate', autoRemember: false }),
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
          const seg = [
            activeAdded ? `已记住 ${activeAdded} 条` : '',
            candAdded ? (activeAdded ? `另有 ${candAdded} 条待你确认` : `学到 ${candAdded} 条新记忆 · 待你确认`) : '',
          ].filter(Boolean).join(' · ');
          out.footnoteBase = base;
          out.footnote = added
            ? [base, seg].filter(Boolean).join(' · ')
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
      if (aborted) {
        out.text = partial || '已停止生成。';
        out.status = 'done';
        out.footnote = [partial ? '已停止生成 · 以上为已生成部分' : '',
          writePaused ? notSavedFootnote(pause) : ''].filter(Boolean).join(' · ');
        out.retryText = '';
      } else {
        if (writePaused) out.footnote = notSavedFootnote(pause);
        out.text = partial
          ? `${partial}\n\n（连接中断，以上为已生成部分）\n${friendlyError(e)}`
          : friendlyError(e);
        out.status = 'error';
        out.retryText = userText;
      }
      syncView(out);
      save(true);
      maybeScroll();
    } finally {
      abortCtl = null;
    }
  }

  async function send(raw) {
    const text = String(raw || '').trim().slice(0, MAX_INPUT);
    if (!text || busy || destroyed) return false;
    stick = true;
    downBtn.hidden = true;
    addMessage({ id: uid(), role: 'user', text, at: Date.now(), status: 'done', footnote: '', retryText: '' });
    scrollToBottom(true);
    save(true);
    setBusy(true);
    try {
      await runAssistant(text);
    } finally {
      if (!destroyed) setBusy(false);
    }
    return true;
  }

  async function retry(errorId) {
    if (busy || destroyed) return false;
    const errMsg = messages.find((m) => m.id === errorId);
    if (!errMsg || !errMsg.retryText) return false;
    const userText = errMsg.retryText;
    removeMessage(errorId);
    stick = true;
    downBtn.hidden = true;
    setBusy(true);
    try {
      // 重试不重复规则落盘（首发已落盘，memory.add 同文去重但会涨 hits）。
      await runAssistant(userText, { skipRules: true });
    } finally {
      if (!destroyed) setBusy(false);
    }
    return true;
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
      const rawFull = ['done', 'failed', 'unknown', 'needs-you'].includes(r.type) && r.rawText
        ? String(r.rawText).slice(0, 3000) : '';
      const text = cap.line + (rawFull
        ? `\n\n原文预览：\n${rawFull.slice(0, 600)}${rawFull.length > 600 ? '\n…（点脚注看全文）' : ''}`
        : '');
      const footnote = cap.phase === 'queued' ? '排队中 · 点按取消'
        : cap.phase === 'needs-you' ? '等你确认 · 点按去连接页'
          : rawFull && rawFull.length > 600 ? '点按看原文全文'
            : r.type === 'unknown' ? '状态未明 · 不重复派，可让我查进度'
              : r.type === 'done' ? '后台办完' : '';
      const terminal = ['done', 'failed', 'unknown', 'needs-you', 'cancelled'].includes(r.type);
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
        syncView(m);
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
  requestAnimationFrame(() => scrollToBottom(false));

  return {
    send,
    clear() {
      generation += 1;
      if (abortCtl) abortCtl.abort();
      messages = [];
      stick = true;
      downBtn.hidden = true;
      renderAll();
      save(true);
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
        guideDirty = true;
      }
      if (next.onNeedSettings !== undefined) { onNeedSettings = next.onNeedSettings; guideDirty = true; }
      if (next.onCountsChange !== undefined) onCountsChange = next.onCountsChange;
      if (next.onBusyChange !== undefined) onBusyChange = next.onBusyChange;
      if (next.onGotoMemory !== undefined) {
        onGotoMemory = next.onGotoMemory;
        for (const m of messages) syncView(m);
      }
      if (guideDirty) { renderGuide(); renderEmpty(); }
      if (avatarDirty) {
        for (const m of messages) {
          if (m.role === 'assistant') syncView(m);
        }
        renderEmpty();
      }
    },
    isBusy: () => busy,
    destroy() {
      destroyed = true;
      if (unsubTools) unsubTools();
      generation += 1;
      if (abortCtl) abortCtl.abort();
      clearTimeout(saveTimer);
      save(true);
      for (const view of views.values()) view.destroy();
      views.clear();
      el.replaceChildren();
      el.classList.remove('chat-stream');
    },
  };
}
