// 小桃冲 9.0 第五波 J 线收口：未到期预约误清残留两路
// （dailyCap 后 !wake / 新预约 native 往返中暂停 guard2）+
// 钩子敏感归一与裸账号模式 + 钩子误杀修 + 两本账拆行静默
// 只报一遍 + care toast 按因按日一次/非 error/后台不弹 +
// harem 候选传她自己 emotion/emotionMood。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { createProactive, formatProactiveLedger } = await import('../src/modules/proactive.js');
const { createGreeting } = await import('../src/modules/greeting.js');
const { isQualityHookText } = await import('../src/modules/line-gen.js');
const { createAssembly } = await import('../src/app/assembly.js');
const { createStore } = await import('../src/components/app-shell.js');
const { avatarStore, createAvatarStore } = await import('../src/modules/avatar.js');
const { dismissGreetingCard } = await import('../src/components/greeting-card.js');
const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
const { emotion } = await import('../src/modules/emotion.js');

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
const tick = () => new Promise((r) => setImmediate(r));
const quietAway = () => {
  const h = new Date().getHours();
  return { quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24 };
};
const tomorrow9 = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).getTime();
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
  for (const b of document.querySelectorAll('.states-toast__close')) b.click();
  localStorage.clear();
  document.body.replaceChildren();
  document.hidden = false;
  dismissGreetingCard();
  delete globalThis.Capacitor;
  delete globalThis.__saVoice;
  emotion.invalidate();
  try { avatarStore.setPreset('xiaotao'); } catch { /* 已是小桃 */ }
}

// ------------------------------------------------ P1-1 dailyCap 后 !wake
test('J P1-1 dailyCap 满后 nextWake=null：明日保留预约保留账+原生不取消', async () => {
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
  proactive.updateSettings({ enabled: true, dailyCap: 1, ...quietAway() });
  proactive.noteChat(Date.now() - 9 * 3600e3, 'xiaotao'); // 本会预约 idle
  proactive.noteScheduledWake(
    { signal: 'idle', fireAt: tomorrow9(), title: '小桃', body: '明早想你' }, 'xiaotao');
  // 今天已发满上限：cap 只挡今天
  const raw = JSON.parse(localStorage.getItem('sa_proactive_state_v1'));
  const d = new Date();
  raw.sentDate = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  raw.sentToday = 1;
  localStorage.setItem('sa_proactive_state_v1', JSON.stringify(raw));
  assert.equal(proactive.nextWake({ persona: 'xiaotao' }), null, 'cap 后无新预约');
  const assembly = createAssembly(assemblyCtx(
    { greeting: createGreeting({}), proactive }));
  const r = await assembly.scheduleCareWake();
  assert.equal(r.retained, true, '明说保留明日预约');
  assert.equal(calls.filter((c) => c.fireAt === 0).length, 0, '原生不取消');
  assert.equal(proactive.peekPendingWake()?.body, '明早想你', '明日账保留');
  resetWorld();
});

test('J P1-1 对照：总开关关掉时明日预约照常清账取消原生（不无条件保留）', async () => {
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
  proactive.updateSettings({ enabled: false });
  proactive.noteScheduledWake(
    { signal: 'idle', fireAt: tomorrow9(), title: '小桃', body: '明早想你' }, 'xiaotao');
  const assembly = createAssembly(assemblyCtx(
    { greeting: createGreeting({}), proactive }));
  await assembly.scheduleCareWake();
  assert.equal(calls.filter((c) => c.fireAt === 0).length, 1, '关总开关取消原生');
  assert.equal(proactive.peekPendingWake(), null, '关总开关清账');
  resetWorld();
});

// ------------------------------------------------ P1-2 guard2 superseded
test('J P1-2 新预约 native 往返中暂停：guard2 不连带清 retained 明日账并重 arm 原生', async () => {
  resetWorld();
  const calls = [];
  let assembly;
  let pausedOnce = false;
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: async (a) => {
          calls.push(a);
          // 新预约往返途中用户点暂停（只在第一笔新预约时）
          if (!pausedOnce && a.fireAt > 0) {
            pausedOnce = true;
            await assembly.pauseProactiveToday();
          }
          return { scheduled: true };
        },
        postCare: async () => ({ posted: true }),
      },
    },
  };
  const proactive = createProactive({});
  proactive.updateSettings({ enabled: true, ...quietAway() });
  proactive.noteChat(Date.now() - 9 * 3600e3, 'xiaotao');
  proactive.noteScheduledWake(
    { signal: 'idle', fireAt: tomorrow9(), title: '小桃', body: '明早想你' }, 'xiaotao');
  assembly = createAssembly(assemblyCtx(
    { greeting: createGreeting({}), proactive }));
  const r = await assembly.scheduleCareWake();
  await tick(); await tick(); // 暂停排队的 scheduleCareWake 落地
  assert.equal(r.reason, 'superseded', 'guard2 拦下新预约');
  assert.equal(calls.filter((c) => c.fireAt === 0).length, 0,
    '不取消原生（不连带误杀明日预约）');
  const rearm = calls.find((c) => c.fireAt === tomorrow9());
  assert.ok(rearm, 'retained 明日预约重 arm 原生');
  assert.equal(rearm.body, '明早想你');
  assert.equal(rearm.personaId, 'xiaotao');
  assert.equal(proactive.peekPendingWake()?.body, '明早想你', '明日账保留');
  assert.equal(proactive.peekPendingWake()?.fireAt, tomorrow9());
  resetWorld();
});

