// unknown 胶囊按钮出口验收（冲9.0 C线 P1-5）：查进度/确认重派/
// 算了清账真接 tool-layer，重派两步确认+令牌，人话回执上屏。
// DOM 为 dom-shim 最小实现真 mount，tool-layer 用真实现+假 connect。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { createToolLayer } = await import('../src/modules/tool-layer.js');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms = 2000) => {
  const t0 = Date.now();
  while (!fn() && Date.now() - t0 < ms) await delay(5);
  assert.ok(fn(), 'waitFor 超时');
};

test('unknown 胶囊三按钮：查进度人话、重派两步确认、清账出口', async () => {
  document.body.replaceChildren();
  dom.localStorage.clear();
  buildPhone(document);
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;

  let dispatches = 0;
  let mode = 'unknown';
  const store = new Map();
  const layer = createToolLayer({
    connect: {
      configured: true, state: 'connected',
      async dispatch() {
        dispatches += 1;
        if (mode === 'unknown') return { text: '', cards: [{ id: `h${dispatches}`, status: 'running' }] };
        return { text: '131', cards: [{ id: `h${dispatches}`, status: 'done' }] };
      },
      async listTasks() { return { tasks: [], count: 0 }; },
      async pendingTasks() { return { tasks: [], count: 0 }; },
      async recallHost() { return { items: [], count: 0 }; },
    },
    storage: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) },
    reconcilePollMs: 1, reconcileNotFoundMs: 0,
    reconcileNotFoundAttempts: 2, reconcileAttempts: 6,
  });
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: {
        list: () => [], stats: () => ({ active: 0, candidate: 0 }),
        add: async (text) => ({ id: 'm1', text }), recall: async () => [],
      },
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async () => '',
      toolLayer: layer,
      connect: { state: 'connected', configured: true },
    },
  });
  const actionBtns = () => [...screen.querySelectorAll('[data-capsule-action]')]
    .filter((b) => b.closest('.chat-stream__capsule-actions')?.style.display !== 'none');
  const btnByText = (t) => actionBtns().find((b) => b.textContent.includes(t));

  await layer.execute({ name: 'delegate_task', args: { task: '算 84+47', title: '算 84+47' } });
  await waitFor(() => layer.unknownEntries().length === 1);
  await waitFor(() => actionBtns().length === 3);
  assert.deepEqual(actionBtns().map((b) => b.textContent),
    ['查进度', '确认重派', '算了清账']);
  assert.match(screen.textContent, /状态未明 · 不重复派，点下面按钮处理/);

  // 查进度：真对账，人话回执上屏，不派单
  btnByText('查进度').click();
  await waitFor(() => screen.textContent.includes('还是查不到'));
  assert.equal(dispatches, 1);
  assert.equal(actionBtns().length, 3, '查完按钮还在');

  // 确认重派第一步只是确认态，先不重派可退回
  btnByText('确认重派').click();
  await waitFor(() => btnByText('真重派'));
  assert.equal(dispatches, 1, '确认态不派单');
  btnByText('先不重派').click();
  await waitFor(() => btnByText('确认重派'));
  assert.equal(dispatches, 1);

  // 真重派：令牌放行，真派第二单，旧胶囊按钮消失
  mode = 'done';
  btnByText('确认重派').click();
  await waitFor(() => btnByText('真重派'));
  btnByText('真重派').click();
  await waitFor(() => dispatches === 2);
  await waitFor(() => screen.textContent.includes('已提交重派，正在派给后台'));
  await waitFor(() => actionBtns().length === 0);
  assert.equal(layer.unknownEntries().length, 0);

  // 算了清账出口
  mode = 'unknown';
  await layer.execute({ name: 'delegate_task', args: { task: '另一件没回音的活', title: '另一件活' } });
  await waitFor(() => layer.unknownEntries().length === 1);
  await waitFor(() => actionBtns().length === 3);
  btnByText('算了清账').click();
  await waitFor(() => btnByText('真清账'));
  assert.equal(layer.unknownEntries().length, 1, '确认态不清账');
  btnByText('真清账').click();
  await waitFor(() => layer.unknownEntries().length === 0);
  await waitFor(() => screen.textContent.includes('清账了，不再对它'));
  await waitFor(() => actionBtns().length === 0);
  chat.destroy();
});

