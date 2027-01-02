// 通用 MCP 客户端验收：SSE/JSON 双形态、握手、tools/list/call、
// 动态注册进 tool-layer、私密闸、SSRF 拦内网 MCP 地址。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createMcpClient, parseMcpResponse, mcpResultText } =
  await import('../src/modules/mcp-client.js');
const { discoverMcpTools, callMcpTool, sanitizeMcpServers, assertPublicHttpsUrl } =
  await import('../src/modules/web-tools.js');
const {
  registerExternalTools, clearExternalTools, availableTools,
  validateToolCall, createToolLayer, toOpenAITools,
} = await import('../src/modules/tool-layer.js');

function res(body, status = 200, headers = {}) {
  const bytes = new TextEncoder().encode(body);
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    body: { getReader: () => {
      let sent = false;
      return {
        read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })),
        cancel: async () => {},
      };
    } },
    text: async () => body,
  };
}

function fakeServer() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.method);
    if (body.method === 'initialize') {
      return res(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } }),
        200, { 'mcp-session-id': 'sess-1' });
    }
    if (body.method === 'notifications/initialized') return res('', 202);
    if (body.method === 'tools/list') {
      return res('event: message\ndata: ' + JSON.stringify({
        jsonrpc: '2.0', id: body.id,
        result: { tools: [{
          name: 'echo', title: '回声', description: '原样返回',
          inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        }] },
      }) + '\n\n', 200, { 'content-type': 'text/event-stream' });
    }
    if (body.method === 'tools/call') {
      assert.equal(init.headers['Mcp-Session-Id'], 'sess-1');
      return res(JSON.stringify({
        jsonrpc: '2.0', id: body.id,
        result: { content: [{ type: 'text', text: `echo:${body.params.arguments.text}` }] },
      }));
    }
    throw new Error(`unexpected ${body.method}`);
  };
  return { fetchImpl, calls };
}

test('MCP 客户端：握手+list+call，SSE/JSON 双形态', async () => {
  const { fetchImpl, calls } = fakeServer();
  const client = createMcpClient({
    url: 'https://mcp.example.com/mcp', fetchImpl, validateUrl: assertPublicHttpsUrl,
  });
  const tools = await client.listTools();
  assert.equal(tools[0].name, 'echo');
  const { text } = await client.callTool('echo', { text: '你好' });
  assert.equal(text, 'echo:你好');
  assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
});

test('parseMcpResponse/mcpResultText 形态', () => {
  assert.equal(parseMcpResponse('{"jsonrpc":"2.0","id":1,"result":{"a":1}}').result.a, 1);
  assert.throws(() => parseMcpResponse(''), (e) => e.kind === 'empty');
  assert.equal(mcpResultText({ content: [{ type: 'text', text: 'x' }] }), 'x');
});

test('通用 MCP 注册进 tool-layer：规格下发/校验/私密闸/执行', async () => {
  const { fetchImpl } = fakeServer();
  const server = { id: 'demo', name: '演示', url: 'https://mcp.example.com/mcp', apiKey: '' };
  const tools = await discoverMcpTools(server, { cfg: { enabled: true }, fetchImpl });
  clearExternalTools();
  const n = registerExternalTools(tools.map((t) => ({
    name: `mcp__demo__${t.name}`, label: `演示·${t.title}`,
    description: t.description, inputSchema: t.inputSchema,
    serverId: 'demo', remoteName: t.name,
  })));
  assert.equal(n, 1);
  assert.ok(availableTools().some((t) => t.name === 'mcp__demo__echo'));
  assert.ok(toOpenAITools().some((t) => t.function.name === 'mcp__demo__echo'
    && t.function.parameters.required.includes('text')));
  assert.equal(validateToolCall('mcp__demo__echo', { text: 'hi' }).ok, true);
  assert.equal(validateToolCall('mcp__demo__echo', {}).ok, false);
  const layer = createToolLayer({
    connect: { configured: false, state: 'offline' },
    isPrivatePaused: () => false,
    mcpTools: {
      execute: async (tool, args) => {
        const r = await callMcpTool(server, tool.remoteName, args,
          { cfg: { enabled: true }, fetchImpl });
        return { ok: true, forModel: r.text, human: '用了 MCP' };
      },
    },
  });
  const r = await layer.execute({ name: 'mcp__demo__echo', args: { text: '好' } });
  assert.equal(r.ok, true);
  assert.match(r.forModel, /echo:好/);
  const paused = createToolLayer({
    connect: { configured: false, state: 'offline' },
    isPrivatePaused: () => true,
    mcpTools: { execute: async () => ({ ok: true }) },
  });
  const r2 = await paused.execute({ name: 'mcp__demo__echo', args: { text: '好' } });
  assert.equal(r2.ok, false);
  assert.match(r2.forModel, /私密模式/);
  clearExternalTools();
  assert.ok(!availableTools().some((t) => t.name === 'mcp__demo__echo'));
});

test('MCP 地址 SSRF 拦内网，配置清洗丢坏条目', async () => {
  assert.throws(
    () => createMcpClient({ url: 'https://192.168.1.1/mcp', validateUrl: assertPublicHttpsUrl }),
    (e) => e.kind === 'ssrf');
  const clean = sanitizeMcpServers([
    { id: 'a', name: '好', url: 'https://mcp.example.com/mcp' },
    { id: 'b', name: '坏', url: 'https://127.0.0.1/mcp' },
    { name: '无址' },
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].id, 'a');
  await assert.rejects(
    discoverMcpTools(
      { id: 'x', name: 'x', url: 'https://mcp.example.com/mcp' },
      { cfg: { enabled: true, privateMode: true }, fetchImpl: async () => res('{}') }),
    (e) => e.kind === 'private');
});
