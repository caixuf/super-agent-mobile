// 原生 HTTP 流式桥（CORS 根治，2026-12-21 模拟器实测抓到）：
// WebView 裸 fetch 受 CORS 预检约束——MiniMax Anthropic 端点
// allow-headers 不含 x-api-key/anthropic-version，OpenAI/方舟等
// 连 Authorization 都不放行，换头救不全。CapacitorHttp 官方
// 通道是整包缓冲返回（request() 无流式，patch fetch 同样缓冲），
// 启用会丢流式增量与 idle 超时语义且全局 patch 所有 fetch，
// 故自有原生插件 HttpStream（HttpURLConnection 不跟重定向、
// 分块事件回传）做真流式桥；JS 侧适配成 fetch 形态，llm /
// providers 发现 / 设置测试连接共用。无原生插件（浏览器开发/
// 测试注入）时回落全局 fetch + Bearer 头口径（见 providers.js
// authHeaders，MiniMax/DeepSeek 预检实测放行 Authorization）。
//
// 安全口径：key 只进请求头经桥传原生层，不进 URL/日志/事件
// 回传；重定向不跟随（原生 setInstanceFollowRedirects(false)，
// 3xx 原样回 JS 按 HTTP 错误分类），与 redirect:'error' 同义。
//
// 有界口径（R7 P1-1/N1/N2）：原生按网速推 chunk、JS 队列是
// 唯一缓冲，队列字节设上限——超限 cancel 原生 + 明说错误，
// 消费者再慢内存也有界（llm/discover 的大小上限因此重新是
// 内存界而不只是解析界）。上限是在途窗口不是总量：边读边
// 流的长响应不受影响。abort 先于 start 派发时请求根本不发
// （预 abort / addListener 挂起期 abort 零 start 调用、零
// listener 泄漏）；终态（done/error）先于 headers 到达时
// fetch 直接 settle，永不挂死、超时 abort 恒可解。

// JS 侧 chunk 队列字节上限（原生单块 16KiB，约 128 块窗口）。
export const NATIVE_HTTP_QUEUE_MAX_BYTES = 2 * 1024 * 1024;

let seq = 0;

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

// base64 解码后字节数（解码前先算，超限不分配大内存）。
function b64DecodedLength(b64) {
  const pad = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0);
  return Math.max(0, Math.floor(b64.length * 3 / 4) - pad);
}

