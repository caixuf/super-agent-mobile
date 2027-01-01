// 小桃冲9.0第四波 I线（架构第三轮P1三件+P2顺带）：
// P1 fallthrough白名单防双投递/drain只drop已到期/voice private OR；
// P2 记账落盘明说/harem emotion不串人/钩子敏感+长指令/清痕登记/
// 指纹四撞/试听ttsMode fail-closed/care无卡toast/jitter保留。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { createProactive, jitterMsFor } = await import('../src/modules/proactive.js');
const { createGreeting } = await import('../src/modules/greeting.js');
const { isQualityHookText, HOOK_KEY } = await import('../src/modules/line-gen.js');
const { normalizeTaskText, sameTaskKind } = await import('../src/modules/tool-layer.js');
const { ALL_LOCAL_KEYS } = await import('../src/modules/security.js');
const { createAssembly } = await import('../src/app/assembly.js');
const { createStore } = await import('../src/components/app-shell.js');
const { avatarStore, createAvatarStore } = await import('../src/modules/avatar.js');
const { dismissGreetingCard } = await import('../src/components/greeting-card.js');
const { mountVoiceUi } = await import('../src/app/voice-ui.js');
const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
const { loadThread } = await import('../src/modules/chat-threads.js');

// 12-31 多好友/微信式重组：陪伴开关不在通讯录表面，
// 走真用户流程：点好友行进资料页 → 点「陪伴与主动」展开。
function openCompanion(root) {
  root.querySelector('[data-preset="xiaotao"]').click();
  const entry = [...root.querySelectorAll('.avatar-picker__row')]
    .find((n) => n.textContent.includes('陪伴与主动'));
  assert.ok(entry, '资料页有陪伴与主动入口');
  entry.click();
  assert.equal(root.querySelector('.companion-settings').hidden, false,
    '陪伴区已展开');
}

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
const quietAway = () => {
  const h = new Date().getHours();
  return { quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24 };
};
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
function resetWorld() {
  localStorage.clear();
  document.body.replaceChildren();
  dismissGreetingCard();
  delete globalThis.Capacitor;
  delete globalThis.__saVoice;
  try { globalThis.__saVoiceUi?.destroy?.(); } catch { /* 已失效 */ }
  try { avatarStore.setPreset('xiaotao'); } catch { /* 已是小桃 */ }
}

// ------------------------------------------------ P1-1 fallthrough 白名单
test('I P1-1 投递途中切形象/epoch bump/guard-unknown：suppressed 直接返回不双投递、notice 保留', async () => {
  for (const reason of ['persona-switched', 'superseded', 'guard-unknown']) {
    const delivered = [];
    let flipped = false;
    const p = createProactive({
      storage: memStorage(),
      deliver: async (m) => { delivered.push(m.personaId); flipped = true; return 'native'; },
    });
    p.updateSettings({ enabled: true, minGapMs: 0 });
    p.noteChat(at(2), 'xiaotao'); // 当前形象 idle 到期
    p.noteChat(at(9, 0, 22), 'lanjie'); // 被冷落的她也到期
    // 装配层守卫语义：切形象只拦当前目标，后宫目标守卫放行——
    // 旧黑名单漏 reason 时她会被 fallthrough 第二次投递。
    const d = await p.evaluate({
      now: at(14), persona: 'xiaotao', harem: [{ personaId: 'lanjie' }],
      guardExit: (t) => (flipped && t === 'xiaotao'
        ? { ok: false, reason } : { ok: true }),
    });
    assert.equal(d.send, false, reason);
    assert.equal(d.reason, reason);
    assert.equal(d.suppressedAfterDeliver, true, `${reason} suppressed 不吞`);
    assert.match(d.notice, /已经发出去了/, `${reason} notice 保留明说`);
    assert.deepEqual(delivered, ['xiaotao'], `${reason} 只投递一次不双发`);
    assert.equal(p.ledger(at(14)).sentToday, 0, '不记账');
    assert.equal(p.unreadCounts().total, 0, '不计未读');
  }
});

