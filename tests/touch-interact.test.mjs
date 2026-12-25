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
  assert.equal(evaluateTouch(s, { personaId: 'tangtang', action: '拍', px: 59, py: 54, tier: 1 }).ok, true);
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
