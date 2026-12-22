// 语音界面 DOM 装配回归（2026-12-22 真机「语音界面没装配
// 成功」）：真机形状桥（addListener 同步回 {remove} 非 Promise）
// + 真 composer + 真 mountVoiceUi 全链挂载；模型未下载打开即
// 下载引导、点下载走完到 ready；旧包无桥说明页不假下载；
// 错误人话化不端英文技术串。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountComposer } = await import('../src/components/composer.js');
const { createVoiceFacade } = await import('../src/app/voice-facade.js');
const {
  mountVoiceUi, createUnavailableVoiceAdapter, humanVoiceError,
} = await import('../src/app/voice-ui.js');
const { VOICE_MODELS, voiceBridgeOrNull } = await import('../src/modules/voice.js');

const tick = () => new Promise(res => setTimeout(res, 10));

function realShapeBridge() {
  const listeners = new Set();
  const calls = [];
  let downloaded = false;
  return {
    calls,
    emit(ev) { for (const fn of [...listeners]) fn(ev); },
    // 真机形状：同步返回普通对象，不是 Promise。
    addListener(name, fn) {
      assert.equal(name, 'voiceEvent');
      listeners.add(fn);
      return { remove: async () => listeners.delete(fn) };
    },
    async prepare() {
      return { asrReady: downloaded, ttsReady: downloaded, missing: [] };
    },
    async startListening() { calls.push('startListening'); },
    async stopListening() { calls.push('stopListening'); },
    async speak() { return { interrupted: false }; },
    async stopSpeaking() {},
    async modelStatus() {
      return Object.fromEntries(VOICE_MODELS.map(m => [m.id, {
        state: downloaded ? 'ready' : 'missing',
        downloadedBytes: downloaded ? m.approxBytes : 0,
        totalBytes: 0, // 真机 missing 时 totalBytes=0，体积靠清单约数
      }]));
    },
    async downloadModel(o) {
      calls.push(`download:${o.id}`);
      downloaded = true;
      return { bytes: 100 };
    },
    async cancelDownload() {},
    async verifyModel() { return { ok: true }; },
  };
}

function freshPhoneWithComposer() {
  document.body.replaceChildren();
  const phone = buildPhone(document);
  mountComposer(document.querySelector('#composerMount'), {
    theme: 'xiaotao', onSend() {},
  });
  return phone;
}

test('真机形状桥全链装配：麦钮注入 composer，未下载模型打开即下载引导', async () => {
  const phone = freshPhoneWithComposer();
  const bridge = voiceBridgeOrNull({
    Capacitor: { Plugins: { Voice: realShapeBridge() }, isNativePlatform: () => true },
  });
  assert.ok(bridge, '真桥探测通过');
  globalThis.__saVoice = createVoiceFacade({ bridge, networkType: () => 'wifi' });
  const handle = mountVoiceUi(document.querySelector('#voiceMount'), {
    assistantName: '小桃', onTranscript: async () => null,
  });
  assert.equal(handle.adapterKind, 'core');
  const mic = phone.querySelector('.composer__form .voice-mic');
  assert.ok(mic, '麦克风钮已注入输入栏');
  // 点按麦钮打开 sheet（长按才聆听）
  dom.fire(mic, 'pointerdown', { button: 0, clientY: 700 });
  dom.fire(mic, 'pointerup', { button: 0, clientY: 700 });
  await tick();
  assert.equal(handle.getState(), 'guide');
  assert.equal(phone.querySelector('.voice-status').textContent, '先把语音模型带回家');
  const actions = phone.querySelector('.voice-actions');
  const downloadBtn = actions.children.find(b => b.textContent.includes('下载模型'));
  assert.ok(downloadBtn && !downloadBtn.hidden, '下载钮可见');
  assert.match(downloadBtn.textContent, /253 MB/);
  assert.match(phone.querySelector('.voice-guide__desc').textContent, /不上传录音/);
  // 点下载：三模型顺序真下（假桥），完成后进 ready 按住说话
  dom.fire(downloadBtn, 'click', {});
  await tick(); await tick();
  assert.equal(handle.getState(), 'ready');
  assert.match(phone.querySelector('.voice-status').textContent, /下载好啦|在听/);
  handle.destroy();
  delete globalThis.__saVoice;
});

test('旧包无桥说明页：入口能打开、明说更新 App、无假下载钮', async () => {
  const phone = freshPhoneWithComposer();
  const handle = mountVoiceUi(document.querySelector('#voiceMount'), {
    assistantName: '小桃',
    adapter: createUnavailableVoiceAdapter(
      '这个安装包还没有语音功能，更新 App 后就能按住说话了。'),
  });
  assert.ok(phone.querySelector('.composer__form .voice-mic'), '入口照常注入');
  await handle.open();
  assert.equal(handle.getState(), 'guide');
  assert.equal(phone.querySelector('.voice-status').textContent, '语音还没准备好');
  assert.match(phone.querySelector('.voice-guide__desc').textContent, /更新 App/);
  // actions 顺序：按住说话/下载/打断/再试一次/取消
  const downloadBtn = phone.querySelector('.voice-actions').children[1];
  assert.equal(downloadBtn.hidden, true, '不给假下载钮');
  handle.destroy();
});

test('重复装配单例：第二次挂载拆旧的，不叠两个麦钮', async () => {
  const phone = freshPhoneWithComposer();
  const adapter = createUnavailableVoiceAdapter('说明');
  mountVoiceUi(document.querySelector('#voiceMount'), { adapter });
  const second = mountVoiceUi(document.querySelector('#voiceMount'), { adapter });
  assert.equal(phone.querySelectorAll('.voice-mic').length, 1);
  assert.equal(phone.querySelectorAll('.voice-overlay').length, 1);
  second.destroy();
});

test('humanVoiceError：按 code 分类、英文技术串换人话、中文细节保留', () => {
  assert.match(humanVoiceError({ code: 'voice/mic-denied', message: 'denied' }),
    /麦克风权限/);
  assert.match(humanVoiceError({ code: 'voice/models-missing', message: 'x' }),
    /先下载模型/);
  assert.match(humanVoiceError({ code: 'voice/native-unavailable', message: 'x' }),
    /更新 App/);
  assert.equal(
    humanVoiceError(new TypeError('bridge.addListener(...).then is not a function'),
      '语音界面没打开，先打字聊天。'),
    '语音界面没打开，先打字聊天。');
  assert.equal(
    humanVoiceError(new Error('「识别模型」没下载完（网络断了），已下载的部分保留着')),
    '「识别模型」没下载完（网络断了），已下载的部分保留着');
  // 模拟器实测原文：原生超时异常类名不端给用户。
  const timeoutMsg = humanVoiceError({ code: 'voice/download-failed',
    message: '「语音活动检测（Silero VAD）」没下载完（模型下载失败：SocketTimeoutException：timeout（已下载的部分保留着可续传））' });
  assert.match(timeoutMsg, /网络超时/);
  assert.doesNotMatch(timeoutMsg, /SocketTimeout/);
  assert.doesNotMatch(humanVoiceError({ message: 'Something exploded' }, '再试一次'),
    /exploded/);
});
