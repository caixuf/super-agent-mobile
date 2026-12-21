// M9 connect 子模块：HTTP 基础层（鉴权头/超时取消/错误分类/JSON 读取/
// GET 有界重试）。拆分自 connect.js（R2 P1-11）；状态回写经 ctx 回调
// noteSuccess/noteFailure（代际守卫在工厂内），本层不持有连接状态。
// token 永不进错误信息：makeError/scrub 由工厂注入（secrets 精确抹除）。

import { CONNECT_ERR, JSON_CAP, isObj } from './constants.js';
import { readBodyCapped, cancelResponseBody } from '../providers.js';
import { NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL } from '../native-http.js';

/**
 * 出站 init 构造单源（R16 P3 transport 双判定源收敛）：cfg.auth
 * → credentials 置位只此一处。工厂 health.transport 用同一函数
 * 构造等价 init 喂通道解析 outbound(init)，与实际请求同链判定，
 * 不再 health 按 cfg.auth、通道按 init.credentials 两源可分叉。
 */
export function buildFetchInit(cfg, extra = {}) {
  const init = { ...extra, headers: { ...(extra.headers || {}) } };
  // credentials 由 cfg 独占决定，extra 不许覆盖（防双判定源复活）。
  if (cfg?.auth === 'feishu-session') init.credentials = 'include';
  else delete init.credentials;
  // redirect:'error' 全出站收口（R5 P1 E2）：probe/pair/tasks/
  // dispatch 全部经此 init。307/308 会把 body（派单内容/一次性
  // 配对码）原样转发第三方，X-CSRF-Token/Idempotency-Key 自定义
  // 头跨源不剥——主机是用户自选的、重定向目标不是，一律拒绝
  // 不跟随（与 llm/providers 同口径，extra 不许覆盖）。经原生
  // 桥时 redirect 字段被桥忽略、原生不跟随重定向、3xx 原样回
  // JS 按 HTTP 错误分类（detail http-3xx），与 redirect:'error'
  // 等义且分类更明说；Web 回落 fetch 时本字段生效。
  init.redirect = 'error';
  return init;
}

/**
 * ctx: {getCfg(), getGeneration(), fetchImpl, now, sleep, setTimer, clearTimer,
 *       makeError, scrub, noteSuccess, noteFailure}
 */
