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
  deriveAvatarState, createToolLayer, normalizeTaskText, sameTaskKind,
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

test('注册表：提案工具不可见不可调用，借能力四件+本地 run_code 齐', () => {
  assert.deepEqual(availableTools().map((t) => t.name),
    ['delegate_task', 'task_status', 'needs_you', 'host_recall', 'run_code', 'show_web', 'web_search', 'fetch_page',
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
  assert.equal(o.length, 14); // 4 后台 + 6 操控手机 + run_code/show_web + web_search/fetch_page
  assert.equal(a.length, 14);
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

test('路由口径：本地代码走 run_code 离线照办，只有主机文件/长任务才派后台', () => {
  for (const opts of [{ connected: true, configured: true }, { connected: false, configured: false }]) {
    const prompt = toolPromptSection(opts);
    assert.match(prompt, /本地画图\/算数\/演示算法必须用 run_code 当场办、互动\/小游戏\/可点页面必须用 show_web 当场办、离线照办，绝不派 delegate_task/);
    assert.match(prompt, /查实时信息\/最新动态必须用 web_search 当场查/); assert.match(prompt, /只有需要主机文件、主机代码仓、长任务、联网深挖（多轮调研）才派 delegate_task/);
    assert.doesNotMatch(prompt, /需要主机文件、代码、长任务/);
  }
  assert.match(toolPromptSection({ connected: false, configured: false }),
    /本地画图\/算数\/演示算法走 run_code、互动页面走 show_web、联网查信息走 web_search\/fetch_page（手机直连，不靠后台），不许连带拒绝/);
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
  const cancelled = await layer.cancelQueued(r2.capsule.id);
  assert.equal(cancelled.ok, true);
  assert.match(cancelled.human, /已取消排队/);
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
  assert.equal(body.tools.length, 14);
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
  assert.match(s.forModel, /确认重派/);
  assert.match(s.forModel, /算了清账/);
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
  // 布尔 confirmed / 模型自填 retry_unknown_id 都不算用户确认
  const boolConfirm = await layer.retryUnknown(u.id, { confirmed: true });
  assert.equal(boolConfirm.needsConfirm, true);
  const selfFilled = await layer.execute({
    name: 'delegate_task', args: { task: '算 84+47', retry_unknown_id: u.id },
  });
  assert.equal(selfFilled.ok, false);
  assert.equal(selfFilled.error, 'retry-needs-user-confirm');
  assert.match(selfFilled.forModel, /自填.*不算|点胶囊/);
  assert.equal(dispatches, 1, '硬闸：无 UI 令牌绝不重派');

  mode = 'done';
  const grant = layer.confirmRetryUnknown(u.id);
  assert.equal(grant.ok, true);
  const retried = await layer.retryUnknown(u.id, { confirmationToken: grant.token });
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

// ---- 冲9.0 C线 P1：账本竞态/saveQueue失败/归一防重/令牌硬闸/按钮出口 ----
const seedUnknown = (storage, entry) => storage.set('sa_tool_queue_v1', JSON.stringify([{
  id: 'u1', args: { task: '算 73+58', title: '算 73+58' }, queuedAt: Date.now(),
  status: 'unknown', reason: 'not-found', hostIds: ['h1'], at: Date.now(), ...entry,
}]));
const failStorage = (base) => {
  const s = { fail: false,
    get: (k) => base.get(k),
    set: (k, v) => (s.fail ? false : base.set(k, v)) };
  return s;
};

test('P1-3 归一化指纹：空白标点大小写礼貌前缀同义动词收敛，数字不同不合并', () => {
  assert.equal(normalizeTaskText('请帮我算一下 73 + 58！谢谢'), normalizeTaskText('算73+58'));
  assert.equal(normalizeTaskText('麻烦计算73+58。'), normalizeTaskText('再算一算 73+58'));
  assert.equal(normalizeTaskText('Please 修 CI'), normalizeTaskText('修ci'));
  assert.notEqual(normalizeTaskText('算73+58'), normalizeTaskText('算73+59'));
  assert.notEqual(normalizeTaskText('写周报'), normalizeTaskText('写月报'));
  const entry = { args: { task: '把CI的失败用例全部修好并跑测试' }, at: Date.now() };
  assert.equal(sameTaskKind('把CI失败用例全部修好跑测试', entry), 'exact');
  assert.equal(sameTaskKind('把CI的失败用例全部修好并跑测试', entry), 'exact');
  assert.equal(sameTaskKind('写一份新的周报汇总', entry), null);
  // 变体只在 24h 窗内拦；归一相等未清账一直拦（exact 不自动过期，
  // 出口是胶囊「确认重派」/「算了清账」，dup 文案明说）
  const vEntry = { args: { task: '把CI失败用例全部修好跑测试' }, at: Date.now() };
  assert.equal(sameTaskKind('把CI失败用例全部修好时跑测试', vEntry), 'variant');
  const old = { ...vEntry, at: Date.now() - 25 * 3600 * 1000 };
  assert.equal(sameTaskKind('把CI失败用例全部修好时跑测试', old), null);
  assert.equal(sameTaskKind('把CI的失败用例全部修好并跑测试',
    { ...entry, at: Date.now() - 25 * 3600 * 1000 }), 'exact');
});

test('P1-3 变体说法绕不过防重复派；不同任务不误伤', async () => {
  let dispatches = 0;
  const storage = memStorage(); seedUnknown(storage);
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] }; },
    }),
    storage, ...fastReconcile,
  });
  for (const variant of ['请帮我算一下 73 + 58！谢谢', '麻烦计算73+58', '再算73+58']) {
    const r = await layer.execute({ name: 'delegate_task', args: { task: variant } });
    assert.equal(r.ok, false, variant);
    assert.equal(r.error, 'unknown-duplicate');
    assert.equal(r.unknownId, 'u1');
  }
  assert.equal(dispatches, 0, '变体说法一律不重复派');
  const diff = await layer.execute({ name: 'delegate_task', args: { task: '算 73+59' } });
  assert.equal(diff.ok, true, '数字不同的新任务不误伤');
  await waitFor(() => dispatches === 1);
  assert.equal(layer.unknownEntries().length, 1, '旧 unknown 账还在');
});

