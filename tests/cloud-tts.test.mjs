// 云端 TTS 钉子（2026-12-24 用户拍板）：朗读默认 MiniMax
// 云端真人音色，Kokoro 离线兜底。模块层（能力判定/端点/
// 合成请求/错误分类）+ 门面路由（云端优先/失败回落剩余句/
// 私密不上云/打断掐请求）假实现全链，不碰真 key 不出网。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloudTtsCapability, cloudTtsUrl, cloudVoiceForPersona,
  synthesizeCloudTts, hexToBase64, PERSONA_CLOUD_VOICES,
} from '../src/modules/cloud-tts.js';
import { createVoiceFacade } from '../src/app/voice-facade.js';
import { VOICE_MODELS } from '../src/modules/voice.js';

const MM_CFG = {
  providerId: 'minimax-cn', base: 'https://api.minimax.cn/anthropic',
  key: 'test-key-123456', privateMode: false,
};

test('能力判定：MiniMax 国内+key 支持，私密/无 key/别家明说回落本地', () => {
  assert.equal(cloudTtsCapability(MM_CFG).supported, true);
  assert.equal(cloudTtsCapability({ ...MM_CFG, privateMode: true }).supported, false);
  assert.match(cloudTtsCapability({ ...MM_CFG, privateMode: true }).reason, /私密模式/);
  assert.equal(cloudTtsCapability({ ...MM_CFG, key: '' }).supported, false);
  assert.equal(cloudTtsCapability({
    providerId: 'deepseek', base: 'https://api.deepseek.com/anthropic', key: 'k',
  }).supported, false);
  // 手填 api.minimax.cn 任意路径也认得出
  assert.equal(cloudTtsCapability({
    base: 'https://api.minimax.cn/v1', key: 'k',
  }).supported, true);
});

test('端点拼接：聊天口径 base 剥后缀拼 /v1/t2a_v2，不拼双层', () => {
  assert.equal(cloudTtsUrl('https://api.minimax.cn/anthropic'),
    'https://api.minimax.cn/v1/t2a_v2');
  assert.equal(cloudTtsUrl('https://api.minimax.cn/v1'),
    'https://api.minimax.cn/v1/t2a_v2');
  assert.equal(cloudTtsUrl('https://api.minimax.cn/v1/t2a_v2'),
    'https://api.minimax.cn/v1/t2a_v2');
});

test('八形象云端音色齐全互不重复，未知形象回落小桃明说', () => {
  const ids = Object.values(PERSONA_CLOUD_VOICES).map(v => v.voiceId);
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, 8);
  assert.equal(cloudVoiceForPersona('lanjie').voiceId, 'female-yujie');
  const fb = cloudVoiceForPersona('nope');
  assert.equal(fb.fallback, true);
  assert.equal(fb.presetId, 'xiaotao');
});

test('hexToBase64：正常转换，坏 hex 回空不编造音频', () => {
  assert.equal(hexToBase64('494433'), 'SUQz'); // "ID3" mp3 头
  assert.equal(hexToBase64('zz'), '');
  assert.equal(hexToBase64('abc'), '');
  assert.equal(hexToBase64(''), '');
});

function fakeFetch(payload, { status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => 'application/json' },
      body: null,
      text: async () => JSON.stringify(payload),
    };
  };
  return { fetchImpl, calls };
}

test('合成请求：T2A 端点+Bearer+旗舰模型+形象音色+情绪，hex 解码回音频', async () => {
  const { fetchImpl, calls } = fakeFetch({
    data: { audio: '4944330400', status: 2 },
    extra_info: { usage_characters: 6 },
    base_resp: { status_code: 0, status_msg: 'success' },
  });
  const r = await synthesizeCloudTts({
    cfg: MM_CFG, text: '好开心呀', presetId: 'tangtang',
    emotion: 'laugh', fetchImpl,
  });
  assert.equal(calls[0].url, 'https://api.minimax.cn/v1/t2a_v2');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer test-key-123456');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.model, 'speech-2.8-hd');
  assert.equal(body.voice_setting.voice_id, 'female-tianmei');
  assert.equal(body.voice_setting.emotion, 'happy');
  assert.equal(body.output_format, 'hex');
  assert.equal(r.audioBase64, hexToBase64('4944330400'));
  assert.equal(r.usageCharacters, 6);
  assert.equal(r.transport, 'injected');
});

