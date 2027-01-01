// 线A 消息页逻辑守门（2026-12-31）：friendId 导航/砍 currentPersona/
// 排序（置顶区>last_msg_at）/未读双信号/总未读排免打扰/草稿/归档/
// 搜索定位/长按菜单/加好友入口。表面像素等新设计稿，不在此断言。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';
import {
  buildConversations, buildSearchIndex, searchIndex, totalUnread,
} from '../src/modules/conversations.js';

const dom = installDom();
const { document } = dom;
const { mountHome } = await import('../src/components/home.js');
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');

const NOW = new Date(2026, 11, 31, 9, 43);
const at = (d, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime();
const FRIENDS = [
  { id: 'xiaotao', name: '小桃', avatarSrc: 'a.jpg', addedAt: at(1) },
  { id: 'lanjie', name: '澜姐', avatarSrc: 'b.jpg', addedAt: at(2) },
  { id: 'tangtang', name: '糖糖', avatarSrc: 'c.jpg', addedAt: at(3) },
  { id: 'nuanjie', name: '暖姐', avatarSrc: 'd.jpg', addedAt: at(4) },
];
const THREADS = {
  xiaotao: [{ id: 'm1', role: 'assistant', text: '热牛奶放楼下了', at: at(31, 9, 40) }],
  lanjie: [{ id: 'm2', role: 'assistant', text: '方案排好了', at: at(31, 9, 14) }],
  tangtang: [{ id: 'm3', role: 'assistant', text: '新裙子只给你看', at: at(30, 20) }],
  nuanjie: [],
};

test('排序：置顶区在上（后置顶在前），其余 last_msg_at 倒序，无消息垫后', () => {
  const rows = buildConversations({
    friends: FRIENDS, threads: THREADS, now: NOW,
    conversationMeta: {
      lanjie: { pinned: true, pinnedAt: 100 },
      tangtang: { pinned: true, pinnedAt: 200 },
    },
  });
  assert.deepEqual(rows.map((r) => r.friendId),
    ['tangtang', 'lanjie', 'xiaotao', 'nuanjie']);
  assert.equal(rows[0].pinned, true);
  assert.equal(rows[2].pinned, false);
});

test('未读双信号：普通 count、免打扰 dot、标未读至少 1、总未读排免打扰', () => {
  const rows = buildConversations({
    friends: FRIENDS, threads: THREADS, now: NOW,
    unreadByBot: { xiaotao: 2, lanjie: 5 },
    conversationMeta: {
      lanjie: { muted: true },
      tangtang: { markedUnread: true },
    },
  });
  const byId = Object.fromEntries(rows.map((r) => [r.friendId, r]));
  assert.equal(byId.xiaotao.badge, 'count');
  assert.equal(byId.lanjie.badge, 'dot', '免打扰只留灰点');
  assert.equal(byId.lanjie.muted, true);
  assert.equal(byId.tangtang.unread, 1, '标未读至少 1');
  assert.equal(byId.nuanjie.badge, 'none');
  assert.equal(totalUnread(rows), 3, '总数=小桃2+糖糖1，澜姐免打扰不计');
  assert.equal(totalUnread([]), 0);
  assert.equal(totalUnread(null), 0);
});

test('草稿预览优先、归档隐藏、私密不露草稿', () => {
  const meta = {
    xiaotao: { draft: '晚上一起吃饭吗' },
    tangtang: { archived: true },
  };
  const rows = buildConversations({
    friends: FRIENDS, threads: THREADS, conversationMeta: meta, now: NOW,
  });
  assert.deepEqual(rows.map((r) => r.friendId), ['xiaotao', 'lanjie', 'nuanjie']);
  assert.equal(rows[0].preview, '[草稿] 晚上一起吃饭吗');
  assert.equal(rows[0].previewKind, 'draft');
  const withArchived = buildConversations({
    friends: FRIENDS, threads: THREADS, conversationMeta: meta,
    includeArchived: true, now: NOW,
  });
  assert.equal(withArchived.length, 4);
  const priv = buildConversations({
    friends: FRIENDS, threads: THREADS, conversationMeta: meta,
    privateMode: true, now: NOW,
  });
  assert.equal(priv[0].previewKind, 'message');
  assert.doesNotMatch(priv[0].preview, /吃饭/);
});

test('行字段无游戏化信息：无 current/lv/亲密度/在线', () => {
  const rows = buildConversations({
    friends: FRIENDS.map((f) => ({ ...f, lv: '专属 999' })),
    threads: THREADS, now: NOW,
  });
  for (const r of rows) {
    assert.equal('current' in r, false);
    assert.equal('lv' in r, false);
    assert.equal('online' in r, false);
    assert.equal('intimacy' in r, false);
  }
});

test('搜索命中带 friendId+locate+highlights', () => {
  const idx = buildSearchIndex({ personas: FRIENDS, threads: THREADS });
  const hits = searchIndex(idx, '热牛奶');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].friendId, 'xiaotao');
  assert.deepEqual(hits[0].locate,
    { friendId: 'xiaotao', messageId: 'm1', index: 0 });
  assert.deepEqual(hits[0].highlights, [{ start: 0, end: 3 }]);
});

