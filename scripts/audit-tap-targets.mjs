// 热区审计（评审 M13 + R3/R4/R6 扩审）：静态扫描全部组件 CSS 的可点
// 元素，断言热区 ≥ --tap(44px)。
// - 基类：cursor:pointer 或类名交互尾缀（含 button/btn/link/item/card
//   等未知尾缀）→ 有效高度（min-height/height/padding+行高）须 ≥44；
// - 覆盖规则（后代组合 / --修饰 / @media/@supports/@layer/@container
//   内 / 伪类态 / :where/:is 包裹 / 通配符 / 后代属性选择器）：只要
//   声明了 height/min-height/width/min-width 且 <44 即违规；
// - width 维度同审；max-height/max-width 封顶 <44 违规；
// - 尺寸求值（R6）：calc/min/max/clamp 四则、pt/pc/in/cm/mm、
//   vh/vw（按参考视口 390x844 折算）、var() 解析同文件自定义属性，
//   --tap 只认精确名（--tap-small 不是 44，未知 var 尺寸不可证即
//   违规）；含 % 的尺寸依赖父级，静态不可判，不算违规也不算达标证；
// - 收缩因子（R6）：transform scale/scaleX/scaleY/matrix、独立
//   scale 属性、zoom 静态缩小把热区压到 <44 即违规（:active/:hover/
//   :focus 瞬态反馈不算）；
// - min-height:0/min-width:0 是布局重置（flex 收缩/通配符 .connect > *），
//   不按缩小判；真渲染窄于 44 由量测兜底。其它 <44 尺寸照抓。
// 口径诚实下限：静态 CSS 审计抓声明层缩小；运行时 JS 注入样式、
// 继承/级联最终计算值、% 父级尺寸不在此审计内，由真渲染热区量测
// 兜底（scripts/tap-render-check.mjs 进 e2e-gate）。
// 装饰徽标与容器在 ALLOWLIST 注明理由，不许默默加；allowlist 与
// markup 可点性跨行对账（注释里的伴随类不算伴随，见 auditAllowlistJs）。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const INTERACTIVE_TAIL = new Set([
  'btn', 'button', 'chip', 'tab', 'cta', 'pill', 'toggle', 'switch', 'expand',
  'retry', 'close', 'back', 'kind', 'tier', 'check', 'op', 'footnote', 'down',
  'stop', 'plus', 'send', 'menu-row', 'iconbtn', 'icon-btn', 'seg', 'more',
  'action', 'clear', 'eye', 'task', 'link', 'item', 'card', 'opt', 'option',
  'row', 'menu', 'summary', 'thumb', 'handle',
]);
const tailOf = (cls) => cls.replace(/^\./, '').split('__').pop().split('--')[0];
const isInteractiveClass = (cls) => {
  const tail = tailOf(cls);
  return INTERACTIVE_TAIL.has(tail) || /(?:btn|button)$/.test(tail);
};
// 不可点的同名装饰/容器/伴随类（热区由伴随基类提供，见理由）
const ALLOWLIST = new Map([
  ['.chat-stream__chips', '容器'],
  ['.home-chips', '容器'],
  ['.home-skel__chips', '骨架容器'],
  ['.home-skel__chip', '骨架占位不可点'],
  ['.prim-seg', 'segmented 容器，热区在 __item'],
  ['.prim-chip__count', 'chip 内计数文本'],
  ['.prim-seg__label', 'segmented 内标签文本'],
  ['.sec-chip', '状态徽标 span，不可点'],
  ['.sec-hero__pill', '状态徽标，不可点'],
  ['.settings__pill', '状态徽标，不可点'],
  ['.settings__card-chip', '卡片图标底座，不可点'],
  ['.settings__flow-chip', '流向图标底座，不可点'],
  ['.settings__switch-row', '开关行容器，热区在 __switch'],
  ['.settings__switch-tx', '开关文案区'],
  ['.settings__switch-knob', '开关滑块视觉件，热区在 __switch'],
  ['.tasks__chip', '状态徽标，不可点'],
  ['.connect__kind-seg', 'segmented 容器，热区在 __kind'],
  ['.connect__banner-btn', '伴随 prim-btn（connect.js markup 核实）'],
  ['.tasks__empty-cta', '伴随 tasks__add-btn（tasks.js markup 核实）'],
  ['.tasks__save-cta', '伴随 tasks__text-btn（tasks.js markup 核实）'],
  ['.tasks__error-retry', '伴随 tasks__add-btn（tasks.js markup 核实）'],
  ['.connect__eye', '伴随 prim-btn--icon-plain 44px（connect.js markup 核实）'],
  ['.app-shell__tabbar', 'tab 容器，热区在 __tab'],
  ['.mem-panel__chips', 'chips 容器，热区在 prim-chip'],
  ['.settings__btn-row', '按钮行容器'],
  ['.settings__hero-pills', '徽标行容器'],
  ['.home-chip__ic', 'chip 内图标'],
  ['.sec-btn__ic', 'btn 内图标'],
  ['.sec-btn__chev', 'btn 内图标'],
  ['.sec-iconbtn__svg', 'iconbtn 内图标'],
  ['.app-shell__menu', '菜单容器，热区在内部 button'],
  ['.sec-tl__row', '时间线展示行，不可点'],
  ['.settings__menu', '菜单容器，热区在 __menu-row'],
  ['.states-inline-confirm__row', '确认按钮行容器'],
  ['.tasks__item', '待办条目容器，热区在内部按钮'], 
]);

