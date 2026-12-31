// 线 E W3-W5 合成数据真跑：迁移对账/回滚/贴贴包合并/会话机制/
// 每好友主动上限/借能力路由。只用合成旧数据，不读真实聊天。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createFriendStore, FRIEND_MODEL_KEY, FRIEND_BACKUP_KEY,
} from '../src/modules/friend-model.js';
import {
  migrateFriends, rollbackFriendMigration, planTietieFriendImport, repairOrphanFriends,
  applyTietieFriendImport, snapshotLegacy,
} from '../src/modules/friend-migrate.js';
import {
  buildConversations, buildSearchIndex, searchIndex, highlightRanges,
} from '../src/modules/conversations.js';
import { createProactive, normalizeSettings } from '../src/modules/proactive.js';
import {
  createFriendDelegate, parseFriendDeepLink, friendNotificationPayload,
  offlineDegradeNotice,
} from '../src/modules/friend-connect.js';
import { validatePluginPack, TIETIE_PACK } from '../src/modules/plugin-pack.js';

const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    _map: m,
  };
};
const NOW = new Date(2026, 11, 31, 12, 0).getTime();
const PRESETS = [
  { id: 'xiaotao', name: '小桃', avatarSrc: 'a.jpg', tag: '甜妹' },
  { id: 'lanjie', name: '澜姐', avatarSrc: 'b.jpg', tag: '御姐' },
  { id: 'tangtang', name: '糖糖', avatarSrc: 'c.jpg', tag: '甜心' },
];

function legacyStorage() {
  return mem({
    sa_avatar_v1: JSON.stringify({ presetId: 'lanjie', personaTexts: { lanjie: '澜姐人设' } }),
    sa_custom_personas_v1: JSON.stringify({
      personas: [{
        id: 'custom_abc1', name: '小满', concept: '邻家', appearance: '长发',
        personality: '温柔', relationship: '', voiceStyle: 'gentle',
        image: 'data:image/jpeg;base64,AAAA', personaText: '小满人设', createdAt: NOW - 9000,
      }],
      drafts: [],
    }),
    sa_chat_v1: JSON.stringify({
      v: 2,
      threads: {
        xiaotao: [
          { id: 'x1', role: 'user', text: '合成问题一', at: NOW - 5000 },
          { id: 'x2', role: 'assistant', text: '合成回答拿铁', at: NOW - 4000 },
        ],
        lanjie: [{ id: 'l1', role: 'assistant', text: '合成方案', at: NOW - 3000 }],
        custom_abc1: [{ role: 'user', text: '小满你好', at: NOW - 2000 }],
        ghost_friend: [{ role: 'assistant', text: '未知好友的话', at: NOW - 1000 }],
      },
    }),
    sa_intimacy_v1: JSON.stringify({
      v: 1,
      personas: {
        xiaotao: { score: 999, turns: 10, facts: 3, updatedAt: NOW - 100 },
        lanjie: { score: 520, turns: 5, facts: 1, updatedAt: NOW - 100 },
        custom_abc1: { score: 42, turns: 2, facts: 0, updatedAt: NOW - 100 },
      },
    }),
    sa_intimacy_mode: JSON.stringify({ v: 2, modes: { xiaotao: 'companion', lanjie: 'assistant' } }),
    sa_moments_v1: JSON.stringify({
      v: 1,
      posts: [
        { id: 'mo1', personaId: 'xiaotao', text: '合成动态一', createdAt: NOW - 8000 },
        { id: 'mo2', personaId: 'lanjie', text: '合成动态二', createdAt: NOW - 7000 },
        { id: 'mo-bad', personaId: 'xiaotao', text: '', createdAt: NOW - 6000 },
      ],
    }),
    sa_proactive_state_v1: JSON.stringify({ v: 2, unread: { xiaotao: 2, lanjie: 1 } }),
  });
}
const MEMORY_ITEMS = [
  { id: 'mem1', text: '共享事实合成', source: 'manual', created: NOW - 900 },
  { id: 'mem2', text: '小桃私密合成', source: 'chat', created: NOW - 800, friendId: 'xiaotao' },
];

