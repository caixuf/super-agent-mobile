// pi-agent-core 吸收层（2026-12-22 用户拍板直接吸收）：
// pi 只管工具循环——steering/follow-up 队列、中止、事件流、并行工具
// 执行、工具参数 schema 校验。记忆/人设/权限闸/胶囊/断连队列/形象
// 联动/BYOK 双协议与原生桥全部自研保留：自定义 streamFn 接现有
// llm.chatWithTools（HttpStream 原生桥绕 CORS），不走 pi-ai 供应商
// 实现、不在浏览器 fetch 直连供应商。pi-ai/pi-coding-agent 不作直接
// 依赖引入；pi-agent-core 1.11.0 的运行时传递依赖里 pi-ai 只剩
// transcript/validation 小件进 bundle，pi-schema 完整校验器实测占
// bundle 66%（55,617B/83,901B），构建时 esbuild alias 到自研轻
// 校验 pi-schema-lite.js（子集外关键字 fail-closed，执行前
// tool-layer 还会再验一遍），实测见 docs/tool-layer.md §9。
// 本文件是唯一 import pi 的模块，构建时整文件被 esbuild 打成单文件
// bundle（scripts/build.mjs），其余模块保持零依赖指纹图。
import { Agent } from '@earendil-works/pi-agent-core';
// pi-schema-lite.js 只作构建 alias 目标内联进本 bundle，不单独
// 进指纹图（build/smoke 明说排除）；Node 直跑时 pi 用真
// pi-schema，两条校验路径由 pi-agent.test.mjs 双覆盖防分叉。

export const PI_AGENT_CORE_VERSION = '1.11.0';

const EMPTY_USAGE = {
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

// AssistantMessageEventStream 的最小实现（pi streamFn 契约：
// async iterable 事件 + result() 终局消息；失败编码进流不抛错）。
class PiEventStream {
  constructor() {
    this.queue = [];
    this.waiters = [];
    this.ended = false;
    this.finalMessage = null;
    this.resolveResult = null;
    this.resultPromise = new Promise((resolve) => { this.resolveResult = resolve; });
  }

  push(event) {
    if (this.ended) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value: event, done: false });
    else this.queue.push(event);
  }

  end(message) {
    if (this.ended) return;
    this.ended = true;
    this.finalMessage = message;
    this.resolveResult(message);
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  result() { return this.resultPromise; }

  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.queue.length) return Promise.resolve({ value: this.queue.shift(), done: false });
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
  }
  return '';
}

// 图片块三方形状对齐（发图报错根因，2026-12-22 真机）：
// chat-stream/llm canonical {type:'image', mediaType, data}，
// pi UserMessage ImageContent {type:'image', mimeType, data}。
// 入 pi 时 mediaType->mimeType，出 pi 回 llm 时反向；只转字段名、
// 不校验图片本体（合法性由 llm.imagePartOf 显式拒绝，不静默丢图）。
function imageFields(part) {
  let mimeType = part?.mimeType || part?.mediaType || '';
  let data = typeof part?.data === 'string' ? part.data : '';
  if (!data && typeof part?.dataUrl === 'string') {
    const m = /^data:(image\/[a-z+.-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(part.dataUrl);
    if (m) { mimeType = m[1]; data = m[2]; }
  }
  return { mimeType, data };
}

// canonical user content -> pi user content。纯文本收敛回字符串
// （旧口径不变）；带图保留 parts 数组进 pi transcript。
function toPiUserContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (part?.type === 'image') {
      const { mimeType, data } = imageFields(part);
      parts.push({ type: 'image', data, mimeType });
    } else if (typeof part?.text === 'string' && part.text) {
      parts.push({ type: 'text', text: part.text });
    }
  }
  if (!parts.some((p) => p.type === 'image')) return textOf(parts);
  return parts;
}

function hasUserContent(content) {
  if (typeof content === 'string') return !!content.trim();
  if (!Array.isArray(content)) return false;
  return content.some((p) => p?.type === 'image'
    || (typeof p?.text === 'string' && p.text.trim()));
}

