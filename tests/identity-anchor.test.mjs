// 形象固定化（identity-anchor）：锚点优先级、身份子句、
// 发照片/朋友圈 prompt 不漂移接线。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDENTITY_ANCHORS, anchorCandidates, anchorDescriptor,
  composeIdentityPrompt, identityClause, COOL_OUTFIT_PRESETS, coolOutfitFor, coolVideoPrompt,
} from '../src/modules/identity-anchor.js';
import { ASSISTANT_PRESETS } from '../src/modules/avatar.js';
import { scenePrompt } from '../src/modules/moments.js';

test('八形象都有视觉锚点描述', () => {
  for (const p of ASSISTANT_PRESETS) {
    assert.ok(IDENTITY_ANCHORS[p.id], p.id);
    assert.ok(anchorDescriptor(p.id).length > 8);
  }
});

test('锚点候选：预设双锚 hero+avatar，不串别人', () => {
  const refs = anchorCandidates('tangtang', null);
  assert.deepEqual(refs, [
    'assets/presets/tangtang-hero.jpg',
    'assets/presets/tangtang-avatar.jpg',
  ]);
  // 当前是小桃时给糖糖取锚，不带小桃的脸
  const cur = { presetId: 'xiaotao', src: 'data:image/jpeg;base64,XT', heroSrc: 'assets/xiaotao-card-crop.jpg' };
  assert.ok(!anchorCandidates('tangtang', cur).some((s) => s.includes('XT')));
});

test('锚点候选：自定义/生成图 canonical 优先', () => {
  const cur = { presetId: 'xiaotao', src: 'data:image/jpeg;base64,CUSTOM', heroSrc: 'data:image/jpeg;base64,CUSTOM' };
  const refs = anchorCandidates('xiaotao', cur);
  assert.equal(refs[0], 'data:image/jpeg;base64,CUSTOM');
  assert.ok(refs.length <= 2);
});

test('身份子句：有参考图强约束，无参考图描述锚定', () => {
  const strong = identityClause('tangtang', { hasReference: true });
  assert.match(strong, /STRICTLY PRESERVE/);
  assert.match(strong, /蝴蝶结/);
  assert.match(strong, /绝不换脸/);
  const weak = identityClause('tangtang', { hasReference: false });
  assert.doesNotMatch(weak, /STRICTLY PRESERVE/);
  assert.match(weak, /粉色百褶短裙/);
});

test('composeIdentityPrompt 前置子句+负面后缀，不重复前置', () => {
  const p = composeIdentityPrompt('lanjie', '咖啡馆里捧着咖啡', { hasReference: true });
  assert.ok(p.startsWith('STRICTLY PRESERVE'));
  assert.match(p, /咖啡馆里捧着咖啡/);
  assert.match(p, /避免：换脸/);
  assert.equal(composeIdentityPrompt('lanjie', p, { hasReference: true }), p);
});

test('朋友圈 scenePrompt 带身份子句与标志配饰', () => {
  const p = scenePrompt('tangtang', 'cafe', {});
  assert.match(p, /STRICTLY PRESERVE/);
  assert.match(p, /糖糖本人/);
  assert.match(p, /蝴蝶结/);
  const noRef = scenePrompt('tangtang', 'cafe', { hasReference: false });
  assert.doesNotMatch(noRef, /STRICTLY PRESERVE/);
  assert.match(noRef, /人物形象固定为/);
});

test('八形象夏日穿搭造型预设齐（无审查触发词） + 朋友圈默认最sao不看档位', () => {
  for (const p of ASSISTANT_PRESETS) assert.ok(COOL_OUTFIT_PRESETS[p.id], p.id);
  assert.match(coolOutfitFor('tangtang'), /夏日/);
  for (const p of ASSISTANT_PRESETS) assert.doesNotMatch(COOL_OUTFIT_PRESETS[p.id], /吊带|露肩|丝袜|清凉|魅惑|肌肤/, p.id);
  // 2026-12-24 用户拍板 app 默认最 sao：两档都带默认 sao 造型
  assert.match(scenePrompt('tangtang', 'cafe', { mode: 'companion' }), /默认最sao档/);
  assert.match(scenePrompt('tangtang', 'cafe', { mode: 'assistant' }), /默认最sao档/);
  assert.match(coolVideoPrompt('xiaotao'), /造型：/);
  assert.match(coolVideoPrompt('xiaotao'), /9:16/);
});