// ---- 尺寸求值：calc/min/max/clamp/var/多单位，零 eval 递归下降 ----
const REF_VIEWPORT = { w: 390, h: 844 }; // vh/vw 折算参考视口（主流手机）
const UNIT_PX = {
  px: 1, rem: 16, em: 16, pt: 96 / 72, pc: 16, in: 96,
  cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6,
  vh: REF_VIEWPORT.h / 100, svh: REF_VIEWPORT.h / 100,
  dvh: REF_VIEWPORT.h / 100, lvh: REF_VIEWPORT.h / 100,
  vw: REF_VIEWPORT.w / 100, svw: REF_VIEWPORT.w / 100,
  dvw: REF_VIEWPORT.w / 100, lvw: REF_VIEWPORT.w / 100,
  vmin: Math.min(REF_VIEWPORT.w, REF_VIEWPORT.h) / 100,
  vmax: Math.max(REF_VIEWPORT.w, REF_VIEWPORT.h) / 100,
};
const FS_PX = { xs: 12, s: 14, m: 15, l: 17, xl: 20, '2xl': 28 };
const LH_MULT = { tight: 1.3, normal: 1.55, loose: 1.7 };

function makePxValue(customProps) {
  const resolveVar = (name, fallback, depth) => {
    if (depth > 8) return null;
    // 同文件自定义属性优先：组件内重定义 --tap:20px 是真缩小，要抓；
    // --tap 精确名才等于 tokens 的 44，--tap-small 等前缀亲戚不算。
    if (customProps.has(name)) return pxValue(customProps.get(name), depth + 1);
    if (name === '--tap') return 44;
    const sp = /^--space-(\d+)$/.exec(name);
    if (sp) return Number(sp[1]) * 4;
    const fs = /^--fs-(xs|s|m|l|xl|2xl)$/.exec(name);
    if (fs) return FS_PX[fs[1]];
    if (fallback != null && fallback.trim() !== '') return pxValue(fallback, depth + 1);
    return null;
  };
  function pxValue(v, depth = 0) {
    if (v == null || depth > 8) return null;
    const s = String(v).trim().replace(/!important$/, '').trim();
    if (!s || s.includes('%')) return null; // % 依赖父级，静态不可判
    let i = 0;
    const skipWs = () => { while (i < s.length && /\s/.test(s[i])) i++; };
    const parseSum = () => {
      let a = parseTerm();
      if (a == null) return null;
      for (;;) {
        skipWs();
        if (s[i] !== '+' && s[i] !== '-') return a;
        const op = s[i++]; const b = parseTerm();
        if (b == null) return null;
        a = op === '+' ? a + b : a - b;
      }
    };
    const parseTerm = () => {
      let a = parseFactor();
      if (a == null) return null;
      for (;;) {
        skipWs();
        if (s[i] !== '*' && s[i] !== '/') return a;
        const op = s[i++]; const b = parseFactor();
        if (b == null || (op === '/' && b === 0)) return null;
        a = op === '*' ? a * b : a / b;
      }
    };
    const parseArgs = () => { // 当前位置在 '(' 之后，读到匹配 ')'
      const args = [];
      let cur = ''; let d = 0;
      while (i < s.length) {
        const c = s[i++];
        if (c === '(') { d++; cur += c; } else if (c === ')') {
          if (d === 0) { args.push(cur); return args; }
          d--; cur += c;
        } else if (c === ',' && d === 0) { args.push(cur); cur = ''; } else cur += c;
      }
      return null;
    };
    const parseFactor = () => {
      skipWs();
      if (s[i] === '-') { i++; const a = parseFactor(); return a == null ? null : -a; }
      if (s[i] === '+') { i++; return parseFactor(); }
      if (s[i] === '(') {
        i++; const a = parseSum(); skipWs();
        if (s[i] !== ')') return null;
        i++; return a;
      }
      const fn = /^([a-z-]+)\(/.exec(s.slice(i));
      if (fn) {
        i += fn[0].length;
        const args = parseArgs();
        if (!args) return null;
        if (fn[1] === 'var') {
          return resolveVar(args[0].trim(), args.slice(1).join(','), depth);
        }
        const vals = args.map(a => pxValue(a, depth + 1));
        if (vals.some(x => x == null)) return null;
        if (fn[1] === 'calc') return vals.length === 1 ? vals[0] : null;
        if (fn[1] === 'min') return Math.min(...vals);
        if (fn[1] === 'max') return Math.max(...vals);
        if (fn[1] === 'clamp' && vals.length === 3) {
          return Math.max(vals[0], Math.min(vals[1], vals[2]));
        }
        return null;
      }
      const num = /^(\d*\.?\d+)([a-z]+)?/.exec(s.slice(i));
      if (!num) return null;
      i += num[0].length;
      const unit = num[2] || '';
      if (!unit) return Number(num[1]);
      return unit in UNIT_PX ? Number(num[1]) * UNIT_PX[unit] : null;
    };
    const out = parseSum();
    skipWs();
    return out != null && i >= s.length ? out : null;
  }
  return pxValue;
}

/** 按顶层逗号切选择器表（括号/属性/引号内逗号不切，:is(a,b) 不碎）。 */
function splitSelectorList(prelude) {
  const parts = [];
  let cur = ''; let d = 0; let quote = null;
  for (const c of prelude) {
    if (quote) { cur += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '(' || c === '[') d++;
    if (c === ')' || c === ']') d--;
    if (c === ',' && d === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts.map(x => x.trim()).filter(Boolean);
}

/** 解析 CSS 成规则表（含 @media/@supports/@layer/@container/@scope
 * 上下文），跳过 @keyframes 等；@layer/@import 语句先剥。 */
export function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@(?:layer|import|charset|namespace)\b[^;{]*;/g, '');
  const rules = [];
  const walk = (text, media) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open === -1) break;
      const prelude = text.slice(i, open).trim();
      let depth = 1; let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      const at = /^@(media|supports|layer|container|scope)\b/.exec(prelude);
      if (at) walk(body, prelude.replace(/^@\w+\s*/, `@${at[1]} `));
      else if (/^@/.test(prelude)) { /* keyframes/font-face 等跳过 */ }
      else if (prelude) {
        for (const sel of splitSelectorList(prelude)) {
          rules.push({ selector: sel, decl: body, media });
        }
      }
      i = j;
    }
  };
  walk(clean, null);
  return rules;
}

