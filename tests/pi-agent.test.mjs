// pi-agent-core 吸收验收（2026-12-22）：pi 管循环（steering/
// follow-up/中止/事件流/并行工具/schema 校验），自研保留传输
// （chatWithTools mock）、权限闸/胶囊/断连队列（tool-layer 真件）、
// JSON 意图兜底与防打转上限。零真 key、零真主机。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const {
  createPiToolLoop, createPiStreamFn, piMessagesToLlm, PI_AGENT_CORE_VERSION,
} = await import('../src/modules/pi-agent.js');
const {
  availableToolSchemas, parseJsonIntent, createToolLayer,
} = await import('../src/modules/tool-layer.js');

const READ_TOOL = {
  name: 'task_status', label: '查后台进度', description: '查进度',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  executionMode: 'parallel',
};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// 脚本化模型：responses 逐轮消费，记录每轮 llm 消息。
function scriptedLoop({ responses, executeTool, tools = [READ_TOOL], ...rest }) {
  const calls = [];
  let i = 0;
  const loop = createPiToolLoop({
    protocol: 'openai',
    tools,
    executeTool: executeTool || (async () => ({ ok: true, forModel: '工具结果' })),
    parseJsonIntent,
    chatWithTools: async (msgs, onDelta, opts) => {
      calls.push({ msgs, opts });
      const r = responses[Math.min(i, responses.length - 1)];
      i += 1;
      if (typeof r === 'function') return r(msgs, onDelta, opts);
      if (r.text) onDelta(r.text);
      return { text: r.text || '', toolCalls: r.toolCalls || [] };
    },
    ...rest,
  });
  return { loop, calls };
}
const runOnce = (loop, extra = {}) => loop.run({
  systemPrompt: '你是小桃',
  messages: [{ role: 'user', content: '办件事' }],
  ...extra,
});

test('版本锁定：pi-agent-core/esbuild 精确版本，pi-ai/pi-coding-agent 非直接依赖', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.dependencies['@earendil-works/pi-agent-core'], PI_AGENT_CORE_VERSION);
  assert.match(PI_AGENT_CORE_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(pkg.devDependencies.esbuild, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.dependencies['@earendil-works/pi-ai'], undefined);
  assert.equal(pkg.dependencies['@earendil-works/pi-coding-agent'], undefined);
  assert.equal(pkg.devDependencies['@earendil-works/pi-ai'], undefined);
});

test('streamFn 适配：事件流 start/text/toolcall/done + result 终局', async () => {
  const streamFn = createPiStreamFn({
    protocol: 'openai', tools: [READ_TOOL], parseJsonIntent,
    chatWithTools: async (msgs, onDelta, opts) => {
      assert.equal(opts.tools[0].function.name, 'task_status');
      onDelta('我看看');
      return { text: '我看看', toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] };
    },
  });
  const stream = streamFn(
    { id: 'mock-1' },
    { messages: [
      { role: 'system', content: '你是小桃', timestamp: 1 },
      { role: 'user', content: '进度', timestamp: 2 },
    ] },
    {},
  );
  const types = [];
  for await (const ev of stream) types.push(ev.type);
  assert.deepEqual(types, ['start', 'text_start', 'text_delta', 'text_end',
    'toolcall_start', 'toolcall_end', 'done']);
  const final = await stream.result();
  assert.equal(final.stopReason, 'toolUse');
  assert.equal(final.content[1].name, 'task_status');
});

