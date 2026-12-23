// voice 核心层钉子（voice-spike 子任务 A）：状态机/VAD 判停
// 450ms/打断/形象联动、模型清单与下载编排（续传/校验/计量
// 网络提示/人话降级）、七形象音色表、原生桥契约、RMS 律动。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_ERR, VOICE_STATES, VAD_SILENCE_MS,
  deriveAvatarState, deriveAvatarView, createVoiceSession,
  rmsOf, levelFromRms, createLevelSmoother,
  KOKORO_ZH_FEMALE_VOICES, PERSONA_VOICES, voiceForPersona,
  VOICE_MODELS, voiceModelById, formatBytes, totalApproxBytes,
  shouldWarnMetered, voiceReadiness, createModelManager,
  VOICE_BRIDGE_METHODS, validateVoicePlugin, voiceBridgeOrNull,
  voiceTransportLabel, wireVoiceEvents,
} from '../src/modules/voice.js';
import { ASSISTANT_PRESETS } from '../src/modules/avatar.js';

// ---- 假时钟 + 假定时器 ----
function fakeClock(start = 1000) {
  let t = start;
  const timers = [];
  return {
    now: () => t,
    schedule(fn, ms) {
      const entry = { fn, at: t + ms, cancelled: false };
      timers.push(entry);
      return () => { entry.cancelled = true; };
    },
    advance(ms) {
      t += ms;
      for (const e of timers.filter(x => !x.cancelled && x.at <= t)) {
        e.cancelled = true;
        e.fn();
      }
    },
    get t() { return t; },
  };
}

function fakeBridge(overrides = {}) {
  const listeners = new Set();
  const calls = [];
  const bridge = {
    calls,
    listeners,
    emit(ev) { for (const fn of [...listeners]) fn(ev); },
    // 真机形状：Capacitor 注入的 addListener 同步回 {remove}，
    // 不是 Promise（async 假桥曾掩盖装配期 .then 抛错）。
    addListener(name, fn) {
      assert.equal(name, 'voiceEvent');
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    async prepare(o) { calls.push(['prepare', o]); },
    async startListening(o) { calls.push(['startListening', o]); },
    async stopListening() { calls.push(['stopListening']); },
    async speak(o) { calls.push(['speak', o]); },
    async stopSpeaking() { calls.push(['stopSpeaking']); },
    async modelStatus() { return {}; },
    async downloadModel(o) { calls.push(['downloadModel', o]); return { bytes: 100 }; },
    async cancelDownload(o) { calls.push(['cancelDownload', o]); },
    async verifyModel(o) { calls.push(['verifyModel', o]); return { ok: true }; },
    ...overrides,
  };
  return bridge;
}

function sessionWith(clock, events, opts = {}) {
  return createVoiceSession({
    bridge: fakeBridge(),
    now: clock.now,
    schedule: clock.schedule,
    onEvent: (e) => events.push(e),
    ...opts,
  });
}

// ----------------------------------------------------------------
// 形象联动
// ----------------------------------------------------------------

test('deriveAvatarState 映射全集 + happy 叠加 + 非法值明说', () => {
  assert.equal(deriveAvatarState('idle'), 'idle');
  assert.equal(deriveAvatarState('listening'), 'idle');
  assert.equal(deriveAvatarState('thinking'), 'thinking');
  assert.equal(deriveAvatarState('speaking'), 'speaking');
  assert.equal(deriveAvatarState('idle', { happy: true }), 'happy');
  assert.equal(deriveAvatarState('speaking', { happy: true }), 'speaking', '说话优先于开心');
  assert.throws(() => deriveAvatarState('dancing'), RangeError);
  assert.deepEqual([...VOICE_STATES], ['idle', 'listening', 'thinking', 'speaking']);
});

test('deriveAvatarView：level 只在 speaking 透出，inputLevel 只在 listening', () => {
  const speaking = deriveAvatarView({ state: 'speaking', level: 0.7, inputLevel: 0.9 });
  assert.deepEqual(speaking, { state: 'speaking', listening: false, level: 0.7, inputLevel: 0 });
  const listening = deriveAvatarView({ state: 'listening', level: 0.7, inputLevel: 0.4 });
  assert.deepEqual(listening, { state: 'idle', listening: true, level: 0, inputLevel: 0.4 });
});

// ----------------------------------------------------------------
// 状态机
// ----------------------------------------------------------------

test('无桥（Web）startListening 明说不可用，不假装在听', () => {
  const s = createVoiceSession({ bridge: null });
  assert.throws(() => s.startListening(), (e) => {
    assert.equal(e.code, VOICE_ERR.NATIVE_UNAVAILABLE);
    assert.match(e.message, /App/);
    return true;
  });
  assert.equal(s.state, 'idle');
});

test('VAD 判停 450ms：开口后静音满 450 收句进 thinking', () => {
  const clock = fakeClock();
  const events = [];
  const s = sessionWith(clock, events);
  s.startListening();
  assert.equal(s.state, 'listening');
  s.feedVad({ speech: true });
  s.feedPartial('今天天气');
  s.feedVad({ speech: false }); // 静音段开始
  clock.advance(VAD_SILENCE_MS - 1);
  assert.equal(s.state, 'listening', '449ms 不判停');
  clock.advance(1);
  assert.equal(s.state, 'thinking');
  const end = events.find(e => e.type === 'utterance-end');
  assert.equal(end.reason, 'vad-silence');
  assert.equal(end.partialText, '今天天气');
});

test('判停窗内再开口重置静音计时', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  s.startListening();
  s.feedVad({ speech: true });
  s.feedVad({ speech: false });
  clock.advance(400);
  s.feedVad({ speech: true }); // 又开口
  clock.advance(400);
  assert.equal(s.state, 'listening');
  s.feedVad({ speech: false });
  clock.advance(450);
  assert.equal(s.state, 'thinking');
});