export function createHttpClient(ctx) {
  const { fetchImpl, now, sleep, setTimer, clearTimer, makeError, scrub } = ctx;
  const cfgOf = () => ctx.getCfg();

  // ---- 鉴权头 ----
  function authHeaders() {
    if (!cfgOf()) return {};
    if (cfgOf().auth === 'feishu-session') {
      return cfgOf().csrf_token ? { 'X-CSRF-Token': cfgOf().csrf_token } : {};
    }
    return cfgOf().token ? { Authorization: `Bearer ${cfgOf().token}` } : {};
  }
  function fetchInit(extra = {}) {
    return buildFetchInit(cfgOf(), extra);
  }

  // ---- HTTP 基础：超时/取消/错误分类（token 永不进错误信息）----
  function networkDetail(err) {
    const code = err?.cause?.code || err?.code || '';
    const msg = `${code} ${err?.cause?.message || err?.message || ''}`;
    // 原生桥错误只带异常类名+固定文案（HttpStreamPlugin
    // safeMessage），类名同口径细分供 diagnose 分流；浏览器
    // fetch 不暴露 cause 时仍落 'network' 不断言根因。
    if (/ECONNREFUSED|ConnectException/.test(msg)) return 'refused';
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|UnknownHostException/i.test(msg)) return 'dns';
    if (/CERT|TLS|SSL|UNABLE_TO_VERIFY|DEPTH_ZERO/i.test(msg)) return 'tls';
    if (/SocketTimeoutException/.test(msg)) return 'timeout';
    if (/ECONNRESET|EPIPE|socket/i.test(msg)) return 'reset';
    return 'network';
  }
  function parseRetryAfterMs(headers) {
    try {
      const ra = headers?.get ? headers.get('retry-after') : headers?.['retry-after'];
      if (ra == null) return undefined;
      const secs = Number(ra);
      if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
      const t = Date.parse(ra);
      if (Number.isFinite(t)) return Math.max(0, t - now());
    } catch { /* 忽略 */ }
    return undefined;
  }
  function classifyHttp(status, headers, context) {
    const retryAfterMs = parseRetryAfterMs(headers);
    if (status === 401 || status === 403) {
      return makeError(CONNECT_ERR.AUTH,
        `主机鉴权失败（${status}）：token 错误/已轮换或配对被撤销，请重新配对或更新 token`,
        { detail: `http-${status}`, status });
    }
    if (status === 404) {
      if (context === 'pair') {
        return makeError(CONNECT_ERR.ENDPOINT_MISSING,
          '主机未实现扫码配对端点（POST /api/pair 404，提案契约待主机实现）：默认应走配对下发的连接密码；主机未实现配对时只能手动填地址+连接密码兜底——若借用主机管理员凭据（admin token），它权限远超配对密码，泄露等于交出主机管理权，只在本机可信网络临时用、用后轮换',
          { detail: 'pair-endpoint-missing', status });
      }
      return makeError(CONNECT_ERR.BAD_RESPONSE,
        '主机无此接口（404）：地址可能填错（路径/端口），或主机版本太旧',
        { detail: 'endpoint-not-found', status });
    }
    if (status === 410 && context === 'pair') {
      return makeError(CONNECT_ERR.PAIRING_EXPIRED, '配对码已过期，请在主机侧重新生成二维码', { detail: 'http-410', status });
    }
    if (status === 429) {
      return makeError(context === 'pair' ? CONNECT_ERR.PAIRING_REJECTED : CONNECT_ERR.SERVER,
        '主机限流（429），请稍后再试', { retryable: true, detail: 'http-429', status, retryAfterMs });
    }
    if (status >= 500) {
      return makeError(CONNECT_ERR.SERVER, `主机错误（${status}），已降级独立助理模式`,
        { retryable: true, detail: `http-${status}`, status, retryAfterMs });
    }
    return makeError(CONNECT_ERR.BAD_RESPONSE, `主机返回 ${status}`,
      { detail: `http-${status}`, status });
  }

  /**
   * 发请求并返回 {res, latencyMs, guard}；非 2xx 抛分类错误（尝试读
   * 主机 error 文案，脱敏截断）。调用方负责 noteSuccess/noteFailure
   * 与读 body（流式派单走 dispatch 自有路径）。
   * R10-1：timer/取消罩 headers+body 全程——旧口径 fetch 返回
   * headers 后 finally 清 timer，body 慢滴/挂死永不 settle、整包
   * text() 无界入内存后才判 JSON_CAP。现 guard 持有 timer 与
   * abort 竞速，调用方读完 body 后必须 guard.dispose()（getJson/
   * probe/pair 均 finally 收）；body 读统一 readBodyCapped 逐块帽。
   */
  async function rawRequest(path, {
    method = 'GET', body, timeoutMs = 10_000, signal, context = 'api',
    auth = true, headers = {}, baseOverride = null,
  } = {}) {
    const base = baseOverride || cfgOf()?.base;
    if (!base) throw makeError(CONNECT_ERR.NOT_CONFIGURED, '尚未连接主机（独立助理模式）');
    const ctl = new AbortController();
    let timedOut = false;
    const timer = timeoutMs > 0 ? setTimer(() => { timedOut = true; ctl.abort(); }, timeoutMs) : null;
    const onAbort = () => ctl.abort();
    if (signal) {
      if (signal.aborted) ctl.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    // 共享 abort 竞速：fetchImpl/body 不理 signal 时超时/取消也
    // 一定 settle（与 providers/settings 同口径，单监听不累积）。
    const abortPromise = new Promise((_, reject) => {
      const fail = () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      };
      if (ctl.signal.aborted) { fail(); return; }
      ctl.signal.addEventListener('abort', fail, { once: true });
    });
    abortPromise.catch(() => {}); // 无 race 消费时不 unhandled
    const guard = {
      race: (p) => Promise.race([p, abortPromise]),
      get timedOut() { return timedOut; },
      get callerAborted() { return !!signal?.aborted; },
      timeoutMs,
      dispose() {
        if (timer !== null) clearTimer(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      },
    };
    const started = now();
    let res;
    try {
      res = await guard.race(fetchImpl(`${base}${path}`, fetchInit({
        method,
        headers: {
          ...(auth ? authHeaders() : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: ctl.signal,
      })));
    } catch (e) {
      guard.dispose();
      if (signal?.aborted) throw makeError(CONNECT_ERR.ABORTED, '请求已取消', { cause: e, detail: 'aborted' });
      if (timedOut) {
        throw makeError(CONNECT_ERR.TIMEOUT, `连接主机超时（${timeoutMs}ms），已降级独立助理模式`,
          { retryable: true, cause: e, detail: 'timeout' });
      }
      // 桥队列超限（headers 前灌入断流）：与 fetch 路逐块帽
      // oversize 同分类，不误报 offline 可重试刷主机。
      if (e?.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应过大，已拒绝解析',
          { cause: e, detail: 'oversize' });
      }
      const detail = networkDetail(e);
      throw makeError(CONNECT_ERR.OFFLINE,
        '连接主机失败（主机离线/休眠或网络不通），已降级独立助理模式',
        { retryable: true, cause: e, detail });
    }
    const latency = now() - started;
    if (!res.ok) {
      let hostMsg = '';
      try {
        // 错误体逐块帽（R10-1）：只拉 JSON_CAP 内+cancel，超帽
        // 不提取 hostMsg（与旧读后判帽口径一致）；guard 罩全程，
        // 错误体挂死由超时/取消 settle、不掩盖状态码分类——但
        // 超时本身明说 timeout 不冒充状态分类。
        const declared = Number(res.headers?.get?.('content-length'));
        if (Number.isFinite(declared) && declared > JSON_CAP) {
          cancelResponseBody(res);
        } else {
          const { text, truncated, source } = await readBodyCapped(
            res, JSON_CAP, { race: guard.race });
          if (!truncated && text) {
            try {
              const j = JSON.parse(text);
              hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200);
            } catch { hostMsg = text.slice(0, 200); }
          } else if (source === 'none' && typeof res.json === 'function') {
            const j = await guard.race(res.json());
            hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200);
          }
        }
      } catch (e) {
        if (signal?.aborted) {
          guard.dispose();
          throw makeError(CONNECT_ERR.ABORTED, '请求已取消', { cause: e, detail: 'aborted' });
        }
        if (timedOut) {
          guard.dispose();
          throw makeError(CONNECT_ERR.TIMEOUT, `连接主机超时（${timeoutMs}ms），已降级独立助理模式`,
            { retryable: true, cause: e, detail: 'timeout' });
        }
        /* 错误体读不到不掩盖状态码分类 */
      }
      guard.dispose();
      const err = classifyHttp(res.status, res.headers, context);
      if (hostMsg) err.message = scrub(`${err.message}（主机：${hostMsg}）`);
      throw err;
    }
    return { res, latencyMs: latency, guard };
  }

  /**
   * 读 JSON body：readBodyCapped 逐块帽 JSON_CAP（字节口径，与
   * providers 单一真相源一致；旧口径整包 text() 后按字符判帽，
   * 判定前内存无界）。guard 在场时超时/取消明说分类；无 guard
   * 的直调仍有帽、只是无超时罩（内部调用方一律传 guard）。
   */
  async function readJson(res, guard) {
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > JSON_CAP) {
      cancelResponseBody(res);
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应过大，已拒绝解析', { detail: 'oversize' });
    }
    let text;
    try {
      const r = await readBodyCapped(res, JSON_CAP,
        guard ? { race: guard.race } : {});
      if (r.truncated) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应过大，已拒绝解析', { detail: 'oversize' });
      }
      if (r.source === 'none' && typeof res.json === 'function') {
        // 无流式 body 的 fake/旧环境兜底：json() 已全量生成不可
        // 控，明说不冒充有界；序列化超帽仍拒绝，race 保 settle。
        const payload = guard ? await guard.race(res.json()) : await res.json();
        if (new TextEncoder().encode(JSON.stringify(payload) ?? '').byteLength > JSON_CAP) {
          throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应过大，已拒绝解析', { detail: 'oversize' });
        }
        return payload ?? null;
      }
      text = r.text;
    } catch (e) {
      if (e?.detail === 'oversize') throw e;
      // 桥队列超限先于逐块帽断流（生产者快过消费者 2MiB
      // 窗口）：映射回 oversize 同口径，不误报 read-failed。
      if (e?.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应过大，已拒绝解析',
          { cause: e, detail: 'oversize' });
      }
      if (guard?.callerAborted) {
        throw makeError(CONNECT_ERR.ABORTED, '请求已取消', { cause: e, detail: 'aborted' });
      }
      if (guard?.timedOut) {
        throw makeError(CONNECT_ERR.TIMEOUT,
          `连接主机超时（${guard.timeoutMs}ms），已降级独立助理模式`,
          { retryable: true, cause: e, detail: 'timeout' });
      }
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应读取失败', { cause: e, detail: 'read-failed' });
    }
    if (!text.trim()) return null;
    try { return JSON.parse(text); } catch (e) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应不是合法 JSON（地址可能指向了别的服务）',
        { cause: e, detail: 'bad-json' });
    }
  }
  function versionOf(res, body) {
    try {
      const h = res.headers?.get?.('x-super-agent-version');
      if (h) return h;
    } catch { /* noop */ }
    if (isObj(body) && typeof body.version === 'string') return body.version;
    if (isObj(body?.host) && typeof body.host.version === 'string') return body.host.version;
    return null;
  }

  /** GET JSON（幂等重试有界；auth/4xx 不重试）。成功/最终失败回写状态。 */
  async function getJson(path, { timeoutMs = 10_000, signal, retries = 1 } = {}) {
    const gen = ctx.getGeneration();
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const { res, latencyMs: lat, guard } = await rawRequest(path, { timeoutMs, signal });
        let body;
        try { body = await readJson(res, guard); } finally { guard.dispose(); }
        ctx.noteSuccess(gen, { latency: lat, version: versionOf(res, body) });
        return body;
      } catch (e) {
        lastErr = e;
        if (e.code === CONNECT_ERR.ABORTED) throw e; // 用户取消不改状态
        if (!e.retryable || attempt === retries) break;
        // sleep 段罩 caller abort（R11-3⑤）：retryAfter 钳 5s 内
        // 取消不许干等睡醒才生效。
        const waitMs = Math.min(e.retryAfterMs ?? 300 * (attempt + 1), 5000);
        if (signal) {
          await Promise.race([sleep(waitMs), new Promise((resolve) => {
            if (signal.aborted) resolve();
            else signal.addEventListener('abort', resolve, { once: true });
          })]);
        } else await sleep(waitMs);
        if (signal?.aborted) throw makeError(CONNECT_ERR.ABORTED, '请求已取消', { detail: 'aborted' });
      }
    }
    ctx.noteFailure(gen, lastErr);
    throw lastErr;
  }

  return { authHeaders, fetchInit, networkDetail, classifyHttp, rawRequest, readJson, versionOf, getJson };
}