test('P1-1 并发 delegate 不丢账：离线并发排队全入账、id 不重复', async () => {
  const layer = createToolLayer({
    connect: fakeConnect({ state: 'offline' }), storage: memStorage(),
  });
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    layer.execute({ name: 'delegate_task', args: { task: `任务${i}` } })));
  assert.ok(rs.every((r) => r.ok && r.queued));
  const q = layer.queue();
  assert.equal(q.length, 8);
  assert.equal(new Set(q.map((x) => x.id)).size, 8);
  assert.deepEqual(q.map((x) => x.args.task).sort(),
    Array.from({ length: 8 }, (_, i) => `任务${i}`).sort());
});

test('P1-1 并发 task_status 清账不覆盖并发新派的账', async () => {
  const storage = memStorage(); seedUnknown(storage);
  let releaseList;
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return new Promise(() => {}); }, // 新派单挂住，sending 账留存
      async listTasks() {
        await new Promise((r) => { releaseList = r; });
        return { tasks: [{ id: 'h1', title: '算 73+58', status: 'done' }], count: 1 };
      },
    }),
    storage, ...fastReconcile,
  });
  const statusP = layer.execute({ name: 'task_status', args: {} });
  const delegateP = layer.execute({ name: 'delegate_task', args: { task: '另一件新活' } });
  const dr = await delegateP;
  assert.equal(dr.ok, true);
  releaseList();
  const s = await statusP;
  assert.equal(s.resolved.length, 1, 'unknown 对上终态清账');
  const q = layer.queue();
  assert.equal(q.length, 1, '并发新账没被清账快照覆盖');
  assert.equal(q[0].args.task, '另一件新活');
  assert.equal(q[0].status, 'sending');
});