test('feedVad 时间戳路径同样判停（无定时器推进时）', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  s.startListening();
  s.feedVad({ speech: true, at: clock.t });
  s.feedVad({ speech: false, at: clock.t + 100 });
  s.feedVad({ speech: false, at: clock.t + 100 + 449 });
  assert.equal(s.state, 'listening');
  s.feedVad({ speech: false, at: clock.t + 100 + 450 });
  assert.equal(s.state, 'thinking');
});

test('没开口不判停，走无语音超时回 idle 并明说', () => {
  const clock = fakeClock();
  const events = [];
  const s = sessionWith(clock, events, { noSpeechTimeoutMs: 8000 });
  s.startListening();
  s.feedVad({ speech: false });
  clock.advance(1000);
  assert.equal(s.state, 'listening', '静音帧不触发判停');
  clock.advance(7000);
  assert.equal(s.state, 'idle');
  assert.ok(events.some(e => e.type === 'no-speech'));
});

test('单句最长聆听兜底收句', () => {
  const clock = fakeClock();
  const events = [];
  const s = sessionWith(clock, events, { listenMaxMs: 5000 });
  s.startListening();
  s.feedVad({ speech: true });
  clock.advance(5000);
  assert.equal(s.state, 'thinking');
  assert.equal(events.find(e => e.type === 'utterance-end').reason, 'max-duration');
});

test('feedFinal 直接收句；非 listening 的 partial/final 被忽略', () => {
  const clock = fakeClock();
  const events = [];
  const s = sessionWith(clock, events);
  assert.equal(s.feedPartial('x'), false);
  assert.equal(s.feedFinal('x'), false);
  s.startListening();
  assert.equal(s.feedFinal('帮我订闹钟'), true);
  assert.equal(s.state, 'thinking');
  assert.equal(events.find(e => e.type === 'utterance-end').partialText, '帮我订闹钟');
});

test('thinking -> speaking -> idle；非法转移抛 bad-transition', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  assert.throws(() => { s.startListening(); s.startListening(); },
    (e) => e.code === VOICE_ERR.BAD_TRANSITION);
  assert.throws(() => s.beginSpeaking(),
    (e) => e.code === VOICE_ERR.BAD_TRANSITION, 'listening 中不能直接说话');
  s.feedFinal('你好');
  s.beginSpeaking();
  assert.equal(s.state, 'speaking');
  assert.equal(s.speakingDone(), true);
  assert.equal(s.state, 'idle');
  assert.equal(s.speakingDone(), false, '非 speaking 时 speakingDone 无操作');
});

test('continuous 模式播完自动回 listening', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, [], { continuous: true });
  s.startListening();
  s.feedFinal('你好');
  s.beginSpeaking();
  s.speakingDone();
  assert.equal(s.state, 'listening');
  assert.equal(s.getSnapshot().heardSpeech, false, '新一轮重新等开口');
});

