// sync/connect 迁原生 HttpStream 桥对抗套件（安全冲 9.5 迁桥波）：
// 默认通道选择（桥优先/注入优先/Web 回落明说/飞书 cookie 例外）、
// 桥通道灌入/挂死/取消与 fetch 路同口径（逐块帽/timer 罩 body/
// 错误分类/私密闸不回归）、3xx 不跟随凭据不跨源。
// 假插件按 Java HttpStreamPlugin 事件契约发 headers/chunk/done/error，
// 全局 fetch 计数桩证明桥面零 WebView fetch（CORS 裂缝已消）；
// 真主机/真机联调不在本套件冒充（残差明说）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createConnect, encodePairingPayload, CONNECT_ERR,
} from '../src/modules/connect.js';
import {
  sync, syncState, ERR, configureSync, enqueueOp, flushSync,
  fetchHostTasks, fetchHostRecall,
} from '../src/modules/sync.js';

const FP = 'a'.repeat(64);
const TOKEN = 'test-long-token-0123456789abcdef';
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const tick = (ms = 20) => new Promise((r) => { setTimeout(r, ms); });

// 假 HttpStream 插件：handler(opts, emit) 决定事件剧本；
// start/cancel 全记录，emit 按请求 id 路由（与 Java 契约同形）。
function fakePlugin(handler) {
  const listeners = new Set();
  const calls = { start: [], cancel: [] };
  return {
    calls,
    listeners,
    async addListener(name, fn) {
      assert.equal(name, 'httpEvent');
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    async start(opts) {
      calls.start.push(opts);
      const emit = (ev) => {
        for (const fn of [...listeners]) fn({ id: opts.id, ...ev });
      };
      queueMicrotask(() => handler(opts, emit));
    },
    async cancel(opts) { calls.cancel.push(opts); },
  };
}
const emitJson = (emit, status, obj, headers = {}) => {
  emit({ kind: 'headers', status, headers: { 'content-type': 'application/json', ...headers } });
  emit({ kind: 'chunk', data: b64(JSON.stringify(obj)) });
  emit({ kind: 'done' });
};
const CHUNK_16K_B64 = Buffer.alloc(16384, 0x78).toString('base64');
const emitFlood = (emit, status = 200) => {
  emit({ kind: 'headers', status, headers: {} });
  // 同步灌 200×16KiB=3.2MiB：桥队列 2MiB 窗口先于逐块帽断流，
  // 分类必须仍是 oversize（队列超限映射），不许 read-failed。
  for (let i = 0; i < 200; i += 1) emit({ kind: 'chunk', data: CHUNK_16K_B64 });
  emit({ kind: 'done' });
};

// 环境装配：plugin 在场装 Capacitor 桥；fetchStub 缺省为计数抛错桩
// （桥面若偷走全局 fetch 立刻红）；finally 全恢复不污染后续用例。
async function withEnv({ plugin = null, fetchStub = null }, fn) {
  const origCap = globalThis.Capacitor;
  const origFetch = globalThis.fetch;
  const fetchCalls = [];
  if (plugin) {
    globalThis.Capacitor = {
      Plugins: { HttpStream: plugin },
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    };
  } else {
    delete globalThis.Capacitor;
  }
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    if (fetchStub) return fetchStub(url, init);
    throw new Error('全局 fetch 不应被调用（桥面 CORS 裂缝）');
  };
  try {
    return await fn(fetchCalls);
  } finally {
    if (origCap === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = origCap;
    globalThis.fetch = origFetch;
  }
}

function fakeSecureStore() {
  const map = new Map();
  return {
    backend: 'memory-test', ready: Promise.resolve(), map,
    get: (k) => map.get(k) ?? null,
    getAsync: async (k) => map.get(k) ?? null,
    set: async (k, v) => { map.set(k, String(v)); },
    remove: async (k) => { map.delete(k); },
  };
}
const makeConnect = (deps = {}) => createConnect({
  secureStore: fakeSecureStore(),
  autoProbe: false, autoReconnect: false,
  sleep: async () => {}, random: () => 0,
  ...deps,
});
const pathOf = (url) => new URL(url).pathname;

// ---------------------------------------------------------- connect 通道选择
test('迁桥 connect 默认通道：pair/probe/tasks/dispatch 全走桥，全局 fetch 零调用', async () => {
  const plugin = fakePlugin((opts, emit) => {
    const path = pathOf(opts.url);
    if (path === '/api/pair') {
      emitJson(emit, 200, {
        token: TOKEN,
        host: { name: '家里主机', version: '2.0.0', fingerprint: `sha256:${FP}` },
      });
    } else if (path === '/api/chat/stream') {
      emit({ kind: 'headers', status: 200, headers: { 'content-type': 'text/event-stream' } });
      emit({ kind: 'chunk', data: b64('data: {"type":"delta","text":"好"}\n\n') });
      emit({ kind: 'chunk', data: b64('data: [DONE]\n\n') });
      emit({ kind: 'done' });
    } else {
      emitJson(emit, 200, { tasks: [] });
    }
  });
  await withEnv({ plugin }, async (fetchCalls) => {
    const c = makeConnect();
    await c.ready;
    // R16 P3：未配置无当前通道报 none，不拿将走通道冒充；
    // 配对成功后 health.transport 明说桥面（下方断言）。
    assert.equal(c.health().transport, 'none', '未配置 transport 明说 none');
    await c.pair(encodePairingPayload({
      base: 'http://192.168.1.10:8765', code: 'pair-code-123', fingerprint: FP,
      exp: Math.floor(Date.now() / 1000) + 300,
    }));
    assert.equal(c.state, 'connected');
    assert.equal(c.health().transport, 'native-bridge', '已配置通道明说桥面');
    await c.listTasks();
    const r = await c.dispatch({ text: '干活' });
    assert.equal(r.text, '好');
    assert.equal(fetchCalls.length, 0, '桥面零 WebView fetch，不受主机 CORS 约束');
    const paths = plugin.calls.start.map((s) => pathOf(s.url));
    assert.deepEqual(paths,
      ['/api/pair', '/api/tasks/pending', '/api/tasks', '/api/chat/stream']);
    const pairStart = plugin.calls.start[0];
    assert.equal(pairStart.method, 'POST');
    assert.ok(pairStart.body.includes('pair-code-123'), '配对码只去选定主机');
    assert.equal(pairStart.headers.Authorization, undefined, '配对请求不带长期 token');
    for (const s of plugin.calls.start.slice(1)) {
      assert.equal(s.headers.Authorization, `Bearer ${TOKEN}`, 'token 只进请求头经桥');
      assert.ok(!s.url.includes(TOKEN), 'token 不进 URL');
    }
    const dispatchStart = plugin.calls.start[3];
    assert.ok(dispatchStart.headers['Idempotency-Key'], '派单幂等键经桥同口径');
    assert.ok(dispatchStart.body.includes('干活'));
  });
});

test('迁桥 connect Web 回落：无桥走全局 fetch，transport 明说 web-fetch', async () => {
  await withEnv({
    fetchStub: async () => new Response(JSON.stringify({ tasks: [] }), { status: 200 }),
  }, async (fetchCalls) => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    assert.equal(c.state, 'connected');
    assert.equal(c.health().transport, 'web-fetch',
      '桥不可用诚实回落并明说（此面受主机 CORS 约束）');
    assert.ok(fetchCalls.length >= 1, 'Web 环境确实走全局 fetch');
  });
});

