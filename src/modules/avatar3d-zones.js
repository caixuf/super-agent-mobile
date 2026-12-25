// avatar3d-zones — 3D 互动纯函数层：部位绑骨骼胶囊（不是屏幕定死区域）
// 每个部位 = 骨骼名 + 骨骼本地偏移 + 胶囊半径/长度；引擎把不可见
// 胶囊挂到骨骼上做 raycast，旋转/缩放/换装/自主动作后胶囊跟随
// 身体，换图不再失效（2D 百分比热区只作无 3D 资产形象保底）。
// 档位/动作兼容与 2D 同口径：assistant=0、companion=1、tietie=2。
const Z = (id, label, bone, offset, radius, length, tier, acts) =>
  Object.freeze({ id, label, bone, offset: Object.freeze(offset), radius, length, tier, acts: Object.freeze(acts) });

// 偏移为骨骼本地坐标（米，人物约 1.68m，+z 朝向镜头正面）
export const ZONES_3D = Object.freeze([
  Z('hair', '头发', 'head', [0, 0.10, -0.03], 0.13, 0.16, 0, ['摸', '揉', '亲']),
  Z('lips', '嘴唇', 'head', [0, -0.045, 0.105], 0.035, 0.02, 1, ['亲', '摸', '舔']),
  Z('cheek', '脸颊', 'head', [0, -0.01, 0.07], 0.085, 0.06, 0, ['摸', '捏', '亲', '舔']),
  Z('ear', '耳朵', 'head', [0.105, 0.0, 0], 0.04, 0.03, 1, ['摸', '捏', '亲', '舔']),
  Z('neck', '脖子', 'neck', [0, 0.02, 0.02], 0.055, 0.07, 1, ['摸', '揉', '亲', '舔']),
  Z('shoulder', '肩膀', 'upperArmL', [0, 0.02, 0], 0.075, 0.08, 0, ['摸', '揉', '捏', '亲', '抱']),
  Z('chest', '胸前', 'chest', [0, 0.06, 0.06], 0.13, 0.12, 1, ['摸', '揉', '捏', '亲', '舔']),
  Z('waist', '腰', 'spine', [0, 0.02, 0.02], 0.13, 0.09, 1, ['摸', '揉', '捏', '抱', '亲']),
  Z('private', '私密处', 'hips', [0, -0.06, 0.07], 0.09, 0.08, 2, ['摸', '揉', '抠']),
  Z('hip', '臀部', 'hips', [0.07, -0.04, -0.09], 0.10, 0.10, 1, ['摸', '揉', '捏', '拍']),
  Z('hand', '手', 'handL', [0, -0.04, 0], 0.055, 0.09, 0, ['摸', '捏', '亲']),
  Z('arm', '手臂', 'forearmL', [0, -0.10, 0], 0.06, 0.16, 0, ['摸', '揉', '捏', '抱']),
  Z('thigh', '大腿', 'thighL', [0, -0.18, 0.02], 0.09, 0.24, 1, ['摸', '揉', '捏', '拍', '亲']),
  Z('calf', '小腿', 'shinL', [0, -0.18, 0], 0.065, 0.24, 0, ['摸', '揉', '捏']),
  Z('foot', '脚', 'footL', [0, -0.02, 0.05], 0.06, 0.12, 0, ['摸', '揉', '捏']),
]);

export const zone3dById = (id) => ZONES_3D.find(z => z.id === id) || null;

/** 镜像部位：左右骨骼各挂一份胶囊，命中都归同一部位 id。 */
export function zoneColliders() {
  const out = [];
  for (const z of ZONES_3D) {
    out.push({ zoneId: z.id, bone: z.bone, offset: z.offset, radius: z.radius, length: z.length });
    if (z.bone.endsWith('L')) {
      out.push({
        zoneId: z.id, bone: `${z.bone.slice(0, -1)}R`,
        offset: [-z.offset[0], z.offset[1], z.offset[2]],
        radius: z.radius, length: z.length,
      });
    }
  }
  return out;
}

