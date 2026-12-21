// R13 收口线回归：助理气泡行内富文本（模拟器目视瑕疵
// `**冰美式**` 原样显示）。renderInlineMd 单源在 primitives，
// 只认 **bold**/*italic*/`code`，先 esc 后注入自造标签；
// 用户气泡/错误态原样 textContent 不解析标记。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { renderInlineMd } = await import('../src/components/primitives.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');

test('renderInlineMd 三式渲染：bold/italic/code + 嵌套', () => {
  assert.equal(renderInlineMd('你喜欢喝**冰美式** ☕️'),
    '你喜欢喝<strong>冰美式</strong> ☕️');
  assert.equal(renderInlineMd('*轻轻*说'), '<em>轻轻</em>说');
  assert.equal(renderInlineMd('跑 `npm test` 看'), '跑 <code>npm test</code> 看');
  assert.equal(renderInlineMd('**粗 *斜* 粗**'),
    '<strong>粗 <em>斜</em> 粗</strong>');
  assert.equal(renderInlineMd('`code 里 **不解析**`'),
    '<code>code 里 **不解析**</code>');
});

test('renderInlineMd XSS 转义不破：原文标签/属性尾巴全转义', () => {
  assert.equal(renderInlineMd('<script>alert(1)</script>**x**'),
    '&lt;script&gt;alert(1)&lt;/script&gt;<strong>x</strong>');
  assert.equal(renderInlineMd('<img src=x onerror=alert(1)>'),
    '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(renderInlineMd('`**<b>**`'), '<code>**&lt;b&gt;**</code>');
  assert.equal(renderInlineMd('a & "b"'), 'a &amp; &quot;b&quot;');
});

test('renderInlineMd 未闭合/乘法/空标记原样，不误渲染', () => {
  assert.equal(renderInlineMd('流式半截 **冰美'), '流式半截 **冰美');
  assert.equal(renderInlineMd('3 * 4 * 5'), '3 * 4 * 5');
  assert.equal(renderInlineMd('**  **'), '**  **');
  assert.equal(renderInlineMd(''), '');
  assert.equal(renderInlineMd(null), '');
});

test('气泡集成：助理渲染富文本，用户/错误态原样', () => {
  buildPhone(document);
  const mk = (props) => {
    const el = document.createElement('div');
    document.body.append(el);
    const h = mountMessageBubble(el, { at: Date.now(), ...props });
    return { el, h };
  };
  const a = mk({ role: 'assistant', text: '你喜欢喝**冰美式**', status: 'done' });
  const aText = a.el.querySelector('.message-bubble__text');
  assert.equal(aText.innerHTML, '你喜欢喝<strong>冰美式</strong>');
  // 流式增量闭合后成形
  a.h.update({ text: '你喜欢喝**冰美式**，*对吧*', status: 'streaming' });
  assert.equal(aText.innerHTML, '你喜欢喝<strong>冰美式</strong>，<em>对吧</em>');
  a.h.destroy();

  const u = mk({ role: 'user', text: '**冰美式**', status: 'done' });
  assert.equal(u.el.querySelector('.message-bubble__text').textContent, '**冰美式**');
  assert.equal(u.el.querySelector('strong'), null);
  u.h.destroy();

  const e = mk({ role: 'assistant', text: '**出错了**', status: 'error' });
  assert.equal(e.el.querySelector('.message-bubble__text').textContent, '**出错了**');
  assert.equal(e.el.querySelector('strong'), null);
  e.h.destroy();
});
