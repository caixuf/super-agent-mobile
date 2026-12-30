// touch-interact 组件 — 全屏形象互动页（糖糖先行，其它形象同引擎扩展）
// 入口：点头像/首页大图 → #/touch。完整全身图，选动作→点部位→
// 本地即时反应（涟漪/爱心/微动作/心动值）+ 台词层走 line-gen
// （用户 BYOK 模型，模板仅离线兜底并明说来源）；定稿台词落聊天记录。
import { el } from './primitives.js';
import {
  TOUCH_ACTIONS, zonesFor, zonesForAzimuth, zonesCalibrated, touchTier,
  createTouchState, evaluateTouch, stopTouch, resumeTouch, decayHeart, touchFacts,
  coverRect, pointToImagePct, AVATAR25D_ASSET_SIZE,
  personBoxFromPixels, zoneTransformFromBox, applyZoneTransform, invertZonePoint,
} from '../modules/touch-interact.js';
import { readTtsMode } from '../modules/greeting.js';
import {
  outfitsForTier, scenesForTier, propsForTier, propById,
  wardrobeImage, saveWardrobeImage, currentOutfit, setCurrentOutfit,
  wardrobeViewSet, wardrobeCacheStats, clearWardrobeCache, VIEW_IDS,
} from '../modules/wardrobe.js';
import { persona3d, VIEW_PRESETS, PROPS_3D } from '../modules/avatar3d-zones.js';
import { mountAvatar25d } from './avatar25d.js';
import { classifyTouchGesture, expressionForTouch } from '../modules/avatar25d.js';

