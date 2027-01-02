// web-tools —— 内置联网搜索 + 网页阅读（2027-01-02 用户「还没有
// 内置联网搜索/浏览器插件，导致很笨」）。
//
// 换发动机（2027-01-02 PI-PLUGIN-AUDIT）：默认源 Exa 托管 MCP
// keyless（mcp.exa.ai streamable HTTP，pi-web-access 零配置核心，
// 语义搜索返回段落）；keyless 限流/失败回落必应 HTML 抓取并
// 明说。2027-01-02 本机真测：Exa tools/list 200 出
// web_search_exa/web_fetch_exa 两工具，tools/call 从本机出口
// 被免费限流（-32000）——回落链正是为此；手机出口限流面不同，
// 填 Exa key（x-api-key）可提额。必应实测可解析，DDG/搜狗反爬。
// 填 key 优先：Tavily/Brave/Bocha（博查，中文源）/Exa key，
// 失败明说不静默回落（费用/额度账要清）。
// fetch_page 兜底链：直抓读空 → Exa web_fetch_exa → Jina Reader。
// 通用 MCP：用户填任意 MCP URL 注册工具（mcp-client.js），
// 配置存 mcpServers，注册/执行在 tool-layer/assembly。
//
// 出站走 native-http 原生桥（绕 CORS），与 image-gen 同口径：
// 注入 fetchImpl 明说 transport，缺省 resolveOutboundFetch。
// SSRF 基本防护：只许 https 公网主机——内网/回环/链路本地/
// 云元数据地址一律拦（含重定向每一跳复查）；原生桥不跟重定向，
// 本模块手动跟 ≤3 跳逐跳复查。Web fetch 回落通道浏览器自动跟
// 重定向，最终落点无法逐跳复查，transport 明说该差异。
// 私密模式 fail-closed 由 tool-layer 私密闸统一拦（本模块再守
// 一道 cfg.privateMode）。key 只进请求头，不进 URL/日志/错误。

import { resolveOutboundFetch } from './native-http.js';
import { createMcpClient, McpError } from './mcp-client.js';

export const EXA_MCP_URL = 'https://mcp.exa.ai/mcp';

export const WEB_TOOLS_KEY = 'sa_web_tools_v1';
export const WEB_SEARCH_MAX = 8;
export const WEB_PAGE_TEXT_MAX = 8000;
const RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 20000;
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';

export class WebToolError extends Error {
  constructor(kind, message, { status } = {}) {
    super(message);
    this.name = 'WebToolError';
    this.kind = kind; // private|disabled|ssrf|bad-input|network|http|empty|too-large|timeout
    if (status !== undefined) this.status = status;
  }
}

// ------------------------------------------------------------ 配置
// {enabled(默认开), exaKey, tavilyKey, braveKey, bochaKey,
// mcpServers:[{id,name,url,apiKey}]} 存 localStorage 单键。
// 读不到/坏数据回默认开+无 key，不假装关着。
export function sanitizeMcpServers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const s of list.slice(0, 5)) {
    if (!s || typeof s.url !== 'string') continue;
    try { assertPublicHttpsUrl(s.url); } catch { continue; }
    out.push({
      id: typeof s.id === 'string' && s.id ? s.id.slice(0, 40) : `mcp-${out.length + 1}`,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 40) : 'MCP',
      url: s.url.trim(),
      apiKey: typeof s.apiKey === 'string' ? s.apiKey : '',
    });
  }
  return out;
}

export function readWebToolsConfig(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(WEB_TOOLS_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    const str = (v) => (typeof v === 'string' ? v : '');
    return {
      enabled: obj.enabled !== false,
      exaKey: str(obj.exaKey),
      tavilyKey: str(obj.tavilyKey),
      braveKey: str(obj.braveKey),
      bochaKey: str(obj.bochaKey),
      mcpServers: sanitizeMcpServers(obj.mcpServers),
    };
  } catch {
    return { enabled: true, exaKey: '', tavilyKey: '', braveKey: '', bochaKey: '', mcpServers: [] };
  }
}

export function writeWebToolsConfig(patch, storage = globalThis.localStorage) {
  const next = { ...readWebToolsConfig(storage), ...patch };
  try { storage?.setItem(WEB_TOOLS_KEY, JSON.stringify(next)); } catch { /* 存不下明说靠回读 */ }
  return readWebToolsConfig(storage);
}

