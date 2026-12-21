// 冒烟守门（评审 M15 扩围）：全部组件 js/css + 装配模块存在性、index.html
// 静态 CSS 引用完整且顺序确定、app.js 瘦身线、生产探针已删。src 必查；
// dist 存在时同查（npm test 不依赖先 build，build 后自动验产物）。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { auditTapTargets } from './audit-tap-targets.mjs';

const fail = msg => { console.error('smoke FAIL:', msg); process.exit(1); };

const components = readdirSync('src/components').filter(f => f.endsWith('.js')).map(f => f.slice(0, -3));
if (!components.length) fail('src/components 为空');
for (const name of components) {
  if (!existsSync(join('src/components', `${name}.css`))) fail(`组件缺 CSS: ${name}.css`);
}
const needSrc = [
  'src/index.html', 'src/style.css', 'src/app.js', 'src/api.js',
  'src/app/counts.js', 'src/app/props.js', 'src/app/assembly.js',
  'src/app/update-router.js', 'src/app/stream-coalesce.js',
  'src/styles/tokens.css', 'src/styles/base.css', 'src/styles/motion.css',
  'assets/xiaotao-card.jpg', 'assets/nova-hero.jpg',
  ...components.flatMap(n => [`src/components/${n}.js`, `src/components/${n}.css`]),
];
for (const f of needSrc) if (!existsSync(f)) fail(`missing ${f}`);

const html = readFileSync('src/index.html', 'utf8');
for (const s of ['小桃', '今日待办', 'screen-chat', 'data-theme']) {
  if (!html.includes(s)) fail(`index 缺标记 ${s}`);
}
// CSS 静态引用：每个 link 指向真文件，级联顺序 tokens 在组件之前、style.css 最后。
const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
if (!links.length) fail('index 无静态 CSS link');
for (const href of links) if (!existsSync(join('src', href))) fail(`CSS link 指向不存在文件: ${href}`);
const order = ['styles/tokens.css', 'styles/base.css', 'styles/motion.css',
  'components/primitives.css', 'components/states.css', 'components/app-shell.css'];
let last = -1;
for (const href of order) {
  const at = links.indexOf(href);
  if (at === -1) fail(`CSS link 缺 ${href}`);
  if (at < last) fail(`CSS 级联顺序错: ${href}`);
  last = at;
}
for (const name of components) {
  if (!links.includes(`components/${name}.css`)) fail(`组件 CSS 未静态引用: ${name}.css`);
}
if (links[links.length - 1] !== 'style.css') fail('style.css 应为最后一个 link（空标记）');

// app.js 瘦身线 + 生产探针（M1/M11）+ 过渡 token 已删（M2）
const appJs = readFileSync('src/app.js', 'utf8');
const appLines = appJs.split('\n').length;
if (appLines >= 120) fail(`app.js ${appLines} 行，超过装配层 <120 线`);
if (/window\.__sa\s*=/.test(appJs)) fail('window.__sa 生产探针未删');
if (/exists\(|injectCss/.test(appJs)) fail('app.js 仍有 CSS 探活注入');
// 图标单真源（R2 M4）：index 不再带 sprite，组件不引用 #i-*
if (/<symbol|#i-[a-z]/.test(html)) fail('index.html sprite 未删（图标应走 primitives 注册表）');
for (const name of components) {
  const js = readFileSync(`src/components/${name}.js`, 'utf8');
  if (/#i-[a-z]/.test(js)) fail(`${name}.js 仍引用 sprite #i-*`);
}
// 热区全扫描（R2 M13）：全部可点基类 ≥44px
const tap = auditTapTargets();
if (tap.violations.length) fail(`热区审计 ${tap.violations.length} 处 <44px:\n${tap.violations.join('\n')}`);
const styleCss = readFileSync('src/style.css', 'utf8');
if (/--[\w-]+\s*:/.test(styleCss.replace(/\/\*[\s\S]*?\*\//g, ''))) fail('style.css 仍有过渡 token 定义');

// dist 存在时验产物完整（组件改名/缺失在 build 产物里也要报）
// R2 M15：dist CSS 已合并为 bundle.css 单文件，index 只引用它
let distChecked = 0;
if (existsSync('dist/index.html')) {
  const distHtml = readFileSync('dist/index.html', 'utf8');
  if (existsSync('dist/bundle.css')) {
    if (!distHtml.includes('href="bundle.css"')) fail('dist/index 未引用 bundle.css');
    const bundle = readFileSync('dist/bundle.css', 'utf8');
    for (const marker of ['.prim-btn', '--tap', '.mem-panel', '.settings']) {
      if (!bundle.includes(marker)) fail(`bundle.css 缺 ${marker}（合并漏文件）`);
    }
    distChecked++;
  } else {
    for (const href of links) {
      if (!existsSync(join('dist', href))) fail(`dist 缺 CSS: ${href}`);
      distChecked++;
    }
  }
  for (const name of components) {
    if (!existsSync(join('dist/components', `${name}.js`))) fail(`dist 缺组件 JS: ${name}.js`);
    distChecked++;
  }
  for (const f of ['dist/app.js', 'dist/app/assembly.js', 'dist/assets/xiaotao-card.jpg', 'dist/assets/nova-hero.jpg']) {
    if (!existsSync(f)) fail(`missing ${f}`);
    distChecked++;
  }
}
console.log(`smoke PASS src ${needSrc.length} files, css links ${links.length}, app.js ${appLines} lines, tap-targets ${tap.checked} checked${distChecked ? `, dist ${distChecked} files` : ' (dist 未构建，跳过产物查)'}`);
// E2E 运行条件明说（R2 M5）：真 Chromium E2E 不进 npm test 常规门禁——
// 需先 build、需本机 Chromium、会覆写 report/integration-20261221 截图。
// 运行：npm run build && npm run test:e2e（CHROME 环境变量可指定浏览器路径）
console.log('note: E2E 不在 npm test 内；真渲染验收跑 npm run build && npm run test:e2e（需 Chromium，覆写 report 截图）');