export function mountTouchInteract(root, props) {
  if (!root) throw new Error('mountTouchInteract: 挂载点不存在');
  let p = props || {};
  let destroyed = false;
  let state = createTouchState();
  let action = '摸';
  let lineToken = 0;
  let mode3d = false;
  let persistTimer = null;
  let pendingPersist = null;

  root.classList.add('touch');
  const wrap = el('section', 'touch__wrap');
  const head = el('div', 'touch__head');
  const backBtn = el('button', 'touch__btn touch__back', '‹');
  backBtn.setAttribute('aria-label', '返回');
  backBtn.type = 'button';
  const title = el('div', 'touch__title');
  const zoneBtn = el('button', 'touch__btn touch__zones-btn', '部位');
  zoneBtn.type = 'button';
  const modeBtn = el('button', 'touch__btn touch__mode-btn', '3D');
  modeBtn.type = 'button';
  modeBtn.setAttribute('aria-label', '切换 3D / 2D 形象');
  head.append(backBtn, title, modeBtn, zoneBtn);

  const stage = el('div', 'touch__stage');
  stage.setAttribute('role', 'application');
  const stage3d = el('div', 'touch__stage3d');
  stage3d.hidden = true;
  const img = el('img', 'touch__img');
  img.alt = '';
  img.draggable = false;
  img.hidden = true; // 2.5D 引擎接管人物渲染，img 只作尺寸探针/回落
  const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const fpsDebug = () => { try { return localStorage.getItem('sa_touch_fps') === '1'; } catch { return false; } };
  const bubble = el('div', 'touch__bubble');
  bubble.setAttribute('aria-live', 'polite');
  const sourceTag = el('span', 'touch__source');
  const meter = el('div', 'touch__meter');
  const meterNum = el('b', '', '0');
  meter.append(el('span', '', '♥'), meterNum);
  // 精致手指针：替代动作按钮成为主交互光标——跟随手指/鼠标，
  // 按下压下去、松开弹回，角标报当前动作；动作靠底部手势盘滑动切换。
  // 男人的手素材（设计稿 v4 用户点头）：手背朝镜头抚摸姿态，
  // 食指尖为触点（素材内 x=36.2% y=4.9%），宽 40px 小而精致。
  function handImg(cls) {
    const im = el('img', cls);
    im.src = 'assets/hand-male-cursor.webp';
    im.alt = '';
    im.draggable = false;
    return im;
  }
  const handPointer = el('div', 'touch__hand');
  handPointer.append(handImg('touch__hand-img'), handImg('touch__hand-img touch__hand-mirror'));
  const handBadge = el('span', 'touch__hand-badge', action);
  handPointer.append(handBadge);
  const fpsTag = el('span', 'touch__fps');
  fpsTag.hidden = true;
  const viewBar = el('div', 'touch__views');
  viewBar.hidden = true;
  stage.append(stage3d, img);
  // 2.5D 活形象引擎：五层视差+形变+环绕+表情，只换人物渲染层
  const engine25d = mountAvatar25d(stage, {
    personaId: props?.assistant?.presetId || 'tangtang',
    reducedMotion: reducedMotion(),
    onFps: (fps, worst) => { if (!mode3d) fpsTag.textContent = `${fps} fps · 2.5D（最差 ${worst}）`; },
  });
  const affectionTag = el('span', 'touch__affection');
  affectionTag.hidden = true;
  // 道具贴图叠加层：透明底道具 SVG + 男手持握，跟随触点，命中震动动画
  const propOverlay = el('div', 'touch__prop-overlay');
  propOverlay.setAttribute('aria-hidden', 'true');
  propOverlay.innerHTML = '<img class="touch__prop-img" src="assets/prop-massager.webp" alt="">';
  let propHideTimer = null;
  function paintPropOverlay(clientX, clientY, show = false) {
    // 默认不常驻：仅动作命中时出现 1.8s，随后淡出
    if (!currentProp()?.overlay) { propOverlay.classList.remove('is-on'); return; }
    if (show) {
      propOverlay.classList.add('is-on');
      clearTimeout(propHideTimer);
      propHideTimer = setTimeout(() => propOverlay.classList.remove('is-on'), 1800);
    }
    const r = stage.getBoundingClientRect();
    const px = clientX == null ? r.width * 0.68 : clientX - r.left;
    const py = clientY == null ? r.height * 0.55 : clientY - r.top;
    propOverlay.style.transform = `translate(${px - 40}px, ${py - 14}px)`;
  }
  stage.append(bubble, sourceTag, meter, affectionTag, fpsTag, viewBar, handPointer, propOverlay);

  const tabBar = el('div', 'touch__bar touch__tabs');
  let wardrobeTab = 'outfit';
  for (const [key, label] of [['outfit', '换装'], ['scene', '场景'], ['prop', '道具']]) {
    const t = el('button', 'touch__chip touch__tab', label);
    t.type = 'button'; t.dataset.tab = key;
    t.addEventListener('click', () => { wardrobeTab = key; paintOutfits(); });
    tabBar.append(t);
  }
  const outfitBar = el('div', 'touch__bar touch__outfits');
  outfitBar.setAttribute('aria-label', '换装');
  // 手势盘替代一排动作按钮：一只手 + 当前动作，左右滑/点按切换，
  // 键盘左右键同效；不可用动作（抠未开档）自动跳过。
  const bar = el('div', 'touch__hand-dial');
  bar.setAttribute('role', 'slider');
  bar.setAttribute('tabindex', '0');
  bar.setAttribute('aria-label', '互动动作，左右滑动切换');
  const dialHand = el('span', 'touch__dial-hand');
  dialHand.append(handImg('touch__dial-img'));
  const dialAction = el('b', 'touch__dial-action', action);
  const dialDots = el('span', 'touch__dial-dots');
  const dialHint = el('span', 'touch__dial-hint', '‹ 滑手换动作 ›');
  bar.append(dialHand, dialAction, dialDots, dialHint);
  function cycleAction(dir) {
    let i = TOUCH_ACTIONS.indexOf(action);
    for (let n = 0; n < TOUCH_ACTIONS.length; n++) {
      i = (i + dir + TOUCH_ACTIONS.length) % TOUCH_ACTIONS.length;
      if (!(TOUCH_ACTIONS[i] === '抠' && tier() < 2)) break;
    }
    action = TOUCH_ACTIONS[i];
    paintChips();
  }
  let dialX = null;
  bar.addEventListener('pointerdown', (e) => { dialX = e.clientX; bar.setPointerCapture?.(e.pointerId); });
  bar.addEventListener('pointermove', (e) => {
    if (dialX === null) return;
    const dx = e.clientX - dialX;
    if (Math.abs(dx) >= 28) { cycleAction(dx > 0 ? 1 : -1); dialX = e.clientX; }
  });
  bar.addEventListener('pointerup', (e) => {
    if (dialX !== null && Math.abs(e.clientX - dialX) < 8) cycleAction(1);
    dialX = null;
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); cycleAction(e.key === 'ArrowRight' ? 1 : -1);
    }
  });
  const dock = el('div', 'touch__dock');
  const wardrobe = el('div', 'touch__wardrobe');
  wardrobe.hidden = true; // 默认收起：人物全屏，换装/场景/道具点开才占屏
  wardrobe.append(tabBar, outfitBar);
  const foot = el('div', 'touch__foot');
  const stopBtn = el('button', 'touch__stop', '停');
  stopBtn.type = 'button';
  const wardrobeBtn = el('button', 'touch__tool', '换装');
  wardrobeBtn.type = 'button';
  wardrobeBtn.setAttribute('aria-expanded', 'false');
  const collapseBtn = el('button', 'touch__tool', '收起');
  collapseBtn.type = 'button';
  const hint = el('span', 'touch__hint', '点她身上');
  foot.append(stopBtn, wardrobeBtn, collapseBtn, hint);
  dock.append(wardrobe, bar, foot);
  const expandBtn = el('button', 'touch__expand', '控件');
  expandBtn.type = 'button';
  expandBtn.hidden = true;
  expandBtn.setAttribute('aria-label', '展开互动控件');
  wrap.append(stage, head, dock, expandBtn);
  root.replaceChildren(wrap);

  const personaId = () => p.assistant?.presetId || 'tangtang';
  const tier = () => touchTier({
    intimacy: p.intimacy, tietieActive: !!p.tietieActive,
    custom: p.assistant?.kind === 'custom-persona',
  });

  // ---- 3D 模式：预建模绑骨资产 + 骨骼胶囊命中；无资产形象 2D 保底 ----
  // 真人感 3D 资产未就绪前正式页禁用 3D（程序化人偶不许冒充糖糖）；
  // 引擎代码保留待真资产接入，翻开此开关前必须先过渲染截图目视。
  const AVATAR3D_ENABLED = false;
  let engine3d = null;
  let enginePersona = null;
  async function mount3d() {
    if (!persona3d(personaId())) { setMode3d(false, true); return; }
    try {
      const { mountAvatar3d } = await import('../modules/avatar3d-engine.js');
      engine3d?.destroy();
      engine3d = await mountAvatar3d(stage3d, {
        personaId: personaId(),
        outfit: currentOutfit(localStorage, personaId()),
        scene: localStorage.getItem(`sa_touch_scene_${personaId()}`) || 'bedroom',
        prop: localStorage.getItem(`sa_touch_prop_${personaId()}`) || undefined,
        reducedMotion: reducedMotion(),
        onZoneTap: ({ zone, gesture, clientX, clientY }) => {
          state = decayHeart(state);
          const result = evaluateTouch(state, {
            personaId: personaId(), action, tier: tier(), gesture, zone,
          });
          if (result.ok) {
            state = result.nextState;
            meterNum.textContent = String(state.heart);
            fxClient(clientX, clientY);
            react(result);
          } else {
            lineToken += 1;
            setBubble(result.fallbackLine, 'notice');
          }
        },
        onFps: (fps) => { fpsTag.textContent = `${fps} fps · 3D`; },
      });
      enginePersona = personaId();
      setMode3d(true);
    } catch (e) {
      engine3d = null;
      setMode3d(false, true);
      setBubble('3D 没起来，先用 2D 陪你。', 'error');
    }
  }
  function setMode3d(on, silent = false) {
    mode3d = on && !!persona3d(personaId());
    stage3d.hidden = !mode3d;
    img.hidden = true;
    engine25d.setVisible(!mode3d);
    viewBar.hidden = !mode3d;
    fpsTag.hidden = !mode3d && !fpsDebug();
    zoneBtn.hidden = mode3d;
    modeBtn.textContent = mode3d ? '2D' : '3D';
    modeBtn.hidden = !AVATAR3D_ENABLED || !persona3d(personaId());
    hint.textContent = mode3d ? '拖动转着看，点她' : (zonesCalibrated(personaId()) ? '滑手换动作，点她，横拖环绕' : '滑手换动作，点她，横拖环绕（部位通用版）');
    if (!silent && mode3d) setBubble('3D 的我在这儿，转着看，点我。', 'model');
  }
  modeBtn.addEventListener('click', () => {
    if (mode3d) setMode3d(false);
    else if (engine3d && enginePersona === personaId()) setMode3d(true);
    else void mount3d();
  });
  for (const v of VIEW_PRESETS) {
    const b = el('button', 'touch__view-btn', v.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      const auto = engine3d?.setView(v.azimuth);
      b.classList.toggle('is-on', !!auto);
    });
    viewBar.append(b);
  }
  function fxClient(clientX, clientY) {
    const r = stage.getBoundingClientRect();
    const sx = clientX - r.left; const sy = clientY - r.top;
    const rip = el('span', 'touch__ripple');
    rip.style.left = `${sx}px`; rip.style.top = `${sy}px`;
    stage.append(rip);
    setTimeout(() => rip.remove(), 750);
    for (let i = 0; i < 3; i++) {
      const h = el('span', 'touch__heart', '♥');
      h.style.left = `${sx + (i - 1) * 22}px`; h.style.top = `${sy}px`;
      stage.append(h);
      setTimeout(() => h.remove(), 1150);
    }
  }

  function paintChips() {
    if (action === '抠' && tier() < 2) action = '摸';
    dialAction.textContent = action;
    handBadge.textContent = action;
    handPointer.dataset.action = action;
    bar.setAttribute('aria-valuetext', action);
    dialDots.replaceChildren(...TOUCH_ACTIONS.map(a => {
      const d = el('i', a === action ? 'is-on' : '');
      if (a === '抠' && tier() < 2) d.classList.add('is-locked');
      return d;
    }));
  }
  // 底图统一入口：探针 img 保尺寸口径，2.5D 引擎拿同图分层渲染；
  // 多视角/真表情资产只在默认装扮时对得上姿势，其余单图 2.5D 明说。
  let zoneTransform = null; // 换装单图自动微调（多视角/默认装扮为 null 用逐角度表）
  function setStageImage(src, multiView = false) {
    if (img.getAttribute('src') !== (src || '')) img.src = src || ''; // 同图重赋闪帧
    engine25d.setPersona(personaId());
    const viewSrcs = multiView ? null : wardrobeViewSet(localStorage, personaId(), comboKey());
    engine25d.setBase(src || '', { multiView, viewSrcs });
    zoneTransform = null;
    if (!multiView && !viewSrcs && src?.startsWith('data:image/')) {
      // 同姿势复用坐标 + 人物包围盒自动微调，profile 按组合缓存
      const profileKey = `sa_touch_zone_profile_${personaId()}_${comboKey()}`;
      try { zoneTransform = JSON.parse(localStorage.getItem(profileKey) || 'null'); } catch { zoneTransform = null; }
      if (!zoneTransform) {
        const probe = new Image();
        probe.onload = () => {
          try {
            const cv = document.createElement('canvas'); cv.width = 88; cv.height = 118;
            const cx2 = cv.getContext('2d'); cx2.drawImage(probe, 0, 0, 88, 118);
            const box = personBoxFromPixels(cx2.getImageData(0, 0, 88, 118));
            zoneTransform = zoneTransformFromBox(box);
            if (zoneTransform) localStorage.setItem(profileKey, JSON.stringify(zoneTransform));
            if (stage.classList.contains('show-zones')) paintZones();
          } catch { /* 估不准回落复用坐标，不乱漂 */ }
        };
        probe.src = src;
      }
    }
  }
  function paintHead() {
    const name = p.assistant?.name || '她';
    title.textContent = `${name} · 互动`;
    const saved = wardrobeImage(localStorage, personaId(), comboKey());
    setStageImage(saved || p.assistant?.heroSrc || p.assistant?.src || '',
      !saved && comboKey() === 'daily|bedroom|none');
    paintOutfits();
    stage.setAttribute('aria-label', `和${name}互动，选动作后点她身上`);
    paintChips(); paintPropOverlay();
    if (AVATAR3D_ENABLED && persona3d(personaId()) && enginePersona !== personaId() && !engine3d) void mount3d();
    else setMode3d(mode3d, true);
  }
  // contain 渲染矩形：部位坐标是图片百分比，必须按实际图矩形换算，
  // 不能按舞台百分比（cover 裁切/黑边都会让热区漂移）。
  function imageRect() {
    const r = stage.getBoundingClientRect();
    // 实际渲染图尺寸：多视角模式显示 880×1184 视角资产，img 探针是
    // hero 720×1280，混用会让触点横坐标压偏（假阴性根因）。
    const multi = !!engine25d.stats().multiView;
    const iw = multi ? AVATAR25D_ASSET_SIZE.width : (img.naturalWidth || 720);
    const ih = multi ? AVATAR25D_ASSET_SIZE.height : (img.naturalHeight || 1280);
    return { ...coverRect(r.width, r.height, iw, ih), stage: r };
  }
  let outfitBusy = false;
  // 成人道具透明贴图叠加，不进组合图键、不触发生成零扣费；可选生成组合图才走确认卡缓存
  const comboKey = () => {
    const propId = localStorage.getItem(`sa_touch_prop_${personaId()}`) || 'none';
    return `${currentOutfit(localStorage, personaId())}|${localStorage.getItem(`sa_touch_scene_${personaId()}`) || 'bedroom'}|${propById(propId)?.overlay ? 'none' : propId}`;
  };
  const currentProp = () => propById(localStorage.getItem(`sa_touch_prop_${personaId()}`) || 'none');
  function paintAffection(stats) {
    if (!stats) return;
    affectionTag.hidden = false;
    affectionTag.textContent = `亲密 ${stats.intimacy ?? '-'} · 好感 ${stats.affinity >= 0 ? '+' : ''}${stats.affinity ?? '-'} · 互动 ${stats.total ?? 0} 次`;
  }
  function paintOutfits() {
    for (const t of tabBar.children) t.classList.toggle('is-on', t.dataset.tab === wardrobeTab);
    outfitBar.replaceChildren();
    const lists = { outfit: outfitsForTier(tier()), scene: scenesForTier(tier()), prop: propsForTier(tier()) };
    const cur = {
      outfit: currentOutfit(localStorage, personaId()),
      scene: localStorage.getItem(`sa_touch_scene_${personaId()}`) || 'bedroom',
      prop: localStorage.getItem(`sa_touch_prop_${personaId()}`) || 'none',
    }[wardrobeTab];
    for (const o of lists[wardrobeTab]) {
      if (wardrobeTab === 'prop' && tier() === 0 && o.tier > 0) continue; // 亲密道具助理档隐藏
      const c = el('button', 'touch__chip touch__outfit', o.locked ? `${o.label}🔒` : o.label);
      c.type = 'button';
      c.classList.toggle('is-on', o.id === cur);
      c.disabled = outfitBusy;
      c.addEventListener('click', () => void pickWardrobe(o));
      outfitBar.append(c);
    }
    // 组合图缓存可查可清 + 造型八视角生成（确认卡扣费先行，缓存后零生成）
    const stats = wardrobeCacheStats(localStorage);
    const cacheChip = el('button', 'touch__chip', `缓存 ${stats.count} 张 ${(stats.bytes / 1048576).toFixed(1)}MB · 清除`);
    cacheChip.type = 'button';
    cacheChip.addEventListener('click', async () => {
      const ok = p.confirmDlg ? await p.confirmDlg({
        title: '清除换装缓存？', body: `已缓存 ${stats.count} 张组合图（上限 ${stats.maxEntries} 张/${(stats.maxBytes / 1048576).toFixed(1)}MB，超限自动淘汰最久未用）。清除后重新选组合要重新生成扣费。`,
        okLabel: '清除', cancelLabel: '保留',
      }) : true;
      if (ok) { clearWardrobeCache(localStorage, personaId()); setBubble('缓存清啦，记忆好感都还在。', 'notice'); paintOutfits(); }
    });
    outfitBar.append(cacheChip);
    if (comboKey() !== 'daily|bedroom|none' && !wardrobeViewSet(localStorage, personaId(), comboKey())) {
      const viewsChip = el('button', 'touch__chip', '生成八视角环绕');
      viewsChip.type = 'button'; viewsChip.disabled = outfitBusy;
      viewsChip.addEventListener('click', () => void generateViews());
      outfitBar.append(viewsChip);
    }
  }
  async function generateViews() {
    if (typeof p.generateOutfitViews !== 'function') { setBubble('八视角生成还没接上。', 'error'); return; }
    const ok = p.confirmDlg ? await p.confirmDlg({
      title: '生成这个造型的八视角？',
      body: '生成 8 张视角图约 ¥1.29（按张估算，实际以供应商账单为准），生成后按造型缓存，环绕零扣费；未生成时走单图 2.5D+自动热区。',
      okLabel: '生成', cancelLabel: '先不',
    }) : true;
    if (!ok) return;
    outfitBusy = true; paintOutfits();
    setBubble('等我转一圈给你看…', 'thinking');
    try {
      const [outfitId, sceneId, propId] = comboKey().split('|');
      const views = await p.generateOutfitViews({ personaId: personaId(), outfitId, sceneId, propId });
      let saved = 0;
      for (const id of VIEW_IDS) {
        if (views?.[id] && saveWardrobeImage(localStorage, personaId(), `${comboKey()}|view-${id}`, views[id])) saved += 1;
      }
      if (saved >= 8) {
        setStageImage(views.front);
        setBubble('八视角好啦，拖着我转圈看。', 'notice');
      } else setBubble(`只生成了 ${saved}/8 张，先单图陪你，缓存里的不重复扣费。`, 'error');
    } catch (e) {
      setBubble(`没生成成：${e?.message || e}`, 'error');
    } finally { outfitBusy = false; paintOutfits(); setWardrobeOpen(false); }
  }
  function setWardrobeOpen(open) {
    wardrobe.hidden = !open;
    wardrobeBtn.classList.toggle('is-on', open);
    wardrobeBtn.setAttribute('aria-expanded', String(open));
  }
  async function pickWardrobe(o) {
    if (o.locked) {
      setBubble(o.tier === 2 ? '这个是贴贴包专属，先把贴贴包安排上嘛。' : '这个要暧昧档才开哦。', 'notice');
      return;
    }
    if (wardrobeTab === 'outfit') setCurrentOutfit(localStorage, personaId(), o.id);
    if (wardrobeTab === 'scene') localStorage.setItem(`sa_touch_scene_${personaId()}`, o.id);
    if (wardrobeTab === 'prop') localStorage.setItem(`sa_touch_prop_${personaId()}`, o.id);
    if (mode3d && engine3d) {
      if (wardrobeTab === 'outfit') engine3d.setOutfit(o.id);
      if (wardrobeTab === 'scene') engine3d.setScene(o.id);
      if (wardrobeTab === 'prop') {
        if (PROPS_3D.includes(o.id)) engine3d.setProp(o.id);
        else { setBubble('这个道具 3D 版还没做，先用别的嘛。', 'notice'); paintOutfits(); return; }
      }
      setBubble('换好啦，好看吗？夸我。', 'notice');
      paintOutfits(); setWardrobeOpen(false);
      return;
    }
    if (wardrobeTab === 'prop' && o.overlay) {
      paintOutfits(); setWardrobeOpen(false); paintPropOverlay();
      setBubble(`${o.label}拿好啦，贴图叠加不生成新图，点她身上试试。`, 'notice');
      return;
    }
    const key = comboKey();
    const cached = wardrobeImage(localStorage, personaId(), key);
    if (cached) { setStageImage(cached); paintOutfits(); setWardrobeOpen(false); return; }
    if (key === 'daily|bedroom|none') {
      setStageImage(p.assistant?.heroSrc || p.assistant?.src || '', true);
      paintOutfits(); setWardrobeOpen(false); return;
    }
    if (typeof p.generateOutfit !== 'function') { setBubble('生图还没接上，换不了。', 'error'); paintOutfits(); return; }
    const ok = p.confirmDlg
      ? await p.confirmDlg({ title: `换上「${o.label}」`, body: '生成一张新图，约 ¥0.143，锁脸同姿势。', okLabel: '生成', cancelLabel: '先不' })
      : true;
    if (!ok) { paintOutfits(); return; }
    outfitBusy = true; paintOutfits();
    setBubble('等我一下，马上出来给你看…', 'thinking');
    try {
      const [outfitId, sceneId, propId] = key.split('|');
      const r = await p.generateOutfit({ personaId: personaId(), outfitId, sceneId, propId });
      if (!r?.dataUrl) throw new Error('没生成出来');
      const savedOk = saveWardrobeImage(localStorage, personaId(), key, r.dataUrl);
      setStageImage(r.dataUrl);
      setBubble(savedOk ? '换好啦，好看吗？夸我。' : '换好啦，不过这张没存上，下次要重新生成。', 'notice');
    } catch (e) {
      setBubble(`没换成：${e?.message || e}`, 'error');
    } finally { outfitBusy = false; paintOutfits(); setWardrobeOpen(false); }
  }
  function paintZones() {
    stage.querySelectorAll('.touch__zone').forEach(n => n.remove());
    const ir = imageRect();
    for (const raw of zonesForAzimuth(personaId(), engine25d.stats().azimuth)) {
      const z = applyZoneTransform(raw, zoneTransform);
      const d = el('div', 'touch__zone');
      d.style.left = `${ir.left + z.x / 100 * ir.width}px`;
      d.style.top = `${ir.top + z.y / 100 * ir.height}px`;
      d.style.width = `${z.rx * 2 / 100 * ir.width}px`;
      d.style.height = `${z.ry * 2 / 100 * ir.height}px`;
      d.append(el('i', '', z.label));
      stage.append(d);
    }
  }
  function setBubble(text, source) {
    bubble.textContent = text;
    sourceTag.textContent = source === 'error' ? '模型未接上' : '';
    sourceTag.hidden = source !== 'error';
  }
  function fx(px, py) {
    const ir = imageRect();
    const sx = ir.left + px / 100 * ir.width;
    const sy = ir.top + py / 100 * ir.height;
    const rip = el('span', 'touch__ripple');
    rip.style.left = `${sx}px`; rip.style.top = `${sy}px`;
    stage.append(rip);
    setTimeout(() => rip.remove(), 750);
    for (let i = 0; i < 3; i++) {
      const h = el('span', 'touch__heart', '♥');
      h.style.left = `${sx + (i - 1) * 22}px`; h.style.top = `${sy}px`;
      stage.append(h);
      setTimeout(() => h.remove(), 1150);
    }
    stage.classList.remove('is-reacting');
    void stage.offsetWidth;
    stage.classList.add('is-reacting');
  }
  function schedulePersist(text) {
    pendingPersist = text;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(flushPersist, 1200);
  }
  function flushPersist() {
    clearTimeout(persistTimer);
    if (!pendingPersist || destroyed) return;
    const text = pendingPersist;
    pendingPersist = null;
    try { p.onTouchLine?.({ personaId: personaId(), text }); } catch { /* 落账失败不打断互动 */ }
  }
  function maybeSpeak(text) {
    try {
      if (readTtsMode(localStorage) !== 'auto') return;
      void globalThis.__saVoice?.speak?.(text);
    } catch { /* 语音不可用不假装出声 */ }
  }

  // 反应台词只走大模型，禁模板：触摸即时层只有动效+心动值，
  // 气泡先显思考点；连点合并（停手 500ms 后只发最新一次事件，
  // 防每点一次烧一次模型、旧台词永远追不上）。模型没接上明说，
  // 不拿模板句冒充她的反应。
  let reactTimer = null;
  function react(result) {
    const token = ++lineToken;
    setBubble('…', 'thinking');
    clearTimeout(reactTimer);
    reactTimer = setTimeout(async () => {
      if (destroyed || token !== lineToken) return;
      if (typeof p.generateLine !== 'function') {
        setBubble('模型还没配好，这一下我先记在心里。', 'error');
        return;
      }
      try {
        const r = await p.generateLine({
          personaId: personaId(), mode: p.intimacy === 'companion' ? 'companion' : 'assistant',
          scene: 'touch-react', facts: touchFacts(result.event),
          fallback: '', maxChars: 60,
        });
        if (destroyed || token !== lineToken) return;
        if (r?.source !== 'model' || !r.text?.trim()) {
          try { localStorage.setItem('sa_touch_line_error', JSON.stringify({ reason: r?.reason || 'empty', at: Date.now() })); } catch { /* 诊断落盘失败不挡台词 */ }
          setBubble(`模型没接上这一下（${r?.reason || 'empty'}），再碰我一次嘛。`, 'error');
          return;
        }
        const text = r.text.trim();
        setBubble(text, 'model');
        schedulePersist(text);
        maybeSpeak(text);
      } catch {
        if (!destroyed && token === lineToken) setBubble('模型没接上这一下，再碰我一次嘛。', 'error');
      }
    }, 500);
  }

  let downAt = 0; let downPos = null; let orbiting = false;
  let orbitVel = 0; let orbitLastX = 0; let orbitLastT = 0;
  let handFadeTimer = null;
  function moveHand(e, pressing = false) {
    const r = stage.getBoundingClientRect();
    handPointer.style.left = `${e.clientX - r.left}px`;
    handPointer.style.top = `${e.clientY - r.top}px`;
    handPointer.classList.add('is-visible');
    paintPropOverlay(e.clientX, e.clientY);
    handPointer.classList.toggle('is-pressing', pressing);
    clearTimeout(handFadeTimer);
    if (e.pointerType !== 'mouse' && !pressing) {
      handFadeTimer = setTimeout(() => handPointer.classList.remove('is-visible'), 900);
    }
  }
  stage.addEventListener('pointerdown', (e) => {
    downAt = Date.now();
    downPos = { x: e.clientX, y: e.clientY };
    orbiting = false; orbitVel = 0; orbitLastX = e.clientX; orbitLastT = performance.now();
    engine25d.orbitBegin();
    if (!mode3d && !state.stopped) engine25d.poke({ intensity: 0.45, expression: engine25d.stats().expression });
    moveHand(e, true);
  });
  stage.addEventListener('pointercancel', () => {
    if (orbiting) engine25d.orbitEnd(orbitVel);
    orbiting = false; downPos = null;
  });
  stage.addEventListener('pointerup', (e) => {
    moveHand(e, false);
    const startPos = downPos; downPos = null;
    if (mode3d) return; // 部位命中走骨骼胶囊 raycast（引擎回调）
    const dx = startPos ? e.clientX - startPos.x : 0;
    const dy = startPos ? e.clientY - startPos.y : 0;
    // 手势消歧：水平主导长拖=环绕转视角，不触发部位动作/台词；
    // 点按/按住/短抚过口径不变（classifyTouchGesture 阈值 72px）。
    if (orbiting || classifyTouchGesture({ dx, dy, durationMs: Date.now() - downAt }) === 'orbit') {
      orbiting = false;
      // 按住停稳再松手不该带惯性飞走：末次移动超 250ms 速度清零
      engine25d.orbitEnd(Date.now() - orbitLastT > 250 ? 0 : orbitVel);
      // 惯性滑行期间热区跟随重绘，停稳后圈与身体同角度（旧圈残留=错位假象）
      if (stage.classList.contains('show-zones')) {
        const repaint = setInterval(() => {
          if (destroyed || !stage.classList.contains('show-zones')) { clearInterval(repaint); return; }
          paintZones();
        }, 120);
        setTimeout(() => { clearInterval(repaint); if (!destroyed) paintZones(); }, 1600);
      }
      return;
    }
    const ir = imageRect();
    if (!ir.width || !ir.height) return;
    const rawPt = pointToImagePct(ir, e.clientX - ir.stage.left, e.clientY - ir.stage.top);
    const { px, py } = invertZonePoint(rawPt.px, rawPt.py, zoneTransform);
    const gesture = classifyTouchGesture({ dx, dy, durationMs: Date.now() - downAt });
    state = decayHeart(state);
    const result = evaluateTouch(state, {
      personaId: personaId(), action, px, py, tier: tier(), gesture, azimuth: engine25d.stats().azimuth,
    });
    if (result.ok) {
      state = result.nextState;
      const prop = currentProp();
      result.event = { ...result.event, prop: prop.id, propLabel: prop.id === 'none' ? '' : prop.label };
      try { paintAffection(p.onTouchEvent?.({ personaId: personaId(), event: result.event })); } catch { /* 记忆落账失败不打断互动 */ }
      if (prop.id === 'massager') { try { navigator.vibrate?.([60, 40, 60]); } catch { /* 无震动硬件明说不假装 */ } }
      paintPropOverlay(e.clientX, e.clientY, true);
      propOverlay.classList.remove('is-buzz'); void propOverlay.offsetWidth; propOverlay.classList.add('is-buzz');
      meterNum.textContent = String(state.heart);
      fx(px, py);
      // 即时层同帧：形变回弹+脸红+表情（<100ms），台词仍走大模型
      engine25d.poke({
        xPct: px, intensity: gesture === 'hold' ? 1.2 : 1,
        expression: expressionForTouch({ action, zoneTier: result.zone.tier, combo: result.combo }),
        combo: result.combo, zoneTier: result.zone.tier,
      });
      react(result);
    } else {
      lineToken += 1;
      setBubble(result.fallbackLine, 'notice');
      if (result.reason === 'background') fx(px, py);
    }
  });

  stopBtn.addEventListener('click', () => {
    if (state.stopped) {
      state = resumeTouch(state);
      stopBtn.textContent = '停';
      setBubble('好啦，继续吧，轻一点哦。', 'notice');
    } else {
      state = stopTouch(state);
      try { paintAffection(p.onTouchEvent?.({ personaId: personaId(), event: { action: '停', stopped: true } })); } catch { /* 同上 */ }
      lineToken += 1;
      meterNum.textContent = '0';
      stopBtn.textContent = '继续';
      setBubble('好，停。抱抱我，缓一缓。', 'notice');
      try { globalThis.__saVoice?.stopSpeaking?.(); } catch { /* 同上 */ }
    }
  });
  zoneBtn.addEventListener('click', () => {
    const on = stage.classList.toggle('show-zones');
    zoneBtn.classList.toggle('is-on', on);
    if (on) paintZones();
  });
  wardrobeBtn.addEventListener('click', () => setWardrobeOpen(wardrobe.hidden));
  collapseBtn.addEventListener('click', () => {
    setWardrobeOpen(false);
    dock.hidden = true;
    expandBtn.hidden = false;
  });
  expandBtn.addEventListener('click', () => {
    dock.hidden = false;
    expandBtn.hidden = true;
  });
  backBtn.addEventListener('click', () => { flushPersist(); p.onBack?.(); });
  // 系统返回键：换装面板开着先关面板，不直接退页（shell 派发 sa:back）
  const onSystemBack = (e) => {
    if (!wardrobe.hidden) { setWardrobeOpen(false); e.detail.handled = true; }
    else if (dock.hidden) { dock.hidden = false; expandBtn.hidden = true; e.detail.handled = true; }
  };
  document.addEventListener('sa:back', onSystemBack);

  paintHead();
  setBubble('进来啦，全身都给你看。选动作，点我。', 'model');
  // 自主动作（2.5D 过渡层，真 3D 骨骼动画见调研报告）：呼吸常开，
  // 每 3.5–7 秒随机一个微动作（歪头/凑近/小跳/眨眼光晕/爱心），
  // 指针移动时视线跟随微倾。reduced-motion 全关。
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  stage.classList.toggle('is-alive', !reduced);
  let idleTimer = null;
  const IDLE_MOVES = ['tilt-l', 'tilt-r', 'lean', 'hop', 'heart'];
  function scheduleIdle() {
    if (reduced || destroyed) return;
    idleTimer = setTimeout(() => {
      if (!destroyed && !state.stopped && document.visibilityState === 'visible') {
        const move = IDLE_MOVES[Math.floor(Math.random() * IDLE_MOVES.length)];
        stage.dataset.idle = move;
        if (move === 'heart') fx(50, 30);
        else engine25d.idle(move);
        setTimeout(() => { if (stage.dataset.idle === move) delete stage.dataset.idle; }, 1400);
      }
      scheduleIdle();
    }, 3500 + Math.random() * 3500);
  }
  scheduleIdle();
  stage.addEventListener('pointermove', (e) => {
    moveHand(e, downPos !== null && e.buttons > 0);
    if (mode3d) return;
    const r = stage.getBoundingClientRect();
    // 视线跟随指针：五层视差+歪头+凑近（reduced-motion 引擎内静帧）
    engine25d.setPointer(
      ((e.clientX - r.left) / r.width - 0.5) * 2,
      ((e.clientY - r.top) / r.height - 0.5) * 2,
    );
    if (downPos && e.buttons > 0) {
      const dx = e.clientX - downPos.x; const dy = e.clientY - downPos.y;
      if (orbiting || classifyTouchGesture({ dx, dy }) === 'orbit') {
        orbiting = true;
        const now = performance.now();
        const dt = Math.max(1, now - orbitLastT) / 1000;
        orbitVel = orbitVel * 0.6 + ((e.clientX - orbitLastX) / dt / 2.4) * 0.4; // px/s -> deg/s
        orbitLastX = e.clientX; orbitLastT = now;
        engine25d.orbitDrag(dx); if (stage.classList.contains('show-zones')) paintZones();
      }
    }
  });
  const decayTimer = setInterval(() => {
    state = decayHeart(state);
    meterNum.textContent = String(state.heart);
  }, 4000);

  return {
    update(next) {
      const prevId = personaId();
      p = next || p;
      if (personaId() !== prevId) {
        state = createTouchState(); meterNum.textContent = '0';
        engine3d?.destroy(); engine3d = null; enginePersona = null; mode3d = false;
        engine25d.setPersona(personaId()); engine25d.resetView();
      }
      paintHead();
      if (stage.classList.contains('show-zones')) paintZones();
    },
    avatar25d: () => engine25d.stats(),
    destroy() {
      destroyed = true;
      engine25d.destroy();
      engine3d?.destroy(); engine3d = null;
      document.removeEventListener('sa:back', onSystemBack);
      clearInterval(decayTimer); clearTimeout(idleTimer); clearTimeout(reactTimer); clearTimeout(handFadeTimer);
      flushPersist();
      root.classList.remove('touch');
      root.replaceChildren();
    },
  };
}
