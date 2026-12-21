// import 图单口径（R6 工程条件 3：假绿口径清零）：build 与 smoke 共用
// 同一份 specifier 提取 / 解析 / 改名 / 还原逻辑，不许两处各写一份漂移。
//
// 口径：dist 内每个 JS 模块（含入口 app 与 vendor ort 入口）文件名带
// 整图指纹后缀 `name.<graphHash>.js`，产物内全部相对 import / 动态
// import 字面量 / REGISTRY 路径字符串同步改写到改名目标。任一源文件
// （JS 转译产物 / CSS bundle / vendor 三件）变化 → graphHash 变 →
// 全部模块 URL 变，Web/WebView 缓存配不到旧子模块。代价是发版全量
// 缓存失效（本地包为主，可接受），换来无环依赖也能算的确定性指纹。
// smoke 用 unrewrite 还原转译产物后按同一算法现算 graphHash 对账，
// 并逐条核 import 目标在 dist 内真实存在——坏 import 在 build 预检
// 与 smoke 对账两处都红，不许双绿。
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

export const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);

/** vendor ort 入口（embedding 动态 import 的唯一 dist 外源目标）。 */
export const VENDOR_ORT = 'vendor/ort.wasm.min.mjs';
/** vendor 三件：入口改名带指纹，wasm 兄弟件由 ort 按目录名加载不改名，
 * 但三件内容哈希全进 graphHash，换 ort 版本必换全部 URL。 */
export const VENDOR_FILES = [
  'ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm',
];

/**
 * 提取代码中的模块 specifier：静态 import/export-from、副作用
 * import、动态 import 字面量，外加 knownPaths 内的路径字符串
 * （assembly REGISTRY 的 'components/home.js' 类懒加载表）。
 * 输入应为转译产物（注释已去）；字符串里恰好写了 `from './x.js'`
 * 会被当真 specifier 解析，目标不存在时 build 显式失败而非静默放行。
 * 返回 [{spec, start, end, kind}]，start/end 为引号内文本跨度。
 */
export function extractSpecifiers(code, knownPaths = new Set()) {
  const found = [];
  const patterns = [
    // from 两侧须有空白：挡 ['from', 'to'] 类数组字面量误报
    /[}\w*]\s+from\s+(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /(?:^|[;\n}])\s*import\s+(['"])([^'"]+)\1/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) {
      const start = m.index + m[0].indexOf(m[1]) + 1;
      found.push({ spec: m[2], start, end: start + m[2].length, kind: 'import' });
    }
  }
  if (knownPaths.size) {
    for (const m of code.matchAll(/(['"])([^'"\n]+\.js)\1/g)) {
      if (!knownPaths.has(m[2])) continue;
      const start = m.index + 1;
      if (found.some(f => start >= f.start && start < f.end)) continue;
      found.push({ spec: m[2], start, end: start + m[2].length, kind: 'registry' });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** 相对 specifier 解析为 src 根相对 posix 路径；裸/绝对 specifier 返回 null。 */
export function resolveSpecifier(importerRel, spec) {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const dir = posix.dirname(importerRel);
  return posix.normalize(posix.join(dir === '.' ? '' : dir, spec));
}

/** name.js -> name.<hash>.js；ort.wasm.min.mjs -> ort.wasm.min.<hash>.mjs。 */
export function renamedRel(rel, graphHash) {
  return rel.replace(/(\.[^.]+)$/, `.${graphHash}$1`);
}

/** 改名路径还原：{rel, hash}；裸名（无 8 位指纹后缀）返回 null。 */
export function unrenameRel(rel) {
  const m = /^(.*)\.([0-9a-f]{8})(\.[^.]+)$/.exec(rel);
  return m ? { rel: m[1] + m[3], hash: m[2] } : null;
}

/** importer 目录到目标的相对 specifier（恒带 ./ 或 ../ 前缀）。 */
export function relativeSpecifier(importerRel, targetRel) {
  const dir = posix.dirname(importerRel);
  const rel = posix.relative(dir === '.' ? '' : dir, targetRel);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/**
 * 改写一份转译产物：全部 specifier 指向带指纹改名目标。
 * knownPaths = 全部源模块 rel 集合；vendor ort 为唯一外源目标。
 * 返回 {code, deps:[目标rel], errors:[人话]}，errors 非空时 code 不可用，
 * 调用方必须失败（坏 import / 裸 specifier / 带 query 都不许进包）。
 */
export function rewriteSpecifiers(code, importerRel, graphHash, knownPaths) {
  const errors = [];
  const deps = [];
  const edits = [];
  for (const { spec, start, end, kind } of extractSpecifiers(code, knownPaths)) {
    if (kind === 'registry') {
      deps.push(spec);
      edits.push([start, end, renamedRel(spec, graphHash)]);
      continue;
    }
    if (spec.includes('?') || spec.includes('#')) {
      errors.push(`${importerRel}: specifier 带 query/hash 不许进包（版本走改名）: ${spec}`);
      continue;
    }
    const target = resolveSpecifier(importerRel, spec);
    if (target === null) {
      errors.push(`${importerRel}: 裸/绝对 specifier 无 importmap 兜底，不许进包: ${spec}`);
      continue;
    }
    if (!knownPaths.has(target) && target !== VENDOR_ORT) {
      errors.push(`${importerRel}: import 目标不存在: ${spec}（解析为 ${target}）`);
      continue;
    }
    deps.push(target);
    edits.push([start, end, relativeSpecifier(importerRel, renamedRel(target, graphHash))]);
  }
  let out = code;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    out = out.slice(0, start) + text + out.slice(end);
  }
  return { code: out, deps, errors };
}

/**
 * 还原改写（smoke 现算 graphHash 用）：把 specifier/registry 字符串内
 * 的 `.<graphHash>` 指纹段剥掉，得到 build 改写前的转译产物。
 * knownRenamedPaths = dist 内改名后模块 rel 集合（registry 识别用）。
 */
export function unrewriteCode(code, graphHash, knownRenamedPaths = new Set()) {
  const edits = [];
  for (const { spec, start, end } of extractSpecifiers(code, knownRenamedPaths)) {
    const bare = spec.replace(new RegExp(`\\.${graphHash}(\\.[^.]+)$`), '$1');
    if (bare !== spec) edits.push([start, end, bare]);
  }
  let out = code;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    out = out.slice(0, start) + text + out.slice(end);
  }
  return out;
}

/**
 * 整图指纹单算法：全部 JS 转译产物（rel+内容，排序）+ CSS bundle
 * 内容 + vendor 三件内容哈希。build 与 smoke 必须同调此函数。
 * entries: [[rel, code]]；vendorHashes: VENDOR_FILES 顺序的内容 hash8。
 */
export function graphHashOf(entries, cssMin, vendorHashes) {
  const sorted = [...entries].sort(([a], [b]) => a.localeCompare(b));
  return hash8(sorted.map(([rel, out]) => `${rel}\0${out}`).join('\0')
    + '\0' + cssMin + '\0' + vendorHashes.join('\0'));
}
