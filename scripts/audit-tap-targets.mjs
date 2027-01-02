// 热区审计（评审 M13 + R3/R4/R6 扩审）：静态扫描全部组件 CSS 的可点
// 元素，断言热区 ≥ --tap(44px)。
// - 基类：cursor:pointer 或类名交互尾缀（含 button/btn/link/item/card
//   等未知尾缀）→ 有效高度（min-height/height/padding+行高）须 ≥44；
//   尾缀口径（R16 P2）：BEM 元素段再按 '-' 切末词入判——
//   __drawer-row/__drawer-chip/__drawer-close、prim-chip、
//   settings__theme-opt 等连字符元素此前尾段全名匹配全盲（抽屉
//   行高缩到 1.9rem 审计仍 PASS），尺寸面与 kill 证据面统一
//   同一谓词 isInteractiveClass，不许两面口径再分叉。末词误判的
//   容器/徽标/文案（drawer-pill、prim-card、sec-item 等）逐条
//   进 ALLOWLIST 明说，不许默默逃逸；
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
//   :focus 瞬态反馈不算）；R7 扩：scale(var(--s))/scale(calc(.5))/
//   zoom:var(--z) 同求值，未知 var 不可证即违规；clip-path
//   inset(...) 裁剪后热区 <44 违规（% 按基数折算），polygon/
//   circle 等非 inset 形态不可证即违规；CSS 嵌套规则展开审
//   （.wrap{.x-btn{...}}、& 组合、规则内 @media）；逻辑尺寸
//   block/inline-size（含 min/max）按 height/width 同审（横排
//   书写模式口径）；flex:0 0 <44px / flex-basis<44（grow=0）
//   封顶主轴尺寸违规；自定义属性作用域：只认 :root/html/body/
//   */:host 全局 + 本规则内定义，无关选择器上的同名定义不参与
//   求值（.other{--h:100px} 救不了 .x-btn{--h:20px}），祖先
//   选择器继承的 var 静态不可判 → 不可证违规（明说下限）；
// - min-height:0/min-width:0 是布局重置（flex 收缩/通配符 .connect > *），
//   不按缩小判；真渲染窄于 44 由量测兜底。其它 <44 尺寸照抓。
// - 不可点构造（R8 工程 P3，R9 扩，R10 补齐）：all:unset/
//   initial/inherit/revert 清掉热区尺寸且未以同等/更高权重恢复
//   min-height/height≥44（all:unset !important 配普通
//   min-height 是假恢复）、pointer-events:none、display:none、
//   content-visibility:hidden、visibility:hidden/collapse、
//   opacity:0——rect 仍 44px 但点不到/看不见，真渲染 rect
//   量测看不见，此处抓。CSS 关键字/属性名/!important/at-rule
//   大小写不敏感，值比较一律 lowercase（NONE/HIDDEN/UNSET/
//   @MEDIA 不许绕过）。kill 值 var() 与尺寸口径一致：同文件
//   可解析（全局/本规则自定义属性、fallback）按解析值判，
//   不可解析即不可证违规，不许默认不杀。
//   禁用/隐藏态形态（[disabled]/:disabled/[aria-disabled]/
//   [hidden]/.is-disabled/.is-hidden）豁免：那本就是不可点态，
//   须用这些形态明说，不许拿裸 pointer-events:none/display:
//   none 藏死钮。豁免判定先剥 :not()/:has() 内里——
//   :not(.is-hidden) 是「非隐藏态」，语义反转不豁免（R10）。
//   状态形态锚定本体位（R11）：状态类后不许 [\w-]（.is-hidden-x
//   不是隐藏态）、aria-disabled 只认属性位（类名/属性值里含
//   子串不算）、属性值里的 .is-hidden 不算状态类。豁免锚定
//   kill 目标复合选择器（R12）：状态形态在兄弟（.is-hidden +
//   .x-btn）/:is 并集分支（.x-btn:is(.is-hidden,.other)）/
//   祖先 [disabled] 上不等于本体隐藏/禁用，不豁免；祖先
//   [hidden]/.is-hidden 确隐藏保留豁免，祖先 fieldset[disabled]
//   确禁用后代保留。函数伪类（R13）：:matches/:-webkit-any/
//   :-moz-any 与 :is/:where 同为并集组，须每支都带状态形态
//   才豁免；其余函数伪类括号段（:nth-child(1 of .is-hidden)
//   等）整体剥离再判，内里状态串不算本体状态。转义整面
//   （R15）：类/伪类（含函数伪类名）/属性名/元素名/id 的
//   ident token 一律去转义再比对，:\6eot(.is-hidden) 不假
//   豁免、[\68idden] 不误红；证据面从宽、豁免面从严。all 值
//   var() 与 kill 值同口径（R11）：可解析按解析值判重置，
//   不可解析不可证违规。
//   仓内现存 display:none 逐条对账（R10）：[hidden] 态与伪
//   元素（滚动条/::after）走豁免/跳过；键盘态藏 tabbar、小屏
//   藏状态 pill 走 ALLOWLIST 注明；其余为非可点容器/文案/
//   spinner/空态（:empty）无可点证据不入审。无裸藏可点件。
// 口径诚实下限：静态 CSS 审计抓声明层缩小；运行时 JS 注入样式、
// 继承/级联最终计算值、% 父级尺寸不在此审计内，由真渲染热区量测
// 兜底（scripts/tap-render-check.mjs 进 e2e-gate）。
// 装饰徽标与容器在 ALLOWLIST 注明理由，不许默默加；allowlist 与
// markup 可点性跨行对账（注释里的伴随类不算伴随，见 auditAllowlistJs）。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const INTERACTIVE_TAIL = new Set([
  'btn', 'button', 'chip', 'tab', 'cta', 'pill', 'toggle', 'switch', 'expand',
  'retry', 'close', 'back', 'kind', 'tier', 'check', 'op', 'footnote', 'down',
  'stop', 'plus', 'send', 'menu-row', 'iconbtn', 'icon-btn', 'seg', 'more',
  'action', 'clear', 'eye', 'task', 'link', 'item', 'card', 'opt', 'option',
  'row', 'menu', 'summary', 'thumb', 'handle',
]);
const tailOf = (cls) => cls.replace(/^\./, '').split('__').pop().split('--')[0];
// 证据面从宽（R15）：转义点并入的单类名 .x-btn\.is-hidden 去转义
// 后是 x-btn.is-hidden，任一 点分段带交互尾缀即算可点证据；
// 豁免面从严，该类名不是 .is-hidden 状态类（stateExempt 另判）。
const classParts = (cls) => cls.replace(/^\./, '').split('.').filter(Boolean);
// 统一谓词（R16 P2）：尾段全名或 '-' 末词命中交互词、或尾段以
// btn/button 结尾（iconbtn/drawerbtn）即入判。尺寸面与 kill
// 证据面共用此谓词——此前 kill 面用末词、尺寸面用全名，抽屉
// 三件（drawer-row/chip/close）尺寸面 checked=0 全盲。
const isInteractiveClass = (cls) => classParts(cls).some((part) => {
  const tail = tailOf(part);
  return INTERACTIVE_TAIL.has(tail)
    || INTERACTIVE_TAIL.has(tail.split('-').pop())
    || /(?:btn|button)$/.test(tail);
});
const hasInteractiveTail = isInteractiveClass;
// 不可点的同名装饰/容器/伴随类（热区由伴随基类提供，见理由）
const ALLOWLIST = new Map([
  ['.chat-stream__chips', '容器'],
  ['.app-shell__drawer-chips', '抽屉快捷提问容器，热区在 __drawer-chip'],
  ['.home-skel__today', '骨架容器'],
  ['.home-skel__row', '骨架占位不可点'],
  ['.prim-seg', 'segmented 容器，热区在 __item'],
  ['.prim-chip__count', 'chip 内计数文本'],
  ['.prim-seg__label', 'segmented 内标签文本'],
  ['.sec-chip', '状态徽标 span，不可点'],
  ['.sec-hero__pill', '状态徽标不可点，小屏 display:none 藏徽标（R10 对账）'],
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
  ['.app-shell__tabbar', 'tab 容器热区在 __tab，键盘弹起 .is-kb-open 时 display:none 让位（R10 对账）'],
  ['.mem-panel__chips', 'chips 容器，热区在 prim-chip'],
  ['.settings__btn-row', '按钮行容器'],
  ['.avatar-picker__menu', '资料页菜单组容器，热区在 __menu-row'],
  ['.settings__entry-chip', '入口行图标底座，热区在 __entry-row'],
  ['.tasks__card', '日程卡容器，热区在卡内按钮'], 
  ['.settings__hero-pills', '徽标行容器'],
  ['.home-today__ic', '今天行内图标底座，热区在 __row'],
  ['.home-hero__summary', 'hero 今日总结文案，不可点（summary 词尾误判）'],
  ['.app-shell__drawer-ic', '抽屉行内图标底座，热区在 __drawer-row'],
  ['.sec-btn__ic', 'btn 内图标'],
  ['.sec-btn__chev', 'btn 内图标'],
  ['.sec-iconbtn__svg', 'iconbtn 内图标'],
  ['.app-shell__drawer-group', '抽屉分组容器，热区在 __drawer-row'],
  ['.sec-tl__row', '时间线展示行，不可点'],
  ['.settings__menu', '菜单容器，热区在 __menu-row'],
  ['.tasks__menu', '日程「··」菜单容器，热区在 __menu-item 48px（波4）'],
  ['.mem-item__menu', '记忆「··」菜单容器，热区在 __menu-item 48px（波4）'],
  ['.moments-menu', '朋友圈「··」浮层容器，热区在 __item 44px（波4）'],
  ['.states-inline-confirm__row', '确认按钮行容器'],
  ['.tasks__item', '待办条目容器，热区在内部按钮'],
  ['.settings__theme-check', '主题选中徽标，不可点，热区在 __theme-opt'],
  ['.settings__model-row-check', '模型选中徽标，不可点，热区在 __model-row'],
  // R16 盲区 50 类名逐一处置（末词入判后误判面）：真按钮
  // （drawer-row/chip/close、mode-seg、guide-cta、pop-item、
  // dispatch-send、manual-toggle、prim-chip、sec-back/check/
  // more、theme-opt、status-detail-summary、need-row 等）入判
  // 不进表；以下容器/徽标/文案/预览图明说豁免，markup 逐一核过。
  ['.app-shell__drawer-pill', '抽屉行内状态徽标 span，不可点，热区在 __drawer-row'],
  ['.chat-stream__guide-card', '引导卡容器 div，热区在 __guide-cta'],
  ['.connect__field-row', '表单行容器 div，热区在内部字段/按钮'],
  ['.connect__hero-link', '装饰流光点容器 span，不可点'],
  ['.connect__need-item', '待确认条目容器 li，热区在内部 prim-btn'],
  ['.mem-item', '记忆条目容器，热区在 __btn/__expand'],
  ['.mem-item--busy', '记忆条目忙碌态修饰，同容器不可点'],
  ['.mem-item--candidate', '记忆条目候选态修饰，同容器不可点'],
  ['.mem-panel__field-row', '搜索/添加表单行容器 form，热区在内部字段/按钮'],
  ['.prim-card', '卡片容器 section，热区在内部按钮'],
  ['.sec-chip--accent', '状态徽标修饰，同 .sec-chip 不可点'],
  ['.sec-chip--danger', '状态徽标修饰，同 .sec-chip 不可点'],
  ['.sec-chip--neutral', '状态徽标修饰，同 .sec-chip 不可点'],
  ['.sec-chip--ok', '状态徽标修饰，同 .sec-chip 不可点'],
  ['.sec-chip--warn', '状态徽标修饰，同 .sec-chip 不可点'],
  ['.sec-item', '日程条目容器 li，热区在内部 sec-check/按钮'],
  ['.settings__backup-summary', '备份预览文案 p，不可点（summary 词尾误判）'],
  ['.settings__pack-summary', '插件包状态/预览文案 p，不可点（summary 词尾误判）'],
  ['.settings__flow-row', '数据流向展示行容器 div，不可点'],
  ['.settings__preset-row', '供应商预设按钮行容器 div，热区在 __preset-btn'],
  ['.settings__saved-row', '已保存模型行容器 div，热区在 __saved-main/__saved-del（均 56 高）'],
  ['.settings__storage-row', '存储信息展示行 div，不可点'],
  ['.settings__sync-summary', '同步状态文案 p，不可点（summary 词尾误判）'],
  ['.settings__theme-thumb', '主题预览图 img，热区在 __theme-opt'],
  ['.app-shell__mode-summary', '细提示叠加态摘要文案 span，热区在 __mode-seg'],
  ['.app-shell__mode-more', '细提示「展开详情」文案 span，热区在 __mode-seg'],
  // 合并波（线 B/D）容器行：热区在内部真按钮，容器本身不可点
  ['.avatar-picker__search-row', '通讯录搜索行容器 div，热区在内部 input'],
  ['.avatar-picker__steps-row', '创建步骤指示行 div，不可点'],
  ['.avatar-picker__voice-row', '声音选择行容器 div，热区在 __voice-pick'],
  ['.avatar-picker__done-name-row', '创建完成名字行容器 div，不可点'],
  ['.chat-stream__menu', '长按菜单底 sheet 容器 div，热区在 __menu-item/__menu-cancel'],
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
    const s = String(v).trim().replace(/!\s*important$/i, '').trim();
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
      const fn = /^([a-z-]+)\(/i.exec(s.slice(i));
      if (fn) {
        i += fn[0].length;
        const args = parseArgs();
        if (!args) return null;
        const fnName = fn[1].toLowerCase();
        if (fnName === 'var') {
          return resolveVar(args[0].trim(), args.slice(1).join(','), depth);
        }
        const vals = args.map(a => pxValue(a, depth + 1));
        if (vals.some(x => x == null)) return null;
        if (fnName === 'calc') return vals.length === 1 ? vals[0] : null;
        if (fnName === 'min') return Math.min(...vals);
        if (fnName === 'max') return Math.max(...vals);
        if (fnName === 'clamp' && vals.length === 3) {
          return Math.max(vals[0], Math.min(vals[1], vals[2]));
        }
        return null;
      }
      const num = /^(\d*\.?\d+)([a-z]+)?/i.exec(s.slice(i));
      if (!num) return null;
      i += num[0].length;
      const unit = num[2] || '';
      if (!unit) return Number(num[1]);
      const u = unit.toLowerCase();
      return u in UNIT_PX ? Number(num[1]) * UNIT_PX[u] : null;
    };
    const out = parseSum();
    skipWs();
    return out != null && i >= s.length ? out : null;
  }
  return pxValue;
}