/** 选择器最后一个复合段（组合符在括号/属性/引号外才算分隔）。 */
function lastCompound(sel) {
  let d = 0; let quote = null; let last = 0;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(' || c === '[') d++;
    else if (c === ')' || c === ']') d--;
    else if (d === 0 && (c === '>' || c === '+' || c === '~' || /\s/.test(c))) last = i + 1;
  }
  return sel.slice(last).trim();
}

/** 剥 :not()/:has()（内里不是本体）与其它伪类，:where/:is 解包保留本体。 */
function unwrapCompound(compound) {
  let out = compound;
  for (;;) {
    const m = /:(not|has|where|is)\(/.exec(out);
    if (!m) break;
    let d = 1; let j = m.index + m[0].length;
    while (j < out.length && d > 0) {
      if (out[j] === '(') d++;
      else if (out[j] === ')') d--;
      j++;
    }
    const inner = out.slice(m.index + m[0].length, j - 1);
    const keep = (m[1] === 'where' || m[1] === 'is') ? inner : '';
    out = out.slice(0, m.index) + keep + out.slice(j);
  }
  return out;
}

function compoundInfo(sel) {
  const raw = lastCompound(sel);
  const unwrapped = unwrapCompound(raw);
  const attrs = [...unwrapped.matchAll(/\[([\w-]+)(?:\s*[*^$|~]?=\s*["']?([^"'\]]*)["']?)?\]/g)]
    .map(m => [m[1], m[2] || '']);
  const noAttr = unwrapped.replace(/\[[^\]]*\]/g, '');
  const noPseudo = noAttr.replace(/::?[a-z-]+(\([^)]*\))?/gi, '');
  const classes = [...noPseudo.matchAll(/\.([\w-]+)/g)].map(m => `.${m[1]}`);
  const element = (/^([a-z][\w-]*|\*)/i.exec(noPseudo.trim()) || [])[1]?.toLowerCase() || null;
  const id = (/#([\w-]+)/.exec(noPseudo) || [])[1] || null;
  return { raw, classes, attrs, element, id, universal: element === '*' };
}

function declRawValues(decl, prop) {
  return [...decl.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))]
    .map(m => m[1].trim());
}

