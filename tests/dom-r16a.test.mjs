// R16a 攻坚线 1 回归（滚动条隐藏 + 组件细账）：
// 全 App 滚动容器三引擎隐藏闸、边缘渐隐提示 bindScrollFade 状态机、
// switch/progress 合成层位移、reduced-motion 补全、键盘视口防抖口径。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const baseCss = read('src/styles/base.css');
const motionCss = read('src/styles/motion.css');
const cssFiles = [
  'src/styles/base.css', 'src/styles/motion.css', 'src/styles/tokens.css',
  ...readdirSync(join(root, 'src/components'))
    .filter((f) => f.endsWith('.css'))
    .map((f) => `src/components/${f}`),
];

test('R16 全局滚动条三引擎隐藏（含视口 html/body 单列）', () => {
  const clean = strip(baseCss);
  assert.match(clean, /html,\s*body,\s*\*\s*\{[^}]*scrollbar-width:\s*none/);
  assert.match(clean, /html,\s*body,\s*\*\s*\{[^}]*-ms-overflow-style:\s*none/);
  assert.match(clean,
    /html::-webkit-scrollbar,\s*body::-webkit-scrollbar,\s*\*::-webkit-scrollbar\s*\{[^}]*display:\s*none;[^}]*width:\s*0;[^}]*height:\s*0/);
});