// CSS 标识符转义整面口径（R15 工程 P3）：类名/伪类名（含函数
// 伪类名）/属性名/元素名/id 里的转义与字面同义——.is\-hidden、
// :\6eot(...)、[\68idden]、\66ieldset 都须先按 token 去转义再
// 比对，不许逐式打补丁（R14 只覆盖类/伪类 token，函数伪类名
// 转义假豁免、属性名转义误红即由此来）。去转义只作用于单个
// ident token，绝不整串去转义：\.is-hidden 是类名含字面点、
// 不是状态类；属性值/引号内文本不参与 ident 比对。
const CSS_IDENT_SRC = String.raw`(?:\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|[\s\S])|[-\w\u0080-\uFFFF])+`;
const CSS_ESCAPE_RE = /^\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|[\s\S])/;
function unescapeCssIdent(raw) {
  return String(raw).replace(
    /\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|([\s\S]))/g,
    (_m, hex, ch) => (hex
      ? String.fromCodePoint(parseInt(hex, 16) || 0xfffd) : ch));
}
// 跳过引号串/属性段（转义感知），返回段后下标；非此形态返回 -1。
function skipQuotedOrAttr(text, i) {
  const c = text[i];
  if (c === '"' || c === "'") {
    let j = i + 1;
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue; }
      if (text[j] === c) return j + 1;
      j++;
    }
    return text.length;
  }
  if (c === '[') {
    let j = i + 1;
    while (j < text.length) {
      const skipped = skipQuotedOrAttr(text, j);
      if (skipped > j) { j = skipped; continue; }
      if (text[j] === '\\') {
        const esc = CSS_ESCAPE_RE.exec(text.slice(j));
        j += esc ? esc[0].length : 1;
        continue;
      }
      if (text[j] === ']') return j + 1;
      j++;
    }
    return text.length;
  }
  return -1;
}
// 找下一个函数伪类段（属性段/引号/转义冒号内不算）：
// 返回 {start, end, name（去转义 lowercase）, inner} 或 null。
// :\6eot(.a) 的 name 是 not、:\68 as(.a) 是 has、
// :\6e th-child(...) 是 nth-child，与字面写法同判。
function findFunctionPseudo(text, from = 0) {
  const headRe = new RegExp(String.raw`^::?(${CSS_IDENT_SRC})\(`);
  for (let i = from; i < text.length; i++) {
    const skipped = skipQuotedOrAttr(text, i);
    if (skipped > i) { i = skipped - 1; continue; }
    if (text[i] === '\\') {
      const esc = CSS_ESCAPE_RE.exec(text.slice(i));
      i += (esc ? esc[0].length : 1) - 1;
      continue;
    }
    if (text[i] !== ':') continue;
    const m = headRe.exec(text.slice(i));
    if (!m) continue;
    let d = 1; let j = i + m[0].length;
    const innerStart = j;
    while (j < text.length && d > 0) {
      const innerSkipped = skipQuotedOrAttr(text, j);
      if (innerSkipped > j) { j = innerSkipped; continue; }
      if (text[j] === '\\') {
        const esc = CSS_ESCAPE_RE.exec(text.slice(j));
        j += esc ? esc[0].length : 1;
        continue;
      }
      if (text[j] === '(') d++;
      else if (text[j] === ')') d--;
      j++;
    }
    return {
      start: i,
      end: j,
      name: unescapeCssIdent(m[1]).toLowerCase(),
      inner: text.slice(innerStart, d === 0 ? j - 1 : j),
    };
  }
  return null;
}

