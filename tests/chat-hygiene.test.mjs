// 真机缺陷钉子（2026-12-22）：括号场景词「（语气缓和…）
// （快速浏览屏幕）」+ 同一段购物幻觉复读。卫生层确定性兜底：
// 剥舞台指示、段内/跨轮复读去重、历史清洗、覆盖尾巴补齐、
// 抽取接地闸。正常括注/加粗/用户原话一律不动。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stripStageDirections, dedupeRepeatedText, cleanAssistantText,
  cleanHistoryForModel, isStageDirection,
} from '../src/modules/chat-hygiene.js';
import {
  defaultSystemPrompt, effectiveSystemPrompt, setSystemPromptOverride,
  getSystemPromptOverride, systemPromptOverrideStatus, STYLE_TAIL,
} from '../src/modules/system-prompt.js';
import { configureExtraction, extractByLLM } from '../src/modules/extraction.js';

function fakeStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
  };
}

test('剥括号舞台指示：语气/浏览屏幕/星号动作，正常括注不动', () => {
  assert.equal(
    stripStageDirections('（语气缓和下来）好啦，不逗你了。（快速浏览屏幕）你刚说的我都记着呢。'),
    '好啦，不逗你了。你刚说的我都记着呢。');
  assert.equal(stripStageDirections('*笑着凑近*再说一遍嘛'), '再说一遍嘛');
  assert.equal(stripStageDirections('【害羞】别这样啦'), '别这样啦');
  assert.equal(stripStageDirections('（笑）你真坏'), '你真坏');
  // 正常括注/价格/加粗/带句读的括注是正文，不剥
  assert.equal(stripStageDirections('图片已经不在手机本地了（可能被删除或淘汰），重新发一张吧。'),
    '图片已经不在手机本地了（可能被删除或淘汰），重新发一张吧。');
  assert.equal(stripStageDirections('这件 99 元（包邮），**重点**是明天到。'),
    '这件 99 元（包邮），**重点**是明天到。');
  assert.equal(stripStageDirections('他说（我明天来。别忘了），我记下了。'),
    '他说（我明天来。别忘了），我记下了。');
  assert.equal(isStageDirection('快速浏览屏幕'), true);
  assert.equal(isStageDirection('可能被删除或淘汰'), false);
});

test('段内复读去重：整段/整句重复只留一份，短句不动', () => {
  const shopping = '唐伯虎那家店的自动飞机杯在打折，我帮你加购物车了，记得付款哦。';
  assert.equal(dedupeRepeatedText(`${shopping}\n${shopping}`), shopping);
  assert.equal(dedupeRepeatedText(`${shopping}${shopping}`), shopping);
  assert.equal(dedupeRepeatedText('好呀好呀，嗯嗯，就这么定了。'), '好呀好呀，嗯嗯，就这么定了。');
  assert.equal(cleanAssistantText(`（语气软下来）${shopping}\n${shopping}`), shopping);
});

test('历史清洗：助理舞台指示剥掉、跨轮整段复读不进、用户原样', () => {
  const shopping = '唐伯虎那家店的自动飞机杯在打折，我帮你加购物车了，记得付款哦。';
  const out = cleanHistoryForModel([
    { role: 'user', content: '（小声）你听见没' },
    { role: 'assistant', content: `（快速浏览屏幕）${shopping}` },
    { role: 'user', content: '你在说啥' },
    { role: 'assistant', content: shopping },
    { role: 'assistant', content: '（沉默）' },
    { role: 'user', content: '继续' },
  ]);
  assert.deepEqual(out.map(m => m.content), [
    '（小声）你听见没', shopping, '你在说啥', '继续',
  ]);
});

test('覆盖缺说话规则：生效自动补尾巴，存的文本不改，状态可检测', () => {
  const storage = fakeStorage();
  setSystemPromptOverride('你是小桃，甜甜的。', storage);
  const eff = effectiveSystemPrompt('人设', storage);
  assert.ok(eff.startsWith('你是小桃，甜甜的。'));
  assert.ok(eff.includes(STYLE_TAIL));
  assert.equal(getSystemPromptOverride(storage), '你是小桃，甜甜的。');
  assert.deepEqual(systemPromptOverrideStatus(storage),
    { hasOverride: true, missingStyleRule: true, frozenDefaultLike: false });
  // 自带规则的覆盖不重复补尾巴，缺内置技能段时补技能段
  const s2 = fakeStorage();
  setSystemPromptOverride(`你是小桃。${STYLE_TAIL}`, s2);
  const eff2 = effectiveSystemPrompt('人设', s2);
  assert.ok(eff2.startsWith(`你是小桃。${STYLE_TAIL}`));
  assert.ok(eff2.includes('连接信号'));
  assert.equal(systemPromptOverrideStatus(s2).missingStyleRule, false);
});

