// C14 基础件与图标 — button / field / badge / segmented / card / chip / icon / esc
//
// 约定（docs/frontend-components-contract.md §2.3 / §3 C14）：
// - 零依赖原生 ESM；颜色只引用 C01 token 变量，本文件与 primitives.css 无硬编码色值。
// - 字符串构建器（button/badge/chip/card/icon）内部统一 esc()，调用方拼 innerHTML 安全；
//   需要行为的件（field 清除钮、segmented 键盘）用 mount* 工厂，返回 {update, destroy, ...}。
// - 所有可点件触控热区 ≥44px（--tap），视觉尺寸可以更小，热区不缩水。
// - 图标：lucide 风格线性 SVG（24 viewBox、stroke 2、round 端点），零 emoji。
//   注册表是全 App 唯一图标真源（R2 M4：index.html sprite 已删，未注册名返回空串
//   显式暴露，不再回退第二套系统）；el/iconEl/fmtBytes 亦为共享单实现，
//   组件禁止私造同名工具。
// - 字符串构建器全部走白名单（R2 M14）：variant/type/tone 枚举、size/strokeWidth
//   数值钳制、className 逐 token 校验、id/data-action 字符集校验，属性尾巴拼不进去。

/** HTML 转义：所有用户文本进 innerHTML 前必须过这里（或用 textContent）。 */
export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * 行内富文本单源（R13 收口，模拟器目视瑕疵：助理气泡 `**冰美式**`
 * 原样显示）：只认 **bold** / *italic* / `code` 三式，其余 Markdown
 * （标题/列表/链接/图片）不渲染、原样留字，不假装全量 Markdown。
 * 安全口径：先 esc 全文再注入本函数自造的 strong/em/code 标签，
 * 原文里的 <script> 等一律转义后进 innerHTML；code 段内不解析
 * 星号。未闭合标记（流式半截）原样显示，闭合后下一帧成形。
 * 调用方只许对助理回复用；用户文本仍走 textContent 原样。
 * 斜体边界（R14 体验 P3）：单星号在普通文本里常是乘号/通配符，
 * 宁可少渲染斜体、不可吃星号改义——斜体内文禁含分句标点与
 * 等号（，。；：、！？,.;:!?=\n，跨分句不配对），首尾禁标点/
 * 空白（*.log 的星号不被吃），开星号前/闭星号后紧贴 ASCII
 * 字母数字不配对（3*4*5、2*3=6、a*b*c、5*折扣*价原样）。
 * 真斜体 *重点*（两侧中文/标点/空白）照常渲染；代价明说：
 * *hello*world、*a & b*（esc 后 &amp; 含分号）这类不渲染，
 * 原样留字不改义。
 * 粗体边界（R15 体验 P3-1）：与斜体同款，开/闭 ** 紧贴 ASCII
 * 字母数字不配对——幂运算 2**3**4、x**2**y 原样不吃星；
 * 中文贴粗体 价格**5**元、你喜欢喝**冰美式** 照常渲染。
 * 代价明说：英文词内粗体 word**bold**word 不渲染、原样留字。
 * 代码围栏（R15 体验 P3-2 隔离不解析；2026-12-27 升级真代码块）：
 * 行首 ``` / ~~~ 围栏渲染独立容器（语言标签 + 复制钮 +
 * pre 横向滚动，样式在 message-bubble.css .md-codeblock，
 * 复制接线在 message-bubble 事件委托）；围栏内 ** 不成粗体、
 * 代码内容 esc 后原样进 <code> 不改义。未闭合围栏（流式
 * 半截）也成块、内容到文末，闭合后下一帧补齐。句中提及
 * 围栏标记不当代码块：无闭合时后文粗斜照常解析，有闭合时
 * 整段字面留字（不把散文里的 ```x``` 撑成块）。
 * 三重星（R15 体验 P3-3）：***粗斜*** 渲染粗+斜不残星；
 * 斜内嵌粗 *斜 **粗** 斜* 外层斜体照常成形。
 */
const FENCE_OPEN = /(```+|~~~+)/;
// 语言标签只认安全 token（c++/c#/objective-c 等），其余回落
// 'code'；info 串其余部分（文件名等）不进 DOM，防属性注入。
const fenceLang = (info) => {
  const tok = String(info || '').trim().split(/\s+/)[0] || '';
  return /^[A-Za-z0-9+#._-]{1,24}$/.test(tok) ? tok : '';
};
function renderCodeBlock(lang, code) {
  const label = lang || 'code';
  return '<div class="md-codeblock">'
    + `<div class="md-codeblock__head"><span class="md-codeblock__lang">${esc(label)}</span>`
    + `<button type="button" class="md-codeblock__copy" data-code-copy aria-label="复制代码">${icon('copy', { size: 13 })}<span>复制</span></button></div>`
    + `<pre class="md-codeblock__pre" tabindex="0" aria-label="${esc(label)} 代码"><code>${esc(code)}</code></pre>`
    + '</div>';
}
export function renderInlineMd(text) {
  const src = String(text ?? '').replace(/[\u0000-\u0002]/g, '');
  const segments = [];
  let rest = src;
  for (;;) {
    const open = FENCE_OPEN.exec(rest);
    if (!open) { segments.push({ kind: 'text', text: rest }); break; }
    const marker = open[0][0];
    const afterOpen = rest.slice(open.index + open[0].length);
    const lineStart = /(^|\n)[ \t]*$/.test(rest.slice(0, open.index));
    if (!lineStart) {
      // 句中提及：有同标记闭合整段字面隔离，无闭合只隔离标记本身
      const close = new RegExp(marker === '`' ? '```+' : '~~~+').exec(afterOpen);
      if (!close) {
        segments.push({ kind: 'text', text: rest.slice(0, open.index + open[0].length) });
        rest = afterOpen;
        continue;
      }
      if (open.index > 0) segments.push({ kind: 'text', text: rest.slice(0, open.index) });
      const end = open.index + open[0].length + close.index + close[0].length;
      segments.push({ kind: 'literal', text: rest.slice(open.index, end) });
      rest = rest.slice(end);
      if (!rest) break;
      continue;
    }
    if (open.index > 0) segments.push({ kind: 'text', text: rest.slice(0, open.index) });
    // 行首围栏：首行 info 串取语言，其后到闭合围栏行（同标记、
    // 独占一行）为止是代码；无闭合（流式半截）代码到文末。
    const lines = afterOpen.split('\n');
    let lang = '';
    let code;
    let consumed;
    if (lines.length === 1) {
      // 单行：```js（流式刚开）或 ```code```（同行闭合）
      const sameLine = /^(.*?)(\s*)(```+|~~~+)[ \t]*$/.exec(lines[0]);
      if (sameLine && sameLine[3][0] === marker && sameLine[1].trim()) {
        code = sameLine[1].trim();
      } else {
        lang = fenceLang(lines[0]);
        code = '';
      }
      consumed = rest.length;
    } else {
      lang = fenceLang(lines[0]);
      const closeRe = marker === '`' ? /^[ \t]*```+[ \t]*$/ : /^[ \t]*~~~+[ \t]*$/;
      const closeIdx = lines.findIndex((l, i) => i >= 1 && closeRe.test(l));
      if (closeIdx === -1) {
        code = lines.slice(1).join('\n');
        consumed = rest.length;
      } else {
        code = lines.slice(1, closeIdx).join('\n');
        consumed = open.index + open[0].length
          + lines.slice(0, closeIdx + 1).join('\n').length;
      }
    }
    segments.push({ kind: 'code', lang, code });
    rest = rest.slice(consumed);
    if (!rest) break;
  }
  // 代码块自带上下边距：吃掉紧邻的换行，免得 pre-wrap 再叠空行
  segments.forEach((seg, i) => {
    if (seg.kind !== 'code') return;
    const prev = segments[i - 1];
    const next = segments[i + 1];
    if (prev?.kind === 'text') prev.text = prev.text.replace(/[ \t]*\n[ \t\n]*$/, '');
    if (next?.kind === 'text') next.text = next.text.replace(/^[ \t]*\n[ \t\n]*/, '');
  });
  return segments.map((seg) => {
    if (seg.kind === 'code') return renderCodeBlock(seg.lang, seg.code);
    if (seg.kind === 'literal') return esc(seg.text);
    return seg.text.split(/(`[^`\n]+`)/g).map((part) => {
      if (part.length > 1 && part.startsWith('`') && part.endsWith('`')) {
        return `<code>${esc(part.slice(1, -1))}</code>`;
      }
      return renderEmphasis(esc(part));
    }).join('');
  }).join('');
}

// 粗/斜/粗斜三式（入参已 esc）：生成标签先占位 stash 再还原，
// 内层标记不被外层正则二次误吃，斜内嵌粗的外层也能跨过
// 已成形的 <strong> 配对。占位符用控制字符（原文已剥除）。
function renderEmphasis(escaped, stash = null) {
  const top = stash === null;
  if (top) stash = [];
  const keep = (html) => {
    stash.push(html);
    return `\u0001${stash.length - 1}\u0002`;
  };
  const trimmed = (inner) => inner.trim() && inner === inner.trim();
  let out = escaped
    .replace(/(?<![A-Za-z0-9*])\*\*\*((?:[^*]|\*(?!\*\*))+?)\*\*\*(?![A-Za-z0-9*])/g,
      (m, inner) => (trimmed(inner)
        ? keep(`<strong><em>${renderEmphasis(inner, stash)}</em></strong>`) : m))
    .replace(/(?<![A-Za-z0-9*])\*\*((?:[^*]|\*(?!\*))+?)\*\*(?![A-Za-z0-9*])/g,
      (m, inner) => (trimmed(inner)
        ? keep(`<strong>${renderEmphasis(inner, stash)}</strong>`) : m))
    .replace(/(?<![*\w])\*([^\s*，。；：、！？,.;:!?=<>\n](?:[^*，。；：、！？,.;:!?=<>\n\r]*[^\s*，。；：、！？,.;:!?=<>\n])?)\*(?![*\w])/g,
      (m, inner) => keep(`<em>${inner}</em>`));
  if (!top) return out;
  while (/\u0001\d+\u0002/.test(out)) {
    out = out.replace(/\u0001(\d+)\u0002/g, (_m, i) => stash[Number(i)]);
  }
  return out;
}

// ---------------------------------------------------------------- 图标注册表
// 路径为 lucide 风格手绘几何（ISC 许可的 lucide 图标语言：2px 描边、圆角端点）。
// fill 类图标（heart-fill / sparkle-fill）在路径上自带 fill，其余描边渲染。
const PATHS = {
  home: '<path d="m3 10.5 9-7.5 9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5Z"/>',
  brain: '<path d="M12 5a3 3 0 0 0-3-2.5A3.5 3.5 0 0 0 5.6 6 3.8 3.8 0 0 0 4 10.2c0 1.1.4 2 1 2.7V17a3 3 0 0 0 3 3h4Z"/><path d="M12 5a3 3 0 0 1 3-2.5A3.5 3.5 0 0 1 18.4 6 3.8 3.8 0 0 1 20 10.2c0 1.1-.4 2-1 2.7V17a3 3 0 0 1-3 3h-4Z"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="17" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  heart: '<path d="M12 20.5S4 15.6 4 9.9A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.9c0 5.7-8 10.6-8 10.6Z"/>',
  'heart-fill': '<path fill="currentColor" stroke="none" d="M12 20.5S4 15.6 4 9.9A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.9c0 5.7-8 10.6-8 10.6Z"/>',
  send: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  moon: '<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5 5l1.8 1.8M17.2 17.2 19 19M19 5l-1.8 1.8M6.8 17.2 5 19"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.6-4.6"/>',
  'search-x': '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.6-4.6M8.5 8.5l5 5M13.5 8.5l-5 5"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z"/><path d="M10 21.5a2.2 2.2 0 0 0 4 0"/>',
  'bell-off': '<path d="M6 16v-5a6 6 0 0 1 9.5-4.3M18 11v5l1.5 3h-15Z"/><path d="M10 21.5a2.2 2.2 0 0 0 4 0"/><path d="m3 3 18 18"/>',
  sparkles: '<path d="M11 4l1.7 4.8L17.5 10.5l-4.8 1.7L11 17l-1.7-4.8L4.5 10.5l4.8-1.7Z"/><path d="M19 3v3M17.5 4.5h3M19.5 15.5v3M18 17h3"/>',
  'sparkle-fill': '<path fill="currentColor" stroke="none" d="M12 3l1.9 5.6 5.6 1.9-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9Z"/>',
  check: '<path d="m4.5 12.5 5 5L19.5 7"/>',
  'check-circle': '<circle cx="12" cy="12" r="9.5"/><path d="m8.5 12.2 2.4 2.4 4.6-4.9"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  'x-circle': '<circle cx="12" cy="12" r="9.5"/><path d="m9 9 6 6M15 9l-6 6"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M4 4l16 16"/><path d="M9.9 6.2A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-3.2 3.7M6.6 7.6A16.9 16.9 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.2 3.3-.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  'chevron-right': '<path d="m9 5 7 7-7 7"/>',
  'chevron-down': '<path d="m5 9 7 7 7-7"/>',
  'arrow-down': '<path d="M12 4v15"/><path d="m5 13 7 7 7-7"/>',
  'arrow-left': '<path d="M20 12H5"/><path d="m11 5-7 7 7 7"/>',
  'alert-triangle': '<path d="M10.3 3.9 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.5"/><path d="M12 17.2h.01"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><path d="M12 7.8h.01"/>',
  wifi: '<path d="M2.5 9a15 15 0 0 1 19 0"/><path d="M5.5 12.8a10.5 10.5 0 0 1 13 0"/><path d="M8.6 16.4a6 6 0 0 1 6.8 0"/><path d="M12 19.8h.01"/>',
  'wifi-off': '<path d="m2.5 2.5 19 19"/><path d="M8.6 16.4a6 6 0 0 1 6.8 0"/><path d="M5.5 12.8a10.5 10.5 0 0 1 3.2-2.2M13.2 10.2a10.5 10.5 0 0 1 5.3 2.6"/><path d="M2.5 9a15 15 0 0 1 5-3.2M10.7 5.1A15 15 0 0 1 21.5 9"/><path d="M12 19.8h.01"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  trash: '<path d="M3.5 6h17"/><path d="M8.5 6V4a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 4v2"/><path d="M19 6l-1 13.5a2 2 0 0 1-2 1.5H8a2 2 0 0 1-2-1.5L5 6"/><path d="M10 11v6M14 11v6"/>',
  pencil: '<path d="M16.9 3.6a2.7 2.7 0 1 1 3.8 3.8L8 20.1 3 21.5l1.4-5Z"/><path d="m14.5 6 3.5 3.5"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.8 2.2"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  shield: '<path d="M12 21.5s8-3.4 8-9.8V5.2L12 2.5 4 5.2v6.5c0 6.4 8 9.8 8 9.8Z"/><path d="m9 11.8 2.2 2.2 4-4.2"/>',
  lock: '<rect x="4.5" y="11" width="15" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15.5v2"/>',
  database: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  activity: '<path d="M3 12h4l2.5-6 4 12L16 12h5"/>',
  more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  // 首页 B 版抽屉钮（C14 注册表新增）：三线不等长，与设计稿汉堡一致。
  menu: '<path d="M3.5 6.5h17"/><path d="M3.5 12h11"/><path d="M3.5 17.5h14"/>',
  smile: '<circle cx="12" cy="12" r="9.5"/><path d="M8.2 14.2a4.8 4.8 0 0 0 7.6 0"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-4.8-4.8L7 20.5"/>',
  'file-text': '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8.5 13h7M8.5 17h5"/>',
  // R2 M4 收编：原 connect EXTRA_ICONS + settings 私造集的缺口图标，
  // 收进注册表后调用方删本地表即可（connect 侧删除归其所有者线）。
  key: '<circle cx="8" cy="15.5" r="4.5"/><path d="m11.2 12.3 8.3-8.3M16.5 7.5l3 3M13.8 10.2l2.2 2.2"/>',
  qr: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><rect x="7.5" y="7.5" width="3.5" height="3.5" rx="0.8"/><rect x="13.5" y="7.5" width="3.5" height="3.5" rx="0.8"/><rect x="7.5" y="13.5" width="3.5" height="3.5" rx="0.8"/><path d="M13.5 13.5h3.5v3.5h-3.5z"/>',
  server: '<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  cloud: '<path d="M7 18.5h10.5a4 4 0 0 0.8-7.9A5.5 5.5 0 0 0 7.6 8.7 4.2 4.2 0 0 0 7 18.5Z"/>',
  smartphone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  link: '<path d="M10.5 13.5a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 1 0-6-6l-1.7 1.7"/><path d="M13.5 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 1 0 6 6l1.7-1.7"/>',
  zap: '<path d="M13 2.5 4.5 13.5H11L9.5 21.5 18 10.5h-6.5Z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 16.5v4"/>',
  palette: '<circle cx="12" cy="12" r="8.5"/><circle cx="8.5" cy="10" r="1.1"/><circle cx="12" cy="7.5" r="1.1"/><circle cx="15.5" cy="10" r="1.1"/><path d="M12 20.5c4 0 8.5-2.6 8.5-6"/>',
  sync: '<path d="M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6"/><path d="M18.5 3.5v4h-4M5.5 20.5v-4h4"/>',
  hand: '<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5v-1a1.5 1.5 0 0 1 3 0V11m0-6a1.5 1.5 0 0 1 3 0v7m0-4a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1.6A7 7 0 0 1 5 13.6V9.8a1.6 1.6 0 0 1 3-.6Z"/>',
  mic: '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 8Z"/><circle cx="12" cy="13.5" r="3.5"/>',
  pin: '<path d="M12 21.5S5 15.8 5 10a7 7 0 0 1 14 0c0 5.8-7 11.5-7 11.5Z"/><circle cx="12" cy="10" r="2.8"/>',
  phone: '<path d="M5 3.5h3.5l1.8 4.8-2.3 1.9a13.5 13.5 0 0 0 5.8 5.8l1.9-2.3 4.8 1.8V19a2 2 0 0 1-2.2 2A17.5 17.5 0 0 1 3 5.7 2 2 0 0 1 5 3.5Z"/>',
  play: '<path d="M7 4.8v14.4c0 .8.9 1.3 1.6.9l11-7.2c.6-.4.6-1.4 0-1.8l-11-7.2c-.7-.4-1.6.1-1.6.9Z"/>',
  pause: '<path d="M7.5 5v14M16.5 5v14"/>',
  reply: '<path d="M9.5 8 4.5 13l5 5"/><path d="M4.5 13H15a5 5 0 0 1 5 5v1.5"/>',
  forward: '<path d="m14.5 8 5 5-5 5"/><path d="M19.5 13H9a5 5 0 0 0-5 5v1.5"/>',
  'chevron-left': '<path d="m15 5-7 7 7 7"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6"/>',
  wand: '<path d="m5 19 9.5-9.5"/><path d="M15 4l.9 2.1L18 7l-2.1.9L15 10l-.9-2.1L12 7l2.1-.9Z"/><path d="M19 11l.5 1.2L20.7 12.7l-1.2.5L19 14.4l-.5-1.2-1.2-.5 1.2-.5Z"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.9 2.9l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.9-2.9l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.9-2.9l.1.1a1.7 1.7 0 0 0 1.9.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.9 2.9l-.1.1a1.7 1.7 0 0 0-.3 1.9v0a1.7 1.7 0 0 0 1.5 1h.2a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.5 1Z"/>',
  // 微信式四格底栏/发现/加好友（2026-12-31 精致化）：线性单色，笔画与全集统一
  users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.8 20a6.2 6.2 0 0 1 12.4 0"/><path d="M16 5.4a3.5 3.5 0 0 1 0 6.2M17.8 14.2a6.2 6.2 0 0 1 3.4 5.8"/>',
  compass: '<circle cx="12" cy="12" r="9.5"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/>',
  'user-plus': '<circle cx="10" cy="8.5" r="3.5"/><path d="M3.8 20a6.2 6.2 0 0 1 12.4 0"/><path d="M18.5 5.5v6M15.5 8.5h6"/>',
  'plus-circle': '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M16.5 15h.01"/>',
  'message-circle': '<path d="M20.5 12a8.5 8.5 0 1 1-4.2-7.3L20.5 3.5v5a8.4 8.4 0 0 1 0 3.5Z"/><path d="M8.5 10.5h7M8.5 14h4.5"/>',
};

export const ICON_NAMES = Object.freeze(Object.keys(PATHS));

/**
 * icon(name, {size, className, label, strokeWidth}) -> SVG 字符串。
 * 默认 aria-hidden（装饰）；传 label 时 role=img + aria-label（独立表意时才用，
 * 按钮内图标不要传 label，按钮本身要有 aria-label 或可见文字）。
 */
const ICON_ALIASES = {
  cal: 'calendar', chev: 'chevron-right', spark: 'sparkles', alert: 'alert-triangle',
  eyeOff: 'eye-off', storage: 'database', db: 'database', down: 'arrow-down',
};

// ---- 白名单校验（R2 M14）：枚举外一律回退默认，数值钳制，class 逐 token 过滤 ----
const CLASS_TOKEN = /^[a-zA-Z_][\w-]*$/;
export function safeClass(className) {
  return String(className || '').split(/\s+/).filter(t => CLASS_TOKEN.test(t)).join(' ');
}
const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const pickEnum = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const safeAttrToken = v => (/^[\w-]+$/.test(String(v || '')) ? String(v) : '');

export function icon(name, { size = 20, className = '', label = '', strokeWidth = 2 } = {}) {
  name = String(name || '').replace(/^i-/, '');
  name = ICON_ALIASES[name] || name;
  const body = PATHS[name];
  if (!body) return ''; // 未注册显式为空，不回退 sprite（已删，R2 M4）
  const px = clampNum(size, 8, 64, 20);
  const sw = clampNum(strokeWidth, 1, 3, 2);
  const extra = safeClass(className);
  const cls = `prim-icon${extra ? ` ${extra}` : ''}`;
  const a11y = label
    ? `role="img" aria-label="${esc(label)}"`
    : 'aria-hidden="true" focusable="false"';
  return `<svg class="${cls}" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${body}</svg>`;
}

/** DOM 版图标节点（组件拼 DOM 时用，与 icon() 同一注册表，不私造 svg）。 */
export function iconEl(name, { size = 20, className = '', strokeWidth = 2 } = {}) {
  const tpl = document.createElement('template');
  tpl.innerHTML = icon(name, { size, className, strokeWidth });
  return tpl.content.firstElementChild;
}

/** 共享 DOM 构建小工具（R2 M4：各组件 function el( 私造收敛到此）。 */
export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

/**
 * 边缘渐隐滚动提示（R16，C14 共享单份）：滚动条全 App 隐藏后，
 * 靠渐隐告诉用户「还能滚」。按滚动位置写 data-fade（样式在
 * base.css）：end=尾部还有内容、start=已离开头部、both=两头
 * 都有、''=滚不动/已到头不渐隐。scroll 被动监听 + rAF 合并，
 * ResizeObserver 跟尺寸变化；内容增减但尺寸不变的容器由调用方
 * 在重渲染后调 refreshScrollFade。重复 bind 同一元素同轴只刷新；
 * 换轴（x↔y）改 data-scroll-fade 并按新轴重算（R16 P3，此前
 * 重绑换轴被静默忽略）；元素摘除后观察器断开，同一节点重挂
 * 再 bind 时重观察（此前 WeakMap 条目残留、观察器死亡不自愈）。
 */
const scrollFadeUpdaters = new WeakMap();
export function bindScrollFade(node, axis = 'x') {
  if (!node || !node.dataset) return node;
  const wantAxis = axis === 'y' ? 'y' : 'x';
  const existing = scrollFadeUpdaters.get(node);
  if (existing) { existing.rebind(wantAxis); return node; }
  node.dataset.scrollFade = wantAxis;
  let frame = null;
  let wasConnected = false;
  let observing = false;
  let mo = null;
  let ro = null;
  const entry = { axis: wantAxis, queue: null, rebind: null };
  const update = () => {
    frame = null;
    // 元素被重渲染摘掉后断开观察，不让闭包钉住旧节点（chips
    // 每轮 render 新建，RO 在摘除时尺寸归零会触发到这里）；
    // observing 置 false 供重挂 rebind 识别并重观察。
    if (node.isConnected) wasConnected = true;
    else if (wasConnected) {
      mo?.disconnect(); ro?.disconnect(); observing = false; return;
    }
    const max = entry.axis === 'x'
      ? node.scrollWidth - node.clientWidth
      : node.scrollHeight - node.clientHeight;
    const pos = entry.axis === 'x' ? node.scrollLeft : node.scrollTop;
    const fade = max <= 4 ? '' : pos <= 4 ? 'end' : pos >= max - 4 ? 'start' : 'both';
    if (node.dataset.fade !== fade) node.dataset.fade = fade;
  };
  const queue = () => {
    if (frame !== null) return;
    frame = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(update)
      : setTimeout(update, 0);
  };
  const observe = () => {
    if (observing) return;
    observing = true;
    if (ro) ro.observe(node);
    // 内容异步装配（懒加载屏进屏后才挂内容、列表增删）时容器
    // 尺寸不变、RO 不触发，靠 childList 变化对账渐隐态；只看
    // childList 不看 attributes，自己写 data-fade 不会自触发。
    if (mo) mo.observe(node, { childList: true, subtree: true });
  };
  entry.queue = queue;
  entry.rebind = (nextAxis) => {
    if (entry.axis !== nextAxis) {
      entry.axis = nextAxis;
      node.dataset.scrollFade = nextAxis;
    }
    if (!observing) {
      // 摘除后重挂：重置连接基线（重挂前 bind 也不立刻自断），
      // 重观察 MO/RO，渐隐态随内容/尺寸变化继续对账。
      wasConnected = !!node.isConnected;
      observe();
    }
    queue();
  };
  scrollFadeUpdaters.set(node, entry);
  node.addEventListener?.('scroll', queue, { passive: true });
  if (typeof ResizeObserver === 'function') ro = new ResizeObserver(queue);
  if (typeof MutationObserver === 'function') mo = new MutationObserver(queue);
  observe();
  queue();
  return node;
}
export function refreshScrollFade(node) {
  scrollFadeUpdaters.get(node)?.queue();
}

/** 字节数人话格式（health/settings 共用一份）；无效/负数返回 null 由调用方决定文案。 */
export function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return null;
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

// ---------------------------------------------------------------- 时间人话（R3 收敛单份）
// greeting/dayLabel/fmtWhen/fmtTime 此前 home/secretary/connect/message-bubble
// 各一份；口径统一在此，组件只引用。warm=true 是首页亲昵后缀「呀」。
export function greetingForHour(h, warm = false) {
  const base = h >= 5 && h < 11 ? '早上好'
    : h >= 11 && h < 14 ? '中午好'
    : h >= 14 && h < 18 ? '下午好'
    : h >= 18 && h < 23 ? '晚上好' : '夜深了';
  return warm && base !== '夜深了' ? `${base}呀` : base;
}
const pad2 = (n) => String(n).padStart(2, '0');
const hmOf = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const sameDayOf = (a, b) => a.getFullYear() === b.getFullYear()
  && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export function dayLabel(d, now = new Date()) {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return '';
  if (sameDayOf(date, now)) return '今天';
  const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1);
  if (sameDayOf(date, tmr)) return '明天';
  const yst = new Date(now); yst.setDate(yst.getDate() - 1);
  if (sameDayOf(date, yst)) return '昨天';
  // 跨年带年份（吸收 chat-stream 日期分隔线口径，R3 收口单份）
  return `${date.getFullYear() === now.getFullYear() ? '' : date.getFullYear() + '年'}${date.getMonth() + 1}月${date.getDate()}日`;
}
/** 过去时刻：刚刚 / x 分钟前 / 今天 HH:MM / M月D日 HH:MM；无效返回 null。 */
export function fmtWhen(ts, now = Date.now()) {
  const t = typeof ts === 'number' ? ts : Date.parse(ts ?? '');
  if (!Number.isFinite(t)) return null;
  const diff = now - t;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const d = new Date(t);
  return sameDayOf(d, new Date(now)) ? `今天 ${hmOf(d)}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hmOf(d)}`;
}
/** 气泡时间：今天只 HH:MM，跨天带日期；无效返回 ''。 */
export function fmtTime(at, now = new Date()) {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return sameDayOf(d, now) ? hmOf(d) : `${d.getMonth() + 1}月${d.getDate()}日 ${hmOf(d)}`;
}
/** 忘掉/拒绝撤销窗口唯一真源：确认文案与 toast timeout 同源生成（R3 体验 P2）。 */
export const UNDO_WINDOW_MS = 10_000;

// 「··」首次轻提示（波5 P1）：日程/记忆/朋友圈共用一个一次性标记，
// 哪个子页先被看见就在哪页提示一次，点开任一「··」或关掉后全站不再出现。
const DOTS_HINT_KEY = 'sa_hint_dots_v1';
export function dotsHintSeen() {
  try { return localStorage.getItem(DOTS_HINT_KEY) === '1'; } catch { return true; }
}
export function markDotsHintSeen() {
  try { localStorage.setItem(DOTS_HINT_KEY, '1'); } catch { /* 存不上就下次再提示 */ }
}
/** 轻提示行 DOM（调用方决定文案与挂载位置，关闭钮自带标记已读）。 */
export function dotsHintRow(text) {
  const row = el('div', 'dots-hint');
  row.setAttribute('role', 'note');
  const x = el('button', 'dots-hint__x', '知道了');
  x.type = 'button';
  x.setAttribute('aria-label', '知道了，关闭提示');
  x.addEventListener('click', () => { markDotsHintSeen(); row.remove(); });
  row.append(el('span', 'dots-hint__tx', text), x);
  return row;
}

// ---------------------------------------------------------------- 按钮
// variant: primary（主 CTA）/ soft（浅色填充）/ ghost（描边）/ pill（小胶囊）
//          danger（破坏性实心）/ danger-soft / text（纯文字）/ icon（44×44 图标钮）
// busy=true：显示 spinner、aria-busy、禁用重复点击（异步三态的 loading 态）。
const BTN_VARIANTS = ['primary', 'soft', 'ghost', 'pill', 'danger', 'danger-soft', 'text', 'icon', 'icon-plain'];
export function button({
  label = '', variant = 'primary', icon: iconName = '', iconRight = '',
  type = 'button', disabled = false, busy = false, block = false,
  ariaLabel = '', className = '', dataAction = '', id = '',
} = {}) {
  variant = pickEnum(variant, BTN_VARIANTS, 'primary');
  type = pickEnum(type, ['button', 'submit', 'reset'], 'button');
  const isIcon = variant === 'icon' || variant === 'icon-plain';
  const classes = [
    'prim-btn', `prim-btn--${variant}`,
    // 按压弹簧接线（R16 体验 P3-2）：C13 .m-press* 松手回弹，
    // 图标钮幅度大一档；缩放幅度仍由 prim-btn :active 定。
    isIcon ? 'm-press-icon' : 'm-press',
    block ? 'prim-btn--block' : '', busy ? 'is-busy' : '', safeClass(className),
  ].filter(Boolean).join(' ');
  const inner = [
    busy ? '<span class="prim-spinner" aria-hidden="true"></span>' : '',
    !busy && iconName ? icon(iconName, { size: isIcon ? 21 : 18 }) : '',
    label ? `<span class="prim-btn__label">${esc(label)}</span>` : '',
    !busy && iconRight ? icon(iconRight, { size: 18 }) : '',
  ].join('');
  const safeId = safeAttrToken(id);
  const safeAction = safeAttrToken(dataAction);
  const attrs = [
    `type="${type}"`, `class="${classes}"`,
    safeId ? `id="${safeId}"` : '',
    ariaLabel ? `aria-label="${esc(ariaLabel)}"` : '',
    safeAction ? `data-action="${safeAction}"` : '',
    disabled || busy ? 'disabled' : '',
    busy ? 'aria-busy="true"' : '',
  ].filter(Boolean).join(' ');
  return `<button ${attrs}>${inner}</button>`;
}

/** 给已有 <button> 套基础件样式时用的类名串（避免各组件私造按钮样式）。 */
export function btnClass(variant = 'primary', extra = '') {
  const v = pickEnum(variant, BTN_VARIANTS, 'primary');
  const e = safeClass(extra);
  const press = (v === 'icon' || v === 'icon-plain') ? 'm-press-icon' : 'm-press';
  return `prim-btn prim-btn--${v} ${press}${e ? ` ${e}` : ''}`;
}

// ---------------------------------------------------------------- 徽标 / 芯片
// tone: accent / ok / warn / danger / neutral。徽标是纯展示，不可点、无热区要求；
// 数字徽标给 tab/卡片角标用，count>99 显示 99+，count=0 默认不渲染（hidden 由调用方决定时传 force）。
const TONES = ['accent', 'ok', 'warn', 'danger', 'neutral', 'solid', 'danger-solid'];
export function badge({ text = '', count = null, tone = 'accent', dot = false, className = '' } = {}) {
  tone = pickEnum(tone, TONES, 'accent');
  const n = count != null && Number.isFinite(Number(count)) ? Number(count) : null;
  const label = n != null ? (n > 99 ? '99+' : String(Math.max(0, Math.floor(n)))) : text;
  if (n != null && n <= 0 && !dot) return '';
  const body = dot ? '<span class="prim-badge__dot" aria-hidden="true"></span>' : esc(label);
  const extra = safeClass(className);
  return `<span class="prim-badge prim-badge--${tone}${dot ? ' prim-badge--dot' : ''}${extra ? ` ${extra}` : ''}">${body}</span>`;
}

/** chip：快捷提问/筛选等可点胶囊，热区 44px，selected 带对勾 + aria-pressed；
 *  count 给筛选计数（记忆来源 chips 用），dataValue 供容器事件委托。 */
export function chip({
  label = '', icon: iconName = '', selected = false, disabled = false,
  ariaLabel = '', dataAction = '', dataValue = '', count = null, className = '',
} = {}) {
  const extra = safeClass(className);
  const safeAction = safeAttrToken(dataAction);
  const safeValue = safeAttrToken(dataValue);
  const attrs = [
    'type="button"',
    `class="prim-chip m-press${selected ? ' is-selected' : ''}${extra ? ` ${extra}` : ''}"`,
    `aria-pressed="${selected ? 'true' : 'false'}"`,
    ariaLabel ? `aria-label="${esc(ariaLabel)}"` : '',
    safeAction ? `data-action="${safeAction}"` : '',
    safeValue ? `data-value="${safeValue}"` : '',
    disabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  const countHtml = count != null && Number.isFinite(Number(count))
    ? `<i class="prim-chip__count">${Math.max(0, Math.floor(Number(count)))}</i>` : '';
  return `<button ${attrs}>${selected ? icon('check', { size: 15 }) : iconName ? icon(iconName, { size: 16 }) : ''}<span>${esc(label)}</span>${countHtml}</button>`;
}

// ---------------------------------------------------------------- 卡片
// bodyHtml 是调用方已转义/自有模板的 HTML（显式命名提醒不要塞未转义用户文本）。
export function card({ title = '', sub = '', icon: iconName = '', tone = 'accent', bodyHtml = '', className = '' } = {}) {
  tone = pickEnum(tone, TONES, 'accent');
  const extra = safeClass(className);
  const head = (title || iconName)
    ? `<div class="prim-card__head">${iconName ? `<span class="prim-card__ic prim-card__ic--${tone}">${icon(iconName, { size: 20 })}</span>` : ''}<div class="prim-card__titles">${title ? `<b>${esc(title)}</b>` : ''}${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`
    : '';
  return `<section class="prim-card${extra ? ` ${extra}` : ''}">${head}${bodyHtml}</section>`;
}

// ---------------------------------------------------------------- 输入字段
// mountField(el, props)：标签 + 图标 + 输入 + 清除钮（44px 热区）+ hint/error。
// props: {id,label,ariaLabel,icon,type,placeholder,value,hint,error,clearable=true,
//         autocomplete,inputMode,enterKeyHint,maxLength,disabled,readOnly,
//         secret,secretLabel（BYOK 密钥字段：眼睛只看刚输入的值、10 秒自动
//         重新掩码、失焦掩码、粘贴去首尾空格——settings 私造 field 收敛于此）,
//         onInput(value), onClear(), onEnter()}
// 返回 {update(patch), destroy(), getValue(), setValue(v), focus(), input,
//       hintEl, errEl, remask(), syncSecretBtns()}
// update 契约（R8 全生效）：label/icon/required/ariaLabel/hint/error/
// value/placeholder/disabled/readOnly/clearable/type（非 secret）/
// inputMode/enterKeyHint/maxLength/autocomplete/secretLabel 与回调
// 均当场生效，含从无到有/从有到无（label/icon 节点常驻 hidden 切换，
// 不靠调用方重建分区兜底）。仅 id/secret 是挂载期身份，改它请重挂。
// value 语义（R9 P3）：patch 带 value 键即生效，null 清值（与
// placeholder/hint 的清空口径一致），undefined 才是不动；secret
// 显示态下 value 真变化先重新掩码再换值，新值不许在显示态裸奔
// （同值 update 不打断正在查看的眼睛，父层高频重渲染安全）。
let fieldSeq = 0;
const FIELD_TYPES = ['text', 'password', 'search', 'url', 'email', 'tel', 'number'];
export function mountField(el, props = {}) {
  let p = { clearable: true, type: 'text', ...props };
  if (p.secret) p.type = 'password';
  p.type = pickEnum(p.type, FIELD_TYPES, 'text');
  const id = safeAttrToken(p.id) || `prim-field-${++fieldSeq}`;
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  let secretLabel = p.secretLabel || '密钥';

  el.innerHTML = `
    <div class="prim-field">
      <label class="prim-field__label" for="${id}" ${p.label ? '' : 'hidden'}><span class="prim-field__label-tx">${esc(p.label || '')}</span><span class="prim-field__req" aria-hidden="true" ${p.required ? '' : 'hidden'}>${p.required ? '*' : ''}</span></label>
      <span class="prim-field__box">
        <span class="prim-field__ic" ${p.icon ? '' : 'hidden'}>${p.icon ? icon(p.icon, { size: 18 }) : ''}</span>
        <input class="prim-field__input${p.secret ? ' prim-field__input--secret' : ''}" id="${id}" type="${p.type}"
          ${p.ariaLabel ? `aria-label="${esc(p.ariaLabel)}"` : ''} ${p.required ? 'aria-required="true"' : ''}
          ${p.placeholder ? `placeholder="${esc(p.placeholder)}"` : ''}
          autocomplete="${esc(p.autocomplete || (p.secret ? 'new-password' : 'off'))}"
          autocapitalize="none"
          ${p.inputMode ? `inputmode="${esc(pickEnum(p.inputMode, ['text', 'url', 'email', 'tel', 'numeric', 'decimal', 'search'], 'text'))}"` : ''}
          ${p.enterKeyHint ? `enterkeyhint="${esc(pickEnum(p.enterKeyHint, ['enter', 'done', 'go', 'next', 'previous', 'search', 'send'], 'enter'))}"` : ''}
          ${p.maxLength ? `maxlength="${clampNum(p.maxLength, 1, 100000, 100000)}"` : ''}
          ${p.disabled ? 'disabled' : ''} ${p.readOnly ? 'readonly' : ''}
          spellcheck="false">
        <button type="button" class="prim-field__clear" aria-label="${p.secret ? `清空刚输入的${esc(secretLabel)}` : '清空输入'}" hidden>${icon('x', { size: 16 })}</button>
        ${p.secret ? `<button type="button" class="prim-field__eye" aria-pressed="false" aria-label="显示刚输入的${esc(secretLabel)}" disabled>${icon('eye', { size: 18 })}</button>` : ''}
      </span>
      <p class="prim-field__hint" id="${hintId}" ${p.hint ? '' : 'hidden'}>${esc(p.hint || '')}</p>
      <p class="prim-field__err" id="${errId}" role="alert" ${p.error ? '' : 'hidden'}>${p.error ? icon('alert-triangle', { size: 15 }) : ''}<span>${esc(p.error || '')}</span></p>
    </div>`;

  const labelEl = el.querySelector('.prim-field__label');
  const labelTx = el.querySelector('.prim-field__label-tx');
  const reqEl = el.querySelector('.prim-field__req');
  const iconElBox = el.querySelector('.prim-field__ic');
  const input = el.querySelector('.prim-field__input');
  const clearBtn = el.querySelector('.prim-field__clear');
  const eyeBtn = el.querySelector('.prim-field__eye');
  const hintEl = el.querySelector('.prim-field__hint');
  const errEl = el.querySelector('.prim-field__err');
  if (p.value != null) input.value = p.value;
  let remaskTimer = null;

  function remask() {
    if (!p.secret) return;
    input.type = 'password';
    if (eyeBtn) {
      eyeBtn.setAttribute('aria-pressed', 'false');
      eyeBtn.setAttribute('aria-label', `显示刚输入的${secretLabel}`);
      eyeBtn.replaceChildren(iconEl('eye', { size: 18 }));
    }
    clearTimeout(remaskTimer); remaskTimer = null;
  }
  function syncSecretBtns() {
    if (!p.secret) return;
    const has = input.value.length > 0;
    if (eyeBtn) {
      eyeBtn.disabled = !has;
      eyeBtn.title = has ? '' : '已保存的不会回显，输入新值后才能查看';
    }
    if (!has) remask();
  }
  function sync() {
    if (clearBtn) clearBtn.hidden = !(p.clearable && input.value && !input.disabled && !input.readOnly);
    const describedBy = [p.error ? errId : '', p.hint ? hintId : ''].filter(Boolean).join(' ');
    if (describedBy) input.setAttribute('aria-describedby', describedBy);
    else input.removeAttribute('aria-describedby');
    input.setAttribute('aria-invalid', p.error ? 'true' : 'false');
    el.querySelector('.prim-field').classList.toggle('is-error', Boolean(p.error));
    syncSecretBtns();
  }
  const onInput = () => {
    // 输入即清错误（settings 旧 field 行为）：错误由校验时重新画上
    if (p.error) { p = { ...p, error: '' }; errEl.hidden = true; }
    sync(); p.onInput?.(input.value);
  };
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.isComposing) p.onEnter?.(input.value);
    if (e.key === 'Escape' && input.value && !p.secret) { input.value = ''; sync(); p.onInput?.(''); }
  };
  const onClear = () => {
    input.value = '';
    remask();
    sync();
    input.focus();
    p.onClear?.();
    p.onInput?.('');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const onEye = () => {
    if (!input.value) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eyeBtn.setAttribute('aria-pressed', String(show));
    eyeBtn.setAttribute('aria-label', `${show ? '隐藏' : '显示'}刚输入的${secretLabel}`);
    eyeBtn.replaceChildren(iconEl(show ? 'eye-off' : 'eye', { size: 18 }));
    clearTimeout(remaskTimer);
    if (show) remaskTimer = setTimeout(remask, 10000);
    else remask();
  };
  const onBlur = () => remask();
  const onPaste = (e) => {
    const text = e.clipboardData?.getData('text');
    if (text && text !== text.trim()) {
      e.preventDefault();
      input.setRangeText(text.trim(), input.selectionStart ?? input.value.length,
        input.selectionEnd ?? input.value.length, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKey);
  clearBtn?.addEventListener('click', onClear);
  if (p.secret) {
    eyeBtn?.addEventListener('click', onEye);
    input.addEventListener('blur', onBlur);
    input.addEventListener('paste', onPaste);
  }
  sync();

  return {
    input, hintEl, errEl, remask, syncSecretBtns,
    getValue: () => input.value,
    setValue(v) {
      const next = v ?? '';
      if (p.secret && next !== input.value) remask(); // 同 update：换值先掩码（R9 P3）
      input.value = next;
      sync();
    },
    focus() { input.focus(); },
    setError(msg) {
      p = { ...p, error: msg || '' };
      errEl.hidden = !msg;
      errEl.innerHTML = msg ? `${icon('alert-triangle', { size: 15 })}<span>${esc(msg)}</span>` : '';
      sync();
    },
    update(patch = {}) {
      p = { ...p, ...patch };
      if (patch.value !== undefined) {
        const next = patch.value ?? ''; // value:null 清值（R9 P3）
        if (next !== input.value) {
          if (p.secret) remask(); // 显示态换新值先掩码，不裸奔
          input.value = next;
        }
      }
      if (patch.disabled != null) input.disabled = Boolean(patch.disabled);
      if (patch.readOnly != null) input.readOnly = Boolean(patch.readOnly);
      if (patch.placeholder !== undefined) input.placeholder = patch.placeholder || '';
      if (patch.label !== undefined) {
        labelTx.textContent = patch.label || '';
        labelEl.hidden = !patch.label;
      }
      if (patch.required !== undefined) {
        reqEl.hidden = !patch.required;
        reqEl.textContent = patch.required ? '*' : '';
        if (patch.required) input.setAttribute('aria-required', 'true');
        else input.removeAttribute('aria-required');
      }
      if (patch.icon !== undefined) {
        iconElBox.innerHTML = patch.icon ? icon(patch.icon, { size: 18 }) : '';
        iconElBox.hidden = !patch.icon || !iconElBox.innerHTML;
      }
      if (patch.ariaLabel !== undefined) {
        if (patch.ariaLabel) input.setAttribute('aria-label', patch.ariaLabel);
        else input.removeAttribute('aria-label');
      }
      if (patch.type !== undefined && !p.secret) {
        input.type = pickEnum(patch.type, FIELD_TYPES, 'text');
      }
      if (patch.inputMode !== undefined) {
        if (patch.inputMode) input.setAttribute('inputmode',
          pickEnum(patch.inputMode, ['text', 'url', 'email', 'tel', 'numeric', 'decimal', 'search'], 'text'));
        else input.removeAttribute('inputmode');
      }
      if (patch.enterKeyHint !== undefined) {
        if (patch.enterKeyHint) input.setAttribute('enterkeyhint',
          pickEnum(patch.enterKeyHint, ['enter', 'done', 'go', 'next', 'previous', 'search', 'send'], 'enter'));
        else input.removeAttribute('enterkeyhint');
      }
      if (patch.maxLength !== undefined) {
        if (patch.maxLength) input.setAttribute('maxlength', String(clampNum(patch.maxLength, 1, 100000, 100000)));
        else input.removeAttribute('maxlength');
      }
      if (patch.autocomplete !== undefined) {
        input.setAttribute('autocomplete', patch.autocomplete || (p.secret ? 'new-password' : 'off'));
      }
      if (patch.secretLabel !== undefined && p.secret) {
        secretLabel = patch.secretLabel || '密钥';
        clearBtn?.setAttribute('aria-label', `清空刚输入的${secretLabel}`);
        remask();
      }
      if (patch.hint !== undefined) { hintEl.textContent = patch.hint || ''; hintEl.hidden = !patch.hint; }
      if (patch.error !== undefined) {
        errEl.hidden = !patch.error;
        errEl.innerHTML = patch.error ? `${icon('alert-triangle', { size: 15 })}<span>${esc(patch.error)}</span>` : '';
      }
      sync();
    },
    destroy() {
      clearTimeout(remaskTimer);
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('blur', onBlur);
      input.removeEventListener('paste', onPaste);
      clearBtn?.removeEventListener('click', onClear);
      eyeBtn?.removeEventListener('click', onEye);
      el.innerHTML = '';
    },
  };
}

// ---------------------------------------------------------------- 分段选择
// mountSegmented(el, {options:[{value,label,badge?}], value, label, role:'tab'|'radio', onChange})
// 键盘：←/→/Home/End 移动并选中（roving tabindex），与原生 tab/radio 习惯一致。
// role=tab 用于切面板（记忆筛选），role=radio 用于设置项选择；aria 随 role 切换。
export function mountSegmented(el, props = {}) {
  let p = { role: 'tab', ...props };
  let value = p.value ?? p.options?.[0]?.value;

  function render() {
    // update 重渲染不丢焦点（R2 M16）：焦点在本段内时记下 value，渲染后还回去
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const focusValue = active && el.contains(active) ? active.dataset?.value : undefined;
    const isTab = p.role === 'tab';
    el.innerHTML = `<div class="prim-seg" role="${isTab ? 'tablist' : 'radiogroup'}"${p.label ? ` aria-label="${esc(p.label)}"` : ''}>${
      (p.options || []).map((o) => {
        const on = o.value === value;
        const stateAttr = isTab ? `aria-selected="${on}"` : `aria-checked="${on}"`;
        return `<button type="button" class="prim-seg__item${on ? ' is-on' : ''}" role="${isTab ? 'tab' : 'radio'}"
          ${stateAttr} tabindex="${on ? '0' : '-1'}" data-value="${esc(o.value)}" ${o.disabled ? 'disabled' : ''}>
          <span class="prim-seg__label">${esc(o.label)}</span>${o.badge ? badge({ count: o.badge, tone: o.badgeTone || 'accent' }) : ''}
        </button>`;
      }).join('')
    }</div>`;
    el.querySelectorAll('.prim-seg__item').forEach((btn) => {
      btn.addEventListener('click', () => select(btn.dataset.value, { focus: false }));
      btn.addEventListener('keydown', onKey);
    });
    if (focusValue !== undefined) focusItem(focusValue);
  }
  function select(next, { focus = true, emit = true } = {}) {
    if (next === value) { if (focus) focusItem(next); return; }
    value = next;
    render();
    if (focus) focusItem(next);
    if (emit) p.onChange?.(value);
  }
  function focusItem(v) {
    const escValue = typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(String(v)) : String(v).replace(/["\\]/g, '\\$&');
    el.querySelector(`.prim-seg__item[data-value="${escValue}"]`)?.focus();
  }
  function onKey(e) {
    const items = [...el.querySelectorAll('.prim-seg__item:not(:disabled)')];
    const idx = items.indexOf(e.currentTarget);
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = items[(idx + 1) % items.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = items[(idx - 1 + items.length) % items.length];
    else if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    if (next) { e.preventDefault(); select(next.dataset.value); }
  }
  render();
  return {
    getValue: () => value,
    setValue(v) { select(v, { focus: false, emit: false }); },
    update(patch = {}) {
      p = { ...p, ...patch };
      if (patch.value !== undefined) value = patch.value;
      render();
    },
    destroy() { el.innerHTML = ''; },
  };
}

/** 独立 spinner（忙碌指示），label 给读屏；视觉旋转在 CSS，reduced-motion 下静止。 */
export function spinner({ size = 18, label = '加载中' } = {}) {
  const px = clampNum(size, 10, 48, 18);
  return `<span class="prim-spinner" style="width:${px}px;height:${px}px" role="status" aria-label="${esc(label)}"></span>`;
}
