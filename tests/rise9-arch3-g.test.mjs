// 小桃冲9.0第三波 G线（架构P1清零）：care 投递后复查/防重复派
// 扩 queued+sending/指纹探针语料/出声闸 fail-closed + P2
// （schedule-cancel 串行、note/ack 落盘、voice private 真传、
// 路由回填不复活、exitGuard 读异常 fail-closed）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { createProactive } = await import('../src/modules/proactive.js');
const {
  createGreeting, proactiveSpeakGate, resolveTtsMode, readTtsMode,
} = await import('../src/modules/greeting.js');
const { createToolLayer, sameTaskKind, normalizeTaskText } =
  await import('../src/modules/tool-layer.js');
const { createAssembly } = await import('../src/app/assembly.js');
const { createStore } = await import('../src/components/app-shell.js');
const { avatarStore } = await import('../src/modules/avatar.js');
const { dismissGreetingCard, showGreetingCard } =
  await import('../src/components/greeting-card.js');
const { loadThread } = await import('../src/modules/chat-threads.js');
const { loadTtsMode, saveTtsMode, shouldAutoSpeak } =
  await import('../src/app/voice-ui.js');

const memStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};
const at = (h, min = 0, day = 23) => new Date(2026, 11, day, h, min).getTime();
const tick = () => new Promise((r) => setImmediate(r));
const waitFor = async (fn) => {
  for (let i = 0; i < 200; i++) { if (fn()) return; await tick(); }
  throw new Error('waitFor timeout');
};

// ------------------------------------------------ P1-1 care 投递后复查
test('G P1-1 proactive 投递途中暂停/私密守卫：通知已发但不记账，明说不一致', async () => {
  for (const mode of ['pause', 'guard', 'disable']) {
    const storage = memStorage();
    let p;
    let guardBlocked = false;
    p = createProactive({
      storage,
      deliver: async () => {
        // 投递 await 期间用户动作
        if (mode === 'pause') p.pauseToday(at(14));
        if (mode === 'guard') guardBlocked = true;
        if (mode === 'disable') p.updateSettings({ enabled: false });
        return 'native'; // 通知已经发出去了
      },
    });
    p.updateSettings({ enabled: true });
    p.noteChat(at(5), 'xiaotao');
    const d = await p.evaluate({
      now: at(14), persona: 'xiaotao', foreground: false,
      guardExit: () => (guardBlocked
        ? { ok: false, reason: 'private' } : { ok: true }),
    });
    assert.equal(d.send, false, mode);
    assert.equal(d.suppressedAfterDeliver, true, mode);
    assert.equal(d.delivered, 'native', `${mode} 明说通知已发`);
    assert.match(d.notice, /已经发出去了/, mode);
    assert.match(d.notice, /没把它记账/, mode);
    assert.equal(p.ledger(at(14)).sentToday, 0, `${mode} 不记账`);
    assert.equal(p.unreadCounts().total, 0, `${mode} 不计未读`);
    assert.equal(p.state('xiaotao').log.length, 0, `${mode} 不落日志`);
  }
});

test('G P1-1 drain 查暂停：暂停期间到点预约不落流不计数清账', () => {
  const p = createProactive({ storage: memStorage() });
  p.noteScheduledWake(
    { signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  p.pauseToday(at(18, 30));
  assert.equal(p.drainFiredWake(at(19)), null, '暂停不 drain');
  assert.equal(p.peekFiredWake(at(19)), null, '账清掉不事后补塞');
  assert.equal(p.ledger(at(19)).sentToday, 0);
  assert.equal(p.unreadCounts().total, 0);
});

// ------------------------------------------------ P1-2 防重复派扩未终态
const toolStorage = () => {
  const m = new Map();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), _m: m };
};
const fastReconcile = {
  reconcilePollMs: 1, reconcileNotFoundMs: 0,
  reconcileNotFoundAttempts: 2, reconcileAttempts: 6,
};
function fakeConnect(over = {}) {
  return {
    configured: true, state: 'connected',
    async dispatch() { return { text: 'ok', cards: [{ id: 'h1', status: 'done' }] }; },
    async listTasks() { return { tasks: [] }; },
    async pendingTasks() { return { tasks: [] }; },
    async recallHost() { return { items: [] }; },
    ...over,
  };
}
const seedQueue = (storage, entries) =>
  storage.set('sa_tool_queue_v1', JSON.stringify(entries));

