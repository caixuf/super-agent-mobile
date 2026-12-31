// M9 connect 子模块：派单（POST /api/chat/stream，SSE 卡片进度）。
// 拆分自 connect.js（R2 P1-11）；不自动重试（非幂等防重复派重活）、
// 流中断/取消带 partial、idle 与总超时分离。连接状态经 ctx 回写工厂。

import { SaError } from '../errors.js';
import { sanitizeOutboundMessages } from '../security.js';
import {
  CONNECT_ERR, JSON_CAP, SSE_LINE_CAP, SSE_EVENT_CAP, TEXT_CAP, EVENT_CAP,
  CARD_CAP, DISPATCH_DEFAULT_TIMEOUT_MS, isObj,
} from './constants.js';
import { normalizeTask } from './normalize.js';
import { readBodyCapped, cancelResponseBody, SseLineBuffer } from '../providers.js';
import { NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL } from '../native-http.js';

// 无流式 body 兜底整包帽（R10-1）：旧口径 res.text() 整包无界；
// 与 llm 流式 8MiB 帽同口径，超限明说拒绝不解析截断残体。
const SSE_FALLBACK_CAP = 8 * 1024 * 1024;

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
  // raw 事件有界口径（R12-2③）：旧口径整对象（含 100KB pad 实证）
  // 经 onEvent 外发，留存责任全甩未来消费方。现只外发 ≤500 字符
  // preview + preview_truncated 明说，不带 data 整对象；消费方
  // 拿到 raw 只作「有未识别事件」的信号，不许指望还原全量。
  const rawEvent = (data) => {
    let preview;
    try {
      preview = typeof data === 'string' ? data : JSON.stringify(data) ?? String(data);
    } catch { preview = String(data); }
    return {
      kind: 'raw',
      preview: preview.slice(0, 500),
      preview_truncated: preview.length > 500,
    };
  };
  function normalizeStreamEvent(data, eventType) {
    if (!isObj(data)) return rawEvent(data);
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
    return rawEvent(data);
  }

  /**
   * 派单到主机并订阅卡片进度。不自动重试（非幂等，防重复派重活）；
   * 流中断抛 connect/stream-broken 带 partial；取消抛 connect/aborted 带 partial
   * 且不改连接状态；idle 超时（默认 120s）与总超时分离——总超时
   * 默认 1 小时封顶（R11-3②，keepalive 重置 idle 也逃不掉），
   * 显式 timeoutMs:0 才无限；signal 取消随时可达。
   * onEvent({kind:'delta'|'card'|'raw'|'error', ...}) 实时回调，回调异常不打断流；
   * raw 只带 ≤500 字符 preview（R12-2③，有界口径见 rawEvent）。
   * 成功返回与失败错误同带明说账（R12-2⑤）：cards_dropped /
   * cards_id_truncated / truncated，流中断时丢卡计数同样可见
   * （清痕作废错误除外，不泄清前计数）。
   */
  async function dispatch({
    text, messages, conversationId, model, onEvent, signal,
    friendId, friendName, purpose,
    timeoutMs = DISPATCH_DEFAULT_TIMEOUT_MS, idleTimeoutMs = 120_000,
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
    // 真主机契约（2026-12-22 联调实证）：conversation_id 为空时主机
    // ensure_primary_conversation 自动建主会话；自造随机 id 反而 404
    // conversation not found。未指定就省略字段，主机回 X-Conversation-Id。
    let conversation_id = typeof conversationId === 'string' && conversationId
      ? conversationId : '';
    const useModel = typeof model === 'string' && model ? model : ctx.getCfg().model;
    // 借能力带 friendId 上下文（线 E W5）：谁在借、为何事走
    // metadata，后端 bot 身份不变、不串好友记忆；旧主机忽略未知
    // 字段，结果回哪位好友会话由本机 friend-connect 按 friendId 路由。
    const cleanFriendId = typeof friendId === 'string'
      && /^[a-zA-Z0-9_-]{1,64}$/.test(friendId) ? friendId : '';
    const body = {
      ...(conversation_id ? { conversation_id } : {}),
      messages: msgs.map((m) => ({ role: m.role, content: m.content })),
      ...(useModel ? { model: useModel } : {}), // 未知时省略，不发 null 赌主机容错
      ...(cleanFriendId ? {
        metadata: {
          source: 'xiaotao-mobile',
          friend_id: cleanFriendId,
          ...(typeof friendName === 'string' && friendName.trim()
            ? { friend_name: friendName.trim().slice(0, 32) } : {}),
          ...(typeof purpose === 'string' && purpose.trim()
            ? { purpose: purpose.trim().slice(0, 200) } : {}),
        },
      } : {}),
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
    // 共享 abort 竞速（R10-1）：body 读（错误体/reader/text 兜底）
    // 与 fetch 同罩 idle/总超时/取消——fetchImpl 或 body 不理
    // signal 时也一定 settle，不裸 await 挂死。
    const abortPromise = new Promise((_, reject) => {
      const fail = () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      };
      if (ctl.signal.aborted) { fail(); return; }
      ctl.signal.addEventListener('abort', fail, { once: true });
    });
    abortPromise.catch(() => {}); // 无 race 消费时不 unhandled
    const raceAbort = (p) => Promise.race([p, abortPromise]);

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
    let cardsDropped = 0; // 超 CARD_CAP 未留存的新卡计数（明说）
    let cardsIdTruncated = 0; // id 超 200 截断（哈希后缀区分）事件计数（R12-2②明说）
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
        // 留存有界（R11-2）：单卡归一化截断+不留 raw，再加张数帽；
        // 已留存卡的更新照常，新卡超帽不留存并明说 truncated。
        // id 截断（R12-2②）：归一化已加全长哈希后缀防同前缀碰撞
        // 静默覆盖，此处计数+truncated 明说发生过截断。
        if (ev.card.id_truncated) { cardsIdTruncated += 1; truncated = true; }
        const key = ev.card.id || `anon-${eventCount}`;
        if (cards.has(key) || cards.size < CARD_CAP) cards.set(key, ev.card);
        else { cardsDropped += 1; truncated = true; }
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
        res = await raceAbort(fetchImpl(`${ctx.getCfg().base}/api/chat/stream`, fetchInit({
          method: 'POST',
          headers: {
            ...authHeaders(),
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'Idempotency-Key': randomId('idem'), // 提案：主机可忽略，支持后才谈安全重试
          },
          body: JSON.stringify(body),
          signal: ctl.signal,
        })));
      } catch (e) {
        if (abortKind === 'caller') throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { cause: e, partial: accText, detail: 'aborted' });
        if (abortKind) throw makeError(CONNECT_ERR.TIMEOUT, `派单${abortKind === 'idle' ? '长时间无响应' : '总超时'}`, { retryable: true, cause: e, partial: accText, detail: `${abortKind}-timeout` });
        // 桥队列超限（headers 前灌入）：stream-broken 明说，
        // 不误报 offline 未发出（请求其实已发出，不自动重发）。
        if (e?.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式响应过大，已中断拒绝',
            { cause: e, partial: accText, detail: 'oversize-body' });
        }
        throw makeError(CONNECT_ERR.OFFLINE, '连接主机失败，派单未发出（已降级独立助理模式）',
          { retryable: true, cause: e, partial: accText, detail: networkDetail(e) });
      }
      const ttfb = now() - started;
      if (staleAfterClear()) throw clearedError();
      if (!res.ok) {
        let hostMsg = '';
        try {
          // 错误体逐块帽（R10-1）：只拉 JSON_CAP 内+cancel，超帽
          // 不提取 hostMsg（旧读后判帽口径）；idle/取消 race 罩。
          const declared = Number(res.headers?.get?.('content-length'));
          if (Number.isFinite(declared) && declared > JSON_CAP) {
            cancelResponseBody(res);
          } else {
            const { text: t, truncated, source } = await readBodyCapped(
              res, JSON_CAP, { race: raceAbort });
            if (!truncated && t) {
              try { const j = JSON.parse(t); hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200); }
              catch { hostMsg = t.slice(0, 200); }
            } else if (source === 'none' && typeof res.json === 'function') {
              const j = await raceAbort(res.json());
              hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200);
            }
          }
        } catch (e) {
          // 错误体阶段取消/超时明说，不吞成状态分类（与 http 同口径）
          if (abortKind === 'caller') {
            throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { cause: e, partial: accText, detail: 'aborted' });
          }
          if (abortKind) {
            throw makeError(CONNECT_ERR.TIMEOUT,
              `派单${abortKind === 'idle' ? '长时间无响应' : '总超时'}`,
              { retryable: true, cause: e, partial: accText, detail: `${abortKind}-timeout` });
          }
          /* 错误体读不到不掩盖状态码分类 */
        }
        const err = classifyHttp(res.status, res.headers, 'dispatch');
        if (hostMsg) err.message = scrub(`${err.message}（主机：${hostMsg}）`);
        err.partial = accText;
        throw err;
      }
      const hostCid = res.headers?.get?.('x-conversation-id');
      if (hostCid) conversation_id = String(hostCid).slice(0, 200);
      armIdle();
      // SSE 增量解析：容忍 \r\n、多行 data:、注释/keepalive、event: 类型行。
      // 行切分走 providers 单源 SseLineBuffer（R12-1）：旧 buffer+=chunk
      // +逐行 slice 在小 chunk 长行下二次方（250KiB 行 256B chunk
      // 289ms），现 parts+只扫新文本线性化，与 llm 同口径。
      let dataLines = [];
      let dataChars = 0; // 当前事件 data: 累积总长（R10-1 总帽）
      let eventType = '';
      const flushEvent = () => {
        if (dataLines.length) handleData(dataLines.join('\n'), eventType);
        dataLines = [];
        dataChars = 0;
        eventType = '';
      };
      const feedLine = (line) => {
        if (line.length > SSE_LINE_CAP) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式单行过大，已中断',
            { partial: accText, detail: 'oversize-line' });
        }
        if (line === '') { flushEvent(); return; }
        if (line.startsWith(':')) return; // keepalive 注释
        if (line.startsWith('data:')) {
          const payload = line.slice(5).replace(/^ /, '');
          dataChars += payload.length + 1; // +1 为 join 换行
          if (dataChars > SSE_EVENT_CAP) {
            throw makeError(CONNECT_ERR.STREAM_BROKEN,
              '主机流式单个事件过大，已中断拒绝（事件累积超过上限）',
              { partial: accText, detail: 'oversize-event' });
          }
          dataLines.push(payload);
        } else if (line.startsWith('event:')) eventType = line.slice(6).trim();
      };
      const lineBuffer = new SseLineBuffer(SSE_LINE_CAP, () => makeError(
        CONNECT_ERR.STREAM_BROKEN, '主机流式单行过大，已中断',
        { partial: accText, detail: 'oversize-line' }));
      const feed = (chunk) => lineBuffer.push(chunk, feedLine);
      try {
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          try {
            for (;;) {
              const { done, value } = await raceAbort(reader.read());
              if (staleAfterClear()) {
                try { await reader.cancel(); } catch { /* 丢弃路径尽力取消 */ }
                throw clearedError();
              }
              if (done) break;
              armIdle();
              feed(decoder.decode(value, { stream: true }));
            }
          } catch (e) {
            // 超帽/超时/中断一律断流不悬连接（cancel 只发不等）
            try { reader.cancel()?.catch?.(() => {}); } catch { /* 已断开 */ }
            throw e;
          } finally {
            try { reader.releaseLock?.(); } catch { /* 已释放 */ }
          }
          feed(decoder.decode());
        } else {
          // 无流式 body 兜底（R10-1）：逐块帽 8MiB+race，旧口径
          // res.text() 整包无界且挂死不 settle；超帽明说拒绝。
          const declared = Number(res.headers?.get?.('content-length'));
          if (Number.isFinite(declared) && declared > SSE_FALLBACK_CAP) {
            cancelResponseBody(res);
            throw makeError(CONNECT_ERR.STREAM_BROKEN,
              '主机流式响应过大，已中断拒绝', { partial: accText, detail: 'oversize-body' });
          }
          const { text, truncated } = await readBodyCapped(
            res, SSE_FALLBACK_CAP, { race: raceAbort });
          if (truncated) {
            throw makeError(CONNECT_ERR.STREAM_BROKEN,
              '主机流式响应过大，已中断拒绝', { partial: accText, detail: 'oversize-body' });
          }
          feed(text);
        }
        const rest = lineBuffer.takeRest();
        if (rest.trim()) feedLine(rest.replace(/\r$/, ''));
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
        // 桥队列超限先于事件/行帽断流：oversize 明说带 partial，
        // 与 fetch 路超帽同口径，不误报网络中断。
        if (e?.detail === NATIVE_HTTP_QUEUE_OVERSIZE_DETAIL) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式响应过大，已中断拒绝',
            { cause: e, partial: accText, detail: 'oversize-body' });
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
        ...(cleanFriendId ? { friend_id: cleanFriendId } : {}),
        cards_dropped: cardsDropped,
        cards_id_truncated: cardsIdTruncated,
        events: eventCount, truncated, listener_errors: listenerErrorCount,
      };
    } catch (e) {
      // 失败明说账（R12-2⑤）：partial 之外同带 dropped/截断计数，
      // 流中断时丢卡不可见的问题补上；清痕作废不泄清前计数。
      if (e && typeof e === 'object' && e.detail !== 'cleared-during-dispatch') {
        e.cards_dropped = cardsDropped;
        e.cards_id_truncated = cardsIdTruncated;
        e.truncated = truncated;
      }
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
