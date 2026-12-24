import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planVoiceCues, createAntiRepeat, rhythmPlan, ambienceFor,
  slotLine, createThreeTrackMixer, MIX_LEVELS,
} from '../src/modules/voice-mix.js';

test('三轨计划：动作音效映射+环境+槽位+收尾淡出', () => {
  const cues = planVoiceCues(['哈哈抱抱你', '晚安睡吧'], {
    emotions: ['laugh', 'sleepy'], hour: 23, antiRepeat: createAntiRepeat(),
  });
  assert.equal(cues[0].action, 'laugh');
  assert.ok(cues[0].sfx);
  assert.equal(cues[0].ambience, 'night');
  assert.equal(cues[0].fadeIn, true);
  assert.equal(cues[1].fadeOut, true);
  assert.equal(cues[0].levels.voice, MIX_LEVELS.voice);
  assert.ok(cues[0].levels.duckSfx < cues[0].levels.sfx);
});

test('防重复：同音效短间隔不重复，轮换变调', () => {
  let t = 0;
  const ar = createAntiRepeat({ minGapMs: 4000, now: () => t });
  assert.equal(ar.shouldPlay('laugh'), true);
  assert.equal(ar.shouldPlay('laugh'), false);
  t += 5000;
  assert.equal(ar.shouldPlay('laugh'), true);
  assert.ok('detune' in ar.variation('laugh'));
});

test('节奏强度分档递进不突变', () => {
  const r = rhythmPlan(['嗯', '哈哈哈！', '晚安'], ['neutral', 'laugh', 'sleepy']);
  for (let i = 1; i < r.length; i++) assert.ok(Math.abs(r[i].intensity - r[i - 1].intensity) <= 1);
  assert.equal(r.at(-1).fadeOut, true);
});

test('环境与槽位', () => {
  assert.equal(ambienceFor({ hour: 23 }), 'night');
  assert.equal(ambienceFor({ hour: 12, text: '窗外下雨了' }), 'rain');
  assert.ok(slotLine({ emotion: 'shy', intensity: 9 }).intensity <= 3);
});

test('混音器 ducking 压副轨', () => {
  const gains = [];
  const fakeParam = () => ({ value: 0, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, exponentialRampToValueAtTime(v) { this.value = v; } });
  const ctx = {
    currentTime: 0, sampleRate: 48000, destination: {},
    createGain() { const g = { gain: fakeParam(), connect() {}, disconnect() {} }; gains.push(g); return g; },
    createBuffer: () => ({ getChannelData: () => new Float32Array(10) }),
    createBufferSource: () => ({ connect() {}, start() {}, stop() {}, disconnect() {} }),
    createBiquadFilter: () => ({ type: '', frequency: fakeParam(), connect() {} }),
    createOscillator: () => ({ type: '', frequency: { value:0, setValueAtTime(v){this.value=v;}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} }, detune: fakeParam(), connect() {}, start() {}, stop() {}, disconnect() {} }),
  };
  const mixer = createThreeTrackMixer(ctx);
  assert.ok(mixer.tracks.voice && mixer.tracks.sfx && mixer.tracks.ambience);
  mixer.startAmbience('rain');
  mixer.duck(true);
  assert.equal(mixer.tracks.sfx.gain.value, MIX_LEVELS.duckSfx);
  assert.equal(mixer.playSfx({ sfx: { kind: 'heartbeat', base: 72, rate: 1, detune: 0 } }), true);
  mixer.duck(false);
  assert.equal(mixer.tracks.sfx.gain.value, MIX_LEVELS.sfx);
});

test('fadeOutAll 后 restore 恢复 master（复用 mixer 不静音回归）', () => {
  const fakeParam = () => ({ value: 0, cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime(v) { this.value = v; }, exponentialRampToValueAtTime(v) { this.value = v; } });
  const ctx = {
    currentTime: 0, sampleRate: 48000, destination: {},
    createGain() { return { gain: fakeParam(), connect() {}, disconnect() {} }; },
    createAnalyser() { return { fftSize: 512, connect() {}, getFloatTimeDomainData(d) { d.fill(0.25); } }; },
    createBuffer: () => ({ getChannelData: () => new Float32Array(10) }),
    createBufferSource: () => ({ connect() {}, start() {}, stop() {}, disconnect() {} }),
    createBiquadFilter: () => ({ type: '', frequency: fakeParam(), connect() {} }),
    createOscillator: () => ({ type: '', frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, detune: fakeParam(), connect() {}, start() {}, stop() {}, disconnect() {} }),
  };
  const mixer = createThreeTrackMixer(ctx);
  mixer.fadeOutAll(0.6);
  assert.equal(mixer.master.gain.value, 0); // 收尾淡出拉死
  mixer.restore(); // 下一句播放前恢复
  assert.equal(mixer.master.gain.value, 1);
  assert.equal(mixer.tracks.voice.gain.value, MIX_LEVELS.voice);
  const lvl = mixer.getOutputLevel(); // master 后采样
  assert.ok(lvl.peak > 0.2 && lvl.rms > 0.2);
});

import { prosodyFor } from '../src/modules/voice-mix.js';
test('真人韵律：情绪波动/停顿/呼吸/句尾起伏', () => {
  const a = prosodyFor({ emotion: 'happy', text: '今天好开心呀！', index: 1, intensity: 2 });
  const b = prosodyFor({ emotion: 'happy', text: '真的好开心！', index: 2, intensity: 2 });
  assert.notEqual(a.speedFactor, b.speedFactor); // 相邻句波动不恒定
  assert.ok(a.pauseBeforeMs > 0);
  assert.equal(prosodyFor({ emotion: 'neutral', text: '你想我了吗？', index: 1 }).tail, 'rise');
  assert.equal(prosodyFor({ emotion: 'shy', text: '那个……人家有点不好意思说出口啦', index: 1 }).breath, true);
  assert.ok(prosodyFor({ emotion: 'sleepy', text: '困了', index: 1 }).speedFactor < 0.9);
  const cues = planVoiceCues(['哈哈抱抱', '晚安睡吧'], { emotions: ['laugh', 'sleepy'], hour: 23 });
  assert.ok(cues[1].prosody.pauseBeforeMs > cues[0].prosody.pauseBeforeMs);
});