test('W3 迁移：persona->friend、聊天回填、无归属/未知不丢、对账一致', () => {
  const storage = legacyStorage();
  const r = migrateFriends({
    storage, presets: PRESETS, memoryItems: MEMORY_ITEMS, now: () => NOW,
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.counts.friends, 5, '3预设+1自定义+1未知orphan');
  assert.equal(r.counts.messages, 5);
  assert.deepEqual(r.counts.messagesByFriend,
    { xiaotao: 2, lanjie: 1, custom_abc1: 1, ghost_friend: 1 });
  assert.equal(r.counts.intimacyByFriend.xiaotao, 999);
  assert.equal(r.counts.intimacyByFriend.lanjie, 520);
  assert.equal(r.counts.intimacyByFriend.custom_abc1, 42);
  assert.equal(r.counts.moments, 2);
  assert.equal(r.droppedMoments, 1, '坏动态行明说计数');
  assert.equal(r.counts.memories, 2);
  assert.equal(r.counts.sharedMemories, 1);
  assert.equal(r.pinnedFriendId, 'lanjie', 'currentPersona 首次置顶她');
  assert.ok(storage.getItem(FRIEND_BACKUP_KEY), '迁移前备份落盘');
  assert.match(r.exportJson, /friend-migration-backup/);
  const store = createFriendStore({ storage, now: () => NOW });
  assert.equal(store.conversation('lanjie').pinned, true);
  assert.equal(store.conversation('xiaotao').unread, 2);
  assert.equal(store.messagesFor('xiaotao')[1].friendId, 'xiaotao');
  assert.equal(store.intimacyOf('xiaotao').mode, 'companion');
  assert.equal(store.memoriesFor('lanjie').length, 1, '澜姐只见共享记忆，不串小桃私密');
  // 幂等：再跑不重迁
  const again = migrateFriends({ storage, presets: PRESETS, now: () => NOW + 1 });
  assert.equal(again.already, true);
  assert.equal(again.counts.messages, 5);
});

test('W3 无归属旧聊天 v1 归小桃', () => {
  const storage = mem({
    sa_avatar_v1: JSON.stringify({ presetId: 'lanjie' }),
    sa_chat_v1: JSON.stringify({
      messages: [{ role: 'user', text: '无归属合成', at: NOW - 100 }],
    }),
  });
  const r = migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.legacyChat, true);
  assert.deepEqual(r.counts.messagesByFriend, { xiaotao: 1 });
  assert.equal(r.memorySkipped, true, '没注入记忆明说跳过');
});

test('W3 备份写不下中止不动数据；落盘失败自动回滚旧键完好', () => {
  const quota = legacyStorage();
  const origSet = quota.setItem;
  quota.setItem = (k, v) => {
    if (k === FRIEND_BACKUP_KEY) throw new Error('QuotaExceeded');
    origSet(k, v);
  };
  const r1 = migrateFriends({ storage: quota, presets: PRESETS, now: () => NOW });
  assert.equal(r1.ok, false);
  assert.equal(r1.stage, 'backup');
  assert.equal(quota.getItem(FRIEND_MODEL_KEY), null, '中止不写新模型');

  const storage = legacyStorage();
  const legacyChat = storage.getItem('sa_chat_v1');
  const set2 = storage.setItem;
  storage.setItem = (k, v) => {
    if (k === FRIEND_MODEL_KEY) throw new Error('QuotaExceeded');
    set2(k, v);
  };
  const r2 = migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  assert.equal(r2.ok, false);
  assert.equal(r2.rolledBack, true);
  assert.equal(storage.getItem('sa_chat_v1'), legacyChat, '旧键全程未动');
});

test('W3 显式回滚恢复旧键删新模型', () => {
  const storage = legacyStorage();
  migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  storage.setItem('sa_chat_v1', '{"v":2,"threads":{}}');
  const r = rollbackFriendMigration({ storage });
  assert.equal(r.ok, true);
  assert.equal(storage.getItem(FRIEND_MODEL_KEY), null);
  assert.match(storage.getItem('sa_chat_v1'), /合成问题一/);
});

