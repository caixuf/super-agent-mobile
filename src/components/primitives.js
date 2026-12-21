// C14 基础件与图标 — button / field / badge / segmented / card / chip / icon / esc
//
// 约定（docs/frontend-components-contract.md §2.3 / §3 C14）：
// - 零依赖原生 ESM；颜色只引用 C01 token 变量，本文件与 primitives.css 无硬编码色值。
// - 字符串构建器（button/badge/chip/card/icon）内部统一 esc()，调用方拼 innerHTML 安全；
//   需要行为的件（field 清除钮、segmented 键盘）用 mount* 工厂，返回 {update, destroy, ...}。
// - 所有可点件触控热区 ≥44px（--tap），视觉尺寸可以更小，热区不缩水。
// - 图标：lucide 风格线性 SVG（24 viewBox、stroke 2、round 端点），零 emoji。
//   注册表自带路径数据，不依赖 index.html sprite 是否齐全；未注册名回退 sprite <use>，
//   这样 C02 后续收敛符号表时调用方 API 不变。

/** HTML 转义：所有用户文本进 innerHTML 前必须过这里（或用 textContent）。 */
export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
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
  smile: '<circle cx="12" cy="12" r="9.5"/><path d="M8.2 14.2a4.8 4.8 0 0 0 7.6 0"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-4.8-4.8L7 20.5"/>',
  'file-text': '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8.5 13h7M8.5 17h5"/>',
};

export const ICON_NAMES = Object.freeze(Object.keys(PATHS));

/**
 * icon(name, {size, className, label, strokeWidth}) -> SVG 字符串。
 * 默认 aria-hidden（装饰）；传 label 时 role=img + aria-label（独立表意时才用，
 * 按钮内图标不要传 label，按钮本身要有 aria-label 或可见文字）。
 */
const ICON_ALIASES = { cal: 'calendar', chev: 'chevron-right', spark: 'sparkles', alert: 'alert-triangle' };

export function icon(name, { size = 20, className = '', label = '', strokeWidth = 2 } = {}) {
  name = String(name || '').replace(/^i-/, '');
  name = ICON_ALIASES[name] || name;
  const cls = `prim-icon${className ? ` ${esc(className)}` : ''}`;
  const a11y = label
    ? `role="img" aria-label="${esc(label)}"`
    : 'aria-hidden="true" focusable="false"';
  const body = PATHS[name];
  if (body) {
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${body}</svg>`;
  }
  // 未注册：回退 index.html sprite（#i-<name>），名字先过白名单防注入。
  if (/^[a-z0-9-]+$/.test(name)) {
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" ${a11y}><use href="#i-${name}"/></svg>`;
  }
  return '';
}

// ---------------------------------------------------------------- 按钮
// variant: primary（主 CTA）/ soft（浅色填充）/ ghost（描边）/ pill（小胶囊）
//          danger（破坏性实心）/ danger-soft / text（纯文字）/ icon（44×44 图标钮）
// busy=true：显示 spinner、aria-busy、禁用重复点击（异步三态的 loading 态）。
export function button({
  label = '', variant = 'primary', icon: iconName = '', iconRight = '',
  type = 'button', disabled = false, busy = false, block = false,
  ariaLabel = '', className = '', dataAction = '', id = '',
} = {}) {
  const isIcon = variant === 'icon';
  const classes = [
    'prim-btn', `prim-btn--${variant}`,
    block ? 'prim-btn--block' : '', busy ? 'is-busy' : '', className,
  ].filter(Boolean).join(' ');
  const inner = [
    busy ? '<span class="prim-spinner" aria-hidden="true"></span>' : '',
    !busy && iconName ? icon(iconName, { size: isIcon ? 21 : 18 }) : '',
    label ? `<span class="prim-btn__label">${esc(label)}</span>` : '',
    !busy && iconRight ? icon(iconRight, { size: 18 }) : '',
  ].join('');
  const attrs = [
    `type="${esc(type)}"`, `class="${esc(classes)}"`,
    id ? `id="${esc(id)}"` : '',
    ariaLabel ? `aria-label="${esc(ariaLabel)}"` : '',
    dataAction ? `data-action="${esc(dataAction)}"` : '',
    disabled || busy ? 'disabled' : '',
    busy ? 'aria-busy="true"' : '',
  ].filter(Boolean).join(' ');
  return `<button ${attrs}>${inner}</button>`;
}

