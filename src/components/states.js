// C12 状态体系 — empty / skeleton / error / offline / toast / confirm dialog / errBar
//
// 契约（docs/frontend-components-contract.md §3 C12）：
//   toast(msg, {type, actionLabel, onAction, timeout})
//   confirmDialog({title, body, note, okLabel, cancelLabel, danger}) -> Promise<boolean>
//   note：可选小字行（灰色小号，如费用），不抢正文。
//   renderEmpty(el, props) / renderSkeleton(el, {rows, variant}) / renderError(el, {msg, onRetry})
// 另补：showErrBar / hideErrBar（全局错误条）、mountInlineConfirm（卡内确认条）。
// 离线提示由 app-shell modeBar 单份呈现，旧 offline banner 零调用已删（R2 M4 死代码）。
//
// 纪律：
// - 异步三态齐全、禁止静默失败：重试按钮自带 busy 态，onRetry 抛错时显式报「重试没成功」。
// - toast 队列不叠爆：同屏最多 3 条，超出排队；同文案去重（刷新计时）；
//   悬停/聚焦/带动作时暂停自动消失，避免读屏与手慢用户错过撤销入口。
// - toast/dialog/errBar 自挂载到 body（fixed 定位、宽度收在手机框内），
//   不遮挡 tabbar/composer：toast 抬升到安全区 + tabbar 之上（--states-toast-bottom 可调）。
// - 所有文案走 textContent/esc()；图标走 C14 icon()，零 emoji。
// - dialog 用原生 <dialog>.showModal()：焦点陷阱与 Esc 由平台保证，
//   关闭后焦点还给打开者；破坏性确认默认聚焦「取消」，防误触回车。

import { icon, esc, button } from './primitives.js';

// update 浅比较早退（R2 性能项）：数据字段全等则不重渲染，保焦点/滚动。
const shallowSame = (a, b) => {
  const ka = Object.keys(a); const kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => Object.is(a[k], b[k]));
};

const REDUCED = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- empty
// props: {icon, title, body, ctaLabel, onCta, secondaryLabel, onSecondary,
//         imgSrc, imgAlt, compact, tone:'accent'|'neutral'}
// 返回 {update(patch), destroy()}。空态不是死胡同：有 CTA 时给真实下一步。
export function renderEmpty(el, props = {}) {
  let p = { icon: 'inbox', tone: 'accent', ...props };
  function render() {
    el.innerHTML = `
      <div class="states-empty${p.compact ? ' states-empty--compact' : ''}">
        ${p.imgSrc
          ? `<img class="states-empty__img" src="${esc(p.imgSrc)}" alt="${esc(p.imgAlt || '')}" width="112" height="112">`
          : `<span class="states-empty__medal states-empty__medal--${esc(p.tone)}" aria-hidden="true">
               <span class="states-empty__ring"></span>${icon(p.icon, { size: p.compact ? 26 : 32, strokeWidth: 1.7 })}
             </span>`}
        ${p.title ? `<h3 class="states-empty__title">${esc(p.title)}</h3>` : ''}
        ${p.body ? `<p class="states-empty__body">${esc(p.body)}</p>` : ''}
        ${(p.ctaLabel || p.secondaryLabel) ? `<div class="states-empty__actions">
          ${p.ctaLabel ? button({ label: p.ctaLabel, variant: 'primary', dataAction: 'cta' }) : ''}
          ${p.secondaryLabel ? button({ label: p.secondaryLabel, variant: 'ghost', dataAction: 'secondary' }) : ''}
        </div>` : ''}
      </div>`;
    el.querySelector('[data-action="cta"]')?.addEventListener('click', () => p.onCta?.());
    el.querySelector('[data-action="secondary"]')?.addEventListener('click', () => p.onSecondary?.());
  }
  render();
  return {
    update(patch = {}) {
      const next = { ...p, ...patch };
      if (shallowSame(p, next)) return;
      p = next; render();
    },
    destroy() { el.innerHTML = ''; },
  };
}

