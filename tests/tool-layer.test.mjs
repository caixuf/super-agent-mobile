// 工具层验收（A 方案，2026-12-22）：注册表校验/权限闸、双通道
// （原生规格+流式累积 / JSON 意图兜底）、回执翻译+胶囊、断连队列
// （排队明示/非幂等不重发）、形象状态推导。零真 key、零真主机。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const {
  TOOL_REGISTRY, availableTools, validateToolCall, toOpenAITools,
  toAnthropicTools, extractNativeToolCalls, parseJsonIntent,
  toolPromptSection, capsuleFromTask, translateDispatchEvent,
  deriveAvatarState, createToolLayer,
} = await import('../src/modules/tool-layer.js');
const { llm, chatWithTools } = await import('../src/modules/llm.js');

function fakeConnect(over = {}) {
  const calls = [];
  return {
    calls,
    configured: true,
    state: 'connected',
    async dispatch({ text, onEvent }) {
      calls.push(['dispatch', text]);
      onEvent?.({ kind: 'card', card: { id: 't1', title: '修 CI', status: 'running', progress: 0.5 } });
      return { text: 'CI 已修复，3 个失败用例全绿', cards: [{ id: 't1', status: 'done' }] };
    },
    async listTasks() {
      calls.push(['listTasks']);
      return { tasks: [{ id: 't1', title: '修 CI', status: 'running', progress: 0.5, needs_you: false }], count: 1 };
    },
    async pendingTasks() {
      return { tasks: [{ id: 't2', title: '删旧分支', status: 'waiting', needs_you: true }], count: 1 };
    },
    async recallHost(q) {
      calls.push(['recallHost', q]);
      return { items: [{ id: 'm1', text: '项目用 pnpm', score: 0.9 }], count: 1 };
    },
    ...over,
  };
}
const memStorage = () => {
  const m = new Map();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), _m: m };
};

test('注册表：提案工具不可见不可调用，可用四件齐', () => {
  assert.deepEqual(availableTools().map((t) => t.name),
    ['delegate_task', 'task_status', 'needs_you', 'host_recall',
      'phone_open_link', 'phone_snapshot', 'phone_tap', 'phone_swipe', 'phone_type', 'phone_global']);
  assert.equal(TOOL_REGISTRY.find((t) => t.name === 'memory_sync').available, false);
  const v = validateToolCall('memory_sync', {});
  assert.equal(v.ok, false);
  assert.match(v.error, /提案/);
});

test('参数校验：未知工具/未知字段/缺必填/超长/类型错一律拒绝', () => {
  assert.equal(validateToolCall('nope', {}).ok, false);
  assert.equal(validateToolCall('delegate_task', { task: 'x', evil: 1 }).ok, false);
  assert.equal(validateToolCall('delegate_task', {}).ok, false);
  assert.equal(validateToolCall('delegate_task', { task: 'x'.repeat(4001) }).ok, false);
  assert.equal(validateToolCall('host_recall', { query: 'q', limit: 99 }).ok, false);
  assert.equal(validateToolCall('host_recall', { query: 123 }).ok, false);
  const ok = validateToolCall('delegate_task', { task: ' 修 CI ', title: 'CI' });
  assert.equal(ok.ok, true);
  assert.equal(ok.args.task, '修 CI');
});

test('双协议规格同源：字段与必填一致', () => {
  const o = toOpenAITools();
  const a = toAnthropicTools();
  assert.equal(o.length, 10); // 4 后台 + 6 操控手机
  assert.equal(a.length, 10);
  assert.equal(o[0].function.name, 'delegate_task');
  assert.deepEqual(o[0].function.parameters.required, ['task']);
  assert.deepEqual(a[0].input_schema.required, ['task']);
  assert.equal(a[0].input_schema.additionalProperties, false);
});

