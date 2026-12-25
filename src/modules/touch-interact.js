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
    event: { persona: personaId, zone: zone.id, zoneLabel: zone.label, action, gesture, combo, heart, tier },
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
  return `他刚才${event.action}了你的${event.zoneLabel}`
    + (event.gesture === 'hold' ? '，按住没松手' : event.gesture === 'stroke' ? '，手指滑过去' : '')
    + (event.combo >= 3 ? `，这是连着第${event.combo}次` : '')
    + '。你当场反应一句，短句，像真人被碰到时脱口而出，别复述动作清单。';
}

/** 八视角热区校准：按方位角压缩/镜像正面坐标，背面隐藏面部/正面部位。
 *  侧面身体变窄：x 向中心 50 压缩（|cos| 下限 0.32），rx 同步收窄；
 *  背面（135–225°）镜像 x 并隐藏嘴唇/脸颊/耳朵/胸前/私密处；
 *  侧面（67.5–112.5 / 247.5–292.5）隐藏私密处与远侧手。 */
const BACK_HIDDEN = new Set(['lips', 'cheek', 'ear', 'chest', 'private']);
const SIDE_HIDDEN = new Set(['private']);
export function zonesForAzimuth(personaId, azimuth = 0) {
  const az = ((azimuth % 360) + 360) % 360;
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
export function hitZoneAzimuth(personaId, px, py, azimuth = 0) {
  let best = null; let bestScore = Infinity;
  for (const z of zonesForAzimuth(personaId, azimuth)) {
    const dx = (px - z.x) / z.rx; const dy = (py - z.y) / z.ry;
    const sc = dx * dx + dy * dy;
    if (sc <= 1 && sc < bestScore) { best = z; bestScore = sc; }
  }
  return best;
}
