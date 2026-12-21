// CORS 修复回归钉子（2026-12-21 模拟器实测）：
// ① authHeaders 头集合：Anthropic 兼容默认 Bearer 单头（MiniMax
//    预检不放行 x-api-key/anthropic-version），官方 Anthropic
//    保留 x-api-key 三头，OpenAI Bearer，无 key 无头。
// ② 原生流式桥适配：headers/chunk/done 事件拼成 fetch 形态，
//    reader 分块、text/json、abort 取消原生、error 拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import { authHeaders } from '../src/modules/providers.js';
import {
  createNativeFetch, nativeFetchOrNull, resolveOutboundFetch,
  NATIVE_HTTP_QUEUE_MAX_BYTES, NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL,
} from '../src/modules/native-http.js';

test('authHeaders 头集合钉子（CORS 预检口径）', () => {
  assert.deepEqual(
    authHeaders({ protocol: 'anthropic', providerId: 'minimax-cn', base: 'https://api.minimax.cn/anthropic', key: 'k1' }),
    { Authorization: 'Bearer k1' });
  assert.deepEqual(
    authHeaders({ protocol: 'anthropic', providerId: 'deepseek', base: 'https://api.deepseek.com/anthropic', key: 'k2' }),
    { Authorization: 'Bearer k2' });
  assert.deepEqual(
    authHeaders({ protocol: 'anthropic', providerId: 'custom-anthropic', base: 'https://example.com/anthropic', key: 'k3' }),
    { Authorization: 'Bearer k3' });
  assert.deepEqual(
    authHeaders({ protocol: 'anthropic', providerId: 'anthropic', base: 'https://api.anthropic.com', key: 'k4' }),
    {
      'x-api-key': 'k4', 'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    });
  assert.deepEqual(
    authHeaders({ protocol: 'anthropic', base: 'https://api.anthropic.com', key: 'k5' })['x-api-key'],
    'k5', '按官方 host 也认');
  assert.deepEqual(
    authHeaders({ protocol: 'openai', base: 'https://api.openai.com/v1', key: 'k6' }),
    { Authorization: 'Bearer k6' });
  assert.deepEqual(authHeaders({ protocol: 'anthropic', key: '' }), {});
});

function fakePlugin(script) {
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
      queueMicrotask(() => script(opts, (ev) => {
        for (const fn of [...listeners]) fn({ id: opts.id, ...ev });
      }));
    },
    async cancel(opts) { calls.cancel.push(opts); },
  };
}
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('原生桥：流式分块 reader + headers.get + ok/status', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    emit({ kind: 'chunk', data: b64('data: {"a":1}\n\n') });
    emit({ kind: 'chunk', data: b64('data: [DONE]\n\n') });
    emit({ kind: 'done' });
  });
  const fetchImpl = createNativeFetch(plugin);
  const res = await fetchImpl('https://api.minimax.cn/anthropic/v1/messages', {
    method: 'POST', headers: { Authorization: 'Bearer k' }, body: '{}',
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read(); // eslint-disable-line no-await-in-loop
    if (done) break;
    text += dec.decode(value);
  }
  assert.match(text, /\[DONE\]/);
  assert.equal(plugin.calls.start[0].headers.Authorization, 'Bearer k');
});

test('原生桥：非流式 text/json + 错误状态原样回', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 402, headers: {} });
    emit({ kind: 'chunk', data: b64('{"error":{"message":"余额不足"}}') });
    emit({ kind: 'done' });
  });
  const res = await createNativeFetch(plugin)('https://x.example/v1/models', {});
  assert.equal(res.ok, false);
  assert.equal(res.status, 402);
  assert.equal((await res.json()).error.message, '余额不足');
});

