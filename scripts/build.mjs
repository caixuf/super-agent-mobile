import {
  cpSync, rmSync, mkdirSync, existsSync, copyFileSync, readFileSync,
  writeFileSync, readdirSync, statSync,
} from 'node:fs';
import { join } from 'node:path';
// 预检（评审 M15）：index.html 静态引用的 CSS/JS 缺一即构建失败，不把缺文件打进包。
const indexHtml = readFileSync('src/index.html', 'utf8');
const refs = [...indexHtml.matchAll(/(?:href|src)="([^"#]+\.(?:css|js))"/g)].map(m => m[1]);
for (const ref of refs) {
  if (!existsSync(join('src', ref))) { console.error('build FAIL: index 引用不存在文件', ref); process.exit(1); }
}
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('src', 'dist', { recursive: true });
cpSync('assets', 'dist/assets', { recursive: true });

// ---- CSS 合并 + minify（R2 M15，零依赖）----
// src 保持 18 条静态 link 的确定性级联（M2）；dist 按 link 顺序拼成单文件
// bundle.css 并保守 minify（去注释/压空白/去标点空格，字符串与 calc 内
// + - 两侧空格保留），index 改引用 bundle，单文件 CSS 从 dist 删除。
// JS 不 minify：仓内无声明的 minifier 依赖（仅 typescript），手写 JS 压缩
// 要正确处理正则/模板字面量风险过高；体积数字在 build 输出明说，不假装。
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
writeFileSync('dist/bundle.css', cssMin);
let distHtml = indexHtml.replace(/<link rel="stylesheet" href="[^"]+">\n?/g, '');
distHtml = distHtml.replace('</head>', '<link rel="stylesheet" href="bundle.css">\n</head>');
writeFileSync('dist/index.html', distHtml);
for (const href of cssLinks) rmSync(join('dist', href), { force: true });
const jsBytes = ['src/components', 'src/app', 'src']
  .flatMap(dir => readdirSync(dir).filter(f => f.endsWith('.js')).map(f => join(dir, f)))
  .reduce((sum, f) => sum + statSync(f).size, 0);
console.log(`css bundle: ${cssLinks.length} files ${cssRaw.length}B -> bundle.css ${cssMin.length}B `
  + `(-${Math.round((1 - cssMin.length / cssRaw.length) * 100)}%)`);
console.log(`js: ${jsBytes}B 未压缩（无声明 minifier 依赖，见上方注释）`);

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
