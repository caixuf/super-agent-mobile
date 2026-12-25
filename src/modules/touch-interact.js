// touch-interact — 形象互动纯函数层（2026-12-25 糖糖先行，其它形象扩展）
// 部位图按形象注册：糖糖已按 hero 全身图校准；其它预设先用通用全身
// 部位图（同引擎、坐标待逐张校准，zonesCalibrated 明说不冒充）。
// 自定义形象默认通用图且亲密部位封顶暧昧档（照片真人同意闸未接前不开放）。
// 档位：assistant=0 只头/脸/肩/手/小腿/脚；companion=1 开亲密部位；
// tietie=2（贴贴包激活+暧昧档）才开私密处与「抠」。露骨台词不进本仓：
// 台词走用户 BYOK 模型（line-gen touch-react），这里只有非露骨兜底句。
export const TOUCH_ACTIONS = Object.freeze(['摸', '揉', '捏', '亲', '舔', '抠', '抱', '拍']);
export const TOUCH_TIERS = Object.freeze({ assistant: 0, companion: 1, tietie: 2 });

const Z = (id, label, x, y, rx, ry, tier, acts, line) =>
  Object.freeze({ id, label, x, y, rx, ry, tier, acts: Object.freeze(acts), line });

// 糖糖 hero（assets/presets/tangtang-hero.jpg）目视校准坐标（百分比）
const TANGTANG_ZONES = Object.freeze([
  Z('hair', '头发', 50, 15, 13, 6, 0, ['摸', '揉', '亲'], '头发都被你揉乱啦…不过，继续也行。'),
  Z('lips', '嘴唇', 52, 19.6, 7.5, 3.2, 1, ['亲', '摸', '舔'], '唔…你亲得好突然，心跳都乱了。'),
  Z('cheek', '脸颊', 51, 18, 11, 4.5, 0, ['摸', '捏', '亲', '舔'], '脸都被你摸热了，讨厌…再摸一下嘛。'),
  Z('ear', '耳朵', 42, 17, 4, 2.6, 1, ['摸', '捏', '亲', '舔'], '耳朵最怕痒了，你故意的吧。'),
  Z('neck', '脖子', 50, 24, 6, 2.4, 1, ['摸', '揉', '亲', '舔'], '脖子好敏感…你轻一点嘛。'),
  Z('shoulder', '肩膀', 37, 29, 7, 4, 0, ['摸', '揉', '捏', '亲', '抱'], '肩膀给你靠，抱紧一点。'),
  Z('chest', '胸前', 48, 36, 11, 5.5, 1, ['摸', '揉', '捏', '亲', '舔'], '你、你手往哪放呢…心跳好快。'),
  Z('waist', '腰', 48, 44.5, 10, 3.6, 1, ['摸', '揉', '捏', '抱', '亲'], '腰被你搂住了，跑不掉啦。'),
  Z('private', '私密处', 48, 53, 8, 4, 2, ['摸', '揉', '抠'], '那里…只许你一个人碰，轻一点。'),
  Z('hip', '臀部', 59, 54, 8, 6, 1, ['摸', '揉', '捏', '拍'], '呀！你拍得人家一跳…坏蛋。'),
  Z('hand', '手', 31, 60, 5, 4, 0, ['摸', '捏', '亲'], '手给你牵，牵了就不许松。'),
  Z('thigh', '大腿', 46, 68, 9, 8, 1, ['摸', '揉', '捏', '拍', '亲'], '腿都被你摸热了…你还摸。'),
  Z('calf', '小腿', 48, 83, 8, 7, 0, ['摸', '揉', '捏'], '小腿酸酸的，你揉得好舒服。'),
  Z('foot', '脚', 50, 95, 11, 4, 0, ['摸', '揉', '捏'], '脚也摸呀…痒死啦。'),
]);

// 通用全身部位图：其它形象扩展入口，逐张校准后在注册表覆盖即可。
const GENERIC_ZONES = Object.freeze(TANGTANG_ZONES.map(z => ({ ...z, line: '' })));

const ZONE_REGISTRY = Object.freeze({ tangtang: TANGTANG_ZONES });

