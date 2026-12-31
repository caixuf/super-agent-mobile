// 冒烟守门（评审 M15 扩围）：全部组件 js/css + 装配模块存在性、index.html
// 静态 CSS 引用完整且顺序确定、app.js 瘦身线、生产探针已删。
// R4 工程 P2-2：smoke 先 build 再验产物——验的永远是当前 src 的产物，
// 不验上次的陈旧 dist。R6 条件 3：旧逃逸口 SA_SMOKE_NO_BUILD 已删
// ——它跳过 build 后指纹只是 dist 自洽，src 改了未 build 照样绿，
// 注释却写「陈旧照样红」，是假绿口径。现在设了它直接红并明说，
// 不许静默忽略装没事；smoke 永远先 build。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { auditTapTargets } from './audit-tap-targets.mjs';
import {
  hash8, VENDOR_ORT, VENDOR_FILES, VENDOR_ENTRIES, renamedRel, unrenameRel,
  extractSpecifiers, resolveSpecifier, unrewriteCode, graphHashOf,
  registryMountErrors, importsSpecifier,
} from './import-graph.mjs';

const fail = msg => { console.error('smoke FAIL:', msg); process.exit(1); };
if (process.env.SA_SMOKE_NO_BUILD) {
  fail('SA_SMOKE_NO_BUILD 已删除（R6 假绿清零）：smoke 必须先 build 验当前 src，不许拿陈旧 dist 冒充绿');
}

// 组件拆分件（R6 条件 1 settings 拆分）：与父组件共享 CSS 的子模块
// 不是独立组件，不逼它交假空 CSS；豁免须父 CSS 存在且父 JS 真
// import 它（孤儿拆分件不许豁免），它一旦有独立 CSS 必须移出豁免
// 表并静态引用。JS 存在性/dist 改名/import 对账/热区扫描照常全覆盖。
// R10 工程 P3：豁免项对应文件不存在即陈旧豁免、显式报错，不许
// continue 静默保留（账面不净且下次同名文件会被误豁免）。此账面
// 检查在 build 前 fail-fast（不验 dist，无陈旧产物假绿面）。
const SUBMODULES = new Map([
  ['settings-provider', 'settings'],
  ['settings-backup', 'settings'],
  // 贴贴包插件包区共享 settings.css（2026-12-24），同口径豁免。
  ['settings-plugin-pack', 'settings'],
  ['settings-config', 'settings'],
  ['connect-sections', 'connect'],
  // R14 架构 P3 抽件：只读视图共享件无 DOM/CSS，父件 connect
  // 真 import+再导出，口径同上（有独立 CSS 须移出豁免）。
  ['read-only-view', 'connect'],
  // R16 集成收口抽件（契约 §9.2）：抽屉件共享父 CSS app-shell.css，
  // 父件 app-shell 真 import，口径同上。
  ['app-shell-drawer', 'app-shell'],
]);
const allComponentJs = readdirSync('src/components')
  .filter(f => f.endsWith('.js')).map(f => f.slice(0, -3));
for (const sub of SUBMODULES.keys()) {
  if (!allComponentJs.includes(sub)) {
    fail(`SUBMODULES 豁免陈旧：${sub}.js 不存在，豁免项须移出豁免表，不许静默保留`);
  }
}
{
  const build = spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
  if (build.status !== 0) fail('build 失败（smoke 前置 build）');
}
const components = allComponentJs.filter(n => !SUBMODULES.has(n));
if (!components.length) fail('src/components 为空');
for (const name of components) {
  if (!existsSync(join('src/components', `${name}.css`))) fail(`组件缺 CSS: ${name}.css`);
}
for (const [sub, parent] of SUBMODULES) {
  if (existsSync(join('src/components', `${sub}.css`))) {
    fail(`${sub} 已有独立 CSS，应移出 smoke SUBMODULES 豁免并静态引用`);
  }
  if (!existsSync(join('src/components', `${parent}.css`))) {
    fail(`拆分件 ${sub} 的父组件缺 CSS: ${parent}.css`);
  }
  const parentJs = readFileSync(join('src/components', `${parent}.js`), 'utf8');
  // 真 import 语句判定（R11：剥注释/字符串/模板/正则后定位
  // from/import 关键字再读真 specifier，注释/字符串诱饵
  // `// from './x.js'` 不算 import；R12：obj. from() 成员空格
  // 形态回看跳空白判 '.' 同不算；dist 可达性对账仍是兜底）。
  if (!importsSpecifier(parentJs, `./${sub}.js`)) {
    fail(`拆分件 ${sub} 未被 ${parent}.js import，孤儿件不许豁免`);
  }
}
const needSrc = [
  'src/index.html', 'src/style.css', 'src/app.js', 'src/api.js',
  'src/app/counts.js', 'src/app/props.js', 'src/app/assembly.js',
  'src/app/update-router.js', 'src/app/stream-coalesce.js',
  'src/styles/tokens.css', 'src/styles/base.css', 'src/styles/motion.css',
  'assets/xiaotao-card.jpg', 'assets/nova-hero.jpg',
  ...components.flatMap(n => [`src/components/${n}.js`, `src/components/${n}.css`]),
  ...allComponentJs.filter(n => SUBMODULES.has(n)).map(n => `src/components/${n}.js`),
];
for (const f of needSrc) if (!existsSync(f)) fail(`missing ${f}`);

