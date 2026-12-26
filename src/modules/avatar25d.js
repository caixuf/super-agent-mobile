// avatar25d — 2.5D 活形象纯函数层（2026-12-25 设计稿落地）
// 五层深度视差 + CSS transform 形变 + 八视角拖动环绕 + 表情交叉淡化。
// 资产契约（并行线生成中）：assets/avatar25d/<persona>/view-*.webp、expr-*.webp；
// 资产缺失时引擎优雅回落单图 2.5D / 现有 2D 图并在界面明说，不冒充。
// 本模块只算数不碰 DOM，组件层 src/components/avatar25d.js 负责渲染。

/** 八视角：azimuth 0=正面，顺时针为正（拖向右 = 看到她的左侧面）。 */
export const AVATAR25D_VIEWS = Object.freeze([
  Object.freeze({ id: 'front', azimuth: 0, label: '正面' }),
  Object.freeze({ id: 'front-left45', azimuth: 45, label: '左前45°' }),
  Object.freeze({ id: 'left90', azimuth: 90, label: '左侧90°' }),
  Object.freeze({ id: 'back-left135', azimuth: 135, label: '左后135°' }),
  Object.freeze({ id: 'back', azimuth: 180, label: '背面' }),
  Object.freeze({ id: 'back-right225', azimuth: 225, label: '右后225°' }),
  Object.freeze({ id: 'right90', azimuth: 270, label: '右侧90°' }),
  Object.freeze({ id: 'front-right315', azimuth: 315, label: '右前315°' }),
]);

export const AVATAR25D_EXPRESSIONS = Object.freeze(['calm', 'smile', 'shy', 'love']);

/** 五层深度系数（设计稿定版：背景/身体/裙摆/头发/脸），单位 px@指针满偏。 */
export const AVATAR25D_LAYERS = Object.freeze([
  Object.freeze({ id: 'bg', depth: 4 }),
  Object.freeze({ id: 'body', depth: 8 }),
  Object.freeze({ id: 'skirt', depth: 14 }),
  Object.freeze({ id: 'hair', depth: 18 }),
  Object.freeze({ id: 'face', depth: 22 }),
]);

/** 表情/视角交叉淡化时长（设计稿 360ms）。 */
export const AVATAR25D_CROSSFADE_MS = 160;
/** 环绕拖动消歧阈值：水平主导且超过此距离才算环绕，之下仍是抚过/点按。 */
export const AVATAR25D_ORBIT_THRESHOLD_PX = 56;
/** 环绕灵敏度：拖满一屏宽约转一圈的 2/3，手感克制不晕。 */
export const AVATAR25D_PX_PER_DEGREE = 2.4;
/** 已生成多视角+表情资产的形象（资产契约登记表，其它形象走单图 2.5D 明说）。 */
export const AVATAR25D_ASSET_PERSONAS = Object.freeze(['tangtang']);
/**
 * 360° 环绕帧序列登记表：persona -> 帧数。帧由环绕视频抽帧入包
 * （scripts/avatar25d-orbit-frames.py），画布对齐 880x1184 热区坐标系，
 * frame-000=0°正面、按方位角递增编号（72 帧=5°/帧）。
 * 有帧序列时拖动环绕走帧序列播放，替换八视角交叉淡化（双影根除）；
 * 帧缺失/加载失败回落八视角，再缺回落单图模拟，逐级明说不冒充。
 */
export const AVATAR25D_ORBIT_FRAMES = Object.freeze({
  tangtang: 72, xiaotao: 72, shuangxu: 72, nuanjie: 72,
  'tu-er': 72, 'xiao-emo': 72, qingchun: 72,
  // lanjie 真环绕视频未出（额度墙），不登记：回落单图 2.5D 模拟明说
});