test('P1-1 并发 cancel/clear/delegate 串行化不丢账；外部实例改账版本校验重算', async () => {
  const storage = memStorage();
  storage.set('sa_tool_queue_v1', JSON.stringify([
    { id: 'q1', args: { task: '排队件' }, queuedAt: 1, status: 'queued' },
    { id: 'u1', args: { task: '未明件' }, queuedAt: 1, status: 'unknown', at: Date.now() },
  ]));
  const layer = createToolLayer({
    connect: fakeConnect({ state: 'offline' }), storage,
  });
  const [cancel, clear, dep] = await Promise.all([
    layer.cancelQueued('q1'),
    layer.clearUnknown('u1'),
    layer.execute({ name: 'delegate_task', args: { task: '新排队件' } }),
  ]);
  assert.equal(cancel.ok, true);
  assert.equal(clear.ok, true);
  assert.equal(dep.ok, true);
  assert.deepEqual(layer.queue().map((x) => x.args.task), ['新排队件']);

  // 外部实例在版本校验读时改账：mutate 拿新账重算，不覆盖外部账
  const base = memStorage();
  let armed = false; let gets = 0;
  const tricky = {
    get: (k) => {
      if (armed && (gets += 1) === 2) {
        base.set(k, JSON.stringify([
          { id: 'ext1', args: { task: '外部实例的账' }, queuedAt: 1, status: 'queued' },
        ]));
      }
      return base.get(k);
    },
    set: (k, v) => base.set(k, v),
  };
  const layer2 = createToolLayer({
    connect: fakeConnect({ state: 'offline' }), storage: tricky,
  });
  armed = true;
  const r2 = await layer2.execute({ name: 'delegate_task', args: { task: '我的新件' } });
  assert.equal(r2.ok, true);
  assert.deepEqual(layer2.queue().map((x) => x.args.task).sort(),
    ['外部实例的账', '我的新件'], '版本冲突重算，两边账都在');
});

test('P1-2 saveQueue 失败显式：task_status 清账失败明说、账留存、不落假终态', async () => {
  const base = memStorage(); seedUnknown(base);
  const storage = failStorage(base);
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async listTasks() { return { tasks: [{ id: 'h1', title: '算 73+58', status: 'done' }], count: 1 }; },
    }),
    storage, onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  storage.fail = true;
  const s = await layer.execute({ name: 'task_status', args: {} });
  assert.equal(s.ledgerClearFailed, true);
  assert.deepEqual(s.resolved, [], '清账没存上不报已清');
  assert.match(s.forModel, /清账没存上/);
  assert.equal(layer.unknownEntries().length, 1, '账还留着');
  assert.ok(!receipts.some((r) => r.type === 'done'), '不落假终态胶囊');
  assert.equal(layer.ledgerStorageOk(), false);
  storage.fail = false;
  const s2 = await layer.execute({ name: 'task_status', args: {} });
  assert.equal(s2.resolved.length, 1, '存好了下次查清账');
  assert.equal(layer.unknownEntries().length, 0);
});

test('P1-2 saveQueue 失败显式：直派结账失败发 ledger-error、flush 停冲明说不重派', async () => {
  const base = memStorage();
  const storage = failStorage(base);
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { storage.fail = true; return { text: '', cards: [] }; },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage, onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '没回音的活' } });
  await waitFor(() => receipts.some((r) => r.type === 'ledger-error'));
  assert.match(receipts.find((r) => r.type === 'ledger-error').capsule.line, /账本没存上/);
  assert.equal(layer.queue()[0].status, 'sending', '账没假清，留 sending 待重启转未明');

  const base2 = memStorage();
  base2.set('sa_tool_queue_v1', JSON.stringify([
    { id: 'q1', args: { task: '排队件' }, queuedAt: 1, status: 'queued' },
  ]));
  const storage2 = failStorage(base2);
  let dispatches = 0;
  const receipts2 = [];
  const layer2 = createToolLayer({
    connect: fakeConnect({
      async dispatch() {
        dispatches += 1; storage2.fail = true;
        return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] };
      },
    }),
    storage: storage2, onReceipt: (r) => receipts2.push(r),
  });
  const f = await layer2.flushQueue();
  assert.equal(f.reason, 'storage-failed');
  // F线口径：先落账后报终态，落账失败不覆盖 done 真话——
  // done 照报并附账本警告，不被 ledger-error 顶成状态未明
  const doneR = receipts2.find((r) => r.type === 'done');
  assert.ok(doneR, 'done 真话照报');
  assert.match(doneR.capsule.line, /账本没存上/);
  assert.ok(!receipts2.some((r) => r.type === 'ledger-error'));
  storage2.fail = false;
  await layer2.flushQueue();
  assert.equal(dispatches, 1, '结账失败留 sending，不重派');
});

