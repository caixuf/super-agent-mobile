// 小桃冲 9.0 B 线：语音/TTS P1 定向测试（2026-12-23）。
// ①pointercancel 不自动发（留草稿待确认）/按回续录/pointerleave
//   宽限续录/上滑武装后被抢不复活草稿；
// ②TTS 外放明示（扬声器/耳机/测不到）+ 私密模式不自动朗读 +
//   仅手动朗读档；③TTS 停止竞态（连点停止/切换消息/准备途中
//   停止，旧回调不复活不串话）；④关 sheet/切页/切形象留麦竞态
//   （异步启动回来已关立即停）；⑤文字回复气泡朗读入口。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const {
  mountVoiceUi, HOLD_TOLERANCE, ttsPrivacyNotice, normalizeAudioRoute,
  shouldAutoSpeak, adaptVoiceCore, createMockVoiceAdapter,
} = await import('../src/app/voice-ui.js');
const { createVoiceFacade } = await import('../src/app/voice-facade.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');
const { VOICE_MODELS } = await import('../src/modules/voice.js');

const sleep = (ms) => new Promise(res => setTimeout(res, ms));
const GRACE = HOLD_TOLERANCE.releaseGraceMs;

function fakeAdapter(overrides = {}) {
  const calls = { start: 0, stop: 0, cancel: 0, speak: [], stopSpeak: 0 };
  let cbs = {};
  const adapter = {
    kind: 'core',
    calls,
    emitPartial: (t) => cbs.onPartial?.(t),
    async getModelState() {
      return { status: 'ready', sizeBytes: 100, downloadedBytes: 100 };
    },
    async downloadModel() { return { status: 'ready' }; },
    cancelDownload() {},
    async startListening(opts) { calls.start += 1; cbs = opts; },
    async stopListening() { calls.stop += 1; return { text: adapter.finalText || '' }; },
    cancelListening() { calls.cancel += 1; },
    async speak(text) { calls.speak.push(text); return { interrupted: false }; },
    stopSpeaking() { calls.stopSpeak += 1; },
    async audioRoute() { return adapter.route || 'speaker'; },
    voiceInfo() { return { name: '小桃', voice: 'zf_xiaoxiao', sid: 47, fallback: false }; },
    finalText: '',
    route: 'speaker',
    ...overrides,
  };
  return adapter;
}
function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
function mount(adapter, props = {}) {
  document.body.replaceChildren();
  const phone = buildPhone(document);
  const form = document.createElement('form');
  form.className = 'composer__form';
  const send = document.createElement('button');
  send.className = 'composer__send';
  form.append(send);
  document.querySelector('#composerMount').append(form);
  const sent = [];
  const handle = mountVoiceUi(document.querySelector('#voiceMount'), {
    assistantName: '小桃',
    adapter,
    storage: fakeStorage(),
    isPrivateMode: () => false,
    onTranscript: async (text) => { sent.push(text); return '好呀。'; },
    ...props,
  });
  return { phone, handle, sent };
}
const q = (phone, sel) => phone.querySelector(sel);
const down = (btn, init = {}) => dom.fire(btn, 'pointerdown',
  { button: 0, pointerId: 1, clientX: 100, clientY: 600, ...init });
const up = (btn, init = {}) => dom.fire(btn, 'pointerup',
  { button: 0, pointerId: 1, clientX: 100, clientY: 600, ...init });
const cancel = (btn, init = {}) => dom.fire(btn, 'pointercancel',
  { pointerId: 1, clientX: 100, clientY: 600, ...init });