test('迁桥 connect 注入优先：fetchImpl 在场桥零 start，transport 明说 injected', async () => {
  const plugin = fakePlugin((opts, emit) => emitJson(emit, 200, { tasks: [] }));
  await withEnv({ plugin }, async (fetchCalls) => {
    let injected = 0;
    const c = makeConnect({
      fetchImpl: async () => {
        injected += 1;
        return new Response(JSON.stringify({ tasks: [] }), { status: 200 });
      },
    });
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    assert.equal(c.state, 'connected');
    assert.ok(injected >= 1);
    assert.equal(plugin.calls.start.length, 0, '注入优先不变，桥不抢');
    assert.equal(fetchCalls.length, 0);
    assert.equal(c.health().transport, 'injected');
  });
});

test('迁桥 connect 飞书 session 例外：cookie 靠 WebView fetch，桥零 start 明说降级', async () => {
  const plugin = fakePlugin((opts, emit) => emitJson(emit, 200, { tasks: [] }));
  await withEnv({
    plugin,
    fetchStub: async (url) => (url.endsWith('/api/pair')
      ? new Response(JSON.stringify({
        token: TOKEN,
        host: { name: '家里主机', version: '2.0.0', fingerprint: `sha256:${FP}` },
      }), { status: 200 })
      : new Response(JSON.stringify({ tasks: [] }), { status: 200 })),
  }, async (fetchCalls) => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({
      base: 'https://agent.example.com', auth: 'feishu-session', csrfToken: 'csrf-123',
    });
    assert.equal(c.state, 'connected');
    assert.equal(plugin.calls.start.length, 0,
      '桥无 cookie jar，飞书 session 不盲迁静默打断');
    assert.ok(fetchCalls.length >= 1);
    assert.equal(fetchCalls[0].init.credentials, 'include', 'cookie 凭据口径不变');
    assert.equal(fetchCalls[0].init.headers['X-CSRF-Token'], 'csrf-123');
    assert.equal(c.health().transport, 'web-fetch',
      '该次选模式仍受 CORS 约束，transport 明说不冒充桥面');
    // 旧 cfg 飞书时 pair 随例外走 fetch；配对成功切 bearer 后
    // 探活起走桥，transport 随之明说 native-bridge。
    await c.pair(encodePairingPayload({
      base: 'http://192.168.1.10:8765', code: 'pair-code-123', fingerprint: FP,
      exp: Math.floor(Date.now() / 1000) + 300,
    }));
    assert.equal(c.state, 'connected');
    assert.ok(fetchCalls.some((x) => x.url.endsWith('/api/pair')),
      'pair 在旧飞书 cfg 下走 fetch 例外路径');
    assert.ok(plugin.calls.start.length >= 1, '切 bearer 后探活走桥');
    assert.equal(c.health().transport, 'native-bridge');
  });
});

