// mcp-client —— 通用 MCP streamable HTTP 客户端（2027-01-02
// PI-PLUGIN-AUDIT 结论：pi 插件包搬不了手机，但 MCP HTTP 是纯
// 协议，填 URL 直连托管 server。Exa 托管 MCP 是第一个靶子，
// 用户自填任意 MCP URL 注册工具走同一件）。
//
// 协议面：JSON-RPC 2.0 over POST，Accept 同时声明 json+SSE，
// 响应两种形态都认（application/json 直回 / text/event-stream
// 的 data: 行）。initialize 握手尽力做（有状态 server 需要），
// 失败不硬拦——Exa 等无状态 server 不握手也能调；握手成功后
// 带 Mcp-Session-Id 与 MCP-Protocol-Version 继续。
// 出站走 native-http 原生桥（绕 CORS），与 web-tools 同口径。
// SSRF：validateUrl 由调用方注入（web-tools 的 assertPublicHttpsUrl），
// 缺省只认 https。key 只进请求头，不进 URL/日志/错误。

import { resolveOutboundFetch } from './native-http.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30000;

export class McpError extends Error {
  constructor(kind, message, { status, code } = {}) {
    super(message);
    this.name = 'McpError';
    this.kind = kind; // ssrf|bad-input|network|http|rpc|timeout|empty|too-large
    if (status !== undefined) this.status = status;
    if (code !== undefined) this.code = code;
  }
}

// SSE / JSON 双形态解析：取最后一条带 result/error 的 JSON-RPC 消息。
export function parseMcpResponse(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new McpError('empty', 'MCP server 没回内容');
  const candidates = [];
  if (raw.startsWith('{')) candidates.push(raw);
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^data:\s*(.*)$/);
    if (m && m[1].trim() && m[1].trim() !== '[DONE]') candidates.push(m[1].trim());
  }
  let last = null;
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c);
      if (obj && (obj.result !== undefined || obj.error !== undefined)) last = obj;
    } catch { /* 非 JSON 行跳过 */ }
  }
  if (!last) throw new McpError('empty', 'MCP server 回的内容看不懂');
  return last;
}

// tools/call 结果 → 纯文本（content[].text 拼接；structuredContent 兜底）。
export function mcpResultText(result) {
  const parts = [];
  for (const c of result?.content || []) {
    if (c?.type === 'text' && typeof c.text === 'string') parts.push(c.text);
  }
  if (parts.length) return parts.join('\n');
  if (result?.structuredContent !== undefined) {
    try { return JSON.stringify(result.structuredContent); } catch { /* 落空 */ }
  }
  return '';
}

export function createMcpClient({
  url, headers = {}, fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS, validateUrl,
} = {}) {
  const target = String(url || '').trim();
  if (!target) throw new McpError('bad-input', 'MCP 地址是空的');
  if (typeof validateUrl === 'function') validateUrl(target);
  else if (!/^https:\/\//.test(target)) {
    throw new McpError('ssrf', 'MCP 地址只认 https 公开地址');
  }
  const outbound = typeof fetchImpl === 'function'
    ? { fetchImpl, transport: 'injected' } : resolveOutboundFetch();
  let sessionId = '';
  let nextId = 1;
  let initialized = false;

  async function rpc(method, params, { notification = false } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await outbound.fetchImpl(target, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
          ...headers,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          ...(notification ? {} : { id: nextId++ }),
          method,
          ...(params !== undefined ? { params } : {}),
        }),
        signal: ctrl.signal,
        redirect: 'manual', cache: 'no-store',
        credentials: 'omit', referrerPolicy: 'no-referrer',
      });
      const sid = res.headers?.get?.('mcp-session-id');
      if (sid) sessionId = sid;
      if (notification) return null;
      if (res.status >= 300 && res.status < 400) {
        throw new McpError('http', `MCP server 跳转了（HTTP ${res.status}），地址可能不对`, { status: res.status });
      }
      const text = await readCapped(res);
      if (!res.ok && !text.trim()) {
        throw new McpError('http', `MCP server 返回 HTTP ${res.status}`, { status: res.status });
      }
      const msg = parseMcpResponse(text);
      if (msg.error) {
        const detail = String(msg.error.message || '未知错误').slice(0, 300);
        throw new McpError('rpc', detail, { code: msg.error.code, status: res.status });
      }
      return msg.result;
    } catch (e) {
      if (e instanceof McpError) throw e;
      if (e?.name === 'AbortError') {
        throw new McpError('timeout', `${Math.round(timeoutMs / 1000)} 秒没等到 MCP server 回应`);
      }
      throw new McpError('network', `连 MCP server 失败：${String(e?.message || e).slice(0, 120)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensureInit() {
    if (initialized) return;
    initialized = true; // 只试一次，失败也继续（无状态 server 不需要）
    try {
      await rpc('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'xiaotao', version: '1.0' },
      });
      await rpc('notifications/initialized', {}, { notification: true }).catch(() => {});
    } catch { /* 无状态 server 握手失败照常调工具 */ }
  }

  return {
    transport: outbound.transport,
    async listTools() {
      await ensureInit();
      const result = await rpc('tools/list', {});
      const tools = Array.isArray(result?.tools) ? result.tools : [];
      return tools.filter((t) => t && typeof t.name === 'string' && t.name).map((t) => ({
        name: t.name,
        title: typeof t.title === 'string' ? t.title : '',
        description: typeof t.description === 'string' ? t.description.slice(0, 600) : '',
        inputSchema: (t.inputSchema && typeof t.inputSchema === 'object')
          ? t.inputSchema : { type: 'object', properties: {} },
      }));
    },
    async callTool(name, args = {}) {
      await ensureInit();
      const result = await rpc('tools/call', { name, arguments: args || {} });
      const text = mcpResultText(result);
      if (result?.isError) {
        throw new McpError('rpc', text.slice(0, 300) || 'MCP 工具执行失败');
      }
      return { text, result };
    },
  };
}

async function readCapped(res) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (text.length > RESPONSE_MAX_BYTES) {
      throw new McpError('too-large', 'MCP server 回的内容太大了，已拒绝读入');
    }
    return text;
  }
  const decoder = new TextDecoder();
  let out = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > RESPONSE_MAX_BYTES) {
      try { await reader.cancel(); } catch { /* 已断 */ }
      throw new McpError('too-large', 'MCP server 回的内容太大了，已拒绝读入');
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}
