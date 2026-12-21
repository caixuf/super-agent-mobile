// C03 首页 — hero / 引导气泡 / 快捷 chips / 四宫格真数据卡 / 猜你想问。
// 契约: docs/frontend-components-contract.md §3 C03。
// 红线: 无真数据源的天气/穿搭/音乐卡一律不出现; 卡片数字只来自 props.counts
// (C02 store 真计数); chips 点击发送完整文案, 禁止正则剥字。
// 颜色/间距/圆角/字号只引用 C01 token 变量, 本文件与 home.css 无硬编码色值。
// 所有动态文本走 textContent; innerHTML 仅用于下方静态 SVG 图标串(无用户数据)。

// M4 收敛：图标走 C14 primitives 单份，不再私造图标集。
import { el, iconEl, greetingForHour as greetingShared } from './primitives.js';

const ICON_ALIAS = {
  cal: 'calendar', spark: 'sparkles', chev: 'chevron-right', alert: 'alert-triangle',
};

function icon(name, cls) {
  return iconEl(ICON_ALIAS[name] || name, { size: 24, className: cls || '' });
}

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

// 按真实时段问候（共享单份，warm=亲昵后缀）；props.greeting 传入时以传入为准。
export function greetingForHour(h) { return greetingShared(h, true); }

export function dateLabelFor(d) {
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
}