// ---------------------------------------------------------------- skeleton
// variant: list（头像+两行）/ card（整卡）/ chat（左右气泡）/ text（纯文本行）
// 骨架是「正在加载」的诚实占位：aria-busy + 读屏播报，shimmer 只动 transform。
export function renderSkeleton(el, { rows = 3, variant = 'list', label = '正在加载' } = {}) {
  const n = Math.max(1, Math.min(12, rows | 0));
  const row = {
    list: `<div class="states-skel__row"><span class="states-skel__avatar"></span>
             <span class="states-skel__lines"><i style="width:62%"></i><i style="width:88%"></i></span></div>`,
    card: `<div class="states-skel__card"><i style="width:44%"></i><i style="width:92%"></i><i style="width:76%"></i></div>`,
    chat: `<div class="states-skel__bubble"><i style="width:78%"></i><i style="width:52%"></i></div>`,
    text: `<div class="states-skel__lines states-skel__lines--solo"><i style="width:94%"></i><i style="width:81%"></i><i style="width:64%"></i></div>`,
  }[variant] || '';
  el.innerHTML = `
    <div class="states-skel states-skel--${esc(variant)}" role="status" aria-busy="true" aria-label="${esc(label)}">
      ${Array.from({ length: n }, (_, i) =>
        variant === 'chat' && i % 2 === 1
          ? row.replace('states-skel__bubble', 'states-skel__bubble states-skel__bubble--me')
          : row).join('')}
    </div>`;
  return { destroy() { el.innerHTML = ''; } };
}

// ---------------------------------------------------------------- error 块
// props: {title, msg, onRetry, retryLabel, icon, compact}
// onRetry 可返回 Promise：期间按钮 busy 防重复点；抛错则保留错误块并明说重试失败。
export function renderError(el, props = {}) {
  let p = { title: '出了点问题', retryLabel: '重试', icon: 'alert-triangle', ...props };
  let busy = false;
  let retryFailed = false;

  function render() {
    el.innerHTML = `
      <div class="states-error${p.compact ? ' states-error--compact' : ''}" role="alert">
        <span class="states-error__medal" aria-hidden="true">${icon(p.icon, { size: p.compact ? 24 : 28, strokeWidth: 1.8 })}</span>
        <div class="states-error__text">
          <h3>${esc(p.title)}</h3>
          ${p.msg ? `<p>${esc(p.msg)}</p>` : ''}
          ${p.detail ? `<details class="states-error__detail"><summary>技术详情</summary><code>${esc(p.detail)}</code></details>` : ''}
          ${retryFailed ? `<p class="states-error__again">刚才重试也没成功，检查一下网络再试。</p>` : ''}
        </div>
        ${p.onRetry ? button({
          label: busy ? '重试中' : p.retryLabel, variant: 'danger-soft',
          icon: busy ? '' : 'refresh', busy, dataAction: 'retry',
        }) : ''}
      </div>`;
    el.querySelector('[data-action="retry"]')?.addEventListener('click', onRetryClick);
  }
  async function onRetryClick() {
    if (busy || !p.onRetry) return;
    busy = true; retryFailed = false; render();
    try {
      await p.onRetry();
      // 成功后由调用方换掉内容；若调用方没换，恢复按钮不假装成功。
      busy = false; render();
    } catch {
      busy = false; retryFailed = true; render();
    }
  }
  render();
  return {
    update(patch = {}) {
      const next = { ...p, ...patch };
      if (shallowSame(p, next) && !retryFailed) return;
      p = next; retryFailed = false; render();
    },
    destroy() { el.innerHTML = ''; },
  };
}

// ---------------------------------------------------------------- toast
// toast(msg, {type:'success'|'error'|'info', actionLabel, onAction, timeout})
// 返回 {dismiss()}。error 用 role=alert，其余 role=status；带动作默认停留更久。
const TOAST_MAX = 3;
// 队列上限（R2 M16 + R3）：可见 3 + 排队至多 3，超限按优先级丢弃——
// error 永不被 info/success 挤掉（先丢最旧的非 error，带动作的撤销条
// 次之保护），实在全是 error 才丢最旧 error；每次丢弃计数并 console.warn
// 上报（droppedToastCount 可查），不静默消失。
const TOAST_QUEUE_MAX = 3;
const toastQueue = [];
let toastDropped = 0;
const toastRank = (e) => (e.type === 'error' ? 2 : e.actionLabel ? 1 : 0);
const toastLive = new Map(); // key -> entry（去重）
let toastHost = null;

function ensureToastHost() {
  if (toastHost?.isConnected) return toastHost;
  toastHost = document.createElement('div');
  toastHost.className = 'states-toasts';
  toastHost.setAttribute('aria-live', 'off'); // 每条 toast 自带 role，避免双重播报
  document.body.append(toastHost);
  return toastHost;
}

