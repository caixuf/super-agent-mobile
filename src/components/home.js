// C03 首页 B 版压缩（2026-12-21 用户拍板采纳，report/home-density-ab/）：
// 首屏只留助理形象+问候+日期、一句今日总结、「今天」一张面两行
// （需要你/今日待办）；抽屉钮+主题钮在壳顶栏，输入栏+tabbar 在壳 footer。
// 次要信息（模型状态/记忆条数/连接/功能入口/快捷提问）全进壳左侧抽屉
// （app-shell），猜你想问删除。异常态（离线/未配置/私密暂停/语义降级）
// 由壳顶部细提示明说、正常零占屏，首页不重复报状态。
// 契约: docs/frontend-components-contract.md §3 C03。
// 红线: 无真数据源的天气/穿搭/音乐卡一律不出现; 数字只来自 props.counts
// (C02 store 真计数)。颜色/间距/圆角/字号只引用 C01 token 变量。
// 所有动态文本走 textContent; innerHTML 仅用于静态 SVG 图标串(无用户数据)。

import { el, iconEl, greetingForHour as greetingShared } from './primitives.js';
import { mountAvatarStage, AVATAR_STATES } from './avatar-stage.js';
import {
  SCENE_IDS, resolveScene, nextSceneOverride, sceneLabel,
  readSceneOverride, writeSceneOverride,
} from '../modules/expression.js';
import { lifeNowFor, dailyMoodFor } from '../modules/alive.js';
import { searchIndex as runSearch, formatMessageTime } from '../modules/conversations.js';

const ICON_ALIAS = {
  cal: 'calendar', chev: 'chevron-right', alert: 'alert-triangle',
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
  },
  nova: {
    name: '澜姐',
    sub: '有我在，事情一件件\n安顿好，你只管点头',
    heroSrc: 'assets/presets/lanjie-candidate-hero.jpg',
  },
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// 腮红锚点按形象脸位（评审：通用百分比在澜姐图上错位到头发）
const FACE_ANCHORS = {
  xiaotao: { top: 36, left: 14, right: 14, intensity: 1 },
  lanjie: { top: 30, left: 30, right: 4, intensity: 0.45 },
  shuangxu: { top: 32, left: 20, right: 10, intensity: 0.4 },
  nuanjie: { top: 34, left: 16, right: 12, intensity: 0.7 },
  'tu-er': { top: 36, left: 14, right: 14, intensity: 1 },
  'xiao-emo': { top: 34, left: 16, right: 12, intensity: 0.8 },
  qingchun: { top: 35, left: 15, right: 13, intensity: 0.85 },
  tangtang: { top: 30, left: 18, right: 10, intensity: 0.9 },
};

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
  // 总数与分项必须对得上（R16 P3）：传入 needYou 小于分项和
  // （候选+逾期）时取分项和为下限，不报「需要你 1 件事 /
  // 3 条等确认 · 2 条逾期」的负差额账；大于分项和的差额在
  // todayRows 明说「其它待确认」。
  counts.momentsUnread = num(c.momentsUnread);
  counts.needYou = Math.max(
    c.needYou == null
      ? counts.memoryCandidate + counts.tasksOverdue
      : num(c.needYou),
    counts.memoryCandidate + counts.tasksOverdue);
  const now = p.now instanceof Date ? p.now : new Date();
  // 形象单源覆盖（modules/avatar.js 经装配层 props.assistant）：
    // 名字/副文案/形象图随当前预设或自定义图走，缺省回落主题文案。
  const asst = p.assistant && typeof p.assistant === 'object' ? p.assistant : null;
  const copy = asst?.name
    ? { name: asst.name, sub: asst.homeSub || THEME_COPY[theme].sub,
        heroSrc: asst.heroSrc || asst.src || THEME_COPY[theme].heroSrc }
    : THEME_COPY[theme];
  return {
    theme,
    copy,
    stageSrc: copy.heroSrc, // arch 沉浸大图用 hero 图，头像方裁图会怼脸
    stageVideo: asst?.liveSrc || '',
    animate: p.animate !== false,
    stageState: AVATAR_STATES.includes(p.stageState) ? p.stageState : 'idle',
    stageSpeaking: !!p.stageSpeaking,
    // 时间场景（muse-talk 机制）：默认跟随真实时间昼/黄昏/夜，
    // 手动覆盖存本地（日期旁小钮循环切）；props.scene 可注入定版。
    sceneOverride: ['auto', ...SCENE_IDS].includes(p.sceneOverride)
      ? p.sceneOverride
      : readSceneOverride(globalThis.localStorage),
    scene: SCENE_IDS.includes(p.scene)
      ? p.scene
      : resolveScene({
        hour: now.getHours(),
        override: ['auto', ...SCENE_IDS].includes(p.sceneOverride)
          ? p.sceneOverride
          : readSceneOverride(globalThis.localStorage),
      }),
    greeting: typeof p.greeting === 'string' && p.greeting ? p.greeting : greetingForHour(now.getHours()),
    intimacyMode: p.intimacy === 'companion' ? 'companion' : 'assistant',
    personaGreeting: asst?.greeting || '',
    intimacyView: asst?.intimacyView || null,
    dateLabel: typeof p.dateLabel === 'string' && p.dateLabel ? p.dateLabel : dateLabelFor(now),
    counts,
    state: ['loading', 'error'].includes(p.state) ? p.state : 'ready',
    error: typeof p.error === 'string' && p.error ? p.error : '首页数据没读出来，本地记忆和待办都还在。',
    heroSrc: p.heroSrc || copy.heroSrc,
    avatarSrc: asst?.src || copy.heroSrc,
    online: p.online !== false,
    onGoto: typeof p.onGoto === 'function' ? p.onGoto : () => {},
    onRetry: typeof p.onRetry === 'function' ? p.onRetry : null,
    onAvatarTap: typeof p.onAvatarTap === 'function' ? p.onAvatarTap : null,
    assistantId: asst?.presetId || '',
    // 多形象会话行 + 真搜索索引（装配层喂真源；缺省回落单行旧口径）
    conversations: Array.isArray(p.conversations) ? p.conversations : [],
    searchEntries: Array.isArray(p.searchIndex) ? p.searchIndex : [],
    privateMode: !!p.privateMode,
    onOpenConversation: typeof p.onOpenConversation === 'function' ? p.onOpenConversation : null,
    onConversationAction: typeof p.onConversationAction === 'function' ? p.onConversationAction : null,
    onAddFriend: typeof p.onAddFriend === 'function' ? p.onAddFriend : null,
  };
}