function abortError() {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

// plugin: Capacitor.Plugins.HttpStream（start/cancel/addListener）。
// 返回 fetch 兼容函数：(url, {method,headers,body,signal}) ->
// Promise<{ok,status,headers:{get},body:{getReader},text(),json()}>。
export function createNativeFetch(plugin) {
  return function nativeFetch(url, init = {}) {
    const id = `hs${++seq}`;
    const signal = init.signal || null;
    return new Promise((resolveFetch, rejectFetch) => {
      const queue = []; // {bytes} | {done:true} | {error}
      let queuedBytes = 0;
      let readerWaiter = null;
      let settledFetch = false;
      let finished = false; // 终态已定：不再收 chunk、不再 start
      let listenerHandle = null;
      let startDispatched = false;

      const wake = () => {
        if (readerWaiter) { const w = readerWaiter; readerWaiter = null; w(); }
      };
      const cleanup = () => {
        const handle = listenerHandle;
        listenerHandle = null;
        try { handle?.remove?.(); } catch { /* 已移除 */ }
        signal?.removeEventListener?.('abort', onAbort);
      };
      // 只 cancel 已派发的 start；未派发时 start 保证不会再发
      // （派发前同步复查 aborted/finished），无需墓碑兜底。
      const cancelNative = () => {
        if (!startDispatched) return;
        try {
          const r = plugin.cancel({ id });
          r?.catch?.(() => { /* 原生已结束 */ });
        } catch { /* 原生已结束 */ }
      };
      const discardQueue = () => { queue.length = 0; queuedBytes = 0; };
      // headers 前失败：fetch 直接 reject（终态先行也走这里）。
      const failBeforeHeaders = (err) => {
        if (settledFetch) return;
        settledFetch = true;
        finished = true;
        discardQueue();
        cleanup();
        rejectFetch(err);
      };
      const pushTerminal = (item) => {
        if (finished) return;
        finished = true;
        queue.push(item);
        wake();
        cleanup();
      };
      // 协议/队列类错误：headers 前 reject fetch，之后 reader 抛。
      const terminateWithError = (err, { cancel = true } = {}) => {
        if (finished) return;
        if (cancel) cancelNative();
        if (!settledFetch) failBeforeHeaders(err);
        else pushTerminal({ error: err });
      };
      const onAbort = () => {
        cancelNative();
        if (!settledFetch) {
          failBeforeHeaders(abortError());
        } else if (!finished) {
          discardQueue(); // abort 即弃缓冲，reader 立刻抛错
          pushTerminal({ error: abortError() });
        }
      };

      const reader = {
        async read() {
          for (;;) {
            const item = queue.shift();
            if (item) {
              if (item.bytes) queuedBytes -= item.bytes.length;
              if (item.error) throw item.error;
              if (item.done) return { done: true, value: undefined };
              return { done: false, value: item.bytes };
            }
            if (finished) return { done: true, value: undefined };
            // eslint-disable-next-line no-await-in-loop
            await new Promise((r) => { readerWaiter = r; });
          }
        },
        async cancel() {
          if (finished) return;
          cancelNative();
          discardQueue();
          pushTerminal({ done: true });
        },
      };

      const onEvent = (ev) => {
        if (!ev || ev.id !== id || finished) return;
        if (ev.kind === 'headers') {
          if (settledFetch) return;
          settledFetch = true;
          const headerMap = {};
          for (const [k, v] of Object.entries(ev.headers || {})) {
            headerMap[String(k).toLowerCase()] = String(v);
          }
          const status = Number(ev.status) || 0;
          let textPromise = null;
          const readAllText = async () => {
            const decoder = new TextDecoder();
            let text = '';
            for (;;) {
              // eslint-disable-next-line no-await-in-loop
              const { done, value } = await reader.read();
              if (done) break;
              text += decoder.decode(value, { stream: true });
            }
            text += decoder.decode();
            return text;
          };
          resolveFetch({
            ok: status >= 200 && status < 300,
            status,
            headers: { get: (name) => headerMap[String(name).toLowerCase()] ?? null },
            body: { getReader: () => reader },
            text: () => {
              if (!textPromise) textPromise = readAllText();
              return textPromise;
            },
            json: async () => JSON.parse(await readAllText()),
          });
        } else if (ev.kind === 'chunk') {
          const data = String(ev.data || '');
          if (!data) return;
          if (queuedBytes + b64DecodedLength(data) > NATIVE_HTTP_QUEUE_MAX_BYTES) {
            terminateWithError(new Error(
              `原生桥响应队列超过上限（${NATIVE_HTTP_QUEUE_MAX_BYTES} 字节），`
              + '消费者太慢或响应过大，已中断请求'));
            return;
          }
          let bytes;
          try {
            bytes = b64ToBytes(data);
          } catch {
            terminateWithError(new Error('原生桥收到损坏的数据块（base64 解码失败），已中断请求'));
            return;
          }
          if (bytes.length === 0) return;
          queue.push({ bytes });
          queuedBytes += bytes.length;
          wake();
        } else if (ev.kind === 'done') {
          if (!settledFetch) {
            // 终态先于 headers：无 status 可回，直接 reject，
            // 并 cancel 掉可能还在跑的原生流，永不挂死。
            cancelNative();
            failBeforeHeaders(new Error('原生桥在响应头到达前就结束了请求（协议异常），已中断'));
          } else {
            pushTerminal({ done: true });
          }
        } else if (ev.kind === 'error') {
          // 原生已终止，无需再 cancel。
          terminateWithError(
            new Error(String(ev.message || 'native http error')), { cancel: false });
        }
      };

      (async () => {
        try {
          if (signal?.aborted) { failBeforeHeaders(abortError()); return; }
          signal?.addEventListener?.('abort', onAbort, { once: true });
          if (signal?.aborted) { onAbort(); return; }
          listenerHandle = await plugin.addListener('httpEvent', onEvent);
          // addListener 挂起期 abort/终态已 settle：摘掉刚拿到
          // 的 listener 且不发 start，零泄漏、请求不发出。
          if (finished) { cleanup(); return; }
          if (signal?.aborted) { onAbort(); cleanup(); return; }
          startDispatched = true;
          await plugin.start({
            id,
            url: String(url),
            method: String(init.method || 'GET').toUpperCase(),
            headers: init.headers || {},
            body: typeof init.body === 'string' ? init.body : '',
          });
        } catch (e) {
          if (finished) return; // 已 settle，迟到的拒绝吞掉
          const err = e instanceof Error ? e : new Error(String(e));
          if (!settledFetch) failBeforeHeaders(err);
          else pushTerminal({ error: err });
        }
      })();
    });
  };
}

// 运行时探测：真机/模拟器 Capacitor 桥在场且插件已注册才用原生
// 通道；浏览器/单测环境返回 null，调用方回落全局 fetch。
// cancel 必须在场：没有它 abort/超限都断不了原生连接。
export function nativeFetchOrNull(env = globalThis) {
  try {
    const cap = env.Capacitor;
    const plugin = cap?.Plugins?.HttpStream;
    if (!plugin || typeof plugin.start !== 'function'
      || typeof plugin.cancel !== 'function'
      || typeof plugin.addListener !== 'function') return null;
    const native = typeof cap.isNativePlatform === 'function'
      ? !!cap.isNativePlatform() : true;
    if (!native) return null;
    return createNativeFetch(plugin);
  } catch {
    return null;
  }
}

// 默认出站 fetch：原生桥优先（绕 CORS），否则全局 fetch。
export function defaultFetch(env = globalThis) {
  return nativeFetchOrNull(env)
    || ((...args) => env.fetch(...args));
}