// pi user content -> llm canonical。纯文本收敛字符串；带图保留
// canonical parts 交 llm 双协议转换（anthropic image/source、
// openai image_url），图片绝不在 streamFn 层被 textOf 吞掉。
function toLlmUserContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (part?.type === 'image') {
      const { mimeType, data } = imageFields(part);
      parts.push({ type: 'image', mediaType: mimeType, data });
    } else if (typeof part?.text === 'string' && part.text) {
      parts.push({ type: 'text', text: part.text });
    }
  }
  if (!parts.some((p) => p.type === 'image')) return textOf(parts);
  return parts;
}

// pi transcript -> 现有 llm 双协议消息形状。system 的 toolsAdded
// 声明忽略：工具规格走 chatWithTools 的 options.tools 单源
// （tool-layer 注册表生成），不在消息里重复声明。
export function piMessagesToLlm(messages, protocol) {
  const out = [];
  const list = Array.isArray(messages) ? messages : [];
  for (let i = 0; i < list.length; i += 1) {
    const m = list[i];
    if (!m) continue;
    if (m.role === 'system') {
      const text = textOf(m.content);
      if (text) out.push({ role: 'system', content: text });
    } else if (m.role === 'user') {
      out.push({ role: 'user', content: toLlmUserContent(m.content) });
    } else if (m.role === 'assistant') {
      const blocks = Array.isArray(m.content) ? m.content : [];
      const text = blocks.filter((b) => b?.type === 'text').map((b) => b.text || '').join('');
      const calls = blocks.filter((b) => b?.type === 'toolCall');
      if (!text && !calls.length) continue; // 错误/中止空消息不回喂模型
      if (protocol === 'anthropic') {
        out.push({
          role: 'assistant',
          content: [
            ...(text ? [{ type: 'text', text }] : []),
            ...calls.map((c) => ({
              type: 'tool_use', id: c.id, name: c.name, input: c.arguments || {},
            })),
          ],
        });
      } else {
        out.push({
          role: 'assistant', content: text,
          ...(calls.length ? {
            tool_calls: calls.map((c) => ({
              id: c.id, type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) },
            })),
          } : {}),
        });
      }
    } else if (m.role === 'toolResult') {
      const text = textOf(m.content);
      if (protocol === 'anthropic') {
        // 连续 toolResult 合并成一条 user 消息多块（与旧手写循环同口径）
        const blocks = [{ type: 'tool_result', tool_use_id: m.toolCallId, content: text }];
        while (list[i + 1]?.role === 'toolResult') {
          i += 1;
          blocks.push({
            type: 'tool_result', tool_use_id: list[i].toolCallId,
            content: textOf(list[i].content),
          });
        }
        out.push({ role: 'user', content: blocks });
      } else {
        out.push({ role: 'tool', tool_call_id: m.toolCallId, content: text });
      }
    }
    // 其它自定义 role 不进 LLM（convertToLlm 同口径过滤）
  }
  return out;
}