// ------------------------------------------------ P2 钩子敏感
test('J P2 钩子敏感去空格归一 + 裸手机号/微信号/支付宝账号/住址模式拦截', () => {
  for (const bad of [
    '密 码 是 abc12345', '手 机 号 别告诉别人', '验 证 码 是 123456',
    'api key 在抽屉里', 'a p i k e y 别外传',
    '打给我 13800000000 就行', '号码是138 0000 0000记一下',
    '+86 13912345678 是我的', '微信号 zhangsan_01 加我',
    '微 信 zhangsan01', 'wxid_ab12cd34ef 是这个',
    '支付宝账号 zhangsan@example.com', '支 付 宝 13800000000',
    '微信号是 zhangsan_01', '支付宝账号是 zhangsan_01',
    '我住在幸福路 123 号', '住址是幸福小区 3 号楼 2 单元 501 室',
    '收货地址：某市某区幸福路123号', '家在某省某市某区幸福街道 88 号',
  ]) {
    assert.equal(isQualityHookText(bad), false, bad);
    assert.equal(isQualityHookText(bad, { kind: 'memory' }), false, `memory ${bad}`);
  }
  // 不误杀正常话题
  for (const good of ['明天要去医院复查，有点紧张', '周末想去爬山放松一下',
    '今天在公司加班好累', '微信上跟妈妈聊了好久']) {
    assert.equal(isQualityHookText(good), true, good);
  }
});

// ------------------------------------------------ P2 钩子误杀
test('J P2 钩子误杀修：陪伴/征询/处境短句判钩子，派活仍过滤', () => {
  for (const good of [
    '帮我看看裙子配不配今晚见你',
    '请你陪我聊小时候',
    '麻烦你记住复查紧张',
  ]) {
    assert.equal(isQualityHookText(good), true, good);
  }
  for (const bad of [
    '把会议纪要发到群里',
    '帮我把照片发到群里看看',
    '帮我整理一下列个待办',
    '整理一下明天的待办清单',
    '帮我查一下天气',
    '请你把这份文件翻译成英文再检查一遍格式发给我',
  ]) {
    assert.equal(isQualityHookText(bad), false, bad);
  }
});

// ------------------------------------------------ P2 账本一句（R3 收口）
test('J P2 账本收一句、静默只报一遍', () => {
  resetWorld();
  const care = createProactive({ storage: localStorage });
  care.updateSettings({ enabled: true });
  const store = createAvatarStore({ storage: memStorage() });
  const root = document.createElement('main');
  document.body.append(root);
  mountAvatarPicker(root, { mode: 'assistant', theme: 'xiaotao', store });
  openCompanion(root);
  const ledger = root.querySelector('.avatar-picker__ledger');
  assert.ok(ledger, '频率账在');
  // R3：两本账收成一句人话，不再两行调度账
  assert.doesNotMatch(ledger.textContent, /\n/, '账本不再拆行');
  assert.equal((ledger.textContent.match(/。/g) || []).length, 1,
    `账本一句：${ledger.textContent}`);
  assert.match(ledger.textContent, /主动找/);
  assert.match(ledger.textContent, /通知/);
  assert.equal((ledger.textContent.match(/不打扰/g) || []).length, 1,
    `静默只报一遍：${ledger.textContent}`);
  // 格式化函数可关静默段（默认仍带，旧口径不变）
  const led = care.ledger();
  assert.match(formatProactiveLedger(led), /不打扰/);
  assert.doesNotMatch(formatProactiveLedger(led, Date.now(), { quiet: false }), /不打扰/);
  resetWorld();
});