test('原生响应解析：OpenAI tool_calls + Anthropic tool_use', () => {
  const o = extractNativeToolCalls({
    choices: [{ message: { tool_calls: [{ id: 'c1', function: { name: 'task_status', arguments: '{"id":"t1"}' } }] } }],
  });
  assert.deepEqual(o, [{ id: 'c1', name: 'task_status', args: { id: 't1' } }]);
  const a = extractNativeToolCalls({
    content: [{ type: 'tool_use', id: 'u1', name: 'needs_you', input: {} }],
  });
  assert.deepEqual(a, [{ id: 'u1', name: 'needs_you', args: {} }]);
  const bad = extractNativeToolCalls({
    choices: [{ message: { tool_calls: [{ id: 'c2', function: { name: 'task_status', arguments: '{bad' } }] } }],
  });
  assert.ok(bad[0].args.__unparsed, '坏 JSON 保留标记交校验拒绝');
  assert.equal(validateToolCall(bad[0].name, bad[0].args).ok, false);
});

test('JSON 意图兜底：围栏/裸 JSON 可解析，闲聊不误判', () => {
  assert.equal(parseJsonIntent('想你啦'), null);
  assert.equal(parseJsonIntent('{"tool":"delegate_task","args":{"task":"修CI"}}').name, 'delegate_task');
  assert.equal(
    parseJsonIntent('```json\n{"tool":"needs_you","args":{}}\n```').name, 'needs_you');
  assert.equal(parseJsonIntent('{"tool":"unknown_tool","args":{}}'), null);
  assert.equal(parseJsonIntent('{"tool": broken'), null);
});

test('提示词段：连接态三档明说，不假装', () => {
  assert.match(toolPromptSection({ connected: true, configured: true }), /已连接/);
  assert.match(toolPromptSection({ connected: false, configured: true }), /排队/);
  assert.match(toolPromptSection({ connected: false, configured: false }), /还没连接/);
});

test('胶囊与回执翻译：小桃口吻、阶段映射', () => {
  const run = capsuleFromTask({ id: 't1', title: '修 CI', status: 'running', progress: 0.5 });
  assert.equal(run.phase, 'running');
  assert.match(run.line, /交给我啦，我来办：修 CI 50%/);
  assert.equal(capsuleFromTask({ title: 'x', status: 'waiting' }).phase, 'needs-you');
  assert.equal(capsuleFromTask({ title: 'x', status: 'done' }).phase, 'done');
  assert.equal(capsuleFromTask({ title: 'x', status: 'failed' }).phase, 'failed');
  const r = translateDispatchEvent({ kind: 'card', card: { id: 't1', title: '修 CI', status: 'done' } });
  assert.equal(r.avatar, 'happy');
  assert.equal(translateDispatchEvent({ kind: 'delta', text: 'hi' }), null);
});

test('形象状态优先级：需要确认>忙>思考>开心>失联>待机', () => {
  assert.equal(deriveAvatarState({ capsules: [{ phase: 'needs-you' }, { phase: 'running' }] }), 'attention');
  assert.equal(deriveAvatarState({ capsules: [{ phase: 'queued' }], chatStreaming: true }), 'busy');
  assert.equal(deriveAvatarState({ chatStreaming: true, justDone: true }), 'thinking');
  assert.equal(deriveAvatarState({ justDone: true, offline: true }), 'happy');
  assert.equal(deriveAvatarState({ offline: true }), 'offline');
  assert.equal(deriveAvatarState({}), 'idle');
});

test('派单全链：受理→进度→完成回执带原文', async () => {
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect(), storage: memStorage(),
    onReceipt: (r) => receipts.push(r),
  });
  const r = await layer.execute({ name: 'delegate_task', args: { task: '修 CI', title: '修 CI' } });
  assert.equal(r.ok, true);
  assert.equal(r.accepted, true);
  await new Promise((res) => setTimeout(res, 20));
  assert.deepEqual(receipts.map((x) => x.type), ['accepted', 'progress', 'done']);
  assert.match(receipts[2].rawText, /CI 已修复/);
  assert.equal(receipts[2].avatar, 'happy');
});