test('barge-in：回声窗内不打断，持续语音满 180ms 打断并停播', () => {
  const clock = fakeClock();
  const events = [];
  const bridge = fakeBridge();
  const s = createVoiceSession({
    bridge, now: clock.now, schedule: clock.schedule,
    onEvent: (e) => events.push(e),
  });
  s.startListening();
  s.feedFinal('讲个故事');
  s.beginSpeaking();
  const t0 = clock.t;
  // 起播 350ms 回声窗内的语音忽略
  s.feedVad({ speech: true, at: t0 + 100 });
  s.feedVad({ speech: true, at: t0 + 300 });
  assert.equal(s.state, 'speaking');
  // 窗外持续语音
  s.feedVad({ speech: true, at: t0 + 400 });
  s.feedVad({ speech: true, at: t0 + 400 + 179 });
  assert.equal(s.state, 'speaking', '179ms 不打断');
  s.feedVad({ speech: true, at: t0 + 400 + 180 });
  assert.equal(s.state, 'listening');
  assert.ok(events.some(e => e.type === 'barge-in'));
  assert.ok(bridge.calls.some(c => c[0] === 'stopSpeaking'), '打断须通知原生停播');
  assert.equal(s.getSnapshot().heardSpeech, true, '打断即已开口');
});

test('barge-in 短促噪声（语音段被静音打断）不触发', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  s.startListening();
  s.feedFinal('你好');
  s.beginSpeaking();
  const t0 = clock.t;
  s.feedVad({ speech: true, at: t0 + 500 });
  s.feedVad({ speech: false, at: t0 + 600 }); // 咳嗽一声
  s.feedVad({ speech: true, at: t0 + 700 });
  s.feedVad({ speech: true, at: t0 + 800 });
  assert.equal(s.state, 'speaking');
});

test('手动 bargeIn / cancel / fail 收尾口径', () => {
  const clock = fakeClock();
  const events = [];
  const bridge = fakeBridge();
  const s = createVoiceSession({
    bridge, now: clock.now, schedule: clock.schedule,
    onEvent: (e) => events.push(e),
  });
  assert.equal(s.bargeIn(), false, '非 speaking 不能打断');
  s.startListening();
  s.feedFinal('你好');
  s.beginSpeaking();
  assert.equal(s.bargeIn(), true);
  assert.equal(s.state, 'listening');
  s.cancel();
  assert.equal(s.state, 'idle');
  assert.ok(bridge.calls.some(c => c[0] === 'stopListening'));
  s.startListening();
  const err = s.fail(new Error('麦克风被占用'));
  assert.equal(s.state, 'idle');
  assert.equal(err.code, VOICE_ERR.ASR_FAILED);
  assert.ok(events.some(e => e.type === 'error'));
});

test('feedVad 非法入参抛 TypeError；thinking 中 VAD 帧不消费', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  assert.throws(() => s.feedVad({}), TypeError);
  s.startListening();
  s.feedFinal('你好');
  assert.equal(s.feedVad({ speech: true }), false);
  assert.equal(s.state, 'thinking');
});

test('订阅者拿到快照，退订后不再通知', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  const seen = [];
  const off = s.subscribe(snap => seen.push(snap.state));
  s.startListening();
  off();
  s.cancel();
  assert.deepEqual(seen, ['listening']);
});

// ----------------------------------------------------------------
// RMS 律动
// ----------------------------------------------------------------

test('rmsOf / levelFromRms 边界', () => {
  assert.equal(rmsOf([]), 0);
  assert.equal(rmsOf(null), 0);
  assert.ok(Math.abs(rmsOf(new Float32Array([0.5, -0.5])) - 0.5) < 1e-6);
  assert.equal(levelFromRms(0), 0);
  assert.equal(levelFromRms(-1), 0);
  assert.equal(levelFromRms(1), 1, '0dBFS 封顶');
  const mid = levelFromRms(0.05); // 约 -26dB
  assert.ok(mid > 0.4 && mid < 0.75, `mid=${mid}`);
  assert.ok(levelFromRms(0.001) < levelFromRms(0.1), '单调');
});

