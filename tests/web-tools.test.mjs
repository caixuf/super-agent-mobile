// 内置联网工具验收：web_search（必应免key解析/Tavily/Brave）+
// fetch_page（正文提取/SSRF/重定向逐跳复查）+ tool-layer 注册与
// 私密闸 + 配置默认开。mock 出站，零真 key；真源实测另见交付账。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  webSearch, fetchPage, parseBingResults, htmlToText,
  assertPublicHttpsUrl, readWebToolsConfig, writeWebToolsConfig,
  formatSearchForModel, WebToolError, assessSearchResults, queryTerms,
} = await import('../src/modules/web-tools.js');
const { TOOL_REGISTRY, validateToolCall, toolPromptSection, createToolLayer } =
  await import('../src/modules/tool-layer.js');

function htmlRes(body, status = 200, headers = {}) {
  const bytes = new TextEncoder().encode(body);
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: (n) => headers[n.toLowerCase()] ?? null },
    body: {
      getReader: () => {
        let sent = false;
        return {
          read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })),
          cancel: async () => {},
        };
      },
    },
    text: async () => body,
  };
}

const BING_HTML = `<ol id="b_results">
<li class="b_algo" data-id="1"><div class="b_algoheader"><a href="https://www.weather.com.cn/weather/101020100.shtml">上海天气预报</a></div>
<div class="b_caption"><p>上海天气预报，及时准确 &amp; 便捷查询</p></div></li>
<li class="b_algo" data-id="2"><div class="b_algoheader"><a href="https://example.com/a">第二条</a></div>
<div class="b_caption"><p>摘要二</p></div></li></ol>`;

test('必应结果解析：标题/链接/摘要/实体', () => {
  const r = parseBingResults(BING_HTML, 5);
  assert.equal(r.length, 2);
  assert.equal(r[0].title, '上海天气预报');
  assert.match(r[0].url, /weather\.com\.cn/);
  assert.match(r[0].snippet, /及时准确 & 便捷/);
});

const EXA_SSE = 'event: message\ndata: ' + JSON.stringify({
  jsonrpc: '2.0', id: 2,
  result: { content: [{ type: 'text', text:
    'Title: 上海天气预报\nURL: https://www.weather.com.cn/weather/101020100.shtml\nHighlights:\n上海今天多云，最高 12 度。\n\n'
    + 'Title: 第二条\nURL: https://example.com/a\nHighlights:\n摘要二' }] },
}) + '\n\n';

function mcpFetch(handler) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === 'initialize') {
      return htmlRes(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } }));
    }
    if (body.method === 'notifications/initialized') return htmlRes('', 202);
    return handler(url, body, init);
  };
}

test('web_search 免key走 Exa MCP，SSE 解析出结果', async () => {
  let seenUrl = ''; let seenTool = '';
  const fetchImpl = mcpFetch(async (url, body) => {
    seenUrl = url; seenTool = body.params.name;
    return htmlRes(EXA_SSE, 200, { 'content-type': 'text/event-stream' });
  });
  const r = await webSearch({ query: '上海天气', cfg: { enabled: true }, fetchImpl });
  assert.equal(r.source, 'Exa（免配置）');
  assert.equal(r.results.length, 2);
  assert.match(seenUrl, /mcp\.exa\.ai/);
  assert.equal(seenTool, 'web_search_exa');
  assert.match(r.results[0].snippet, /最高 12 度/);
  assert.match(formatSearchForModel('上海天气', r), /\[1\] 上海天气预报/);
  assert.match(formatSearchForModel('上海天气', r), /引用来源编号/);
});