test('未连接诚实降级；auth-failed 不派；私密闸暂停', async () => {
  const off = createToolLayer({
    connect: fakeConnect({ configured: false, state: 'unpaired' }), storage: memStorage(),
  });
  const r1 = await off.execute({ name: 'delegate_task', args: { task: 'x' } });
  assert.equal(r1.ok, false);
  assert.match(r1.forModel, /还没连上/);

  const auth = createToolLayer({
    connect: fakeConnect({ state: 'auth-failed' }), storage: memStorage(),
  });
  assert.equal((await auth.execute({ name: 'delegate_task', args: { task: 'x' } })).ok, false);

  const priv = createToolLayer({
    connect: fakeConnect(), storage: memStorage(), isPrivatePaused: () => true,
  });
  const r3 = await priv.execute({ name: 'host_recall', args: { query: 'q' } });
  assert.equal(r3.ok, false);
  assert.match(r3.forModel, /私密模式/);
  // 判定抛错 fail-closed
  const priv2 = createToolLayer({
    connect: fakeConnect(), storage: memStorage(),
    isPrivatePaused: () => { throw new Error('x'); },
  });
  assert.equal((await priv2.execute({ name: 'delegate_task', args: { task: 'x' } })).ok, false);
});

test('断连队列：排队明示可取消，连上冲队列', async () => {
  const conn = fakeConnect({ state: 'offline' });
  const receipts = [];
  const layer = createToolLayer({
    connect: conn, storage: memStorage(), onReceipt: (r) => receipts.push(r),
  });
  const r = await layer.execute({ name: 'delegate_task', args: { task: '修 CI', title: '修 CI' } });
  assert.equal(r.queued, true);
  assert.match(r.capsule.line, /排队中，连上就办/);
  assert.equal(layer.queue().length, 1);
  // 取消
  const r2 = await layer.execute({ name: 'delegate_task', args: { task: '另一件' } });
  assert.equal(layer.cancelQueued(r2.capsule.id), true);
  assert.equal(layer.queue().length, 1);
  // 未连上不冲
  assert.equal((await layer.flushQueue()).flushed, 0);
  conn.state = 'connected';
  const f = await layer.flushQueue();
  assert.equal(f.flushed, 1);
  assert.equal(layer.queue().length, 0);
  assert.ok(receipts.some((x) => x.type === 'done'));
});

test('非幂等不重发：发出后中断标 unknown 留账不重派', async () => {
  let dispatches = 0;
  const conn = fakeConnect({
    state: 'offline',
    async dispatch() {
      dispatches += 1;
      const e = new Error('流中断');
      e.code = 'connect/stream-broken';
      e.partial = '已生成一半';
      throw e;
    },
  });
  const layer = createToolLayer({ connect: conn, storage: memStorage() });
  await layer.execute({ name: 'delegate_task', args: { task: '重活' } });
  conn.state = 'connected';
  await layer.flushQueue();
  assert.equal(dispatches, 1);
  const q = layer.queue();
  assert.equal(q.length, 1);
  assert.equal(q[0].status, 'unknown');
  // 再冲不重发 unknown
  await layer.flushQueue();
  assert.equal(dispatches, 1);
});

test('只读工具：task_status/needs_you/host_recall 结果喂模型', async () => {
  const layer = createToolLayer({ connect: fakeConnect(), storage: memStorage() });
  const s = await layer.execute({ name: 'task_status', args: {} });
  assert.match(s.forModel, /修 CI/);
  const n = await layer.execute({ name: 'needs_you', args: {} });
  assert.match(n.forModel, /删旧分支/);
  const h = await layer.execute({ name: 'host_recall', args: { query: '包管理器' } });
  assert.match(h.forModel, /pnpm/);
});

