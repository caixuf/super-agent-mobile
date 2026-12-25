import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZONES_3D, zoneColliders, clampOrbit, orbitPosition, shortestAzimuth,
  persona3d, OUTFITS_3D, SCENES_3D,
} from '../src/modules/avatar3d-zones.js';
import { evaluateTouch, createTouchState } from '../src/modules/touch-interact.js';
import { buildCharacter, BONES } from '../src/modules/avatar3d-model.js';
import * as THREE from '../assets/vendor/three.module.min.js';

test('3D 部位绑骨骼胶囊：覆盖现有部位口径，左右镜像', () => {
  const ids = ZONES_3D.map(z => z.id);
  for (const id of ['hair', 'lips', 'cheek', 'ear', 'neck', 'shoulder', 'chest',
    'waist', 'private', 'hip', 'hand', 'arm', 'thigh', 'calf', 'foot']) {
    assert.ok(ids.includes(id), `缺部位 ${id}`);
  }
  const boneNames = new Set(BONES.map(b => b[0]));
  for (const c of zoneColliders()) assert.ok(boneNames.has(c.bone), `胶囊骨骼不存在 ${c.bone}`);
  assert.ok(zoneColliders().length > ZONES_3D.length, '左右部位应镜像');
  // 私密处仍 tietie 档，公开面不降档
  assert.equal(ZONES_3D.find(z => z.id === 'private').tier, 2);
});

test('环绕数学：360° 背面可达，俯仰/距离钳制，最短路径转身', () => {
  const back = orbitPosition({ azimuth: Math.PI, polar: Math.PI / 2, dist: 3 });
  assert.ok(back[2] < -2.9, '背面相机应在人物后方');
  const side = orbitPosition({ azimuth: Math.PI / 2, polar: Math.PI / 2, dist: 3 });
  assert.ok(side[0] > 2.9, '侧面相机应在人物侧方');
  assert.equal(clampOrbit({ azimuth: 9, polar: 9, dist: 99 }).dist, 5.2);
  assert.ok(Math.abs(shortestAzimuth(3.0, -3.0) - (3.0 + (Math.PI * 2 - 6))) < 1e-9);
});

test('3D 命中走同一判定：档位锁/动作兼容/心动值', () => {
  const waist = ZONES_3D.find(z => z.id === 'waist');
  const locked = evaluateTouch(createTouchState(), {
    personaId: 'tangtang', action: '摸', tier: 0, zone: waist,
  });
  assert.equal(locked.ok, false); assert.equal(locked.reason, 'locked');
  const ok = evaluateTouch(createTouchState(), {
    personaId: 'tangtang', action: '抱', tier: 1, zone: waist,
  });
  assert.equal(ok.ok, true); assert.ok(ok.heart > 0);
  assert.equal(ok.event.zone, 'waist');
  const bad = evaluateTouch(createTouchState(), {
    personaId: 'tangtang', action: '抠', tier: 2, zone: waist,
  });
  assert.equal(bad.reason, 'incompatible');
});

test('参数化资产真建模：骨架/蒙皮/造型件/面数', () => {
  const c = buildCharacter(THREE, persona3d('tangtang'));
  assert.equal(c.stats.bones, BONES.length);
  assert.ok(c.stats.meshes >= 40, `网格件太少 ${c.stats.meshes}`);
  assert.ok(c.stats.tris > 20000, `面数太少 ${c.stats.tris}`);
  // 蒙皮权重归一
  let checked = 0;
  c.group.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const w = o.geometry.attributes.skinWeight;
    for (let i = 0; i < w.count; i += 97) {
      const sum = w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i);
      assert.ok(Math.abs(sum - 1) < 1e-4, `权重未归一 ${sum}`);
      checked += 1;
    }
  });
  assert.ok(checked > 50);
  // 造型真实切换（网格组显隐）
  c.setOutfit('dress'); assert.equal(c.outfit, 'dress');
  c.setOutfit('不存在'); assert.equal(c.outfit, 'daily');
  c.setProp('glasses'); assert.equal(c.prop, 'glasses');
  for (const id of Object.keys(OUTFITS_3D)) c.setOutfit(id);
  for (const id of Object.keys(SCENES_3D)) assert.ok(SCENES_3D[id].props.length >= 1);
});

test('骨骼胶囊 raycast：转到背面仍命中身体部位（非定死区域）', () => {
  const c = buildCharacter(THREE, persona3d('tangtang'));
  const colliders = [];
  for (const col of zoneColliders()) {
    const mesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(col.radius, col.length, 4, 10),
      new THREE.MeshBasicMaterial());
    mesh.position.set(...col.offset);
    mesh.userData.zoneId = col.zoneId;
    c.bones.get(col.bone).add(mesh);
    colliders.push(mesh);
  }
  c.group.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  // 正面射向腰部
  ray.set(new THREE.Vector3(0, 1.12, 3), new THREE.Vector3(0, 0, -1));
  let hits = ray.intersectObjects(colliders, false);
  assert.ok(hits.length && ['waist', 'chest', 'private'].includes(hits[0].object.userData.zoneId),
    `正面命中异常 ${hits[0]?.object.userData.zoneId}`);
  // 人物转身 180° 后从原方向射，仍命中身体（背面臀/腰）
  c.group.rotation.y = Math.PI;
  c.group.updateMatrixWorld(true);
  ray.set(new THREE.Vector3(0, 1.0, 3), new THREE.Vector3(0, 0, -1));
  hits = ray.intersectObjects(colliders, false);
  assert.ok(hits.length, '转身后应仍命中骨骼胶囊');
  // 挥手姿态：右臂抬起后手部胶囊跟随骨骼上移
  c.group.rotation.y = 0;
  const handBefore = new THREE.Vector3();
  c.bones.get('handR').getWorldPosition(handBefore);
  c.bones.get('upperArmR').rotation.z = -2.1;
  c.group.updateMatrixWorld(true);
  const handAfter = new THREE.Vector3();
  c.bones.get('handR').getWorldPosition(handAfter);
  assert.ok(handAfter.y > handBefore.y + 0.3, '手骨应随挥手抬起');
});

test('八形象有 3D 变体，自定义形象无资产走 2D 保底', () => {
  for (const id of ['tangtang', 'xiaotao', 'lanjie', 'shuangxu', 'nuanjie', 'tu-er', 'xiao-emo', 'qingchun']) {
    assert.ok(persona3d(id), `${id} 缺 3D 变体`);
  }
  assert.equal(persona3d('custom-xyz'), null);
});
