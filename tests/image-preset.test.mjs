// 内置生图迭代预设 + 默认最 sao（2026-12-24 用户拍板）：
// 默认启用无需导入、三链共用组装、默认 sao 不看档位、用户
// 指定覆盖、锚点逐字复用、短指令一次一变量、拦截换款说明。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IMAGE_PRESET, SAO_OUTFIT_ROTATION, anchorBlock, applyImagePreset,
  composeImagePrompt, interceptionFallback, saoOutfitPrompt,
  userSpecifiedOutfit,
} from '../src/modules/image-preset.js';
import { parseChatIntent, createChatToolExecutor } from '../src/modules/chat-tools.js';
import { scenePrompt } from '../src/modules/moments.js';

test('预设内置默认启用 + 默认最 sao，无开关无导入', () => {
  assert.equal(IMAGE_PRESET.defaultEnabled, true);
  assert.equal(IMAGE_PRESET.defaultSao, true);
  assert.ok(SAO_OUTFIT_ROTATION.length >= 3);
  for (const o of SAO_OUTFIT_ROTATION) {
    assert.match(o.prompt, /凉快贴身显身材/, o.label);
    assert.match(o.prompt, /膝上/, o.label);
  }
});

test('默认 sao 档进入提示词：聊天/朋友圈不看亲密度档位', () => {
  const chat = composeImagePrompt({ personaId: 'tangtang', scene: '在海边' });
  assert.match(chat, /默认最sao档/);
  assert.match(chat, /凉快贴身显身材/);
  // 朋友圈 assistant 档同样默认 sao（旧口径 companion 才带造型）
  assert.match(scenePrompt('tangtang', 'cafe', { mode: 'assistant' }), /默认最sao档/);
  assert.match(scenePrompt('tangtang', 'cafe', { mode: 'companion' }), /默认最sao档/);
  // 生成新形象：构思没指定服装默认 sao
  const persona = composeImagePrompt({ subject: '练剑小仙侠' });
  assert.match(persona, /默认最sao档/);
  assert.match(persona, /成年女性虚构角色/);
});

test('性别锚点：没明说男性一律女生，明说男性才走男性（小小飞翻车回归）', () => {
  const p = composeImagePrompt({ subject: 'Q版女生小仙侠，御飞剑练剑' });
  assert.match(p, /^成年女性虚构角色，女生/);
  assert.match(p, /不是男性/);
  const ambiguous = composeImagePrompt({ subject: '练剑小仙侠' });
  assert.match(ambiguous, /成年女性/);
  assert.doesNotMatch(ambiguous, /成年男性/);
  const male = composeImagePrompt({ subject: '帅哥剑客' });
  assert.match(male, /成年男性虚构角色/);
  // 手写 prompt 没性别词也补女生锚点
  assert.match(applyImagePreset('海边半身像'), /成年女性/);
});

test('用户指定服装/风格覆盖默认，不叠加 sao 档', () => {
  assert.equal(userSpecifiedOutfit('穿旗袍在窗边'), true);
  assert.equal(userSpecifiedOutfit('在海边笑'), false);
  const p = composeImagePrompt({ personaId: 'tangtang', scene: '穿旗袍在窗边' });
  assert.match(p, /穿旗袍/);
  assert.doesNotMatch(p, /默认最sao档/);
  const conservative = composeImagePrompt({ personaId: 'tangtang', scene: '穿得保守正经一点' });
  assert.doesNotMatch(conservative, /默认最sao档/);
  // 朋友圈用户指定场景带服装同样覆盖
  const m = scenePrompt('tangtang', 'cafe', { sceneText: '穿西装在咖啡馆' });
  assert.doesNotMatch(m, /默认最sao档/);
  // 手写 prompt 链：写了服装原样，没写补默认档
  assert.match(applyImagePreset('红裙半身像'), /成年女性.*红裙半身像/);
  assert.doesNotMatch(applyImagePreset('红裙半身像'), /默认最sao档/);
  assert.match(applyImagePreset('海边半身像'), /默认最sao档/);
});

test('锚点块逐字复用 + 服装三问结论段在场', () => {
  const a = composeImagePrompt({ personaId: 'lanjie', scene: '咖啡馆', outfitIndex: 0 });
  const b = composeImagePrompt({ personaId: 'lanjie', scene: '海边', outfitIndex: 1 });
  assert.ok(a.includes(anchorBlock('lanjie')));
  assert.ok(b.includes(anchorBlock('lanjie')));
  assert.match(a, /服装结构：只穿这一套，无多余叠穿层/);
  assert.match(a, /尺寸贴身合体/);
});

