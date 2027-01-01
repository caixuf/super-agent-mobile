// 她的朋友圈屏（2026-12-22）：封面 + 动态流（去面板化时间流行，
// 不是卡片墙）+ 点赞/评论往来/删除。她默认主动发（自动发+场景
// 生图默认开，费用明示可关），手动「让她发一条」按钮已移除。
// 数据与动作全经 props.moments（装配层接 modules/moments.js），
// 组件不直读 localStorage；动态文本全走 textContent。
import { el, iconEl, fmtWhen, dotsHintSeen, markDotsHintSeen, dotsHintRow } from './primitives.js';
import { MOMENT_KIND_LABEL, MOMENT_SCENES } from '../modules/moments.js';

function normalize(props) {
  const p = props || {};
  const asst = p.assistant && typeof p.assistant === 'object' ? p.assistant : {};
  return {
    theme: p.theme === 'nova' ? 'nova' : 'xiaotao',
    name: asst.name || (p.theme === 'nova' ? '澜姐' : '小桃'),
    tag: asst.tag || '',
    avatarSrc: asst.src || '',
    heroSrc: asst.heroSrc || asst.src || '',
    intimacyView: asst.intimacyView || null,
    privateMode: !!p.privateMode,
    moments: p.moments || null,
    personaMap: p.personaMap || {},
    currentId: asst.presetId || '',
    userName: p.userName || '老李',
    userAvatarSrc: p.userAvatarSrc || '',
    toast: typeof p.toast === 'function' ? p.toast : () => {},
    confirmDlg: typeof p.confirmDlg === 'function' ? p.confirmDlg : null,
    onCountsChange: typeof p.onCountsChange === 'function' ? p.onCountsChange : () => {},
  };
}