test('R16 每个 overflow auto/scroll 容器都有本地三件套（不只靠全局）', () => {
  // 全局闸是兜底，容器本地再钉一份：个别 WebView 对 * 伪元素
  // 不生效时本地规则仍罩得住（用户首页实见滑动条的教训）。
  const missing = [];
  for (const file of cssFiles) {
    const clean = strip(read(file));
    for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const [, selector, body] = m;
      if (!/overflow(?:-[xy])?:\s*(auto|scroll)\b/.test(body)) continue;
      if (selector.includes('::-webkit-scrollbar')) continue;
      const sel = selector.trim().split(',').pop().trim();
      const hasWidth = /scrollbar-width:\s*none/.test(body);
      const hasMs = /-ms-overflow-style:\s*none/.test(body);
      const webkitRe = new RegExp(
        `${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^{]*::-webkit-scrollbar\\s*\\{[^}]*display:\\s*none`);
      if (!(hasWidth && hasMs && webkitRe.test(clean))) {
        missing.push(`${file} ${sel} width=${hasWidth} ms=${hasMs} webkit=${webkitRe.test(clean)}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('R16 边缘渐隐六态样式齐全（x/y × end/start/both）', () => {
  const clean = strip(baseCss);
  for (const axis of ['x', 'y']) {
    for (const fade of ['end', 'start', 'both']) {
      assert.match(clean, new RegExp(
        `\\[data-scroll-fade="${axis}"\\]\\[data-fade="${fade}"\\]`),
        `缺 ${axis}/${fade} 渐隐`);
    }
  }
  assert.match(clean, /mask-image:\s*linear-gradient\(to right/);
  assert.match(clean, /mask-image:\s*linear-gradient\(to bottom/);
});

test('R16 bindScrollFade 状态机：end→both→start→不可滚清空', async () => {
  const { bindScrollFade, refreshScrollFade } = await import(
    '../src/components/primitives.js');
  const listeners = {};
  const node = {
    dataset: {},
    scrollWidth: 600, clientWidth: 300, scrollLeft: 0,
    scrollHeight: 900, clientHeight: 300, scrollTop: 0,
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  bindScrollFade(node, 'x');
  await tick();
  assert.equal(node.dataset.scrollFade, 'x');
  assert.equal(node.dataset.fade, 'end'); // 在头部，尾部还有
  node.scrollLeft = 150; listeners.scroll(); await tick();
  assert.equal(node.dataset.fade, 'both');
  node.scrollLeft = 300; listeners.scroll(); await tick();
  assert.equal(node.dataset.fade, 'start'); // 到尾，只剩头部渐隐
  node.scrollWidth = 300; refreshScrollFade(node); await tick();
  assert.equal(node.dataset.fade, ''); // 滚不动不渐隐，末项不像被裁
  // 重复 bind 只刷新不叠监听
  bindScrollFade(node, 'x');
  await tick();
  assert.equal(node.dataset.fade, '');
});

test('R16 接线：chips/model-list/屏/modeBar/抽屉都绑渐隐，chat 屏除外', () => {
  // 首页 B 版：首页 chips 进抽屉，首页容器即屏容器（下方 screens 绑 y），
  // 抽屉滚动体同口径绑 y 渐隐。
  assert.match(read('src/components/memory-panel.js'), /bindScrollFade\(chips, 'x'\)/);
  assert.match(read('src/components/settings-provider.js'),
    /bindScrollFade\(modelListEl, 'y'\)/);
  const shell = read('src/components/app-shell.js');
  assert.match(shell, /bindScrollFade\(modebar, 'x'\)/);
  // 抽屉件抽出后（契约 §9.2）drawerBody 渐隐绑定在抽屉件内，同口径断言。
  assert.match(read('src/components/app-shell-drawer.js'),
    /bindScrollFade\(drawerBody, 'y'\)/);
  assert.match(shell, /r\.key !== 'chat'.*bindScrollFade\(screens\[r\.key\], 'y'\)/s);
});

test('R16 合成层：switch knob / host 进度条不 transition 布局属性', () => {
  const settings = strip(read('src/components/settings.css'));
  assert.doesNotMatch(settings, /transition:[^;]*\bleft\b/);
  assert.match(settings,
    /\.settings__switch\[data-on="true"\] \.settings__switch-knob\s*\{[^}]*transform:[^}]*translateX\(1\.4rem\)/);
  const tasksCss = strip(read('src/components/tasks.css'));
  assert.doesNotMatch(tasksCss, /transition:\s*width/);
  assert.match(tasksCss, /\.tasks__host-bar-fill\s*\{[^}]*transform-origin:\s*left/);
  assert.match(read('src/components/tasks.js'), /fill\.style\.transform = `scaleX\(/);
  // prim 基础件 box-shadow 不进 transition（逐帧重绘）
  assert.doesNotMatch(strip(read('src/components/primitives.css')),
    /transition:[^;]*box-shadow/);
});

test('R16 App 形态不露桌面 resize 柄', () => {
  for (const file of cssFiles) {
    assert.doesNotMatch(strip(read(file)), /resize:\s*(vertical|horizontal|both)/,
      `${file} 仍有 resize 柄`);
  }
});

test('R16 C13：转场方向类真接线 + 按压弹簧回弹 + reduced 补全', () => {
  const shell = read('src/components/app-shell.js');
  assert.match(shell, /m-screen-enter--from-right/);
  assert.match(shell, /m-screen-enter--from-left/);
  assert.match(shell, /e\.target !== screen/); // 子动画冒泡不误摘类
  const motion = strip(motionCss);
  assert.match(motion, /\.m-screen-enter\s*\{[^}]*will-change:\s*transform, opacity/);
  assert.match(motion, /\.m-press,[\s\S]*?transition:\s*\n?\s*transform var\(--dur-2\) var\(--ease-spring\)/);
  const reduced = motion.slice(motion.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\.m-theme-switching/);
  // 秘书屏此前无 reduced 段，只靠全局兜底
  assert.match(read('src/components/secretary.css'),
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.sec > \* \{ animation: none/);
});

test('R16 C06 键盘顶起：增量闸 + 滞回 + html 同步 --app-h', () => {
  const shell = read('src/components/app-shell.js');
  assert.match(shell, /Math\.abs\(h - lastAppH\) >= 1/);
  assert.match(shell, /kbGap > 120/);
  assert.match(shell, /kbGap < 80/);
  assert.match(shell, /document\.documentElement\.style\.setProperty\('--app-h'/);
  // 安全区：键盘弹起时 footer 底部 padding 收掉 safe-b（不双倍留白）
  assert.match(read('src/components/app-shell.css'),
    /\.phone\.is-kb-open #footerMount \{ padding-bottom: var\(--space-2\); \}/);
  // composer textarea 滚到头不串动聊天流
  assert.match(read('src/components/composer.css'),
    /\.composer__field textarea \{[^}]*overscroll-behavior: contain/);
});

test('R16 C01 token 单源：ease 回退值与 token 真值一致，无字面曲线', () => {
  const tokens = read('src/styles/tokens.css');
  const easeOut = tokens.match(/--ease-out:\s*([^;]+);/)[1].trim();
  for (const file of ['src/components/primitives.css', 'src/components/states.css']) {
    assert.ok(read(file).includes(`var(--ease-out, ${easeOut})`),
      `${file} ease 回退值与 token 不一致`);
  }
  for (const file of ['src/components/composer.css', 'src/components/chat-stream.css']) {
    assert.doesNotMatch(strip(read(file)), /cubic-bezier\(/,
      `${file} 仍有字面 cubic-bezier，应走 var(--ease-out)`);
  }
});