test('G P1-2 queued/sending 同内容拦明说状态，done/failed 不误拦', async () => {
  for (const status of ['queued', 'sending']) {
    const storage = toolStorage();
    let dispatches = 0;
    const layer = createToolLayer({
      connect: fakeConnect({
        async dispatch() { dispatches += 1; return { text: 'ok', cards: [{ id: 'h', status: 'done' }] }; },
      }),
      storage, ...fastReconcile,
    });
    // 建层后注入在途账（sending 种子在启动时会被恢复成 unknown，
    // 同会话在途 sending 是派单落账的那种）
    seedQueue(storage, [{
      id: 'x1', args: { task: '备份文件a到移动硬盘' },
      queuedAt: Date.now(), status,
    }]);
    // 变体说法同口径也拦
    const dup = await layer.execute({
      name: 'delegate_task', args: { task: '请帮我备份文件a到移动硬盘谢谢' },
    });
    assert.equal(dup.ok, false, status);
    assert.equal(dup.error, 'duplicate-inflight', status);
    assert.equal(dup.dupStatus, status);
    assert.match(dup.human, status === 'queued' ? /排队中/ : /正在派给后台/, status);
    assert.equal(dispatches, 0, `${status} 没双派`);
  }
  for (const status of ['done', 'failed']) {
    const storage = toolStorage();
    seedQueue(storage, [{
      id: 'x1', args: { task: '备份文件a到移动硬盘' },
      queuedAt: Date.now(), status,
    }]);
    let dispatches = 0;
    const layer = createToolLayer({
      connect: fakeConnect({
        async dispatch() { dispatches += 1; return { text: 'ok', cards: [{ id: 'h', status: 'done' }] }; },
      }),
      storage, ...fastReconcile,
    });
    const r = await layer.execute({
      name: 'delegate_task', args: { task: '备份文件a到移动硬盘' },
    });
    assert.equal(r.ok, true, `${status} 终态不误拦`);
    await waitFor(() => dispatches === 1);
  }
});

test('G P1-2 并发同内容 delegate：第二件被 sending 拦，只派一件', async () => {
  let dispatches = 0;
  let release;
  const layer = createToolLayer({
    connect: fakeConnect({
      dispatch() {
        dispatches += 1;
        return new Promise((r) => {
          release = () => r({ text: 'ok', cards: [{ id: 'h', status: 'done' }] });
        });
      },
    }),
    storage: toolStorage(), ...fastReconcile,
  });
  const first = layer.execute({
    name: 'delegate_task', args: { task: '跑全量测试并修失败用例' },
  });
  const second = layer.execute({
    name: 'delegate_task', args: { task: '请跑全量测试并修失败用例谢谢' },
  });
  const [r1, r2] = await Promise.all([first, second]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, false, '并发第二件拦下');
  assert.equal(r2.dupStatus, 'sending');
  assert.equal(dispatches, 1, '只真派一件');
  release();
});

test('G P1-2 重派在途 fresh 件也拦：旧账保留令牌不烧，在途清后可重派', async () => {
  const storage = toolStorage();
  let dispatches = 0;
  const layer = createToolLayer({
    connect: fakeConnect({
      async dispatch() { dispatches += 1; return { text: '131', cards: [{ id: 'h', status: 'done' }] }; },
    }),
    storage, ...fastReconcile,
  });
  seedQueue(storage, [
    { id: 'u1', args: { task: '算73+58' }, queuedAt: Date.now(), at: Date.now(), status: 'unknown', reason: 'stream-broken', hostIds: [] },
    { id: 's1', args: { task: '计算73+58' }, queuedAt: Date.now(), status: 'sending' },
  ]);
  const grant = layer.confirmRetryUnknown('u1');
  const dup = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(dup.ok, false);
  assert.equal(dup.dupStatus, 'sending', '明说在途状态');
  assert.match(dup.human, /确认没用掉/, '令牌不烧');
  assert.equal(layer.unknownEntries().length, 1, '旧账保留');
  assert.equal(dispatches, 0);
  // 在途件办完清账后，同一令牌可重派
  seedQueue(storage, JSON.parse(storage.get('sa_tool_queue_v1'))
    .filter((x) => x.id !== 's1'));
  const ok = await layer.retryUnknown('u1', { confirmationToken: grant.token });
  assert.equal(ok.ok, true, '在途清后同一令牌重派');
  await waitFor(() => dispatches === 1);
});