/** 静态收缩因子：transform scale/scaleX/scaleY/matrix、scale 属性、zoom。 */
function shrinkFactors(decl) {
  let sx = 1; let sy = 1; const notes = [];
  const num = (t) => {
    const m = /^(-?[\d.]+)(%)?$/.exec(String(t).trim());
    return m ? Number(m[1]) / (m[2] ? 100 : 1) : null;
  };
  for (const v of declRawValues(decl, 'transform')) {
    for (const m of v.matchAll(/scale\(\s*([^)]+)\)/g)) {
      const [a, b] = m[1].split(',').map(num);
      if (a != null) { sx *= Math.abs(a); sy *= Math.abs(b ?? a); notes.push(`scale(${m[1].trim()})`); }
    }
    for (const m of v.matchAll(/scaleX\(\s*([^)]+)\)/g)) {
      const a = num(m[1]); if (a != null) { sx *= Math.abs(a); notes.push(`scaleX(${m[1].trim()})`); }
    }
    for (const m of v.matchAll(/scaleY\(\s*([^)]+)\)/g)) {
      const a = num(m[1]); if (a != null) { sy *= Math.abs(a); notes.push(`scaleY(${m[1].trim()})`); }
    }
    const mat = /matrix\(\s*([^)]+)\)/.exec(v);
    if (mat) {
      const p = mat[1].split(',').map(num);
      if (p.length === 6 && p[0] != null && p[3] != null) {
        sx *= Math.abs(p[0]); sy *= Math.abs(p[3]); notes.push(`matrix(${mat[1].trim()})`);
      }
    }
    const mat3 = /matrix3d\(\s*([^)]+)\)/.exec(v);
    if (mat3) {
      const p = mat3[1].split(',').map(num);
      if (p.length === 16 && p[0] != null && p[5] != null) {
        sx *= Math.abs(p[0]); sy *= Math.abs(p[5]); notes.push('matrix3d(...)');
      }
    }
  }
  for (const v of declRawValues(decl, 'scale')) {
    const [a, b] = v.split(/\s+/).map(num);
    if (a != null) { sx *= Math.abs(a); sy *= Math.abs(b ?? a); notes.push(`scale: ${v}`); }
  }
  for (const v of declRawValues(decl, 'zoom')) {
    const a = num(v);
    if (a != null) { sx *= Math.abs(a); sy *= Math.abs(a); notes.push(`zoom: ${v}`); }
  }
  return { sx, sy, notes };
}

const SIZE_KEYWORDS = new Set([
  'auto', 'none', 'normal', 'inherit', 'initial', 'unset', 'revert',
  'fit-content', 'max-content', 'min-content', 'stretch',
]);