test('平滑器 attack 快 release 慢，motion 投影有界', () => {
  const sm = createLevelSmoother();
  const up = sm.push(0.3);
  assert.ok(up > 0.4, '一帧跟上大半');
  const down1 = sm.push(0);
  assert.ok(down1 < up && down1 > up * 0.6, '释放慢不抖');
  for (let i = 0; i < 60; i += 1) sm.decay();
  assert.equal(sm.level, 0, '衰减到零不残留');
  sm.push(1);
  const m = sm.motion();
  assert.ok(m.scale >= 1 && m.scale <= 1.045 && m.glow <= 1);
  sm.reset();
  assert.equal(sm.level, 0);
});

test('feedOutputRms 只在 speaking 驱动 level', () => {
  const clock = fakeClock();
  const s = sessionWith(clock, []);
  assert.equal(s.feedOutputRms(0.3), false);
  s.startListening();
  s.feedFinal('你好');
  s.beginSpeaking();
  assert.equal(s.feedOutputRms(0.3), true);
  assert.ok(s.getSnapshot().level > 0);
  s.speakingDone();
  assert.equal(s.getSnapshot().level, 0, '播完律动清零');
});

// ----------------------------------------------------------------
// 音色表
// ----------------------------------------------------------------

test('八形象音色表与 avatar 预设 id 一一对应', () => {
  const presetIds = ASSISTANT_PRESETS.map(p => p.id).sort();
  assert.deepEqual(Object.keys(PERSONA_VOICES).sort(), presetIds);
  assert.equal(presetIds.length, 8);
});

test('音色均为已核实 zf_* 女声，sid 与 voices.bin 顺序表一致', () => {
  const sidByVoice = Object.fromEntries(
    KOKORO_ZH_FEMALE_VOICES.map(v => [v.voice, v.sid]));
  // v1.1-zh 官方映射（sid 3..57 中文女声）：八形象各一独立音色
  assert.deepEqual(sidByVoice, {
    zf_001: 3, zf_002: 4, zf_008: 10, zf_028: 20,
    zf_047: 30, zf_073: 40, zf_094: 56, zf_099: 57,
  });
  for (const [id, v] of Object.entries(PERSONA_VOICES)) {
    assert.ok(v.voice.startsWith('zf_'), `${id} 须中文女声`);
    assert.ok(v.sid >= 3 && v.sid <= 57, `${id} sid 在中文女声段`);
    assert.equal(v.sid, sidByVoice[v.voice], `${id} sid 对齐`);
    assert.ok(v.speed >= 0.85 && v.speed <= 1.2, `${id} speed 合理`);
    assert.ok(v.pitch >= 0.85 && v.pitch <= 1.2, `${id} pitch 合理`);
  }
  // 八形象独立音色互不复用，且 pitch 恒 1.0 不变调（真人感）
  const voices = new Set(Object.values(PERSONA_VOICES).map(v => v.voice));
  assert.equal(voices.size, 8);
  for (const v of Object.values(PERSONA_VOICES)) assert.equal(v.pitch, 1.0);
});

test('voiceForPersona 未知形象回落小桃并明说 fallback', () => {
  assert.equal(voiceForPersona('lanjie').voice, 'zf_099');
  assert.equal(voiceForPersona('lanjie').fallback, false);
  const fb = voiceForPersona('custom-xyz');
  assert.equal(fb.presetId, 'xiaotao');
  assert.equal(fb.fallback, true);
});

// ----------------------------------------------------------------
// 模型清单与就绪文案
// ----------------------------------------------------------------

test('模型清单三件套：VAD/ASR/TTS 体积量级与文件清单', () => {
  assert.deepEqual(VOICE_MODELS.map(m => m.kind), ['vad', 'asr', 'tts']);
  const vad = voiceModelById('vad-silero');
  const asr = voiceModelById('asr-zipformer-zh-int8');
  const tts = voiceModelById('tts-kokoro-int8-multi-lang-v1_1');
  // 2026-12-23 模拟器全链实测钉版：ASR 资产名带日期后缀
  // （漏后缀上游无此文件、下载必 404），体积/sha256 按上游
  // 资产实测，不再是约数猜测。
  assert.equal(vad.approxBytes, 643854);
  assert.equal(asr.approxBytes, 132634597);
  assert.equal(tts.approxBytes, 147052523);
  assert.equal(asr.archive,
    'sherpa-onnx-streaming-zipformer-zh-int8-2025-06-30.tar.bz2');
  for (const m of VOICE_MODELS) {
    assert.ok(m.files.length >= 1 && m.url.startsWith('https://'));
    assert.match(m.sha256, /^[0-9a-f]{64}$/, 'sha256 已钉版');
    // 镜像优先 + GitHub 兜底，两源同文件、sha 对账兜底。
    assert.equal(m.urls.length, 2);
    assert.ok(m.urls[0].startsWith('https://gh-proxy.com/https://github.com/'));
    assert.ok(m.urls[1].startsWith('https://github.com/k2-fsa/sherpa-onnx/'));
    assert.ok(m.urls.every(u => u.endsWith(m.archive)));
  }
  assert.equal(voiceModelById('nope'), null);
  assert.ok(totalApproxBytes() > 250 * 1024 * 1024);
});