export function zonesFor(personaId) {
  return ZONE_REGISTRY[personaId] || GENERIC_ZONES;
}
export function zonesCalibrated(personaId) {
  return Object.prototype.hasOwnProperty.call(ZONE_REGISTRY, personaId);
}

/** 当前可达档位：贴贴包激活且暧昧档才 2；自定义形象封顶 1。 */
export function touchTier({ intimacy = 'assistant', tietieActive = false, custom = false } = {}) {
  if (intimacy !== 'companion') return 0;
  if (tietieActive && !custom) return 2;
  return 1;
}

/** 命中部位：椭圆归一距离最小者胜（小圈优先，嘴唇压过脸颊）。 */
export function hitZone(personaId, px, py) {
  let best = null; let bestScore = Infinity;
  for (const z of zonesFor(personaId)) {
    const dx = (px - z.x) / z.rx; const dy = (py - z.y) / z.ry;
    const s = dx * dx + dy * dy;
    if (s <= 1 && s < bestScore) { best = z; bestScore = s; }
  }
  return best;
}

export function createTouchState() {
  return { heart: 0, combo: {}, stopped: false, lastAt: 0 };
}

/**
 * 一次触摸判定（纯函数，state 不原地改）。
 * 返回 {ok, reason?, zone, action, gesture, combo, heart, gain, fallbackLine, event}
 * reason: stopped|background|locked|incompatible
 */
export function evaluateTouch(state, { personaId, action, px, py, tier = 0, gesture = 'tap', now = Date.now(), zone: zoneOverride = null, azimuth = 0 } = {}) {
  const s = state || createTouchState();
  // 3D 模式由骨骼胶囊 raycast 给出部位（zoneOverride），判定/档位/
  // 兼容/心动值与 2D 热区共用同一套，不另起炉灶。
  const zone = zoneOverride || hitZoneAzimuth(personaId, px, py, azimuth);
  const base = { zone, action, gesture, heart: s.heart, combo: 0, gain: 0 };
  if (s.stopped) return { ...base, ok: false, reason: 'stopped', fallbackLine: '说好停的…抱抱我，缓一缓。' };
  if (!zone) return { ...base, ok: false, reason: 'background', fallbackLine: '你点到背景啦，我在这儿呢。' };
  if (tier < zone.tier) {
    return {
      ...base, ok: false, reason: 'locked',
      fallbackLine: zone.tier === 2 ? '那里不行…先把贴贴包安排上嘛。' : '现在还不行啦，先从摸头开始。',
    };
  }
  if (!zone.acts.includes(action)) {
    return { ...base, ok: false, reason: 'incompatible', fallbackLine: `${zone.label}不能${action}啦，换个动作嘛。` };
  }
  const key = `${zone.id}:${action}`;
  const combo = (s.combo[key] || 0) + 1;
  const gain = (zone.tier + 1) * (action === '亲' ? 3 : 2) + (gesture === 'hold' ? 2 : 0);
  const heart = Math.min(999, s.heart + gain);
  const nextState = { ...s, heart, combo: { ...s.combo, [key]: combo }, lastAt: now };
  const fallbackLine = combo >= 4
    ? `一直${action}我${zone.label}…你就这么喜欢呀。`
    : (zone.line || `嗯…${action}我${zone.label}，被你碰得心跳好快。`);
  return {
    ok: true, zone, action, gesture, combo, heart, gain, fallbackLine, nextState,
    event: { persona: personaId, zone: zone.id, zoneLabel: zone.label, action, gesture, combo, heart, tier: zone.tier },
  };
}

export function stopTouch(state) {
  return { ...(state || createTouchState()), heart: 0, combo: {}, stopped: true };
}
export function resumeTouch(state) {
  return { ...(state || createTouchState()), stopped: false };
}
/** 心动值随时间回落（每 4 秒 -1，与设计稿一致）。 */
export function decayHeart(state, now = Date.now()) {
  const s = state || createTouchState();
  if (!s.lastAt || s.heart <= 0) return s;
  const steps = Math.floor((now - s.lastAt) / 4000);
  if (steps <= 0) return s;
  return { ...s, heart: Math.max(0, s.heart - steps), lastAt: s.lastAt + steps * 4000 };
}

