// avatar3d-engine — 3D 互动引擎（three.js 0.180.0 本地 vendor 懒加载）
// 360° 环绕/俯仰/双指缩放、骨骼胶囊 raycast 部位命中、自主动作
// （呼吸/眨眼/视线跟随/随机挥手歪头小跳转圈）、场景道具组、fps 读数。
// 台词不在引擎：命中事件回调组件层走 BYOK 大模型，禁模板。
import { buildCharacter } from './avatar3d-model.js';
import {
  zoneColliders, zone3dById, clampOrbit, orbitPosition, shortestAzimuth,
  SCENES_3D, persona3d,
} from './avatar3d-zones.js';
// 53 骨真骨架（关节限位/姿态钳制）：3D 入口禁用期间先接线保可达，
// 真资产接入时姿态一律过 clampPose，不许绕过限位。
import { BONE_COUNT, clampPose } from './avatar3d-skeleton.js';

let threePromise = null;
function loadThree() {
  if (!threePromise) threePromise = import('../vendor/three.module.min.js');
  return threePromise;
}

export async function mountAvatar3d(container, {
  personaId, outfit = 'daily', scene = 'bedroom', prop = null,
  reducedMotion = false, onZoneTap = null, onFps = null,
} = {}) {
  const look = persona3d(personaId);
  if (!look) throw new Error('该形象暂无 3D 资产，走 2D 保底');
  const THREE = await loadThree();

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  container.append(renderer.domElement);
  renderer.domElement.className = 'touch__canvas3d';
  renderer.domElement.setAttribute('aria-label', '3D 形象，拖动环绕观看，点她身上互动');

  const scene3d = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
  const orbit = { azimuth: 0.25, polar: 1.32, dist: 3.1 };
  let orbitGoal = null;
  let autoRotate = false;

  // 灯光：主光+补光+轮廓光，人物不阴间
  scene3d.add(new THREE.HemisphereLight(0xfff2e6, 0x4a3a52, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(2.2, 3.4, 2.6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -1.2; key.shadow.camera.right = 1.2;
  key.shadow.camera.top = 2.2; key.shadow.camera.bottom = -0.2;
  scene3d.add(key);
  const rim = new THREE.DirectionalLight(0xf2b8d0, 1.1);
  rim.position.set(-2.4, 2.2, -2.6);
  scene3d.add(rim);
  const fill = new THREE.PointLight(0xffe4ee, 12, 9);
  fill.position.set(0, 1.7, 2.4);
  scene3d.add(fill);

  // 地面 + 背景渐变大球
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x4a3548, roughness: 0.9 });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3.2, 48), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene3d.add(floor);
  const bgMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x57405e) },
      bottom: { value: new THREE.Color(0x2a1e2e) },
    },
    vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP;'
      + 'void main(){ float t=smoothstep(-4.0,5.0,vP.y); gl_FragColor=vec4(mix(bottom,top,t),1.0); }',
  });
  scene3d.add(new THREE.Mesh(new THREE.SphereGeometry(14, 24, 16), bgMat));

  // 场景道具组（沙发/床/桌/灯/绿植/镜子，程序化家具）
  const propGroups = {};
  function box(w, h, d, color, x, y, z, rough = 0.85) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color, roughness: rough }));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  function makeSceneProps() {
    const bed = new THREE.Group();
    bed.add(box(1.5, 0.32, 2.2, 0x8a5a72, -1.35, 0.22, -1.1));
    bed.add(box(1.5, 0.85, 0.12, 0x6e4258, -1.35, 0.55, -2.15));
    bed.add(box(0.62, 0.14, 0.4, 0xf6e8ee, -1.6, 0.45, -1.85));
    bed.add(box(0.62, 0.14, 0.4, 0xf2d8e4, -1.08, 0.45, -1.85));
    const table = new THREE.Group();
    table.add(box(1.15, 0.05, 0.62, 0x7a5a42, 1.25, 0.72, -0.95));
    for (const [x, z] of [[0.78, -1.18], [1.72, -1.18], [0.78, -0.72], [1.72, -0.72]]) {
      table.add(box(0.05, 0.72, 0.05, 0x5e4630, x, 0.36, z));
    }
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.035, 0.09, 16),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
    cup.position.set(1.05, 0.79, -0.95); table.add(cup);
    const lamp = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, 1.5, 10),
      new THREE.MeshStandardMaterial({ color: 0x3a3238, roughness: 0.5 }));
    pole.position.set(1.45, 0.75, -1.55);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 0.26, 20, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xffd9a8, roughness: 0.8, side: THREE.DoubleSide,
        emissive: 0xffb36b, emissiveIntensity: 0.55,
      }));
    shade.position.set(1.45, 1.56, -1.55);
    lamp.add(pole, shade);
    const plant = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.3, 16),
      new THREE.MeshStandardMaterial({ color: 0xb06a4a, roughness: 0.85 }));
    pot.position.set(-1.5, 0.15, -0.55);
    plant.add(pot);
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4a8a5a, roughness: 0.8 });
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), leafMat);
      const a = (i / 7) * Math.PI * 2;
      leaf.scale.set(0.05, 0.34, 0.02);
      leaf.position.set(-1.5 + Math.cos(a) * 0.09, 0.62, -0.55 + Math.sin(a) * 0.09);
      leaf.rotation.z = Math.cos(a) * 0.55; leaf.rotation.x = -Math.sin(a) * 0.55;
      plant.add(leaf);
    }
    const mirror = new THREE.Group();
    mirror.add(box(0.78, 1.8, 0.05, 0xc9a86a, -1.25, 0.95, -1.35));
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 1.68),
      new THREE.MeshStandardMaterial({ color: 0xbdd4e2, roughness: 0.12, metalness: 0.65 }));
    glass.position.set(-1.25, 0.95, -1.32);
    mirror.add(glass);
    return { bed, table, lamp, plant, mirror };
  }
  Object.assign(propGroups, makeSceneProps());
  for (const g of Object.values(propGroups)) { g.visible = false; scene3d.add(g); }

  function setScene(id) {
    const spec = SCENES_3D[id] || SCENES_3D.bedroom;
    bgMat.uniforms.bottom.value.set(spec.bg[0]);
    bgMat.uniforms.top.value.set(spec.bg[1]);
    floorMat.color.set(spec.floor);
    for (const [k, g] of Object.entries(propGroups)) g.visible = spec.props.includes(k);
  }

  // 人物 + 骨骼胶囊碰撞体（不可见，挂骨骼跟随身体）
  const character = buildCharacter(THREE, look);
  scene3d.add(character.group);
  character.setOutfit(outfit);
  if (prop) character.setProp(prop);
  setScene(scene);

  const colliderMat = new THREE.MeshBasicMaterial({ visible: false });
  const colliders = [];
  for (const c of zoneColliders()) {
    const geo = new THREE.CapsuleGeometry(c.radius, c.length, 4, 10);
    const mesh = new THREE.Mesh(geo, colliderMat);
    mesh.position.set(c.offset[0], c.offset[1], c.offset[2]);
    mesh.userData.zoneId = c.zoneId;
    character.bones.get(c.bone).add(mesh);
    colliders.push(mesh);
  }
  const raycaster = new THREE.Raycaster();

  function resize() {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(container);

  // ---- 手势：拖动环绕 / 双指缩放 / 点按部位（位移消歧）----
  const pointers = new Map();
  let downAt = 0; let downPos = null; let pinchDist = 0;
  let gaze = { x: 0, y: 0 };
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { downAt = performance.now(); downPos = { x: e.clientX, y: e.clientY }; }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    el.setPointerCapture?.(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    const r = container.getBoundingClientRect();
    gaze = {
      x: ((e.clientX - r.left) / r.width - 0.5) * 2,
      y: ((e.clientY - r.top) / r.height - 0.5) * 2,
    };
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x; const dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      orbit.azimuth -= dx * 0.008;
      orbit.polar -= dy * 0.005;
      Object.assign(orbit, clampOrbit(orbit));
      orbitGoal = null;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0) orbit.dist *= pinchDist / d;
      pinchDist = d;
      Object.assign(orbit, clampOrbit(orbit));
    }
  });
  function endPointer(e) {
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (!wasSingle || !downPos) return;
    const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
    const held = performance.now() - downAt;
    downPos = null;
    if (moved > 14) return; // 拖动环绕不算点部位
    const r = container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(colliders, false);
    const zone = hits.length ? zone3dById(hits[0].object.userData.zoneId) : null;
    onZoneTap?.({
      zone,
      gesture: held > 450 ? 'hold' : 'tap',
      clientX: e.clientX, clientY: e.clientY,
    });
    if (zone) reactPose(zone.id);
  }
  el.addEventListener('pointerup', endPointer);
  el.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    orbit.dist *= e.deltaY > 0 ? 1.09 : 0.92;
    Object.assign(orbit, clampOrbit(orbit));
  }, { passive: false });

  // ---- 自主动作 + 反应动作（骨骼程序动画）----
  const bones = character.bones;
  const baseRot = new Map([...bones.entries()].map(([k, b]) => [k, b.rotation.clone()]));
  let react = null; // {kind, t0}
  let idleAction = null;
  let nextIdleAt = performance.now() + 3500;
  let blinkAt = performance.now() + 1800;
  let blinkPhase = 0;
  const IDLE_KINDS = ['wave', 'tilt', 'hop', 'turn'];
  function reactPose(zoneId) {
    const kind = zoneId === 'hair' || zoneId === 'cheek' ? 'tilt'
      : zoneId === 'hand' || zoneId === 'arm' ? 'wave'
        : zoneId === 'waist' || zoneId === 'hip' ? 'hop' : 'shy';
    react = { kind, t0: performance.now() };
  }
  const ease = (t) => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
  function applyPose(now, t) {
    for (const [k, b] of bones) b.rotation.copy(baseRot.get(k));
    character.group.position.y = 0;
    character.group.rotation.y = 0;
    if (reducedMotion) return;
    // 呼吸：胸腔微起伏 + 肩微动
    const breath = Math.sin(t * 1.7) * 0.012;
    bones.get('chest').rotation.x += breath;
    bones.get('spine').rotation.x += breath * 0.5;
    bones.get('upperArmL').rotation.z += breath * 0.6;
    bones.get('upperArmR').rotation.z -= breath * 0.6;
    // 视线/头跟随指针（头滞后平滑在 gaze 本身由事件驱动）
    bones.get('head').rotation.y += gaze.x * 0.28;
    bones.get('head').rotation.x += gaze.y * 0.14;
    bones.get('neck').rotation.y += gaze.x * 0.10;
    // 眨眼
    if (now > blinkAt) { blinkPhase = 1; blinkAt = now + 2200 + Math.random() * 3300; }
    if (blinkPhase > 0) {
      blinkPhase = Math.max(0, blinkPhase - 0.14);
      const s = 1 - Math.sin(blinkPhase * Math.PI) * 0.92;
      for (const eye of character.blinkMeshes) eye.scale.y = s;
    }
    // 随机自主动作
    if (!idleAction && now > nextIdleAt && !react) {
      idleAction = { kind: IDLE_KINDS[Math.random() * IDLE_KINDS.length | 0], t0: now };
    }
    const act = react || idleAction;
    if (act) {
      const dur = act.kind === 'turn' ? 1600 : 1200;
      const p = (now - act.t0) / dur;
      if (p >= 1) {
        if (react === act) react = null;
        if (idleAction === act) { idleAction = null; nextIdleAt = now + 4000 + Math.random() * 4000; }
      } else {
        const e = ease(p);
        if (act.kind === 'wave') {
          bones.get('upperArmR').rotation.z -= e * 2.15;
          bones.get('forearmR').rotation.z -= Math.sin(p * Math.PI * 4) * 0.45 * e;
        } else if (act.kind === 'tilt') {
          bones.get('head').rotation.z += e * 0.30;
          bones.get('neck').rotation.z += e * 0.12;
        } else if (act.kind === 'hop') {
          character.group.position.y = Math.sin(p * Math.PI) * 0.075;
          bones.get('upperArmL').rotation.z += e * 0.7;
          bones.get('upperArmR').rotation.z -= e * 0.7;
        } else if (act.kind === 'turn') {
          character.group.rotation.y = p * Math.PI * 2;
        } else if (act.kind === 'shy') {
          bones.get('head').rotation.x += e * 0.22;
          bones.get('head').rotation.z += e * 0.14;
          bones.get('upperArmL').rotation.x -= e * 0.5;
          bones.get('upperArmR').rotation.x -= e * 0.5;
        }
      }
    }
  }

  let raf = 0; let destroyed = false;
  let frames = 0; let fpsAt = performance.now();
  function loop(now) {
    if (destroyed) return;
    raf = requestAnimationFrame(loop);
    if (autoRotate && !reducedMotion) orbit.azimuth += 0.006;
    if (orbitGoal !== null) {
      orbit.azimuth += (orbitGoal - orbit.azimuth) * 0.09;
      if (Math.abs(orbitGoal - orbit.azimuth) < 0.004) orbitGoal = null;
    }
    const [cx, cy, cz] = orbitPosition(orbit);
    camera.position.set(cx, cy, cz);
    camera.lookAt(0, 0.92, 0);
    applyPose(now, now / 1000);
    renderer.render(scene3d, camera);
    frames += 1;
    if (now - fpsAt >= 1000) {
      onFps?.(Math.round(frames * 1000 / (now - fpsAt)));
      frames = 0; fpsAt = now;
    }
  }
  raf = requestAnimationFrame(loop);

  return {
    setOutfit: (id) => character.setOutfit(id),
    setScene,
    setProp: (id) => character.setProp(id),
    setView(azimuth) {
      if (azimuth === null) { autoRotate = !autoRotate; return autoRotate; }
      autoRotate = false;
      orbitGoal = shortestAzimuth(orbit.azimuth, azimuth);
      return false;
    },
    get autoRotate() { return autoRotate; },
    stats: character.stats,
    skeleton: { boneCount: BONE_COUNT, clampPose },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      renderer.dispose();
      el.remove();
    },
  };
}