export function mountMoments(root, props = {}) {
  let p = normalize(props);
  let destroyed = false;
  let openCommentId = ''; // 展开评论输入的动态 id
  let menuOpenId = ''; // 「··」浮层展开的动态 id（波4：赞/评论不常驻外露）
  let draft = '';
  let postMenuOpen = false; // 相机选择：我发文字 / 让她发（波5 修复）
  let composingMine = false; // 我发一条的编辑态
  let mineDraft = '';
  let busyHer = false; // 她正在生成：忙碌态明说+防重复点

  function snap() {
    try { return p.moments?.snapshot() || { posts: [], auto: true }; }
    catch { return { posts: [], auto: true, corrupted: true }; }
  }

  function cover() {
    // 封面归属（波5 修复）：聚合朋友圈是「我」的封面——名牌/字牌
    // 都是我，封面图不借她的脸（旧版她的脸压我的名牌，身份错位）。
    // 无脸封面真全宽出血：暮色远山 CSS 风景（本地素材全是人脸，
    // 不借脸；纯渐变占位感波5二轮清掉），不再有图源白边假出血。
    const sec = el('section', 'moments-cover');
    const art = el('div', 'moments-cover__art');
    art.setAttribute('aria-hidden', 'true');
    sec.append(art);
    const meta = el('div', 'moments-cover__meta');
    const who = el('div', 'moments-cover__who');
    who.append(el('h2', 'moments-cover__name', p.userName));
    meta.append(who);
    if (p.userAvatarSrc) {
      const ava = el('img', 'moments-cover__ava');
      ava.src = p.userAvatarSrc; ava.alt = '';
      meta.append(ava);
    } else {
      // 无用户头像用名字字牌，不借她的脸凑数（波5 同脸三连根治）
      meta.append(el('span', 'moments-cover__ava moments-cover__ava--letter',
        (p.userName || '我').slice(0, 1)));
    }
    sec.append(meta);
    return sec;
  }

  function postRow(post) {
    const who = p.personaMap[post.personaId] || {};
    // 历史动态按 post.personaId 署名/头像/配图，不跟当前形象串人设；
    // personaMap 缺该人设时也不借当前形象的名字头像冒充。
    const isMine = post.author === 'user';
    const isCurrent = post.personaId === p.currentId;
    const authorName = isMine ? p.userName
      : who.name || (isCurrent ? p.name : '她');
    const authorSrc = isMine ? p.userAvatarSrc
      : who.avatarSrc || (isCurrent ? p.avatarSrc : '');
    const art = el('article', 'moments-post');
    if (authorSrc) {
      const ava = el('img', 'moments-post__ava');
      ava.src = authorSrc; ava.alt = '';
      art.append(ava);
    } else if (isMine) {
      art.append(el('span', 'moments-post__ava moments-post__ava--letter',
        (p.userName || '我').slice(0, 1)));
    }
    const body = el('div', 'moments-post__body');
    const head = el('div', 'moments-post__head');
    head.append(el('span', 'moments-post__name', authorName));
    body.append(head);
    body.append(el('p', 'moments-post__text', post.text));
    // 波5：帖图只用这条动态自己的配图；与封面/头像同图（旧兜底数据）
    // 直接纯文字，不拿封面/头像凑同脸三连
    const rawPhoto = post.imageData || post.image || '';
    const photoSrc = rawPhoto && rawPhoto !== p.heroSrc && rawPhoto !== authorSrc
      ? rawPhoto : '';
    if (photoSrc) {
      const img = el('img', 'moments-post__photo');
      img.src = photoSrc; img.alt = `${authorName}的动态配图`;
      img.loading = 'lazy';
      body.append(img);
      const sceneLabel = MOMENT_SCENES[post.scene]?.label || '';
      const statusTx = post.imageStatus === 'generating' ? '配图生成中…'
        : '';
      if (statusTx) body.append(el('p', 'moments-post__scene', statusTx));
    }
    const foot = el('div', 'moments-post__foot');
    foot.append(el('span', 'moments-post__time', fmtWhen(post.createdAt) || ''));
    const acts = el('div', 'moments-post__acts');
    foot.append(acts);
    if (menuOpenId === post.id) {
      const menu = el('div', 'moments-menu');
      menu.setAttribute('role', 'menu');
      const like = el('button', `moments-menu__item${post.liked ? ' is-on' : ''}`);
      like.type = 'button';
      like.dataset.action = 'like';
      like.dataset.id = post.id;
      like.setAttribute('role', 'menuitem');
      like.setAttribute('aria-pressed', String(!!post.liked));
      like.setAttribute('aria-label', post.liked ? '取消点赞' : '点赞');
      like.append(iconEl(post.liked ? 'heart-fill' : 'heart', { size: 16 }));
      like.append(el('span', '', post.liked ? '取消' : '赞'));
      menu.append(like);
      const cmt = el('button', 'moments-menu__item');
      cmt.type = 'button';
      cmt.dataset.action = 'comment-open';
      cmt.dataset.id = post.id;
      cmt.setAttribute('role', 'menuitem');
      cmt.setAttribute('aria-label', '评论这条动态');
      cmt.append(iconEl('chat', { size: 16 }));
      cmt.append(el('span', '', '评论'));
      menu.append(cmt);
      const del = el('button', 'moments-menu__item moments-menu__item--danger');
      del.type = 'button';
      del.dataset.action = 'delete';
      del.dataset.id = post.id;
      del.setAttribute('role', 'menuitem');
      del.setAttribute('aria-label', '删除这条动态');
      del.append(iconEl('trash', { size: 16 }));
      del.append(el('span', '', '删除'));
      menu.append(del);
      acts.append(menu);
    }
    const dots = el('button', 'moments-dots', '··');
    dots.type = 'button';
    dots.dataset.action = 'menu';
    dots.dataset.id = post.id;
    dots.setAttribute('aria-label', '赞、评论或删除');
    dots.setAttribute('aria-haspopup', 'menu');
    dots.setAttribute('aria-expanded', String(menuOpenId === post.id));
    acts.append(dots);
    body.append(foot);

    if (post.liked || post.comments.length) {
      const box = el('div', 'moments-comments');
      if (post.liked) {
        const lr = el('p', 'moments-comment moments-comment--like');
        lr.append(iconEl('heart', { size: 13 }));
        lr.append(el('b', '', p.userName));
        box.append(lr);
      }
      for (const c of post.comments) {
        const row = el('p', 'moments-comment');
        row.append(el('b', '', c.author === 'her' ? (isMine ? p.name : authorName) : '你'));
        row.append(document.createTextNode(`：${c.text}`));
        box.append(row);
      }
      body.append(box);
    }
    if (openCommentId === post.id) {
      const form = el('div', 'moments-comment-form');
      const input = el('input', 'moments-comment-input');
      input.type = 'text';
      input.maxLength = 200;
      input.placeholder = isMine ? '写评论…' : `回复${authorName}…`;
      input.value = draft;
      input.dataset.id = post.id;
      input.setAttribute('aria-label', '写评论');
      const send = el('button', 'moments-comment-send m-press', '发送');
      send.type = 'button';
      send.dataset.action = 'comment-send';
      send.dataset.id = post.id;
      form.append(input, send);
      body.append(form);
    }
    art.append(body);
    return art;
  }

  function emptyState() {
    const box = el('div', 'moments-empty');
    box.append(iconEl('sparkles', { size: 28, className: 'moments-empty__ic' }));
    box.append(el('p', 'moments-empty__title', '她还没发过动态'));
    box.append(el('p', 'moments-empty__sub', p.privateMode
      ? '私密模式开着，她先不发。关掉私密模式，她就会开始记录日常啦。'
      : snap().auto
        ? '她会自己发第一条，等等她，或者在聊天里让她发一条。'
        : '自动发关着呢，在陪伴设置里打开她就会自己发。'));
    return box;
  }

  function render() {
    const active = document.activeElement;
    const focusId = active && root.contains(active)
      ? (active.dataset.id || '') : '';
    const wasInput = active?.classList?.contains('moments-comment-input');
    root.classList.add('moments');
    root.replaceChildren();
    const s = snap();
    root.append(cover()); // 开关/价格不上朋友圈面
    if (busyHer) {
      const busy = el('p', 'moments-busy', `${p.name}正在发一条，稍等一下…`);
      busy.setAttribute('role', 'status');
      root.append(busy);
    } else if (postMenuOpen) {
      // 微信式底部 action sheet（波5二轮）：全屏 dim 遮罩点按关闭，
      // 我发/让她发一组、取消独立一组贴底弹出，不再浮在封面下。
      const mask = el('div', 'moments-sheet-mask');
      mask.dataset.action = 'compose-cancel';
      const sheet = el('div', 'moments-postmenu');
      sheet.setAttribute('role', 'menu');
      sheet.setAttribute('aria-label', '发一条动态');
      const group = el('div', 'moments-postmenu__group');
      const mine = el('button', 'moments-postmenu__item', '我发一条');
      mine.type = 'button'; mine.dataset.action = 'compose-mine';
      mine.setAttribute('role', 'menuitem');
      const her = el('button', 'moments-postmenu__item', `让${p.name}发一条`);
      her.type = 'button'; her.dataset.action = 'compose-her';
      her.setAttribute('role', 'menuitem');
      group.append(mine, her);
      const cancel = el('button', 'moments-postmenu__item moments-postmenu__item--cancel', '取消');
      cancel.type = 'button'; cancel.dataset.action = 'compose-cancel';
      cancel.setAttribute('role', 'menuitem');
      sheet.append(group, cancel);
      mask.append(sheet);
      root.append(mask);
    } else if (composingMine) {
      const box = el('div', 'moments-compose');
      const ta = el('textarea', 'moments-compose__input');
      ta.rows = 3; ta.maxLength = 300;
      ta.placeholder = '这一刻的想法…';
      ta.setAttribute('aria-label', '写一条动态');
      ta.value = mineDraft;
      const foot = el('div', 'moments-compose__foot');
      const cancel = el('button', 'moments-compose__cancel', '取消');
      cancel.type = 'button'; cancel.dataset.action = 'compose-cancel';
      const send = el('button', 'moments-compose__send', '发表');
      send.type = 'button'; send.dataset.action = 'compose-send';
      foot.append(cancel, send);
      box.append(ta, foot);
      root.append(box);
    }
    if (s.corrupted) {
      root.append(el('p', 'moments-warn', '动态数据有点损坏，先按空的显示，旧数据没有被覆盖。'));
    }
    if (!s.posts.length) root.append(emptyState());
    else if (!dotsHintSeen()) {
      root.append(dotsHintRow('点每条右边的 ··，可以赞、评论或删除'));
    }
    s.posts.forEach((post, i) => {
      if (i > 0) root.append(el('div', 'moments-hr'));
      root.append(postRow(post));
    });
    if (wasInput && focusId) {
      const next = root.querySelector('.moments-comment-input');
      if (next) { next.focus({ preventScroll: true }); }
    }
  }

  async function onClick(e) {
    const b = e.target.closest('[data-action]');
    if (!b || !root.contains(b)) {
      if (menuOpenId) { menuOpenId = ''; render(); } // 点浮层外收起
      return;
    }
    const action = b.dataset.action;
    const id = b.dataset.id;
    if (action === 'menu') {
      menuOpenId = menuOpenId === id ? '' : id;
      if (menuOpenId) markDotsHintSeen();
      render();
      return;
    }
    if (action === 'compose-cancel') {
      postMenuOpen = false; composingMine = false; mineDraft = '';
      render();
      return;
    }
    if (action === 'compose-mine') {
      postMenuOpen = false; composingMine = true;
      render();
      root.querySelector('.moments-compose__input')?.focus({ preventScroll: false });
      return;
    }
    if (action === 'compose-her') {
      postMenuOpen = false;
      render();
      await postHer();
      return;
    }
    if (action === 'compose-send') {
      const text = root.querySelector('.moments-compose__input')?.value || '';
      if (!text.trim()) { p.toast('写点什么再发'); return; }
      const r = p.moments?.postMine?.(text);
      if (!r?.ok) { p.toast(r?.message || '这条没发出去'); return; }
      composingMine = false; mineDraft = '';
      p.toast('发好啦');
      render(); p.onCountsChange();
      return;
    }
    if (!p.moments) return;
    if (action === 'like') {
      menuOpenId = '';
      const r = p.moments.toggleLike(id);
      if (r.ok && r.gained) p.toast('她看见你点赞啦');
      render(); p.onCountsChange();
    } else if (action === 'comment-open') {
      menuOpenId = '';
      openCommentId = openCommentId === id ? '' : id;
      draft = '';
      render();
      root.querySelector('.moments-comment-input')?.focus({ preventScroll: false });
    } else if (action === 'comment-send') {
      const input = root.querySelector('.moments-comment-input');
      const text = input?.value || '';
      const r = await p.moments.comment(id, text);
      if (!r.ok) { p.toast(r.message || '评论没发出去'); return; }
      draft = ''; openCommentId = '';
      if (r.message) p.toast(r.message);
      else if (r.gained || r.reply) p.toast('她回你啦');
      render(); p.onCountsChange();
    } else if (action === 'delete') {
      const ok = p.confirmDlg
        ? await p.confirmDlg({
          title: '删除这条动态？', body: '删掉就找不回来了，评论也会一起删。',
          okLabel: '删除', danger: true,
        })
        : true;
      if (!ok) return;
      p.moments.remove(id);
      if (openCommentId === id) openCommentId = '';
      render(); p.onCountsChange();
    } else if (action === 'post-now') {
      await postHer();
    }
  }

  function onInput(e) {
    if (e.target.classList?.contains('moments-comment-input')) draft = e.target.value;
    if (e.target.classList?.contains('moments-compose__input')) mineDraft = e.target.value;
  }

  // 让她发：先费用确认，再忙碌态生成（防重复点、静默像没点中）
  async function postHer() {
    if (busyHer || !p.moments) return;
    const ok = p.confirmDlg
      ? await p.confirmDlg({
        title: `让${p.name}发一条动态？`,
        body: '她会自己想内容发一条，可能带配图，按你配的模型计费。',
        okLabel: '发一条', cancelLabel: '先不',
      })
      : true;
    if (!ok) return;
    busyHer = true;
    render();
    try {
      const r = await p.moments.postNow();
      if (!r.ok) { p.toast(r.message || '这条没发出去'); return; }
      p.toast('她发好啦');
      p.onCountsChange();
    } finally {
      busyHer = false;
      render();
      root.querySelector('.moments-post')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }
  function onKeydown(e) {
    if (e.key === 'Escape' && postMenuOpen) {
      postMenuOpen = false; render(); return;
    }
    if (e.key === 'Enter' && e.target.classList?.contains('moments-comment-input')) {
      e.preventDefault();
      root.querySelector('[data-action="comment-send"]')?.click();
    }
  }

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKeydown);
  // 进屏先让她补一条该发的（自动/pending 庆祝，闸内静默）
  try { p.moments?.maybeAuto(); } catch { /* 补发失败不挡看动态 */ }
  try { p.moments?.markSeen(); p.onCountsChange(); } catch { /* 已读标记失败不挡 */ }
  render();

  return {
    // 相机入口（波5 修复）：先给选择（我发/让她发），不一键计费
    openPostMenu() {
      if (busyHer) { p.toast(`${p.name}正在发一条，稍等一下`); return; }
      composingMine = false;
      postMenuOpen = true;
      render(); // 底部 sheet fixed 贴底，不滚屏找它
    },
    async postNow() { await postHer(); },
    update(nextProps) {
      if (destroyed) return;
      const prevId = p.currentId;
      props = { ...props, ...nextProps };
      p = normalize(props);
      // 切形象后补发当前形象的动态（闸内静默），朋友圈跟随当前形象
      if (p.currentId && p.currentId !== prevId) {
        try { p.moments?.maybeAuto(); } catch { /* 补发失败不挡看动态 */ }
      }
      render();
    },
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('keydown', onKeydown);
      root.replaceChildren();
      root.classList.remove('moments');
    },
  };
}