// ---- llm 原生工具通道（mock fetch，零真 key） ----
async function configure(protocol) {
  await llm.save({
    base: protocol === 'anthropic' ? 'https://api.minimax.cn/anthropic' : 'https://api.example.com/v1',
    key: 'test-key', model: 'mock-1', protocol,
  });
}
const sseRes = (lines) => new Response(
  lines.map((l) => `data: ${typeof l === 'string' ? l : JSON.stringify(l)}\n\n`).join(''),
  { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
);

test('chatWithTools OpenAI 流式：tool_calls 分片累积', async () => {
  await configure('openai');
  let body = null;
  const fetchImpl = async (url, init) => {
    body = JSON.parse(init.body);
    return sseRes([
      { choices: [{ delta: { content: '交给我' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'delegate_task', arguments: '{"task":"修' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'CI"}' } }] } }] },
      '[DONE]',
    ]);
  };
  const res = await chatWithTools([{ role: 'user', content: '修CI' }], () => {}, {
    fetchImpl, tools: toOpenAITools(), sleep: async () => {},
  });
  assert.equal(body.tools.length, 10);
  assert.equal(res.text, '交给我');
  assert.deepEqual(res.toolCalls, [{ id: 'c1', name: 'delegate_task', args: { task: '修CI' } }]);
});

test('chatWithTools Anthropic 流式：tool_use + input_json_delta 累积，空正文不报错', async () => {
  await configure('anthropic');
  let body = null;
  const fetchImpl = async (url, init) => {
    body = JSON.parse(init.body);
    return sseRes([
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'u1', name: 'needs_you', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
      { type: 'message_stop' },
    ]);
  };
  const res = await chatWithTools([{ role: 'user', content: '有事吗' }], () => {}, {
    fetchImpl, tools: toAnthropicTools(), sleep: async () => {},
  });
  assert.equal(body.tools[0].input_schema.type, 'object');
  assert.equal(res.text, '');
  assert.deepEqual(res.toolCalls, [{ id: 'u1', name: 'needs_you', args: {} }]);
});

test('chatWithTools 工具结果回喂：anthropic tool_result 块透传', async () => {
  await configure('anthropic');
  let body = null;
  const fetchImpl = async (url, init) => {
    body = JSON.parse(init.body);
    return sseRes([
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '有一件等你确认' } },
      { type: 'message_stop' },
    ]);
  };
  const res = await chatWithTools([
    { role: 'user', content: '有事吗' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'needs_you', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: '删旧分支' }] },
  ], () => {}, { fetchImpl, tools: toAnthropicTools(), sleep: async () => {} });
  assert.equal(res.text, '有一件等你确认');
  assert.equal(body.messages[2].content[0].type, 'tool_result');
});

test('修复波：并发冲队列不双派、sending 残留转 unknown、cards 全失败不报 done', async () => {
  let dispatches = 0;
  const conn = fakeConnect({
    state: 'offline',
    async dispatch() {
      dispatches += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { text: 'ok', cards: [{ id: 't9', status: 'done' }] };
    },
  });
  const layer = createToolLayer({ connect: conn, storage: memStorage() });
  await layer.execute({ name: 'delegate_task', args: { task: '重活' } });
  conn.state = 'connected';
  await Promise.all([layer.flushQueue(), layer.flushQueue(), layer.flushQueue()]);
  assert.equal(dispatches, 1, '并发 flush 只派一次');

  const st = memStorage();
  st.set('sa_tool_queue_v1', JSON.stringify([
    { id: 'q1', args: { task: 'x' }, queuedAt: 1, status: 'sending' },
  ]));
  const layer2 = createToolLayer({ connect: fakeConnect(), storage: st });
  assert.equal(layer2.queue()[0].status, 'unknown');

  const receipts = [];
  const failLayer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '失败了', cards: [{ id: 't1', status: 'failed' }] }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r),
  });
  await failLayer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(receipts.at(-1).type, 'failed');
});

test('修复波：connect/offline 未发出回队列不丢单', async () => {
  const conn = fakeConnect({
    state: 'offline',
    async dispatch() {
      const e = new Error('连接主机失败，派单未发出');
      e.code = 'connect/offline';
      throw e;
    },
  });
  const layer = createToolLayer({ connect: conn, storage: memStorage() });
  await layer.execute({ name: 'delegate_task', args: { task: '重活' } });
  conn.state = 'connected';
  await layer.flushQueue();
  assert.equal(layer.queue().length, 1);
  assert.equal(layer.queue()[0].status, 'queued');
});

