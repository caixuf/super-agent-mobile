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
// - 路径样字符串逐条对账：不在 knownPaths（或相对解析后不在）
//   即 bad-registry 显式错误，不再当普通字符串放行静默丢边。
//   R8 收窄误报（工程 P3），R9 再收窄：裸路径样（无 ./ ../
//   前缀，如文案里的 'docs/guide.js'）只在 registry 文件
//   app/assembly.js 的 file: 值位对账——其它文件普通数据对象
//   {file:'docs/guide.js'} 不入边不报错不改写（file: 值位本身
//   不证明是 registry 条目）。assembly 内 file: 与值间隔长
//   注释不逃逸（回看剥注释后锚定）。相对形态（'./x.js'/'../x.js'）是
//   specifier 形态（存变量后动态 import 的唯一合法来源），
//   任何文件出现都对账，文案写相对路径样仍会红，这是明说
//   口径。裸文件名（无 /，如 'settings.js'）不是路径样。
// - 动态 import 非字面量（拼接 import('./a-'+'b.js')、变量、
//   模板）一律 bad-dynamic 显式失败。唯一例外：app/assembly.js
//   的 REGISTRY 模板 import(`../${reg.file}...`)（R8：插值
//   绑死 reg.file，换变量名/任意表达式即红），其目标由
//   registry 路径字符串 + mounts 对账覆盖；其它文件同形态红。
// - registry mounts 静态对账（R8 工程 P3）：REGISTRY 每条
//   mounts 声明须与 file 目标模块的 export 表绑定（至少一个
//   mount 符号真导出，与运行时 find 语义同口径），home↔me
//   互换在 build 与 smoke 双红，不靠 E2E 兜。见
//   registryMountErrors。
// - 边数静默减少：registry/相对路径样字符串必入边或报错，
//   整行删 registry 条目由 smoke 可达性对账抓（变孤儿即红）。
// R10 工程 P2 收口：registry 对账解析完整性——引号键正常解析
// 对账，计算键/spread/无法解析的顶层条目一律显式报错，解析
// 条目数与源码顶层键数对账，不许部分条目静默跳过（互换假绿）。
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
 * '/' 前是 return/case/typeof 等关键字时其后必是正则字面量
 * （R10：return /export function mountFake()/ 伪造 export 曾因
 * 上一显著字符是字母被判除法而漏剥）。回看判定：关键字前不许
 * 是 '.'（obj.return / b 是除法）或标识符字符（xreturn 同理），
 * 关键字与 '/' 之间可隔空白/注释。
 */
const REGEX_AFTER_KEYWORD_RE = new RegExp(
  '(?:^|[^\\w$.])(?:return|case|typeof|void|delete|in|instanceof'
  + '|new|throw|yield|await|do|else)'
  + '(?:\\s|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*\\n)*$');