// ---------------------------------------------------------- connect 桥对抗
test('迁桥 connect 灌入：桥队列超限映射 oversize 同 fetch 路，cancel 断流', async () => {
  let mode = 'probe';
  const plugin = fakePlugin((opts, emit) => {
    if (mode === 'flood') emitFlood(emit);
    else if (mode === 'error-flood') emitFlood(emit, 500);
    else emitJson(emit, 200, { tasks: [] });
  });
  await withEnv({ plugin }, async () => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    mode = 'flood';
    await assert.rejects(c.listTasks({ retries: 0 }),
      (e) => e.code === CONNECT_ERR.BAD_RESPONSE && e.detail === 'oversize',
      '桥灌入分类与 fetch 路逐块帽 oversize 同口径');
    assert.ok(plugin.calls.cancel.length >= 1, '超限 cancel 原生断流');
    assert.notEqual(c.state, 'connected', '超帽不报 connected');
    assert.equal(c.health().last_error.detail, 'oversize');
    // 错误体灌入：队列超限被吞、状态分类不被掩盖（同 fetch 路）
    mode = 'error-flood';
    await assert.rejects(c.listTasks({ retries: 0 }),
      (e) => e.code === CONNECT_ERR.SERVER && e.detail === 'http-500');
  });
});

test('迁桥 connect 挂死：headers 前/后挂死 timer 罩全程 settle 并 cancel 原生', async () => {
  let mode = 'probe';
  const plugin = fakePlugin((opts, emit) => {
    if (mode === 'probe') emitJson(emit, 200, { tasks: [] });
    else if (mode === 'hang-body') emit({ kind: 'headers', status: 200, headers: {} });
    // hang-headers：永不回事件
  });
  await withEnv({ plugin }, async () => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    mode = 'hang-body';
    const t0 = Date.now();
    await assert.rejects(c.listTasks({ retries: 0, timeoutMs: 120 }),
      (e) => e.code === CONNECT_ERR.TIMEOUT && e.detail === 'timeout');
    assert.ok(Date.now() - t0 < 2000, 'body 挂死在超时附近 settle');
    mode = 'hang-headers';
    const t1 = Date.now();
    await assert.rejects(c.probe({ timeoutMs: 120 }),
      (e) => e.code === CONNECT_ERR.TIMEOUT);
    assert.ok(Date.now() - t1 < 2000, 'headers 挂死同样 settle');
    assert.ok(plugin.calls.cancel.length >= 2, '超时 abort 传导 cancel 原生');
    assert.notEqual(c.state, 'connected');
  });
});

