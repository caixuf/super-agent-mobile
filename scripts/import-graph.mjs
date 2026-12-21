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
//
// R7 条件 2/3 残口收口（registry 拼错 + 动态拼接双绿）：
// - 路径样字符串（带 /、以 .js/.mjs 结尾，如 REGISTRY 的
//   'components/settings.js'）逐条对账：不在 knownPaths（或相对
//   解析后不在）即 bad-registry 显式错误，不再当普通字符串放行
//   静默丢边。裸文件名（无 /，如文案里提 'settings.js'）不是路径
//   样，不对账——registry 值恒带目录，这是明说口径下限。
// - 动态 import 非字面量（拼接 import('./a-'+'b.js')、变量、
//   模板）一律 bad-dynamic 显式失败。唯一例外：app/assembly.js
//   的 REGISTRY 模板 import(`../${reg.file}...`)，其目标由
//   registry 路径字符串逐条对账覆盖；其它文件同形态也红。
// - 边数静默减少：path-like 字符串必入边或报错（上条），整行删
//   registry 条目由 smoke 可达性对账抓（模块变孤儿即红）。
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

/** 路径样字符串：带 /、无空格/协议、以 .js/.mjs 结尾（registry 形态）。 */
const PATH_LIKE_RE = /^(?:\.{1,2}\/)?[\w@][\w\-./@]*\.m?js$/;
export const isPathLikeModuleString = (s) =>
  s.includes('/') && !s.includes('://') && PATH_LIKE_RE.test(s);

/**
 * 扫全部动态 import( 调用点（跳过字符串/模板/注释/正则字面量，
 * 模板 ${} 内代码递归扫）。返回 [{index, argStart}]，index 为
 * import 关键字位置，argStart 为 '(' 之后位置。
 */