test('保存与默认一字不差 = 恢复默认，不冻结快照；旧快照可检测', () => {
  const storage = fakeStorage();
  const def = defaultSystemPrompt('你是小桃。');
  setSystemPromptOverride('旧自定义', storage);
  const saved = setSystemPromptOverride(def, storage, 'xiaotao', def);
  assert.equal(saved, '');
  assert.equal(getSystemPromptOverride(storage), '');
  assert.equal(effectiveSystemPrompt('你是小桃。', storage), def);
  // 旧版默认快照（带固定段、缺新规则）被标 frozenDefaultLike
  const old = '你是小桃。\n记忆：你本地记住的关于用户的事会随对话附在后面，自然用上。\n'
    + '工具：用户在聊天里说换形象，系统会直接执行并回执。';
  setSystemPromptOverride(old, storage);
  const st = systemPromptOverrideStatus(storage);
  assert.equal(st.frozenDefaultLike, true);
  assert.equal(st.missingStyleRule, true);
  assert.ok(effectiveSystemPrompt('人设', storage).includes(STYLE_TAIL));
});

test('抽取接地闸：只在助理回复里的购物幻觉不进记忆，用户事实照抽', async () => {
  configureExtraction({
    chat: async () => JSON.stringify([
      '用户想买唐伯虎家的自动飞机杯',
      '用户喜欢喝冰美式',
    ]),
  });
  const out = await extractByLLM('我喜欢喝冰美式，今天好累',
    '好呀，唐伯虎家的自动飞机杯在打折，你想买的话我帮你加购物车。');
  assert.deepEqual(out, ['用户喜欢喝冰美式']);
  configureExtraction(null);
});

test('假成功后闸（2026-12-23 P1）：模型仿写生图回执/谎称发好被拦，正常聊天不动', async () => {
  const { guardFakeToolReceipt } = await import('../src/modules/chat-hygiene.js');
  const fake = '换好了，日常装在咖啡馆里，好看吗？（MiniMax 生图 1 张，约 ¥0.025）';
  const out = guardFakeToolReceipt(fake, '再发一张，换日常装在咖啡馆里');
  assert.doesNotMatch(out, /¥0\.025|换好了/);
  assert.match(out, /没真发|没发出来/);
  const fakeMoments = guardFakeToolReceipt('朋友圈发好啦，去看看吧', '发个朋友圈吧，换个场景');
  assert.match(fakeMoments, /没真发|没发出去/);
  // 正常聊天/报价讨论不动
  assert.equal(guardFakeToolReceipt('嗯，我在呢，过来靠会儿', '在吗'), '嗯，我在呢，过来靠会儿');
  assert.equal(
    guardFakeToolReceipt('生图大概一毛多一张，你确认了我再发', '发照片贵吗'),
    '生图大概一毛多一张，你确认了我再发');
  // 系统提示词明说她的朋友圈+不许编回执，旧覆盖自动补尾巴
  const def = defaultSystemPrompt('你是糖糖。');
  assert.match(def, /她的朋友圈/);
  assert.match(def, /不是微信朋友圈|不要说自己没有朋友圈/);
  assert.match(def, /没真发|不许编|别仿写/);
  const storage = fakeStorage();
  setSystemPromptOverride('你是小桃。（不写括号旁白，一条消息说完不分段）', storage);
  assert.ok(effectiveSystemPrompt('人设', storage).includes(STYLE_TAIL));
});

test('假派单/假刷视频后闸：没真调工具不许说已派已刷，真调了放行', async () => {
  const { guardFakeToolReceipt } = await import('../src/modules/chat-hygiene.js');
  assert.match(guardFakeToolReceipt('已派给后台了，办好喊你', '帮我刷抖音', []), /没派出去/);
  assert.match(guardFakeToolReceipt('抖音打开了，正在刷呢', '刷抖音', []), /没真操作/);
  assert.equal(guardFakeToolReceipt('已派给后台了，办好喊你', '查代码', ['delegate_task']),
    '已派给后台了，办好喊你');
  assert.equal(guardFakeToolReceipt('抖音打开了，刷了3条', '刷抖音', ['phone_open_link', 'phone_swipe']),
    '抖音打开了，刷了3条');
  assert.match(guardFakeToolReceipt('记下了，到点我提醒你', '提醒我周五交材料', []), /还没真记上/);
  assert.equal(guardFakeToolReceipt('记下了，到点我提醒你', '提醒我周五9点交材料', ['set_reminder']),
    '记下了，到点我提醒你');
  assert.equal(guardFakeToolReceipt('还没真记上，几点提醒你', '提醒我周五交材料', []),
    '还没真记上，几点提醒你');
});
