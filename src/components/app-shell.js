// C02 AppShell / 导航 / 路由 / store / 错误边界（契约 §3 C02）。
// 职责：顶栏、底部 tabbar（中央记忆钮+角标）、五屏 hash 路由、modeBar 真状态条、
// 错误边界（window.onerror/unhandledrejection -> errBar 可恢复）、键盘顶起
// （visualViewport -> --app-h）、安全区（CSS token）、组件未到齐时的优雅占位、
// C06 未到齐时的兜底输入栏、C12 未到齐时的 toast/confirm 兜底。
// 边界：不 import 其它组件、不碰后端；数据只来自 props.store（C02 定义字段，§2.4），
// 动作经回调上抛给 app.js 装配层。所有动态文本走 textContent。
// 旧 bug 守约：hash 路由在此统一实现（旧版误粘进保存处理器三份，已清除）。

export const ROUTES = [
  { key: 'home', label: '首页', icon: 'i-home' },
  { key: 'chat', label: '对话', icon: 'i-chat' },
  { key: 'memory', label: '记忆', icon: 'i-heart', bow: true },
  { key: 'tasks', label: '日程', icon: 'i-cal' },
  { key: 'me', label: '我的', icon: 'i-user' },
  // 二级屏（集成扩屏）：不进 tabbar，入口在「我的」菜单 + hash 深链
  { key: 'secretary', label: '贴身秘书', icon: 'i-bell', secondary: true },
  { key: 'connect', label: '连接主机', icon: 'i-spark', secondary: true },
];
const ROUTE_KEYS = ROUTES.map(r => r.key);
const TAB_ROUTES = ROUTES.filter(r => !r.secondary);

// 主题文案/图片差异由 props 形态传入（CSS 禁止主题分支，契约 §2.5）。
export function themeMeta(theme) {
  return theme === 'nova'
    ? {
        name: 'Nova', sub: '超级智能体 · 在线', avatarSrc: 'assets/nova-avatar.jpg',
        themeColor: '#070d22', composerPh: '输入你的想法，与 Nova 对话…',
        toggleIcon: 'i-sun', toggleLabel: '切换到小桃粉白主题',
      }
    : {
        name: '小桃', sub: '在线 · 随时陪你', avatarSrc: 'assets/xiaotao-avatar.jpg',
        themeColor: '#fff5f7', composerPh: '和 小桃 说点什么…',
        toggleIcon: 'i-moon', toggleLabel: '切换到深空 Nova 主题',
      };
}