export function findDynamicImports(code) {
  const hits = [];
  const skipString = (i, to) => {
    const q = code[i]; i++;
    while (i < to && code[i] !== q) { if (code[i] === '\\') i++; i++; }
    return Math.min(i + 1, to);
  };
  const skipRegex = (i, to) => {
    i++; let inClass = false;
    while (i < to) {
      const c = code[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { i++; break; }
      else if (c === '\n') break;
      i++;
    }
    while (i < to && /[a-z]/i.test(code[i])) i++; // flags
    return i;
  };
  // 模板字面量：静态段收集 + ${} 内递归扫代码；返回 {end, statics}
  const scanTemplate = (i, to) => {
    const statics = []; let cur = ''; i++; // 跳过开反引号
    while (i < to) {
      const c = code[i];
      if (c === '\\') { cur += code.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { statics.push(cur); return { end: i + 1, statics }; }
      if (c === '$' && code[i + 1] === '{') {
        statics.push(cur); cur = '';
        let depth = 1; let j = i + 2;
        while (j < to && depth > 0) {
          const d = code[j];
          if (d === "'" || d === '"') { j = skipString(j, to); continue; }
          if (d === '`') { j = scanTemplate(j, to).end; continue; }
          if (d === '{') depth++;
          else if (d === '}') depth--;
          j++;
        }
        scan(i + 2, j - 1);
        i = j; continue;
      }
      cur += c; i++;
    }
    statics.push(cur);
    return { end: i, statics };
  };
  const REGEX_OK_AFTER = new Set('( ,=:[!&|?{};+-*%<>^~'.replace(' ', '').split(''));
  function scan(from, to) {
    let i = from; let prev = ''; // 上一显著字符（regex/除法判定）
    while (i < to) {
      const c = code[i]; const n = code[i + 1];
      if (c === '/' && n === '/') { while (i < to && code[i] !== '\n') i++; continue; }
      if (c === '/' && n === '*') {
        i += 2;
        while (i < to && !(code[i] === '*' && code[i + 1] === '/')) i++;
        i += 2; continue;
      }
      if (c === "'" || c === '"') { i = skipString(i, to); prev = c; continue; }
      if (c === '`') { i = scanTemplate(i, to).end; prev = '`'; continue; }
      if (c === '/' && (prev === '' || REGEX_OK_AFTER.has(prev))) {
        i = skipRegex(i, to); prev = '/'; continue;
      }
      if (c === 'i' && code.startsWith('import', i)
        && !/[\w$]/.test(code[i - 1] || '') && code[i - 1] !== '.'
        && !/[\w$]/.test(code[i + 6] || '')) {
        let j = i + 6;
        while (j < to && /\s/.test(code[j])) j++;
        if (code[j] === '(') hits.push({ index: i, argStart: j + 1 });
        prev = 't'; i += 6; continue;
      }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  scan(0, code.length);
  return { hits, scanTemplate };
}

/**
 * 动态 import 实参分类：字面量 / assembly REGISTRY 模板（唯一
 * 例外）/ 其它非字面量（拼接、变量、模板）= bad。
 */
function classifyDynamicArg(code, argStart, importerRel, scanTemplate) {
  let i = argStart;
  while (i < code.length && /\s/.test(code[i])) i++;
  const c = code[i];
  if (c === "'" || c === '"') {
    // 字面量后须直接 ) 或 ,（options）：拼接 './a'+'b' 在此判 bad
    let j = i + 1;
    while (j < code.length && code[j] !== c) { if (code[j] === '\\') j++; j++; }
    let k = j + 1;
    while (k < code.length && /\s/.test(code[k])) k++;
    if (code[k] === ')' || code[k] === ',') return 'literal';
    return 'bad';
  }
  if (c === '`') {
    const { statics } = scanTemplate(i, code.length);
    // REGISTRY 模板形态：静态头恒 '../'，其后静态段只许空或
    // ?query（retry 后缀）；目标文件由 registry 字符串对账。
    const registryShape = statics[0] === '../'
      && statics.slice(1).every(s => s === '' || s.startsWith('?'));
    if (registryShape && importerRel === 'app/assembly.js') return 'registry-template';
    return 'bad';
  }
  return 'bad';
}

/**
 * 提取代码中的模块 specifier：静态 import/export-from、副作用
 * import、动态 import 字面量，外加路径样字符串（assembly
 * REGISTRY 的 'components/home.js' 类懒加载表）。
 * 输入应为转译产物（注释已去）；字符串里恰好写了 `from './x.js'`
 * 会被当真 specifier 解析，目标不存在时 build 显式失败而非静默放行。
 * 返回 [{spec, start, end, kind, target?}]，start/end 为引号内
 * 文本跨度。kind: import | registry（knownPaths 内或相对解析命中，
 * target 为解析目标）| bad-registry（路径样但目标不存在，R7：
 * 拼错不许静默丢边）| bad-dynamic（动态 import 非字面量，R7：
 * 拼接/变量不许双绿；assembly REGISTRY 模板为唯一例外不入表）。
 * importerRel 缺省 null 时相对路径样字符串无法解析，按
 * bad-registry 报（调用方 build/smoke 恒传）。
 */
export function extractSpecifiers(code, knownPaths = new Set(), importerRel = null) {
  const found = [];
  const patterns = [
    // from 两侧须有空白：挡 ['from', 'to'] 类数组字面量误报
    /[}\w*]\s+from\s+(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*[,)]/g,
    /(?:^|[;\n}])\s*import\s+(['"])([^'"]+)\1/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) {
      const start = m.index + m[0].indexOf(m[1]) + 1;
      found.push({ spec: m[2], start, end: start + m[2].length, kind: 'import' });
    }
  }
  for (const m of code.matchAll(/(['"])([^'"\n]+)\1/g)) {
    const s = m[2];
    if (!isPathLikeModuleString(s)) continue;
    const start = m.index + 1;
    if (found.some(f => start >= f.start && start < f.end)) continue;
    if (knownPaths.has(s)) {
      found.push({ spec: s, start, end: start + s.length, kind: 'registry', target: s });
      continue;
    }
    const target = importerRel ? resolveSpecifier(importerRel, s) : null;
    if (target && (knownPaths.has(target) || target === VENDOR_ORT)) {
      found.push({ spec: s, start, end: start + s.length, kind: 'registry', target });
    } else {
      found.push({ spec: s, start, end: start + s.length, kind: 'bad-registry', target });
    }
  }
  const { hits, scanTemplate } = findDynamicImports(code);
  for (const h of hits) {
    const cls = classifyDynamicArg(code, h.argStart, importerRel, scanTemplate);
    if (cls === 'bad') {
      found.push({
        spec: code.slice(h.index, h.index + 60).split('\n')[0],
        start: h.index, end: h.index, kind: 'bad-dynamic',
      });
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
  for (const { spec, start, end, kind, target: regTarget }
    of extractSpecifiers(code, knownPaths, importerRel)) {
    if (kind === 'bad-registry') {
      errors.push(`${importerRel}: 路径样字符串目标不存在（registry 拼错？）: ${spec}`
        + `${regTarget ? `（解析为 ${regTarget}）` : ''}，不许静默丢边进包`);
      continue;
    }
    if (kind === 'bad-dynamic') {
      errors.push(`${importerRel}: 动态 import 非字面量不许进包`
        + `（拼接/变量/模板无法对账改名，唯一例外 assembly REGISTRY 模板）: ${spec}`);
      continue;
    }
    if (kind === 'registry') {
      deps.push(regTarget);
      // 裸路径样（components/x.js）原形态改名；相对形态（./x.js
      // 存变量后动态 import）改写为相对改名目标，与 import 同口径。
      edits.push([start, end, spec.startsWith('./') || spec.startsWith('../')
        ? relativeSpecifier(importerRel, renamedRel(regTarget, graphHash))
        : renamedRel(regTarget, graphHash)]);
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
export function unrewriteCode(code, graphHash, knownRenamedPaths = new Set(), importerRel = null) {
  const edits = [];
  for (const { spec, start, end, kind }
    of extractSpecifiers(code, knownRenamedPaths, importerRel)) {
    if (kind === 'bad-registry' || kind === 'bad-dynamic') continue;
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
