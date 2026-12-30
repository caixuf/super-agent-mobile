// C01 主题 token + C13 动画转场 守门测试
// 运行：node --test tests/c01-c13.test.mjs
// 守什么：契约 token 齐全 / 双主题小字对比度 ≥4.5 / base+motion 零硬编码颜色 /
//         keyframes 只动 transform+opacity / 转场时长 160-320ms / reduced-motion 齐全
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tokensCss = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8');
const baseCss = readFileSync(join(root, 'src/styles/base.css'), 'utf8');
const motionCss = readFileSync(join(root, 'src/styles/motion.css'), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

// 抽取某个选择器块内的自定义属性（块内无嵌套花括号，token 文件满足）
function varsIn(css, selectorNeedle) {
  const clean = stripComments(css);
  const at = clean.indexOf(selectorNeedle);
  assert.notEqual(at, -1, `找不到选择器 ${selectorNeedle}`);
  const open = clean.indexOf('{', at);
  const close = clean.indexOf('}', open);
  const vars = {};
  for (const m of clean.slice(open, close).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[m[1]] = m[2].trim();
  }
  return vars;
}

const shared = varsIn(tokensCss, ':root {');
const xiaotao = varsIn(tokensCss, 'body[data-theme="xiaotao"]');
const nova = varsIn(tokensCss, 'body[data-theme="nova"]');
const themes = { xiaotao, nova };

// 解析 token 值到 hex（跟随 var(--x) 一跳，足够本文件用法）
function hexOf(theme, name) {
  let v = theme[name] ?? shared[name];
  assert.ok(v, `缺 token ${name}`);
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) v = theme[ref[1]] ?? shared[ref[1]];
  assert.match(v, /^#[0-9a-f]{6}$/i, `${name} 不是纯 hex：${v}`);
  return v;
}
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('契约 §2.5 必备 token 双主题齐全', () => {
  const required = [
    '--bg', '--surface', '--surface-2', '--text', '--muted', '--accent',
    '--accent-2', '--on-accent', '--border', '--danger', '--ok', '--warn',
    '--shadow', '--radius-s', '--radius-m', '--radius-l', '--radius-xl',
    '--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6',
    '--fs-xs', '--fs-s', '--fs-m', '--fs-l', '--fs-xl', '--fs-2xl',
    '--tap', '--safe-t', '--safe-b',
  ];
  for (const name of required) {
    assert.ok(shared[name] || xiaotao[name], `小桃缺 ${name}`);
    assert.ok(shared[name] || nova[name], `Nova 缺 ${name}`);
  }
  // 双主题颜色 token 集合一致：Nova 不能少刷（旧版半数选择器未刷的病根）
  const colorKeys = (t) => Object.keys(t).filter((k) => !k.startsWith('--dur')).sort();
  assert.deepEqual(colorKeys(nova), colorKeys(xiaotao), '双主题 token 集合不一致');
});

test('设计稿锚点色原样保留在 brand/bg/text', () => {
  assert.equal(hexOf(xiaotao, '--brand').toLowerCase(), '#e8a0b4');
  assert.equal(hexOf(xiaotao, '--brand-2').toLowerCase(), '#f2c4ce');
  assert.equal(hexOf(xiaotao, '--brand-3').toLowerCase(), '#f9e3e8');
  assert.equal(hexOf(xiaotao, '--bg').toLowerCase(), '#f3f1f0');
  assert.equal(hexOf(xiaotao, '--text').toLowerCase(), '#1b1518');
  assert.equal(hexOf(nova, '--bg').toLowerCase(), '#171214'); // v1.1 澜姐墨黑
  assert.equal(hexOf(nova, '--surface-2').toLowerCase(), '#2c2126');
  assert.equal(hexOf(nova, '--brand').toLowerCase(), '#8e3350'); // 酒红
  assert.equal(hexOf(nova, '--brand-2').toLowerCase(), '#d8b078'); // 鎏金
  assert.equal(hexOf(nova, '--text').toLowerCase(), '#f3ecee');
});

test('双主题小字对比度 ≥4.5:1（WCAG AA）', () => {
  // [前景, 背景] 全部是真实会出现的小字组合
  const pairs = [
    ['--text', '--bg'], ['--text', '--surface'], ['--text', '--surface-2'],
    ['--muted', '--bg'], ['--muted', '--surface'], ['--muted', '--surface-2'],
    ['--placeholder', '--input-bg'],
    ['--accent-text', '--bg'], ['--accent-text', '--surface'],
    ['--on-accent', '--accent'], ['--on-accent', '--accent-2'],
    ['--on-accent-soft', '--accent-soft'],
    ['--hero-muted', '--brand-3'], ['--on-brand', '--brand'],
    ['--danger', '--bg'], ['--danger', '--surface'],
    ['--ok', '--bg'], ['--ok', '--surface'],
    ['--warn', '--bg'], ['--warn', '--surface'],
    ['--on-danger-soft', '--danger-soft'],
    ['--on-ok-soft', '--ok-soft'],
    ['--on-warn-soft', '--warn-soft'],
    ['--on-danger', '--danger'], ['--on-ok', '--ok'], ['--on-warn', '--warn'],
    ['--tab-inactive', '--bg'], ['--tab-active', '--bg'],
    ['--badge-text', '--badge-bg'],
    ['--bubble-me-text', '--bubble-me-solid'],
  ];
  for (const [themeName, theme] of Object.entries(themes)) {
    for (const [fg, bg] of pairs) {
      const ratio = contrast(hexOf(theme, fg), hexOf(theme, bg));
      assert.ok(ratio >= 4.5, `${themeName} ${fg} on ${bg} = ${ratio.toFixed(2)} < 4.5`);
    }
  }
});

test('非文字识别对比度 ≥3:1（输入框边界/焦点环）', () => {
  for (const [themeName, theme] of Object.entries(themes)) {
    assert.ok(contrast(hexOf(theme, '--border-strong'), hexOf(theme, '--surface')) >= 3,
      `${themeName} border-strong on surface < 3`);
    assert.ok(contrast(hexOf(theme, '--border-strong'), hexOf(theme, '--input-bg')) >= 3,
      `${themeName} border-strong on input-bg < 3`);
    assert.ok(contrast(hexOf(theme, '--focus'), hexOf(theme, '--bg')) >= 3,
      `${themeName} focus on bg < 3`);
  }
});

test('尺度纪律：字号 rem / 间距 4pt / 触控 44px / 圆角阶梯', () => {
  for (const n of ['--fs-xs', '--fs-s', '--fs-m', '--fs-l', '--fs-xl', '--fs-2xl']) {
    assert.match(shared[n], /rem$/, `${n} 必须 rem 跟随系统大字体`);
  }
  const spaces = ['--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6']
    .map((n) => parseFloat(shared[n]) * 16);
  assert.deepEqual(spaces, [4, 8, 12, 16, 20, 24]);
  assert.equal(shared['--tap'], '44px');
  const radii = ['--radius-s', '--radius-m', '--radius-l', '--radius-xl']
    .map((n) => parseFloat(shared[n]) * 16);
  assert.deepEqual(radii, [10, 14, 18, 22]);
  assert.equal(shared['--radius-pill'], '99rem');
});

test('base/motion 零硬编码颜色（hex 只许在 tokens.css）', () => {
  for (const [name, css] of [['base.css', baseCss], ['motion.css', motionCss]]) {
    const hexes = stripComments(css).match(/#[0-9a-f]{3,8}\b/gi) ?? [];
    assert.deepEqual(hexes, [], `${name} 出现硬编码颜色 ${hexes}`);
    const rgbs = stripComments(css).match(/\brgba?\s*\(/gi) ?? [];
    assert.deepEqual(rgbs, [], `${name} 出现 rgb 硬编码`);
  }
});

test('motion keyframes 只动 transform/opacity（零布局抖动）', () => {
  const clean = stripComments(motionCss);
  const blocks = clean.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?)\n\}/g);
  let count = 0;
  for (const [, name, body] of blocks) {
    count += 1;
    for (const [, prop] of body.matchAll(/([a-z-]+)\s*:/g)) {
      assert.ok(['transform', 'opacity'].includes(prop),
        `@keyframes ${name} 动了 ${prop}，违反只动 transform/opacity`);
    }
  }
  assert.ok(count >= 12, `keyframes 太少：${count}`);
});