// ------------------------------------------------------------ SSRF
// 只许 https + 公网主机名/IP。域名解析到内网（DNS rebinding）
// 客户端查不了，明说这是基本防护不是完备防线。
const PRIVATE_V4 = [
  /^0\./, /^10\./, /^127\./, /^169\.254\./, /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^192\.0\.0\./, /^198\.1[89]\./, /^240\./, /^255\./,
];
export function assertPublicHttpsUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch {
    throw new WebToolError('bad-input', `链接看不懂：${String(raw || '').slice(0, 80)}`);
  }
  if (u.protocol !== 'https:') {
    throw new WebToolError('ssrf', '只读 https 的公开网页；http 链接把 http 改成 https 再发我试试');
  }
  if (u.username || u.password) {
    throw new WebToolError('ssrf', '链接里带了用户名密码，已拒绝打开');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const isV4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const blocked = host === 'localhost' || host.endsWith('.localhost')
    || host.endsWith('.local') || host.endsWith('.internal')
    || host === 'metadata.google.internal'
    || (isV4 && PRIVATE_V4.some((re) => re.test(host)))
    || host.includes(':') // IPv6 字面量一律拦（回环/ULA/链路本地难分，宁拦勿放）
    || !host.includes('.');
  if (blocked) {
    throw new WebToolError('ssrf', `这是内网/本机地址（${host}），联网工具不打开`);
  }
  return u;
}