export function toast(msg, { type = 'info', actionLabel = '', onAction = null, timeout = null } = {}) {
  const text = String(msg ?? '').trim();
  if (!text) return { dismiss() {} };
  const key = `${type}:${text}:${actionLabel}`;
  const existing = toastLive.get(key);
  if (existing) { existing.restart(); return existing.handle; }

  const entry = {
    key, text, type, actionLabel, onAction,
    timeout: timeout ?? (actionLabel ? 6500 : type === 'error' ? 5200 : 3600),
    el: null, timer: null, paused: false, handle: null,
    restart() { this.arm(); },
    arm() {
      clearTimeout(this.timer);
      if (this.timeout > 0 && !this.paused) {
        this.timer = setTimeout(() => dismissToast(this), this.timeout);
      }
    },
  };
  entry.handle = { dismiss: () => dismissToast(entry) };
  toastLive.set(key, entry);
  toastQueue.push(entry);
  while (toastQueue.length > TOAST_QUEUE_MAX) {
    // 丢优先级最低里最旧的一条；新条本身最低时丢它自己也不挤 error。
    let victim = 0;
    for (let i = 1; i < toastQueue.length; i++) {
      if (toastRank(toastQueue[i]) < toastRank(toastQueue[victim])) victim = i;
    }
    const [dropped] = toastQueue.splice(victim, 1);
    clearTimeout(dropped.timer);
    toastLive.delete(dropped.key);
    toastDropped += 1;
    console.warn(`[toast] 队列满丢弃一条（累计 ${toastDropped}）：${dropped.type}「${dropped.text}」`);
  }
  pumpToasts();
  return entry.handle;
}

/** 页面切换清 toast（波3）：旧页提示不串到新页，排队一并清。 */
export function clearToasts() {
  // 立即摘除不走退场动画：换页瞬间旧提示就不该还在新页上
  for (const e of [...toastLive.values()]) {
    clearTimeout(e.timer);
    e.el?.remove();
    e.el = null;
  }
  toastLive.clear();
  toastQueue.length = 0;
}

/** 当前排队（未上屏）toast 数，诊断/测试用。 */
export function pendingToastCount() { return toastQueue.length; }

/** 累计被队列上限丢弃的 toast 数（诊断/测试用，不静默）。 */
export function droppedToastCount() { return toastDropped; }

function pumpToasts() {
  const host = ensureToastHost();
  const visible = [...host.children].length;
  for (let i = visible; i < TOAST_MAX && toastQueue.length; i++) {
    // 上屏也按优先级：error 先于排队的 info，同级保持先来后到。
    let pick = 0;
    for (let j = 1; j < toastQueue.length; j++) {
      if (toastRank(toastQueue[j]) > toastRank(toastQueue[pick])) pick = j;
    }
    showToast(toastQueue.splice(pick, 1)[0], host);
  }
}

const TOAST_ICON = { success: 'check-circle', error: 'x-circle', info: 'info' };

function showToast(entry, host) {
  const el = document.createElement('div');
  el.className = `states-toast states-toast--${entry.type}`;
  el.setAttribute('role', entry.type === 'error' ? 'alert' : 'status');
  el.innerHTML = `
    <span class="states-toast__ic" aria-hidden="true">${icon(TOAST_ICON[entry.type] || 'info', { size: 19 })}</span>
    <p class="states-toast__msg"></p>
    ${entry.actionLabel ? `<button type="button" class="states-toast__action">${esc(entry.actionLabel)}</button>` : ''}
    <button type="button" class="states-toast__close" aria-label="关闭提示">${icon('x', { size: 16 })}</button>`;
  el.querySelector('.states-toast__msg').textContent = entry.text;
  entry.el = el;
  host.append(el);
  requestAnimationFrame(() => el.classList.add('is-in'));

  const pause = () => { entry.paused = true; clearTimeout(entry.timer); };
  const resume = () => { entry.paused = false; entry.arm(); };
  el.addEventListener('pointerenter', pause);
  el.addEventListener('pointerleave', resume);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', resume);
  el.querySelector('.states-toast__close').addEventListener('click', () => dismissToast(entry));
  el.querySelector('.states-toast__action')?.addEventListener('click', async () => {
    dismissToast(entry);
    try { await entry.onAction?.(); }
    catch { toast('刚才的操作没成功，再试一次', { type: 'error' }); }
  });
  entry.arm();
}

function dismissToast(entry) {
  clearTimeout(entry.timer);
  toastLive.delete(entry.key);
  const qi = toastQueue.indexOf(entry);
  if (qi >= 0) toastQueue.splice(qi, 1);
  const el = entry.el;
  if (!el) return;
  entry.el = null;
  if (REDUCED()) { el.remove(); pumpToasts(); return; }
  el.classList.remove('is-in');
  el.classList.add('is-out');
  setTimeout(() => { el.remove(); pumpToasts(); }, 190);
}