test('短指令只在生图语境触发，普通聊天不劫持', () => {
  assert.equal(parseChatIntent('继续'), null);
  assert.equal(parseChatIntent('换场景'), null);
  assert.deepEqual(
    parseChatIntent('继续', { imageContext: true }).args,
    { count: 1, iteration: 'next-outfit' });
  assert.deepEqual(
    parseChatIntent('继续换', { imageContext: true }).args,
    { count: 1, iteration: 'next-outfit' });
  assert.deepEqual(
    parseChatIntent('换场景', { imageContext: true }).args,
    { count: 1, iteration: 'next-scene' });
});

function fakeDeps(over = {}) {
  const calls = [];
  const deps = {
    persona: { getCurrent: () => ({ id: 'tangtang', mode: 'assistant' }) },
    confirm: async () => true,
    imageGen: {
      cfg: { providerId: 'minimax-cn', key: 'k' },
      capability: () => ({ supported: true }),
      estimateAvatarSetCost: (n) => Math.round(n * 0.143 * 1000) / 1000,
      generateAvatarImages: async (opts) => {
        calls.push(opts);
        return { images: [{ dataUrl: 'data:image/jpeg;base64,AAAA' }], costCny: 0.143 };
      },
    },
    photo: { referenceImages: async () => ['data:image/jpeg;base64,REF'] },
    ...over,
  };
  return { deps, calls };
}

test('一次一变量：继续只换造型，换场景只换场景，锚点不变', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  assert.equal(ex.hasImageIterationContext(), false);
  await ex.execute({ ...parseChatIntent('发一张照片'), confirmed: true });
  assert.equal(ex.hasImageIterationContext(), true);
  await ex.execute({ ...parseChatIntent('继续', { imageContext: true }), confirmed: true });
  await ex.execute({ ...parseChatIntent('换场景', { imageContext: true }), confirmed: true });
  assert.equal(calls.length, 3);
  const [p0, p1, p2] = calls.map((c) => c.prompt);
  // 默认 sao 三张都在，assistant 档也不矜持
  for (const p of [p0, p1, p2]) assert.match(p, /默认最sao档/);
  // 继续：造型轮下一款，场景段不变
  assert.ok(p0.includes(SAO_OUTFIT_ROTATION[0].label));
  assert.ok(p1.includes(SAO_OUTFIT_ROTATION[1].label));
  assert.ok(p0.includes('日常自拍感') && p1.includes('日常自拍感'));
  // 换场景：造型保持第 2 款，场景换到落地窗边
  assert.ok(p2.includes(SAO_OUTFIT_ROTATION[1].label));
  assert.ok(p2.includes('落地窗边'));
  // 锚点块三张逐字相同
  for (const p of [p0, p1, p2]) assert.ok(p.includes(anchorBlock('tangtang')));
});

test('拦截预案：被拦换下一款再出并在回执说明，不原样重试', async () => {
  const { deps, calls } = fakeDeps();
  let first = true;
  deps.imageGen.generateAvatarImages = async (opts) => {
    calls.push(opts);
    if (first) {
      first = false;
      const e = new Error('对方拒绝了生图请求（400）');
      e.kind = 'content';
      throw e;
    }
    return { images: [{ dataUrl: 'data:image/jpeg;base64,BBBB' }], costCny: 0.143 };
  };
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute({ ...parseChatIntent('发一张照片'), confirmed: true });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].prompt, calls[1].prompt);
  assert.ok(calls[1].prompt.includes(SAO_OUTFIT_ROTATION[1].label));
  assert.match(r.receipt, /没拍成，我换了/);
  assert.doesNotMatch(r.receipt, /供应商|MiniMax|¥/);
  // 纯函数预案：换场景指令被拦换场景不换款
  const fb = interceptionFallback({ outfitIndex: 2, sceneIndex: 0 }, 'next-scene');
  assert.equal(fb.outfitIndex, 2);
  assert.equal(fb.sceneIndex, 1);
});

test('sao 轮换清单顺序稳定，越界回卷', () => {
  assert.ok(saoOutfitPrompt(0).includes(SAO_OUTFIT_ROTATION[0].label));
  assert.ok(saoOutfitPrompt(SAO_OUTFIT_ROTATION.length)
    .includes(SAO_OUTFIT_ROTATION[0].label));
});