test('原生桥：abort 取消原生请求并拒绝', async () => {
  const plugin = fakePlugin(() => { /* 永不回事件 */ });
  const ctrl = new AbortController();
  const p = createNativeFetch(plugin)('https://x.example/', { signal: ctrl.signal });
  await new Promise((r) => { setTimeout(r, 0); }); // 等 start 派发
  assert.equal(plugin.calls.start.length, 1);
  ctrl.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(plugin.calls.cancel.length, 1);
  assert.equal(plugin.listeners.size, 0);
});

test('原生桥：error 事件在 headers 前拒绝、后 reader 抛错', async () => {
  const p1 = fakePlugin((opts, emit) => emit({ kind: 'error', message: 'ConnectException: refused' }));
  await assert.rejects(createNativeFetch(p1)('https://x.example/', {}), /refused/);
  const p2 = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'error', message: 'SocketException: reset' });
  });
  const res = await createNativeFetch(p2)('https://x.example/', {});
  await assert.rejects(res.text(), /reset/);
});

test('nativeFetchOrNull：无插件/非原生回落 null', () => {
  assert.equal(nativeFetchOrNull({}), null);
  assert.equal(nativeFetchOrNull({
    Capacitor: { Plugins: {}, isNativePlatform: () => true },
  }), null);
  assert.equal(nativeFetchOrNull({
    Capacitor: {
      Plugins: { HttpStream: { start() {}, cancel() {}, addListener() {} } },
      isNativePlatform: () => false,
    },
  }), null);
  assert.equal(nativeFetchOrNull({
    Capacitor: {
      // 缺 cancel：abort/超限断不了原生，不算可用桥
      Plugins: { HttpStream: { start() {}, addListener() {} } },
      isNativePlatform: () => true,
    },
  }), null);
  assert.equal(typeof nativeFetchOrNull({
    Capacitor: {
      Plugins: { HttpStream: { start() {}, cancel() {}, addListener() {} } },
      isNativePlatform: () => true,
    },
  }), 'function');
});

// ---- R7 P1-1/N1/N2 对抗组：有界队列 / cancel 墓碑 JS 侧 /
// ---- 终态先行 settle。Java 侧墓碑/池/生命周期靠读码+编译核对。

const CHUNK_16K_B64 = Buffer.alloc(16384, 0x61).toString('base64');

test('原生桥有界：无消费快流 16MiB，队列字节封顶并 cancel 原生', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    for (let i = 0; i < 1024; i += 1) { // 1024×16KiB = 16MiB
      emit({ kind: 'chunk', data: CHUNK_16K_B64 });
    }
    emit({ kind: 'done' });
  });
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  const reader = res.body.getReader();
  let received = 0;
  await assert.rejects(async () => {
    for (;;) {
      const { done, value } = await reader.read(); // eslint-disable-line no-await-in-loop
      if (done) break;
      received += value.length;
    }
  }, /队列超过上限/);
  assert.equal(received, NATIVE_HTTP_QUEUE_MAX_BYTES,
    '驻留队列恰封顶上限，16MiB 快流不无界排队');
  assert.equal(plugin.calls.cancel.length, 1, '超限 cancel 原生恰一次');
  assert.equal(plugin.listeners.size, 0, '终态后 listener 已摘');
});

test('原生桥有界：边读边流总量超上限不误杀（上限是在途窗口）', async () => {
  let emitFn = null;
  const calls = { cancel: [] };
  const plugin = {
    calls,
    async addListener(name, fn) {
      emitFn = (ev) => fn(ev);
      return { remove() {} };
    },
    async start(opts) {
      queueMicrotask(() => emitFn({ id: opts.id, kind: 'headers', status: 200, headers: {} }));
      this.id = opts.id;
    },
    async cancel(opts) { calls.cancel.push(opts); },
  };
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  const reader = res.body.getReader();
  const chunksTotal = (NATIVE_HTTP_QUEUE_MAX_BYTES / 16384) + 64; // 总量 > 上限
  let received = 0;
  for (let i = 0; i < chunksTotal; i += 1) {
    emitFn({ id: plugin.id, kind: 'chunk', data: CHUNK_16K_B64 });
    const { done, value } = await reader.read(); // eslint-disable-line no-await-in-loop
    assert.equal(done, false);
    received += value.length;
  }
  emitFn({ id: plugin.id, kind: 'done' });
  assert.equal((await reader.read()).done, true);
  assert.equal(received, chunksTotal * 16384);
  assert.equal(calls.cancel.length, 0, '正常消费不触发 cancel');
});