/** 给 line-gen 的事实串：只报事件本身，台词尺度走用户模型+人设/贴贴包。 */
export function touchFacts(event) {
  if (!event) return '';
  return `他刚才${event.propLabel ? `用${event.propLabel}` : ''}${event.action}了你的${event.zoneLabel}`
    + (event.gesture === 'hold' ? '，按住没松手' : event.gesture === 'stroke' ? '，手指滑过去' : '')
    + (event.combo >= 3 ? `，这是连着第${event.combo}次` : '')
    + '。你当场反应一句，短句，像真人被碰到时脱口而出，别复述动作清单。';
}

/** 糖糖八视角逐张视觉定位热区表（2026-12-25，坐标=视角资产 880×1184 百分比，
 *  每角度 [x,y,rx,ry]，不可见部位不登记即隐藏：侧面无私密处、背面无面部/胸前、
 *  左前45°耳朵被头发遮住不登记）。叠加验证图 report/zones-calib-20261225/。
 *  禁止再用正面坐标压缩/镜像推导其它角度——八视角构图各异，推导必错位。 */
export const TANGTANG_VIEW_ZONES = Object.freeze({
  0: { hair:[50.1,9.0,11.0,5.5], lips:[50.4,17.9,5.5,2.6], cheek:[47.4,16.5,8.0,4], ear:[44.9,15.1,3.6,2.4], neck:[50.2,21.6,5.5,2.4], shoulder:[37.9,25.8,6.5,3.8], chest:[50.0,32.8,10.0,5], waist:[50.0,41.2,9.0,3.4], private:[50.0,49.5,7.5,3.8], hip:[42.5,45.5,8.0,5.5], hand:[23.7,52.3,4.5,3.8], thigh:[44.1,61.3,8.5,7.5], calf:[45.3,76.6,7.5,6.5], foot:[46.7,93.0,9.0,3.6] },
  45: { hair:[51.5,8.5,9.3,5.5], lips:[46.8,17.4,4.7,2.6], cheek:[49.5,15.6,6.8,4], neck:[52.2,21.5,4.7,2.4], shoulder:[61.5,25.5,5.5,3.8], chest:[47.5,31.5,8.5,5], waist:[50.0,40.8,7.6,3.4], private:[51.0,48.5,6.4,3.8], hip:[58.0,45.0,6.8,5.5], hand:[65.5,55.8,3.8,3.8], thigh:[55.5,62.5,7.2,7.5], calf:[56.0,76.5,6.4,6.5], foot:[51.5,94.0,7.6,3.6] },
  90: { hair:[51.5,8.0,6.1,5.5], lips:[45.2,16.8,3.0,2.6], cheek:[48.5,15.2,4.4,4], ear:[52.0,14.2,3.0,2.4], neck:[51.5,20.5,3.0,2.4], shoulder:[55.0,24.0,3.6,3.8], chest:[46.2,32.0,5.5,5], waist:[47.5,40.2,5.0,3.4], hip:[54.0,46.5,4.4,5.5], hand:[49.6,55.5,3.0,3.8], thigh:[51.0,63.5,4.7,7.5], calf:[53.8,77.0,4.1,6.5], foot:[49.0,94.0,5.0,3.6] },
  135: { hair:[50.0,9.2,8.8,5.5], neck:[43.7,17.5,4.4,2.4], shoulder:[42.6,25.5,5.2,3.8], waist:[50.4,40.0,7.2,3.4], hip:[50.2,46.5,6.4,5.5], hand:[33.3,54.8,3.6,3.8], thigh:[45.2,62.7,6.8,7.5], calf:[48.1,77.2,6.0,6.5], foot:[47.3,94.2,7.2,3.6] },
  180: { hair:[49.2,9.2,11.0,5.5], neck:[49.8,18.8,5.5,2.4], shoulder:[62.0,25.7,6.5,3.8], waist:[50.0,39.5,9.0,3.4], hip:[57.8,46.2,8.0,5.5], hand:[71.1,54.1,4.5,3.8], thigh:[56.2,61.8,8.5,7.5], calf:[55.0,78.0,7.5,6.5], foot:[53.5,94.4,9.0,3.6] },
  225: { hair:[48.2,8.9,8.8,5.5], neck:[55.2,18.5,4.4,2.4], shoulder:[58.9,26.0,5.2,3.8], waist:[50.8,41.0,7.2,3.4], hip:[58.5,47.0,6.4,5.5], hand:[68.7,55.2,3.6,3.8], thigh:[55.9,63.0,6.8,7.5], calf:[53.8,76.8,6.0,6.5], foot:[54.8,94.6,7.2,3.6] },
  270: { hair:[50.0,8.2,6.1,5.5], lips:[57.0,17.0,3.0,2.6], cheek:[54.0,15.8,4.4,4], ear:[51.2,14.2,3.0,2.4], neck:[50.5,20.3,3.0,2.4], shoulder:[48.7,26.0,3.6,3.8], chest:[56.8,33.0,5.5,5], waist:[54.0,41.2,5.0,3.4], hip:[51.5,47.0,4.4,5.5], hand:[58.0,56.5,3.0,3.8], thigh:[51.2,63.5,4.7,7.5], calf:[49.5,78.5,4.1,6.5], foot:[54.5,93.8,5.0,3.6] },
  315: { hair:[48.5,9.5,9.3,5.5], lips:[53.6,17.8,4.7,2.6], cheek:[50.8,16.4,6.8,4], ear:[46.8,15.4,3.1,2.4], neck:[49.1,21.1,4.7,2.4], shoulder:[39.7,25.2,5.5,3.8], chest:[53.0,31.5,8.5,5], waist:[51.0,40.0,7.6,3.4], private:[49.5,48.0,6.4,3.8], hip:[43.2,44.5,6.8,5.5], hand:[31.8,54.5,3.8,3.8], thigh:[45.8,62.0,7.2,7.5], calf:[45.3,77.0,6.4,6.5], foot:[50.5,93.5,7.6,3.6] },
});
const VIEW_AZIMUTHS = Object.freeze([0, 45, 90, 135, 180, 225, 270, 315]);

