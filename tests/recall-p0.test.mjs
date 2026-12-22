import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankItems, temporalScore } from '../src/modules/recall.js';
import { actrNorm, reinforceCoactivation, coactStrength } from '../src/modules/synapse.js';
const NOW = 1_767_225_600_000, DAY = 86400e3; let seq = 0;
const item = (text, over = {}) => ({ id: 'p' + (++seq), text, kind: 'fact', source: 'manual',
  status: 'active', confidence: 0.8, cluster: null, created: NOW - 30 * DAY, updated: NOW - DAY,
  valid_from: NOW - 30 * DAY, valid_until: null, flags: [], vec: null, hits: 0, last_recalled: null, ...over });

test('ACT-R: 高频近期召回激活高，零 hits 为 0', () => {
  assert.equal(actrNorm(item('x'), NOW), 0);
  const hot = item('x', { hits: 30, last_recalled: NOW - DAY });
  const cold = item('x', { hits: 2, last_recalled: NOW - 300 * DAY, created: NOW - 400 * DAY });
  assert.ok(actrNorm(hot, NOW) > actrNorm(cold, NOW));
});
test('plasticity: 共激活强化封顶，candidate 不强化不复活', () => {
  const a = item('甲'), b = item('乙'), c = item('丙', { status: 'candidate' });
  for (let i = 0; i < 30; i++) reinforceCoactivation([a, b, c], [a.id, b.id, c.id]);
  assert.ok(a.synapse_w <= 1 && coactStrength(a, b.id) <= 1);
  assert.equal(c.synapse_w, undefined);
});
test('赫布扩散: 共激活邻居排序上升，candidate 邻居永不进召回', () => {
  const seed = item('用户喜欢喝冰美式咖啡', { hits: 20, last_recalled: NOW });
  const linked = item('咖啡豆是埃塞俄比亚产地', { coact: { [seed.id]: 20 } });
  seed.coact = { [linked.id]: 20 };
  const plain = item('咖啡杯是白色陶瓷材质');
  const cand = item('咖啡因摄入量记录', { status: 'candidate', coact: { [seed.id]: 20 } });
  const r = rankItems([seed, plain, linked, cand], '咖啡', null, { now: NOW, limit: 5 });
  assert.ok(!r.some((x) => x.id === cand.id));
  assert.ok(r.find((x) => x.id === linked.id).parts.hebbian > 0);
  assert.ok(r.findIndex((x) => x.id === linked.id) < r.findIndex((x) => x.id === plain.id));
});
test('双时态: 临过期降权，长效满分，过期零召回', () => {
  assert.equal(temporalScore(item('x'), NOW), 1);
  assert.ok(temporalScore(item('x', { valid_until: NOW + DAY }), NOW) < 0.5);
  const dying = item('用户本周出差去北京开会', { valid_until: NOW + DAY });
  const lasting = item('用户长期在上海工作生活', {});
  const r = rankItems([dying, lasting], '用户', null, { now: NOW });
  assert.equal(r[0].id, lasting.id);
  assert.equal(rankItems([item('用户已过期事项记录', { valid_until: NOW - 1 })], '过期', null, { now: NOW }).length, 0);
});
test('治理硬线: superseded/墓碑式 expired 即使高 synapse 零召回', () => {
  const dead = item('用户喜欢喝冰美式', { status: 'superseded', hits: 99, last_recalled: NOW, synapse_w: 1 });
  assert.equal(rankItems([dead], '冰美式', null, { now: NOW }).length, 0);
});
