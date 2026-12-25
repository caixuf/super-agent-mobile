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
// R11 工程 P2 收口：条目体 file/mounts 提取与 dupKeys 同口径
// ——单遍 token 扫描跳注释/字符串/正则，注释/字符串诱饵
// （/* file:'home.js' */、note:"file:'home.js'"）不再盖真值；
// REGISTRY 定位跑剥离后文本（字符串/注释里的假 REGISTRY 不
// 算），支持 Object.freeze({...}) 包裹，定义后变异（成员赋值/
// 解构/for 头/Object.assign/defineProperty/delete/重赋值，含
// 括号/逗号表达式/unicode 转义标识符形态，R13）显式报错。
// 别名引用变异（const R=REGISTRY; R.home=...）静态不可判，
// 明说下限：守卫防重构误改，不防作者蓄意别名绕过。
// R12 工程 P2 终局：条目体深度 0 成员白名单 fail-closed——只许
// 「静态裸键/引号键: 值」（file/mounts 各恰一次，普通元数据键
// 同形态），后置 spread/计算键/getter/setter/方法简写/简写/
// unicode 转义键/__proto__ 等一切非白名单形态显式报错，不再逐
// 形态打补丁（后置成员覆盖 file/mounts 曾全绿）。file 值含反
// 斜杠转义显式报错，与 extractSpecifiers 同口径（反转义后路径
// 样但原文带反斜杠 = bad-registry，不许 dist 留未改名路径）。
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

export const hash8 = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);

/** vendor ort 入口（embedding 动态 import 的唯一 dist 外源目标）。 */
export const VENDOR_ORT = 'vendor/ort.wasm.min.mjs';
/** vendor 三件：入口改名带指纹，wasm 兄弟件由 ort 按目录名加载不改名，
 * 但三件内容哈希全进 graphHash，换 ort 版本必换全部 URL。 */
export const VENDOR_FILES = [
  'ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm',
  'three.module.min.js', 'three.core.min.js',
];
/** vendor three 入口（3D 互动页懒加载，MIT，锁版 0.180.0 本地 vendor 无 CDN）。 */
export const VENDOR_THREE = 'vendor/three.module.min.js';
/** vendor 入口文件 -> dist 相对路径（入口改名带指纹，兄弟件固定名）。 */
export const VENDOR_ENTRIES = Object.freeze({
  'ort.wasm.min.mjs': VENDOR_ORT,
  'three.module.min.js': VENDOR_THREE,
});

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
  + '|new|throw|yield|await|do|else|default)'
  + '(?:\\s|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*\\n)*$');
export const regexAfterKeyword = (code, i) =>
  REGEX_AFTER_KEYWORD_RE.test(code.slice(0, i));

/**
 * '(' 是否 if/while/for/with/catch 控制头开括号（R11）：
 * 控制头闭括号后是语句位，`if (x) /export function f()/`
 * 的 '/' 是正则不是除法——只看上一显著字符 ')' 会误判除法
 * 漏剥，伪 export 进表。关键字前不许 '.'/标识符字符
 * （obj.if(x) / b 是除法），关键字与 '(' 间可隔空白/注释。
 * 扫描器以括号栈记录，闭括号时置语句位标记。
 */
const CONTROL_PAREN_RE = new RegExp(
  '(?:^|[^\\w$.])(?:if|while|for|with|catch)'
  + '(?:\\s|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*\\n)*$');
