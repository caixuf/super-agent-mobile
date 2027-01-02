// 时间观念 + 搜索时效/引用沉浸感钉子（2027-01-02 真机实锤：
// 没时间观念、一年前模型当新模型、[1]编号+域名长列表出戏）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { nowGuide, dateLabel } = await import('../src/modules/context-signals.js');
const { recencyWindow, datedQuery, parseExaSearchText, formatSearchForModel, normalizeSources, webSearch } =
  await import('../src/modules/web-tools.js');
const { stripSearchCitations, cleanAssistantText } = await import('../src/modules/chat-hygiene.js');

const NOW = new Date(2027, 0, 2, 19, 21).getTime(); // 2027-01-02 周六晚

test('nowGuide：日期/星期/时段/时刻齐，不机械报时', () => {
  const g = nowGuide(NOW);
  assert.match(g, /2027年1月2日星期六/);
  assert.match(g, /19:21/);
  assert.match(g, /不要机械报时/);
  assert.match(g, /旧闻要明说时间/);
  assert.equal(dateLabel(NOW), '2027年1月2日星期六');
});

test('nowGuide：间隔感知（隔夜/几小时/刚聊不提）', () => {
  assert.match(nowGuide(NOW, { lastChatAt: NOW - 26 * 3600e3 }), /昨天|隔了几天/);
  assert.match(nowGuide(NOW, { lastChatAt: NOW - 3 * 3600e3 }), /距上一条约3小时/);
  assert.doesNotMatch(nowGuide(NOW, { lastChatAt: NOW - 60e3 }), /距上一条/);
});

test('recencyWindow：新模型=近三月、今天=近3天、常识不触发', () => {
  assert.equal(recencyWindow('有没有新模型', NOW).days, 90);
  assert.equal(recencyWindow('今天上海天气', NOW).days, 3);
  assert.equal(recencyWindow('唐朝开国皇帝是谁', NOW), null);
  assert.match(recencyWindow('最新动态', NOW).startIso, /^2026-10-/);
});

test('datedQuery：时效查询带年月，已带年份不重复', () => {
  assert.equal(datedQuery('新模型', NOW), '新模型 2027年1月');
  assert.equal(datedQuery('2026年新模型', NOW), '2026年新模型');
  assert.equal(datedQuery('唐朝历史', NOW), '唐朝历史');
});

test('Exa 解析保留 Published 日期（旧版剥掉=时效盲）', () => {
  const r = parseExaSearchText('Title: Qwen3-Max 发布\nURL: https://example.com/a\nPublished: 2026-01-15\nHighlights: 参数超万亿');
  assert.equal(r[0].date, '2026-01-15');
});

test('formatSearchForModel：带日期距今+今天基准，禁编号域名，旧结果标 stale', () => {
  const out = formatSearchForModel('新模型', {
    source: 'Exa', stale: true,
    results: [{ title: 'Qwen3-Max', url: 'https://example.com/a', snippet: 'x', date: '2026-01-15' }],
  }, NOW);
  assert.match(out, /今天是2027年1月2日/);
  assert.match(out, /2026-01-15，约1\.0年前/);
  assert.match(out, /不许冒充最新/);
  assert.match(out, /不许写 \[1\]/);
  assert.doesNotMatch(out, /回答时引用来源编号/);
});

test('stripSearchCitations：剥[1][4]与来源域名长列表，正文保留', () => {
  const dirty = 'Kimi K2.5开源，能开100个分身干活 [4][5]\n主人想先试哪个嘛来源：developer.aliyun.com、zhipuai.cnbjnews.com.cn、ncsti.gov.cn';
  const clean = stripSearchCitations(dirty);
  assert.doesNotMatch(clean, /\[\d\]|aliyun\.com/);
  assert.match(clean, /Kimi K2\.5开源/);
  assert.doesNotMatch(cleanAssistantText('智谱GLM-4.7也开源 [2]'), /\[2\]/);
});

test('normalizeSources：只留 https、带 host/date、封顶', () => {
  const s = normalizeSources([
    { title: 'A', url: 'https://www.example.com/a', date: '2027-01-01' },
    { title: 'B', url: 'http://bad.example/b' },
    { title: 'C', url: 'javascript:alert(1)' },
  ]);
  assert.equal(s.length, 1);
  assert.equal(s[0].host, 'example.com');
  assert.equal(s[0].date, '2027-01-01');
});

test('webSearch 时效链：Exa advanced 带 startPublishedDate，旧结果被新鲜的挤掉', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const mk = (result) => ({
      ok: true, status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result }),
    });
    if (body.method === 'initialize') return mk({ protocolVersion: '2025-03-26', capabilities: {} });
    if (body.method === 'notifications/initialized') return mk({});
    const text = 'Title: 一年前旧模型\nURL: https://example.com/old\nPublished: 2026-01-15\nHighlights: 旧\n\n'
      + 'Title: 本月新模型\nURL: https://example.com/new\nPublished: 2026-12-28\nHighlights: 新';
    return mk({ content: [{ type: 'text', text }] });
  };
  const r = await webSearch({ query: '有没有新模型', cfg: { now: NOW }, fetchImpl });
  const call = calls.find((c) => c.method === 'tools/call');
  assert.equal(call.params.name, 'web_search_advanced_exa');
  assert.match(call.params.arguments.startPublishedDate, /^2026-10-/);
  assert.match(call.params.arguments.query, /2027年1月/);
  assert.deepEqual(r.results.map((x) => x.title), ['本月新模型']);
});
