// CORS 修复回归钉子（2026-12-21 模拟器实测）：
// ① authHeaders 头集合：Anthropic 兼容默认 Bearer 单头（MiniMax
//    预检不放行 x-api-key/anthropic-version），官方 Anthropic
//    保留 x-api-key 三头，OpenAI Bearer，无 key 无头。
// ② 原生流式桥适配：headers/chunk/done 事件拼成 fetch 形态，
//    reader 分块、text/json、abort 取消原生、error 拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
import { authHeaders } from '../src/modules/providers.js';
import { createNativeFetch, nativeFetchOrNull } from '../src/modules/native-http.js';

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
  ctrl.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(plugin.calls.cancel.length, 1);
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
      Plugins: { HttpStream: { start() {}, addListener() {} } },
      isNativePlatform: () => false,
    },
  }), null);
  assert.equal(typeof nativeFetchOrNull({
    Capacitor: {
      Plugins: { HttpStream: { start() {}, addListener() {} } },
      isNativePlatform: () => true,
    },
  }), 'function');
});
