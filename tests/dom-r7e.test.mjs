// R7 修复线 5 回归（fe-experience P2-1/P2-2）：聊天脚注按成因分文案
// （近重待确认不误标「转发内容」、静默吸收明说没重复记、冲突写入
// 清候选明说）+ 待确认卡展示对照已有条目与确认后果。
// 聊天侧用真 governance admit 驱动（vec 注入嫌疑档 cos≈0.8），
// 不拿假 outcome 自证；DOM 为 tests/dom-shim.mjs 最小实现。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { mountMemoryPanel } = await import('../src/components/memory-panel.js');
const { admit } = await import('../src/modules/governance.js');

function freshRoot(id = 'screen-chat') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}
const tick = () => new Promise((r) => setTimeout(r, 0));

const qvec = (arr) => ({
  model: 'bge-small-zh-v1.5-quantized', dim: arr.length, q: 'i8',
  d: Buffer.from(Uint8Array.from(arr.map((x) => Math.round(x * 127) & 0xff))).toString('base64'),
});
const V1 = () => qvec([1, 0, 0, 0]);
const V08 = () => qvec([0.8, 0.6, 0, 0]);

// 真 admit 背书的 memory 假面：add 透传 admit_outcome（与 memory.js 同口径）
function govMemory(seedFn) {
  const db = {
    schema: 2, device_id: 'dev-r7e', lamport: 0, items: [], tombstones: [],
    edges: [], audit: [], meta: { created_at: Date.now() },
  };
  const vecQueue = [];
  if (seedFn) seedFn(db);
  return {
    db,
    queueVec: (v) => vecQueue.push(v),
    list: (status = 'active') => db.items.filter((i) => i.status === status),
    stats: () => ({
      active: db.items.filter((i) => i.status === 'active').length,
      candidate: db.items.filter((i) => i.status === 'candidate').length,
    }),
    recall: async () => [],
    writePaused: false,
    add: async (text, opts = {}) => {
      const source = opts.source === '聊天' ? 'chat-rule' : (opts.source || 'unknown');
      const r = admit(db, { text, source, vec: vecQueue.shift() || null }, Date.now());
      if (!r.item || r.action === 'rejected') return null;
      return {
        ...r.item,
        admit_outcome: {
          action: r.action, reason: r.reason,
          near_dup_with: r.nearDupWith || [], conflict_with: r.conflictWith || [],
          superseded: r.superseded || [],
        },
      };
    },
  };
}

function mountChat(root, memory) {
  return mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: false, online: true,
    deps: { memory, extractByLLM: async () => [], chatStream: async () => '不该走到' },
  });
}

test('脚注成因：静默吸收明说「和已记住的太像，没重复记」，不报已记住', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  const memory = govMemory((db) => {
    admit(db, { text: '我喜欢喝冰美式', source: 'chat-rule', vec: V1() }, Date.now());
  });
  memory.queueVec(V08());
  const chat = mountChat(root, memory);
  await chat.send('记住我爱喝冰咖啡');
  assert.match(root.textContent, /和已记住的太像，没重复记/);
  assert.doesNotMatch(root.textContent, /已记住 1 条/, '条数没涨不得报已记住');
  assert.equal(memory.stats().active, 1);
  chat.destroy();
});

test('脚注成因：近重待确认不误标「转发内容」', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  const memory = govMemory((db) => {
    admit(db, { text: '我喜欢喝冰美式', source: 'chat-rule', vec: V1() }, Date.now());
  });
  memory.queueVec(V08());
  const chat = mountChat(root, memory);
  await chat.send('记住我最喜欢喝冰咖啡');
  assert.match(root.textContent, /和已记住的太像，1 条待你确认/);
  assert.doesNotMatch(root.textContent, /转发内容/, '用户原话不得误标转发');
  assert.equal(memory.stats().candidate, 1);
  chat.destroy();
});

test('脚注成因：冲突写入清掉先前待确认候选时明说', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  const memory = govMemory((db) => {
    admit(db, { text: '我喜欢喝冰美式', source: 'chat-rule', vec: V1() }, Date.now());
    admit(db, { text: '我最喜欢喝冰咖啡', source: 'chat-rule', vec: V08() }, Date.now());
  });
  assert.equal(memory.stats().candidate, 1, '种子须有一条待确认');
  memory.queueVec(V1());
  const chat = mountChat(root, memory);
  await chat.send('记住我现在不喜欢喝冰美式了');
  assert.match(root.textContent, /先前待确认的 1 条已被新说法取代，不用再确认了/);
  assert.equal(memory.stats().candidate, 0);
  assert.equal(memory.stats().active, 1);
  chat.destroy();
});

test('脚注成因回归：真转发内容仍标转发待确认', async () => {
  dom.localStorage.clear();
  const root = freshRoot();
  const memory = govMemory();
  const chat = mountChat(root, memory);
  await chat.send('转发：记住我喜欢喝冰美式');
  assert.match(root.textContent, /转发内容 1 条待你确认/);
  assert.doesNotMatch(root.textContent, /已记住 1 条/);
  chat.destroy();
});

test('待确认卡：展示对照已有条目与确认后果（合并/保留语义）', async () => {
  const root = freshRoot('screen-memory');
  const now = Date.now();
  const items = [
    {
      id: 'a1', text: '我喜欢喝冰美式', kind: 'preference', source: 'chat-rule',
      status: 'active', created: now, updated: now, hits: 0, conflict_with: ['c1'],
    },
    {
      id: 'c1', text: '我最喜欢喝冰咖啡', kind: 'preference', source: 'chat-rule',
      status: 'candidate', created: now, updated: now, hits: 0, conflict_with: ['a1'],
    },
  ];
  const memory = {
    items,
    list: (status = 'active') => items.filter((i) => i.status === status),
    stats: () => ({
      active: 1, candidate: 1, tombstones: 0, bytes: 512, backend: 'local',
    }),
    recall: async () => [],
    add: async () => null,
    approve: async () => true,
    forget: () => true,
    correct: async () => true,
  };
  const panel = mountMemoryPanel(root, { memory });
  root.querySelector('.mem-panel__cand-entry').click(); // 波5修复后半：去分段器，待确认入口行
  await tick();
  assert.match(root.textContent, /确认后取代已记住的「我喜欢喝冰美式」/,
    '卡片须展示对照的已有条目全文（波5二轮人话成因）');
  assert.match(root.querySelector('[data-op="approve"]').getAttribute('aria-label'),
    /确认记住这条，取代已记住的「我喜欢喝冰美式」/, '确认后果明说');
  root.querySelector('.mem-item__menu-btn').click();
  assert.match(root.textContent, /拒绝，保留旧的/, '拒绝后果在 ·· 菜单明说');
  panel.destroy();
});
