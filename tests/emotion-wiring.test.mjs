// emotion 接线真发送：guidance 进 system prompt、脚注可见、私密不更新
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { emotion } = await import('../src/modules/emotion.js');

function freshRoot() {
  document.body.replaceChildren();
  buildPhone(document);
  return document.querySelector('#screen-chat');
}
const deps = (capture) => ({
  memory: {
    list: () => [], stats: () => ({ candidate: 0, active: 0 }),
    add: async () => null, recall: async () => [],
  },
  extractByRulesDetailed: () => [],
  extractByLLM: async () => [],
  chatStream: async (messages, onDelta) => {
    capture.messages = messages;
    onDelta('被你夸得脸红啦');
    return '被你夸得脸红啦';
  },
});

test('夸她真发送：情绪指导文进 system、脚注心情反馈', async () => {
  emotion.reset();
  const root = freshRoot();
  const capture = {};
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    emotionPersonaId: 'xiaotao', deps: deps(capture),
  });
  await chat.send('你太棒了，真的靠谱');
  const sys = capture.messages?.[0]?.content || '';
  assert.match(sys, /她的心情/, 'guidance 必须进 system prompt');
  assert.match(sys, /夸了你/);
  assert.match(root.textContent, /她心情变好了/);
  assert.ok(emotion.snapshot('xiaotao').affinity > 0);
  chat.destroy();
});

test('私密模式：情绪不更新不留痕', async () => {
  emotion.reset();
  const root = freshRoot();
  const capture = {};
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: true, privateMode: true,
    emotionPersonaId: 'xiaotao', deps: deps(capture),
  });
  await chat.send('你太棒了');
  assert.equal(emotion.snapshot('xiaotao').affinity, 0);
  chat.destroy();
});