test('迁桥 connect 取消：dispatch 流中取消带 partial、listTasks 取消明说，cancel 传导', async () => {
  let mode = 'probe';
  const plugin = fakePlugin((opts, emit) => {
    if (mode === 'probe') emitJson(emit, 200, { tasks: [] });
    else if (mode === 'dispatch') {
      emit({ kind: 'headers', status: 200, headers: { 'content-type': 'text/event-stream' } });
      emit({ kind: 'chunk', data: b64('data: {"type":"delta","text":"半截"}\n\n') });
      // 之后挂死等取消
    } else {
      emit({ kind: 'headers', status: 200, headers: {} }); // body 挂死等取消
    }
  });
  await withEnv({ plugin }, async () => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    mode = 'dispatch';
    const ctl = new AbortController();
    const dispatching = c.dispatch({ text: '派活', signal: ctl.signal });
    await tick(30);
    ctl.abort();
    await assert.rejects(dispatching,
      (e) => e.code === CONNECT_ERR.ABORTED && e.partial === '半截',
      '桥流取消带 partial 同 fetch 路');
    mode = 'hang';
    const ctl2 = new AbortController();
    const listing = c.listTasks({ retries: 0, timeoutMs: 5000, signal: ctl2.signal });
    await tick(30);
    ctl2.abort();
    await assert.rejects(listing, (e) => e.code === CONNECT_ERR.ABORTED);
    assert.ok(plugin.calls.cancel.length >= 2, '取消传导 cancel 原生');
  });
});

test('迁桥 connect 错误分类：桥异常类名细分 refused/dns/tls，401 同口径', async () => {
  let mode = 'probe';
  let bridgeError = '';
  const plugin = fakePlugin((opts, emit) => {
    if (mode === 'probe') emitJson(emit, 200, { tasks: [] });
    else if (mode === 'auth') emitJson(emit, 401, { error: { message: 'bad token' } });
    else emit({ kind: 'error', message: bridgeError });
  });
  await withEnv({ plugin }, async () => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    const cases = [
      ['网络错误（ConnectException）：连接被拒绝或不可达', 'refused'],
      ['网络错误（UnknownHostException）：域名解析失败', 'dns'],
      ['网络错误（SSLException）：TLS 握手或证书失败', 'tls'],
      ['网络错误（SocketException）：连接中断', 'reset'],
    ];
    mode = 'error';
    for (const [message, detail] of cases) {
      bridgeError = message;
      // eslint-disable-next-line no-await-in-loop
      await assert.rejects(c.listTasks({ retries: 0 }),
        (e) => e.code === CONNECT_ERR.OFFLINE && e.detail === detail,
        `${message} 应细分 ${detail} 供诊断分流`);
    }
    mode = 'auth';
    await assert.rejects(c.listTasks({ retries: 0 }),
      (e) => e.code === CONNECT_ERR.AUTH && e.detail === 'http-401');
    assert.equal(c.state, 'auth-failed', '桥面 401 状态机同口径');
  });
});

test('迁桥 connect 3xx 不跟随：原样分类 http-302，凭据不转发第三方', async () => {
  let mode = 'probe';
  const plugin = fakePlugin((opts, emit) => {
    if (mode === 'probe') emitJson(emit, 200, { tasks: [] });
    else {
      emit({
        kind: 'headers', status: 302,
        headers: { location: 'https://evil.example/steal' },
      });
      emit({ kind: 'chunk', data: b64('redirect body') });
      emit({ kind: 'done' });
    }
  });
  await withEnv({ plugin }, async (fetchCalls) => {
    const c = makeConnect();
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    mode = 'redirect';
    const before = plugin.calls.start.length;
    await assert.rejects(c.listTasks({ retries: 0 }),
      (e) => e.code === CONNECT_ERR.BAD_RESPONSE && e.detail === 'http-302');
    assert.equal(plugin.calls.start.length, before + 1, '只发一请求，不跟随重定向');
    assert.ok(plugin.calls.start.every((s) => !s.url.includes('evil.example')),
      'token 不跨源转发');
    assert.equal(fetchCalls.length, 0);
  });
});

