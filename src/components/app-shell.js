// C02 AppShell / 导航 / 路由 / store / 错误边界（契约 §3 C02）。
// 职责：顶栏、底部 tabbar（中央记忆钮+角标）、hash 路由、modeBar 真状态条、
// 错误边界（window.onerror/unhandledrejection -> C12 errBar 可恢复）、键盘顶起
// （visualViewport -> --app-h）、安全区（CSS token）、组件未到齐占位（C12）。
// 共享层单份（评审 M4）：图标走 C14 primitives icon()，toast/confirm/占位/
// errBar 走 C12 states，输入栏走 C06 composer——壳内不再私造第二份。
// 边界：不碰后端；数据只来自 props.store，动作经回调上抛装配层。
import { iconEl as icon, el } from './primitives.js';
import { renderEmpty, renderError, renderSkeleton, showErrBar, hideErrBar } from './states.js';

export const ROUTES = [
  { key: 'home', label: '首页', icon: 'home' },
  { key: 'chat', label: '对话', icon: 'chat' },
  { key: 'memory', label: '记忆', icon: 'heart-fill', bow: true },
  { key: 'tasks', label: '日程', icon: 'calendar' },
  { key: 'me', label: '我的', icon: 'user' },
  // 二级屏（集成扩屏）：不进 tabbar，入口在「我的」菜单 + hash 深链
  { key: 'secretary', label: '贴身秘书', icon: 'bell', secondary: true },
  { key: 'connect', label: '连接主机', icon: 'sparkles', secondary: true },
];
const ROUTE_KEYS = ROUTES.map(r => r.key);
const TAB_ROUTES = ROUTES.filter(r => !r.secondary);

// 主题文案/图片差异由 props 形态传入（CSS 禁止主题分支，契约 §2.5）。
export function themeMeta(theme) {
  return theme === 'nova'
    ? {
        name: 'Nova', sub: '超级智能体 · 在线', subOff: '超级智能体', avatarSrc: 'assets/nova-avatar.jpg',
        themeColor: '#070d22', composerPh: '和 Nova 说点什么…',
        toggleIcon: 'sun', toggleLabel: '切换到小桃粉白主题',
      }
    : {
        name: '小桃', sub: '在线 · 随时陪你', subOff: '随时陪你', avatarSrc: 'assets/xiaotao-avatar.jpg',
        themeColor: '#fff5f7', composerPh: '和 小桃 说点什么…',
        toggleIcon: 'moon', toggleLabel: '切换到深空 Nova 主题',
      };
}

