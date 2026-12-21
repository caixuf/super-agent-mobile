// 装配层测试（评审 M1/M3/M6/M7/M8/M10 + 秘书假零）：计数单口径、选择性
// 更新不广播/保护编辑态、secretaryProps 合并 sa_tasks_v1、settings 经 props
// 注入不越权、回调引用稳定、流式合并语义保真。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { readLocalTasks, computeCounts, localTaskItems, setLocalTaskDone, dateKey } =
  await import('../src/app/counts.js');
const { createUpdateRouter, editingInScreen } = await import('../src/app/update-router.js');
const { coalesceChatStream } = await import('../src/app/stream-coalesce.js');
const { createProps, ROUTE_DEPS } = await import('../src/app/props.js');
const { createStore } = await import('../src/components/app-shell.js');

const storageOf = obj => {
  const m = new Map(Object.entries(obj));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    _map: m,
  };
};

test('counts needYou 单口径 = 候选 + 逾期（与 tasks/home 一致，M6）', () => {
  const now = new Date(2026, 11, 21, 12, 0);
  const storage = storageOf({
    sa_tasks_v1: JSON.stringify([
      { id: 'a', t: '09:00', b: '逾期事', done: false, date: '2026-12-21' },
      { id: 'b', t: '18:00', b: '今晚事', done: false, date: '2026-12-21' },
      { id: 'c', t: '--:--', b: '无时间', done: false, date: '2026-12-21' },
      { id: 'd', t: '08:00', b: '已完成', done: true, date: '2026-12-21' },
      { id: 'e', t: '08:00', b: '昨天逾期', done: false, date: '2026-12-20' },
    ]),
  });
  const tasks = readLocalTasks(storage, now);
  const counts = computeCounts({ memoryActive: 5, memoryCandidate: 2, tasks });
  assert.deepEqual(counts, {
    memoryActive: 5, memoryCandidate: 2, tasksOpen: 4, tasksOverdue: 2, needYou: 4,
  });
});

test('counts 假种子/坏数据不编造（秘书假零的反面：假数也不许）', () => {
  const seeds = storageOf({
    sa_tasks_v1: JSON.stringify([
      { t: '10:00', b: '产品评审会', s: '会议室 A', done: true },
      { t: '15:00', b: '客户沟通', s: '线上会议 · 提前10分钟提醒', done: false },
      { t: '18:30', b: '健身打卡', s: '带水杯', done: false },
    ]),
  });
  assert.deepEqual(readLocalTasks(seeds), []);
  assert.deepEqual(readLocalTasks(storageOf({ sa_tasks_v1: '{坏json' })), []);
  assert.deepEqual(readLocalTasks(storageOf({})), []);
});

test('update-router 选择性更新：无关字段不广播，隐藏屏只标脏（M3）', () => {
  let route = 'home';
  const frames = [];
  const router = createUpdateRouter({ getRoute: () => route, schedule: fn => frames.push(fn) });
  const updates = { home: 0, memory: 0, chat: 0 };
  let counts = { needYou: 0 };
  router.register('home', { update: () => updates.home++ }, () => ({ counts }), ROUTE_DEPS.home);
  router.register('memory', { update: () => updates.memory++ }, () => ({ counts }), ROUTE_DEPS.memory);
  router.register('chat', { update: () => updates.chat++ }, () => ({ theme: 'xiaotao' }), ROUTE_DEPS.chat);

  router.notify(['chatBusy']); // 与三屏都无关
  frames.splice(0).forEach(fn => fn());
  assert.deepEqual(updates, { home: 0, memory: 0, chat: 0 });

  counts = { needYou: 1 };
  router.notify(['counts']); // home 可见更新，memory 隐藏标脏，chat 不依赖 counts
  frames.splice(0).forEach(fn => fn());
  assert.deepEqual(updates, { home: 1, memory: 0, chat: 0 });
  assert.equal(router.isDirty('memory'), true);

  route = 'memory';
  router.flushRoute('memory'); // 切入补 update
  assert.equal(updates.memory, 1);
  router.flushRoute('memory'); // 签名不变不重复
  assert.equal(updates.memory, 1);
});

test('update-router 编辑态保护：焦点在输入控件时延后，失焦补上（M3）', () => {
  const frames = [];
  let editing = true;
  const router = createUpdateRouter({
    getRoute: () => 'memory', isEditing: () => editing, schedule: fn => frames.push(fn),
  });
  let updates = 0, counts = { needYou: 0 };
  router.register('memory', { update: () => updates++ }, () => ({ counts }), ROUTE_DEPS.memory);
  counts = { needYou: 2 };
  router.notify(['counts']);
  frames.splice(0).forEach(fn => fn());
  assert.equal(updates, 0, '编辑中不冲编辑态');
  assert.equal(router.flushRoute('memory'), false, '仍在编辑不 flush');
  editing = false;
  assert.equal(router.flushRoute('memory'), true, '失焦后补 update');
  assert.equal(updates, 1);
});

test('editingInScreen 只认屏内编辑控件', () => {
  const { document } = dom;
  document.body.replaceChildren();
  const screen = document.createElement('main'); screen.id = 'screen-memory';
  const input = document.createElement('input');
  const btn = document.createElement('button');
  screen.append(input, btn);
  document.body.append(screen);
  input.focus();
  assert.equal(editingInScreen(document, 'memory'), true);
  assert.equal(editingInScreen(document, 'tasks'), false);
  btn.focus();
  assert.equal(editingInScreen(document, 'memory'), false, '按钮焦点不算编辑态');
});

