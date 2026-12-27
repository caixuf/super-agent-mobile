// code-executor 真测：Node worker_threads 真跑同一份 WORKER_SOURCE
// （适配层只把 self/postMessage/onmessage 接到 parentPort），
// 验隔离（无 DOM/网络/存储）、超时终止、爱心绘图命令与回放。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import {
  runCode, renderCommands, HEART_CODE, CODE_LIMITS,
} from '../src/modules/code-executor.js';

function createNodeWorker(source) {
  const prelude = `
    const { parentPort } = require('node:worker_threads');
    globalThis.self = globalThis;
    self.postMessage = (m) => parentPort.postMessage(m);
    let handler = null;
    Object.defineProperty(self, 'onmessage', {
      get: () => handler,
      set: (fn) => { handler = fn; parentPort.on('message', (data) => fn({ data })); },
      configurable: true,
    });
  `;
  const w = new Worker(prelude + source, { eval: true });
  const adapter = {
    onmessage: null,
    onerror: null,
    postMessage: (m) => w.postMessage(m),
    terminate: () => w.terminate(),
  };
  w.on('message', (data) => adapter.onmessage?.({ data }));
  w.on('error', (e) => adapter.onerror?.(e));
  return adapter;
}

const run = (code, opts = {}) => runCode(code, { createWorker: createNodeWorker, ...opts });

// 假 canvas：记录回放调用，toDataURL 回标记串（Node 无真 canvas）
function fakeCanvasFactory(calls) {
  return (width, height) => ({
    width, height,
    getContext: () => new Proxy({}, {
      get: (t, p) => {
        if (p === 'createLinearGradient' || p === 'createRadialGradient') {
          return (...a) => {
            calls.push([p, ...a]);
            return { addColorStop: (...s) => calls.push(['addColorStop', ...s]) };
          };
        }
        if (typeof p === 'string') return (...a) => calls.push([p, ...a]);
        return undefined;
      },
      set: (t, p, v) => { calls.push(['set', p, v]); return true; },
    }),
    toDataURL: (type) => `data:${type};base64,FAKE`,
  });
}

test('爱心：真执行出绘图命令，含贝塞尔爱心路径与渐变，回放出图', async () => {
  const calls = [];
  const r = await run(HEART_CODE, { canvasFactory: fakeCanvasFactory(calls) });
  assert.equal(r.ok, true, r.human);
  assert.ok(r.logs.some((l) => l.includes('爱心画好啦')));
  const names = r.commands.filter((c) => c.op === 'call').map((c) => c.name);
  assert.ok(names.filter((n) => n === 'bezierCurveTo').length >= 2, '爱心两段贝塞尔');
  assert.ok(names.includes('fill') && names.includes('fillRect'));
  assert.ok(r.commands.some((c) => c.op === 'gradient'));
  assert.equal(r.imageDataUrl, 'data:image/png;base64,FAKE');
  // 回放真调到了假 canvas（渐变对象被正确解码赋值）
  assert.ok(calls.some((c) => c[0] === 'bezierCurveTo'));
  assert.ok(calls.some((c) => c[0] === 'set' && c[1] === 'fillStyle'
    && c[2] && typeof c[2].addColorStop === 'function'));
  assert.ok(r.durationMs < CODE_LIMITS.timeoutDefaultMs);
});

test('隔离：无 DOM/网络/存储/Worker，逃逸落点同样去能', async () => {
  const r = await run(`
    const probe = {
      document: typeof document, window: typeof window,
      fetch: typeof fetch, xhr: typeof XMLHttpRequest,
      ws: typeof WebSocket, importScripts: typeof importScripts,
      idb: typeof indexedDB, caches: typeof caches,
      ls: typeof localStorage, ss: typeof sessionStorage,
      nav: typeof navigator, loc: typeof location,
      worker: typeof Worker, self: typeof self,
      globalThis: typeof globalThis,
      postMessage: typeof postMessage,
    };
    // 经典逃逸：经 Function 构造器拿全局，仍应是去能后的 Worker 全局
    const g = ({}).constructor.constructor('return this')();
    probe.escapeFetch = typeof g.fetch;
    probe.escapeDocument = typeof g.document;
    probe.escapeIdb = typeof g.indexedDB;
    probe.escapeImportScripts = typeof g.importScripts;
    // eval 无法用参数遮蔽（严格模式禁 eval 作参数名），靠全局去能：
    // 即使拿到 eval，执行环境仍是去能后的 Worker 全局
    probe.escapeEvalFetch = typeof g.eval === 'function'
      ? g.eval('typeof fetch') : 'no-eval';
    return probe;
  `);
  assert.equal(r.ok, true, r.human);
  const probe = JSON.parse(r.resultText);
  for (const [k, v] of Object.entries(probe)) {
    assert.ok(v === 'undefined' || v === 'no-eval',
      `${k} 应不可用，实际 ${v}`);
  }
});