export function auditTapCss(css, file = '<css>') {
  const violations = [];
  let checked = 0;
  const rules = parseCssRules(css);
  // 同文件自定义属性（后定义覆盖，近似级联）：var() 求值真相源
  const customProps = new Map();
  for (const r of rules) {
    for (const m of r.decl.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      customProps.set(m[1], m[2].trim());
    }
  }
  const pxValue = makePxValue(customProps);
  const declValues = (decl, prop) => declRawValues(decl, prop)
    .map(v => pxValue(v)).filter(v => v != null);
  // 同选择器同上下文合并（基类判定看合并声明）
  const merged = new Map();
  for (const r of rules) {
    const key = `${r.media || ''}|${r.selector.replace(/^button(?=\.)/, '')}`;
    const prev = merged.get(key);
    if (prev) prev.decl += `;${r.decl}`;
    else merged.set(key, { ...r, selector: r.selector.replace(/^button(?=\.)/, '') });
  }
  for (const { selector: sel, decl, media } of merged.values()) {
    const info = compoundInfo(sel);
    const { classes } = info;
    const cursorPointer = /cursor:\s*pointer/.test(decl);
    const interactive = classes.filter(isInteractiveClass);
    const attrInteractive = info.attrs.some(([name, val]) =>
      (name === 'role' && /^(button|tab|switch|menuitem|option|link|checkbox|radio)$/.test(val))
      || (name === 'type' && /^(button|submit|checkbox|radio)$/.test(val))
      || (name === 'tabindex' && val !== '-1'));
    const elementInteractive = ['button', 'a', 'summary', 'select'].includes(info.element)
      || (info.element === 'input' && attrInteractive);
    const declaresSize = /(?:^|;)\s*(?:min-|max-)?(?:height|width)\s*:/.test(decl);
    const shrink = shrinkFactors(decl);
    const declaresShrink = shrink.notes.length > 0;
    // 可点证据：交互类 / cursor / 可点元素 / 可点属性 / id+尺寸 /
    // 通配符+尺寸 / 属性-only 后代+尺寸（.wrap [data-x]{height:20px}）
    const evidence = interactive.length > 0 || cursorPointer || elementInteractive
      || attrInteractive
      || (!!info.id && declaresSize)
      || (info.universal && (declaresSize || declaresShrink))
      || (!classes.length && !info.element && info.attrs.length > 0 && declaresSize);
    if (!evidence) continue;
    // allowlist 豁免只给不可点装饰：带 cursor:pointer 转可点即取消豁免
    if (classes.length && classes.every(c => ALLOWLIST.has(c)) && !cursorPointer
      && !elementInteractive && !attrInteractive) continue;
    // 伪元素不是热区本体（::before/::after/::-webkit-scrollbar 等）
    if (/::[a-z-]/.test(info.raw)) continue;
    if (['svg', 'i', 'img'].includes(info.element)) continue;
    // 无尺寸无收缩的元素/属性基线规则（button{padding:0}）不判：
    // 热区由组件类提供，这里只抓声明层缩小。
    if (!classes.length && !declaresSize && !declaresShrink) continue;
    checked++;
    const where = `${file} ${sel}${media ? ` ${media}` : ''}`;
    const heights = declValues(decl, 'height');
    const minHeights = declValues(decl, 'min-height');
    const widths = declValues(decl, 'width');
    const minWidths = declValues(decl, 'min-width');
    // 覆盖缩小：任一显式尺寸 <44（height 即使被 min-height 托住也报——
    // 声明意图是缩小，min-height 被别处改掉时立刻破防，R3 构造类）。
    // 例外：min-height:0/min-width:0 是布局重置（flex 收缩）不判，
    // 真窄由渲染量测兜底；height:0/width:0 折叠照抓。
    for (const [prop, vals] of [['height', heights], ['min-height', minHeights],
      ['width', widths], ['min-width', minWidths]]) {
      for (const v of vals) {
        if (v === 0 && prop.startsWith('min-')) continue;
        if (v < 44) violations.push(`${where}: ${prop} ${Math.round(v * 10) / 10}px < 44px 热区`);
      }
    }
    // max-height/max-width 封顶 <44：min 达标也救不回被封顶的热区
    for (const prop of ['max-height', 'max-width']) {
      for (const v of declValues(decl, prop)) {
        if (v < 44) violations.push(`${where}: ${prop} ${Math.round(v * 10) / 10}px < 44px 热区`);
      }
    }
    // 尺寸不可证：声明了尺寸但求不出 px（未知 var 如 --tap-small、
    // ch/ex 等）且非关键字非 %——不可证不许默认达标。
    for (const prop of ['height', 'min-height', 'width', 'min-width', 'max-height', 'max-width']) {
      for (const raw of declRawValues(decl, prop)) {
        const v = raw.replace(/!important$/, '').trim();
        if (SIZE_KEYWORDS.has(v) || v.includes('%')) continue;
        if (pxValue(v) == null) {
          violations.push(`${where}: ${prop}: ${v} 尺寸不可证 ≥44px（未知 var/单位）`);
        }
      }
    }
    // 静态收缩：scale/zoom/matrix 把热区压到 <44（瞬态按压不算）
    if (declaresShrink && !/:(active|hover|focus)/.test(sel)) {
      const baseH = Math.max(44, ...heights, ...minHeights);
      const baseW = Math.max(44, ...widths, ...minWidths);
      if (baseH * shrink.sy < 44 - 1e-9 || baseW * shrink.sx < 44 - 1e-9) {
        violations.push(`${where}: ${shrink.notes.join(' + ')} 把热区缩到约 `
          + `${Math.round(baseW * shrink.sx)}x${Math.round(baseH * shrink.sy)}px < 44px`);
      }
    }
    if (violations.some(v => v.startsWith(where))) continue;
    // 基类（单类/:where(单类)、无上下文、无修饰）：有效高度须可证 ≥44
    const isBase = !media && !sel.includes('--')
      && (/^\.[\w-]+$/.test(sel) || /^:where\(\.[\w-]+\)$/.test(sel))
      && !(classes.length && classes.every(c => ALLOWLIST.has(c)));
    if (!isBase) continue;
    const best = Math.max(0, ...heights, ...minHeights);
    if (best >= 44) continue;
    // padding 纵向 + 内容行高估算：padding 12px + 12px 字号 = 38px 不达标
    const pad = declRawValues(decl, 'padding')[0];
    const padTop = declValues(decl, 'padding-top')[0];
    const padBottom = declValues(decl, 'padding-bottom')[0];
    let padY = 0;
    if (pad) {
      const parts = splitCssValues(pad).map(v => pxValue(v));
      if (parts[0] != null) padY = parts.length >= 3 && parts[2] != null ? parts[0] + parts[2] : parts[0] * 2;
    }
    if (padTop != null || padBottom != null) padY = (padTop || 0) + (padBottom || 0);
    const fontSize = declValues(decl, 'font-size')[0] ?? 16;
    const lineHeightRaw = declRawValues(decl, 'line-height')[0]?.trim();
    const lhVar = lineHeightRaw && /^var\(--lh-(tight|normal|loose)\)$/.exec(lineHeightRaw);
    const lineHeight = lhVar ? LH_MULT[lhVar[1]] * fontSize
      : lineHeightRaw
        ? (pxValue(lineHeightRaw) ?? (Number(lineHeightRaw) > 0 ? Number(lineHeightRaw) * fontSize : null))
        : fontSize * 1.4;
    const effective = padY + (lineHeight || 0);
    if (effective < 44) {
      violations.push(`${where}: 热区 ${best ? `${best}px` : `padding+行高约 ${Math.round(effective)}px`} < 44px`);
    }
  }
  return { checked, violations };
}