test('P1-4/5 令牌一次性绑单号；查进度/清账按钮动作人话回执', async () => {
  const storage = memStorage(); seedUnknown(storage);
  let dispatches = 0;
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: '131', cards: [{ id: 'h2', status: 'done' }] }; },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage, onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  const check = await layer.checkUnknown('u1');
  assert.match(check.human, /还是查不到/);
  assert.match(check.human, /确认重派/);
  assert.equal(dispatches, 0, '查进度不派单');

  const grant = layer.confirmRetryUnknown('u1');
  const wrong = await layer.retryUnknown('u1', { confirmationToken: 'forged' });
  assert.equal(wrong.ok, false);
  assert.equal(dispatches, 0, '伪造令牌不放行');
  // 伪造尝试不烧真令牌；真令牌用一次即烧
  const grant2 = layer.confirmRetryUnknown('u1');
  const okRetry = await layer.retryUnknown('u1', { confirmationToken: grant2.token });
  assert.equal(okRetry.ok, true);
  await waitFor(() => dispatches === 1);
  const reuse = await layer.retryUnknown('u1', { confirmationToken: grant2.token });
  assert.equal(reuse.ok, false, '令牌不可重放');
  assert.equal(grant.ok, true);

  // 清账出口：人话 + 胶囊 cleared；清不存在的账明说不乱动
  const storage2 = memStorage(); seedUnknown(storage2);
  const receipts2 = [];
  const layer2 = createToolLayer({
    connect: fakeConnect(), storage: storage2,
    onReceipt: (r) => receipts2.push(r),
  });
  const cleared = await layer2.clearUnknown('u1');
  assert.equal(cleared.ok, true);
  assert.match(cleared.human, /已清账/);
  assert.equal(receipts2.at(-1).capsule.phase, 'cleared');
  const again = await layer2.clearUnknown('u1');
  assert.equal(again.ok, false);
  assert.match(again.human, /不在状态未明账本/);
});

test('P1-4 令牌过期不放行', async () => {
  let clock = Date.now();
  const storage = memStorage();
  storage.set('sa_tool_queue_v1', JSON.stringify([{
    id: 'u9', args: { task: '过期令牌件' }, queuedAt: clock,
    status: 'unknown', reason: 'not-found', hostIds: [], at: clock,
  }]));
  let dispatches = 0;
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] }; },
    }),
    storage, now: () => clock, retryConfirmTtlMs: 1000, ...fastReconcile,
  });
  const grant = layer.confirmRetryUnknown('u9');
  clock += 2000;
  const r = await layer.retryUnknown('u9', { confirmationToken: grant.token });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'retry-needs-user-confirm');
  assert.equal(dispatches, 0);
});


// ---------------- 冲9.0 F线：派单私密闸+指纹 ----------------
const seedUnknowns = (storage, list) => storage.set('sa_tool_queue_v1', JSON.stringify(list));
const unknownEntry = (id, task, extra = {}) => ({
  id, args: { task, title: task.slice(0, 40) }, queuedAt: Date.now(),
  status: 'unknown', reason: 'not-found', hostIds: [], at: Date.now(), ...extra,
});

