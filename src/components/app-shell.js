// C02 AppShell / 导航 / 路由 / store / 错误边界（契约 §3 C02）。
// 职责：顶栏（抽屉钮+主题钮，首页只留这两钮、其它屏带助理身份）、
// 左侧抽屉（次要信息唯一入口：状态/功能/快捷提问/隐私脚注，首页 B 版）、
// 底部 tabbar（中央记忆钮+角标）、hash 路由、异常细提示条（modeBar：
// 离线/未配置/私密暂停/语义降级才出现，正常零占屏）、
// 错误边界（window.onerror/unhandledrejection -> C12 errBar 可恢复）、键盘顶起
// （visualViewport -> --app-h）、安全区（CSS token）、组件未到齐占位（C12）。
// 共享层单份（评审 M4）：图标走 C14 primitives icon()，toast/confirm/占位/
// errBar 走 C12 states，输入栏走 C06 composer——壳内不再私造第二份。
// 边界：不碰后端；数据只来自 props.store，动作经回调上抛装配层。
import { iconEl as icon, el, bindScrollFade, refreshScrollFade } from './primitives.js';
import { renderEmpty, renderError, renderSkeleton, showErrBar, hideErrBar, toast, clearToasts } from './states.js';
import { decideBack, pushRoute } from '../modules/back-nav.js';
import { createAppShellDrawer } from './app-shell-drawer.js';
import { mountAvatarStage } from './avatar-stage.js';
import { deriveAvatarState } from '../modules/avatar-state.js';
import { parseRouteHash, routeHash } from '../modules/chat-friend.js';

// 微信式多好友主框架（2026-12-31 新设计稿 12 屏）：底栏四格
// 消息/通讯录/发现/我，与微信一致。记忆/日程是服务号式会话混排
// 在消息列表，不占底栏；朋友圈从发现进；聊天点谁聊谁（二级屏）。
export const ROUTES = [
  { key: 'home', label: '消息', icon: 'chat' },
  { key: 'avatar', label: '通讯录', icon: 'users' },
  { key: 'discover', label: '发现', icon: 'compass' },
  { key: 'me', label: '我', icon: 'user' },
  // 二级屏：不进 tabbar，入口在消息列表服务行/发现/「我」+ hash 深链
  { key: 'chat', label: '聊天', icon: 'chat', secondary: true },
  { key: 'moments', label: '朋友圈', icon: 'image', secondary: true },
  { key: 'memory', label: '记忆', icon: 'heart', secondary: true },
  { key: 'tasks', label: '日程提醒', icon: 'calendar', secondary: true },
  { key: 'secretary', label: '贴身秘书', icon: 'bell', secondary: true },
  { key: 'connect', label: '连接主机', icon: 'sparkles', secondary: true },
  { key: 'user-avatar', label: '我的头像', icon: 'user', secondary: true },
  { key: 'touch', label: '形象互动', icon: 'heart-fill', secondary: true },
];
const ROUTE_KEYS = ROUTES.map(r => r.key);
const TAB_ROUTES = ROUTES.filter(r => !r.secondary);