test('W3 贴贴包 v2.3.0 friends 兼容读 + 同id合并确认不覆盖聊天', () => {
  const pack = {
    kind: 'xiaotao.plugin-pack', schema: 1, id: 'tietie', name: '贴贴包',
    version: '2.3.0', description: '合成',
    persona: { mode: 'companion', intimacyScore: 999 },
    friends: [
      { friendId: 'xiaotao', name: '小桃', intimacyScore: 999 },
      { id: 'new_girl', name: '新姑娘', intimacyScore: 888, voice: 'sweet' },
    ],
    memorySeeds: [
      { text: '合成种子共享', kind: 'relationship' },
      { text: '合成种子给新姑娘', kind: 'fact', friendId: 'new_girl' },
    ],
    proactive: { enabled: true }, voice: {},
  };
  const validated = validatePluginPack(pack);
  assert.equal(validated.friends.length, 2);
  assert.equal(validated.memorySeeds[1].friendId, 'new_girl');

  const storage = legacyStorage();
  migrateFriends({ storage, presets: PRESETS, memoryItems: [], now: () => NOW });
  const plan = planTietieFriendImport(pack, { storage });
  assert.equal(plan.requiresConfirmation, true);
  assert.deepEqual(plan.newFriends.map((f) => f.id), ['new_girl']);
  assert.equal(plan.conflicts[0].existingMessages, 2);

  const refused = applyTietieFriendImport({ storage, pack, now: () => NOW });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'merge-confirmation-required');
  const store = createFriendStore({ storage, now: () => NOW });
  assert.equal(store.getFriend('new_girl'), null, '未确认整批不写');

  const applied = applyTietieFriendImport({
    storage, pack, confirmMerge: true, now: () => NOW,
  });
  assert.equal(applied.ok, true, applied.error);
  assert.equal(applied.added, 1);
  assert.equal(applied.merged, 1);
  assert.equal(store.messagesFor('xiaotao').length, 2, '现有聊天保留');
  assert.equal(store.intimacyOf('new_girl').score, 888);
  assert.equal(store.memoriesFor('new_girl').length, 2, '共享+她专属种子');
  assert.equal(store.memoriesFor('lanjie').length, 1, '不串新姑娘种子');
  // 重复导入种子去重
  const again = applyTietieFriendImport({
    storage, pack, confirmMerge: true, now: () => NOW,
  });
  assert.equal(again.seedsAdded, 0);
  assert.equal(again.seedsDeduped, 2);
});

test('W3 旧贴贴包（无 friends）批量展开八预设', () => {
  const storage = mem({});
  migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  const plan = planTietieFriendImport(TIETIE_PACK, { storage });
  assert.equal(plan.newFriends.length + plan.conflicts.length, 8);
});

