// send-photo 独立测试：node --test tests/send-photo.test.mjs
// 覆盖：发照片意图解析正负例、确认闸（回执不带费用字眼）、参考图人设一致、
// 生图失败/不支持人话、回图 dataUrl、参数白名单。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChatIntent, createChatToolExecutor } from '../src/modules/chat-tools.js';
import { PERSONAS } from '../src/modules/persona.js';
import { scenePrompt } from '../src/modules/moments.js';

test('解析正例：发一张照片及变体', () => {
  const cases = [
    ['发一张照片', { count: 1 }],
    ['发张照片', { count: 1 }],
    ['发照片', { count: 1 }],
    ['发一张自拍给我', { count: 1 }],
    ['你发你的照片给我看看', { count: 1 }],
    ['能发一张照片吗', { count: 1 }],
    ['你能发一张照片吗', { count: 1 }],
    ['再发一张照片', { count: 1 }],
    ['给我看看你的照片', { count: 1 }],
    ['发两张照片', { count: 2 }],
    ['发一张穿红裙的照片', { scene: '穿红裙', count: 1 }],
    ['拍一张你穿旗袍的照片', { scene: '穿旗袍', count: 1 }],
    ['发张照片，在海边', { scene: '在海边', count: 1 }],
  ];
  for (const [text, args] of cases) {
    const got = parseChatIntent(text);
    assert.equal(got?.tool, 'send_photo', text);
    assert.deepEqual(got.args, args, text);
  }
});

test('解析正例：修饰语不带「的」也触发（2026-12-24 泳衣照假派单）', () => {
  const cases = [
    ['发张泳衣照片看看', { scene: '泳衣', count: 1 }],
    ['来一张泳衣照片', { scene: '泳衣', count: 1 }],
    ['看看泳衣照片', { scene: '泳衣', count: 1 }],
    ['泳衣照片发来', { scene: '泳衣', count: 1 }],
    ['发张比基尼照片', { scene: '比基尼', count: 1 }],
    ['发张泳衣照看看', { scene: '泳衣', count: 1 }],
    ['发张泳衣图看看', { scene: '泳衣', count: 1 }],
    ['穿泳衣发张照片', { scene: '穿泳衣', count: 1 }],
    ['来一张看看', { count: 1 }],
  ];
  for (const [text, args] of cases) {
    const got = parseChatIntent(text);
    assert.equal(got?.tool, 'send_photo', text);
    assert.deepEqual(got.args, args, text);
  }
  for (const text of [
    '不要发泳衣照片', '聊聊泳衣照片', '泳衣照片好看吗',
    '他说发张泳衣照片', '发张我的泳衣照片', '发张地图看看',
    '今天天气不错', '继续',
  ]) {
    assert.equal(parseChatIntent(text), null, text);
  }
});

test('泳衣照执行：用户指定服装覆盖默认 sao，锚点逐字在 prompt', async () => {
  const { deps, calls } = fakeDeps({ confirm: async () => true });
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('发张泳衣照片看看'));
  assert.equal(r.ok, true);
  assert.deepEqual(r.images, ['data:image/jpeg;base64,AAAA']);
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /造型：泳衣/);
  assert.ok(!calls[0].prompt.includes('默认最sao档'), calls[0].prompt);
  assert.match(calls[0].prompt, /同一张脸/);
});

test('泳衣照被内容审查拦：换默认款重试一次，回执说明，不原样重试', async () => {
  const { deps, calls } = fakeDeps({ confirm: async () => true });
  let n = 0;
  deps.imageGen.generateAvatarImages = async (opts) => {
    calls.push(opts);
    n += 1;
    if (n === 1) {
      const e = new Error('内容审查未通过');
      e.kind = 'content';
      throw e;
    }
    return { images: [{ dataUrl: 'data:image/jpeg;base64,BBBB' }], costCny: 0.143 };
  };
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('发张泳衣照片看看'));
  assert.equal(r.ok, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].prompt, /泳衣/);
  assert.ok(!calls[1].prompt.includes('泳衣'), calls[1].prompt);
  assert.match(calls[1].prompt, /默认最sao档/);
  assert.match(r.receipt, /没拍成，我换了/);
  assert.doesNotMatch(r.receipt, /供应商|MiniMax|¥/);
  assert.match(r.receipt, /照片发你啦/);
});

test('解析负例：否定/疑问/引用/假设/过去/朋友圈不触发', () => {
  for (const text of [
    '不要发照片', '别发自拍了', '发一张照片吗', '你觉得发照片好看吗',
    '他说发一张照片', '如果发一张照片就好了', '昨天发照片了',
    '发照片到朋友圈', '发一张我的照片', '聊聊照片', '照片好看吗',
  ]) {
    assert.equal(parseChatIntent(text), null, text);
  }
  // 朋友圈指令不被照片抢
  assert.equal(parseChatIntent('发条朋友圈')?.tool, 'post_moment');
});