// 主题文案/图片差异由 props 形态传入（CSS 禁止主题分支，契约 §2.5）。
export function themeMeta(theme) {
  return theme === 'nova'
    ? {
        name: '澜姐', sub: '在线 · 交给我', subOff: '交给我', avatarSrc: 'assets/presets/lanjie-candidate-avatar.jpg',
        themeColor: '#171214', composerPh: '和澜姐说点什么…',
        toggleIcon: 'sun', toggleLabel: '切换到浅色',
      }
    : {
        name: '小桃', sub: '在线 · 随时陪你', subOff: '随时陪你', avatarSrc: 'assets/xiaotao-avatar.jpg',
        themeColor: '#f3f1f0', composerPh: '和 小桃 说点什么…',
        toggleIcon: 'moon', toggleLabel: '切换到深色',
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
  home: { icon: 'chat', title: '消息正在装配中', body: '消息列表组件还没到齐，先不拿假卡片糊弄你。记忆和待办都照常可用。' },
  chat: { icon: 'chat', title: '聊天正在装配中', body: '聊天组件还没到齐。下方输入栏说「记住我喜欢…」仍会真存进本地记忆；真聊等组件装配完成。' },
  memory: { icon: 'brain', title: '记忆面板正在装配中', body: '记忆面板组件还没到齐，你的记忆都安全存在这台手机里，没有丢。' },
  tasks: { icon: 'calendar', title: '日程正在装配中', body: '日程组件还没到齐，本地待办都还在手机里，没有丢。' },
  me: { icon: 'user', title: '设置正在装配中', body: '设置组件还没到齐。主题可以先用右上角按钮切换，模型配置等组件装配完成。' },
  secretary: { icon: 'bell', title: '秘书正在装配中', body: '贴身秘书组件还没到齐，提醒与捕获都还在手机里。' },
  connect: { icon: 'sparkles', title: '连接中心正在装配中', body: '连接组件还没到齐，不连主机时独立助理层完整可用。' },
  avatar: { icon: 'users', title: '通讯录正在装配中', body: '通讯录组件还没到齐，你的朋友都还在手机里。' },
  discover: { icon: 'compass', title: '发现正在装配中', body: '发现页组件还没到齐，朋友圈和记忆都还在手机里。' },
  'user-avatar': { icon: 'user', title: '头像页正在装配中', body: '头像组件还没到齐，当前头像不受影响。' },
  moments: { icon: 'image', title: '朋友圈正在装配中', body: '朋友圈组件还没到齐，她的动态都还在手机里。' },
  touch: { icon: 'heart-fill', title: '互动页正在装配中', body: '互动组件还没到齐，先回聊天陪她说话。' },
};

export function mountAppShell(root, props) {
  const store = props.store;
  const onThemeToggle = props.onThemeToggle || (() => {});
  const onMenuAction = props.onMenuAction || (() => {});
  const onAsk = props.onAsk || (() => {}); // 抽屉快捷提问发送完整文案
  const $ = sel => root.querySelector(sel);
  const screens = {};
  for (const r of ROUTES) screens[r.key] = $(`#screen-${r.key}`);
  const scrollSaved = {};
  // 长列表底部渐隐提示（R16 滚动条隐藏配套）：chat 屏是内层
  // chat-stream 自滚，main 本身不滚，不绑渐隐免得淡掉末条消息。
  for (const r of ROUTES) {
    if (r.key !== 'chat' && screens[r.key]) bindScrollFade(screens[r.key], 'y');
  }
  // 朋友圈沉浸导航（波5 修复）：封面区只留返回+相机，标题不常驻
  // 压封面；滚过封面大半才现标题+实色顶栏（微信式）。
  if (screens.moments) {
    screens.moments.addEventListener('scroll', () => {
      root.classList.toggle('is-moments-scrolled', screens.moments.scrollTop > 200);
    }, { passive: true });
  }
  const screenState = {}; // route -> {status:'loading'|'missing'|'error'|'ready', error, onRetry}
  let drawerOpen = false;
  let prevRoute = null; // 转场方向判定（C13）
  let destroyed = false;
  let lastTabRoute = TAB_ROUTES.some(r => r.key === store.get().route) ? store.get().route : 'home';

  // ---------- 顶栏 ----------
  const topbar = el('div', 'app-shell__topbar');
  // 顶栏迷你活脸：聊天页也能看见她思考/说话/开心（评审 P0：
  // 状态表演必须在用户视线内），circle 形小舞台原地 update。
  const avatar = el('div', 'app-shell__avatar');
  let avatarStage = null;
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
  const themeBtn = el('button', 'app-shell__iconbtn app-shell__themebtn m-press-icon'); themeBtn.type = 'button';
  // 抽屉钮（首页 B 版）：次要信息的唯一入口，常驻可见；原「···」菜单删除，
  // 其动作（设置/关于/清空对话）并入抽屉「功能」组。
  const drawerBtn = el('button', 'app-shell__iconbtn app-shell__drawerbtn m-press-icon');
  drawerBtn.type = 'button';
  drawerBtn.setAttribute('aria-label', '打开侧边栏');
  drawerBtn.setAttribute('aria-haspopup', 'dialog');
  drawerBtn.setAttribute('aria-expanded', 'false');
  drawerBtn.setAttribute('aria-controls', 'appDrawer');
  drawerBtn.append(icon('menu'));
  const pageTitle = el('div', 'app-shell__pagetitle');
  // 微信式顶栏右钮：消息页 搜索+加号，通讯录 加朋友；动作上抛装配层
  const mkTopBtn = (cls, label, ic, action) => {
    const b = el('button', `app-shell__iconbtn app-shell__topbtn ${cls} m-press-icon`);
    b.type = 'button'; b.hidden = true;
    b.setAttribute('aria-label', label);
    b.append(icon(ic));
    b.addEventListener('click', () => props.onTopAction?.(action));
    return b;
  };
  const searchBtn = mkTopBtn('app-shell__searchbtn', '搜索', 'search', 'search');
  const plusBtn = mkTopBtn('app-shell__plusbtn', '添加', 'plus-circle', 'add-menu');
  plusBtn.setAttribute('aria-haspopup', 'menu');
  const addFriendBtn = mkTopBtn('app-shell__addfriendbtn', '添加朋友', 'user-plus', 'add-friend');
  // 朋友圈相机入口（波5 沉浸导航）：点按经装配层让她发一条
  const cameraBtn = mkTopBtn('app-shell__camerabtn', '发一条动态', 'camera', 'moments-post');
  const topSpacerL = el('span', 'app-shell__topspacer'); topSpacerL.setAttribute('aria-hidden', 'true');
  const topSpacerR = el('span', 'app-shell__topspacer'); topSpacerR.setAttribute('aria-hidden', 'true');
  // 聊天顶栏（屏 02/36）：返回 < 她+在线态 电话 …；动作经
  // props.onChatAction(action) 上抛装配层（voice-call/more）。
  const backBtn = el('button', 'app-shell__iconbtn app-shell__chatbtn app-shell__backbtn m-press-icon');
  backBtn.type = 'button';
  backBtn.setAttribute('aria-label', '返回');
  backBtn.append(icon('chevron-left'));
  // 子视图协议：tab 屏内子页（资料/加好友/设置二级）借壳顶栏，
  // dispatch sa:subview {title} 换标题+出返回，返回派 sa:subview-back；
  // title=null 恢复。避免双顶栏（微信式单层）。
  let subviewTitle = null;
  backBtn.addEventListener('click', () => {
    if (subviewTitle !== null) {
      try { document.dispatchEvent(new CustomEvent('sa:subview-back')); } catch { /* 壳未挂 */ }
      return;
    }
    navigate(store.get().route === 'chat' ? 'home' : (lastTabRoute || 'home'));
  });
  document.addEventListener('sa:subview', (e) => {
    const nextTitle = e.detail && typeof e.detail.title === 'string' ? e.detail.title : null;
    if (nextTitle !== subviewTitle) clearToasts(); // 子页切换清旧提示，不串页
    subviewTitle = nextTitle;
    root.classList.toggle('is-subview', subviewTitle !== null);
    paintModebar();
    const route = store.get().route;
    const routeLabel = ROUTES.find(r => r.key === route)?.label || '';
    const unread = store.get().unreadTotal || 0;
    pageTitle.textContent = subviewTitle !== null ? subviewTitle
      : route === 'home' && unread > 0
        ? `${routeLabel}(${unread > 99 ? '99+' : unread})` : routeLabel;
    backBtn.hidden = subviewTitle === null && !!tabBtns[route];
    searchBtn.hidden = plusBtn.hidden = !(subviewTitle === null && route === 'home');
    addFriendBtn.hidden = !(subviewTitle === null && route === 'avatar');
    cameraBtn.hidden = route !== 'moments';
    topSpacerL.hidden = subviewTitle !== null || !tabBtns[route];
    topSpacerR.hidden = !(subviewTitle === null && (route === 'discover' || route === 'me'));
  });
  const callBtn = el('button', 'app-shell__iconbtn app-shell__chatbtn app-shell__callbtn m-press-icon');
  callBtn.type = 'button';
  callBtn.setAttribute('aria-label', '语音通话');
  callBtn.append(icon('phone'));
  callBtn.addEventListener('click', () => props.onChatAction?.('voice-call'));
  for (const b of [backBtn, callBtn]) b.hidden = true;
  const moreBtn = el('button', 'app-shell__iconbtn app-shell__chatbtn m-press-icon');
  moreBtn.hidden = true;
  moreBtn.type = 'button';
  moreBtn.setAttribute('aria-label', '聊天设置');
  moreBtn.setAttribute('aria-haspopup', 'menu');
  moreBtn.append(icon('more'));
  moreBtn.addEventListener('click', () => props.onChatAction?.('more'));
  drawerBtn.hidden = true; themeBtn.hidden = true; // 抽屉入口在「我」页，主题在设置，顶栏照微信不挂
  topbar.append(topSpacerL, backBtn, pageTitle, avatar, who, searchBtn, plusBtn, addFriendBtn, cameraBtn, callBtn, moreBtn, topSpacerR, drawerBtn, themeBtn);
  $('#topbarMount').replaceChildren(topbar);
  themeBtn.addEventListener('click', () => onThemeToggle());
  // 点头像出完整形象进互动页（用户定版入口）
  avatar.setAttribute('role', 'button');
  avatar.setAttribute('tabindex', '0');
  avatar.setAttribute('aria-label', '打开形象互动');
  avatar.style.cursor = 'pointer';
  avatar.addEventListener('click', () => navigate('touch'));
  avatar.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate('touch'); }
  });
  drawerBtn.addEventListener('click', () => setDrawer(!drawerOpen));
  document.addEventListener('sa:open-drawer', () => setDrawer(true));

  // ---------- 左侧抽屉（308px）：DOM/渲染/焦点陷阱在抽屉件
  // app-shell-drawer.js（契约 §9.2）；容器保留 drawerOpen 状态与
  // setDrawer 焦点救援口径，动作经回调注入（navigate 函数声明提升，
  // 抽屉行点击时才调用）。 ----------
  const drawerCtl = createAppShellDrawer({
    root, themeMeta, capBadge,
    isOpen: () => drawerOpen,
    requestClose: (opts) => setDrawer(false, opts),
    onThemeToggle, onMenuAction, onAsk, navigate,
  });
  const { scrim, drawer } = drawerCtl;

  function setDrawer(open, { focus = true } = {}) {
    drawerOpen = open;
    drawer.classList.toggle('is-open', open);
    scrim.classList.toggle('is-open', open);
    drawer.setAttribute('aria-hidden', String(!open));
    drawerBtn.setAttribute('aria-expanded', String(open));
    drawerBtn.setAttribute('aria-label', open ? '关闭侧边栏' : '打开侧边栏');
    if (open) {
      if (focus) drawerCtl.closeBtn.focus({ preventScroll: true });
      return;
    }
    // 焦点救援（R16 P3）：goto 行/快捷问/外部路由变更走
    // focus:false 关闭时，焦点若还留在抽屉内（aria-hidden +
    // visibility:hidden），键盘/读屏 Tab 起点落在不可见区——
    // 无条件把滞留焦点给抽屉钮；focus:false 只表示「焦点在
    // 抽屉外时不抢」。切主题不关抽屉，焦点原地不动。
    const stranded = drawer.contains(document.activeElement);
    if (focus || stranded) drawerBtn.focus({ preventScroll: true });
  }
  const onDocKey = e => {
    if (e.key === 'Escape' && drawerOpen) setDrawer(false);
  };
  document.addEventListener('keydown', onDocKey);

  // ---------- 异常细提示条 modeBar（首页 B 版） ----------
  // 模型/私密/离线异常横幅全 App 只此常驻一处（去重）：聊天面、
  // 「我」页不再叠同文案第二条；正常状态（已接模型/语义就绪/
  // 同步已配置）不占屏，进抽屉「状态」组；异常才出现细提示，
  // 点按直达处理子页（meView 深链），正常时整条 hidden。
  const modebar = el('div', 'app-shell__modebar');
  modebar.hidden = true;
  modebar.setAttribute('role', 'status'); modebar.setAttribute('aria-live', 'polite');
  $('#modeBarMount').replaceChildren(modebar);
  bindScrollFade(modebar, 'x'); // 窄屏/横屏横滚时右缘渐隐提示
  let modeSig = '';
  // 叠加态高度预算（R16 体验 P3-1）：长段（私密/写入暂停全文）
  // 与短段叠加时旧口径整行长段+短段逐行排，390 宽 130px、
  // 320×568 三叠 182px（占屏 32%）把首页顶滚、hero 裁切。
  // 叠加时默认合并成一条摘要（每项异常短名全报、不藏）+「展开
  // 详情」，高度与单条细提示同档（54px）；点开才渲染全文段
  // （恢复路径一字不少，aria-label 折叠态亦带全文供读屏），
  // 用户主动展开才占高。单长段/纯短段并排口径不变。
  let modeExpanded = false;
  let lastSegs = [];
  function paintModebar() {
    const segs = lastSegs;
    // 模型横幅只在消息/聊天/我（模型相关）出现，子页不每屏挂
    // （波3）；设置内模型子页标题带「模型」仍显示，其余子页隐藏。
    const route = store.get().route;
    const bannerRoute = route === 'home' || route === 'chat' || route === 'me';
    const inSubview = subviewTitle !== null && !/模型/.test(subviewTitle);
    modebar.hidden = segs.length === 0 || !bannerRoute || inSubview;
    const stacked = segs.length >= 2 && segs.some((g) => g.cls.includes('is-long'));
    const segNode = (seg) => {
      const node = el(seg.action ? 'button' : 'span',
        `app-shell__mode-seg ${seg.cls || ''}${seg.action ? ' m-press-soft' : ''}`.trim());
      if (seg.action) {
        node.type = 'button';
        node.addEventListener('click', () => {
          // 横幅常驻一处、点按直达处理子页（模型/私密），不落
          // 「我」根页再找入口。
          if (seg.meView) {
            globalThis.__saPendingMeView = { view: seg.meView, at: Date.now() };
            navigate(seg.action);
            // 已挂载走设置侧注册回调（消费 pending）；未挂载
            // （懒装配）装配收尾消费 pending。此处删 pending
            // 会让懒装配深链丢失。
            globalThis.__saOpenMeView?.(seg.meView);
          } else navigate(seg.action);
        });
      }
      node.append(icon(seg.ic), el('span', '', seg.tx));
      return node;
    };
    if (stacked && !modeExpanded) {
      const toggle = el('button', 'app-shell__mode-seg is-warn is-stacked app-shell__mode-toggle m-press-soft');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label',
        `${segs.map((g) => g.tx).join('；')}。点按展开详情`);
      const summary = el('span', 'app-shell__mode-brief',
        segs.map((g) => g.short).join(' · '));
      const more = el('span', 'app-shell__mode-hint');
      more.append(el('span', '', '展开详情'), icon('chevron-down'));
      toggle.append(icon('alert-triangle'), summary, more);
      toggle.addEventListener('click', () => {
        modeExpanded = true;
        paintModebar();
        modebar.querySelector('.is-toggle')?.focus({ preventScroll: true });
      });
      modebar.replaceChildren(toggle);
    } else if (stacked) {
      const toggle = el('button', 'app-shell__mode-seg is-warn is-toggle app-shell__mode-toggle m-press');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', '收起异常详情');
      toggle.append(el('span', '', '收起详情'), icon('chevron-down', 'app-shell__mode-chev-up'));
      toggle.addEventListener('click', () => {
        modeExpanded = false;
        paintModebar();
        modebar.querySelector('.is-stacked')?.focus({ preventScroll: true });
      });
      modebar.replaceChildren(...segs.map(segNode), toggle);
    } else {
      modebar.replaceChildren(...segs.map(segNode));
    }
    refreshScrollFade(modebar); // 段内容变了但容器尺寸未变，手动刷新渐隐
  }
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
        ic: 'alert-triangle', cls: 'is-warn is-long', action: 'me', short: '私密暂停远程与写入',
        meView: 'privacy', tx: `模型已配置 · 私密模式暂停远程与记忆写入${s.modelName ? `（${s.modelName}）` : ''}。`
          + `${pause?.recovery || '关掉私密模式（我的 → 数据与私密）后就能记'}。已有记忆照常可查，没有丢 · 点这里去处理`,
      });
    } else if (pause) {
      // reason 可能自带尾巴「，记忆写入已暂停」：剥掉再加前缀，
      // 不出现「记忆写入已暂停：…，记忆写入已暂停」同义重复。
      const reason = pause.reason
        ? String(pause.reason).replace(/[，；]记忆写入已暂停$/, '') : '';
      segs.push({
        ic: 'alert-triangle', cls: 'is-warn is-long', action: 'me',
        meView: pause.kind === 'private' ? 'privacy' : 'model',
        short: '记忆写入已暂停',
        tx: reason
          ? `记忆写入已暂停：${reason}。${pause.recovery || ''}。已有记忆照常可查，没有丢 · 点这里去处理`
          : '记忆写入已暂停，新的记不进去；已有记忆照常可查 · 点这里去检查私密模式与模型配置',
      });
    }
    if (!privateSaved && !s.llmConfigured) {
      if (s.llmSavedConfigured) {
        segs.push({ ic: 'sparkles', cls: 'is-warn', short: '模型没生效', tx: '模型配好了但没生效 · 点这里去看看', action: 'me', meView: 'model' });
      } else segs.push({ ic: 'sparkles', cls: 'is-warn', short: '没配模型', tx: '还没配模型，配好就能聊天 · 点这里陪我配好', action: 'me', meView: 'model' });
    }
    if (!s.online) segs.push({ ic: 'wifi-off', short: '现在没网', tx: '现在没网 · 本地记忆照常可用', cls: 'is-warn' });
    // 语义降级是内部状态（L1/2026-12-22 口径）：首屏不展示，
    // 完整技术状态在抽屉「状态」组 + 记忆健康度里可查，不藏。
    const sig = JSON.stringify(segs);
    if (sig === modeSig) { paintModebar(); return; } // 内容不变不重建，但路由/子页显隐要重判
    modeSig = sig;
    lastSegs = segs;
    modeExpanded = false; // 异常集合变了重新折叠，高度预算不被旧展开态吃掉
    paintModebar();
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
    const b = el('button', `app-shell__tab m-press${r.bow ? ' app-shell__tab--bow' : ''}`);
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
    if (route === 'tasks' || route === 'secretary') return `待办 ${c.tasksOpen ?? 0} · 已逾期 ${c.tasksOverdue ?? 0} · 等你处理 ${c.needYou ?? 0}`;
    if (route === 'connect') return `主机${s.syncConfigured ? '已配置' : '未配置'}`;
    if (route === 'me') return `${s.llmSavedConfigured || s.llmConfigured ? `模型已配置${s.privateMode ? '（私密模式暂停远程）' : s.modelName ? ` ${s.modelName}` : ''}` : '模型未配置'} · 主机同步${s.syncConfigured ? '已配置' : '未配置'}`;
    return `记忆 ${c.memoryActive ?? 0} · 待确认 ${c.memoryCandidate ?? 0} · 待办 ${c.tasksOpen ?? 0} · 等你处理 ${c.needYou ?? 0}`;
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
    const { route } = parseRouteHash(location.hash);
    return ROUTE_KEYS.includes(route) ? route : null;
  }
  // 多好友导航（兼容层 chat-friend.js）：navigate('chat',{friendId})
  // 进她的聊天，hash #/chat/<friendId>；离开聊天回列表即结束，
  // chatFriendId 清空。不切全局当前形象。
  function navigate(route, opts = {}) {
    if (!ROUTE_KEYS.includes(route)) route = 'home';
    const cur = store.get().route;
    const friendId = route === 'chat'
      ? (opts.friendId ?? store.get().chatFriendId ?? null) : null;
    if (route === cur && !opts.force
      && (route !== 'chat' || friendId === store.get().chatFriendId)) {
      screens[route].scrollTo({ top: 0, behavior: 'smooth' }); // 重复点当前 tab 回顶
      return;
    }
    subviewTitle = null;
    root.classList.remove('is-subview');
    clearToasts(); // 换页清旧提示，不串页遮新页操作行
    scrollSaved[cur] = screens[cur].scrollTop;
    if (!opts.fromHash) history.pushState(null, '', routeHash(route, friendId));
    store.set(route === 'chat'
      ? { route, chatFriendId: friendId }
      : { route, chatFriendId: null, chatFriend: null, chatPresence: '' });
    trackRoute(route);
    if (typeof props.onRouteChange === 'function') props.onRouteChange(route);
  }
  const onHashChange = () => {
    const { route, friendId } = parseRouteHash(location.hash);
    navigate(ROUTE_KEYS.includes(route) ? route : 'home',
      { fromHash: true, friendId });
  };
  window.addEventListener('hashchange', onHashChange);
  // 系统返回键（原生 MainActivity 调 __saHandleBack）：浮层先关 >
  // 子页回上一页 > 首页双击退出。直接退桌面不人性化（用户原话）。
  let routeStack = [store.get().route || 'home'];
  let lastExitAt = 0;
  const trackRoute = (route) => { routeStack = pushRoute(routeStack, route); };
  function handleBack() {
    // 屏内浮层（互动换装等）先消费
    const ev = new CustomEvent('sa:back', { detail: { handled: false } });
    document.dispatchEvent(ev);
    if (ev.detail.handled) return true;
    const dialog = document.querySelector('[role="dialog"]:not([hidden]), dialog[open]');
    const decision = decideBack({
      overlayOpen: drawerOpen || !!dialog,
      subviewOpen: subviewTitle !== null,
      route: store.get().route, stack: routeStack,
      lastExitAt, now: Date.now(),
    });
    if (decision.action === 'subview-back') {
      document.dispatchEvent(new CustomEvent('sa:subview-back'));
      return true;
    }
    if (decision.action === 'close-overlay') {
      if (drawerOpen) setDrawer(false);
      else dialog?.querySelector('[data-cancel], .btn-cancel, button')?.click();
      return true;
    }
    if (decision.action === 'navigate') {
      routeStack = routeStack.slice(0, routeStack.lastIndexOf(decision.route) + 1);
      navigate(decision.route);
      return true;
    }
    if (decision.action === 'toast-exit') {
      lastExitAt = Date.now();
      toast('再按一次返回退出');
      return true;
    }
    return false; // exit：交原生退到桌面（保状态）
  }
  globalThis.__saHandleBack = handleBack;

  // ---------- 键盘顶起：visualViewport -> --app-h（rAF 合并，评审 M16） ----------
  const vv = window.visualViewport;
  let viewportFrame = null;
  let lastAppH = 0;
  let kbOpen = false;
  function applyViewport() {
    if (viewportFrame !== null) return;
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = null;
      const h = Math.round(vv ? vv.height : window.innerHeight);
      // vv.scroll 在键盘动画/页面微滚时会连发，高度没真变就不写
      // --app-h，避免整壳逐帧重排（输入栏抖动/掉帧的来源之一）。
      if (Math.abs(h - lastAppH) >= 1) {
        lastAppH = h;
        root.style.setProperty('--app-h', `${h}px`);
        // body min-height 也读 --app-h（base.css），同步到 html
        // 免得键盘弹起时 body 比壳高、整页还能滚一截。
        document.documentElement.style.setProperty('--app-h', `${h}px`);
      }
      // 滞回：键盘动画中间帧高度在阈值附近晃，tabbar 不许闪烁
      // 开关（开 >120、关 <80，中间带保持原态）。
      const kbGap = window.innerHeight - h;
      if (!kbOpen && kbGap > 120) kbOpen = true;
      else if (kbOpen && kbGap < 80) kbOpen = false;
      root.classList.toggle('is-kb-open', kbOpen);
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
    // 形象单源（modules/avatar.js 经装配层进 store.assistant）：
    // 名字/副文案/头像以当前形象为准，themeMeta 只兜底主题默认。
    const meta = s.assistant
      ? { ...themeMeta(s.theme), name: s.assistant.name, sub: s.assistant.sub,
          subOff: s.assistant.subOff, avatarSrc: s.assistant.src,
          composerPh: `和${s.assistant.name}说点什么…` }
      : themeMeta(s.theme);
    // 聊天屏标题是她（chatFriend），不是全局当前形象（屏 02/36）。
    const chatFriend = s.route === 'chat' ? s.chatFriend : null;
    if (chatFriend) {
      meta.name = chatFriend.name;
      meta.avatarSrc = chatFriend.avatarSrc || meta.avatarSrc;
      meta.sub = chatFriend.sub || meta.sub;
      meta.subOff = chatFriend.subOff || meta.subOff;
    }
    if (!changed || changed.some(k => ['theme', 'online', 'assistant',
      'avatarState', 'route', 'chatFriend', 'chatPresence'].includes(k))) {
      if (avatar.getAttribute('src') !== meta.avatarSrc) avatar.src = meta.avatarSrc;
      avatar.alt = `${meta.name}头像`;
      if (!avatarStage) {
        try {
          avatarStage = mountAvatarStage(avatar, {
            src: meta.avatarSrc, state: 'idle', shape: 'circle', alt: '',
          });
        } catch { avatarStage = null; }
      } else {
        avatarStage.update({ src: meta.avatarSrc });
      }
      nameTx.textContent = meta.name;
      // 形象状态联动（A 方案工具层）：忙碌/需要确认/开心/失联时副标题
      // 说人话，待机回默认在线文案；离线仍不宣称在线。
      const AVATAR_SUB = {
        busy: '忙碌中 · 在帮你办后台的事', attention: '有事找你 · 等你确认',
        happy: '刚办完一件事', sorry: '有件事卡住了',
        offline: '和电脑失联了 · 先陪你聊', thinking: '思考中',
      };
      const avSub = AVATAR_SUB[s.avatarState];
      // 微信聊天面只有名字：在线态/生活状态不上顶栏（资料页人话里说）；
      // 仅忙碌/离线这类影响当下对话的状态以小字出现。
      subTx.textContent = s.route !== 'chat' ? ''
        : !s.online ? '离线 · 话先存本地'
        : (s.chatBusy ? '正在输入…' : (avSub && s.avatarState === 'attention' ? avSub : ''));
      avatar.dataset.state = s.avatarState || 'idle';
      dot.classList.toggle('is-off', !s.online);
      themeBtn.replaceChildren(icon(meta.toggleIcon));
      themeBtn.setAttribute('aria-label', meta.toggleLabel);
    }
    if (avatarStage && (!changed || changed.some(k =>
      ['chatBusy', 'chatSpeaking', 'avatarEvent', 'avatarExpression'].includes(k)))) {
      avatarStage.update({
        state: deriveAvatarState({
          busy: s.chatBusy, speaking: s.chatSpeaking, event: s.avatarEvent,
          expression: s.avatarExpression,
        }),
        speaking: !!s.chatSpeaking,
      });
    }
    if (!changed || changed.includes('route')) {
      root.dataset.route = s.route;
      if (tabBtns[s.route]) lastTabRoute = s.route;
      // 微信式顶栏：tab 屏标题居中（消息带未读总数）+ 右图标；
      // 二级屏返回+标题居中；聊天屏返回+她的名字+电话/更多。
      topbar.classList.toggle('is-home', s.route === 'home');
      topbar.classList.toggle('is-chat', s.route === 'chat');
      root.classList.toggle('is-chat', s.route === 'chat');
      const inChat = s.route === 'chat';
      const isTab = !!tabBtns[s.route];
      topbar.classList.toggle('is-tab', isTab);
      backBtn.hidden = subviewTitle === null && isTab;
      callBtn.hidden = moreBtn.hidden = !inChat;
      searchBtn.hidden = plusBtn.hidden = subviewTitle !== null || s.route !== 'home';
      addFriendBtn.hidden = subviewTitle !== null || s.route !== 'avatar';
      cameraBtn.hidden = s.route !== 'moments';
      drawerBtn.hidden = themeBtn.hidden = true;
      topSpacerL.hidden = subviewTitle !== null || !isTab;
      topSpacerR.hidden = subviewTitle !== null || !(s.route === 'discover' || s.route === 'me');
      const routeLabel = ROUTES.find(r => r.key === s.route)?.label || '';
      pageTitle.textContent = subviewTitle !== null ? subviewTitle
        : s.route === 'home' && s.unreadTotal > 0
        ? `${routeLabel}(${s.unreadTotal > 99 ? '99+' : s.unreadTotal})` : routeLabel;
      root.classList.toggle('is-touch-immersive', s.route === 'touch');
      root.classList.toggle('is-secondary', !isTab); // 二级页收底栏（微信式） // 互动页人物全屏：壳顶栏/底栏全收
      if (drawerOpen) setDrawer(false, { focus: false });
      // 转场方向感（C13）：按 tab 顺序判左右，往右的屏从右进、
      // 往左的从左进，手指方向与画面方向一致才灵动不晕。
      const dirCls = prevRoute && prevRoute !== s.route
        ? (ROUTE_KEYS.indexOf(s.route) > ROUTE_KEYS.indexOf(prevRoute)
          ? 'm-screen-enter--from-right' : 'm-screen-enter--from-left')
        : '';
      for (const r of ROUTES) {
        const on = r.key === s.route;
        const screen = screens[r.key];
        if (!screen) { /* 屏挂载点缺席不拖垮壳 */ }
        else if (on && screen.hidden) {
          screen.hidden = false;
          screen.classList.remove('m-screen-enter',
            'm-screen-enter--from-right', 'm-screen-enter--from-left');
          void screen.offsetWidth; // 重启动画（C13 m-* 单份）
          screen.classList.add('m-screen-enter');
          if (dirCls) screen.classList.add(dirCls);
          // 动画结束摘类：will-change 合成层不常驻（省显存/帧率）
          const onEnterEnd = (e) => {
            if (e.target !== screen) return; // 子元素动画冒泡不算
            screen.removeEventListener('animationend', onEnterEnd);
            screen.classList.remove('m-screen-enter',
              'm-screen-enter--from-right', 'm-screen-enter--from-left');
          };
          screen.addEventListener('animationend', onEnterEnd);
          screen.scrollTop = scrollSaved[r.key] || 0;
          refreshScrollFade(screen); // 内容异步装配后渐隐态对账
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
      // 输入栏只在聊天出现，其余屏给内容让位
      $('#composerMount').hidden = s.route !== 'chat'; // 桃白：输入栏只在聊天屏
      prevRoute = s.route;
    }
    if (!changed || changed.includes('counts') || changed.includes('unreadTotal')) {
      const c = s.counts || {};
      const homeBadge = tabBtns.home.badge;
      homeBadge.hidden = !(s.unreadTotal > 0);
      homeBadge.textContent = capBadge(s.unreadTotal || 0);
      tabBtns.home.btn.setAttribute('aria-label',
        s.unreadTotal > 0 ? `消息，${s.unreadTotal} 条未读` : '消息');
      // 发现红点：朋友圈有新动态只亮点，不计数不写谁（设计稿 05）
      const discBadge = tabBtns.discover.badge;
      discBadge.hidden = !(c.momentsUnread > 0);
      discBadge.textContent = '';
      discBadge.classList.add('is-dot');
      tabBtns.discover.btn.setAttribute('aria-label',
        c.momentsUnread > 0 ? '发现，朋友圈有新动态' : '发现');
      for (const r of ROUTES) {
        if (screenState[r.key] && screenState[r.key].status !== 'ready') renderPlaceholder(r.key);
      }
    }
    if (changed && changed.includes('unreadTotal') && s.route === 'home') {
      pageTitle.textContent = s.unreadTotal > 0
        ? `消息(${s.unreadTotal > 99 ? '99+' : s.unreadTotal})` : '消息';
    }
    if (!changed || changed.some(k => ['route', 'llmConfigured', 'llmSavedConfigured', 'privateMode', 'modelName', 'online', 'embed', 'syncConfigured', 'writePause'].includes(k))) {
      renderModebar(s);
    }
    if (!changed || changed.some(k => ['theme', 'online', 'counts', 'llmConfigured', 'llmSavedConfigured', 'privateMode', 'modelName', 'embed', 'syncConfigured', 'connectState', 'assistant'].includes(k))) {
      drawerCtl.render(s);
    }
  }
  const unsubscribe = store.subscribe(render);

  // 初始路由：hash 优先（深链/刷新恢复），无 hash 落首页并补 hash
  const initial = routeFromHash();
  if (initial && initial !== store.get().route) {
    store.set({ route: initial, chatFriendId: parseRouteHash(location.hash).friendId });
  } else if (!initial) history.replaceState(null, '', `#/${store.get().route}`);
  render(store.get(), null);

  let lastUpdateSig = '';
  return {
    update() {
      // 浅比较早退（R2）：store 相关字段签名不变不全量 render
      const s = store.get();
      const sig = JSON.stringify([s.route, s.theme, s.online, s.llmConfigured,
        s.llmSavedConfigured, s.privateMode,
        s.modelName, s.syncConfigured, s.connectState, s.embed, s.counts, s.writePause,
        s.assistant?.name, s.assistant?.src]);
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
      // destroy 拆壳自有 DOM（顶栏/抽屉/状态条/tabbar），不留孤儿节点；
      // 各屏组件 DOM 归装配层各自 destroy，壳不越权清屏内容。
      topbar.remove();
      drawerCtl.destroy();
      modebar.remove();
      tabbar.remove();
    },
  };
}
