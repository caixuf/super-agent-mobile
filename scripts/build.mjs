import {
  cpSync, rmSync, mkdirSync, existsSync, copyFileSync, readFileSync,
  writeFileSync, readdirSync, statSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import {
  hash8, VENDOR_ORT, VENDOR_FILES, VENDOR_ENTRIES, renamedRel, rewriteSpecifiers, graphHashOf,
  registryMountErrors,
} from './import-graph.mjs';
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
// pi-agent-core 打包（2026-12-22 吸收）：唯一 import pi 的模块
// modules/pi-agent.js 用 esbuild（已声明 devDep，锁精确版本）
// bundle+tree-shaking+minify 成单文件，替换其转译产物进整图指纹；
// 其余模块保持零依赖指纹图不变。pi-ai 供应商实现/pi-coding-agent/
// Node 内置模块进 bundle 即构建失败（自定义 streamFn 接自研传输，
// pi-ai 只许 transcript/validation 小件随循环进来）。bundle 本体
// ≥200kB 同样失败（验收增量硬线）。esbuild/ pi 缺失明说失败，
// 不回退裸 specifier 进包（WebView 无 importmap 必爆）。
// 校验瘦身（2026-12-22 三席评审）：完整 pi-schema 实测占 bundle
// 55,617B/83,901B（66%），而工具 schema 只是注册表扁平子集；
// alias 把 pi-schema 与 pi-schema/formats 指到自研轻校验
// src/modules/pi-schema-lite.js（子集外关键字 fail-closed，
// tool-layer 执行前再验一遍）。pi-schema 本体进 bundle 即构建
// 失败，防 alias 失效静默胖回去。
const PI_BUNDLE_REL = 'modules/pi-agent.js';
let piBundleInfo = null;
{
  let esbuild = null;
  try { esbuild = await import('esbuild'); } catch { /* 下方失败 */ }
  if (!esbuild) { console.error('build FAIL: esbuild 缺失（已声明 devDep，先 npm install）'); process.exit(1); }
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const locked = pkg.dependencies?.['@earendil-works/pi-agent-core'];
  if (!/^\d+\.\d+\.\d+$/.test(locked || '')) {
    console.error(`build FAIL: pi-agent-core 未锁精确版本（package.json: ${locked}）`);
    process.exit(1);
  }
  let installed = null;
  try {
    installed = JSON.parse(readFileSync(
      'node_modules/@earendil-works/pi-agent-core/package.json', 'utf8')).version;
  } catch { /* 下方失败 */ }
  if (installed !== locked) {
    console.error(`build FAIL: pi-agent-core 已装 ${installed} 与锁定 ${locked} 不一致（先 npm install）`);
    process.exit(1);
  }
  let result;
  try {
    result = await esbuild.build({
      entryPoints: [`src/${PI_BUNDLE_REL}`],
      bundle: true, write: false, format: 'esm', platform: 'browser',
      target: 'es2022', minify: true, treeShaking: true, charset: 'utf8',
      legalComments: 'none', metafile: true, logLevel: 'silent',
      alias: {
        '@earendil-works/pi-schema': join(process.cwd(), 'src/modules/pi-schema-lite.js'),
        '@earendil-works/pi-schema/formats': join(process.cwd(), 'src/modules/pi-schema-lite.js'),
      },
      banner: {
        js: `/* pi-agent-core ${locked} (MIT) Copyright (c) Mario Zechner; `
          + 'see THIRD_PARTY_NOTICES.md */',
      },
    });
  } catch (e) {
    console.error('build FAIL: pi bundle 打包失败', e?.message || e);
    process.exit(1);
  }
  const bundleCode = result.outputFiles[0].text;
  const inputs = Object.keys(result.metafile.inputs);
  const banned = inputs.filter((f) => /pi-coding-agent|node_modules\/@earendil-works\/pi-schema\/|node_modules\/(openai|@anthropic-ai|@google|@aws-sdk|@smithy)\//.test(f));
  if (banned.length) {
    console.error('build FAIL: pi bundle 混入供应商实现/pi-coding-agent:', banned.join(', '));
    process.exit(1);
  }
  if (/(?:from|import\()\s*["']node:/.test(bundleCode)
    || /\bprocess\.|\bBuffer\b|\brequire\(/.test(bundleCode)) {
    console.error('build FAIL: pi bundle 含 Node 内置模块/全局引用，WebView 形态不可加载');
    process.exit(1);
  }
  if (bytes(bundleCode) >= 200_000) {
    console.error(`build FAIL: pi bundle ${bytes(bundleCode)}B ≥200kB 硬线`);
    process.exit(1);
  }
  const outInputs = Object.values(result.metafile.outputs)[0]?.inputs || {};
  const liteBytes = outInputs['src/modules/pi-schema-lite.js']?.bytesInOutput || 0;
  if (!liteBytes) {
    console.error('build FAIL: pi-schema-lite 未进 pi bundle（alias 失效？）');
    process.exit(1);
  }
  piBundleInfo = {
    bytes: bytes(bundleCode), inputs: inputs.length, version: locked, liteBytes,
  };
  jsOutputs.set(PI_BUNDLE_REL, bundleCode);
  // lite 校验只内联在 pi bundle 里，不单独进指纹图/dist（单独
  // 一份是永不加载的死重）；smoke 同口径排除并明说。
  jsOutputs.delete('modules/pi-schema-lite.js');
}
// registry mounts 静态对账（R8 工程 P3）：REGISTRY 条目互换
// （home↔me）时两模块都可达、路径都存在，旧口径 build+smoke
// 双绿、运行时进屏才爆。转译产物上核 mounts 与目标 export
// 绑定，删 dist 之前判定，互换不许出包。
{
  const mountErrors = registryMountErrors(jsOutputs);
  if (mountErrors.length) {
    for (const e of mountErrors) console.error('build FAIL:', e);
    process.exit(1);
  }
}
// vendor ort 预检（R6 条件 3）：onnxruntime-web 是已声明 dependency，
// 缺失即环境坏，明说失败——旧口径 WARN 后照常出包，embedding 的
// vendor import 指向不存在文件，等于把坏 import 打进包。模型文件
// 不进 git、hash fallback 是设计内降级，仍只 WARN（见文末）。
const ortDist = 'node_modules/onnxruntime-web/dist';
// three vendor 随仓（assets/vendor，MIT 锁版），ort 来自已声明 dependency
const vendorSrc = (f) => f.startsWith('three.') ? join('assets/vendor', f) : join(ortDist, f);
const vendorHashes = [];
for (const f of VENDOR_FILES) {
  const p = vendorSrc(f);
  if (!existsSync(p)) {
    console.error(`build FAIL: vendor 缺失 ${p}（onnxruntime-web 已声明 dependency，先 npm install）`);
    process.exit(1);
  }
  vendorHashes.push(hash8(readFileSync(p)));
}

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
// 内容 hash 文件名（R3 P2-4）：bundle 带内容指纹，Web/WebView 缓存
// 下新 HTML 不会配旧 CSS；smoke 校验文件名 hash 与内容一致。
const bundleName = `bundle.${hash8(cssMin)}.css`;

// ---- 整图指纹 + 全模块改名（R6 条件 3，假绿清零）----
// 旧口径只有入口 app.<hash>.js 带指纹，子模块裸名 URL 不变，缓存可
// 拿旧子模块配新入口。现全部 JS 模块（含入口与 vendor ort 入口）
// 改名为 name.<graphHash>.js，产物内 import/动态 import/REGISTRY
// 路径同步改写；任一源变化全部 URL 变。改写在删 dist 之前完成：
// 坏 import / 裸 specifier 在此显式失败，旧 dist 不被毁、坏包不出。
const graphHash = graphHashOf([...jsOutputs.entries()], cssMin, vendorHashes);
const knownPaths = new Set(jsOutputs.keys());
const rewritten = new Map(); // rel -> 改写后产物
let importEdges = 0;
const rewriteErrors = [];
for (const [rel, out] of jsOutputs) {
  const r = rewriteSpecifiers(out, rel, graphHash, knownPaths);
  rewritten.set(rel, r.code);
  importEdges += r.deps.length;
  rewriteErrors.push(...r.errors);
}
if (rewriteErrors.length) {
  for (const e of rewriteErrors) console.error('build FAIL:', e);
  process.exit(1);
}
const appName = renamedRel('app.js', graphHash);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('src', 'dist', { recursive: true });
cpSync('assets', 'dist/assets', { recursive: true });
// three vendor 源在 assets/vendor（随仓），产物只留 dist/vendor 一份，不双份进包
rmSync('dist/assets/vendor', { recursive: true, force: true });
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
  if (rel === 'modules/pi-schema-lite.js') {
    rmSync(join('dist', rel), { force: true }); // 只内联进 pi bundle，不单独出包
    continue;
  }
  const out = rewritten.get(rel);
  // 裸名副本（cpSync 带入）删除，只留带指纹改名文件——dist 内出现
  // 裸名模块即 smoke 红，不给缓存留旧 URL。
  rmSync(join('dist', rel), { force: true });
  const dest = join('dist', renamedRel(rel, graphHash));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, out);
  jsDistBytes += bytes(out);
}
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
  + ` -> dist ${jsDistBytes}B（typescript 去注释+diagnostics 门禁，未做变量改名 minify）入口 ${appName} 整图指纹 ${graphHash}`
  + `，${rewritten.size} 模块全改名带指纹、${importEdges} 条 import 边已改写对账`);
console.log(`pi bundle: pi-agent-core ${piBundleInfo.version} -> ${PI_BUNDLE_REL} ${piBundleInfo.bytes}B`
  + `（esbuild tree-shaking+minify，${piBundleInfo.inputs} 输入文件，无 Node 内置/供应商实现；`
  + `pi-schema 已 alias 轻校验 ${piBundleInfo.liteBytes}B，完整校验器 55,617B 不进包）`);

// 本地 embedding 运行时 + 模型（预装进 App，离线可用；模型文件不进 git）
// vendor 已在预检确认齐全：ort 入口改名带指纹（embedding 的动态
// import 已改写指向它），wasm 兄弟件由 ort 按目录固定名加载不改名。
mkdirSync('dist/vendor', { recursive: true });
for (const f of VENDOR_FILES) {
  const dest = VENDOR_ENTRIES[f]
    ? join('dist', renamedRel(VENDOR_ENTRIES[f], graphHash)) : join('dist/vendor', f);
  copyFileSync(vendorSrc(f), dest);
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
// verify-apk 进链可选段（R7）：SA_BUILD_VERIFY_APK=1 时 build 后
// 以 --require 串验 APK 证书，无工具链/APK/指纹漂移一律 build 红，
// 不许 SKIP 串链假绿。默认关（web build 不产 APK，APK 由
// capacitor/gradle 打；发布链开此段或单独 npm run verify:apk）。
if (process.env.SA_BUILD_VERIFY_APK === '1') {
  const { spawnSync } = await import('node:child_process');
  const v = spawnSync(process.execPath,
    ['scripts/verify-apk.mjs', '--require'], { stdio: 'inherit' });
  if (v.status !== 0) {
    console.error('build FAIL: verify-apk --require 未过（SA_BUILD_VERIFY_APK=1 进链段）');
    process.exit(1);
  }
}
