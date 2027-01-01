// 线 D 逻辑钉子：好友偏好账/排序、自定义好友未读、导入解析、
// 创建加好友招呼进线程+未读+1、删好友二次确认、皮肤与好友解耦文案。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { createFriendPrefs, sortByFriendPrefs } =
  await import('../src/modules/friend-prefs.js');
const { parseChatRecord, personaDraftFromRecord } =
  await import('../src/modules/chat-import.js');
const { createProactive } = await import('../src/modules/proactive.js');
const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
const { createAvatarStore } = await import('../src/modules/avatar.js');
const { customPersonaStore } = await import('../src/modules/custom-persona.js');
const { friendPrefs } = await import('../src/modules/friend-prefs.js');

function mem() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('friend-prefs：置顶/免打扰/加入时间落账与排序', () => {
  const prefs = createFriendPrefs({ storage: mem(), now: () => 1000 });
  prefs.markAdded('custom_a', 500);
  prefs.markAdded('custom_a', 900);
  assert.equal(prefs.get('custom_a').addedAt, 500, 'addedAt 不覆盖');
  prefs.setPinned('lanjie', true);
  prefs.setMuted('custom_a', true);
  assert.deepEqual(prefs.get('custom_a'), { pinned: false, muted: true, addedAt: 500 });
  const sorted = sortByFriendPrefs(
    [{ id: 'x', lastAt: 9999 }, { id: 'lanjie', lastAt: 1 },
     { id: 'custom_a', lastAt: 0 }, { id: 'y', lastAt: 600 }],
    prefs.all());
  assert.deepEqual(sorted.map((r) => r.id), ['lanjie', 'x', 'y', 'custom_a']);
  prefs.remove('custom_a');
  assert.equal(prefs.get('custom_a').muted, false);
});

test('proactive：自定义好友未读记在自己头上，不串小桃', () => {
  const care = createProactive({ storage: mem() });
  care.noteUnread('custom_abc');
  care.noteUnread('custom_abc');
  const counts = care.unreadCounts();
  assert.equal(counts.byBot.custom_abc, 2);
  assert.equal(counts.byBot.xiaotao || 0, 0);
  care.clearUnread('custom_abc');
  assert.equal(care.unreadCounts().byBot.custom_abc || 0, 0);
});

test('chat-import：微信导出解析风格，空记录不编人设', () => {
  const text = [
    '2026-12-01 21:03 小敏', '在干嘛呀', '2026-12-01 21:04 我', '加班',
    '2026-12-01 21:05 小敏', '又加班？', '2026-12-01 21:06 小敏', '吃饭了没',
    '2026-12-01 21:07 小敏', '在干嘛呀', '2026-12-01 21:08 小敏', '在干嘛呀',
  ].join('\n');
  const stats = parseChatRecord(text);
  assert.equal(stats.target.name, '小敏');
  assert.equal(stats.target.count, 5);
  const draft = personaDraftFromRecord(stats);
  assert.equal(draft.ok, true);
  assert.match(draft.summary, /小敏 · 5 条/);
  assert.equal(personaDraftFromRecord(parseChatRecord('')).ok, false);
});

test('创建好友：招呼进线程、未读+1、addedAt 落账；删好友二次确认', async () => {
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.append(root);
  const store = createAvatarStore({ storage: mem() });
  const care = createProactive({ storage: mem() });
  let added = null;
  const handle = mountAvatarPicker(root, {
    mode: 'assistant', store, proactive: care,
    onFriendAdded: (d) => { added = d; },
    llm: { cfg: { providerId: 'minimax-cn', base: 'https://api.minimax.cn', key: 'k' }, privateMode: false },
    deps: {
      imageGenCapability: () => ({ supported: true }),
      estimateAvatarSetCost: () => 0.2,
      generateAvatarImages: async () => ({ images: [{ dataUrl: 'data:image/jpeg;base64,' + 'B'.repeat(400) }] }),
      fileToSquareDataUrl: async () => 'data:image/jpeg;base64,' + 'C'.repeat(400),
      imageToSquareDataUrl: async (src) => src,
    },
  });
  root.querySelector('[aria-label="加好友"]').click();
  // 加好友先落「添加朋友」列表（设计稿 09，9e1b238），创建向导降二级：
  // 点「描述生成新朋友」才进创建表单。
  const createEntry = [...root.querySelectorAll('button')]
    .find((b) => b.getAttribute('aria-label') === '描述生成新朋友');
  assert.ok(createEntry, '添加朋友列表有描述生成入口');
  assert.equal(root.querySelector('.avatar-picker__create-desc'), null,
    '未点入口前不直接露创建表单');
  createEntry.click();
  const desc = root.querySelector('.avatar-picker__create-desc');
  assert.ok(desc, '点入口后进创建表单');
  desc.value = '江南姐姐，温柔有主见';
  desc.dispatchEvent({ type: 'input' });
  const name = root.querySelector('.avatar-picker__create-name');
  name.value = '江姐姐';
  name.dispatchEvent({ type: 'input' });
  const go = [...root.querySelectorAll('button')]
    .find((b) => b.textContent.includes('让她生成候选图'));
  go.click();
  const confirm = [...root.querySelectorAll('button')]
    .find((b) => b.textContent.includes('确认费用'));
  confirm.click();
  await new Promise((r) => setTimeout(r, 30));
  const use = [...root.querySelectorAll('button')]
    .find((b) => b.textContent.includes('就用这张'));
  assert.ok(use, '选图步出现');
  use.click();
  assert.ok(added?.personaId?.startsWith('custom_'), 'onFriendAdded 回调');
  assert.equal(care.unreadCounts().byBot[added.personaId], 1, '第一条招呼未读+1');
  assert.ok(friendPrefs.get(added.personaId).addedAt > 0, 'addedAt 落账');
  const thread = JSON.parse(localStorage.getItem('sa_chat_v1') || '{}');
  const msgs = JSON.stringify(thread);
  assert.match(msgs, /friend-added-/, '招呼落进她的线程');
  assert.match(root.textContent, /她来了/);
  // 资料页删好友二次确认
  handle.update({ openProfileId: added.personaId });
  const del = [...root.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === '删除好友');
  assert.ok(del);
  del.click();
  const yes = [...root.querySelectorAll('button')]
    .find((b) => b.textContent.trim() === '确认删除');
  assert.equal(yes.closest('.avatar-picker__confirm').hidden, false);
  yes.click();
  assert.equal(customPersonaStore.list().some((c) => c.id === added.personaId), false);
  assert.equal(friendPrefs.get(added.personaId).addedAt, 0);
  handle.destroy();
});