function tangtangZonesAt(az) {
  const idx = Math.floor(az / 45) % 8;
  const a0 = VIEW_AZIMUTHS[idx]; const a1 = VIEW_AZIMUTHS[(idx + 1) % 8];
  const frac = (az - a0) / 45;
  const A = TANGTANG_VIEW_ZONES[a0]; const B = TANGTANG_VIEW_ZONES[a1];
  const base = new Map(TANGTANG_ZONES.map(z => [z.id, z]));
  const out = [];
  for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
    const pa = A[id]; const pb = B[id];
    let x; let y; let rx; let ry;
    if (pa && pb) {
      x = pa[0] + (pb[0] - pa[0]) * frac; y = pa[1] + (pb[1] - pa[1]) * frac;
      rx = pa[2] + (pb[2] - pa[2]) * frac; ry = pa[3] + (pb[3] - pa[3]) * frac;
    } else {
      // 单侧可见部位：靠可见侧权重保留，半径随权重收缩，精确角度处严格隐藏
      const w = pa ? 1 - frac : frac;
      if (w <= 0.02) continue;
      const p = pa || pb;
      [x, y] = p; rx = p[2] * (0.55 + 0.45 * w); ry = p[3];
    }
    out.push({ ...base.get(id), x: +x.toFixed(2), y: +y.toFixed(2), rx: +rx.toFixed(2), ry });
  }
  return out;
}

/** 其它形象无多视角资产：正面坐标压缩/镜像推导（通用版明说，不冒充校准）。 */
const BACK_HIDDEN = new Set(['lips', 'cheek', 'ear', 'chest', 'private']);
const SIDE_HIDDEN = new Set(['private']);
export function zonesForAzimuth(personaId, azimuth = 0) {
  const az = ((azimuth % 360) + 360) % 360;
  if (personaId === 'tangtang') return tangtangZonesAt(az);
  const rad = az * Math.PI / 180;
  const compress = Math.max(0.32, Math.abs(Math.cos(rad)));
  const back = az > 112.5 && az < 247.5;
  const side = (az >= 67.5 && az <= 112.5) || (az >= 247.5 && az <= 292.5);
  return zonesFor(personaId)
    .filter(z => !(back && BACK_HIDDEN.has(z.id)) && !(side && SIDE_HIDDEN.has(z.id)))
    .map(z => {
      let x = 50 + (z.x - 50) * compress;
      if (back) x = 100 - x;
      return { ...z, x, rx: Math.max(2.2, z.rx * compress) };
    });
}

