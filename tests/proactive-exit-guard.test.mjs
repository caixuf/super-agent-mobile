// 主动装配层出口守卫（冲 9.0 D 线）：生成途中开私密/点暂停/切形象
// 整条作废不记账；预约在途暂停作废+原生成功后才记账；persist 失败
// 明说、drain peek→落流→ack 留账重试；未读角标；账本口径/静默修正；
// 亲密度影响阈值与语气；内容钩子进 facts。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const {
  createGreeting, formatGreetingLedger, silenceAfterForIntimacy, pushOutOfQuiet,
} = await import('../src/modules/greeting.js');
const {
  createProactive, formatProactiveLedger, idleAfterForIntimacy,
} = await import('../src/modules/proactive.js');
const { createLineGen } = await import('../src/modules/line-gen.js');
const { createAssembly } = await import('../src/app/assembly.js');
const { createStore } = await import('../src/components/app-shell.js');
const { avatarStore } = await import('../src/modules/avatar.js');
const { dismissGreetingCard } = await import('../src/components/greeting-card.js');
const { loadThread } = await import('../src/modules/chat-threads.js');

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

// ------------------------------------------------------------ 模块层竞态
test('greeting 生成途中点暂停：commit 复查作废，暂停不被旧快照冲掉', async () => {
  const storage = memStorage();
  let g;
  g = createGreeting({
    storage,
    generateLine: async () => {
      g.pauseToday(at(14)); // 生成途中用户点暂停
      return { text: '想你了', source: 'model' };
    },
  });
  const d = await g.evaluateAsync({
    now: at(14), trigger: 'boot', persona: 'xiaotao', mode: 'companion',
  });
  assert.equal(d.greet, false);
  assert.equal(d.reason, 'paused-today');
  assert.equal(g.isPausedToday(at(15)), true, '暂停态还在，没被 commit 冲掉');
  assert.equal(g.ledger('xiaotao', at(15)).countToday, 0, '作废不记账');
});

test('greeting guardExit 私密/切形象：生成回来整条作废不记账', async () => {
  for (const reason of ['private', 'persona-switched', 'superseded']) {
    const g = createGreeting({
      storage: memStorage(),
      generateLine: async () => ({ text: '想你了', source: 'model' }),
    });
    const d = await g.evaluateAsync({
      now: at(14), trigger: 'boot', persona: 'xiaotao',
      guardExit: () => ({ ok: false, reason }),
    });
    assert.equal(d.greet, false, reason);
    assert.equal(d.reason, reason);
    assert.equal(g.ledger('xiaotao', at(14)).countToday, 0);
  }
});

test('proactive 生成途中暂停/切形象：不投递不记账', async () => {
  for (const mode of ['pause', 'guard']) {
    const storage = memStorage();
    let delivered = 0;
    let p;
    p = createProactive({
      storage,
      deliver: async () => { delivered += 1; return 'native'; },
      generateLine: async () => {
        if (mode === 'pause') p.pauseToday(at(14));
        return { text: '想你了', source: 'model' };
      },
    });
    p.updateSettings({ enabled: true });
    p.noteChat(at(5), 'xiaotao'); // 久未聊 9 小时
    const d = await p.evaluate({
      now: at(14), persona: 'xiaotao', mode: 'companion', foreground: false,
      ...(mode === 'guard'
        ? { guardExit: () => ({ ok: false, reason: 'persona-switched' }) } : {}),
    });
    assert.equal(d.send, false, mode);
    assert.equal(delivered, 0, `${mode} 不投递`);
    assert.equal(p.ledger(at(14)).sentToday, 0, `${mode} 不记账`);
    assert.equal(p.unreadCounts().total, 0);
  }
});

test('nextWakeAsync 生成途中守卫拦下：预约整条作废回 null', async () => {
  const p = createProactive({
    storage: memStorage(),
    generateLine: async () => ({ text: '想你了', source: 'model' }),
  });
  p.updateSettings({ enabled: true });
  p.noteChat(at(5), 'xiaotao');
  const wake = await p.nextWakeAsync({
    now: at(14), persona: 'xiaotao',
    guardExit: () => ({ ok: false, reason: 'paused-today' }),
  });
  assert.equal(wake, null);
});