test('业务失败分类：额度耗尽明说 balance，key 不进错误文案', async () => {
  const { fetchImpl } = fakeFetch({
    data: null,
    base_resp: { status_code: 1008, status_msg: 'insufficient balance test-key-123456' },
  });
  await assert.rejects(
    synthesizeCloudTts({ cfg: MM_CFG, text: '你好', fetchImpl }),
    (e) => {
      assert.equal(e.kind, 'balance');
      assert.doesNotMatch(e.message + (e.detail || ''), /test-key-123456/);
      return true;
    });
  // 私密模式出站前拒绝，fetch 根本不发
  const priv = fakeFetch({});
  await assert.rejects(
    synthesizeCloudTts({
      cfg: { ...MM_CFG, privateMode: true }, text: '你好',
      fetchImpl: priv.fetchImpl,
    }),
    (e) => e.kind === 'private');
  assert.equal(priv.calls.length, 0);
});

// ---- 门面路由 ----

function fakeBridge({ ttsReady = true } = {}) {
  const listeners = new Set();
  const calls = [];
  const ready = Object.fromEntries(VOICE_MODELS.map(m => [m.id, {
    state: 'ready', downloadedBytes: m.approxBytes, totalBytes: m.approxBytes,
  }]));
  return {
    calls,
    addListener(name, fn) {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    async prepare() { return { asrReady: true, ttsReady, missing: [] }; },
    async startListening() {},
    async stopListening() {},
    async speak(o) { calls.push(['speak', o]); return { interrupted: false }; },
    async stopSpeaking() { calls.push(['stopSpeaking']); },
    async modelStatus() { return ready; },
    async downloadModel() { return { bytes: 1 }; },
    async cancelDownload() {},
    async verifyModel() { return { ok: true }; },
  };
}

function fakePlayer() {
  const played = [];
  return {
    played,
    stopped: 0,
    async play({ audioBase64, onLevel }) {
      played.push(audioBase64);
      onLevel?.(0.5);
      return { interrupted: false };
    },
    stop() { this.stopped += 1; },
  };
}

test('门面默认云端：配了 key 走 MiniMax，Kokoro 未下载也能读，不碰原生 speak', async () => {
  const bridge = fakeBridge({ ttsReady: false });
  const player = fakePlayer();
  const synthTexts = [];
  const facade = createVoiceFacade({
    bridge,
    getPresetId: () => 'xiaotao',
    getCloudTtsCfg: () => MM_CFG,
    synthesizeCloud: async ({ text }) => {
      synthTexts.push(text);
      return { audioBase64: 'SUQz', mime: 'audio/mpeg' };
    },
    playCloudAudio: player,
  });
  assert.equal(facade.voiceInfo().engine, 'minimax-cloud');
  let ended = false;
  const r = await facade.speak('在呢。刚下班吗？', {
    onEnd: () => { ended = true; },
  });
  assert.equal(r.interrupted, false);
  assert.equal(r.engine, 'minimax-cloud');
  assert.deepEqual(synthTexts, ['在呢。', '刚下班吗？']);
  assert.equal(player.played.length, 2);
  assert.equal(bridge.calls.filter(c => c[0] === 'speak').length, 0);
  assert.equal(ended, true);
  assert.equal(facade.session.state, 'idle');
});

test('云端失败回落 Kokoro：额度耗尽明说原因，本地读完全文', async () => {
  const bridge = fakeBridge({ ttsReady: true });
  const facade = createVoiceFacade({
    bridge,
    getPresetId: () => 'xiaotao',
    getCloudTtsCfg: () => MM_CFG,
    synthesizeCloud: async () => {
      const e = new Error('MiniMax 额度不够了');
      e.kind = 'balance';
      throw e;
    },
    playCloudAudio: fakePlayer(),
  });
  const r = await facade.speak('在呢。陪你说会儿话。', {});
  assert.equal(r.interrupted, false);
  assert.equal(r.engine, 'kokoro-local');
  assert.match(r.cloudError, /额度不够/);
  assert.deepEqual(
    bridge.calls.filter(c => c[0] === 'speak').map(c => c[1].text),
    ['在呢。', '陪你说会儿话。']);
});

test('云端读一半断了：Kokoro 只补剩余句，不重读已读的', async () => {
  const bridge = fakeBridge({ ttsReady: true });
  let n = 0;
  const facade = createVoiceFacade({
    bridge,
    getPresetId: () => 'xiaotao',
    getCloudTtsCfg: () => MM_CFG,
    synthesizeCloud: async () => {
      n += 1;
      if (n === 1) return { audioBase64: 'SUQz', mime: 'audio/mpeg' };
      throw new Error('连不上 MiniMax 云端朗读');
    },
    playCloudAudio: fakePlayer(),
  });
  const r = await facade.speak('第一句。第二句。第三句。', {});
  assert.equal(r.engine, 'kokoro-local');
  assert.deepEqual(
    bridge.calls.filter(c => c[0] === 'speak').map(c => c[1].text),
    ['第二句。', '第三句。']);
});

test('私密模式不上云：合成根本不调，直接 Kokoro 本地', async () => {
  const bridge = fakeBridge({ ttsReady: true });
  let synthCalled = 0;
  const facade = createVoiceFacade({
    bridge,
    getPresetId: () => 'xiaotao',
    getCloudTtsCfg: () => ({ ...MM_CFG, privateMode: true }),
    synthesizeCloud: async () => { synthCalled += 1; return {}; },
    playCloudAudio: fakePlayer(),
  });
  assert.equal(facade.voiceInfo().engine, 'kokoro-local');
  const r = await facade.speak('悄悄话。', {});
  assert.equal(r.engine, 'kokoro-local');
  assert.equal(synthCalled, 0);
});

test('云端+本地都不可用：两边原因一起明说，不假成功', async () => {
  const bridge = fakeBridge({ ttsReady: false });
  const facade = createVoiceFacade({
    bridge,
    getPresetId: () => 'xiaotao',
    getCloudTtsCfg: () => MM_CFG,
    synthesizeCloud: async () => { throw new Error('MiniMax 额度不够了'); },
    playCloudAudio: fakePlayer(),
  });
  await assert.rejects(facade.speak('你好。', {}), (e) => {
    assert.match(e.message, /云端朗读失败/);
    assert.match(e.message, /额度不够/);
    assert.match(e.message, /本地兜底也读不了/);
    return true;
  });
  assert.equal(facade.session.state, 'idle');
});

test('打断云端朗读：停播放+abort 合成，不回落本地续读', async () => {
  const bridge = fakeBridge({ ttsReady: true });
  let releasePlay;
  let synthSignal = null;
  const player = {
    stopped: 0,
    play() {
      return new Promise(res => {
        releasePlay = () => res({ interrupted: true });
      });
    },
    stop() { this.stopped += 1; releasePlay?.(); },
  };
  const facade = createVoiceFacade({
    bridge,
    getPresetId: () => 'xiaotao',
    getCloudTtsCfg: () => MM_CFG,
    synthesizeCloud: async ({ signal }) => {
      synthSignal = signal;
      return { audioBase64: 'SUQz', mime: 'audio/mpeg' };
    },
    playCloudAudio: player,
  });
  let ended = false;
  const speaking = facade.speak('一段长回复。还有一句。', {
    onEnd: () => { ended = true; },
  });
  await new Promise(res => setTimeout(res, 10));
  assert.equal(facade.session.state, 'speaking');
  facade.stopSpeaking();
  const r = await speaking;
  assert.equal(r.interrupted, true);
  assert.equal(ended, false);
  assert.equal(player.stopped >= 1, true);
  assert.equal(synthSignal.aborted, true);
  assert.equal(bridge.calls.filter(c => c[0] === 'speak').length, 0);
});