// ------------------------------------------------ P1-3 指纹探针语料
test('G P1-3 指纹探针语料：逐位数字/否定/主体增删/语义符号/同义绕过', () => {
  const same = [
    ['查二零二六年的报表数据', '查2026年的报表数据'],
    ['十分钟后提醒我开会', '10分钟后提醒我开会'],
    ['拾分钟后提醒我开会', '10分钟后提醒我开会'],
    ['等拾分钟再跑测试看看', '等10分钟再跑测试看看'],
    ['终止服务a并看日志输出', '停止服务a并看日志输出'],
    ['开始服务a并看日志输出', '启动服务a并看日志输出'],
    ['发送邮件给张三确认', '发邮件给张三确认'],
    ['查一二三号文件内容', '查123号文件内容'],
    ['撤销昨天的提交记录', '取消昨天的提交记录'],
  ];
  for (const [a, b] of same) {
    assert.equal(sameTaskKind(a, { args: { task: b }, at: Date.now() }),
      'exact', `${a} = ${b}（${normalizeTaskText(a)} / ${normalizeTaskText(b)}）`);
  }
  const diff = [
    ['查一二三号文件', '查三号文件'], // 逐位数字不塌陷
    ['不要备份文件a到硬盘', '备份文件a到硬盘'], // 否定守卫
    ['别备份文件a到硬盘', '备份文件a到硬盘'],
    ['不要删除文件a的备份数据', '删除文件a的备份数据'],
    ['备份文件ab到移动硬盘里全部数据', '备份文件到移动硬盘里全部数据'], // 2字主体增删
    ['备份config-a.yaml到硬盘', '备份config_a.yaml到硬盘'], // variant 不抵消语义符号
    ['发邮件给a@b.com确认一下', '发邮件给a#b.com确认一下'],
    ['备份文件a到移动硬盘里', '备份文件b到移动硬盘里'],
  ];
  for (const [a, b] of diff) {
    assert.equal(sameTaskKind(a, { args: { task: b }, at: Date.now() }),
      null, `${a} ≠ ${b}（${normalizeTaskText(a)} / ${normalizeTaskText(b)}）`);
  }
});

// ------------------------------------------------ P1-4 出声闸 fail-closed
test('G P1-4 ttsMode：未设置 auto，垃圾/读失败 unknown 不念', () => {
  assert.equal(resolveTtsMode(null), 'auto', '未设置默认 auto');
  assert.equal(resolveTtsMode(undefined), 'auto');
  assert.equal(resolveTtsMode('auto'), 'auto');
  assert.equal(resolveTtsMode('manual'), 'manual');
  assert.equal(resolveTtsMode('垃圾值'), 'unknown');
  assert.equal(resolveTtsMode(''), 'unknown', '空串是损坏不是未设置');
  const st = memStorage();
  assert.equal(readTtsMode(st), 'auto', '未设置');
  st.setItem('sa_voice_tts_mode_v1', 'manual');
  assert.equal(readTtsMode(st), 'manual');
  st.setItem('sa_voice_tts_mode_v1', 'manual损坏');
  assert.equal(readTtsMode(st), 'unknown', 'manual 偏好损坏不自动出声');
  assert.equal(readTtsMode({ getItem: () => { throw new Error('io'); } }), 'unknown');
  assert.equal(readTtsMode(null), 'unknown');
  const gate = (ttsMode) => proactiveSpeakGate({
    speakEnabled: true, ttsMode, inQuiet: false,
    privateMode: false, foreground: true,
  });
  assert.equal(gate('auto').speak, true);
  assert.equal(gate('unknown').reason, 'tts-unknown');
  assert.equal(gate('unknown').speak, false);
  // voice-ui 同口径
  const vst = memStorage();
  assert.equal(loadTtsMode(vst), 'auto', 'voice-ui 未设置 auto');
  vst.setItem('sa_voice_tts_mode_v1', '垃圾');
  assert.equal(loadTtsMode(vst), 'unknown', 'voice-ui 垃圾 unknown');
  assert.equal(loadTtsMode({ getItem: () => { throw new Error('io'); } }), 'unknown');
  assert.equal(shouldAutoSpeak({ mode: 'unknown', privateState: 'off' }), false);
  assert.equal(shouldAutoSpeak({ mode: '垃圾', privateState: 'off' }), false);
  assert.equal(shouldAutoSpeak({ mode: 'auto', privateState: 'off' }), true);
  // 垃圾值 save 不落盘覆盖原偏好；显式重选才落盘
  vst.setItem('sa_voice_tts_mode_v1', 'manual');
  assert.equal(saveTtsMode('垃圾', vst), 'unknown');
  assert.equal(vst.getItem('sa_voice_tts_mode_v1'), 'manual', '不覆盖');
  assert.equal(saveTtsMode('auto', vst), 'auto');
  assert.equal(vst.getItem('sa_voice_tts_mode_v1'), 'auto');
});