test('drain peek→ack：peek 不清账不计数，ack 才计数+未读，重复 ack 不重复', () => {
  const p = createProactive({ storage: memStorage() });
  p.noteScheduledWake(
    { signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  const peeked = p.peekFiredWake(at(19));
  assert.equal(peeked.body, '想你了');
  assert.equal(p.ledger(at(19)).sentToday, 0, 'peek 不计数');
  assert.ok(p.peekFiredWake(at(19)), 'peek 不清账，可重试');
  const acked = p.ackFiredWake(peeked.id, at(19));
  assert.equal(acked.id, peeked.id);
  assert.equal(p.ledger(at(19)).sentToday, 1, 'ack 才计数');
  assert.equal(p.unreadCounts().byBot.xiaotao, 1);
  assert.equal(p.ackFiredWake(peeked.id, at(20)), null, '重复 ack 不重复计数');
  assert.equal(p.ledger(at(20)).sentToday, 1);
  p.clearUnread('xiaotao');
  assert.equal(p.unreadCounts().total, 0, '读后清');
});

test('暂停落盘失败 ok:false 明说不假成功', () => {
  const broken = {
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
    removeItem: () => {},
  };
  assert.equal(createGreeting({ storage: broken }).pauseToday(at(10)).ok, false);
  assert.equal(createProactive({ storage: broken }).pauseToday(at(10)).ok, false);
});

test('账本口径：问候全形象合计明说、通知高价值+2明说、nextEarliest 静默修正次日07:00', () => {
  const g = createGreeting({ storage: memStorage() });
  g.evaluate({ now: at(10), trigger: 'boot', persona: 'xiaotao' });
  g.evaluate({ now: at(10), trigger: 'boot', persona: 'lanjie' });
  const led = g.ledger('xiaotao', at(11));
  assert.equal(led.countToday, 1);
  assert.equal(led.totalToday, 2, '全形象合计');
  assert.match(formatGreetingLedger(led, at(11)), /今天她主动找过你 1 次/);
  assert.doesNotMatch(formatGreetingLedger(led, at(11)), /全形象合计|上限/, '内部账不上屏');
  assert.equal(formatGreetingLedger(led, at(11), { short: true }), '今天她第 1 次主动找你');
  g.pauseToday(at(12));
  assert.equal(g.ledger('xiaotao', at(12)).nextEarliestAt, at(7, 0, 24),
    '暂停后下次最早=次日静默结束 07:00，不是午夜');
  // 间隔落进静默：22:30 问候 +45 分钟=23:15 静默中 → 推次日 07:00
  const g2 = createGreeting({ storage: memStorage() });
  g2.evaluate({ now: at(22, 30), trigger: 'silence', lastChatAt: at(21, 30), persona: 'xiaotao' });
  assert.equal(g2.ledger('xiaotao', at(22, 40)).nextEarliestAt, at(7, 0, 24));
  assert.equal(pushOutOfQuiet(at(0, 30, 24), { quietStart: 23, quietEnd: 7 }), at(7, 0, 24));

  const p = createProactive({ storage: memStorage() });
  p.updateSettings({ enabled: true });
  assert.match(formatProactiveLedger(p.ledger(at(14)), at(14)), /主动通知/);
  assert.doesNotMatch(formatProactiveLedger(p.ledger(at(14)), at(14)),
    /全形象合计|多发 2 条/, '内部账不上屏');
  p.pauseToday(at(14));
  assert.equal(p.ledger(at(14)).nextEarliestAt, at(7, 0, 24));
});

test('亲密度影响一档：沉默阈值/idle 阈值缩短，line-gen 语气+钩子进 prompt', async () => {
  assert.equal(silenceAfterForIntimacy(25 * 60e3, 0), 25 * 60e3);
  assert.equal(silenceAfterForIntimacy(25 * 60e3, 2), 15 * 60e3);
  assert.equal(idleAfterForIntimacy(8 * 3600e3, 2), 5 * 3600e3);

  // 冷场 16 分钟：普通档不喊，心动档先开口
  const mk = () => createGreeting({ storage: memStorage() });
  const base = { now: at(14), trigger: 'silence', lastChatAt: at(13, 44), persona: 'xiaotao' };
  assert.equal(mk().evaluate({ ...base, intimacyLevel: 0 }).greet, false);
  assert.equal(mk().evaluate({ ...base, intimacyLevel: 2 }).greet, true);

  // 久未聊 6 小时：普通档不发通知，心动档发
  const mkP = () => {
    const p = createProactive({ storage: memStorage(), deliver: async () => 'native' });
    p.updateSettings({ enabled: true });
    p.noteChat(at(8), 'xiaotao');
    return p;
  };
  assert.equal((await mkP().evaluate({
    now: at(14), persona: 'xiaotao', foreground: false, intimacyLevel: 0,
  })).send, false);
  const sent = await mkP().evaluate({
    now: at(14), persona: 'xiaotao', foreground: false, intimacyLevel: 2,
  });
  assert.equal(sent.send, true);

  // hook + 亲密度语气进生成 prompt
  let prompt = '';
  const lg = createLineGen({
    complete: async (msgs) => { prompt = msgs[0].content; return '想你了，在忙什么呢'; },
    canGenerate: () => true,
  });
  await lg.generate({
    personaId: 'xiaotao', mode: 'companion', scene: 'proactive-idle',
    facts: '好几个小时没说话', hook: '他最近跟你说过「明天要交周报」',
    intimacyLevel: 2, fallback: '在忙吗',
  });
  assert.match(prompt, /明天要交周报/);
  assert.match(prompt, /已经很亲近了/);
});

// ------------------------------------------------------------ 装配层竞态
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

// 12-31 微信式多好友：maybeGreet 入口先种好友招呼种子（另一条
// 主动落流路径，暂停前已种的不算生成句）。钉生成句出口守卫的
// 用例先标种子已种隔离；种子本身的暂停守卫单独一例在下。
const seedDone = () => localStorage.setItem('sa_friend_greet_seed_v1', '1');

test('装配 maybeGreet 生成途中点暂停：不出卡不落流不记账', async () => {
  resetWorld();
  seedDone();
  let assembly;
  const greeting = createGreeting({
    generateLine: async () => {
      await assembly.pauseProactiveToday();
      return { text: '想你了', source: 'model' };
    },
  });
  const proactive = createProactive({});
  assembly = createAssembly(assemblyCtx({ greeting, proactive }));
  const d = await assembly.maybeGreet('boot');
  assert.equal(d.greet, false);
  assert.equal(document.querySelector('.greeting-card'), null, '不出卡');
  assert.equal(loadThread(localStorage, 'xiaotao').length, 0, '不落流');
  assert.equal(greeting.ledger('xiaotao').countToday, 0);
  assert.equal(greeting.isPausedToday(), true);
});

test('装配 好友招呼种子暂停守卫：暂停今天不种不攒未读，恢复后下轮再种', async () => {
  resetWorld();
  const greeting = createGreeting({
    generateLine: async () => ({ text: '想你了', source: 'model' }),
  });
  const proactive = createProactive({});
  greeting.pauseToday();
  proactive.pauseToday();
  const assembly = createAssembly(assemblyCtx({ greeting, proactive }));
  const d = await assembly.maybeGreet('boot');
  assert.equal(d.greet, false);
  assert.equal(loadThread(localStorage, 'xiaotao').length, 0, '暂停期种子不落流');
  assert.equal(proactive.unreadCounts().total, 0, '暂停期不攒未读');
  assert.equal(localStorage.getItem('sa_friend_greet_seed_v1'), null,
    '种子 flag 不落，恢复后还能种');
  greeting.resumeToday();
  proactive.resumeToday();
  await assembly.maybeGreet('boot');
  assert.ok(loadThread(localStorage, 'xiaotao')
    .some((m) => m.text.includes('我在这儿')), '恢复后种子照常种');
  assert.equal(localStorage.getItem('sa_friend_greet_seed_v1'), '1');
  resetWorld();
});

test('装配 maybeGreet 生成途中开私密/切形象：不出卡不落流', async () => {
  for (const mode of ['private', 'switch']) {
    resetWorld();
    seedDone();
    const ctx = assemblyCtx();
    const greeting = createGreeting({
      generateLine: async () => {
        if (mode === 'private') ctx.llm.privateMode = true;
        else avatarStore.setPreset('lanjie');
        return { text: '想你了', source: 'model' };
      },
    });
    const assembly = createAssembly({ ...ctx, greeting, proactive: createProactive({}) });
    const d = await assembly.maybeGreet('boot');
    assert.equal(d.greet, false, mode);
    assert.equal(document.querySelector('.greeting-card'), null, mode);
    assert.equal(loadThread(localStorage, 'xiaotao').length, 0, mode);
    assert.equal(greeting.ledger('xiaotao').countToday, 0, mode);
  }
  resetWorld();
});

test('装配 scheduleCareWake 预约在途暂停：作废+取消原生+不记账', async () => {
  resetWorld();
  const calls = [];
  let releaseSchedule;
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: (args) => {
          calls.push(args);
          if (args.fireAt > 0) {
            return new Promise((r) => { releaseSchedule = () => r({ scheduled: true }); });
          }
          return Promise.resolve({ cancelled: true });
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
  const pending = assembly.scheduleCareWake();
  await tick(); await tick();
  assert.equal(calls.length, 1, '原生预约已发出（在途）');
  assert.ok(calls[0].fireAt > 0);
  assert.equal(calls[0].personaId, 'xiaotao', '预约带 persona 深链');
  await assembly.pauseProactiveToday();
  releaseSchedule();
  const r = await pending;
  assert.equal(r.ok, false, '在途预约被暂停作废');
  assert.equal(calls.at(-1).fireAt, 0, '最后动作是取消原生预约');
  assert.equal(proactive.peekFiredWake(Date.now() + 48 * 3600e3), null,
    'pendingWake 没记账（原生成功后才记，作废不记）');
  resetWorld();
});

test('装配 scheduleCareWake 原生失败：不记账+明说；成功才记账', async () => {
  resetWorld();
  globalThis.Capacitor = {
    Plugins: { Secretary: { scheduleCare: async () => { throw new Error('alarm denied'); } } },
  };
  const proactive = createProactive({});
  proactive.updateSettings({ enabled: true, ...quietAway() });
  proactive.noteChat(Date.now() - 9 * 3600e3, 'xiaotao');
  const assembly = createAssembly(assemblyCtx({
    greeting: createGreeting({}), proactive,
  }));
  const r = await assembly.scheduleCareWake();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'native-failed');
  assert.equal(proactive.peekFiredWake(Date.now() + 48 * 3600e3), null, '失败不记账');
  assert.match(document.body.textContent, /主动预约没设上/, '失败明说不假消息');

  globalThis.Capacitor.Plugins.Secretary.scheduleCare = async () => ({ scheduled: true });
  const r2 = await assembly.scheduleCareWake();
  assert.equal(r2.ok, true);
  assert.ok(proactive.peekFiredWake(Date.now() + 48 * 3600e3), '原生成功后才记账');
  resetWorld();
});

test('装配 drain 落流失败留账重试不计数，成功 ack+未读+落流', async () => {
  resetWorld();
  const proactive = createProactive({});
  proactive.noteScheduledWake(
    { signal: 'idle', fireAt: Date.now() - 60e3, title: '小桃', body: '想你了' }, 'xiaotao');
  const assembly = createAssembly(assemblyCtx({
    greeting: createGreeting({}), proactive,
  }));
  const origSet = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === 'sa_chat_v1') throw new Error('quota');
    return origSet(k, v);
  };
  assert.equal(assembly.drainCareWake(), null, '落流失败不假成功');
  assert.ok(proactive.peekFiredWake(), '账留着可重试');
  assert.equal(proactive.ledger().sentToday, 0, '失败不误计数');
  assert.match(document.body.textContent, /没存进聊天记录/);
  localStorage.setItem = origSet;
  const wake = assembly.drainCareWake();
  assert.equal(wake.body, '想你了');
  assert.equal(proactive.peekFiredWake(), null, '成功清账');
  assert.equal(proactive.ledger().sentToday, 1);
  assert.equal(proactive.unreadCounts().total, 1, '未读角标+1');
  assert.equal(loadThread(localStorage, 'xiaotao').at(-1).text, '想你了');
  resetWorld();
});

