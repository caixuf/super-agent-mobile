import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BONES, BONE_COUNT, clampPose, forwardKinematics, POSE_TESTS, skinWeights } from '../src/modules/avatar3d-skeleton.js';

test('53 骨标准人形：脊柱链/锁骨/手指/脚趾齐全', () => {
  assert.equal(BONE_COUNT, 53);
  const names = new Set(BONES.map((b) => b.name));
  for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'ShoulderL', 'UpperArmR', 'ForeArmL', 'HandR',
    'Thumb3L', 'Index3R', 'Middle3L', 'Ring3R', 'Pinky3L', 'UpperLegL', 'LowerLegR', 'FootL', 'ToeBaseR']) {
    assert.ok(names.has(n), n);
  }
  for (const b of BONES) if (b.parent) assert.ok(names.has(b.parent), `${b.name} parent`);
});

test('铰链关节不反折：肘/膝超限被钳制并报告', () => {
  const { pose, clamped } = clampPose({ ForeArmL: [-40, 30, 0], LowerLegR: [50, 0, 0] });
  assert.equal(pose.ForeArmL[0], 0);
  assert.equal(pose.ForeArmL[1], 0);
  assert.equal(pose.LowerLegR[0], 0);
  assert.equal(clamped.length, 3);
});

test('球窝/脊柱/颈限位：肩髋多轴有限位，头转不过头', () => {
  const { pose } = clampPose({ UpperArmL: [270, 180, -270], Head: [0, 120, 0], Spine: [90, 0, 0] });
  assert.deepEqual(pose.UpperArmL, [180, 90, -45]);
  assert.equal(pose.Head[1], 55);
  assert.equal(pose.Spine[0], 25);
});

test('标准姿态集全部在限位内且 FK 无 NaN、身高合理', () => {
  for (const [name, pose] of Object.entries(POSE_TESTS)) {
    assert.equal(clampPose(pose).clamped.length, 0, name);
    const w = forwardKinematics(pose);
    for (const [bone, v] of Object.entries(w)) {
      assert.ok(v.pos.every(Number.isFinite), `${name}/${bone}`);
    }
  }
  const stand = forwardKinematics({});
  assert.ok(stand.HeadTop.pos[1] > 1.7 && stand.HeadTop.pos[1] < 1.85);
  assert.ok(Math.abs(stand.HandL.pos[0] + stand.HandR.pos[0]) < 1e-9, '左右对称');
});

test('挥手姿态右手举过头顶，屈肘前臂向前，迈步左膝前抬', () => {
  const wave = forwardKinematics(POSE_TESTS.wave);
  assert.ok(wave.HandR.pos[1] > wave.Head.pos[1], `wave hand y=${wave.HandR.pos[1]}`);
  const flex = forwardKinematics(POSE_TESTS.flexElbow);
  assert.ok(flex.HandL.pos[2] > 0.12, `flex hand z=${flex.HandL.pos[2]}`);
  const step = forwardKinematics(POSE_TESTS.step);
  assert.ok(step.LowerLegL.pos[2] > 0.2, `step knee z=${step.LowerLegL.pos[2]}`);
});

test('蒙皮权重归一化且关节处多骨渐变（不塌陷）', () => {
  const w = forwardKinematics(POSE_TESTS.flexElbow);
  const elbow = w.ForeArmL.pos;
  const weights = skinWeights(elbow, w);
  assert.ok(weights.length >= 2, '肘关节应多骨影响');
  assert.ok(Math.abs(weights.reduce((s, x) => s + x.weight, 0) - 1) < 1e-9);
});