test('消息转换：anthropic toolResult 合并、openai tool 角色、system 透传', () => {
  const msgs = [
    { role: 'system', content: '你是小桃', timestamp: 1 },
    { role: 'user', content: '查', timestamp: 2 },
    { role: 'assistant', content: [
      { type: 'text', text: '好' },
      { type: 'toolCall', id: 'a', name: 'task_status', arguments: {} },
      { type: 'toolCall', id: 'b', name: 'needs_you', arguments: {} },
    ], stopReason: 'toolUse', timestamp: 3 },
    { role: 'toolResult', toolCallId: 'a', toolName: 'task_status',
      content: [{ type: 'text', text: '结果A' }], isError: false, timestamp: 4 },
    { role: 'toolResult', toolCallId: 'b', toolName: 'needs_you',
      content: [{ type: 'text', text: '结果B' }], isError: false, timestamp: 5 },
  ];
  const anthropic = piMessagesToLlm(msgs, 'anthropic');
  assert.equal(anthropic[2].content[1].type, 'tool_use');
  assert.equal(anthropic[3].role, 'user');
  assert.deepEqual(anthropic[3].content.map((b) => b.tool_result_id || b.tool_use_id), ['a', 'b']);
  const openai = piMessagesToLlm(msgs, 'openai');
  assert.equal(openai[2].tool_calls.length, 2);
  assert.deepEqual(openai.slice(3).map((m) => [m.role, m.tool_call_id, m.content]),
    [['tool', 'a', '结果A'], ['tool', 'b', '结果B']]);
});

test('原生工具循环：执行结果喂回转述，事件流完整', async () => {
  const events = [];
  const { loop, calls } = scriptedLoop({
    responses: [
      { text: '我看看', toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] },
      { text: '有 1 件在办' },
    ],
    executeTool: async () => ({ ok: true, forModel: '后台有 1 件在办' }),
    onEvent: (e) => events.push(e.type),
  });
  const deltas = [];
  const res = await runOnce(loop, { onDelta: (d) => deltas.push(d) });
  assert.equal(res.text, '我看看\n有 1 件在办');
  assert.equal(deltas.join(''), res.text);
  assert.equal(calls[1].msgs.at(-1).role, 'tool');
  assert.match(calls[1].msgs.at(-1).content, /1 件在办/);
  assert.deepEqual(events.filter((t) => t.startsWith('agent_')), ['agent_start', 'agent_end']);
  assert.ok(events.includes('tool_execution_start'));
  assert.ok(events.includes('tool_execution_end'));
  assert.equal(events.filter((t) => t === 'turn_end').length, 2);
});

test('JSON 意图兜底：意图 JSON 不上屏，转工具调用后转述', async () => {
  const executed = [];
  const { loop, calls } = scriptedLoop({
    tools: availableToolSchemas(),
    responses: [
      async (msgs, onDelta) => {
        const json = '{"tool":"task_status","args":{}}';
        onDelta(json.slice(0, 10));
        onDelta(json.slice(10));
        return { text: json, toolCalls: [] };
      },
      { text: '查到了，没事在办' },
    ],
    executeTool: async (c) => { executed.push(c); return { ok: true, forModel: '后台现在没有任务' }; },
  });
  const deltas = [];
  const res = await runOnce(loop, { onDelta: (d) => deltas.push(d) });
  assert.equal(executed[0].name, 'task_status');
  assert.ok(!deltas.join('').includes('{'), '意图 JSON 不许刷到用户脸上');
  assert.equal(res.text, '查到了，没事在办');
  assert.equal(calls[1].msgs.at(-1).role, 'tool');
});

test('供应商不支持 tools：降级 chatStream + JSON 意图，后续轮不再试原生', async () => {
  let nativeCalls = 0;
  let plainCalls = 0;
  const executed = [];
  const loop = createPiToolLoop({
    protocol: 'openai', tools: availableToolSchemas(), parseJsonIntent,
    executeTool: async (c) => { executed.push(c); return { ok: true, forModel: '没有等确认的事' }; },
    chatWithTools: async () => {
      nativeCalls += 1;
      const e = new Error('tools parameter not supported');
      e.code = 'llm/bad-response'; e.status = 400;
      throw e;
    },
    chatStream: async (msgs, onDelta) => {
      plainCalls += 1;
      const text = plainCalls === 1 ? '{"tool":"needs_you","args":{}}' : '没有等你确认的事';
      onDelta(text);
      return text;
    },
  });
  const res = await runOnce(loop);
  assert.equal(nativeCalls, 1);
  assert.equal(plainCalls, 2);
  assert.equal(executed[0].name, 'needs_you');
  assert.equal(res.text, '没有等你确认的事');
});