const html = readFileSync('src/index.html', 'utf8');
for (const s of ['小桃', '日程提醒'  /* 微信式改版：今日待办屏改名日程提醒服务号 */, 'screen-chat', 'data-theme']) {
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
for (const name of allComponentJs) {
  const js = readFileSync(`src/components/${name}.js`, 'utf8');
  if (/#i-[a-z]/.test(js)) fail(`${name}.js 仍引用 sprite #i-*`);
}
// 热区全扫描（R2 M13）：全部可点基类 ≥44px
const tap = auditTapTargets();
if (tap.violations.length) fail(`热区审计 ${tap.violations.length} 处 <44px:\n${tap.violations.join('\n')}`);
const styleCss = readFileSync('src/style.css', 'utf8');
if (/--[\w-]+\s*:/.test(styleCss.replace(/\/\*[\s\S]*?\*\//g, ''))) fail('style.css 仍有过渡 token 定义');

// dist 产物对账（R6 条件 3）：全部模块改名带整图指纹，import 目标
// 逐条核存在，graphHash 从 dist 还原现算——坏 import / 裸名子模块 /
// 被改产物在这里红，不许 build+smoke 双绿放行。
let distChecked = 0;
let importChecked = 0;
let moduleCount = 0;
if (!existsSync('dist/index.html')) fail('dist/index.html 缺失（build 未产出或被删）');
{
  const distHtml = readFileSync('dist/index.html', 'utf8');
  // bundle 内容 hash（R3 P2-4）：文件名指纹必须与内容一致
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
  const graphHash = unrenameRel(appFile).hash;
  distChecked++;

  const walkJs = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walkJs(p) : e.name.endsWith('.js') ? [p] : [];
  });
  // src 每个 .js 都要在 dist 以改名形态存在，裸名副本不许残留
  // （裸名 URL 是缓存配旧子模块的入口）。唯一例外
  // modules/pi-schema-lite.js：构建 alias 内联进 pi bundle，
  // 不单独出包（build 同口径，单独一份是死重）。
  const srcRels = walkJs('src').map(f => f.slice('src/'.length))
    .filter(rel => rel !== 'modules/pi-schema-lite.js');
  if (existsSync('dist/modules/pi-schema-lite.js')
    || readdirSync('dist/modules').some(f => f.startsWith('pi-schema-lite.'))) {
    fail('dist 不许单独出 pi-schema-lite（只许内联进 pi bundle）');
  }
  for (const rel of srcRels) {
    if (!existsSync(join('dist', renamedRel(rel, graphHash)))) {
      fail(`dist 缺改名 JS: ${renamedRel(rel, graphHash)}（源 ${rel}）`);
    }
    if (existsSync(join('dist', rel))) fail(`dist 残留裸名 JS: ${rel}（子模块不许裸名 URL）`);
    distChecked++;
  }
  // dist 内全部 JS（vendor 兄弟件除外）必须同指纹改名，无裸名、无异指纹
  const distJs = walkJs('dist').filter(f => !f.startsWith(join('dist', 'vendor')));
  const renamedPaths = new Set();
  const entries = [];
  for (const f of distJs) {
    const rel = f.slice('dist/'.length);
    const un = unrenameRel(rel);
    if (!un) fail(`dist 裸名 JS 不许存在: ${rel}`);
    if (un.hash !== graphHash) fail(`dist JS 指纹不一致: ${rel}（整图应为 ${graphHash}）`);
    renamedPaths.add(rel);
    entries.push([un.rel, readFileSync(f, 'utf8'), rel]);
  }
  if (entries.length !== srcRels.length) {
    fail(`dist JS 数 ${entries.length} 与 src ${srcRels.length} 不一致（多/漏模块）`);
  }
  // registry mounts 对账（R8 工程 P3）：build 已核 src 转译产物，
  // 此处在 dist 产物上再核一遍（registry 字符串带指纹，函数内
  // 剥指纹对账）——产物被改/互换条目混进 dist 同样红。
  {
    const mountErrors = registryMountErrors(
      new Map(entries.map(([rel, code]) => [rel, code])));
    if (mountErrors.length) fail(mountErrors.join('\n'));
  }
  // vendor 三件：ort 入口改名带指纹，兄弟件固定名；内容哈希进整图
  const vendorHashes = [];
  for (const f of VENDOR_FILES) {
    const rel = VENDOR_ENTRIES[f] ? renamedRel(VENDOR_ENTRIES[f], graphHash) : `vendor/${f}`;
    if (!existsSync(join('dist', rel))) fail(`dist 缺 vendor: ${rel}`);
    vendorHashes.push(hash8(readFileSync(join('dist', rel))));
    distChecked++;
  }
  // import 目标存在性逐条对账：specifier 必须带同指纹、解析目标
  // 必须在 dist 真实存在；registry 路径字符串同查。坏 import 红。
  // R7/R8：registry/相对路径样字符串拼错（bad-registry，裸路径
  // 文案已收窄不对账）/动态 import 非字面量（bad-dynamic）在此
  // 同红，不许 build 漏了 smoke 还绿；边逐条
  // 入图做可达性对账，整行删 registry 使模块变孤儿也红（边数
  // 静默减少不许只靠数字变小没人报）。
  const edgeGraph = new Map(entries.map(([rel]) => [rel, new Set()]));
  for (const [srcRel, code, rel] of entries) {
    for (const { spec, kind, target: regTarget }
      of extractSpecifiers(code, renamedPaths, srcRel)) {
      if (kind === 'bad-registry') {
        fail(`${rel}: 路径样字符串目标不存在（registry 拼错？）: ${spec}，边静默丢失不许绿`);
      }
      if (kind === 'bad-dynamic') {
        fail(`${rel}: 动态 import 非字面量不许进 dist（拼接/变量/模板）: ${spec}`);
      }
      importChecked++;
      if (kind === 'registry') {
        const target = regTarget || spec;
        if (!existsSync(join('dist', target))) fail(`${rel}: registry 目标不存在: ${spec}`);
        const un = unrenameRel(target);
        if (!un || un.hash !== graphHash) {
          fail(`${rel}: registry 未带整图指纹 ${graphHash}: ${spec}`);
        }
        edgeGraph.get(srcRel).add(un.rel);
        continue;
      }
      const target = resolveSpecifier(rel, spec);
      if (target === null) fail(`${rel}: 裸/绝对 specifier 不许进 dist: ${spec}`);
      const un = unrenameRel(target);
      if (!un || un.hash !== graphHash) {
        fail(`${rel}: import 未带整图指纹 ${graphHash}: ${spec}`);
      }
      if (!existsSync(join('dist', target))) {
        fail(`${rel}: import 目标不存在: ${spec}（解析为 ${target}）`);
      }
      if (edgeGraph.has(un.rel)) edgeGraph.get(srcRel).add(un.rel);
    }
  }
  {
    const seen = new Set(['app.js']);
    const queue = ['app.js'];
    while (queue.length) {
      for (const dep of edgeGraph.get(queue.pop()) || []) {
        if (!seen.has(dep)) { seen.add(dep); queue.push(dep); }
      }
    }
    moduleCount = entries.length;
    const orphans = entries.map(([rel]) => rel).filter(rel => !seen.has(rel));
    if (orphans.length) {
      fail(`dist 模块不可达（registry 条目被删/边静默减少？）: ${orphans.join(', ')}`);
    }
  }
  // 整图指纹现算比对：dist 产物还原改写后按 build 同算法重算，
  // 与文件名指纹不一致即子模块被改/陈旧/与入口脱节。
  const restored = entries.map(([rel, code]) => [rel, unrewriteCode(code, graphHash, renamedPaths, rel)]);
  const recomputed = graphHashOf(restored, bundle, vendorHashes);
  if (recomputed !== graphHash) {
    fail(`整图指纹不一致：文件名 ${graphHash}，dist 现算 ${recomputed}（子模块与入口脱节）`);
  }
  for (const f of ['dist/assets/xiaotao-card.jpg', 'dist/assets/nova-hero.jpg']) {
    if (!existsSync(f)) fail(`missing ${f}`);
    distChecked++;
  }
}
console.log(`smoke PASS src ${needSrc.length} files, css links ${links.length}, app.js ${appLines} lines, tap-targets ${tap.checked} checked, dist ${distChecked} files, import ${importChecked} 边对账存在（全模块改名带指纹、整图现算一致、${moduleCount} 模块全可达）`);
// E2E 已进 npm test 常规门禁（R3）：scripts/e2e-gate.mjs 先 build 再跑
// 真 Chromium，截图隔离到 /tmp；无 Chromium 门禁红（R4，SKIP 不绿）。
console.log('note: E2E 在 npm test 链内（e2e-gate：build + Chromium 真渲染，截图 /tmp）');