const isControlParenOpen = (code, i) => CONTROL_PAREN_RE.test(code.slice(0, i));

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
  // '/' 在集内（R14 P3）：除法运算符后紧跟的 '/' 是正则字面量
  // 起始（a / /x;export{mountHome}/g、a / /export/*c*/{...}/g），
  // 整段剥离不看内文，分号/注释伪 export 不进表。prev 只记上一
  // 显著字符分不清「除法斜杠」与「正则收尾斜杠」，故剥完正则后
  // prev 置操作数哨兵 ')' 而非 '/'（/x/ / b 的第二斜杠是除法，
  // 不许误当正则起始吃掉后面的真 export）。
  const REGEX_OK_AFTER = new Set('( ,=:[!&|?{};+-*%<>^~/'.replace(' ', '').split(''));
  function scan(from, to) {
    let i = from; let prev = ''; // 上一显著字符（regex/除法判定）
    const parenStack = []; // 控制头括号栈（R11：闭括号后语句位正则）
    let prevControlClose = false;
    while (i < to) {
      const c = code[i]; const n = code[i + 1];
      if (c === '/' && n === '/') { while (i < to && code[i] !== '\n') i++; continue; }
      if (c === '/' && n === '*') {
        i += 2;
        while (i < to && !(code[i] === '*' && code[i + 1] === '/')) i++;
        i += 2; continue;
      }
      if (c === "'" || c === '"') {
        i = skipString(i, to); prev = c; prevControlClose = false; continue;
      }
      if (c === '`') {
        i = scanTemplate(i, to).end; prev = '`'; prevControlClose = false; continue;
      }
      if (c === '/' && !/(?:\+\+|--)\s*$/.test(code.slice(0, i))
        && (prev === '' || REGEX_OK_AFTER.has(prev) || prevControlClose
          || regexAfterKeyword(code, i))) {
        i = skipRegex(i, to); prev = ')'; prevControlClose = false; continue;
      }
      if (c === 'i' && code.startsWith('import', i)
        && !/[\w$]/.test(code[i - 1] || '') && code[i - 1] !== '.'
        && !/[\w$]/.test(code[i + 6] || '')) {
        let j = i + 6;
        while (j < to && /\s/.test(code[j])) j++;
        if (code[j] === '(') hits.push({ index: i, argStart: j + 1 });
        prev = 't'; prevControlClose = false; i += 6; continue;
      }
      if (!/\s/.test(c)) {
        if (c === '(') { parenStack.push(isControlParenOpen(code, i)); prevControlClose = false; }
        else if (c === ')') prevControlClose = parenStack.pop() || false;
        else prevControlClose = false;
        prev = c;
      }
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
  // 字符串转义反解（R12）：file:'components\/home.js' /
  // 'components/hom\u0065.js' 运行时值是真路径，但原文带反斜杠
  // 时路径样判定/改名都不认——旧口径零边零错误、dist 留未改名
  // 路径动态 import 必 404。反转义后路径样且原文带反斜杠的，
  // 在 registry file 位/相对形态一律 bad-registry 显式报错，
  // 与 registryMountErrors 条目体白名单同口径。
  const decodeEscapes = (s) => s.replace(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([\s\S]))/g,
    (_m, u8, u4, x2, ch) => (u8 || u4 || x2
      ? String.fromCodePoint(parseInt(u8 || u4 || x2, 16))
      : { n: '\n', t: '\t', r: '\r' }[ch] ?? ch));
  for (const m of code.matchAll(/(['"])([^'"\n]+)\1/g)) {
    const s = m[2];
    const unescaped = s.includes('\\') ? decodeEscapes(s) : s;
    if (!isPathLikeModuleString(unescaped)) continue;
    const start = m.index + 1;
    if (found.some(f => start >= f.start && start < f.end)) continue;
    // R8/R9 收窄：裸路径样只在 registry 文件 app/assembly.js
    // 的 file: 值位对账，文案/普通数据对象里的 'docs/guide.js'
    // 类字符串不入边不报错；相对形态是 specifier 形态，恒对账。
    // file: 与值之间可隔任意长注释（R10：回看全前缀剥注释后
    // 锚定，不设窗口上限——旧 2000 字窗口被 >2000 字注释逃逸，
    // dist 留未改名路径。锚定 $ 保证 file: 与值之间除空白/注释
    // 无其它代码；路径样字符串每文件个位数，全前缀扫描可接受）。
    const relativeShape = unescaped.startsWith('./') || unescaped.startsWith('../');
    const beforeValue = importerRel === 'app/assembly.js' && !relativeShape
      ? code.slice(0, m.index)
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ')
      : '';
    const registryPosition = importerRel === 'app/assembly.js'
      && /(?:^|[{,]\s*)(?:file|'file'|"file")\s*:\s*$/.test(beforeValue);
    if (!relativeShape && !registryPosition) continue;
    if (s.includes('\\')) {
      // 反转义后是路径样、原文带反斜杠：改名逻辑不认反斜杠，
      // 放行即 dist 留未改名路径——显式报错，不许静默丢边。
      found.push({ spec: s, start, end: start + s.length, kind: 'bad-registry', target: null });
      continue;
    }
    if (knownPaths.has(s)) {
      found.push({ spec: s, start, end: start + s.length, kind: 'registry', target: s });
      continue;
    }
    const target = importerRel ? resolveSpecifier(importerRel, s) : null;
    if (target && (knownPaths.has(target) || (target === VENDOR_ORT || target === VENDOR_THREE))) {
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
    if (!knownPaths.has(target) && target !== VENDOR_ORT && target !== VENDOR_THREE) {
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
  // '/' 入集 + 剥后 prev=')' 哨兵口径见 findDynamicImports（R14）。
  const REGEX_OK_AFTER = new Set('( ,=:[!&|?{};+-*%<>^~/'.replace(' ', '').split(''));
  let i = 0; let prev = '';
  const parenStack = []; // 控制头括号栈（R11：if/while/for 头后语句位正则）
  let prevControlClose = false;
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
      i = Math.min(i + 1, code.length); blank(a, i); prev = c;
      prevControlClose = false; continue;
    }
    if (c === '/' && !/(?:\+\+|--)\s*$/.test(code.slice(0, i))
      && (prev === '' || REGEX_OK_AFTER.has(prev) || prevControlClose
        || regexAfterKeyword(code, i))) {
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
      blank(a, i); prev = ')'; prevControlClose = false; continue;
    }
    if (c === '/' && n !== '/' && n !== '*') {
      // 除法位后正则伪 export（R12 P3）：foo() /export function
      // mountHome()/g、x /export.../、a[0] /.../、x++ /.../ 上一
      // 显著字符是 )/]/标识符/++，按除法判不剥，伪 export 进表。
      // 判别口径：同行闭合的 /.../ 段内含 export 声明形态且无
      // ';'——合法除法表达式里 export 关键字不可能出现在两斜杠
      // 之间（export 不是表达式；真 export 声明与前一除法之间
      // 必有 ';' 或换行，段扫描遇换行即无闭合），故此形态只
      // 可能是正则字面量伪装，剥之不误伤真代码。
      let j = i + 1; let inClass = false; let closed = -1;
      while (j < code.length) {
        const d = code[j];
        if (d === '\\') { j += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) { closed = j; break; }
        else if (d === '\n') break;
        j++;
      }
      if (closed > i) {
        const inner = code.slice(i + 1, closed);
        // 内文判定与 moduleExports 抓取同口径（R13 P3）：export{
        // 无空格合法 export 形态只被抓取认、内文判定漏认时，
        // foo() /export{mountHome}/g 伪 export 进表。两处正则须
        // 同步：export 后或空白+声明关键字、或直接 {/ *。双斜杠
        // 形态（a / /x;export{...}/g）已由上方正则分支整段剥离
        // （R14），不靠这里的 ';' 守卫。
        if (!inner.includes(';')
          && /\bexport(?:\s+(?:async\s+)?(?:function|const|let|var|class|default)|\s*[{*])/.test(inner)) {
          let k = closed + 1;
          while (k < code.length && /[a-z]/i.test(code[k])) k++; // flags
          blank(i, k); i = k; prev = ')'; prevControlClose = false; continue;
        }
      }
    }
    if (!/\s/.test(c)) {
      if (c === '(') { parenStack.push(isControlParenOpen(code, i)); prevControlClose = false; }
      else if (c === ')') prevControlClose = parenStack.pop() || false;
      else prevControlClose = false;
      prev = c;
    }
    i++;
  }
  return out.join('');
}

/**
 * 源码是否真 import 指定 specifier（R11 smoke 父 import 判定）：
 * 注释/字符串/模板/正则里的 `from './x.js'` 是诱饵不算——先
 * 等长剥离，在剥离文本定位 from/import 关键字，再回原串同
 * 偏移读紧跟的字符串字面量比对。覆盖静态 import/export-from、
 * 副作用 import './x.js'、动态 import('./x.js')。
 */
export function importsSpecifier(code, spec) {
  const stripped = stripLiteralsAndComments(code);
  // 关键字在剥离文本定位，间隔与 specifier 回原串读——剥离
  // 文本里字符串也是空格，\s* 会贪吃掉被抹的 specifier 本体。
  for (const m of stripped.matchAll(/\b(?:from|import)\b/g)) {
    // obj.from/import 成员不算（R12 P3：obj. from() 隔空格、
    // obj /*c*/ . from、obj\n.from 都绕过只查前一字符的旧口径；
    // 剥离文本里注释已成空格，回看跳空白找 '.'，含 ?. 与 ...）。
    let back = m.index - 1;
    while (back >= 0 && /\s/.test(stripped[back])) back--;
    if (stripped[back] === '.') continue;
    if (m[0] === 'from') {
      // 裸 from() 自定义函数调用不算 import（R13 P3）：真
      // import/export-from 的 from 前必是绑定子句（} / 标识符 /
      // *），且同语句（上一 ; 之后）内有 import/export 关键字、
      // 关键字与 from 之间只有绑定子句字符（标识符/{}/,/*，
      // 字符串名在剥离文本已成空格）。from('./x.js') 前一显著
      // 字符是 ( / = / ; 等语句位形态，子句校验不过即跳过。
      // 绑定名认 unicode 标识符（R14 P3：import 助手/café from
      // 曾被 ASCII \w 字符集假阴性判假，fail-closed 误红）：
      // 子句字符集加 \p{L}\p{M}\p{N}\p{Pc}+ZWNJ/ZWJ 与标识符
      // 转义反斜杠；from 前一显著字符按码点判（星平面绑定名
      // 尾字是代理对，单码元判会漏）。
      const backCh = back >= 0
        ? [...stripped.slice(Math.max(0, back - 1), back + 1)].pop() : '';
      if (!/[\w$}*]|\p{L}|\p{N}/u.test(backCh || '')) continue;
      const segStart = stripped.lastIndexOf(';', m.index) + 1;
      const seg = stripped.slice(segStart, m.index);
      const kw = [...seg.matchAll(/\b(?:import|export)\b/g)].pop();
      if (!kw) continue;
      if (!/^[\s\w$,{}*\\\p{L}\p{M}\p{N}\p{Pc}\u200C\u200D]*$/u
        .test(seg.slice(kw.index + kw[0].length))) continue;
    }
    let at = m.index + m[0].length;
    const skipGap = () => {
      for (;;) {
        while (at < code.length && /\s/.test(code[at])) at++;
        if (code.startsWith('//', at)) {
          while (at < code.length && code[at] !== '\n') at++;
        } else if (code.startsWith('/*', at)) {
          const end = code.indexOf('*/', at + 2);
          at = end === -1 ? code.length : end + 2;
        } else return;
      }
    };
    skipGap();
    // 括号只许动态 import(；from 后跟 ( 是函数调用不是子句。
    if (m[0] === 'import' && code[at] === '(') { at++; skipGap(); }
    const q = code[at];
    if (q !== "'" && q !== '"') continue;
    let j = at + 1; let inner = '';
    while (j < code.length && code[j] !== q) {
      if (code[j] === '\\') { inner += code[j + 1] || ''; j += 2; continue; }
      inner += code[j]; j++;
    }
    if (inner === spec) return true;
  }
  return false;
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
      const rawFrom = i;
      route = skipString();
      if (block.slice(rawFrom, i).includes('\\')) {
        // 'hom\u0065': 引号转义键运行时是 home，与裸键条目重复
        // 覆盖时对账名对不上——白名单口径显式报错（R12）。
        errors.push(`registry 路由引号键 ${block.slice(rawFrom, i)} 含转义`
          + '无法静态对账（路由键须裸键或无转义引号键），不许静默跳过');
        skipWsComments();
        if (block[i] === ':') { i++; skipValue(); }
        continue;
      }
    } else {
      const m = /^[A-Za-z_$][\w$]*/.exec(block.slice(i));
      if (!m) {
        errors.push(`registry 顶层条目形态无法解析: ${block.slice(i, i + 30).split('\n')[0]}`
          + '，不许静默跳过');
        skipValue(); continue;
      }
      route = m[0]; i += m[0].length;
      if (block[i] === '\\') {
        errors.push(`registry 路由键 ${route}\\... 含 unicode 转义`
          + '无法静态对账（路由键须裸键或无转义引号键），不许静默跳过');
        skipValue(); continue;
      }
    }
    skipWsComments();
    if (block[i] !== ':') {
      errors.push(`registry ${route}: 非「键: {file, mounts}」静态形态`
        + '（getter/方法/简写无法静态对账），不许静默跳过');
      skipValue(); continue;
    }
    i++; skipWsComments();
    // 条目级 Object.freeze({...}) 包裹同顶层口径支持（R11）
    const freeze = /^Object\s*\.\s*freeze\s*\(/.exec(block.slice(i));
    if (freeze) { i += freeze[0].length; skipWsComments(); }
    if (block[i] !== '{') {
      errors.push(`registry ${route}: 条目值非对象字面量，无法静态对账，不许静默跳过`);
      skipValue(); continue;
    }
    const from = i;
    const end = skipBalanced();
    entries.push({ route, body: block.slice(from + 1, end - 1) });
    if (freeze) { skipWsComments(); if (block[i] === ')') i++; }
  }
  return { entries, errors, topKeys };
}

/**
 * 条目体成员白名单解析（R12 工程 P2 终局，替代 R11 提取口径）：
 * 深度 0 成员只许「静态裸键/无转义引号键: 值」一种形态——
 * file/mounts 各恰一次（值须静态字面量，见 extractValue），
 * 普通元数据键同形态放行（note:"file:'x'" 类诱饵值整段跳过
 * 不盖真值，R11 口径保留）。其余一切形态显式记 memberErrors
 * fail-closed：后置 spread（...evil 可覆盖 file/mounts）、
 * 计算键（['file']:）、getter/setter（get file(){}）、方法
 * 简写（file(){}、async file(){}、*file(){}）、简写成员
 * （{file}）、unicode 转义键（fil\u0065: / 'fil\u0065':）、
 * __proto__、数字/模板键、成员间缺逗号/空成员。file 值含反
 * 斜杠转义同记 memberErrors（与 extractSpecifiers 同口径：
 * 改名逻辑不认反斜杠路径，放行即 dist 留未改名路径）。
 * 元数据值内嵌套 file/mounts 键记 nestedKeys 同报（运行时读
 * 顶层、解析若读嵌套即假绿，R11 口径保留）；值内注释/字符串/
 * 模板/正则整段跳过，诱饵不命中。
 * 返回 {file, mounts, mountsRaw, mountsResidual, dupKeys,
 * memberErrors}，调用方任一非空即整条报错。
 */
function parseRegistryEntryBody(body) {
  let file = null;
  let mounts = null;
  let mountsRaw = null;
  let mountsResidual = '';
  const keyCount = { file: 0, mounts: 0 };
  const nestedKeys = new Set();
  const memberErrors = [];
  let i = 0;
  const skipWsComments = () => {
    for (;;) {
      while (i < body.length && /\s/.test(body[i])) i++;
      if (body.startsWith('//', i)) {
        while (i < body.length && body[i] !== '\n') i++;
      } else if (body.startsWith('/*', i)) {
        const end = body.indexOf('*/', i + 2);
        i = end === -1 ? body.length : end + 2;
      } else return;
    }
  };
  const readString = () => { // 当前在引号上，返回 {value 反转义内文, escaped 原文含反斜杠}
    const q = body[i]; i++;
    let inner = '';
    let escaped = false;
    while (i < body.length && body[i] !== q) {
      if (body[i] === '\\') {
        escaped = true;
        const esc = body[i + 1] || '';
        const hex = /^\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2}))/
          .exec(body.slice(i));
        if (hex) {
          inner += String.fromCodePoint(
            parseInt(hex[1] || hex[2] || hex[3], 16));
          i += hex[0].length;
        } else {
          inner += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[esc] ?? esc;
          i += 2;
        }
        continue;
      }
      inner += body[i]; i++;
    }
    i = Math.min(i + 1, body.length);
    return { value: inner, escaped };
  };
  const skipTemplate = () => { // 当前在反引号上，${} 内平衡跳过
    i++;
    while (i < body.length) {
      if (body[i] === '\\') { i += 2; continue; }
      if (body[i] === '`') { i++; return; }
      if (body.startsWith('${', i)) {
        let d = 1; i += 2;
        while (i < body.length && d > 0) {
          const c = body[i];
          if (c === "'" || c === '"') { readString(); continue; }
          if (c === '`') { skipTemplate(); continue; }
          if (c === '{') d++;
          else if (c === '}') d--;
          i++;
        }
        continue;
      }
      i++;
    }
  };
  const skipRegex = () => { // 当前在正则开 '/' 上
    i++; let inClass = false;
    while (i < body.length) {
      const c = body[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { i++; break; }
      else if (c === '\n') break;
      i++;
    }
    while (i < body.length && /[a-z]/i.test(body[i])) i++; // flags
  };
  // '/' 入集 + 跳后 prevSig=')' 哨兵口径见 findDynamicImports（R14）。
  const REGEX_OK_AFTER = new Set('( ,=:[!&|?{};+-*%<>^~/'.replace(' ', '').split(''));
  // 跳过一个成员值（到深度 0 逗号前，不吃逗号）：字符串/模板/
  // 正则/注释整段跳，括号深度跟踪，嵌套 file/mounts 键记账。
  const skipValue = () => {
    let depth = 0;
    let prevSig = '';
    while (i < body.length) {
      const c = body[i];
      if (depth === 0 && c === ',') return;
      if (/\s/.test(c)) { i++; continue; }
      if (body.startsWith('//', i) || body.startsWith('/*', i)) {
        skipWsComments(); continue;
      }
      if (c === "'" || c === '"') {
        const keyPos = prevSig === '{' || prevSig === ',';
        const { value } = readString();
        if (depth > 0 && keyPos && (value === 'file' || value === 'mounts')) {
          const save = i;
          skipWsComments();
          if (body[i] === ':') nestedKeys.add(value);
          i = save;
        }
        prevSig = c; continue;
      }
      if (c === '`') { skipTemplate(); prevSig = '`'; continue; }
      if (c === '/' && (prevSig === '' || REGEX_OK_AFTER.has(prevSig)
        || regexAfterKeyword(body, i))) {
        skipRegex(); prevSig = ')'; continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        const name = /^[A-Za-z_$][\w$]*/.exec(body.slice(i))[0];
        const keyPos = prevSig === '{' || prevSig === ',';
        i += name.length;
        if (depth > 0 && keyPos && (name === 'file' || name === 'mounts')) {
          const save = i;
          skipWsComments();
          if (body[i] === ':') nestedKeys.add(name);
          i = save;
        }
        prevSig = name[name.length - 1]; continue;
      }
      if ('{[( '.includes(c) && c !== ' ') depth++;
      else if ('}])'.includes(c)) {
        if (depth === 0) {
          memberErrors.push(`成员值括号不平衡（多余 ${c}）`);
          i++; return;
        }
        depth--;
      }
      prevSig = c;
      i++;
    }
  };
  // file/mounts 值提取：i 在 ':' 之后。只提取首个同名键的值，
  // 重复键的值照常跳过（dupKeys 报错），不覆盖首值。
  const extractValue = (key, take) => {
    skipWsComments();
    if (key === 'file') {
      if (body[i] === "'" || body[i] === '"') {
        const { value, escaped } = readString();
        if (escaped) {
          memberErrors.push(`file 值含反斜杠转义（${value}），`
            + '改名逻辑不认反斜杠路径，与 extractSpecifiers 同口径显式报错');
        }
        if (take && file === null) file = value;
      }
      return;
    }
    // mounts
    if (body[i] !== '[') {
      const from = i;
      skipValue();
      if (take && mountsRaw === null) mountsRaw = body.slice(from, i).trim();
      return;
    }
    const from = i;
    i++; // 吃 '['
    const names = [];
    let residual = '';
    for (;;) {
      skipWsComments();
      if (i >= body.length) break;
      if (body[i] === ']') { i++; break; }
      if (body[i] === ',') { i++; continue; }
      if (body[i] === "'" || body[i] === '"') {
        names.push(readString().value); continue;
      }
      // 非字符串元素（变量/展开/模板/数字）：整段记残差报错
      const elFrom = i;
      let d = 0;
      while (i < body.length && !(d === 0 && (body[i] === ',' || body[i] === ']'))) {
        const c = body[i];
        if (c === "'" || c === '"') { readString(); continue; }
        if (c === '`') { skipTemplate(); continue; }
        if ('{[( '.includes(c) && c !== ' ') d++;
        else if ('}])'.includes(c)) { if (d === 0) break; d--; }
        i++;
      }
      residual += body.slice(elFrom, i).trim();
    }
    if (take && mounts === null) {
      mounts = names;
      mountsRaw = body.slice(from, i);
      mountsResidual = residual.replace(/[\s,]/g, '');
    }
  };
  // 「键: 值」成员的值位处理（i 在 ':' 之后）
  const memberValue = (key) => {
    if (key === '__proto__') {
      memberErrors.push('__proto__ 成员可改条目原型，无法静态对账');
      skipValue(); return;
    }
    if (key !== 'file' && key !== 'mounts') { skipValue(); return; }
    keyCount[key]++;
    extractValue(key, keyCount[key] === 1);
    skipWsComments();
    if (i < body.length && body[i] !== ',') {
      // 值后拖表达式（拼接/成员访问/三元等）：非静态字面量
      memberErrors.push(`${key} 值非静态字面量形态`
        + `（值后拖 ${body.slice(i, i + 20).split('\n')[0]}），无法静态对账`);
      skipValue();
    }
  };
  const parseMember = () => {
    const from = i;
    const snippet = () => body.slice(from, from + 30).split('\n')[0];
    if (body.startsWith('...', i)) {
      memberErrors.push(`spread 成员 ${snippet()} 可覆盖 file/mounts，`
        + '无法静态对账，不许静默跳过');
      i += 3; skipValue(); return;
    }
    if (body[i] === '[') {
      memberErrors.push(`计算键成员 ${snippet()} 可覆盖 file/mounts，`
        + '无法静态对账（键须静态裸键/引号键），不许静默跳过');
      skipValue(); return;
    }
    if (body[i] === "'" || body[i] === '"') {
      const { value: key, escaped } = readString();
      if (escaped) {
        memberErrors.push(`引号键 ${snippet()} 含转义，无法静态对账`
          + '（键须静态裸键/无转义引号键），不许静默跳过');
        skipWsComments();
        if (body[i] === ':') { i++; skipValue(); } else skipValue();
        return;
      }
      skipWsComments();
      if (body[i] !== ':') {
        memberErrors.push(`成员 ${snippet()} 非「键: 值」形态`
          + '（方法简写/getter/setter 无法静态对账），不许静默跳过');
        skipValue(); return;
      }
      i++; memberValue(key); return;
    }
    if (/[A-Za-z_$]/.test(body[i] || '')) {
      const key = /^[A-Za-z_$][\w$]*/.exec(body.slice(i))[0];
      i += key.length;
      if (body[i] === '\\') {
        memberErrors.push(`标识符键 ${snippet()} 含 unicode 转义，`
          + '无法静态对账（键须静态裸键/无转义引号键），不许静默跳过');
        skipValue(); return;
      }
      skipWsComments();
      if (body[i] !== ':') {
        const form = key === 'get' || key === 'set' ? 'getter/setter'
          : key === 'async' ? 'async 方法' : '方法简写/简写成员';
        memberErrors.push(`成员 ${snippet()} 非「键: 值」形态`
          + `（${form} 可覆盖 file/mounts，无法静态对账），不许静默跳过`);
        skipValue(); return;
      }
      i++; memberValue(key); return;
    }
    // 数字键/模板键/生成器 */私有 #/转义起头 \u0066ile 等其余形态
    memberErrors.push(`成员 ${snippet()} 非白名单形态`
      + '（只许静态裸键/引号键: 值），无法静态对账，不许静默跳过');
    skipValue();
    if (i === from) i++; // 防御：保证推进，不死循环
  };
  let needComma = false;
  for (;;) {
    skipWsComments();
    if (i >= body.length) break;
    if (body[i] === ',') {
      if (!needComma) memberErrors.push('条目体空成员/多余逗号，非白名单形态');
      i++; needComma = false; continue;
    }
    if (needComma) memberErrors.push('条目体成员间缺逗号，非白名单形态');
    parseMember();
    needComma = true;
  }
  const dupKeys = ['file', 'mounts'].filter(
    k => keyCount[k] > 1 || nestedKeys.has(k));
  return { file, mounts, mountsRaw, mountsResidual, dupKeys, memberErrors };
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
  // REGISTRY 定位跑剥离后文本（等长，偏移回原串）：注释/字符串
  // 里的假 REGISTRY = {...} 不算定义（R11 同 P2 口径）；支持
  // Object.freeze({...}) 包裹，冻结自保不再被审计误杀。
  const stripped = stripLiteralsAndComments(assembly);
  const open = /\bREGISTRY\s*=\s*(?:Object\s*\.\s*freeze\s*\(\s*)?\{/.exec(stripped);
  if (!open) return ['app/assembly.js 未解析到 REGISTRY 表，mounts 对账不许静默跳过'];
  // 定义后变异守卫（R11 P3，R12/R13 补残口）：成员赋值（含逻辑
  // 赋值 ??=/||=/&&= 与复合赋值）/Object.assign/defineProperty/
  // delete/重赋值都绕过字面量对账，显式报错；Object['assign']
  // 计算成员形态回原串同偏移读方法名判定（剥离文本里字符串已
  // 抹空），非字面量计算方法 Object[fn](REGISTRY) 无法静态
  // 对账同报 fail-closed。R13 补：解构赋值位（({home:
  // REGISTRY.home}=…)/[REGISTRY.home]=…）、for-of/in 头成员位、
  // Object/Reflect 实参位括号与逗号表达式 ((REGISTRY)/(0,
  // REGISTRY))、标识符 unicode 转义 (REGISTR\u0059/Object.
  // \u0061ssign)——剥离文本里字符串/注释/正则已抹空，残留
  // \u 转义只在标识符内，归一解码后再判（定义处本身用转义写
  // REGISTRY 则定位不到、显式报错 fail-closed）。下限明说：
  // 别名引用变异（const R=REGISTRY; R.home=…）静态不可判；
  // 守卫防重构误改与上述形态，不防作者蓄意别名绕过。__proto__
  // 路由条目/删到只剩一条 registry 单看可绿，完整性靠 smoke
  // 可达性孤儿对账兜底（home 被顶替即 home.js 变孤儿红）。
  // 读取 REGISTRY[route] 与 Object.freeze(REGISTRY)/Object
  // ['freeze'](REGISTRY) 不算变异。
  const mutationErrors = [];
  // normMap: norm 下标 -> stripped/原串下标，计算成员形态回
  // 原串读方法名字面量时偏移不漂（转义解码改变长度）。
  let norm = '';
  const normMap = [];
  {
    let last = 0;
    for (const m of stripped.matchAll(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})/g)) {
      const ch = String.fromCodePoint(parseInt(m[1] || m[2], 16));
      if (!/[\w$]/.test(ch)) continue;
      for (let k = last; k < m.index; k++) { norm += stripped[k]; normMap.push(k); }
      norm += ch; normMap.push(m.index);
      last = m.index + m[0].length;
    }
    for (let k = last; k < stripped.length; k++) { norm += stripped[k]; normMap.push(k); }
  }
  const CHAIN = String.raw`(?:\s*\.\s*[\w$]+|\s*\[[^\]]*\])+`;
  // 实参位 REGISTRY 本体/条目：裸、括号包裹、逗号表达式末项
  // （逗号只许在括号内，Object.assign(foo, REGISTRY) 是读源
  // 不算变异，不许误报）。括号嵌套认两层，更深蓄意形态下限。
  const ARG_REG = String.raw`(?:REGISTRY\b|\(\s*(?:[^()]*,\s*)?REGISTRY\b(?:${CHAIN})?\s*\)|\(\s*\(\s*(?:[^()]*,\s*)?REGISTRY\b(?:${CHAIN})?\s*\)\s*\))`;
  const memberAssign = new RegExp(
    String.raw`\bREGISTRY\s*\)*${CHAIN}\s*\)*\s*(?:\+\+|--(?![\w$])|(?:\?\?|\|\||&&|\*\*|<<|>>>|>>|[+\-*/%&|^])?=(?![=>]))`);
  // 解构赋值位：成员链后隔逗号余项/闭合 } ] 再跟 =（对象/数组
  // 字面量读 {home: REGISTRY.home} 后无 = 不误报，==/=> 排除）。
  const destructureAssign = new RegExp(
    String.raw`\bREGISTRY${CHAIN}\s*(?:,[^=;{}[\]]*?)?(?:\s*[}\]]\s*)+=(?![=>])`);
  // for-of/in 头成员位：for (REGISTRY.home of …)/for ({home:
  // REGISTRY.home} of …) 是逐轮赋值；声明头 for (const x of
  // REGISTRY.home) 是读，跳过。经典 for 头靠 memberAssign/
  // destructureAssign 抓赋值位，这里只判 of/in。for-await 头
  // 同判（R14 P3：for await (REGISTRY.home of xs) 曾漏，形态
  // 蓄意但修法一字；for 与 await 间须空白，forawait( 不是）。
  // 经典 for 读形态不误红（R14 P3）：for (x = REGISTRY.home;
  // x in obj;) 的 in 是条件运算符不是 for-in——head 含顶层
  // ';' 即经典 for，顶层 of/in 全是运算符不算目标位（初始化
  // 段 x = REGISTRY.home in obj 同理）；嵌套头里的变异
  // （初始化箭头函数内 for-of，of 在深度 >0）照抓。
  const forHeadMutate = () => {
    for (const m of norm.matchAll(/\bfor(?:\s+await)?\s*\(/g)) {
      let d = 1; let j = m.index + m[0].length;
      const start = j;
      while (j < norm.length && d > 0) {
        if (norm[j] === '(') d++;
        else if (norm[j] === ')') d--;
        j++;
      }
      const head = norm.slice(start, j - 1);
      if (/^\s*(?:await\s+)?(?:const|let|var)\b/.test(head)) continue;
      // 顶层 ';' 位置（括号/方括号/花括号深度 0，字符串/正则
      // 已剥离不含假分号）。
      const topSemis = [];
      const depthAt = new Array(head.length).fill(0);
      let depth = 0;
      for (let k = 0; k < head.length; k++) {
        depthAt[k] = depth;
        if ('([{'.includes(head[k])) depth++;
        else if (')]}'.includes(head[k])) depth--;
        else if (head[k] === ';' && depth === 0) topSemis.push(k);
      }
      // 成员链须在 of/in 之前（目标位）、两者间无顶层 ';'，且
      // of/in 不是经典 for 的顶层运算符；for (x of
      // REGISTRY.home) 成员链在源位是读，不误报。
      const chains = [...head.matchAll(
        new RegExp(String.raw`\bREGISTRY${CHAIN}`, 'g'))];
      const kws = [...head.matchAll(/\b(?:of|in)\b/g)];
      for (const chainAt of chains) {
        for (const kwAt of kws) {
          if (chainAt.index < kwAt.index
            && (depthAt[kwAt.index] > 0 || topSemis.length === 0)
            && !topSemis.some((s) => s > chainAt.index && s < kwAt.index)) {
            return true;
          }
        }
      }
    }
    return false;
  };
  const computedMutate = () => {
    const mutators = {
      Object: new Set(['assign', 'defineProperty', 'defineProperties']),
      Reflect: new Set(['set', 'defineProperty', 'deleteProperty']),
    };
    const re = new RegExp(
      String.raw`\b(Object|Reflect)\s*(?:\?\.)?\s*\[([^\]]*)\]\s*(?:\?\.)?\s*\(\s*${ARG_REG}`, 'g');
    for (const m of norm.matchAll(re)) {
      if (m[2].trim() !== '') return true; // 计算方法非字面量，不可证
      const raw = assembly.slice(
        normMap[m.index], normMap[m.index + m[0].length - 1] + 1);
      const lit = /\[\s*(['"])((?:\\.|(?!\1)[\s\S])*)\1\s*\]/.exec(raw);
      if (!lit) return true;
      const name = lit[2].replace(
        /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([\s\S]))/g,
        (_x, u8, u4, x2, ch) => (u8 || u4 || x2
          ? String.fromCodePoint(parseInt(u8 || u4 || x2, 16)) : ch));
      if (mutators[m[1]].has(name)) return true;
    }
    return false;
  };
  if (memberAssign.test(norm)
    || destructureAssign.test(norm)
    || forHeadMutate()
    || /(?<![\w$.])delete\s*\(?\s*REGISTRY\b/.test(norm)
    || /(?:\+\+|--)\s*\(?\s*REGISTRY\b/.test(norm)
    || new RegExp(String.raw`\bObject\s*(?:\?\.)?\s*\.\s*(?:assign|defineProperty|defineProperties)\s*(?:\?\.)?\s*\(\s*${ARG_REG}`)
      .test(norm)
    || new RegExp(String.raw`\bReflect\s*(?:\?\.)?\s*\.\s*(?:set|defineProperty|deleteProperty)\s*(?:\?\.)?\s*\(\s*${ARG_REG}`)
      .test(norm)
    || computedMutate()) {
    mutationErrors.push('app/assembly.js REGISTRY 定义后变异'
      + '（成员赋值/解构/for 头/Object.assign/defineProperty/delete）'
      + '无法静态对账，不许静默跳过，改表须走定义处字面量');
  }
  if ((norm.match(/\bREGISTRY\s*=(?![=>])/g) || []).length > 1) {
    mutationErrors.push('app/assembly.js REGISTRY 重赋值无法静态对账，'
      + '不许静默跳过，改表须走定义处字面量');
  }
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
  // 条目数对账只数条目解析错误（R12：变异错误计入曾伴生一条
  // 假的「条目数对账不一致」误导信息，移出计数、单独报）。
  if (parsed.length + errors.length !== topKeys) {
    errors.push(`REGISTRY 条目数对账不一致：顶层键 ${topKeys} 个，`
      + `解析条目 ${parsed.length} + 报错条目 ${errors.length}，部分条目被静默跳过不许绿`);
  }
  errors.push(...mutationErrors);
  const entries = [];
  for (const { route, body } of parsed) {
    // 条目体成员白名单解析（R12 P2，见 parseRegistryEntryBody）：
    // 非白名单成员/memberErrors、mounts 混非字符串元素、
    // file/mounts 重复/嵌套同报，整条不入对账表。
    const { file, mounts, mountsRaw, mountsResidual, dupKeys, memberErrors } =
      parseRegistryEntryBody(body);
    if (!file || !mounts || !mounts.length || mountsResidual || dupKeys.length
      || memberErrors.length) {
      errors.push(`registry ${route}: file/mounts 非静态字面量形态，无法静态对账`
        + `（file=${file || '缺'} mounts=${mountsRaw ?? '缺'}`
        + `${mountsResidual ? ` mounts 含非字符串元素: ${mountsResidual}` : ''}`
        + `${dupKeys.length ? ` 键重复/嵌套: ${dupKeys.join(',')}` : ''}`
        + `${memberErrors.length ? ` 条目体成员非白名单: ${memberErrors.join('；')}` : ''}）`);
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
