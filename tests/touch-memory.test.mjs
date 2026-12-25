import test from 'node:test';
import assert from 'node:assert/strict';
import { recordTouch, touchSummary, touchHook, clearTouchMemory } from '../src/modules/touch-memory.js';
import { createEmotionEngine } from '../src/modules/emotion.js';
import { wardrobeCacheStats, saveWardrobeImage, wardrobeImage, clearWardrobeCache, wardrobeViewSet, VIEW_IDS } from '../src/modules/wardrobe.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

test('互动记忆聚合+摘要回扣+钩子+可清', () => {
  const st = mem(); const now = Date.now();
  recordTouch(st, 'tangtang', { zone: 'hand', zoneLabel: '手', action: '摸', at: now });
  const r = recordTouch(st, 'tangtang', { zone: 'lips', zoneLabel: '嘴唇', action: '亲', tier: 1, prop: 'massager', propLabel: '按摩棒', at: now });
  assert.equal(r.total, 2); assert.ok(r.affection > 0);
  const sum = touchSummary(st, 'tangtang', now);
  assert.match(sum, /按摩棒亲了你的嘴唇/);
  assert.match(touchHook(st, 'tangtang', now).text, /嘴唇/);
  clearTouchMemory(st, 'tangtang');
  assert.equal(touchSummary(st, 'tangtang', now), '');
});

test('情绪 processTouch：好感涨、停回落', () => {
  const eng = createEmotionEngine({ storage: mem() });
  const a = eng.processTouch('tangtang', { action: '亲', tier: 1, prop: 'massager' });
  assert.ok(a.deltaAffinity > 0 && a.arousal > 0.1);
  const b = eng.processTouch('tangtang', { action: '停', stopped: true });
  assert.ok(b.deltaAffinity < 0);
});

test('换装缓存命中零生成口径：统计/八视角齐套/可清', () => {
  const st = mem();
  saveWardrobeImage(st, 'tangtang', 'summer|bedroom|massager', 'data:image/jpeg;base64,AAAA');
  assert.ok(wardrobeImage(st, 'tangtang', 'summer|bedroom|massager'));
  for (const id of VIEW_IDS) saveWardrobeImage(st, 'tangtang', `summer|bedroom|massager|view-${id}`, 'data:image/jpeg;base64,BBBB');
  assert.equal(Object.keys(wardrobeViewSet(st, 'tangtang', 'summer|bedroom|massager')).length, 8);
  assert.equal(wardrobeCacheStats(st).count, 9);
  clearWardrobeCache(st, 'tangtang');
  assert.equal(wardrobeCacheStats(st).count, 0);
});
