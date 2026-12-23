// 语音集成门面钉子：createVoiceFacade 把状态机+下载管理器
// 适配成 voice-ui 的 __saVoice 形状；假桥驱动全链（下载聚合/
// 蜂窝确认/听-停-final/朗读音色/打断），不碰真机。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVoiceFacade, aggregateModelState, detectNetworkType, splitSpeakSentences,
} from '../src/app/voice-facade.js';
import { VOICE_MODELS } from '../src/modules/voice.js';
import { adaptVoiceCore, resolveVoiceAdapter } from '../src/app/voice-ui.js';

function fakeBridge(overrides = {}) {
  const listeners = new Set();
  const calls = [];
  const ready = Object.fromEntries(VOICE_MODELS.map(m => [m.id, {
    state: 'ready', downloadedBytes: m.approxBytes, totalBytes: m.approxBytes,
  }]));
  const bridge = {
    calls,
    emit(ev) { for (const fn of [...listeners]) fn(ev); },
    // 真机形状：Capacitor 注入的 addListener 同步回 {remove}，
    // 不是 Promise（async 假桥曾掩盖装配期 .then 抛错）。
    addListener(name, fn) {
      assert.equal(name, 'voiceEvent');
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    async prepare(o) {
      calls.push(['prepare', o]);
      return { asrReady: true, ttsReady: true, vadReady: true, missing: [] };
    },
    async startListening(o) { calls.push(['startListening', o]); },
    async stopListening() {
      calls.push(['stopListening']);
      bridge.emit({ kind: 'final', text: '帮我记一下明天开会' });
    },
    async speak(o) { calls.push(['speak', o]); return { interrupted: false }; },
    async stopSpeaking() { calls.push(['stopSpeaking']); },
    async modelStatus() { return ready; },
    async downloadModel(o) {
      calls.push(['downloadModel', o]);
      bridge.emit({ kind: 'download-progress', id: o.id, downloadedBytes: 50, totalBytes: 100 });
      return { bytes: 100 };
    },
    async cancelDownload(o) { calls.push(['cancelDownload', o]); },
    async verifyModel(o) { calls.push(['verifyModel', o]); return { ok: true }; },
    ...overrides,
  };
  return bridge;
}

test('无桥不挂门面（UI 走 mock 明说演示），有桥门面可被 UI 适配层认领', () => {
  assert.equal(createVoiceFacade({ bridge: null }), null);
  const facade = createVoiceFacade({ bridge: fakeBridge() });
  const adapter = adaptVoiceCore(facade);
  assert.equal(adapter.kind, 'core');
  const resolved = resolveVoiceAdapter({ __saVoice: facade, localStorage: null });
  assert.equal(resolved.kind, 'core');
  const mock = resolveVoiceAdapter({ localStorage: null });
  assert.equal(mock.kind, 'mock');
});

test('aggregateModelState：全 ready / 下载中 / 失败 / 缺失四态与体积聚合', () => {
  const snap = Object.fromEntries(VOICE_MODELS.map(m => [m.id, {
    state: 'ready', downloadedBytes: m.approxBytes, totalBytes: m.approxBytes,
  }]));
  assert.equal(aggregateModelState(snap).status, 'ready');
  assert.equal(aggregateModelState(snap).progress, 1);
  snap[VOICE_MODELS[2].id] = { state: 'downloading', downloadedBytes: 10, totalBytes: 100 };
  const dl = aggregateModelState(snap);
  assert.equal(dl.status, 'downloading');
  assert.ok(dl.progress > 0 && dl.progress < 1);
  snap[VOICE_MODELS[2].id] = { state: 'failed', downloadedBytes: 0, totalBytes: 100 };
  assert.equal(aggregateModelState(snap).status, 'error');
  assert.equal(aggregateModelState({}).status, 'missing');
});

test('getModelState 与原生对账：全 ready 报 ready 与真实体积', async () => {
  const facade = createVoiceFacade({ bridge: fakeBridge() });
  const s = await facade.getModelState();
  assert.equal(s.status, 'ready');
  assert.equal(s.downloadedBytes, s.sizeBytes);
});

test('downloadModel 顺序下三模型、进度聚合回调、完成后 ready', async () => {
  const bridge = fakeBridge({
    async modelStatus() { return {}; },
  });
  const facade = createVoiceFacade({ bridge, networkType: () => 'wifi' });
  const progresses = [];
  const done = await facade.downloadModel({ onProgress: p => progresses.push(p) });
  assert.equal(done.status, 'ready');
  const ids = bridge.calls.filter(c => c[0] === 'downloadModel').map(c => c[1].id);
  assert.deepEqual(ids, VOICE_MODELS.map(m => m.id));
  assert.ok(progresses.some(p => p.status === 'downloading'));
});

test('蜂窝大下载先确认：拒绝明说不下，确认后带 allowMetered 真下', async () => {
  const mk = confirmMetered => createVoiceFacade({
    bridge: fakeBridge({ async modelStatus() { return {}; } }),
    networkType: () => 'cellular',
    confirmMetered,
  });
  let asked = '';
  await assert.rejects(
    mk(async msg => { asked = msg; return false; }).downloadModel({}),
    /移动网络/);
  assert.match(asked, /移动网络/);
  const done = await mk(async () => true).downloadModel({});
  assert.equal(done.status, 'ready');
});

test('detectNetworkType：cellular/wifi/未知三档不冒充', () => {
  assert.equal(detectNetworkType({ connection: { type: 'cellular' } }), 'cellular');
  assert.equal(detectNetworkType({ connection: { type: 'wifi' } }), 'wifi');
  assert.equal(detectNetworkType({}), 'unknown');
  assert.equal(detectNetworkType(null), 'unknown');
});

test('听全链：prepare 后开麦，partial/电平转发，松开等 final 回文本', async () => {
  const bridge = fakeBridge();
  const facade = createVoiceFacade({ bridge });
  const partials = [];
  const levels = [];
  await facade.startListening({
    onPartial: t => partials.push(t),
    onLevel: v => levels.push(v),
  });
  assert.equal(facade.session.state, 'listening');
  bridge.emit({ kind: 'vad', speech: true, rms: 0.2 });
  bridge.emit({ kind: 'partial', text: '帮我记一下' });
  assert.ok(partials.includes('帮我记一下'));
  assert.ok(levels.length >= 1 && levels[0] > 0);
  const r = await facade.stopListening();
  assert.equal(r.text, '帮我记一下明天开会');
  assert.equal(facade.session.state, 'thinking'); // 等回复朗读衔接
});

test('VAD 提前判停 final 已在手：stopListening 直接回，不重复等', async () => {
  const bridge = fakeBridge({ async stopListening() {} });
  const facade = createVoiceFacade({ bridge });
  await facade.startListening({});
  bridge.emit({ kind: 'partial', text: '你好' });
  bridge.emit({ kind: 'final', text: '你好呀' });
  assert.equal((await facade.stopListening()).text, '你好呀');
});

test('识别模型未就绪开麦明说，不假装在听', async () => {
  const bridge = fakeBridge({
    async prepare() { return { asrReady: false, ttsReady: true, missing: [] }; },
  });
  const facade = createVoiceFacade({ bridge });
  await assert.rejects(facade.startListening({}), /识别模型还没下载好/);
  assert.equal(facade.session.state, 'idle');
});

test('朗读按形象选音色（澜姐 zf_099 sid57 慢半拍不变调），播完 onEnd + 回 idle', async () => {
  const bridge = fakeBridge();
  const facade = createVoiceFacade({ bridge, getPresetId: () => 'lanjie' });
  let ended = false;
  const r = await facade.speak('好呀，我记下了。', { onEnd: () => { ended = true; } });
  assert.equal(r.interrupted, false);
  assert.equal(r.voice.voice, 'zf_099');
  assert.equal(ended, true);
  assert.equal(facade.session.state, 'idle');
  const speakCall = bridge.calls.find(c => c[0] === 'speak')[1];
  assert.deepEqual(
    { sid: speakCall.sid, speed: speakCall.speed, pitch: speakCall.pitch },
    { sid: 57, speed: 0.95, pitch: 1.0 });
});

test('朗读切句逐句送原生（首音不等整段合成），打断停队列', async () => {
  assert.deepEqual(splitSpeakSentences('在呢。刚下班吗？陪你说会儿话！'),
    ['在呢。', '刚下班吗？', '陪你说会儿话！']);
  assert.deepEqual(splitSpeakSentences(''), []);
  assert.ok(splitSpeakSentences('啊'.repeat(130)).every(x => x.length <= 60));
  const bridge = fakeBridge();
  const facade = createVoiceFacade({ bridge, getPresetId: () => 'xiaotao' });
  const r = await facade.speak('第一句。第二句？第三句！', {});
  assert.equal(r.interrupted, false);
  assert.deepEqual(bridge.calls.filter(c => c[0] === 'speak').map(c => c[1].text),
    ['第一句。', '第二句？', '第三句！']);
  // 首句被打断后后面的句子不再送原生
  const bridge2 = fakeBridge({
    async speak(o) { bridge2.calls.push(['speak', o]); return { interrupted: true }; },
  });
  const facade2 = createVoiceFacade({ bridge: bridge2, getPresetId: () => 'xiaotao' });
  const r2 = await facade2.speak('第一句。第二句。', {});
  assert.equal(r2.interrupted, true);
  assert.equal(bridge2.calls.filter(c => c[0] === 'speak').length, 1);
});

test('打断：speaking 中 stopSpeaking 停播回 idle，被打断不调 onEnd', async () => {
  let releaseSpeak;
  const bridge = fakeBridge({
    speak(o) {
      bridge.calls.push(['speak', o]);
      return new Promise(res => { releaseSpeak = () => res({ interrupted: true }); });
    },
  });
  const facade = createVoiceFacade({ bridge, getPresetId: () => 'xiaotao' });
  let ended = false;
  const speaking = facade.speak('一段长回复', { onEnd: () => { ended = true; } });
  await new Promise(res => setTimeout(res, 0));
  assert.equal(facade.session.state, 'speaking');
  facade.stopSpeaking();
  assert.equal(facade.session.state, 'idle');
  assert.ok(bridge.calls.some(c => c[0] === 'stopSpeaking'));
  releaseSpeak();
  const r = await speaking;
  assert.equal(r.interrupted, true);
  assert.equal(ended, false);
});

test('合成模型未就绪朗读明说只能看文字', async () => {
  const bridge = fakeBridge({
    async prepare() { return { asrReady: true, ttsReady: false, missing: [] }; },
  });
  const facade = createVoiceFacade({ bridge });
  await assert.rejects(facade.speak('你好', {}), /只能看文字回复/);
});

test('真机形状回归：addListener 同步回 {remove} 非 Promise，门面装配不抛错', async () => {
  // fakeBridge 已是真机形状（同步返回）；旧代码 wireVoiceEvents
  // 直接 .then 链式调用在此同步抛 TypeError，整页语音装配失败。
  const bridge = fakeBridge();
  assert.equal(typeof bridge.addListener('voiceEvent', () => {}).then, 'undefined');
  const facade = createVoiceFacade({ bridge });
  assert.equal(facade.kind, 'core');
  assert.equal((await facade.getModelState()).status, 'ready');
});

test('addListener 同步抛错只降级事件流，门面照常装配、模型状态可读', async () => {
  const bridge = fakeBridge({
    addListener() { throw new Error('bridge exploded'); },
  });
  const facade = createVoiceFacade({ bridge });
  assert.equal((await facade.getModelState()).status, 'ready');
});

test('modelStatus 对账失败不拖垮打开界面：按未下载回报体积给下载引导', async () => {
  const bridge = fakeBridge({
    async modelStatus() { throw { code: 'voice/asr-failed', message: 'native boom' }; },
  });
  const facade = createVoiceFacade({ bridge });
  const s = await facade.getModelState();
  assert.equal(s.status, 'missing');
  assert.ok(s.sizeBytes > 100 * 1024 * 1024, '引导页能报模型约数体积');
});
