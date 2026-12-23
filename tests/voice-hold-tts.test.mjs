// 按住说话容错 + TTS 出声定向测试（2026-12-23 真机反馈
// 「发送语音按钮不灵敏、按着太容易松；TTS 出声未验」）。
// 手势：按下即听/防抖/第二指忽略/松开宽限按回/pointercancel
// 不直取消/上滑预警武装迟滞/横滑容忍/误触短按不误发/时长
// 音量反馈。TTS：自动/手动开关持久化/当前形象音色明示/
// 停止朗读可重听/失败人话不假装/清洗 markdown/空文本明说/
// 并发朗读新顶旧。真机出声仍欠（本机无真机），此为 DOM+单元证据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const {
  mountVoiceUi, classifyHoldSlide, isAccidentalShortPress,
  formatRecordDuration, loadTtsMode, saveTtsMode, humanVoiceError,
  HOLD_TOLERANCE,
} = await import('../src/app/voice-ui.js');
const { createVoiceFacade, cleanSpeakText } = await import('../src/app/voice-facade.js');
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
    emitLevel: (v) => cbs.onLevel?.(v),
    async getModelState() {
      return { status: 'ready', sizeBytes: 253 * 1024 * 1024, downloadedBytes: 253 * 1024 * 1024 };
    },
    async downloadModel() { return { status: 'ready' }; },
    cancelDownload() {},
    async startListening(opts) { calls.start += 1; cbs = opts; },
    async stopListening() { calls.stop += 1; return { text: adapter.finalText || '' }; },
    cancelListening() { calls.cancel += 1; },
    async speak(text) { calls.speak.push(text); return { interrupted: false }; },
    stopSpeaking() { calls.stopSpeak += 1; },
    voiceInfo() { return { name: '澜姐', voice: 'zf_xiaoyi', sid: 48, fallback: false }; },
    finalText: '',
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
    map,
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
    assistantName: '澜姐',
    adapter,
    storage: fakeStorage(),
    onTranscript: async (text) => { sent.push(text); return '好呀，我记下了。'; },
    ...props,
  });
  return { phone, handle, sent };
}
const q = (phone, sel) => phone.querySelector(sel);
const down = (btn, init = {}) => dom.fire(btn, 'pointerdown',
  { button: 0, pointerId: 1, clientX: 100, clientY: 600, ...init });
const move = (btn, init = {}) => dom.fire(btn, 'pointermove',
  { pointerId: 1, clientX: 100, clientY: 600, ...init });
const up = (btn, init = {}) => dom.fire(btn, 'pointerup',
  { button: 0, pointerId: 1, clientX: 100, clientY: 600, ...init });

test('纯函数：滑移分区/迟滞/横滑容忍、短按判定、时长格式、TTS 模式持久化', () => {
  assert.equal(classifyHoldSlide(0, -20).zone, 'hold');
  assert.equal(classifyHoldSlide(0, -40).zone, 'warn');
  assert.equal(classifyHoldSlide(0, -80).zone, 'cancel');
  // 迟滞：已武装时回落到上滑 60 仍武装，48 以下才解除
  assert.equal(classifyHoldSlide(0, -60, true).cancelArmed, true);
  assert.equal(classifyHoldSlide(0, -40, true).cancelArmed, false);
  // 横滑/下滑滑远只标记容忍，不取消
  const drift = classifyHoldSlide(120, 30);
  assert.equal(drift.cancelArmed, false);
  assert.equal(drift.drifted, true);
  assert.equal(isAccidentalShortPress(200, ''), true);
  assert.equal(isAccidentalShortPress(200, '好'), false, '短句有字照发');
  assert.equal(isAccidentalShortPress(900, ''), false);
  assert.equal(formatRecordDuration(3000), '0:03');
  assert.equal(formatRecordDuration(65000), '1:05');
  const st = fakeStorage();
  assert.equal(loadTtsMode(st), 'auto');
  saveTtsMode('manual', st);
  assert.equal(loadTtsMode(st), 'manual');
  assert.equal(saveTtsMode('bogus', st), 'unknown', '垃圾值 fail-closed 不当 auto');
  assert.equal(loadTtsMode(st), 'manual', '垃圾 save 不覆盖原偏好');
  assert.match(humanVoiceError({ code: 'voice/tts-failed', message: 'boom' }),
    /没能读出声/);
});

