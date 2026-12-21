// C11 设置 / BYOK / 主机同步 / 主题选择。
// 契约: docs/frontend-components-contract.md §3 C11、§2.3 组件形态、§4 后端接口面。
//
// 安全口径(本组件的硬线):
// - 已保存的 key/token 永不回填进 DOM: 输入框留空 + placeholder「已保存，留空不改」,
//   不用旧版 `••••` 前缀 hack, 也不展示尾号。保存时才从 store 读出原值透传。
// - key/token 只进 Authorization 请求头, 不进 URL、不进状态文案、不写日志
//   (本文件零 console 调用); 错误文案只报状态码与分类, 不回显响应体。
// - 显隐眼睛只作用于「刚输入还没保存」的值; 显示后 10 秒自动重新掩码,
//   失焦/切后台/保存/开始测试/销毁时立即掩码。
//
// props: { theme, onThemeChange(key), onGoto(route), onConfigChange(info),
//          onGoodnight?(), counts?, storage?, assetsBase?,
//          llm?, sync?, fetchImpl?, testTimeoutMs? }
//   counts/storage 来自 C02 store 真数据; 缺失时菜单不编数字。
//   llm/sync/fetchImpl 可注入(验收 harness 用), 缺省走后端模块与全局 fetch。
// 隐私(路线图「隐私原则」): 数据流向明说; 私密模式经后端 llm.setPrivateMode
// 落盘（llm_cfg.privateMode 单一真相源，组件不直写存储键）并经
//   onPrivateModeChange 通知壳层(聊天页据此暂停记忆写入/不发模型 API);
//   清痕接 M8 clearTraces 真实现: 对话痕迹 scope=session, 「清除全部本机
//   数据」scope=all 二次确认; 报告 verified 才报清净, 失败明列不假报。
//   onClearTraces prop 可注入覆盖(验收 harness)。私密模式无本地端点时
//   聊天拒绝发送, 不走远程。
// 返回 { update(nextProps), destroy() }。

import { llm as defaultLlm } from '../llm.js';
import { clearTraces as defaultClearTraces } from '../modules/security.js';
import { sync as defaultSync } from '../api.js';

const THEMES = {
  xiaotao: {
    name: '小桃', label: '小桃粉白', desc: '甜美柔和',
    sub: '你的甜美专属助理 ♡', hero: 'xiaotao-hero-crop.jpg',
    thumb: 'xiaotao-card-crop.jpg', cta: '和 小 桃 说 晚 安',
  },
  nova: {
    name: 'Nova', label: '深空 Nova', desc: '星云靛蓝',
    sub: '你的星际智能助手', hero: 'nova-hero-crop.jpg',
    thumb: 'nova-hero-crop.jpg', cta: '和 Nova 说晚安',
  },
};

const ICONS = {
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.3-8.3M16 7l3 3M13.5 9.5l2.5 2.5"/>',
  sync: '<path d="M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6"/><path d="M18.5 3.5v4h-4M5.5 20.5v-4h4"/>',
  palette: '<circle cx="12" cy="12" r="8.5"/><circle cx="8.5" cy="10" r="1.1"/><circle cx="12" cy="7.5" r="1.1"/><circle cx="15.5" cy="10" r="1.1"/><path d="M12 20.5c4 0 8.5-2.6 8.5-6"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.9 6.2A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-3.3 3.7M6 8.4A16.8 16.8 0 0 0 2.5 12S6 18 12 18c1.2 0 2.3-.2 3.3-.6"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  alert: '<path d="M12 4 2.8 20h18.4Z"/><path d="M12 10v4.5M12 17.4v.1"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8v.1"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3.5V8h-4.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  brain: '<path d="M9 4a3.5 3.5 0 0 0-3.4 4.3A4 4 0 0 0 7 15.8V18a2 2 0 0 0 2 2h1V5.2A3.6 3.6 0 0 0 9 4Zm6 0a3.5 3.5 0 0 1 3.4 4.3A4 4 0 0 1 17 15.8V18a2 2 0 0 1-2 2h-1V5.2A3.6 3.6 0 0 1 15 4Z"/>',
  cal: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  storage: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  chev: '<path d="m9 5 7 7-7 7"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/>',
  spark: '<path d="M12 3l1.9 5.6 5.6 1.4-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4Z"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8L19 21.5l-.8-2.2-2.2-.8 2.2-.8Z"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z"/><path d="M10 21a2.2 2.2 0 0 0 4 0"/>',
  shield: '<path d="M12 3.5 5 6v5.5c0 4.6 3 7.6 7 9 4-1.4 7-4.4 7-9V6Z"/><path d="m9 11.8 2.2 2.2L15.5 9.5"/>',
  send: '<path d="M12 19V5m0 0-6 6m6-6 6 6"/>',
  home: '<path d="M4 11.5 12 4l8 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20Z"/>',
  trash: '<path d="M4.5 6.5h15M9.5 6V4.5A1.5 1.5 0 0 1 11 3h2a1.5 1.5 0 0 1 1.5 1.5V6M6.5 6.5l1 13A1.5 1.5 0 0 0 9 21h6a1.5 1.5 0 0 0 1.5-1.5l1-13"/>',
};

function icon(name, cls) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', cls ? `settings__icon ${cls}` : 'settings__icon');
  // 静态图标路径, 不含任何动态/用户数据。
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function hostOf(base) {
  try { return new URL(base).host; } catch { return ''; }
}

function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
    || /^10\./.test(hostname) || /^192\.168\./.test(hostname)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(hostname);
}

// 地址校验: 只收 http(s)、拒绝 URL 内嵌账号密码与查询串(key 绝不能藏在地址里)。
function validateBase(raw, label) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) return { value, error: `${label}还没填` };
  let url;
  try { url = new URL(value); } catch {
    return { value, error: `${label}格式不对，要像 https://api.example.com/v1 这样带协议头` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { value, error: `${label}只支持 http:// 或 https:// 开头` };
  }
  if (url.username || url.password) {
    return { value, error: `${label}里不要带账号密码，Key 填在下面的 Key 框里` };
  }
  if (url.search || url.hash) {
    return { value, error: `${label}不要带 ?参数 或 #片段，只填到路径为止` };
  }
  const warning = url.protocol === 'http:' && !isLocalHost(url.hostname)
    ? '这是公网 http 地址，Key 会明文传输，建议换 https'
    : '';
  return { value, url, warning };
}

function validateSecret(raw, { label, hasSaved, required }) {
  const value = String(raw || '').trim();
  if (!value) {
    if (hasSaved || !required) return { value, keepSaved: hasSaved };
    return { value, error: `${label}还没填` };
  }
  if (/\s/.test(value)) return { value, error: `${label}中间有空格，多半是粘贴时带进来的，删掉再试` };
  if (value.length < 8) return { value, error: `${label}太短了，不像完整的 Key，检查有没有粘全` };
  return { value };
}

