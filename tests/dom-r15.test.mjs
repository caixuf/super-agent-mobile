// R15 收口线回归（体验 P3 富文本三处 + 工程 P3 转义整面）：
// renderInlineMd 粗体词边界（2**3**4 不吃星、中文粗体不误伤）、
// 代码围栏内不解析、***粗斜*** 与斜内嵌粗；stateExempt 转义
// 函数伪类名不假豁免、属性名转义不误红（token 去转义整面）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { renderInlineMd } = await import('../src/components/primitives.js');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');

const violationsOf = (css) => auditTapCss(css).violations;
const KILL = '{display:none;min-height:44px}';

test('R15 粗体词边界：幂运算不吃星，中文粗体不误伤', () => {
  // 体验席探针乙原案：成对 ** 两侧紧贴字母数字不配对
  assert.equal(renderInlineMd('幂运算 2**3**4'), '幂运算 2**3**4');
  assert.equal(renderInlineMd('x**2**y'), 'x**2**y');
  assert.equal(renderInlineMd('5**折扣**价'), '5**折扣**价');
  assert.equal(renderInlineMd('2**3 等于 8'), '2**3 等于 8');
  // 代价明说：英文词内粗体不渲染、原样留字（与斜体口径一致）
  assert.equal(renderInlineMd('word**bold**word'), 'word**bold**word');
  assert.equal(renderInlineMd('say **hello**world ok'),
    'say **hello**world ok');
  // 中文贴粗体是主用法，不许误伤
  assert.equal(renderInlineMd('价格**5**元'), '价格<strong>5</strong>元');
  assert.equal(renderInlineMd('你喜欢喝**冰美式** ☕️'),
    '你喜欢喝<strong>冰美式</strong> ☕️');
  assert.equal(renderInlineMd('**hello** world'),
    '<strong>hello</strong> world');
  assert.equal(renderInlineMd('*重点*和**更重点**'),
    '<em>重点</em>和<strong>更重点</strong>');
  assert.equal(renderInlineMd('算式 3*4*5'), '算式 3*4*5');
});

