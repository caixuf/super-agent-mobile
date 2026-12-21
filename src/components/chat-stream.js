// C04 聊天流 — 契约 docs/frontend-components-contract.md §3 C04
// props: { theme, avatarSrc, llmConfigured, online,
//          onNeedSettings(), onCountsChange(), onBusyChange(busy)?, onGotoMemory()?,
//          deps? }  // deps 为测试缝/可选增强注入，缺省用冻结后端签名（§4）
// 方法: send(text) -> Promise<boolean> / clear() / update(nextProps) / destroy() / isBusy()
//
// 发送编排：本地指令 → 规则抽取落盘 → 召回注入 → 流式 → 模型抽取进候选。
// 后端可选增强降级：chatStream 三参（AbortSignal）未落地前不显示停止钮、
// 不假装可取消（契约 §4）；SaError.code/partial 在场时用，不在场按文案兜底。
// 持久化：localStorage sa_chat_v1，上限 100 条含时间戳；杀进程恢复，
// 中断的 streaming/typing 恢复为 error 可重试（不丢已生成部分）。

import { memory as defaultMemory, extractByRules as defaultExtractByRules } from '../memory.js';
import { chatStream as defaultChatStream, extractByLLM as defaultExtractByLLM } from '../llm.js';
import { mountMessageBubble } from './message-bubble.js';
import { stripMemoryPrefix } from './memory-item.js';

const CHAT_KEY = 'sa_chat_v1';
const MAX_MESSAGES = 100;
const MAX_INPUT = 2000;

const ICON_DOWN =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v13m0 0 6-6m-6 6-6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_KEY =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m11.2 11.8 8.3-8.3M17 6l3 3M14.5 8.5l2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON_OFFLINE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16M9.9 5.2A10.5 10.5 0 0 1 21 9.5M5.6 8.6A10.5 10.5 0 0 0 3 9.5M8.5 12.6a5.5 5.5 0 0 1 7.9-.4M5.9 15.5a5.5 5.5 0 0 1 3-2M12 20h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

const THEME_META = {
  xiaotao: { name: '小桃', initial: '桃', emptyTitle: '和小桃聊聊吧', persona: '你是用户的个人助理小桃，甜美灵动、结论先行。' },
  nova: { name: 'Nova', initial: 'N', emptyTitle: '与 Nova 对话', persona: '你是用户的超级智能体 Nova，冷静精准、结论先行。' },
};

const EMPTY_CHIPS = ['记住我喜欢喝冰美式', '你记得我什么', '我喜欢喝什么？'];
const LOCAL_QUERY_RE = /你记得我什么|查记忆|我的记忆/;
const QUESTION_RE = /[？?]|什么|吗$|哪|谁|怎么|多少|几点/;