test('I P1-1 投递前守卫拦下（superseded/persona-switched/guard-unknown）：不 fallthrough 到后宫', async () => {
  for (const reason of ['superseded', 'persona-switched', 'guard-unknown']) {
    const delivered = [];
    const p = createProactive({
      storage: memStorage(),
      deliver: async (m) => { delivered.push(m.personaId); return 'native'; },
    });
    p.updateSettings({ enabled: true, minGapMs: 0 });
    p.noteChat(at(2), 'xiaotao');
    p.noteChat(at(9, 0, 22), 'lanjie');
    const d = await p.evaluate({
      now: at(14), persona: 'xiaotao', harem: [{ personaId: 'lanjie' }],
      // 只拦当前形象，后宫守卫放行——白名单外一律不轮到她
      guardExit: (t) => (t === 'xiaotao' ? { ok: false, reason } : { ok: true }),
    });
    assert.equal(d.send, false, reason);
    assert.equal(d.reason, reason);
    assert.deepEqual(delivered, [], `${reason} 一条都不发`);
  }
});

test('I P1-1 白名单仍放行：当前形象 deduped 时轮到被冷落的她', async () => {
  const delivered = [];
  const p = createProactive({
    storage: memStorage(),
    deliver: async (m) => { delivered.push(m.personaId); return 'native'; },
  });
  p.updateSettings({ enabled: true, minGapMs: 0, dailyCap: 10 });
  p.noteChat(at(2), 'xiaotao');
  p.noteChat(at(9, 0, 22), 'lanjie');
  const first = await p.evaluate({ now: at(11), persona: 'xiaotao' });
  assert.equal(first.send, true, '当前形象先发一条占 dedup 键');
  const d = await p.evaluate({
    now: at(14), persona: 'xiaotao', foreground: true,
    harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(d.send, true, 'deduped 白名单放行后宫');
  assert.equal(d.personaId, 'lanjie');
  assert.deepEqual(delivered, ['xiaotao', 'lanjie']);
});

// ------------------------------------------------ P1-2 drain 只 drop 已到期
test('I P1-2 明日09:00预约今天暂停 drain 不丢，跨日恢复后照常落账', () => {
  const p = createProactive({ storage: memStorage() });
  p.noteScheduledWake(
    { signal: 'idle', fireAt: at(9, 0, 24), title: '小桃', body: '明早想你' }, 'xiaotao');
  const paused = p.pauseToday(at(14));
  assert.equal(paused.retainedWake, true, '明日预约保留账');
  assert.equal(p.drainFiredWake(at(15)), null, '今天 drain 不取未到期');
  assert.ok(p.peekPendingWake(), '账还在');
  assert.equal(p.peekFiredWake(at(9, 0, 24))?.body, '明早想你', '明日到点可取');
  const fired = p.drainFiredWake(at(9, 5, 24));
  assert.equal(fired.body, '明早想你', '暂停跨日自动恢复后照常 drain');
  assert.equal(p.peekPendingWake(), null);
});

test('I P1-2 暂停期间已到期预约 drain 清账不落流；未到期 dropFiredWake 不误清', () => {
  const p = createProactive({ storage: memStorage() });
  p.noteScheduledWake(
    { signal: 'idle', fireAt: at(18), title: '小桃', body: '想你了' }, 'xiaotao');
  assert.equal(p.dropFiredWake(at(17)), false, '未到期不 drop');
  assert.ok(p.peekPendingWake());
  p.pauseToday(at(17, 30));
  assert.equal(p.drainFiredWake(at(19)), null, '暂停到期不 drain');
  assert.equal(p.peekPendingWake(), null, '已到期清账不事后补塞');
  assert.equal(p.ledger(at(19)).sentToday, 0, '不计数');
});

test('I P1-2 形象页兜底暂停（装配缺席）不取消明日原生预约', async () => {
  resetWorld();
  const calls = [];
  globalThis.Capacitor = {
    Plugins: { Secretary: { scheduleCare: async (a) => { calls.push(a); } } },
  };
  const care = createProactive({ storage: localStorage });
  const d = new Date();
  const tomorrow9 = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).getTime();
  care.noteScheduledWake(
    { signal: 'idle', fireAt: tomorrow9, title: '小桃', body: '明早想你' }, 'xiaotao');
  const store = createAvatarStore({ storage: memStorage() });
  const root = document.createElement('main');
  document.body.append(root);
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  openCompanion(root);
  root.querySelector('.avatar-picker__pause-today').click();
  await tick(); await tick();
  assert.equal(calls.filter((c) => c.fireAt === 0).length, 0,
    '兜底暂停不取消明日原生');
  assert.ok(care.peekPendingWake(), '明日账保留');
  resetWorld();
});

test('I P1-2 装配 drain 私密/暂停只清已到期，未来预约保留；暂停不取消明日原生预约', async () => {
  resetWorld();
  const calls = [];
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: async (a) => { calls.push(a); return { scheduled: true }; },
        postCare: async () => ({ posted: true }),
      },
    },
  };
  const proactive = createProactive({});
  const tomorrow9 = (() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).getTime();
  })();
  proactive.noteScheduledWake(
    { signal: 'idle', fireAt: tomorrow9, title: '小桃', body: '明早想你' }, 'xiaotao');
  const ctx = assemblyCtx({ greeting: createGreeting({}), proactive });
  const assembly = createAssembly(ctx);
  // 私密 drain：未来预约保留
  ctx.llm.privateMode = true;
  assert.equal(assembly.drainCareWake(), null);
  assert.ok(proactive.peekPendingWake(), '私密 drain 不误清未到期');
  ctx.llm.privateMode = false;
  // 暂停今天：不取消明日原生预约，drain 保留
  await assembly.pauseProactiveToday();
  assert.equal(calls.filter((c) => c.fireAt === 0).length, 0,
    '明日预约不取消原生');
  assert.equal(assembly.drainCareWake(), null);
  assert.ok(proactive.peekPendingWake(), '暂停 drain 不误清未到期');
  // 已到期 + 私密：清账
  proactive.noteScheduledWake(
    { signal: 'idle', fireAt: Date.now() - 60e3, title: '小桃', body: '已到期' }, 'xiaotao');
  ctx.llm.privateMode = true;
  assert.equal(assembly.drainCareWake(), null);
  assert.equal(proactive.peekPendingWake(), null, '私密 drain 清已到期');
  resetWorld();
});