test('F线私密闸：三按钮全程 fail-closed，账原样保留、令牌不烧、主机不查', async () => {
  const storage = memStorage(); seedUnknown(storage);
  let priv = false; let dispatches = 0; let lists = 0;
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: '131', cards: [{ id: 'h2', status: 'done' }] }; },
      async listTasks() { lists += 1; return { tasks: [{ id: 'h1', title: '算 73+58', status: 'done' }], count: 1 }; },
    }),
    storage, onReceipt: (r) => receipts.push(r),
    isPrivatePaused: () => priv, ...fastReconcile,
  });
  const grant = layer.confirmRetryUnknown('u1');
  assert.equal(grant.ok, true);
  priv = true;
  const check = await layer.checkUnknown('u1');
  assert.equal(check.ok, false); assert.equal(check.error, 'private-paused');
  assert.match(check.human, /私密模式开着/); assert.match(check.human, /账原样留着/);
  assert.equal(lists, 0, '私密下不查主机');
  const grant2 = layer.confirmRetryUnknown('u1');
  assert.equal(grant2.ok, false); assert.equal(grant2.error, 'private-paused');
  assert.ok(!grant2.token, '私密下不发令牌');
  const retry = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(retry.ok, false); assert.equal(retry.error, 'private-paused');
  assert.equal(dispatches, 0, '私密下不重派');
  const clear = await layer.clearUnknown('u1');
  assert.equal(clear.ok, false); assert.equal(clear.error, 'private-paused');
  assert.equal(layer.unknownEntries().length, 1, 'unknown 账原样保留');
  assert.equal(receipts.length, 0, '私密拒绝不落聊天流胶囊');
  // 防重复派闸不丢：私密下 execute 同内容仍被私密闸拦，关私密后 dup 闸还在
  priv = false;
  const dup = await layer.execute({ name: 'delegate_task', args: { task: '算73+58' } });
  assert.equal(dup.error, 'unknown-duplicate');
  assert.match(dup.human, /不会自动过期/);
  assert.match(dup.human, /算了清账/);
  // 令牌没被私密拒绝烧掉：同一令牌关私密后可直接重派
  const okRetry = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(okRetry.ok, true, '私密拒绝不烧令牌');
  assert.match(okRetry.human, /已提交重派，正在派/);
  await waitFor(() => dispatches === 1);
  await waitFor(() => receipts.at(-1)?.type === 'done');
  assert.equal(layer.unknownEntries().length, 0);
});

test('F线私密竞态：查进度途中开私密，主机结果不落流不清账', async () => {
  const storage = memStorage(); seedUnknown(storage);
  let priv = false; let flipOnce = true;
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async listTasks() {
        if (flipOnce) { flipOnce = false; priv = true; } // 查主机途中用户开了私密
        return { tasks: [{ id: 'h1', title: '算 73+58', status: 'done' }], count: 1 };
      },
    }),
    storage, onReceipt: (r) => receipts.push(r),
    isPrivatePaused: () => priv, ...fastReconcile,
  });
  const r = await layer.checkUnknown('u1');
  assert.equal(r.ok, false); assert.equal(r.error, 'private-paused');
  assert.match(r.human, /私密模式开着/);
  assert.equal(receipts.length, 0, '主机 done 结果不落聊天流');
  assert.equal(layer.unknownEntries().length, 1, '账不清、原样保留');
  // 关私密再查：重新对账落终态清账
  priv = false;
  const again = await layer.checkUnknown('u1');
  assert.equal(again.ok, true);
  assert.match(again.human, /对上账了/);
  assert.equal(layer.unknownEntries().length, 0, '关私密再查清账');
  assert.ok(receipts.some((r) => r.type === 'done'));
});