function uid() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function dayLabel(at) {
  const d = new Date(at);
  const now = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  return `${d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年'}${d.getMonth() + 1}月${d.getDate()}日`;
}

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
    extractByRules: props.deps?.extractByRules || defaultExtractByRules,
    chatStream: props.deps?.chatStream || defaultChatStream,
    extractByLLM: props.deps?.extractByLLM || defaultExtractByLLM,
  };
  // 可选增强探测：三参签名才支持 AbortSignal 取消（后端 M6 契约）。
  const abortSupported = typeof deps.chatStream === 'function' && deps.chatStream.length >= 3;

  const state = {
    theme: props.theme === 'nova' ? 'nova' : 'xiaotao',
    avatarSrc: props.avatarSrc || '',
    llmConfigured: !!props.llmConfigured,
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
          retryText: m.retryText || '',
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
      cards.push({
        kind: 'setup',
        icon: ICON_KEY,
        title: '还没接模型 API',
        body: '填好你自己的 key 就能真聊；现在记 / 查本地记忆都正常，记忆不出手机。',
        cta: onNeedSettings ? '去设置' : '',
        onCta: onNeedSettings,
      });
    }
    if (!state.online) {
      cards.push({
        kind: 'offline',
        icon: ICON_OFFLINE,
        title: '当前离线',
        body: state.llmConfigured
          ? '聊天需要联网；本地记忆记 / 查照常可用，联网后可点重试。'
          : '本地记忆记 / 查照常可用；接模型聊天需要联网。',
        cta: '',
        onCta: null,
      });
    }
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
    p.textContent = '说「记住我喜欢…」我会存进手机本地记忆；填好模型 API 就能真聊。';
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
      avatarSrc: state.avatarSrc,
      avatarAlt: meta().initial,
      onRetry: m.status === 'error' && m.retryText ? () => { void retry(m.id); } : undefined,
      onFootnote: m.footnote && onGotoMemory ? () => onGotoMemory() : undefined,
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
    if (abortCtl) abortCtl.abort();
  });

  function setBusy(next) {
    busy = next;
    stopBtn.hidden = !(busy && abortSupported);
    if (onBusyChange) onBusyChange(busy);
  }

  function assistantReply(text, { footnote = '', status = 'done', retryText = '' } = {}) {
    const m = addMessage({ id: uid(), role: 'assistant', text, at: Date.now(), status, footnote, retryText });
    maybeScroll();
    save(true);
    return m;
  }

  // 本地召回直答（未填 key / 离线时）：诚实标注来源，不冒充模型回答。
  async function localRecallAnswer(text) {
    try {
      const hits = await deps.memory.recall(text, 5);
      if (!hits.length) return null;
      return {
        text: `我记得这些：\n${hits.map((i) => `· ${stripMemoryPrefix(i.text)}`).join('\n')}`,
        footnote: `从本地记忆里找到 ${hits.length} 条`,
      };
    } catch {
      return null;
    }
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
    if (!skipRules && !QUESTION_RE.test(userText)) {
      try {
        // 祈使前缀(记住/别忘了…)不进记忆本体(R1 P1): 落盘前剥掉,
        // 否则面板展示和 prompt 注入都带着「记住我喜欢…」。
        ruled = (deps.extractByRules(userText) || []).map(stripMemoryPrefix).filter(Boolean);
        for (const r of ruled) {
          const item = await deps.memory.add(r, { source: '聊天' });
          if (item) ruledSaved++;
        }
        if (ruledSaved && onCountsChange) onCountsChange();
      } catch (e) {
        console.warn('[chat-stream] 规则抽取落盘失败', e);
        ruled = [];
        ruledSaved = 0;
      }
    }
    const writePaused = ruled.length > 0 && ruledSaved === 0
      && (deps.memory.writePaused === true || deps.memory.stats?.().write_paused === true);
    if (!alive()) return;

    // 3) 未填 key：回执 / 本地召回直答 / 引导，状态明说
    if (!state.llmConfigured) {
      if (writePaused) {
        assistantReply('私密模式开着，这条我没有往记忆里存。关掉私密模式（我的 → 数据与私密）再跟我说一次，我就记下来。', {
          footnote: '私密模式 · 记忆写入已暂停',
        });
        return;
      }
      if (ruledSaved) {
        assistantReply('记下来啦，已存进手机本地记忆。\n填好「我的 → 模型 API」我就能真聊了；现在记 / 查记忆都正常。', {
          footnote: `已记住 ${ruledSaved} 条 · 存在手机本地`,
        });
        return;
      }
      const local = QUESTION_RE.test(userText) ? await localRecallAnswer(userText) : null;
      if (!alive()) return;
      if (local) {
        assistantReply(`${local.text}\n（这是从本地记忆里找的；填好模型 API 后我能聊得更自然）`, { footnote: local.footnote });
        return;
      }
      assistantReply('我还没接模型 API 呢——点上方「去设置」填你自己的 key 就能真聊。现在我可以先帮你记东西，说「记住…」就行，记忆都在手机本地。');
      return;
    }

    // 4) 离线：规则已落盘；能本地召回直答就直答，否则 error 气泡可重试
    if (!state.online) {
      const local = QUESTION_RE.test(userText) ? await localRecallAnswer(userText) : null;
      if (!alive()) return;
      if (local) {
        assistantReply(`${local.text}\n（当前离线，这是从本地记忆里找的；联网后我能聊得更自然）`, { footnote: local.footnote });
        return;
      }
      assistantReply(
        ruled.length
          ? '记下来啦，已存进本地记忆。现在离线，聊天需要联网，联网后点重试我接着聊。'
          : '现在离线，聊天需要联网；记忆我都本地存着，查记忆随时可以。联网后点重试。',
        { status: 'error', retryText: userText, footnote: ruled.length ? `已记住 ${ruled.length} 条 · 存在手机本地` : '' },
      );
      return;
    }

    // 5) 召回注入 + 流式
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
    const sys = meta().persona
      + (recalled.length
        ? `\n你本地记住的关于用户的事（自然用上，别逐条复述）：\n${recalled.map((i) => `- ${stripMemoryPrefix(i.text)}`).join('\n')}`
        : '');
    const history = messages
      .filter((m) => m.status === 'done' && m.text.trim())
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
      const full = abortSupported
        ? await deps.chatStream([{ role: 'system', content: sys }, ...history], onDelta, { signal: abortCtl.signal })
        : await deps.chatStream([{ role: 'system', content: sys }, ...history], onDelta);
      if (!alive()) return;
      const finalText = String(full || acc || '').trim();
      if (!finalText) throw new Error('模型返回了空内容');
      out.text = finalText;
      out.status = 'done';
      out.retryText = '';
      if (ruledSaved) out.footnote = `已记住 ${ruledSaved} 条 · 存在手机本地`;
      syncView(out);
      save(true);
      maybeScroll();

      // 6) 模型抽取进候选，面板确认后才转正（未验证不直接 active）
      try {
        const candBefore = deps.memory.stats?.().candidate ?? null;
        const facts = (await deps.extractByLLM(userText, finalText)) || [];
        if (!alive()) return;
        let added = 0;
        for (const rawFact of facts) {
          const f = stripMemoryPrefix(rawFact);
          if (!f || ruled.includes(f)) continue;
          const item = await deps.memory.add(f, { source: '自动抽取', status: 'candidate' });
          if (item) added += 1;
        }
        // 同文去重时 add 返回旧条目不新增：以候选总数差为准，不重复报「新学到」。
        if (candBefore !== null) {
          added = Math.max(0, (deps.memory.stats?.().candidate ?? candBefore) - candBefore);
        }
        if (added) {
          // 候选产生必须在聊天内明说(R1 P1: 不能只让角标悄悄变);
          // 脚注可点跳记忆面板确认, 且贴底滚动保证它在视口内不被折叠线吞掉。
          out.footnote = ruledSaved
            ? `已记住 ${ruledSaved} 条 · 另学到 ${added} 条待确认`
            : `学到 ${added} 条新记忆 · 待你确认`;
          syncView(out);
          save(true);
          maybeScroll();
          if (onCountsChange) onCountsChange();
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
        out.footnote = partial ? '已停止生成 · 以上为已生成部分' : '';
        out.retryText = '';
      } else {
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

  renderAll();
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
