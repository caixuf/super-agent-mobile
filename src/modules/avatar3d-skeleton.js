// avatar3d-skeleton — 标准人形骨架（53 骨）+ 关节限位 + 姿态钳制
// 用户指令 2026-12-25「先做骨架嘛，关节要真实」。
// 骨架先行：骨盆-脊柱链-胸腔-脖子-头、锁骨-上臂-前臂-手-手指、髋-大腿-小腿-脚-脚趾。
// 关节轴向/活动范围按真人解剖近似：肘/膝铰链不反折，肩/髋球窝多轴有限位，
// 脊柱分段弯曲，颈转动限位，腕/踝限位。单位米，Y 上，Z 朝观察者（人物面向 +Z）。
// 角度约定：x=屈伸（正=向前屈），y=扭转，z=外展/侧弯（正=向左）。左右镜像由符号处理，
// 限位表给的是该关节在本约定下的合法区间；clampPose 把超限姿态钳回并报告钳制项。

const D = Math.PI / 180;

// [name, parent, bindPos[x,y,z], limits{x:[min,max],y:[..],z:[..]}]
const CORE = [
  ['Hips', null, [0, 0.96, 0], { x: [-30, 45], y: [-45, 45], z: [-25, 25] }],
  ['Spine', 'Hips', [0, 1.08, 0], { x: [-15, 25], y: [-15, 15], z: [-15, 15] }],
  ['Spine1', 'Spine', [0, 1.20, 0], { x: [-15, 25], y: [-15, 15], z: [-15, 15] }],
  ['Spine2', 'Spine1', [0, 1.32, 0], { x: [-20, 25], y: [-20, 20], z: [-18, 18] }],
  ['Neck', 'Spine2', [0, 1.47, 0.01], { x: [-25, 35], y: [-40, 40], z: [-25, 25] }],
  ['Head', 'Neck', [0, 1.56, 0.01], { x: [-30, 40], y: [-55, 55], z: [-35, 35] }],
  ['HeadTop', 'Head', [0, 1.76, 0.01], { x: [0, 0], y: [0, 0], z: [0, 0] }],
];

function armSide(s) { // s=+1 左, -1 右
  const S = s > 0 ? 'L' : 'R';
  const bones = [
    [`Shoulder${S}`, 'Spine2', [0.05 * s, 1.44, 0], { x: [-20, 20], y: [-15, 15], z: [-25, 15] }],
    [`UpperArm${S}`, `Shoulder${S}`, [0.20 * s, 1.42, 0], { x: [-60, 180], y: [-90, 90], z: s > 0 ? [-45, 180] : [-180, 45] }],
    // 肘：铰链，只许屈（x 正向屈曲），不反折（x<0 禁止），扭转/侧偏锁死
    [`ForeArm${S}`, `UpperArm${S}`, [0.40 * s, 1.28, 0], { x: [0, 145], y: [0, 0], z: [0, 0] }],
    [`Hand${S}`, `ForeArm${S}`, [0.56 * s, 1.15, 0], { x: [-70, 80], y: [-20, 20], z: [-35, 35] }],
  ];
  // 手指：每指 3 节，沿手方向（外下）展开，拇指偏前
  const dir = [0.78 * s, -0.63, 0]; // 手掌延伸方向（A-pose）
  const wrist = [0.56 * s, 1.15, 0];
  const fingers = [
    ['Thumb', 0.045, 0.035, 0.05], ['Index', 0.075, 0.02, 0.028], ['Middle', 0.085, 0, 0.01],
    ['Ring', 0.078, -0.02, 0.0], ['Pinky', 0.062, -0.038, -0.008],
  ];
  for (const [fname, len, spread, fwd] of fingers) {
    let parent = `Hand${S}`;
    let p = [wrist[0] + dir[0] * 0.07, wrist[1] + dir[1] * 0.07 + spread * 0.4, fwd];
    const seg = [0.42, 0.33, 0.25];
    for (let i = 1; i <= 3; i++) {
      const name = `${fname}${i}${S}`;
      bones.push([name, parent, [...p], { x: [0, i === 1 ? 90 : 110], y: [0, 0], z: [-12, 12] }]);
      p = [p[0] + dir[0] * len * seg[i - 1], p[1] + dir[1] * len * seg[i - 1] + spread * 0.25, p[2] + (fname === 'Thumb' ? -0.01 : 0)];
      parent = name;
    }
  }
  return bones;
}

function legSide(s) {
  const S = s > 0 ? 'L' : 'R';
  return [
    [`UpperLeg${S}`, 'Hips', [0.095 * s, 0.94, 0], { x: [-30, 120], y: [-45, 45], z: s > 0 ? [-30, 45] : [-45, 30] }],
    // 膝：铰链，只许向后屈（x 负），不反折（x>0 禁止）
    [`LowerLeg${S}`, `UpperLeg${S}`, [0.10 * s, 0.52, 0.01], { x: [-135, 0], y: [0, 0], z: [0, 0] }],
    [`Foot${S}`, `LowerLeg${S}`, [0.10 * s, 0.09, 0], { x: [-45, 25], y: [-15, 15], z: [-25, 25] }],
    [`ToeBase${S}`, `Foot${S}`, [0.10 * s, 0.045, 0.12], { x: [-40, 70], y: [0, 0], z: [0, 0] }],
  ];
}

export const BONES = [...CORE, ...armSide(1), ...armSide(-1), ...legSide(1), ...legSide(-1)]
  .map(([name, parent, pos, limits]) => ({ name, parent, pos, limits }));
