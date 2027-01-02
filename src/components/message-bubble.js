// C05 消息气泡 — 纯展示组件（契约 docs/frontend-components-contract.md §3 C05）
// props: { role:'user'|'assistant', text, at, status:'done'|'streaming'|'typing'|'error',
//          footnote?, avatarSrc?, avatarAlt?, onRetry?, onCopy?, onFootnote?, onSpeak? }
// 朗读入口（P1）：助理已完成消息带「朗读」钮，onSpeak 注入优先，
// 缺省走全局语音句柄 __saVoiceUi.speakReply（文字回复也能听）；
// 语音未准备好明说不假装。朗读会出声，aria 明示扬声器/耳机。
// update({text,status,footnote,avatarSrc,at}) 供流式增量：只改文本节点
// 内容，不重建 DOM。用户文本一律走 textContent 原样（契约 §2.3）；
// 助理回复走 primitives renderInlineMd 单源行内富文本
// （**bold**/*italic*/`code`，先转义后注入自造标签，R13 收口），
// 错误态文案是系统话、原样 textContent 不解析标记。

// M4 收敛：图标走 C14 primitives 单份。
import { icon as primIcon, fmtTime, renderInlineMd, bindScrollFade } from './primitives.js';
import { buildWidgetDocument, normalizeWidgets, WEB_LIMITS } from '../modules/web-widget.js';
import { normalizeSources } from '../modules/web-tools.js';

// 气泡朗读全局互斥（评审 P2 串扰）：同一时刻只许一条在读。
// A 读时点 B，A 的按钮状态同步复位（不再假装还在读/停止
// 钮点错对象），A 的音频先停再开 B；销毁正在读的气泡停播，
// 销毁非在读气泡绝不误停别人在读的那条。
let activeBubbleSpeaker = null; // { id, reset(stopAudio) }
let bubbleSeq = 0;

// 朗读入口可发现性（低密度）：复制/朗读藏在长按显现的
// meta 区，新用户不知道。只在最新一条助理完成回复的
// meta 区常驻一行小字「长按消息可复制/朗读」，用户长按
// 过任意气泡后永久消失（本机标记），不每条都堆提示。
const SPEAK_HINT_KEY = 'sa_bubble_speak_hint_v1';
let speakHintSeen = null; // null=未读存储
const speakHintBubbles = new Map(); // id -> { eligible, show(bool) }
function hintSeen() {
  if (speakHintSeen === null) {
    try { speakHintSeen = globalThis.localStorage?.getItem(SPEAK_HINT_KEY) === 'seen'; }
    catch { speakHintSeen = false; }
  }
  return speakHintSeen;
}
function refreshSpeakHint() {
  const seen = hintSeen();
  let lastEligible = null;
  for (const [id, b] of speakHintBubbles) if (b.eligible) lastEligible = id;
  for (const [id, b] of speakHintBubbles) {
    b.show(!seen && id === lastEligible);
  }
}
function markSpeakHintSeen() {
  if (hintSeen()) return;
  speakHintSeen = true;
  try { globalThis.localStorage?.setItem(SPEAK_HINT_KEY, 'seen'); } catch { /* 存不下本次会话内消失 */ }
  refreshSpeakHint();
}

const ICON_PLAY = primIcon('play', { size: 16 });
const ICON_PAUSE = primIcon('pause', { size: 16 });
const ICON_ZAP = primIcon('zap', { size: 15 });
const ICON_CHECK = primIcon('check', { size: 14 });
const ICON_COPY = primIcon('copy', { size: 14 });
const ICON_RETRY = primIcon('refresh', { size: 14 });
const ICON_BRAIN = primIcon('brain', { size: 14 });
const ICON_USER = primIcon('user', { size: 18 });