export function avatar25dViewPath(personaId, viewId) {
  return `assets/avatar25d/${personaId}/view-${viewId}.webp`;
}
export function orbitFrameCount(personaId) {
  return AVATAR25D_ORBIT_FRAMES[personaId] || 0;
}
export function hasOrbitFrames(personaId) {
  return orbitFrameCount(personaId) > 0;
}
export function orbitFramePath(personaId, index) {
  return `assets/avatar25d/${personaId}/orbit/frame-${String(index).padStart(3, '0')}.webp`;
}
/** 方位角 -> 最近帧序号（5° 网格四舍五入，跨 0° 回绕）。 */
export function orbitFrameIndex(azimuth, count) {
  if (!count) return 0;
  return Math.round(normalizeAzimuth(azimuth) / 360 * count) % count;
}
export function avatar25dExprPath(personaId, expr) {
  return `assets/avatar25d/${personaId}/expr-${expr}.webp`;
}
export function hasAvatar25dAssets(personaId) {
  // 多视角/表情资产或环绕帧序列任一在，默认装扮即可进多视角渲染；
  // 两者皆无（澜姐/自定义）回落单图 2.5D。
  return AVATAR25D_ASSET_PERSONAS.includes(personaId) || hasOrbitFrames(personaId);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 方位角归一到 [0,360)。 */
export function normalizeAzimuth(deg) {
  const d = Number(deg) || 0;
  return ((d % 360) + 360) % 360;
}

/** 任意方位角吸附到最近的八视角（22.5° 边界进位）。 */
export function nearestView(azimuth) {
  const a = normalizeAzimuth(azimuth);
  const idx = Math.round(a / 45) % 8;
  return AVATAR25D_VIEWS[idx];
}

/** 水平拖动位移 → 方位角增量（拖右看左侧，方位角增大）。 */
export function dragToAzimuth(startAzimuth, dxPx) {
  return normalizeAzimuth(startAzimuth + (Number(dxPx) || 0) / AVATAR25D_PX_PER_DEGREE);
}

/**
 * 手势消歧（不破坏现有动作手势）：
 * - 水平主导（|dx| > 1.6|dy|）且 |dx| ≥ 72px → orbit 环绕，不触发部位动作；
 * - 位移 > 36px（未达环绕）→ stroke 抚过（现有口径）；
 * - 按住 > 450ms → hold；其余 tap（现有口径）。
 */
export function classifyTouchGesture({ dx = 0, dy = 0, durationMs = 0 } = {}) {
  const adx = Math.abs(dx); const ady = Math.abs(dy);
  if (adx >= AVATAR25D_ORBIT_THRESHOLD_PX && adx > ady * 1.6) return 'orbit';
  if (Math.hypot(dx, dy) > 36) return 'stroke';
  if (durationMs > 450) return 'hold';
  return 'tap';
}

/**
 * 五层视差位移：指针归一坐标 (-1..1) × 深度系数。
 * 近层（脸）跟指针走、远层（背景）反向微移，错出纵深；y 向减半克制。
 */
export function layerOffsets(nx, ny) {
  const x = clamp(Number(nx) || 0, -1, 1);
  const y = clamp(Number(ny) || 0, -1, 1);
  return AVATAR25D_LAYERS.map(({ id, depth }) => ({
    id,
    x: +(x * depth * (id === 'bg' ? -0.6 : 1)).toFixed(2),
    y: +(y * depth * 0.45 * (id === 'bg' ? -0.6 : 1)).toFixed(2),
  }));
}

/** 视线跟随：歪头角（±3°）+ 凑近缩放（指针越靠中心越凑近）。 */
export function gazePose(nx, ny) {
  const x = clamp(Number(nx) || 0, -1, 1);
  const y = clamp(Number(ny) || 0, -1, 1);
  const dist = Math.hypot(x, y);
  return {
    tiltDeg: +(x * 3).toFixed(2),
    leanScale: +(1 + Math.max(0, 1 - dist) * 0.035).toFixed(4),
    dodgeX: 0,
  };
}

/** 害羞躲闪：亲密部位被碰时向反方向躲一小下（px），随 combo 加深封顶。 */
export function shyDodge(zoneTier = 0, combo = 1, pokeXPct = 50) {
  if (zoneTier < 1) return 0;
  const dir = pokeXPct >= 50 ? -1 : 1;
  return dir * Math.min(14, 6 + combo * 2);
}

/** 触摸事件 → 表情档：连击/亲抱心动，亲密部位害羞，其余笑。 */
export function expressionForTouch({ action = '', zoneTier = 0, combo = 1 } = {}) {
  if (combo >= 3 || action === '亲' || action === '抱') return 'love';
  if (zoneTier >= 1) return 'shy';
  return 'smile';
}

/** 脸红浓度 0..1：表情基线 + combo 加深。 */
export function blushLevel(expr, combo = 1) {
  const base = { calm: 0, smile: 0.35, shy: 0.75, love: 0.9 }[expr] ?? 0;
  return clamp((base + Math.max(0, combo - 1) * 0.06) * 0.55, 0, 0.55); // 腮红降强，真机反馈两团粉过重
}

/**
 * 点按形变回弹（弹簧衰减正弦）：t 秒后 squash 量（-1..1），
 * 组件层映射 scaleY=1-0.045*s、scaleX=1+0.03*s，约 0.55s 回稳。
 */
export function squashAt(tSec, intensity = 1) {
  const t = Math.max(0, Number(tSec) || 0);
  if (t > 0.8) return 0;
  return +(Math.sin(t * 18) * Math.exp(-t * 6.5) * clamp(intensity, 0, 1.5)).toFixed(4);
}

/** 呼吸：4.6s 周期正弦缩放量（与现有 touch-breathe 同周期）。 */
export function breathAt(tSec) {
  return +(1 + Math.sin((Number(tSec) || 0) / 4.6 * Math.PI * 2) * 0.009).toFixed(5);
}

/**
 * 帧率计数钩子（纯逻辑）：喂 rAF 时间戳，滚动 500ms 窗口出 fps，
 * 供真机实测 60fps 目标；组件层挂 window.__saAvatar25dFps + fps 胶囊。
 */
export function createFpsCounter(windowMs = 500) {
  let frames = 0; let windowStart = null; let fps = 0; let worst = Infinity;
  return {
    tick(nowMs) {
      if (windowStart === null) windowStart = nowMs;
      frames += 1;
      const span = nowMs - windowStart;
      if (span >= windowMs) {
        fps = Math.round(frames * 1000 / span);
        if (fps > 0) worst = Math.min(worst, fps);
        frames = 0; windowStart = nowMs;
        return fps;
      }
      return null;
    },
    get fps() { return fps; },
    get worstFps() { return worst === Infinity ? 0 : worst; },
    reset() { frames = 0; windowStart = null; fps = 0; worst = Infinity; },
  };
}