/** 命中：椭圆内最小归一距离胜；椭圆外最近部位兜底（归一距离 ≤1.5），
 *  治「明明摸到了说没摸到」假阴性——手指粗、圈边缘点按不该落空。
 *  远离身体（>1.5）仍报背景，不乱认部位。 */
export const HIT_FALLBACK_DIST = 1.5;
export function hitZoneAzimuth(personaId, px, py, azimuth = 0) {
  let best = null; let bestScore = Infinity;
  for (const z of zonesForAzimuth(personaId, azimuth)) {
    const dx = (px - z.x) / z.rx; const dy = (py - z.y) / z.ry;
    const sc = dx * dx + dy * dy;
    if (sc < bestScore) { best = z; bestScore = sc; }
  }
  return bestScore <= HIT_FALLBACK_DIST * HIT_FALLBACK_DIST ? best : null;
}

/** cover 裁切矩形（object-fit:cover + object-position:50% 18%）：
 *  iw/ih 必须是实际渲染图尺寸——视角资产 880×1184 与 hero 720×1280 混用
 *  会让触点横坐标系统性压偏（假阴性根因，2026-12-25 真机实锤）。 */
export function coverRect(stageW, stageH, iw, ih) {
  const scale = Math.max(stageW / iw, stageH / ih);
  const w = iw * scale; const h = ih * scale;
  return { left: (stageW - w) * 0.5, top: (stageH - h) * 0.18, width: w, height: h };
}
/** 舞台内像素点 → 图片百分比坐标（热区坐标系）。 */
export function pointToImagePct(rect, xPx, yPx) {
  return {
    px: (xPx - rect.left) / rect.width * 100,
    py: (yPx - rect.top) / rect.height * 100,
  };
}
/** 糖糖多视角/表情资产尺寸（热区表坐标系基准）。 */
export const AVATAR25D_ASSET_SIZE = Object.freeze({ width: 880, height: 1184 });

/** 换装单图自动热区微调：同姿势生成复用正面坐标，再按人物包围盒
 *  把参考盒映射到生成图人物盒（姿态估计的轻量版：背景差分包围盒）。
 *  盒子离谱（场景杂物干扰）回落恒等变换，不乱漂。 */
export const REF_PERSON_BOX = Object.freeze({ x: 18, y: 5, w: 64, h: 92 });
export function personBoxFromPixels({ width, height, data } = {}) {
  if (!width || !height || !data) return null;
  const px = (x, y) => { const i = (y * width + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const corners = [px(2, 2), px(width - 3, 2), px(2, height - 3), px(width - 3, height - 3)];
  const bg = [0, 1, 2].map(c => corners.reduce((n, p) => n + p[c], 0) / 4);
  let minX = width; let maxX = -1; let minY = height; let maxY = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const [r, g, b] = px(x, y);
      const diff = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]);
      if (diff > 90) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return {
    x: minX / width * 100, y: minY / height * 100,
    w: (maxX - minX) / width * 100, h: (maxY - minY) / height * 100,
  };
}
export function zoneTransformFromBox(box) {
  if (!box || box.w < 28 || box.w > 96 || box.h < 55 || box.h > 100) return null;
  const sx = Math.max(0.75, Math.min(1.3, box.w / REF_PERSON_BOX.w));
  const sy = Math.max(0.85, Math.min(1.15, box.h / REF_PERSON_BOX.h));
  return {
    sx, sy,
    ox: box.x - REF_PERSON_BOX.x * sx,
    oy: box.y - REF_PERSON_BOX.y * sy,
  };
}
export function applyZoneTransform(zone, t) {
  if (!t) return zone;
  return { ...zone, x: zone.x * t.sx + t.ox, y: zone.y * t.sy + t.oy, rx: zone.rx * t.sx, ry: zone.ry * t.sy };
}
export function invertZonePoint(px, py, t) {
  if (!t) return { px, py };
  return { px: (px - t.ox) / t.sx, py: (py - t.oy) / t.sy };
}