// 连接测试错误分类: 每类都给「发生了什么 + 下一步怎么办」, 不回显响应体。
function classifyHttp(status, kind) {
  const secretName = kind === 'llm' ? 'API Key' : 'admin token';
  if (status === 401 || status === 403) {
    return { kind: 'auth', title: `${secretName} 被拒绝了（${status}）`,
      detail: kind === 'llm'
        ? '地址通了，但对方不认这个 Key：检查有没有粘全、是否已过期或被禁用。'
        : '主机通了，但 token 不对：核对主机上的 admin token，或确认主机是否允许无鉴权访问。' };
  }
  if (status === 404) {
    return { kind: 'notfound', title: '地址下没有这个接口（404）',
      detail: kind === 'llm'
        ? '多半是 API 地址少了 /v1 这类路径前缀，或填成了网页地址。'
        : '主机通了但没有任务接口：检查地址和端口是不是 Workbench 的。' };
  }
  if (status === 429) {
    return { kind: 'ratelimit', title: '被限流了（429）',
      detail: '对方暂时不让测：等一分钟再试，或检查账号额度。配置本身可能没问题。' };
  }
  if (status >= 500) {
    return { kind: 'server', title: `对方服务出错（${status}）`,
      detail: '这是服务端的问题，不是你的配置：稍后再测。' };
  }
  return { kind: 'http', title: `对方返回了 ${status}`,
    detail: '地址能通但请求被拒：核对地址路径与 Key 是否属于这个服务。' };
}

let uidSeq = 0;

