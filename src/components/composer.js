// C06 输入栏 — 契约 docs/frontend-components-contract.md §3 C06
// props: { theme:'xiaotao'|'nova', busy, placeholder?, maxLength?, onSend(text) }
// 方法: focus() / setValue(text) / clear() / update({theme,busy,placeholder}) / destroy()
// 无真语音实现 → 不出现语音钮（契约红线：禁止假 🎙）；＋ 为真实快捷指令弹层。
// busy 态插话（2026-12-22 三席评审）：生成中不再禁发送——有字时
// 发送钮变插话钮（箭头+「插话」角标），submit 走 onSend 由装配层
// 转 chat.steerOrQueue（pi steering 下一轮生效/无循环排队续跑）；
// 无字时仍 spinner 明说在生成。＋ 快捷指令 busy 时仍禁（预设文案
// 插话语义怪，用户自己打的字才插话）。

// M4 收敛：图标走 C14 primitives 单份。
import { icon as primIcon } from './primitives.js';
import { fileToVisionDataUrl, VISION_ACCEPT, VISION_MAX_IMAGES_PER_MESSAGE } from '../modules/vision.js';

const ICON_PLUS = primIcon('plus-circle', { size: 26, strokeWidth: 1.6 });
const ICON_SEND = primIcon('send', { size: 21 });
const ICON_IMAGE = primIcon('image', { size: 22 });
const ICON_MIC = primIcon('mic', { size: 23 });
const ICON_SMILE = primIcon('smile', { size: 24 });
const ICON_KEYBOARD = primIcon('keyboard', { size: 23 });

// 快捷指令：prefill 只填入待编辑（不冒充已发送），send 立即发送完整文案（禁止正则剥字）。
// attach：微信式习惯点 ＋ 找发图的人也能找到（2026-12-22 真机「不支持发图吗」——
// 发图钮曾是全栏唯一灰色无底图标，看着像禁用/装饰，用户根本没认出能点）。
// 加号面板八宫格（屏 09）：每格真动作或预填待编辑，不假装已办。
const QUICK_ACTIONS = [
  { kind: 'album', icon: 'image', title: '相册' },
  { kind: 'camera', icon: 'camera', title: '拍摄' },
  { kind: 'send', icon: 'wand', title: '生图', value: '拍一张你现在的样子给我看' },
  { kind: 'voice-call', icon: 'phone', title: '语音通话' },
  { kind: 'prefill', icon: 'zap', title: '干活', value: '帮我' },
  { kind: 'location', icon: 'pin', title: '发位置' },
  { kind: 'prefill', icon: 'calendar', title: '加日程', value: '提醒我' },
  { kind: 'prefill', icon: 'heart', title: '记住', value: '记住我喜欢' },
];
const EMOJIS = ['😊', '🥰', '😂', '🥺', '😘', '🫶', '❤️', '🌹',
  '😴', '🤔', '👍', '🙏', '🎉', '☕', '🍰', '🌙'];

const PLACEHOLDERS = {
  xiaotao: '和小桃说点什么…',
  nova: '和澜姐说点什么…',
};