test('装配 evaluateCare 落流失败明说，通知已发不假装记录完整', async () => {
  resetWorld();
  const proactive = createProactive({ deliver: async () => 'native' });
  proactive.updateSettings({ enabled: true, ...quietAway() });
  const ctx = assemblyCtx({ greeting: createGreeting({}), proactive });
  ctx.secretary.listReminders = () => [
    { id: 'r1', title: '交周报', nextFire: Date.now() + 10 * 60e3, status: 'pending' },
  ];
  const assembly = createAssembly(ctx);
  const origSet = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === 'sa_chat_v1') throw new Error('quota');
    return origSet(k, v);
  };
  const d = await assembly.evaluateCare();
  localStorage.setItem = origSet;
  assert.equal(d.send, true, JSON.stringify(d));
  assert.match(document.body.textContent, /没存进聊天记录/);
  resetWorld();
});

// 12-31 微信式定版：主动话走消息列表未读，不弹浮层卡压屏。
// 出声失败明说从卡面挪到 toast，文字照落流+记账+未读；停播
// 出口从关卡挪到暂停今天（setProactivePaused 停 proactiveSpeakStop）。
test('装配 主动出声失败 toast 明说不静默；暂停今天停播', async () => {
  resetWorld();
  seedDone();
  const greeting = createGreeting({
    generateLine: async () => ({ text: '想你了', source: 'model' }),
  });
  const h = new Date().getHours();
  greeting.updateSettings({
    speak: true, quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24,
  });
  let stopped = 0;
  globalThis.__saVoice = {
    speak: async () => { throw new Error('合成模型还没下载好，现在只能看文字回复'); },
    stopSpeaking: () => { stopped += 1; },
    audioRoute: async () => 'speaker',
  };
  const proactive = createProactive({});
  const assembly = createAssembly(assemblyCtx({ greeting, proactive }));
  const d = await assembly.maybeGreet('boot');
  assert.equal(d.greet, true);
  await tick(); await tick();
  assert.equal(document.querySelector('.greeting-card'), null,
    '微信式不出浮层卡');
  assert.match(document.body.textContent,
    /没能出声：合成模型还没下载好.*文字在聊天里/, '失败 toast 明说不静默');
  assert.equal(loadThread(localStorage, 'xiaotao').at(-1).text, '想你了',
    '文字照落流');
  assert.equal(greeting.ledger('xiaotao').countToday, 1, '账本记 1 次');
  assert.equal(proactive.unreadCounts().total, 1, '未读角标+1');
  await assembly.pauseProactiveToday();
  assert.equal(stopped, 1, '暂停今天即停播');
  resetWorld();
});

