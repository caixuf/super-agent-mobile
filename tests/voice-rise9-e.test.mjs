// 小桃冲 9.0 E 线：语音草稿/TTS 接线定向测试（2026-12-23）。
// ①草稿持久化（跨关 sheet/切后台/销毁重挂存活、过期清理、
//   私密不落盘明说、恢复明说可发送/丢弃）；②热区 ≥44px；
// ③私密 update 停播；④audioRoute 诚实口径 + 路由变化停播；
// ⑤气泡朗读串扰/销毁停播/首次长按提示；⑥facade 竞态
//   （双开麦旧清理不停新麦、切后台 idle 准备期收口、
//   speak 空文本不掐旧读、后台不开麦不开口）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
try { globalThis.localStorage?.removeItem('sa_bubble_speak_hint_v1'); } catch { /* ignore */ }
const {
  mountVoiceUi, HOLD_TOLERANCE, VOICE_DRAFT_KEY, VOICE_DRAFT_TTL_MS,
  saveVoiceDraft, loadVoiceDraft, clearVoiceDraft,
} = await import('../src/app/voice-ui.js');
const { createVoiceFacade } = await import('../src/app/voice-facade.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');
const { VOICE_MODELS } = await import('../src/modules/voice.js');

const sleep = (ms) => new Promise(res => setTimeout(res, ms));
const GRACE = HOLD_TOLERANCE.releaseGraceMs;

function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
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
    onAudioRoute(cb) { adapter._routeCb = cb; return () => { adapter._routeCb = null; }; },
    finalText: '',
    route: 'speaker',
    ...overrides,
  };
  return adapter;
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
const cancel = (btn, init = {}) => dom.fire(btn, 'pointercancel',
  { pointerId: 1, clientX: 100, clientY: 600, ...init });

async function makeDraft(adapter, phone, handle, text) {
  adapter.finalText = text;
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(30);
  adapter.emitPartial(text);
  cancel(hold); // 系统抢指针
  await sleep(GRACE + 100);
  assert.equal(handle.getDraft(), text);
}

test('⑤ 气泡首次提示：只最新一条显，长按学会后永久消失', async () => {
  document.body.replaceChildren();
  const mk = (text) => {
    const el = document.createElement('div');
    document.body.append(el);
    const view = mountMessageBubble(el, { role: 'assistant', text, status: 'done' });
    return { el, view, hint: el.querySelector('.message-bubble__speak-hint') };
  };
  const a = mk('第一条');
  const b = mk('第二条');
  assert.equal(a.hint.hidden, true, '旧条不堆提示');
  assert.equal(b.hint.hidden, false, '最新一条常驻小字提示');
  assert.match(b.hint.textContent, /长按消息可复制 \/ 朗读/);
  dom.fire(b.el.querySelector('.message-bubble__body'), 'pointerdown', {});
  await sleep(520);
  assert.equal(b.hint.hidden, true, '长按过就消失');
  const c = mk('第三条');
  assert.equal(c.hint.hidden, true, '之后不再提示');
  a.view.destroy(); b.view.destroy(); c.view.destroy();
});

test('① 草稿纯函数：落盘/恢复/过期清理/私密与未知不存', () => {
  const storage = fakeStorage();
  const now = 1_700_000_000_000;
  assert.equal(saveVoiceDraft(storage, '明天开会', { now, privateState: 'off' }), true);
  assert.deepEqual(loadVoiceDraft(storage, { now: now + 1000 }),
    { text: '明天开会', at: now });
  // 过期清理
  assert.equal(loadVoiceDraft(storage, { now: now + VOICE_DRAFT_TTL_MS + 1 }), null);
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null, '过期已清');
  // 私密开启/未知不落盘，且清旧副本
  saveVoiceDraft(storage, '旧草稿', { now, privateState: 'off' });
  assert.equal(saveVoiceDraft(storage, '悄悄话', { now, privateState: 'on' }), false);
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null, '私密期旧副本一并清');
  assert.equal(saveVoiceDraft(storage, '悄悄话', { now, privateState: 'unknown' }), false);
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null);
  // 损坏数据清掉不抛
  storage.setItem(VOICE_DRAFT_KEY, '{坏了');
  assert.equal(loadVoiceDraft(storage, { now }), null);
  clearVoiceDraft(storage);
});