export function mountComposer(el, props = {}) {
  const state = {
    theme: props.theme === 'nova' ? 'nova' : 'xiaotao',
    busy: !!props.busy,
    placeholder: props.placeholder || '',
    maxLength: props.maxLength || 2000,
  };
  let onSend = props.onSend;
  let onAttachError = props.onAttachError;
  let onVoiceCall = props.onVoiceCall;
  let quote = null; // 引用回复（屏 02/10）
  let voiceMode = false; // 按住说话栏（屏 08）
  let attachments = []; // dataURL[]，发送时随 onSend(text, attachments) 交出
  let visionNote = props.visionNote || '';
  let composing = false;
  let popOpen = false;
  let destroyed = false;
  const ac = new AbortController();
  const { signal } = ac;

  el.classList.add('composer');
  el.innerHTML = '';

  const form = document.createElement('form');
  form.className = 'composer__form';
  form.setAttribute('aria-label', '发送消息');

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'composer__plus';
  plusBtn.innerHTML = ICON_PLUS;
  plusBtn.setAttribute('aria-label', '快捷指令');
  plusBtn.setAttribute('aria-haspopup', 'menu');
  plusBtn.setAttribute('aria-expanded', 'false');

  const fieldWrap = document.createElement('div');
  fieldWrap.className = 'composer__field';
  const label = document.createElement('label');
  label.className = 'composer__sr';
  const inputId = `composer-input-${Math.random().toString(36).slice(2, 8)}`;
  label.htmlFor = inputId;
  label.textContent = '输入消息';
  const textarea = document.createElement('textarea');
  textarea.id = inputId;
  textarea.rows = 1;
  textarea.autocomplete = 'off';
  textarea.setAttribute('enterkeyhint', 'send');
  textarea.maxLength = state.maxLength;
  const counter = document.createElement('span');
  counter.className = 'composer__counter';
  counter.setAttribute('aria-hidden', 'true');
  counter.hidden = true;
  fieldWrap.append(label, textarea, counter);

  const sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'composer__send';
  sendBtn.setAttribute('aria-label', '发送');
  sendBtn.innerHTML = '<span class="composer__send-label">发送</span>'
    + '<span class="composer__spinner" aria-hidden="true"></span>'
    + '<span class="composer__steer-tag" aria-hidden="true">插话</span>';

  const attachBtn = document.createElement('button');
  attachBtn.type = 'button';
  attachBtn.className = 'composer__attach';
  attachBtn.innerHTML = ICON_IMAGE;
  attachBtn.setAttribute('aria-label', '发图片（相册或拍照）');
  attachBtn.hidden = true; // 发图入口已并入加号八宫格，此钮保留 DOM 兼容旧接线
  attachBtn.setAttribute('aria-haspopup', 'menu');
  attachBtn.setAttribute('aria-expanded', 'false');
  // file input 不用 hidden/display:none：部分 Android WebView（Capacitor
  // 桥）对 display:none 的 file input 程序化 click() 不弹选择器，点了
  // 没反应像不支持发图。走 sr-only 视觉隐藏（仍在渲染树），click 照常
  // 触发系统相册/相机；aria-hidden+tabindex=-1 不进无障碍/键盘序。
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = VISION_ACCEPT;
  fileInput.multiple = true;
  fileInput.className = 'composer__sr';
  fileInput.tabIndex = -1;
  fileInput.setAttribute('aria-hidden', 'true');
  fileInput.setAttribute('aria-label', '选择图片');
  const cameraInput = document.createElement('input');
  cameraInput.type = 'file';
  cameraInput.accept = 'image/*';
  cameraInput.setAttribute('capture', 'environment');
  cameraInput.className = 'composer__sr';
  cameraInput.tabIndex = -1;
  cameraInput.setAttribute('aria-hidden', 'true');
  cameraInput.setAttribute('aria-label', '拍照');
  const attachPop = document.createElement('div');
  attachPop.className = 'composer__pop composer__attach-pop';
  attachPop.setAttribute('role', 'menu');
  attachPop.hidden = true;
  for (const [label, desc, input] of [
    ['从相册选图', '截图、照片、票据都能发', fileInput],
    ['拍照', '现拍一张给她看', cameraInput],
  ]) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'composer__attach-item';
    item.setAttribute('role', 'menuitem');
    const b = document.createElement('b'); b.textContent = label;
    const sm = document.createElement('small'); sm.textContent = desc;
    item.append(b, sm);
    // 先 click 再收弹层：保住用户手势链，WebView 才肯弹系统选择器。
    item.addEventListener('click', () => { input.click(); closeAttach(); }, { signal });
    attachPop.append(item);
  }
  const preview = document.createElement('div');
  preview.className = 'composer__preview';
  preview.hidden = true;
  function renderPreview() {
    preview.replaceChildren();
    preview.hidden = attachments.length === 0;
    attachments.forEach((dataUrl, i) => {
      const chip = document.createElement('span');
      chip.className = 'composer__preview-chip';
      const img = document.createElement('img');
      img.src = dataUrl; img.alt = `待发送图片 ${i + 1}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'composer__preview-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `移除图片 ${i + 1}`);
      del.addEventListener('click', () => { attachments.splice(i, 1); renderPreview(); render(); }, { signal });
      chip.append(img, del);
      preview.append(chip);
    });
    if (attachments.length) {
      for (const intent of ['陪我看看', '这是啥', '帮我解决', '提取并记下']) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'composer__intent-chip';
        chip.textContent = intent;
        chip.addEventListener('click', () => {
          if (!textarea.value.trim()) setValue(intent);
          submit();
        }, { signal });
        preview.append(chip);
      }
      const note = document.createElement('span');
      note.className = 'composer__preview-note';
      note.textContent = visionNote || '图片只存手机本地，发送时发给你配置的模型';
      preview.append(note);
    }
  }
  function openAttach() {
    attachPop.hidden = false;
    void attachPop.offsetHeight;
    attachPop.classList.add('is-open');
    attachBtn.classList.add('is-open');
    attachBtn.setAttribute('aria-expanded', 'true');
    attachPop.querySelector('.composer__attach-item')?.focus();
  }
  function closeAttach(returnFocus = false) {
    attachPop.classList.remove('is-open');
    attachPop.hidden = true;
    attachBtn.classList.remove('is-open');
    attachBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) attachBtn.focus();
  }
  let intaking = false;
  async function intakeFiles(files) {
    if (intaking) { onAttachError?.('图片还在处理中，稍等一下'); return; }
    intaking = true;
    render();
    for (const file of [...files]) {
      if (attachments.length >= VISION_MAX_IMAGES_PER_MESSAGE) {
        onAttachError?.(`一条消息最多发 ${VISION_MAX_IMAGES_PER_MESSAGE} 张图`);
        break;
      }
      try {
        attachments.push(await fileToVisionDataUrl(file));
      } catch (e) {
        onAttachError?.(e?.message || '图片读取失败');
      }
    }
    intaking = false;
    renderPreview();
    render();
  }
  for (const input of [fileInput, cameraInput]) {
    input.addEventListener('change', () => {
      if (input.files?.length) void intakeFiles(input.files);
      input.value = '';
    }, { signal });
  }
  // 生成中也能选图进预览（等她回完再发），与粘贴图片口径一致；曾 busy
  // 直接 disabled+静默吞点击，用户点发图钮毫无反应以为不支持发图。
  attachBtn.addEventListener('click', () => {
    if (intaking) { onAttachError?.('图片还在处理中，稍等一下'); return; }
    closePop();
    if (attachPop.hidden) openAttach(); else closeAttach();
  }, { signal });

  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.className = 'composer__mic';
  micBtn.innerHTML = ICON_MIC;
  micBtn.setAttribute('aria-label', '切换语音输入');
  const emojiBtn = document.createElement('button');
  emojiBtn.type = 'button';
  emojiBtn.className = 'composer__emoji';
  emojiBtn.innerHTML = ICON_SMILE;
  emojiBtn.setAttribute('aria-label', '表情');
  emojiBtn.setAttribute('aria-expanded', 'false');
  const holdBtn = document.createElement('button');
  holdBtn.type = 'button';
  holdBtn.className = 'composer__hold';
  holdBtn.textContent = '按住 说话';
  holdBtn.hidden = true;
  // 按住说话转发给语音层真录音钮（voice-mic 隐藏注入，见 voice-ui）
  const forwardHold = (type) => (e) => {
    const target = document.querySelector('.voice-mic');
    if (!target) {
      onAttachError?.('语音要 App 内语音桥，网页版先打字聊');
      return;
    }
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: e.pointerId || 1,
      clientX: e.clientX, clientY: e.clientY, isPrimary: true, button: 0,
    }));
  };
  holdBtn.addEventListener('pointerdown', forwardHold('pointerdown'), { signal });
  holdBtn.addEventListener('pointerup', forwardHold('pointerup'), { signal });
  holdBtn.addEventListener('pointercancel', forwardHold('pointercancel'), { signal });
  holdBtn.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  micBtn.addEventListener('click', () => {
    voiceMode = !voiceMode;
    micBtn.innerHTML = voiceMode ? ICON_KEYBOARD : ICON_MIC;
    micBtn.setAttribute('aria-label', voiceMode ? '切换键盘输入' : '切换语音输入');
    fieldWrap.hidden = voiceMode;
    holdBtn.hidden = !voiceMode;
    closePop(); closeEmoji();
    if (!voiceMode) textarea.focus();
  }, { signal });
  // 引用条（屏 02）：引用谁+原话，可取消
  const quoteBar = document.createElement('div');
  quoteBar.className = 'composer__quote';
  quoteBar.hidden = true;
  const quoteTx = document.createElement('span');
  const quoteClose = document.createElement('button');
  quoteClose.type = 'button';
  quoteClose.className = 'composer__quote-close';
  quoteClose.textContent = '×';
  quoteClose.setAttribute('aria-label', '取消引用');
  quoteClose.addEventListener('click', () => setQuote(null), { signal });
  quoteBar.append(quoteTx, quoteClose);
  function setQuote(next) {
    quote = next?.text ? next : null;
    quoteBar.hidden = !quote;
    if (quote) quoteTx.textContent = `引用 ${quote.name || '她'}：${quote.text}`;
  }
  document.addEventListener('sa:composer-quote', (e) => {
    setQuote(e.detail);
    if (voiceMode) micBtn.click();
    textarea.focus();
  }, { signal });
  document.addEventListener('sa:composer-prefill', (e) => {
    if (voiceMode) micBtn.click();
    setValue(e.detail?.text || '');
    textarea.focus();
  }, { signal });
  form.append(micBtn, fieldWrap, holdBtn, emojiBtn, plusBtn, sendBtn);

  const pop = document.createElement('div');
  pop.className = 'composer__pop composer__grid';
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', '更多功能');
  pop.hidden = true;
  for (const action of QUICK_ACTIONS) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'composer__grid-item';
    item.setAttribute('role', 'menuitem');
    const tile = document.createElement('span');
    tile.className = 'composer__grid-tile';
    tile.innerHTML = primIcon(action.icon, { size: 25 });
    const title = document.createElement('span');
    title.textContent = action.title;
    item.append(tile, title);
    item.addEventListener('click', () => {
      closePop();
      if (action.kind === 'album') { fileInput.click(); return; }
      if (action.kind === 'camera') { cameraInput.click(); return; }
      if (action.kind === 'voice-call') {
        if (onVoiceCall) onVoiceCall();
        else { try { document.dispatchEvent(new CustomEvent('sa:voice-call')); } catch { /* 通道不可用 */ } }
        return;
      }
      if (action.kind === 'location') {
        if (!navigator.geolocation) {
          onAttachError?.('这个设备拿不到位置，先打字告诉她在哪');
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => submit(
            `我现在的位置：纬度 ${pos.coords.latitude.toFixed(5)}，经度 ${pos.coords.longitude.toFixed(5)}`),
          () => onAttachError?.('位置没拿到，检查定位权限再试'),
          { timeout: 8000 });
        return;
      }
      if (state.busy) return;
      if (action.kind === 'prefill') {
        if (voiceMode) micBtn.click();
        setValue(action.value);
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      } else {
        submit(action.value);
      }
    }, { signal });
    pop.append(item);
  }
  const popDots = document.createElement('div');
  popDots.className = 'composer__grid-dots';
  popDots.innerHTML = '<i class="is-on"></i><i></i>';
  pop.append(popDots);
  // 表情面板：真插入输入框
  const emojiPop = document.createElement('div');
  emojiPop.className = 'composer__emoji-pop';
  emojiPop.hidden = true;
  for (const emoji of EMOJIS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'composer__emoji-item';
    btn.textContent = emoji;
    btn.setAttribute('aria-label', `插入表情 ${emoji}`);
    btn.addEventListener('click', () => {
      const start = textarea.selectionStart ?? textarea.value.length;
      const next = textarea.value.slice(0, start) + emoji
        + textarea.value.slice(textarea.selectionEnd ?? start);
      setValue(next);
      textarea.focus();
      const pos = start + emoji.length;
      textarea.setSelectionRange(pos, pos);
    }, { signal });
    emojiPop.append(btn);
  }
  function closeEmoji() {
    emojiPop.hidden = true;
    emojiBtn.setAttribute('aria-expanded', 'false');
  }
  emojiBtn.addEventListener('click', () => {
    closePop(); closeAttach();
    emojiPop.hidden = !emojiPop.hidden;
    emojiBtn.setAttribute('aria-expanded', String(!emojiPop.hidden));
  }, { signal });

  el.append(quoteBar, pop, emojiPop, attachPop, preview, form, fileInput, cameraInput);

  function placeholderText() {
    if (state.busy) return '生成中…插话一句，下一轮就听';
    return state.placeholder || PLACEHOLDERS[state.theme];
  }

  let cachedLineHeight = 0; // M16：不每 input 读 getComputedStyle，量一次缓存
  function autosize() {
    // 隐藏期间(display:none 的屏) scrollHeight 为 0, 量出的高度会把草稿
    // 上半截裁掉(R1 P1 实测复现)。隐藏时不写死高度, 回到 auto 自然高,
    // 显示后由 ResizeObserver / focus / update 重算。
    if (!textarea.offsetParent && textarea.getClientRects().length === 0) {
      textarea.style.height = '';
      textarea.style.overflowY = 'hidden';
      return;
    }
    // 1–4 行自适应；超过 4 行内部滚动。先归零再测，避免只增不减。
    textarea.style.height = 'auto';
    if (!cachedLineHeight) {
      cachedLineHeight = parseFloat(getComputedStyle(textarea).lineHeight) || 24;
    }
    const line = cachedLineHeight;
    const max = line * 4 + 20; // 上下 padding 合计
    textarea.style.height = `${Math.min(textarea.scrollHeight, max)}px`;
    textarea.style.overflowY = textarea.scrollHeight > max ? 'auto' : 'hidden';
  }

  function render() {
    textarea.placeholder = placeholderText();
    const len = textarea.value.length;
    const hasText = textarea.value.trim().length > 0;
    const steer = state.busy && hasText;
    sendBtn.disabled = intaking || (!hasText && attachments.length === 0);
    // 屏 02/09：无字显加号圈，有字换「发送」玫红钮
    const showSend = hasText || attachments.length > 0 || state.busy;
    sendBtn.hidden = !showSend;
    plusBtn.hidden = showSend;
    sendBtn.classList.toggle('is-busy', state.busy && !hasText);
    sendBtn.classList.toggle('is-steer', steer);
    sendBtn.setAttribute('aria-label',
      steer ? '插话发送，下一轮生效' : state.busy ? '正在生成回复' : '发送');
    sendBtn.setAttribute('aria-busy', state.busy && !hasText ? 'true' : 'false');
    plusBtn.disabled = false; // 生成中也能开面板选图/看功能（屏07）
    // 发图钮永不 disabled 静默死点：busy 可选图预览，intaking 点击明说。
    attachBtn.disabled = false;
    attachBtn.classList.toggle('is-intaking', intaking);
    attachBtn.setAttribute('aria-busy', intaking ? 'true' : 'false');
    el.classList.toggle('is-busy', state.busy);
    el.classList.toggle('is-steer', steer);
    // 字数接近上限才显示计数，避免常驻噪声；上限处变警示色。
    const showCounter = len >= state.maxLength * 0.8;
    counter.hidden = !showCounter;
    if (showCounter) {
      counter.textContent = `${len}/${state.maxLength}`;
      counter.classList.toggle('is-limit', len >= state.maxLength);
    }
    fieldWrap.classList.toggle('has-counter', showCounter);
  }

  function submit(raw) {
    const text = String(raw ?? textarea.value).trim().slice(0, state.maxLength);
    const images = raw === undefined ? attachments : [];
    if ((!text && !images.length) || destroyed) return false;
    // busy 带图不清空不上送：装配层会拒绝，图先留预览里等回完再发
    // （曾先清附件再上送被拒，图直接丢了只剩一句 toast）。
    if (state.busy && images.length) {
      onAttachError?.('正在生成中，图片先留这儿，等她回完这条再发');
      return false;
    }
    if (raw === undefined) {
      textarea.value = '';
      attachments = [];
      renderPreview();
      autosize();
      render();
    }
    // busy 时是插话：装配层据 chatBusy 转 steerOrQueue，composer
    // 不假装已生效，气泡/脚注由 chat-stream 明说排队状态。
    const sentQuote = raw === undefined ? quote : null;
    if (raw === undefined) setQuote(null);
    if (onSend) onSend(text || '看看这张图', images,
      { busy: state.busy, quote: sentQuote });
    return true;
  }

  function openPop() {
    popOpen = true;
    pop.hidden = false;
    // 强制 reflow 后加类，保证入场过渡真实触发。
    void pop.offsetHeight;
    pop.classList.add('is-open');
    plusBtn.setAttribute('aria-expanded', 'true');
    plusBtn.classList.add('is-open');
    // 菜单键盘模式（M9/M16）：打开即聚焦首项，方向键/Home/End 导航。
    pop.querySelector('.composer__grid-item')?.focus();
  }
  function closePop(returnFocus = false) {
    if (!popOpen) return;
    popOpen = false;
    pop.classList.remove('is-open');
    pop.hidden = true;
    plusBtn.setAttribute('aria-expanded', 'false');
    plusBtn.classList.remove('is-open');
    if (returnFocus) plusBtn.focus();
  }

  plusBtn.addEventListener('click', () => {
    closeAttach();
    if (popOpen) closePop();
    else openPop();
  }, { signal });

  document.addEventListener('pointerdown', (e) => {
    if (popOpen && !el.contains(e.target)) closePop();
    if (!attachPop.hidden && !el.contains(e.target)) closeAttach();
    if (!emojiPop.hidden && !el.contains(e.target)) closeEmoji();
  }, { signal, capture: true });

  el.addEventListener('keydown', (e) => {
    if (!attachPop.hidden && e.key === 'Escape') {
      e.stopPropagation(); closeAttach(true); return;
    }
    if (!popOpen) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      closePop(true);
      return;
    }
    if (e.key === 'Tab') { closePop(); return; }
    const items = [...pop.querySelectorAll('.composer__grid-item')];
    const idx = items.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = items[(idx + 1) % items.length];
    else if (e.key === 'ArrowUp') next = items[(idx - 1 + items.length) % items.length];
    else if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    if (next) { e.preventDefault(); next.focus(); }
  }, { signal });

  // 中文输入法守卫：composition 期间的 Enter 是选词确认，绝不能发送。
  textarea.addEventListener('compositionstart', () => { composing = true; }, { signal });
  textarea.addEventListener('compositionend', () => {
    composing = false;
    autosize();
    render();
  }, { signal });

  textarea.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (composing || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    submit();
  }, { signal });

  textarea.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])]
      .filter((f) => String(f.type || '').startsWith('image/'));
    if (files.length) { e.preventDefault(); void intakeFiles(files); }
  }, { signal });

  textarea.addEventListener('input', () => {
    if (textarea.value.length > state.maxLength) {
      textarea.value = textarea.value.slice(0, state.maxLength);
    }
    autosize();
    render();
  }, { signal });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (composing) return;
    submit();
  }, { signal });

  function setValue(text) {
    textarea.value = String(text || '').slice(0, state.maxLength);
    autosize();
    render();
  }

  render();
  autosize();
  // 屏从隐藏切回可见时重算高度(草稿可能在隐藏期间被 setValue 填入)。
  let ro = null;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => { if (el.offsetParent) autosize(); });
    ro.observe(el);
  }

  return {
    update(next = {}) {
      if (destroyed) return;
      if (next.theme !== undefined) {
        state.theme = next.theme === 'nova' ? 'nova' : 'xiaotao';
        cachedLineHeight = 0; // 主题可能改字号，行高缓存失效重测
      }
      if (next.busy !== undefined) {
        state.busy = !!next.busy;
      }
      if (next.placeholder !== undefined) state.placeholder = next.placeholder || '';
      if (next.onSend !== undefined) onSend = next.onSend;
      if (next.onAttachError !== undefined) onAttachError = next.onAttachError;
      if (next.onVoiceCall !== undefined) onVoiceCall = next.onVoiceCall;
      if (next.visionNote !== undefined) { visionNote = next.visionNote || ''; renderPreview(); }
      render();
      autosize();
    },
    focus() { autosize(); textarea.focus(); },
    setQuote,
    setValue,
    clear() { setValue(''); },
    destroy() {
      destroyed = true;
      ro?.disconnect();
      ac.abort();
      el.replaceChildren();
      el.classList.remove('composer', 'is-busy', 'is-steer');
    },
  };
}