test('修复波2：意图严格整段、needs-you 终态不报 done、私密冲队列留队', async () => {
  assert.equal(parseJsonIntent('好嘞 {"tool":"delegate_task","args":{"task":"x"}}'), null);
  assert.equal(parseJsonIntent('举例：\n```json\n{"tool":"delegate_task","args":{"task":"x"}}\n```\n就这样'), null);
  assert.ok(parseJsonIntent('{"tool":"delegate_task","args":{"task":"x"}}'));
  assert.ok(parseJsonIntent('```json\n{"tool":"task_status","args":{}}\n```'));
  assert.equal(parseJsonIntent('{"tool":"delegate_task","args":{"task":"x"},"extra":1}'), null);

  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() {
        return { text: '等确认', cards: [{ id: 't1', title: '删文件', status: 'needs-you' }] };
      },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r),
  });
  await layer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(receipts.at(-1).type, 'needs-you');

  let paused = false;
  const conn = fakeConnect({ state: 'offline' });
  const layer2 = createToolLayer({
    connect: conn, storage: memStorage(), isPrivatePaused: () => paused,
  });
  await layer2.execute({ name: 'delegate_task', args: { task: '重活' } });
  conn.state = 'connected'; paused = true;
  const r = await layer2.flushQueue();
  assert.equal(r.reason, 'private-paused');
  assert.equal(layer2.queue().length, 1, '私密暂停队列留存不丢');
});

test('修复波3：running 终态不假 done、flush 鉴权失败回队保序', async () => {
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '还在跑', cards: [{ id: 't1', status: 'running' }] }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r),
    reconcilePollMs: 1, reconcileAttempts: 2,
  });
  await layer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(receipts.at(-1).type, 'unknown');

  const conn = fakeConnect({
    state: 'offline',
    async dispatch() {
      const e = new Error('鉴权失败'); e.code = 'connect/auth'; throw e;
    },
  });
  const layer2 = createToolLayer({ connect: conn, storage: memStorage() });
  await layer2.execute({ name: 'delegate_task', args: { task: '第一件' } });
  await layer2.execute({ name: 'delegate_task', args: { task: '第二件' } });
  conn.state = 'connected';
  await layer2.flushQueue();
  assert.deepEqual(layer2.queue().map((q) => q.args.task), ['第一件', '第二件']);
});

test('修复波4：混合卡聚合终态、存储失效 flush 不重派', async () => {
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() {
        return { text: 'x', cards: [{ id: 'a', status: 'done' }, { id: 'b', status: 'failed' }] };
      },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r),
  });
  await layer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(receipts.at(-1).type, 'failed');

  let dispatches = 0;
  const badStorage = { get: () => null, set: () => { throw new Error('quota'); } };
  const conn = fakeConnect({
    state: 'connected',
    async dispatch() { dispatches += 1; return { text: 'ok', cards: [] }; },
  });
  const layer2 = createToolLayer({ connect: conn, storage: badStorage });
  // 队列里预置一件（storage 读不到则 flush 无事可做，关键是不重派）
  const r = await layer2.flushQueue();
  assert.equal(dispatches, 0);
  assert.ok(r.flushed === 0);
});

test('cleanRawText 去掉主机 [mem] 召回日志头，正文不动', async () => {
  const { cleanRawText } = await import('../src/modules/tool-layer.js');
  assert.equal(cleanRawText('[mem] 自研记忆库 — recalled 5 memories工具层模拟器联调成功'), '工具层模拟器联调成功');
  assert.equal(cleanRawText('正常原文 [mem] 不在开头'), '正常原文 [mem] 不在开头');
  assert.equal(cleanRawText(''), '');
});

test('校验：原型链字段与布尔整数不放行', () => {
  assert.equal(validateToolCall('host_recall', { query: 'x', constructor: 1 }).ok, false);
  assert.equal(validateToolCall('host_recall', { query: 'x', limit: true }).ok, false);
  assert.equal(validateToolCall('host_recall', { query: 'x', limit: '5' }).ok, false);
  assert.equal(validateToolCall('host_recall', { query: 'x', limit: 5 }).ok, true);
});

