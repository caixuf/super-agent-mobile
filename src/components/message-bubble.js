// C05 消息气泡 — 纯展示组件（契约 docs/frontend-components-contract.md §3 C05）
// props: { role:'user'|'assistant', text, at, status:'done'|'streaming'|'typing'|'error',
//          footnote?, avatarSrc?, avatarAlt?, onRetry?, onCopy?, onFootnote? }
// update({text,status,footnote,avatarSrc,at}) 供流式增量：只改 textContent，不重建 DOM。
// 用户文本一律走 textContent，禁止拼 innerHTML（契约 §2.3）。

const ICON_COPY =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 15V6a2 2 0 0 1 2-2h9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON_RETRY =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_BRAIN =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4a3.5 3.5 0 0 0-3.4 4.3A4 4 0 0 0 7 15.8V18a2 2 0 0 0 2 2h1V5.2A3.6 3.6 0 0 0 9 4Zm6 0a3.5 3.5 0 0 1 3.4 4.3A4 4 0 0 1 17 15.8V18a2 2 0 0 1-2 2h-1V5.2A3.6 3.6 0 0 1 15 4Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

function fmtTime(at) {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? `${hh}:${mm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

export function mountMessageBubble(el, props = {}) {
  const state = {
    role: props.role === 'user' ? 'user' : 'assistant',
    text: props.text || '',
    at: props.at || Date.now(),
    status: props.status || 'done',
    footnote: props.footnote || '',
    avatarSrc: props.avatarSrc || '',
    avatarAlt: props.avatarAlt || '',
  };
  let { onRetry, onCopy, onFootnote } = props;
  let copyTimer = 0;
  let destroyed = false;

  el.classList.add('message-bubble', `message-bubble--${state.role}`);
  el.setAttribute('role', 'article');
  el.setAttribute('aria-label', state.role === 'user' ? '我发送的消息' : '助理回复');

  // 头像（仅助理）：主题切换由 C04 经 update({avatarSrc}) 刷新，修旧版头像不更新缺陷。
  let avatarWrap = null;
  let avatarImg = null;
  let avatarFallback = null;
  if (state.role === 'assistant') {
    avatarWrap = document.createElement('span');
    avatarWrap.className = 'message-bubble__avatar';
    avatarImg = document.createElement('img');
    avatarImg.width = 34;
    avatarImg.height = 34;
    avatarImg.alt = '';
    avatarImg.decoding = 'async';
    avatarFallback = document.createElement('span');
    avatarFallback.className = 'message-bubble__avatar-fallback';
    avatarFallback.textContent = '桃';
    avatarFallback.hidden = true;
    avatarImg.addEventListener('error', () => {
      avatarImg.hidden = true;
      avatarFallback.hidden = false;
    });
    avatarWrap.append(avatarImg, avatarFallback);
    el.append(avatarWrap);
  }

  const col = document.createElement('div');
  col.className = 'message-bubble__col';

  const bubble = document.createElement('div');
  bubble.className = 'message-bubble__body';
  const textNode = document.createTextNode('');
  const textSpan = document.createElement('span');
  textSpan.className = 'message-bubble__text';
  textSpan.append(textNode);
  const cursor = document.createElement('span');
  cursor.className = 'message-bubble__cursor';
  cursor.setAttribute('aria-hidden', 'true');
  const typing = document.createElement('span');
  typing.className = 'message-bubble__typing';
  typing.setAttribute('role', 'status');
  typing.setAttribute('aria-label', '助理正在思考');
  typing.innerHTML = '<i></i><i></i><i></i>';
  bubble.append(textSpan, cursor, typing);

  const meta = document.createElement('div');
  meta.className = 'message-bubble__meta';
  const timeEl = document.createElement('time');
  timeEl.className = 'message-bubble__time';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'message-bubble__op';
  copyBtn.innerHTML = `${ICON_COPY}<span>复制</span>`;
  copyBtn.setAttribute('aria-label', '复制这条消息');
  copyBtn.addEventListener('click', async () => {
    if (onCopy) { onCopy(state.text); return; }
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(state.text);
        ok = true;
      }
    } catch { ok = false; }
    if (!ok) {
      // WebView 剪贴板 API 不可用时降级；失败明说，不假成功。
      try {
        const ta = document.createElement('textarea');
        ta.value = state.text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch { ok = false; }
    }
    if (destroyed) return;
    const label = copyBtn.querySelector('span');
    label.textContent = ok ? '已复制' : '复制失败';
    copyBtn.classList.toggle('is-done', ok);
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      label.textContent = '复制';
      copyBtn.classList.remove('is-done');
    }, 1600);
  });

  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'message-bubble__op message-bubble__op--retry';
  retryBtn.innerHTML = `${ICON_RETRY}<span>重试</span>`;
  retryBtn.setAttribute('aria-label', '重新发送上一条');
  retryBtn.addEventListener('click', () => { if (onRetry) onRetry(); });

  const footnoteEl = document.createElement('button');
  footnoteEl.type = 'button';
  footnoteEl.className = 'message-bubble__footnote';
  footnoteEl.addEventListener('click', () => { if (onFootnote) onFootnote(); });

  meta.append(timeEl, copyBtn, retryBtn, footnoteEl);
  col.append(bubble, meta);
  el.append(col);

  function render() {
    if (textNode.nodeValue !== state.text) textNode.nodeValue = state.text;
    el.dataset.status = state.status;
    bubble.classList.toggle('is-error', state.status === 'error');
    cursor.hidden = state.status !== 'streaming';
    typing.hidden = state.status !== 'typing';
    textSpan.hidden = state.status === 'typing';
    if (state.status === 'error') bubble.setAttribute('role', 'alert');
    else bubble.removeAttribute('role');

    timeEl.textContent = fmtTime(state.at);
    if (state.at) timeEl.dateTime = new Date(state.at).toISOString();
    timeEl.hidden = state.status === 'typing' || state.status === 'streaming';

    const hasText = !!state.text.trim();
    copyBtn.hidden = !hasText || state.status === 'typing' || state.status === 'streaming';
    retryBtn.hidden = !(state.status === 'error' && onRetry);

    if (state.footnote) {
      footnoteEl.hidden = false;
      footnoteEl.innerHTML = ICON_BRAIN;
      const s = document.createElement('span');
      s.textContent = state.footnote;
      footnoteEl.append(s);
      // 无跳转回调时降级为静态 chip，不做死按钮。
      footnoteEl.disabled = !onFootnote;
      footnoteEl.classList.toggle('is-static', !onFootnote);
      footnoteEl.setAttribute('aria-label', onFootnote ? `${state.footnote}，点按查看` : state.footnote);
    } else {
      footnoteEl.hidden = true;
    }

    if (avatarImg) {
      if (state.avatarSrc) {
        if (avatarImg.getAttribute('src') !== state.avatarSrc) {
          avatarImg.hidden = false;
          avatarFallback.hidden = true;
          avatarImg.src = state.avatarSrc;
        }
      } else {
        avatarImg.hidden = true;
        avatarFallback.hidden = false;
      }
      avatarFallback.textContent = state.avatarAlt || '桃';
    }
    meta.hidden = timeEl.hidden && copyBtn.hidden && retryBtn.hidden && footnoteEl.hidden;
  }

  render();

  return {
    update(next = {}) {
      if (destroyed) return;
      if (next.text !== undefined) state.text = next.text;
      if (next.status !== undefined) state.status = next.status;
      if (next.footnote !== undefined) state.footnote = next.footnote || '';
      if (next.avatarSrc !== undefined) state.avatarSrc = next.avatarSrc || '';
      if (next.avatarAlt !== undefined) state.avatarAlt = next.avatarAlt || '';
      if (next.at !== undefined) state.at = next.at;
      if (next.onRetry !== undefined) onRetry = next.onRetry;
      if (next.onCopy !== undefined) onCopy = next.onCopy;
      if (next.onFootnote !== undefined) onFootnote = next.onFootnote;
      render();
    },
    destroy() {
      destroyed = true;
      clearTimeout(copyTimer);
      el.replaceChildren();
      el.classList.remove('message-bubble', `message-bubble--${state.role}`);
      el.removeAttribute('role');
      el.removeAttribute('aria-label');
      delete el.dataset.status;
    },
  };
}
