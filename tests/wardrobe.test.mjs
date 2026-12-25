import test from 'node:test';
import assert from 'node:assert/strict';
import { OUTFITS, outfitsForTier, outfitPrompt, wardrobeImage, saveWardrobeImage, currentOutfit, setCurrentOutfit } from '../src/modules/wardrobe.js';

test('换装档位：日常全开，泳装暧昧开，专属只贴贴包档', () => {
  assert.equal(outfitsForTier(0).find(o => o.id === 'daily').locked, false);
  assert.equal(outfitsForTier(0).find(o => o.id === 'swimsuit').locked, true);
  assert.equal(outfitsForTier(1).find(o => o.id === 'swimsuit').locked, false);
  assert.equal(outfitsForTier(1).find(o => o.id === 'tietie').locked, true);
  assert.equal(outfitsForTier(2).find(o => o.id === 'tietie').locked, false);
  assert.ok(OUTFITS.length >= 8);
});
test('换装 prompt 锁脸同姿势全身', () => {
  const p = outfitPrompt('tangtang', 'swimsuit');
  assert.match(p, /STRICTLY PRESERVE/);
  assert.match(p, /分体泳装/);
  assert.match(p, /完整全身/);
  assert.throws(() => outfitPrompt('tangtang', 'nope'));
});
test('造型图本机存取与当前造型', () => {
  const m = new Map();
  const st = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.equal(saveWardrobeImage(st, 'tangtang', 'dress', 'data:image/jpeg;base64,AAA'), true);
  assert.equal(wardrobeImage(st, 'tangtang', 'dress'), 'data:image/jpeg;base64,AAA');
  setCurrentOutfit(st, 'tangtang', 'dress');
  assert.equal(currentOutfit(st, 'tangtang'), 'dress');
  assert.equal(saveWardrobeImage(st, 'tangtang', 'dress', 'http://x'), false);
});