export const regexAfterKeyword = (code, i) =>
  REGEX_AFTER_KEYWORD_RE.test(code.slice(0, i));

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
      if (c === '/' && !/(?:\+\+|--)\s*$/.test(code.slice(0, i))
        && (prev === '' || REGEX_OK_AFTER.has(prev) || regexAfterKeyword(code, i))) {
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
    // ?query（retry 后缀），且首个插值绑死 reg.file（R8：任意
    // 变量/表达式拼路径无法与 REGISTRY 对账，不放行）；目标
    // 文件由 registry 字符串 + mounts 对账覆盖。
    const registryShape = statics[0] === '../'
      && statics.slice(1).every(s => s === '' || s.startsWith('?'))
      && /^`\.\.\/\$\{\s*reg\.file\s*\}/.test(code.slice(i, i + 40));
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
    // R8/R9 收窄：裸路径样只在 registry 文件 app/assembly.js
    // 的 file: 值位对账，文案/普通数据对象里的 'docs/guide.js'
    // 类字符串不入边不报错；相对形态是 specifier 形态，恒对账。
    // file: 与值之间可隔任意长注释（R10：回看全前缀剥注释后
    // 锚定，不设窗口上限——旧 2000 字窗口被 >2000 字注释逃逸，
    // dist 留未改名路径。锚定 $ 保证 file: 与值之间除空白/注释
    // 无其它代码；路径样字符串每文件个位数，全前缀扫描可接受）。
    const relativeShape = s.startsWith('./') || s.startsWith('../');
    const beforeValue = importerRel === 'app/assembly.js' && !relativeShape
      ? code.slice(0, m.index)
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ')
      : '';
    const registryPosition = importerRel === 'app/assembly.js'
      && /(?:^|[{,]\s*)(?:file|'file'|"file")\s*:\s*$/.test(beforeValue);
    if (!relativeShape && !registryPosition) continue;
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

/**
 * 剥注释/字符串/模板/正则字面量（等长空格保留换行，R9）：
 * 字符串里写 'export function mountFake(){}' 不算 export，
 * 不许伪造 export 表让 mounts 互换对账假绿。模板 ${} 内是
 * 表达式、写不出 export 声明，整段剥安全。正则/除法按上一
 * 显著字符判定（同 findDynamicImports 口径）。
 */
function stripLiteralsAndComments(code) {
  const out = code.split('');
  const blank = (a, b) => {
    for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  const REGEX_OK_AFTER = new Set('( ,=:[!&|?{};+-*%<>^~'.replace(' ', '').split(''));
  let i = 0; let prev = '';
  while (i < code.length) {
    const c = code[i]; const n = code[i + 1];
    if (c === '/' && n === '/') {
      const a = i; while (i < code.length && code[i] !== '\n') i++;
      blank(a, i); continue;
    }
    if (c === '/' && n === '*') {
      const a = i; i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i = Math.min(i + 2, code.length); blank(a, i); continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const a = i; i++;
      while (i < code.length && code[i] !== c) { if (code[i] === '\\') i++; i++; }
      i = Math.min(i + 1, code.length); blank(a, i); prev = c; continue;
    }
    if (c === '/' && !/(?:\+\+|--)\s*$/.test(code.slice(0, i))
      && (prev === '' || REGEX_OK_AFTER.has(prev) || regexAfterKeyword(code, i))) {
      const a = i; i++; let inClass = false;
      while (i < code.length) {
        const d = code[i];
        if (d === '\\') { i += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) { i++; break; }
        else if (d === '\n') break;
        i++;
      }
      while (i < code.length && /[a-z]/i.test(code[i])) i++;
      blank(a, i); prev = '/'; continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join('');
}

/**
 * 模块 export 表（静态）：export function/const/let/var/class 名、
 * export {a, b as c}（含 from 再导出，取导出名）、export default。
 * 先剥注释/字符串/模板/正则（R9：字符串伪 export 不算）；
 * export const 多声明符只取首名（mount 符号恒为函数声明，
 * 此为明说下限）。
 */
export function moduleExports(rawCode) {
  const code = stripLiteralsAndComments(rawCode);
  const names = new Set();
  for (const m of code.matchAll(/\bexport\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of code.matchAll(/\bexport\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  for (const m of code.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const seg = part.trim();
      if (!seg) continue;
      const as = /^[\w$]+\s+as\s+([\w$]+)$/.exec(seg);
      names.add(as ? as[1] : seg);
    }
  }
  if (/\bexport\s+default\b/.test(code)) names.add('default');
  return names;
}

/**
 * REGISTRY 顶层条目结构化解析（R10 工程 P2）：逐个顶层键解析，
 * 裸键与引号键（'home':{...}）正常入表对账；计算键
 * (['home']:{...})、spread（...{...}）、getter/方法/简写等
 * 非静态形态一律显式报错并计入顶层键数，绝不静默跳过——
 * 旧正则只认裸键，引号/计算键整条漏审，file 互换+mounts
 * 不绑定返回零错误（registry 假绿）。返回 {entries, errors,
 * topKeys}，调用方对账 entries+errors 与 topKeys。
 * 条目体内正则字面量含花括号会使平衡扫描错位并显式报错
 * （registry 条目契约只有 file/mounts，此为明说下限）。
 */
function parseRegistryEntries(block) {
  const entries = [];
  const errors = [];
  let topKeys = 0;
  let i = 0;
  const skipWsComments = () => {
    for (;;) {
      while (i < block.length && /\s/.test(block[i])) i++;
      if (block.startsWith('//', i)) {
        while (i < block.length && block[i] !== '\n') i++;
      } else if (block.startsWith('/*', i)) {
        const end = block.indexOf('*/', i + 2);
        i = end === -1 ? block.length : end + 2;
      } else return;
    }
  };
  const skipString = () => { // 当前位置在引号/反引号上，返回内文
    const q = block[i]; i++;
    let inner = '';
    while (i < block.length && block[i] !== q) {
      if (block[i] === '\\') { inner += block[i + 1] || ''; i += 2; continue; }
      if (q === '`' && block.startsWith('${', i)) {
        let d = 1; i += 2;
        while (i < block.length && d > 0) {
          if (block[i] === '{') d++;
          else if (block[i] === '}') d--;
          i++;
        }
        inner += '${}';
        continue;
      }
      inner += block[i]; i++;
    }
    i = Math.min(i + 1, block.length);
    return inner;
  };
  const skipBalanced = () => { // 当前位置在开括号上，返回闭括号后位置
    const open = block[i];
    const close = { '{': '}', '[': ']', '(': ')' }[open];
    let d = 0;
    while (i < block.length) {
      const c = block[i];
      if (c === "'" || c === '"' || c === '`') { skipString(); continue; }
      if (block.startsWith('//', i) || block.startsWith('/*', i)) {
        skipWsComments(); continue;
      }
      if (c === open) d++;
      else if (c === close) { d--; if (d === 0) { i++; return i; } }
      i++;
    }
    return i;
  };
  const skipValue = () => { // 跳到顶层逗号前（不吃逗号）
    while (i < block.length) {
      const c = block[i];
      if (c === ',') return;
      if (c === "'" || c === '"' || c === '`') { skipString(); continue; }
      if (block.startsWith('//', i) || block.startsWith('/*', i)) {
        skipWsComments(); continue;
      }
      if (c === '{' || c === '[' || c === '(') { skipBalanced(); continue; }
      i++;
    }
  };
  for (;;) {
    skipWsComments();
    if (block[i] === ',') { i++; continue; }
    if (i >= block.length) break;
    topKeys++;
    let route = null;
    if (block.startsWith('...', i)) {
      errors.push('registry spread 条目（...{...}）无法静态对账，不许静默跳过');
      i += 3; skipValue(); continue;
    }
    if (block[i] === '[') {
      const from = i; skipBalanced();
      errors.push(`registry 计算键 ${block.slice(from, i)} 无法静态对账`
        + '（路由键须裸键或引号键字面量），不许静默跳过');
      skipWsComments();
      if (block[i] === ':') { i++; skipValue(); }
      continue;
    }
    if (block[i] === "'" || block[i] === '"') {
      route = skipString();
    } else {
      const m = /^[A-Za-z_$][\w$]*/.exec(block.slice(i));
      if (!m) {
        errors.push(`registry 顶层条目形态无法解析: ${block.slice(i, i + 30).split('\n')[0]}`
          + '，不许静默跳过');
        skipValue(); continue;
      }
      route = m[0]; i += m[0].length;
    }
    skipWsComments();
    if (block[i] !== ':') {
      errors.push(`registry ${route}: 非「键: {file, mounts}」静态形态`
        + '（getter/方法/简写无法静态对账），不许静默跳过');
      skipValue(); continue;
    }
    i++; skipWsComments();
    if (block[i] !== '{') {
      errors.push(`registry ${route}: 条目值非对象字面量，无法静态对账，不许静默跳过`);
      skipValue(); continue;
    }
    const from = i;
    const end = skipBalanced();
    entries.push({ route, body: block.slice(from + 1, end - 1) });
  }
  return { entries, errors, topKeys };
}