// ------------------------------------------------ P1-3 voice private OR
test('I P1-3 voice private OR：override 与现查回调任一 on/unknown 即 fail-closed', async () => {
  resetWorld();
  buildPhone(document);
  const form = document.createElement('form');
  form.className = 'composer__form';
  const send = document.createElement('button');
  send.className = 'composer__send';
  form.append(send);
  document.querySelector('#composerMount').append(form);
  const adapter = {
    kind: 'core',
    async getModelState() { return { status: 'ready', sizeBytes: 1, downloadedBytes: 1 }; },
    async downloadModel() { return { status: 'ready' }; },
    cancelDownload() {}, async startListening() {},
    async stopListening() { return { text: '' }; },
    cancelListening() {}, async speak() {}, stopSpeaking() {},
    async audioRoute() { return 'speaker'; },
  };
  let callbackPrivate = false;
  let callbackThrows = false;
  const handle = mountVoiceUi(document.querySelector('#voiceMount'), {
    assistantName: '小桃', adapter, storage: memStorage(),
    isPrivateMode: () => {
      if (callbackThrows) throw new Error('gate boom');
      return callbackPrivate;
    },
    onTranscript: async () => '好呀。',
  });
  assert.equal(handle.getPrivateState(), 'off', '两路都关才 off');
  handle.update({ privateMode: false });
  callbackPrivate = true;
  assert.equal(handle.getPrivateState(), 'on',
    'override false 不压过回调 true');
  callbackPrivate = false;
  handle.update({ privateMode: true });
  assert.equal(handle.getPrivateState(), 'on',
    '回调 false 不压过 override true');
  handle.update({ privateMode: false });
  assert.equal(handle.getPrivateState(), 'off', '两路都关恢复 off');
  callbackThrows = true;
  assert.equal(handle.getPrivateState(), 'unknown',
    '回调抛错 unknown fail-closed');
  callbackThrows = false;
  handle.destroy();
  resetWorld();
});

test('I P1-3 voicePrivateSent update 成功后才标记，抛错下次 refresh 重试', async () => {
  resetWorld();
  buildPhone(document);
  // 原生平台无 Voice 桥分支照常挂 voice-ui（说明入口），句柄真在
  globalThis.Capacitor = { isNativePlatform: () => true, Plugins: {} };
  const ctx = assemblyCtx({ greeting: createGreeting({}), proactive: createProactive({}) });
  const assembly = createAssembly(ctx);
  await assembly.ensureComposer();
  const handle = globalThis.__saVoiceUi;
  assert.ok(handle, 'voice 已挂载');
  const realUpdate = handle.update.bind(handle);
  let attempts = 0;
  handle.update = (next) => {
    attempts += 1;
    if (attempts === 1) throw new Error('handle boom');
    return realUpdate(next);
  };
  ctx.llm.privateMode = true;
  assembly.refreshAll();
  assert.equal(attempts, 1, '第一次 update 抛错');
  assembly.refreshAll();
  assert.equal(attempts, 2, '没标记已传，下次 refresh 重试');
  assert.equal(handle.getPrivateState(), 'on', '重试成功真传到 voice');
  assembly.refreshAll();
  assert.equal(attempts, 2, '成功后才标记，不重复传');
  handle.update = realUpdate;
  resetWorld();
});

