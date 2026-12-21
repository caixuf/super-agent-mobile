// 热区审计（评审 M13 + R3 扩审）：静态扫描全部组件 CSS 的可点元素，
// 断言热区 ≥ --tap(44px)。R3 前只审单类基类选择器，构造的 7 类违规
// （后代覆盖缩小 / 修饰类缩小 / width 20px / 未知尾缀 button 类 /
// padding 12px+小字号 / min-height 达标但 height 20px / @media 内缩小）
// 全漏；现扩审：
// - 基类：cursor:pointer 或类名交互尾缀（含 button/btn/link/item/card 等
//   未知尾缀）→ 有效高度（min-height/height/padding+行高）须 ≥44；
// - 覆盖规则（后代组合 / --修饰 / @media 内 / 伪类态）：只要声明了
//   height/min-height/width/min-width 且 <44 即违规（缩小覆盖不许藏）；
// - width 维度同审：显式固定 width/min-width <44 违规。
// R4 扩审（新构造 6 类）：max-height<44、静态 transform scale 缩小、
// 元素/属性/id 选择器（button{}/[role=button]/#id）、@supports 内
// 缩小、allowlist 类带 cursor:pointer 转可点、calc(var(--tap)/2)。
// 口径诚实下限：静态 CSS 审计抓声明层缩小；运行时 JS 注入样式、
// 继承/级联最终计算值不在此审计内，由真渲染热区量测兜底。
// 装饰徽标与容器在 ALLOWLIST 注明理由，不许默默加；allowlist 与
// markup 可点性对账（auditTapTargets 扫组件 JS 的 button 创建）。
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

function pxValue(v) {
  const s = String(v).trim().replace(/!important$/, '').trim();
  if (/var\(--tap/.test(s)) {
    const mul = /var\(--tap[^)]*\)\s*\*\s*([\d.]+)/.exec(s);
    const div = /var\(--tap[^)]*\)\s*\/\s*([\d.]+)/.exec(s);
    if (div) return 44 / Number(div[1]);
    return 44 * (mul ? Number(mul[1]) : 1);
  }
  const calcPx = /^calc\(\s*([\d.]+)px\s*([*/])\s*([\d.]+)\s*\)$/.exec(s);
  if (calcPx) {
    return calcPx[2] === '*' ? Number(calcPx[1]) * Number(calcPx[3])
      : Number(calcPx[1]) / Number(calcPx[3]);
  }
  const m = /^([\d.]+)(px|rem|em)$/.exec(s);
  if (m) return Number(m[1]) * (m[2] === 'px' ? 1 : 16);
  const sp = /var\(--space-(\d)/.exec(s); // tokens: space-n = n*4px
  if (sp) return Number(sp[1]) * 4;
  const fs = /var\(--fs-(xs|s|m|l|xl|2xl)/.exec(s); // tokens 字号近似
  if (fs) return { xs: 12, s: 14, m: 15, l: 17, xl: 20, '2xl': 28 }[fs[1]];
  return null;
}

/** 解析 CSS 成规则表（含 @media 上下文），跳过 @keyframes。 */
export function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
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
      if (/^@media/.test(prelude)) walk(body, prelude.replace(/^@media\s*/, ''));
      else if (/^@supports/.test(prelude)) walk(body, prelude.replace(/^@supports\s*/, '@supports '));
      else if (/^@/.test(prelude)) { /* keyframes 等跳过 */ }
      else if (prelude) {
        for (const sel of prelude.split(',')) {
          const s = sel.trim();
          if (s) rules.push({ selector: s, decl: body, media });
        }
      }
      i = j;
    }
  };
  walk(clean, null);
  return rules;
}

/** 选择器最后一个复合段的类名表（剥伪类/伪元素/属性）。 */
function lastCompoundClasses(sel) {
  const parts = sel.split(/\s*[>+~]\s*|\s+/).filter(Boolean);
  const last = parts[parts.length - 1] || '';
  const noPseudo = last.replace(/::?[a-z-]+(\([^)]*\))?/gi, '').replace(/\[[^\]]*\]/g, '');
  return [...noPseudo.matchAll(/\.([\w-]+)/g)].map(m => `.${m[1]}`);
}