test('并行工具：只读工具并发执行，结果按源序回喂', async () => {
  const started = [];
  let release;
  const bothStarted = new Promise((r) => { release = r; });
  const tools = ['task_status', 'needs_you'].map((name) => ({
    ...READ_TOOL, name, label: name,
  }));
  const { loop, calls } = scriptedLoop({
    tools,
    responses: [
      { toolCalls: [
        { id: 'a', name: 'task_status', args: {} },
        { id: 'b', name: 'needs_you', args: {} },
      ] },
      { text: '都查完了' },
    ],
    executeTool: async (c) => {
      started.push(c.name);
      if (started.length === 2) release();
      await Promise.race([bothStarted, delay(1000).then(() => { throw new Error('未并发'); })]);
      await delay(c.name === 'task_status' ? 30 : 0); // 先发后完成
      return { ok: true, forModel: `${c.name} 结果` };
    },
  });
  const res = await runOnce(loop);
  assert.deepEqual(started, ['task_status', 'needs_you']);
  assert.equal(res.text, '都查完了');
  const toolMsgs = calls[1].msgs.filter((m) => m.role === 'tool');
  assert.deepEqual(toolMsgs.map((m) => m.tool_call_id), ['a', 'b'], '完成序不乱回喂源序');
});

test('delegate sequential：整批串行，非幂等派单不与只读并发', async () => {
  const order = [];
  const tools = [
    { name: 'delegate_task', label: '派单', description: 'x', executionMode: 'sequential',
      parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] } },
    READ_TOOL,
  ];
  const { loop } = scriptedLoop({
    tools,
    responses: [
      { toolCalls: [
        { id: 'd', name: 'delegate_task', args: { task: '重活' } },
        { id: 's', name: 'task_status', args: {} },
      ] },
      { text: '派了也查了' },
    ],
    executeTool: async (c) => {
      order.push(`start:${c.name}`);
      await delay(20);
      order.push(`end:${c.name}`);
      return { ok: true, forModel: 'ok' };
    },
  });
  await runOnce(loop);
  assert.deepEqual(order, [
    'start:delegate_task', 'end:delegate_task', 'start:task_status', 'end:task_status',
  ]);
});

test('steering：工具执行中插话，下一轮注入且计数重置', async () => {
  const { loop, calls } = scriptedLoop({
    responses: [
      { toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] },
      { text: '按新要求查完了' },
    ],
    executeTool: async () => {
      await delay(30);
      return { ok: true, forModel: '旧结果' };
    },
  });
  const pending = runOnce(loop);
  await delay(10);
  assert.equal(loop.steer('改查需要确认的'), true);
  const res = await pending;
  assert.equal(res.text, '按新要求查完了');
  const second = calls[1].msgs;
  assert.ok(second.some((m) => m.role === 'user' && m.content === '改查需要确认的'),
    'steering 消息注入下一轮');
  assert.equal(loop.steer('没在跑'), false, '无运行循环不假排队');
});

test('follow-up：本轮停下后排队消息续跑', async () => {
  const { loop, calls } = scriptedLoop({
    responses: [
      async (msgs, onDelta) => {
        await delay(30);
        onDelta('第一件办完');
        return { text: '第一件办完', toolCalls: [] };
      },
      { text: '总结好了' },
    ],
  });
  const pending = runOnce(loop);
  await delay(10);
  assert.equal(loop.followUp('再总结一句'), true);
  const res = await pending;
  assert.equal(res.text, '第一件办完\n总结好了');
  assert.ok(calls[1].msgs.some((m) => m.role === 'user' && m.content === '再总结一句'));
});

test('中止：loop.abort 与外部 signal 都以 llm/aborted 拒绝', async () => {
  const hang = (msgs, onDelta, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error('已取消本次模型请求');
      e.code = 'llm/aborted';
      reject(e);
    }, { once: true });
  });
  const a = scriptedLoop({ responses: [hang] });
  const pendingA = runOnce(a.loop);
  await delay(10);
  a.loop.abort();
  await assert.rejects(pendingA, (e) => e.code === 'llm/aborted');

  const b = scriptedLoop({ responses: [hang] });
  const ctl = new AbortController();
  const pendingB = runOnce(b.loop, { signal: ctl.signal });
  await delay(10);
  ctl.abort();
  await assert.rejects(pendingB, (e) => e.code === 'llm/aborted');
});