// ---- 相机环绕数学（纯函数，引擎与测试共用）----
export const ORBIT_LIMITS = Object.freeze({
  polarMin: 0.35, polarMax: 1.72, distMin: 1.6, distMax: 5.2,
});
export function clampOrbit(o) {
  return {
    azimuth: o.azimuth, // 360° 无限环绕不限幅
    polar: Math.min(ORBIT_LIMITS.polarMax, Math.max(ORBIT_LIMITS.polarMin, o.polar)),
    dist: Math.min(ORBIT_LIMITS.distMax, Math.max(ORBIT_LIMITS.distMin, o.dist)),
  };
}
export function orbitPosition(o, target = [0, 0.92, 0]) {
  const { azimuth, polar, dist } = clampOrbit(o);
  const sp = Math.sin(polar);
  return [
    target[0] + dist * sp * Math.sin(azimuth),
    target[1] + dist * Math.cos(polar),
    target[2] + dist * sp * Math.cos(azimuth),
  ];
}
/** 方位角归一到 [-π, π]，视角预设走最短路径转身。 */
export function shortestAzimuth(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d;
}
export const VIEW_PRESETS = Object.freeze([
  { id: 'front', label: '正面', azimuth: 0 },
  { id: 'side', label: '侧面', azimuth: Math.PI / 2 },
  { id: 'back', label: '背面', azimuth: Math.PI },
  { id: 'auto', label: '自动转', azimuth: null },
]);

// ---- 八形象 3D 变体（发色/发型/默认裙色；诚实口径：同骨架换装，
// 不是逐人建模的真人长相，自定义照片形象走 2D 保底不假装 3D）----
export const PERSONA_3D = Object.freeze({
  tangtang: { hair: 0x5a3421, hairStyle: 'long', dress: 0xf28bb4, skin: 0xf6c9a8, bow: true },
  xiaotao: { hair: 0x2b2118, hairStyle: 'long', dress: 0xf7a8b8, skin: 0xf6c9a8, bow: false },
  lanjie: { hair: 0x1d1410, hairStyle: 'wave', dress: 0x7a1f2b, skin: 0xf2c4a7, bow: false },
  shuangxu: { hair: 0x3a3f4a, hairStyle: 'straight', dress: 0x8fa8c8, skin: 0xf8d2b8, bow: false },
  nuanjie: { hair: 0x6b4026, hairStyle: 'wave', dress: 0xe8b07d, skin: 0xf2c4a7, bow: false },
  'tu-er': { hair: 0x191919, hairStyle: 'straight', dress: 0xf3ead8, skin: 0xf8d2b8, bow: false },
  'xiao-emo': { hair: 0x241a2e, hairStyle: 'long', dress: 0x3c2a4d, skin: 0xf0c8b0, bow: false },
  qingchun: { hair: 0x4a2c17, hairStyle: 'ponytail', dress: 0x9fd4a8, skin: 0xf6c9a8, bow: false },
});
export const persona3d = (id) => PERSONA_3D[id] || null;

// 3D 造型：真实网格件显隐/配色（不是生图），与 wardrobe id 对齐；
// swimsuit/sleepwear/tietie 在公开仓只做非露骨连衣裙变体，尺度
// 仍走贴贴包本地约定与用户模型，3D 本体不放露骨资产。
export const OUTFITS_3D = Object.freeze({
  daily: { top: null, skirt: 'pleated', hem: 0.62 },
  office: { top: 0xf5f2ec, skirt: 'pencil', hem: 0.58, skirtColor: 0x2e2a33 },
  dress: { top: null, skirt: 'gown', hem: 0.12 },
  sport: { top: 0xffffff, skirt: 'short', hem: 0.72, skirtColor: 0x3a6ea8 },
  summer: { top: null, skirt: 'pleated', hem: 0.66 },
  swimsuit: { top: null, skirt: 'short', hem: 0.70 },
  sleepwear: { top: null, skirt: 'gown', hem: 0.30 },
  tietie: { top: null, skirt: 'pleated', hem: 0.64 },
});
export const SCENES_3D = Object.freeze({
  bedroom: { bg: [0x2a1e2e, 0x57405e], floor: 0x4a3548, props: ['bed', 'lamp', 'plant'] },
  cafe: { bg: [0x3a2a1e, 0x8a6a4a], floor: 0x5e4630, props: ['table', 'lamp', 'plant'] },
  beach: { bg: [0x7ec8e8, 0xf2e2b8], floor: 0xe8d8a8, props: ['plant'] },
  office: { bg: [0x1c2438, 0x3c4c6e], floor: 0x2c3448, props: ['table', 'lamp'] },
  street: { bg: [0x2e3448, 0x6e7c9e], floor: 0x3c4258, props: ['lamp'] },
  fitting: { bg: [0x3e2c3a, 0x7c5a72], floor: 0x54404e, props: ['mirror', 'lamp'] },
  hotspring: { bg: [0x24404a, 0x5e8a94], floor: 0x3c5e66, props: ['plant'] },
  bar: { bg: [0x241428, 0x5e2c4a], floor: 0x38203a, props: ['table', 'lamp'] },
  'tietie-scene': { bg: [0x2e1830, 0x6e3a5e], floor: 0x482848, props: ['bed', 'lamp'] },
});
export const PROPS_3D = Object.freeze(['none', 'bow', 'necklace', 'glasses', 'hat', 'flowers', 'bag']);
