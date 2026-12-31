// 线 B 聊天页对稿（2026-12-31）：friendId 导航兼容层、每好友独立
// 记录、引用/长按菜单/转发、离线队列自动发、借能力结构卡、
// 语音条与生图进度模型。视觉由真 Chromium 截图并排验收。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const {
  parseRouteHash, routeHash, presenceLine, capsuleCardModel, imageGenProgress,
} = await import('../src/modules/chat-friend.js');
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');
const { loadThread } = await import('../src/modules/chat-threads.js');

function polyfill(root) {
  const walk = (node) => {
    for (const child of node.childNodes || []) {
      if (child.nodeType !== 1) continue;
      if (!child.closest) {
        child.closest = function closest(sel) {
          let n = this;
          while (n && n.nodeType === 1) {
            if (sel.startsWith('.') && n.classList.contains(sel.slice(1))) return n;
            n = n.parentNode;
          }
          return null;
        };
      }
      if (!child.scrollIntoView) child.scrollIntoView = () => {};
      walk(child);
    }
  };
  walk(root);
  return root;
}
function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-chat');
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const memoryStub = () => ({
  list: () => [], stats: () => ({ candidate: 0 }),
  add: async (text) => ({ id: 'm1', text, status: 'active' }),
  recall: async () => [],
});

test('兼容层：hash 带 friendId、在线态优先级、胶囊卡不编步数、生图进度封顶', () => {
  assert.deepEqual(parseRouteHash('#/chat/lanjie'),
    { route: 'chat', friendId: 'lanjie' });
  assert.deepEqual(parseRouteHash('#/home'), { route: 'home', friendId: null });
  assert.equal(routeHash('chat', 'lanjie'), '#/chat/lanjie');
  assert.equal(routeHash('home', 'lanjie'), '#/home');
  assert.equal(presenceLine({ online: false }), '离线 · 话先存本地');
  assert.equal(presenceLine({ listening: true }), '在线 · 正在听你说');
  assert.equal(presenceLine({ delegateRunning: true }), '在线 · 贴身秘书');
  assert.equal(presenceLine({ theme: 'nova' }), '在线 · 深夜酒廊模式');
  assert.equal(presenceLine({ lifeLine: '正在阳台浇花' }), '在线 · 正在阳台浇花');
  const card = capsuleCardModel({ phase: 'running', line: '在办：查 CI' });
  assert.equal(card.title, '借能力干活中');
  assert.equal(card.phaseLabel, '进行中', '无真步数不编 2/3');
  const stepped = capsuleCardModel({
    phase: 'running',
    stepLines: [
      { label: 'CI 状态已查', state: 'done' },
      { label: '正在整理', state: 'running' },
    ],
  });
  assert.equal(stepped.phaseLabel, '进行中 · 1/2');
  assert.ok(imageGenProgress(0, 60_000).percent <= 92, '进度封顶不假报完成');
  assert.equal(imageGenProgress(0, 4000).elapsedSec, 4);
});

test('每好友独立记录：friendId 换线载入各自线程，发送只落本线', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    friendId: 'xiaotao', assistantName: '小桃',
    assistant: { presetId: 'xiaotao', name: '小桃' },
    friends: [
      { id: 'xiaotao', name: '小桃' }, { id: 'lanjie', name: '澜姐' },
    ],
    deps: {
      memory: memoryStub(), extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta) => { onDelta('好呀'); return '好呀'; },
    },
  });
  polyfill(root);
  await chat.send('小桃专属的话');
  assert.match(root.textContent, /小桃专属的话/);
  assert.match(root.textContent, /已读/, '回复后用户气泡已读');
  chat.update({
    friendId: 'lanjie', assistantName: '澜姐',
    assistant: { presetId: 'lanjie', name: '澜姐' },
    emotionPersonaId: 'lanjie',
  });
  await tick();
  assert.doesNotMatch(root.textContent, /小桃专属的话/, '澜姐线不串小桃记录');
  await chat.send('澜姐专属的话');
  const xt = loadThread(dom.localStorage, 'xiaotao', 'xiaotao');
  const lj = loadThread(dom.localStorage, 'lanjie', 'lanjie');
  assert.ok(xt.some((m) => m.text === '小桃专属的话'));
  assert.ok(!xt.some((m) => m.text === '澜姐专属的话'));
  assert.ok(lj.some((m) => m.text === '澜姐专属的话'));
  chat.destroy();
});