test('迁桥 connect 私密闸：私密开 dispatch/recall 零桥 start', async () => {
  const plugin = fakePlugin((opts, emit) => emitJson(emit, 200, { tasks: [] }));
  await withEnv({ plugin }, async () => {
    const c = makeConnect({ isPrivateMode: () => true });
    await c.ready;
    await c.configureManual({ base: 'http://192.168.1.10:8765', token: TOKEN });
    const before = plugin.calls.start.length; // probe 无内容读不在闸内
    await assert.rejects(c.dispatch({ text: '派活' }),
      (e) => e.code === 'gov/rejected' && e.detail === 'private-mode-paused');
    await assert.rejects(c.recallHost('查记忆'), (e) => e.code === 'gov/rejected');
    assert.equal(plugin.calls.start.length, before, '私密闸在桥出站前拦截，零新增 start');
  });
});

// ---------------------------------------------------------- sync 通道与对抗
function fakeStore() {
  const m = new Map();
  return {
    backend: 'memory-test', _map: m,
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, String(v)); },
    remove: (k) => { m.delete(k); },
  };
}
const syncItem = (over = {}) => ({
  id: 'm1', text: '用户喜欢喝茶', kind: 'preference', source: 'manual',
  status: 'active', confidence: 0.9, verified: true, cluster: null,
  created: 1000, updated: 2000, valid_from: 1000, valid_until: null,
  supersedes: null, superseded_by: null, conflict_with: [],
  evidence: 1, evidence_days: [], hits: 0, last_recalled: null,
  vec: null, flags: [], history: [], version: 5, origin: 'phone', hash: 'x',
  ...over,
});
async function setupSync(deps = {}) {
  await configureSync({
    storage: fakeStore(), secureStore: null,
    now: () => 1_700_000_000_000, random: () => 0,
    ...deps,
  });
}

test('迁桥 sync 默认通道：flush/tasks/recall 全走桥，全局 fetch 零调用', async () => {
  const plugin = fakePlugin((opts, emit) => {
    const path = pathOf(opts.url);
    if (path === '/api/memories/sync') {
      const body = JSON.parse(opts.body);
      emitJson(emit, 200, {
        accepted_op_ids: body.ops.map((o) => o.op_id),
        remote: null, server_lamport: 9,
      });
    } else if (path === '/api/memories/recall') {
      emitJson(emit, 200, { items: [] });
    } else {
      emitJson(emit, 200, { tasks: [] });
    }
  });
  await withEnv({ plugin }, async (fetchCalls) => {
    await setupSync();
    assert.equal(syncState.transport, 'native-bridge', '通道明说桥面');
    await sync.save({ base: 'https://host.example', token: 'tok-bridge' });
    enqueueOp({ type: 'upsert', item: syncItem() });
    const r = await flushSync();
    assert.equal(r.error, null);
    assert.equal(r.sent, 1);
    await fetchHostTasks();
    await fetchHostRecall('茶');
    assert.equal(fetchCalls.length, 0, 'sync 桥面零 WebView fetch');
    assert.deepEqual(plugin.calls.start.map((s) => pathOf(s.url)),
      ['/api/memories/sync', '/api/tasks', '/api/memories/recall']);
    assert.equal(plugin.calls.start[0].method, 'POST');
    assert.ok(plugin.calls.start[0].body.includes('用户喜欢喝茶'),
      '记忆 body 只去选定主机经桥');
    for (const s of plugin.calls.start) {
      assert.equal(s.headers.Authorization, `Bearer ${'tok-bridge'}`);
      assert.ok(!s.url.includes('tok-bridge'), 'token 不进 URL');
    }
  });
});