test('formatBytes / shouldWarnMetered', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB');
  assert.equal(formatBytes(125 * 1024 * 1024), '125 MB');
  assert.equal(shouldWarnMetered('cellular', 100 * 1024 * 1024), true);
  assert.equal(shouldWarnMetered('cellular', 2 * 1024 * 1024), false, '小文件不拦');
  assert.equal(shouldWarnMetered('wifi', 100 * 1024 * 1024), false);
  assert.equal(shouldWarnMetered('unknown', 100 * 1024 * 1024), false);
});

test('voiceReadiness 人话降级：全缺/缺听/缺说/齐全分开说清', () => {
  const none = voiceReadiness({});
  assert.equal(none.ready, false);
  assert.equal(none.canListen, false);
  assert.equal(none.canSpeak, false);
  assert.match(none.message, /还没下载/);
  assert.match(none.message, /打字/);

  const ttsOnly = voiceReadiness({ 'tts-kokoro-int8-multi-lang-v1_1': 'ready' });
  assert.equal(ttsOnly.canSpeak, true);
  assert.equal(ttsOnly.canListen, false);
  assert.match(ttsOnly.message, /朗读/);

  const listenOnly = voiceReadiness({
    'vad-silero': 'ready', 'asr-zipformer-zh-int8': 'ready',
  });
  assert.equal(listenOnly.canListen, true);
  assert.equal(listenOnly.canSpeak, false);
  assert.match(listenOnly.message, /看文字/);

  const all = voiceReadiness(Object.fromEntries(VOICE_MODELS.map(m => [m.id, 'ready'])));
  assert.equal(all.ready, true);
  assert.deepEqual(all.missing, []);
});

// ----------------------------------------------------------------
// 下载管理器
// ----------------------------------------------------------------

test('ensure 无桥明说不可用', async () => {
  const mgr = createModelManager({ bridge: null });
  await assert.rejects(() => mgr.ensure(),
    (e) => e.code === VOICE_ERR.NATIVE_UNAVAILABLE);
});

test('ensure 顺序下载 VAD->ASR->TTS，恒带 resume，校验后 ready', async () => {
  const bridge = fakeBridge();
  const mgr = createModelManager({ bridge });
  const r = await mgr.ensure({ networkType: 'wifi' });
  assert.equal(r.ok, true);
  assert.equal(r.readiness.ready, true);
  const downloads = bridge.calls.filter(c => c[0] === 'downloadModel').map(c => c[1]);
  assert.deepEqual(downloads.map(d => d.id), VOICE_MODELS.map(m => m.id));
  assert.ok(downloads.every(d => d.resume === true));
  // 钉版 sha/字节数必须随下载给原生：.part 下满时原生本地
  // 校验定夺，缺了它续传恒吃 HTTP 416 卡死 100%
  // （2026-12-24 真机 Kokoro 实锤）。
  for (const d of downloads) {
    const m = VOICE_MODELS.find(x => x.id === d.id);
    assert.equal(d.sha256, m.sha256, `${d.id} sha256 钉版随传`);
    assert.equal(d.expectedBytes, m.approxBytes, `${d.id} expectedBytes 随传`);
  }
  const verifies = bridge.calls.filter(c => c[0] === 'verifyModel').map(c => c[1]);
  assert.equal(verifies.length, 3);
  assert.ok(verifies.every(v => v.files.length >= 1 && /^[0-9a-f]{64}$/.test(v.sha256)));
  // 已齐全再 ensure 不重复下载
  const again = await mgr.ensure({ networkType: 'wifi' });
  assert.equal(again.ok, true);
  assert.equal(bridge.calls.filter(c => c[0] === 'downloadModel').length, 3);
});