function deriveProtocolTools(tools, protocol) {
  if (protocol === 'anthropic') {
    return tools.map((t) => ({
      name: t.name, description: t.description, input_schema: t.parameters,
    }));
  }
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

// 供应商不支持原生 tools 的会话级缓存（2026-12-22 三席评审）：
// 按供应商配置键（protocol|provider|base|model，绝不含 key）记，
// 同一配置后续每条消息直接走 JSON 意图，不再每轮先吃一个 400。
// 只存内存、进程重启清零（供应商修好 tools 后重启即恢复原生）；
// 未传 providerKey 的调用方只用实例内标志，不跨实例串账。
const nativeUnsupportedCache = new Map();
export function clearNativeUnsupportedCache() {
  nativeUnsupportedCache.clear();
}
function markNativeUnsupported(providerKey) {
  if (!providerKey) return;
  nativeUnsupportedCache.set(providerKey, true);
  while (nativeUnsupportedCache.size > 16) {
    nativeUnsupportedCache.delete(nativeUnsupportedCache.keys().next().value);
  }
}

// 自定义 streamFn：pi 循环 <-> 现有 llm 传输。
// deps: { chatWithTools, chatStream?, protocol, protocolTools?,
//         tools, parseJsonIntent?, modelName?, onError?,
//         providerKey?, isAborted? }
// - 原生 function calling 优先；供应商不支持 tools（400 提及 tool
//   且零 delta）降级 chatStream + JSON 意图兜底（旧循环同口径），
//   并按 providerKey 缓存，后续消息不再试原生吃 400。
// - JSON 意图只认「上一条是 user」的轮次（首轮/steering/follow-up），
//   工具结果转述轮不认，防模型复述 JSON 误派。意图形态的文本先
//   缓冲不发 text_delta，确认意图转 toolCall 不上屏，非意图整段放行。
// - 失败不抛：编码 error 事件 + stopReason，原始错误经 onError
//   交回调用方（code/partial 不丢，UI 人话分类不变）。
// - 中止自持：isAborted()/signal 任一为真时入口直接编码 aborted，
//   不再发起模型请求——工具阶段 abort 后下一轮不许照常生成，
//   不能只指望传输层检查已 aborted 的 signal（三席 P1）。
export function createPiStreamFn(deps = {}) {
  const {
    chatWithTools, chatStream = null, protocol = 'openai',
    tools = [], parseJsonIntent = null, modelName = 'byok', onError = null,
    providerKey = '', isAborted = null,
  } = deps;
  if (typeof chatWithTools !== 'function') {
    throw new TypeError('createPiStreamFn 需要 chatWithTools');
  }
  const protocolTools = deps.protocolTools || deriveProtocolTools(tools, protocol);
  let nativeUnsupported = !!(providerKey && nativeUnsupportedCache.get(providerKey));
  let callSeq = 0;

  return function piStreamFn(model, context, options = {}) {
    const stream = new PiEventStream();
    const api = protocol === 'anthropic' ? 'anthropic-messages' : 'openai-completions';
    const partial = {
      role: 'assistant', content: [], api, provider: 'byok',
      model: model?.id || modelName, usage: EMPTY_USAGE,
      stopReason: 'pending', timestamp: Date.now(),
    };
    const messages = Array.isArray(context?.messages) ? context.messages : [];
    const intentEligible = typeof parseJsonIntent === 'function'
      && messages[messages.length - 1]?.role === 'user';
    let fullText = '';
    let held = '';
    let gateOpen = !intentEligible;
    let textStarted = false;
    let textIndex = -1;

    const releaseText = (text) => {
      if (!text) return;
      if (!textStarted) {
        textStarted = true;
        textIndex = partial.content.length;
        partial.content.push({ type: 'text', text: '' });
        stream.push({ type: 'text_start', contentIndex: textIndex, partial });
      }
      partial.content[textIndex].text += text;
      stream.push({ type: 'text_delta', contentIndex: textIndex, delta: text, partial });
    };
    const onDelta = (delta) => {
      const d = String(delta || '');
      if (!d) return;
      fullText += d;
      if (gateOpen) { releaseText(d); return; }
      held += d;
      const t = held.trimStart();
      if (t.length < 3) return;
      // 只缓冲疑似意图前缀（{ 或 ```json/{）；普通代码块立即放行不冻屏
      if (t.startsWith('{')) return;
      if (t.startsWith('```')) {
        const rest = t.slice(3);
        if ('json'.startsWith(rest.trim()) || /^json\s*\{/.test(rest)
          || rest.trimStart().startsWith('{')) return;
      }
      gateOpen = true;
      releaseText(held);
      held = '';
    };

    const abortedNow = () => !!(options.signal?.aborted
      || (typeof isAborted === 'function' && isAborted()));
    const run = async () => {
      stream.push({ type: 'start', partial });
      const llmMessages = piMessagesToLlm(messages, protocol);
      let res;
      try {
        if (abortedNow()) {
          const e = new Error('已取消本次模型请求');
          e.code = 'llm/aborted';
          throw e;
        }
        if (nativeUnsupported && typeof chatStream === 'function') {
          res = { text: await chatStream(llmMessages, onDelta, { signal: options.signal }), toolCalls: [] };
        } else {
          try {
            res = await chatWithTools(llmMessages, onDelta, {
              signal: options.signal, tools: protocolTools,
            });
          } catch (e) {
            // 400 分类收窄：须明确说 tools 不支持/未知参数，普通 400
            // （参数错/模型不存在/上下文超限，文案偶含 tool）不误降级缓存。
            const errText = String(e?.message || '');
            const toolUnsupported = !fullText && typeof chatStream === 'function'
              && (e?.code === 'llm/bad-response' || e?.status === 400)
              && /(tools?|function[_ ]?call\w*).{0,40}(not supported|unsupported|unknown|unrecognized|invalid|not allowed|不存在|不支持|未知)/i.test(errText)
              || (!fullText && typeof chatStream === 'function'
                && (e?.code === 'llm/bad-response' || e?.status === 400)
                && /(not supported|unsupported|unknown|unrecognized).{0,40}(tools?|function[_ ]?call)/i.test(errText));
            if (!toolUnsupported) throw e;
            nativeUnsupported = true;
            markNativeUnsupported(providerKey);
            res = { text: await chatStream(llmMessages, onDelta, { signal: options.signal }), toolCalls: [] };
          }
        }
      } catch (e) {
        // 缓冲中的疑似意图文本在失败时放行上屏（partial 不丢）
        if (held) { releaseText(held); held = ''; }
        if (textStarted) {
          stream.push({
            type: 'text_end', contentIndex: textIndex,
            content: partial.content[textIndex].text, partial,
          });
        }
        const aborted = abortedNow()
          || e?.code === 'llm/aborted' || e?.name === 'AbortError';
        const finalMessage = {
          ...partial, content: [...partial.content],
          stopReason: aborted ? 'aborted' : 'error',
          errorMessage: String(e?.message || e || '模型请求失败'),
        };
        if (typeof onError === 'function') {
          try { onError(e); } catch { /* 调用方记录失败不阻断流终局 */ }
        }
        stream.push({
          type: 'error', reason: aborted ? 'aborted' : 'error', error: finalMessage,
        });
        stream.end(finalMessage);
        return;
      }

      if (abortedNow()) {
        // 传输层无视 signal 照常返回时也不许把 toolCall 交给 pi
        // 执行：中止后派单/工具一律不发生，已生成文本保留为 partial。
        if (held) { releaseText(held); held = ''; }
        if (textStarted) {
          stream.push({
            type: 'text_end', contentIndex: textIndex,
            content: partial.content[textIndex].text, partial,
          });
        }
        const e = new Error('已取消本次模型请求');
        e.code = 'llm/aborted';
        const finalMessage = {
          ...partial, content: [...partial.content],
          stopReason: 'aborted', errorMessage: e.message,
        };
        if (typeof onError === 'function') {
          try { onError(e); } catch { /* 同上 */ }
        }
        stream.push({ type: 'error', reason: 'aborted', error: finalMessage });
        stream.end(finalMessage);
        return;
      }
      let calls = Array.isArray(res?.toolCalls) ? res.toolCalls : [];
      const resText = typeof res?.text === 'string' ? res.text : fullText;
      if (!calls.length && intentEligible) {
        const intent = parseJsonIntent(resText);
        if (intent) {
          calls = [{ id: intent.id || '', name: intent.name, args: intent.args || {} }];
          held = ''; // 意图 JSON 不上屏、不进 transcript 文本
        }
      }
      if (held) { releaseText(held); held = ''; }
      if (textStarted) {
        stream.push({
          type: 'text_end', contentIndex: textIndex,
          content: partial.content[textIndex].text, partial,
        });
      }
      for (const call of calls) {
        callSeq += 1;
        const toolCall = {
          type: 'toolCall',
          id: String(call.id || `pi_call_${callSeq}`),
          name: String(call.name || ''),
          arguments: call.args && typeof call.args === 'object' ? call.args : {},
        };
        const contentIndex = partial.content.length;
        partial.content.push(toolCall);
        stream.push({ type: 'toolcall_start', contentIndex, partial });
        stream.push({ type: 'toolcall_end', contentIndex, toolCall, partial });
      }
      const finalMessage = {
        ...partial, content: [...partial.content],
        stopReason: calls.length ? 'toolUse' : 'stop',
      };
      stream.push({
        type: 'done', reason: calls.length ? 'toolUse' : 'stop', message: finalMessage,
      });
      stream.end(finalMessage);
    };
    // run 内部全捕获编码进流；兜底防适配层自身 bug 变成 unhandled
    run().catch((e) => {
      const finalMessage = {
        ...partial, content: [...partial.content], stopReason: 'error',
        errorMessage: String(e?.message || e || 'pi streamFn 适配失败'),
      };
      if (typeof onError === 'function') {
        try { onError(e); } catch { /* 同上 */ }
      }
      stream.push({ type: 'error', reason: 'error', error: finalMessage });
      stream.end(finalMessage);
    });
    return stream;
  };
}

// 工具循环装配：pi Agent + 自研工具执行器（权限闸/胶囊/队列在
// executeTool 内，tool-layer 单源）。deps:
// { chatWithTools, chatStream?, protocol, protocolTools?, tools,
//   executeTool, parseJsonIntent?, modelName?, onEvent?, providerKey?,
//   maxTurns=3, maxToolCalls=4, maxDelegateCalls=1 }
// tools: [{name,label,description,parameters,executionMode?}]
// delegate 类非幂等工具由注册表标 sequential（整批串行），
// 只读工具 parallel 并发（pi 默认）。
// 中止（三席 P1）：适配层自持 aborted 标志穿透工具阶段——pi 的
// signal 只在模型流/工具准备期被查，工具执行中 abort 后 pi 仍会
// 跑完工具并进入下一轮。自持标志在 finishTurn 截断下一轮、
// beforeToolCall 拦截同批后续工具、streamFn 入口拒绝新模型请求；
// 已执行工具（尤其已派单）留账在 aborted 错误上
// （executedTools/delegateDispatched），UI 明说不装没派。
export function createPiToolLoop(deps = {}) {
  const {
    executeTool, tools = [], protocol = 'openai', modelName = 'byok',
    onEvent = null, maxTurns = 3, maxToolCalls = 4, maxDelegateCalls = 1,
  } = deps;
  if (typeof executeTool !== 'function') {
    throw new TypeError('createPiToolLoop 需要 executeTool');
  }
  let agent = null;
  let running = false;
  let lastError = null;
  let turns = 0;
  let totalCalls = 0;
  let delegateCalls = 0;
  let phoneCalls = 0;
  let aborted = false;
  let executedTools = [];

  const requestAbort = () => {
    aborted = true;
    try { agent?.abort(); } catch { /* 已中止 */ }
    // 已排队的插话/排队随中止一并作废，不在停止后偷偷续跑
    try { agent?.clearAllQueues?.(); } catch { /* 同上 */ }
  };
  const abortedError = () => {
    const e = new Error('已取消本次模型请求');
    e.code = 'llm/aborted';
    e.executedTools = [...executedTools];
    e.delegateDispatched = executedTools.includes('delegate_task');
    return e;
  };

  const agentTools = tools.map((t) => ({
    name: t.name,
    label: t.label || t.name,
    description: t.description || '',
    parameters: t.parameters || { type: 'object', properties: {} },
    ...(t.executionMode ? { executionMode: t.executionMode } : {}),
    execute: async (toolCallId, params) => {
      const r = await executeTool({ id: toolCallId, name: t.name, args: params || {} });
      // 只记真执行成功/已受理的工具：派单被权限闸拒绝不算已派，
      // 排队/受理（ok:true）算已派——停止文案据此明说。
      if (r?.ok) executedTools.push(t.name);
      const text = String(r?.forModel || r?.error || (r?.ok ? '已完成' : '失败'));
      return {
        content: [{ type: 'text', text }],
        details: { ok: !!r?.ok },
        isError: !r?.ok,
      };
    },
  }));

  function buildAgent(systemPrompt, history) {
    const streamFn = createPiStreamFn({
      ...deps, protocol, tools, modelName,
      isAborted: () => aborted,
      onError: (e) => { lastError = e; },
    });
    return new Agent({
      initialState: {
        systemPrompt: systemPrompt || '',
        model: {
          id: modelName, name: modelName,
          api: protocol === 'anthropic' ? 'anthropic-messages' : 'openai-completions',
          provider: 'byok', baseUrl: '', reasoning: false, input: ['text', 'image'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 0, maxTokens: 0,
        },
        tools: agentTools,
        messages: history,
      },
      streamFn,
      toolExecution: 'parallel',
      steeringMode: 'one-at-a-time',
      followUpMode: 'one-at-a-time',
      // 不向供应商发 pi 归因（streamFn 本就不走 pi-ai 传输，双保险）
      identity: { attribution: null, client: 'super-agent-mobile' },
      beforeToolCall: async ({ toolCall }, signal) => {
        if (aborted || signal?.aborted) {
          return { block: true, terminate: true, reason: '用户已停止生成。' };
        }
        totalCalls += 1;
        if (String(toolCall.name).startsWith('phone_')) phoneCalls += 1;
        const effMaxCalls = phoneCalls ? Math.max(maxToolCalls, 20) : maxToolCalls;
        if (totalCalls > effMaxCalls
          || (toolCall.name === 'delegate_task' && delegateCalls >= maxDelegateCalls)) {
          return {
            block: true,
            reason: '这轮工具调用太多了，我先停一下，告诉用户一次办一件。',
          };
        }
        if (toolCall.name === 'delegate_task') delegateCalls += 1;
        return undefined;
      },
      finishTurn: async (_turn, signal) => {
        // 工具执行中 abort：工具本身跑完（已派单事实留账），但
        // 下一轮模型生成必须截断，不许转述/续跑（steering 队列
        // 已随 requestAbort 清空，中止优先于插话）。
        if (aborted || signal?.aborted) return { action: 'end' };
        turns += 1;
        // 有 steering/follow-up 排队时不截断：用户插话优先于防打转上限，
        // 计数在插话注入时重置（见 run 的事件处理）。
        if (turns >= (phoneCalls ? Math.max(maxTurns, 12) : maxTurns) && !agent?.hasQueuedMessages()) {
          return { action: 'end' };
        }
        return undefined;
      },
    });
  }

  // run({systemPrompt, messages, onDelta, signal}) -> {text, toolCalls}
  // messages 为 [{role:'user'|'assistant', content}]，content 可为
  // 字符串或 canonical parts（带图 user 消息是 parts 数组，见
  // toPiUserContent——只认字符串会把带图提问整条过滤掉，末条变
  // assistant/空而误报「需要以 user 结尾」，2026-12-22 真机发图
  // 报错根因）。末条须为 user（当前提问）；pi continue() 从该轮跑起。
  async function run({ systemPrompt = '', messages = [], onDelta = null, signal = null } = {}) {
    if (running) throw new Error('pi 工具循环已在运行，插话走 steer/followUp');
    const history = (Array.isArray(messages) ? messages : [])
      .filter((m) => (m?.role === 'user' && hasUserContent(m.content))
        || (m?.role === 'assistant' && textOf(m.content).trim()))
      .map((m) => (m.role === 'user'
        ? { role: 'user', content: toPiUserContent(m.content), timestamp: Date.now() }
        : {
          role: 'assistant',
          content: [{ type: 'text', text: textOf(m.content) }],
          api: protocol === 'anthropic' ? 'anthropic-messages' : 'openai-completions',
          provider: 'byok', model: modelName, usage: EMPTY_USAGE,
          stopReason: 'stop', timestamp: Date.now(),
        }));
    if (!history.length || history[history.length - 1].role !== 'user') {
      throw new TypeError('pi 工具循环需要以 user 消息结尾的 messages');
    }
    turns = 0; totalCalls = 0; delegateCalls = 0; phoneCalls = 0; lastError = null;
    aborted = false; executedTools = [];
    agent = buildAgent(systemPrompt, history);
    running = true;
    let acc = '';
    let toolCallCount = 0;
    let needSeparator = false;
    const emitDelta = (d) => {
      if (!d) return;
      if (needSeparator && acc && !acc.endsWith('\n')) {
        acc += '\n';
        if (onDelta) onDelta('\n');
      }
      needSeparator = false;
      acc += d;
      if (onDelta) onDelta(d);
    };
    const unsubscribe = agent.subscribe((event) => {
      if (typeof onEvent === 'function') {
        try { onEvent(event); } catch { /* 观察者异常不打断循环 */ }
      }
      if (event.type === 'message_start' && event.message?.role === 'user') {
        // steering/follow-up 注入：新一轮用户意志，防打转计数重置
        turns = 0; totalCalls = 0; delegateCalls = 0; phoneCalls = 0;
      } else if (event.type === 'message_update'
        && event.assistantMessageEvent?.type === 'text_delta') {
        emitDelta(event.assistantMessageEvent.delta);
      } else if (event.type === 'message_end' && event.message?.role === 'assistant') {
        const blocks = Array.isArray(event.message.content) ? event.message.content : [];
        // 下一轮（工具转述/steering/follow-up）文本与本轮补换行防粘连
        if (blocks.some((b) => b?.type === 'toolCall'
          || (b?.type === 'text' && b.text))) needSeparator = true;
      } else if (event.type === 'tool_execution_start') {
        toolCallCount += 1;
      }
    });
    const onExternalAbort = () => requestAbort();
    if (signal) {
      if (signal.aborted) onExternalAbort();
      else signal.addEventListener?.('abort', onExternalAbort, { once: true });
    }
    try {
      await agent.continue();
    } finally {
      unsubscribe();
      if (signal) signal.removeEventListener?.('abort', onExternalAbort);
      running = false;
    }
    if (aborted) {
      // finishTurn 截断时 pi 不产 error 消息、lastError 可能为空；
      // 中止必须以 llm/aborted 拒绝并带已执行工具账给 UI 明说。
      const e = abortedError();
      if (lastError?.code === 'llm/aborted' && lastError.partial) {
        e.partial = lastError.partial;
      }
      throw e;
    }
    if (lastError) throw lastError;
    const stateError = agent.state.errorMessage;
    if (stateError) throw new Error(stateError);
    return {
      text: acc || (toolCallCount ? '后台的事我已经处理了，详情看上面的胶囊。' : ''),
      toolCalls: toolCallCount,
      executedTools: [...executedTools],
      delegateDispatched: executedTools.includes('delegate_task'),
    };
  }

  const queueMessage = (kind, text) => {
    const value = String(text || '').trim();
    if (!running || !agent || !value || aborted) return false;
    const message = { role: 'user', content: value, timestamp: Date.now() };
    if (kind === 'steer') agent.steer(message);
    else agent.followUp(message);
    return true;
  };

  return {
    run,
    steer: (text) => queueMessage('steer', text),
    followUp: (text) => queueMessage('followUp', text),
    abort() { if (running) requestAbort(); },
    get running() { return running; },
    get aborted() { return aborted; },
    get agent() { return agent; },
  };
}