/**
 * registry mounts 静态对账（R8 工程 P3，R10 解析完整性）：
 * app/assembly.js 的 REGISTRY 每条 {file, mounts} 须满足——
 * file 目标模块存在，且 mounts 至少一个符号在目标 export 表
 * 内（与运行时 mounts.map(find typeof function) 同口径：备选
 * 名可缺席，全缺席即装配必爆）。home↔me 互换时两条 mounts
 * 在对方模块全缺席，build 与 smoke 双红，不靠 E2E 运行时兜。
 * moduleCodes: Map<src根相对rel, 转译产物>；dist 产物 registry
 * 字符串带整图指纹，file 值先剥指纹段再对账。REGISTRY 解析
 * 为空/条目形态非静态字面量/顶层键数与解析条目数不一致
 * 一律显式错误，不静默跳过对账。
 * 返回人话错误数组，空 = 对账通过。
 */
export function registryMountErrors(moduleCodes) {
  const assembly = moduleCodes.get('app/assembly.js');
  if (assembly == null) return ['app/assembly.js 缺失，registry mounts 无法对账'];
  const open = /\bREGISTRY\s*=\s*\{/.exec(assembly);
  if (!open) return ['app/assembly.js 未解析到 REGISTRY 表，mounts 对账不许静默跳过'];
  // 平衡扫描 REGISTRY 对象体（尊重字符串/注释），不靠 \n}; 形态
  const blockStart = open.index + open[0].length;
  let depth = 1; let j = blockStart;
  while (j < assembly.length && depth > 0) {
    const c = assembly[j];
    if (c === "'" || c === '"' || c === '`') {
      j++;
      while (j < assembly.length && assembly[j] !== c) {
        if (assembly[j] === '\\') j++;
        j++;
      }
    } else if (assembly.startsWith('//', j)) {
      while (j < assembly.length && assembly[j] !== '\n') j++;
      continue;
    } else if (assembly.startsWith('/*', j)) {
      const end = assembly.indexOf('*/', j + 2);
      j = end === -1 ? assembly.length : end + 2;
      continue;
    } else if (c === '{') depth++;
    else if (c === '}') depth--;
    j++;
  }
  if (depth !== 0) return ['app/assembly.js REGISTRY 表括号不平衡，mounts 对账不许静默跳过'];
  const { entries: parsed, errors, topKeys } =
    parseRegistryEntries(assembly.slice(blockStart, j - 1));
  if (parsed.length + errors.length !== topKeys) {
    errors.push(`REGISTRY 条目数对账不一致：顶层键 ${topKeys} 个，`
      + `解析条目 ${parsed.length} + 报错条目 ${errors.length}，部分条目被静默跳过不许绿`);
  }
  const entries = [];
  for (const { route, body } of parsed) {
    // file:/mounts: 与值之间可隔注释（R9 长间隔不逃逸对账）
    const gap = String.raw`(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*`;
    const file = new RegExp(`(?:\\bfile|'file'|"file")\\s*:${gap}(['"])([^'"]+)\\1`)
      .exec(body)?.[2];
    const mountsRaw = new RegExp(`(?:\\bmounts|'mounts'|"mounts")\\s*:${gap}\\[([^\\]]*)\\]`)
      .exec(body)?.[1];
    const mounts = mountsRaw == null ? null
      : [...mountsRaw.matchAll(/(['"])([^'"]+)\1/g)].map(x => x[2]);
    // mounts 数组混非字符串元素（变量/展开）时只取字符串部分
    // 是部分解析静默跳过，同口径报错；file/mounts 键重复
    // （运行时后者胜、解析取前者）同理报错。
    const mountsResidual = mountsRaw == null ? ''
      : mountsRaw.replace(/(['"])[^'"]*\1/g, '')
        .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').replace(/[\s,]/g, '');
    const strippedBody = stripLiteralsAndComments(body);
    const dupKeys = ['file', 'mounts'].filter(k =>
      (strippedBody.match(new RegExp(`\\b${k}\\s*:`, 'g')) || []).length > 1);
    if (!file || !mounts || !mounts.length || mountsResidual || dupKeys.length) {
      errors.push(`registry ${route}: file/mounts 非静态字面量形态，无法静态对账`
        + `（file=${file || '缺'} mounts=${mountsRaw ?? '缺'}`
        + `${mountsResidual ? ` mounts 含非字符串元素: ${mountsResidual}` : ''}`
        + `${dupKeys.length ? ` 键重复/嵌套: ${dupKeys.join(',')}` : ''}）`);
      continue;
    }
    entries.push({ route, file, mounts });
  }
  if (!topKeys) {
    errors.push('REGISTRY 解析为空表，mounts 对账不许静默跳过');
  }
  const seenRoutes = new Set();
  for (const { route, file, mounts } of entries) {
    if (seenRoutes.has(route)) errors.push(`registry ${route}: 路由条目重复`);
    seenRoutes.add(route);
    const target = file.replace(/\.[0-9a-f]{8}(\.[^.]+)$/, '$1');
    const targetCode = moduleCodes.get(target);
    if (targetCode == null) {
      errors.push(`registry ${route}: file 目标不存在: ${file}`);
      continue;
    }
    const exported = moduleExports(targetCode);
    if (!mounts.some(name => exported.has(name))) {
      const mountExports = [...exported].filter(n => n.startsWith('mount'));
      errors.push(`registry ${route}: mounts [${mounts.join(', ')}] 与目标 ${file} `
        + `export 不绑定（目标导出 mount*: [${mountExports.join(', ') || '无'}]），`
        + '条目互换/拼错不许绿');
    }
  }
  return errors;
}