test('sheet 大钮按下即开听且聆听中不隐藏（旧病根：hidden 触发 pointercancel）', async () => {
  const adapter = fakeAdapter();
  const { phone, handle } = mount(adapter);
  await handle.open();
  assert.equal(handle.getState(), 'ready');
  assert.match(q(phone, '.voice-tts-voice').textContent, /澜姐的音色/);
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(20); // 不等 240ms 长按阈值
  assert.equal(handle.getState(), 'listening');
  assert.equal(adapter.calls.start, 1);
  assert.equal(hold.hidden, false, '正按着的按钮绝不隐藏');
  assert.match(hold.textContent, /正在听/);
  // 上滑预警 -> 武装 -> 迟滞 -> 解除，文案逐步明确
  move(hold, { clientY: 560 }); // 上滑 40
  assert.equal(q(phone, '.voice-status').textContent, '再上滑就取消');
  move(hold, { clientY: 520 }); // 上滑 80
  assert.equal(q(phone, '.voice-status').textContent, '松开取消');
  assert.match(hold.textContent, /松开取消/);
  move(hold, { clientY: 540 }); // 上滑 60，迟滞仍武装
  assert.equal(q(phone, '.voice-status').textContent, '松开取消');
  move(hold, { clientY: 590 }); // 上滑 10，解除
  assert.equal(q(phone, '.voice-status').textContent, '正在听你说…');
  // 横滑容忍：滑远了还在录，只提示
  move(hold, { clientX: 240, clientY: 640 });
  assert.match(q(phone, '.voice-hint').textContent, /滑远了也没关系，还在录/);
  assert.equal(handle.getState(), 'listening');
  up(hold, { clientX: 240, clientY: 640 });
  await sleep(GRACE + 80);
  handle.destroy();
});