test('① 草稿跨关 sheet 存活：重开恢复明说，可发送', async () => {
  const storage = fakeStorage();
  const adapter = fakeAdapter();
  const { phone, handle, sent } = mount(adapter, { storage });
  await makeDraft(adapter, phone, handle, '帮我订明天的票');
  assert.ok(storage.getItem(VOICE_DRAFT_KEY), '草稿已落盘');
  assert.equal(handle.getDraftInfo().persisted, true);
  handle.close();
  assert.equal(handle.getState(), 'idle');
  await handle.open();
  assert.equal(handle.getState(), 'ready');
  assert.equal(handle.getDraft(), '帮我订明天的票', '重开恢复');
  assert.match(q(phone, '.voice-status').textContent, /上次被打断的这句还没发/);
  assert.match(q(phone, '.voice-hint').textContent, /发送这句.*丢弃/);
  assert.deepEqual(sent, [], '恢复绝不自动发');
  dom.fire(q(phone, '.voice-draft-send'), 'click', {});
  await sleep(80);
  assert.deepEqual(sent, ['帮我订明天的票']);
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null, '真发送后落盘清掉不复活');
  handle.destroy();
});

test('① 草稿跨切后台/销毁重挂存活，可丢弃', async () => {
  const storage = fakeStorage();
  const adapter = fakeAdapter();
  const m1 = mount(adapter, { storage });
  await makeDraft(adapter, m1.phone, m1.handle, '切后台也别丢');
  document.hidden = true;
  dom.fire(document, 'visibilitychange', {});
  assert.equal(m1.handle.getState(), 'idle', '切后台关 sheet');
  document.hidden = false;
  m1.handle.destroy();
  const adapter2 = fakeAdapter();
  const m2 = mount(adapter2, { storage });
  await m2.handle.open();
  assert.equal(m2.handle.getDraft(), '切后台也别丢', '销毁重挂（杀进程同理）恢复');
  assert.match(q(m2.phone, '.voice-status').textContent, /上次被打断的这句还没发/);
  dom.fire(q(m2.phone, '.voice-draft-discard'), 'click', {});
  assert.equal(m2.handle.getDraft(), '');
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null, '丢弃清落盘');
  m2.handle.destroy();
});

test('① 聆听中切后台：已识别半句救成草稿，不丢不自动发', async () => {
  const storage = fakeStorage();
  const adapter = fakeAdapter({ finalText: '说到一半' });
  const { phone, handle, sent } = mount(adapter, { storage });
  await handle.open();
  down(q(phone, '.voice-hold'));
  await sleep(30);
  adapter.emitPartial('说到一半');
  document.hidden = true;
  dom.fire(document, 'visibilitychange', {});
  document.hidden = false;
  assert.equal(handle.getDraft(), '说到一半');
  assert.ok(storage.getItem(VOICE_DRAFT_KEY), '半句已落盘');
  await handle.open();
  assert.match(q(phone, '.voice-status').textContent, /上次被打断的这句还没发/);
  assert.deepEqual(sent, []);
  handle.destroy();
});

test('① 私密模式草稿不持久化并明说；销毁后不复活', async () => {
  const storage = fakeStorage();
  const adapter = fakeAdapter();
  const m1 = mount(adapter, { storage, isPrivateMode: () => true });
  await makeDraft(adapter, m1.phone, m1.handle, '私密的半句');
  assert.equal(storage.getItem(VOICE_DRAFT_KEY), null, '私密期绝不落盘');
  assert.equal(m1.handle.getDraftInfo().persisted, false);
  assert.match(q(m1.phone, '.voice-hint').textContent, /私密模式下不保存这句，关掉页面就没了/);
  m1.handle.close();
  await m1.handle.open();
  assert.equal(m1.handle.getDraft(), '私密的半句', '同页面内存里还在');
  m1.handle.destroy();
  const m2 = mount(fakeAdapter(), { storage, isPrivateMode: () => true });
  await m2.handle.open();
  assert.equal(m2.handle.getDraft(), '', '私密草稿销毁后不复活');
  m2.handle.destroy();
});

