// 对话内互动页面（show_web）测试：沙箱文档/CSP/校验/工具执行/本地指令。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateWidget, normalizeWidgets, buildWidgetDocument,
  HEART_WIDGET_HTML, WEB_LIMITS, WIDGET_CSP,
} from '../src/modules/web-widget.js';
import {
  TOOL_REGISTRY, validateToolCall, toolPromptSection, createToolLayer,
} from '../src/modules/tool-layer.js';
import { parseChatIntent, CHAT_TOOL_NAMES } from '../src/modules/chat-tools.js';

test('validateWidget：空/超长拒绝明说，高度钳制', () => {
  assert.equal(validateWidget({ html: '  ' }).ok, false);
  assert.equal(validateWidget({ html: 'x'.repeat(WEB_LIMITS.htmlMax + 1) }).ok, false);
  const v = validateWidget({ html: '<b>hi</b>', title: 't'.repeat(200), height: 9999 });
  assert.equal(v.ok, true);
  assert.equal(v.widget.height, WEB_LIMITS.heightMax);
  assert.equal(v.widget.title.length, WEB_LIMITS.titleMax);
  assert.equal(validateWidget({ html: '<b>hi</b>', height: 1 }).widget.height, WEB_LIMITS.heightMin);
});

test('buildWidgetDocument：CSP 禁网络/外链，片段与完整文档都注入', () => {
  assert.match(WIDGET_CSP, /connect-src 'none'/);
  assert.match(WIDGET_CSP, /default-src 'none'/);
  const frag = buildWidgetDocument({ html: '<button>点</button>' });
  assert.match(frag, /Content-Security-Policy/);
  assert.match(frag, /sa-web-widget-height/);
  const full = buildWidgetDocument({
    html: '<html><head><title>x</title></head><body><p>y</p></body></html>',
  });
  // CSP 注入在 head 最前，模型自带 meta 只能更严
  assert.ok(full.indexOf('Content-Security-Policy') < full.indexOf('<title>'));
  assert.match(full, /sa-web-widget-height/);
});

test('normalizeWidgets：存量清洗，上限 2 个', () => {
  const list = normalizeWidgets([
    { html: '<b>a</b>' }, { html: '' }, { html: '<b>b</b>' }, { html: '<b>c</b>' },
  ]);
  assert.equal(list.length, 2);
  assert.deepEqual(normalizeWidgets('nope'), []);
});

test('show_web 注册表+校验+提示词路由', () => {
  const tool = TOOL_REGISTRY.find((t) => t.name === 'show_web');
  assert.ok(tool?.available);
  assert.equal(validateToolCall('show_web', { html: '<b>x</b>' }).ok, true);
  assert.equal(validateToolCall('show_web', { html: '<b>x</b>', evil: 1 }).ok, false);
  assert.equal(validateToolCall('show_web', {}).ok, false);
  const prompt = toolPromptSection({ connected: false });
  assert.match(prompt, /show_web/);
  assert.match(prompt, /互动.*show_web.*离线照办/);
});

test('show_web 执行：HTML 只进 webWidgets 不进 forModel，私密暂停不拦', async () => {
  const layer = createToolLayer({
    connect: {}, privatePaused: () => true,
  });
  const r = await layer.execute({
    name: 'show_web',
    args: { html: HEART_WIDGET_HTML, title: '可点爱心', height: 340 },
  });
  assert.equal(r.ok, true);
  assert.equal(r.webWidgets.length, 1);
  assert.ok(!r.forModel.includes('<button'));
  const bad = await layer.execute({ name: 'show_web', args: { html: '' } });
  assert.equal(bad.ok, false);
});

test('本地指令：互动爱心走 show_web，静态爱心仍走 draw_with_code', () => {
  assert.ok(CHAT_TOOL_NAMES.includes('show_web'));
  for (const text of ['画个能点的爱心', '来个互动爱心', '给我一个能玩的爱心']) {
    assert.equal(parseChatIntent(text)?.tool, 'show_web', text);
  }
  assert.equal(parseChatIntent('画个爱心')?.tool, 'draw_with_code');
  assert.equal(parseChatIntent('不要互动爱心'), null);
});