// ------------------------------------------------ P2 记账落盘
test('I P2 evaluate 记账落盘失败明说不假 send，也不 fallthrough 双发', async () => {
  const storage = memStorage();
  const delivered = [];
  const p = createProactive({
    storage,
    deliver: async (m) => { delivered.push(m.personaId); return 'native'; },
  });
  p.updateSettings({ enabled: true, minGapMs: 0 });
  p.noteChat(at(2), 'xiaotao');
  p.noteChat(at(9, 0, 22), 'lanjie');
  const origSet = storage.setItem;
  storage.setItem = (k, v) => {
    if (k === 'sa_proactive_state_v1') throw new Error('quota');
    return origSet(k, v);
  };
  const d = await p.evaluate({
    now: at(14), persona: 'xiaotao', harem: [{ personaId: 'lanjie' }],
  });
  storage.setItem = origSet;
  assert.equal(d.send, false, '落盘失败不假 send');
  assert.equal(d.reason, 'persist-failed');
  assert.match(d.notice, /记账没存上/, '明说');
  assert.deepEqual(delivered, ['xiaotao'], '通知已发一条，不双发');
  assert.equal(p.ledger(at(14)).sentToday, 0, '账面没记上与明说一致');
});

test('I P2 harem emotionMood 不串人：当前形象心情不喂给她', async () => {
  const gens = [];
  const p = createProactive({
    storage: memStorage(),
    deliver: async () => 'native',
    generateLine: async (a) => {
      gens.push({ personaId: a.personaId, emotion: a.emotion });
      return { text: '想你了', source: 'model' };
    },
  });
  p.updateSettings({ enabled: true, minGapMs: 0 });
  p.noteChat(at(13), 'xiaotao');
  p.noteChat(at(9, 0, 22), 'lanjie');
  const d = await p.evaluate({
    now: at(14), persona: 'xiaotao', foreground: true,
    emotion: { moodLabel: '小桃的心情-开心' }, emotionMood: '小桃的心情-开心',
    harem: [{ personaId: 'lanjie' }],
  });
  assert.equal(d.personaId, 'lanjie');
  assert.deepEqual(gens, [{ personaId: 'lanjie', emotion: '' }],
    '她的生成不带当前形象心情');
});

// ------------------------------------------------ P2 钩子/清痕
test('I P2 钩子敏感词补口令/密钥/令牌/手机号，长指令过滤，处境长句保留', () => {
  for (const bad of ['我的口令是abc123', '密钥放在抽屉里了', '令牌过期了要刷新',
    '手机号是13800000000', '手机号码别告诉别人',
    '帮我把明天的会议纪要整理成表格然后发到邮箱里顺便抄送给所有人',
    '明天的会议纪要帮我整理成表格发到邮箱里抄送所有人',
    '请你把这份文件翻译成英文再检查一遍格式发给我']) {
    assert.equal(isQualityHookText(bad), false, bad);
  }
  assert.equal(isQualityHookText('帮我分析一下要不要换工作，我纠结很久了'), true,
    '指令外壳带真实处境是话题');
  assert.equal(isQualityHookText('明天要去医院复查，有点紧张'), true);
  assert.equal(HOOK_KEY, 'sa_hook_v1');
  assert.ok(ALL_LOCAL_KEYS.includes('sa_hook_v1'), '清痕键表登记 sa_hook_v1');
});