test('② 热区自查：voice-ui.css 可点元素无 <44px 高度', () => {
  const css = readFileSync(new URL('../src/app/voice-ui.css', import.meta.url), 'utf8');
  assert.match(css, /\.voice-tts-toggle \{[^}]*min-height: var\(--tap, 44px\)/s);
  assert.doesNotMatch(css, /min-height: 36px/);
  for (const sel of ['.voice-mic', '.voice-close', '.voice-btn']) {
    const block = css.match(new RegExp(`\\${sel} \\{([^}]*)\\}`))?.[1] || '';
    assert.match(block, /var\(--tap, 44px\)/, `${sel} 热区 44px`);
  }
});

test('③ 私密 update 跳变停播（含准备期），重复传 true 不反复停', async () => {
  let releaseSpeak;
  const adapter = fakeAdapter({
    speak(text) {
      adapter.calls.speak.push(text);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: true }); });
    },
    stopSpeaking() { adapter.calls.stopSpeak += 1; releaseSpeak?.(); },
  });
  const { handle } = mount(adapter, { isPrivateMode: undefined, privateMode: false });
  await handle.open();
  const p = handle.speakReply('正在读的回复');
  await sleep(30);
  assert.equal(handle.getState(), 'speaking');
  handle.update({ privateMode: true });
  assert.equal(handle.getState(), 'ready', '私密开启立刻停播');
  assert.equal(adapter.calls.stopSpeak, 1);
  handle.update({ privateMode: true }); // 装配重复传
  assert.equal(adapter.calls.stopSpeak, 1, '重复 true 不反复停播');
  assert.equal(handle.getPrivateState(), 'on', 'update 压过挂载初值');
  await p;
  handle.destroy();
});

test('④ 路由变化朗读中停播明说；非朗读期只刷新小字', async () => {
  let releaseSpeak;
  const adapter = fakeAdapter({
    route: 'headset',
    speak(text) {
      adapter.calls.speak.push(text);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: true }); });
    },
    stopSpeaking() { adapter.calls.stopSpeak += 1; releaseSpeak?.(); },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  await sleep(20);
  assert.match(q(phone, '.voice-tts-route').textContent, /连着耳机.*以系统为准/);
  assert.equal(handle.canWatchAudioRoute(), true);
  const p = handle.speakReply('耳机里读着');
  await sleep(30);
  assert.equal(handle.getState(), 'speaking');
  adapter._routeCb('speaker'); // 耳机拔了
  assert.equal(handle.getState(), 'ready', '路由变化立即停播');
  assert.match(q(phone, '.voice-status').textContent, /出声设备变了，已停止朗读/);
  await p;
  handle.destroy();
});

