// 线C：friendId 命名空间隔离 + 系统会话混排信号
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeFriendId, momentsForFriend, isSharedMemory, memoryVisibleTo,
  memoriesForFriend, memoryCategory, weekStrip, scheduleGroups,
  overdueLabel, buildSystemSignals, mergeConversationRows,
} from '../src/modules/friend-scope.js';
import { createMoments } from '../src/modules/moments.js';
import { admit } from '../src/modules/governance.js';

test('自定义好友 id 不被吞，空值归一化', () => {
  assert.equal(normalizeFriendId(' custom-abc '), 'custom-abc');
  assert.equal(normalizeFriendId(''), '');
  assert.equal(normalizeFriendId(null), '');
});
test('动态按 friendId 隔离，旧 personaId 兼容', () => {
  const posts = [
    { id: '1', personaId: 'xiaotao', text: 'a', createdAt: 3 },
    { id: '2', friendId: 'lanjie', personaId: 'lanjie', text: 'b', createdAt: 2 },
    { id: '3', friendId: 'custom-x', text: 'c', createdAt: 1 },
  ];
  assert.deepEqual(momentsForFriend(posts, 'xiaotao').map(p => p.id), ['1']);
  assert.deepEqual(momentsForFriend(posts, 'custom-x').map(p => p.id), ['3']);
});
test('记忆：共享脱敏事实全可见，有归属只对本人', () => {
  const shared = { text: '不吃辣' };
  const priv = { text: '只跟小桃说的事', friendId: 'xiaotao' };
  assert.equal(isSharedMemory(shared), true);
  assert.equal(memoryVisibleTo(shared, 'lanjie'), true);
  assert.equal(memoryVisibleTo(priv, 'xiaotao'), true);
  assert.equal(memoryVisibleTo(priv, 'lanjie'), false);
  assert.equal(memoriesForFriend([shared, priv], 'lanjie').length, 1);
});
test('记忆分类', () => {
  assert.equal(memoryCategory({ text: 'x', category: '家里' }), '家里');
  assert.equal(memoryCategory({ text: '想吃糖醋排骨' }), '口味');
  assert.equal(memoryCategory({ text: '车停在 B2' }), '日常');
});
test('周历条与日程分组/逾期', () => {
  const now = new Date(2026, 11, 31, 21, 47);
  const tasks = [
    { b: '跨年', t: '23:55', date: '2026-12-31', done: false },
    { b: '复查', t: '14:00', date: '2027-01-01', done: false },
    { b: '补猫粮', t: '09:00', date: '2026-12-30', done: false },
  ];
  const strip = weekStrip(tasks, now);
  assert.equal(strip.find(d => d.today).day, 31);
  assert.match(scheduleGroups(tasks, now).find(g => g.isToday).label, /今天/);
  assert.equal(overdueLabel(tasks[2], now), '已逾期 1 天');
});
test('系统会话信号：三行同形、未读真数、私密不带正文', () => {
  const now = new Date(2026, 11, 31, 21, 47);
  const rows = buildSystemSignals({
    momentsPosts: [{ personaId: 'xiaotao', text: '阳台的花开了', createdAt: now.getTime() - 12 * 60000 }],
    momentsUnread: { xiaotao: 2, lanjie: 1 },
    friendNames: { xiaotao: '小桃' },
    memoryCandidates: [{ text: '周五陪妈妈复查', created: now.getTime() - 3600000 }],
    tasks: [{ b: '陪小桃跨年', t: '23:55', date: '2026-12-31', done: false }],
    now,
  });
  assert.equal(rows.length, 3);
  assert.equal(rows.find(r => r.id === 'sys-moments').unread, 3);
  assert.equal(rows.find(r => r.id === 'sys-moments').timeLabel, '21:35');
  const priv = buildSystemSignals({
    momentsPosts: [{ personaId: 'xiaotao', text: '秘密', createdAt: now.getTime() }],
    privateMode: true, now,
  });
  assert.ok(!priv[0].preview.includes('秘密'));
  assert.deepEqual(buildSystemSignals({ now }), []);
});
test('混排按 lastAt 倒序', () => {
  const merged = mergeConversationRows(
    [{ id: 'xiaotao', lastAt: 100 }],
    [{ id: 'sys-memory', lastAt: 200 }, { id: 'sys-moments', lastAt: 50 }]);
  assert.deepEqual(merged.map(r => r.id), ['sys-memory', 'xiaotao', 'sys-moments']);
});
test('moments 自定义好友归属不串人 + 用户帖 + 赞名单去重', () => {
  const store = new Map();
  const storage = { get: k => store.get(k), set: (k, v) => store.set(k, v), remove: k => store.delete(k) };
  let t = new Date(2026, 11, 31, 20, 0).getTime();
  const m = createMoments({ storage, now: () => t });
  const r = m.post({ personaId: 'custom-x', text: '自定义好友的动态', source: 'manual' });
  assert.equal(r.post.friendId, 'custom-x');
  assert.equal(m.unreadCount('custom-x'), 1);
  assert.equal(m.unreadCount('xiaotao'), 0);
  m.markSeen('custom-x');
  t += 61000;
  const u = m.postAsUser({ friendId: 'custom-x', text: '跨年夜，她也在。', location: '上海 · 安亭', visibility: 'only-her' });
  assert.equal(u.post.author, 'user');
  m.likeByFriend(u.post.id, 'lanjie', '澜姐');
  m.likeByFriend(u.post.id, 'lanjie', '澜姐');
  assert.equal(m.list().find(p => p.id === u.post.id).likes.length, 1);
  const m2 = createMoments({ storage, now: () => t });
  assert.equal(m2.list().find(p => p.id === r.post.id).friendId, 'custom-x');
});
test('记忆 admit 跨作用域不吸收', () => {
  const db = { schema: 2, device_id: 't', lamport: 0, items: [], tombstones: [], edges: [], audit: [], meta: {} };
  const now = Date.now();
  const a = admit(db, { text: '他周五要陪妈妈去医院复查', source: 'manual', friendId: 'xiaotao' }, now);
  assert.equal(a.item.scope, 'friend');
  const b = admit(db, { text: '他周五要陪妈妈去医院复查', source: 'manual', friendId: 'lanjie' }, now + 1000);
  assert.notEqual(b.item.id, a.item.id);
  const c = admit(db, { text: '他不吃辣', source: 'manual' }, now + 2000);
  assert.equal(c.item.scope, 'shared');
});

import { createSecretary } from '../src/modules/secretary.js';
test('日程共享 + companionId 记谁陪你记着（提醒/任务）', async () => {
  const kvMap = new Map();
  const kv = { get: k => kvMap.get(k) ?? null, set: (k, v) => kvMap.set(k, v), remove: k => kvMap.delete(k) };
  const T0 = new Date(2026, 11, 31, 9, 0).getTime();
  const s = createSecretary({ kv, now: () => T0 });
  await s.load();
  const r = s.createReminder({
    title: '陪妈妈复查', rule: { type: 'once', at: T0 + 3600e3 },
    companionId: 'xiaotao', companionName: '小桃',
  });
  assert.equal(r.companionId, 'xiaotao');
  const t = s.createTask({ title: '补猫粮', companionId: 'nuanjie', companionName: '暖姐' });
  assert.equal(t.companionName, '暖姐');
  // 系统信号：日程提醒行认秘书提醒，未读=到期/今天
  const rows = buildSystemSignals({
    reminders: [{ title: '陪妈妈复查', status: 'due', fireAt: T0 }],
    now: new Date(T0),
  });
  assert.equal(rows[0].id, 'sys-schedule');
  assert.equal(rows[0].unread, 1);
});