test('G P1-4 问候卡诚实文案 + 停播后路由回填不复活正在说行', () => {
  localStorage.clear();
  document.body.replaceChildren();
  dismissGreetingCard();
  let stopped = 0;
  const card = showGreetingCard({
    name: '小桃', body: '想你了', onTap: () => {}, onPause: () => {},
  });
  card.setSpeaking({ route: 'headset', onStop: () => { stopped += 1; } });
  const el = document.querySelector('.greeting-card');
  assert.match(el.textContent, /正在说 · 连着耳机，走哪条以系统为准/);
  assert.doesNotMatch(el.textContent, /耳机里/);
  el.querySelector('.greeting-card__speak-stop').click();
  assert.equal(stopped, 1);
  // 停播后异步路由回填/迟到失败都不复活
  card.setSpeaking({ route: 'speaker', onStop: () => {} });
  card.setSpeakFailed('迟到的失败');
  assert.equal(el.querySelector('.greeting-card__speak').hidden, true,
    '停播后正在说行不复活');
  dismissGreetingCard();
});

// ------------------------------------------------ 装配层
function assemblyCtx(overrides = {}) {
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true, llmConfigured: true, modelName: 'm',
    embed: { ready: false, error: null }, syncConfigured: true,
    connectState: 'unpaired', hostPending: 0, chatBusy: false,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  return {
    store,
    getShell: () => ({ navigate: () => {}, setScreenState: () => {}, showError: () => {} }),
    memory: {
      list: () => [], stats: () => ({ active: 0, candidate: 0 }),
      flush: async () => {}, governNow: () => ({}), _invalidateAfterClear: async () => {},
    },
    extractByRules: () => [], embedState: { ready: false, error: null },
    llm: {
      configured: true, cfg: { model: 'm' }, privateMode: false,
      privateModeUnknown: false, _invalidateAfterClear: async () => {},
    },
    chatStreamRaw: async () => '',
    sync: { configured: true, clear: async () => {} },
    connect: { state: 'unpaired', unpair: async () => {}, health: () => ({ state: 'unpaired' }) },
    secretary: {
      tick: () => {}, listReminders: () => [],
      drainNative: async () => ({ mode: 'no-native', captures: 0, notifications: 0, actions: [] }),
      flush: async () => {}, resetAfterClear: async () => {}, permissionStatus: async () => [],
    },
    parseCaptureIntent: () => null, applyTheme: () => {},
    ...overrides,
  };
}
const quietAway = () => {
  const h = new Date().getHours();
  return { quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24 };
};
function resetWorld() {
  localStorage.clear();
  document.body.replaceChildren();
  dismissGreetingCard();
  delete globalThis.Capacitor;
  delete globalThis.__saVoice;
  try { avatarStore.setPreset('xiaotao'); } catch { /* 已是小桃 */ }
}