/** 按顶层空白切 CSS 值表（calc()/var() 内空白不切）。 */
function splitCssValues(v) {
  const parts = [];
  let cur = ''; let d = 0;
  for (const c of v) {
    if (c === '(') d++;
    if (c === ')') d--;
    if (/\s/.test(c) && d === 0) { if (cur) parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur) parts.push(cur);
  return parts;
}

// ---- allowlist 与 markup 对账（R6：跨行 + 注释不算 companion）----
const COMPANIONS = ['prim-btn', 'tasks__text-btn', 'tasks__add-btn'];
const tokenRe = (cls) => new RegExp(`(?<![\\w-])${cls.replace(/-/g, '\\-')}(?![\\w-])`);

/** 剥 JS 注释（尊重字符串/模板字面量）：注释里的伴随类不算伴随。 */
function stripJsComments(js) {
  let out = ''; let i = 0;
  while (i < js.length) {
    const c = js[i]; const n = js[i + 1];
    if (c === '/' && n === '/') {
      while (i < js.length && js[i] !== '\n') i++;
    } else if (c === '/' && n === '*') {
      i += 2;
      while (i < js.length && !(js[i] === '*' && js[i + 1] === '/')) {
        if (js[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
    } else if (c === "'" || c === '"' || c === '`') {
      const q = c; out += c; i++;
      while (i < js.length && js[i] !== q) {
        if (js[i] === '\\') { out += js[i] + (js[i + 1] || ''); i += 2; continue; }
        out += js[i++];
      }
      if (i < js.length) { out += js[i++]; }
    } else { out += c; i++; }
  }
  return out;
}

/** 从 '(' 起扫平衡括号（尊重字符串/模板），返回整段调用文本。 */
function balancedCall(js, openIdx) {
  let d = 0; let i = openIdx;
  while (i < js.length) {
    const c = js[i];
    if (c === "'" || c === '"' || c === '`') {
      const q = c; i++;
      while (i < js.length && js[i] !== q) { if (js[i] === '\\') i++; i++; }
    } else if (c === '(') d++;
    else if (c === ')') { d--; if (d === 0) return js.slice(openIdx, i + 1); }
    i++;
  }
  return js.slice(openIdx);
}

/**
 * allowlist 类被建成可点元素（button/a 创建调用或 <button> 模板标签，
 * 跨行整段判定）且同元素无伴随热区基类 → 豁免失效。
 * 口径下限：classList.add 后补类、变量拼类名不在此对账内。
 */
export function auditAllowlistJs(js, file = '<js>') {
  const violations = [];
  const clean = stripJsComments(js);
  const sites = [];
  for (const m of clean.matchAll(/\b(?:el|h|createElement|button)\s*\(\s*(['"])([a-z][\w-]*)\1/g)) {
    const openIdx = clean.indexOf('(', m.index);
    const call = balancedCall(clean, openIdx);
    const interactive = m[2] === 'button' || m[2] === 'a'
      || /\brole\s*[:=]\s*(['"])button\1/.test(call);
    if (interactive) sites.push(call);
  }
  for (const m of clean.matchAll(/<button\b[^>]*>/gs)) sites.push(m[0]);
  for (const site of sites) {
    for (const cls of ALLOWLIST.keys()) {
      if (!tokenRe(cls.slice(1)).test(site)) continue;
      if (COMPANIONS.some(c => tokenRe(c).test(site))) continue;
      violations.push(`${file}: allowlist 类 ${cls} 被建成可点元素且无伴随热区基类，豁免失效（${ALLOWLIST.get(cls)}）`);
    }
  }
  return violations;
}

export function auditTapTargets(root = 'src/components') {
  const violations = [];
  let checked = 0;
  for (const file of readdirSync(root).filter(f => f.endsWith('.css')).sort()) {
    const r = auditTapCss(readFileSync(join(root, file), 'utf8'), file);
    checked += r.checked;
    violations.push(...r.violations);
  }
  for (const file of readdirSync(root).filter(f => f.endsWith('.js')).sort()) {
    violations.push(...auditAllowlistJs(readFileSync(join(root, file), 'utf8'), file));
  }
  return { checked, violations };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { checked, violations } = auditTapTargets();
  if (violations.length) {
    console.error(`tap-target audit FAIL (${violations.length}):\n` + violations.join('\n'));
    process.exit(1);
  }
  console.log(`tap-target audit PASS: ${checked} 条可点规则（含后代/修饰/@media/@supports/@layer/width/max-height/scale/zoom/matrix/元素/属性/通配/:where，calc/min/clamp/pt/vh 求值，allowlist 跨行对账）热区均 ≥44px（静态声明层下限）`);
}