test('F线私密竞态：确认后派发途中被 gov/rejected 拒，旧账恢复不假成功', async () => {
  const storage = memStorage(); seedUnknown(storage);
  let mode = 'gov'; let dispatches = 0;
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() {
        dispatches += 1;
        if (mode === 'gov') {
          const e = new Error('私密模式暂停派单'); e.code = 'gov/rejected'; throw e;
        }
        return { text: '131', cards: [{ id: 'h2', status: 'done' }] };
      },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage, onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  const grant = layer.confirmRetryUnknown('u1');
  const r = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(r.ok, true, '提交时受理');
  assert.match(r.human, /已提交重派，正在派/, '不先报已重派成功');
  await waitFor(() => receipts.some((x) => x.type === 'unknown'
    && /旧账已恢复/.test(x.capsule.line)));
  assert.equal(dispatches, 1);
  const restored = layer.unknownEntries();
  assert.equal(restored.length, 1, '旧 unknown 账恢复');
  assert.equal(restored[0].id, 'u1');
  assert.deepEqual(restored[0].hostIds, ['h1'], '主机卡 id 原样');
  assert.ok(receipts.some((x) => x.type === 'failed' && /没派出去/.test(x.capsule.line)),
    '新单没派出去明说');
  // 防重复派闸还在
  const dup = await layer.execute({ name: 'delegate_task', args: { task: '请算一下73+58' } });
  assert.equal(dup.error, 'unknown-duplicate');
  // 再次确认重派可成功
  mode = 'done';
  const grant2 = layer.confirmRetryUnknown('u1');
  const r2 = await layer.retryUnknown('u1', { confirmationToken: grant2.token });
  assert.equal(r2.ok, true);
  await waitFor(() => receipts.at(-1)?.type === 'done');
  assert.equal(layer.unknownEntries().length, 0);
});

test('F线指纹语料：语义符号/中文数字/同义动词同件，单字主体不同件', () => {
  const same = [
    ['算一百加二十三', '算100+23'], ['算一万五千加两百', '算15000+200'],
    ['算三点五加一', '算3.5+1'], ['备份1.5万条数据到硬盘', '备份15000条数据到硬盘'],
    ['处理文件a的报错问题', '搞定文件a的报错问题'],
    ['弄好服务a的启动问题', '解决服务a的启动问题'],
    ['打开文件a看内容详情', '开启文件a看内容详情'],
    ['关闭服务a并看日志', '停止服务a并看日志'],
    ['重新启动服务a看日志', '重启服务a看日志'],
    ['麻烦您处理一下文件a谢谢', '处理文件a'],
    ['算一加二', '算1+2'], ['升级到v1.4.6版本', '更新到v1.4.6版本'],
    ['12:30提醒我开会', '12:30提醒我开会'],
  ];
  for (const [a, b] of same) {
    assert.equal(sameTaskKind(a, { args: { task: b }, at: Date.now() }), 'exact', `${a} = ${b}`);
  }
  const diff = [
    ['算1.5+2的结果是多少', '算15+2的结果是多少'],
    ['12:30提醒我去开会', '1230提醒我去开会'],
    ['升级到v1.4.6版本看看', '升级到v146版本看看'],
    ['把文件a全部备份到移动硬盘', '把文件b全部备份到移动硬盘'],
    ['重启服务a并看日志输出', '重启服务b并看日志输出'],
    ['写一份周报汇总给领导看', '写一份月报汇总给领导看'],
    ['处理文件a的报错问题', '删除文件a的报错问题'],
    ['打开文件a看内容详情', '关闭文件a看内容详情'],
    ['算一百加二十三', '算一百零一加二十三'],
    ['备份file_a到移动硬盘里', '备份filea到移动硬盘里'],
    ['备份文件a到移动硬盘里', '备份文件a和b到移动硬盘里'],
  ];
  for (const [a, b] of diff) {
    assert.equal(sameTaskKind(a, { args: { task: b }, at: Date.now() }), null, `${a} ≠ ${b}`);
  }
});

