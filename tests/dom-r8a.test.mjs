// R8 修复线 1 回归（be-architecture P2-4 面板面）：主体互换同偏好
// 双保留在已记住列表并存（不进待确认）；trusted 来源被降待裁决的
// 候选卡明说不会自动过期消失（45d 过期处置的 UI 明说）。
// DOM 为 tests/dom-shim.mjs 最小实现。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountMemoryPanel } = await import('../src/components/memory-panel.js');

function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-memory');
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeMemory(items) {
  return {
    list: (status = 'active') => items.filter((i) => i.status === status),
    stats: () => ({
      active: items.filter((i) => i.status === 'active').length,
      candidate: items.filter((i) => i.status === 'candidate').length,
      tombstones: 0, bytes: 512, backend: 'local',
    }),
    recall: async () => [],
    add: async () => null,
    approve: async () => true,
    forget: () => true,
    correct: async () => true,
  };
}

test('主体互换同偏好双保留：已记住列表两条并存，待确认为空', async () => {
  const root = freshRoot();
  const now = Date.now();
  const items = [
    {
      id: 'a1', text: '林小满喜欢喝冰美式', kind: 'preference', source: 'manual',
      status: 'active', created: now, updated: now, hits: 0, conflict_with: [],
    },
    {
      id: 'a2', text: '张小明喜欢喝冰美式', kind: 'preference', source: 'manual',
      status: 'active', created: now, updated: now, hits: 0, conflict_with: [],
    },
  ];
  const panel = mountMemoryPanel(root, { memory: fakeMemory(items) });
  assert.match(root.textContent, /林小满喜欢喝冰美式/);
  assert.match(root.textContent, /张小明喜欢喝冰美式/);
  assert.doesNotMatch(root.textContent, /待确认 · 还没生效/);
  panel.destroy();
});

test('trusted 待裁决候选卡明说不会自动过期消失', async () => {
  const root = freshRoot();
  const now = Date.now();
  const items = [
    {
      id: 'a1', text: '用户住在上海嘉定安亭', kind: 'fact', source: 'manual',
      status: 'active', created: now, updated: now, hits: 0, conflict_with: ['c1'],
    },
    {
      id: 'c1', text: '他家在安亭，嘉定那边', kind: 'fact', source: 'manual',
      status: 'candidate', created: now, updated: now, hits: 0, conflict_with: ['a1'],
    },
  ];
  const panel = mountMemoryPanel(root, { memory: fakeMemory(items) });
  root.querySelector('.mem-panel__cand-entry').click(); // 波5修复后半：去分段器，待确认入口行
  await tick();
  assert.match(root.textContent, /为什么待确认：和已记住的这条太像或说法冲突/);
  assert.match(root.textContent, /先不裁决也不会自动过期消失，会一直留在这里等你决定/,
    'trusted 待裁决候选须明说不吃 45d 自动过期');
  panel.destroy();
});

test('untrusted 候选卡不套 trusted 不过期文案', async () => {
  const root = freshRoot();
  const now = Date.now();
  const items = [
    {
      id: 'a1', text: '用户住在上海嘉定安亭', kind: 'fact', source: 'manual',
      status: 'active', created: now, updated: now, hits: 0, conflict_with: ['c1'],
    },
    {
      id: 'c1', text: '他家在安亭，嘉定那边', kind: 'fact', source: 'dream',
      status: 'candidate', created: now, updated: now, hits: 0, conflict_with: ['a1'],
    },
  ];
  const panel = mountMemoryPanel(root, { memory: fakeMemory(items) });
  root.querySelector('.mem-panel__cand-entry').click(); // 波5修复后半：去分段器，待确认入口行
  await tick();
  assert.doesNotMatch(root.textContent, /不会自动过期消失/,
    'dream 候选照旧 45d 过期，不得误报不消失');
  panel.destroy();
});
