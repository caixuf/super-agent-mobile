// M9 connect 子模块：派单（POST /api/chat/stream，SSE 卡片进度）。
// 拆分自 connect.js（R2 P1-11）；不自动重试（非幂等防重复派重活）、
// 流中断/取消带 partial、idle 与总超时分离。连接状态经 ctx 回写工厂。

import { SaError } from '../errors.js';
import { sanitizeOutboundMessages } from '../security.js';
import { CONNECT_ERR, JSON_CAP, SSE_LINE_CAP, TEXT_CAP, EVENT_CAP, isObj } from './constants.js';
import { normalizeTask } from './normalize.js';

/**
 * ctx: {getCfg(), getGeneration(), gateConfigured(), gatePrivate(flow),
 *       fetchImpl, now, setTimer, clearTimer, makeError, scrub, randomId,
 *       authHeaders(), fetchInit(extra), classifyHttp, networkDetail,
 *       noteSuccess, noteFailure}
 */
export function createDispatch(ctx) {
  const { fetchImpl, now, setTimer, clearTimer, makeError, scrub, randomId } = ctx;
  const { authHeaders, fetchInit, classifyHttp, networkDetail, versionOf } = ctx;

  // ---- 派单（POST /api/chat/stream，SSE 卡片进度）----
  function normalizeStreamEvent(data, eventType) {
    if (!isObj(data)) return { kind: 'raw', data };
    const type = String(data.type ?? eventType ?? '').toLowerCase();
    const cardRaw = isObj(data.card) ? data.card : isObj(data.task) ? data.task : null;
    if (cardRaw || ['card', 'task', 'progress', 'card_update', 'task_update'].includes(type)) {
      const card = normalizeTask(cardRaw || data);
      if (typeof data.message === 'string') card.message = data.message.slice(0, 500);
      return { kind: 'card', card };
    }
    if (type === 'error' || isObj(data.error) || typeof data.error === 'string') {
      const msg = typeof data.error === 'string' ? data.error
        : data.error?.message || data.message || '主机流式返回错误';
      return { kind: 'error', message: scrub(String(msg).slice(0, 500)) };
    }
    const delta = typeof data.delta === 'string' ? data.delta
      : typeof data.content === 'string' ? data.content
      : typeof data.text === 'string' ? data.text
      : typeof data.choices?.[0]?.delta?.content === 'string' ? data.choices[0].delta.content
      : typeof data.message?.content === 'string' ? data.message.content
      : null;
    if (delta !== null) return { kind: 'delta', text: delta };
    return { kind: 'raw', data };
  }

  /**
   * 派单到主机并订阅卡片进度。不自动重试（非幂等，防重复派重活）；
   * 流中断抛 connect/stream-broken 带 partial；取消抛 connect/aborted 带 partial
   * 且不改连接状态；idle 超时（默认 120s）与总超时（默认不限）分离。
   * onEvent({kind:'delta'|'card'|'raw'|'error', ...}) 实时回调，回调异常不打断流。
   */
  async function dispatch({
    text, messages, conversationId, model, onEvent, signal,
    timeoutMs = 0, idleTimeoutMs = 120_000,
  } = {}) {
    ctx.gateConfigured();
    ctx.gatePrivate('派单');
    let msgs = sanitizeOutboundMessages(messages);
    if (msgs === undefined && typeof text === 'string' && text.trim()) {
      msgs = [{ role: 'user', content: text }];
    }
    if (!Array.isArray(msgs) || msgs.length === 0 || msgs.length > 200) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '派单 messages 须为 1–200 条数组', { detail: 'invalid-messages' });
    }
    let totalChars = 0;
    for (const m of msgs) {
      if (!isObj(m) || !['system', 'user', 'assistant', 'tool'].includes(m.role)
        || typeof m.content !== 'string') {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, '派单 messages 每条须为 {role, content 字符串}',
          { detail: 'invalid-messages' });
      }
      totalChars += m.content.length;
    }
    if (totalChars > 200_000) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '派单内容过长（>200k 字符）', { detail: 'invalid-messages' });
    }
    const conversation_id = typeof conversationId === 'string' && conversationId
      ? conversationId : randomId('client') // 通用客户端前缀，不绑 mobile 叙事（后端零特供）;
    const useModel = typeof model === 'string' && model ? model : ctx.getCfg().model;
    const body = {
      conversation_id,
      messages: msgs.map((m) => ({ role: m.role, content: m.content })),
      ...(useModel ? { model: useModel } : {}), // 未知时省略，不发 null 赌主机容错
    };
    const gen = ctx.getGeneration();
    const ctl = new AbortController();
    let abortKind = null; // 'caller' | 'idle' | 'total'
    const onAbort = () => { abortKind = 'caller'; ctl.abort(); };
    if (signal) {
      if (signal.aborted) abortKind = 'caller';
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    let idleTimer = null;
    let totalTimer = null;
    const armIdle = () => {
      if (idleTimer !== null) clearTimer(idleTimer);
      if (idleTimeoutMs > 0) {
        idleTimer = setTimer(() => { abortKind = 'idle'; ctl.abort(); }, idleTimeoutMs);
      }
    };
    if (timeoutMs > 0) totalTimer = setTimer(() => { abortKind = 'total'; ctl.abort(); }, timeoutMs);
    armIdle();

    // 代际校验（R3 P0）：清痕/unpair bump 代际后，在途 dispatch 完成
    // 一律丢弃——不外发流事件、不返回清前文本/卡片、明说作废。
    // 请求已发出无法撤回（主机侧残差），但本机不留不报。
    const staleAfterClear = () => ctx.getGeneration() !== gen;
    const clearedError = () => makeError(CONNECT_ERR.ABORTED,
      '派单在清痕/解除配对前发起，结果已作废丢弃（未保留清前内容）',
      { partial: '', detail: 'cleared-during-dispatch' });
    let accText = '';
    let truncated = false;
    let eventCount = 0;
    let listenerErrorCount = 0;
    const cards = new Map();
    let streamError = null;
    const emitEvent = (ev) => {
      if (staleAfterClear()) return; // 清后流事件不外发不累积
      eventCount += 1;
      if (ev.kind === 'delta') {
        if (accText.length < TEXT_CAP) {
          accText += ev.text.slice(0, TEXT_CAP - accText.length);
          if (accText.length >= TEXT_CAP) truncated = true;
        } else truncated = true;
      } else if (ev.kind === 'card') {
        if (ev.card.id) cards.set(ev.card.id, ev.card);
        else cards.set(`anon-${eventCount}`, ev.card);
      } else if (ev.kind === 'error') {
        streamError = ev.message;
      }
      if (typeof onEvent === 'function') {
        try { onEvent(ev); } catch { listenerErrorCount += 1; }
      }
    };
    const handleData = (dataStr, eventType) => {
      const s = dataStr.trim();
      if (!s || s === '[DONE]') return;
      if (eventCount >= EVENT_CAP) { truncated = true; return; }
      let parsed = null;
      try { parsed = JSON.parse(s); } catch { /* 非 JSON 按纯文本增量 */ }
      if (parsed === null) emitEvent({ kind: 'delta', text: s });
      else emitEvent(normalizeStreamEvent(parsed, eventType));
    };

    const started = now();
    try {
      if (abortKind === 'caller') {
        throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { partial: '', detail: 'aborted' });
      }
      let res;
      try {
        res = await fetchImpl(`${ctx.getCfg().base}/api/chat/stream`, fetchInit({
          method: 'POST',
          headers: {
            ...authHeaders(),
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'Idempotency-Key': randomId('idem'), // 提案：主机可忽略，支持后才谈安全重试
          },
          body: JSON.stringify(body),
          signal: ctl.signal,
        }));
      } catch (e) {
        if (abortKind === 'caller') throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { cause: e, partial: accText, detail: 'aborted' });
        if (abortKind) throw makeError(CONNECT_ERR.TIMEOUT, `派单${abortKind === 'idle' ? '长时间无响应' : '总超时'}`, { retryable: true, cause: e, partial: accText, detail: `${abortKind}-timeout` });
        throw makeError(CONNECT_ERR.OFFLINE, '连接主机失败，派单未发出（已降级独立助理模式）',
          { retryable: true, cause: e, partial: accText, detail: networkDetail(e) });
      }
      const ttfb = now() - started;
      if (staleAfterClear()) throw clearedError();
      if (!res.ok) {
        let hostMsg = '';
        try {
          const t = await res.text();
          if (t && t.length <= JSON_CAP) {
            try { const j = JSON.parse(t); hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200); }
            catch { hostMsg = t.slice(0, 200); }
          }
        } catch { /* noop */ }
        const err = classifyHttp(res.status, res.headers, 'dispatch');
        if (hostMsg) err.message = scrub(`${err.message}（主机：${hostMsg}）`);
        err.partial = accText;
        throw err;
      }
      armIdle();
      // SSE 增量解析：容忍 \r\n、多行 data:、注释/keepalive、event: 类型行
      let buffer = '';
      let dataLines = [];
      let eventType = '';
      const flushEvent = () => {
        if (dataLines.length) handleData(dataLines.join('\n'), eventType);
        dataLines = [];
        eventType = '';
      };
      const feedLine = (line) => {
        if (line.length > SSE_LINE_CAP) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式单行过大，已中断',
            { partial: accText, detail: 'oversize-line' });
        }
        if (line === '') { flushEvent(); return; }
        if (line.startsWith(':')) return; // keepalive 注释
        if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        else if (line.startsWith('event:')) eventType = line.slice(6).trim();
      };
      const feed = (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          feedLine(line);
        }
        if (buffer.length > SSE_LINE_CAP) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式单行过大，已中断',
            { partial: accText, detail: 'oversize-line' });
        }
      };
      try {
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const { done, value } = await reader.read();
            if (staleAfterClear()) {
              try { await reader.cancel(); } catch { /* 丢弃路径尽力取消 */ }
              throw clearedError();
            }
            if (done) break;
            armIdle();
            feed(decoder.decode(value, { stream: true }));
          }
          feed(decoder.decode());
        } else {
          feed(await res.text()); // 无流式 body 的环境兜底（整包解析）
        }
        if (buffer.trim()) feedLine(buffer.replace(/\r$/, ''));
        flushEvent();
      } catch (e) {
        if (e instanceof SaError) throw e;
        if (abortKind === 'caller') {
          throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { cause: e, partial: accText, detail: 'aborted' });
        }
        if (abortKind) {
          throw makeError(CONNECT_ERR.TIMEOUT,
            `派单${abortKind === 'idle' ? '长时间无新进度（idle 超时）' : '总超时'}，已生成部分保留`,
            { retryable: true, cause: e, partial: accText, detail: `${abortKind}-timeout` });
        }
        throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式连接中断，已生成部分保留（未自动重发，防重复派单）',
          { retryable: true, cause: e, partial: accText, detail: networkDetail(e) });
      }
      if (staleAfterClear()) throw clearedError();
      if (streamError) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, `主机派单失败：${streamError}`,
          { partial: accText, detail: 'host-stream-error' });
      }
      ctx.noteSuccess(gen, { latency: ttfb, version: versionOf(res, null) });
      return {
        text: accText, conversation_id, cards: [...cards.values()],
        events: eventCount, truncated, listener_errors: listenerErrorCount,
      };
    } catch (e) {
      if (e.code !== CONNECT_ERR.ABORTED) ctx.noteFailure(gen, e);
      throw e;
    } finally {
      if (idleTimer !== null) clearTimer(idleTimer);
      if (totalTimer !== null) clearTimer(totalTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  return { dispatch };
}
