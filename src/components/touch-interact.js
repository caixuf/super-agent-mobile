// touch-interact 组件 — 全屏形象互动页（糖糖先行，其它形象同引擎扩展）
// 入口：点头像/首页大图 → #/touch。完整全身图，选动作→点部位→
// 本地即时反应（涟漪/爱心/微动作/心动值）+ 台词层走 line-gen
// （用户 BYOK 模型，模板仅离线兜底并明说来源）；定稿台词落聊天记录。
import { el } from './primitives.js';
import {
  TOUCH_ACTIONS, zonesFor, zonesCalibrated, touchTier,
  createTouchState, evaluateTouch, stopTouch, resumeTouch, decayHeart, touchFacts,
} from '../modules/touch-interact.js';
import { readTtsMode } from '../modules/greeting.js';
import {
  outfitsForTier, scenesForTier, propsForTier,
  wardrobeImage, saveWardrobeImage, currentOutfit, setCurrentOutfit,
} from '../modules/wardrobe.js';

export function mountTouchInteract(root, props) {
  if (!root) throw new Error('mountTouchInteract: 挂载点不存在');
  let p = props || {};
  let destroyed = false;
  let state = createTouchState();
  let action = '摸';
  let lineToken = 0;
  let persistTimer = null;
  let pendingPersist = null;

  root.classList.add('touch');
  const wrap = el('section', 'touch__wrap');
  const head = el('div', 'touch__head');
  const backBtn = el('button', 'touch__btn', '‹ 返回');
  backBtn.type = 'button';
  const title = el('div', 'touch__title');
  const zoneBtn = el('button', 'touch__btn', '部位圈');
  zoneBtn.type = 'button';
  head.append(backBtn, title, zoneBtn);

  const stage = el('div', 'touch__stage');
  stage.setAttribute('role', 'application');
  const img = el('img', 'touch__img');
  img.alt = '';
  img.draggable = false;
  const bubble = el('div', 'touch__bubble');
  bubble.setAttribute('aria-live', 'polite');
  const sourceTag = el('span', 'touch__source');
  const meter = el('div', 'touch__meter');
  const meterNum = el('b', '', '0');
  meter.append(el('span', '', '心动'), meterNum);
  stage.append(img, bubble, sourceTag, meter);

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
  const bar = el('div', 'touch__bar');
  const chips = new Map();
  for (const a of TOUCH_ACTIONS) {
    const c = el('button', 'touch__chip', a);
    c.type = 'button';
    c.dataset.action = a;
    c.addEventListener('click', () => { action = a; paintChips(); });
    chips.set(a, c);
    bar.append(c);
  }
  const foot = el('div', 'touch__foot');
  const stopBtn = el('button', 'touch__stop', '停');
  stopBtn.type = 'button';
  const hint = el('span', 'touch__hint', '先选动作，再点她身上');
  foot.append(stopBtn, hint);
  wrap.append(head, stage, tabBar, outfitBar, bar, foot);
  root.replaceChildren(wrap);

  const personaId = () => p.assistant?.presetId || 'tangtang';
  const tier = () => touchTier({
    intimacy: p.intimacy, tietieActive: !!p.tietieActive,
    custom: p.assistant?.kind === 'custom-persona',
  });

  function paintChips() {
    for (const [a, c] of chips) {
      c.classList.toggle('is-on', a === action);
      // 「抠」只在贴贴包档可用，其余动作全档可见、部位层再判兼容/锁定
      c.disabled = a === '抠' && tier() < 2;
      c.title = c.disabled ? '贴贴包档才开' : '';
    }
  }
  function paintHead() {
    const name = p.assistant?.name || '她';
    title.textContent = `${name} · 互动`;
    const saved = wardrobeImage(localStorage, personaId(), comboKey());
    img.src = saved || p.assistant?.heroSrc || p.assistant?.src || '';
    paintOutfits();
    stage.setAttribute('aria-label', `和${name}互动，选动作后点她身上`);
    hint.textContent = zonesCalibrated(personaId())
      ? '先选动作，再点她身上'
      : '先选动作，再点她身上（部位图通用版，待逐张校准）';
    paintChips();
  }
  // contain 渲染矩形：部位坐标是图片百分比，必须按实际图矩形换算，
  // 不能按舞台百分比（cover 裁切/黑边都会让热区漂移）。
  function imageRect() {
    const r = stage.getBoundingClientRect();
    const iw = img.naturalWidth || 720; const ih = img.naturalHeight || 1280;
    const scale = Math.max(r.width / iw, r.height / ih); // cover 满屏，坐标按裁切矩形换算
    const w = iw * scale; const h = ih * scale;
    return { left: (r.width - w) / 2, top: (r.height - h) / 2, width: w, height: h, stage: r };
  }
  let outfitBusy = false;
  const comboKey = () => `${currentOutfit(localStorage, personaId())}|${localStorage.getItem(`sa_touch_scene_${personaId()}`) || 'bedroom'}|${localStorage.getItem(`sa_touch_prop_${personaId()}`) || 'none'}`;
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
      const c = el('button', 'touch__chip touch__outfit', o.locked ? `${o.label}🔒` : o.label);
      c.type = 'button';
      c.classList.toggle('is-on', o.id === cur);
      c.disabled = outfitBusy;
      c.addEventListener('click', () => void pickWardrobe(o));
      outfitBar.append(c);
    }
  }
  async function pickWardrobe(o) {
    if (o.locked) {
      setBubble(o.tier === 2 ? '这个是贴贴包专属，先把贴贴包安排上嘛。' : '这个要暧昧档才开哦。', 'notice');
      return;
    }
    if (wardrobeTab === 'outfit') setCurrentOutfit(localStorage, personaId(), o.id);
    if (wardrobeTab === 'scene') localStorage.setItem(`sa_touch_scene_${personaId()}`, o.id);
    if (wardrobeTab === 'prop') localStorage.setItem(`sa_touch_prop_${personaId()}`, o.id);
    const key = comboKey();
    const cached = wardrobeImage(localStorage, personaId(), key);
    if (cached) { img.src = cached; paintOutfits(); return; }
    if (key === 'daily|bedroom|none') {
      img.src = p.assistant?.heroSrc || p.assistant?.src || '';
      paintOutfits(); return;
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
      img.src = r.dataUrl;
      setBubble(savedOk ? '换好啦，好看吗？夸我。' : '换好啦，不过这张没存上，下次要重新生成。', 'notice');
    } catch (e) {
      setBubble(`没换成：${e?.message || e}`, 'error');
    } finally { outfitBusy = false; paintOutfits(); }
  }
  function paintZones() {
    stage.querySelectorAll('.touch__zone').forEach(n => n.remove());
    const ir = imageRect();
    for (const z of zonesFor(personaId())) {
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
          setBubble('模型没接上这一下，再碰我一次嘛。', 'error');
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

  let downAt = 0; let downPos = null;
  stage.addEventListener('pointerdown', (e) => {
    downAt = Date.now();
    downPos = { x: e.clientX, y: e.clientY };
  });
  stage.addEventListener('pointerup', (e) => {
    const ir = imageRect();
    if (!ir.width || !ir.height) return;
    const px = (e.clientX - ir.stage.left - ir.left) / ir.width * 100;
    const py = (e.clientY - ir.stage.top - ir.top) / ir.height * 100;
    const moved = downPos ? Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) : 0;
    const gesture = moved > 36 ? 'stroke' : (Date.now() - downAt > 450 ? 'hold' : 'tap');
    state = decayHeart(state);
    const result = evaluateTouch(state, {
      personaId: personaId(), action, px, py, tier: tier(), gesture,
    });
    if (result.ok) {
      state = result.nextState;
      meterNum.textContent = String(state.heart);
      fx(px, py);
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
  backBtn.addEventListener('click', () => { flushPersist(); p.onBack?.(); });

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
        setTimeout(() => { if (stage.dataset.idle === move) delete stage.dataset.idle; }, 1400);
      }
      scheduleIdle();
    }, 3500 + Math.random() * 3500);
  }
  scheduleIdle();
  stage.addEventListener('pointermove', (e) => {
    if (reduced) return;
    const r = stage.getBoundingClientRect();
    const dx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    img.style.setProperty('--gaze', `${(dx * 1.2).toFixed(2)}deg`);
  });
  const decayTimer = setInterval(() => {
    state = decayHeart(state);
    meterNum.textContent = String(state.heart);
  }, 4000);

  return {
    update(next) {
      const prevId = personaId();
      p = next || p;
      if (personaId() !== prevId) { state = createTouchState(); meterNum.textContent = '0'; }
      paintHead();
      if (stage.classList.contains('show-zones')) paintZones();
    },
    destroy() {
      destroyed = true;
      clearInterval(decayTimer); clearTimeout(idleTimer); clearTimeout(reactTimer);
      flushPersist();
      root.classList.remove('touch');
      root.replaceChildren();
    },
  };
}