test('⑤ 气泡串扰：A 读时点 B，A 按钮同步复位且停音频；销毁停播不误停', async () => {
  document.body.replaceChildren();
  const mk = (text) => {
    const el = document.createElement('div');
    document.body.append(el);
    const calls = { speak: [], stop: 0 };
    let release;
    const onSpeak = (t) => {
      calls.speak.push(t);
      return new Promise(res => { release = () => res({ ok: true }); });
    };
    onSpeak.stop = () => { calls.stop += 1; };
    const view = mountMessageBubble(el, { role: 'assistant', text, status: 'done', onSpeak });
    return { el, view, calls, btn: el.querySelector('.message-bubble__speak'),
      release: () => release?.() };
  };
  const a = mk('回复甲');
  const b = mk('回复乙');
  dom.fire(a.btn, 'click', {});
  await sleep(20);
  assert.match(a.btn.textContent, /停止/);
  dom.fire(b.btn, 'click', {});
  await sleep(20);
  assert.match(a.btn.textContent, /朗读/, 'A 按钮同步复位');
  assert.equal(a.btn.getAttribute('aria-pressed'), 'false');
  assert.equal(a.calls.stop, 1, 'A 音频先停');
  assert.match(b.btn.textContent, /停止/);
  a.release(); // A 旧回调迟到
  await sleep(20);
  assert.match(b.btn.textContent, /停止/, '旧回调不搅 B');
  a.view.destroy(); // 销毁非在读气泡
  assert.equal(b.calls.stop, 0, '不误停 B');
  b.view.destroy(); // 销毁正在读的气泡
  assert.equal(b.calls.stop, 1, '销毁在读气泡停播');
});

test('⑥ UI 切后台 idle 准备期收口：speakReply 准备回来不开口不复活', async () => {
  let releaseModel;
  const adapter = fakeAdapter({
    getModelState: () => new Promise(res => {
      releaseModel = () => res({ status: 'ready', sizeBytes: 1, downloadedBytes: 1 });
    }),
  });
  const { handle } = mount(adapter);
  const p = handle.speakReply('后台别读');
  await sleep(20);
  document.hidden = true;
  dom.fire(document, 'visibilitychange', {});
  document.hidden = false;
  releaseModel();
  const r = await p;
  assert.equal(r.ok, false);
  assert.deepEqual(adapter.calls.speak, [], '准备回来不开口');
  assert.equal(handle.getState(), 'idle', '不复活 sheet');
  handle.destroy();
});

// ---------- facade 竞态 ----------
function fakeBridge(overrides = {}) {
  const calls = { start: 0, stopListen: 0, speak: [], stopSpeak: 0, prepare: 0 };
  let handler = null;
  const bridge = {
    calls,
    emit: (ev) => handler?.(ev),
    addListener(name, fn) { handler = fn; return { remove() {} }; },
    async prepare() { calls.prepare += 1; return { asrReady: true, ttsReady: true }; },
    async startListening() { calls.start += 1; },
    async stopListening() { calls.stopListen += 1; },
    async speak(o) { calls.speak.push(o.text); return { interrupted: false }; },
    async stopSpeaking() { calls.stopSpeak += 1; },
    async modelStatus() {
      return Object.fromEntries(VOICE_MODELS.map(m => [m.id,
        { state: 'ready', downloadedBytes: 1, totalBytes: 1 }]));
    },
    async downloadModel() { return { bytes: 1 }; },
    async cancelDownload() {},
    async verifyModel() { return { ok: true }; },
    ...overrides,
  };
  return bridge;
}
function fakeDoc() {
  const listeners = new Set();
  return {
    hidden: false,
    addEventListener: (ev, fn) => listeners.add(fn),
    removeEventListener: (ev, fn) => listeners.delete(fn),
    fire() { for (const fn of [...listeners]) fn(); },
  };
}

test('⑥ facade 双开麦：旧启动迟到落地不停新麦', async () => {
  let releaseFirst;
  let starts = 0;
  const bridge = fakeBridge({
    startListening() {
      starts += 1;
      if (starts === 1) return new Promise(res => { releaseFirst = res; });
      return Promise.resolve();
    },
  });
  const facade = createVoiceFacade({ bridge, doc: fakeDoc() });
  const p1 = facade.startListening({});
  await sleep(20);
  facade.cancelListening();
  const stopsAfterCancel = bridge.calls.stopListen;
  await facade.startListening({}); // 新麦接管
  assert.equal(facade.session.state, 'listening');
  releaseFirst(); // 旧启动迟到落地
  await p1;
  await sleep(20);
  assert.equal(bridge.calls.stopListen, stopsAfterCancel, '旧清理不停新麦');
  assert.equal(facade.session.state, 'listening', '新会话不被旧清理打回 idle');
  facade.destroy();
});