export function mountSettings(root, props) {
  const ac = new AbortController();
  const { signal } = ac;
  const timers = new Set();
  const later = (fn, ms) => {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  };

  let p = { ...(props || {}) };
  let theme = p.theme === 'nova' ? 'nova' : 'xiaotao';
  const assetsBase = typeof p.assetsBase === 'string' ? p.assetsBase : 'assets/';
  const testTimeoutMs = Number(p.testTimeoutMs) > 0 ? Number(p.testTimeoutMs) : 8000;
  const fetchImpl = typeof p.fetchImpl === 'function' ? p.fetchImpl : (...a) => fetch(...a);
  const uid = `st${++uidSeq}`;

  root.classList.add('settings');
  root.replaceChildren();

  // ---------- hero ----------
  const hero = el('section', 'settings__hero');
  const heroImg = el('img', 'settings__hero-img');
  heroImg.alt = '';
  heroImg.width = 350; heroImg.height = 320;
  const heroText = el('div', 'settings__hero-text');
  const heroName = el('h2', 'settings__hero-name');
  const heroNameTx = el('span', null, '');
  const pro = el('span', 'settings__pro', 'PRO');
  pro.title = '装饰角标';
  heroName.append(heroNameTx, pro);
  const heroSub = el('p', 'settings__hero-sub');
  const heroPills = el('div', 'settings__hero-pills');
  const pillLlm = el('span', 'settings__pill');
  const pillSync = el('span', 'settings__pill');
  const pillPrivate = el('span', 'settings__pill');
  pillPrivate.hidden = true;
  heroPills.append(pillLlm, pillSync, pillPrivate);
  heroText.append(heroName, heroSub, heroPills);
  hero.append(heroText, heroImg);

  function setPill(pill, kind, text) {
    pill.dataset.kind = kind;
    pill.replaceChildren(el('i', 'settings__dot'), document.createTextNode(text));
  }

  // ---------- 通用卡片骨架 ----------
  function makeCard({ iconName, title, desc }) {
    const card = el('section', 'settings__card');
    const head = el('div', 'settings__card-head');
    const chip = el('span', 'settings__card-chip');
    chip.append(icon(iconName));
    const titleEl = el('h3', 'settings__card-title', title);
    const badge = el('span', 'settings__badge');
    badge.setAttribute('role', 'status');
    head.append(chip, titleEl, badge);
    const descEl = el('p', 'settings__card-desc', desc);
    const status = el('div', 'settings__status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;
    card.append(head, descEl);
    return { card, badge, status, descEl };
  }

  function setBadge(badge, kind, text) {
    badge.dataset.kind = kind;
    badge.replaceChildren(el('i', 'settings__dot'), document.createTextNode(text));
  }

  const STATUS_ICON = { ok: 'check', warn: 'alert', error: 'alert', info: 'info', busy: 'refresh' };
  function setStatus(box, { kind, title, detail }) {
    box.hidden = false;
    box.dataset.kind = kind;
    const ic = icon(STATUS_ICON[kind] || 'info', 'settings__status-icon');
    if (kind === 'busy') ic.classList.add('settings__spin');
    const tx = el('div', 'settings__status-tx');
    tx.append(el('b', null, title));
    if (detail) tx.append(el('span', null, detail));
    box.replaceChildren(ic, tx);
  }

  // ---------- 表单字段 ----------
  function makeField({ id, label, hint, secret, placeholder, inputMode, secretLabel }) {
    const wrap = el('div', 'settings__field');
    const labelEl = el('label', 'settings__label', label);
    labelEl.htmlFor = id;
    const box = el('span', 'settings__input-box');
    const input = el('input', 'settings__input');
    input.id = id;
    input.type = secret ? 'password' : 'text';
    if (inputMode) input.inputMode = inputMode;
    input.placeholder = placeholder || '';
    input.autocomplete = secret ? 'new-password' : 'off';
    input.autocapitalize = 'none';
    input.spellcheck = false;
    if (secret) input.classList.add('settings__input--secret');
    box.append(input);

    const hintEl = el('p', 'settings__hint', hint || '');
    hintEl.id = `${id}-hint`;
    const errEl = el('p', 'settings__error');
    errEl.id = `${id}-err`;
    errEl.hidden = true;
    input.setAttribute('aria-describedby', `${hintEl.id} ${errEl.id}`);

    let eyeBtn = null; let clearBtn = null; let remaskTimer = null;
    const remask = () => {
      if (!secret) return;
      input.type = 'password';
      if (eyeBtn) {
        eyeBtn.setAttribute('aria-pressed', 'false');
        eyeBtn.setAttribute('aria-label', `显示刚输入的${secretLabel}`);
        eyeBtn.replaceChildren(icon('eye'));
      }
      if (remaskTimer) { clearTimeout(remaskTimer); timers.delete(remaskTimer); remaskTimer = null; }
    };
    if (secret) {
      clearBtn = el('button', 'settings__icon-btn');
      clearBtn.type = 'button';
      clearBtn.setAttribute('aria-label', `清空刚输入的${secretLabel}`);
      clearBtn.append(icon('x'));
      clearBtn.hidden = true;
      clearBtn.addEventListener('click', () => {
        input.value = ''; remask(); syncSecretBtns();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      }, { signal });
      eyeBtn = el('button', 'settings__icon-btn');
      eyeBtn.type = 'button';
      eyeBtn.setAttribute('aria-pressed', 'false');
      eyeBtn.setAttribute('aria-label', `显示刚输入的${secretLabel}`);
      eyeBtn.append(icon('eye'));
      eyeBtn.addEventListener('click', () => {
        if (!input.value) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        eyeBtn.setAttribute('aria-pressed', String(show));
        eyeBtn.setAttribute('aria-label', `${show ? '隐藏' : '显示'}刚输入的${secretLabel}`);
        eyeBtn.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
        if (show) remaskTimer = later(remask, 10000);
        else remask();
      }, { signal });
      box.append(clearBtn, eyeBtn);
      input.addEventListener('blur', remask, { signal });
      input.addEventListener('paste', (e) => {
        const text = e.clipboardData?.getData('text');
        if (text && text !== text.trim()) {
          e.preventDefault();
          input.setRangeText(text.trim(), input.selectionStart ?? input.value.length,
            input.selectionEnd ?? input.value.length, 'end');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }, { signal });
    }
    function syncSecretBtns() {
      if (!secret) return;
      const has = input.value.length > 0;
      clearBtn.hidden = !has;
      eyeBtn.disabled = !has;
      eyeBtn.title = has ? '' : '已保存的不会回显，输入新值后才能查看';
      if (!has) remask();
    }
    input.addEventListener('input', () => { syncSecretBtns(); setError(''); }, { signal });
    syncSecretBtns();

    function setError(msg) {
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      wrap.dataset.invalid = msg ? 'true' : 'false';
    }
    wrap.append(labelEl, box, hintEl, errEl);
    return { wrap, input, hintEl, setError, remask, syncSecretBtns };
  }

  function makeButtons({ saveLabel, testLabel, clearLabel }) {
    const row = el('div', 'settings__btn-row');
    const saveBtn = el('button', 'settings__btn settings__btn--primary', saveLabel);
    saveBtn.type = 'button';
    const testBtn = el('button', 'settings__btn settings__btn--ghost');
    testBtn.type = 'button';
    testBtn.append(icon('refresh'), document.createTextNode(testLabel));
    const clearBtn = el('button', 'settings__btn settings__btn--danger-ghost', clearLabel);
    clearBtn.type = 'button';
    row.append(saveBtn, testBtn, clearBtn);
    const confirm = el('div', 'settings__confirm');
    confirm.hidden = true;
    const confirmTx = el('p', 'settings__confirm-tx');
    const confirmYes = el('button', 'settings__btn settings__btn--danger', '确认清除');
    confirmYes.type = 'button';
    const confirmNo = el('button', 'settings__btn settings__btn--ghost', '取消');
    confirmNo.type = 'button';
    const confirmRow = el('div', 'settings__btn-row');
    confirmRow.append(confirmYes, confirmNo);
    confirm.append(confirmTx, confirmRow);
    return { row, saveBtn, testBtn, clearBtn, confirm, confirmTx, confirmYes, confirmNo };
  }

  // ---------- 主题选择 ----------
  const themeCard = makeCard({
    iconName: 'spark', title: '主题装扮',
    desc: '切换立即生效，记忆与配置不受影响。',
  });
  themeCard.badge.remove();
  const themeGroup = el('div', 'settings__theme-pick');
  themeGroup.setAttribute('role', 'radiogroup');
  themeGroup.setAttribute('aria-label', '选择主题');
  const themeBtns = {};
  for (const key of Object.keys(THEMES)) {
    const t = THEMES[key];
    const btn = el('button', 'settings__theme-opt');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.dataset.themePick = key;
    const img = el('img', 'settings__theme-thumb');
    img.src = assetsBase + t.thumb;
    img.alt = '';
    img.width = 348; img.height = 468;
    img.loading = 'lazy';
    const tx = el('span', 'settings__theme-tx');
    tx.append(el('b', null, t.label), el('small', null, t.desc));
    const check = el('span', 'settings__theme-check');
    check.append(icon('check'));
    btn.append(img, tx, check);
    btn.addEventListener('click', () => applyTheme(key, true), { signal });
    themeBtns[key] = btn;
    themeGroup.append(btn);
  }
  themeGroup.addEventListener('keydown', (e) => {
    const keys = Object.keys(THEMES);
    const cur = keys.indexOf(theme);
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = keys[(cur + 1) % keys.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = keys[(cur + keys.length - 1) % keys.length];
    else if (e.key === 'Home') next = keys[0];
    else if (e.key === 'End') next = keys[keys.length - 1];
    if (next) {
      e.preventDefault();
      applyTheme(next, true);
      themeBtns[next].focus();
    }
  }, { signal });
  const themeNow = el('p', 'settings__theme-now');
  themeNow.setAttribute('aria-live', 'polite');
  themeCard.card.append(themeGroup, themeNow);

  const cta = el('button', 'settings__cta');
  cta.type = 'button';
  cta.append(icon('moon'), el('span', 'settings__cta-tx'));
  cta.addEventListener('click', () => {
    if (typeof p.onGoodnight === 'function') p.onGoodnight();
    else if (typeof p.onGoto === 'function') p.onGoto('chat');
  }, { signal });

  function applyTheme(key, fromUser) {
    theme = key === 'nova' ? 'nova' : 'xiaotao';
    const t = THEMES[theme];
    // 即时生效: 先落 body[data-theme](C01 token 随之重定义), 再通知壳层同步 store。
    document.body.dataset.theme = theme;
    heroImg.src = assetsBase + t.hero;
    heroNameTx.textContent = t.name;
    heroSub.textContent = t.sub;
    cta.querySelector('.settings__cta-tx').textContent = t.cta;
    for (const [k, btn] of Object.entries(themeBtns)) {
      const on = k === theme;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
      btn.dataset.on = String(on);
    }
    themeNow.textContent = `当前：${t.label}`;
    if (fromUser && typeof p.onThemeChange === 'function') p.onThemeChange(theme);
  }

  // ---------- 模型 API 卡 ----------
  const llmCard = makeCard({
    iconName: 'key', title: '模型 API（BYOK）',
    desc: '填你自己的模型 API 就能真聊真记；记忆库本体不出手机，发给模型的只有当次对话与本地找到的相关记忆。',
  });
  const llmBase = makeField({
    id: `${uid}-llm-base`, label: 'API 地址', inputMode: 'url',
    placeholder: 'https://api.example.com/v1',
    hint: 'OpenAI 兼容地址，通常以 /v1 结尾。',
  });
  const llmModel = makeField({
    id: `${uid}-llm-model`, label: '模型名', placeholder: '如 gpt-4o-mini',
    hint: '要和服务商给的模型名一字不差。',
  });
  const llmKey = makeField({
    id: `${uid}-llm-key`, label: 'API Key（只存本机）', secret: true, secretLabel: 'API Key',
    placeholder: '粘贴你的 API Key',
    hint: '只存这台手机；测试和聊天时只发给上面的地址。',
  });
  const llmBtns = makeButtons({ saveLabel: '保存模型配置', testLabel: '测试连接', clearLabel: '清除' });
  llmCard.card.append(llmBase.wrap, llmModel.wrap, llmKey.wrap, llmBtns.row, llmBtns.confirm, llmCard.status);

  // ---------- 主机卡: 呈现收敛(R1 P1 双入口) ----------
  // 连接/配对的唯一入口是连接中心; 这里只展示状态 + 跳转。旧同步地址表单
  // 折进「高级」保留能力(日程主机任务仍读这份配置), 不再与连接中心并列抢填。
  const syncCard = makeCard({
    iconName: 'sync', title: '连接主机（可选增强）',
    desc: '不连主机 App 也全功能独立运行。配对和连接统一在连接中心完成，这里只看状态，不用两边填。',
  });
  const syncBase = makeField({
    id: `${uid}-sync-base`, label: '主机地址', inputMode: 'url',
    placeholder: 'http://100.x.x.x:8765',
    hint: '家里主机的 Workbench 地址，局域网 / Tailscale 都行。',
  });
  const syncToken = makeField({
    id: `${uid}-sync-token`, label: 'admin token（只存本机，可选）', secret: true, secretLabel: 'token',
    placeholder: '留空则不带鉴权',
    hint: '主机开了鉴权才需要填；只存这台手机。',
  });
  const syncBtns = makeButtons({ saveLabel: '保存同步配置', testLabel: '测试连接', clearLabel: '清除' });
  const syncSummary = el('p', 'settings__hint settings__sync-summary',
    '还没连主机，App 独立运行不受影响。');
  const syncActions = el('div', 'settings__btn-row');
  const syncGotoBtn = el('button', 'settings__btn settings__btn--primary', '去连接中心配对');
  syncGotoBtn.type = 'button';
  syncGotoBtn.addEventListener('click', () => goto('connect'), { signal });
  const syncAdvancedBtn = el('button', 'settings__btn settings__btn--ghost', '高级：直接填同步地址');
  syncAdvancedBtn.type = 'button';
  syncAdvancedBtn.setAttribute('aria-expanded', 'false');
  const syncAdvanced = el('div', 'settings__sync-advanced');
  syncAdvanced.hidden = true;
  syncAdvanced.append(
    el('p', 'settings__hint', '这是给日程页主机任务用的旧同步地址；一般不用填，连接中心配对即可。两处填了以这里保存的为准看主机任务。'),
    syncBase.wrap, syncToken.wrap, syncBtns.row, syncBtns.confirm,
  );
  syncAdvancedBtn.addEventListener('click', () => {
    const open = syncAdvanced.hidden;
    syncAdvanced.hidden = !open;
    syncAdvancedBtn.setAttribute('aria-expanded', String(open));
    syncAdvancedBtn.textContent = open ? '收起高级同步设置' : '高级：直接填同步地址';
  }, { signal });
  syncActions.append(syncGotoBtn, syncAdvancedBtn);
  syncCard.card.append(syncSummary, syncActions, syncAdvanced, syncCard.status);


  // ---------- 数据与私密(路线图隐私原则) ----------
  const privacyCard = makeCard({
    iconName: 'shield', title: '数据与私密',
    desc: '什么发出去、什么只留本地，这里说清；开关即时生效。',
  });
  function flowRow(iconName, where, what) {
    const row = el('div', 'settings__flow-row');
    const chip = el('span', 'settings__flow-chip');
    chip.append(icon(iconName));
    const tx = el('div', 'settings__flow-tx');
    const whatEl = el('span', null, what);
    tx.append(el('b', null, where), whatEl);
    row.append(chip, tx);
    return { row, whatEl };
  }
  const flowModel = flowRow('send', '发给模型 API',
    '聊天时：当次对话 + 本地找到的相关记忆，地址就是上面你填的那个。');
  const flowLocal = flowRow('lock', '只留本地',
    '记忆库本体、附件、API Key / token，只存这台手机。');
  const flowHost = flowRow('home', '连主机时',
    '任务与同步数据只在你自己的设备之间流动。');
  const flowList = el('div', 'settings__flow');
  flowList.append(flowModel.row, flowLocal.row, flowHost.row);

  const privateRow = el('div', 'settings__switch-row');
  const privateTx = el('div', 'settings__switch-tx');
  privateTx.append(
    el('b', null, '私密模式'),
    el('small', null, '开启后暂停记忆写入与同步/派单；有本地模型端点就切本地，没有则拒绝发送聊天。'),
  );
  const privateSwitch = el('button', 'settings__switch');
  privateSwitch.type = 'button';
  privateSwitch.setAttribute('role', 'switch');
  privateSwitch.setAttribute('aria-label', '私密模式');
  privateSwitch.append(el('i', 'settings__switch-knob'));
  privateRow.append(privateTx, privateSwitch);

  const tracesBtns = makeButtons({ saveLabel: '清除对话痕迹', testLabel: 'x', clearLabel: 'x' });
  tracesBtns.testBtn.remove();
  tracesBtns.clearBtn.remove();
  tracesBtns.saveBtn.className = 'settings__btn settings__btn--ghost settings__btn--traces';
  tracesBtns.saveBtn.replaceChildren(icon('trash'), document.createTextNode('清除对话痕迹'));
  const tracesAllBtn = el('button', 'settings__btn settings__btn--danger-ghost settings__btn--traces');
  tracesAllBtn.type = 'button';
  tracesAllBtn.replaceChildren(icon('trash'), document.createTextNode('清除全部本机数据'));
  tracesBtns.row.append(tracesAllBtn);
  privacyCard.card.append(flowList, privateRow, tracesBtns.row, tracesBtns.confirm, privacyCard.status);

  const llmStoreRef = p.llm || defaultLlm;
  let privateMode = typeof p.privateMode === 'boolean'
    ? p.privateMode
    : llmStoreRef.privateMode === true;
  const hasLocalEndpoint = () => !!(llmStoreRef.cfg && llmStoreRef.cfg.localBase);

  function renderPrivacy() {
    privateSwitch.setAttribute('aria-checked', String(privateMode));
    privateSwitch.dataset.on = String(privateMode);
    setBadge(privacyCard.badge, privateMode ? 'warn' : 'muted',
      privateMode ? '私密模式开 · 本地' : '私密模式关');
    pillPrivate.hidden = !privateMode;
    if (privateMode) setPill(pillPrivate, 'warn', '私密模式 · 本地');
    flowModel.whatEl.textContent = privateMode
      ? (hasLocalEndpoint()
        ? '私密模式开着：已切本地模型端点，不发远程 API。'
        : '私密模式开着：记忆写入与同步/派单已暂停；本地端点未设置，聊天将被拒绝发送（不走远程）。')
      : '聊天时：当次对话 + 本地找到的相关记忆，地址就是上面你填的那个。';
    flowHost.whatEl.textContent = syncStateRef?.configured
      ? '任务与同步数据只在你自己的设备之间流动。'
      : '还没连主机，这条不发生；连了也只在你自己的设备之间流动。';
  }
  let syncStateRef = null;

  privateSwitch.addEventListener('click', async () => {
    const next = !privateMode;
    try {
      if (typeof llmStoreRef.setPrivateMode !== 'function') throw new Error('no-backend');
      await llmStoreRef.setPrivateMode(next);
    } catch {
      setStatus(privacyCard.status, {
        kind: 'error', title: '私密模式没切成',
        detail: '本机存储暂时不可用，状态保持不变，稍后再试。',
      });
      return;
    }
    privateMode = next;
    if (privateMode) { llmKey.remask(); syncToken.remask(); }
    renderPrivacy();
    setStatus(privacyCard.status, privateMode
      ? { kind: 'warn', title: '私密模式已开启',
          detail: hasLocalEndpoint()
            ? '记忆写入已暂停，模型已切本地端点；关掉即恢复。'
            : '记忆写入与同步/派单已暂停；本地模型端点未设置，聊天将被拒绝发送（不走远程）。' }
      : { kind: 'info', title: '私密模式已关闭',
          detail: '恢复正常聊天与记忆写入。' });
    if (typeof p.onPrivateModeChange === 'function') p.onPrivateModeChange(privateMode);
  }, { signal });

  let tracesScope = 'session';
  tracesBtns.saveBtn.addEventListener('click', () => {
    tracesScope = 'session';
    tracesBtns.confirmTx.textContent = '清除这台手机上的对话记录；记忆库不动，要删记忆去「记忆管理」。';
    tracesBtns.confirm.hidden = false;
    tracesBtns.confirmNo.focus();
  }, { signal });
  tracesAllBtn.addEventListener('click', () => {
    tracesScope = 'all';
    tracesBtns.confirmTx.textContent = '清除全部本机数据：记忆库、秘书数据、附件、API Key / token、连接配置全部删除且不可恢复。确定吗？';
    tracesBtns.confirm.hidden = false;
    tracesBtns.confirmNo.focus();
  }, { signal });
  tracesBtns.confirmNo.addEventListener('click', () => {
    tracesBtns.confirm.hidden = true;
    tracesBtns.saveBtn.focus();
  }, { signal });
  tracesBtns.confirmYes.addEventListener('click', async () => {
    tracesBtns.confirm.hidden = true;
    const scope = tracesScope;
    try {
      const clearFn = typeof p.onClearTraces === 'function' ? p.onClearTraces : defaultClearTraces;
      const r = await clearFn(scope === 'all' ? { scope: 'all', confirm: true } : { scope: 'session' });
      llmKey.remask(); syncToken.remask();
      if (r && r.verified === true) {
        setStatus(privacyCard.status, { kind: 'ok', title: '痕迹已清',
          detail: scope === 'all'
            ? `全部本机数据已清除并回读验证（清掉 ${r.cleared?.length ?? 0} 项）。`
            : `本机对话痕迹已清除并回读验证（清掉 ${r.cleared?.length ?? 0} 项），记忆库未动。` });
      } else if (r && Array.isArray(r.failed)) {
        // 账实不符不假报清净：明列没清掉的项
        setStatus(privacyCard.status, { kind: 'error', title: '没完全清掉',
          detail: `以下没清掉：${r.failed.map((f) => f.key).join('、') || '未知项'}。其余已清，稍后重试或重启 App 再清。` });
      } else if (r && Number.isFinite(r.removed)) {
        setStatus(privacyCard.status, { kind: 'ok', title: '痕迹已清',
          detail: `已清除 ${r.removed} 条对话记录，记忆库未动。` });
      } else {
        setStatus(privacyCard.status, { kind: 'error', title: '清痕结果未证实',
          detail: '清痕没有返回验证报告，不敢说已清净；请重试。' });
      }
      renderStorageSub();
    } catch {
      setStatus(privacyCard.status, {
        kind: 'error', title: '没清掉',
        detail: '本机存储暂时不可用，稍后再试；数据还在。',
      });
    }
  }, { signal });

  // ---------- 菜单 ----------
  const menu = el('nav', 'settings__menu');
  menu.setAttribute('aria-label', '设置菜单');
  function menuRow(iconName, title) {
    const btn = el('button', 'settings__menu-row');
    btn.type = 'button';
    const chip = el('span', 'settings__card-chip');
    chip.append(icon(iconName));
    const tx = el('span', 'settings__menu-tx');
    const sub = el('small');
    tx.append(el('b', null, title), sub);
    const chev = icon('chev', 'settings__chev');
    btn.append(chip, tx, chev);
    return { btn, sub, chev };
  }
  const menuMem = menuRow('brain', '记忆管理');
  const menuTasks = menuRow('cal', '日程与需要你');
  const menuSecretary = menuRow('bell', '贴身秘书');
  const menuConnect = menuRow('sync', '连接 super-agent 主机');
  const menuStorage = menuRow('storage', '本地数据');
  menuStorage.btn.setAttribute('aria-expanded', 'false');
  const storageDetail = el('div', 'settings__storage-detail');
  storageDetail.hidden = true;
  menuMem.btn.addEventListener('click', () => goto('memory'), { signal });
  menuTasks.btn.addEventListener('click', () => goto('tasks'), { signal });
  menuSecretary.btn.addEventListener('click', () => goto('secretary'), { signal });
  menuConnect.btn.addEventListener('click', () => goto('connect'), { signal });
  menuStorage.btn.addEventListener('click', () => {
    const open = storageDetail.hidden;
    storageDetail.hidden = !open;
    menuStorage.btn.setAttribute('aria-expanded', String(open));
    menuStorage.chev.dataset.open = String(open);
    if (open) renderStorage();
  }, { signal });
  menu.append(menuMem.btn, menuTasks.btn, menuSecretary.btn, menuConnect.btn, menuStorage.btn, storageDetail);

  const foot = el('p', 'settings__foot', '天气 / 穿搭暂未接入真实数据源，所以这里不放假卡片。');
  root.append(hero, themeCard.card, llmCard.card, syncCard.card, privacyCard.card, menu, cta, foot);

  function goto(route) {
    if (typeof p.onGoto === 'function') p.onGoto(route);
    else location.hash = route;
  }

  function renderMenu() {
    const c = p.counts;
    if (c && Number.isFinite(c.memoryActive)) {
      menuMem.sub.textContent = `已记住 ${c.memoryActive} 条`
        + (c.memoryCandidate ? ` · 待确认 ${c.memoryCandidate} 条` : ' · 纠正 / 忘掉 / 溯源');
    } else menuMem.sub.textContent = '纠正 · 忘掉 · 溯源';
    if (c && Number.isFinite(c.tasksOpen)) {
      menuTasks.sub.textContent = c.needYou
        ? `需要你 ${c.needYou} 件 · 未完成待办 ${c.tasksOpen} 条`
        : `未完成待办 ${c.tasksOpen} 条`;
    } else menuTasks.sub.textContent = '本地待办';
    menuSecretary.sub.textContent = '提醒 · 快速捕获 · 需要你确认';
    menuConnect.sub.textContent = syncStateRef?.configured
      ? '连接主机的唯一入口 · 状态与派单'
      : '连接主机的唯一入口 · 家里部署 / 云服务器 / 只用 App';
    renderStorageSub();
  }

  // 本地占用真数字: 只读各键长度估算(UTF-16 约 2 字节/字), 不读内容进文案。
  function storageParts() {
    if (p.storage && Array.isArray(p.storage.parts)) return p.storage.parts;
    const groups = [
      ['记忆库', ['sa_mem_v1']],
      ['对话记录', ['sa_chat_v1']],
      ['本地待办', ['sa_tasks_v1']],
      ['配置与主题', ['sa_llm_v1', 'sa_sync_v1', 'sa_theme']],
    ];
    try {
      return groups.map(([label, keys]) => ({
        label,
        bytes: keys.reduce((sum, k) => {
          const v = localStorage.getItem(k);
          return sum + (v ? (k.length + v.length) * 2 : 0);
        }, 0),
      }));
    } catch { return groups.map(([label]) => ({ label, bytes: 0 })); }
  }
  function storageTotal() {
    if (p.storage && Number.isFinite(p.storage.total)) return p.storage.total;
    return storageParts().reduce((s, x) => s + x.bytes, 0);
  }
  function renderStorageSub() {
    menuStorage.sub.textContent = `约 ${fmtBytes(storageTotal())} · 记忆与对话都存在这台手机`;
  }
  function renderStorage() {
    const rows = storageParts().map(({ label, bytes }) => {
      const row = el('div', 'settings__storage-row');
      row.append(el('span', null, label), el('b', null, `约 ${fmtBytes(bytes)}`));
      return row;
    });
    const note = el('p', 'settings__hint', '按本机存储长度估算；模型与同步的 Key 也只在这里，不出手机。');
    storageDetail.replaceChildren(...rows, note);
    renderStorageSub();
  }

  // ---------- 配置卡状态机(llm / sync 共用) ----------
  // badge 优先级: 测试中 > 有未保存修改 > 上次测试结果 > 已配置未测试 > 未配置。
  function makeConfigState(kind) {
    const isLlm = kind === 'llm';
    const ui = isLlm ? llmCard : syncCard;
    const btns = isLlm ? llmBtns : syncBtns;
    const fields = isLlm
      ? { base: llmBase, model: llmModel, secret: llmKey }
      : { base: syncBase, secret: syncToken };
    const state = {
      kind, isLlm, ui, btns, fields,
      store: (isLlm ? p.llm : p.sync) || (isLlm ? defaultLlm : defaultSync),
      snapshot: { base: '', model: '', hasSecret: false },
      testing: false, lastTest: null, inflight: null,
      get configured() {
        return isLlm
          ? !!(this.snapshot.base && this.snapshot.model && this.snapshot.hasSecret)
          : !!this.snapshot.base;
      },
      get dirty() {
        if (fields.base.input.value.trim().replace(/\/+$/, '') !== this.snapshot.base) return true;
        if (isLlm && fields.model.input.value.trim() !== this.snapshot.model) return true;
        return fields.secret.input.value.trim().length > 0;
      },
    };

    function refresh() {
      const { badge } = ui;
      if (state.testing) setBadge(badge, 'busy', '测试中…');
      else if (state.dirty && state.lastTest?.ok) setBadge(badge, 'warn', '连接通了 · 未保存');
      else if (state.dirty) setBadge(badge, 'warn', '有未保存修改');
      else if (state.lastTest?.ok) setBadge(badge, 'ok', `已连接 · ${state.lastTest.at}`);
      else if (state.lastTest) setBadge(badge, 'error', `连接失败 · ${state.lastTest.label}`);
      else if (state.configured) setBadge(badge, 'info', '已配置 · 未测试');
      else if (state.snapshot.base || state.snapshot.hasSecret) setBadge(badge, 'warn', '配置不完整');
      else setBadge(badge, 'muted', isLlm ? '未配置' : '未配置 · 独立运行');

      btns.saveBtn.disabled = state.testing || (!state.dirty && state.configured);
      btns.saveBtn.textContent = !state.dirty && state.configured
        ? '已保存'
        : (isLlm ? '保存模型配置' : '保存同步配置');
      btns.testBtn.disabled = state.testing;
      btns.testBtn.lastChild.textContent = state.testing ? '测试中…' : '测试连接';
      btns.clearBtn.hidden = !(state.snapshot.base || state.snapshot.hasSecret);
      btns.clearBtn.disabled = state.testing;

      if (isLlm) {
        if (state.testing) setPill(pillLlm, 'busy', '模型测试中…');
        else if (state.lastTest?.ok && !state.dirty) setPill(pillLlm, 'ok', `模型已连接 · ${state.snapshot.model}`);
        else if (state.lastTest && !state.dirty) setPill(pillLlm, 'error', '模型连接失败');
        else if (state.configured) setPill(pillLlm, 'info', `模型已配置 · ${state.snapshot.model}`);
        else setPill(pillLlm, 'muted', '模型未配置');
      } else {
        if (state.testing) setPill(pillSync, 'busy', '同步测试中…');
        else if (state.lastTest?.ok && !state.dirty) setPill(pillSync, 'ok', '主机已连接');
        else if (state.lastTest && !state.dirty) setPill(pillSync, 'error', '主机连接失败');
        else if (state.configured) setPill(pillSync, 'info', '主机已配置 · 未测试');
        else setPill(pillSync, 'muted', '独立运行 · 未连主机');
        syncSummary.textContent = state.configured
          ? `已配置主机 ${hostOf(state.snapshot.base) || ''}，状态看右上角；改连接去连接中心。`
          : '还没连主机，App 独立运行不受影响。想连就去连接中心配对。';
      }
    }
    state.refresh = refresh;

    function fillFromStore({ keepStatus = false } = {}) {
      const cfg = state.store.cfg || {};
      state.snapshot = {
        base: String(cfg.base || '').replace(/\/+$/, ''),
        model: String(cfg.model || ''),
        hasSecret: !!(isLlm ? cfg.key : cfg.token),
      };
      fields.base.input.value = state.snapshot.base;
      if (isLlm) fields.model.input.value = state.snapshot.model;
      fields.secret.input.value = '';
      fields.secret.remask();
      fields.secret.syncSecretBtns();
      fields.secret.input.placeholder = state.snapshot.hasSecret
        ? '已保存，留空不改'
        : (isLlm ? '粘贴你的 API Key' : '留空则不带鉴权');
      fields.secret.hintEl.textContent = state.snapshot.hasSecret
        ? '已保存的不会回显；留空保存保持不变，填新值则替换。'
        : (isLlm
          ? '只存这台手机；测试和聊天时只发给上面的地址。'
          : '主机开了鉴权才需要填；只存这台手机。');
      for (const f of Object.values(fields)) f.setError('');
      btns.confirm.hidden = true;
      if (!keepStatus) {
        state.lastTest = null;
        if (state.configured) {
          setStatus(ui.status, {
            kind: 'info',
            title: isLlm ? `已配置：${state.snapshot.model} @ ${hostOf(state.snapshot.base)}`
              : `已配置主机：${hostOf(state.snapshot.base)}`,
            detail: '还没测过连接，点「测试连接」确认真的能通。',
          });
        } else if (state.snapshot.base || state.snapshot.hasSecret) {
          const missing = [];
          if (!state.snapshot.base) missing.push(isLlm ? 'API 地址' : '主机地址');
          if (isLlm && !state.snapshot.model) missing.push('模型名');
          if (isLlm && !state.snapshot.hasSecret) missing.push('API Key');
          setStatus(ui.status, {
            kind: 'warn', title: `配置不完整：还差 ${missing.join('、')}`,
            detail: isLlm ? '补齐保存后就能真聊；现在本地记/查记忆不受影响。' : '补齐主机地址后保存即可。',
          });
        } else {
          setStatus(ui.status, {
            kind: 'info',
            title: isLlm ? '还没配置模型' : '还没连主机',
            detail: isLlm
              ? '填好就能真聊真记；不填也能本地记/查记忆。'
              : 'App 独立运行不受影响，连主机只是增强。',
          });
        }
      }
      refresh();
    }
    state.fillFromStore = fillFromStore;

    // 校验当前表单; 返回 null 表示已把错误画到字段上并聚焦首个问题。
    function validate() {
      const errors = [];
      const base = validateBase(fields.base.input.value, isLlm ? 'API 地址' : '主机地址');
      fields.base.setError(base.error || '');
      if (base.error) errors.push(fields.base);
      let model = '';
      if (isLlm) {
        model = fields.model.input.value.trim();
        const modelErr = !model ? '模型名还没填'
          : /\s/.test(model) ? '模型名里有空格，检查是不是粘贴带进来的'
          : model.length > 128 ? '模型名太长了，不像模型名' : '';
        fields.model.setError(modelErr);
        if (modelErr) errors.push(fields.model);
      }
      const secret = validateSecret(fields.secret.input.value, {
        label: isLlm ? 'API Key' : 'token',
        hasSaved: state.snapshot.hasSecret,
        required: isLlm,
      });
      fields.secret.setError(secret.error || '');
      if (secret.error) errors.push(fields.secret);
      if (errors.length) {
        setStatus(ui.status, {
          kind: 'error', title: `还有 ${errors.length} 处要改`,
          detail: '改好标红的地方再继续，刚才填的不会丢。',
        });
        errors[0].input.focus();
        refresh();
        return null;
      }
      // 透传已保存 secret 的唯一时机: 组装保存/测试参数, 不渲染不记录。
      const savedSecret = isLlm ? state.store.cfg?.key : state.store.cfg?.token;
      return {
        base: base.value, model, warning: base.warning || '',
        secret: secret.value || savedSecret || '',
        secretTyped: !!secret.value,
      };
    }

    function notifyConfig() {
      if (typeof p.onConfigChange === 'function') {
        p.onConfigChange({ type: kind, configured: state.configured });
      }
      renderStorageSub();
      if (typeof llmStoreRef.privateMode === 'boolean') privateMode = llmStoreRef.privateMode;
      renderPrivacy();
    }

    btns.saveBtn.addEventListener('click', () => {
      const v = validate();
      if (!v) return;
      fields.secret.remask();
      const prev = state.store.cfg || {};
      if (isLlm) state.store.save({ ...prev, base: v.base, key: v.secret, model: v.model });
      else state.store.save({ ...prev, base: v.base, token: v.secret });
      const testedOk = state.lastTest?.ok;
      fillFromStore({ keepStatus: true });
      if (testedOk) state.lastTest = { ...state.lastTest };
      setStatus(ui.status, {
        kind: v.warning ? 'warn' : 'ok',
        title: isLlm ? `已保存：${v.model} @ ${hostOf(v.base)}` : `已保存主机：${hostOf(v.base)}`,
        detail: [v.warning, testedOk ? '刚才测试已通过，可以直接用了。' : '点「测试连接」确认真的能通。']
          .filter(Boolean).join(' '),
      });
      refresh();
      notifyConfig();
    }, { signal });

    btns.clearBtn.addEventListener('click', () => {
      btns.confirmTx.textContent = isLlm
        ? '清除模型配置后将回到未配置状态，本地记忆不受影响。'
        : '清除同步配置后 App 回到独立运行，本地数据不受影响。';
      btns.confirm.hidden = false;
      btns.confirmNo.focus();
    }, { signal });
    btns.confirmNo.addEventListener('click', () => {
      btns.confirm.hidden = true;
      btns.clearBtn.focus();
    }, { signal });
    btns.confirmYes.addEventListener('click', () => {
      state.store.clear();
      fillFromStore({ keepStatus: true });
      state.lastTest = null;
      setStatus(ui.status, {
        kind: 'info',
        title: isLlm ? '模型配置已清除' : '同步配置已清除',
        detail: isLlm ? '本地记忆都还在，重新填好就能继续真聊。' : 'App 独立运行不受影响。',
      });
      refresh();
      notifyConfig();
    }, { signal });

    btns.testBtn.addEventListener('click', async () => {
      const v = validate();
      if (!v) return;
      fields.secret.remask();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        state.lastTest = { ok: false, label: '离线' };
        setStatus(ui.status, {
          kind: 'error', title: '现在离线，没法测试',
          detail: '联网后再测；本地记忆记/查不受影响。',
        });
        refresh();
        return;
      }
      const wasDirty = state.dirty;
      state.testing = true;
      refresh();
      setStatus(ui.status, {
        kind: 'busy', title: '正在测试连接…',
        detail: `向 ${hostOf(v.base)} 发一个只读请求，最多等 ${Math.round(testTimeoutMs / 1000)} 秒。`
          + (isLlm ? 'Key 只放在请求头里，不进地址。' : ''),
      });
      const ctrl = new AbortController();
      state.inflight = ctrl;
      const timeoutId = later(() => ctrl.abort(new Error('timeout')), testTimeoutMs);
      const started = performance.now();
      const finish = (result) => {
        state.testing = false;
        state.inflight = null;
        state.lastTest = result.ok
          ? { ok: true, at: new Date().toTimeString().slice(0, 5) }
          : { ok: false, label: result.label || '失败' };
        setStatus(ui.status, {
          kind: result.statusKind,
          title: result.title,
          detail: [result.detail, wasDirty && result.ok ? '测的是当前填写，记得点保存。' : '']
            .filter(Boolean).join(' '),
        });
        refresh();
      };
      try {
        const url = v.base + (isLlm ? '/models' : '/api/tasks');
        const headers = { Accept: 'application/json' };
        if (v.secret) headers.Authorization = `Bearer ${v.secret}`;
        const res = await fetchImpl(url, {
          method: 'GET', headers, signal: ctrl.signal,
          cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        const ms = Math.max(1, Math.round(performance.now() - started));
        if (!res.ok) {
          const c = classifyHttp(res.status, kind);
          finish({ ok: false, statusKind: 'error', label: String(res.status), ...c });
          return;
        }
        let data = null;
        try { data = await res.json(); } catch { /* 下面按协议错误分类 */ }
        if (isLlm) {
          const list = Array.isArray(data?.data) ? data.data : null;
          if (!list) {
            finish({ ok: false, statusKind: 'error', label: '协议不对',
              title: '通了，但返回的不是模型列表',
              detail: '对方返回 200 却不是 OpenAI 兼容格式：检查地址是不是填成了网页或别的服务。' });
            return;
          }
          const ids = list.map((m) => m?.id).filter((x) => typeof x === 'string');
          if (ids.length && !ids.includes(v.model)) {
            finish({ ok: false, statusKind: 'warn', label: '模型不在列表',
              title: '连接通了，但列表里没有这个模型',
              detail: `对方共 ${ids.length} 个模型，没有「${v.model}」：核对模型名拼写，或换一个列表里的。` });
            return;
          }
          finish({ ok: true, statusKind: 'ok',
            title: `连接成功 · ${v.model} 可用`,
            detail: `耗时 ${ms} ms${ids.length ? ` · 对方共 ${ids.length} 个模型` : ''}。` });
        } else {
          const tasks = Array.isArray(data) ? data : (Array.isArray(data?.tasks) ? data.tasks : null);
          if (!tasks) {
            finish({ ok: false, statusKind: 'error', label: '协议不对',
              title: '通了，但返回的不是任务列表',
              detail: '主机返回 200 却不是预期的任务格式：确认地址指向 Workbench。' });
            return;
          }
          finish({ ok: true, statusKind: 'ok',
            title: '主机连接成功',
            detail: `耗时 ${ms} ms · 主机现有 ${tasks.length} 条任务，「日程」页能看到。` });
        }
      } catch (err) {
        if (ctrl.signal.aborted && ctrl.signal.reason?.message === 'timeout') {
          finish({ ok: false, statusKind: 'error', label: '超时',
            title: `${Math.round(testTimeoutMs / 1000)} 秒没响应（超时）`,
            detail: isLlm
              ? '检查地址、网络和代理；服务商在境外时直连常会这样。'
              : '检查主机开着没、地址端口对不对、是不是在同一网络 / Tailscale 通不通。' });
        } else if (ctrl.signal.aborted) {
          state.testing = false;
          state.inflight = null;
          refresh();
        } else {
          finish({ ok: false, statusKind: 'error', label: '连不上',
            title: '连不上对方',
            detail: isLlm
              ? '可能是地址不对、服务没开，或被跨域（CORS）拦截：先在浏览器里打开这个地址确认能通。'
              : '可能是主机没开、地址不对，或不在同一网络：确认主机 Workbench 在跑且地址可达。' });
        }
      } finally {
        clearTimeout(timeoutId);
        timers.delete(timeoutId);
      }
    }, { signal });

    for (const f of Object.values(fields)) {
      f.input.addEventListener('input', () => {
        if (state.lastTest && state.dirty) state.lastTest = null;
        refresh();
      }, { signal });
    }

    fillFromStore();
    return state;
  }

  const llmState = makeConfigState('llm');
  const syncState = makeConfigState('sync');
  syncStateRef = syncState;
  renderPrivacy();
  if (privateMode) {
    setStatus(privacyCard.status, {
      kind: 'warn', title: '私密模式开着',
      detail: hasLocalEndpoint()
        ? '记忆写入已暂停，模型走本地端点。'
        : '记忆写入已暂停；本地端点未设置，聊天仍发远程模型 API。',
    });
  } else {
    setStatus(privacyCard.status, {
      kind: 'info', title: '正常模式',
      detail: '聊天会发给上面配置的模型 API；想完全本地就开私密模式。',
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { llmKey.remask(); syncToken.remask(); }
  }, { signal });

  applyTheme(theme, false);
  renderMenu();

  return {
    update(nextProps) {
      const next = nextProps || {};
      p = { ...p, ...next };
      if (next.theme && next.theme !== theme) applyTheme(next.theme, false);
      if (typeof next.privateMode === 'boolean' && next.privateMode !== privateMode) {
        privateMode = next.privateMode;
        renderPrivacy();
      }
      // 外部换了 store 且用户没在编辑时才回填, 不冲掉正在填的内容。
      if (next.llm && next.llm !== llmState.store && !llmState.dirty) {
        llmState.store = next.llm; llmState.fillFromStore();
      }
      if (next.sync && next.sync !== syncState.store && !syncState.dirty) {
        syncState.store = next.sync; syncState.fillFromStore();
      }
      renderMenu();
    },
    destroy() {
      llmKey.remask();
      syncToken.remask();
      llmState.inflight?.abort();
      syncState.inflight?.abort();
      for (const id of timers) clearTimeout(id);
      timers.clear();
      ac.abort();
      root.replaceChildren();
      root.classList.remove('settings');
    },
  };
}