/** 给已有 <button> 套基础件样式时用的类名串（避免各组件私造按钮样式）。 */
export function btnClass(variant = 'primary', extra = '') {
  return `prim-btn prim-btn--${variant}${extra ? ` ${extra}` : ''}`;
}

// ---------------------------------------------------------------- 徽标 / 芯片
// tone: accent / ok / warn / danger / neutral。徽标是纯展示，不可点、无热区要求；
// 数字徽标给 tab/卡片角标用，count>99 显示 99+，count=0 默认不渲染（hidden 由调用方决定时传 force）。
export function badge({ text = '', count = null, tone = 'accent', dot = false, className = '' } = {}) {
  const label = count != null ? (count > 99 ? '99+' : String(count)) : text;
  if (count != null && count <= 0 && !dot) return '';
  const body = dot ? '<span class="prim-badge__dot" aria-hidden="true"></span>' : esc(label);
  return `<span class="prim-badge prim-badge--${esc(tone)}${dot ? ' prim-badge--dot' : ''}${className ? ` ${esc(className)}` : ''}">${body}</span>`;
}

/** chip：快捷提问/筛选等可点胶囊，热区 44px，selected 带对勾 + aria-pressed。 */
export function chip({
  label = '', icon: iconName = '', selected = false, disabled = false,
  ariaLabel = '', dataAction = '', className = '',
} = {}) {
  const attrs = [
    'type="button"',
    `class="prim-chip${selected ? ' is-selected' : ''}${className ? ` ${esc(className)}` : ''}"`,
    `aria-pressed="${selected ? 'true' : 'false'}"`,
    ariaLabel ? `aria-label="${esc(ariaLabel)}"` : '',
    dataAction ? `data-action="${esc(dataAction)}"` : '',
    disabled ? 'disabled' : '',
  ].filter(Boolean).join(' ');
  return `<button ${attrs}>${selected ? icon('check', { size: 15 }) : iconName ? icon(iconName, { size: 16 }) : ''}<span>${esc(label)}</span></button>`;
}

// ---------------------------------------------------------------- 卡片
// bodyHtml 是调用方已转义/自有模板的 HTML（显式命名提醒不要塞未转义用户文本）。
export function card({ title = '', sub = '', icon: iconName = '', tone = 'accent', bodyHtml = '', className = '' } = {}) {
  const head = (title || iconName)
    ? `<div class="prim-card__head">${iconName ? `<span class="prim-card__ic prim-card__ic--${esc(tone)}">${icon(iconName, { size: 20 })}</span>` : ''}<div class="prim-card__titles">${title ? `<b>${esc(title)}</b>` : ''}${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>`
    : '';
  return `<section class="prim-card${className ? ` ${esc(className)}` : ''}">${head}${bodyHtml}</section>`;
}