test('F线终态顺序：先落账后报 done，落账失败 done 附警告不被覆盖', async () => {
  // 顺序证据：结账落盘那一刻 done 回执还没发
  const base = memStorage();
  const events = [];
  const storage = {
    get: (k) => base.get(k),
    set: (k, v) => {
      const q = JSON.parse(v);
      events.push(q.some((x) => x.status === 'sending') ? 'set:sending' : 'set:settled');
      return base.set(k, v);
    },
  };
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] }; },
    }),
    storage, onReceipt: (r) => events.push(`receipt:${r.type}`), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '顺序件' } });
  await waitFor(() => events.includes('receipt:done'));
  assert.ok(events.indexOf('set:settled') < events.indexOf('receipt:done'),
    `先落账后报终态：${events.join(',')}`);

  // 落账失败：done 真话照报+警告，无 ledger-error 覆盖
  const base2 = memStorage();
  const storage2 = failStorage(base2);
  const receipts2 = [];
  const layer2 = createToolLayer({
    connect: fakeConnect({
      async dispatch() { storage2.fail = true; return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] }; },
    }),
    storage: storage2, onReceipt: (r) => receipts2.push(r), ...fastReconcile,
  });
  await layer2.execute({ name: 'delegate_task', args: { task: '落账失败件' } });
  await waitFor(() => receipts2.some((r) => r.type === 'done'));
  const doneR = receipts2.find((r) => r.type === 'done');
  assert.match(doneR.capsule.line, /账本没存上/);
  assert.match(doneR.capsule.line, /别重复派/);
  assert.ok(!receipts2.some((r) => r.type === 'ledger-error'), '不覆盖已报 done');
  assert.equal(layer2.queue()[0].status, 'sending', '账留 sending 重启转未明');
});

test('F线令牌不烧：dup/queue-full/retry-not-found/存储失败后同一令牌可再用', async () => {
  // dup：两件同内容 unknown，重派 u1 被 u2 闸拦，令牌不烧
  const storage = memStorage();
  seedUnknowns(storage, [unknownEntry('u1', '算 73+58'), unknownEntry('u2', '计算73+58')]);
  let dispatches = 0;
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: '131', cards: [{ id: 'h2', status: 'done' }] }; },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage, ...fastReconcile,
  });
  const grant = layer.confirmRetryUnknown('u1');
  const dupR = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(dupR.ok, false); assert.equal(dupR.error, 'unknown-duplicate');
  assert.match(dupR.human, /确认没用掉/);
  assert.equal(dispatches, 0);
  assert.equal(layer.unknownEntries().length, 2, '两件账都原样保留');
  await layer.clearUnknown('u2');
  const okR = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(okR.ok, true, 'dup 后同一令牌可再用');
  await waitFor(() => dispatches === 1);

  // queue-full：离线排队满 20，重派被拒令牌不烧，腾位后可再用
  const storage2 = memStorage();
  seedUnknowns(storage2, [unknownEntry('u1', '离线重派件'),
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `q${i}`, args: { task: `排队件${i}` }, queuedAt: i, status: 'queued',
    }))]);
  const layer2 = createToolLayer({
    connect: fakeConnect({ state: 'offline' }), storage: storage2,
  });
  const grant2 = layer2.confirmRetryUnknown('u1');
  const fullR = await layer2.retryUnknown('u1', { confirmationToken: grant2.token });
  assert.equal(fullR.ok, false); assert.equal(fullR.error, 'queue-full');
  assert.match(fullR.human, /确认没用掉/);
  assert.equal(layer2.unknownEntries().length, 1, '旧账保留');
  await layer2.cancelQueued('q0');
  const okR2 = await layer2.retryUnknown('u1', { confirmationToken: grant2.token });
  assert.equal(okR2.ok, true, 'queue-full 后同一令牌可再用');
  assert.equal(okR2.queued, true);

  // retry-not-found：账被外部清掉后重派明说，令牌不烧，账回来可再用
  const storage3 = memStorage(); seedUnknown(storage3);
  const layer3 = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '131', cards: [{ id: 'h2', status: 'done' }] }; },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage: storage3, ...fastReconcile,
  });
  const grant3 = layer3.confirmRetryUnknown('u1');
  seedUnknowns(storage3, []); // 外部实例清账
  const nfR = await layer3.retryUnknown('u1', { confirmationToken: grant3.token });
  assert.equal(nfR.ok, false); assert.equal(nfR.error, 'unknown-not-found');
  seedUnknown(storage3); // 账恢复（外部实例写回）
  const okR3 = await layer3.retryUnknown('u1', { confirmationToken: grant3.token });
  assert.equal(okR3.ok, true, 'retry-not-found 后同一令牌可再用');

  // 存储失败：决策落盘失败令牌不烧，修好后可再用
  const base4 = memStorage(); seedUnknown(base4);
  const storage4 = failStorage(base4);
  const layer4 = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '131', cards: [{ id: 'h2', status: 'done' }] }; },
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage: storage4, ...fastReconcile,
  });
  const grant4 = layer4.confirmRetryUnknown('u1');
  storage4.fail = true;
  const sfR = await layer4.retryUnknown('u1', { confirmationToken: grant4.token });
  assert.equal(sfR.ok, false); assert.equal(sfR.error, 'queue-storage');
  assert.match(sfR.human, /确认没用掉/);
  storage4.fail = false;
  const okR4 = await layer4.retryUnknown('u1', { confirmationToken: grant4.token });
  assert.equal(okR4.ok, true, '存储失败后同一令牌可再用');
});