test('G P1-1 装配 evaluateCare 投递途中暂停：不落流不出卡，toast 明说通知已发', async () => {
  resetWorld();
  let assembly;
  const proactive = createProactive({
    deliver: async () => {
      await assembly.pauseProactiveToday(); // 投递途中用户暂停
      return 'native';
    },
  });
  proactive.updateSettings({ enabled: true, ...quietAway() });
  const ctx = assemblyCtx({ greeting: createGreeting({}), proactive });
  ctx.secretary.listReminders = () => [
    { id: 'r1', title: '交周报', nextFire: Date.now() + 10 * 60e3, status: 'pending' },
  ];
  assembly = createAssembly(ctx);
  const d = await assembly.evaluateCare();
  assert.equal(d.send, false);
  assert.equal(d.suppressedAfterDeliver, true);
  assert.equal(loadThread(localStorage, 'xiaotao').length, 0, '不落流');
  assert.equal(document.querySelector('.greeting-card'), null, '不出卡');
  assert.equal(proactive.ledger().sentToday, 0, '不记账');
  assert.match(document.body.textContent, /通知已经发出去了/, '不一致明说');
  resetWorld();
});

test('G P2 schedule/cancel 串行：旧取消不误杀新预约', async () => {
  resetWorld();
  const calls = [];
  let releaseCancel;
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: (args) => {
          calls.push(args.fireAt);
          if (args.fireAt === 0 && releaseCancel) {
            return new Promise((r) => {
              const rel = releaseCancel; releaseCancel = null;
              rel.then(() => r({ cancelled: true }));
            });
          }
          return Promise.resolve({ scheduled: true, cancelled: true });
        },
      },
    },
  };
  const proactive = createProactive({});
  proactive.updateSettings({ enabled: true, ...quietAway() });
  proactive.noteChat(Date.now() - 9 * 3600e3, 'xiaotao');
  const assembly = createAssembly(assemblyCtx({
    greeting: createGreeting({}), proactive,
  }));
  // 暂停（取消在途挂住）→ 立刻恢复（新预约）：新预约必须等
  // 旧取消落地才发，最后动作是预约不是取消。
  let releaseGate;
  releaseCancel = new Promise((r) => { releaseGate = r; });
  const pauseP = assembly.setProactivePaused(true, { announce: false });
  await tick(); await tick();
  assert.deepEqual(calls, [0], '取消已发出在途');
  const resumeP = assembly.setProactivePaused(false, { announce: false });
  await tick(); await tick(); await tick();
  assert.deepEqual(calls, [0], '新预约等旧取消落地，没抢先发');
  releaseGate();
  await pauseP;
  await resumeP;
  await waitFor(() => calls.length >= 2);
  assert.ok(calls.at(-1) > 0, `最后动作是新预约：${calls.join(',')}`);
  assert.ok(proactive.peekFiredWake(Date.now() + 48 * 3600e3), '新预约记账在');
  resetWorld();
});