// ---- store：单一真相源（字段见契约 §2.4），set 浅合并 + 变更才通知 ----
// state 与嵌套计数冻结（评审 M16）：get() 返回的引用外部改不动，防计数被篡改。
const freezeState = s => {
  for (const v of Object.values(s)) if (v && typeof v === 'object') Object.freeze(v);
  return Object.freeze(s);
};
export function createStore(initial) {
  let state = freezeState({ ...initial });
  const subs = new Set();
  return {
    get: () => state,
    set(patch) {
      const changed = Object.keys(patch).filter(k => !Object.is(state[k], patch[k]));
      if (!changed.length) return state;
      state = freezeState({ ...state, ...patch });
      for (const fn of [...subs]) {
        try { fn(state, changed); } catch (e) { console.error('[store] subscriber failed', e); }
      }
      return state;
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}

const capBadge = n => (n > 99 ? '99+' : String(n));

const PLACEHOLDER = {
  home: { icon: 'home', title: '首页正在装配中', body: '首页组件还没到齐，先不拿假卡片糊弄你。下方输入栏可以直接跟我说话，记忆和待办都照常可用。' },
  chat: { icon: 'chat', title: '对话正在装配中', body: '对话组件还没到齐。下方输入栏说「记住我喜欢…」仍会真存进本地记忆；真聊等组件装配完成。' },
  memory: { icon: 'brain', title: '记忆面板正在装配中', body: '记忆面板组件还没到齐，你的记忆都安全存在这台手机里，没有丢。' },
  tasks: { icon: 'calendar', title: '日程正在装配中', body: '日程组件还没到齐，本地待办都还在手机里，没有丢。' },
  me: { icon: 'user', title: '设置正在装配中', body: '设置组件还没到齐。主题可以先用右上角按钮切换，模型配置等组件装配完成。' },
  secretary: { icon: 'bell', title: '秘书正在装配中', body: '贴身秘书组件还没到齐，提醒与捕获都还在手机里。' },
  connect: { icon: 'sparkles', title: '连接中心正在装配中', body: '连接组件还没到齐，不连主机时独立助理层完整可用。' },
};

export function mountAppShell(root, props) {
  const store = props.store;
  const onThemeToggle = props.onThemeToggle || (() => {});
  const onMenuAction = props.onMenuAction || (() => {});
  const $ = sel => root.querySelector(sel);
  const screens = {};
  for (const r of ROUTES) screens[r.key] = $(`#screen-${r.key}`);
  const scrollSaved = {};
  const screenState = {}; // route -> {status:'loading'|'missing'|'error'|'ready', error, onRetry}
  let menuOpen = false;
  let destroyed = false;
  let lastTabRoute = TAB_ROUTES.some(r => r.key === store.get().route) ? store.get().route : 'home';

  // ---------- 顶栏 ----------
  const topbar = el('div', 'app-shell__topbar');
  const avatar = el('img', 'app-shell__avatar');
  avatar.alt = ''; avatar.width = 46; avatar.height = 46;
  const who = el('div', 'app-shell__who');
  const nameRow = el('div', 'app-shell__name');
  const nameTx = el('span');
  const vbadge = el('span', 'app-shell__vbadge');
  vbadge.setAttribute('role', 'img'); vbadge.setAttribute('aria-label', '本地独立运行');
  vbadge.append(icon('check'));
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
  moreBtn.append(icon('more'));
  const menu = el('div', 'app-shell__menu m-pop'); menu.setAttribute('role', 'menu'); menu.hidden = true;
  const menuItems = [
    ['clear-chat', 'trash', '清空对话记录'],
    ['settings', 'sliders', '模型与同步设置'],
    ['about', 'info', '关于本地记忆'],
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
  moreBtn.addEventListener('click', e => setMenu(!menuOpen, e.detail === 0)); // 键盘触发才移焦
  function setMenu(open, focusFirst = false) {
    menuOpen = open; menu.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) menuItems[0].focus();
  }
  // 菜单方向键导航（评审 M9）：上下/Home/End 在菜单项间移动，Tab 关闭。
  menu.addEventListener('keydown', e => {
    const idx = menuItems.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = menuItems[(idx + 1) % menuItems.length];
    else if (e.key === 'ArrowUp') next = menuItems[(idx - 1 + menuItems.length) % menuItems.length];
    else if (e.key === 'Home') next = menuItems[0];
    else if (e.key === 'End') next = menuItems[menuItems.length - 1];
    else if (e.key === 'Tab') { setMenu(false); return; }
    if (next) { e.preventDefault(); next.focus(); }
  });
  const onDocPointer = e => { if (menuOpen && !topbar.contains(e.target)) setMenu(false); };
  const onDocKey = e => {
    if (e.key === 'Escape' && menuOpen) { setMenu(false); moreBtn.focus(); }
  };
  document.addEventListener('pointerdown', onDocPointer);
  document.addEventListener('keydown', onDocKey);

  // ---------- 状态条 modeBar ----------
  const modebar = el('div', 'app-shell__modebar');
  modebar.setAttribute('role', 'status'); modebar.setAttribute('aria-live', 'polite');
  $('#modeBarMount').replaceChildren(modebar);
  let modeSig = '';
  function renderModebar(s) {
    const segs = [];
    // 写入暂停常驻段（R3 P1 收口）：assembly 已把 llm.memoryWritePauseInfo
    // 透传进 store.writePause，此处真渲染——原因+恢复路径与记忆健康度
    // （memory-health）同口径，已有记忆可查明说；点段去「我的」处理。
    // 缺省/未暂停不占位；reason 缺失只说暂停不编原因（不套私密文案）。
    const pause = s.writePause?.paused ? s.writePause : null;
    // 私密+已配置（R4 体验 P1）：配置还在、只是暂停远程，禁止说
    // 「未填/还没接」；暂停段与模型段合并成一句真状态，不重复报。
    const privateSaved = !!s.llmSavedConfigured
      && (pause?.kind === 'private' || s.privateMode);
    if (privateSaved) {
      segs.push({
        ic: 'alert-triangle', cls: 'is-warn is-long', action: 'me',
        tx: `模型已配置 · 私密模式暂停远程与记忆写入${s.modelName ? `（${s.modelName}）` : ''}。`
          + `${pause?.recovery || '关掉私密模式（我的 → 数据与私密）后就能记'}。已有记忆照常可查，没有丢 · 点这里去处理`,
      });
    } else if (pause) {
      // reason 可能自带尾巴「，记忆写入已暂停」：剥掉再加前缀，
      // 不出现「记忆写入已暂停：…，记忆写入已暂停」同义重复。
      const reason = pause.reason
        ? String(pause.reason).replace(/[，；]记忆写入已暂停$/, '') : '';
      segs.push({
        ic: 'alert-triangle', cls: 'is-warn is-long', action: 'me',
        tx: reason
          ? `记忆写入已暂停：${reason}。${pause.recovery || ''}。已有记忆照常可查，没有丢 · 点这里去处理`
          : '记忆写入已暂停，新的记不进去；已有记忆照常可查 · 点这里去检查私密模式与模型配置',
      });
    }
    if (!privateSaved) {
      if (s.llmConfigured) segs.push({ ic: 'sparkles', tx: `已接模型 ${s.modelName || ''}`.trim(), cls: 'is-ok' });
      else if (s.llmSavedConfigured) {
        segs.push({ ic: 'sparkles', tx: '模型已配置 · 当前未生效，点这里去检查', action: 'me' });
      } else segs.push({ ic: 'sparkles', tx: '未填模型 API · 点这里去配置', action: 'me' });
    }
    if (!s.online) segs.push({ ic: 'wifi-off', tx: '离线 · 本地记忆可用', cls: 'is-warn' });
    if (s.embed?.ready) segs.push({ ic: 'brain', tx: '本地语义记忆就绪', cls: 'is-ok' });
    else if (s.embed?.error) segs.push({ ic: 'brain', tx: '语义模型未加载 · 关键词兜底', cls: 'is-warn' });
    else segs.push({ ic: 'brain', tx: '语义模型加载中…' });
    if (s.syncConfigured) segs.push({ ic: 'database', tx: '主机同步已配置（可选增强）' });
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

  // ---------- 错误边界：C12 errBar 单份出口 ----------
  let lastErr = '', lastErrAt = 0;
  function showError(message, opts = {}) {
    const msg = String(message || '出了点问题，本地数据都还在。').slice(0, 220);
    const now = Date.now();
    if (msg === lastErr && now - lastErrAt < 3000) return; // 同错去重，不刷屏
    lastErr = msg; lastErrAt = now;
    showErrBar(msg, {
      retryLabel: typeof opts.onRetry === 'function' ? '重试' : '重新加载',
      onRetry: typeof opts.onRetry === 'function' ? opts.onRetry : () => location.reload(),
    });
  }
  function clearError() { lastErr = ''; hideErrBar(); }
  const onWindowError = e => {
    if (e.target && e.target !== window) return; // 图片等资源失败不打扰
    const msg = e.message || '';
    if (/ResizeObserver loop/.test(msg)) return;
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
  // tablist 键盘模式：左右/Home/End 移动并激活；焦点在哪个 tab 上以它为起点，
  // 二级屏时当前路由无 tab，以 lastTabRoute 为起点（评审 M9 键盘死区）。
  tabbar.addEventListener('keydown', e => {
    const focused = TAB_ROUTES.findIndex(r => tabBtns[r.key].btn === document.activeElement);
    const idx = focused >= 0 ? focused
      : Math.max(0, TAB_ROUTES.findIndex(r => r.key === (tabBtns[store.get().route] ? store.get().route : lastTabRoute)));
    let next = null;
    if (e.key === 'ArrowRight') next = TAB_ROUTES[(idx + 1) % TAB_ROUTES.length].key;
    else if (e.key === 'ArrowLeft') next = TAB_ROUTES[(idx + TAB_ROUTES.length - 1) % TAB_ROUTES.length].key;
    else if (e.key === 'Home') next = 'home';
    else if (e.key === 'End') next = 'me';
    if (next) { e.preventDefault(); navigate(next); tabBtns[next].btn.focus(); }
  });

  // ---------- 占位渲染（C12 skeleton/empty 单份） ----------
  function placeholderStats(route, s) {
    const c = s.counts || {};
    if (route === 'memory') return `已记住 ${c.memoryActive ?? 0} · 待确认 ${c.memoryCandidate ?? 0}`;
    if (route === 'tasks' || route === 'secretary') return `待办 ${c.tasksOpen ?? 0} · 已逾期 ${c.tasksOverdue ?? 0} · 需要你 ${c.needYou ?? 0}`;
    if (route === 'connect') return `主机${s.syncConfigured ? '已配置' : '未配置'}`;
    if (route === 'me') return `${s.llmSavedConfigured || s.llmConfigured ? `模型已配置${s.privateMode ? '（私密模式暂停远程）' : s.modelName ? ` ${s.modelName}` : ''}` : '模型未配置'} · 主机同步${s.syncConfigured ? '已配置' : '未配置'}`;
    return `记忆 ${c.memoryActive ?? 0} · 待确认 ${c.memoryCandidate ?? 0} · 待办 ${c.tasksOpen ?? 0} · 需要你 ${c.needYou ?? 0}`;
  }
  function renderPlaceholder(route) {
    const st = screenState[route];
    const screen = screens[route];
    if (!st || st.status === 'ready') return;
    if (st.status === 'loading') { renderSkeleton(screen, { rows: 3, variant: 'card' }); return; }
    const meta = PLACEHOLDER[route];
    if (st.status === 'error') {
      renderError(screen, {
        title: '这一页没装配成功',
        // 英文技术串（如 Failed to fetch dynamically imported module）不上屏面，
        // 收进「技术详情」可查；屏面只说人话与恢复路径（R3 体验 P2）。
        msg: `这一页的组件没加载出来。本地记忆和待办都还在手机里，没有丢，可以重试装配，或先用其它页面。（${placeholderStats(route, store.get())}）`,
        detail: st.error ? String(st.error) : '',
        retryLabel: '重试装配',
        onRetry: typeof st.onRetry === 'function' ? () => st.onRetry() : null,
      });
      return;
    }
    const goto = route === 'chat' ? ['memory', '去看记忆'] : ['chat', '去对话'];
    renderEmpty(screen, {
      icon: meta.icon,
      title: meta.title,
      body: `${meta.body}（${placeholderStats(route, store.get())}）`,
      ctaLabel: goto[1],
      onCta: () => navigate(goto[0]),
      secondaryLabel: route !== 'home' ? '回首页' : '',
      onSecondary: () => navigate('home'),
    });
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
    if (!opts.fromHash) history.pushState(null, '', `#/${route}`);
    store.set({ route });
    if (typeof props.onRouteChange === 'function') props.onRouteChange(route);
  }
  const onHashChange = () => navigate(routeFromHash() || 'home', { fromHash: true });
  window.addEventListener('hashchange', onHashChange);

  // ---------- 键盘顶起：visualViewport -> --app-h（rAF 合并，评审 M16） ----------
  const vv = window.visualViewport;
  let viewportFrame = null;
  function applyViewport() {
    if (viewportFrame !== null) return;
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = null;
      const h = vv ? vv.height : window.innerHeight;
      root.style.setProperty('--app-h', `${Math.round(h)}px`);
      root.classList.toggle('is-kb-open', window.innerHeight - h > 120);
    });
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
      subTx.textContent = s.online ? meta.sub : meta.subOff; // 离线提示只留 modeBar 一处，且不宣称在线
      dot.classList.toggle('is-off', !s.online);
      themeBtn.replaceChildren(icon(meta.toggleIcon));
      themeBtn.setAttribute('aria-label', meta.toggleLabel);
    }
    if (!changed || changed.includes('route')) {
      if (tabBtns[s.route]) lastTabRoute = s.route;
      for (const r of ROUTES) {
        const on = r.key === s.route;
        const screen = screens[r.key];
        if (on && screen.hidden) {
          screen.hidden = false;
          screen.classList.remove('m-screen-enter');
          void screen.offsetWidth; // 重启动画（C13 m-* 单份）
          screen.classList.add('m-screen-enter');
          screen.scrollTop = scrollSaved[r.key] || 0;
        } else if (!on) {
          screen.hidden = true;
        }
        const tab = tabBtns[r.key]; // 二级屏无 tab 钮，跳过
        if (tab) {
          tab.btn.classList.toggle('is-on', on);
          tab.btn.setAttribute('aria-selected', String(on));
          // 二级屏时保留 lastTabRoute 可 Tab 到达，导航不进键盘死区（M9）。
          tab.btn.tabIndex = (on || (!tabBtns[s.route] && r.key === lastTabRoute)) ? 0 : -1;
        }
      }
      // 输入栏只在首页/对话出现，其余屏给内容让位
      $('#composerMount').hidden = !(s.route === 'home' || s.route === 'chat');
    }
    if (!changed || changed.includes('counts')) {
      const c = s.counts || {};
      const memBadge = tabBtns.memory.badge;
      memBadge.hidden = !(c.memoryCandidate > 0);
      memBadge.textContent = capBadge(c.memoryCandidate || 0);
      tabBtns.memory.btn.setAttribute('aria-label',
        c.memoryCandidate > 0 ? `记忆，${c.memoryCandidate} 条待确认` : '记忆');
      // 日程角标只数逾期待办：候选记忆已在记忆 tab 角标计数，needYou
      // （候选+逾期）整包挂日程会让同一候选双角标重复计数（评审体验#12）。
      // needYou 总口径不变，首页/任务页仍报候选+逾期总数。
      const taskBadge = tabBtns.tasks.badge;
      taskBadge.hidden = !(c.tasksOverdue > 0);
      taskBadge.textContent = capBadge(c.tasksOverdue || 0);
      tabBtns.tasks.btn.setAttribute('aria-label',
        c.tasksOverdue > 0 ? `日程，${c.tasksOverdue} 件已逾期` : '日程');
      for (const r of ROUTES) {
        if (screenState[r.key] && screenState[r.key].status !== 'ready') renderPlaceholder(r.key);
      }
    }
    if (!changed || changed.some(k => ['llmConfigured', 'llmSavedConfigured', 'privateMode', 'modelName', 'online', 'embed', 'syncConfigured', 'writePause'].includes(k))) {
      renderModebar(s);
    }
  }
  const unsubscribe = store.subscribe(render);

  // 初始路由：hash 优先（深链/刷新恢复），无 hash 落首页并补 hash
  const initial = routeFromHash();
  if (initial && initial !== store.get().route) store.set({ route: initial });
  else if (!initial) history.replaceState(null, '', `#/${store.get().route}`);
  render(store.get(), null);

  let lastUpdateSig = '';
  return {
    update() {
      // 浅比较早退（R2）：store 相关字段签名不变不全量 render
      const s = store.get();
      const sig = JSON.stringify([s.route, s.theme, s.online, s.llmConfigured,
        s.llmSavedConfigured, s.privateMode,
        s.modelName, s.syncConfigured, s.embed, s.counts, s.writePause]);
      if (sig === lastUpdateSig) return;
      lastUpdateSig = sig;
      render(s, null);
    },
    navigate,
    setScreenState,
    showError,
    clearError,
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
      if (viewportFrame !== null) cancelAnimationFrame(viewportFrame);
      hideErrBar();
      // destroy 拆壳自有 DOM（顶栏/状态条/tabbar），不留孤儿节点；
      // 各屏组件 DOM 归装配层各自 destroy，壳不越权清屏内容。
      topbar.remove();
      modebar.remove();
      tabbar.remove();
    },
  };
}