test('F线 prune 明说：unknown 超 20 挤出最旧件发胶囊明说丢账', async () => {
  const storage = memStorage();
  seedUnknowns(storage, Array.from({ length: 20 }, (_, i) =>
    unknownEntry(`u${i}`, `旧未明件${i}`, { at: Date.now() - (20 - i) * 1000 })));
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { return { text: '', cards: [] }; }, // no-evidence → unknown
      async listTasks() { return { tasks: [], count: 0 }; },
    }),
    storage, onReceipt: (r) => receipts.push(r), ...fastReconcile,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '新没回音的活' } });
  await waitFor(() => receipts.some((r) => r.type === 'unknown-pruned'));
  const pruned = receipts.find((r) => r.type === 'unknown-pruned');
  assert.match(pruned.capsule.line, /旧未明件0/);
  assert.match(pruned.capsule.line, /移出账本/);
  assert.match(pruned.capsule.line, /防重复派闸对它们也失效/);
  assert.equal(layer.unknownEntries().length, 20);
  assert.ok(!layer.unknownEntries().some((x) => x.id === 'u0'), '最旧件已挤出');
  assert.ok(layer.unknownEntries().some((x) => x.args.task === '新没回音的活'));
});

test('F线 flush 私密竞态：冲队列途中开私密回队首不丢单', async () => {
  const storage = memStorage();
  seedUnknowns(storage, [{ id: 'q1', args: { task: '排队件' }, queuedAt: 1, status: 'queued' }]);
  let privCalls = 0; let priv = false; let dispatches = 0;
  const receipts = [];
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] }; },
    }),
    storage, onReceipt: (r) => receipts.push(r),
    // flush 入口查时未开、真正发出前开了私密
    isPrivatePaused: () => { privCalls += 1; return priv || privCalls > 1; },
    ...fastReconcile,
  });
  const f = await layer.flushQueue();
  assert.equal(dispatches, 0, '私密下不派');
  assert.equal(f.remaining, 1, '排队件不丢');
  assert.equal(layer.queue()[0].status, 'queued', '回队首保序');
  assert.ok(receipts.some((r) => r.type === 'queued' && /私密模式开着，先排队/.test(r.capsule.line)));
  privCalls = 0; priv = false;
  // 关私密后正常冲（判定恢复 false：privCalls 计数重置后首查 false，
  // startDispatch 查时 privCalls>1 会误判，改用开关）
  const layer2 = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: 'ok', cards: [{ id: 'h2', status: 'done' }] }; },
    }),
    storage, isPrivatePaused: () => false, ...fastReconcile,
  });
  const f2 = await layer2.flushQueue();
  assert.equal(f2.flushed, 1);
  assert.equal(dispatches, 1);
  assert.equal(layer2.queue().length, 0);
});
