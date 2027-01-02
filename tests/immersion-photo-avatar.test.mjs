// 沉浸修复钉子（2027-01-02 真机截图）：照片气泡常驻「删除」
// 大圆钮出戏、卡通头像与真人照片不一致。
// 覆盖：气泡无常驻删除钮、长按菜单删本地图+撤销恢复、
// 长按松手不开大图、send_photo 真人照同步头像且不覆盖手动头像。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountMessageBubble } = await import('../src/components/message-bubble.js');
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { saveThread, loadThread } = await import('../src/modules/chat-threads.js');
const { createAvatarStore } = await import('../src/modules/avatar.js');

const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(400);
const IMG2 = 'data:image/jpeg;base64,' + 'B'.repeat(400);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-chat');
}
function polyfill(root) {
  const walk = (node) => {
    for (const child of node.childNodes || []) {
      if (child.nodeType !== 1) continue;
      if (!child.scrollIntoView) child.scrollIntoView = () => {};
      walk(child);
    }
  };
  walk(root);
  return root;
}

test('照片气泡无常驻删除钮，点图仍看大图，alt 分角色', () => {
  const root = freshRoot();
  const row = document.createElement('div'); root.append(row);
  const bubble = mountMessageBubble(row, {
    role: 'assistant', text: '照片发你啦', at: Date.now(), status: 'done',
    avatarSrc: 'assets/xiaotao-avatar.jpg',
    images: [{ id: 'v1', src: IMG }],
    // 旧调用方就算传 onDeleteImage 也不许再长出常驻钮
    onDeleteImage: () => { throw new Error('不该被调用'); },
  });
  assert.equal(row.querySelector('.message-bubble__image-del'), null);
  assert.ok(![...row.querySelectorAll('button')]
    .some((b) => b.textContent.trim() === '删除'), '无删除钮');
  const img = row.querySelector('.message-bubble__image img');
  assert.ok(img, '照片上屏');
  assert.equal(img.alt, '她发来的照片');
  img.click();
  assert.ok(document.body.querySelector('.message-bubble__lightbox'), '点图看大图');
  document.body.querySelector('.message-bubble__lightbox').click();
  bubble.destroy();
});

test('长按照片出菜单且松手 click 不开大图，下次点图恢复看大图', async () => {
  const root = freshRoot();
  const row = document.createElement('div'); root.append(row);
  let longPressed = 0;
  const bubble = mountMessageBubble(row, {
    role: 'assistant', text: '照片发你啦', at: Date.now(), status: 'done',
    images: [{ id: 'v1', src: IMG }],
    onLongPress: () => { longPressed += 1; },
  });
  const img = row.querySelector('.message-bubble__image img');
  dom.fire(img, 'pointerdown');
  await sleep(520);
  assert.equal(longPressed, 1, '长按触发菜单回调');
  img.click(); // 松手补发的 click
  assert.equal(document.body.querySelector('.message-bubble__lightbox'), null,
    '长按后不开大图盖菜单');
  dom.fire(img, 'pointerdown');
  dom.fire(img, 'pointerup');
  img.click();
  assert.ok(document.body.querySelector('.message-bubble__lightbox'),
    '正常点图仍看大图');
  bubble.destroy();
});