test('① pointercancel 宽限内按回续录，之后松手照常发送', async () => {
  const adapter = fakeAdapter({ finalText: '明天提醒我开会' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(30);
  adapter.emitPartial('明天提醒我');
  cancel(hold); // 来电横幅抢指针
  assert.equal(handle.getState(), 'listening');
  await sleep(120);
  down(hold); // 宽限内按回
  assert.equal(adapter.calls.start, 1, '不重启识别');
  adapter.emitPartial('明天提醒我开会');
  up(hold);
  await sleep(GRACE + 120);
  assert.deepEqual(sent, ['明天提醒我开会']);
  assert.equal(handle.getDraft(), '');
  handle.destroy();
});

test('① pointercancel 草稿可丢弃；没识别出字不留空草稿', async () => {
  const adapter = fakeAdapter({ finalText: '半句话' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  cancel(hold);
  await sleep(GRACE + 100);
  assert.equal(handle.getDraft(), '半句话');
  dom.fire(q(phone, '.voice-draft-discard'), 'click', {});
  assert.equal(handle.getDraft(), '');
  assert.match(q(phone, '.voice-status').textContent, /已丢弃/);
  assert.deepEqual(sent, []);
  // 无字被抢：明说被打断，不留草稿
  adapter.finalText = '';
  await sleep(120);
  down(hold);
  await sleep(600);
  cancel(hold);
  await sleep(GRACE + 100);
  assert.equal(handle.getDraft(), '');
  assert.match(q(phone, '.voice-status').textContent, /被打断了，没听清/);
  assert.deepEqual(sent, []);
  handle.destroy();
});

test('① 上滑武装取消后 pointercancel 不复活草稿', async () => {
  const adapter = fakeAdapter({ finalText: '不要这句' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  dom.fire(hold, 'pointermove', { pointerId: 1, clientX: 100, clientY: 500 });
  cancel(hold, { clientY: 500 });
  await sleep(GRACE + 100);
  assert.equal(handle.getDraft(), '', '用户已上滑取消，不留草稿');
  assert.match(q(phone, '.voice-status').textContent, /已取消/);
  assert.deepEqual(sent, []);
  handle.destroy();
});

test('① pointerleave 滑出走宽限续录（未 capture 锁住时）', async () => {
  const adapter = fakeAdapter({ finalText: '滑出去了' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  adapter.emitPartial('滑出去了');
  dom.fire(hold, 'pointerleave', { pointerId: 1, clientX: 100, clientY: 600 });
  assert.equal(handle.getState(), 'listening', '滑出不截断');
  await sleep(120);
  down(hold); // 按回续录
  assert.equal(adapter.calls.start, 1);
  up(hold);
  await sleep(GRACE + 120);
  assert.deepEqual(sent, ['滑出去了']);
  handle.destroy();
});

test('② 外放明示：扬声器/耳机/测不到三档人话 + 开关旁常驻', async () => {
  assert.match(ttsPrivacyNotice('speaker'), /扬声器出声，旁边人能听见/);
  assert.match(ttsPrivacyNotice('headset'), /连着耳机，朗读走哪条以系统为准/); // 诚实口径：测不到实际路由不冒充走耳机
  assert.match(ttsPrivacyNotice('unknown'), /测不到/);
  assert.equal(normalizeAudioRoute({ route: 'headset', headset: true }), 'headset');
  assert.equal(normalizeAudioRoute({ headset: true }), 'headset');
  assert.equal(normalizeAudioRoute(null), 'unknown');
  assert.equal(shouldAutoSpeak({ mode: 'auto', privateState: 'off' }), true);
  assert.equal(shouldAutoSpeak({ mode: 'auto', privateState: 'on' }), false);
  assert.equal(shouldAutoSpeak({ mode: 'auto', privateState: 'unknown' }), false);
  assert.equal(shouldAutoSpeak({ mode: 'manual', privateState: 'off' }), false);

  const adapter = fakeAdapter({ route: 'speaker' });
  const { phone, handle } = mount(adapter);
  await handle.open();
  await sleep(20);
  assert.match(q(phone, '.voice-tts-route').textContent, /扬声器出声/);
  adapter.route = 'headset';
  handle.close();
  await handle.open();
  await sleep(20);
  assert.match(q(phone, '.voice-tts-route').textContent, /连着耳机.*以系统为准/);
  handle.destroy();
});

test('② 私密模式不自动朗读：只出文字，手动点读才出声', async () => {
  const adapter = fakeAdapter({ finalText: '悄悄话' });
  const { phone, handle } = mount(adapter, { isPrivateMode: () => true });
  await handle.open();
  assert.match(q(phone, '.voice-tts-route').textContent, /私密模式不自动朗读/);
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  adapter.emitPartial('悄悄话');
  up(hold);
  await sleep(GRACE + 120);
  assert.equal(handle.getState(), 'ready');
  assert.deepEqual(adapter.calls.speak, [], '私密态绝不自动外放');
  assert.match(q(phone, '.voice-status').textContent, /私密模式不自动朗读/);
  dom.fire(q(phone, '.voice-speak-btn'), 'click', {});
  await sleep(60);
  assert.deepEqual(adapter.calls.speak, ['好呀。'], '用户亲手点才读');
  handle.destroy();
});

test('③ TTS 竞态：切换消息新读顶旧读，旧回调不复活不串话', async () => {
  const releases = [];
  const adapter = fakeAdapter({
    speak(text) {
      adapter.calls.speak.push(text);
      return new Promise(res => releases.push(() => res({ interrupted: false })));
    },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  const first = handle.speakReply('第一条回复');
  await sleep(30);
  assert.equal(handle.getState(), 'speaking');
  const second = handle.speakReply('第二条回复'); // 切换消息
  await sleep(30);
  releases[0](); // 旧读迟到收尾（假装播完）
  const r1 = await first;
  assert.equal(r1.ok, false, '旧读被顶掉不报成功');
  assert.equal(handle.getState(), 'speaking', '旧收尾不把新读打回 ready');
  assert.match(q(phone, '.voice-transcript').textContent, /第二条回复/);
  releases[1]();
  const r2 = await second;
  assert.equal(r2.ok, true);
  assert.equal(handle.getState(), 'ready');
  handle.destroy();
});

test('③ TTS 竞态：快速连点停止幂等，准备途中停止不自己开口', async () => {
  let releaseSpeak;
  const adapter = fakeAdapter({
    speak(text) {
      adapter.calls.speak.push(text);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: false }); });
    },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  const p = handle.speakReply('读给我听');
  await sleep(30);
  handle.stopSpeaking();
  handle.stopSpeaking(); // 连点
  handle.stopSpeaking();
  assert.equal(handle.getState(), 'ready');
  releaseSpeak();
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal(handle.getState(), 'ready', '旧回调不复活');
  handle.destroy();

  // 准备途中停止：idle 态 speakReply 刷新模型时点停止
  let releaseModel;
  const slow = fakeAdapter({
    getModelState: () => new Promise(res => {
      releaseModel = () => res({ status: 'ready', sizeBytes: 1, downloadedBytes: 1 });
    }),
  });
  const m2 = mount(slow);
  const p2 = m2.handle.speakReply('别读了');
  await sleep(20);
  m2.handle.stopSpeaking();
  releaseModel();
  const r2 = await p2;
  assert.equal(r2.ok, false);
  assert.deepEqual(slow.calls.speak, [], '停止后准备回来不许开口');
  m2.handle.destroy();
});

test('③ facade 竞态：prepare 途中停止/新读，旧读不送原生', async () => {
  let releasePrepare;
  const speakCalls = [];
  const bridge = {
    addListener() { return { remove() {} }; },
    prepare: () => new Promise(res => {
      releasePrepare = () => res({ asrReady: true, ttsReady: true });
    }),
    async startListening() {}, async stopListening() {},
    async speak(o) { speakCalls.push(o.text); return { interrupted: false }; },
    async stopSpeaking() {},
    async modelStatus() {
      return Object.fromEntries(VOICE_MODELS.map(m => [m.id,
        { state: 'ready', downloadedBytes: 1, totalBytes: 1 }]));
    },
    async downloadModel() { return { bytes: 1 }; },
    async cancelDownload() {}, async verifyModel() { return { ok: true }; },
  };
  const facade = createVoiceFacade({ bridge, getPresetId: () => '' });
  const p = facade.speak('准备途中被停');
  await sleep(20);
  facade.stopSpeaking();
  releasePrepare();
  const r = await p;
  assert.equal(r.interrupted, true);
  assert.deepEqual(speakCalls, [], '停了就不送原生');
  assert.equal(await facade.audioRoute(), 'unknown', '旧桥无 audioRoute 明说测不到');
});

test('③ 适配层竞态：回调式核心新读顶旧读，旧 onEnd 不串话', async () => {
  const ends = [];
  const core = {
    getModelState: async () => ({ status: 'ready' }),
    startListening() {}, stopListening: async () => ({ text: '' }),
    cancelListening() {},
    speak(text, opts) { ends.push(opts.onEnd); }, // 回调式，不回 Promise
    stopSpeaking() {},
  };
  const adapter = adaptVoiceCore(core);
  const p1 = adapter.speak('旧的', {});
  const p2 = adapter.speak('新的', {});
  const r1 = await p1;
  assert.equal(r1.interrupted, true, '新读顶掉旧读立即收尾');
  ends[0]?.(); // 旧 tts-end 迟到
  await sleep(20);
  let p2Done = false;
  p2.then(() => { p2Done = true; });
  await sleep(20);
  assert.equal(p2Done, false, '旧结束事件不冒充新读播完');
  ends[1]?.();
  assert.equal((await p2).interrupted, false);
  // mock 同口径
  const mock = createMockVoiceAdapter(fakeStorage());
  const m1 = mock.speak('旧演示', {});
  const m2 = mock.speak('新演示', {});
  assert.equal((await m1).interrupted, true);
  mock.stopSpeaking();
  assert.equal((await m2).interrupted, true);
});

test('④ 关 sheet 留麦竞态：开听异步启动回来已关立即停', async () => {
  let releaseStart;
  const adapter = fakeAdapter({
    startListening(opts) {
      adapter.calls.start += 1;
      adapter._cbs = opts;
      return new Promise(res => { releaseStart = res; });
    },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  down(q(phone, '.voice-hold'));
  await sleep(30);
  assert.equal(handle.getState(), 'listening');
  handle.close(); // 启动在途时关 sheet
  assert.equal(handle.getState(), 'idle');
  const cancelsBefore = adapter.calls.cancel;
  releaseStart(); // 原生开麦落地
  await sleep(30);
  assert.ok(adapter.calls.cancel > cancelsBefore, '启动回来发现已关，立即停麦');
  assert.equal(handle.getState(), 'idle', '不复活聆听态');
  adapter._cbs.onPartial('关了还来的字');
  assert.equal(handle.getState(), 'idle', '旧回调不写状态');
  handle.destroy();
});

test('④ 切页/切形象/销毁必停麦停播，状态清零', async () => {
  const adapter = fakeAdapter({
    finalText: '在听',
    speak(text) {
      adapter.calls.speak.push(text);
      return new Promise(res => {
        adapter._releaseSpeak = () => res({ interrupted: true });
      });
    },
    stopSpeaking() {
      adapter.calls.stopSpeak += 1;
      adapter._releaseSpeak?.();
    },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  down(q(phone, '.voice-hold'));
  await sleep(30);
  assert.equal(handle.getState(), 'listening');
  document.hidden = true;
  dom.fire(document, 'visibilitychange', {});
  assert.equal(handle.getState(), 'idle', '切后台关 sheet');
  assert.ok(adapter.calls.cancel >= 1, '麦已停');
  document.hidden = false;
  // 切形象停播
  await handle.open();
  const p = handle.speakReply('小桃的声音');
  await sleep(30);
  assert.equal(handle.getState(), 'speaking');
  handle.update({ assistantName: '澜姐' });
  assert.equal(handle.getState(), 'idle', '切形象停播关 sheet');
  assert.ok(adapter.calls.stopSpeak >= 1);
  await p;
  // 销毁停麦
  await handle.open();
  await sleep(120); // 过按下防抖窗
  down(q(phone, '.voice-hold'));
  await sleep(30);
  assert.equal(handle.getState(), 'listening');
  const cancels = adapter.calls.cancel;
  handle.destroy();
  assert.ok(adapter.calls.cancel > cancels, 'destroy 停麦');
});

test('④ facade 开听竞态：prepare 途中取消不自己开麦', async () => {
  let releasePrepare;
  let nativeStarts = 0;
  const bridge = {
    addListener() { return { remove() {} }; },
    prepare: () => new Promise(res => {
      releasePrepare = () => res({ asrReady: true, ttsReady: true });
    }),
    async startListening() { nativeStarts += 1; },
    async stopListening() {},
    async speak() { return { interrupted: false }; },
    async stopSpeaking() {},
    async modelStatus() {
      return Object.fromEntries(VOICE_MODELS.map(m => [m.id,
        { state: 'ready', downloadedBytes: 1, totalBytes: 1 }]));
    },
    async downloadModel() { return { bytes: 1 }; },
    async cancelDownload() {}, async verifyModel() { return { ok: true }; },
  };
  const facade = createVoiceFacade({ bridge, getPresetId: () => '' });
  const p = facade.startListening({});
  await sleep(20);
  facade.cancelListening();
  releasePrepare();
  await p;
  assert.equal(nativeStarts, 0, '取消后准备回来不开麦');
});

test('⑤ 气泡朗读入口：助理完成消息可读可停，用户/流式不给', async () => {
  document.body.replaceChildren();
  const spoken = [];
  let release;
  const el = document.createElement('div');
  document.body.append(el);
  const view = mountMessageBubble(el, {
    role: 'assistant', text: '这是文字回复', status: 'done',
    onSpeak: (t) => {
      spoken.push(t);
      return new Promise(res => { release = () => res({ ok: true }); });
    },
  });
  const btn = el.querySelector('.message-bubble__speak');
  assert.ok(btn && !btn.hidden, '文字回复有朗读入口');
  assert.match(btn.getAttribute('aria-label'), /扬声器或耳机出声/);
  dom.fire(btn, 'click', {});
  await sleep(20);
  assert.deepEqual(spoken, ['这是文字回复']);
  assert.match(btn.textContent, /停止/);
  dom.fire(btn, 'click', {}); // 再点停止
  assert.match(btn.textContent, /朗读/);
  release();
  await sleep(20);
  assert.match(btn.textContent, /朗读/, '旧回调不搅按钮');
  view.update({ status: 'streaming', text: '还没说完' });
  assert.equal(btn.hidden, true, '流式半截不读');
  view.destroy();

  const el2 = document.createElement('div');
  document.body.append(el2);
  const user = mountMessageBubble(el2, {
    role: 'user', text: '我说的', status: 'done',
  });
  assert.equal(el2.querySelector('.message-bubble__speak').hidden, true);
  user.destroy();

  // 无语音句柄时明说，不假装读了
  delete globalThis.__saVoiceUi;
  const el3 = document.createElement('div');
  document.body.append(el3);
  const bare = mountMessageBubble(el3, {
    role: 'assistant', text: '没语音时', status: 'done',
  });
  const btn3 = el3.querySelector('.message-bubble__speak');
  dom.fire(btn3, 'click', {});
  await sleep(20);
  assert.match(btn3.textContent, /语音还没准备好/);
  bare.destroy();
});
