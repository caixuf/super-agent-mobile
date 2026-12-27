// 代码块渲染定向回归（2026-12-27）：围栏 -> 独立容器 +
// 语言标签 + 复制钮 + pre 横滚（不撑破气泡）。根因：此前
// renderInlineMd 把围栏整段转义原样留字（R15 口径），无容器/
// 等宽/横滚/复制；气泡 overflow-wrap:anywhere 还硬折长行。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { renderInlineMd } = await import('../src/components/primitives.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');

test('围栏渲染独立容器：语言标签/复制钮/pre>code 齐全', () => {
  const html = renderInlineMd('看这段\n```cpp\nint main() { return 0; }\n```\n好了');
  assert.match(html, /<div class="md-codeblock">/);
  assert.match(html, /<span class="md-codeblock__lang">cpp<\/span>/);
  assert.match(html, /<button type="button" class="md-codeblock__copy" data-code-copy aria-label="复制代码">/);
  assert.match(html, /<pre class="md-codeblock__pre" tabindex="0" aria-label="cpp 代码"><code>int main\(\) \{ return 0; \}<\/code><\/pre>/);
  assert.ok(!html.includes('```'), html);
});

test('无语言/非法语言标签回落 code，info 串不注入属性', () => {
  assert.match(renderInlineMd('```\nx=1\n```'), /md-codeblock__lang">code</);
  const evil = renderInlineMd('```js" onerror="alert(1)\nx\n```');
  assert.match(evil, /md-codeblock__lang">code</);
  assert.ok(!evil.includes('onerror'), evil);
  // c++ / c# 这类真语言名保留
  assert.match(renderInlineMd('```c++\nx\n```'), /md-codeblock__lang">c\+\+</);
});

test('代码内容转义不改义：标签/**/` 全原样', () => {
  const html = renderInlineMd('```html\n<script>alert("**x**")</script>\n```');
  assert.ok(html.includes(
    '<code>&lt;script&gt;alert(&quot;**x**&quot;)&lt;/script&gt;</code>'), html);
  assert.ok(!html.includes('<script>'), html);
  assert.ok(!html.includes('<strong>'), html);
});

test('长行原样保留不折行改义，多块与围栏外富文本共存', () => {
  const long = 'const veryLongLine = ' + 'x'.repeat(300) + ';';
  const html = renderInlineMd(
    `**前**\n\`\`\`js\n${long}\n\`\`\`\n中间 *斜*\n~~~python\nprint(1)\n~~~\n**后**`);
  assert.ok(html.includes(`<code>${long}</code>`), '长行完整');
  assert.equal(html.match(/md-codeblock"/g).length, 2);
  assert.match(html, /md-codeblock__lang">python</);
  assert.ok(html.includes('<strong>前</strong>'), html);
  assert.ok(html.includes('<em>斜</em>'), html);
  assert.ok(html.includes('<strong>后</strong>'), html);
});

test('流式半截/单行/句中提及边界', () => {
  // 未闭合也成块（流式增量下一帧补齐），语言先行
  const half = renderInlineMd('```rust\nfn main() {');
  assert.match(half, /md-codeblock__lang">rust</);
  assert.ok(half.includes('<code>fn main() {</code>'), half);
  // 刚开围栏无代码：空块不崩
  assert.ok(renderInlineMd('```js').includes('<code></code>'));
  // 同行闭合
  assert.ok(renderInlineMd('```npm test```').includes('<code>npm test</code>'));
  // 句中提及不当代码块，后文粗体照常（R15 口径不回归）
  const mention = renderInlineMd('说 ``` 是围栏标记，**粗体**照常');
  assert.ok(!mention.includes('md-codeblock'), mention);
  assert.ok(mention.includes('<strong>粗体</strong>'), mention);
  // 代码内含围栏字面（非独占行）不提前闭合
  const inner = renderInlineMd('```md\n写 ```js 开头\n```');
  assert.ok(inner.includes('<code>写 ```js 开头</code>'), inner);
});

test('气泡集成：复制钮只复制该块代码原文并反馈', async () => {
  buildPhone(document);
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: async (t) => { copied.push(t); } } },
  });
  const el = document.createElement('div');
  document.body.append(el);
  const code = 'const s = "<b>**x**</b>";\nconsole.log(s);';
  const h = mountMessageBubble(el, {
    role: 'assistant', status: 'done', at: Date.now(),
    text: `试试\n\`\`\`js\n${code}\n\`\`\``,
  });
  const btn = el.querySelector('[data-code-copy]');
  assert.ok(btn, '复制钮存在');
  assert.equal(el.querySelector('.md-codeblock__lang').textContent, 'js');
  assert.equal(el.querySelector('.md-codeblock__pre code').textContent, code);
  btn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(copied, [code]);
  assert.equal(btn.querySelector('span').textContent, '已复制');
  assert.ok(btn.classList.contains('is-done'));
  // 用户气泡不解析围栏（原样 textContent 口径不回归）
  const u = document.createElement('div');
  document.body.append(u);
  const hu = mountMessageBubble(u, {
    role: 'user', status: 'done', at: Date.now(), text: '```js\nx\n```',
  });
  assert.equal(u.querySelector('.md-codeblock'), null);
  assert.equal(u.querySelector('.message-bubble__text').textContent, '```js\nx\n```');
  hu.destroy();
  h.destroy();
});

test('CSS 契约：横滚/等宽/不撑破/复制热区 44px', () => {
  const css = readFileSync(
    new URL('../src/components/message-bubble.css', import.meta.url), 'utf8');
  const block = (sel) => {
    const m = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      + '\\s*\\{([^}]*)\\}').exec(css);
    assert.ok(m, `缺样式 ${sel}`);
    return m[1];
  };
  const wrap = block('.md-codeblock');
  assert.match(wrap, /max-width:\s*100%/);
  assert.match(wrap, /min-width:\s*0/);
  assert.match(wrap, /overflow:\s*hidden/);
  const pre = block('.md-codeblock__pre');
  assert.match(pre, /overflow-x:\s*auto/);
  assert.match(pre, /white-space:\s*pre/);
  assert.match(pre, /overflow-wrap:\s*normal/);
  assert.match(pre, /overscroll-behavior-x:\s*contain/);
  const code = block('.message-bubble__text .md-codeblock__pre code');
  assert.match(code, /font-family:[^;]*monospace/);
  assert.match(code, /white-space:\s*pre/);
  const copy = block('.md-codeblock__copy');
  assert.match(copy, /min-height:\s*var\(--tap, 44px\)/);
  assert.match(copy, /min-width:\s*var\(--tap, 44px\)/);
  // 气泡本体允许收缩，长代码不把气泡撑出屏
  assert.match(block('.message-bubble__body'), /min-width:\s*0/);
});
