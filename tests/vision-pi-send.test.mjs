// 发图报错回归（2026-12-22 真机：发图+「这是啥」报「pi 工具循环
// 需要以 user 消息结尾的 messages」）：chat-stream 拼 canonical
// parts -> pi 循环 -> llm 层全链路，图片必须真到模型、识图回复
// 必须上屏；内部技术错误只给人话，详情不直出。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountChatStream } = await import('../src/components/chat-stream.js');

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const memoryStub = {
  list: () => [], stats: () => ({ active: 0, candidate: 0 }),
  add: async (text) => ({ id: 'm1', text }),
  recall: async () => [],
};

function freshPhone() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  dom.localStorage.clear();
  return buildPhone(document);
}

function mountWithModel(chatWithTools) {
  freshPhone();
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: memoryStub,
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta, opts) => '',
      chatWithTools,
      toolLayer: {
        execute: async () => ({ ok: true, forModel: '工具结果' }),
        subscribe: () => () => {},
        cancelQueued: () => {},
      },
      connect: { state: 'connected', configured: true },
      visionSupport: () => ({ supported: true, note: '' }),
    },
  });
  return { chat, screen };
}

test('发图+「这是啥」：带图 user 消息进 pi 循环，图片到模型、识图回复上屏', async () => {
  const calls = [];
  const { chat, screen } = mountWithModel(async (msgs, onDelta, opts) => {
    calls.push(msgs);
    const text = calls.length === 1 ? '在呢，咋啦' : '哇这是只圆滚滚的猫';
    onDelta(text);
    return { text, toolCalls: [] };
  });
  // 先有一轮对话（末条 assistant），再发图——真机报错的原条件
  await chat.send('在吗');
  await chat.send('这是啥', [PNG_1PX]);
  assert.equal(calls.length, 2);
  const last = calls[1].at(-1);
  assert.equal(last.role, 'user');
  assert.ok(Array.isArray(last.content), '带图消息 content 是 parts 数组');
  const img = last.content.find((p) => p.type === 'image');
  assert.ok(img, '图片 part 必须到 llm 层，不被 pi 转换吞掉');
  assert.equal(img.mediaType, 'image/png');
  assert.ok(img.data.length > 20, 'base64 本体在场');
  assert.ok(last.content.some((p) => p.type === 'text' && p.text === '这是啥'));
  assert.match(screen.textContent, /哇这是只圆滚滚的猫/, '识图回复上屏');
  assert.doesNotMatch(screen.textContent, /pi 工具循环|需要以 user/);
  chat.destroy();
});

test('内部技术错误人话化：不直出详情、不误报断网', async () => {
  const { chat, screen } = mountWithModel(async () => {
    throw new TypeError('pi 工具循环需要以 user 消息结尾的 messages');
  });
  await chat.send('这是啥', [PNG_1PX]);
  const text = screen.textContent;
  assert.match(text, /这条没发成功，点重试再试一次/);
  assert.doesNotMatch(text, /pi 工具循环|messages|详情：/);
  assert.doesNotMatch(text, /连不上模型 API/, '内部 TypeError 不许误报断网');
  chat.destroy();
});
