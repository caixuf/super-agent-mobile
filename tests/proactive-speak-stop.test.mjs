// 主动出声轻量停播入口（波5前置）：微信式去浮层卡后，出声中
// 补克制「停止出声」胶囊钮——出声出现、点击真停播（复用已有
// stop → __saVoice.stopSpeaking）、播完/失败/暂停今天即消失；
// 点停播不等于暂停今天（粒度分开），不出浮层卡、不带亲密度。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document, localStorage } = dom;
const { showProactiveSpeakStop, hideProactiveSpeakStop } =
  await import('../src/components/proactive-speak-stop.js');
const { createGreeting } = await import('../src/modules/greeting.js');
const { createProactive } = await import('../src/modules/proactive.js');
const { createAssembly } = await import('../src/app/assembly.js');
const { createStore } = await import('../src/components/app-shell.js');
const { avatarStore } = await import('../src/modules/avatar.js');
const { dismissGreetingCard } = await import('../src/components/greeting-card.js');

const tick = () => new Promise((r) => setImmediate(r));
const entry = () => document.querySelector('.proactive-speak-stop');

function resetWorld() {
  localStorage.clear();
  document.body.replaceChildren();
  hideProactiveSpeakStop();
  dismissGreetingCard();
  delete globalThis.Capacitor;
  delete globalThis.__saVoice;
  try { avatarStore.setPreset('xiaotao'); } catch { /* 已是小桃 */ }
}

test('停播钮组件：出现可点、点击转发 onStop 且自收、单例换绑最新', () => {
  resetWorld();
  let stoppedA = 0;
  let stoppedB = 0;
  showProactiveSpeakStop({ onStop: () => { stoppedA += 1; } });
  assert.ok(entry(), '出声中入口出现');
  assert.match(entry().textContent, /停止出声/);
  assert.doesNotMatch(entry().textContent, /亲密度/, '非好友信息不回表面');
  // 新一句顶旧句：只换绑，屏上至多一个钮，点击停的是最新句
  showProactiveSpeakStop({ onStop: () => { stoppedB += 1; } });
  assert.equal(document.querySelectorAll('.proactive-speak-stop').length, 1,
    '单例不叠钮');
  entry().click();
  assert.equal(stoppedB, 1, '点击真转发最新 onStop');
  assert.equal(stoppedA, 0, '旧句 onStop 不误触');
  assert.equal(entry(), null, '点完入口即消失，不等收尾');
  hideProactiveSpeakStop(); // 幂等
  assert.equal(entry(), null);
  resetWorld();
});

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

// 出声开 + 静默挪开 + 种子已种，speak 用可控 deferred 模拟出声中
function speakingAssembly() {
  resetWorld();
  localStorage.setItem('sa_friend_greet_seed_v1', '1');
  const greeting = createGreeting({
    generateLine: async () => ({ text: '想你了', source: 'model' }),
  });
  const h = new Date().getHours();
  greeting.updateSettings({
    speak: true, quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24,
  });
  const voice = { stopped: 0, release: null, fail: null };
  globalThis.__saVoice = {
    speak: () => new Promise((resolve, reject) => {
      voice.release = resolve;
      voice.fail = reject;
    }),
    stopSpeaking: () => { voice.stopped += 1; },
    audioRoute: async () => 'speaker',
  };
  const proactive = createProactive({});
  const assembly = createAssembly(assemblyCtx({ greeting, proactive }));
  return { greeting, proactive, assembly, voice };
}

test('装配 出声中入口出现，点「停止出声」真停播且不误暂停今天', async () => {
  const { greeting, assembly, voice } = speakingAssembly();
  const d = await assembly.maybeGreet('boot');
  assert.equal(d.greet, true);
  assert.ok(entry(), '出声中入口可见');
  assert.equal(document.querySelector('.greeting-card'), null,
    '不恢复浮层卡');
  entry().click();
  assert.equal(voice.stopped, 1, '点击调已有 stop → stopSpeaking 真停播');
  assert.equal(entry(), null, '停播后入口消失');
  assert.equal(greeting.isPausedToday(), false,
    '停播只是停这一句，不等于暂停今天');
  voice.release({ interrupted: true });
  await tick(); await tick();
  assert.equal(entry(), null, '迟到收尾不复活入口');
  resetWorld();
});

test('装配 播完入口消失；出声失败入口消失且明说', async () => {
  const a = speakingAssembly();
  await a.assembly.maybeGreet('boot');
  assert.ok(entry(), '出声中入口可见');
  a.voice.release({});
  await tick(); await tick();
  assert.equal(entry(), null, '播完入口消失');
  assert.equal(a.voice.stopped, 0, '自然播完不误调停播');

  const b = speakingAssembly();
  await b.assembly.maybeGreet('boot');
  assert.ok(entry(), '出声中入口可见');
  b.voice.fail(new Error('合成模型还没下载好'));
  await tick(); await tick();
  assert.equal(entry(), null, '失败入口消失');
  assert.match(document.body.textContent, /没能出声：合成模型还没下载好/,
    '失败照常明说不静默');
  resetWorld();
});

test('装配 暂停今天逻辑不受影响：照常停播且入口消失', async () => {
  const { greeting, assembly, voice } = speakingAssembly();
  await assembly.maybeGreet('boot');
  assert.ok(entry(), '出声中入口可见');
  await assembly.pauseProactiveToday();
  assert.equal(voice.stopped, 1, '暂停今天即停播（原逻辑）');
  assert.equal(entry(), null, '暂停后入口消失');
  assert.equal(greeting.isPausedToday(), true, '暂停态真落');
  voice.release({ interrupted: true });
  await tick(); await tick();
  assert.equal(entry(), null, '迟到收尾不复活入口');
  resetWorld();
});
