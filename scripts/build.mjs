import {
  cpSync, rmSync, mkdirSync, existsSync, copyFileSync, readFileSync,
  writeFileSync, readdirSync, statSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);
const bytes = (s) => Buffer.byteLength(s, 'utf8');
// 预检（评审 M15）：index.html 静态引用的 CSS/JS 缺一即构建失败，不把缺文件打进包。
const indexHtml = readFileSync('src/index.html', 'utf8');
const refs = [...indexHtml.matchAll(/(?:href|src)="([^"#]+\.(?:css|js))"/g)].map(m => m[1]);
for (const ref of refs) {
  if (!existsSync(join('src', ref))) { console.error('build FAIL: index 引用不存在文件', ref); process.exit(1); }
}
// JS 预转译（R4 工程 P2-4）：diagnostics 有错即 build 失败，且在删
// dist 之前判定——语法坏的懒加载屏不许打进包等用户点进去才爆。
// typescript 是已声明 devDep，缺失即环境坏，明说失败不回退原样拷贝。
function walkJsEarly(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walkJsEarly(p) : e.name.endsWith('.js') ? [p] : [];
  });
}
let ts = null;
try { ts = (await import('typescript')).default; } catch { /* 下方失败 */ }
if (!ts) { console.error('build FAIL: typescript 缺失（已声明 devDep，先 npm install）'); process.exit(1); }
const jsOutputs = new Map(); // rel -> transpiled
for (const f of walkJsEarly('src')) {
  const rel = f.slice('src/'.length);
  const result = ts.transpileModule(readFileSync(f, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
      removeComments: true,
    },
    reportDiagnostics: true,
    fileName: rel,
  });
  const diags = (result.diagnostics || [])
    .filter(d => d.category === ts.DiagnosticCategory.Error);
  if (diags.length) {
    for (const d of diags) {
      console.error(`build FAIL: ${rel}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
    }
    process.exit(1);
  }
  jsOutputs.set(rel, result.outputText);
}
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('src', 'dist', { recursive: true });
cpSync('assets', 'dist/assets', { recursive: true });

// ---- CSS 合并 + minify（R2 M15，零依赖）----
// src 保持 18 条静态 link 的确定性级联（M2）；dist 按 link 顺序拼成单文件
// bundle.css 并保守 minify（去注释/压空白/去标点空格，字符串与 calc 内
// + - 两侧空格保留），index 改引用 bundle，单文件 CSS 从 dist 删除。
// JS：用已声明 typescript 去注释（见下方），不做变量改名 minify——
// 仓内无声明的 minifier 依赖，手写压缩处理正则/模板字面量风险过高；
// 体积数字在 build 输出按字节全量明说（含 modules），不假装。
function minifyCss(css) {
  const parts = css.split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g);
  return parts.map((part, i) => {
    if (i % 2 === 1) return part; // 字符串原样
    return part
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      // 冒号前空格保留（.sec :where 是后代选择器，删了语义就变）；只去冒号后空格
      .replace(/\s*([{};,>~])\s*/g, '$1')
      .replace(/:\s+/g, ':')
      .replace(/;}/g, '}')
      .trim();
  }).join('');
}
const cssLinks = [...indexHtml.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
const cssRaw = cssLinks.map(href => readFileSync(join('src', href), 'utf8')).join('\n');
const cssMin = minifyCss(cssRaw);
// 内容 hash 文件名（R3 P2-4）：bundle/app 入口带指纹，Web/WebView 缓存
// 下新 HTML 不会配旧 CSS/JS；smoke 校验文件名 hash 与内容一致。
const bundleName = `bundle.${hash8(cssMin)}.css`;
writeFileSync(join('dist', bundleName), cssMin);
let distHtml = indexHtml.replace(/<link rel="stylesheet" href="[^"]+">\n?/g, '');
distHtml = distHtml.replace('</head>', `<link rel="stylesheet" href="${bundleName}">\n</head>`);
for (const href of cssLinks) rmSync(join('dist', href), { force: true });

// ---- JS 体积口径（R3 P2-3）：递归全量含 src/modules，字节非字符 ----
// 压缩：零新增依赖，用已声明 devDep typescript 的 transpile 去注释
// （语义保持，约 -12%）；typescript 缺失时明说回退原样拷贝，不假装压缩。
// 真 minify（变量改名/空白折叠）无声明依赖，手写风险过高，明说不做。
function walkJs(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walkJs(p) : e.name.endsWith('.js') ? [p] : [];
  });
}
const srcJs = walkJs('src');
const jsRawBytes = srcJs.reduce((sum, f) => sum + statSync(f).size, 0);
const jsByArea = {};
for (const f of srcJs) {
  const area = f.startsWith(join('src', 'modules')) ? 'modules'
    : f.startsWith(join('src', 'components')) ? 'components'
    : f.startsWith(join('src', 'app')) ? 'app' : 'top';
  jsByArea[area] = (jsByArea[area] || 0) + statSync(f).size;
}
let jsDistBytes = 0;
for (const f of srcJs) {
  const rel = f.slice('src/'.length);
  const out = jsOutputs.get(rel);
  writeFileSync(join('dist', rel), out);
  jsDistBytes += bytes(out);
}
// 整图指纹（R4 工程 P2-1）：全部 JS 转译产物 + CSS bundle 的内容
// 哈希编进入口文件名——只改子模块时 app 名与 index 必变，Web/WebView
// 缓存不会拿旧子模块配新入口。smoke 按同一算法从 dist 现算比对。
const graphHash = hash8([...jsOutputs.entries()].sort(([a], [b]) => a.localeCompare(b))
  .map(([rel, out]) => `${rel}\0${out}`).join('\0') + '\0' + cssMin);
const appOut = readFileSync('dist/app.js');
const appName = `app.${hash8(Buffer.concat([appOut, Buffer.from(`\0${graphHash}`)]))}.js`;
writeFileSync(join('dist', appName), appOut);
rmSync('dist/app.js', { force: true });
distHtml = distHtml.replace('src="app.js"', `src="${appName}"`);
writeFileSync('dist/index.html', distHtml);
// 清空目录残留（dist/styles 等 CSS 删空后）
(function pruneEmpty(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) pruneEmpty(join(dir, e.name));
  }
  if (dir !== 'dist' && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
})('dist');
console.log(`css bundle: ${cssLinks.length} files ${bytes(cssRaw)}B -> ${bundleName} ${bytes(cssMin)}B `
  + `(-${Math.round((1 - bytes(cssMin) / bytes(cssRaw)) * 100)}%)`);
console.log(`js: src 全量 ${jsRawBytes}B（modules ${jsByArea.modules || 0}B / components ${jsByArea.components || 0}B / app ${jsByArea.app || 0}B / top ${jsByArea.top || 0}B）`
  + ` -> dist ${jsDistBytes}B（typescript 去注释+diagnostics 门禁，未做变量改名 minify）入口 ${appName} 整图指纹 ${graphHash}`);

// 本地 embedding 运行时 + 模型（预装进 App，离线可用；模型文件不进 git）
const ortDist = 'node_modules/onnxruntime-web/dist';
if (existsSync(ortDist)) {
  mkdirSync('dist/vendor', { recursive: true });
  for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
    copyFileSync(`${ortDist}/${f}`, `dist/vendor/${f}`);
}
const model = 'models/bge-small-zh-v1.5/onnx/model_quantized.onnx';
if (existsSync(model)) {
  mkdirSync('dist/models', { recursive: true });
  copyFileSync(model, 'dist/models/model_quantized.onnx');
  copyFileSync('models/bge-small-zh-v1.5/vocab.txt', 'dist/models/vocab.txt');
  console.log('embedding model bundled (24MB)');
} else {
  console.log('WARN embedding model missing, hash fallback only');
}
console.log('build ok -> dist/');