test('原生桥有界：headers 前超限 fetch 直接拒绝并 cancel', async () => {
  const plugin = fakePlugin((opts, emit) => {
    for (let i = 0; i < 256; i += 1) emit({ kind: 'chunk', data: CHUNK_16K_B64 });
  });
  await assert.rejects(
    createNativeFetch(plugin)('https://x.example/', {}), /队列超过上限/);
  assert.equal(plugin.calls.cancel.length, 1);
  assert.equal(plugin.listeners.size, 0);
});

test('原生桥墓碑 JS 侧：预 abort 零 start/零 cancel/零 listener', async () => {
  const plugin = fakePlugin(() => { throw new Error('不应被调用'); });
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(
    createNativeFetch(plugin)('https://x.example/', { signal: ctrl.signal }),
    (e) => e.name === 'AbortError');
  assert.equal(plugin.calls.start.length, 0, '预 abort 请求不发出');
  assert.equal(plugin.calls.cancel.length, 0);
  assert.equal(plugin.listeners.size, 0);
});

test('原生桥墓碑 JS 侧：addListener 挂起期 abort 不发 start 不漏 listener', async () => {
  let resolveListener;
  let removed = 0;
  const calls = { start: [], cancel: [] };
  const plugin = {
    calls,
    addListener() {
      return new Promise((r) => { resolveListener = r; });
    },
    async start(opts) { calls.start.push(opts); },
    async cancel(opts) { calls.cancel.push(opts); },
  };
  const ctrl = new AbortController();
  const p = createNativeFetch(plugin)('https://x.example/', { signal: ctrl.signal });
  ctrl.abort(); // addListener 仍挂起
  await assert.rejects(p, (e) => e.name === 'AbortError');
  resolveListener({ remove: () => { removed += 1; } });
  await new Promise((r) => { setTimeout(r, 0); }); // 放行挂起的续体
  assert.equal(calls.start.length, 0, 'abort 先于 start 注册，请求不发出');
  assert.equal(calls.cancel.length, 0, '未派发无需 cancel');
  assert.equal(removed, 1, '迟到的 listener 被摘除不泄漏');
});

test('原生桥：start 挂起不回时 abort 仍可解（超时不永挂）', async () => {
  const calls = { cancel: [] };
  const plugin = {
    calls,
    async addListener() { return { remove() {} }; },
    start() { return new Promise(() => { /* 永不 resolve */ }); },
    async cancel(opts) { calls.cancel.push(opts); },
  };
  const ctrl = new AbortController();
  const p = createNativeFetch(plugin)('https://x.example/', { signal: ctrl.signal });
  await new Promise((r) => { setTimeout(r, 0); }); // 等 start 派发
  ctrl.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(calls.cancel.length, 1);
});

test('原生桥终态先行：done 先于 headers 时 fetch settle 不永挂', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'chunk', data: b64('early') });
    emit({ kind: 'done' }); // headers 永不到
  });
  const ctrl = new AbortController();
  const p = createNativeFetch(plugin)('https://x.example/', { signal: ctrl.signal });
  await assert.rejects(p, /响应头到达前/);
  assert.equal(plugin.calls.cancel.length, 1, '协议异常 cancel 原生');
  assert.equal(plugin.listeners.size, 0);
  ctrl.abort(); // 已 settle，abort 不再有副作用
  assert.equal(plugin.calls.cancel.length, 1);
});

test('原生桥：chunk 先于 headers 到达后正常拼流', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'chunk', data: b64('ab') });
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'chunk', data: b64('cd') });
    emit({ kind: 'done' });
  });
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  assert.equal(await res.text(), 'abcd');
});