test('F线 unknown 胶囊私密闸+重派被拒恢复：私密三按钮明说不派不清，gov 拒后按钮回来', async () => {
  document.body.replaceChildren();
  dom.localStorage.clear();
  buildPhone(document);
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;

  let dispatches = 0;
  let mode = 'unknown';
  let priv = false;
  const store = new Map();
  const layer = createToolLayer({
    connect: {
      configured: true, state: 'connected',
      async dispatch() {
        dispatches += 1;
        if (mode === 'gov') {
          const e = new Error('私密模式暂停派单'); e.code = 'gov/rejected'; throw e;
        }
        if (mode === 'unknown') return { text: '', cards: [{ id: `h${dispatches}`, status: 'running' }] };
        return { text: '131', cards: [{ id: `h${dispatches}`, status: 'done' }] };
      },
      async listTasks() { return { tasks: [], count: 0 }; },
      async pendingTasks() { return { tasks: [], count: 0 }; },
      async recallHost() { return { items: [], count: 0 }; },
    },
    storage: { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v) },
    isPrivatePaused: () => priv,
    reconcilePollMs: 1, reconcileNotFoundMs: 0,
    reconcileNotFoundAttempts: 2, reconcileAttempts: 6,
  });
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: {
        list: () => [], stats: () => ({ active: 0, candidate: 0 }),
        add: async (text) => ({ id: 'm1', text }), recall: async () => [],
      },
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async () => '',
      toolLayer: layer,
      connect: { state: 'connected', configured: true },
    },
  });
  const actionBtns = () => [...screen.querySelectorAll('[data-capsule-action]')]
    .filter((b) => b.closest('.chat-stream__capsule-actions')?.style.display !== 'none');
  const btnByText = (t) => actionBtns().find((b) => b.textContent.includes(t));

  await layer.execute({ name: 'delegate_task', args: { task: '算 84+47', title: '算 84+47' } });
  await waitFor(() => layer.unknownEntries().length === 1);
  await waitFor(() => actionBtns().length === 3);
  assert.equal(dispatches, 1);

  // 私密开：查进度明说拒绝，账保留，按钮还在
  priv = true;
  btnByText('查进度').click();
  await waitFor(() => screen.textContent.includes('私密模式开着，查进度先停了'));
  assert.match(screen.textContent, /私密模式开着 · 账还留着/);
  assert.equal(layer.unknownEntries().length, 1);
  assert.equal(actionBtns().length, 3);

  // 私密开：确认重派两步走完也不派、不报已重派
  btnByText('确认重派').click();
  await waitFor(() => btnByText('真重派'));
  btnByText('真重派').click();
  await waitFor(() => screen.textContent.includes('确认重派先停了'));
  assert.equal(dispatches, 1, '私密下不重派');
  assert.ok(!screen.textContent.includes('已提交重派'), '胶囊不先报已重派');
  assert.equal(layer.unknownEntries().length, 1, '账原样保留');
  await waitFor(() => actionBtns().length === 3);

  // 私密开：清账也不清
  btnByText('算了清账').click();
  await waitFor(() => btnByText('真清账'));
  btnByText('真清账').click();
  await waitFor(() => screen.textContent.includes('清账先停了'));
  assert.equal(layer.unknownEntries().length, 1, '私密下不清账');
  await waitFor(() => actionBtns().length === 3);

  // 关私密但派发途中被 gov 拒：旧账恢复，按钮回来，不假成功
  priv = false;
  mode = 'gov';
  btnByText('确认重派').click();
  await waitFor(() => btnByText('真重派'));
  btnByText('真重派').click();
  await waitFor(() => dispatches === 2);
  await waitFor(() => screen.textContent.includes('旧账已恢复'));
  await waitFor(() => actionBtns().length === 3);
  assert.equal(layer.unknownEntries().length, 1, '旧账恢复，闸还在');

  // 再次重派成功：提交文案只报正在派，终态落 done
  mode = 'done';
  btnByText('确认重派').click();
  await waitFor(() => btnByText('真重派'));
  btnByText('真重派').click();
  await waitFor(() => dispatches === 3);
  await waitFor(() => layer.unknownEntries().length === 0);
  await waitFor(() => actionBtns().length === 0);
  chat.destroy();
});
