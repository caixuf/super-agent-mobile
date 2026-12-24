// C02 抽屉件（契约 §9.2，R16 集成收口抽件）：左侧抽屉 DOM 装配 /
// renderDrawer 分区渲染（状态/功能/快捷提问/隐私脚注）/ QUICK_ASKS /
// Tab 焦点陷阱。容器 app-shell.js 保留 drawerOpen 状态、setDrawer
// 焦点救援口径与 navigate/onAsk/onMenuAction/onThemeToggle 回调
// 注入；本件只读 store 快照渲染、动作经回调上抛，不直改路由/store。
// 样式共享父件 app-shell.css（smoke SUBMODULES 豁免，照
// connect-sections 先例）。
import { iconEl as icon, el, bindScrollFade, refreshScrollFade } from './primitives.js';

export function createAppShellDrawer({
  root, themeMeta, capBadge, isOpen, requestClose,
  onThemeToggle, onMenuAction, onAsk, navigate,
}) {
  // ---------- 左侧抽屉（308px）：状态 / 功能 / 快捷提问 / 隐私脚注 ----------
  const scrim = el('div', 'app-shell__scrim');
  scrim.setAttribute('aria-hidden', 'true');
  const drawer = el('aside', 'app-shell__drawer');
  drawer.id = 'appDrawer';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-modal', 'true');
  drawer.setAttribute('aria-label', '侧边栏');
  drawer.setAttribute('aria-hidden', 'true');
  const drawerHead = el('div', 'app-shell__drawer-head');
  const drawerAvatar = el('img', 'app-shell__drawer-avatar');
  drawerAvatar.alt = ''; drawerAvatar.width = 52; drawerAvatar.height = 52;
  const drawerWho = el('div', 'app-shell__who');
  const drawerNameRow = el('div', 'app-shell__name');
  const drawerNameTx = el('span');
  const drawerVbadge = el('span', 'app-shell__vbadge');
  drawerVbadge.setAttribute('role', 'img');
  drawerVbadge.setAttribute('aria-label', '本地独立运行');
  drawerVbadge.append(icon('check'));
  drawerNameRow.append(drawerNameTx, drawerVbadge);
  const drawerSubRow = el('div', 'app-shell__sub');
  const drawerDot = el('i', 'app-shell__dot'); drawerDot.setAttribute('aria-hidden', 'true');
  const drawerSubTx = el('span');
  drawerSubRow.append(drawerDot, drawerSubTx);
  drawerWho.append(drawerNameRow, drawerSubRow);
  const drawerClose = el('button', 'app-shell__iconbtn app-shell__drawer-close m-press-icon');
  drawerClose.type = 'button';
  drawerClose.setAttribute('aria-label', '关闭侧边栏');
  drawerClose.append(icon('x'));
  drawerHead.append(drawerAvatar, drawerWho, drawerClose);
  const drawerBody = el('div', 'app-shell__drawer-body');
  drawer.append(drawerHead, drawerBody);
  root.append(scrim, drawer);
  // 抽屉滚动容器与首页屏同口径：滚动条三件套（app-shell.css）+ 边缘渐隐。
  bindScrollFade(drawerBody, 'y');

  drawerClose.addEventListener('click', () => requestClose());
  scrim.addEventListener('click', () => requestClose());
  // 焦点管理：Esc 关闭回抽屉钮；Tab 在抽屉内循环不漏到被遮住的屏。
  drawer.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); requestClose(); return; }
    if (e.key !== 'Tab') return;
    const focusables = [...drawer.querySelectorAll('button')];
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  });

  // 快捷提问：只放真能做的事(陪聊/安排/回忆/晚安)，点击发送完整文案。
  const QUICK_ASKS = [
    { icon: 'chat', label: '陪我聊聊', ask: '陪我聊聊今天吧' },
    { icon: 'calendar', label: '安排今天', ask: '帮我安排一下今天的事情' },
    { icon: 'brain', label: '你记住了什么', ask: '你都记住了我的什么？' },
    { icon: 'moon', label: '晚安', ask: '晚安' },
  ];

  let drawerSig = '';
  function renderDrawer(s) {
    const meta = s.assistant
      ? { ...themeMeta(s.theme), name: s.assistant.name, sub: s.assistant.sub,
          subOff: s.assistant.subOff, avatarSrc: s.assistant.src }
      : themeMeta(s.theme);
    const c = s.counts || {};
    const privateSaved = !!s.llmSavedConfigured && !!s.privateMode;
    // 副文案与 pill 去重（R16 体验 P3-3）：pill 说状态，副文案只说
    // 补充信息（暂停范围/去处/兜底方式），不复读状态词；同时压短
    // 到抽屉行宽内不靠省略号截断（320 宽副文案可用约 89px）。
    const modelRow = privateSaved
      ? { sub: `${s.modelName || '已配置'} · 远程与写入暂停`, pill: ['私密暂停', 'warn'], goto: 'me' }
      : s.llmConfigured
        ? { sub: `${s.modelName || '已配置'} · 已配置`, pill: ['正常', 'ok'], goto: 'chat' }
        : s.llmSavedConfigured
          ? { sub: '已保存 · 点开检查', pill: ['未生效', 'warn'], goto: 'me' }
          : { sub: '填自己的 API', pill: ['未配置', 'warn'], goto: 'me' };
    const embedRow = s.embed?.ready
      ? { sub: '只存本机，不出手机', pill: ['就绪', 'ok'] }
      : s.embed?.error
        ? { sub: '关键词兜底中', pill: ['降级', 'warn'] }
        : { sub: '语义模型加载中…', pill: null };
    const hostRow = s.connectState === 'connected'
      ? { sub: '可选增强，点开管理', pill: ['已连接', 'ok'] }
      : s.syncConfigured
        ? { sub: '已配置 · 未连接', pill: null }
        : { sub: '未连接 · 可选增强', pill: null };
    const groups = [
      ['状态', [
        { key: 'model', icon: 'sparkles', title: '模型状态', ...modelRow },
        { key: 'embed', icon: 'brain', title: '本地语义记忆', goto: 'memory', ...embedRow },
        { key: 'host', icon: 'server', title: '连接主机', goto: 'connect', ...hostRow },
        {
          key: 'memory', icon: 'heart', title: '我的记忆', goto: 'memory',
          sub: `${c.memoryActive || 0} 条已记住${c.memoryCandidate > 0 ? ` · ${c.memoryCandidate} 条待确认` : ''}`,
          badge: c.memoryCandidate || 0,
        },
      ]],
      ['功能', [
        { key: 'avatar', icon: 'sparkles', title: '换个形象',
          sub: c.proactiveUnread > 0 ? `她主动找了你 ${c.proactiveUnread} 次还没看` : `当前 · ${meta.name}`,
          goto: 'avatar', badge: c.proactiveUnread || 0 },
        { key: 'moments', icon: 'image', title: '她的朋友圈', sub: c.momentsUnread > 0 ? `她发了 ${c.momentsUnread} 条新动态` : '她发的日常 · 只属于你们俩', goto: 'moments', badge: c.momentsUnread || 0 },
        { key: 'secretary', icon: 'bell', title: '贴身秘书', sub: '提醒与捕获', goto: 'secretary' },
        { key: 'settings', icon: 'sliders', title: '模型与同步设置', sub: 'API · 私密模式 · 备份', action: 'settings' },
        {
          key: 'theme', icon: meta.toggleIcon,
          title: s.theme === 'nova' ? '切换粉白皮肤' : '切换深空皮肤',
          sub: `当前皮肤 · ${s.theme === 'nova' ? '深空酒红' : '粉白'} · 不换形象`,
          action: 'theme',
        },
        { key: 'about', icon: 'info', title: '关于本地记忆', sub: '数据存在哪里、怎么删', action: 'about' },
        // 原「···」菜单的清空对话并入功能组，不因删菜单丢入口。
        { key: 'clear-chat', icon: 'trash', title: '清空对话记录', sub: '只清对话，不动记忆与待办', action: 'clear-chat' },
      ]],
    ];
    const sig = JSON.stringify([s.theme, s.online, meta.name, meta.avatarSrc, groups]);
    if (sig === drawerSig) return; // 签名不变不重建，保住焦点与滚动位置
    drawerSig = sig;
    if (drawerAvatar.getAttribute('src') !== meta.avatarSrc) drawerAvatar.src = meta.avatarSrc;
    drawerAvatar.alt = `${meta.name}头像`;
    drawerNameTx.textContent = meta.name;
    drawerSubTx.textContent = s.online ? meta.sub : meta.subOff;
    drawerDot.classList.toggle('is-off', !s.online);

    // 重建时保住抽屉内焦点（按 data-key 找回），切主题不把焦点丢出抽屉。
    const active = document.activeElement;
    const focusKey = isOpen() && active && drawerBody.contains(active)
      ? (active.dataset.key || '') : '';

    drawerBody.replaceChildren();
    for (const [groupLabel, rows] of groups) {
      drawerBody.append(el('h2', 'app-shell__drawer-h', groupLabel));
      const face = el('div', 'app-shell__drawer-group');
      for (const r of rows) {
        const b = el('button', 'app-shell__drawer-row');
        b.type = 'button';
        b.dataset.key = r.key;
        b.setAttribute('aria-label', `${r.title}：${r.sub}${r.pill ? `，${r.pill[0]}` : ''}`);
        const ic = el('span', 'app-shell__drawer-ic');
        ic.append(icon(r.icon));
        b.append(ic);
        const body = el('span', 'app-shell__drawer-rowbody');
        body.append(el('span', 'app-shell__drawer-rowtitle', r.title));
        body.append(el('span', 'app-shell__drawer-rowsub', r.sub));
        b.append(body);
        if (r.pill) {
          const pill = el('span', `app-shell__drawer-pill is-${r.pill[1]}`);
          pill.append(el('i', 'app-shell__drawer-pilldot'), el('span', '', r.pill[0]));
          b.append(pill);
        }
        if (r.badge > 0) {
          const badge = el('i', 'app-shell__drawer-badge', capBadge(r.badge));
          badge.setAttribute('aria-hidden', 'true');
          b.append(badge);
        }
        b.append(icon('chevron-right', 'app-shell__drawer-chev'));
        b.addEventListener('click', () => {
          if (r.action === 'theme') { onThemeToggle(); return; } // 切主题抽屉不关，即时看效果
          requestClose({ focus: false });
          if (r.action) onMenuAction(r.action);
          else if (r.goto) navigate(r.goto);
        });
        face.append(b);
      }
      drawerBody.append(face);
    }
    drawerBody.append(el('h2', 'app-shell__drawer-h', '快捷提问'));
    const chips = el('div', 'app-shell__drawer-chips');
    for (const q of QUICK_ASKS) {
      const b = el('button', 'app-shell__drawer-chip m-press');
      b.type = 'button';
      b.dataset.key = `ask:${q.ask}`;
      b.append(icon(q.icon), el('span', '', q.label));
      b.addEventListener('click', () => { requestClose({ focus: false }); onAsk(q.ask); });
      chips.append(b);
    }
    drawerBody.append(chips);
    drawerBody.append(el('p', 'app-shell__drawer-foot',
      '记忆与待办都存在这台手机里，不出手机。'));
    refreshScrollFade(drawerBody);
    if (focusKey) {
      const next = [...drawerBody.querySelectorAll('button')]
        .find((b) => b.dataset.key === focusKey);
      if (next) next.focus({ preventScroll: true });
    }
  }

  return {
    scrim, drawer, closeBtn: drawerClose, render: renderDrawer,
    destroy() { scrim.remove(); drawer.remove(); },
  };
}