test('原生桥：坏 base64 chunk 明说错误不静默丢块', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'chunk', data: '!!!not-base64!!!' });
    emit({ kind: 'done' });
  });
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  await assert.rejects(res.text(), /损坏的数据块/);
  assert.equal(plugin.calls.cancel.length, 1);
});

// ---- R8 对抗组：并发 read 排队 / text-json 对称 / id 防撞墓碑。

function manualPlugin() {
  const calls = { start: [], cancel: [] };
  let emitFn = null;
  let currentId = null;
  return {
    calls,
    emit: (ev) => emitFn({ id: currentId, ...ev }),
    async addListener(name, fn) {
      emitFn = (ev) => fn(ev);
      return { remove() {} };
    },
    async start(opts) {
      calls.start.push(opts);
      currentId = opts.id;
      queueMicrotask(() => emitFn({ id: opts.id, kind: 'headers', status: 200, headers: {} }));
    },
    async cancel(opts) { calls.cancel.push(opts); },
  };
}
const tick = () => new Promise((r) => { setTimeout(r, 0); });

test('原生桥 R8-2：并发 read() 按序排队逐个 settle 不挂死', async () => {
  const plugin = manualPlugin();
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  const reader = res.body.getReader();
  const p1 = reader.read();
  const p2 = reader.read();
  const p3 = reader.read();
  await tick();
  plugin.emit({ kind: 'chunk', data: b64('one') });
  plugin.emit({ kind: 'chunk', data: b64('two') });
  plugin.emit({ kind: 'done' });
  const dec = new TextDecoder();
  assert.equal(dec.decode((await p1).value), 'one');
  assert.equal(dec.decode((await p2).value), 'two');
  assert.equal((await p3).done, true);
  assert.equal((await reader.read()).done, true, 'done 后 read 仍 done');
});

test('原生桥 R8-2：并发 read() 遇 abort 全部 settle，error 粘性', async () => {
  const plugin = manualPlugin();
  const ctrl = new AbortController();
  const res = await createNativeFetch(plugin)('https://x.example/', { signal: ctrl.signal });
  const reader = res.body.getReader();
  const p1 = reader.read();
  const p2 = reader.read();
  await tick();
  ctrl.abort();
  await assert.rejects(p1, (e) => e.name === 'AbortError');
  await assert.rejects(p2, (e) => e.name === 'AbortError',
    '排队中的第二个 read 也 settle 且同错，不挂死不假报 done');
  await assert.rejects(reader.read(), (e) => e.name === 'AbortError');
});

test('原生桥 R8-2：text() 与 json() 并发都 settle 且同数据', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'chunk', data: b64('{"a":1}') });
    emit({ kind: 'done' });
  });
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  const [text, json] = await Promise.all([res.text(), res.json()]);
  assert.equal(text, '{"a":1}');
  assert.deepEqual(json, { a: 1 });
});

test('原生桥形态：text 后 json / json 后 text 对称可重读', async () => {
  const mk = () => fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'chunk', data: b64('{"b":2}') });
    emit({ kind: 'done' });
  });
  const r1 = await createNativeFetch(mk())('https://x.example/', {});
  assert.equal(await r1.text(), '{"b":2}');
  assert.deepEqual(await r1.json(), { b: 2 }, 'text 后 json 不裸抛');
  const r2 = await createNativeFetch(mk())('https://x.example/', {});
  assert.deepEqual(await r2.json(), { b: 2 });
  assert.equal(await r2.text(), '{"b":2}', 'json 后 text 不回空串');
});

