// 合并波装配接线钉子（2026-12-31 五线合并）：
// 置顶/免打扰单真源（E conversationMeta）、旧 D 账折入、
// 系统信号行进消息列表不重复、memory 带 friendId 静态闸、
// 加好友回调入 E 表静态闸。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { createFriendPrefs, FRIEND_PREFS_KEY } =
  await import('../src/modules/friend-prefs.js');
const { createFriendStore } = await import('../src/modules/friend-model.js');
const { migrateFriends } = await import('../src/modules/friend-migrate.js');
const { mountHome } = await import('../src/components/home.js');

const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
};
const PRESETS = [
  { id: 'xiaotao', name: '小桃', avatarSrc: 'a.jpg' },
  { id: 'lanjie', name: '澜姐', avatarSrc: 'b.jpg' },
];
function migratedStorage(extra = {}) {
  const storage = mem({
    sa_chat_v1: JSON.stringify({ v: 2, threads: { xiaotao: [], lanjie: [] } }),
    ...extra,
  });
  const r = migrateFriends({ storage, presets: PRESETS, memoryItems: [] });
  assert.equal(r.ok, true, `迁移应成功：${r.error || ''}`);
  return storage;
}

test('置顶/免打扰单真源：资料页写 E，列表 meta 读同一份', () => {
  const storage = migratedStorage();
  const prefs = createFriendPrefs({ storage });
  prefs.setPinned('lanjie', true);
  prefs.setMuted('lanjie', true);
  const meta = createFriendStore({ storage }).conversationMeta();
  assert.equal(meta.lanjie.pinned, true, 'E meta 置顶');
  assert.equal(meta.lanjie.muted, true, 'E meta 免打扰');
  assert.deepEqual(prefs.get('lanjie'), { pinned: true, muted: true, addedAt: 0 });
  // 旧账里不留第二份 pinned/muted
  const legacy = JSON.parse(storage.getItem(FRIEND_PREFS_KEY) || '{"prefs":{}}');
  assert.equal(legacy.prefs.lanjie?.pinned, undefined);
  assert.equal(legacy.prefs.lanjie?.muted, undefined);
  // 取消也走 E
  prefs.setPinned('lanjie', false);
  assert.equal(createFriendStore({ storage }).conversationMeta().lanjie.pinned, false);
});

test('旧 D 账折入 E：迁移前写的置顶/免打扰不丢，折后剥掉', () => {
  const storage = migratedStorage({
    [FRIEND_PREFS_KEY]: JSON.stringify({
      v: 1,
      prefs: { lanjie: { pinned: true, muted: true, addedAt: 123 } },
    }),
  });
  const prefs = createFriendPrefs({ storage });
  assert.deepEqual(prefs.get('lanjie'), { pinned: true, muted: true, addedAt: 123 });
  const meta = createFriendStore({ storage }).conversationMeta();
  assert.equal(meta.lanjie.pinned, true, '折入 E 置顶');
  assert.equal(meta.lanjie.muted, true, '折入 E 免打扰');
  const legacy = JSON.parse(storage.getItem(FRIEND_PREFS_KEY));
  assert.deepEqual(legacy.prefs.lanjie, { pinned: false, muted: false, addedAt: 123 },
    '旧账只剩 addedAt');
});

test('未迁移暂存、入表后折入：新好友先置顶后入表不丢', () => {
  const storage = mem();
  const prefs = createFriendPrefs({ storage });
  prefs.setPinned('custom_new', true);
  assert.equal(prefs.get('custom_new').pinned, true, '未迁移读暂存账');
  const r = migrateFriends({ storage, presets: PRESETS, memoryItems: [] });
  assert.equal(r.ok, true);
  const fs = createFriendStore({ storage });
  assert.equal(fs.upsertFriend({ id: 'custom_new', name: '新朋友' }).ok, true);
  assert.equal(prefs.get('custom_new').pinned, true, '入表后仍置顶');
  assert.equal(fs.conversationMeta().custom_new.pinned, true, '已折入 E 真源');
});

test('系统信号行进列表：混排渲染、直达对应屏、不与硬编码行重复', () => {
  document.body.replaceChildren();
  dom.localStorage.clear();
  const phone = buildPhone(document);
  const screen = phone.querySelector('#screen-home');
  const gotos = [];
  const home = mountHome(screen, {
    theme: 'xiaotao',
    counts: {
      memoryActive: 5, memoryCandidate: 2, tasksOpen: 3, tasksOverdue: 1,
      momentsUnread: 1, needYou: 0,
    },
    conversations: [
      {
        friendId: 'xiaotao', id: 'xiaotao', name: '小桃', avatarSrc: 'a.jpg',
        preview: '早呀', previewKind: 'message', timeLabel: '09:40',
        unread: 0, badge: 'none', pinned: false, muted: false, lastAt: 300,
      },
      {
        id: 'sys-memory', kind: 'system', systemKind: 'memory', name: '记忆',
        goto: 'memory', preview: '她想确认一下', timeLabel: '09:13',
        unread: 2, lastAt: 200,
      },
      {
        id: 'sys-schedule', kind: 'system', systemKind: 'schedule',
        name: '日程提醒', goto: 'tasks', preview: '今天还剩 3 件事',
        timeLabel: '08:50', unread: 1, lastAt: 100,
      },
    ],
    onGoto: (r) => gotos.push(r),
    onOpenConversation: () => {},
  });
  const rows = [...screen.querySelectorAll('.home-row')];
  const names = rows.map((r) => r.querySelector('.home-row__name').textContent);
  assert.deepEqual(names, ['小桃', '记忆', '日程提醒', '她的动态', '贴身秘书', '连接主机'],
    '系统行混排且记忆/日程不重复出硬编码行');
  dom.fire(rows[1], 'click', {});
  dom.fire(rows[2], 'click', {});
  assert.deepEqual(gotos, ['memory', 'tasks'], '系统行直达对应屏不进聊天');
  assert.equal(rows[1].dataset.friendId, undefined, '系统行无 friendId');
  home.destroy();
});

test('装配静态闸：启动迁移/memory friendId/系统信号/加好友回调都在装配层', () => {
  const asm = readFileSync(new URL('../src/app/assembly.js', import.meta.url), 'utf8');
  assert.match(asm, /ensureFriendMigrated\(\);[\s\S]{0,400}buildConversations|buildConversations[\s\S]{0,2000}buildSystemSignals/);
  assert.match(asm, /buildSystemSignals\(\{/);
  assert.match(asm, /function onFriendAdded\(/);
  assert.match(asm, /fs\.upsertFriend\(/);
  assert.match(asm, /memory\.add\(r\.text, \{[^}]*friendId \}\)/);
  const props = readFileSync(new URL('../src/app/props.js', import.meta.url), 'utf8');
  assert.match(props, /case 'avatar':[\s\S]{0,200}onFriendAdded/);
  const chat = readFileSync(new URL('../src/components/chat-stream.js', import.meta.url), 'utf8');
  assert.match(chat, /memory\.recall\(userText, 5, \{ friendId: threadId\(\) \}\)/);
  assert.match(chat, /memory\.add\(plainText, \{ source: '聊天', friendId: threadId\(\) \}\)/);
});
