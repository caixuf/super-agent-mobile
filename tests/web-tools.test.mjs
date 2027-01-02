// 内置联网工具验收：web_search（必应免key解析/Tavily/Brave）+
// fetch_page（正文提取/SSRF/重定向逐跳复查）+ tool-layer 注册与
// 私密闸 + 配置默认开。mock 出站，零真 key；真源实测另见交付账。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  webSearch, fetchPage, parseBingResults, htmlToText,
  assertPublicHttpsUrl, readWebToolsConfig, writeWebToolsConfig,
  formatSearchForModel, WebToolError,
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

test('web_search 免key走必应，URL 带 mkt 与查询', async () => {
  let seen = '';
  const fetchImpl = async (url) => { seen = url; return htmlRes(BING_HTML); };
  const r = await webSearch({ query: '上海天气', cfg: { enabled: true }, fetchImpl });
  assert.equal(r.source, '必应');
  assert.equal(r.results.length, 2);
  assert.match(seen, /bing\.com\/search/);
  assert.match(seen, /mkt=zh-CN/);
  assert.match(formatSearchForModel('上海天气', r), /\[1\] 上海天气预报/);
  assert.match(formatSearchForModel('上海天气', r), /引用来源编号/);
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