const THEME_COPY = {
  xiaotao: {
    name: '小桃',
    sub: '今天也要一起把生活\n变得更美好哦～',
    heroSrc: 'assets/xiaotao-card-crop.jpg',
    avatarSrc: 'assets/xiaotao-avatar.jpg',
  },
  nova: {
    name: 'Nova',
    sub: '你的星际智能助手\n陪你探索、记住、推进',
    heroSrc: 'assets/nova-hero-crop.jpg',
    avatarSrc: 'assets/nova-avatar.jpg',
  },
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function normalize(props) {
  const p = props || {};
  const theme = p.theme === 'nova' ? 'nova' : 'xiaotao';
  const c = p.counts || {};
  const counts = {
    memoryActive: num(c.memoryActive),
    memoryCandidate: num(c.memoryCandidate),
    tasksOpen: num(c.tasksOpen),
    tasksOverdue: num(c.tasksOverdue),
  };
  counts.needYou = c.needYou == null
    ? counts.memoryCandidate + counts.tasksOverdue
    : num(c.needYou);
  const now = p.now instanceof Date ? p.now : new Date();
  return {
    theme,
    copy: THEME_COPY[theme],
    greeting: typeof p.greeting === 'string' && p.greeting ? p.greeting : greetingForHour(now.getHours()),
    dateLabel: typeof p.dateLabel === 'string' && p.dateLabel ? p.dateLabel : dateLabelFor(now),
    counts,
    llmConfigured: !!p.llmConfigured,
    llmSavedConfigured: !!p.llmSavedConfigured,
    privateMode: !!p.privateMode,
    modelName: typeof p.modelName === 'string' && p.modelName ? p.modelName : null,
    online: p.online !== false,
    state: ['loading', 'error'].includes(p.state) ? p.state : 'ready',
    error: typeof p.error === 'string' && p.error ? p.error : '首页数据没读出来，本地记忆和待办都还在。',
    heroSrc: p.heroSrc || THEME_COPY[theme].heroSrc,
    avatarSrc: p.avatarSrc || THEME_COPY[theme].avatarSrc,
    onAsk: typeof p.onAsk === 'function' ? p.onAsk : () => {},
    onGoto: typeof p.onGoto === 'function' ? p.onGoto : () => {},
    onRetry: typeof p.onRetry === 'function' ? p.onRetry : null,
  };
}

// 快捷 chips: 只放真能做的事(陪聊/安排/回忆/晚安), 无天气/音乐假入口。
// label 是展示文案, ask 是点击发送的完整文案, 两者分离, 不剥字。
const QUICK_CHIPS = [
  { icon: 'chat', label: '陪我聊聊', ask: '陪我聊聊今天吧' },
  { icon: 'cal', label: '安排今天', ask: '帮我安排一下今天的事情' },
  { icon: 'brain', label: '你记住了什么', ask: '你都记住了我的什么？' },
  { icon: 'moon', label: '晚安', ask: '晚安' },
];

// 猜你想问: 由真状态推导, 不编造。优先处理「需要你」, 其次未配置/空记忆。
function guessItems(p) {
  const { counts } = p;
  const items = [];
  if (counts.memoryCandidate > 0) {
    items.push({ label: `${counts.memoryCandidate} 条记忆等你确认`, goto: 'memory' });
  }
  if (counts.tasksOverdue > 0) {
    items.push({ label: `${counts.tasksOverdue} 条待办已逾期，去看看`, goto: 'tasks' });
  }
  if (!p.llmConfigured && !p.llmSavedConfigured) {
    items.push({ label: '配置模型 API，就能真聊真记', goto: 'me' });
  } else if (p.privateMode && p.llmSavedConfigured) {
    items.push({ label: '模型已配置 · 私密模式暂停远程，去处理', goto: 'me' });
  }
  if (counts.memoryActive === 0 && counts.memoryCandidate === 0) {
    items.push({ label: '告诉我一件你的事，我会记住', ask: '我想让你记住一件事' });
  }
  if (counts.tasksOpen === 0 && counts.tasksOverdue === 0) {
    items.push({ label: '加一条今天的待办', goto: 'tasks' });
  }
  if (items.length < 3) items.push({ label: '今天有什么值得期待的？', ask: '今天有什么值得期待的？' });
  if (items.length < 3) items.push({ label: '帮我复盘一下最近记的事', ask: '帮我复盘一下最近记的事' });
  return items.slice(0, 3);
}

function bubbleText(p) {
  // 错误态计数不可信, 气泡不报数, 只说可恢复路径。
  if (p.state === 'error') return '先别慌，本地记忆和待办都还在。点下面重试，或者先陪我聊聊～';
  const { counts } = p;
  if (counts.needYou > 0) {
    const parts = [];
    if (counts.memoryCandidate > 0) parts.push(`${counts.memoryCandidate} 条记忆等你确认`);
    if (counts.tasksOverdue > 0) parts.push(`${counts.tasksOverdue} 条待办已逾期`);
    // needYou 还含秘书/主机待确认等来源, 差额明说, 总数与分项必须对得上。
    const rest = counts.needYou - counts.memoryCandidate - counts.tasksOverdue;
    if (rest > 0) parts.push(`${rest} 件其它待确认`);
    return `有 ${counts.needYou} 件事需要你：${parts.join('、')}。点下面卡片就能处理哦～`;
  }
  if (p.privateMode && p.llmSavedConfigured && counts.memoryActive === 0) {
    return '模型已配置，私密模式暂停远程与记忆写入；关掉私密模式后就能真聊真记。';
  }
  if (counts.memoryActive === 0) {
    return '有什么想让我帮忙的吗？跟我说一句「记住我喜欢…」，我会存进手机本地记忆哦～';
  }
  if (p.privateMode && p.llmSavedConfigured) {
    return `模型已配置，私密模式暂停远程与记忆写入；我记住了 ${counts.memoryActive} 件事，已有记忆照常可查。`;
  }
  if (!p.llmConfigured && !p.llmSavedConfigured) {
    return `我已经记住了 ${counts.memoryActive} 件事。填好模型 API，就能真聊、也能自动帮你记新事哦～`;
  }
  return `我记住了 ${counts.memoryActive} 件事，今天想聊点什么，或者让我帮你安排日程？`;
}

function cards(p) {
  const { counts } = p;
  return [
    {
      key: 'tasks', icon: 'cal', goto: 'tasks', title: '今日待办',
      value: String(counts.tasksOpen), unit: '件未完成',
      sub: counts.tasksOverdue > 0
        ? `其中 ${counts.tasksOverdue} 件已逾期`
        : counts.tasksOpen > 0 ? '一件件来，不着急' : '暂无待办，去加一条',
      tone: counts.tasksOverdue > 0 ? 'warn' : '',
    },
    {
      key: 'memory', icon: 'brain', goto: 'memory', title: '我的记忆',
      value: String(counts.memoryActive), unit: '条已记住',
      sub: counts.memoryCandidate > 0 ? `${counts.memoryCandidate} 条待确认` : '只存本机，不出手机',
      badge: counts.memoryCandidate,
    },
    {
      key: 'model', icon: 'spark',
      goto: p.llmConfigured && !p.privateMode ? 'chat' : 'me', title: '模型状态',
      value: p.llmConfigured || p.llmSavedConfigured ? '已配置' : '未配置', unit: '',
      sub: p.privateMode && p.llmSavedConfigured
        ? '私密模式暂停远程与记忆写入'
        : p.llmConfigured
          ? (p.modelName ? p.modelName : '可以真聊真记')
          : p.llmSavedConfigured ? '当前未生效，点开检查'
            : '填好自己的 API 就能真聊',
      tone: p.privateMode && p.llmSavedConfigured ? 'warn'
        : p.llmConfigured ? 'ok' : 'warn',
    },
    {
      key: 'need', icon: 'bell', goto: 'tasks', title: '需要你',
      value: String(counts.needYou), unit: '件事',
      sub: counts.needYou > 0 ? '点开逐件处理' : '暂无待确认事项',
      // 不叠角标: 候选记忆已在「我的记忆」卡角标计过一次, 这里大数字即总数,
      // 再叠一枚同数角标是重复计数(R1 P1)。
      tone: counts.needYou > 0 ? 'warn' : '',
    },
  ];
}

export function mountHome(root, props) {
  if (!root) throw new Error('mountHome: 挂载点不存在');
  let p = normalize(props);
  let destroyed = false;

  root.classList.add('home');

  function chip(item, kind) {
    const b = el('button', 'home-chip');
    b.type = 'button';
    b.dataset.action = kind;
    if (item.ask) b.dataset.ask = item.ask;
    if (item.goto) b.dataset.goto = item.goto;
    if (item.icon) b.append(icon(item.icon, 'home-chip__ic'));
    b.append(el('span', '', item.label));
    return b;
  }

  function hero() {
    const sec = el('section', 'home-hero');
    sec.setAttribute('aria-label', '问候');
    const glow = el('div', 'home-hero__glow');
    glow.setAttribute('aria-hidden', 'true');
    sec.append(glow);

    const img = el('img', 'home-hero__img');
    img.src = p.heroSrc;
    img.alt = '';
    img.decoding = 'async';
    img.fetchPriority = 'high';
    // 图片加载失败优雅缺席: 只留渐变光晕, 不出现破图图标。
    img.addEventListener('error', () => img.remove(), { once: true });
    sec.append(img);

    const text = el('div', 'home-hero__text');
    const h = el('h1', 'home-hero__title');
    h.append(document.createTextNode(`${p.greeting}，`));
    h.append(el('br'));
    // 英文名空格口径（R9 P3，与秘书屏 nameGap 同一规则）：英文名
    // 前加空格（我是 Nova），中文名不加（我是小桃），一处收口不各写各的。
    const nameGap = /^[A-Za-z]/.test(p.copy.name) ? ' ' : '';
    h.append(document.createTextNode(`我是${nameGap}`));
    // 名字+爱心不拆行(原爱心孤行, R1 C03)
    const nameWrap = el('span', 'home-hero__name-wrap');
    nameWrap.append(el('em', 'home-hero__name', p.copy.name));
    nameWrap.append(icon('heart', 'home-hero__heart'));
    h.append(nameWrap);
    text.append(h);
    text.append(el('p', 'home-hero__sub', p.copy.sub));
    const date = el('span', 'home-hero__date');
    date.append(icon('cal', 'home-hero__date-ic'));
    date.append(el('span', '', p.dateLabel));
    text.append(date);
    sec.append(text);
    return sec;
  }

  function bubble() {
    const row = el('div', 'home-bubble-row');
    const img = el('img', 'home-bubble__avatar');
    img.src = p.avatarSrc;
    img.alt = '';
    img.width = 40;
    img.height = 40;
    img.decoding = 'async';
    img.addEventListener('error', () => img.remove(), { once: true });
    row.append(img);
    row.append(el('p', 'home-bubble', bubbleText(p)));
    return row;
  }

  function skeleton() {
    const wrap = el('div', 'home-skel');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.append(el('div', 'home-skel__hero'));
    wrap.append(el('div', 'home-skel__bubble'));
    const chips = el('div', 'home-skel__chips');
    for (let i = 0; i < 4; i++) chips.append(el('div', 'home-skel__chip'));
    wrap.append(chips);
    const grid = el('div', 'home-skel__grid');
    for (let i = 0; i < 4; i++) grid.append(el('div', 'home-skel__card'));
    wrap.append(grid);
    return wrap;
  }

  function errorPanel() {
    const sec = el('section', 'home-error');
    sec.setAttribute('role', 'alert');
    sec.append(icon('alert', 'home-error__ic'));
    const body = el('div', 'home-error__body');
    body.append(el('b', '', '首页数据没读出来'));
    body.append(el('p', '', p.error));
    sec.append(body);
    if (p.onRetry) {
      const b = el('button', 'home-error__retry');
      b.type = 'button';
      b.dataset.action = 'retry';
      b.append(icon('refresh', 'home-chip__ic'));
      b.append(el('span', '', '重试'));
      sec.append(b);
    }
    return sec;
  }

  function cardGrid() {
    const sec = el('section', 'home-grid');
    sec.setAttribute('aria-label', '真数据概览');
    for (const c of cards(p)) {
      const b = el('button', `home-card${c.tone ? ` home-card--${c.tone}` : ''}`);
      b.type = 'button';
      b.dataset.action = 'card';
      b.dataset.goto = c.goto;
      b.dataset.key = c.key;
      b.setAttribute('aria-label', `${c.title}：${c.value}${c.unit}，${c.sub}`);
      const head = el('span', 'home-card__head');
      const ic = el('span', 'home-card__ic');
      ic.append(icon(c.icon, 'home-card__svg'));
      if (c.badge > 0) {
        const badge = el('i', 'home-card__badge', c.badge > 99 ? '99+' : String(c.badge));
        badge.setAttribute('aria-hidden', 'true');
        ic.append(badge);
      }
      head.append(ic);
      head.append(el('span', 'home-card__title', c.title));
      head.append(icon('chev', 'home-card__chev'));
      b.append(head);
      const val = el('span', 'home-card__value');
      val.append(el('strong', '', c.value));
      if (c.unit) val.append(el('small', '', c.unit));
      b.append(val);
      b.append(el('span', 'home-card__sub', c.sub));
      sec.append(b);
    }
    return sec;
  }

  function render() {
    // update 重渲染时保留焦点位置(按 data-key / 文案找回), 不抢用户操作。
    const active = document.activeElement;
    const focusKey = active && root.contains(active)
      ? (active.dataset.key || active.dataset.ask || active.dataset.goto || '')
      : '';

    // classList 增删主题类，不覆盖壳层 .screen 等既有类（集成裁决）
    root.classList.add('home');
    root.classList.toggle('home--nova', p.theme === 'nova');
    root.classList.toggle('home--xiaotao', p.theme !== 'nova');
    root.setAttribute('aria-busy', p.state === 'loading' ? 'true' : 'false');
    root.replaceChildren();

    if (p.state === 'loading') {
      const sr = el('p', 'home-sr', '正在读取本地数据…');
      sr.setAttribute('role', 'status');
      root.append(sr, skeleton());
      return;
    }

    root.append(hero(), bubble());

    // 离线提示只留壳层 modeBar 一处（R2 P1-4 去重），首页不再叠横幅。
    const chips = el('div', 'home-chips');
    chips.setAttribute('aria-label', '快捷提问');
    for (const item of QUICK_CHIPS) chips.append(chip(item, 'ask'));
    root.append(chips);

    if (p.state === 'error') {
      root.append(errorPanel());
    } else {
      root.append(cardGrid());
      const guessHead = el('h2', 'home-guess-h');
      guessHead.append(icon('spark', 'home-guess-h__ic'));
      guessHead.append(el('span', '', '猜你想问'));
      root.append(guessHead);
      const guess = el('div', 'home-chips home-chips--guess');
      guess.setAttribute('aria-label', '猜你想问');
      for (const item of guessItems(p)) guess.append(chip(item, item.goto ? 'goto' : 'ask'));
      root.append(guess);
    }

    root.append(el('p', 'home-foot', '记忆与待办都存在这台手机里，不出手机。'));

    if (focusKey) {
      const next = [...root.querySelectorAll('button')].find(
        (b) => b.dataset.key === focusKey || b.dataset.ask === focusKey || b.dataset.goto === focusKey,
      );
      if (next) next.focus({ preventScroll: true });
    }
  }

  function onClick(e) {
    const b = e.target.closest('button[data-action]');
    if (!b || !root.contains(b)) return;
    if (b.dataset.action === 'retry') { p.onRetry?.(); return; }
    if (b.dataset.ask) { p.onAsk(b.dataset.ask); return; }
    if (b.dataset.goto) p.onGoto(b.dataset.goto);
  }

  root.addEventListener('click', onClick);
  render();

  return {
    update(nextProps) {
      if (destroyed) return;
      const prev = p;
      const next = normalize({ ...props, ...nextProps });
      props = { ...props, ...nextProps };
      p = next;
      // 浅比较早退：数据面与回调都没变就不重建 hero/卡片（M3）。
      const sig = (x) => JSON.stringify({
        theme: x.theme, greeting: x.greeting, dateLabel: x.dateLabel,
        counts: x.counts, llmConfigured: x.llmConfigured,
        llmSavedConfigured: x.llmSavedConfigured, privateMode: x.privateMode,
        modelName: x.modelName,
        online: x.online, state: x.state, error: x.error,
        heroSrc: x.heroSrc, avatarSrc: x.avatarSrc,
      });
      if (sig(next) === sig(prev)
        && next.onAsk === prev.onAsk && next.onGoto === prev.onGoto
        && next.onRetry === prev.onRetry) return;
      render();
    },
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      root.replaceChildren();
      root.classList.remove('home', 'home--xiaotao', 'home--nova');
    },
  };
}