// 一句助理口吻的今日总结（原引导气泡的信息并进 hero，不再单独占
// 气泡+头像一排）。只报「事」，不报状态：模型/私密/离线等状态异常
// 由壳顶部细提示明说、正常态在抽屉里，总结句不重复。
// 返回 token 数组：字符串 / {num} 强调数字 / {br} 语义断行
// （断行点与设计稿一致，不让「其/余」被窄列挤成孤字行）。
function summaryParts(p) {
  const { counts } = p;
  if (p.state === 'error') return ['先别慌，本地记忆和待办都还在。'];
  if (counts.needYou > 0) {
    return ['有 ', { num: String(counts.needYou) }, ' 件事等你确认，', { br: true }, '其余都安顿好了。'];
  }
  if (counts.tasksOpen > 0) {
    return ['等你确认的事都处理完了，', { br: true }, '今天还剩 ', { num: String(counts.tasksOpen) }, ' 件待办，慢慢来。'];
  }
  if (counts.memoryActive === 0 && p.copy.name !== '小桃') {
    return ['跟我说', { keep: '「记住我喜欢…」，' }, { br: true },
      '我替你存进本地', { keep: '记忆。' }];
  }
  if (counts.memoryActive === 0) {
    // 折行防劈词/孤行（R16 体验 P3-3）：旧句大字号下把「喜欢」
    // 劈开、「～」单独成行（双主题+模拟器 412 宽同现）。改短句
    // + 引语/尾巴不可拆词组（{keep} nowrap），窄列只在词组间
    // 折行；CSS 再加 text-wrap:balance + keep-all 兜底。
    return ['跟我说', { keep: '「记住我喜欢…」，' }, { br: true },
      '我会存进本地', { keep: '记忆哦～' }];
  }
  return p.intimacyMode === 'companion'
    ? ['我记住了 ', { num: String(counts.memoryActive) }, ' 件事，', { br: true }, '今天想怎么逗我？']
    : ['我记住了 ', { num: String(counts.memoryActive) }, ' 件事，', { br: true }, '今天想聊点什么？'];
}