test('防打转上限：3 轮截断、派单只执行 1 次、拦截原因喂回模型', async () => {
  let executed = 0;
  const tools = [{
    name: 'delegate_task', label: '派单', description: 'x', executionMode: 'sequential',
    parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] },
  }];
  const { loop, calls } = scriptedLoop({
    tools,
    responses: [{ toolCalls: [{ id: 'd', name: 'delegate_task', args: { task: '重活' } }] }],
    executeTool: async () => { executed += 1; return { ok: true, forModel: '已派' }; },
  });
  const res = await runOnce(loop);
  assert.equal(calls.length, 3, '最多 3 轮模型调用');
  assert.equal(executed, 1, '派单只真执行一次');
  assert.match(calls[2].msgs.at(-1).content, /一次办一件/);
  assert.match(res.text, /胶囊/);
});

test('schema 校验：非法参数不进执行器，错误结果喂回模型', async () => {
  let executed = 0;
  const { loop, calls } = scriptedLoop({
    tools: availableToolSchemas(),
    responses: [
      { toolCalls: [{ id: 'h', name: 'host_recall', args: { query: 'x', limit: 99 } }] },
      { text: '参数不对，我换个查法' },
    ],
    executeTool: async () => { executed += 1; return { ok: true, forModel: '不该执行' }; },
  });
  const res = await runOnce(loop);
  assert.equal(executed, 0);
  assert.equal(calls[1].msgs.at(-1).role, 'tool');
  assert.match(calls[1].msgs.at(-1).content, /limit|99|maximum/i);
  assert.equal(res.text, '参数不对，我换个查法');
});

test('错误透传：模型错误 code 不丢，事件流仍收尾', async () => {
  const events = [];
  const { loop } = scriptedLoop({
    responses: [async () => {
      const e = new Error('模型 API 鉴权失败（401）');
      e.code = 'llm/auth';
      throw e;
    }],
    onEvent: (e) => events.push(e.type),
  });
  await assert.rejects(runOnce(loop), (e) => e.code === 'llm/auth');
  assert.ok(events.includes('agent_end'));
});

test('胶囊/断连队列语义不丢：pi 派单断连排队，胶囊回执照常推', async () => {
  const receipts = [];
  const store = new Map();
  const layer = createToolLayer({
    connect: {
      configured: true, state: 'offline',
      dispatch: async () => { throw new Error('不该直派'); },
      listTasks: async () => ({ tasks: [] }),
      pendingTasks: async () => ({ tasks: [] }),
      recallHost: async () => ({ items: [] }),
    },
    storage: {
      get: (k) => store.get(k) ?? null,
      set: (k, v) => store.set(k, v),
    },
    onReceipt: (r) => receipts.push(r),
  });
  const { loop } = scriptedLoop({
    tools: availableToolSchemas(),
    responses: [
      { toolCalls: [{ id: 'd1', name: 'delegate_task', args: { task: '修 CI', title: '修 CI' } }] },
      { text: '排上队了，连上就办' },
    ],
    executeTool: (c) => layer.execute(c),
  });
  const res = await runOnce(loop);
  assert.equal(res.text, '排上队了，连上就办');
  assert.equal(layer.queue().length, 1, '断连队列留账');
  assert.equal(layer.queue()[0].status, 'queued');
  assert.equal(receipts[0].type, 'queued');
  assert.equal(receipts[0].capsule.phase, 'queued');
  assert.match(receipts[0].capsule.line, /排队中/);
});

// ---- 2026-12-22 三席评审修复回归 ----