// ---------------------------------------------------------------- 输入字段
// mountField(el, props)：标签 + 图标 + 输入 + 清除钮（44px 热区）+ hint/error。
// props: {id,label,icon,type,placeholder,value,hint,error,clearable=true,
//         autocomplete,inputMode,enterKeyHint,maxLength,disabled,readOnly,
//         onInput(value), onClear(), onEnter()}
// 返回 {update(patch), destroy(), getValue(), setValue(v), focus(), input}
let fieldSeq = 0;
export function mountField(el, props = {}) {
  let p = { clearable: true, type: 'text', ...props };
  const id = p.id || `prim-field-${++fieldSeq}`;
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;

  el.innerHTML = `
    <div class="prim-field">
      ${p.label ? `<label class="prim-field__label" for="${esc(id)}">${esc(p.label)}${p.required ? '<span class="prim-field__req" aria-hidden="true">*</span>' : ''}</label>` : ''}
      <span class="prim-field__box">
        ${p.icon ? `<span class="prim-field__ic">${icon(p.icon, { size: 18 })}</span>` : ''}
        <input class="prim-field__input" id="${esc(id)}" type="${esc(p.type)}"
          ${p.placeholder ? `placeholder="${esc(p.placeholder)}"` : ''}
          ${p.autocomplete ? `autocomplete="${esc(p.autocomplete)}"` : 'autocomplete="off"'}
          ${p.inputMode ? `inputmode="${esc(p.inputMode)}"` : ''}
          ${p.enterKeyHint ? `enterkeyhint="${esc(p.enterKeyHint)}"` : ''}
          ${p.maxLength ? `maxlength="${Number(p.maxLength)}"` : ''}
          ${p.disabled ? 'disabled' : ''} ${p.readOnly ? 'readonly' : ''}
          spellcheck="false">
        ${p.clearable ? `<button type="button" class="prim-field__clear" aria-label="清空输入" hidden>${icon('x', { size: 16 })}</button>` : ''}
      </span>
      <p class="prim-field__hint" id="${esc(hintId)}" ${p.hint ? '' : 'hidden'}>${esc(p.hint || '')}</p>
      <p class="prim-field__err" id="${esc(errId)}" role="alert" ${p.error ? '' : 'hidden'}>${p.error ? icon('alert-triangle', { size: 15 }) : ''}<span>${esc(p.error || '')}</span></p>
    </div>`;

  const input = el.querySelector('.prim-field__input');
  const clearBtn = el.querySelector('.prim-field__clear');
  const hintEl = el.querySelector('.prim-field__hint');
  const errEl = el.querySelector('.prim-field__err');
  if (p.value != null) input.value = p.value;

  function sync() {
    if (clearBtn) clearBtn.hidden = !(input.value && !input.disabled && !input.readOnly);
    const describedBy = [p.error ? errId : '', p.hint ? hintId : ''].filter(Boolean).join(' ');
    if (describedBy) input.setAttribute('aria-describedby', describedBy);
    else input.removeAttribute('aria-describedby');
    input.setAttribute('aria-invalid', p.error ? 'true' : 'false');
    el.querySelector('.prim-field').classList.toggle('is-error', Boolean(p.error));
  }
  const onInput = () => { sync(); p.onInput?.(input.value); };
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.isComposing) p.onEnter?.(input.value);
    if (e.key === 'Escape' && input.value) { input.value = ''; sync(); p.onInput?.(''); }
  };
  const onClear = () => {
    input.value = '';
    sync();
    input.focus();
    p.onClear?.();
    p.onInput?.('');
  };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKey);
  clearBtn?.addEventListener('click', onClear);
  sync();

  return {
    input,
    getValue: () => input.value,
    setValue(v) { input.value = v ?? ''; sync(); },
    focus() { input.focus(); },
    update(patch = {}) {
      const { value, error, hint, disabled, ...rest } = patch;
      p = { ...p, ...patch };
      if (value != null && value !== input.value) input.value = value;
      if (disabled != null) input.disabled = Boolean(disabled);
      if (hint !== undefined) { hintEl.textContent = hint || ''; hintEl.hidden = !hint; }
      if (error !== undefined) {
        errEl.hidden = !error;
        errEl.innerHTML = error ? `${icon('alert-triangle', { size: 15 })}<span>${esc(error)}</span>` : '';
      }
      if (rest.placeholder !== undefined) input.placeholder = rest.placeholder || '';
      sync();
    },
    destroy() {
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKey);
      clearBtn?.removeEventListener('click', onClear);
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
    const isTab = p.role === 'tab';
    el.innerHTML = `<div class="prim-seg" role="${isTab ? 'tablist' : 'radiogroup'}"${p.label ? ` aria-label="${esc(p.label)}"` : ''}>${
      (p.options || []).map((o) => {
        const on = o.value === value;
        const stateAttr = isTab ? `aria-selected="${on}"` : `aria-checked="${on}"`;
        return `<button type="button" class="prim-seg__item${on ? ' is-on' : ''}" role="${isTab ? 'tab' : 'radio'}"
          ${stateAttr} tabindex="${on ? '0' : '-1'}" data-value="${esc(o.value)}" ${o.disabled ? 'disabled' : ''}>
          <span class="prim-seg__label">${esc(o.label)}</span>${o.badge ? badge({ count: o.badge }) : ''}
        </button>`;
      }).join('')
    }</div>`;
    el.querySelectorAll('.prim-seg__item').forEach((btn) => {
      btn.addEventListener('click', () => select(btn.dataset.value, { focus: false }));
      btn.addEventListener('keydown', onKey);
    });
  }
  function select(next, { focus = true, emit = true } = {}) {
    if (next === value) { if (focus) focusItem(next); return; }
    value = next;
    render();
    if (focus) focusItem(next);
    if (emit) p.onChange?.(value);
  }
  function focusItem(v) {
    el.querySelector(`.prim-seg__item[data-value="${CSS.escape(String(v))}"]`)?.focus();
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
  return `<span class="prim-spinner" style="width:${size}px;height:${size}px" role="status" aria-label="${esc(label)}"></span>`;
}
