// avatar-stage — 2.5D 活形象引擎（v1.1 线 C）
//
// 契约：
//   mountAvatarStage(el, { src, state='idle', animate=true, size,
//                          statesSrc, alt, videoSrc })
//   videoSrc：可选活形象视频（兔耳 tu-er-live.mp4）；静音 loop
//     playsinline，poster=src 静帧先行，canplay 后淡入盖住静帧；
//     hidden 暂停、可见恢复，animate=false/reduced-motion 不播
//     （只留 poster 静帧），播放失败/加载错回落静帧并打
//     data-video-error 明说，不黑屏不假装在动。
//     -> { update({ src, state, animate, size, statesSrc }), destroy() }
//   state ∈ idle | thinking | speaking | happy | shy | jealous | love
//         | laugh | surprised | sad | angry | troubled | sleepy
//         （后六种=逐句情绪小表情，expression.js 分类驱动）
//   speaking：说话叠加层（声波环+人物律动），与 state 正交——
//     逐句表情显示时她仍在说话，律动不被表情盖掉。
//   （非法值抛 RangeError，明说不猜）；shape ∈ circle | arch
//   （arch=拱门沉浸大图，首页/预览用；circle=小圆图，列表/聊天用）
//   size：数字按 px，字符串原样作 CSS 长度；不传则撑满宿主宽度（正方形）。
//   statesSrc：可选多状态立绘图集 { idle?, happy?, shy?, laugh?, ... }，
//     当前状态有图则优先于 src，换图走双图层交叉淡化；缺图回落 src。
//     图集到位时全量预加载（muse-talk 十图叠放口径），切表情不闪白。
//   alt：形象的无障碍名，默认「助手形象」；传 '' 表示纯装饰（aria-hidden）。
//
// 效果（纯 CSS transform/opacity 合成层动画，见 avatar-stage.css）：
//   呼吸 / 说话律动 / 思考侧头+光点 / 开心金光+爱心微粒 / 分层视差
//   （背景光晕、人物、前景光三层不同周期反向微漂，营造 3D 感）。
//   眨眼是近似：无眼部图层，用眼线高度一条柔影带周期性快速下压 +
//   高光微收，读作「眨了一下」的光影暗示，不是真眼睑；有分层立绘后
//   应换真眼睑图层（残差已在交付报告明说）。
//
// 性能预算：
//   - 循环动画全在 CSS 合成层，JS 不跑逐帧循环；rAF 只在换图交叉淡化
//     的状态切换瞬间用一帧，淡化收尾靠 transitionend + 超时兜底。
//   - animate=false 或 prefers-reduced-motion：全关（.is-static +
//     CSS 媒体查询双保险），停在可读静帧，换图改为瞬时切换。
//   - 页面 hidden 自动暂停全部动画（.is-paused），可见恢复。
//   - 无大 blur / filter 动画；光晕是静态径向渐变只动 opacity/scale。
//   - 舞台 overflow:hidden 且装饰层不出舞台盒，不引入滚动条。
//
// 接线提醒：本文件只建组件；index.html 需另加
//   <link rel="stylesheet" href="components/avatar-stage.css">
// （排在 tokens.css 之后），集成线负责，本线不碰 index.html。

import { AVATAR_STATES } from '../modules/avatar-state.js';
export { AVATAR_STATES };
export const AVATAR_SHAPES = Object.freeze(['circle', 'arch']);

const CROSSFADE_MS = 360; // 略大于 CSS --dur-3(320ms)，transitionend 先到先收

function assertState(state) {
  if (!AVATAR_STATES.includes(state)) {
    throw new RangeError(
      `avatar-stage: state 必须是 ${AVATAR_STATES.join('|')}，收到 ${JSON.stringify(state)}`);
  }
  return state;
}

function sizeValue(size) {
  if (size == null || size === '') return null;
  return typeof size === 'number' ? `${size}px` : String(size);
}