// 「今天」两行：唯一需要用户行动的信息。需要你分项与总数必须对得上
// （needYou 还含秘书/主机待确认等来源，差额明说「其它待确认」）。
function todayRows(p) {
  const { counts } = p;
  const parts = [];
  if (counts.memoryCandidate > 0) parts.push(`${counts.memoryCandidate} 条记忆等你确认`);
  if (counts.tasksOverdue > 0) parts.push(`${counts.tasksOverdue} 条待办已逾期`);
  const rest = counts.needYou - counts.memoryCandidate - counts.tasksOverdue;
  if (rest > 0) parts.push(`${rest} 件其它待确认`);
  return [
    {
      key: 'need', icon: 'bell',
      // 只有候选记忆时直达记忆屏逐条确认；含逾期/其它时去日程逐件处理。
      goto: counts.memoryCandidate > 0 && counts.tasksOverdue === 0 && rest <= 0
        ? 'memory' : 'tasks',
      title: ['等你确认 ', String(counts.needYou), ' 件事'],
      sub: counts.needYou > 0 ? parts.join(' · ') : '暂无待确认事项',
      tone: counts.needYou > 0 ? 'warn' : '',
    },
    {
      key: 'tasks', icon: 'cal', goto: 'tasks',
      title: counts.tasksOpen > 0
        ? ['今日待办还剩 ', String(counts.tasksOpen), ' 件']
        : ['今日待办 ', '0', ' 件'],
      sub: counts.tasksOverdue > 0
        ? `其中 ${counts.tasksOverdue} 件已逾期`
        : counts.tasksOpen > 0 ? '一件件来，不着急' : '暂无待办，去加一条',
      tone: counts.tasksOverdue > 0 ? 'warn' : '',
    },
  ];
}