/** 按顶层逗号切选择器表（括号/属性/引号内逗号不切，:is(a,b) 不碎；
 * 转义逗号 \, 是类名字面逗号，同样不切，R15）。 */
function splitSelectorList(prelude) {
  const parts = [];
  let cur = ''; let d = 0; let quote = null;
  for (let i = 0; i < prelude.length; i++) {
    const c = prelude[i];
    if (quote) {
      cur += c;
      if (c === '\\' && i + 1 < prelude.length) { cur += prelude[++i]; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\\') {
      const esc = CSS_ESCAPE_RE.exec(prelude.slice(i));
      cur += esc ? esc[0] : c;
      i += (esc ? esc[0].length : 1) - 1;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '(' || c === '[') d++;
    if (c === ')' || c === ']') d--;
    if (c === ',' && d === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts.map(x => x.trim()).filter(Boolean);
}

/** 规则体拆声明段与嵌套规则（R7 CSS 嵌套）：嵌套 prelude 是
 * 最后一个 ';' 之后到 '{' 的文本。content:"{" 类字符串内花括号
 * 不处理（仓内无此形态，静态审计下限）。 */
function splitNested(body) {
  let decl = ''; const nested = []; let buf = ''; let i = 0;
  while (i < body.length) {
    if (body[i] === '{') {
      const semi = buf.lastIndexOf(';');
      decl += semi >= 0 ? buf.slice(0, semi + 1) : '';
      const prelude = (semi >= 0 ? buf.slice(semi + 1) : buf).trim();
      let depth = 1; let j = i + 1;
      while (j < body.length && depth > 0) {
        if (body[j] === '{') depth++;
        else if (body[j] === '}') depth--;
        j++;
      }
      nested.push({ prelude, body: body.slice(i + 1, j - 1) });
      buf = ''; i = j;
    } else { buf += body[i]; i++; }
  }
  decl += buf;
  return { decl, nested };
}

/** 解析 CSS 成规则表（含 @media/@supports/@layer/@container/@scope
 * 上下文与 CSS 嵌套规则展开），跳过 @keyframes 等；
 * @layer/@import 语句先剥。 */
export function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@(?:layer|import|charset|namespace)\b[^;{]*;/gi, '');
  const rules = [];
  const processRule = (sel, body, media) => {
    const { decl, nested } = splitNested(body);
    if (decl.trim() || !nested.length) rules.push({ selector: sel, decl, media });
    for (const n of nested) {
      const at = /^@(media|supports|layer|container|scope)\b/i.exec(n.prelude);
      if (at) {
        processRule(sel, n.body, n.prelude.replace(/^@\w+\s*/, `@${at[1].toLowerCase()} `));
      } else if (/^@/.test(n.prelude)) { /* 嵌套 keyframes 等跳过 */ }
      else {
        for (const nsel of splitSelectorList(n.prelude)) {
          const combined = nsel.includes('&')
            ? nsel.replaceAll('&', sel) : `${sel} ${nsel}`;
          processRule(combined, n.body, media);
        }
      }
    }
  };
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
      const at = /^@(media|supports|layer|container|scope)\b/i.exec(prelude);
      if (at) walk(body, prelude.replace(/^@\w+\s*/, `@${at[1].toLowerCase()} `));
      else if (/^@/.test(prelude)) { /* keyframes/font-face 等跳过 */ }
      else if (prelude) {
        for (const sel of splitSelectorList(prelude)) processRule(sel, body, media);
      }
      i = j;
    }
  };
  walk(clean, null);
  return rules;
}

/** 选择器最后一个复合段（组合符在括号/属性/引号外才算分隔；
 * 转义组合符/空白是 ident 字面字符，不算分隔，R15）。 */