test('error 事件锁存：流中报错终态不报 done', async () => {
  const receipts = [];
  const conn = fakeConnect({
    async dispatch({ onEvent }) {
      onEvent?.({ kind: 'error', message: '主机内部错误' });
      return { text: '部分输出', cards: [] };
    },
  });
  const layer = createToolLayer({ connect: conn, storage: memStorage(), onReceipt: (r) => receipts.push(r) });
  await layer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(receipts.at(-1).type, 'failed');
});

test('直派持久账本：发出前落盘 sending，终态清账', async () => {
  const storage = memStorage();
  let during = null;
  const conn = fakeConnect({
    async dispatch() {
      during = JSON.parse(storage.get('sa_tool_queue_v1') || '[]');
      return { text: 'ok', cards: [{ id: 't1', status: 'done' }] };
    },
  });
  const layer = createToolLayer({ connect: conn, storage });
  await layer.execute({ name: 'delegate_task', args: { task: '账本测试' } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(during.length, 1);
  assert.equal(during[0].status, 'sending');
  assert.equal(layer.queue().length, 0);
});

// ---- unknown 客户端侧（2026-12-23 完全体连测：两单 unknown、
// 主机任务不落账。主机落账客户端修不了，修对账/查进度/防重复派）----
const waitFor = async (fn, ms = 2000) => {
  const t0 = Date.now();
  while (!fn() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 5));
  assert.ok(fn(), 'waitFor 超时');
};
const fastReconcile = { reconcilePollMs: 1, reconcileNotFoundMs: 0, reconcileNotFoundAttempts: 2, reconcileAttempts: 6 };

test('unknown：卡 running 但主机列表查不到→早退 unknown 明说没落账，留账带主机卡 id', async () => {
  const receipts = [];
  let polls = 0;
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch({ onEvent }) {
        onEvent?.({ kind: 'card', card: { id: 'host-1', title: '算 73+58', status: 'running' } });
        return { text: '', cards: [{ id: 'host-1', title: '算 73+58', status: 'running' }] };
      },
      async listTasks() { polls += 1; return { tasks: [], count: 0 }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  const r = await layer.execute({ name: 'delegate_task', args: { task: '算 73+58', title: '算 73+58' } });
  assert.match(r.forModel, /本地单号/);
  await waitFor(() => receipts.at(-1)?.type === 'unknown');
  assert.match(receipts.at(-1).capsule.line, /主机任务列表里查不到它（可能主机没落账）/);
  assert.match(receipts.at(-1).capsule.line, /不重复派/);
  assert.ok(polls <= 3, `查不到早退不干等满预算，polls=${polls}`);
  await waitFor(() => layer.unknownEntries().length === 1);
  const u = layer.unknownEntries()[0];
  assert.deepEqual(u.hostIds, ['host-1']);
  assert.equal(u.reason, 'not-found');

  // 查进度：明说查不到 + 本地单号 + 不重复派口径，不糊弄「看胶囊」
  const s = await layer.execute({ name: 'task_status', args: { id: u.id } });
  assert.match(s.forModel, /状态未明/);
  assert.match(s.forModel, /主机任务列表里查不到它/);
  assert.match(s.forModel, new RegExp(`retry_unknown_id=${u.id}`));
});

test('unknown：同内容重复派被闸拦；未确认 retry 不派，确认后清账重派', async () => {
  const receipts = [];
  let dispatches = 0;
  let mode = 'unknown';
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() {
        dispatches += 1;
        if (mode === 'unknown') return { text: '', cards: [{ id: 'h1', status: 'running' }] };
        return { text: '131', cards: [{ id: 'h2', status: 'done' }] };
      },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '算 84+47' } });
  await waitFor(() => layer.unknownEntries().length === 1);
  const u = layer.unknownEntries()[0];
  assert.equal(dispatches, 1);

  const dup = await layer.execute({ name: 'delegate_task', args: { task: '算 84+47' } });
  assert.equal(dup.ok, false);
  assert.equal(dup.error, 'unknown-duplicate');
  assert.equal(dispatches, 1, '同内容 unknown 未清不重复派');

  const noConfirm = await layer.retryUnknown(u.id);
  assert.equal(noConfirm.needsConfirm, true);
  assert.equal(dispatches, 1, '未确认绝不重派');

  mode = 'done';
  const retried = await layer.retryUnknown(u.id, { confirmed: true });
  assert.equal(retried.ok, true);
  assert.equal(dispatches, 2, '用户确认后才真重派');
  await waitFor(() => receipts.at(-1)?.type === 'done');
  assert.equal(layer.unknownEntries().length, 0, '重派清旧账');
});