export function mountAvatarStage(el, props = {}) {
  if (!el || typeof el.append !== 'function') {
    throw new TypeError('avatar-stage: mountAvatarStage 需要一个宿主元素');
  }
  const doc = el.ownerDocument || document;
  let p = {
    src: '',
    state: 'idle',
    animate: true,
    size: null,
    statesSrc: null,
    alt: undefined,
    videoSrc: '',
    shape: 'circle',
    speaking: false, // 说话叠加层（与 state 正交）
    face: null, // 腮红锚点 {top,left,right,intensity} 百分比数，缺省居中
    ...props,
  };
  assertState(p.state);
  if (!AVATAR_SHAPES.includes(p.shape)) {
    throw new RangeError(
      `avatar-stage: shape 必须是 ${AVATAR_SHAPES.join('|')}，收到 ${JSON.stringify(p.shape)}`);
  }

  // ---- DOM 骨架（createElement 拼装，src 走属性赋值不进 innerHTML） ----
  const mk = (tag, cls) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    return n;
  };
  const root = mk('div', 'avatar-stage');
  const halo = mk('span', 'avatar-stage__halo');
  const waves = mk('span', 'avatar-stage__waves');
  waves.append(mk('i'), mk('i'));
  const ring = mk('span', 'avatar-stage__ring');
  const figure = mk('span', 'avatar-stage__figure');
  const breathe = mk('span', 'avatar-stage__breathe');
  const imgFront = mk('img', 'avatar-stage__img is-front');
  const imgBack = mk('img', 'avatar-stage__img is-hidden');
  for (const img of [imgFront, imgBack]) {
    img.alt = '';
    img.draggable = false;
    img.setAttribute('aria-hidden', 'true');
  }
  const video = mk('video', 'avatar-stage__video is-hidden');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.setAttribute('aria-hidden', 'true');
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  const blink = mk('span', 'avatar-stage__blink');
  const blush = mk('span', 'avatar-stage__blush');
  blush.append(mk('i'), mk('i'));
  const sheen = mk('span', 'avatar-stage__sheen');
  breathe.append(imgFront, imgBack, video, blink, blush, sheen);
  figure.append(breathe);
  const vignette = mk('span', 'avatar-stage__vignette');
  const fade = mk('span', 'avatar-stage__fade');
  ring.append(figure, vignette, fade);
  const dots = mk('span', 'avatar-stage__dots');
  dots.append(mk('i'), mk('i'), mk('i'));
  const sparkles = mk('span', 'avatar-stage__sparkles');
  for (let i = 0; i < 6; i++) sparkles.append(mk('i', i % 2 ? 'is-heart' : 'is-dot'));
  for (const layer of [halo, waves, ring, dots, sparkles]) {
    layer.setAttribute('aria-hidden', 'true');
  }
  root.append(halo, waves, ring, dots, sparkles);
  el.append(root);

  // ---- 运行态 ----
  let destroyed = false;
  let shownSrc = null;      // 当前正面图层实际显示的 src（'' = 无图占位）
  let fadeTimer = null;
  let fadeRaf = null;
  let pendingSrc = null;    // 交叉淡化进行中的目标 src

  const reducedQuery = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  const motionOff = () => p.animate === false || !!reducedQuery?.matches;

  function applyChrome() {
    root.className = `avatar-stage avatar-stage--${p.state} avatar-stage--shape-${p.shape}`
      + (p.speaking || p.state === 'speaking' ? ' is-speaking' : '')
      + (motionOff() ? ' is-static' : '')
      + (doc.hidden ? ' is-paused' : '');
    root.dataset.state = p.state;
    root.dataset.speaking = (p.speaking || p.state === 'speaking') ? 'true' : 'false';
    root.dataset.shape = p.shape;
    root.dataset.motion = motionOff() ? 'static' : 'animated';
    if (p.face) {
      if (p.face.top != null) root.style.setProperty('--blush-top', `${p.face.top}%`);
      if (p.face.left != null) root.style.setProperty('--blush-left', `${p.face.left}%`);
      if (p.face.right != null) root.style.setProperty('--blush-right', `${p.face.right}%`);
      if (p.face.intensity != null) root.style.setProperty('--blush-k', String(p.face.intensity));
    }
    const size = sizeValue(p.size);
    if (size) root.style.setProperty('--avatar-size', size);
    else root.style.removeProperty('--avatar-size');
    if (p.alt === '') {
      root.setAttribute('aria-hidden', 'true');
      root.removeAttribute('role');
      root.removeAttribute('aria-label');
    } else {
      root.removeAttribute('aria-hidden');
      root.setAttribute('role', 'img');
      root.setAttribute('aria-label', p.alt || '助手形象');
    }
  }

  const effectiveSrc = () =>
    (p.statesSrc && p.statesSrc[p.state]) || p.src || '';

  function setFront(src) {
    shownSrc = src;
    pendingSrc = null;
    imgFront.classList.remove('is-broken');
    if (src) imgFront.src = src;
    else imgFront.removeAttribute('src');
    imgFront.classList.toggle('is-empty', !src);
    imgBack.classList.remove('is-crossfading');
    imgBack.removeAttribute('src');
    root.classList.remove('is-crossfading');
    root.removeAttribute('data-img-error');
  }

  function cancelFade() {
    if (fadeTimer != null) { clearTimeout(fadeTimer); fadeTimer = null; }
    if (fadeRaf != null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(fadeRaf);
    }
    fadeRaf = null;
  }

  function finishFade() {
    if (destroyed || pendingSrc == null) return;
    cancelFade();
    setFront(pendingSrc);
  }

  // 换图：静帧/无旧图/无新图时瞬时切换；否则等新图 load 后交叉淡化，
  // 加载失败保留旧图并打 data-img-error 明说，不闪白、不假装换好。
  function showSrc(next) {
    if (next === shownSrc && pendingSrc == null) return;
    if (next === pendingSrc) return;
    cancelFade();
    pendingSrc = null;
    imgBack.classList.remove('is-crossfading');
    root.classList.remove('is-crossfading');
    if (motionOff() || !shownSrc || !next) { setFront(next); return; }
    pendingSrc = next;
    imgBack.classList.remove('is-broken');
    imgBack.src = next;
    const begin = () => {
      if (destroyed || pendingSrc !== next) return;
      // 一帧 rAF 让浏览器先认下 back 的 opacity:0 起点再过渡
      fadeRaf = requestAnimationFrame(() => {
        fadeRaf = null;
        if (destroyed || pendingSrc !== next) return;
        imgBack.classList.add('is-crossfading');
        root.classList.add('is-crossfading');
        fadeTimer = setTimeout(finishFade, CROSSFADE_MS);
      });
    };
    if (imgBack.complete && imgBack.naturalWidth > 0) begin();
    else {
      imgBack.addEventListener('load', begin, { once: true });
      imgBack.addEventListener('error', onBackError, { once: true });
    }
  }

  function onBackError() {
    if (destroyed || pendingSrc == null) return;
    cancelFade();
    pendingSrc = null;
    imgBack.removeAttribute('src');
    imgBack.classList.remove('is-crossfading');
    root.classList.remove('is-crossfading');
    root.dataset.imgError = 'true'; // 旧图继续显示，失败显式可见
  }

  function onFrontError() {
    // 首图就坏：藏掉破图图标，露出 token 渐变占位，同样打标记
    imgFront.classList.add('is-broken');
    root.dataset.imgError = 'true';
  }
  imgFront.addEventListener('error', onFrontError);
  imgBack.addEventListener('transitionend', finishFade);

  // ---- 活形象视频（videoSrc）----
  let videoReady = false;
  let videoSrcShown = '';
  function syncVideo() {
    const want = !destroyed && !!p.videoSrc && !motionOff();
    if (!want) {
      try { video.pause(); } catch { /* dom-shim 无 pause 也不炸 */ }
      video.classList.add('is-hidden');
      root.classList.remove('is-live');
      if (!p.videoSrc && videoSrcShown) {
        videoSrcShown = '';
        video.removeAttribute('src');
        videoReady = false;
        try { video.load?.(); } catch { /* 忽略 */ }
      }
      return;
    }
    if (videoSrcShown !== p.videoSrc) {
      videoSrcShown = p.videoSrc;
      videoReady = false;
      video.classList.add('is-hidden');
      root.classList.remove('is-live');
      root.removeAttribute('data-video-error');
      if (p.src) video.poster = p.src;
      video.src = p.videoSrc;
    }
    if (doc.hidden) { try { video.pause(); } catch { /* 忽略 */ } return; }
    if (videoReady) {
      video.classList.remove('is-hidden');
      root.classList.add('is-live');
    }
    const pr = typeof video.play === 'function' ? video.play() : null;
    if (pr && typeof pr.catch === 'function') {
      pr.catch(() => {
        // 自动播放被拒/解码失败：回落静帧明说，不黑屏
        video.classList.add('is-hidden');
        root.classList.remove('is-live');
        root.dataset.videoError = 'true';
      });
    }
  }
  function onVideoReady() {
    if (destroyed) return;
    videoReady = true;
    syncVideo();
  }
  function onVideoError() {
    if (destroyed) return;
    videoReady = false;
    video.classList.add('is-hidden');
    root.classList.remove('is-live');
    root.dataset.videoError = 'true'; // 静帧继续显示，失败显式可见
  }
  video.addEventListener('canplay', onVideoReady);
  video.addEventListener('error', onVideoError);

  function onVisibility() {
    if (destroyed) return;
    root.classList.toggle('is-paused', !!doc.hidden);
    syncVideo(); // hidden 暂停视频，可见恢复
  }
  doc.addEventListener('visibilitychange', onVisibility);

  function onReducedChange() {
    if (destroyed) return;
    applyChrome();
    if (motionOff()) finishFade(); // 切到静帧时淡化立刻落定
    syncVideo();
  }
  reducedQuery?.addEventListener?.('change', onReducedChange);

  // 表情图集预加载：statesSrc 变化时把每张表情图先拉进缓存，
  // 逐句切脸走交叉淡化不闪白（无 Image 环境静默跳过不假装）。
  let preloadedKey = '';
  function preloadStates() {
    const srcs = p.statesSrc
      ? [...new Set(Object.values(p.statesSrc).filter(v => typeof v === 'string' && v))]
      : [];
    const key = srcs.join('\n');
    if (key === preloadedKey) return;
    preloadedKey = key;
    root.dataset.preloaded = String(srcs.length);
    if (typeof Image === 'undefined') return;
    for (const src of srcs) { const im = new Image(); im.src = src; }
  }

  applyChrome();
  setFront(effectiveSrc());
  preloadStates();
  syncVideo();

  return {
    update(patch = {}) {
      if (destroyed) return;
      const next = { ...p, ...patch };
      assertState(next.state);
      if (!AVATAR_SHAPES.includes(next.shape)) {
        throw new RangeError(
          `avatar-stage: shape 必须是 ${AVATAR_SHAPES.join('|')}，收到 ${JSON.stringify(next.shape)}`);
      }
      p = next;
      applyChrome();
      if (motionOff()) finishFade();
      showSrc(effectiveSrc());
      preloadStates();
      syncVideo();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelFade();
      pendingSrc = null;
      doc.removeEventListener('visibilitychange', onVisibility);
      reducedQuery?.removeEventListener?.('change', onReducedChange);
      try { video.pause(); } catch { /* 忽略 */ }
      video.removeEventListener('canplay', onVideoReady);
      video.removeEventListener('error', onVideoError);
      videoSrcShown = '';
      video.removeAttribute('src');
      try { video.load?.(); } catch { /* 忽略 */ }
      imgFront.removeEventListener('error', onFrontError);
      imgBack.removeEventListener('transitionend', finishFade);
      root.remove();
    },
  };
}