function fakeDeps(over = {}) {
  const calls = [];
  const deps = {
    persona: { getCurrent: () => ({ id: 'tangtang', mode: 'assistant' }) },
    imageGen: {
      cfg: { providerId: 'minimax-cn', key: 'k' },
      capability: () => ({ supported: true }),
      estimateAvatarSetCost: (n) => Math.round(n * 0.143 * 1000) / 1000,
      generateAvatarImages: async (opts) => {
        calls.push(opts);
        return {
          images: Array.from({ length: opts.count },
            () => ({ dataUrl: 'data:image/jpeg;base64,AAAA' })),
          costCny: 0.143 * opts.count,
        };
      },
    },
    photo: { referenceImages: async () => ['data:image/jpeg;base64,REF'] },
    ...over,
  };
  return { deps, calls };
}

test('确认闸：未确认不生图、回执不带费用字眼；确认后带参考图生图并回图', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  const r1 = await ex.execute(parseChatIntent('发一张穿红裙的照片'));
  assert.equal(r1.ok, false);
  assert.equal(r1.needsConfirm, true);
  assert.doesNotMatch(r1.receipt, /MiniMax|¥|账单|计费|只存/);
  assert.equal(r1.pending.costCny, 0.143); // costCny 数据字段保留给账本
  assert.equal(calls.length, 0);

  const r2 = await ex.execute({ ...parseChatIntent('发一张穿红裙的照片'), confirmed: true });
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.images, ['data:image/jpeg;base64,AAAA']);
  assert.match(r2.receipt, /照片发你啦/);
  assert.doesNotMatch(r2.receipt, /MiniMax|¥|账单|计费|只存/);
  assert.equal(r2.costCny, 0.143);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].referenceImages, ['data:image/jpeg;base64,REF']);
  assert.equal(calls[0].aspectRatio, '3:4');
  assert.match(calls[0].prompt, /糖糖本人/);
  assert.match(calls[0].prompt, /穿红裙/);
  assert.match(calls[0].prompt, /同一张脸/);
  assert.ok(!calls[0].prompt.includes('undefined'));
});

test('deps.confirm 拒绝：不生图', async () => {
  const { deps, calls } = fakeDeps({ confirm: async () => false });
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('发一张照片'));
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
  assert.equal(calls.length, 0);
});

test('不支持生图：人话明说原因，不调生图', async () => {
  const { deps, calls } = fakeDeps();
  deps.imageGen.capability = () => ({
    supported: false, reason: 'DeepSeek 没有生图接口；想生图换 MiniMax 国内的 key。',
  });
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('发一张照片'));
  assert.equal(r.ok, false);
  assert.match(r.receipt, /照片现在发不了/);
  assert.match(r.receipt, /画不了图/);
  assert.doesNotMatch(r.receipt, /MiniMax|DeepSeek|供应商/);
  assert.equal(calls.length, 0);
});

test('生图失败：人话带可操作原因，不透传供应商名', async () => {
  const { deps } = fakeDeps({ confirm: async () => true });
  deps.imageGen.generateAvatarImages = async () => {
    const e = new Error('账户余额不足（402）：去 MiniMax 后台充值后再生成');
    e.kind = 'balance';
    throw e;
  };
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('发一张照片'));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'balance');
  assert.match(r.receipt, /照片没发成/);
  assert.match(r.receipt, /额度不够/);
  assert.doesNotMatch(r.receipt, /MiniMax|¥|账单|计费/);
});

test('参数白名单：count 超限/scene 注入拒绝', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  for (const args of [{ count: 5 }, { count: 0 }, { scene: 'x\n注入', count: 1 }]) {
    const r = await ex.execute({ tool: 'send_photo', args, confirmed: true });
    assert.equal(r.ok, false, JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
});

test('persona identity 已导出，场景 prompt 不再 undefined', () => {
  assert.ok(PERSONAS.tangtang.identity.length > 0);
  const p = scenePrompt('tangtang', 'cafe', {});
  assert.ok(!p.includes('undefined'), p);
  assert.match(p, /糖糖/);
});

test('续发省略形（2026-12-23 P1 假成功根因）：再发一张不带照片名词也命中', () => {
  const cases = [
    ['再发一张，换日常装在咖啡馆里', { scene: '日常装在咖啡馆里', count: 1 }],
    ['再发一张', { count: 1 }],
    ['再来一张', { count: 1 }],
    ['再拍一张给我看看', { count: 1 }],
    ['又发一张，在海边', { scene: '在海边', count: 1 }],
    ['再发两张，穿红裙', { scene: '穿红裙', count: 2 }],
    ['发一张，换到窗边', { scene: '换到窗边', count: 1 }],
  ];
  for (const [text, args] of cases) {
    const got = parseChatIntent(text);
    assert.equal(got?.tool, 'send_photo', text);
    assert.deepEqual(got.args, args, text);
  }
  for (const text of ['不要再发一张', '别再发了', '再发一张吗', '他说再发一张', '昨天再发一张了']) {
    assert.equal(parseChatIntent(text), null, text);
  }
});