export const BONE_MAP = Object.fromEntries(BONES.map((b) => [b.name, b]));
export const BONE_COUNT = BONES.length; // 53

// 姿态：{ boneName: [xDeg, yDeg, zDeg] } → 钳制到限位内，返回 { pose, clamped:[{bone,axis,want,got}] }
export function clampPose(pose = {}) {
  const out = {}; const clamped = [];
  for (const [name, rot] of Object.entries(pose)) {
    const bone = BONE_MAP[name];
    if (!bone) { clamped.push({ bone: name, axis: '*', want: rot, got: null, why: '未知骨骼' }); continue; }
    out[name] = rot.map((v, i) => {
      const axis = 'xyz'[i];
      const [lo, hi] = bone.limits[axis];
      const got = Math.max(lo, Math.min(hi, v));
      if (got !== v) clamped.push({ bone: name, axis, want: v, got, why: got === lo ? '低于下限' : '超过上限' });
      return got;
    });
  }
  return { pose: out, clamped };
}

// 标准姿态测试集（全部在限位内，clamp 应零钳制）
export const POSE_TESTS = {
  stand: {},
  wave: { UpperArmR: [10, 0, -118], ForeArmR: [18, 0, 0], HandR: [0, 0, -18], Head: [0, -12, 6] },
  headTilt: { Neck: [5, 18, 14], Head: [8, 22, 18] },
  turn: { Hips: [0, 38, 0], Spine: [0, 12, 0], Spine2: [0, 14, 0], Head: [0, -30, 0] },
  raiseArm: { UpperArmL: [5, 0, 118], ForeArmL: [8, 0, 0], UpperArmR: [5, 0, -118], ForeArmR: [8, 0, 0] },
  flexElbow: { UpperArmL: [25, 0, -8], ForeArmL: [125, 0, 0], UpperArmR: [25, 0, 8], ForeArmR: [125, 0, 0] },
  step: { UpperLegL: [55, 0, 0], LowerLegL: [-70, 0, 0], FootL: [15, 0, 0], UpperLegR: [-22, 0, 0], LowerLegR: [-8, 0, 0], UpperArmL: [-25, 0, 0], UpperArmR: [30, 0, 0], Spine2: [6, 8, 0] },
  bow: { Hips: [18, 0, 0], Spine: [16, 0, 0], Spine1: [16, 0, 0], Spine2: [14, 0, 0], Neck: [-12, 0, 0] },
};

// 前向运动学：给定姿态（度），算每骨世界位置。旋转顺序 YXZ 近似，绕关节本地轴。
function rotMat([xDeg, y, z]) {
  // x 屈曲为正=肢体向前（+Z）：数学上绕 X 轴取负角
  const x = -xDeg;
  const cx = Math.cos(x * D), sx = Math.sin(x * D), cy = Math.cos(y * D), sy = Math.sin(y * D), cz = Math.cos(z * D), sz = Math.sin(z * D);
  // R = Ry * Rx * Rz
  return [
    [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx],
    [cx * sz, cx * cz, -sx],
    [-sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx],
  ];
}
const mul = (A, B) => A.map((row, i) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
const apply = (M, v) => M.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);
const IDENT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function forwardKinematics(pose = {}) {
  const { pose: clamped } = clampPose(pose);
  const world = {};
  for (const bone of BONES) {
    const rot = clamped[bone.name] || [0, 0, 0];
    const local = rotMat(rot);
    if (!bone.parent) {
      world[bone.name] = { pos: [...bone.pos], mat: local };
    } else {
      const p = world[bone.parent];
      const offset = bone.pos.map((v, i) => v - BONE_MAP[bone.parent].pos[i]);
      const moved = apply(p.mat, offset);
      world[bone.name] = { pos: p.pos.map((v, i) => v + moved[i]), mat: mul(p.mat, local) };
    }
  }
  return world;
}

// 蒙皮权重：顶点到各骨段距离的平滑衰减（smoothstep），归一化。
// 关节处权重在相邻骨间渐变，避免塌陷/糖纸扭转；返回 top-4 影响骨。
export function skinWeights(point, world) {
  const scored = [];
  for (const bone of BONES) {
    if (!bone.parent) continue;
    const a = world[bone.parent].pos, b = world[bone.name].pos;
    const ab = b.map((v, i) => v - a[i]);
    const len2 = ab.reduce((s, v) => s + v * v, 0) || 1e-9;
    let t = point.reduce((s, v, i) => s + (v - a[i]) * ab[i], 0) / len2;
    t = Math.max(0, Math.min(1, t));
    const proj = a.map((v, i) => v + ab[i] * t);
    const dist = Math.hypot(...point.map((v, i) => v - proj[i]));
    const falloff = 0.16; // 影响半径（米）
    const w = dist >= falloff ? 0 : (1 - (dist / falloff) ** 2) ** 2;
    if (w > 0) scored.push({ bone: bone.name, w, t });
  }
  scored.sort((a, b) => b.w - a.w);
  const top = scored.slice(0, 4);
  const sum = top.reduce((s, x) => s + x.w, 0) || 1;
  return top.map((x) => ({ bone: x.bone, weight: x.w / sum }));
}

export function limitTable() {
  return BONES.map((b) => ({
    bone: b.name, parent: b.parent,
    x: b.limits.x, y: b.limits.y, z: b.limits.z,
  }));
}