test('refresh 与原生对账恢复半成品进度（续传前提）', async () => {
  const bridge = fakeBridge({
    async modelStatus() {
      return {
        'vad-silero': { state: 'ready', downloadedBytes: 2_000_000, totalBytes: 2_000_000 },
        'asr-zipformer-zh-int8': { state: 'paused', downloadedBytes: 20_000_000, totalBytes: 44_000_000 },
      };
    },
  });
  const mgr = createModelManager({ bridge });
  const readiness = await mgr.refresh();
  assert.equal(readiness.canListen, false);
  const snap = mgr.getSnapshot();
  assert.equal(snap['vad-silero'].state, 'ready');
  assert.equal(snap['asr-zipformer-zh-int8'].downloadedBytes, 20_000_000);
});

test('蜂窝网络大下载先要确认，不擅自用流量', async () => {
  const bridge = fakeBridge();
  const mgr = createModelManager({ bridge });
  const r = await mgr.ensure({ networkType: 'cellular' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'metered');
  assert.match(r.message, /Wi-Fi/);
  assert.equal(bridge.calls.filter(c => c[0] === 'downloadModel').length, 0, '未确认零下载');
  const ok = await mgr.ensure({ networkType: 'cellular', allowMetered: true });
  assert.equal(ok.ok, true);
});

test('下载进度事件更新且不倒退', async () => {
  let release;
  const bridge = fakeBridge({
    downloadModel(o) {
      bridge.calls.push(['downloadModel', o]);
      if (o.id === 'vad-silero') {
        return new Promise((resolve) => { release = () => resolve({ bytes: 200 }); });
      }
      return Promise.resolve({ bytes: 100 });
    },
  });
  const mgr = createModelManager({ bridge });
  const pending = mgr.ensure({ networkType: 'wifi' });
  await new Promise(r => setImmediate(r));
  bridge.emit({ kind: 'download-progress', id: 'vad-silero', downloadedBytes: 150, totalBytes: 200 });
  bridge.emit({ kind: 'download-progress', id: 'vad-silero', downloadedBytes: 90, totalBytes: 200 });
  assert.equal(mgr.getSnapshot()['vad-silero'].downloadedBytes, 150, '乱序事件不倒退');
  release();
  const r = await pending;
  assert.equal(r.ok, true);
  mgr.dispose();
});

test('下载失败停在当前模型，明说可续传，后面的不连环下', async () => {
  const bridge = fakeBridge({
    async downloadModel(o) {
      bridge.calls.push(['downloadModel', o]);
      if (o.id === 'asr-zipformer-zh-int8') throw new Error('网络断了');
      return { bytes: 100 };
    },
  });
  const mgr = createModelManager({ bridge });
  const r = await mgr.ensure({ networkType: 'wifi' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'failed');
  assert.equal(r.error.code, VOICE_ERR.DOWNLOAD_FAILED);
  assert.equal(r.error.retryable, true);
  assert.match(r.error.message, /接着传/);
  const snap = mgr.getSnapshot();
  assert.equal(snap['vad-silero'].state, 'ready');
  assert.equal(snap['asr-zipformer-zh-int8'].state, 'failed');
  assert.equal(snap['tts-kokoro-int8-multi-lang-v1_1'].state, 'missing', 'TTS 未被连环下载');
});

test('首源失败自动换下一源续传，不整单失败', async () => {
  const bridge = fakeBridge({
    async downloadModel(o) {
      bridge.calls.push(['downloadModel', o]);
      if (o.url.includes('gh-proxy.com')) throw new Error('镜像挂了');
      return { bytes: 100 };
    },
  });
  const mgr = createModelManager({ bridge });
  const r = await mgr.ensure({ networkType: 'wifi' });
  assert.equal(r.ok, true);
  const downloads = bridge.calls.filter(c => c[0] === 'downloadModel').map(c => c[1]);
  // 每模型镜像失败后换 GitHub 源成功，共 6 次尝试。
  assert.equal(downloads.length, 6);
  assert.ok(downloads.every(d => d.resume === true));
});

test('校验不过不报 ready，明说校验失败', async () => {
  const bridge = fakeBridge({
    async verifyModel() { return { ok: false, detail: 'voices.bin 缺失' }; },
  });
  const mgr = createModelManager({ bridge });
  const r = await mgr.ensure({ networkType: 'wifi' });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, VOICE_ERR.VERIFY_FAILED);
  assert.match(r.error.message, /voices\.bin/);
  assert.equal(mgr.readiness().ready, false);
});

test('并发 ensure 合并同一次；cancel 置 paused 保留半成品', async () => {
  let release;
  const bridge = fakeBridge({
    downloadModel(o) {
      bridge.calls.push(['downloadModel', o]);
      if (o.id === 'vad-silero') {
        return new Promise((resolve) => { release = () => resolve({ bytes: 100 }); });
      }
      return Promise.resolve({ bytes: 100 });
    },
  });
  const mgr = createModelManager({ bridge });
  const p1 = mgr.ensure({ networkType: 'wifi' });
  const p2 = mgr.ensure({ networkType: 'wifi' });
  assert.equal(p1, p2);
  await new Promise(r => setImmediate(r));
  assert.equal(await mgr.cancel('vad-silero'), true);
  assert.equal(mgr.getSnapshot()['vad-silero'].state, 'paused');
  release();
  await p1;
});

// ----------------------------------------------------------------
// 原生桥契约
// ----------------------------------------------------------------

test('validateVoicePlugin / voiceBridgeOrNull 探测口径', () => {
  const full = fakeBridge();
  assert.deepEqual(validateVoicePlugin(full), { ok: true, missing: [] });
  const partial = { speak() {} };
  const v = validateVoicePlugin(partial);
  assert.equal(v.ok, false);
  assert.ok(v.missing.includes('downloadModel'));
  assert.deepEqual(validateVoicePlugin(null).missing, [...VOICE_BRIDGE_METHODS]);

  assert.equal(voiceBridgeOrNull({}), null, 'Web 环境无桥');
  assert.equal(voiceBridgeOrNull({ Capacitor: { Plugins: { Voice: partial } } }), null,
    '方法不齐不冒充桥面');
  assert.equal(
    voiceBridgeOrNull({ Capacitor: { Plugins: { Voice: full }, isNativePlatform: () => false } }),
    null, '非原生平台不认');
  assert.equal(
    voiceBridgeOrNull({ Capacitor: { Plugins: { Voice: full }, isNativePlatform: () => true } }),
    full);
  assert.match(voiceTransportLabel(null), /不支持/);
  assert.match(voiceTransportLabel(full), /原生/);
});

test('wireVoiceEvents 单点分发：vad/partial/final/level/tts-end/error', async () => {
  const clock = fakeClock();
  const bridge = fakeBridge();
  const finals = [];
  const s = createVoiceSession({ bridge, now: clock.now, schedule: clock.schedule });
  const wired = wireVoiceEvents(bridge, s, { onFinal: (t) => finals.push(t) });
  await wired.ready;
  s.startListening();
  bridge.emit({ kind: 'vad', speech: true, rms: 0.1 });
  bridge.emit({ kind: 'partial', text: '你好' });
  assert.equal(s.getSnapshot().partialText, '你好');
  assert.ok(s.getSnapshot().inputLevel > 0);
  bridge.emit({ kind: 'final', text: '你好呀' });
  assert.equal(s.state, 'thinking');
  assert.deepEqual(finals, ['你好呀']);
  s.beginSpeaking();
  bridge.emit({ kind: 'level', rms: 0.3 });
  assert.ok(s.getSnapshot().level > 0);
  bridge.emit({ kind: 'download-progress', id: 'vad-silero', downloadedBytes: 1 });
  assert.equal(s.state, 'speaking', '下载事件不干扰状态机');
  bridge.emit({ kind: 'tts-end' });
  assert.equal(s.state, 'idle');
  s.startListening();
  bridge.emit({ kind: 'error', code: VOICE_ERR.MIC_DENIED, message: '麦克风权限被拒' });
  assert.equal(s.state, 'idle');
  wired.dispose();
  s.startListening();
  bridge.emit({ kind: 'final', text: '不该收到' });
  assert.equal(s.state, 'listening', '解绑后事件不再进状态机');
});

test('wireVoiceEvents 无桥明说不可用', () => {
  const s = createVoiceSession({ bridge: null });
  assert.throws(() => wireVoiceEvents(null, s),
    (e) => e.code === VOICE_ERR.NATIVE_UNAVAILABLE);
});