// ---------------------------------------------------------------- confirm dialog
// confirmDialog({title, body, note, okLabel, cancelLabel, danger, icon}) -> Promise<boolean>
// note 可选：正文下方一行灰色小字（如「生图约 ¥0.143/张」），费用透明但不出戏。
// Esc / 点遮罩 / 取消 -> false；确认 -> true。并发调用排队串行，避免叠两个模态。
let dialogChain = Promise.resolve();
export function confirmDialog(props = {}) {
  const run = () => openConfirm(props);
  const result = dialogChain.then(run, run);
  dialogChain = result.then(() => {}, () => {});
  return result;
}

function openConfirm({
  title = '确认', body = '', note = '', okLabel = '确认', cancelLabel = '取消',
  danger = false, icon: iconName = '',
} = {}) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const dlg = document.createElement('dialog');
    dlg.className = 'states-dialog';
    const titleId = `states-dlg-${Math.random().toString(36).slice(2, 8)}`;
    dlg.setAttribute('aria-labelledby', titleId);
    if (body) dlg.setAttribute('aria-describedby', `${titleId}-body`);
    dlg.innerHTML = `
      <div class="states-dialog__card">
        ${iconName || danger ? `<span class="states-dialog__medal${danger ? ' is-danger' : ''}" aria-hidden="true">${icon(iconName || 'alert-triangle', { size: 26, strokeWidth: 1.8 })}</span>` : ''}
        <h3 class="states-dialog__title" id="${titleId}"></h3>
        ${body ? `<p class="states-dialog__body" id="${titleId}-body"></p>` : ''}
        ${note ? `<p class="states-dialog__note" style="margin:0;color:var(--muted);font-size:0.75rem;line-height:1.5;opacity:0.75"></p>` : ''}
        <div class="states-dialog__actions">
          ${button({ label: cancelLabel, variant: 'ghost', dataAction: 'cancel' })}
          ${button({ label: okLabel, variant: danger ? 'danger' : 'primary', dataAction: 'ok' })}
        </div>
      </div>`;
    dlg.querySelector('.states-dialog__title').textContent = title;
    if (body) dlg.querySelector('.states-dialog__body').textContent = body;
    if (note) dlg.querySelector('.states-dialog__note').textContent = note;
    document.body.append(dlg);

    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      if (dlg.open) dlg.close();
      dlg.remove();
      if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
      resolve(value);
    };
    dlg.querySelector('[data-action="ok"]').addEventListener('click', () => settle(true));
    dlg.querySelector('[data-action="cancel"]').addEventListener('click', () => settle(false));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); settle(false); }); // Esc
    dlg.addEventListener('click', (e) => {
      // 点遮罩关闭：点击落在 dialog 本身且在卡片矩形外
      const r = dlg.querySelector('.states-dialog__card').getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
        settle(false);
      }
    });

    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    // 破坏性操作默认聚焦取消，防回车误确认；普通确认聚焦确认钮。
    dlg.querySelector(danger ? '[data-action="cancel"]' : '[data-action="ok"]').focus();
  });
}


// ---------------------------------------------------------------- 卡内确认条
// mountInlineConfirm(el, {text, okLabel, cancelLabel, danger, groupLabel,
//   onOk, onCancel}) -> {show(text?), hide(), destroy(), okBtn, cancelBtn, el}
// settings 清除配置 / memory-item 忘掉拒绝共用一份（R2 M4 confirm 收敛）；
// 模态确认仍走 confirmDialog，两者同属 C12 确认体系，不再各组件私造。
export function mountInlineConfirm(el, props = {}) {
  let p = { okLabel: '确认', cancelLabel: '取消', danger: true, ...props };
  el.className = `states-inline-confirm${p.className ? ` ${p.className}` : ''}`;
  el.setAttribute('role', 'group');
  if (p.groupLabel) el.setAttribute('aria-label', p.groupLabel);
  el.hidden = true;
  const tx = document.createElement('p');
  tx.className = 'states-inline-confirm__tx';
  const row = document.createElement('div');
  row.className = 'states-inline-confirm__row';
  row.innerHTML = [
    button({ label: p.cancelLabel, variant: 'ghost', dataAction: 'cancel' }),
    button({ label: p.okLabel, variant: p.danger ? 'danger' : 'primary', dataAction: 'ok' }),
  ].join('');
  el.replaceChildren(tx, row);
  const okBtn = row.querySelector('[data-action="ok"]');
  const cancelBtn = row.querySelector('[data-action="cancel"]');
  const onOk = () => p.onOk?.();
  const onCancel = () => p.onCancel?.();
  okBtn.addEventListener('click', onOk);
  cancelBtn.addEventListener('click', onCancel);
  return {
    el, okBtn, cancelBtn, tx,
    show(text, patch = {}) {
      p = { ...p, ...patch };
      if (text != null) tx.textContent = text;
      else if (p.text != null) tx.textContent = p.text;
      el.hidden = false;
      // 破坏性确认默认聚焦取消，防回车误确认（与 confirmDialog 同纪律）
      (p.danger ? cancelBtn : okBtn).focus();
    },
    hide() { el.hidden = true; },
    get hidden() { return el.hidden; },
    destroy() {
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      el.replaceChildren();
    },
  };
}