test('引用回复落气泡引用块；长按菜单含复制/引用/记住/转发/删除', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    friendId: 'xiaotao', assistantName: '小桃',
    assistant: { presetId: 'xiaotao', name: '小桃' },
    friends: [
      { id: 'xiaotao', name: '小桃' }, { id: 'lanjie', name: '澜姐' },
    ],
    deps: {
      memory: memoryStub(), extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta) => { onDelta('嗯'); return '嗯'; },
    },
  });
  polyfill(root);
  await chat.send('那我奖励你', [], {
    quote: { name: '小桃', text: '牛奶在桌上，趁热喝' },
  });
  assert.match(root.textContent, /小桃：牛奶在桌上，趁热喝/, '引用块上屏');
  const body = root.querySelector('.message-bubble__body');
  dom.fire(body, 'pointerdown');
  await new Promise((r) => setTimeout(r, 520));
  const menu = root.querySelector('.chat-stream__menu');
  assert.ok(menu, '长按出底部菜单');
  for (const label of ['复制', '引用回复', '让她记住这句', '转发给澜姐', '删除', '取消']) {
    assert.match(menu.textContent, new RegExp(label), `菜单含${label}`);
  }
  // 转发真落澜姐线程
  const fwd = [...menu.querySelectorAll('.chat-stream__menu-item')]
    .find((b) => b.textContent.includes('转发给澜姐'));
  fwd.click();
  const lj = loadThread(dom.localStorage, 'lanjie', 'lanjie');
  assert.ok(lj.some((m) => m.text === '那我奖励你'), '转发落对方独立线程');
  chat.destroy();
});

test('离线发送排队存本地，联网自动发并已读', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  let online = false;
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online,
    friendId: 'xiaotao', assistantName: '小桃',
    assistant: { presetId: 'xiaotao', name: '小桃' },
    deps: {
      memory: memoryStub(), extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta) => { onDelta('收到啦'); return '收到啦'; },
    },
  });
  polyfill(root);
  await chat.send('离线这句别丢');
  assert.match(root.textContent, /待发送 · 联网自动发/);
  assert.match(root.textContent, /话先存本地，联网后自动发/);
  online = true;
  chat.update({ online });
  await tick(); await tick(); await tick();
  assert.match(root.textContent, /收到啦/, '联网自动发出并回复');
  assert.match(root.textContent, /已读/);
  chat.destroy();
});

test('气泡形态：语音条/生图进度/借能力卡/发送失败', () => {
  const root = freshRoot();
  const row1 = document.createElement('div'); root.append(row1);
  const voice = mountMessageBubble(row1, {
    role: 'assistant', text: '到家先洗手', at: Date.now(), status: 'done',
    voice: { durationSec: 12, transcript: '到家先洗手', unread: true },
  });
  assert.match(row1.textContent, /12″/);
  assert.ok(row1.querySelector('.message-bubble__voice-dot'), '未听红点');
  voice.destroy();

  const row2 = document.createElement('div'); root.append(row2);
  const gen = mountMessageBubble(row2, {
    role: 'assistant', text: '正在生成', at: Date.now(), status: 'typing',
    kind: 'image-gen', progress: { percent: 68, elapsedSec: 5 },
  });
  assert.match(row2.textContent, /正在生成 · 68%/);
  assert.match(row2.textContent, /已等 5 秒/);
  gen.destroy();

  const row3 = document.createElement('div'); root.append(row3);
  const cap = mountMessageBubble(row3, {
    role: 'assistant', text: 'x', at: Date.now(), status: 'done',
    capsulePhase: 'running',
    capsuleCard: capsuleCardModel({
      phase: 'running',
      stepLines: [
        { label: 'CI 状态已查：verify 全绿', state: 'done' },
        { label: '正在整理一页纸…', state: 'running' },
      ],
    }),
  });
  assert.match(row3.textContent, /借能力干活中/);
  assert.match(row3.textContent, /进行中 · 1\/2/);
  assert.match(row3.textContent, /可离开聊天，好了她会喊你/);
  cap.destroy();

  const row4 = document.createElement('div'); root.append(row4);
  const failed = mountMessageBubble(row4, {
    role: 'user', text: '帮我顺一下', at: Date.now(), status: 'done',
    sendState: 'failed', onSendRetry: () => {},
  });
  assert.match(row4.textContent, /发送失败 · 点重试/);
  failed.destroy();
});