test('Exa keyless 限流回落必应并明说', async () => {
  const fetchImpl = async (url, init) => {
    if (String(url).includes('mcp.exa.ai')) {
      const body = JSON.parse(init.body);
      if (body.method === 'initialize') {
        return htmlRes(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
      }
      if (body.method === 'notifications/initialized') return htmlRes('', 202);
      return htmlRes(JSON.stringify({
        jsonrpc: '2.0', id: body.id,
        error: { code: -32000, message: "You've hit Exa's free MCP rate limit." },
      }));
    }
    assert.match(String(url), /bing\.com\/search/);
    return htmlRes(BING_HTML);
  };
  const r = await webSearch({ query: '上海天气', cfg: { enabled: true }, fetchImpl });
  assert.equal(r.source, '必应');
  assert.match(r.fallbackNote, /查得太勤被限住了，换了条路查/);
  assert.ok(!/\bExa\b|必应|Tavily|Brave|供应商/.test(formatSearchForModel('上海天气', r)));
  // 质量闸：第二条与查询零重叠被剔，只留相关条
  assert.equal(r.results.length, 1);
  assert.match(r.results[0].title, /上海天气预报/);
});

test('填 Bocha key 走博查，summary 进摘要', async () => {
  let seenAuth = '';
  const fetchImpl = async (url, init) => {
    seenAuth = init.headers.Authorization;
    assert.match(String(url), /api\.bochaai\.com/);
    return htmlRes(JSON.stringify({ data: { webPages: { value: [
      { name: '博查条', url: 'https://example.com/b', summary: '中文摘要' },
    ] } } }));
  };
  const r = await webSearch({
    query: 'x', cfg: { enabled: true, bochaKey: 'bocha-secret' }, fetchImpl,
  });
  assert.equal(r.source, 'Bocha');
  assert.equal(seenAuth, 'Bearer bocha-secret');
  assert.match(r.results[0].snippet, /中文摘要/);
});

test('fetch_page 直抓读空兜底 Exa web_fetch_exa', async () => {
  const fetchImpl = async (url, init) => {
    if (String(url).includes('mcp.exa.ai')) {
      const body = JSON.parse(init.body);
      if (body.method === 'initialize') {
        return htmlRes(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
      }
      if (body.method === 'notifications/initialized') return htmlRes('', 202);
      assert.equal(body.params.name, 'web_fetch_exa');
      return htmlRes('event: message\ndata: ' + JSON.stringify({
        jsonrpc: '2.0', id: body.id,
        result: { content: [{ type: 'text', text: '# 托管标题\n\n托管正文内容。' }] },
      }) + '\n\n', 200, { 'content-type': 'text/event-stream' });
    }
    return htmlRes('<html><body><script>only()</script></body></html>');
  };
  const r = await fetchPage({
    url: 'https://example.com/js-page', cfg: { enabled: true }, fetchImpl,
  });
  assert.equal(r.source, 'Exa');
  assert.match(r.text, /托管正文/);
});

test('填 Tavily key 优先增强源，key 只进头不进 URL', async () => {
  let seenUrl = ''; let seenAuth = '';
  const fetchImpl = async (url, init) => {
    seenUrl = url; seenAuth = init.headers.Authorization;
    return htmlRes(JSON.stringify({
      results: [{ title: 'T', url: 'https://example.com/t', content: '正文摘要' }],
    }));
  };
  const r = await webSearch({
    query: 'x', cfg: { enabled: true, tavilyKey: 'tvly-secret' }, fetchImpl,
  });
  assert.equal(r.source, 'Tavily');
  assert.equal(seenAuth, 'Bearer tvly-secret');
  assert.ok(!seenUrl.includes('tvly-secret'));
});

test('私密/关闭 fail-closed 明说，不出站', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; return htmlRes(BING_HTML); };
  await assert.rejects(
    webSearch({ query: 'x', cfg: { enabled: true, privateMode: true }, fetchImpl }),
    (e) => e instanceof WebToolError && e.kind === 'private');
  await assert.rejects(
    webSearch({ query: 'x', cfg: { enabled: false }, fetchImpl }),
    (e) => e.kind === 'disabled');
  assert.equal(called, 0);
});

test('SSRF：内网/回环/元数据/http/IPv6 全拦，公网 https 放行', () => {
  for (const bad of [
    'https://127.0.0.1/admin', 'https://192.168.31.1/', 'https://10.0.0.5/',
    'https://172.16.0.1/', 'https://169.254.169.254/latest/meta-data/',
    'https://localhost:8765/', 'https://foo.local/', 'http://example.com/',
    'https://[::1]/', 'https://100.112.189.30/', 'file:///etc/passwd',
  ]) {
    assert.throws(() => assertPublicHttpsUrl(bad),
      (e) => e.kind === 'ssrf', bad);
  }
  assert.equal(assertPublicHttpsUrl('https://example.com/a?b=1').hostname, 'example.com');
});

test('fetch_page 正文提取去脚本导航、限长标截断', async () => {
  const html = '<html><head><title>标题页</title><style>x{}</style></head>'
    + '<body><nav>导航</nav><script>alert(1)</script><p>第一段</p><p>第二段 &lt;好&gt;</p></body></html>';
  const r = await fetchPage({
    url: 'https://example.com/post', cfg: { enabled: true },
    fetchImpl: async () => htmlRes(html),
  });
  assert.equal(r.title, '标题页');
  assert.match(r.text, /第一段/);
  assert.match(r.text, /第二段 <好>/);
  assert.ok(!r.text.includes('导航') && !r.text.includes('alert'));
  const long = htmlToText(`<p>${'字'.repeat(9000)}</p>`);
  assert.equal(long.truncated, true);
  assert.equal(long.text.length, 8000);
});

test('fetch_page 重定向到内网被逐跳拦下', async () => {
  const fetchImpl = async () => htmlRes('', 302, { location: 'https://192.168.1.1/admin' });
  await assert.rejects(
    fetchPage({ url: 'https://example.com/r', cfg: { enabled: true }, fetchImpl }),
    (e) => e.kind === 'ssrf');
});

test('配置默认开，写读回环', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  };
  assert.equal(readWebToolsConfig(storage).enabled, true);
  writeWebToolsConfig({ enabled: false, tavilyKey: 'k1' }, storage);
  const cfg = readWebToolsConfig(storage);
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.tavilyKey, 'k1');
});