function declValues(decl, prop) {
  return [...decl.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))]
    .map(m => pxValue(m[1])).filter(v => v != null);
}

export function auditTapCss(css, file = '<css>') {
  const violations = [];
  let checked = 0;
  const rules = parseCssRules(css);
  // 同选择器同 media 上下文合并（基类判定看合并声明）
  const merged = new Map();
  for (const r of rules) {
    const key = `${r.media || ''}|${r.selector.replace(/^button(?=\.)/, '')}`;
    const prev = merged.get(key);
    if (prev) prev.decl += `;${r.decl}`;
    else merged.set(key, { ...r, selector: r.selector.replace(/^button(?=\.)/, '') });
  }
  for (const { selector: sel, decl, media } of merged.values()) {
    const classes = lastCompoundClasses(sel);
    const cursorPointer = /cursor:\s*pointer/.test(decl);
    const interactive = classes.filter(isInteractiveClass);
    // 元素/属性/id 选择器（R4）：button{height:20px}、[role="button"]、
    // #save{height:20px} 无类名也要审——末段是可点元素或带 role/id
    // 且声明了尺寸缩小才查，避免全局 button{} 基础规则误报。
    const lastSegRaw = sel.split(/\s*[>+~]\s*|\s+/).pop() || '';
    const elementInteractive = /^(button|a|summary|select)\b/.test(lastSegRaw)
      || /^input\[type=["']?(button|submit|checkbox|radio)/.test(lastSegRaw)
      || /\[role=["']?(button|tab|switch|menuitem|option)/.test(lastSegRaw)
      || /^#[\w-]+/.test(lastSegRaw);
    const declaresSize = /(?:^|;)\s*(?:min-|max-)?(?:height|width)\s*:/.test(decl);
    if (!classes.length && !(elementInteractive && declaresSize)) continue;
    if (!cursorPointer && !interactive.length && !elementInteractive) continue;
    // allowlist 豁免只给不可点装饰：带 cursor:pointer 转可点即取消豁免
    if (classes.length && classes.every(c => ALLOWLIST.has(c)) && !cursorPointer) continue;
    // 伪元素/图标子件不是热区本体
    if (/::(before|after)/.test(sel)) continue;
    const lastSeg = sel.split(/\s*[>+~]\s*|\s+/).pop();
    if (/^(svg|i|img)\b/.test(lastSeg)) continue;
    checked++;
    const where = `${file} ${sel}${media ? ` @media ${media}` : ''}`;
    const heights = declValues(decl, 'height');
    const minHeights = declValues(decl, 'min-height');
    const widths = declValues(decl, 'width');
    const minWidths = declValues(decl, 'min-width');
    // 覆盖缩小：任一显式尺寸 <44（height 即使被 min-height 托住也报——
    // 声明意图是缩小，min-height 被别处改掉时立刻破防，R3 构造类）
    for (const [prop, vals] of [['height', heights], ['min-height', minHeights],
      ['width', widths], ['min-width', minWidths]]) {
      for (const v of vals) {
        if (v < 44) violations.push(`${where}: ${prop} ${v}px < 44px 热区`);
      }
    }
    // max-height 封顶 <44（R4）：min-height 达标也救不回被封顶的热区
    for (const v of declValues(decl, 'max-height')) {
      if (v < 44) violations.push(`${where}: max-height ${v}px < 44px 热区`);
    }
    for (const v of declValues(decl, 'max-width')) {
      if (v < 44) violations.push(`${where}: max-width ${v}px < 44px 热区`);
    }
    // 静态 transform scale 缩小（R4）：:active/:hover 瞬态按压反馈不算，
    // 静态 scale 把 44px 热区缩到 <44 即违规（按声明高或 44 基准算）。
    if (!/:(active|hover|focus)/.test(sel)) {
      const scaleM = /(?:^|;)\s*transform\s*:[^;]*scale\(\s*([\d.]+)\s*\)/.exec(decl);
      if (scaleM) {
        const scale = Number(scaleM[1]);
        const baseH = Math.max(44, ...heights, ...minHeights);
        if (scale > 0 && baseH * scale < 44) {
          violations.push(`${where}: transform scale(${scale}) 把热区缩到约 ${Math.round(baseH * scale)}px < 44px`);
        }
      }
    }
    if (violations.some(v => v.startsWith(where))) continue;
    // 基类（单类、无 media、无修饰）：有效高度须可证 ≥44
    const isBase = !media && /^\.[\w-]+$/.test(sel) && !sel.includes('--')
      && !(classes.length && classes.every(c => ALLOWLIST.has(c)));
    if (!isBase) continue;
    const best = Math.max(0, ...heights, ...minHeights);
    if (best >= 44) continue;
    // padding 纵向 + 内容行高估算：padding 12px + 12px 字号 = 38px 不达标
    const pad = /(?:^|;)\s*padding\s*:\s*([^;]+)/.exec(decl);
    const padTop = declValues(decl, 'padding-top')[0];
    const padBottom = declValues(decl, 'padding-bottom')[0];
    let padY = 0;
    if (pad) {
      const parts = pad[1].trim().split(/\s+/).map(pxValue);
      if (parts[0] != null) padY = parts.length >= 3 && parts[2] != null ? parts[0] + parts[2] : parts[0] * 2;
    }
    if (padTop != null || padBottom != null) padY = (padTop || 0) + (padBottom || 0);
    const fontSize = declValues(decl, 'font-size')[0] ?? 16;
    const lineHeightRaw = /(?:^|;)\s*line-height\s*:\s*([^;]+)/.exec(decl)?.[1]?.trim();
    const lineHeight = lineHeightRaw
      ? (pxValue(lineHeightRaw) ?? (Number(lineHeightRaw) > 0 ? Number(lineHeightRaw) * fontSize : null))
      : fontSize * 1.4;
    const effective = padY + (lineHeight || 0);
    if (effective < 44) {
      violations.push(`${where}: 热区 ${best ? `${best}px` : `padding+行高约 ${Math.round(effective)}px`} < 44px`);
    }
  }
  return { checked, violations };
}

export function auditTapTargets(root = 'src/components') {
  const violations = [];
  let checked = 0;
  for (const file of readdirSync(root).filter(f => f.endsWith('.css')).sort()) {
    const r = auditTapCss(readFileSync(join(root, file), 'utf8'), file);
    checked += r.checked;
    violations.push(...r.violations);
  }
  // allowlist 对账（R4）：豁免类若在 markup 里被建成 button/a 或带
  // role=button，豁免失效——装饰类转可点不许靠旧 allowlist 免检。
  for (const file of readdirSync(root).filter(f => f.endsWith('.js')).sort()) {
    const js = readFileSync(join(root, file), 'utf8');
    // 伴随热区提供者：同元素带这些基类时热区由基类保证（allowlist
    // 理由已注明），不算豁免失效。
    const COMPANION = ['prim-btn', 'tasks__text-btn', 'tasks__add-btn'];
    for (const cls of ALLOWLIST.keys()) {
      const bare = cls.slice(1).replace(/[-]/g, '\\-');
      const tokenRe = new RegExp(`(?<![\\w-])${bare}(?![\\w-])`);
      for (const line of js.split('\n')) {
        if (!tokenRe.test(line)) continue;
        if (COMPANION.some(c => new RegExp(`(?<![\\w-])${c}(?![\\w-])`).test(line))) continue;
        if (/(?:el|createElement)\(\s*['"](?:button|a)['"]/.test(line)
          || /<button\b/.test(line) || /role=["']button["']/.test(line)) {
          violations.push(`${file}: allowlist 类 ${cls} 被建成可点元素，豁免失效（${ALLOWLIST.get(cls)}）`);
        }
      }
    }
  }
  return { checked, violations };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { checked, violations } = auditTapTargets();
  if (violations.length) {
    console.error(`tap-target audit FAIL (${violations.length}):\n` + violations.join('\n'));
    process.exit(1);
  }
  console.log(`tap-target audit PASS: ${checked} 条可点规则（含后代/修饰/@media/@supports/width/max-height/transform/元素选择器，allowlist 已与 markup 对账）热区均 ≥44px（静态声明层下限）`);
}