test('W4 会话机制：置顶/免打扰灰点/草稿红字优先/归档/标未读/搜索定位', () => {
  const storage = legacyStorage();
  migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  const store = createFriendStore({ storage, now: () => NOW });
  store.setPinned('tangtang', true);
  store.setMuted('xiaotao', true);
  store.setDraft('lanjie', '没发完的话');
  store.markUnread('tangtang');
  const personas = PRESETS;
  const threads = {
    xiaotao: [{ id: 'x2', role: 'assistant', text: '合成回答拿铁', at: NOW - 4000 }],
    lanjie: [{ id: 'l1', role: 'assistant', text: '合成方案', at: NOW - 3000 }],
    tangtang: [],
  };
  let rows = buildConversations({
    personas, threads, conversationMeta: store.conversationMeta(),
    now: new Date(NOW),
  });
  assert.equal(rows[0].id, 'tangtang', '置顶区在上');
  assert.equal(rows[0].unread, 1, '标未读至少1');
  const xt = rows.find((r) => r.id === 'xiaotao');
  assert.equal(xt.badge, 'dot', '免打扰未读灰点');
  const lj = rows.find((r) => r.id === 'lanjie');
  assert.equal(lj.preview, '[草稿] 没发完的话');
  assert.equal(lj.previewKind, 'draft', '草稿优先于最后消息');
  // 归档消失、恢复回来、数据留
  store.archiveConversation('lanjie');
  rows = buildConversations({
    personas, threads, conversationMeta: store.conversationMeta(), now: new Date(NOW),
  });
  assert.equal(rows.some((r) => r.id === 'lanjie'), false);
  assert.equal(store.messagesFor('lanjie').length, 1, '归档数据留');
  store.restoreConversation('lanjie');
  store.clearDraft('lanjie');
  store.markRead('xiaotao');
  assert.equal(store.conversation('xiaotao').unread, 0);
  // 搜索定位
  const idx = buildSearchIndex({ personas, threads });
  const hits = searchIndex(idx, '拿铁');
  assert.equal(hits[0].locate.friendId, 'xiaotao');
  assert.equal(hits[0].locate.messageId, 'x2');
  assert.deepEqual(hits[0].highlights, [{ start: 4, end: 6 }]);
  assert.deepEqual(highlightRanges('拿铁拿铁', '拿铁'),
    [{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  const located = store.searchMessages('拿铁');
  assert.equal(located[0].messageId, 'x2');
  assert.equal(located[0].messageIndex, 1);
  assert.deepEqual(store.searchMessages('拿铁', { privateMode: true }), []);
});

test('W5 每好友主动：单独上限/免打扰/关闭 + 全局上限仍在 + 标题她名字', async () => {
  const storage = mem({});
  const delivered = [];
  const proactive = createProactive({
    storage, now: () => NOW,
    deliver: async (p) => { delivered.push(p); return 'native'; },
  });
  proactive.updateSettings({
    enabled: true, dailyCap: 10, minGapMs: 0,
    friends: {
      custom_abc1: { dailyCap: 1 },
      lanjie: { muted: true },
      tangtang: { enabled: false },
    },
  });
  assert.equal(normalizeSettings({ friends: { x: { dailyCap: 99 } } })
    .friends.x.dailyCap, 10);
  const idleInput = (persona, extra = {}) => ({
    now: NOW, persona, mode: 'assistant', foreground: false, ...extra,
  });
  proactive.noteChat(NOW - 9 * 3600e3, 'custom_abc1');
  const r1 = await proactive.evaluateOne(
    idleInput('custom_abc1', { friendName: '小满' }));
  assert.equal(r1.send, true, JSON.stringify(r1));
  assert.equal(r1.title, '小满', '自定义好友标题带她名字不塌小桃');
  assert.equal(r1.friendId, 'custom_abc1');
  assert.equal(r1.deepLink, 'xiaotao://chat/custom_abc1');
  assert.equal(delivered[0].friendId, 'custom_abc1');
  const r2 = await proactive.evaluateOne(
    idleInput('custom_abc1', { friendName: '小满' }));
  assert.equal(r2.reason, 'friend-daily-cap', '她单独上限1先到');
  proactive.noteChat(NOW - 9 * 3600e3, 'lanjie');
  const r3 = await proactive.evaluateOne(idleInput('lanjie'));
  assert.equal(r3.reason, 'muted-friend');
  proactive.noteChat(NOW - 9 * 3600e3, 'tangtang');
  const r4 = await proactive.evaluateOne(idleInput('tangtang'));
  assert.equal(r4.reason, 'friend-disabled');
  const ledger = proactive.ledger(NOW);
  assert.equal(ledger.byFriend.custom_abc1.sentToday, 1);
  assert.equal(ledger.sentToday, 1, '全局账同步');
  assert.equal(proactive.unreadCounts().byBot.custom_abc1, 1,
    '自定义好友未读不塌小桃');
});

test('W5 全局每日上限防八个人一起吵', async () => {
  const storage = mem({});
  const proactive = createProactive({
    storage, now: () => NOW, deliver: async () => 'native',
  });
  proactive.updateSettings({ enabled: true, dailyCap: 1, minGapMs: 0 });
  proactive.noteChat(NOW - 9 * 3600e3, 'xiaotao');
  const r1 = await proactive.evaluateOne({ now: NOW, persona: 'xiaotao' });
  assert.equal(r1.send, true);
  proactive.noteChat(NOW - 9 * 3600e3, 'lanjie');
  const r2 = await proactive.evaluateOne({ now: NOW, persona: 'lanjie' });
  assert.equal(r2.reason, 'daily-cap');
});

test('W5 通知直达解析 + payload 标题带名字', () => {
  assert.deepEqual(parseFriendDeepLink('xiaotao://chat/lanjie'),
    { friendId: 'lanjie', route: 'chat', deepLink: 'xiaotao://chat/lanjie' });
  assert.equal(parseFriendDeepLink('xiaotao://care/custom_abc1').friendId, 'custom_abc1');
  assert.equal(parseFriendDeepLink('https://evil.example/x'), null);
  const p = friendNotificationPayload({
    friendId: 'lanjie', friendName: '澜姐', title: '提醒你', body: 'x',
  });
  assert.match(p.title, /澜姐/);
  assert.equal(p.deepLink, 'xiaotao://chat/lanjie');
});

test('W5 借能力带 friendId、结果回她会话不串、离线降级明说', async () => {
  const storage = legacyStorage();
  migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  let seen = null;
  const connect = {
    configured: true, state: 'connected',
    dispatch: async (args) => {
      seen = args;
      return { text: '合成后台结果', cards: [], friend_id: args.friendId };
    },
  };
  const delegate = createFriendDelegate({ connect, storage, now: () => NOW });
  const r = await delegate.delegateForFriend({
    friendId: 'lanjie', friendName: '澜姐', purpose: '查合成资料',
    text: '查合成资料',
  });
  assert.equal(r.ok, true);
  assert.equal(seen.friendId, 'lanjie');
  assert.equal(seen.purpose, '查合成资料');
  assert.equal(r.appended, true);
  const store = createFriendStore({ storage, now: () => NOW });
  assert.match(store.messagesFor('lanjie').at(-1).body, /合成后台结果/);
  assert.equal(store.messagesFor('xiaotao').some((m) => /后台结果/.test(m.body)),
    false, '不串小桃会话');
  assert.equal(store.conversation('lanjie').unread, 2, '原1+结果1');

  const offline = createFriendDelegate({
    connect: {
      configured: true, state: 'offline',
      dispatch: async () => {
        const e = new Error('offline'); e.code = 'connect/offline'; throw e;
      },
    },
    storage, now: () => NOW,
  });
  const r2 = await offline.delegateForFriend({
    friendId: 'lanjie', friendName: '澜姐', text: 'x',
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.offline, true);
  assert.match(r2.notice, /Tailscale/);
  assert.match(offlineDegradeNotice('connect/not-configured', '澜姐'), /配对/);
});

test('备份导出不含头像大图原文只记校验和', () => {
  const storage = mem({
    sa_avatar_v1: JSON.stringify({ presetId: 'xiaotao', customSrc: 'data:image/jpeg;base64,SECRETIMG' }),
    sa_chat_v1: '{"v":2,"threads":{}}',
  });
  const { exportJson, backup } = snapshotLegacy(storage, NOW);
  assert.equal(exportJson.includes('SECRETIMG'), false);
  assert.ok(backup.checksums.sa_avatar_v1);
});

test('W5 dispatch 请求体带 friend metadata、结果回 friend_id', async () => {
  const { createDispatch } = await import('../src/modules/connect/dispatch.js');
  let body = null;
  const { dispatch } = createDispatch({
    getCfg: () => ({ base: 'http://host', model: '' }),
    getGeneration: () => 1,
    gateConfigured: () => {}, gatePrivate: () => {},
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      return {
        ok: true, status: 200,
        headers: { get: () => null },
        body: null,
        text: async () => 'data: {"delta":"合成结果"}\n\ndata: [DONE]\n\n',
      };
    },
    now: () => NOW,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
    makeError: (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra }),
    scrub: (s) => s,
    randomId: (p) => `${p}-1`,
    authHeaders: () => ({}),
    fetchInit: (extra) => extra,
    classifyHttp: () => new Error('http'),
    networkDetail: () => 'net',
    versionOf: () => null,
    noteSuccess: () => {}, noteFailure: () => {},
  });
  const r = await dispatch({
    text: '合成派单', friendId: 'lanjie', friendName: '澜姐', purpose: '查资料',
  });
  assert.equal(r.text, '合成结果');
  assert.equal(r.friend_id, 'lanjie');
  assert.deepEqual(body.metadata, {
    source: 'xiaotao-mobile', friend_id: 'lanjie',
    friend_name: '澜姐', purpose: '查资料',
  });
  assert.deepEqual(body.messages, [{ role: 'user', content: '合成派单' }],
    'messages 不塞好友私密上下文，后端身份不变');
});

test('W3 回归：空正文 error/typing 行不卡迁移（2026-12-31 真机根因）', () => {
  const storage = legacyStorage();
  const chat = JSON.parse(storage.getItem('sa_chat_v1'));
  // 真机形态：assistant 空正文 + status error（重试占位行）
  chat.threads.xiaotao.push(
    { id: 'e1', role: 'assistant', text: '', at: NOW - 500, status: 'error', retryText: '合成问题一' });
  chat.threads.lanjie.push(
    { id: 'e2', role: 'assistant', text: '', at: NOW - 400, status: 'error' });
  storage.setItem('sa_chat_v1', JSON.stringify(chat));
  const r = migrateFriends({
    storage, presets: PRESETS, memoryItems: MEMORY_ITEMS, now: () => NOW,
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.counts.messages, 7, '空正文行一条不丢、计数对齐');
  assert.equal(r.counts.messagesByFriend.xiaotao, 3);
  assert.equal(r.counts.messagesByFriend.lanjie, 2);
  const store = createFriendStore({ storage, now: () => NOW });
  const err = store.messagesFor('xiaotao').find((m) => m.id === 'e1');
  assert.equal(err.status, 'error');
  assert.equal(err.retryText, '合成问题一', '重试入口保留');
});

test('W3 回归：大体积旧键备份瘦身（只记校验和，原文原地保留）', () => {
  const storage = legacyStorage();
  const big = 'x'.repeat(200_000);
  const moments = JSON.parse(storage.getItem('sa_moments_v1'));
  moments.posts[0].imageData = `data:image/jpeg;base64,${big}`;
  storage.setItem('sa_moments_v1', JSON.stringify(moments));
  const chatBefore = storage.getItem('sa_chat_v1');
  const momentsBefore = storage.getItem('sa_moments_v1');
  const r = migrateFriends({
    storage, presets: PRESETS, memoryItems: MEMORY_ITEMS, now: () => NOW,
  });
  assert.equal(r.ok, true, r.error);
  const backup = JSON.parse(storage.getItem(FRIEND_BACKUP_KEY));
  assert.equal(backup.legacy.sa_moments_v1, null, '大键不整份复制进备份');
  assert.ok(backup.checksums.sa_moments_v1, '校验和在');
  assert.ok(backup.sizes.sa_moments_v1 > 200_000, '长度在');
  assert.ok(storage.getItem(FRIEND_BACKUP_KEY).length < 100_000,
    '备份整体瘦身，不吃配额');
  assert.equal(storage.getItem('sa_chat_v1'), chatBefore, '旧键只读未动');
  assert.equal(storage.getItem('sa_moments_v1'), momentsBefore, '旧键只读未动');
  // 模型里动态图只存一份
  const store = createFriendStore({ storage, now: () => NOW });
  assert.ok(store.momentsFor('xiaotao')[0].imageData.length > 200_000);
  // 回滚：删新模型、旧键原样还在
  const rb = rollbackFriendMigration({ storage });
  assert.equal(rb.ok, true, rb.error);
  assert.equal(storage.getItem('sa_moments_v1'), momentsBefore);
});

test('W3 回归：非法线程 id 折入小桃时逐好友计数累加不覆盖', () => {
  const storage = mem({
    sa_avatar_v1: JSON.stringify({ presetId: 'xiaotao' }),
    sa_chat_v1: JSON.stringify({
      v: 2,
      threads: {
        xiaotao: [{ id: 'a', role: 'user', text: '一', at: NOW - 300 }],
        'bad id!': [
          { id: 'b', role: 'user', text: '二', at: NOW - 200 },
          { id: 'c', role: 'assistant', text: '三', at: NOW - 100 },
        ],
      },
    }),
  });
  const r = migrateFriends({ storage, presets: PRESETS, now: () => NOW });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.counts.messages, 3);
  assert.equal(r.counts.messagesByFriend.xiaotao, 3);
});

test('孤儿 custom 好友修复：旧键坏行回填+无旧键从招呼认名，聊天不动', () => {
  const storage = mem({
    sa_custom_personas_v1: JSON.stringify({ personas: [{
      id: 'custom_bad1', name: '小小飞', concept: 'x'.repeat(300),
      appearance: '长发', image: 'data:image/jpeg;base64,' + 'A'.repeat(700_000),
      personaText: '小小飞人设', voiceStyle: 'sweet', createdAt: NOW - 9000,
    }], drafts: [] }),
    sa_chat_v1: JSON.stringify({ v: 2, threads: {
      custom_bad1: [{ id: 'b1', role: 'assistant', text: '晚上好，我是小小飞，刚来到你身边。', at: NOW - 8000 }],
      custom_gone1: [{ id: 'g1', role: 'assistant', text: '晚上好，我是阿梨，刚来到你身边。', at: NOW - 7000 }],
    } }),
  });
  // 模拟已迁移存量：好友表里两行都是孤儿（name=id、无头像）
  const model = { v: 1, migratedAt: NOW - 1000, source: 'legacy-persona-v1', updatedAt: NOW,
    friend: [
      { id: 'xiaotao', name: '小桃', kind: 'preset' },
      { id: 'custom_bad1', name: 'custom_bad1', kind: 'orphan' },
      { id: 'custom_gone1', name: 'custom_gone1', kind: 'orphan' },
    ],
    conversation: {}, intimacy: {}, moment: [], memory: [],
    message: [
      { id: 'b1', friendId: 'custom_bad1', role: 'assistant', body: '晚上好，我是小小飞，刚来到你身边。', ts: NOW - 8000 },
      { id: 'g1', friendId: 'custom_gone1', role: 'assistant', body: '晚上好，我是阿梨，刚来到你身边。', ts: NOW - 7000 },
    ] };
  storage.setItem(FRIEND_MODEL_KEY, JSON.stringify(model));
  const r = repairOrphanFriends({ storage, now: () => NOW });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.repaired.sort(), ['custom_bad1', 'custom_gone1']);
  const store = createFriendStore({ storage, now: () => NOW });
  const bad = store.getFriend('custom_bad1');
  assert.equal(bad.name, '小小飞');
  assert.equal(bad.persona, '小小飞人设');
  assert.equal(bad.avatar, 'assets/presets/xiaoxiaofei-real-avatar.jpg', '小小飞换真人锚点图');
  assert.equal(bad.kind, 'custom');
  const gone = store.getFriend('custom_gone1');
  assert.equal(gone.name, '阿梨', '旧键没了从招呼消息认名');
  assert.match(gone.persona, /阿梨/);
  assert.equal(store.messagesFor('custom_bad1').length, 1, '聊天不动');
  const again = repairOrphanFriends({ storage, now: () => NOW });
  assert.deepEqual(again.repaired, [], '幂等无变化不落盘');
});

test('两个小小飞去重合并：真人一位、双源聊天全保留、通讯录同源', () => {
  const img = 'data:image/jpeg;base64,' + 'B'.repeat(100);
  const storage = mem({
    sa_custom_personas_v1: JSON.stringify({ personas: [
      { id: 'custom_q1', name: '小小飞', concept: 'Q版练剑', appearance: 'Q版',
        image: img, personaText: 'Q版小小飞人设', voiceStyle: 'sweet', createdAt: NOW - 9000 },
      { id: 'custom_orphan1', name: '小小飞', concept: '真人', appearance: '江南',
        image: img, personaText: '真人小小飞人设', voiceStyle: 'sweet', createdAt: NOW - 8000 },
    ], drafts: [] }),
    sa_chat_v1: JSON.stringify({ v: 2, threads: {
      custom_q1: [
        { id: 'q1', role: 'assistant', text: '想怎么抱我', at: NOW - 5000 },
        { id: 'dup', role: 'user', text: '同一条', at: NOW - 4000 },
      ],
      custom_orphan1: [
        { id: 'o1', role: 'assistant', text: '晚上好，我是小小飞', at: NOW - 7000 },
        { id: 'dup', role: 'user', text: '同一条', at: NOW - 4000 },
      ],
    } }),
    sa_intimacy_v1: JSON.stringify({ personas: {
      custom_q1: { score: 999, turns: 10, facts: 3, updatedAt: NOW - 100 },
      custom_orphan1: { score: 42, turns: 2, facts: 1, updatedAt: NOW - 200 },
    } }),
    sa_avatar_v1: JSON.stringify({ presetId: 'custom_orphan1', personaTexts: {} }),
    sa_proactive_state_v1: JSON.stringify({ unread: { custom_q1: 1, custom_orphan1: 2 } }),
    sa_moments_v1: JSON.stringify({ posts: [
      { id: 'mo1', personaId: 'custom_orphan1', body: '动态', ts: NOW - 3000 },
    ] }),
  });
  const model = { v: 1, migratedAt: NOW - 1000, source: 'legacy-persona-v1', updatedAt: NOW,
    friend: [
      { id: 'xiaotao', name: '小桃', kind: 'preset' },
      { id: 'custom_q1', name: '小小飞', avatar: img, persona: 'Q版小小飞人设', kind: 'custom', createdAt: NOW - 9000 },
      { id: 'custom_orphan1', name: '小小飞', kind: 'custom', createdAt: NOW - 8000 },
    ],
    conversation: {
      custom_q1: { friendId: 'custom_q1', unread: 1, pinned: true, pinnedAt: NOW - 100 },
      custom_orphan1: { friendId: 'custom_orphan1', unread: 2 },
    },
    intimacy: {
      custom_q1: { score: 999, turns: 10, facts: 3, mode: 'companion', updatedAt: NOW - 100 },
      custom_orphan1: { score: 42, turns: 2, facts: 1, mode: 'assistant', updatedAt: NOW - 200 },
    },
    moment: [{ id: 'mo1', friendId: 'custom_orphan1', personaId: 'custom_orphan1', body: '动态', ts: NOW - 3000 }],
    memory: [{ id: 'mem1', friendId: 'custom_orphan1', body: '记得', ts: NOW - 3000 }],
    message: [
      { id: 'o1', friendId: 'custom_orphan1', role: 'assistant', body: '晚上好，我是小小飞', ts: NOW - 7000 },
      { id: 'q1', friendId: 'custom_q1', role: 'assistant', body: '想怎么抱我', ts: NOW - 5000 },
      { id: 'dup', friendId: 'custom_q1', role: 'user', body: '同一条', ts: NOW - 4000 },
      { id: 'dup', friendId: 'custom_orphan1', role: 'user', body: '同一条', ts: NOW - 4000 },
    ] };
  storage.setItem(FRIEND_MODEL_KEY, JSON.stringify(model));
  const r = repairOrphanFriends({ storage, now: () => NOW });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.merged.canonical, 'custom_q1');
  assert.deepEqual(r.merged.removed, ['custom_orphan1']);
  const store = createFriendStore({ storage, now: () => NOW });
  const xxf = store.listFriends().filter((f) => f.name === '小小飞');
  assert.equal(xxf.length, 1, '消息列表只剩一位');
  assert.equal(xxf[0].avatar, 'assets/presets/xiaoxiaofei-real-avatar.jpg', '真人形象');
  assert.deepEqual(store.messagesFor('custom_q1').map((m) => m.id),
    ['o1', 'q1', 'dup'], '双源聊天合并去重按时间');
  assert.equal(store.load().model.intimacy.custom_q1.score, 999);
  assert.equal(store.load().model.intimacy.custom_q1.turns, 12);
  assert.equal(store.conversation('custom_q1').unread, 3);
  assert.equal(store.conversation('custom_q1').pinned, true);
  assert.equal(store.load().model.moment[0].friendId, 'custom_q1');
  assert.equal(store.load().model.memory[0].friendId, 'custom_q1');
  const personas = JSON.parse(storage.getItem('sa_custom_personas_v1')).personas
    .filter((c) => c.name === '小小飞');
  assert.equal(personas.length, 1, '通讯录同源只剩一位');
  assert.equal(personas[0].id, 'custom_q1');
  const threads = JSON.parse(storage.getItem('sa_chat_v1')).threads;
  assert.deepEqual(Object.keys(threads), ['custom_q1']);
  assert.deepEqual(threads.custom_q1.map((m) => m.id), ['o1', 'q1', 'dup']);
  assert.equal(JSON.parse(storage.getItem('sa_avatar_v1')).presetId, 'custom_q1');
  assert.equal(JSON.parse(storage.getItem('sa_proactive_state_v1')).unread.custom_q1, 3);
  const again = repairOrphanFriends({ storage, now: () => NOW });
  assert.equal(again.merged, null, '幂等');
  assert.equal(store.messagesFor('custom_q1').length, 3);
});