// ------------------------------------------------ P2 指纹
test('I P2 指纹：开始≠打开、一一≠十一、万一≠一、十分重要≠10分重要', () => {
  const diff = [
    ['开始会议并记录要点', '打开会议并记录要点'],
    ['一一列出文件清单', '十一列出文件清单'],
    ['万一失败就重试备份', '一失败就重试备份'],
    ['这个任务十分重要先做', '这个任务10分重要先做'],
  ];
  for (const [a, b] of diff) {
    assert.notEqual(normalizeTaskText(a), normalizeTaskText(b), `${a} ≠ ${b}`);
    assert.equal(sameTaskKind(a, { args: { task: b }, at: Date.now() }), null,
      `${a} ≠ ${b} 不算同任务`);
  }
  const same = [
    ['开始服务a并看日志输出', '启动服务a并看日志输出'],
    ['打开文件a看内容详情', '开启文件a看内容详情'],
    ['十分钟后提醒我开会', '10分钟后提醒我开会'],
    ['查一二三号文件内容', '查123号文件内容'],
  ];
  for (const [a, b] of same) {
    assert.equal(sameTaskKind(a, { args: { task: b }, at: Date.now() }), 'exact',
      `${a} = ${b}`);
  }
});

// ------------------------------------------------ P2 jitter
test('I P2 jitter 静默推迟后保留抖动，不挤静默结束整点', () => {
  const p = createProactive({ storage: memStorage() });
  p.updateSettings({ enabled: true, signals: { 'late-night': false } });
  p.noteChat(at(15), 'xiaotao'); // +8h=23:00 进静默
  const wake = p.nextWake({ now: at(16), persona: 'xiaotao' });
  const jitter = jitterMsFor('xiaotao:idle:2026-12-23');
  assert.equal(wake.fireAt, at(7, 0, 24) + jitter,
    `推迟到次日07:00+抖动，实际 ${new Date(wake.fireAt)}`);
  assert.ok(jitter > 0, '本 key 抖动非零（钉子有效）');
});

// ------------------------------------------------ P2 试听 ttsMode
test('I P2 试听 ttsMode 垃圾值 fail-closed：照念但明说主动开口不出声', async () => {
  resetWorld();
  localStorage.setItem('sa_voice_tts_mode_v1', 'manual损坏垃圾');
  const spoken = [];
  globalThis.__saVoice = { speak: async (t) => { spoken.push(t); } };
  const store = createAvatarStore({ storage: memStorage() });
  const root = document.createElement('main');
  document.body.append(root);
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  openCompanion(root);
  const row = [...root.querySelectorAll('.avatar-picker__care-row')]
    .find((n) => n.textContent.includes('主动开口时出声'));
  row.click();
  await tick(); await tick();
  assert.equal(spoken.length, 1, '试听真念了一句');
  assert.match(root.querySelector('.avatar-picker__status').textContent,
    /朗读模式读不出来.*只出文字.*重新选/, 'unknown 明说不假装会念');
  resetWorld();
});

// ------------------------------------------------ P2 care 无卡 toast
test('I P2 care 路 tts-manual/静默无卡时 toast 明说为何不出声', async () => {
  for (const mode of ['manual', 'quiet']) {
    resetWorld();
    const h = new Date().getHours();
    const greeting = createGreeting({});
    greeting.updateSettings(mode === 'quiet'
      ? { speak: true, quietStart: h, quietEnd: (h + 2) % 24 }
      : { speak: true, ...quietAway() });
    if (mode === 'manual') localStorage.setItem('sa_voice_tts_mode_v1', 'manual');
    let speaks = 0;
    globalThis.__saVoice = {
      speak: async () => { speaks += 1; return {}; },
      stopSpeaking: () => {}, audioRoute: async () => 'speaker',
    };
    const proactive = createProactive({ deliver: async () => 'native' });
    proactive.updateSettings({ enabled: true, ...quietAway() });
    const ctx = assemblyCtx({ greeting, proactive });
    ctx.secretary.listReminders = () => [
      { id: 'r1', title: '交周报', nextFire: Date.now() + 10 * 60e3, status: 'pending' },
    ];
    const assembly = createAssembly(ctx);
    const d = await assembly.evaluateCare();
    assert.equal(d.send, true, mode);
    assert.equal(speaks, 0, `${mode} 不出声`);
    assert.equal(document.querySelector('.greeting-card'), null, `${mode} 无卡`);
    assert.match(document.body.textContent,
      mode === 'manual' ? /手动档.*只出文字/ : /深夜静默.*只出文字/,
      `${mode} toast 明说为何不出声`);
    assert.equal(loadThread(localStorage, 'xiaotao').length, 1, '文字落流');
    resetWorld();
  }
});