// ---- store：单一真相源（字段见契约 §2.4），set 浅合并 + 变更才通知 ----
export function createStore(initial) {
  let state = { ...initial };
  const subs = new Set();
  return {
    get: () => state,
    set(patch) {
      const changed = Object.keys(patch).filter(k => !Object.is(state[k], patch[k]));
      if (!changed.length) return state;
      state = { ...state, ...patch };
      for (const fn of [...subs]) {
        try { fn(state, changed); } catch (e) { console.error('[store] subscriber failed', e); }
      }
      return state;
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

function icon(name, cls) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (cls) svg.setAttribute('class', cls);
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
const capBadge = n => (n > 99 ? '99+' : String(n));

const PLACEHOLDER = {
  home: { icon: 'i-home', title: '首页正在装配中', body: '首页组件还没到齐，先不拿假卡片糊弄你。下方输入栏可以直接跟我说话，记忆和待办都照常可用。' },
  chat: { icon: 'i-chat', title: '对话正在装配中', body: '对话组件还没到齐。下方输入栏说「记住我喜欢…」仍会真存进本地记忆；真聊等组件装配完成。' },
  memory: { icon: 'i-brain', title: '记忆面板正在装配中', body: '记忆面板组件还没到齐，你的记忆都安全存在这台手机里，没有丢。' },
  tasks: { icon: 'i-cal', title: '日程正在装配中', body: '日程组件还没到齐，本地待办都还在手机里，没有丢。' },
  me: { icon: 'i-user', title: '设置正在装配中', body: '设置组件还没到齐。主题可以先用右上角按钮切换，模型配置等组件装配完成。' },
  secretary: { icon: 'i-bell', title: '秘书正在装配中', body: '贴身秘书组件还没到齐，提醒与捕获都还在手机里。' },
  connect: { icon: 'i-spark', title: '连接中心正在装配中', body: '连接组件还没到齐，不连主机时独立助理层完整可用。' },
};

export function mountAppShell(root, props) {
  const store = props.store;
  const onThemeToggle = props.onThemeToggle || (() => {});
  const onMenuAction = props.onMenuAction || (() => {});
  const onSend = props.onSend || (() => {});
  const $ = sel => root.querySelector(sel);
  const screens = {};
  for (const r of ROUTES) screens[r.key] = $(`#screen-${r.key}`);
  const scrollSaved = {};
  const screenState = {}; // route -> {status:'loading'|'missing'|'error'|'ready', error, onRetry}
  let composerReady = false; // C06 装配成功后 app.js 置 true，兜底输入栏让位
  let menuOpen = false;
  let destroyed = false;

  // ---------- 顶栏 ----------
  const topbar = el('div', 'app-shell__topbar');
  const avatar = el('img', 'app-shell__avatar');
  avatar.alt = ''; avatar.width = 46; avatar.height = 46;
  const who = el('div', 'app-shell__who');
  const nameRow = el('div', 'app-shell__name');
  const nameTx = el('span');
  const vbadge = el('span', 'app-shell__vbadge');
  vbadge.setAttribute('role', 'img'); vbadge.setAttribute('aria-label', '本地独立运行');
  vbadge.append(icon('i-check'));
  nameRow.append(nameTx, vbadge);
  const subRow = el('div', 'app-shell__sub');
  const dot = el('i', 'app-shell__dot'); dot.setAttribute('aria-hidden', 'true');
  const subTx = el('span');
  subRow.append(dot, subTx);
  who.append(nameRow, subRow);
  const themeBtn = el('button', 'app-shell__iconbtn'); themeBtn.type = 'button';
  const moreBtn = el('button', 'app-shell__iconbtn'); moreBtn.type = 'button';
  moreBtn.setAttribute('aria-label', '更多操作');
  moreBtn.setAttribute('aria-haspopup', 'menu');
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.append(icon('i-more'));
  const menu = el('div', 'app-shell__menu'); menu.setAttribute('role', 'menu'); menu.hidden = true;
  const menuItems = [
    ['clear-chat', 'i-trash', '清空对话记录'],
    ['settings', 'i-gear', '模型与同步设置'],
    ['about', 'i-info', '关于本地记忆'],
  ].map(([action, ic, label]) => {
    const b = el('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.append(icon(ic), el('span', '', label));
    b.addEventListener('click', () => { setMenu(false); onMenuAction(action); });
    menu.append(b);
    return b;
  });
  topbar.append(avatar, who, themeBtn, moreBtn, menu);
  $('#topbarMount').replaceChildren(topbar);
  themeBtn.addEventListener('click', () => onThemeToggle());
  moreBtn.addEventListener('click', e => setMenu(!menuOpen, e.detail === 0)); // 键盘触发才移焦，触摸不亮焦点环
  function setMenu(open, focusFirst = false) {
    menuOpen = open; menu.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) menuItems[0].focus();
  }
  const onDocPointer = e => { if (menuOpen && !topbar.contains(e.target)) setMenu(false); };
  const onDocKey = e => {
    if (e.key === 'Escape' && menuOpen) { setMenu(false); moreBtn.focus(); }
  };
  document.addEventListener('pointerdown', onDocPointer);
  document.addEventListener('keydown', onDocKey);

  // ---------- 状态条 / 错误条 ----------
  const modebar = el('div', 'app-shell__modebar');
  modebar.setAttribute('role', 'status'); modebar.setAttribute('aria-live', 'polite');
  $('#modeBarMount').replaceChildren(modebar);
  let modeSig = '';
  function renderModebar(s) {
    const segs = [];
    if (s.llmConfigured) segs.push({ ic: 'i-spark', tx: `已接模型 ${s.modelName || ''}`.trim(), cls: 'is-ok' });
    else segs.push({ ic: 'i-spark', tx: '未填模型 API · 点这里去配置', action: 'me' });
    if (!s.online) segs.push({ ic: 'i-wifi-off', tx: '离线 · 本地记忆可用', cls: 'is-warn' });
    if (s.embed?.ready) segs.push({ ic: 'i-brain', tx: '本地语义记忆就绪', cls: 'is-ok' });
    else if (s.embed?.error) segs.push({ ic: 'i-brain', tx: '语义模型未加载 · 关键词兜底', cls: 'is-warn' });
    else segs.push({ ic: 'i-brain', tx: '语义模型加载中…' });
    if (s.syncConfigured) segs.push({ ic: 'i-db', tx: '主机同步已配置（可选增强）' });
    const sig = JSON.stringify(segs);
    if (sig === modeSig) return; // 签名不变不重建，保住焦点与滚动位置
    modeSig = sig;
    modebar.replaceChildren(...segs.map(seg => {
      const node = el(seg.action ? 'button' : 'span', `app-shell__mode-seg ${seg.cls || ''}`.trim());
      if (seg.action) { node.type = 'button'; node.addEventListener('click', () => navigate(seg.action)); }
      node.append(icon(seg.ic), el('span', '', seg.tx));
      return node;
    }));
  }

  const errbar = el('div', 'app-shell__errbar');
  errbar.setAttribute('role', 'alert'); errbar.hidden = true;
  const errTx = el('p');
  const errRetry = el('button', '', '重试'); errRetry.type = 'button';
  const errClose = el('button', '', '关闭'); errClose.type = 'button';
  errbar.append(icon('i-alert'), errTx, errRetry, errClose);
  $('#errBarMount').replaceChildren(errbar);
  let errRetryFn = null, lastErr = '', lastErrAt = 0;
  function showError(message, opts = {}) {
    const msg = String(message || '出了点问题，本地数据都还在。').slice(0, 220);
    const now = Date.now();
    if (msg === lastErr && now - lastErrAt < 3000 && !errbar.hidden) return; // 同错去重，不刷屏
    lastErr = msg; lastErrAt = now;
    errTx.textContent = msg;
    errRetryFn = typeof opts.onRetry === 'function' ? opts.onRetry : null;
    errRetry.textContent = errRetryFn ? '重试' : '重新加载';
    errbar.hidden = false;
  }
  function clearError() { errbar.hidden = true; lastErr = ''; }
  errClose.addEventListener('click', clearError);
  errRetry.addEventListener('click', () => {
    const fn = errRetryFn; clearError();
    if (fn) fn(); else location.reload();
  });

  // 错误边界：脚本异常/未处理 Promise 一律显式上屏可恢复，禁止静默白屏。
  const onWindowError = e => {
    if (e.target && e.target !== window) return; // 图片等资源失败不打扰（头像有底色兜底）
    const msg = e.message || '';
    if (/ResizeObserver loop/.test(msg)) return; // 已知无害噪音
    console.warn('[app-shell] window error (errBar shown)', e.error || msg);
    showError(`页面出了点问题：${msg || '未知错误'}。本地记忆和待办都还在，可以重试或继续用其它页面。`);
  };
  const onRejection = e => {
    const reason = e.reason;
    const msg = reason?.message || String(reason || '');
    console.warn('[app-shell] unhandled rejection (errBar shown)', reason);
    showError(`操作没完成：${msg || '未知错误'}。本地数据都还在，可以重试。`);
  };
  window.addEventListener('error', onWindowError, true);
  window.addEventListener('unhandledrejection', onRejection);

  // ---------- 底部导航 ----------
  const tabbar = el('div', 'app-shell__tabbar');
  tabbar.setAttribute('role', 'tablist');
  const tabBtns = {};
  for (const r of TAB_ROUTES) {
    const b = el('button', `app-shell__tab${r.bow ? ' app-shell__tab--bow' : ''}`);
    b.type = 'button'; b.setAttribute('role', 'tab');
    b.id = `tab-${r.key}`; b.setAttribute('aria-controls', `screen-${r.key}`);
    if (r.bow) {
      const bow = el('span', 'app-shell__bow'); bow.append(icon(r.icon));
      b.append(bow, el('small', '', r.label));
    } else {
      b.append(icon(r.icon), el('small', '', r.label));
    }
    const badge = el('i', 'app-shell__badge'); badge.hidden = true; badge.setAttribute('aria-hidden', 'true');
    b.append(badge);
    b.addEventListener('click', () => navigate(r.key));
    tabBtns[r.key] = { btn: b, badge };
    tabbar.append(b);
  }
  $('#tabbarMount').replaceChildren(tabbar);
  // tablist 键盘模式：左右/Home/End 移动并激活
  tabbar.addEventListener('keydown', e => {
    const idx = Math.max(0, TAB_ROUTES.findIndex(r => r.key === store.get().route));
    let next = null;
    if (e.key === 'ArrowRight') next = TAB_ROUTES[(idx + 1) % TAB_ROUTES.length].key;
    else if (e.key === 'ArrowLeft') next = TAB_ROUTES[(idx + TAB_ROUTES.length - 1) % TAB_ROUTES.length].key;
    else if (e.key === 'Home') next = 'home';
    else if (e.key === 'End') next = 'me';
    if (next) { e.preventDefault(); navigate(next); tabBtns[next].btn.focus(); }
  });

  // ---------- 兜底输入栏（C06 未到齐时；真发送走 onSend，含 composition 守卫） ----------
  const composerMount = $('#composerMount');
  const composerForm = el('form', 'app-shell__composer');
  const composerBox = el('div', 'app-shell__composer-box');
  const composerLabel = el('label', 'app-shell__sr', '输入消息');
  composerLabel.htmlFor = 'shellComposerInput';
  const textarea = el('textarea');
  textarea.id = 'shellComposerInput'; textarea.rows = 1; textarea.maxLength = 2000;
  textarea.autocomplete = 'off'; textarea.enterKeyHint = 'send';
  const sendBtn = el('button', 'app-shell__send'); sendBtn.type = 'submit';
  sendBtn.setAttribute('aria-label', '发送'); sendBtn.append(icon('i-send'));
  composerBox.append(textarea);
  composerForm.append(composerLabel, composerBox, sendBtn);
  let composing = false;
  const autogrow = () => {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 132)}px`;
    sendBtn.disabled = !textarea.value.trim() || store.get().chatBusy;
  };
  textarea.addEventListener('input', autogrow);
  textarea.addEventListener('compositionstart', () => { composing = true; });
  textarea.addEventListener('compositionend', () => { composing = false; });
  textarea.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !composing && !e.isComposing) {
      e.preventDefault(); composerForm.requestSubmit();
    }
  });
  composerForm.addEventListener('submit', e => {
    e.preventDefault();
    const text = textarea.value.trim();
    if (!text || store.get().chatBusy) return;
    textarea.value = ''; autogrow();
    onSend(text);
  });

  // ---------- toast / confirm 兜底（C12 落地后 app.js 优先用 C12） ----------
  const toastMount = $('#toastMount');
  function toast(message, opts = {}) {
    while (toastMount.children.length >= 3) toastMount.firstChild.remove(); // 队列不叠爆
    const node = el('div', 'app-shell__toast');
    node.append(el('span', '', String(message)));
    let timer = null;
    const dismiss = () => {
      clearTimeout(timer);
      node.classList.add('is-out');
      setTimeout(() => node.remove(), 190);
    };
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      const b = el('button', '', opts.actionLabel); b.type = 'button';
      b.addEventListener('click', () => { dismiss(); opts.onAction(); });
      node.append(b);
    }
    toastMount.append(node);
    timer = setTimeout(dismiss, opts.timeout ?? (opts.actionLabel ? 6000 : 3200));
    return dismiss;
  }
  function confirmDialog({ title, body, okLabel = '确认', danger = false } = {}) {
    return new Promise(resolve => {
      const dlg = el('dialog', 'app-shell__dialog');
      dlg.setAttribute('aria-labelledby', 'shellDlgTitle');
      const h = el('h3', '', title || '确认'); h.id = 'shellDlgTitle';
      const p = el('p', '', body || '');
      const row = el('div', 'app-shell__dialog-actions');
      const cancel = el('button', 'app-shell__btn is-ghost', '取消'); cancel.type = 'button';
      const ok = el('button', `app-shell__btn${danger ? ' is-danger' : ''}`, okLabel); ok.type = 'button';
      row.append(cancel, ok);
      dlg.append(h, p, row);
      root.append(dlg);
      let done = false;
      const finish = v => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
      cancel.addEventListener('click', () => finish(false));
      ok.addEventListener('click', () => finish(true));
      dlg.addEventListener('cancel', e => { e.preventDefault(); finish(false); }); // Esc
      dlg.addEventListener('click', e => { if (e.target === dlg) finish(false); }); // 点遮罩
      dlg.showModal();
      cancel.focus();
    });
  }

  // ---------- 占位渲染（组件 loading/missing/error） ----------
  function placeholderStats(route, s) {
    const c = s.counts || {};
    const stat = (label, n) => {
      const node = el('span', 'app-shell__stat');
      node.append(document.createTextNode(`${label} `), el('b', '', String(n ?? 0)));
      return node;
    };
    if (route === 'memory') return [stat('已记住', c.memoryActive), stat('待确认', c.memoryCandidate)];
    if (route === 'tasks' || route === 'secretary') return [stat('待办', c.tasksOpen), stat('已逾期', c.tasksOverdue), stat('需要你', c.needYou)];
    if (route === 'connect') return [stat('主机', s.syncConfigured ? '已配置' : '未配置')];
    if (route === 'me') return [
      el('span', 'app-shell__stat', s.llmConfigured ? `模型 ${s.modelName || '已配置'}` : '模型未配置'),
      el('span', 'app-shell__stat', s.syncConfigured ? '主机同步已配置' : '主机同步未配置'),
    ];
    return [stat('记忆', c.memoryActive), stat('待确认', c.memoryCandidate), stat('待办', c.tasksOpen), stat('需要你', c.needYou)];
  }
  function renderPlaceholder(route) {
    const st = screenState[route];
    const screen = screens[route];
    if (!st || st.status === 'ready') return;
    const s = store.get();
    screen.replaceChildren();
    if (st.status === 'loading') {
      const wrap = el('div', 'app-shell__skeleton');
      wrap.setAttribute('role', 'status');
      wrap.append(el('span', 'app-shell__sr', '正在装配这一页…'), el('i'), el('i'), el('i'));
      screen.append(wrap);
      return;
    }
    const meta = PLACEHOLDER[route];
    const card = el('section', 'app-shell__placeholder');
    const ic = el('div', 'app-shell__placeholder-ic');
    ic.append(icon(st.status === 'error' ? 'i-alert' : meta.icon));
    card.append(ic);
    card.append(el('h2', '', st.status === 'error' ? '这一页没装配成功' : meta.title));
    card.append(el('p', '', st.status === 'error'
      ? `${st.error || '组件加载失败'}。本地记忆和待办都还在手机里，没有丢，可以重试装配，或先用其它页面。`
      : meta.body));
    const stats = el('div', 'app-shell__placeholder-stats');
    stats.append(...placeholderStats(route, s));
    card.append(stats);
    const actions = el('div', 'app-shell__placeholder-actions');
    if (st.status === 'error' && typeof st.onRetry === 'function') {
      const retry = el('button', 'app-shell__btn', '重试装配'); retry.type = 'button';
      retry.addEventListener('click', () => st.onRetry());
      actions.append(retry);
    }
    const goto = route === 'chat' ? ['memory', '去看记忆'] : ['chat', '去对话'];
    const goBtn = el('button', 'app-shell__btn is-ghost', goto[1]); goBtn.type = 'button';
    goBtn.addEventListener('click', () => navigate(goto[0]));
    actions.append(goBtn);
    if (route !== 'home') {
      const homeBtn = el('button', 'app-shell__btn is-ghost', '回首页'); homeBtn.type = 'button';
      homeBtn.addEventListener('click', () => navigate('home'));
      actions.append(homeBtn);
    }
    card.append(actions);
    screen.append(card);
  }
  function setScreenState(route, status, opts = {}) {
    screenState[route] = { status, error: opts.error, onRetry: opts.onRetry };
    if (status !== 'ready') renderPlaceholder(route);
  }

  // ---------- 路由：hash 同步 + 返回行为 + 滚动恢复 ----------
  function routeFromHash() {
    const h = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
    return ROUTE_KEYS.includes(h) ? h : null;
  }
  function navigate(route, opts = {}) {
    if (!ROUTE_KEYS.includes(route)) route = 'home';
    const cur = store.get().route;
    if (route === cur && !opts.force) {
      screens[route].scrollTo({ top: 0, behavior: 'smooth' }); // 重复点当前 tab 回顶
      return;
    }
    scrollSaved[cur] = screens[cur].scrollTop;
    if (!opts.fromHash) {
      // pushState 写 hash 不触发 hashchange，返回键可逐屏退回
      history.pushState(null, '', `#/${route}`);
    }
    store.set({ route });
    if (typeof props.onRouteChange === 'function') props.onRouteChange(route);
  }
  const onHashChange = () => navigate(routeFromHash() || 'home', { fromHash: true });
  window.addEventListener('hashchange', onHashChange);

  // ---------- 键盘顶起：visualViewport -> --app-h + 收起 tabbar ----------
  const vv = window.visualViewport;
  function applyViewport() {
    const h = vv ? vv.height : window.innerHeight;
    root.style.setProperty('--app-h', `${Math.round(h)}px`);
    const kb = window.innerHeight - h > 120;
    root.classList.toggle('is-kb-open', kb);
  }
  if (vv) {
    vv.addEventListener('resize', applyViewport);
    vv.addEventListener('scroll', applyViewport);
  }
  window.addEventListener('resize', applyViewport);
  applyViewport();

  // ---------- 在线态 ----------
  const onOnline = () => store.set({ online: true });
  const onOffline = () => store.set({ online: false });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  // ---------- store -> DOM 增量渲染（不整页重挂载） ----------
  function render(s, changed) {
    const meta = themeMeta(s.theme);
    if (!changed || changed.includes('theme') || changed.includes('online')) {
      if (avatar.getAttribute('src') !== meta.avatarSrc) avatar.src = meta.avatarSrc;
      avatar.alt = `${meta.name}头像`;
      nameTx.textContent = meta.name;
      subTx.textContent = s.online ? meta.sub : '离线 · 本地记忆可用';
      dot.classList.toggle('is-off', !s.online);
      themeBtn.replaceChildren(icon(meta.toggleIcon));
      themeBtn.setAttribute('aria-label', meta.toggleLabel);
      textarea.placeholder = meta.composerPh;
    }
    if (!changed || changed.includes('route')) {
      for (const r of ROUTES) {
        const on = r.key === s.route;
        const screen = screens[r.key];
        if (on && screen.hidden) {
          screen.hidden = false;
          screen.classList.remove('is-enter');
          void screen.offsetWidth; // 重启动画
          screen.classList.add('is-enter');
          screen.scrollTop = scrollSaved[r.key] || 0;
        } else if (!on) {
          screen.hidden = true;
        }
        const tab = tabBtns[r.key]; // 二级屏无 tab 钮，跳过
        if (tab) {
          tab.btn.classList.toggle('is-on', on);
          tab.btn.setAttribute('aria-selected', String(on));
          tab.btn.tabIndex = on ? 0 : -1;
        }
      }
      // 输入栏只在首页/对话出现，其余屏给内容让位
      composerMount.hidden = !(s.route === 'home' || s.route === 'chat');
    }
    if (!changed || changed.includes('counts')) {
      const c = s.counts || {};
      const memBadge = tabBtns.memory.badge;
      memBadge.hidden = !(c.memoryCandidate > 0);
      memBadge.textContent = capBadge(c.memoryCandidate || 0);
      tabBtns.memory.btn.setAttribute('aria-label',
        c.memoryCandidate > 0 ? `记忆，${c.memoryCandidate} 条待确认` : '记忆');
      const taskBadge = tabBtns.tasks.badge;
      taskBadge.hidden = !(c.needYou > 0);
      taskBadge.textContent = capBadge(c.needYou || 0);
      tabBtns.tasks.btn.setAttribute('aria-label',
        c.needYou > 0 ? `日程，${c.needYou} 件需要你处理` : '日程');
      // 占位卡上的真计数跟随刷新（组件就绪后占位已移除，renderPlaceholder 自行跳过）
      for (const r of ROUTES) {
        if (screenState[r.key] && screenState[r.key].status !== 'ready') renderPlaceholder(r.key);
      }
    }
    if (!changed || changed.some(k => ['llmConfigured', 'modelName', 'online', 'embed', 'syncConfigured'].includes(k))) {
      renderModebar(s);
    }
    if (!changed || changed.includes('chatBusy')) {
      sendBtn.classList.toggle('is-busy', !!s.chatBusy);
      sendBtn.setAttribute('aria-label', s.chatBusy ? '正在回复…' : '发送');
      autogrow();
    }
  }
  const unsubscribe = store.subscribe(render);

  // 初始路由：hash 优先（深链/刷新恢复），无 hash 落首页并补 hash
  const initial = routeFromHash();
  if (initial && initial !== store.get().route) store.set({ route: initial });
  else if (!initial) history.replaceState(null, '', `#/${store.get().route}`);
  render(store.get(), null);
  if (!composerReady) composerMount.replaceChildren(composerForm);
  autogrow();

  return {
    update() { render(store.get(), null); },
    navigate,
    setScreenState,
    showError,
    clearError,
    toast,
    confirm: confirmDialog,
    // C06 装配成功后调用：兜底输入栏让位；失败时可切回兜底
    setComposerReady(ready) {
      composerReady = !!ready;
      if (!composerReady && !composerMount.contains(composerForm)) {
        composerMount.replaceChildren(composerForm);
        autogrow();
      }
    },
    focusComposer() { if (!composerReady) textarea.focus(); },
    destroy() {
      if (destroyed) return; destroyed = true;
      unsubscribe();
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onDocKey);
      window.removeEventListener('error', onWindowError, true);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('resize', applyViewport);
      if (vv) { vv.removeEventListener('resize', applyViewport); vv.removeEventListener('scroll', applyViewport); }
    },
  };
}