// ------------------------------------------------ P2 care toast
test('J P2 care toast 按因按日只明说一次、非 error、后台不弹且不烧名额', async () => {
  resetWorld();
  const greeting = createGreeting({});
  greeting.updateSettings({ speak: true, ...quietAway() });
  localStorage.setItem('sa_voice_tts_mode_v1', 'manual');
  globalThis.__saVoice = {
    speak: async () => ({}), stopSpeaking: () => {}, audioRoute: async () => 'speaker',
  };
  const proactive = createProactive({ deliver: async () => 'native' });
  proactive.updateSettings({ enabled: true, minGapMs: 0, dailyCap: 10, ...quietAway() });
  const ctx = assemblyCtx({ greeting, proactive });
  let seq = 0;
  ctx.secretary.listReminders = () => [{
    id: `r${seq}`, title: '交周报', nextFire: Date.now() + 10 * 60e3, status: 'pending',
  }];
  const assembly = createAssembly(ctx);
  const careToasts = () => [...document.querySelectorAll('.states-toast')]
    .filter((n) => n.textContent.includes('手动档')
      && !n.className.includes('is-out')); // 关闭动画残影不算新弹

  // 后台：不弹
  document.hidden = true;
  seq = 1;
  assert.equal((await assembly.evaluateCare()).send, true);
  assert.equal(careToasts().length, 0, '后台不弹 care toast');
  // 回前台：明说一次，非 error 型
  document.hidden = false;
  seq = 2;
  assert.equal((await assembly.evaluateCare()).send, true);
  assert.equal(careToasts().length, 1, '前台明说一次（后台没烧名额）');
  assert.ok(!careToasts()[0].className.includes('states-toast--error'),
    `非 error 型：${careToasts()[0].className}`);
  assert.equal(careToasts()[0].getAttribute('role'), 'status');
  // 关掉后再触发同因：当日不再明说
  careToasts()[0].querySelector('.states-toast__close').click();
  seq = 3;
  assert.equal((await assembly.evaluateCare()).send, true);
  assert.equal(careToasts().length, 0, '同因当日只明说一次');
  resetWorld();
});

// ------------------------------------------------ P2 harem emotion
test('J P2 harem 候选传她自己 emotion/emotionMood，不串当前形象心情', async () => {
  resetWorld();
  const now = Date.now();
  localStorage.setItem('sa_emotion_v1', JSON.stringify({
    v: 1,
    personas: {
      xiaotao: { pleasure: 0.9, arousal: 0.2, dominance: 0.2, affinity: 0, updatedAt: now },
      lanjie: { pleasure: -0.5, arousal: 0.2, dominance: 0.2, affinity: 0, updatedAt: now },
    },
    audit: [],
  }));
  emotion.invalidate();
  assert.equal(emotion.snapshot('xiaotao').moodLabel, '开心');
  assert.equal(emotion.snapshot('lanjie').moodLabel, '有点低落');
  const gens = [];
  const proactive = createProactive({
    deliver: async () => 'native',
    generateLine: async (a) => {
      gens.push({ personaId: a.personaId, emotion: a.emotion });
      return { text: '想你了', source: 'model' };
    },
  });
  proactive.updateSettings({ enabled: true, minGapMs: 0, ...quietAway() });
  proactive.noteChat(now - 5 * 60e3, 'xiaotao'); // 当前形象刚聊过
  proactive.noteChat(now - 30 * 3600e3, 'lanjie'); // 被冷落的她
  const assembly = createAssembly(assemblyCtx(
    { greeting: createGreeting({}), proactive }));
  const d = await assembly.evaluateCare();
  assert.equal(d.personaId, 'lanjie', '她主动');
  assert.deepEqual(gens, [{ personaId: 'lanjie', emotion: '有点低落' }],
    '生成带她自己心情，不串小桃的开心');
  resetWorld();
});

test('J P2 harem 预约文案带她自己 emotionMood', async () => {
  const gens = [];
  const p = createProactive({
    storage: memStorage(),
    generateLine: async (a) => {
      gens.push({ personaId: a.personaId, emotion: a.emotion });
      return { text: '想你了', source: 'model' };
    },
  });
  const at = (h, min = 0, day = 23) => new Date(2026, 11, day, h, min).getTime();
  p.updateSettings({ enabled: true, signals: { 'late-night': false } });
  p.noteChat(at(13, 30), 'xiaotao');
  p.noteChat(at(9, 0, 22), 'lanjie');
  const wake = await p.nextWakeAsync({
    now: at(14), persona: 'xiaotao',
    emotion: { moodLabel: '小桃的心情' }, emotionMood: '小桃的心情',
    harem: [{ personaId: 'lanjie', emotion: { moodLabel: '澜姐的心情' }, emotionMood: '澜姐的心情' }],
  });
  assert.equal(wake.personaId, 'lanjie');
  assert.deepEqual(gens, [{ personaId: 'lanjie', emotion: '澜姐的心情' }]);
});