test('工具执行中 abort：delegate 跑完但下一轮不生成，已派单留账', async () => {
  const executed = [];
  const tools = [
    { name: 'delegate_task', label: '派单', description: 'x', executionMode: 'sequential',
      parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] } },
    READ_TOOL,
  ];
  const { loop, calls } = scriptedLoop({
    tools,
    responses: [
      { text: '交给我', toolCalls: [
        { id: 'd', name: 'delegate_task', args: { task: '重活' } },
        { id: 's', name: 'task_status', args: {} },
      ] },
      { text: '不该生成的转述' },
    ],
    executeTool: async (c) => {
      executed.push(c.name);
      await delay(40); // 工具执行中 abort，工具本身跑完
      return { ok: true, forModel: '已派' };
    },
  });
  const pending = runOnce(loop);
  await delay(15);
  loop.abort();
  await assert.rejects(pending, (e) => {
    assert.equal(e.code, 'llm/aborted');
    assert.equal(e.delegateDispatched, true, '已派单事实留账给 UI 明说');
    assert.deepEqual(e.executedTools, ['delegate_task']);
    return true;
  });
  assert.equal(calls.length, 1, 'abort 后下一轮模型不许照常生成（传输 mock 无视 signal 也拦）');
  assert.deepEqual(executed, ['delegate_task'], '同批后续工具被 beforeToolCall 拦截');
});

test('外部 signal 工具中 abort：同口径截断下一轮', async () => {
  const { loop, calls } = scriptedLoop({
    responses: [
      { toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] },
      { text: '不该生成' },
    ],
    executeTool: async () => { await delay(40); return { ok: true, forModel: '结果' }; },
  });
  const ctl = new AbortController();
  const pending = runOnce(loop, { signal: ctl.signal });
  await delay(15);
  ctl.abort();
  await assert.rejects(pending, (e) => e.code === 'llm/aborted'
    && e.delegateDispatched === false);
  assert.equal(calls.length, 1);
});

test('anthropic 原生工具循环端到端：tool_use/tool_result 合并回喂转述', async () => {
  const executed = [];
  const tools = ['task_status', 'needs_you'].map((name) => ({
    ...READ_TOOL, name, label: name,
  }));
  const { loop, calls } = scriptedLoop({
    protocol: 'anthropic',
    tools,
    responses: [
      { text: '我看看', toolCalls: [
        { id: 'a', name: 'task_status', args: {} },
        { id: 'b', name: 'needs_you', args: {} },
      ] },
      { text: '都查完了，没事等你' },
    ],
    executeTool: async (c) => {
      executed.push(c.name);
      return { ok: true, forModel: `${c.name} 结果` };
    },
  });
  const res = await runOnce(loop);
  assert.equal(res.text, '我看看\n都查完了，没事等你');
  assert.deepEqual(executed, ['task_status', 'needs_you']);
  assert.ok(calls[0].opts.tools[0].input_schema, 'anthropic 规格走 input_schema');
  assert.equal(calls[0].opts.tools[0].input_schema.type, 'object');
  const second = calls[1].msgs;
  const assistant = second.find((m) => m.role === 'assistant');
  assert.deepEqual(assistant.content.filter((b) => b.type === 'tool_use').map((b) => b.id),
    ['a', 'b']);
  const toolUser = second.at(-1);
  assert.equal(toolUser.role, 'user');
  assert.deepEqual(toolUser.content.map((b) => [b.type, b.tool_use_id]),
    [['tool_result', 'a'], ['tool_result', 'b']],
    '连续 toolResult 合并一条 user 多块回喂');
});

test('nativeUnsupported 按供应商配置缓存：同配置不再吃 400，换配置重试原生', async () => {
  const { clearNativeUnsupportedCache } = await import('../src/modules/pi-agent.js');
  clearNativeUnsupportedCache();
  let nativeCalls = 0;
  const makeLoop = (providerKey) => createPiToolLoop({
    protocol: 'openai', tools: availableToolSchemas(), parseJsonIntent,
    providerKey,
    executeTool: async () => ({ ok: true, forModel: '没有等确认的事' }),
    chatWithTools: async () => {
      nativeCalls += 1;
      const e = new Error('tools parameter not supported');
      e.code = 'llm/bad-response'; e.status = 400;
      throw e;
    },
    chatStream: async (msgs, onDelta) => {
      const last = msgs.at(-1);
      const text = last?.role === 'tool' ? '没有等你确认的事' : '{"tool":"needs_you","args":{}}';
      onDelta(text);
      return text;
    },
  });
  const key = 'openai|prov-x|https://example.invalid|model-x';
  assert.equal((await runOnce(makeLoop(key))).text, '没有等你确认的事');
  assert.equal(nativeCalls, 1);
  // 同一供应商配置的新消息（新 loop 实例）：直接 JSON 意图，不再试原生
  assert.equal((await runOnce(makeLoop(key))).text, '没有等你确认的事');
  assert.equal(nativeCalls, 1, '同配置缓存命中，免每轮吃 400');
  // 换模型/供应商：缓存不串账，重新试原生
  assert.equal((await runOnce(makeLoop(`${key}-other`))).text, '没有等你确认的事');
  assert.equal(nativeCalls, 2);
  clearNativeUnsupportedCache();
});

