// avatar25d 组件 — 2.5D 活形象渲染层（只替换人物渲染，不碰热区/台词/换装）
// 五层同图羽化蒙版分层（背景/身体/裙摆/头发/脸）+ 深度系数视差错位，
// CSS transform 做呼吸/歪头/凑近/害羞躲闪/点按形变回弹；
// 多视角与真表情资产在时交叉淡化 360ms 换图，缺失时单图 2.5D 回落并明说。
import { el } from './primitives.js';
import {
  AVATAR25D_LAYERS, AVATAR25D_VIEWS, AVATAR25D_EXPRESSIONS,
  AVATAR25D_CROSSFADE_MS, avatar25dViewPath, avatar25dExprPath,
  hasAvatar25dAssets, nearestView, dragToAzimuth, layerOffsets,
  gazePose, shyDodge, blushLevel, squashAt, breathAt, createFpsCounter,
} from '../modules/avatar25d.js';

export function mountAvatar25d(host, opts = {}) {
  if (!host) throw new Error('mountAvatar25d: 挂载点不存在');
  const reduced = !!opts.reducedMotion;
  let personaId = opts.personaId || 'tangtang';
  let destroyed = false;
  let visible = true;
  let baseSrc = '';
  let multiView = false; // 仅糖糖默认装扮时多视角/表情资产才对得上姿势
  let viewSrcs = null; // 换装造型八视角缓存 {viewId:dataUrl}，生成一次按造型缓存
  const viewPath = (view) => viewSrcs?.[view.id] || avatar25dViewPath(personaId, view.id);
  let azimuth = 0;
  let orbitStartAzimuth = 0;
  let currentViewId = 'front';
  let expr = 'calm';
  let exprTimer = null; let exprToken = 0;
  let azimuthTimer = null;
  const viewAssets = new Set();
  const exprAssets = new Set();
  let probing = false;
  let probedOnce = false; // 缺资产只探一次，避免每次 paintHead 刷 12 个 404

  const root = el('div', 'touch__a25');
  if (reduced) root.classList.add('is-reduced');
  root.setAttribute('aria-hidden', 'true');
  const inner = el('div', 'touch__a25-inner');
  const layerImgs = {};
  for (const { id } of AVATAR25D_LAYERS) {
    const im = el('img', `touch__a25-layer touch__a25-layer--${id}`);
    im.alt = ''; im.draggable = false;
    layerImgs[id] = im;
    inner.append(im);
  }
  const viewImg = el('img', 'touch__a25-view');
  viewImg.alt = ''; viewImg.draggable = false;
  const viewImgB = el('img', 'touch__a25-view');
  viewImgB.alt = ''; viewImgB.draggable = false;
  const exprImg = el('img', 'touch__a25-expr');
  exprImg.alt = ''; exprImg.draggable = false;
  const blush = el('div', 'touch__a25-blush');
  inner.append(viewImg, viewImgB, exprImg, blush);
  const tag = el('span', 'touch__a25-tag', '单图2.5D');
  const azimuthTag = el('span', 'touch__a25-azimuth');
  azimuthTag.hidden = true;
  root.append(inner, tag, azimuthTag);
  host.append(root);

  // ---- 姿态状态（rAF 里 lerp 平滑，transform-only 合成层动画）----
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const lag = { hair: 0, skirt: 0 }; // 头发/裙摆滞后摆动（弹簧感模拟，非真物理）
  let dodgeX = 0; let dodgeTarget = 0;
  let pokeAt = -10; let pokeIntensity = 1;
  let idleMove = null; let idleUntil = 0;
  let simTiltY = 0; // 无视角资产时环绕的模拟转角（界面明说模拟）
  const fpsCounter = createFpsCounter(500);
  let rafId = null;
  const nowS = () => (globalThis.performance?.now?.() ?? Date.now()) / 1000;

  function paintTag() {
    if (!multiView) {
      tag.textContent = hasAvatar25dAssets(personaId)
        ? '单图2.5D · 当前装扮无多视角'
        : '单图2.5D · 无多视角资产';
      return;
    }
    if (probing) { tag.textContent = '2.5D 活形象 · 视角资产确认中'; return; }
    if (viewAssets.size === 0) { tag.textContent = '单图2.5D · 多视角资产未到'; return; }
    tag.textContent = `2.5D 活形象 · ${viewAssets.size}/8 视角`
      + (exprAssets.size ? ` · 真表情${exprAssets.size}/4` : ' · 表情模拟');
  }

  function probeAssets() {
    if (!multiView || typeof Image === 'undefined') { paintTag(); return; }
    probing = true; probedOnce = true; paintTag();
    let pending = AVATAR25D_VIEWS.length + AVATAR25D_EXPRESSIONS.length;
    const done = () => { pending -= 1; if (pending <= 0) { probing = false; paintTag(); } };
    const probe = (path, set, id) => {
      const im = new Image();
      im.onload = () => { if (!destroyed) { set.add(id); paintTag(); } done(); };
      im.onerror = () => done(); // 缺失即回落，不报错不冒充
      im.src = path;
    };
    for (const v of AVATAR25D_VIEWS) probe(avatar25dViewPath(personaId, v.id), viewAssets, v.id);
    for (const e of AVATAR25D_EXPRESSIONS) probe(avatar25dExprPath(personaId, e), exprAssets, e);
  }

  function setLayerSrc(src) {
    for (const im of Object.values(layerImgs)) im.src = src;
  }

  function applyPose(t) {
    const pose = gazePose(pointer.x, pointer.y);
    const squash = reduced ? 0 : squashAt(t - pokeAt, pokeIntensity);
    const idleTilt = idleMove === 'tilt-l' ? -2.2 : idleMove === 'tilt-r' ? 2.2 : 0;
    const idleScale = idleMove === 'lean' ? 1.045 : idleMove === 'hop' ? 1.02 : 1;
    const idleY = idleMove === 'hop' ? -14 : idleMove === 'lean' ? 8 : 0;
    const exprTilt = expr === 'shy' ? -2.4 : expr === 'love' ? 1.6 : 0;
    const scale = pose.leanScale * (reduced ? 1 : breathAt(t)) * idleScale;
    inner.style.transform =
      `translate3d(${dodgeX.toFixed(1)}px,${idleY}px,0) rotate(${(pose.tiltDeg + idleTilt + exprTilt).toFixed(2)}deg)`
      + ` rotateY(${simTiltY.toFixed(1)}deg)`
      + ` scale(${(scale * (1 + squash * 0.03)).toFixed(4)},${(scale * (1 - squash * 0.045)).toFixed(4)})`;
    for (const o of layerOffsets(pointer.x, pointer.y)) {
      const extra = o.id === 'hair' ? lag.hair : o.id === 'skirt' ? lag.skirt : 0;
      const s = o.id === 'bg' ? ' scale(1.14)' : '';
      layerImgs[o.id].style.transform =
        `translate3d(${(o.x + extra).toFixed(1)}px,${o.y.toFixed(1)}px,0)${s}`;
    }
  }

  function frame(tsMs) {
    rafId = null;
    if (destroyed || reduced || !visible) return;
    if (globalThis.document?.visibilityState === 'hidden') { schedule(); return; }
    const t = tsMs / 1000;
    pointer.x += (pointer.tx - pointer.x) * 0.08;
    pointer.y += (pointer.ty - pointer.y) * 0.08;
    lag.hair += (pointer.x * -7 - lag.hair) * 0.045; // 滞后于身体，反向飘
    lag.skirt += (pointer.x * -5 - lag.skirt) * 0.035;
    dodgeX += (dodgeTarget - dodgeX) * 0.16;
    if (idleMove && t > idleUntil) idleMove = null;
    applyPose(t);
    const fps = fpsCounter.tick(tsMs);
    if (fps !== null) opts.onFps?.(fps, fpsCounter.worstFps);
    schedule();
  }
  function schedule() {
    if (rafId === null && !destroyed && !reduced && visible
      && typeof globalThis.requestAnimationFrame === 'function') {
      rafId = globalThis.requestAnimationFrame(frame);
    }
  }
  function stopLoop() {
    if (rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
    rafId = null;
  }

  function showAzimuth(view, simulated) {
    azimuthTag.textContent = `方位 ${Math.round(azimuth)}° · ${view.label}`
      + (simulated ? '（资产未到，单图模拟）' : '');
    azimuthTag.hidden = false;
    clearTimeout(azimuthTimer);
    azimuthTimer = setTimeout(() => { azimuthTag.hidden = true; }, 1600);
  }

  // 连续角度插值：相邻两视角按角度分数交叉淡化，无定时器堆叠、无长时间双影。
  function renderViews() {
    if (!multiView || viewAssets.size === 0) return;
    const sorted = [...AVATAR25D_VIEWS].sort((a, b) => a.azimuth - b.azimuth);
    const az = ((azimuth % 360) + 360) % 360;
    let a = sorted[sorted.length - 1]; let b = sorted[0];
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i]; const nxt = sorted[(i + 1) % sorted.length];
      const span = ((nxt.azimuth - cur.azimuth) + 360) % 360 || 360;
      const off = ((az - cur.azimuth) + 360) % 360;
      if (off <= span) { a = cur; b = nxt; var frac = span ? off / span : 0; break; }
    }
    const smooth = frac * frac * (3 - 2 * frac); // smoothstep 曲线
    currentViewId = (frac < 0.5 ? a : b).id;
    const setImg = (im, view, op) => {
      if (!viewAssets.has(view.id)) { im.style.opacity = '0'; return; }
      const path = viewPath(view);
      if (im.src !== path && !im.src.endsWith(path)) im.src = path;
      im.style.transition = 'none';
      im.style.opacity = String(op);
    };
    setImg(viewImg, a, 1);
    setImg(viewImgB, b, a.id === b.id ? 0 : smooth);
    exprImg.style.opacity = '0';
  }
  function switchView(view) {
    if (multiView && viewAssets.has(view.id)) { simTiltY = 0; renderViews(); return; }
    currentViewId = view.id;
    const rel = ((view.azimuth + 180) % 360) - 180;
    simTiltY = reduced ? 0 : Math.max(-11, Math.min(11, rel * 0.09));
    if (reduced) applyPose(nowS());
  }

  const api = {
    root,
    setPersona(id) {
      if (id === personaId) return;
      personaId = id;
      viewAssets.clear(); exprAssets.clear(); probedOnce = false;
      azimuth = 0; currentViewId = 'front'; simTiltY = 0;
    },
    /** 换底图：multiView=true 表示糖糖默认装扮，多视角/表情资产对得上。 */
    setBase(src, { multiView: mv = false, viewSrcs: vs = null } = {}) {
      baseSrc = src || '';
      viewSrcs = vs && Object.keys(vs).length >= 8 ? vs : null;
      multiView = viewSrcs ? true : (!!mv && hasAvatar25dAssets(personaId));
      if (viewSrcs) { viewAssets.clear(); for (const id of Object.keys(viewSrcs)) viewAssets.add(id); }
      azimuth = 0; currentViewId = 'front'; simTiltY = 0;
      viewImg.style.opacity = '0'; viewImgB.style.opacity = '0';
      exprImg.style.opacity = '0';
      expr = 'calm'; blush.style.opacity = '0';
      // 多视角时底图必须用视角资产本身，禁止 hero 卧室图与 A-pose 视角/表情图
      // 不同构图叠加（旧图未撤冲突=双影黑影，用户亲动作复现确诊）。
      setLayerSrc(multiView ? viewPath(AVATAR25D_VIEWS[0]) : baseSrc);
      if (multiView && !viewSrcs && !probedOnce) probeAssets(); else paintTag();
      if (multiView) renderViews();
      else paintTag();
      if (reduced) applyPose(nowS());
    },
    setPointer(nx, ny) {
      pointer.tx = Math.max(-1, Math.min(1, nx || 0));
      pointer.ty = Math.max(-1, Math.min(1, ny || 0));
    },
    clearPointer() { pointer.tx = 0; pointer.ty = 0; },
    idle(move) {
      if (reduced) return;
      idleMove = move; idleUntil = nowS() + 1.4;
    },
    /** 点按即时反馈：形变回弹+脸红+害羞躲闪，同帧触发（<100ms）。 */
    poke({ xPct = 50, intensity = 1, expression = 'smile', combo = 1, zoneTier = 0 } = {}) {
      pokeAt = nowS(); pokeIntensity = intensity;
      dodgeTarget = shyDodge(zoneTier, combo, xPct);
      setTimeout(() => { dodgeTarget = 0; }, 650);
      api.setExpression(expression, combo);
      if (reduced) applyPose(nowS());
    },
    setExpression(next, combo = 1) {
      expr = AVATAR25D_EXPRESSIONS.includes(next) ? next : 'calm';
      const backFacing = [135, 180, 225].includes(nearestView(azimuth).azimuth);
      blush.style.opacity = backFacing ? '0' : String(blushLevel(expr, combo));
      const realFace = multiView && currentViewId === 'front' && exprAssets.has(expr) && expr !== 'calm';
      if (realFace) {
        exprToken += 1; exprImg.src = avatar25dExprPath(personaId, expr);
        exprImg.style.opacity = '1'; // 360ms 交叉淡化真换脸
      } else {
        exprImg.style.opacity = '0'; // 旧表情层淡出即撤，禁止与新图长时间共存
        const tk = ++exprToken;
        setTimeout(() => { if (!destroyed && tk === exprToken) exprImg.removeAttribute('src'); }, 180);
      }
      clearTimeout(exprTimer);
      if (expr !== 'calm') {
        exprTimer = setTimeout(() => { if (!destroyed) api.setExpression('calm'); }, 2600);
      }
    },
    /** 环绕拖动进行中：dx 为自按下起的水平位移，实时报方位角。 */
    orbitDrag(dxPx) {
      azimuth = dragToAzimuth(orbitStartAzimuth, dxPx);
      const view = nearestView(azimuth);
      switchView(view); renderViews();
      showAzimuth(view, !(multiView && viewAssets.has(view.id)));
      return { azimuth, view };
    },
    orbitBegin() { orbitStartAzimuth = azimuth; },
    orbitEnd(velocityDegPerSec = 0) {
      // 惯性：松手带速度滑行衰减，再吸附最近视角；无速度直接吸附。
      let vel = Math.max(-240, Math.min(240, velocityDegPerSec || 0));
      if (reduced || Math.abs(vel) < 25) {
        const view = nearestView(azimuth);
        azimuth = view.azimuth; switchView(view); renderViews();
        showAzimuth(view, !(multiView && viewAssets.has(view.id)));
        return { azimuth, view };
      }
      let last = performance.now();
      const glide = (now) => {
        if (destroyed) return;
        const dt = Math.min(0.05, (now - last) / 1000); last = now;
        azimuth += vel * dt; vel *= Math.pow(0.12, dt); // 约 1 秒衰减到静止
        renderViews();
        if (Math.abs(vel) > 18) { requestAnimationFrame(glide); return; }
        const view = nearestView(azimuth);
        azimuth = view.azimuth; switchView(view); renderViews();
        showAzimuth(view, !(multiView && viewAssets.has(view.id)));
      };
      requestAnimationFrame(glide);
      const view = nearestView(azimuth);
      return { azimuth, view };
    },
    resetView() {
      azimuth = 0; orbitStartAzimuth = 0; simTiltY = 0;
      if (currentViewId !== 'front') {
        currentViewId = 'front';
        if (baseSrc) setLayerSrc(baseSrc);
        viewImg.style.opacity = '0';
      }
    },
    setVisible(on) {
      visible = !!on;
      root.hidden = !visible;
      if (visible) schedule(); else stopLoop();
    },
    stats() {
      return {
        fps: fpsCounter.fps, worstFps: fpsCounter.worstFps,
        azimuth, view: currentViewId, expression: expr, reducedMotion: reduced,
        mode: multiView && viewAssets.size ? 'multi-view' : 'single-image-2.5d', multiView,
        assets: { views: viewAssets.size, expressions: exprAssets.size },
      };
    },
    destroy() {
      destroyed = true;
      stopLoop();
      clearTimeout(exprTimer); clearTimeout(azimuthTimer);
      if (globalThis.__saAvatar25dFps === api.stats) delete globalThis.__saAvatar25dFps;
      root.remove();
    },
  };
  // 真机帧率实测钩子：控制台/自动化读 __saAvatar25dFps() 拿 fps+最差帧
  globalThis.__saAvatar25dFps = api.stats;
  applyPose(nowS());
  schedule();
  return api;
}
