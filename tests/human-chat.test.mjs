// human-chat：短句连发拆分/随机停顿/模板腔量化（2026-12-25
// 用户「聊天一大堆很固定、人话好 low」）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  splitBubbles, burstDelays, stockPhraseHits, isSeriousRequest, chatMetrics,
} from '../src/modules/human-chat.js';
import { HUMAN_CHAT_STYLE } from '../src/modules/system-prompt.js';
import { COMPANION_CORE, PERSONAS } from '../src/modules/persona.js';

test('闲聊拆短气泡：换行优先、句读其次，内容不丢', () => {
  assert.deepEqual(splitBubbles('又加班啊\n先躺会儿\n饭吃了没'),
    ['又加班啊', '先躺会儿', '饭吃了没']);
  const b = splitBubbles('刚回来就躺下了，今天这会开得我头疼。你呢，吃了没？');
  assert.ok(b.length >= 2 && b.every((x) => [...x].length <= 32));
  assert.equal(b.join('').replace(/\s/g, ''),
    '刚回来就躺下了，今天这会开得我头疼。你呢，吃了没？'.replace(/\s/g, ''));
  assert.deepEqual(splitBubbles('嗯'), ['嗯']);
  assert.deepEqual(splitBubbles(''), []);
});

test('认真内容不拆：代码/列表/长文/serious 原样一条', () => {
  assert.equal(splitBubbles('```js\nlet a=1\n```').length, 1);
  assert.equal(splitBubbles('- 一\n- 二').length, 1);
  assert.equal(splitBubbles('第一句。第二句。', { serious: true }).length, 1);
  assert.equal(isSeriousRequest('帮我分析一下为什么报错'), true);
  assert.equal(isSeriousRequest('吃饭了吗'), false);
  assert.equal(isSeriousRequest('嗯'), false);
});

test('连发停顿随机不等速：首条 0，后续 350–1400ms', () => {
  const seq = [0, 0.5, 1];
  let i = 0;
  const d = burstDelays(['好', '先躺会儿吧', '饭吃了没呀'], () => seq[i++ % seq.length]);
  assert.equal(d[0], 0);
  assert.ok(d[1] >= 350 && d[1] <= 1400);
  assert.ok(d[2] >= 350 && d[2] <= 1400);
  assert.notEqual(d[1], d[2]);
});

test('模板腔量化：库存词+固定开头计数', () => {
  assert.ok(stockPhraseHits('啊？累成这样啦……过来靠我怀里，贴着耳朵听心跳') >= 5);
  assert.equal(stockPhraseHits('又加班啊，先躺会儿'), 0);
  const m = chatMetrics('又加班啊\n饭吃了没');
  assert.equal(m.bubbles, 2);
  assert.equal(m.stockHits, 0);
});

test('提示词口径：短句连发量化预算+禁库存+不每轮硬撩', () => {
  assert.match(HUMAN_CHAT_STYLE, /短句连发/);
  assert.match(HUMAN_CHAT_STYLE, /二十到六十个字/);
  assert.match(HUMAN_CHAT_STYLE, /禁固定句式模板腔/);
  assert.doesNotMatch(COMPANION_CORE, /第二句必须/);
  assert.doesNotMatch(PERSONAS.xiaotao.systemPrompt('companion'), /每轮回复都要有心动/);
});