function lastCompound(sel) {
  let d = 0; let quote = null; let last = 0;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '\\') {
      const esc = CSS_ESCAPE_RE.exec(sel.slice(i));
      i += (esc ? esc[0].length : 1) - 1;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(' || c === '[') d++;
    else if (c === ')' || c === ']') d--;
    else if (d === 0 && (c === '>' || c === '+' || c === '~' || /\s/.test(c))) last = i + 1;
  }
  return sel.slice(last).trim();
}

/** 剥 :not()/:has()（内里不是本体），并集组解包保留本体；
 * 函数伪类名转义与字面同判（:\6eot 即 :not，R15）。 */
function unwrapCompound(compound) {
  let out = compound;
  let cursor = 0;
  for (;;) {
    const fn = findFunctionPseudo(out, cursor);
    if (!fn) break;
    if (['not', 'has'].includes(fn.name)) {
      out = out.slice(0, fn.start) + out.slice(fn.end);
      cursor = fn.start;
    } else if (['where', 'is', 'matches', '-webkit-any', '-moz-any']
      .includes(fn.name)) {
      out = out.slice(0, fn.start) + fn.inner + out.slice(fn.end);
      cursor = fn.start;
    } else {
      cursor = fn.end;
    }
  }
  return out;
}

function compoundInfo(sel) {
  const raw = lastCompound(sel);
  const unwrapped = unwrapCompound(raw);
  // 属性名/类名/元素名/id 一律 token 去转义再比对（R15 整面）：
  // [\72ole=button]、.x\-btn、\62utton 与字面写法同判。
  const attrs = [];
  let noAttr = '';
  for (let i = 0; i < unwrapped.length; i++) {
    const skipped = unwrapped[i] === '['
      ? skipQuotedOrAttr(unwrapped, i) : -1;
    if (skipped > i) {
      const seg = unwrapped.slice(i, skipped);
      const m = new RegExp(String.raw`^\[\s*(${CSS_IDENT_SRC})\s*(?:[*^$|~]?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*[isIS]?)?\]$`)
        .exec(seg);
      if (m) {
        attrs.push([unescapeCssIdent(m[1]).toLowerCase(),
          unescapeCssIdent(m[2] ?? m[3] ?? m[4] ?? '')]);
      }
      i = skipped - 1;
      continue;
    }
    noAttr += unwrapped[i];
  }
  let noPseudo = '';
  for (let i = 0; i < noAttr.length;) {
    const fn = findFunctionPseudo(noAttr, i);
    const plain = new RegExp(String.raw`::?${CSS_IDENT_SRC}`).exec(noAttr.slice(i));
    if (noAttr[i] === ':' && fn && fn.start === i) {
      i = fn.end;
    } else if (noAttr[i] === ':' && plain && plain.index === 0) {
      i += plain[0].length;
    } else {
      noPseudo += noAttr[i];
      i++;
    }
  }
  // 类/id 扫描跳过转义序列：\.x-btn 是类名含字面点、不是 .x-btn
  const classes = [];
  let id = null;
  const identAt = new RegExp(String.raw`^(${CSS_IDENT_SRC})`);
  for (let i = 0; i < noPseudo.length; i++) {
    if (noPseudo[i] === '\\') {
      const esc = CSS_ESCAPE_RE.exec(noPseudo.slice(i));
      i += (esc ? esc[0].length : 1) - 1;
      continue;
    }
    if (noPseudo[i] === '.' || noPseudo[i] === '#') {
      const m = identAt.exec(noPseudo.slice(i + 1));
      if (!m) continue;
      if (noPseudo[i] === '.') classes.push(`.${unescapeCssIdent(m[1])}`);
      else if (id === null) id = unescapeCssIdent(m[1]);
      i += m[0].length;
    }
  }
  const elementMatch = new RegExp(
    String.raw`^(${CSS_IDENT_SRC}|\*)`).exec(noPseudo.trim());
  const element = elementMatch
    ? unescapeCssIdent(elementMatch[1]).toLowerCase() : null;
  return { raw, classes, attrs, element, id, universal: element === '*' };
}

function declRawValues(decl, prop) {
  // 属性名大小写不敏感（POINTER-EVENTS:NONE 同样不可点）
  return [...decl.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'gi'))]
    .map(m => m[1].trim());
}

/** 静态收缩因子：transform scale/scaleX/scaleY/matrix、scale 属性、zoom。
 * R7：scale(var(--s))/scale(calc(.5))/zoom:var(--z) 经 pxValue
 * 无量纲求值；求不出（未知 var）记 unknown，调用方按不可证违规。 */
