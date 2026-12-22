// pi 残差修复验收（2026-12-22 用户放行）：胶囊 done 闭环 SSE 时序
// 对账 + 五项复评残差（校验差分对齐/anthropic 拼接/400 分类收窄；
// 双插话顺序与插话记忆抽取在 dom-steering.test.mjs）。零真 key。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const {
  validateToolCall, availableToolSchemas, createToolLayer, toAnthropicTools,
  parseJsonIntent,
} = await import('../src/modules/tool-layer.js');
const { compile } = await import('../src/modules/pi-schema-lite.js');
const { createPiToolLoop } = await import('../src/modules/pi-agent.js');
const { llm, chatWithTools } = await import('../src/modules/llm.js');
const memStorage = () => {
  const m = new Map();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const waitReceipt = async (receipts, type) => {
  for (let i = 0; i < 200 && receipts.at(-1)?.type !== type; i++) await delay(10);
};

test('胶囊 done 闭环：流关时卡 running，对账轮询到 done 落 done 胶囊', async () => {
  const receipts = [];
  let polls = 0;
  const layer = createToolLayer({
    connect: {
      configured: true, state: 'connected',
      async dispatch({ onEvent }) {
        onEvent?.({ kind: 'card', card: { id: 't1', title: '短文', status: 'running' } });
        return { text: '短文写好了', cards: [{ id: 't1', title: '短文', status: 'running' }] };
      },
      async listTasks() {
        polls += 1;
        return { tasks: [{ id: 't1', title: '短文', status: polls < 2 ? 'running' : 'done' }], count: 1 };
      },
    },
    storage: memStorage(), onReceipt: (r) => receipts.push(r),
    reconcilePollMs: 1, reconcileAttempts: 5,
  });
  await layer.execute({ name: 'delegate_task', args: { task: '写短文' } });
  await waitReceipt(receipts, 'done');
  assert.equal(receipts.at(-1).type, 'done', '对账到终态落 done 不落 unknown');
  assert.equal(receipts.at(-1).capsule.phase, 'done');
  assert.match(receipts.at(-1).rawText, /短文写好了/);
});

test('胶囊对账预算耗尽：仍 running 诚实 unknown 不假 done', async () => {
  const receipts = [];
  const layer = createToolLayer({
    connect: {
      configured: true, state: 'connected',
      async dispatch() {
        return { text: '还在跑', cards: [{ id: 't1', status: 'running' }] };
      },
      async listTasks() {
        return { tasks: [{ id: 't1', status: 'running' }], count: 1 };
      },
    },
    storage: memStorage(), onReceipt: (r) => receipts.push(r),
    reconcilePollMs: 1, reconcileAttempts: 2,
  });
  await layer.execute({ name: 'delegate_task', args: { task: 'x' } });
  await waitReceipt(receipts, 'unknown');
  assert.equal(receipts.at(-1).type, 'unknown');
});

test('校验差分对齐：lite 与 tool-layer 对同一矩阵同判', () => {
  const schemas = Object.fromEntries(availableToolSchemas().map((t) => [t.name, t.parameters]));
  const cases = [
    ['delegate_task', { task: '修 CI' }],
    ['delegate_task', { task: '   ' }],
    ['delegate_task', { task: '' }],
    ['delegate_task', {}],
    ['delegate_task', { task: 'x', title: '' }],
    ['delegate_task', { task: 'x', title: null }],
    ['delegate_task', { task: 'x', bogus: 1 }],
    ['delegate_task', { task: 42 }],
    ['delegate_task', { task: 'x'.repeat(4001) }],
    ['delegate_task', { task: ` ${'x'.repeat(4000)}` }],
    ['host_recall', { query: 'pnpm', limit: 5 }],
    ['host_recall', { query: 'pnpm', limit: true }],
    ['host_recall', { query: 'pnpm', limit: [5] }],
    ['host_recall', { query: 'pnpm', limit: 0 }],
    ['host_recall', { query: 'pnpm', limit: 21 }],
    ['host_recall', { query: 'pnpm', limit: 2.5 }],
    ['needs_you', {}],
    ['needs_you', { x: 1 }],
  ];
  for (const [name, args] of cases) {
    const lite = compile(schemas[name]).parse(structuredClone(args));
    const mine = validateToolCall(name, structuredClone(args));
    assert.equal(lite.ok, mine.ok, `${name} ${JSON.stringify(args).slice(0, 60)} lite=${lite.ok} mine=${mine.ok}`);
  }
});

test('anthropic 拼接：input_json_delta 多片切碎（含中文/转义）累积成参', async () => {
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: 'test-key',
    model: 'mock-1', protocol: 'anthropic',
  });
  const full = JSON.stringify({ query: '项目"pnpm"配置', limit: 3 });
  const pieces = [full.slice(0, 5), full.slice(5, 13), full.slice(13, 14), full.slice(14)];
  const lines = [
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'u1', name: 'host_recall', input: {} } },
    ...pieces.map((p) => ({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: p } })),
    { type: 'content_block_stop', index: 0 },
    { type: 'message_stop' },
  ];
  const fetchImpl = async () => new Response(
    lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join(''),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  const res = await chatWithTools([{ role: 'user', content: '查记忆' }], () => {}, {
    fetchImpl, tools: toAnthropicTools(), sleep: async () => {},
  });
  assert.deepEqual(res.toolCalls, [
    { id: 'u1', name: 'host_recall', args: { query: '项目"pnpm"配置', limit: 3 } },
  ]);
});

test('400 分类收窄：普通 400 文案含 tool 不误降级、不缓存', async () => {
  let plainCalls = 0;
  const loop = createPiToolLoop({
    protocol: 'openai', tools: availableToolSchemas(), parseJsonIntent,
    providerKey: 'openai|prov-y|https://example.invalid|model-y',
    executeTool: async () => ({ ok: true, forModel: 'x' }),
    chatWithTools: async () => {
      const e = new Error('invalid request: tool result message missing tool_call_id');
      e.code = 'llm/bad-response'; e.status = 400;
      throw e;
    },
    chatStream: async (msgs, onDelta) => { plainCalls += 1; onDelta('降级了'); return '降级了'; },
  });
  await assert.rejects(loop.run({
    systemPrompt: '你是小桃', messages: [{ role: 'user', content: '办件事' }],
  }), /tool_call_id/);
  assert.equal(plainCalls, 0, '普通 400 不降级 JSON 意图');
});