function fakeCtx(overrides = {}) {
  const store = createStore({
    route: 'secretary', theme: 'xiaotao', online: true, llmConfigured: false,
    modelName: null, syncConfigured: false,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  return {
    store,
    navigate: () => {}, refreshAll: () => {}, refreshHost: () => {},
    refreshSecretaryPerms: () => {}, sendText: () => {}, toast: () => {},
    confirmDlg: async () => true, applyTheme: () => {}, clearTraces: () => ({ removed: 0 }),
    memory: { list: () => [] },
    llm: { privateMode: true, setPrivateMode: async () => {} },
    sync: { configured: false },
    connect: { health: () => ({ state: 'unpaired' }) },
    secretary: {
      stats: () => ({ nativeBridge: false }),
      listReminders: () => [], listTasks: () => [], needsYou: () => [],
      notificationSummary: () => ({ total: 0, highlights: [], byApp: [] }),
    },
    parseCaptureIntent: () => null,
    getHostCache: () => ({ tasks: [], pending: [] }),
    resetHostCache: () => {}, getSecretaryPerms: () => [],
    chatStream: async () => '',
    ...overrides,
  };
}

test('secretaryProps 合并 sa_tasks_v1 修假零，勾选回写同源', async () => {
  const today = dateKey(new Date());
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([
    { id: 't1', t: '00:01', b: '交周报', s: '给组长', done: false, date: today },
    { id: 't2', t: '23:59', b: '健身', s: '', done: false, date: today },
    { id: 't3', t: '10:00', b: '已办完', s: '', done: true, date: today },
  ]));
  const propsFor = createProps(fakeCtx());
  const props = propsFor('secretary');
  const titles = props.snapshot.items.map(i => i.title);
  assert.ok(titles.includes('交周报') && titles.includes('健身'), `本地待办进秘书事项: ${titles}`);
  assert.ok(!titles.includes('已办完'), '已完成不进事项');
  const local = props.snapshot.items.find(i => i.title === '交周报');
  assert.equal(local.id, 'local-task:t1');
  assert.equal(local.source, 'local-tasks');
  // 逾期本地待办进需要你（route 到任务页）
  const need = props.snapshot.needYou.find(i => i.id === 'local-task:t1');
  assert.ok(need && need.route === 'tasks', '逾期项进秘书需要你');
  // 勾选回写 sa_tasks_v1
  await props.onItemToggle('local-task:t1', true);
  const saved = JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  assert.equal(saved.find(t => t.id === 't1').done, true);
  dom.localStorage.removeItem('sa_tasks_v1');
});

test('settings props 注入：私密/清痕/主题全经回调，不越权写键（M7/M8）', () => {
  const ctx = fakeCtx();
  const propsFor = createProps(ctx);
  const props = propsFor('me');
  assert.equal(props.llm, ctx.llm, 'llm 后端注入，settings 走 setPrivateMode');
  assert.equal(typeof props.llm.setPrivateMode, 'function');
  assert.equal(props.privateMode, true, 'privateMode 真值注入，不读 sa_private_v1');
  assert.equal(typeof props.onClearTraces, 'function', '清痕经装配层，不直删 sa_chat_v1');
  assert.equal(typeof props.onThemeChange, 'function', '主题只抛回调由壳写');
  assert.equal(typeof props.onPrivateModeChange, 'function');
});

test('props 回调引用稳定：两次 propsFor 同一函数（M3 chat 恒脏修复）', () => {
  const propsFor = createProps(fakeCtx());
  const a = propsFor('chat'), b = propsFor('chat');
  assert.equal(a.onNeedSettings, b.onNeedSettings);
  assert.equal(a.onCountsChange, b.onCountsChange);
  assert.equal(a.onBusyChange, b.onBusyChange);
  assert.equal(a.onGotoMemory, b.onGotoMemory);
  assert.equal(a.deps.chatStream, b.deps.chatStream);
  const s1 = propsFor('secretary'), s2 = propsFor('secretary');
  assert.equal(s1.onItemToggle, s2.onItemToggle);
  const c1 = propsFor('connect'), c2 = propsFor('connect');
  assert.equal(c1.onDispatch, c2.onDispatch);
});

test('stream coalesce 语义保真：顺序/残余 flush/错误原样/三参（M10）', async () => {
  const frames = [];
  const schedule = fn => { frames.push(fn); return frames.length; };
  const got = [];
  const ok = coalesceChatStream(async (msgs, onDelta) => {
    onDelta('a'); onDelta('b');
    frames.splice(0).forEach(fn => fn()); // 第一帧 flush ab
    onDelta('c');
    return 'abc';
  }, { schedule, cancel: () => {} });
  assert.equal(ok.length, 3);
  assert.equal(await ok([], d => got.push(d), {}), 'abc');
  assert.deepEqual(got, ['ab', 'c'], '帧内合并、结束 flush 残余');

  const err = new Error('断了'); err.partial = 'ab'; err.code = 'llm/stream-broken';
  const got2 = [];
  const bad = coalesceChatStream(async (msgs, onDelta) => {
    onDelta('a'); onDelta('b');
    throw err;
  }, { schedule, cancel: () => {} });
  await assert.rejects(bad([], d => got2.push(d), {}), e => e === err && e.partial === 'ab');
  assert.deepEqual(got2, ['ab'], '抛错前残余 delta 先上屏');
});

test('setLocalTaskDone 找不到/坏数据显式 false', () => {
  assert.equal(setLocalTaskDone(storageOf({}), 'local-task:x', true), false);
  assert.equal(setLocalTaskDone(storageOf({ sa_tasks_v1: '坏' }), 'local-task:x', true), false);
  assert.deepEqual(localTaskItems([]), []);
});
