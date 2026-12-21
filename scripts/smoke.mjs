// 冒烟守门（评审 M15 扩围）：全部组件 js/css + 装配模块存在性、index.html
// 静态 CSS 引用完整且顺序确定、app.js 瘦身线、生产探针已删。
// R4 工程 P2-2：smoke 先 build 再验产物——验的永远是当前 src 的产物，
// 不验上次的陈旧 dist。SA_SMOKE_NO_BUILD=1 可跳过 build（此时仍按
// 整图指纹从 dist 现算比对，陈旧/被改产物照样红）。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { auditTapTargets } from './audit-tap-targets.mjs';

const fail = msg => { console.error('smoke FAIL:', msg); process.exit(1); };
if (process.env.SA_SMOKE_NO_BUILD !== '1') {
  const build = spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
  if (build.status !== 0) fail('build 失败（smoke 前置 build）');
}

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
if (!existsSync('dist/index.html')) fail('dist/index.html 缺失（build 未产出或被删）');
{
  const distHtml = readFileSync('dist/index.html', 'utf8');
  const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);
  // bundle/app 入口内容 hash（R3 P2-4）：文件名指纹必须与内容一致
  const bundleFile = readdirSync('dist').find(f => /^bundle\.[0-9a-f]{8}\.css$/.test(f));
  if (!bundleFile) fail('dist 缺 bundle.<hash>.css（内容指纹）');
  if (!distHtml.includes(`href="${bundleFile}"`)) fail(`dist/index 未引用 ${bundleFile}`);
  const bundleBuf = readFileSync(join('dist', bundleFile));
  if (!bundleFile.includes(hash8(bundleBuf))) fail(`${bundleFile} hash 与内容不一致`);
  const bundle = bundleBuf.toString('utf8');
  for (const marker of ['.prim-btn', '--tap', '.mem-panel', '.settings']) {
    if (!bundle.includes(marker)) fail(`${bundleFile} 缺 ${marker}（合并漏文件）`);
  }
  distChecked++;
  const appFile = readdirSync('dist').find(f => /^app\.[0-9a-f]{8}\.js$/.test(f));
  if (!appFile) fail('dist 缺 app.<hash>.js（整图指纹）');
  if (!distHtml.includes(`src="${appFile}"`)) fail(`dist/index 未引用 ${appFile}`);
  distChecked++;
  // dist JS 全量扩查（R3 M15）：src 每个 .js 都要在 dist（app.js 改 hash 名除外），
  // 含 src/modules 全部子模块，不再只查组件与 assembly。
  const walkJs = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walkJs(p) : e.name.endsWith('.js') ? [p] : [];
  });
  for (const f of walkJs('src')) {
    const rel = f.slice('src/'.length);
    if (rel === 'app.js') continue;
    if (!existsSync(join('dist', rel))) fail(`dist 缺 JS: ${rel}`);
    distChecked++;
  }
  // 整图指纹现算比对（R4 P2-1）：全部 dist JS（app.<hash>.js 按
  // app.js 计）+ bundle CSS 重算 graphHash，入口名必须与之一致——
  // 子模块被改/陈旧而入口名没变时在这里红。
  const distJs = walkJs('dist')
    .filter(f => !f.startsWith(join('dist', 'vendor')))
    .map(f => {
      let rel = f.slice('dist/'.length);
      if (/^app\.[0-9a-f]{8}\.js$/.test(rel)) rel = 'app.js';
      return [rel, readFileSync(f, 'utf8')];
    })
    .sort(([a], [b]) => a.localeCompare(b));
  const graphHash = hash8(distJs.map(([rel, out]) => `${rel}\0${out}`).join('\0')
    + '\0' + bundle);
  const appBuf = readFileSync(join('dist', appFile));
  const expectApp = `app.${hash8(Buffer.concat([appBuf, Buffer.from(`\0${graphHash}`)]))}.js`;
  if (appFile !== expectApp) {
    fail(`整图指纹不一致：入口 ${appFile}，现算应为 ${expectApp}（子模块与入口脱节）`);
  }
  for (const f of ['dist/assets/xiaotao-card.jpg', 'dist/assets/nova-hero.jpg']) {
    if (!existsSync(f)) fail(`missing ${f}`);
    distChecked++;
  }
}
console.log(`smoke PASS src ${needSrc.length} files, css links ${links.length}, app.js ${appLines} lines, tap-targets ${tap.checked} checked, dist ${distChecked} files（整图指纹现算一致）`);
// E2E 已进 npm test 常规门禁（R3）：scripts/e2e-gate.mjs 先 build 再跑
// 真 Chromium，截图隔离到 /tmp；无 Chromium 门禁红（R4，SKIP 不绿）。
console.log('note: E2E 在 npm test 链内（e2e-gate：build + Chromium 真渲染，截图 /tmp）');
