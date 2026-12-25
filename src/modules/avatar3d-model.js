// avatar3d-model — 自研参数化预建模女性资产（2026-12-25）
// 背景：外部预建模资产（MakeHuman/MPFB CC0 等）本轮克隆触发执行
// 安全检查，按规则不使用其内容；改走我们自己的参数化建模：骨架 +
// 蒙皮权重 + 头发/裙装/脸部网格全部由本文件代码生成，随包分发
// 无第三方资产许可证问题。诚实口径：风格化真人比例 3D，不是
// 照片级真人、不是糖糖长相复刻；资产管线升级（图转 3D/建模）
// 见报告残差。手机只做 GPU 实时渲染，不现生成。
import { OUTFITS_3D } from './avatar3d-zones.js';

// 骨架定义：[name, parent, worldBindPos]（米，人物约 1.68m）
export const BONES = Object.freeze([
  ['hips', null, [0, 0.98, 0]],
  ['spine', 'hips', [0, 1.10, 0]],
  ['chest', 'spine', [0, 1.28, 0]],
  ['neck', 'chest', [0, 1.46, 0]],
  ['head', 'neck', [0, 1.54, 0]],
  ['upperArmL', 'chest', [0.20, 1.42, 0]],
  ['forearmL', 'upperArmL', [0.27, 1.17, 0]],
  ['handL', 'forearmL', [0.32, 0.94, 0]],
  ['upperArmR', 'chest', [-0.20, 1.42, 0]],
  ['forearmR', 'upperArmR', [-0.27, 1.17, 0]],
  ['handR', 'forearmR', [-0.32, 0.94, 0]],
  ['thighL', 'hips', [0.095, 0.96, 0]],
  ['shinL', 'thighL', [0.10, 0.53, 0]],
  ['footL', 'shinL', [0.10, 0.10, 0]],
  ['thighR', 'hips', [-0.095, 0.96, 0]],
  ['shinR', 'thighR', [-0.10, 0.53, 0]],
  ['footR', 'shinR', [-0.10, 0.10, 0]],
]);