test('DOM：置顶灰底类/免打扰铃+灰点/草稿红字/加好友/长按菜单动作上抛', () => {
  document.body.replaceChildren();
  dom.localStorage.clear();
  const phone = buildPhone(document);
  const screen = phone.querySelector('#screen-home');
  const conversations = buildConversations({
    friends: FRIENDS, threads: THREADS, now: NOW,
    unreadByBot: { lanjie: 5 },
    conversationMeta: {
      tangtang: { pinned: true, pinnedAt: 9 },
      lanjie: { muted: true },
      xiaotao: { draft: '晚上一起吃饭吗' },
    },
  });
  const opened = [];
  const actions = [];
  const home = mountHome(screen, {
    theme: 'xiaotao', counts: { memoryActive: 1 },
    conversations, searchIndex: [],
    onGoto: () => {},
    onOpenConversation: (id, locate) => opened.push([id, locate]),
    onConversationAction: (id, action) => actions.push([id, action]),
  });
  const rows = [...screen.querySelectorAll('.home-row[data-friend-id]')];
  assert.deepEqual(rows.map((r) => r.dataset.friendId),
    ['tangtang', 'xiaotao', 'lanjie', 'nuanjie']);
  assert.equal(rows[0].classList.contains('home-row--pin'), true, '置顶行灰底类');
  assert.equal(rows[1].querySelector('.home-row__prev').classList.contains('is-draft'), true);
  assert.match(rows[1].textContent, /\[草稿\] 晚上一起吃饭吗/);
  assert.ok(rows[2].querySelector('.home-row__mute'), '免打扰铃图标');
  assert.ok(rows[2].querySelector('.home-row__avdot'), '免打扰灰点');
  assert.equal(rows[2].querySelector('.home-row__avbadge'), null, '免打扰无数字角标');
  assert.doesNotMatch(screen.textContent, /亲密度|专属|当前|心动/);
  // 点谁聊谁
  dom.fire(rows[2], 'click', {});
  assert.deepEqual(opened, [['lanjie', null]]);
  // 加好友入口已迁壳顶栏（微信式，9e1b238）：消息列表不自造入口，
  // 通讯录页顶栏「添加朋友」点击上抛 add-friend 给装配层。
  assert.equal(screen.querySelector('[data-action="add-friend"]'), null,
    '消息列表内无加好友钮');
  const topActions = [];
  const shell = mountAppShell(phone, {
    store: createStore({
      route: 'avatar', theme: 'xiaotao', online: true, llmConfigured: false,
      counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
    }),
    onTopAction: (a) => topActions.push(a),
  });
  const addBtn = phone.querySelector('.app-shell__addfriendbtn');
  assert.ok(addBtn, '壳顶栏有添加朋友钮');
  assert.equal(addBtn.getAttribute('aria-label'), '添加朋友');
  assert.equal(addBtn.hidden, false, '通讯录页顶栏露添加朋友');
  dom.fire(addBtn, 'click', {});
  assert.deepEqual(topActions, ['add-friend']);
  shell.destroy();
  // 右键菜单：置顶/免打扰/标未读/归档，点动作上抛
  dom.fire(rows[1], 'contextmenu', { preventDefault() {} });
  const items = [...screen.querySelectorAll('.home-msg__menu-item')];
  assert.deepEqual(items.map((i) => i.textContent),
    ['置顶聊天', '消息免打扰', '标为未读', '归档聊天']);
  dom.fire(items[0], 'click', {});
  assert.deepEqual(actions, [['xiaotao', 'pin']]);
  home.destroy();
});