test('⑥ facade 切后台 idle 准备期收口：不开麦不开口', async () => {
  // 朗读准备期切后台
  let releasePrepare;
  const bridge1 = fakeBridge({
    prepare: () => new Promise(res => {
      releasePrepare = () => res({ asrReady: true, ttsReady: true });
    }),
  });
  const doc1 = fakeDoc();
  const f1 = createVoiceFacade({ bridge: bridge1, doc: doc1 });
  const p = f1.speak('准备期切后台');
  await sleep(20);
  doc1.hidden = true;
  doc1.fire();
  releasePrepare();
  const r = await p;
  assert.equal(r.interrupted, true);
  assert.deepEqual(bridge1.calls.speak, [], '后台不开口');
  f1.destroy();
  // 开听准备期切后台
  let releasePrepare2;
  const bridge2 = fakeBridge({
    prepare: () => new Promise(res => {
      releasePrepare2 = () => res({ asrReady: true, ttsReady: true });
    }),
  });
  const doc2 = fakeDoc();
  const f2 = createVoiceFacade({ bridge: bridge2, doc: doc2 });
  const p2 = f2.startListening({});
  await sleep(20);
  doc2.hidden = true;
  doc2.fire();
  releasePrepare2();
  await p2;
  assert.equal(bridge2.calls.start, 0, '后台不开麦');
  f2.destroy();
  // 后台直调入口就拒
  const bridge3 = fakeBridge();
  const doc3 = fakeDoc();
  doc3.hidden = true;
  const f3 = createVoiceFacade({ bridge: bridge3, doc: doc3 });
  await assert.rejects(f3.startListening({}), /后台，不开麦/);
  const r3 = await f3.speak('后台主动出声');
  assert.equal(r3.interrupted, true);
  assert.equal(r3.reason, 'background');
  assert.deepEqual(bridge3.calls.speak, []);
  f3.destroy();
});

test('⑥ facade speak 空文本不掐正在读的旧读', async () => {
  let releaseSpeak;
  const bridge = fakeBridge({
    speak(o) {
      bridge.calls.speak.push(o.text);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: false }); });
    },
  });
  const facade = createVoiceFacade({ bridge, doc: fakeDoc() });
  const p = facade.speak('正在读的这一句');
  await sleep(30);
  assert.equal(facade.isSpeaking(), true);
  await assert.rejects(facade.speak(''), /没有能朗读/);
  await assert.rejects(facade.speak('```code```'), /没有能朗读/);
  assert.equal(bridge.calls.stopSpeak, 0, '空调用不停播');
  releaseSpeak();
  const r = await p;
  assert.equal(r.interrupted, false, '旧读完整播完');
  facade.destroy();
});

test('④ facade 路由变化停播 + 通知订阅方；audioRouteInfo 诚实口径', async () => {
  let releaseSpeak;
  const bridge = fakeBridge({
    speak(o) {
      bridge.calls.speak.push(o.text);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: true }); });
    },
    async audioRoute() {
      return { route: 'headset', connected: 'headset', headset: true, actualRouteKnown: false };
    },
  });
  const facade = createVoiceFacade({ bridge, doc: fakeDoc() });
  assert.equal(await facade.audioRoute(), 'headset');
  assert.deepEqual(await facade.audioRouteInfo(),
    { connected: 'headset', actualRouteKnown: false });
  const seen = [];
  const unsub = facade.onAudioRouteChange((route) => seen.push(route));
  const p = facade.speak('耳机里读着');
  await sleep(30);
  const stopsBefore = bridge.calls.stopSpeak;
  bridge.emit({ kind: 'audio-route', route: 'speaker', connected: 'speaker', headset: false });
  assert.ok(bridge.calls.stopSpeak > stopsBefore, '朗读中路由变化先停播');
  assert.deepEqual(seen, ['speaker']);
  releaseSpeak();
  const r = await p;
  assert.equal(r.interrupted, true);
  unsub();
  facade.destroy();
});