test('超时：死循环被 terminate，宿主不冻、明说超时', async () => {
  const t0 = Date.now();
  const r = await run('while (true) {}', { timeoutMs: 300 });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'timeout');
  assert.match(r.human, /终止/);
  assert.ok(Date.now() - t0 < 3000, '超时后应迅速返回');
  // 沙箱可复用：超时后新跑一次正常
  const r2 = await run('return 1 + 2');
  assert.equal(r2.ok, true);
  assert.equal(r2.resultText, '3');
});

test('日志/返回值/异步/错误都如实回', async () => {
  const r = await run(`
    console.log('hello', 42);
    print('world');
    await sleep(10);
    return { sum: [1,2,3].reduce((a,b)=>a+b,0) };
  `);
  assert.equal(r.ok, true, r.human);
  assert.deepEqual(r.logs, ['hello 42', 'world']);
  assert.equal(JSON.parse(r.resultText).sum, 6);

  const bad = await run('throw new Error("boom")');
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'runtime-error');
  assert.match(bad.human, /boom/);

  const syntax = await run('const = ;');
  assert.equal(syntax.ok, false);
});

test('上限：空代码/超长代码/命令洪水都被拦且明说', async () => {
  assert.equal((await run('   ')).error, 'empty-code');
  assert.equal((await run('x'.repeat(CODE_LIMITS.codeMax + 1))).error, 'code-too-long');
  const flood = await run(
    `for (let i = 0; i < 999999; i++) { ctx.fillRect(0,0,1,1); }`,
    { timeoutMs: 3000 });
  assert.equal(flood.ok, false);
  assert.match(flood.human, /上限/);
  assert.ok(flood.commands.length <= CODE_LIMITS.commandsMax);
});

test('不支持的 ctx API 明说，不假装画了', async () => {
  const r = await run('ctx.drawImage(null, 0, 0)');
  assert.equal(r.ok, false);
  assert.match(r.human, /不支持/);
});

test('renderCommands 只回放白名单，未知命令跳过', () => {
  const calls = [];
  const url = renderCommands([
    { op: 'call', name: 'fillRect', args: [0, 0, 10, 10] },
    { op: 'call', name: 'evil', args: [] },
    { op: 'set', name: 'fillStyle', value: '#f00' },
    { op: 'set', name: '__proto__', value: {} },
    null, 'junk',
  ], 100, 100, fakeCanvasFactory(calls));
  assert.equal(url, 'data:image/png;base64,FAKE');
  assert.deepEqual(calls.map((c) => c[0]), ['fillRect', 'set']);
});

test('聊天入口：画个爱心本地指令真执行出图；疑问/否定不触发', async () => {
  const { parseChatIntent, createChatToolExecutor } =
    await import('../src/modules/chat-tools.js');
  for (const text of ['画个爱心', '用代码画一颗爱心给我', '给我画个爱心看看', '能不能画个爱心吗']) {
    const intent = parseChatIntent(text);
    assert.equal(intent?.tool, 'draw_with_code', text);
    assert.equal(intent.args.title, '爱心');
  }
  for (const text of ['画个爱心好看吗', '不要画爱心', '换成极简爱心图标']) {
    assert.notEqual(parseChatIntent(text)?.tool, 'draw_with_code', text);
  }
  const fence = parseChatIntent('运行代码：\n```js\nprint(1+1)\n```');
  assert.equal(fence?.tool, 'draw_with_code');
  assert.match(fence.args.code, /print/);

  const calls = [];
  const ex = createChatToolExecutor({
    runCode: (code) => run(code, { canvasFactory: fakeCanvasFactory(calls) }),
  });
  const r = await ex.execute(parseChatIntent('画个爱心'));
  assert.equal(r.ok, true, r.receipt);
  assert.equal(r.images?.length, 1);
  assert.ok(r.images[0].startsWith('data:image/png'));
  assert.match(r.receipt, /本地画的/);
});

test('模型工具 run_code：注册表可见、真执行回图、forModel 不含 dataUrl、私密暂停不拦本地', async () => {
  const { createToolLayer, availableTools, validateToolCall } =
    await import('../src/modules/tool-layer.js');
  assert.ok(availableTools().some((t) => t.name === 'run_code'));
  assert.equal(validateToolCall('run_code', { code: 'print(1)' }).ok, true);
  assert.equal(validateToolCall('run_code', { code: 'x', evil: 1 }).ok, false);
  assert.equal(validateToolCall('run_code', {}).ok, false);

  const calls = [];
  const layer = createToolLayer({
    connect: { configured: false, state: 'idle' },
    isPrivatePaused: () => true, // 私密暂停只停主机工具
    runCode: (code, opts) => run(code, { ...opts, canvasFactory: fakeCanvasFactory(calls) }),
    storage: { get: () => null, set: () => true },
  });
  const r = await layer.execute({ name: 'run_code', args: { code: HEART_CODE, title: '爱心' } });
  assert.equal(r.ok, true, r.forModel);
  assert.equal(r.images?.length, 1);
  assert.ok(!r.forModel.includes('data:image'), 'dataUrl 不进模型上下文');
  assert.match(r.forModel, /图已发进聊天/);

  const bad = await layer.execute({ name: 'run_code', args: { code: 'fetch("https://x")' } });
  assert.equal(bad.ok, false);
  assert.match(bad.forModel, /没跑成/);
});