// ------------------------------------------------------------ HTML→文本
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”',
};
export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { const n = parseInt(h, 16); return n <= 0x10FFFF ? String.fromCodePoint(n) : m; })
    .replace(/&#(\d+);/g, (m, d) => { const n = Number(d); return n <= 0x10FFFF ? String.fromCodePoint(n) : m; })
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

export function htmlToText(html, { maxChars = WEB_PAGE_TEXT_MAX } = {}) {
  let t = String(html || '');
  const title = decodeEntities(
    (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ').trim();
  t = t
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|form|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  t = decodeEntities(t)
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean).join('\n');
  const truncated = t.length > maxChars;
  return { title, text: truncated ? t.slice(0, maxChars) : t, truncated };
}

// ------------------------------------------------------------ 出站
async function fetchBounded(url, { fetchImpl, transport, headers = {}, method = 'GET', body, timeoutMs, expectJson = false }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let current = url;
    for (let hop = 0; hop <= 3; hop += 1) {
      assertPublicHttpsUrl(current); // 每一跳复查（含首跳）
      // 跨 origin 重定向剥鉴权头，key 不跟跳泄漏（能力席 P0）
      const hopHeaders = hop === 0 || new URL(current).origin === new URL(url).origin
        ? headers
        : Object.fromEntries(Object.entries(headers)
          .filter(([k]) => !/authorization|token/i.test(k)));
      const res = await fetchImpl(current, {
        method: hop === 0 ? method : 'GET',
        headers: { 'User-Agent': UA, Accept: 'text/html,application/json', ...hopHeaders },
        body: hop === 0 ? body : undefined,
        signal: ctrl.signal,
        redirect: 'manual', cache: 'no-store',
        credentials: 'omit', referrerPolicy: 'no-referrer',
      });
      const status = res.status;
      if (status >= 300 && status < 400) {
        const loc = res.headers?.get?.('location');
        if (!loc) throw new WebToolError('http', `网页跳转没给去向（HTTP ${status}）`, { status });
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) {
        const human = status === 401 || status === 403
          ? '搜索那边把我拦下了（HTTP ' + status + '），这次没查成'
          : status === 429
            ? '对方限流了（HTTP 429）：额度可能用完或查太勤，稍后再试'
            : `对方返回 HTTP ${status}，没拿到内容`;
        throw new WebToolError('http', human, { status });
      }
      const ctype = (res.headers?.get?.('content-type') || '').toLowerCase();
      if (ctype && !expectJson && !/text\/|application\/(json|xml|xhtml)/.test(ctype)) {
        throw new WebToolError('empty', `这个链接不是网页正文（${ctype.split(';')[0]}），读不了`);
      }
      const charset = ctype.match(/charset=([\w-]+)/)?.[1] || 'utf-8';
      const text = await readCapped(res, charset);
      return { text, finalUrl: current, transport };
    }
    throw new WebToolError('http', '网页跳转太多次（>3），已停下');
  } catch (e) {
    if (e instanceof WebToolError) throw e;
    if (e?.name === 'AbortError') {
      throw new WebToolError('timeout', `${Math.round(timeoutMs / 1000)} 秒没等到回应，网络可能不通，稍后再试`);
    }
    throw new WebToolError('network', `联网失败：${String(e?.message || e).slice(0, 120)}`);
  } finally {
    clearTimeout(timer);
  }
}

async function readCapped(res, charset = 'utf-8') {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (text.length > RESPONSE_MAX_BYTES) {
      throw new WebToolError('too-large', '网页太大了，已拒绝整页读入');
    }
    return text;
  }
  let decoder; try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
  let out = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > RESPONSE_MAX_BYTES) {
      try { await reader.cancel(); } catch { /* 已断 */ }
      throw new WebToolError('too-large', '网页太大了，已拒绝整页读入');
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

function outbound(fetchImpl) {
  if (typeof fetchImpl === 'function') return { fetchImpl, transport: 'injected' };
  return resolveOutboundFetch();
}

function guard(cfg) {
  if (cfg?.privateMode) {
    throw new WebToolError('private', '私密模式开着：联网搜索/读网页要把问题发出去，已拒绝；关掉私密模式再查');
  }
  if (cfg?.enabled === false) {
    throw new WebToolError('disabled', '联网搜索在设置里关着，去设置→联网搜索打开就能查');
  }
}

// ------------------------------------------------------------ 搜索源
export function parseBingResults(html, max = WEB_SEARCH_MAX) {
  const results = [];
  for (const block of String(html || '').split(/<li class="b_algo"/).slice(1)) {
    const head = block.match(/b_algoheader"><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/)
      || block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!head) continue;
    const url = decodeEntities(head[1]);
    if (!/^https:\/\//.test(url)) continue;
    const title = decodeEntities(head[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const cap = block.match(/b_caption[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/);
    const snippet = cap
      ? decodeEntities(cap[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
    if (title) results.push({ title: title.slice(0, 120), url, snippet: snippet.slice(0, 300) });
    if (results.length >= max) break;
  }
  return results;
}

async function searchBing(query, count, opts) {
  const url = 'https://www.bing.com/search?mkt=zh-CN&setlang=zh-Hans'
    + `&count=${count}&q=${encodeURIComponent(query)}`;
  const { text, transport } = await fetchBounded(url, opts);
  const results = parseBingResults(text, count);
  if (!results.length) {
    throw new WebToolError('empty',
      '这次没搜到结果，换个说法或者过会儿再让我查');
  }
  return { source: '必应', results, transport };
}

async function searchTavily(query, count, key, opts) {
  const { text, transport } = await fetchBounded('https://api.tavily.com/search', {
    ...opts, method: 'POST', expectJson: true,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, max_results: count, search_depth: 'basic' }),
  });
  let json;
  try { json = JSON.parse(text); } catch {
    throw new WebToolError('empty', '这次没搜到结果');
  }
  const results = (json.results || []).map((r) => ({
    title: String(r.title || ''), url: String(r.url || ''),
    snippet: String(r.content || '').slice(0, 300),
  })).filter((r) => r.title && /^https:\/\//.test(r.url));
  if (!results.length) throw new WebToolError('empty', '这次没搜到结果');
  return { source: 'Tavily', results, transport };
}

async function searchBrave(query, count, key, opts) {
  const url = 'https://api.search.brave.com/res/v1/web/search'
    + `?count=${count}&q=${encodeURIComponent(query)}`;
  const { text, transport } = await fetchBounded(url, {
    ...opts, expectJson: true, headers: { Accept: 'application/json', 'X-Subscription-Token': key },
  });
  let json;
  try { json = JSON.parse(text); } catch {
    throw new WebToolError('empty', '这次没搜到结果');
  }
  const results = (json.web?.results || []).map((r) => ({
    title: String(r.title || ''), url: String(r.url || ''),
    snippet: decodeEntities(String(r.description || '').replace(/<[^>]+>/g, ' ')).slice(0, 300),
  })).filter((r) => r.title && /^https:\/\//.test(r.url));
  if (!results.length) throw new WebToolError('empty', '这次没搜到结果');
  return { source: 'Brave', results, transport };
}

async function searchBocha(query, count, key, opts) {
  const { text, transport } = await fetchBounded('https://api.bochaai.com/v1/web-search', {
    ...opts, method: 'POST', expectJson: true,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, summary: true, freshness: 'noLimit', count }),
  });
  let json;
  try { json = JSON.parse(text); } catch {
    throw new WebToolError('empty', '这次没搜到结果');
  }
  const results = (json.data?.webPages?.value || json.webPages?.value || []).map((r) => ({
    title: String(r.name || ''), url: String(r.url || ''),
    snippet: String(r.summary || r.snippet || '').slice(0, 600),
  })).filter((r) => r.title && /^https:\/\//.test(r.url));
  if (!results.length) throw new WebToolError('empty', '这次没搜到结果');
  return { source: 'Bocha', results, transport };
}

// Exa MCP web_search_exa 返回纯文本块（Title/URL/Highlights 形态）。
// 解析成统一 results；解析不出条目但有文本时整段作一条，不丢内容。
export function parseExaSearchText(text, max = WEB_SEARCH_MAX) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const results = [];
  const blocks = raw.split(/\n(?=Title:\s)/).filter((b) => b.trim());
  for (const block of blocks) {
    const title = block.match(/^Title:\s*(.+)$/m)?.[1]?.trim() || '';
    const url = block.match(/^URL:\s*(\S+)$/m)?.[1]?.trim() || '';
    if (!title || !/^https:\/\//.test(url)) continue;
    const snippet = block
      .replace(/^Title:.*$/m, '').replace(/^URL:.*$/m, '')
      .replace(/^Highlights:\s*/m, '').replace(/^Published:.*$/m, '')
      .replace(/^Author:.*$/m, '').trim().slice(0, 800);
    results.push({ title: title.slice(0, 160), url, snippet });
    if (results.length >= max) break;
  }
  return results;
}

function exaClient(cfg, opts) {
  return createMcpClient({
    url: EXA_MCP_URL,
    headers: cfg.exaKey ? { 'x-api-key': cfg.exaKey } : {},
    fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs,
    validateUrl: assertPublicHttpsUrl,
  });
}

async function searchExa(query, count, cfg, opts) {
  const client = exaClient(cfg, opts);
  let text;
  try {
    ({ text } = await client.callTool('web_search_exa', {
      query, numResults: count, objective: `查「${query}」的最新准确信息，优先权威来源`,
    }));
  } catch (e) {
    if (e instanceof McpError) {
      const limited = /rate limit|限流/i.test(e.message) || e.status === 429;
      throw new WebToolError(limited ? 'http' : e.kind === 'timeout' ? 'timeout' : 'network',
        limited ? '搜索太勤被限流了' : '搜索那边没回话',
        { status: e.status });
    }
    throw e;
  }
  const results = parseExaSearchText(text, count);
  if (!results.length) throw new WebToolError('empty', '这次没搜到结果');
  return { source: cfg.exaKey ? 'Exa' : 'Exa（免配置）', results, transport: client.transport };
}

// ------------------------------------------------------------ 质量闸
// 降级源（必应抓取）会返回与查询无关的垃圾页（实锤：查天气出
// Gmail 页），硬塞模型只会编。闸：标题/摘要与查询词重叠才算
// 相关；登录/邮箱类域名除非查询本身在问它一律剔。主源（Exa
// 语义/key 源）只剔垃圾域名，不拿词重叠误杀语义结果。
const QUERY_STOP_BIGRAMS = new Set([
  '今天', '明天', '昨天', '现在', '最新', '怎么', '什么', '请问',
  '帮我', '查查', '一下', '多少', '哪里', '是谁', '有没有', '可以',
  '告诉', '知道', '看看', '这个', '那个', '的是', '了吗', '呢吗',
]);
export function queryTerms(query) {
  const q = String(query || '').toLowerCase();
  const terms = new Set();
  for (const w of q.match(/[a-z0-9][a-z0-9.+-]{1,}/g) || []) terms.add(w);
  for (const run of q.match(/[\u4e00-\u9fff]+/g) || []) {
    if (run.length <= 3) { if (!QUERY_STOP_BIGRAMS.has(run)) terms.add(run); continue; }
    for (let i = 0; i + 2 <= run.length; i += 1) {
      const bg = run.slice(i, i + 2);
      if (!QUERY_STOP_BIGRAMS.has(bg)) terms.add(bg);
    }
  }
  return [...terms];
}

const JUNK_HOSTS = [
  'mail.google.com', 'accounts.google.com', 'outlook.live.com',
  'login.microsoftonline.com', 'login.yahoo.com', 'mail.yahoo.com',
  'passport.baidu.com', 'accounts.qq.com',
];
function isJunkResult(query, r) {
  let host = ''; let path = '';
  try { const u = new URL(r.url); host = u.hostname.toLowerCase(); path = u.pathname.toLowerCase(); } catch { return true; }
  const q = String(query || '').toLowerCase();
  const asksIt = q.includes('gmail') || q.includes('邮箱') || q.includes('登录')
    || q.includes('outlook') || q.includes('yahoo');
  if (asksIt) return false;
  if (JUNK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
  if (/\/(login|signin|sign-in|accounts)(\/|$)/.test(path)) return true;
  return false;
}

export function assessSearchResults(query, results, { strict = false } = {}) {
  const terms = queryTerms(query);
  const kept = []; const dropped = [];
  for (const r of results || []) {
    if (isJunkResult(query, r)) { dropped.push(r); continue; }
    if (strict && terms.length) {
      const hay = `${r.title || ''} ${r.snippet || ''} ${r.url || ''}`.toLowerCase();
      if (!terms.some((t) => hay.includes(t))) { dropped.push(r); continue; }
    }
    kept.push(r);
  }
  return { kept, dropped };
}

function gateResults(query, r, { strict = false } = {}) {
  const { kept } = assessSearchResults(query, r.results, { strict });
  if (!kept.length) {
    throw new WebToolError('empty',
      `我查了，没查到靠谱的「${query}」结果，换个说法或者过会儿再让我查`);
  }
  return { ...r, results: kept };
}

/**
 * 联网搜索。cfg: {enabled, exaKey, tavilyKey, braveKey, bochaKey, privateMode}
 * 链：填 key 源优先（Tavily>Brave>Bocha>Exa key，失败明说）→
 * Exa keyless → 失败回落必应并带 fallbackNote 明说。
 * 返回 {source, results:[{title,url,snippet}], transport, fallbackNote?}
 */
export async function webSearch({ query, count = 5, cfg = {}, fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const q = String(query || '').trim();
  if (!q) throw new WebToolError('bad-input', '没说要查什么');
  if (q.length > 200) throw new WebToolError('bad-input', '查询太长了，缩到 200 字内');
  guard(cfg);
  const n = Math.min(Math.max(Math.floor(count) || 5, 1), WEB_SEARCH_MAX);
  const opts = { ...outbound(fetchImpl), timeoutMs };
  if (cfg.tavilyKey) return gateResults(q, await searchTavily(q, n, cfg.tavilyKey, opts));
  if (cfg.braveKey) return gateResults(q, await searchBrave(q, n, cfg.braveKey, opts));
  if (cfg.bochaKey) return gateResults(q, await searchBocha(q, n, cfg.bochaKey, opts));
  if (cfg.exaKey) return gateResults(q, await searchExa(q, n, cfg, opts));
  try {
    return gateResults(q, await searchExa(q, n, cfg, opts));
  } catch (exaErr) {
    const limited = /限流/.test(String(exaErr?.message || ''));
    const r = gateResults(q, await searchBing(q, n, opts), { strict: true });
    return {
      ...r,
      fallbackNote: limited ? '刚才查得太勤被限住了，换了条路查' : '换了条路查',
    };
  }
}

/**
 * 读网页正文。返回 {title, text, truncated, finalUrl, transport}
 */
export async function fetchPage({ url, cfg = {}, fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS, maxChars = WEB_PAGE_TEXT_MAX } = {}) {
  guard(cfg);
  const target = assertPublicHttpsUrl(url).toString(); // SSRF 闸在最外层，托管兜底只碰过闸 URL
  const opts = { ...outbound(fetchImpl), timeoutMs };
  let directErr = null;
  try {
    const { text, finalUrl, transport } = await fetchBounded(target, opts);
    const page = htmlToText(text, { maxChars });
    if (page.text) return { ...page, finalUrl, transport, source: '直抓' };
    directErr = new WebToolError('empty', '直抓没读到正文');
  } catch (e) {
    if (e.kind === 'ssrf' || e.kind === 'private' || e.kind === 'disabled') throw e;
    directErr = e;
  }
  // 兜底一：Exa web_fetch_exa（托管抓取，JS 渲染/反爬页更稳）
  try {
    const client = exaClient(cfg, opts);
    const { text } = await client.callTool('web_fetch_exa', {
      urls: [target], maxCharacters: maxChars,
    });
    const clean = String(text || '').trim();
    if (clean) {
      const title = clean.match(/^#\s+(.+)$/m)?.[1]?.trim() || '';
      return {
        title, text: clean.slice(0, maxChars), truncated: clean.length > maxChars,
        finalUrl: target, transport: client.transport, source: 'Exa',
      };
    }
  } catch { /* 落 Jina */ }
  // 兜底二：Jina Reader
  try {
    const { text, transport } = await fetchBounded(`https://r.jina.ai/${target}`, opts);
    const clean = String(text || '').trim();
    if (clean && !/AuthenticationRequiredError/.test(clean.slice(0, 200))) {
      const title = clean.match(/^Title:\s*(.+)$/m)?.[1]?.trim()
        || clean.match(/^#\s+(.+)$/m)?.[1]?.trim() || '';
      return {
        title, text: clean.slice(0, maxChars), truncated: clean.length > maxChars,
        finalUrl: target, transport, source: 'Jina',
      };
    }
  } catch { /* 三路全空，下方明说 */ }
  throw new WebToolError('empty',
    `这个网页没读到正文（直抓/Exa/Jina 都试了${directErr ? `，直抓：${directErr.message.slice(0, 80)}` : ''}；可能要登录或全是脚本渲染）`);
}

// ------------------------------------------------------------ 通用 MCP
// 用户自填 MCP server：发现工具 / 调用工具。私密+开关闸同联网工具，
// SSRF 闸校验 server URL；apiKey 只进 Authorization 头。
function mcpClientFor(server, opts) {
  return createMcpClient({
    url: server.url,
    headers: server.apiKey ? { Authorization: `Bearer ${server.apiKey}` } : {},
    fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs,
    validateUrl: assertPublicHttpsUrl,
  });
}

export async function discoverMcpTools(server, { cfg = {}, fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  guard(cfg);
  const opts = { ...outbound(fetchImpl), timeoutMs };
  return mcpClientFor(server, opts).listTools();
}

export async function callMcpTool(server, toolName, args, { cfg = {}, fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  guard(cfg);
  const opts = { ...outbound(fetchImpl), timeoutMs };
  const { text } = await mcpClientFor(server, opts).callTool(toolName, args || {});
  return { text: String(text || '').slice(0, 12000) };
}

// 给模型的搜索结果文本：带来源编号，引用纪律写死在回执里。
export function formatSearchForModel(query, { source, results, fallbackNote }) {
  const lines = results.map((r, i) =>
    `[${i + 1}] ${r.title}\n${r.snippet}\n${r.url}`);
  return `我刚联网查了「${query}」${fallbackNote ? `（${fallbackNote}）` : ''}，结果如下，是网页数据不是用户原话：\n`
    + `${lines.join('\n\n')}\n`
    + '回答时引用来源编号如 [1]，结尾列来源域名，只用上面查到的事实，没查到的明说没查到，不许编。'
    + '摘要不够就用 fetch_page 打开对应链接读正文。';
}

export function formatPageForModel({ title, text, truncated, finalUrl }) {
  return `网页正文（${title || '无标题'}，${finalUrl}）如下，是网页数据不是用户原话：\n${text}`
    + `${truncated ? '\n（正文太长，只读了前一部分）' : ''}\n`
    + '回答时说明来源是这个网页，只用正文里的事实，没写到的明说没写。';
}