test('G P2 note 落盘失败：取消原生预约明说不留孤账；ack 失败留账明说', async () => {
  resetWorld();
  const calls = [];
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: async (args) => { calls.push(args.fireAt); return { scheduled: true }; },
      },
    },
  };
  const proactive = createProactive({});
  proactive.updateSettings({ enabled: true, ...quietAway() });
  proactive.noteChat(Date.now() - 9 * 3600e3, 'xiaotao');
  const assembly = createAssembly(assemblyCtx({
    greeting: createGreeting({}), proactive,
  }));
  const origSet = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === 'sa_proactive_state_v1') throw new Error('quota');
    return origSet(k, v);
  };
  const r = await assembly.scheduleCareWake();
  localStorage.setItem = origSet;
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'note-failed');
  assert.equal(calls.at(-1), 0, '账没存上取消原生预约');
  assert.match(document.body.textContent, /账没存上/);

  // ack 落盘失败：persisted:false，账留着
  const p2 = createProactive({ storage: memStorage() });
  const noted = p2.noteScheduledWake(
    { signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  assert.equal(noted.persisted, true);
  const broken = memStorage();
  const p3 = createProactive({ storage: broken });
  p3.noteScheduledWake(
    { signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  broken.setItem = () => { throw new Error('quota'); };
  const acked = p3.ackFiredWake(p3.peekFiredWake(at(19)).id, at(19));
  assert.equal(acked.persisted, false, 'ack 没存上明说');
  assert.ok(p3.peekFiredWake(at(19)), '账留着下次再对');
  resetWorld();
});

test('G P2 exitGuard 读异常 fail-closed：暂停账读抛错不出卡不落流', async () => {
  resetWorld();
  const greeting = createGreeting({
    generateLine: async () => ({ text: '想你了', source: 'model' }),
  });
  greeting.isPausedToday = () => { throw new Error('storage io'); };
  const assembly = createAssembly(assemblyCtx({
    greeting, proactive: createProactive({}),
  }));
  const d = await assembly.maybeGreet('boot');
  assert.equal(d.greet, false, '读异常按拦下');
  assert.equal(document.querySelector('.greeting-card'), null);
  assert.equal(loadThread(localStorage, 'xiaotao').length, 0);
  resetWorld();
});

test('G P1-4 装配出声闸垃圾 ttsMode：不念且卡面明说', async () => {
  resetWorld();
  localStorage.setItem('sa_voice_tts_mode_v1', 'manual损坏垃圾');
  const greeting = createGreeting({
    generateLine: async () => ({ text: '想你了', source: 'model' }),
  });
  const h = new Date().getHours();
  greeting.updateSettings({
    speak: true, quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24,
  });
  let speaks = 0;
  globalThis.__saVoice = {
    speak: async () => { speaks += 1; return {}; },
    stopSpeaking: () => {},
    audioRoute: async () => 'speaker',
  };
  const assembly = createAssembly(assemblyCtx({
    greeting, proactive: createProactive({}),
  }));
  const d = await assembly.maybeGreet('boot');
  assert.equal(d.greet, true, '卡照出');
  await tick();
  assert.equal(speaks, 0, '垃圾 ttsMode 不自动出声');
  assert.match(document.body.textContent, /朗读模式读不出来/, '明说');
  resetWorld();
});

test('G P2 voice update({privateMode}) 压过回调：变化停播清草稿', async () => {
  const { buildPhone } = await import('./dom-shim.mjs');
  const { mountVoiceUi, VOICE_DRAFT_KEY } = await import('../src/app/voice-ui.js');
  document.body.replaceChildren();
  buildPhone(document);
  const form = document.createElement('form');
  form.className = 'composer__form';
  const send = document.createElement('button');
  send.className = 'composer__send';
  form.append(send);
  document.querySelector('#composerMount').append(form);
  const storage = memStorage();
  storage.setItem(VOICE_DRAFT_KEY,
    JSON.stringify({ v: 1, text: '没说完的话', at: Date.now() }));
  let stopSpeak = 0;
  let releaseSpeak;
  const adapter = {
    kind: 'core',
    async getModelState() { return { status: 'ready', sizeBytes: 1, downloadedBytes: 1 }; },
    async downloadModel() { return { status: 'ready' }; },
    cancelDownload() {},
    async startListening() {},
    async stopListening() { return { text: '' }; },
    cancelListening() {},
    speak() {
      return new Promise((r) => { releaseSpeak = () => r({ interrupted: true }); });
    },
    stopSpeaking() { stopSpeak += 1; releaseSpeak?.(); },
    async audioRoute() { return 'speaker'; },
    voiceInfo() { return { name: '小桃', voice: 'zf_xiaoxiao', sid: 47, fallback: false }; },
  };
  // 装配同款接线：isPrivateMode 回调（现查）+ update 真传变化
  let callbackPrivate = false;
  const handle = mountVoiceUi(document.querySelector('#voiceMount'), {
    assistantName: '小桃', adapter, storage,
    isPrivateMode: () => callbackPrivate,
    onTranscript: async () => '好呀。',
  });
  await handle.open();
  const p = handle.speakReply('正在读的回复');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(handle.getState(), 'speaking');
  callbackPrivate = true;
  handle.update({ privateMode: true }); // assembly refreshEnv 真传
  assert.equal(handle.getState(), 'ready', '私密开启立刻停播');
  assert.equal(stopSpeak, 1);
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null, '落盘草稿副本清掉');
  assert.equal(handle.getPrivateState(), 'on', 'update 是运行时最新值');
  handle.update({ privateMode: false });
  callbackPrivate = false;
  assert.equal(handle.getPrivateState(), 'off');
  await p;
  handle.destroy();
  resetWorld();
});