test('松开宽限：按回无缝继续不重启识别，超时才发送', async () => {
  const adapter = fakeAdapter({ finalText: '帮我记一下明天开会' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(30);
  adapter.emitPartial('帮我记一下');
  up(hold); // 手指松了
  assert.equal(handle.getState(), 'listening', '宽限内不截断');
  assert.match(q(phone, '.voice-hint').textContent, /马上按回继续说/);
  await sleep(120);
  down(hold); // 宽限内按回
  assert.equal(handle.getState(), 'listening');
  assert.equal(adapter.calls.start, 1, '不重启识别');
  assert.equal(adapter.calls.stop, 0, '还没停录');
  adapter.emitPartial('帮我记一下明天开会');
  up(hold);
  await sleep(GRACE + 120);
  assert.deepEqual(sent, ['帮我记一下明天开会']);
  assert.deepEqual(adapter.calls.speak, ['好呀，我记下了。'], 'auto 模式自动朗读');
  assert.equal(handle.getState(), 'ready', '播完停 ready 可重听/继续说');
  assert.equal(q(phone, '.voice-speak-btn').hidden, false);
  handle.destroy();
});

test('误触短按不误发：丢弃回 ready 人话提示，不进报错页', async () => {
  const adapter = fakeAdapter({ finalText: '' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(30);
  up(hold); // 按下不足 550ms 且无识别字
  await sleep(GRACE + 80);
  assert.equal(handle.getState(), 'ready');
  assert.match(q(phone, '.voice-status').textContent, /太短啦，按住说完再松开/);
  assert.deepEqual(sent, [], '没发送');
  handle.destroy();
});

test('pointercancel 不自动发：走宽限，超时留草稿待确认', async () => {
  const adapter = fakeAdapter({ finalText: '你好呀' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  adapter.emitPartial('你好呀');
  dom.fire(hold, 'pointercancel', { pointerId: 1, clientX: 100, clientY: 600 });
  assert.equal(handle.getState(), 'listening', '系统抢指针不整句取消');
  assert.match(q(phone, '.voice-hint').textContent, /不会自动发/);
  await sleep(GRACE + 120);
  assert.deepEqual(sent, [], '被抢指针绝不自动发送半句');
  assert.equal(handle.getState(), 'ready');
  assert.equal(handle.getDraft(), '你好呀', '已识别文字留草稿');
  assert.match(q(phone, '.voice-status').textContent, /还没发/);
  assert.equal(q(phone, '.voice-draft-send').hidden, false);
  dom.fire(q(phone, '.voice-draft-send'), 'click', {});
  await sleep(80);
  assert.deepEqual(sent, ['你好呀'], '用户亲手确认才发');
  handle.destroy();
});

test('上滑取消：武装后松开宽限超时取消不发送', async () => {
  const adapter = fakeAdapter({ finalText: '不该发' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  move(hold, { clientY: 500 }); // 上滑 100 武装
  up(hold, { clientY: 500 });
  assert.match(q(phone, '.voice-hint').textContent, /不按就取消这句/);
  await sleep(GRACE + 80);
  assert.equal(handle.getState(), 'ready');
  assert.match(q(phone, '.voice-status').textContent, /已取消，这句没发/);
  assert.deepEqual(sent, []);
  assert.equal(adapter.calls.cancel, 1);
  handle.destroy();
});

test('防抖与第二指：重复 down/第二指 up 不搅乱录音', async () => {
  const adapter = fakeAdapter({ finalText: '好' });
  const { phone, handle, sent } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(30);
  down(hold, { pointerId: 2 }); // 第二根手指
  assert.equal(adapter.calls.start, 1);
  up(hold, { pointerId: 2 }); // 第二指松开不算松手
  assert.equal(handle.getState(), 'listening');
  adapter.emitPartial('好');
  up(hold);
  await sleep(GRACE + 120);
  assert.deepEqual(sent, ['好'], '短句有字照发');
  handle.destroy();
});

test('composer 麦钮：点按开 sheet，长按 160ms 开听，按下即时反馈', async () => {
  const adapter = fakeAdapter({ finalText: '在吗' });
  const { phone, handle, sent } = mount(adapter);
  const mic = q(phone, '.composer__form .voice-mic');
  assert.ok(mic);
  down(mic);
  assert.equal(mic.classList.contains('is-pressing'), true, '按下立刻有反馈');
  up(mic);
  await sleep(30);
  assert.equal(handle.getState(), 'ready', '点按打开 sheet');
  assert.equal(adapter.calls.start, 0);
  handle.close();
  await sleep(120); // 过防抖窗
  down(mic);
  await sleep(HOLD_TOLERANCE.micHoldMs + 60);
  assert.equal(handle.getState(), 'listening', '长按开听');
  adapter.emitPartial('在吗');
  up(mic);
  await sleep(GRACE + 120);
  assert.deepEqual(sent, ['在吗']);
  handle.destroy();
});

test('录音时长与音量反馈：时长走字、没声音明说', async () => {
  const adapter = fakeAdapter();
  const { phone, handle } = mount(adapter);
  await handle.open();
  handle.debugSet('listening', {
    listenStartedAt: Date.now() - 3000, peakLevel: 0.01,
  });
  assert.match(q(phone, '.voice-record-meta').textContent, /0:03 · 没听到声音/);
  handle.debugSet('listening', {
    listenStartedAt: Date.now() - 65000, peakLevel: 0.8,
  });
  assert.match(q(phone, '.voice-record-meta').textContent, /1:05 · 音量正常/);
  handle.destroy();
});

test('TTS 手动模式：回复先出文字不自动出声，点朗读这条才读，开关持久化', async () => {
  const adapter = fakeAdapter({ finalText: '你好' });
  const storage = fakeStorage();
  const { phone, handle } = mount(adapter, { ttsMode: 'manual', storage });
  await handle.open();
  assert.match(q(phone, '.voice-tts-toggle').textContent, /自动朗读：关/);
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  adapter.emitPartial('你好');
  up(hold);
  await sleep(GRACE + 120);
  assert.equal(handle.getState(), 'ready');
  assert.deepEqual(adapter.calls.speak, [], '手动模式不自动出声');
  assert.match(q(phone, '.voice-hint').textContent, /朗读这条/);
  dom.fire(q(phone, '.voice-speak-btn'), 'click', {});
  await sleep(60);
  assert.deepEqual(adapter.calls.speak, ['好呀，我记下了。']);
  assert.equal(handle.getState(), 'ready');
  // 切回自动并持久化
  dom.fire(q(phone, '.voice-tts-toggle'), 'click', {});
  assert.equal(handle.getTtsMode(), 'auto');
  assert.equal(loadTtsMode(storage), 'auto');
  handle.destroy();
});

test('TTS 停止朗读：停播回 ready 可重听，不关 sheet 不假装播完', async () => {
  let releaseSpeak;
  const adapter = fakeAdapter({
    finalText: '讲个故事',
    speak(text) {
      adapter.calls.speak.push(text);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: true }); });
    },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  adapter.emitPartial('讲个故事');
  up(hold);
  await sleep(GRACE + 120);
  assert.equal(handle.getState(), 'speaking');
  const stopBtn = q(phone, '.voice-btn--interrupt');
  assert.equal(stopBtn.textContent, '停止朗读');
  assert.match(q(phone, '.voice-hint').textContent, /澜姐的音色/);
  dom.fire(stopBtn, 'click', {});
  assert.equal(handle.getState(), 'ready');
  assert.match(q(phone, '.voice-status').textContent, /已停止朗读/);
  assert.equal(adapter.calls.stopSpeak, 1);
  assert.equal(q(phone, '.voice-speak-btn').hidden, false, '可重听');
  releaseSpeak();
  await sleep(30);
  assert.equal(handle.getState(), 'ready', '旧朗读收尾不搅状态');
  handle.destroy();
});

test('TTS 失败人话报错不假装：error 态 + 再读一次重试成功', async () => {
  let fail = true;
  const adapter = fakeAdapter({
    finalText: '你好',
    async speak(text) {
      adapter.calls.speak.push(text);
      if (fail) {
        const e = new Error('合成没产出声音');
        e.code = 'voice/tts-failed';
        throw e;
      }
      return { interrupted: false };
    },
  });
  const { phone, handle } = mount(adapter);
  await handle.open();
  const hold = q(phone, '.voice-hold');
  down(hold);
  await sleep(600);
  adapter.emitPartial('你好');
  up(hold);
  await sleep(GRACE + 120);
  assert.equal(handle.getState(), 'error');
  assert.match(q(phone, '.voice-transcript').textContent, /没出声|没能读出声/);
  const retry = phone.querySelectorAll('.voice-btn')
    .find(b => b.textContent === '再读一次');
  assert.ok(retry && !retry.hidden);
  fail = false;
  dom.fire(retry, 'click', {});
  await sleep(60);
  assert.equal(handle.getState(), 'ready');
  assert.equal(adapter.calls.speak.length, 2);
  handle.destroy();
});

test('facade：清洗 markdown、空文本明说、voiceInfo、并发新读顶旧读', async () => {
  assert.equal(
    cleanSpeakText('# 标题\n**你好** [链接](https://x.com) `code`\n```js\nlet a=1\n```\n- 列表 😀'),
    '标题 你好 链接 code 列表');
  const listeners = new Set();
  const speakCalls = [];
  let releaseFirst;
  const bridge = {
    addListener(name, fn) { listeners.add(fn); return { remove: () => listeners.delete(fn) }; },
    async prepare() { return { asrReady: true, ttsReady: true, missing: [] }; },
    async startListening() {}, async stopListening() {},
    speak(o) {
      speakCalls.push(o.text);
      if (speakCalls.length === 1) {
        return new Promise(res => { releaseFirst = () => res({ interrupted: true }); });
      }
      return Promise.resolve({ interrupted: false });
    },
    async stopSpeaking() {},
    async modelStatus() {
      return Object.fromEntries(VOICE_MODELS.map(m => [m.id,
        { state: 'ready', downloadedBytes: 1, totalBytes: 1 }]));
    },
    async downloadModel() { return { bytes: 1 }; },
    async cancelDownload() {}, async verifyModel() { return { ok: true }; },
  };
  const facade = createVoiceFacade({ bridge, getPresetId: () => 'lanjie' });
  assert.equal(facade.voiceInfo().voice, 'zf_xiaoyi');
  await assert.rejects(facade.speak('```js\nlet a=1\n```'),
    (e) => e.code === 'voice/tts-failed' && /没有能朗读/.test(e.message));
  assert.deepEqual(speakCalls, [], '空文本不送原生假装读');
  const first = facade.speak('第一句。第二句。');
  await sleep(20);
  const second = facade.speak('新的一句。');
  releaseFirst();
  const r1 = await first;
  const r2 = await second;
  assert.equal(r1.interrupted, true);
  assert.equal(r2.interrupted, false);
  assert.deepEqual(speakCalls, ['第一句。', '新的一句。'],
    '旧读第二句不再送原生');
});