test('pi-schema-lite：子集校验/coerce/fail-closed 与注册表 schema 对齐', async () => {
  const { compile } = await import('../src/modules/pi-schema-lite.js');
  const recall = availableToolSchemas().find((t) => t.name === 'host_recall');
  const v = compile(recall.parameters, { coerce: true });
  assert.deepEqual(v.parse({ query: 'x', limit: '5' }),
    { ok: true, value: { query: 'x', limit: 5 } }, '数字字符串 coerce');
  assert.deepEqual(v.parse({ query: 'x', limit: null }),
    { ok: true, value: { query: 'x' } }, '可选 null 视为未提供');
  const over = v.parse({ query: 'x', limit: 99 });
  assert.equal(over.ok, false);
  assert.equal(over.errors[0].path, '/limit');
  assert.match(over.errors[0].message, /maximum/);
  assert.equal(v.parse({ limit: 5 }).ok, false, '缺必填拒绝');
  assert.equal(v.parse({ query: 'x', bogus: 1 }).ok, false, '未知字段拒绝');
  assert.equal(v.parse({ query: 'x'.repeat(501) }).ok, false, '超长拒绝');
  const unsupported = compile(
    { type: 'string', format: 'email' }, { coerce: true }).parse('a@b.c');
  assert.equal(unsupported.ok, false, '子集外关键字 fail-closed 不静默放行');
  assert.match(unsupported.errors[0].message, /unsupported/);
});

