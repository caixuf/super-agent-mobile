// 热区审计（评审 M13 扩围）：静态扫描全部组件 CSS 的可点元素基类，
// 断言 min-height/height 达 --tap(44px)。此前只查 mode-seg 一条规则，
// 现在全组件扫描；新组件加可点类不给热区会在 npm test（smoke 调用）直接红。
// 判定：cursor:pointer 或类名含交互后缀（btn/chip/tab/seg/switch/cta/pill/
// toggle/menu-row/iconbtn/expand/action/close/retry/check/back/kind/tier）。
// 只看基类选择器（单类、无 --修饰、无后代组合）；修饰类继承基类热区，
// 后代覆盖 prim-* 基类时继承 primitives 的 44px。
// 装饰徽标（chip/pill 命名但不可点）与容器在 ALLOWLIST 注明理由，不许默默加。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// 类名末段（__ 之后）命中交互后缀才算可点，避免 backbar/check-list/tier-name
// 这类容器/文案类误报；cursor:pointer 的基类无条件纳入。
const INTERACTIVE_TAIL = new Set([
  'btn', 'chip', 'tab', 'cta', 'pill', 'toggle', 'switch', 'expand', 'retry',
  'close', 'back', 'kind', 'tier', 'check', 'op', 'footnote', 'down', 'stop',
  'plus', 'send', 'menu-row', 'iconbtn', 'icon-btn', 'seg', 'more',
  'action', 'clear', 'eye', 'task',
]);
const tailOf = cls => cls.replace(/^\./, '').split('__').pop();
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
]);

function pxValue(v) {
  const s = String(v).trim();
  if (/var\(--tap/.test(s)) {
    const mul = /var\(--tap[^)]*\)\s*\*\s*([\d.]+)/.exec(s);
    return 44 * (mul ? Number(mul[1]) : 1);
  }
  const m = /^([\d.]+)(px|rem)$/.exec(s);
  if (m) return Number(m[1]) * (m[2] === 'rem' ? 16 : 1);
  const sp = /var\(--space-(\d)/.exec(s); // tokens: space-n = n*4px
  if (sp) return Number(sp[1]) * 4;
  return null;
}

export function auditTapTargets(root = 'src/components') {
  const violations = [];
  let checked = 0;
  for (const file of readdirSync(root).filter(f => f.endsWith('.css')).sort()) {
    const css = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const merged = new Map(); // selector -> decls
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const rawSel of m[1].split(',')) {
        const sel = rawSel.trim();
        if (!sel || sel.startsWith('@')) continue;
        const key = sel.replace(/^button(?=\.)/, '');
        merged.set(key, (merged.get(key) || '') + m[2] + ';');
      }
    }
    for (const [sel, decl] of merged) {
      // 只审基类：单类选择器（可带元素前缀 button.xxx），无伪类/修饰/后代
      const base = /^(?:button)?(\.[\w-]+)$/.exec(sel);
      if (!base) continue;
      const cls = base[1];
      if (cls.includes('--')) continue; // 修饰类继承基类
      const clickable = /cursor:\s*pointer/.test(decl) || INTERACTIVE_TAIL.has(tailOf(cls));
      if (!clickable) continue;
      if (ALLOWLIST.has(cls)) continue;
      checked++;
      const heights = [...decl.matchAll(/(?:min-height|height)\s*:\s*([^;]+)/g)]
        .map(x => pxValue(x[1])).filter(x => x != null);
      // padding 纵向足够（上下各 ≥12px + 行高）也算达标热区
      const pad = /padding\s*:\s*([^;]+)/.exec(decl);
      let padY = 0;
      if (pad) {
        const parts = pad[1].trim().split(/\s+/).map(pxValue);
        if (parts[0] != null) padY = parts[0] * 2;
      }
      const best = Math.max(0, ...heights);
      if (best < 44 && padY < 24) {
        violations.push(`${file} ${sel}: 热区 ${best ? `${best}px` : '未声明'} < 44px`);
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
  console.log(`tap-target audit PASS: ${checked} 个可点基类热区均 ≥44px`);
}
