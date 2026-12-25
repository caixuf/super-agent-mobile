import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOUCH_ACTIONS, zonesFor, zonesCalibrated, touchTier, hitZone,
  createTouchState, evaluateTouch, stopTouch, resumeTouch, decayHeart, touchFacts,
} from '../src/modules/touch-interact.js';

test('糖糖部位图已校准 14 区，其它形象通用图明说未校准', () => {
  assert.equal(zonesFor('tangtang').length, 14);
  assert.equal(zonesCalibrated('tangtang'), true);
  assert.equal(zonesCalibrated('xiaotao'), false);
  assert.equal(zonesFor('xiaotao').length, 14);
});

test('命中：嘴唇小圈压过脸颊，背景不命中', () => {
  assert.equal(hitZone('tangtang', 52, 19.6).id, 'lips');
  assert.equal(hitZone('tangtang', 48, 36).id, 'chest');
  assert.equal(hitZone('tangtang', 5, 5), null);
});

test('档位：助理只摸头，暧昧开亲密，私密+抠只贴贴包档', () => {
  assert.equal(touchTier({ intimacy: 'assistant', tietieActive: true }), 0);
  assert.equal(touchTier({ intimacy: 'companion' }), 1);
  assert.equal(touchTier({ intimacy: 'companion', tietieActive: true }), 2);
  assert.equal(touchTier({ intimacy: 'companion', tietieActive: true, custom: true }), 1);
  const s = createTouchState();
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '摸', px: 50, py: 15, tier: 0 }).ok, true);
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '摸', px: 48, py: 36, tier: 0 }).reason, 'locked');
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '抠', px: 48, py: 53, tier: 1 }).reason, 'locked');
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '抠', px: 48, py: 53, tier: 2 }).ok, true);
});

test('动作全上且兼容表判假：头发不能抠、臀部能拍', () => {
  assert.deepEqual([...TOUCH_ACTIONS], ['摸', '揉', '捏', '亲', '舔', '抠', '抱', '拍']);
  const s = createTouchState();
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '抠', px: 50, py: 15, tier: 2 }).reason, 'incompatible');
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '拍', px: 42.5, py: 45.5, tier: 1 }).ok, true);
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '亲', px: 52, py: 19.6, tier: 1 }).ok, true);
});

test('心动/连击/停/回落状态机', () => {
  let s = createTouchState();
  const r1 = evaluateTouch(s, { personaId: 'tangtang', action: '亲', px: 52, py: 19.6, tier: 1, now: 0 });
  assert.equal(r1.combo, 1); assert.ok(r1.heart > 0);
  s = r1.nextState;
  const r2 = evaluateTouch(s, { personaId: 'tangtang', action: '亲', px: 52, py: 19.6, tier: 1, now: 1000 });
  assert.equal(r2.combo, 2); assert.ok(r2.heart > r1.heart);
  assert.equal(decayHeart(r2.nextState, 1000 + 8000).heart, r2.heart - 2);
  const stopped = stopTouch(r2.nextState);
  assert.equal(evaluateTouch(stopped, { personaId: 'tangtang', action: '摸', px: 50, py: 15, tier: 1 }).reason, 'stopped');
  assert.equal(evaluateTouch(resumeTouch(stopped), { personaId: 'tangtang', action: '摸', px: 50, py: 15, tier: 1 }).ok, true);
});

test('事件事实串只报动作部位连击', () => {
  const r = evaluateTouch(createTouchState(), { personaId: 'tangtang', action: '揉', px: 48, py: 36, tier: 1, gesture: 'hold' });
  const f = touchFacts(r.event);
  assert.match(f, /揉了你的胸前/);
  assert.match(f, /按住没松手/);
});

import {
  zonesForAzimuth, hitZoneAzimuth, coverRect, pointToImagePct, TANGTANG_VIEW_ZONES,
} from '../src/modules/touch-interact.js';

test('八视角逐张定位表：侧面手在身体上、背面无面部、侧面无私密处', () => {
  assert.equal(Object.keys(TANGTANG_VIEW_ZONES).length, 8);
  const side = zonesForAzimuth('tangtang', 90);
  assert.equal(side.find(z => z.id === 'hand').x, 49.6);
  assert.equal(side.some(z => z.id === 'private'), false);
  const back = zonesForAzimuth('tangtang', 180);
  for (const id of ['lips', 'cheek', 'ear', 'chest', 'private']) {
    assert.equal(back.some(z => z.id === id), false, id);
  }
  assert.equal(back.find(z => z.id === 'hip').x, 57.8);
  // 插值中段坐标在两角度之间
  const mid = zonesForAzimuth('tangtang', 22.5).find(z => z.id === 'hand');
  assert.ok(mid.x > 23.7 && mid.x < 65.5);
});

test('逐部位中心点必命中本部位（八角度全表）', () => {
  for (const [az, table] of Object.entries(TANGTANG_VIEW_ZONES)) {
    for (const [id, [x, y]] of Object.entries(table)) {
      const hit = hitZoneAzimuth('tangtang', x, y, Number(az));
      assert.ok(hit, `${az}° ${id} 落空`);
    }
  }
  assert.equal(hitZoneAzimuth('tangtang', 49.6, 55.5, 90).id, 'hand');
  assert.equal(hitZoneAzimuth('tangtang', 57.0, 17.0, 270).id, 'lips');
});

test('假阴性兜底：圈边缘外一点仍认最近部位，远离身体报背景', () => {
  // 正面手圈 (23.7,52.3) rx4.5，点在圈外 1.3 倍半径处
  assert.equal(hitZoneAzimuth('tangtang', 23.7 - 4.5 * 1.3, 52.3, 0).id, 'hand');
  assert.equal(hitZoneAzimuth('tangtang', 5, 5, 0), null);
  assert.equal(hitZoneAzimuth('tangtang', 95, 50, 0), null);
});

test('cover 换算：视角资产 880×1184 触点往返无偏', () => {
  const r = coverRect(1080, 2400, 880, 1184);
  // 图片中心点屏幕坐标
  const sx = r.left + 0.237 * r.width; const sy = r.top + 0.523 * r.height;
  const { px, py } = pointToImagePct(r, sx, sy);
  assert.ok(Math.abs(px - 23.7) < 0.01 && Math.abs(py - 52.3) < 0.01);
  // 旧 bug：用 hero 720×1280 算同一触点，px 偏到 15% 附近（手圈外）
  const wrong = coverRect(1080, 2400, 720, 1280);
  assert.ok(pointToImagePct(wrong, sx, sy).px < 17);
});