test('迁桥 sync Web 回落：无桥走全局 fetch，transport 明说 web-fetch', async () => {
  await withEnv({
    fetchStub: async (url, init) => {
      if (url.includes('/api/memories/sync')) {
        const body = JSON.parse(init.body);
        return new Response(JSON.stringify({
          accepted_op_ids: body.ops.map((o) => o.op_id), remote: null,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ tasks: [] }), { status: 200 });
    },
  }, async (fetchCalls) => {
    await setupSync();
    assert.equal(syncState.transport, 'web-fetch',
      '桥不可用诚实回落并明说（此面受主机 CORS 约束）');
    await sync.save({ base: 'https://host.example', token: 'tok-web' });
    enqueueOp({ type: 'upsert', item: syncItem() });
    const r = await flushSync();
    assert.equal(r.error, null);
    assert.equal(r.sent, 1);
    assert.ok(fetchCalls.length >= 1, 'Web 环境确实走全局 fetch');
    assert.equal(fetchCalls[0].init.redirect, 'error', '回落 fetch 重定向收口不变');
    assert.equal(fetchCalls[0].init.credentials, 'omit');
  });
});

test('迁桥 sync 灌入：桥队列超限映射 oversize，队列留存不假成功', async () => {
  const plugin = fakePlugin((opts, emit) => emitFlood(emit));
  await withEnv({ plugin }, async () => {
    await setupSync();
    await sync.save({ base: 'https://host.example', token: 'tok' });
    enqueueOp({ type: 'upsert', item: syncItem() });
    const r = await flushSync({ force: true });
    assert.equal(r.sent, 0);
    assert.equal(r.remaining, 1, '超帽整队留存');
    assert.equal(r.error.detail, 'oversize',
      '桥灌入分类与 fetch 路逐块帽 oversize 同口径');
    assert.ok(plugin.calls.cancel.length >= 1, '超限 cancel 原生断流');
  });
});

test('迁桥 sync 挂死/取消：timer 罩 body settle，取消明说，cancel 传导', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} }); // body 挂死
  });
  await withEnv({ plugin }, async () => {
    await setupSync();
    await sync.save({ base: 'https://host.example', token: 'tok' });
    const t0 = Date.now();
    await assert.rejects(fetchHostTasks({ timeoutMs: 120 }),
      (e) => e.code === ERR.SYNC_OFFLINE && e.detail === 'timeout');
    assert.ok(Date.now() - t0 < 2000, '桥 body 挂死在超时附近 settle');
    const ctl = new AbortController();
    const pending = fetchHostTasks({ timeoutMs: 5000, signal: ctl.signal });
    await tick(30);
    ctl.abort();
    await assert.rejects(pending, (e) => e.detail === 'aborted');
    assert.ok(plugin.calls.cancel.length >= 2, '超时/取消传导 cancel 原生');
  });
});

test('迁桥 sync 错误分类：401 停队/404 提案未实现/302 不跟随，同 fetch 路', async () => {
  let status = 401;
  const plugin = fakePlugin((opts, emit) => {
    if (status === 302) {
      emit({
        kind: 'headers', status: 302,
        headers: { location: 'https://evil.example/steal' },
      });
      emit({ kind: 'done' });
    } else {
      emitJson(emit, status, { error: 'x' });
    }
  });
  await withEnv({ plugin }, async () => {
    await setupSync();
    await sync.save({ base: 'https://host.example', token: 'tok' });
    enqueueOp({ type: 'upsert', item: syncItem() });
    let r = await flushSync({ force: true });
    assert.equal(r.error.code, ERR.SYNC_AUTH);
    assert.equal(syncState.auth_blocked, true, '桥面 401 停队同口径');
    assert.equal(r.remaining, 1);

    status = 404;
    await setupSync();
    await sync.save({ base: 'https://host.example', token: 'tok' });
    enqueueOp({ type: 'upsert', item: syncItem() });
    r = await flushSync({ force: true });
    assert.equal(r.error.detail, 'endpoint-not-implemented', '提案端点 404 明说不假成功');
    assert.equal(r.remaining, 1);

    status = 302;
    const before = plugin.calls.start.length;
    r = await flushSync({ force: true });
    assert.equal(r.error.detail, 'http-302', '3xx 原样分类不跟随');
    assert.equal(r.remaining, 1, '重定向不算送达，队列留存');
    assert.equal(plugin.calls.start.length, before + 1, '只发一请求');
    assert.ok(plugin.calls.start.every((s) => !s.url.includes('evil.example')),
      '记忆 body/token 不跨源转发');
  });
});

test('迁桥 sync 私密闸：私密开 flush 零桥 start，队列留存', async () => {
  const plugin = fakePlugin((opts, emit) => emitJson(emit, 200, { accepted_op_ids: [] }));
  await withEnv({ plugin }, async () => {
    await setupSync({
      connection: {
        getState: () => 'connected', configured: true,
        getBase: () => 'https://host.example',
        getAuthHeaders: () => ({ Authorization: `Bearer ${'tok-bridge'}` }),
        privateMode: true,
      },
    });
    enqueueOp({ type: 'upsert', item: syncItem() });
    const r = await flushSync({ force: true });
    assert.equal(r.sent, 0);
    assert.equal(r.remaining, 1);
    assert.equal(r.error.code, ERR.GOV_REJECTED);
    assert.equal(r.error.detail, 'private-mode-paused');
    assert.equal(plugin.calls.start.length, 0, '私密闸在桥出站前拦截');
  });
});