test('原生桥形态：getReader 只许一次，锁定后整包读明说拒绝', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'chunk', data: b64('x') });
    emit({ kind: 'done' });
  });
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  const reader = res.body.getReader();
  assert.throws(() => res.body.getReader(), TypeError, '二次 getReader 按 locked 语义抛');
  await assert.rejects(res.text(), TypeError, '锁定后 text 明说拒绝不抢块');
  await assert.rejects(res.json(), TypeError);
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'x',
    'reader 本身不受影响');
  const r2 = await createNativeFetch(plugin)('https://x.example/', {});
  assert.equal(await r2.text(), 'x');
  assert.throws(() => r2.body.getReader(), TypeError, '整包读后 getReader 同样锁定');
});

test('原生桥 R8-3：id 带会话随机前缀，模块重载不撞旧墓碑 id 空间', async () => {
  const plugin = manualPlugin();
  await createNativeFetch(plugin)('https://x.example/', {});
  const id1 = plugin.calls.start[0].id;
  assert.match(id1, /^hs[0-9a-z]+-\d+$/, 'id 不是裸 hs<seq>');
  assert.notEqual(id1, 'hs1');
  // 模拟页面重载：新模块实例 seq 归零，前缀必须不同。
  const reloaded = await import('../src/modules/native-http.js?r8-reload=1');
  const plugin2 = manualPlugin();
  await reloaded.createNativeFetch(plugin2)('https://x.example/', {});
  const id2 = plugin2.calls.start[0].id;
  assert.match(id2, /^hs[0-9a-z]+-1$/, '重载后 seq 从 1 起');
  assert.notEqual(id2.split('-')[0], id1.split('-')[0],
    '会话前缀不同，陈旧墓碑 hs 旧空间吞不到新请求');
});

test('原生桥 R8-3：墓碑终态 error 到达时 fetch 立即 settle', async () => {
  // Java 墓碑命中发 error 终态（读码核对）；JS 侧须直接 reject，
  // 不等调用方超时。无 signal 也能 settle 是关键。
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'error', message: '原生桥请求已被取消（墓碑命中），未发出' });
  });
  await assert.rejects(
    createNativeFetch(plugin)('https://x.example/', {}), /墓碑命中/);
  assert.equal(plugin.listeners.size, 0);
});

// ---- 迁桥波：通道解析明说 + 队列超限打标（sync/connect 映射 oversize）。

test('resolveOutboundFetch：桥在场 native-bridge，无桥 web-fetch 明说回落', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    emit({ kind: 'done' });
  });
  const bridged = resolveOutboundFetch({
    Capacitor: { Plugins: { HttpStream: plugin }, isNativePlatform: () => true },
    fetch: async () => { throw new Error('桥面不许走全局 fetch'); },
  });
  assert.equal(bridged.transport, 'native-bridge');
  const res = await bridged.fetchImpl('https://host.example/api/tasks', {});
  assert.equal(res.status, 200);
  assert.equal(plugin.calls.start.length, 1);

  let webCalls = 0;
  const web = resolveOutboundFetch({
    fetch: async () => { webCalls += 1; return { ok: true, status: 200 }; },
  });
  assert.equal(web.transport, 'web-fetch', 'Web 回落明说，不冒充桥面');
  await web.fetchImpl('https://host.example/api/tasks', {});
  assert.equal(webCalls, 1);

  // 非原生平台（浏览器 Capacitor 壳）同样回落，不误报桥面。
  const shell = resolveOutboundFetch({
    Capacitor: { Plugins: { HttpStream: plugin }, isNativePlatform: () => false },
    fetch: async () => ({ ok: true, status: 200 }),
  });
  assert.equal(shell.transport, 'web-fetch');
});

test('原生桥队列超限错误带 detail 标记，供 sync/connect 映射 oversize', async () => {
  const plugin = fakePlugin((opts, emit) => {
    emit({ kind: 'headers', status: 200, headers: {} });
    for (let i = 0; i < 256; i += 1) emit({ kind: 'chunk', data: CHUNK_16K_B64 });
  });
  const res = await createNativeFetch(plugin)('https://x.example/', {});
  await assert.rejects(res.text(),
    (e) => e.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL
      && /队列超过上限/.test(e.message));
  assert.equal(plugin.calls.cancel.length, 1);
});