test('bundle alias 瘦身：pi-schema 不进包，轻校验在产物里真拦截', async () => {
  const buildSrc = readFileSync(new URL('../scripts/build.mjs', import.meta.url), 'utf8');
  assert.match(buildSrc, /'@earendil-works\/pi-schema':.*pi-schema-lite\.js/,
    'build 必须 alias pi-schema 到轻校验');
  assert.match(buildSrc, /pi-schema\\\/.*test\(f\)|pi-schema.*banned|banned.*pi-schema/s,
    'build 门禁须禁 pi-schema 本体进 bundle');
  const esbuild = await import('esbuild');
  const lite = new URL('../src/modules/pi-schema-lite.js', import.meta.url).pathname;
  const result = await esbuild.build({
    entryPoints: [new URL('../src/modules/pi-agent.js', import.meta.url).pathname],
    bundle: true, write: false, format: 'esm', platform: 'browser',
    target: 'es2022', minify: true, treeShaking: true, charset: 'utf8',
    legalComments: 'none', metafile: true, logLevel: 'silent',
    alias: {
      '@earendil-works/pi-schema': lite,
      '@earendil-works/pi-schema/formats': lite,
    },
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(!inputs.some((f) => f.includes('node_modules/@earendil-works/pi-schema/')),
    '完整 pi-schema 不进 bundle');
  const code = result.outputFiles[0].text;
  assert.ok(Buffer.byteLength(code) < 45_000,
    `瘦身后 bundle 应远低于旧 83,990B，实测 ${Buffer.byteLength(code)}B`);
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  let executed = 0;
  const loop = mod.createPiToolLoop({
    protocol: 'openai', tools: availableToolSchemas(), parseJsonIntent,
    executeTool: async () => { executed += 1; return { ok: true, forModel: '不该执行' }; },
    chatWithTools: async (msgs, onDelta) => {
      if (msgs.at(-1)?.role === 'tool') {
        onDelta('参数不对，我换个查法');
        return { text: '参数不对，我换个查法', toolCalls: [] };
      }
      return { text: '', toolCalls: [{ id: 'h', name: 'host_recall', args: { query: 'x', limit: 99 } }] };
    },
  });
  const res = await loop.run({
    systemPrompt: '你是小桃', messages: [{ role: 'user', content: '查记忆' }],
  });
  assert.equal(executed, 0, 'bundle 内轻校验拦截非法参数，不进执行器');
  assert.equal(res.text, '参数不对，我换个查法');
});

// 发图报错回归（2026-12-22 真机：发图+「这是啥」报「pi 工具循环
// 需要以 user 消息结尾」）：带图 user 消息 content 是 canonical
// parts 数组，run 入口只认字符串会把整条过滤掉；streamFn 转换
// 只取 textOf 会把图片吞掉。两处都必须保图。
const PNG_PART = { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' };

test('带图发送+pi 循环：canonical parts 入 messages，识图回复通（双协议）', async () => {
  for (const protocol of ['anthropic', 'openai']) {
    const seen = [];
    const loop = createPiToolLoop({
      protocol, tools: [READ_TOOL], parseJsonIntent,
      executeTool: async () => ({ ok: true, forModel: '工具结果' }),
      chatWithTools: async (msgs, onDelta) => {
        seen.push(msgs);
        onDelta('这是只猫，圆滚滚的');
        return { text: '这是只猫，圆滚滚的', toolCalls: [] };
      },
    });
    const res = await loop.run({
      systemPrompt: '你是小桃',
      messages: [
        { role: 'user', content: '在吗' },
        { role: 'assistant', content: '在呢' },
        { role: 'user', content: [PNG_PART, { type: 'text', text: '这是啥' }] },
      ],
    });
    assert.equal(res.text, '这是只猫，圆滚滚的', protocol);
    const last = seen[0].at(-1);
    assert.equal(last.role, 'user', protocol);
    assert.deepEqual(last.content, [PNG_PART, { type: 'text', text: '这是啥' }],
      `${protocol}：图片 canonical part 必须原样到 llm 层`);
  }
});

test('带图发送+pi 循环：纯图首条（无文字）也入 messages', async () => {
  const seen = [];
  const loop = createPiToolLoop({
    protocol: 'openai', tools: [], parseJsonIntent,
    executeTool: async () => ({ ok: true, forModel: '' }),
    chatWithTools: async (msgs, onDelta) => {
      seen.push(msgs);
      onDelta('看到图啦');
      return { text: '看到图啦', toolCalls: [] };
    },
  });
  const res = await loop.run({
    systemPrompt: '你是小桃',
    messages: [{ role: 'user', content: [PNG_PART] }],
  });
  assert.equal(res.text, '看到图啦');
  assert.deepEqual(seen[0].at(-1).content, [PNG_PART]);
});

test('带图发送+工具轮：工具转述轮历史仍带图，不丢不重', async () => {
  const { loop, calls } = scriptedLoop({
    responses: [
      { text: '我看看', toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] },
      { text: '图里是猫，后台也没事' },
    ],
  });
  const res = await loop.run({
    systemPrompt: '你是小桃',
    messages: [{ role: 'user', content: [PNG_PART, { type: 'text', text: '这是啥，顺便查进度' }] }],
  });
  assert.equal(res.text, '我看看\n图里是猫，后台也没事');
  for (const call of calls) {
    const user = call.msgs.find((m) => m.role === 'user');
    assert.deepEqual(user.content, [PNG_PART, { type: 'text', text: '这是啥，顺便查进度' }]);
  }
});

test('piMessagesToLlm：pi 图片块 mimeType 还原 canonical mediaType，纯文本收敛字符串', () => {
  const out = piMessagesToLlm([
    { role: 'user', content: '纯文本', timestamp: 1 },
    {
      role: 'user', timestamp: 2,
      content: [
        { type: 'image', data: PNG_PART.data, mimeType: 'image/png' },
        { type: 'text', text: '这是啥' },
      ],
    },
  ], 'anthropic');
  assert.equal(out[0].content, '纯文本');
  assert.deepEqual(out[1].content, [PNG_PART, { type: 'text', text: '这是啥' }]);
});
