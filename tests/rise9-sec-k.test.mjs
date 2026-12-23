// 小桃冲 9.0 K 线安全收口：钩子敏感绕过清零（裸长数字串/
// 标点拆写敏感词/幢弄住址/中文数字手机号）+ 正常语料不误杀
// + undo 重 arm await 期间切私密/新暂停二阶竞态 + care toast
// 按日账落盘重启不重弹 + 深链前台已开即时消费。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { createProactive } = await import('../src/modules/proactive.js');
const { createGreeting } = await import('../src/modules/greeting.js');
const { isQualityHookText } = await import('../src/modules/line-gen.js');
const { ALL_LOCAL_KEYS } = await import('../src/modules/security.js');
const { createAssembly } = await import('../src/app/assembly.js');
const { createStore } = await import('../src/components/app-shell.js');
const { avatarStore } = await import('../src/modules/avatar.js');
const { dismissGreetingCard } = await import('../src/components/greeting-card.js');
const { emotion } = await import('../src/modules/emotion.js');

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

// ------------------------------------------------ 钩子敏感绕过
test('K 钩子绕过清零：裸身份证/银行卡长串、标点拆写、幢弄住址、中文手机号', () => {
  for (const bad of [
    // 裸长数字串 ≥15 位（无敏感词标签），连续与分隔符分组同拦
    '记一下110101199001011234这个',
    '卡是6222021234567890别外传',
    '6222 0212 3456 7890是这张',
    '6222-0212-3456-7890记好',
    '6222.0212.3456.7890记好',
    '110101 19900101 1234记一下',
    '号码11010119900101123X记一下',
    // 标点拆写敏感词+值
    '密.码是abc12345', '验.证.码是123456', '密·码别告诉别人',
    '手.机.号别外传', '身.份.证别拍照发人', 'a.p.i.k.e.y在抽屉里',
    // 住址幢/弄/栋
    '幸福小区3幢502室', '幸福小区3栋502室', '幸福小区A幢502室',
    '幸福路12弄3号', '12弄3号是我家', '我住在幸福小区3幢',
    // 中文数字手机号/长串/住址编号
    '一三八零零零零零零零零打给我', '幺三八零零零零零零零零',
    '一三八 零零零零 零零零零', '号码一三八零零零零零零零零',
    '１３８００００００００打给我',
    '一二三四五六七八九零一二三四五六记一下',
    '幸福小区三幢五零二室', '幸福路十二弄三号',
  ]) {
    assert.equal(isQualityHookText(bad), false, bad);
    assert.equal(isQualityHookText(bad, { kind: 'memory' }), false, `memory ${bad}`);
  }
});

test('K 钩子不误杀：日期/金额/版本号/正常话题语料对照', () => {
  for (const good of [
    '2026年12月23日去复查有点紧张',
    '2026-12-23下午三点开会别迟到',
    '二零二六年想去重庆看看',
    '花了1288.50元买裙子好开心',
    '工资12345元到账了想吃火锅',
    '花了1,234,567元买房首付',
    '一千二百八十八元买的鞋到了',
    '版本v1.4.4更新了好用多了',
    '6.0.3-706这个版本跑通了',
    '订单号202612231519查到了',
    '两个人周末去爬山放松一下',
    '一二三四五六七八九数着玩',
    '小区门口的超市打折了',
    '小区里有栋楼在装修好吵',
    '把3号文件弄好发我看看',
    '这栋楼的电梯又坏了好烦',
    '微信上跟妈妈聊了好久',
    '支付宝里还有点钱够吃饭',
    '明天要去医院复查有点紧张',
    '周末想去爬山放松一下',
  ]) {
    assert.equal(isQualityHookText(good), true, good);
  }
});