// ---------------------------------------------------------------- errBar
// 全局错误条（错误边界用）：showErrBar(msg, {onRetry, retryLabel, timeout}) / hideErrBar()
// role=alert；同屏只一条，新消息替换旧的；可手动关闭。
let errBarEl = null;
let errBarTimer = null;
export function showErrBar(msg, { onRetry = null, retryLabel = '重试', timeout = 0 } = {}) {
  hideErrBar();
  errBarEl = document.createElement('div');
  errBarEl.className = 'states-errbar';
  errBarEl.setAttribute('role', 'alert');
  errBarEl.innerHTML = `
    <span class="states-errbar__ic" aria-hidden="true">${icon('alert-triangle', { size: 18 })}</span>
    <p class="states-errbar__msg"></p>
    ${onRetry ? `<button type="button" class="states-errbar__retry">${esc(retryLabel)}</button>` : ''}
    <button type="button" class="states-errbar__close" aria-label="关闭错误提示">${icon('x', { size: 16 })}</button>`;
  errBarEl.querySelector('.states-errbar__msg').textContent = String(msg ?? '');
  errBarEl.querySelector('.states-errbar__close').addEventListener('click', hideErrBar);
  errBarEl.querySelector('.states-errbar__retry')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '重试中';
    try { await onRetry(); hideErrBar(); }
    catch { btn.disabled = false; btn.textContent = retryLabel; }
  });
  document.body.append(errBarEl);
  requestAnimationFrame(() => errBarEl?.classList.add('is-in'));
  if (timeout > 0) errBarTimer = setTimeout(hideErrBar, timeout);
  return { dismiss: hideErrBar };
}
export function hideErrBar() {
  clearTimeout(errBarTimer);
  errBarEl?.remove();
  errBarEl = null;
}

// ---------------------------------------------------------------- 多好友空态预设（线 D）
// 表面不放亲密度/当前：空态只说人话 + 真下一步。
export const EMPTY_PRESETS = {
  messages: { icon: 'chat', title: '还没有消息', body: '去好友里找一位，聊一句就有了' },
  moments: { icon: 'image', title: '她还没发过动态', body: '聊多了，她会把日常发在这里' },
  memory: { icon: 'brain', title: '她还什么都没记住', body: '聊起来，她会慢慢记住你的事' },
  friends: { icon: 'user', title: '还没有好友', body: '加一位新好友，她会先跟你打招呼', ctaLabel: '加好友' },
};

/** 她在等你（全幅引导）：真图 + 一句话 + 双按钮，回调由装配层接。 */
export function renderWelcome(el, { imgSrc = '', name = '小桃', onStart, onBrowse } = {}) {
  el.innerHTML = `
    <section class="states-welcome" aria-label="${esc(name)}在等你">
      ${imgSrc ? `<img class="states-welcome__img" src="${esc(imgSrc)}" alt="">` : ''}
      <div class="states-welcome__tx">
        <h2 class="states-welcome__title">${esc(name)}在等你</h2>
        <p class="states-welcome__body">不用想好说什么，随便一句就行。</p>
        <div class="states-welcome__actions">
          <button type="button" class="states-welcome__start" data-action="start">开始聊天</button>
          <button type="button" class="states-welcome__browse" data-action="browse">先逛逛好友</button>
        </div>
      </div>
    </section>`;
  el.querySelector('[data-action="start"]')?.addEventListener('click', () => onStart?.());
  el.querySelector('[data-action="browse"]')?.addEventListener('click', () => onBrowse?.());
  return { destroy() { el.innerHTML = ''; } };
}