test('unknown：流中断带卡先对账，对到终态落 done 不落 unknown', async () => {
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch({ onEvent }) {
        onEvent?.({ kind: 'card', card: { id: 'h9', title: '重活', status: 'running' } });
        const e = new Error('流中断'); e.code = 'connect/stream-broken'; e.partial = '一半';
        throw e;
      },
      async listTasks() { return { tasks: [{ id: 'h9', title: '重活', status: 'done' }], count: 1 }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '重活' } });
  await waitFor(() => receipts.at(-1)?.type === 'done');
  assert.equal(layer.unknownEntries().length, 0);
});

test('unknown：流中断带卡但主机查不到→unknown 明说没落账；无卡无文→unknown 不假 failed', async () => {
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch({ onEvent }) {
        onEvent?.({ kind: 'card', card: { id: 'hx', title: 'x', status: 'running' } });
        const e = new Error('流中断'); e.code = 'connect/stream-broken';
        throw e;
      },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await waitFor(() => receipts.at(-1)?.type === 'unknown');
  assert.match(receipts.at(-1).capsule.line, /可能主机没落账/);
  await waitFor(() => layer.unknownEntries()[0]?.reason === 'not-found');

  const receipts2 = [];
  const layer2 = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '', cards: [] }; },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts2.push(r), ...fastReconcile,
  });
  await layer2.execute({ name: 'delegate_task', args: { task: '没回音的活' } });
  await waitFor(() => receipts2.at(-1)?.type === 'unknown');
  assert.match(receipts2.at(-1).capsule.line, /没给结果也没给任务号/);
  await waitFor(() => layer2.unknownEntries()[0]?.reason === 'no-evidence');
});

test('unknown 后可查：task_status 对到主机终态→落 done 胶囊清账', async () => {
  const receipts = [];
  let hostTasks = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '', cards: [{ id: 'h7', title: '慢活', status: 'running' }] }; },
      async listTasks() { return { tasks: hostTasks, count: hostTasks.length }; },
    }),
    storage: memStorage(), onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '慢活' } });
  await waitFor(() => layer.unknownEntries().length === 1);
  const u = layer.unknownEntries()[0];

  hostTasks = [{ id: 'h7', title: '慢活', status: 'done' }];
  const s = await layer.execute({ name: 'task_status', args: {} });
  assert.match(s.forModel, /对上账了/);
  assert.equal(s.resolved.length, 1);
  assert.equal(layer.unknownEntries().length, 0, '对到终态清账');
  assert.equal(receipts.at(-1).type, 'done', '胶囊落终态');
  assert.equal(receipts.at(-1).capsule.id, u.id);
});

test('task_status 主机查不了：明说没查成并报本地未明件，不假装办完', async () => {
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '', cards: [{ id: 'h8', status: 'running' }] }; },
      async listTasks() { throw new Error('主机离线'); },
    }),
    storage: memStorage(), ...fastReconcile, reconcileAttempts: 2,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '离线活' } });
  await waitFor(() => layer.unknownEntries().length === 1);
  const s = await layer.execute({ name: 'task_status', args: {} });
  assert.equal(s.ok, false);
  assert.match(s.forModel, /没查成/);
  assert.match(s.forModel, /状态未明/);
  assert.match(s.forModel, /别重复派/);
});