test('R15 代码围栏内不解析，围栏外照常（2026-12-27 升级真代码块）', () => {
  // 体验席探针丙原案：围栏内 ** 不成粗体、代码不改义；
  // 围栏本身渲染独立容器+语言标签+复制钮（细则见 codeblock.test）
  const js = renderInlineMd('```js\nconst x = "**notbold**";\n```');
  assert.match(js, /class="md-codeblock"/);
  assert.match(js, /md-codeblock__lang">js</);
  assert.match(js, /data-code-copy/);
  assert.ok(js.includes('<code>const x = &quot;**notbold**&quot;;</code>'), js);
  assert.ok(!js.includes('<strong>'), js);
  // Python 幂运算跨行不配对
  const py = renderInlineMd('```python\na = x**2\nb = y**3\n```');
  assert.ok(py.includes('<code>a = x**2\nb = y**3</code>'), py);
  // 围栏前后粗体照常成形，紧邻换行不叠空行
  const mixed = renderInlineMd('前 **粗**\n```\n**代码** *斜*\n```\n后 **粗2**');
  assert.ok(mixed.startsWith('前 <strong>粗</strong><div class="md-codeblock">'), mixed);
  assert.ok(mixed.endsWith('</div>后 <strong>粗2</strong>'), mixed);
  assert.ok(mixed.includes('<code>**代码** *斜*</code>'), mixed);
  // 未闭合围栏（流式半截）也成块、内容到文末，不吃星
  const half = renderInlineMd('```js\n流式半截 **未闭合');
  assert.ok(half.includes('<code>流式半截 **未闭合</code>'), half);
  // 句中提及围栏标记又无闭合：不当围栏，后文粗体照常
  assert.equal(renderInlineMd('说 ``` 是围栏标记，**粗体**照常'),
    '说 ``` 是围栏标记，<strong>粗体</strong>照常');
  // 行内 code 隔离不回归
  assert.equal(renderInlineMd('`code 里 **不解析**`'),
    '<code>code 里 **不解析**</code>');
});

test('R15 三重星粗斜与斜内嵌粗不残星', () => {
  assert.equal(renderInlineMd('***粗斜***'),
    '<strong><em>粗斜</em></strong>');
  assert.equal(renderInlineMd('说***粗斜***好'),
    '说<strong><em>粗斜</em></strong>好');
  assert.equal(renderInlineMd('***粗斜***和**粗**'),
    '<strong><em>粗斜</em></strong>和<strong>粗</strong>');
  // 词内三重星同粗体边界：不吃星
  assert.equal(renderInlineMd('a***b***c'), 'a***b***c');
  // 斜内嵌粗：外层斜体照常成形
  assert.equal(renderInlineMd('*斜 **粗** 斜*'),
    '<em>斜 <strong>粗</strong> 斜</em>');
  // 粗内嵌斜/粗斜不回归
  assert.equal(renderInlineMd('**粗 *斜* 粗**'),
    '<strong>粗 <em>斜</em> 粗</strong>');
  assert.equal(renderInlineMd('**粗 ***粗斜*** 体**'),
    '<strong>粗 <strong><em>粗斜</em></strong> 体</strong>');
  // 转义面不破
  assert.equal(renderInlineMd('<script>alert(1)</script>**x**'),
    '&lt;script&gt;alert(1)&lt;/script&gt;<strong>x</strong>');
});

test('R15 stateExempt 转义函数伪类名不假豁免', () => {
  for (const css of [
    // 工程席原案四式
    `.x-btn:\\6eot(.is-hidden)${KILL}`,
    `.x-btn:\\69s(.is-hidden,.other)${KILL}`,
    `.x-btn:\\68 as(.is-hidden)${KILL}`,
    `.x-btn:\\6e th-child(1 of .is-hidden)${KILL}`,
    // 同面新形态：where/matches/-webkit-any 转义名并集含非状态支
    `.x-btn:\\77here(.is-hidden,.other)${KILL}`,
    `.x-btn:\\6datches(.is-hidden,.other)${KILL}`,
    `.x-btn:-\\77ebkit-any(.is-hidden,.other)${KILL}`,
    `.x-btn:\\68ost(.is-hidden)${KILL}`,
    // 属性值里的伪类串不是伪类、状态串不算状态类
    `.x-btn[data-x=":not(.is-hidden)"]${KILL}`,
    `.x-btn[data-x=":\\6eot(.is-hidden)"]${KILL}`,
    // 字面点类名不是状态类（R14 口径不回归）
    `.x-btn\\.is-hidden${KILL}`,
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  for (const css of [
    // 转义并集单支/全支状态：合法豁免照常
    `.x-btn:\\69s(.is-hidden)${KILL}`,
    `.x-btn:\\69s(.is-hidden,.is-disabled)${KILL}`,
    `.x-btn:\\77here(.is-hidden)${KILL}`,
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
});

test('R15 stateExempt 属性名转义不误红，false 值照判', () => {
  for (const css of [
    // 工程席原案两式
    `.x-btn[\\68idden]${KILL}`,
    `.x-btn[dis\\61 bled]${KILL}`,
    // 同面新形态：disabled/aria-disabled 转义、祖先/fieldset 转义
    `.x-btn[\\64isabled]${KILL}`,
    `.x-btn[aria-\\64isabled]${KILL}`,
    `.wrap[\\68idden] .x-btn${KILL}`,
    `\\66ieldset[\\64isabled] .x-btn${KILL}`,
    `fieldset:\\64isabled .x-btn${KILL}`,
    `.x-btn:\\64isabled${KILL}`,
  ]) {
    assert.deepEqual(violationsOf(css), [], css);
  }
  for (const css of [
    // 转义名 + false 值仍是非状态，不豁免（值转义同判）
    `.x-btn[\\68idden="false"]${KILL}`,
    `.x-btn[hidden="\\66 alse"]${KILL}`,
    `.x-btn[aria-\\64isabled="false"]${KILL}`,
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
});

test('R15 证据面 ident 转义同判（类/元素/属性名）', () => {
  for (const css of [
    '.x\\-btn{height:20px}',
    '\\62utton{height:20px}',
    '[\\72ole=button]{height:20px}',
  ]) {
    assert.equal(violationsOf(css).length, 1, css);
  }
  // 转义伪元素不是热区本体，照跳过
  assert.deepEqual(violationsOf('.x-btn::\\62efore{height:20px}'), []);
  assert.deepEqual(violationsOf('.x-btn{height:44px}'), []);
});