function shrinkFactors(decl, pxValue = () => null) {
  let sx = 1; let sy = 1; const notes = []; const unknown = [];
  const num = (t) => {
    const s = String(t).trim();
    const m = /^(-?[\d.]+)(%)?$/.exec(s);
    if (m) return Number(m[1]) / (m[2] ? 100 : 1);
    const v = pxValue(s); // calc()/var() 无量纲
    if (v == null) unknown.push(s);
    return v;
  };
  // 函数实参平衡括号提取：scale(var(--s)) 内层括号不截断
  const fnArgs = (v, name) => {
    const out = []; const re = new RegExp(`\\b${name}\\(`, 'gi');
    for (const m of v.matchAll(re)) {
      let d = 1; let j = m.index + m[0].length; const start = j;
      while (j < v.length && d > 0) {
        if (v[j] === '(') d++;
        else if (v[j] === ')') d--;
        j++;
      }
      out.push(v.slice(start, j - 1));
    }
    return out;
  };
  const splitTop = (v, sep) => {
    const parts = []; let cur = ''; let d = 0;
    for (const c of v) {
      if (c === '(') d++;
      if (c === ')') d--;
      if (d === 0 && (sep === ',' ? c === ',' : /\s/.test(c))) {
        if (cur.trim()) parts.push(cur.trim());
        cur = ''; continue;
      }
      cur += c;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  };
  for (const v of declRawValues(decl, 'transform')) {
    for (const arg of fnArgs(v, 'scale')) {
      const [a, b] = splitTop(arg, ',').map(num);
      if (a != null) { sx *= Math.abs(a); sy *= Math.abs(b ?? a); notes.push(`scale(${arg.trim()})`); }
      else notes.push(`scale(${arg.trim()})`);
    }
    for (const arg of fnArgs(v, 'scaleX')) {
      const a = num(arg);
      if (a != null) sx *= Math.abs(a);
      notes.push(`scaleX(${arg.trim()})`);
    }
    for (const arg of fnArgs(v, 'scaleY')) {
      const a = num(arg);
      if (a != null) sy *= Math.abs(a);
      notes.push(`scaleY(${arg.trim()})`);
    }
    for (const arg of fnArgs(v, 'matrix')) {
      const p = splitTop(arg, ',').map(num);
      if (p.length === 6 && p[0] != null && p[3] != null) {
        sx *= Math.abs(p[0]); sy *= Math.abs(p[3]);
      }
      notes.push(`matrix(${arg.trim()})`);
    }
    for (const arg of fnArgs(v, 'matrix3d')) {
      const p = splitTop(arg, ',').map(num);
      if (p.length === 16 && p[0] != null && p[5] != null) {
        sx *= Math.abs(p[0]); sy *= Math.abs(p[5]);
      }
      notes.push('matrix3d(...)');
    }
  }
  for (const v of declRawValues(decl, 'scale')) {
    if (v.trim().replace(/!\s*important$/i, '').trim().toLowerCase() === 'none') continue;
    const [a, b] = splitTop(v, ' ').map(num);
    if (a != null) { sx *= Math.abs(a); sy *= Math.abs(b ?? a); }
    notes.push(`scale: ${v}`);
  }
  for (const v of declRawValues(decl, 'zoom')) {
    if (v.trim().replace(/!\s*important$/i, '').trim().toLowerCase() === 'normal') continue;
    const a = num(v);
    if (a != null) { sx *= Math.abs(a); sy *= Math.abs(a); }
    notes.push(`zoom: ${v}`);
  }
  return { sx, sy, notes, unknown };
}

const SIZE_KEYWORDS = new Set([
  'auto', 'none', 'normal', 'inherit', 'initial', 'unset', 'revert',
  'fit-content', 'max-content', 'min-content', 'stretch',
]);

export function auditTapCss(css, file = '<css>') {
  const violations = [];
  let checked = 0;
  const rules = parseCssRules(css);
  // 自定义属性作用域（R7）：只认全局选择器（:root/html/body/
  // */:host）定义 + 本规则内定义（后者优先）。无关选择器上的
  // 同名定义不参与求值——旧口径全文件后定义覆盖，.other{--h:
  // 100px} 能把 .x-btn{--h:20px;height:var(--h)} 洗成达标。
  // 祖先选择器继承的 var 静态不可判，按未知 var 不可证处理。
  const globalProps = new Map();
  for (const r of rules) {
    if (!/^(:root|html|body|\*|:host)(\[[^\]]*\])?$/.test(r.selector.trim())) continue;
    for (const m of r.decl.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      globalProps.set(m[1], m[2].trim());
    }
  }
  // 同选择器同上下文合并（基类判定看合并声明）
  const merged = new Map();
  for (const r of rules) {
    const key = `${r.media || ''}|${r.selector.replace(/^button(?=\.)/, '')}`;
    const prev = merged.get(key);
    if (prev) prev.decl += `;${r.decl}`;
    else merged.set(key, { ...r, selector: r.selector.replace(/^button(?=\.)/, '') });
  }
  for (const { selector: sel, decl, media } of merged.values()) {
    const localProps = new Map(globalProps);
    for (const m of decl.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      localProps.set(m[1], m[2].trim());
    }
    const pxValue = makePxValue(localProps);
    const declValues = (d, prop) => declRawValues(d, prop)
      .map(v => pxValue(v)).filter(v => v != null);
    const info = compoundInfo(sel);
    const { classes } = info;
    const cursorPointer = /cursor\s*:\s*pointer\b/i.test(decl);
    const interactive = classes.filter(isInteractiveClass);
    const attrInteractive = info.attrs.some(([name, val]) =>
      (name === 'role' && /^(button|tab|switch|menuitem|option|link|checkbox|radio)$/.test(val))
      || (name === 'type' && /^(button|submit|checkbox|radio)$/.test(val))
      || (name === 'tabindex' && val !== '-1'));
    const elementInteractive = ['button', 'a', 'summary', 'select'].includes(info.element)
      || (info.element === 'input' && attrInteractive);
    const declaresSize = /(?:^|;)\s*(?:min-|max-)?(?:height|width|block-size|inline-size)\s*:/i.test(decl)
      || /(?:^|;)\s*flex(?:-basis)?\s*:/i.test(decl);
    const shrink = shrinkFactors(decl, pxValue);
    const declaresClip = declRawValues(decl, 'clip-path')
      .some(v => v.trim().replace(/!\s*important$/i, '').trim().toLowerCase() !== 'none');
    const declaresShrink = shrink.notes.length > 0 || declaresClip;
    // 不可点构造（R8，R9 扩大小写/权重/隐形）：末值胜出
    // （!important 优先，关键字 lowercase 比较，NONE/HIDDEN/
    // UNSET 不绕过）；all 重置看同规则内是否有高度 ≥44 以同等
    // 或更高权重胜出——all:unset;min-height:44px 是合法重写
    // 基类形态，all:unset !important;min-height:44px 是假恢复
    // （important 的 all 胜普通高度），须 min-height 同带
    // !important 且在其后才算恢复；反之普通 all 配 important
    // 高度（任意位置）真恢复。
    const stripImportant = (v) => v.replace(/!\s*important$/i, '').trim();
    const isImportant = (v) => /!\s*important$/i.test(v.trim());
    const lastRawDecl = (prop) => {
      const vals = declRawValues(decl, prop).map(v => v.trim());
      if (!vals.length) return null;
      const imp = vals.filter(isImportant);
      return imp.length ? imp[imp.length - 1] : vals[vals.length - 1];
    };
    // kill 值 var() 解析（R10）：与尺寸口径一致——同文件全局/
    // 本规则自定义属性或 fallback 可解析时按解析值判，不可
    // 解析记 unprovable（调用方判不可证违规，不默认不杀）。
    // 自定义属性名大小写敏感，var 名不 lowercase。
    const resolveKeyword = (raw, depth = 0) => {
      if (raw == null || depth > 8) return null;
      const v = stripImportant(raw).trim();
      const m = /^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/i.exec(v);
      if (!m) return /var\(/i.test(v) ? null : v.toLowerCase();
      if (localProps.has(m[1])) return resolveKeyword(localProps.get(m[1]), depth + 1);
      if (m[2] != null && m[2].trim() !== '') return resolveKeyword(m[2], depth + 1);
      return null;
    };
    const killState = (prop, killValues) => {
      const raw = lastRawDecl(prop);
      if (raw == null) return { kill: false, unprovable: null };
      const resolved = resolveKeyword(raw);
      if (resolved == null) {
        return { kill: false, unprovable: stripImportant(raw).trim() };
      }
      return { kill: killValues.includes(resolved), unprovable: null };
    };
    const peState = killState('pointer-events', ['none']);
    const displayState = killState('display', ['none']);
    const cvState = killState('content-visibility', ['hidden']);
    const visState = killState('visibility', ['hidden', 'collapse']);
    const pointerNone = peState.kill;
    const displayNone = displayState.kill;
    const cvHidden = cvState.kill;
    const visibilityHidden = visState.kill;
    const opacityRaw = lastRawDecl('opacity');
    const opacityValue = opacityRaw == null ? null : (() => {
      const v = stripImportant(opacityRaw).trim().toLowerCase();
      const pct = /^(-?[\d.]+)%$/.exec(v);
      return pct ? Number(pct[1]) / 100 : pxValue(v);
    })();
    const opacityZero = opacityValue != null && opacityValue <= 0;
    const opacityUnprovable = opacityRaw != null && /var\(/i.test(opacityRaw)
      && opacityValue == null
      ? stripImportant(opacityRaw).trim() : null;
    const killUnprovable = [
      ['pointer-events', peState], ['display', displayState],
      ['content-visibility', cvState], ['visibility', visState],
    ].filter(([, st]) => st.unprovable)
      .map(([prop, st]) => [prop, st.unprovable]);
    if (opacityUnprovable) killUnprovable.push(['opacity', opacityUnprovable]);
    const segments = decl.split(';').map(s => s.trim()).filter(Boolean);
    let allResetValue = null;
    let allResetIdx = -1;
    let allResetImportant = false;
    let allUnprovable = null;
    let allUnprovableIdx = -1;
    let allUnprovableImportant = false;
    segments.forEach((seg, idx) => {
      const m = /^all\s*:\s*(.+)$/i.exec(seg);
      if (!m) return;
      // all 值 var() 与 kill 值同口径（R11）：:root{--a:unset}
      // .x-btn{all:var(--a)} 按解析值 unset 判重置；未知 var
      // 不可证，不许默认不重置；解析出非 CSS-wide 关键字
      // （如 var(--a,block)）是无效声明、浏览器丢弃，不判。
      const resolved = resolveKeyword(m[1]);
      if (resolved == null) {
        allUnprovable = stripImportant(m[1]).trim();
        allUnprovableIdx = idx;
        allUnprovableImportant = isImportant(seg);
        return;
      }
      if (!['unset', 'initial', 'inherit', 'revert', 'revert-layer']
        .includes(resolved)) return;
      const imp = isImportant(seg);
      // 生效重置：important 者胜普通者，同权重末者胜
      if (allResetIdx < 0 || imp || !allResetImportant) {
        allResetValue = resolved; allResetIdx = idx; allResetImportant = imp;
      }
    });
    const restoredAfter = (resetIdx, resetImportant) => resetIdx >= 0
      && segments.some((seg, idx) => {
        const m = /^(?:min-height|height|min-block-size|block-size)\s*:\s*(.+)$/i.exec(seg);
        if (!m || (pxValue(m[1]) ?? 0) < 44) return false;
        const imp = isImportant(seg);
        if (imp && !resetImportant) return true; // 高权重任意位置胜
        return imp === resetImportant && idx > resetIdx; // 同权重后者胜
      });
    const allReset = allResetIdx >= 0
      && !restoredAfter(allResetIdx, allResetImportant);
    // all:var(--未知) 后同权重恢复高度：无论 var 解析成重置
    // 还是无效声明，高度都胜出，可证达标不报。
    const allUnprovableKill = allUnprovable
      && !restoredAfter(allUnprovableIdx, allUnprovableImportant);
    const declaresKill = pointerNone || displayNone || cvHidden || visibilityHidden
      || opacityZero || allReset || allUnprovableKill || killUnprovable.length > 0;
    // 豁免判定先剥 :not()/:has() 内里（R10）：:not(.is-hidden)/
    // :not([hidden]) 是明确非隐藏态，内里状态类不豁免；:has()
    // 里是后代状态、不是本体隐藏态，同样不豁免。:is()/:where()
    // 包裹的本体状态类保留豁免。aria-disabled="false" 非禁用态。
    // 状态形态锚定本体位（R11）+ kill 目标复合选择器（R12）：
    // 属性形态只认属性名位（[data-aria-disabled]/类名含
    // aria-disabled 子串不算），值 ="false" 非禁用/隐藏态；
    // 类/伪类形态后不许 [\w-]（.is-hidden-x 不是隐藏态）；
    // 属性选择器整体剥掉后再判类形态，属性值里的 ".is-hidden"
    // 不算状态类。豁免只认最后一个复合选择器（kill 目标本体）
    // 上的状态形态——整条选择器含状态串即豁免曾让兄弟
    // （.is-hidden + .x-btn）、:is 并集分支（.x-btn:is(
    // .is-hidden,.other)）、祖先 [disabled] 全零违规。祖先链
    // （后代/子组合符相连）上 [hidden]/.is-hidden 语义确隐藏、
    // fieldset[disabled]/fieldset:disabled 确禁用后代，保留
    // 豁免；兄弟组合符（+/~）之前的复合段不是祖先，不算。
    // 转义整面（R15 工程 P3）：函数伪类名/属性名/元素名与类/
    // 伪类 token 同走 token 去转义——:\6eot(.is-hidden) 是
    // :not 不假豁免、:\69s(.is-hidden,.other) 并集含非状态支
    // 不豁免、[\68idden]/[dis\61 bled] 是真状态属性不误红。
    const stateExempt = (() => {
      const UNION_PSEUDOS = ['is', 'where', 'matches', '-webkit-any', '-moz-any'];
      // 剥 :not()/:has() 段（转义名同判；属性段/引号内不剥，
      // [data-x=":not(.is-hidden)"] 是属性值不是伪类）。
      const stripNotHas = (text) => {
        let out = text;
        let cursor = 0;
        for (;;) {
          const fn = findFunctionPseudo(out, cursor);
          if (!fn) break;
          if (fn.name === 'not' || fn.name === 'has') {
            out = out.slice(0, fn.start) + out.slice(fn.end);
            cursor = fn.start;
          } else {
            cursor = fn.end;
          }
        }
        return out;
      };
      // 剥全部函数伪类括号段（R13 P3）：:nth-child(1 of
      // .is-hidden)/:host(.is-hidden) 内里状态串不是本体状态，
      // 子串命中误豁免。并集组已在 compoundExempt 另判（每支
      // 须带状态），到这里的段一律剥。转义名同判（R15）：
      // :\6e th-child(1 of .is-hidden) 同样整段剥。
      const stripFunctionPseudos = (text) => {
        let out = text;
        for (;;) {
          const fn = findFunctionPseudo(out);
          if (!fn) break;
          out = out.slice(0, fn.start) + out.slice(fn.end);
        }
        return out;
      };
      // 属性段清单（名/值 token 去转义）+ 剥属性段后的文本：
      // 属性值里的状态串不算状态类，值转义 false 同判非状态。
      const splitAttrs = (text) => {
        const attrs = [];
        let noAttr = '';
        for (let i = 0; i < text.length; i++) {
          const skipped = text[i] === '['
            ? skipQuotedOrAttr(text, i) : -1;
          if (skipped > i) {
            const seg = text.slice(i, skipped);
            const m = new RegExp(String.raw`^\[\s*(${CSS_IDENT_SRC})\s*(?:[~|^$*]?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*[isIS]?)?\]$`)
              .exec(seg);
            if (m) {
              attrs.push({
                name: unescapeCssIdent(m[1]).toLowerCase(),
                val: unescapeCssIdent(m[2] ?? m[3] ?? m[4] ?? '')
                  .toLowerCase(),
              });
            }
            i = skipped - 1;
            continue;
          }
          noAttr += text[i];
        }
        return { attrs, noAttr };
      };
      // 单个复合段（已剥 :not/:has、并集组另判）的状态判定：
      // mode 'self' 本体全状态形态；'ancestor' 只认确隐藏形态
      // （hidden 类/属性）+ fieldset 禁用。
      const compoundState = (compound, mode) => {
        const bare = stripFunctionPseudos(stripNotHas(compound));
        const { attrs, noAttr } = splitAttrs(bare);
        const elementMatch = new RegExp(
          String.raw`^(${CSS_IDENT_SRC})`).exec(noAttr.trim());
        const isFieldset = elementMatch
          && unescapeCssIdent(elementMatch[1]).toLowerCase() === 'fieldset';
        for (const { name, val } of attrs) {
          if (val === 'false') continue;
          if (mode === 'self'
            && ['disabled', 'hidden', 'aria-disabled'].includes(name)) return true;
          if (mode === 'ancestor' && name === 'hidden') return true;
          if (mode === 'ancestor' && isFieldset && name === 'disabled') return true;
        }
        // 类/伪类 token 整段抓取后去转义再比对（不整串去转义：
        // \.is-hidden 是类名含字面点、不是状态类，不许假豁免）；
        // token 续字含非 ASCII，.is-hiddené 不是隐藏态。扫描跳过
        // 转义序列，字面点/冒号不冒充类/伪类起始。
        const classNames = [];
        const pseudoNames = [];
        const identAt = new RegExp(String.raw`^(${CSS_IDENT_SRC})`);
        for (let i = 0; i < noAttr.length; i++) {
          if (noAttr[i] === '\\') {
            const esc = CSS_ESCAPE_RE.exec(noAttr.slice(i));
            i += (esc ? esc[0].length : 1) - 1;
            continue;
          }
          if (noAttr[i] === '.') {
            const m = identAt.exec(noAttr.slice(i + 1));
            if (m) { classNames.push(unescapeCssIdent(m[1])); i += m[0].length; }
          } else if (noAttr[i] === ':') {
            const m = identAt.exec(
              noAttr.slice(i + (noAttr[i + 1] === ':' ? 2 : 1)));
            if (m) {
              pseudoNames.push(unescapeCssIdent(m[1]).toLowerCase());
              i += m[0].length;
            }
          }
        }
        if (mode === 'self') {
          return pseudoNames.includes('disabled')
            || classNames.includes('is-disabled')
            || classNames.includes('is-hidden');
        }
        return classNames.includes('is-hidden')
          || (isFieldset && pseudoNames.includes('disabled'));
      };
      // 复合段含并集组（:is/:where 及旧名 :matches/:-webkit-any/
      // :-moz-any，R13 P3；转义名同判，R15）：组外状态形态直接
      // 算；组内须每个并集分支都带状态形态才算（单分支
      // :is(.is-hidden) 等于本体，一支 .other 即有非状态匹配面，
      // 不豁免）。非并集函数伪类整段留组外、由 compoundState
      // 剥除，内里并集组不冒充本体组。
      const compoundExempt = (compound, mode) => {
        const bare = stripNotHas(compound);
        const groups = [];
        let outside = '';
        let cursor = 0;
        for (;;) {
          const fn = findFunctionPseudo(bare, cursor);
          if (!fn) { outside += bare.slice(cursor); break; }
          if (UNION_PSEUDOS.includes(fn.name)) {
            outside += bare.slice(cursor, fn.start);
            groups.push(fn.inner);
          } else {
            outside += bare.slice(cursor, fn.end);
          }
          cursor = fn.end;
        }
        if (compoundState(outside, mode)) return true;
        return groups.some(inner => splitSelectorList(inner)
          .every(branch => selectorExempt(branch, mode)));
      };
      // 拆复合段 + 组合符（括号/属性/引号外才算分隔）
      const splitCompounds = (text) => {
        const parts = [];
        let cur = ''; let d = 0; let quote = null; let comb = null;
        const flush = () => {
          if (cur.trim()) parts.push({ compound: cur.trim(), comb });
          cur = '';
        };
        for (let k = 0; k < text.length; k++) {
          const c = text[k];
          if (quote) {
            cur += c;
            if (c === '\\' && k + 1 < text.length) cur += text[++k];
            else if (c === quote) quote = null;
            continue;
          }
          if (c === '"' || c === "'") { quote = c; cur += c; continue; }
          // CSS 转义序列整段入当前复合段（R14 P3）：\- \> \ 空格
          // 与十六进制转义的终止空白（.is\2d hidden）不是组合符/
          // 后代分隔，拆开会把状态类拆没。
          if (c === '\\') {
            const esc = CSS_ESCAPE_RE.exec(text.slice(k));
            cur += esc ? esc[0] : c;
            k += (esc ? esc[0].length : 1) - 1;
            continue;
          }
          if (c === '(' || c === '[') d++;
          else if (c === ')' || c === ']') d--;
          if (d === 0 && (c === '>' || c === '+' || c === '~')) {
            flush(); comb = c; continue;
          }
          if (d === 0 && /\s/.test(c)) {
            if (cur.trim()) { flush(); comb = ' '; }
            continue;
          }
          // 显式组合符后的空白不覆盖 comb（.a > .b 的 > 不变后代）
          cur += c;
        }
        flush();
        return parts;
      };
      // 整条（子）选择器豁免判定：本体段按 mode 判，祖先链段
      // （自本体向前、组合符为后代/子）按确隐藏口径判；遇兄弟
      // 组合符即断链，其前复合段与本体无祖先关系。
      function selectorExempt(text, mode) {
        const parts = splitCompounds(text);
        if (!parts.length) return false;
        if (compoundExempt(parts[parts.length - 1].compound, mode)) return true;
        for (let k = parts.length - 1; k > 0; k--) {
          if (parts[k].comb !== ' ' && parts[k].comb !== '>') break;
          if (compoundExempt(parts[k - 1].compound, 'ancestor')) return true;
        }
        return false;
      }
      return selectorExempt(sel, 'self');
    })();
    // 可点证据：交互类 / cursor / 可点元素 / 可点属性 / id+尺寸 /
    // 通配符+尺寸 / 属性-only 后代+尺寸（.wrap [data-x]{height:20px}）
    // kill 构造证据（R8 扩围，R16 与尺寸面统一谓词）：连字符
    // 末词真可点类（prim-chip/__drawer-row 类）单独出现
    // pointer-events:none 等构造时也算可点证据，不许漏抓；
    // 容器/徽标误判走 ALLOWLIST 明说（R16 盲区 50 类名逐一处置）。
    const killEvidence = declaresKill && classes.some(hasInteractiveTail);
    const evidence = interactive.length > 0 || cursorPointer || elementInteractive
      || attrInteractive || killEvidence
      || (!!info.id && declaresSize)
      || (info.universal && (declaresSize || declaresShrink || declaresKill))
      || (!classes.length && !info.element && info.attrs.length > 0 && declaresSize);
    if (!evidence) continue;
    // allowlist 豁免只给不可点装饰：带 cursor:pointer 转可点即取消豁免
    if (classes.length && classes.every(c => ALLOWLIST.has(c)) && !cursorPointer
      && !elementInteractive && !attrInteractive) continue;
    // 伪元素不是热区本体（::before/::after/::-webkit-scrollbar
    // 等，转义名 ::\62efore 同判，R15；属性值里的 :: 不算）
    if (new RegExp(String.raw`::${CSS_IDENT_SRC}`)
      .test(info.raw.replace(/\[[^\]]*\]/g, ''))) continue;
    if (['svg', 'i', 'img'].includes(info.element)) continue;
    // 无尺寸无收缩的元素/属性基线规则（button{padding:0}）不判：
    // 热区由组件类提供，这里只抓声明层缩小。
    if (!classes.length && !declaresSize && !declaresShrink && !declaresKill) continue;
    checked++;
    const where = `${file} ${sel}${media ? ` ${media}` : ''}`;
    // 逻辑尺寸同审（横排书写模式：block=height、inline=width）
    const heights = [...declValues(decl, 'height'), ...declValues(decl, 'block-size')];
    const minHeights = [...declValues(decl, 'min-height'), ...declValues(decl, 'min-block-size')];
    const widths = [...declValues(decl, 'width'), ...declValues(decl, 'inline-size')];
    const minWidths = [...declValues(decl, 'min-width'), ...declValues(decl, 'min-inline-size')];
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
    for (const prop of ['max-height', 'max-width', 'max-block-size', 'max-inline-size']) {
      for (const v of declValues(decl, prop)) {
        if (v < 44) violations.push(`${where}: ${prop} ${Math.round(v * 10) / 10}px < 44px 热区`);
      }
    }
    // 尺寸不可证：声明了尺寸但求不出 px（未知 var 如 --tap-small、
    // ch/ex 等）且非关键字非 %——不可证不许默认达标。
    for (const prop of ['height', 'min-height', 'width', 'min-width', 'max-height', 'max-width',
      'block-size', 'min-block-size', 'max-block-size', 'inline-size', 'min-inline-size', 'max-inline-size']) {
      for (const raw of declRawValues(decl, prop)) {
        const v = raw.replace(/!\s*important$/i, '').trim();
        if (SIZE_KEYWORDS.has(v.toLowerCase()) || v.includes('%')) continue;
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
    // 收缩因子不可证：scale(var(--未知))/zoom:var(--未知) 求不出
    // 因子，不许默认不缩（瞬态伪类除外，同上口径）。
    if (shrink.unknown.length && !/:(active|hover|focus)/.test(sel)) {
      violations.push(`${where}: ${shrink.notes.join(' + ')} 收缩因子不可证`
        + `（未知 var: ${shrink.unknown.join(', ')}），不许默认达标`);
    }
    // clip-path 裁剪（R7）：inset 按基数折算裁后热区；非 inset
    // 形态（polygon/circle/ellipse/path/rect/url）静态不可证。
    // 渲染量测 rect 看不见裁剪，此处是唯一防线（瞬态伪类除外）。
    if (declaresClip && !/:(active|hover|focus)/.test(sel)) {
      const baseH = Math.max(44, ...heights, ...minHeights);
      const baseW = Math.max(44, ...widths, ...minWidths);
      for (const raw of declRawValues(decl, 'clip-path')) {
        const v = raw.replace(/!\s*important$/i, '').trim();
        if (v.toLowerCase() === 'none') continue;
        const inset = /^inset\((.*)\)$/i.exec(v);
        if (!inset) {
          violations.push(`${where}: clip-path: ${v} 裁剪后热区不可证 ≥44px（非 inset 形态）`);
          continue;
        }
        const args = splitCssValues(inset[1].split(/\bround\b/)[0]);
        const sides = args.length === 1 ? [args[0], args[0], args[0], args[0]]
          : args.length === 2 ? [args[0], args[1], args[0], args[1]]
          : args.length === 3 ? [args[0], args[1], args[2], args[1]]
          : args.slice(0, 4);
        const px = sides.map((a, idx) => {
          const pct = /^(-?[\d.]+)%$/.exec(a.trim());
          if (pct) return Number(pct[1]) / 100 * (idx % 2 === 0 ? baseH : baseW);
          return pxValue(a);
        });
        if (px.some(x => x == null)) {
          violations.push(`${where}: clip-path: ${v} 裁剪量不可证（未知 var/单位）`);
          continue;
        }
        const effH = baseH - px[0] - px[2];
        const effW = baseW - px[1] - px[3];
        if (effH < 44 - 1e-9 || effW < 44 - 1e-9) {
          violations.push(`${where}: clip-path: ${v} 把热区裁到约 `
            + `${Math.round(effW)}x${Math.round(effH)}px < 44px`);
        }
      }
    }
    // flex 主轴封顶（R7）：flex:0 0 <44px 或 flex-basis<44 且
    // grow=0 时主轴尺寸被封在 <44（行/列容器封哪轴都破一维）。
    // flex:1（basis 0% 靠 grow 撑）与 % basis 不判。
    {
      const growDecl = declRawValues(decl, 'flex-grow')[0];
      const grow = growDecl != null ? Number(growDecl) : null;
      const checkBasis = (rawBasis, label) => {
        const b = rawBasis.trim();
        if (SIZE_KEYWORDS.has(b.toLowerCase()) || b.includes('%')) return;
        const v = pxValue(b);
        if (v == null) {
          violations.push(`${where}: ${label}: ${b} 主轴尺寸不可证 ≥44px（未知 var/单位）`);
        } else if (v < 44) {
          violations.push(`${where}: ${label} ${Math.round(v * 10) / 10}px < 44px 热区（flex 主轴封顶）`);
        }
      };
      for (const raw of declRawValues(decl, 'flex')) {
        const parts = splitCssValues(raw.replace(/!\s*important$/i, ''));
        if (parts.length === 3 && Number(parts[0]) === 0) checkBasis(parts[2], 'flex');
        else if (parts.length === 2 && Number(parts[0]) === 0
          && !/^-?[\d.]+$/.test(parts[1])) checkBasis(parts[1], 'flex');
      }
      if (grow === null || grow === 0) {
        for (const raw of declRawValues(decl, 'flex-basis')) {
          checkBasis(raw.replace(/!\s*important$/i, ''), 'flex-basis');
        }
      }
    }
    // 不可点构造（R8）：rect 达标但点不到/不渲染，量测看不见。
    // 禁用/隐藏态形态豁免（stateExempt），其余一律违规。
    if (!stateExempt && pointerNone) {
      violations.push(`${where}: pointer-events:none 使热区不可点`
        + '（禁用态请用 [disabled]/.is-disabled 形态明说）');
    }
    if (!stateExempt && displayNone) {
      violations.push(`${where}: display:none 使热区不渲染不可点`
        + '（隐藏态请用 [hidden]/.is-hidden 形态明说，容器/徽标进 ALLOWLIST 注明）');
    }
    if (!stateExempt && cvHidden) {
      violations.push(`${where}: content-visibility:hidden 使热区不渲染不可点`
        + '（隐藏态请用 [hidden]/.is-hidden 形态明说）');
    }
    if (!stateExempt && visibilityHidden) {
      violations.push(`${where}: visibility:hidden 使热区看不见不可点`
        + '（隐藏态请用 [hidden]/.is-hidden 形态明说）');
    }
    if (!stateExempt && opacityZero) {
      violations.push(`${where}: opacity:0 使热区看不见（rect 达标但不可见）`
        + '（隐藏态请用 [hidden]/.is-hidden 形态明说）');
    }
    if (!stateExempt) {
      for (const [prop, raw] of killUnprovable) {
        violations.push(`${where}: ${prop}: ${raw} 不可证非不可点值`
          + '（kill 值未知 var，与尺寸口径一致：不可证即违规，不许默认不杀）');
      }
    }
    if (!stateExempt && allReset) {
      violations.push(`${where}: all:${allResetValue} 清掉热区尺寸且未以同等/更高权重恢复 `
        + 'min-height/height ≥44px（!important 的 all 须同权重高度），热区不可证达标');
    }
    if (!stateExempt && allUnprovableKill && !allReset) {
      violations.push(`${where}: all: ${allUnprovable} 不可证非重置值`
        + '（all 值未知 var，与 kill 值口径一致：不可证即违规，不许默认不重置）');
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
    const lineHeightRaw = declRawValues(decl, 'line-height')[0]?.trim().toLowerCase();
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
 * allowlist 类被建成可点元素（button/a 创建调用、<button>/<a href>
 * 模板标签、button 变量/创建链的 classList.add/toggle 后补类，
 * 跨行整段判定）且同元素无伴随热区基类 → 豁免失效。
 * 口径下限：跨函数传入的元素后补类、变量拼类名、非字面量
 * classList 参数不在此对账内（R7 收窄明说）。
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
  // <a> 模板（R7）：带 href 或 role=button 才算可点，纯锚点占位不判
  for (const m of clean.matchAll(/<a\b[^>]*>/gs)) {
    if (/\bhref\s*=/.test(m[0]) || /\brole\s*=\s*(['"])button\1/.test(m[0])) {
      sites.push(m[0]);
    }
  }
  // classList 后补类（R7）：button/a 变量与创建链直接 .classList
  const buttonVars = new Map(); // 变量名 -> 创建调用文本（companion 判定）
  for (const m of clean.matchAll(
    /(?:const|let|var)\s+(\w+)\s*=\s*(?:el|h|createElement|button)\s*\(\s*(['"])(button|a)\2/g)) {
    const openIdx = clean.indexOf('(', m.index);
    buttonVars.set(m[1], balancedCall(clean, openIdx));
  }
  for (const m of clean.matchAll(
    /(\w+)\.classList\.(?:add|toggle)\s*\(([^)]*)\)/g)) {
    const creation = buttonVars.get(m[1]);
    if (creation) sites.push(`${creation} ${m[2]}`);
  }
  for (const m of clean.matchAll(
    /\b(?:el|h|createElement|button)\s*\(\s*(['"])(button|a)\1/g)) {
    const openIdx = clean.indexOf('(', m.index);
    const call = balancedCall(clean, openIdx);
    const after = clean.slice(openIdx + call.length, openIdx + call.length + 80);
    const add = /^\.classList\.(?:add|toggle)\s*\(([^)]*)\)/.exec(after);
    if (add) sites.push(`${call} ${add[1]}`);
  }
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { checked, violations } = auditTapTargets();
  if (violations.length) {
    console.error(`tap-target audit FAIL (${violations.length}):\n` + violations.join('\n'));
    process.exit(1);
  }
  console.log(`tap-target audit PASS: ${checked} 条可点规则（含后代/修饰/@media/@supports/@layer/width/max-height/逻辑尺寸/flex封顶/clip-path/scale含var/zoom/matrix/嵌套CSS/元素/属性/通配/:where/all重置含!important权重/pointer-events/display:none/content-visibility/visibility/opacity:0/kill值var不可证/all值var同口径/:not不误豁免/状态形态锚定本体位+kill目标复合选择器（兄弟/:is并集/祖先disabled不误豁免）/@MEDIA大小写不敏感/BEM连字符元素末词入判（抽屉row/chip/close在审，R16），calc/min/clamp/pt/vh 求值，allowlist 跨行+a模板+classList对账）热区均 ≥44px（静态声明层下限）`);
}