test('转场时长 160-320ms，循环动画仅白名单', () => {
  for (const n of ['--dur-1', '--dur-2', '--dur-3']) {
    const ms = parseInt(shared[n], 10);
    assert.ok(ms >= 160 && ms <= 320, `${n}=${ms}ms 超出 160-320`);
  }
  const clean = stripComments(motionCss);
  const infinite = [...clean.matchAll(/animation:\s*([\w-]+)[^;]*infinite/g)].map((m) => m[1]);
  const allowed = new Set([
    'm-breathe', 'm-glow-pulse', 'm-shimmer-slide',
    'm-typing-bounce', 'm-caret-blink', 'm-spin', 'm-dot-pulse',
  ]);
  for (const name of infinite) {
    assert.ok(allowed.has(name), `无限循环动画 ${name} 不在白名单（禁止装饰动画抢注意力）`);
  }
  // 中央钮呼吸幅度 ≤2px
  const breathe = clean.match(/@keyframes m-breathe \{([\s\S]*?)\n\}/)[1];
  for (const [, px] of breathe.matchAll(/translateY\((-?[\d.]+)px\)/g)) {
    assert.ok(Math.abs(parseFloat(px)) <= 2, `呼吸幅度 ${px}px > 2px`);
  }
});

test('reduced-motion 双层齐全（base 全局兜底 + motion 显式终态）', () => {
  assert.match(baseCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(baseCss, /animation-iteration-count: 1 !important/);
  assert.match(motionCss, /@media \(prefers-reduced-motion: reduce\)/);
  for (const cls of ['.m-screen-enter', '.m-bubble-in', '.m-center-breathe',
    '.m-shimmer::after', '.m-typing > i', '.m-caret::after']) {
    const at = motionCss.lastIndexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(motionCss.slice(at).includes(cls), `reduced-motion 未覆盖 ${cls}`);
  }
});

test('base 无障碍基线：focus-visible / sr-only / 输入 16px 防缩放 / 滚动条隐藏', () => {
  assert.match(baseCss, /:focus-visible/);
  assert.match(baseCss, /\.sr-only/);
  assert.match(baseCss, /font-size: max\(1rem/);
  assert.match(baseCss, /scrollbar-width: none/);
  assert.match(baseCss, /\[hidden\]/);
  // 组件选择器不许进 base（布局归组件自己）
  assert.doesNotMatch(stripComments(baseCss), /\.(hero|bubble|card|tabbar|composer|screen)\b/);
});