export function buildCharacter(THREE, look) {
  const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({
    color, roughness: 0.62, metalness: 0.0, ...opts,
  });
  const skinMat = mat(look.skin, { roughness: 0.55 });
  const hairMat = mat(look.hair, { roughness: 0.48 });
  const dressMat = mat(look.dress, { roughness: 0.7 });
  const whiteMat = mat(0xffffff, { roughness: 0.35 });
  const darkMat = mat(0x2a1c14, { roughness: 0.3 });

  // ---- 骨架 ----
  const bones = new Map();
  const boneList = [];
  for (const [name, parent, pos] of BONES) {
    const b = new THREE.Bone();
    b.name = name;
    const pp = parent ? BONES.find(x => x[0] === parent)[2] : [0, 0, 0];
    b.position.set(pos[0] - pp[0], pos[1] - pp[1], pos[2] - pp[2]);
    if (parent) bones.get(parent).add(b);
    bones.set(name, b);
    boneList.push(b);
  }
  const boneIndex = new Map(boneList.map((b, i) => [b.name, i]));
  const skeleton = new THREE.Skeleton(boneList);

  const group = new THREE.Group();
  group.add(bones.get('hips'));
  let triCount = 0;
  const skinnedParts = [];

  // 蒙皮：geometry 已在 bind 世界坐标，skinFn(x,y,z)->[[bone,w],...]
  function addSkinned(geometry, material, skinFn, parent = group) {
    const pos = geometry.attributes.position;
    const idx = new Uint16Array(pos.count * 4);
    const wgt = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      const pairs = skinFn(pos.getX(i), pos.getY(i), pos.getZ(i)).slice(0, 4);
      let sum = 0;
      pairs.forEach(([name, w], k) => { idx[i * 4 + k] = boneIndex.get(name); wgt[i * 4 + k] = w; sum += w; });
      if (sum > 0) for (let k = 0; k < 4; k++) wgt[i * 4 + k] /= sum;
    }
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(idx, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(wgt, 4));
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    parent.add(mesh);
    skinnedParts.push(mesh);
    triCount += (geometry.index ? geometry.index.count : pos.count) / 3;
    return mesh;
  }
  const one = (name) => () => [[name, 1]];
  // 按高度在两骨间平滑过渡（y>=y1 全 a，y<=y0 全 b）
  const blendY = (a, b, y1, y0) => (x, y) => {
    const t = Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
    return [[a, t], [b, 1 - t]];
  };
  const torsoSkin = (x, y) => {
    if (y > 1.38) return blendY('neck', 'chest', 1.48, 1.38)(x, y);
    if (y > 1.16) return blendY('chest', 'spine', 1.30, 1.16)(x, y);
    return blendY('spine', 'hips', 1.12, 1.0)(x, y);
  };
  const skirtSkin = (x, y) => {
    const side = x >= 0 ? 'thighL' : 'thighR';
    const t = Math.min(0.35, Math.max(0, (1.02 - y) * 0.7));
    return [['hips', 1 - t], [side, t]];
  };

  // ---- 几何工具 ----
  function ellipsoid(rx, ry, rz, cx, cy, cz, seg = 24) {
    const g = new THREE.SphereGeometry(1, seg, Math.max(12, seg * 3 / 4 | 0));
    g.applyMatrix4(new THREE.Matrix4().makeScale(rx, ry, rz));
    g.translate(cx, cy, cz);
    return g;
  }
  function capsule(a, b, r1, r2, seg = 18) {
    const va = new THREE.Vector3(...a); const vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const rAvg = (r1 + r2) / 2;
    const g = new THREE.CapsuleGeometry(rAvg, len, 6, seg);
    // 沿本地 Y 收锥：顶 r1 底 r2（总高 len+2*rAvg，按比例缩放截面）
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, pos.getY(i) / (len + 2 * rAvg) + 0.5));
      const k = (r2 + (r1 - r2) * t) / rAvg;
      pos.setX(i, pos.getX(i) * k);
      pos.setZ(i, pos.getZ(i) * k);
    }
    g.computeVertexNormals();
    const dir = vb.clone().sub(va).normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.applyQuaternion(quat);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    return g;
  }
  function lathe(profile, scaleZ = 0.74, ripple = 0) {
    const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y));
    const g = new THREE.LatheGeometry(pts, 40);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i); const z = pos.getZ(i);
      if (ripple) {
        const ang = Math.atan2(z, x);
        const k = 1 + ripple * Math.sin(ang * 12);
        x *= k; pos.setZ(i, z * k * scaleZ);
      } else pos.setZ(i, z * scaleZ);
      pos.setX(i, x);
    }
    g.computeVertexNormals();
    return g;
  }

  // ---- 身体 ----
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R';
    addSkinned(capsule([s * 0.095, 1.0, 0], [s * 0.10, 0.56, 0], 0.074, 0.047), skinMat,
      blendY(`thigh${L}`, `shin${L}`, 0.62, 0.46));
    addSkinned(capsule([s * 0.10, 0.56, -0.005], [s * 0.10, 0.13, 0], 0.045, 0.028), skinMat,
      blendY(`shin${L}`, `foot${L}`, 0.20, 0.08));
    addSkinned(ellipsoid(0.042, 0.028, 0.105, s * 0.10, 0.035, 0.04), skinMat, one(`foot${L}`));
    // 手臂（A 姿微垂）
    addSkinned(capsule([s * 0.20, 1.43, 0], [s * 0.27, 1.18, 0.005], 0.043, 0.035), skinMat,
      blendY(`upperArm${L}`, `forearm${L}`, 1.24, 1.10));
    addSkinned(capsule([s * 0.27, 1.18, 0.005], [s * 0.32, 0.96, 0.01], 0.033, 0.026), skinMat,
      blendY(`forearm${L}`, `hand${L}`, 1.02, 0.90));
    addSkinned(ellipsoid(0.031, 0.056, 0.017, s * 0.325, 0.895, 0.012), skinMat, one(`hand${L}`));
    for (let f = 0; f < 4; f++) {
      addSkinned(capsule(
        [s * (0.312 + f * 0.009), 0.855, 0.014], [s * (0.310 + f * 0.009), 0.80, 0.016],
        0.0062, 0.0052, 8), skinMat, one(`hand${L}`));
    }
  }
  // 躯干 + 胸
  addSkinned(lathe([
    [0.13, 0.86], [0.162, 0.94], [0.166, 1.0], [0.128, 1.09], [0.132, 1.17],
    [0.152, 1.29], [0.148, 1.38], [0.105, 1.455], [0.05, 1.50],
  ]), skinMat, torsoSkin);
  for (const s of [1, -1]) {
    addSkinned(ellipsoid(0.054, 0.05, 0.04, s * 0.062, 1.308, 0.074), skinMat, one('chest'));
    addSkinned(ellipsoid(0.072, 0.07, 0.055, s * 0.082, 0.955, -0.085), skinMat, one('hips'));
  }
  addSkinned(capsule([0, 1.43, 0], [0, 1.57, 0], 0.043, 0.04), skinMat,
    blendY('head', 'neck', 1.56, 1.46));

  // 头：椭球 + 下巴收窄
  const headGeo = ellipsoid(0.098, 0.124, 0.105, 0, 1.648, 0, 32);
  {
    const pos = headGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < 1.63) {
        const t = Math.min(1, (1.63 - y) / 0.11);
        const k = 1 - 0.30 * t * t;
        pos.setX(i, pos.getX(i) * k);
        pos.setZ(i, pos.getZ(i) * (1 - 0.16 * t * t) + 0.008 * t);
      }
    }
    headGeo.computeVertexNormals();
  }
  addSkinned(headGeo, skinMat, one('head'));
  for (const s of [1, -1]) {
    addSkinned(ellipsoid(0.017, 0.03, 0.024, s * 0.097, 1.648, -0.002), skinMat, one('head'));
  }
  addSkinned(ellipsoid(0.015, 0.023, 0.02, 0, 1.626, 0.103), skinMat, one('head'));

  // 脸部细节挂 head 骨（本地坐标，眨眼可缩放眼部）
  const headBone = bones.get('head');
  const headLocal = (mesh, x, y, z) => { mesh.position.set(x, y - 1.54, z); headBone.add(mesh); return mesh; };
  const blinkMeshes = [];
  for (const s of [1, -1]) {
    const eye = new THREE.Group();
    const white = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), whiteMat);
    white.scale.set(0.018, 0.022, 0.012);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat(0x4a2a18, { roughness: 0.25 }));
    iris.scale.set(0.010, 0.0125, 0.006); iris.position.z = 0.009;
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), darkMat);
    pupil.scale.set(0.0055, 0.0075, 0.003); pupil.position.z = 0.014;
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff }));
    shine.position.set(0.004, 0.006, 0.016);
    const lash = new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.0032, 6, 20, Math.PI * 0.95), darkMat);
    lash.position.set(0, 0.004, 0.010); lash.rotation.z = Math.PI * 0.03;
    eye.add(white, iris, pupil, shine, lash);
    headLocal(eye, s * 0.037, 1.668, 0.093);
    blinkMeshes.push(eye);
    const brow = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0038, 6, 18, Math.PI * 0.75), hairMat);
    brow.rotation.z = Math.PI * 0.12; brow.rotation.y = s * 0.25;
    headLocal(brow, s * 0.038, 1.706, 0.096);
    const blush = new THREE.Mesh(new THREE.CircleGeometry(0.021, 16),
      new THREE.MeshBasicMaterial({ color: 0xf49ac1, transparent: true, opacity: 0.45 }));
    blush.rotation.y = s * 0.55;
    headLocal(blush, s * 0.058, 1.622, 0.082);
  }
  const lipMat = mat(0xd96a7e, { roughness: 0.4 });
  const lipTop = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), lipMat);
  lipTop.scale.set(0.025, 0.0095, 0.011); headLocal(lipTop, 0, 1.588, 0.094);
  const lipBot = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), lipMat);
  lipBot.scale.set(0.019, 0.009, 0.010); headLocal(lipBot, 0, 1.575, 0.092);

  // ---- 头发 ----
  addSkinned(ellipsoid(0.109, 0.13, 0.116, 0, 1.692, -0.026, 32), hairMat, one('head'));
  addSkinned(ellipsoid(0.096, 0.048, 0.05, 0, 1.73, 0.068), hairMat, one('head')); // 刘海
  const hairSkin = (x, y) => (y > 1.34 ? [['head', 1]] : blendY('head', 'chest', 1.40, 1.18)(x, y));
  if (look.hairStyle === 'ponytail') {
    addSkinned(capsule([0, 1.80, -0.09], [0.02, 1.24, -0.16], 0.045, 0.026), hairMat, hairSkin);
  } else {
    const len = look.hairStyle === 'straight' ? 0.46 : 0.40;
    addSkinned(ellipsoid(0.128, len, 0.058, 0, 1.70 - len, -0.118), hairMat, hairSkin);
    if (look.hairStyle === 'wave') {
      for (const s of [1, -1]) {
        addSkinned(ellipsoid(0.055, 0.30, 0.045, s * 0.105, 1.36, -0.07), hairMat, hairSkin);
      }
    }
  }
  for (const s of [1, -1]) { // 侧边发束垂到胸前
    addSkinned(capsule([s * 0.103, 1.68, 0.025], [s * 0.115, 1.34, 0.048], 0.027, 0.016), hairMat, hairSkin);
  }

  // ---- 造型（真实网格件显隐）----
  const outfitGroups = new Map();
  function outfitGroup(id) {
    const g = new THREE.Group();
    g.visible = false;
    group.add(g);
    outfitGroups.set(id, g);
    return g;
  }
  function bodice(parent, material, topY = 1.435, botY = 1.03) {
    addSkinned(lathe([
      [0.168, botY], [0.133, 1.10], [0.138, 1.18], [0.162, 1.30], [0.154, 1.38],
      [0.112, topY], [0.062, topY + 0.035],
    ], 0.76), material, torsoSkin, parent);
    for (const s of [1, -1]) {
      addSkinned(ellipsoid(0.058, 0.054, 0.042, s * 0.062, 1.308, 0.078), material, one('chest'), parent);
    }
  }
  function skirt(parent, material, kind, hem) {
    const profile = kind === 'gown'
      ? [[0.175, 1.08], [0.20, 0.88], [0.26, 0.55], [0.335, hem + 0.06], [0.35, hem]]
      : kind === 'pencil'
        ? [[0.175, 1.08], [0.178, 0.92], [0.16, 0.74], [0.148, hem]]
        : kind === 'short'
          ? [[0.175, 1.08], [0.19, 0.90], [0.205, hem]]
          : [[0.175, 1.08], [0.20, 0.92], [0.255, 0.76], [0.30, hem]];
    addSkinned(lathe([...profile].reverse(), 0.78, kind === 'pleated' ? 0.05 : 0.012), material, skirtSkin, parent);
  }
  function sleeves(parent, material, full) {
    for (const s of [1, -1]) {
      const L = s > 0 ? 'L' : 'R';
      addSkinned(capsule([s * 0.20, 1.445, 0], [s * (full ? 0.32 : 0.245), full ? 0.98 : 1.28, 0.008],
        0.052, full ? 0.034 : 0.044), material,
        full ? blendY(`upperArm${L}`, `forearm${L}`, 1.24, 1.10) : one(`upperArm${L}`), parent);
    }
  }
  function shoes(parent, material, heel = true) {
    for (const s of [1, -1]) {
      const L = s > 0 ? 'L' : 'R';
      addSkinned(ellipsoid(0.046, 0.03, 0.115, s * 0.10, 0.032, 0.045), material, one(`foot${L}`), parent);
      if (heel) {
        const g = new THREE.BoxGeometry(0.03, 0.07, 0.03);
        g.translate(s * 0.10, 0.035, -0.032);
        addSkinned(g, material, one(`foot${L}`), parent);
      }
    }
  }
  const altDress = (hex) => mat(hex, { roughness: 0.7 });
  for (const [id, spec] of Object.entries(OUTFITS_3D)) {
    const g = outfitGroup(id);
    const main = spec.top ? altDress(spec.top) : dressMat;
    const skirtMat = spec.skirtColor ? altDress(spec.skirtColor) : dressMat;
    bodice(g, main, id === 'dress' || id === 'summer' ? 1.40 : 1.435);
    skirt(g, skirtMat, spec.skirt, spec.hem);
    if (id === 'daily') sleeves(g, dressMat, false);
    if (id === 'office') sleeves(g, main, true);
    if (id === 'sport') sleeves(g, main, false);
    shoes(g, id === 'sport' ? whiteMat : id === 'office' ? darkMat : dressMat, id !== 'sport');
  }

  // ---- 道具（挂骨骼）----
  const propGroups = new Map();
  function propGroup(id) {
    const g = new THREE.Group(); g.visible = false; propGroups.set(id, g); return g;
  }
  { // 蝴蝶结
    const g = propGroup('bow');
    const bowMat = mat(0xf28bb4, { roughness: 0.6 });
    for (const s of [1, -1]) {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), bowMat);
      wing.scale.set(0.052, 0.032, 0.018);
      wing.position.set(s * 0.05, 0, 0); wing.rotation.z = s * 0.5;
      g.add(wing);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 10), bowMat);
    g.add(knot);
    g.position.set(0.055, 1.80 - 1.54, 0.03);
    headBone.add(g);
  }
  { // 项链
    const g = propGroup('necklace');
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.0035, 8, 32),
      mat(0xd8b25e, { roughness: 0.3, metalness: 0.7 }));
    chain.rotation.x = Math.PI / 2 - 0.35;
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.011, 12, 10),
      mat(0xf28bb4, { roughness: 0.2 }));
    gem.position.set(0, -0.055, 0.035);
    g.add(chain, gem);
    g.position.set(0, 1.455 - 1.28, 0.01);
    bones.get('chest').add(g);
  }
  { // 眼镜
    const g = propGroup('glasses');
    for (const s of [1, -1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0028, 6, 24), darkMat);
      ring.position.set(s * 0.038, 0, 0);
      g.add(ring);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.003, 0.003), darkMat);
    g.add(bridge);
    g.position.set(0, 1.668 - 1.54, 0.108);
    headBone.add(g);
  }
  { // 帽子
    const g = propGroup('hat');
    const hatMat = mat(0xf3ead8, { roughness: 0.8 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.008, 32), hatMat);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.105, 0.09, 32), hatMat);
    top.position.y = 0.045;
    g.add(brim, top);
    g.position.set(0, 1.775 - 1.54, -0.01);
    g.rotation.z = 0.08;
    headBone.add(g);
  }
  { // 花束（右手）
    const g = propGroup('flowers');
    const stemMat = mat(0x4a7a4a, { roughness: 0.8 });
    const colors = [0xf28bb4, 0xffffff, 0xf6c453, 0xe86a7e, 0xc9a0dc];
    colors.forEach((c, i) => {
      const a = (i / colors.length) * Math.PI * 2;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.22, 6), stemMat);
      stem.position.set(Math.cos(a) * 0.02, 0.05, Math.sin(a) * 0.02);
      stem.rotation.z = Math.cos(a) * 0.25; stem.rotation.x = Math.sin(a) * 0.25;
      const bloom = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), mat(c, { roughness: 0.6 }));
      bloom.position.set(Math.cos(a) * 0.045, 0.17, Math.sin(a) * 0.045);
      g.add(stem, bloom);
    });
    g.position.set(0, -0.05, 0.03);
    bones.get('handR').add(g);
  }
  { // 包包（左手）
    const g = propGroup('bag');
    const bagMat = mat(0x8a4a5e, { roughness: 0.55 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.055), bagMat);
    body.position.y = -0.17;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.007, 8, 24, Math.PI), bagMat);
    handle.position.y = -0.105;
    g.add(body, handle);
    g.position.set(0.01, -0.04, 0.02);
    bones.get('handL').add(g);
  }

  // 全部蒙皮网格绑定同一骨架
  group.updateMatrixWorld(true);
  for (const mesh of skinnedParts) mesh.bind(skeleton);

  let currentOutfit = 'daily';
  let currentProp = look.bow ? 'bow' : 'none';
  function setOutfit(id) {
    if (!outfitGroups.has(id)) id = 'daily';
    currentOutfit = id;
    for (const [k, g] of outfitGroups) g.visible = k === id;
  }
  function setProp(id) {
    currentProp = id;
    for (const [k, g] of propGroups) g.visible = k === id;
  }
  setOutfit('daily');
  setProp(currentProp);

  return {
    group, bones, blinkMeshes, setOutfit, setProp,
    get outfit() { return currentOutfit; },
    get prop() { return currentProp; },
    stats: { meshes: skinnedParts.length, tris: Math.round(triCount), bones: boneList.length },
  };
}