test('长按菜单删除照片消息：本地图真删，撤销连图一起恢复', async () => {
  dom.localStorage.clear();
  const store = new Map([['v1', IMG]]);
  let seq = 0;
  const visionStore = {
    get: (id) => (store.has(id) ? { id, dataUrl: store.get(id) } : null),
    put: (dataUrl) => {
      const id = `v-new-${++seq}`;
      store.set(id, dataUrl);
      return { id };
    },
    remove: (id) => store.delete(id),
  };
  saveThread(dom.localStorage, 'xiaotao', [
    { id: 'u1', role: 'user', text: '发张照片', at: Date.now() - 1000, status: 'done' },
    { id: 'a1', role: 'assistant', text: '照片发你啦', at: Date.now(), status: 'done', imageIds: ['v1'] },
  ]);
  const toasts = [];
  const root = freshRoot();
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    friendId: 'xiaotao', assistantName: '小桃',
    assistant: { presetId: 'xiaotao', name: '小桃' },
    toast: (msg, opts) => toasts.push({ msg, opts }),
    deps: {
      memory: {
        list: () => [], stats: () => ({ candidate: 0 }),
        add: async () => null, recall: async () => [],
      },
      extractByRules: () => [], extractByLLM: async () => [],
      chatStream: async (msgs, onDelta) => { onDelta('嗯'); return '嗯'; },
      visionStore,
    },
  });
  polyfill(root);
  assert.equal(root.querySelector('.message-bubble__image-del'), null,
    '聊天面无常驻删除钮');
  const img = root.querySelector('.message-bubble__image img');
  assert.ok(img, '她发的照片上屏');
  dom.fire(img, 'pointerdown');
  await sleep(520);
  const menu = root.querySelector('.chat-stream__menu');
  assert.ok(menu, '长按照片出菜单');
  const del = [...menu.querySelectorAll('.chat-stream__menu-item')]
    .find((b) => b.textContent.includes('删除'));
  assert.ok(del, '菜单有删除条');
  del.click();
  assert.equal(store.has('v1'), false, '本地图片仓真删');
  assert.ok(!loadThread(dom.localStorage, 'xiaotao', 'xiaotao')
    .some((m) => m.id === 'a1'), '消息落盘删除');
  assert.doesNotMatch(root.textContent, /照片发你啦/);
  const undo = toasts.find((t) => t.opts?.actionLabel === '撤销');
  assert.ok(undo, '删除带撤销');
  undo.opts.onAction();
  polyfill(root);
  assert.match(root.textContent, /照片发你啦/, '撤销恢复消息');
  assert.ok(root.querySelector('.message-bubble__image img'),
    '撤销恢复照片本体');
  assert.doesNotMatch(root.textContent, /图片已清理/, '撤销不留已清理占位');
  assert.equal([...store.values()].includes(IMG), true, '图片重新入仓');
  chat.destroy();
});

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('头像同步：默认卡通预设时真人照成为头像，之后不再被照片覆盖', () => {
  const store = createAvatarStore({ storage: fakeStorage() });
  assert.equal(store.currentAssistant().src, 'assets/xiaotao-avatar.jpg',
    '同步前是预设卡通图');
  const r = store.syncAvatarFromPhoto(IMG, { presetId: 'xiaotao' });
  assert.equal(r.synced, true);
  assert.equal(store.currentAssistant().src, IMG, '头像与照片同脸');
  assert.equal(store.currentAssistant().kind, 'generated');
  const r2 = store.syncAvatarFromPhoto(IMG2, { presetId: 'xiaotao' });
  assert.deepEqual(r2, { synced: false, reason: 'manual-avatar' },
    '已启用真人头像后后续照片不换头像');
  assert.equal(store.currentAssistant().src, IMG);
});

test('头像同步不覆盖手动上传头像、不串别的形象、自定义好友不劫持', () => {
  const manual = createAvatarStore({ storage: fakeStorage() });
  manual.setCustom(IMG2);
  assert.deepEqual(manual.syncAvatarFromPhoto(IMG, { presetId: 'xiaotao' }),
    { synced: false, reason: 'manual-avatar' });
  assert.equal(manual.currentAssistant().src, IMG2, '手动头像原样');

  const other = createAvatarStore({ storage: fakeStorage() });
  assert.deepEqual(other.syncAvatarFromPhoto(IMG, { presetId: 'lanjie' }),
    { synced: false, reason: 'not-current' }, '照片 persona 不是当前形象不同步');
  assert.equal(other.currentAssistant().src, 'assets/xiaotao-avatar.jpg');

  const custom = createAvatarStore({
    storage: fakeStorage({
      sa_avatar_v1: JSON.stringify({
        presetId: 'custom_abc123', assistantKind: 'preset',
      }),
    }),
  });
  assert.deepEqual(custom.syncAvatarFromPhoto(IMG, { presetId: 'custom_abc123' }),
    { synced: false, reason: 'custom-persona' }, '自定义好友主图已是真人形象');
});

test('装配接线钉子：只认 send_photo 同步、列表当前头像优先、顶栏随 assistant 刷', () => {
  const assembly = readFileSync(
    new URL('../src/app/assembly.js', import.meta.url), 'utf8');
  assert.match(assembly,
    /intent\.tool === 'send_photo' && r\.ok && r\.images\?\.\length/,
    '只在 send_photo 成功时同步，预览/代码图不冒充');
  assert.match(assembly, /avatarStore\.syncAvatarFromPhoto\(square/);
  assert.match(assembly,
    /avatarSrc: \(f\.id === current\.presetId && current\.src \? current\.src : ''\)\s*\n\s*\|\| f\.avatar/,
    '消息列表当前形象头像单源优先于 friend 表旧预设图');
  assert.match(assembly, /'chatFriendId', 'route', 'assistant'\]/,
    'assistant 变化刷顶栏 chatFriend');
  const bubble = readFileSync(
    new URL('../src/components/message-bubble.js', import.meta.url), 'utf8');
  assert.doesNotMatch(bubble, /image-del|onDeleteImage/,
    '气泡组件不再有常驻删除钮接线');
});