export function mountHome(root, props) {
  if (!root) throw new Error('mountHome: 挂载点不存在');
  let p = normalize(props);
  let destroyed = false;
  let stageHandle = null;
  let searchOpen = false;
  // 搜索面借壳顶栏（子界面 v2 波2）：进搜索标题变「搜索」+出返回钮，
  // 取消/返回/系统返回都关搜索面并恢复消息标题，不再挂「消息(n)」。
  const announceSearch = () => {
    try {
      document.dispatchEvent(new CustomEvent('sa:subview',
        { detail: { title: searchOpen ? '搜索' : null } }));
    } catch { /* 壳未挂（单测）不拦搜索本身 */ }
  };
  const closeSearch = () => {
    if (!searchOpen) return;
    searchOpen = false;
    announceSearch();
    render();
  };
  const onSubviewBack = () => closeSearch();
  document.addEventListener('sa:subview-back', onSubviewBack);

  root.classList.add('home');

  function hero() {
    const sec = el('section', 'home-hero');
    sec.setAttribute('aria-label', '问候');
    const glow = el('div', 'home-hero__glow');
    glow.setAttribute('aria-hidden', 'true');
    sec.append(glow);

    // 活形象舞台（线 C avatar-stage）：呼吸/光影/状态联动，
    // 去面板化后 hero 的唯一视觉主角，不再是卡框里的静态图。
    const stageWrap = el('div', 'home-hero__stage');
    if (p.onAvatarTap) {
      stageWrap.setAttribute('role', 'button');
      stageWrap.setAttribute('tabindex', '0');
      stageWrap.setAttribute('aria-label', `摸摸${p.copy.name}`);
      stageWrap.addEventListener('click', () => p.onAvatarTap());
      stageWrap.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onAvatarTap(); }
      });
    } else {
      stageWrap.setAttribute('aria-hidden', 'true');
    }
    sec.append(stageWrap);
    try {
      stageHandle = mountAvatarStage(stageWrap, {
        src: p.stageSrc, state: p.stageState, speaking: p.stageSpeaking,
        shape: 'arch', animate: p.animate, alt: '', face: FACE_ANCHORS[p.assistantId] || null,
        videoSrc: p.stageVideo,
      });
    } catch (e) {
      // 舞台装配失败优雅缺席：回落静态图，不白屏不破图。
      console.error('[home] avatar-stage 装配失败，回落静态图', e);
      const img = el('img', 'home-hero__img');
      img.src = p.heroSrc;
      img.alt = '';
      img.decoding = 'async';
      img.addEventListener('error', () => img.remove(), { once: true });
      stageWrap.replaceChildren(img);
    }

    const text = el('div', 'home-hero__text');
    const date = el('span', 'home-hero__date');
    date.append(icon('cal', 'home-hero__date-ic'));
    date.append(el('span', '', p.dateLabel));
    // 场景小钮：点按循环 跟随时间→白天→黄昏→夜里，低密度不占屏
    const sceneBtn = el('button', 'home-hero__scene m-press-soft',
      `· ${sceneLabel(p.scene)}${p.sceneOverride === 'auto' ? '' : '（手动）'}`);
    sceneBtn.type = 'button';
    sceneBtn.dataset.action = 'scene';
    sceneBtn.setAttribute('aria-label',
      `当前场景${sceneLabel(p.scene)}${p.sceneOverride === 'auto' ? '，跟随时间' : '，手动选择'}，点按切换场景`);
    date.append(sceneBtn);
    text.append(date);
    const h = el('h1', 'home-hero__title');
    h.append(document.createTextNode(`${p.greeting}，`));
    h.append(el('br'));
    // 英文名空格口径（R9 P3，与秘书屏 nameGap 同一规则）：英文名
    // 前加空格（我是 Nova），中文名不加（我是小桃），一处收口不各写各的。
    const nameGap = /^[A-Za-z]/.test(p.copy.name) ? ' ' : '';
    h.append(document.createTextNode(`我是${nameGap}`));
    // 名字+爱心不拆行(原爱心孤行, R1 C03)；Nova 藏爱心见 home.css。
    const nameWrap = el('span', 'home-hero__name-wrap');
    nameWrap.append(el('em', 'home-hero__name', p.copy.name));
    nameWrap.append(icon('heart', 'home-hero__heart'));
    h.append(nameWrap);
    text.append(h);
    text.append(el('p', 'home-hero__sub',
      p.intimacyMode === 'companion' && p.personaGreeting ? p.personaGreeting : p.copy.sub));
    // 生活动态一行（alive）：进 App 见她在干嘛+今日心情底色，
    // 按她作息确定性给出，不占面板不堆数。
    if (p.assistantId) {
      const life = lifeNowFor(p.assistantId);
      const mood = dailyMoodFor(p.assistantId);
      text.append(el('p', 'home-hero__life',
        `${life.statusLine} · 今天${mood.label}`));
    }
    const summary = el('p', 'home-hero__summary');
    for (const tok of summaryParts(p)) {
      if (typeof tok === 'string') summary.append(document.createTextNode(tok));
      else if (tok.br) summary.append(el('br'));
      else if (tok.keep) summary.append(el('span', 'home-hero__summary-keep', tok.keep));
      else summary.append(el('strong', 'home-hero__summary-num', tok.num));
    }
    text.append(summary);
    sec.append(text);
    return sec;
  }

  function today() {
    const wrap = el('section', 'home-today-wrap');
    wrap.setAttribute('aria-label', '今天');
    wrap.append(el('h2', 'home-today-h', '今天'));
    const quiet = p.counts.needYou === 0 && p.counts.tasksOpen === 0;
    const face = el('div', `home-today${quiet ? ' home-today--quiet' : ''}`);
    for (const r of todayRows(p)) {
      const b = el('button', `home-today__row m-press-soft${r.tone ? ` home-today__row--${r.tone}` : ''}`);
      b.type = 'button';
      b.dataset.action = 'goto';
      b.dataset.goto = r.goto;
      b.dataset.key = r.key;
      b.setAttribute('aria-label', `${r.title.join('')}，${r.sub}`);
      const ic = el('span', 'home-today__ic');
      ic.append(icon(r.icon, 'home-today__svg'));
      b.append(ic);
      const body = el('span', 'home-today__body');
      const title = el('span', 'home-today__title');
      title.append(document.createTextNode(r.title[0]));
      title.append(el('strong', 'home-today__num', r.title[1]));
      title.append(document.createTextNode(r.title[2]));
      body.append(title);
      body.append(el('span', 'home-today__sub', r.sub));
      b.append(body);
      b.append(icon('chev', 'home-today__chev'));
      face.append(b);
    }
    wrap.append(face);
    return wrap;
  }

  function skeleton() {
    const wrap = el('div', 'home-skel');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.append(el('div', 'home-skel__hero'));
    const face = el('div', 'home-skel__today');
    face.append(el('div', 'home-skel__row'), el('div', 'home-skel__row'));
    wrap.append(face);
    return wrap;
  }

  function errorPanel() {
    const sec = el('section', 'home-error');
    sec.setAttribute('role', 'alert');
    sec.append(icon('alert', 'home-error__ic'));
    const body = el('div', 'home-error__body');
    body.append(el('b', '', '消息数据没读出来'));
    body.append(el('p', '', p.error));
    sec.append(body);
    if (p.onRetry) {
      const b = el('button', 'home-error__retry m-press');
      b.type = 'button';
      b.dataset.action = 'retry';
      b.append(icon('refresh', 'home-error__retry-ic'));
      b.append(el('span', '', '重试'));
      sec.append(b);
    }
    return sec;
  }


  // 消息列表（线A friendId 化）：好友会话行只留头像/名字/预览/
  // 时间/未读/免打扰/置顶灰底——亲密度/心动/专属/当前/在线等
  // 游戏化信息不上表面（用户定版）。排序/未读/草稿/归档逻辑在
  // modules/conversations，装配层喂真源；表面像素等新设计稿对稿。
  // 服务行去留等新稿，本轮保留入口不磨。
  function messageList() {
    const wrap = el('div', `home-msg${searchOpen ? ' is-searching' : ''}`);
    // 搜索面（设计稿 12）：顶栏搜索图标进，搜索框+取消，分组结果；
    // 消息列表本体无搜索栏（微信式）。
    const searchBar = el('div', 'home-search__bar');
    const search = el('label', 'home-msg__search');
    search.append(icon('search', 'home-msg__search-ic'));
    const input = el('input', 'home-msg__search-in');
    input.type = 'search';
    input.placeholder = p.privateMode ? '私密模式 · 只按名字找' : '搜索';
    input.setAttribute('aria-label', p.privateMode
      ? '私密模式，搜索只按名字筛选，不搜聊天与记忆正文'
      : '搜索朋友、聊天记录、记忆与日程');
    search.append(input);
    const cancel = el('button', 'home-search__cancel m-press-soft', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', closeSearch);
    searchBar.append(search, cancel);
    searchBar.hidden = !searchOpen;
    wrap.append(searchBar);
    if (searchOpen) requestAnimationFrame(() => input.focus({ preventScroll: true }));

    const list = el('div', 'home-msg__list');
    list.setAttribute('role', 'list');
    // 会话行：有真源用真源；无真源（旧装配/单测）回落单行，
    // 预览留空不编最后消息/时间/未读（去假预览）。
    // 系统信号行（线C 服务号式混排）：kind='system' 不进聊天，
    // goto 直达对应屏，图标按 systemKind；好友行照旧 friendId 导航。
    const SYS_ICON = { moments: 'image', memory: 'heart-fill', schedule: 'cal' };
    const convRows = p.conversations.length ? p.conversations
      .filter((c) => !(c.kind === 'system' && c.systemKind === 'moments'))
      .map((c) => (
      c.kind === 'system' ? {
        key: c.id, goto: c.goto || 'home', systemKind: c.systemKind || '',
        icon: SYS_ICON[c.systemKind] || 'bell', name: c.name,
        prev: c.preview || '', previewKind: 'message',
        // 徽标算术（波5二轮）：系统行改无数字红点，标题/Tab 总数
        // 只算好友未读，行上红数与总数一眼对账；条数在预览/点开页明说。
        notice: c.unread > 0
          ? (c.systemKind === 'memory' ? '[待确认]' : '[通知]') : '',
        time: c.timeLabel || '', badge: c.unread || 0,
        badgeKind: c.unread > 0 ? 'dot' : 'none', system: true,
      } : {
        key: `chat-${c.friendId || c.id}`, goto: 'chat',
        friendId: c.friendId || c.id, pin: !!c.pinned, muted: !!c.muted,
        avatar: c.avatarSrc || '', name: c.name,
        prev: c.preview || '', previewKind: c.previewKind || 'empty',
        time: c.timeLabel || '', badge: c.unread || 0,
        badgeKind: c.badge || (c.unread > 0 ? 'count' : 'none'),
      })) : [{
      key: 'chat', goto: 'chat', friendId: p.assistantId || '', pin: false,
      muted: false, avatar: p.avatarSrc, name: p.copy.name,
      prev: '', previewKind: 'empty', time: '', badge: 0, badgeKind: 'none',
    }];
    const sysKinds = new Set(convRows.map((r) => r.systemKind).filter(Boolean));
    const rows = [
      ...convRows,
      ...(sysKinds.has('memory') ? [] : [{ key: 'memory', goto: 'memory', icon: 'heart-fill', name: '记忆',
        prev: p.counts.memoryCandidate > 0
          ? '她想确认一下，点开看看'
          : p.counts.memoryActive > 0 ? `记住了 ${p.counts.memoryActive} 件小事，点开看看` : '她记下的事都在这里，点开看看',
        notice: p.counts.memoryCandidate > 0 ? '[待确认]' : '',
        badge: p.counts.memoryCandidate, system: true,
        badgeKind: p.counts.memoryCandidate > 0 ? 'dot' : 'none' }]),
      ...(sysKinds.has('schedule') ? [] : [{ key: 'tasks', goto: 'tasks', icon: 'cal', name: '日程提醒',
        prev: p.counts.tasksOverdue > 0
          ? `有 ${p.counts.tasksOverdue} 件已逾期，今日还剩 ${p.counts.tasksOpen} 件`
          : (p.counts.tasksOpen > 0 ? `今日还剩 ${p.counts.tasksOpen} 件` : '今天没有待办，安心'),
        notice: p.counts.tasksOverdue > 0 ? '[通知]' : '',
        badge: p.counts.tasksOverdue, system: true,
        badgeKind: p.counts.tasksOverdue > 0 ? 'dot' : 'none' }]),
    ];
    for (const r of rows) {
      const b = el('button', `home-row${r.pin ? ' home-row--pin' : ''} m-press-soft`);
      b.type = 'button';
      b.dataset.action = 'goto';
      b.dataset.goto = r.goto;
      b.dataset.key = r.key;
      if (r.friendId) b.dataset.friendId = r.friendId;
      b.dataset.search = `${r.name} ${r.prev}`;
      b.setAttribute('role', 'listitem');
      b.setAttribute('aria-label',
        `${r.name}${r.prev ? `，${r.prev}` : ''}${r.time ? `，${r.time}` : ''}${r.badge > 0 ? (r.system ? '，有新提醒' : `，${r.badge} 条未读`) : ''}${r.muted ? '，已免打扰' : ''}${r.pin ? '，已置顶' : ''}`);
      if (r.avatar) {
        const aw = el('span', 'home-row__avwrap');
        const img = el('img', 'home-row__av');
        img.src = r.avatar; img.alt = ''; img.decoding = 'async';
        img.addEventListener('error', () => img.remove(), { once: true });
        aw.append(img);
        if (r.badgeKind === 'count' && r.badge > 0) {
          aw.append(el('span', 'home-row__avbadge', String(Math.min(r.badge, 99))));
        } else if (r.badgeKind === 'dot') {
          const dot = el('span', 'home-row__avdot');
          dot.setAttribute('aria-hidden', 'true');
          aw.append(dot);
        }
        b.append(aw);
      } else {
        const aw = el('span', 'home-row__avwrap');
        if (r.icon) {
          const ic = el('span', `home-row__svc home-row__svc--${r.systemKind || r.key}`);
          ic.append(icon(r.icon, 'home-row__svc-ic'));
          aw.append(ic);
        } else {
          // 无图好友走首字头像（旧逻辑 icon(undefined) 渲染出 'null'）
          const nm = r.name && !/^custom_/.test(r.name) ? r.name : '新朋友';
          aw.append(el('span', 'home-row__svc home-row__initial', nm.charAt(0)));
        }
        if (r.badgeKind === 'dot' && r.badge > 0) {
          const dot = el('span', 'home-row__avdot home-row__avdot--alert');
          dot.setAttribute('aria-hidden', 'true');
          aw.append(dot);
        } else if (r.badge > 0) {
          aw.append(el('span', 'home-row__avbadge', String(Math.min(r.badge, 99))));
        }
        b.append(aw);
      }
      const mid = el('span', 'home-row__mid');
      const nameRow = el('span', 'home-row__name');
      nameRow.append(el('span', '', r.name));
      mid.append(nameRow);
      const prev = el('span',
        `home-row__prev${r.previewKind === 'draft' ? ' is-draft' : ''}`);
      if (r.notice) prev.append(el('span', 'home-row__notice', `${r.notice} `));
      prev.append(document.createTextNode(r.prev || ' '));
      mid.append(prev);
      b.append(mid);
      const meta = el('span', 'home-row__meta');
      if (r.time) meta.append(el('span', 'home-row__time', r.time));
      if (r.muted) {
        const bell = icon('bell-off', 'home-row__mute');
        bell.setAttribute('aria-hidden', 'true');
        meta.append(bell);
      }
      b.append(meta);
      list.append(b);
    }
    // 长按/右键会话菜单：置顶/免打扰/标为未读/归档，动作上抛
    // 装配层写 friend-model 会话账。菜单 DOM 本轮极简，表面待新稿。
    if (p.onConversationAction) {
      const menu = el('div', 'home-msg__menu');
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      wrap.append(menu);
      let pressTimer = null;
      const closeMenu = () => { menu.hidden = true; menu.replaceChildren(); };
      const openMenu = (row) => {
        const fid = row.dataset.friendId;
        const conv = p.conversations.find((c) => (c.friendId || c.id) === fid);
        if (!conv) return;
        const items = [
          ['pin', conv.pinned ? '取消置顶' : '置顶聊天'],
          ['mute', conv.muted ? '取消免打扰' : '消息免打扰'],
          ['mark-unread', '标为未读'],
          ['archive', '归档聊天'],
        ];
        menu.replaceChildren(...items.map(([action, label]) => {
          const item = el('button', 'home-msg__menu-item m-press-soft', label);
          item.type = 'button';
          item.setAttribute('role', 'menuitem');
          item.addEventListener('click', () => {
            closeMenu();
            p.onConversationAction(fid, action);
          });
          return item;
        }));
        menu.hidden = false;
        menu.querySelector('button')?.focus({ preventScroll: true });
      };
      list.addEventListener('contextmenu', (e) => {
        const row = e.target.closest('.home-row[data-friend-id]');
        if (!row) return;
        e.preventDefault();
        openMenu(row);
      });
      list.addEventListener('pointerdown', (e) => {
        const row = e.target.closest('.home-row[data-friend-id]');
        if (!row) return;
        clearTimeout(pressTimer);
        pressTimer = setTimeout(() => openMenu(row), 550);
      });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
        list.addEventListener(ev, () => clearTimeout(pressTimer));
      }
      wrap.addEventListener('click', (e) => {
        if (!menu.hidden && !menu.contains(e.target)) closeMenu();
      });
    }
    // 真搜索结果区（设计稿 12 分组：朋友/聊天记录/记忆/日程）
    const results = el('div', 'home-msg__results');
    results.setAttribute('role', 'list');
    results.hidden = true;
    const empty = el('p', 'home-msg__empty', '没找到，换个词试试');
    empty.hidden = true;
    const hint = el('p', 'home-msg__empty', '搜她说过的话、记忆和日程');
    hint.hidden = !searchOpen;
    if (searchOpen) list.hidden = true;
    const KIND_LABEL = { chat: '聊天记录', memory: '记忆', task: '日程' };
    input.addEventListener('input', () => {
      const q = input.value.trim();
      if (!q) {
        list.hidden = true; results.hidden = true; empty.hidden = true; hint.hidden = false;
        return;
      }
      hint.hidden = true;
      const hits = runSearch(p.searchEntries, q);
      const friendHits = p.conversations.filter((c) => c.kind !== 'system'
        && c.name && c.name.toLowerCase().includes(q.toLowerCase()));
      if (!hits.length && !friendHits.length) {
        list.hidden = true; results.hidden = true; empty.hidden = false;
        return;
      }
      list.hidden = true; empty.hidden = true; results.hidden = false;
      const nodes = [];
      const groupHead = (label) => el('p', 'home-hit__group', label);
      if (friendHits.length) {
        nodes.push(groupHead('朋友'));
        for (const c of friendHits) {
          const b = el('button', 'home-hit m-press-soft');
          b.type = 'button';
          b.dataset.action = 'goto'; b.dataset.goto = 'chat';
          b.dataset.key = `hit-friend-${c.friendId || c.id}`;
          b.dataset.friendId = c.friendId || c.id;
          b.setAttribute('role', 'listitem');
          b.setAttribute('aria-label', `朋友，${c.name}`);
          if (c.avatarSrc) {
            const img = el('img', 'home-hit__av');
            img.src = c.avatarSrc; img.alt = ''; img.decoding = 'async';
            img.addEventListener('error', () => img.remove(), { once: true });
            b.append(img);
          }
          const mid = el('span', 'home-hit__mid');
          mid.append(el('span', 'home-hit__title', c.name));
          if (c.preview) mid.append(el('span', 'home-hit__text', c.preview));
          b.append(mid);
          nodes.push(b);
        }
      }
      for (const kind of ['chat', 'memory', 'task']) {
        const group = hits.filter((h) => h.kind === kind);
        if (!group.length) continue;
        nodes.push(groupHead(KIND_LABEL[kind]));
        for (const h of group) {
          const b = el('button', 'home-hit m-press-soft');
          b.type = 'button';
          b.dataset.action = 'goto';
          b.dataset.goto = h.goto;
          b.dataset.key = `hit-${h.kind}-${h.friendId || h.personaId || h.goto}`;
          if (h.friendId || h.personaId) b.dataset.friendId = h.friendId || h.personaId;
          if (h.locate) b.dataset.locate = JSON.stringify(h.locate);
          b.setAttribute('role', 'listitem');
          b.setAttribute('aria-label', `${KIND_LABEL[h.kind] || ''}，${h.title}，${h.text}`);
          const mid = el('span', 'home-hit__mid');
          mid.append(el('span', 'home-hit__title', h.title));
          mid.append(el('span', 'home-hit__text', h.text));
          b.append(mid);
          const tl = h.at ? formatMessageTime(h.at) : '';
          if (tl) b.append(el('span', 'home-row__time', tl));
          nodes.push(b);
        }
      }
      results.replaceChildren(...nodes);
    });
    wrap.append(list, results, empty, hint);
    return wrap;
  }

  function render() {
    // update 重渲染时保留焦点位置(按 data-key 找回), 不抢用户操作。
    const active = document.activeElement;
    const focusKey = active && root.contains(active) ? (active.dataset.key || '') : '';

    // classList 增删主题类，不覆盖壳层 .screen 等既有类（集成裁决）
    root.classList.add('home');
    root.classList.toggle('home--nova', p.theme === 'nova');
    root.classList.toggle('home--xiaotao', p.theme !== 'nova');
    for (const id of SCENE_IDS) {
      root.classList.toggle(`home--scene-${id}`, p.scene === id);
    }
    root.dataset.scene = p.scene;
    root.classList.toggle('home--companion', p.intimacyMode === 'companion');
    root.classList.toggle('home--assistant', p.intimacyMode !== 'companion');
    root.setAttribute('aria-busy', p.state === 'loading' ? 'true' : 'false');
    stageHandle?.destroy?.();
    stageHandle = null;
    root.replaceChildren();

    if (p.state === 'loading') {
      const sr = el('p', 'home-sr', '正在读取本地数据…');
      sr.setAttribute('role', 'status');
      root.append(sr, skeleton());
      return;
    }

    // 桃白消息列表为主框架；错误态计数不可信，只给可恢复路径不报数。
    root.append(p.state === 'error' ? errorPanel() : messageList());

    if (focusKey) {
      const next = [...root.querySelectorAll('button')]
        .find((b) => b.dataset.key === focusKey);
      if (next) next.focus({ preventScroll: true });
    }
  }

  function onClick(e) {
    const b = e.target.closest('button[data-action]');
    if (!b || !root.contains(b)) return;
    if (b.dataset.action === 'retry') { p.onRetry?.(); return; }
    if (b.dataset.action === 'add-friend') { p.onAddFriend?.(); return; }
    // 会话行/搜索命中带 friendId：点谁聊谁（装配层清未读，
    // 搜索命中另带 locate 定位到那条）；无回调回落普通跳转。
    if (b.dataset.friendId && p.onOpenConversation) {
      let locate = null;
      try { locate = b.dataset.locate ? JSON.parse(b.dataset.locate) : null; } catch { locate = null; }
      p.onOpenConversation(b.dataset.friendId, locate);
      return;
    }
    if (b.dataset.goto) p.onGoto(b.dataset.goto);
  }

  root.addEventListener('click', onClick);
  render();

  return {
    openSearch() { searchOpen = true; announceSearch(); render(); },
    update(nextProps) {
      if (destroyed) return;
      const prev = p;
      const next = normalize({ ...props, ...nextProps });
      props = { ...props, ...nextProps };
      p = next;
      // 浅比较早退：数据面与回调都没变就不重建 hero（M3）。
      const sig = (x) => JSON.stringify({
        theme: x.theme, greeting: x.greeting, dateLabel: x.dateLabel,
        counts: x.counts, state: x.state, error: x.error, heroSrc: x.heroSrc,
        name: x.copy.name, sub: x.copy.sub, stageSrc: x.stageSrc,
        stageState: x.stageState, stageSpeaking: x.stageSpeaking,
        scene: x.scene, sceneOverride: x.sceneOverride,
        stageVideo: x.stageVideo, animate: x.animate,
        intimacyMode: x.intimacyMode, personaGreeting: x.personaGreeting,
        intimacyView: x.intimacyView, assistantId: x.assistantId,
        conversations: x.conversations, searchEntries: x.searchEntries,
        privateMode: x.privateMode,
      });
      if (sig(next) === sig(prev)
        && next.onGoto === prev.onGoto && next.onRetry === prev.onRetry
        && next.onOpenConversation === prev.onOpenConversation
        && next.onConversationAction === prev.onConversationAction
        && next.onAddFriend === prev.onAddFriend) return;
      // 只变形象状态：原地 update 舞台，动画不重启、视频不重载
      const sigNoState = (x) => sig({ ...x, stageState: '', stageSpeaking: false });
      if (stageHandle && sigNoState(next) === sigNoState(prev)) {
        stageHandle.update({ state: next.stageState, speaking: next.stageSpeaking });
        return;
      }
      render();
    },
    destroy() {
      destroyed = true;
      document.removeEventListener('sa:subview-back', onSubviewBack);
      if (searchOpen) { searchOpen = false; announceSearch(); }
      stageHandle?.destroy?.();
      stageHandle = null;
      root.removeEventListener('click', onClick);
      root.replaceChildren();
      root.classList.remove('home', 'home--xiaotao', 'home--nova', 'home--companion', 'home--assistant', ...SCENE_IDS.map(id => `home--scene-${id}`));
    },
  };
}