test('问候卡出声行：连着耳机诚实口径+停止钮停播，触摸暂停计时不误触', async () => {
  resetWorld();
  const { showGreetingCard } = await import('../src/components/greeting-card.js');
  let stopped = 0;
  let tapped = 0;
  const card = showGreetingCard({
    name: '小桃', body: '想你了', foot: '今天她第 1 次主动找你',
    onTap: () => { tapped += 1; },
    onPause: () => {},
  });
  card.setSpeaking({ route: 'headset', onStop: () => { stopped += 1; } });
  const el = document.querySelector('.greeting-card');
  assert.match(el.textContent, /正在说 · 连着耳机，走哪条以系统为准/); // 诚实口径不冒充耳机里
  el.querySelector('.greeting-card__speak-stop').click();
  assert.equal(stopped, 1);
  assert.equal(tapped, 0, '点停止不误触进聊天');
  dismissGreetingCard();
  resetWorld();
});

test('形象页暂停今天：直达原生预约取消（装配事件/本地直达同一结果）', async () => {
  resetWorld();
  const calls = [];
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: async (args) => { calls.push(args); return { cancelled: true }; },
      },
    },
  };
  const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
  const { createAvatarStore } = await import('../src/modules/avatar.js');
  const store = createAvatarStore({ storage: memStorage() });
  const root = document.createElement('main');
  document.body.append(root);
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  // 12-31 多好友/微信式重组：陪伴开关不在通讯录表面，走真用户
  // 流程点好友行进资料页 → 点「陪伴与主动」展开（同 proactive-card-dom）。
  root.querySelector('[data-preset="xiaotao"]').click();
  const entry = [...root.querySelectorAll('.avatar-picker__row')]
    .find((n) => n.textContent.includes('陪伴与主动'));
  assert.ok(entry, '资料页有陪伴与主动入口');
  entry.click();
  const companion = root.querySelector('.companion-settings');
  assert.equal(companion.hidden, false, '陪伴区已展开');
  const btn = companion.querySelector('.avatar-picker__pause-today');
  assert.ok(btn);
  // 暂停入口在关怀区顶部：位于陪伴区第一个开关行之前
  // （资料页另有同 class 的权限开关行，排序只在陪伴区内比）
  const all = [...companion.querySelectorAll('*')];
  assert.ok(all.indexOf(btn) < all.indexOf(companion.querySelector('.avatar-picker__care-row')),
    '暂停钮在分项开关之前（关怀区顶部）');
  btn.click();
  await tick(); await tick();
  assert.equal(createGreeting({}).isPausedToday(), true);
  assert.ok(calls.some((c) => c.fireAt === 0), '原生预约已取消，不等下轮评估');
  resetWorld();
});
