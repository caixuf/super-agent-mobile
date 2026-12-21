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

let seq = 0;

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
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
      let readerWaiter = null;
      let settledFetch = false;
      let finished = false;
      let listenerHandle = null;

      const wake = () => {
        if (readerWaiter) { const w = readerWaiter; readerWaiter = null; w(); }
      };
      const cleanup = () => {
        try { listenerHandle?.remove?.(); } catch { /* 已移除 */ }
        signal?.removeEventListener?.('abort', onAbort);
      };
      const pushTerminal = (item) => {
        if (finished) return;
        finished = true;
        queue.push(item);
        wake();
        cleanup();
      };
      const onAbort = () => {
        try { plugin.cancel({ id }); } catch { /* 原生已结束 */ }
        if (!settledFetch) {
          settledFetch = true;
          cleanup();
          rejectFetch(abortError());
        } else {
          pushTerminal({ error: abortError() });
        }
      };

      const reader = {
        async read() {
          for (;;) {
            const item = queue.shift();
            if (item) {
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
          try { plugin.cancel({ id }); } catch { /* 原生已结束 */ }
          pushTerminal({ done: true });
        },
      };

      const onEvent = (ev) => {
        if (!ev || ev.id !== id) return;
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
          if (finished) return;
          try { queue.push({ bytes: b64ToBytes(String(ev.data || '')) }); } catch { /* 坏块丢弃不冒充数据 */ }
          wake();
        } else if (ev.kind === 'done') {
          pushTerminal({ done: true });
        } else if (ev.kind === 'error') {
          const err = new Error(String(ev.message || 'native http error'));
          if (!settledFetch) {
            settledFetch = true;
            cleanup();
            rejectFetch(err);
          } else {
            pushTerminal({ error: err });
          }
        }
      };

      (async () => {
        try {
          if (signal?.aborted) { onAbort(); return; }
          signal?.addEventListener?.('abort', onAbort, { once: true });
          listenerHandle = await plugin.addListener('httpEvent', onEvent);
          if (finished || (signal && signal.aborted)) return;
          await plugin.start({
            id,
            url: String(url),
            method: String(init.method || 'GET').toUpperCase(),
            headers: init.headers || {},
            body: typeof init.body === 'string' ? init.body : '',
          });
        } catch (e) {
          if (!settledFetch) {
            settledFetch = true;
            cleanup();
            rejectFetch(e instanceof Error ? e : new Error(String(e)));
          } else {
            pushTerminal({ error: e instanceof Error ? e : new Error(String(e)) });
          }
        }
      })();
    });
  };
}

// 运行时探测：真机/模拟器 Capacitor 桥在场且插件已注册才用原生
// 通道；浏览器/单测环境返回 null，调用方回落全局 fetch。
export function nativeFetchOrNull(env = globalThis) {
  try {
    const cap = env.Capacitor;
    const plugin = cap?.Plugins?.HttpStream;
    if (!plugin || typeof plugin.start !== 'function'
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