export function mountMessageBubble(el, props = {}) {
  const state = {
    role: props.role === 'user' ? 'user' : 'assistant',
    text: props.text || '',
    at: props.at || Date.now(),
    status: props.status || 'done',
    footnote: props.footnote || '',
    capsulePhase: props.capsulePhase || '',
    avatarSrc: props.avatarSrc || '',
    avatarAlt: props.avatarAlt || '',
    images: Array.isArray(props.images) ? props.images : [],
    webWidgets: normalizeWidgets(props.webWidgets),
    sources: normalizeSources(props.sources),
    // 线 B 对稿形态：引用块 / 语音条 / 生图进度 / 借能力结构卡 /
    // 已读与发送失败（屏 02/07/08/11/33）。
    quote: props.quote || null,
    voice: props.voice || null,
    kind: props.kind || '',
    progress: props.progress || null,
    capsuleCard: props.capsuleCard || null,
    sendState: props.sendState || '',
  };
  let { onRetry, onCopy, onFootnote, onSpeak,
    onLongPress, onPlayVoice, onSendRetry } = props;
  // 长按出菜单后松手会补发一次 click：图片 click 看大图须吞掉
  // 这一次，否则菜单和大图叠着出（照片长按删除被大图盖住）。
  let suppressImageClick = false;
  let voicePlaying = false;
  let voicePlayedSec = 0;
  let voiceTimer = 0;
  let copyTimer = 0;
  let speakTimer = 0;
  let speakSeq = 0; // 朗读世代：连点/切换消息旧回调不复活
  let speaking = false;
  let destroyed = false;
  const bubbleId = ++bubbleSeq;

  el.classList.add('message-bubble', `message-bubble--${state.role}`);
  if (state.capsulePhase) {
    el.classList.add('message-bubble--capsule');
    el.dataset.capsulePhase = state.capsulePhase;
  }
  el.setAttribute('role', 'article');
  el.setAttribute('aria-label', state.role === 'user' ? '我发送的消息' : '助理回复');

  // 头像：助理用主题图（C04 经 update({avatarSrc}) 刷新），
  // 用户侧用渐变圆 + 人形图标（R2 P2：用户气泡不再裸奔）。
  let avatarWrap = null;
  let avatarImg = null;
  let avatarFallback = null;
  if (state.role === 'user') {
    // 用户头像（v1.1）：有图显图（上传/生成/渐变字预设都是 src），
    // 无图回落渐变圆+人形图标；update({avatarSrc}) 全气泡同步。
    avatarWrap = document.createElement('span');
    avatarWrap.className = 'message-bubble__avatar message-bubble__avatar--user';
    avatarWrap.setAttribute('aria-hidden', 'true');
    avatarImg = document.createElement('img');
    avatarImg.width = 34;
    avatarImg.height = 34;
    avatarImg.alt = '';
    avatarImg.decoding = 'async';
    avatarFallback = document.createElement('span');
    avatarFallback.className = 'message-bubble__avatar-fallback';
    avatarFallback.innerHTML = ICON_USER;
    avatarImg.addEventListener('error', () => {
      avatarImg.hidden = true;
      avatarFallback.hidden = false;
    });
    avatarWrap.append(avatarImg, avatarFallback);
    el.append(avatarWrap);
  }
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
  const textSpan = document.createElement('span');
  textSpan.className = 'message-bubble__text';
  let renderedKey = null; // 文本+富文本开关未变不重写，流式帧不抖
  const cursor = document.createElement('span');
  cursor.className = 'message-bubble__cursor';
  cursor.setAttribute('aria-hidden', 'true');
  const typing = document.createElement('span');
  typing.className = 'message-bubble__typing';
  typing.setAttribute('role', 'status');
  typing.setAttribute('aria-label', '助理正在思考');
  typing.innerHTML = '<i></i><i></i><i></i>';
  const imagesEl = document.createElement('div');
  imagesEl.className = 'message-bubble__images';
  const widgetsEl = document.createElement('div');
  widgetsEl.className = 'message-bubble__widgets';
  const sourcesEl = document.createElement('div');
  sourcesEl.className = 'message-bubble__sources';
  const quoteEl = document.createElement('div');
  quoteEl.className = 'message-bubble__quote';
  const capsuleEl = document.createElement('div');
  capsuleEl.className = 'message-bubble__capsule-card';
  const progressEl = document.createElement('div');
  progressEl.className = 'message-bubble__gen';
  const voiceEl = document.createElement('button');
  voiceEl.type = 'button';
  voiceEl.className = 'message-bubble__voice';
  bubble.append(imagesEl, widgetsEl, quoteEl, capsuleEl, progressEl,
    voiceEl, textSpan, cursor, typing, sourcesEl);
  voiceEl.addEventListener('click', async () => {
    if (!state.voice) return;
    if (voicePlaying) {
      voicePlaying = false;
      clearInterval(voiceTimer);
      try { onPlayVoice?.stop?.(); globalThis.__saVoiceUi?.stopSpeaking?.(); } catch { /* 已停 */ }
      render();
      return;
    }
    voicePlaying = true;
    voicePlayedSec = 0;
    render();
    const total = Math.max(1, Math.round(state.voice.durationSec || 1));
    clearInterval(voiceTimer);
    voiceTimer = setInterval(() => {
      voicePlayedSec = Math.min(total, voicePlayedSec + 1);
      render();
      if (voicePlayedSec >= total) { clearInterval(voiceTimer); }
    }, 1000);
    try {
      const play = typeof onPlayVoice === 'function' ? onPlayVoice
        : globalThis.__saVoiceUi?.speakReply?.bind(globalThis.__saVoiceUi);
      if (play) await play(state.voice.transcript || state.text);
    } catch { /* 播放失败状态在按钮文案明说 */ }
    voicePlaying = false;
    clearInterval(voiceTimer);
    voicePlayedSec = 0;
    if (state.voice) state.voice = { ...state.voice, unread: false };
    render();
  });

  const meta = document.createElement('div');
  meta.className = 'message-bubble__meta';
  const timeEl = document.createElement('time');
  timeEl.className = 'message-bubble__time';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'message-bubble__op';
  copyBtn.innerHTML = `${ICON_COPY}<span>复制</span>`;
  copyBtn.setAttribute('aria-label', '复制这条消息');
  // 剪贴板单份：整条复制与代码块复制共用；WebView API 不可用
  // 降级 execCommand，失败返回 false 明说，不假成功。
  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* 落降级 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }
  copyBtn.addEventListener('click', async () => {
    if (onCopy) { onCopy(state.text); return; }
    const ok = await copyText(state.text);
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

  const speakBtn = document.createElement('button');
  speakBtn.type = 'button';
  speakBtn.className = 'message-bubble__op message-bubble__speak';
  speakBtn.innerHTML = '<span>朗读</span>';
  speakBtn.setAttribute('aria-label', '朗读这条回复（会从扬声器或耳机出声）');
  speakBtn.setAttribute('aria-pressed', 'false');
  // 复位本气泡朗读态（被别条顶掉/销毁/状态变化共用）：
  // 世代递增使在途回调失效，按钮回「朗读」，stopAudio 时
  // 真停音频。只在自己是全局在读条时才动全局注册表，
  // 不误清/误停别人在读的那条。
  function resetSpeaking(stopAudio) {
    speakSeq += 1;
    const wasSpeaking = speaking;
    speaking = false;
    clearTimeout(speakTimer);
    const label = speakBtn.querySelector('span');
    if (label) label.textContent = '朗读';
    speakBtn.setAttribute('aria-pressed', 'false');
    if (activeBubbleSpeaker?.id === bubbleId) activeBubbleSpeaker = null;
    if (stopAudio && wasSpeaking) {
      try {
        if (onSpeak?.stop) onSpeak.stop();
        else globalThis.__saVoiceUi?.stopSpeaking?.();
      } catch { /* 已停 */ }
    }
  }
  speakBtn.addEventListener('click', async () => {
    const label = speakBtn.querySelector('span');
    if (speaking) {
      // 再点停止：世代递增，旧朗读收尾不把按钮状态搅回去。
      resetSpeaking(true);
      return;
    }
    const speak = typeof onSpeak === 'function' ? onSpeak
      : globalThis.__saVoiceUi?.speakReply?.bind(globalThis.__saVoiceUi);
    if (!speak) {
      label.textContent = '语音还没准备好';
      clearTimeout(speakTimer);
      speakTimer = setTimeout(() => { label.textContent = '朗读'; }, 1600);
      return;
    }
    // 串扰收口：别条正在读先同步复位它（按钮+停音频），
    // 再开本条，全局同一时刻只一条在读。
    if (activeBubbleSpeaker && activeBubbleSpeaker.id !== bubbleId) {
      activeBubbleSpeaker.reset(true);
    }
    const seq = ++speakSeq;
    activeBubbleSpeaker = { id: bubbleId, reset: resetSpeaking };
    speaking = true;
    label.textContent = '停止';
    speakBtn.setAttribute('aria-pressed', 'true');
    let ok = false;
    try {
      const r = await speak(state.text);
      ok = r?.ok !== false;
    } catch { ok = false; }
    if (destroyed || seq !== speakSeq) return; // 已停/已切换，旧回调不复活
    speaking = false;
    if (activeBubbleSpeaker?.id === bubbleId) activeBubbleSpeaker = null;
    speakBtn.setAttribute('aria-pressed', 'false');
    label.textContent = ok ? '朗读' : '没读出来';
    if (!ok) {
      clearTimeout(speakTimer);
      speakTimer = setTimeout(() => {
        if (seq === speakSeq) label.textContent = '朗读';
      }, 1600);
    }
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

  // 首次可发现性小字（见文件头 speakHint 口径）：借
  // __time 的小字样式，不新增 CSS 文件改动面。
  const speakHintEl = document.createElement('span');
  speakHintEl.className = 'message-bubble__time message-bubble__speak-hint';
  speakHintEl.textContent = ''; // 教学文案不上聊天面（微信式）
  speakHintEl.hidden = true;

  const ops = document.createElement('span');
  ops.className = 'message-bubble__ops';
  ops.append(timeEl, copyBtn, speakBtn);
  const readEl = document.createElement('button');
  readEl.type = 'button';
  readEl.className = 'message-bubble__read';
  readEl.addEventListener('click', () => { if (onSendRetry) onSendRetry(); });
  meta.append(readEl, ops, speakHintEl, retryBtn, footnoteEl);
  speakHintBubbles.set(bubbleId, {
    eligible: false,
    show(on) {
      speakHintEl.hidden = !on;
      if (on) meta.hidden = false;
    },
  });
  col.append(bubble, meta);
  el.append(col);

  function render() {
    const rich = state.role === 'assistant' && state.status !== 'error';
    const key = `${rich ? 'md' : 'raw'}\0${state.text}`;
    if (key !== renderedKey) {
      renderedKey = key;
      if (rich) {
        textSpan.innerHTML = renderInlineMd(state.text);
        // 代码块横滚边缘渐隐（滚动条隐藏后的还能滚提示，R16）
        textSpan.querySelectorAll('.md-codeblock__pre')
          .forEach((pre) => bindScrollFade(pre, 'x'));
      } else textSpan.textContent = state.text;
    }
    // 照片气泡（用户发图/她发照片同仓）：图上不挂常驻删除钮
    // （真机实锤出戏），删本地图走长按菜单的「删除」；
    // 已删/淘汰的图明说，不留破图。
    const imgKey = state.images.map((i) => `${i.id}:${i.src ? 1 : 0}`).join(',');
    if (imgKey !== render._imgKey) {
      render._imgKey = imgKey;
      imagesEl.replaceChildren();
      imagesEl.hidden = state.images.length === 0;
      for (const im of state.images) {
        const wrap = document.createElement('span');
        wrap.className = 'message-bubble__image';
        if (im.src) {
          const img = document.createElement('img');
          img.src = im.src;
          img.alt = state.role === 'user' ? '我发送的图片' : '她发来的照片';
          img.loading = 'lazy';
          img.title = '点开看大图';
          img.draggable = false;
          // 长按只出消息菜单，不弹系统图片菜单/保存图层
          img.addEventListener('contextmenu', (e) => e.preventDefault());
          img.addEventListener('click', () => {
            if (suppressImageClick) { suppressImageClick = false; return; }
            const overlay = document.createElement('div');
            overlay.className = 'message-bubble__lightbox';
            const big = document.createElement('img');
            big.src = im.src; big.alt = '图片大图，点任意处关闭';
            overlay.append(big);
            overlay.addEventListener('click', () => overlay.remove());
            document.body.append(overlay);
          });
          wrap.append(img);
        } else {
          wrap.classList.add('is-gone');
          wrap.textContent = '图片已清理（已删除或自动淘汰）';
        }
        imagesEl.append(wrap);
      }
    }
    // 对话内互动页面（show_web）：沙箱 iframe 内嵌，sandbox 只给
    // allow-scripts（opaque origin，碰不到宿主存储/DOM/桥），
    // CSP 在 buildWidgetDocument 注入禁网络。高度只认该 iframe
    // 自己 postMessage 回报并钳制，其余消息丢弃。
    const widgetKey = state.webWidgets.map((w) => `${w.title}:${w.html.length}:${w.height}`).join('|');
    if (widgetKey !== render._widgetKey) {
      render._widgetKey = widgetKey;
      for (const f of render._widgetFrames || []) {
        if (f._onMsg) window.removeEventListener('message', f._onMsg);
      }
      render._widgetFrames = [];
      widgetsEl.replaceChildren();
      widgetsEl.hidden = state.webWidgets.length === 0;
      for (const w of state.webWidgets) {
        const frame = document.createElement('iframe');
        frame.className = 'message-bubble__widget';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('title', w.title || '互动页面');
        frame.setAttribute('loading', 'lazy');
        frame.referrerPolicy = 'no-referrer';
        frame.style.height = `${w.height}px`;
        frame.srcdoc = buildWidgetDocument(w);
        frame._onMsg = (ev) => {
          if (ev.source !== frame.contentWindow) return;
          const h = ev.data?.type === 'sa-web-widget-height'
            ? Math.floor(Number(ev.data.height)) : NaN;
          if (Number.isFinite(h)) {
            frame.style.height = `${Math.max(WEB_LIMITS.heightMin, Math.min(WEB_LIMITS.heightMax, h))}px`;
          }
        };
        window.addEventListener('message', frame._onMsg);
        render._widgetFrames.push(frame);
        widgetsEl.append(frame);
      }
    }
    const srcKey = state.sources.map((x) => x.url).join('|');
    if (srcKey !== render._srcKey) {
      render._srcKey = srcKey;
      sourcesEl.replaceChildren();
      sourcesEl.hidden = state.sources.length === 0;
      for (const src of state.sources) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'message-bubble__source-chip';
        chip.textContent = src.date ? `${src.host} · ${src.date.slice(5)}` : src.host;
        chip.title = src.title;
        chip.setAttribute('aria-label', `来源 ${src.title}，点开网页`);
        chip.addEventListener('click', () => {
          try { window.open(src.url, '_blank', 'noopener,noreferrer'); } catch { /* 打不开不炸 */ }
        });
        sourcesEl.append(chip);
      }
    }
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
    // 朗读只给助理已完成回复（流式/思考/错误态不读半截）；
    // 与复制同属 meta 操作，长按气泡显现，不占常驻版面。
    speakBtn.hidden = !(state.role === 'assistant' && hasText
      && state.status === 'done');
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
      if (state.role === 'assistant') avatarFallback.textContent = state.avatarAlt || '桃';
      if (state.role === 'user' && state.avatarAlt && !state.avatarSrc) {
        avatarFallback.innerHTML = '';
        avatarFallback.textContent = state.avatarAlt.charAt(0);
        avatarFallback.classList.add('is-initial');
      }
    }
    // 提示资格与朗读钮同口径；refresh 保证只有最新一条显。
    const hintEntry = speakHintBubbles.get(bubbleId);
    if (hintEntry) {
      const eligible = false; // 教学文案不上聊天面
      if (hintEntry.eligible !== eligible) {
        hintEntry.eligible = eligible;
        refreshSpeakHint();
      }
    }
    // 引用块（屏 02）：竖线 + 她：原话，截断一行半
    if (state.quote?.text) {
      quoteEl.hidden = false;
      quoteEl.replaceChildren();
      const qn = document.createElement('span');
      qn.className = 'message-bubble__quote-name';
      qn.textContent = `${state.quote.name || '她'}：`;
      const qt = document.createElement('span');
      qt.textContent = String(state.quote.text).slice(0, 90);
      quoteEl.append(qn, qt);
    } else quoteEl.hidden = true;
    // 借能力结构卡（屏 11）
    if (state.capsuleCard) {
      const card = state.capsuleCard;
      capsuleEl.hidden = false;
      capsuleEl.replaceChildren();
      const head = document.createElement('div');
      head.className = 'message-bubble__capsule-head';
      const badge = document.createElement('span');
      badge.className = 'message-bubble__capsule-badge';
      badge.innerHTML = ICON_ZAP;
      const title = document.createElement('b');
      title.textContent = card.title;
      const phase = document.createElement('span');
      phase.className = 'message-bubble__capsule-phase';
      phase.textContent = card.phaseLabel;
      head.append(badge, title, phase);
      capsuleEl.append(head);
      if (card.steps?.length) {
        const ul = document.createElement('ul');
        ul.className = 'message-bubble__capsule-steps';
        for (const step of card.steps) {
          const li = document.createElement('li');
          li.dataset.state = step.state;
          const ic = document.createElement('span');
          ic.className = 'message-bubble__capsule-step-ic';
          ic.innerHTML = step.state === 'done' ? ICON_CHECK : '';
          const tx = document.createElement('span');
          tx.textContent = step.label;
          li.append(ic, tx);
          ul.append(li);
        }
        capsuleEl.append(ul);
      } else if (card.body) {
        const body = document.createElement('p');
        body.className = 'message-bubble__capsule-body';
        body.textContent = card.body;
        capsuleEl.append(body);
      }
      const foot = document.createElement('div');
      foot.className = 'message-bubble__capsule-foot';
      foot.textContent = card.footer;
      capsuleEl.append(foot);
      textSpan.hidden = true;
    } else capsuleEl.hidden = true;
    // 生图进度卡（屏 07）：真等待秒数 + 估算进度条
    if (state.kind === 'image-gen' && state.progress) {
      progressEl.hidden = false;
      const { percent, elapsedSec } = state.progress;
      progressEl.replaceChildren();
      const bar = document.createElement('div');
      bar.className = 'message-bubble__gen-bar';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-valuenow', String(percent));
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      const fill = document.createElement('i');
      fill.style.width = `${percent}%`;
      bar.append(fill);
      const main = document.createElement('div');
      main.className = 'message-bubble__gen-main';
      main.textContent = `正在生成 · ${percent}%`;
      const sub = document.createElement('div');
      sub.className = 'message-bubble__gen-sub';
      sub.textContent = `已等 ${elapsedSec} 秒 · 约 8 秒`;
      progressEl.append(bar, main, sub);
      textSpan.hidden = true;
      bubble.classList.add('is-gen');
    } else {
      progressEl.hidden = true;
      bubble.classList.remove('is-gen');
    }
    // 语音条（屏 02/08）：播放钮 + 波形 + 时长，未听红点
    if (state.voice) {
      voiceEl.hidden = false;
      const total = Math.max(1, Math.round(state.voice.durationSec || 1));
      voiceEl.replaceChildren();
      const ic = document.createElement('span');
      ic.className = 'message-bubble__voice-ic';
      ic.innerHTML = voicePlaying ? ICON_PAUSE : ICON_PLAY;
      const wave = document.createElement('span');
      wave.className = 'message-bubble__voice-wave';
      wave.setAttribute('aria-hidden', 'true');
      const bars = [8, 14, 20, 12, 18, 10, 16, 9];
      bars.forEach((h, i) => {
        const b = document.createElement('i');
        b.style.height = `${h}px`;
        if (voicePlaying && i / bars.length <= voicePlayedSec / total) {
          b.classList.add('is-played');
        }
        wave.append(b);
      });
      const dur = document.createElement('span');
      dur.className = 'message-bubble__voice-dur';
      dur.textContent = voicePlaying
        ? `0:${String(voicePlayedSec).padStart(2, '0')} / ${total}″`
        : `${total}″`;
      voiceEl.append(ic, wave, dur);
      if (state.voice.unread && !voicePlaying) {
        const dot = document.createElement('i');
        dot.className = 'message-bubble__voice-dot';
        dot.setAttribute('aria-label', '未听');
        voiceEl.append(dot);
      }
      voiceEl.setAttribute('aria-label',
        voicePlaying ? '停止播放语音' : `播放语音，${total} 秒`);
      textSpan.hidden = true;
    } else voiceEl.hidden = true;
    // 已读 / 发送失败（屏 02/33）：只挂用户气泡
    if (state.role === 'user' && state.sendState === 'read') {
      readEl.hidden = false;
      readEl.disabled = true;
      readEl.className = 'message-bubble__read';
      readEl.textContent = '已读';
    } else if (state.role === 'user' && state.sendState === 'failed') {
      readEl.hidden = false;
      readEl.disabled = !onSendRetry;
      readEl.className = 'message-bubble__read is-failed';
      readEl.textContent = '! 发送失败 · 点重试';
    } else if (state.role === 'user' && state.sendState === 'queued') {
      readEl.hidden = false;
      readEl.disabled = true;
      readEl.className = 'message-bubble__read';
      readEl.textContent = '待发送 · 联网自动发';
    } else readEl.hidden = true;
    meta.hidden = timeEl.hidden && copyBtn.hidden && speakBtn.hidden
      && retryBtn.hidden && footnoteEl.hidden && speakHintEl.hidden
      && readEl.hidden;
  }

  // 代码块复制钮（renderInlineMd 产出 .md-codeblock，流式重渲染
  // 换节点）：事件委托在 textSpan 上，只复制该块代码原文
  // （textContent 还原转义），不走 onCopy 的整条语义。
  textSpan.addEventListener('click', async (e) => {
    const btn = e.target?.closest?.('[data-code-copy]');
    if (!btn || !textSpan.contains(btn)) return;
    const code = btn.closest('.md-codeblock')?.querySelector('code')?.textContent ?? '';
    const ok = await copyText(code);
    if (destroyed || !btn.isConnected) return;
    const label = btn.querySelector('span');
    if (label) label.textContent = ok ? '已复制' : '复制失败';
    btn.classList.toggle('is-done', ok);
    clearTimeout(btn._codeCopyTimer);
    btn._codeCopyTimer = setTimeout(() => {
      if (label) label.textContent = '复制';
      btn.classList.remove('is-done');
    }, 1600);
  });

  // 复制+时间默认收起减 clutter（R2 P2）：悬停/聚焦由 CSS 显现，
  // 触屏长按气泡切换显现；重试/脚注是真状态，恒可见不藏。
  let pressTimer = 0;
  const clearPress = () => { clearTimeout(pressTimer); pressTimer = 0; };
  bubble.addEventListener('pointerdown', (e) => {
    // 代码区横滚/选字/点复制不触发长按显现 meta
    if (e.target?.closest?.('.md-codeblock')) return;
    suppressImageClick = false; // 新一次按压重新判定
    clearPress();
    pressTimer = setTimeout(() => {
      markSpeakHintSeen(); // 学会了，首次提示永久消失
      pressTimer = 0;
      // 长按菜单（屏 10）优先；无回调回落显 meta（旧口径）
      if (onLongPress) {
        suppressImageClick = true; // 松手补发的 click 不开大图
        onLongPress();
      } else el.classList.toggle('is-meta-open');
    }, 450);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
    bubble.addEventListener(ev, clearPress);
  }

  render();

  return {
    update(next = {}) {
      if (destroyed) return;
      if (next.text !== undefined) state.text = next.text;
      if (next.status !== undefined) state.status = next.status;
      if (next.footnote !== undefined) state.footnote = next.footnote || '';
      if (next.capsulePhase !== undefined) {
        state.capsulePhase = next.capsulePhase || '';
        el.classList.toggle('message-bubble--capsule', !!state.capsulePhase);
        if (state.capsulePhase) el.dataset.capsulePhase = state.capsulePhase;
        else delete el.dataset.capsulePhase;
      }
      if (next.avatarSrc !== undefined) state.avatarSrc = next.avatarSrc || '';
      if (next.avatarAlt !== undefined) state.avatarAlt = next.avatarAlt || '';
      if (next.at !== undefined) state.at = next.at;
      if (next.onRetry !== undefined) onRetry = next.onRetry;
      if (next.onCopy !== undefined) onCopy = next.onCopy;
      if (next.onFootnote !== undefined) onFootnote = next.onFootnote;
      if (next.onSpeak !== undefined) onSpeak = next.onSpeak;
      if (next.images !== undefined) state.images = Array.isArray(next.images) ? next.images : [];
      if (next.webWidgets !== undefined) state.webWidgets = normalizeWidgets(next.webWidgets);
      if (next.sources !== undefined) state.sources = normalizeSources(next.sources);
      if (next.quote !== undefined) state.quote = next.quote || null;
      if (next.voice !== undefined) state.voice = next.voice || null;
      if (next.kind !== undefined) state.kind = next.kind || '';
      if (next.progress !== undefined) state.progress = next.progress || null;
      if (next.capsuleCard !== undefined) state.capsuleCard = next.capsuleCard || null;
      if (next.sendState !== undefined) state.sendState = next.sendState || '';
      if (next.onLongPress !== undefined) onLongPress = next.onLongPress;
      if (next.onPlayVoice !== undefined) onPlayVoice = next.onPlayVoice;
      if (next.onSendRetry !== undefined) onSendRetry = next.onSendRetry;
      // 正在读时消息离开完成态（重生成/流式）：停读复位，
      // 不对着已变的文本继续念旧句。
      if (speaking && state.status !== 'done') resetSpeaking(true);
      render();
    },
    destroy() {
      // 销毁正在读的气泡必停播；非在读气泡 resetSpeaking
      // 不动全局注册表，不误停别人在读的那条。
      resetSpeaking(true);
      destroyed = true;
      for (const f of render._widgetFrames || []) {
        if (f._onMsg) window.removeEventListener('message', f._onMsg);
      }
      render._widgetFrames = [];
      speakHintBubbles.delete(bubbleId);
      refreshSpeakHint();
      clearTimeout(copyTimer);
      clearTimeout(speakTimer);
      clearInterval(voiceTimer);
      clearTimeout(pressTimer);
      el.replaceChildren();
      el.classList.remove('message-bubble', `message-bubble--${state.role}`);
      el.removeAttribute('role');
      el.removeAttribute('aria-label');
      delete el.dataset.status;
    },
  };
}