test('tool-layer 注册 web_search/fetch_page 且校验参数', () => {
  const names = TOOL_REGISTRY.filter((t) => t.available).map((t) => t.name);
  assert.ok(names.includes('web_search') && names.includes('fetch_page'));
  assert.equal(validateToolCall('web_search', { query: '天气' }).ok, true);
  assert.equal(validateToolCall('web_search', {}).ok, false);
  assert.equal(validateToolCall('fetch_page', { url: 'https://example.com' }).ok, true);
  assert.match(toolPromptSection({}), /web_search/);
});

test('tool-layer 执行联网工具：私密闸拦、正常回 forModel 带来源', async () => {
  const connect = { configured: false, state: 'offline' };
  const webTools = {
    execute: async (name, args) => ({
      ok: true, forModel: `查了 ${args.query} [1] 来源`, human: '查完了',
    }),
  };
  const layer = createToolLayer({ connect, webTools, isPrivatePaused: () => false });
  const r = await layer.execute({ name: 'web_search', args: { query: '上海天气' } });
  assert.equal(r.ok, true);
  assert.match(r.forModel, /\[1\]/);
  const paused = createToolLayer({ connect, webTools, isPrivatePaused: () => true });
  const r2 = await paused.execute({ name: 'web_search', args: { query: 'x' } });
  assert.equal(r2.ok, false);
  assert.match(r2.forModel, /私密模式/);
});

test('SSRF 尾点绕过拦下 + 跨origin重定向剥鉴权头', async () => {
  for (const bad of ['https://localhost./', 'https://foo.local./', 'https://metadata.google.internal./']) {
    assert.throws(() => assertPublicHttpsUrl(bad), (e) => e.kind === 'ssrf', bad);
  }
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(init.headers.Authorization || '');
    if (seen.length === 1) return htmlRes('', 302, { location: 'https://evil.example.com/x' });
    return htmlRes(JSON.stringify({ results: [{ title: 'T', url: 'https://example.com/t', content: 'c' }] }));
  };
  await webSearch({ query: 'x', cfg: { enabled: true, tavilyKey: 'tvly-secret' }, fetchImpl });
  assert.equal(seen[0], 'Bearer tvly-secret');
  assert.equal(seen[1], '');
});

test('质量闸：查天气出 Gmail 页全剔，拟人明说没查到不硬塞', async () => {
  const junkBing = `<ol id="b_results">
<li class="b_algo"><div class="b_algoheader"><a href="https://mail.google.com/mail/u/0/">Gmail</a></div>
<div class="b_caption"><p>Sign in to Gmail</p></div></li>
<li class="b_algo"><div class="b_algoheader"><a href="https://accounts.google.com/ServiceLogin">Google Accounts</a></div>
<div class="b_caption"><p>Sign in</p></div></li></ol>`;
  const fetchImpl = async (url, init) => {
    if (String(url).includes('mcp.exa.ai')) {
      const body = JSON.parse(init.body);
      if (body.method === 'initialize') return htmlRes(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
      if (body.method === 'notifications/initialized') return htmlRes('', 202);
      return htmlRes(JSON.stringify({ jsonrpc: '2.0', id: body.id,
        error: { code: -32000, message: "You've hit Exa's free MCP rate limit." } }));
    }
    return htmlRes(junkBing);
  };
  await assert.rejects(
    webSearch({ query: '上海今天天气怎么样', cfg: { enabled: true }, fetchImpl }),
    (e) => e.kind === 'empty' && /没查到靠谱的/.test(e.message)
      && !/Exa|必应|Gmail|供应商/.test(e.message),
  );
});

test('质量闸单元：词重叠/垃圾域名/问邮箱本身不误杀', () => {
  assert.ok(queryTerms('上海今天天气怎么样').includes('上海'));
  assert.ok(!queryTerms('上海今天天气怎么样').includes('今天'));
  const mixed = assessSearchResults('上海天气', [
    { title: '上海天气预报', url: 'https://weather.com.cn/x', snippet: '多云' },
    { title: 'Gmail', url: 'https://mail.google.com/', snippet: 'Sign in' },
    { title: '无关页', url: 'https://example.com/z', snippet: '别的' },
  ], { strict: true });
  assert.equal(mixed.kept.length, 1);
  assert.equal(mixed.dropped.length, 2);
  const asksMail = assessSearchResults('gmail邮箱登录', [
    { title: 'Gmail 登录', url: 'https://mail.google.com/', snippet: 'gmail' },
  ], { strict: true });
  assert.equal(asksMail.kept.length, 1);
  // 主源非 strict：语义结果零词重叠不误杀，垃圾域名仍剔
  const semantic = assessSearchResults('英伟达股价', [
    { title: 'NVIDIA stock price', url: 'https://finance.example.com/nvda', snippet: 'shares rose' },
    { title: 'Gmail', url: 'https://mail.google.com/', snippet: 'Sign in' },
  ]);
  assert.equal(semantic.kept.length, 1);
  assert.match(semantic.kept[0].title, /NVIDIA/);
});