// ------------------------------------------------ undo 二阶竞态
test('K undo 重 arm 期间切私密：命中取消清账', async () => {
  resetWorld();
  const calls = [];
  let switched = false;
  const ctx = assemblyCtx({});
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: async (a) => {
          calls.push(a);
          if (!switched && a.fireAt > 0 && a.fireAt !== tomorrow9()) {
            switched = true;
            avatarStore.setPreset('lanjie');
          } else if (a.fireAt === tomorrow9()) {
            ctx.llm.privateMode = true; // 重 arm await 期间切私密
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
  Object.assign(ctx, { greeting: createGreeting({}), proactive });
  const assembly = createAssembly(ctx);
  const r = await assembly.scheduleCareWake();
  assert.equal(r.blocked, 'private', '复查命中私密');
  assert.equal(r.rearmed, false);
  assert.equal(r.cancelled, true, '重 arm 后取消原生');
  assert.equal(calls.at(-1).fireAt, 0, '最后一笔是取消');
  assert.equal(proactive.peekPendingWake(), null, '私密清账');
  resetWorld();
});

test('K undo 重 arm 期间新暂停：命中取消原生、明日账保留', async () => {
  resetWorld();
  const calls = [];
  let switched = false;
  let assembly;
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        scheduleCare: async (a) => {
          calls.push(a);
          if (!switched && a.fireAt > 0 && a.fireAt !== tomorrow9()) {
            switched = true;
            avatarStore.setPreset('lanjie');
          } else if (a.fireAt === tomorrow9()) {
            await assembly.pauseProactiveToday(); // 重 arm 期间新暂停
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
  assert.equal(r.blocked, 'paused-today', '复查命中新暂停');
  assert.equal(r.rearmed, false);
  assert.equal(r.cancelled, true, '取消原生槽');
  assert.equal(r.retained, true, '明日账保留');
  assert.equal(calls.at(-1).fireAt, 0);
  assert.equal(proactive.peekPendingWake()?.body, '明早想你', '账还在');
  resetWorld();
});

// ------------------------------------------------ care toast 落盘
test('K care toast 按日账落盘：重启（新 assembly）同因不重弹，键已登记清痕', async () => {
  resetWorld();
  assert.ok(ALL_LOCAL_KEYS.includes('sa_care_toast_v1'), '清痕键表已登记');
  const careToasts = () => [...document.querySelectorAll('.states-toast')]
    .filter((n) => n.textContent.includes('手动档')
      && !n.className.includes('is-out'));
  const makeAssembly = (seqRef) => {
    const greeting = createGreeting({});
    greeting.updateSettings({ speak: true, ...quietAway() });
    localStorage.setItem('sa_voice_tts_mode_v1', 'manual');
    globalThis.__saVoice = {
      speak: async () => ({}), stopSpeaking: () => {}, audioRoute: async () => 'speaker',
    };
    const proactive = createProactive({ deliver: async () => 'native' });
    proactive.updateSettings({ enabled: true, minGapMs: 0, dailyCap: 10, ...quietAway() });
    const ctx = assemblyCtx({ greeting, proactive });
    ctx.secretary.listReminders = () => [{
      id: `r${seqRef.n}`, title: '交周报',
      nextFire: Date.now() + 10 * 60e3, status: 'pending',
    }];
    return createAssembly(ctx);
  };
  const seqRef = { n: 1 };
  const a1 = makeAssembly(seqRef);
  assert.equal((await a1.evaluateCare()).send, true);
  assert.equal(careToasts().length, 1, '首次明说一次');
  const d = new Date();
  const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const saved = JSON.parse(localStorage.getItem('sa_care_toast_v1'));
  assert.equal(saved.days['tts-manual'], today, '按日账已落盘');
  careToasts()[0].querySelector('.states-toast__close').click();
  // 重启：新 assembly + 新 greeting/proactive 实例，同一 localStorage
  seqRef.n = 2;
  const a2 = makeAssembly(seqRef);
  assert.equal((await a2.evaluateCare()).send, true);
  assert.equal(careToasts().length, 0, '重启后同因当日不重弹');
  resetWorld();
});

// ------------------------------------------------ 深链前台即时消费
test('K 深链前台已开：careDeepLink 事件即时切 bot 进聊天清未读，不等回前台', async () => {
  resetWorld();
  let handler = null;
  let stash = 'lanjie';
  const nav = [];
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        addListener: (ev, fn) => { if (ev === 'careDeepLink') handler = fn; return { remove() {} }; },
        consumeCareTarget: async () => {
          const personaId = stash; stash = null;
          return { personaId };
        },
        scheduleCare: async () => ({ scheduled: true }),
        postCare: async () => ({ posted: true }),
      },
    },
  };
  const proactive = createProactive({ deliver: async () => 'native' });
  proactive.updateSettings({ enabled: true, ...quietAway() });
  proactive.noteUnread('lanjie');
  assert.equal(proactive.unreadCounts().byBot.lanjie, 1);
  const ctx = assemblyCtx({ greeting: createGreeting({}), proactive });
  ctx.getShell = () => ({
    navigate: (r) => nav.push(r), setScreenState: () => {}, showError: () => {},
  });
  createAssembly(ctx);
  assert.equal(typeof handler, 'function', '已注册 careDeepLink 监听');
  assert.equal(avatarStore.currentAssistant().presetId, 'xiaotao', '事件前不跳');
  handler({ personaId: 'lanjie' }); // 前台收到深链事件
  await tick(); await tick();
  assert.equal(avatarStore.currentAssistant().presetId, 'lanjie', '即时切 bot');
  assert.deepEqual(nav, ['chat'], '即时进聊天');
  assert.equal(proactive.unreadCounts().byBot.lanjie || 0, 0, '未读已清');
  // 重复事件无暂存不重复跳
  handler({ personaId: 'lanjie' });
  await tick(); await tick();
  assert.deepEqual(nav, ['chat'], '无暂存不重复跳');
  resetWorld();
});

test('K 深链消费在途又来一条：不丢，落定后重跑取新暂存', async () => {
  resetWorld();
  let handler = null;
  const nav = [];
  let releaseFirst;
  let consumeCalls = 0;
  globalThis.Capacitor = {
    Plugins: {
      Secretary: {
        addListener: (ev, fn) => { if (ev === 'careDeepLink') handler = fn; return { remove() {} }; },
        consumeCareTarget: () => {
          consumeCalls += 1;
          if (consumeCalls === 1) {
            return new Promise((res) => {
              releaseFirst = () => res({ personaId: 'lanjie' });
            });
          }
          return Promise.resolve({ personaId: 'xiaotao' });
        },
        scheduleCare: async () => ({ scheduled: true }),
        postCare: async () => ({ posted: true }),
      },
    },
  };
  const proactive = createProactive({ deliver: async () => 'native' });
  const ctx = assemblyCtx({ greeting: createGreeting({}), proactive });
  ctx.getShell = () => ({
    navigate: (r) => nav.push(r), setScreenState: () => {}, showError: () => {},
  });
  createAssembly(ctx);
  handler({ personaId: 'lanjie' });
  await tick();
  handler({ personaId: 'xiaotao' }); // 消费在途新深链
  releaseFirst();
  await tick(); await tick(); await tick();
  assert.equal(consumeCalls, 2, '重跑一轮取新暂存');
  assert.equal(avatarStore.currentAssistant().presetId, 'xiaotao', '最终切到新目标');
  assert.deepEqual(nav, ['chat', 'chat']);
  resetWorld();
});
