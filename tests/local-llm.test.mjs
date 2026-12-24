// local-llm 核心层钉子（local-llm-spike 子任务 A）：双档目录、
// sao 人设短包、短提示词裁剪、下载状态机（断点/校验/暂停/
// 删除/存储占用/计量网络）、原生桥契约、chatStream 同签名
// 适配与无桥/未下载人话降级（不假成功）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCAL_LLM_ERR, LOCAL_MODELS, DEFAULT_LOCAL_MODEL_ID, localModelById,
  downloadHint, PERSONA_SHORT_PACKS, personaShortPack,
  buildLocalPrompt, LOCAL_PROMPT_DEFAULTS,
  normalizeSampling, LOCAL_SAMPLING_DEFAULTS,
  LOCAL_LLM_BRIDGE_METHODS, validateLocalLlmPlugin,
  localLlmBridgeOrNull, localLlmTransportLabel,
  createLocalLlm, createDefaultLocalLlm, formatBytes,
  readLocalLlmPref, writeLocalLlmPref, LOCAL_LLM_PREF_KEY,
  routeChatWithLocalFallback,
  extractLocalCallerContext, pickLocalMaxTokens, bestReadyLocalModelId,
} from '../src/modules/local-llm.js';
import { PERSONA_IDS } from '../src/modules/persona.js';

const MB = 1024 * 1024;
const GEMMA = 'gemma3-1b-qat-int4';
const QWEN = 'qwen3-1.7b-q4';

// 假原生桥：落盘状态自维护，download/generate 行为可注入。
function fakeBridge(overrides = {}) {
  const listeners = new Set();
  const calls = [];
  const disk = {}; // id -> {state, downloadedBytes, totalBytes, sha256}
  const bridge = {
    calls, listeners, disk,
    loadedModelId: null,
    emit(ev) { for (const fn of [...listeners]) fn(ev); },
    // 真机 Capacitor 原生桥同步返回 handle（无 .then），假桥同形态
    addListener(name, fn) {
      assert.equal(name, 'localLlmEvent');
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    async status() {
      return {
        models: Object.fromEntries(Object.entries(disk).map(([k, v]) => [k, { ...v }])),
        loadedModelId: bridge.loadedModelId,
        generating: false,
      };
    },
    async download(o) {
      calls.push(['download', o]);
      const model = localModelById(o.id);
      const from = disk[o.id]?.downloadedBytes || 0;
      bridge.emit({
        kind: 'download-progress', id: o.id,
        downloadedBytes: Math.floor(model.approxBytes / 2),
        totalBytes: model.approxBytes,
      });
      disk[o.id] = {
        state: 'ready', downloadedBytes: model.approxBytes,
        totalBytes: model.approxBytes, sha256: model.sha256,
      };
      return { id: o.id, bytes: model.approxBytes, sha256: model.sha256, resumedFrom: from };
    },
    async cancelDownload(o) {
      calls.push(['cancelDownload', o]);
      if (disk[o.id]) disk[o.id].state = 'paused';
    },
    async deleteModel(o) {
      calls.push(['deleteModel', o]);
      delete disk[o.id];
    },
    async load(o) { calls.push(['load', o]); bridge.loadedModelId = o.id; },
    async unload() { calls.push(['unload']); bridge.loadedModelId = null; },
    async generate(o) {
      calls.push(['generate', o]);
      for (const delta of ['桃桃', '在呢', '，想你了']) {
        bridge.emit({ kind: 'token', id: o.id, delta });
      }
      bridge.emit({ kind: 'done', id: o.id, finishReason: 'stop' });
      return { id: o.id, text: '桃桃在呢，想你了', finishReason: 'stop' };
    },
    async stop(o) { calls.push(['stop', o]); },
    ...overrides,
  };
  return bridge;
}

const readyBridge = (id = GEMMA) => {
  const bridge = fakeBridge();
  const m = localModelById(id);
  bridge.disk[id] = {
    state: 'ready', downloadedBytes: m.approxBytes,
    totalBytes: m.approxBytes, sha256: m.sha256,
  };
  return bridge;
};

// ----------------------------------------------------------------
// 目录与短包
// ----------------------------------------------------------------

test('双档目录：ggml-org 非 gated 源钉版（实测字节+sha256），死 URL 已换', () => {
  assert.equal(LOCAL_MODELS.length, 4);
  const [gemma, qwen, abl, strong] = LOCAL_MODELS;
  assert.equal(abl.id, 'qwen3-1.7b-abliterated-q4');
  assert.equal(abl.tier, 'uncensored');
  assert.equal(gemma.id, GEMMA);
  // 529MB 是 LiteRT 版，GGUF QAT Q4_0 实测 720,425,600 B
  assert.equal(gemma.approxBytes, 720425600);
  assert.equal(gemma.file, 'gemma-3-1b-it-qat-Q4_0.gguf');
  assert.equal(gemma.sha256,
    'ef60e4e91a738c99ae9976b050657dfe68a4007a0ccca121b55ec0c413dccd58');
  assert.equal(qwen.id, QWEN);
  assert.equal(qwen.approxBytes, 1282439264);
  assert.equal(qwen.file, 'Qwen3-1.7B-Q4_K_M.gguf');
  assert.equal(qwen.sha256,
    'd2387ca2dbfee2ffabce7120d3770dadca0b293052bc2f0e138fdc940d9bc7b5');
  for (const m of LOCAL_MODELS) {
    assert.match(m.sha256, /^[0-9a-f]{64}$/); // 已钉版，下载必校验
    assert.ok(m.url.startsWith('https://hf-mirror.com/'),
      '镜像主源（国内实测快 6 倍），非 gated 匿名可下');
    assert.ok(m.url.endsWith('/' + m.file));
    assert.ok(m.mirrorUrl.startsWith('https://huggingface.co/'));
    assert.ok(m.mirrorUrl.endsWith('/' + m.file));
    assert.ok(m.contextTokens >= 4096);
  }
  assert.equal(DEFAULT_LOCAL_MODEL_ID, QWEN); // 默认推荐均衡档，弱档不作默认 low
  assert.equal(localModelById('nope'), null);
  assert.match(downloadHint(gemma), /687 MB/);
  assert.match(downloadHint(qwen), /1\.19 GB/);
  assert.equal(strong.tier, 'strong');
  assert.equal(strong.approxBytes, 2497281120);
  assert.match(downloadHint(gemma), /Wi-Fi/);
});

test('人设短包与 persona.js 同 id 全覆盖，双档文案分开', () => {
  assert.deepEqual(Object.keys(PERSONA_SHORT_PACKS).sort(), [...PERSONA_IDS].sort());
  for (const id of PERSONA_IDS) {
    const a = personaShortPack(id, 'assistant');
    const c = personaShortPack(id, 'companion');
    assert.equal(a.fallback, false);
    assert.ok(a.text.length < 240, `${id} 短包须短: ${a.text.length}`);
    assert.ok(c.text.length < 240);
    assert.notEqual(a.text, c.text);
    assert.match(c.text, /成年人/);
  }
  // 未知形象回落小桃明说；脏 mode 回助理档不默认暧昧
  const fb = personaShortPack('unknown-x', 'companion');
  assert.equal(fb.fallback, true);
  assert.equal(fb.personaId, 'xiaotao');
  assert.equal(personaShortPack('xiaotao', 'whatever').mode, 'assistant');
});

// ----------------------------------------------------------------
// 提示词裁剪
// ----------------------------------------------------------------

test('裁剪：短包注入 + 调用方 system 截断附后，总长封顶', () => {
  const longSystem = '人设规则'.repeat(500); // 2000 字
  const { messages, meta } = buildLocalPrompt([
    { role: 'system', content: longSystem },
    { role: 'user', content: '在吗' },
  ], { personaId: 'xiaotao', mode: 'companion' });
  assert.equal(messages[0].role, 'system');
  assert.ok(messages[0].content.startsWith('你是小桃'));
  assert.ok(messages[0].content.length <= LOCAL_PROMPT_DEFAULTS.systemMaxChars);
  assert.equal(meta.truncatedSystem, true);
  assert.equal(messages[1].content, '在吗');
});

test('裁剪：无 system 时只有短包；personaPack:false 可关', () => {
  const a = buildLocalPrompt([{ role: 'user', content: 'hi' }]);
  assert.equal(a.messages.length, 2);
  assert.match(a.messages[0].content, /小桃/);
  const b = buildLocalPrompt([{ role: 'user', content: 'hi' }], { personaPack: false });
  assert.deepEqual(b.messages, [{ role: 'user', content: 'hi' }]);
});

test('裁剪：只留最近 N 轮，丢弃计数如实', () => {
  const msgs = [{ role: 'system', content: 'sys' }];
  for (let i = 1; i <= 10; i += 1) {
    msgs.push({ role: 'user', content: `问题${i}` });
    msgs.push({ role: 'assistant', content: `回答${i}` });
  }
  msgs.push({ role: 'user', content: '问题11' });
  const { messages, meta } = buildLocalPrompt(msgs, { historyTurns: 3 });
  const users = messages.filter(m => m.role === 'user').map(m => m.content);
  assert.deepEqual(users, ['问题9', '问题10', '问题11']);
  assert.equal(meta.droppedTurns, 8);
  assert.ok(meta.droppedMessages >= 16);
});

test('裁剪：多模态只取文本、图片计数；tool 消息丢弃计数', () => {
  const { messages, meta } = buildLocalPrompt([
    { role: 'user', content: [
      { type: 'text', text: '看这张图' },
      { type: 'image', mediaType: 'image/png', data: 'base64...' },
    ] },
    { role: 'tool', content: '{"result":1}' },
    { role: 'assistant', content: '看到了' },
    { role: 'user', content: '怎么样' },
  ]);
  assert.equal(meta.droppedImages, 1);
  assert.equal(meta.droppedToolMessages, 1);
  assert.ok(messages.some(m => m.content === '看这张图'));
  assert.ok(!messages.some(m => m.content.includes('result')));
});

test('裁剪：单条超长截断、总预算丢最旧保最后一轮', () => {
  const msgs = [];
  for (let i = 1; i <= 6; i += 1) {
    msgs.push({ role: 'user', content: `问${i}`.padEnd(700, 'x') });
    msgs.push({ role: 'assistant', content: `答${i}`.padEnd(700, 'y') });
  }
  msgs.push({ role: 'user', content: '最后一问' });
  const { messages, meta } = buildLocalPrompt(msgs, {
    historyTurns: 6, perMessageMaxChars: 800, maxPromptChars: 2000,
  });
  assert.ok(meta.totalChars <= 2000 + LOCAL_PROMPT_DEFAULTS.systemMaxChars);
  assert.equal(messages[messages.length - 1].content, '最后一问');
  const one = buildLocalPrompt(
    [{ role: 'user', content: '长'.repeat(3000) }], { perMessageMaxChars: 800 });
  assert.ok(one.messages[1].content.length <= 800);
  assert.equal(one.meta.truncatedMessages, 1);
});

test('裁剪：非法输入明说不假装', () => {
  assert.throws(() => buildLocalPrompt([]), TypeError);
  assert.throws(() => buildLocalPrompt('hi'), TypeError);
  assert.throws(
    () => buildLocalPrompt([{ role: 'assistant', content: '只有回答' }]),
    /没有 user/);
});

test('采样默认与钳制', () => {
  assert.deepEqual(normalizeSampling(), { ...LOCAL_SAMPLING_DEFAULTS });
  const s = normalizeSampling({ maxTokens: 99999, temperature: 9, topP: 0, repeatPenalty: 0.5 });
  assert.equal(s.maxTokens, 2048);
  assert.equal(s.temperature, 2);
  assert.equal(s.topP, 0.01);
  assert.equal(s.repeatPenalty, 1);
  assert.equal(normalizeSampling({ temperature: 'x' }).temperature, 0.8);
});

// ----------------------------------------------------------------
// 下载状态机
// ----------------------------------------------------------------

test('无桥：download/load/chatStream 明说降级不假成功，readiness 指回云端', async () => {
  const mgr = createLocalLlm({ bridge: null });
  await assert.rejects(mgr.download(GEMMA),
    (e) => e.code === LOCAL_LLM_ERR.NATIVE_UNAVAILABLE && /云端模型/.test(e.message));
  await assert.rejects(mgr.load(GEMMA),
    (e) => e.code === LOCAL_LLM_ERR.NATIVE_UNAVAILABLE);
  await assert.rejects(
    mgr.chatStream([{ role: 'user', content: 'hi' }]),
    (e) => e.code === LOCAL_LLM_ERR.NATIVE_UNAVAILABLE);
  const r = mgr.readiness();
  assert.equal(r.canChat, false);
  assert.match(r.message, /App 里用/);
  assert.equal(mgr.storageUsage().totalBytes, 0);
});

test('下载全流程：进度事件 -> verifying -> ready，resume 恒传，钉版 sha256 校验通过', async () => {
  const bridge = fakeBridge();
  const events = [];
  const mgr = createLocalLlm({ bridge, onEvent: e => events.push(e) });
  const states = [];
  mgr.subscribe(s => states.push(s.models[GEMMA].state));
  const res = await mgr.download(GEMMA, { networkType: 'wifi' });
  assert.equal(res.ok, true);
  assert.equal(res.sha256Verified, true); // 目录钉版且实测匹配
  const snap = mgr.getSnapshot();
  assert.equal(snap.models[GEMMA].state, 'ready');
  assert.equal(snap.models[GEMMA].progress, 1);
  assert.equal(snap.models[GEMMA].observedSha256, localModelById(GEMMA).sha256);
  const dl = bridge.calls.find(c => c[0] === 'download')[1];
  assert.equal(dl.resume, true);
  assert.equal(dl.sha256, localModelById(GEMMA).sha256);
  assert.equal(dl.expectedBytes, localModelById(GEMMA).approxBytes);
  assert.equal(dl.mirrorUrl, localModelById(GEMMA).mirrorUrl);
  assert.ok(events.some(e => e.type === 'download-progress'));
  assert.ok(events.some(e => e.type === 'download-done'));
  assert.ok(states.includes('downloading') && states.includes('verifying'));
  // 已 ready 再下零出站
  const again = await mgr.download(GEMMA);
  assert.equal(again.alreadyReady, true);
  assert.equal(bridge.calls.filter(c => c[0] === 'download').length, 1);
});

test('蜂窝网络先确认不偷下；allowMetered 后才下', async () => {
  const bridge = fakeBridge();
  const mgr = createLocalLlm({ bridge });
  const res = await mgr.download(QWEN, { networkType: 'cellular' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'metered');
  assert.match(res.message, /移动网络/);
  assert.equal(bridge.calls.filter(c => c[0] === 'download').length, 0);
  const ok = await mgr.download(QWEN, { networkType: 'cellular', allowMetered: true });
  assert.equal(ok.ok, true);
});

test('下载失败保留半成品、状态 failed 人话；重试续传成功', async () => {
  let attempts = 0;
  const bridge = fakeBridge({
    async download(o) {
      attempts += 1;
      if (attempts === 1) {
        bridge.disk[o.id] = {
          state: 'paused', downloadedBytes: 200 * MB,
          totalBytes: localModelById(GEMMA).approxBytes, sha256: null,
        };
        bridge.emit({ kind: 'download-progress', id: o.id, downloadedBytes: 200 * MB, totalBytes: localModelById(GEMMA).approxBytes });
        throw new Error('network lost');
      }
      assert.equal(bridge.disk[o.id].downloadedBytes, 200 * MB); // 半成品还在
      bridge.disk[o.id] = {
        state: 'ready', downloadedBytes: localModelById(GEMMA).approxBytes, totalBytes: localModelById(GEMMA).approxBytes, sha256: localModelById(GEMMA).sha256,
      };
      return { id: o.id, bytes: localModelById(GEMMA).approxBytes, sha256: localModelById(GEMMA).sha256 };
    },
  });
  const mgr = createLocalLlm({ bridge });
  await assert.rejects(mgr.download(GEMMA),
    (e) => e.code === LOCAL_LLM_ERR.DOWNLOAD_FAILED && /接着传/.test(e.message) && e.retryable);
  assert.equal(mgr.getSnapshot().models[GEMMA].state, 'failed');
  assert.equal(mgr.getSnapshot().models[GEMMA].downloadedBytes, 200 * MB);
  const res = await mgr.download(GEMMA);
  assert.equal(res.ok, true);
  assert.equal(mgr.getSnapshot().models[GEMMA].state, 'ready');
});

test('暂停：downloading -> paused，promise 以 aborted 明说，半成品保留可续', async () => {
  let rejectDownload;
  const bridge = fakeBridge({
    download(o) {
      bridge.calls.push(['download', o]);
      bridge.disk[o.id] = {
        state: 'paused', downloadedBytes: 100 * MB, totalBytes: localModelById(GEMMA).approxBytes, sha256: null,
      };
      bridge.emit({ kind: 'download-progress', id: o.id, downloadedBytes: 100 * MB, totalBytes: localModelById(GEMMA).approxBytes });
      return new Promise((_, rej) => { rejectDownload = rej; });
    },
    async cancelDownload(o) {
      bridge.calls.push(['cancelDownload', o]);
      rejectDownload(new Error('cancelled'));
    },
  });
  const mgr = createLocalLlm({ bridge });
  const p = mgr.download(GEMMA);
  await new Promise(r => setImmediate(r));
  assert.equal(mgr.getSnapshot().models[GEMMA].state, 'downloading');
  await mgr.pause(GEMMA);
  await assert.rejects(p, (e) => e.code === LOCAL_LLM_ERR.ABORTED && /已暂停/.test(e.message));
  assert.equal(mgr.getSnapshot().models[GEMMA].state, 'paused');
  assert.equal(mgr.getSnapshot().models[GEMMA].downloadedBytes, 100 * MB);
  await assert.rejects(mgr.pause(GEMMA),
    (e) => e.code === LOCAL_LLM_ERR.BAD_TRANSITION);
});

test('并发：同模型下载合并、异模型明说 busy', async () => {
  let release;
  const bridge = fakeBridge({
    download(o) {
      bridge.calls.push(['download', o]);
      return new Promise((res) => {
        release = () => {
          bridge.disk[o.id] = {
            state: 'ready', downloadedBytes: localModelById(GEMMA).approxBytes, totalBytes: localModelById(GEMMA).approxBytes, sha256: localModelById(GEMMA).sha256,
          };
          res({ id: o.id, bytes: localModelById(GEMMA).approxBytes, sha256: localModelById(GEMMA).sha256 });
        };
      });
    },
  });
  const mgr = createLocalLlm({ bridge });
  const p1 = mgr.download(GEMMA);
  const p2 = mgr.download(GEMMA);
  assert.equal(p1, p2);
  await new Promise(r => setImmediate(r));
  await assert.rejects(mgr.download(QWEN), (e) => e.code === LOCAL_LLM_ERR.BUSY);
  release();
  assert.equal((await p1).ok, true);
  assert.equal(bridge.calls.filter(c => c[0] === 'download').length, 1);
});

test('校验：钉版 sha256 对不上（下坏/换包）不进 ready', async () => {
  const bridge = fakeBridge({
    async download(o) {
      bridge.disk[o.id] = {
        state: 'ready', downloadedBytes: 10 * MB, totalBytes: 10 * MB, sha256: 'd'.repeat(64),
      };
      return { id: o.id, bytes: 10 * MB, sha256: 'd'.repeat(64) };
    },
  });
  const mgr = createLocalLlm({ bridge });
  await assert.rejects(mgr.download(GEMMA),
    (e) => e.code === LOCAL_LLM_ERR.VERIFY_FAILED && /校验没过/.test(e.message));
  assert.equal(mgr.getSnapshot().models[GEMMA].state, 'failed');
});

test('删除与存储占用：ready+半成品合计，删除释放并回 missing', async () => {
  const bridge = readyBridge(GEMMA);
  bridge.disk[QWEN] = {
    state: 'paused', downloadedBytes: 300 * MB,
    totalBytes: localModelById(QWEN).approxBytes, sha256: null,
  };
  const mgr = createLocalLlm({ bridge });
  await mgr.refresh();
  const usage = mgr.storageUsage();
  assert.equal(usage.totalBytes, localModelById(GEMMA).approxBytes + 300 * MB);
  assert.equal(usage.formatted, formatBytes(localModelById(GEMMA).approxBytes + 300 * MB));
  const res = await mgr.remove(QWEN);
  assert.equal(res.freedBytes, 300 * MB);
  assert.equal(mgr.getSnapshot().models[QWEN].state, 'missing');
  assert.equal(mgr.storageUsage().totalBytes, localModelById(GEMMA).approxBytes);
  // 已加载模型删除先卸载
  await mgr.load(GEMMA);
  await mgr.remove(GEMMA);
  assert.ok(bridge.calls.some(c => c[0] === 'unload'));
  assert.equal(mgr.loadedModelId, null);
  assert.equal(mgr.storageUsage().totalBytes, 0);
});

test('refresh 对账：App 重启后半成品进度恢复，readiness 明说还差多少', async () => {
  const bridge = fakeBridge();
  bridge.disk[GEMMA] = {
    state: 'paused', downloadedBytes: 400 * MB, totalBytes: localModelById(GEMMA).approxBytes, sha256: null,
  };
  const mgr = createLocalLlm({ bridge });
  await mgr.refresh();
  assert.equal(mgr.getSnapshot().models[GEMMA].state, 'paused');
  const r = mgr.readiness(GEMMA);
  assert.equal(r.canChat, false);
  assert.match(r.message, /还差约 287 MB/);
  assert.match(r.message, /云端模型/);
});

test('未知模型 id 明说可选范围', async () => {
  const mgr = createLocalLlm({ bridge: fakeBridge() });
  await assert.rejects(mgr.download('gpt-99'),
    (e) => e.code === LOCAL_LLM_ERR.MODEL_UNKNOWN && /Gemma/.test(e.message));
  assert.throws(() => mgr.readiness('gpt-99'),
    (e) => e.code === LOCAL_LLM_ERR.MODEL_UNKNOWN);
});

// ----------------------------------------------------------------
// 加载与生成
// ----------------------------------------------------------------

test('load 未下载明说体积与 Wi-Fi；下载后加载成功、重复加载零成本', async () => {
  const bridge = fakeBridge();
  const mgr = createLocalLlm({ bridge });
  await assert.rejects(mgr.load(QWEN),
    (e) => e.code === LOCAL_LLM_ERR.MODEL_MISSING && /1\.19 GB/.test(e.message));
  await mgr.download(GEMMA);
  const res = await mgr.load(GEMMA);
  assert.equal(res.ok, true);
  assert.equal(mgr.loadedModelId, GEMMA);
  const again = await mgr.load(GEMMA);
  assert.equal(again.alreadyLoaded, true);
  assert.equal(bridge.calls.filter(c => c[0] === 'load').length, 1);
  assert.equal(mgr.readiness().canChat, true);
});

test('load 原生失败明说内存可能不够，不假装加载', async () => {
  const bridge = readyBridge();
  bridge.load = async () => { throw new Error('OOM'); };
  const mgr = createLocalLlm({ bridge });
  await assert.rejects(mgr.load(GEMMA),
    (e) => e.code === LOCAL_LLM_ERR.LOAD_FAILED && /内存/.test(e.message));
  assert.equal(mgr.loadedModelId, null);
  assert.equal(mgr.getSnapshot().engineState, 'unloaded');
});

test('chatStream 同签名：自动加载、裁剪注入、token 流式、全文返回', async () => {
  const bridge = readyBridge();
  const events = [];
  const mgr = createLocalLlm({ bridge, onEvent: e => events.push(e) });
  const deltas = [];
  const text = await mgr.chatStream([
    { role: 'system', content: '全量人设'.repeat(300) },
    { role: 'user', content: '想你了' },
  ], d => deltas.push(d), { personaId: 'xiaotao', mode: 'companion' });
  assert.equal(text, '桃桃在呢，想你了');
  assert.deepEqual(deltas, ['桃桃', '在呢', '，想你了']);
  const gen = bridge.calls.find(c => c[0] === 'generate')[1];
  assert.equal(gen.modelId, GEMMA);
  assert.ok(gen.messages[0].content.startsWith('你是小桃'));
  assert.ok(gen.messages[0].content.length <= LOCAL_PROMPT_DEFAULTS.systemMaxChars);
  assert.equal(gen.maxTokens, 192); // 闲聊自适应短回复
  assert.equal(gen.temperature, LOCAL_SAMPLING_DEFAULTS.temperature);
  assert.ok(events.some(e => e.type === 'prompt-trimmed' && e.meta.truncatedSystem));
  assert.ok(events.some(e => e.type === 'generate-done'));
  assert.equal(mgr.generating, false);
});

test('chatStream 未下载明说拒绝且零 generate 调用（不假成功）', async () => {
  const bridge = fakeBridge();
  const mgr = createLocalLlm({ bridge });
  await assert.rejects(
    mgr.chatStream([{ role: 'user', content: 'hi' }], () => {}, { modelId: QWEN }),
    (e) => e.code === LOCAL_LLM_ERR.MODEL_MISSING && /云端模型/.test(e.message));
  assert.equal(bridge.calls.filter(c => c[0] === 'generate').length, 0);
});

test('chatStream 预 abort 零桥调用；生成中 abort 带 partial 并 stop 原生', async () => {
  const bridge = readyBridge();
  const mgr = createLocalLlm({ bridge });
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(
    mgr.chatStream([{ role: 'user', content: 'hi' }], () => {}, { signal: pre.signal }),
    (e) => e.code === LOCAL_LLM_ERR.ABORTED);
  assert.equal(bridge.calls.length, 0);

  let releaseGen;
  bridge.generate = (o) => {
    bridge.calls.push(['generate', o]);
    bridge.emit({ kind: 'token', id: o.id, delta: '桃桃' });
    return new Promise((res) => { releaseGen = res; });
  };
  const ctl = new AbortController();
  const p = mgr.chatStream([{ role: 'user', content: 'hi' }], () => {}, { signal: ctl.signal });
  await new Promise(r => setImmediate(r));
  ctl.abort();
  await assert.rejects(p,
    (e) => e.code === LOCAL_LLM_ERR.ABORTED && e.partial === '桃桃');
  assert.ok(bridge.calls.some(c => c[0] === 'stop'));
  releaseGen({ id: 'x', text: '迟到全文', finishReason: 'stop' }); // 迟到 resolve 不复活
  await new Promise(r => setImmediate(r));
  assert.equal(mgr.generating, false);
});

test('chatStream 生成中并发明说 busy；stop() 停当前生成', async () => {
  const bridge = readyBridge();
  let genId;
  bridge.generate = (o) => {
    genId = o.id;
    bridge.emit({ kind: 'token', id: o.id, delta: '嗯' });
    return new Promise(() => {}); // 永不 resolve，靠 stop/error 事件收尾
  };
  bridge.stop = async (o) => {
    bridge.calls.push(['stop', o]);
    bridge.emit({ kind: 'error', id: o.id, code: LOCAL_LLM_ERR.ABORTED, message: '已停止本地生成' });
  };
  const mgr = createLocalLlm({ bridge });
  const p = mgr.chatStream([{ role: 'user', content: 'hi' }]);
  await new Promise(r => setImmediate(r));
  assert.equal(mgr.generating, true);
  await assert.rejects(mgr.chatStream([{ role: 'user', content: '再问' }]),
    (e) => e.code === LOCAL_LLM_ERR.BUSY);
  assert.equal(await mgr.stop(), true);
  await assert.rejects(p, (e) => e.code === LOCAL_LLM_ERR.ABORTED && e.partial === '嗯');
  assert.ok(genId);
  assert.equal(await mgr.stop(), false); // 没在生成 stop 明说 false
});

test('chatStream 空生成明说不假成功；原生错误事件分类透传', async () => {
  const bridge = readyBridge();
  bridge.generate = async (o) => ({ id: o.id, text: '', finishReason: 'stop' });
  const mgr = createLocalLlm({ bridge });
  await assert.rejects(mgr.chatStream([{ role: 'user', content: 'hi' }]),
    (e) => e.code === LOCAL_LLM_ERR.EMPTY_RESPONSE && e.retryable);

  bridge.generate = async (o) => {
    bridge.emit({ kind: 'token', id: o.id, delta: '桃' });
    bridge.emit({ kind: 'error', id: o.id, code: LOCAL_LLM_ERR.GENERATE_FAILED, message: '推理引擎崩了' });
    return new Promise(() => {});
  };
  await assert.rejects(mgr.chatStream([{ role: 'user', content: 'hi' }]),
    (e) => e.code === LOCAL_LLM_ERR.GENERATE_FAILED && e.partial === '桃');
});

test('chatStream idle 超时明说并 stop 原生（注入假定时器）', async () => {
  const bridge = readyBridge();
  bridge.generate = (o) => {
    bridge.calls.push(['generate', o]);
    return new Promise(() => {});
  };
  const timers = [];
  const mgr = createLocalLlm({
    bridge,
    schedule: (fn, ms) => { timers.push({ fn, ms }); return () => {}; },
  });
  const p = mgr.chatStream([{ role: 'user', content: 'hi' }], () => {},
    { idleTimeoutMs: 5000, timeoutMs: 0 });
  await new Promise(r => setImmediate(r));
  const idle = timers.find(t => t.ms === 5000);
  assert.ok(idle);
  idle.fn();
  await assert.rejects(p, (e) => e.code === LOCAL_LLM_ERR.TIMEOUT && e.retryable);
  assert.ok(bridge.calls.some(c => c[0] === 'stop'));
});

test('chatStream done 事件先于 resolve、resolve 全文对账补字', async () => {
  const bridge = readyBridge();
  bridge.generate = async (o) => {
    bridge.emit({ kind: 'token', id: o.id, delta: '桃桃' });
    // token 事件丢了后半，resolve 全文更长 -> 补发 delta
    return { id: o.id, text: '桃桃在呢', finishReason: 'length' };
  };
  const mgr = createLocalLlm({ bridge });
  const deltas = [];
  const text = await mgr.chatStream(
    [{ role: 'user', content: 'hi' }], d => deltas.push(d), { maxTokens: 8 });
  assert.equal(text, '桃桃在呢');
  assert.deepEqual(deltas, ['桃桃', '在呢']);
});

// ----------------------------------------------------------------
// 桥契约探测
// ----------------------------------------------------------------

test('桥契约：方法齐全性校验 + Capacitor 探测 + 通道标签', () => {
  const bridge = fakeBridge();
  assert.deepEqual(validateLocalLlmPlugin(bridge), { ok: true, missing: [] });
  const partial = { ...bridge };
  delete partial.generate;
  delete partial.stop;
  const v = validateLocalLlmPlugin(partial);
  assert.equal(v.ok, false);
  assert.deepEqual(v.missing.sort(), ['generate', 'stop']);
  assert.equal(validateLocalLlmPlugin(null).missing.length, LOCAL_LLM_BRIDGE_METHODS.length);

  assert.equal(localLlmBridgeOrNull({}), null);
  assert.equal(localLlmBridgeOrNull({
    Capacitor: { Plugins: { LocalLlm: bridge }, isNativePlatform: () => false },
  }), null); // Web 平台不冒充桥面
  assert.equal(localLlmBridgeOrNull({
    Capacitor: { Plugins: { LocalLlm: bridge }, isNativePlatform: () => true },
  }), bridge);
  assert.match(localLlmTransportLabel(bridge), /端侧生成/);
  assert.match(localLlmTransportLabel(null), /网页版不支持/);

  const def = createDefaultLocalLlm({});
  assert.equal(def.transport, 'none');
  assert.equal(def.bridge, null);
});

test('竞态：同 tick 异模型下载只有一个进原生，另一个 busy', async () => {
  let release;
  const bridge = fakeBridge({
    download(o) {
      bridge.calls.push(['download', o]);
      return new Promise((res) => {
        release = () => {
          const m = localModelById(o.id);
          bridge.disk[o.id] = {
            state: 'ready', downloadedBytes: m.approxBytes,
            totalBytes: m.approxBytes, sha256: m.sha256,
          };
          res({ id: o.id, bytes: m.approxBytes, sha256: m.sha256 });
        };
      });
    },
  });
  const mgr = createLocalLlm({ bridge });
  const p1 = mgr.download(GEMMA);
  const p2 = mgr.download(QWEN);
  await assert.rejects(p2, (e) => e.code === LOCAL_LLM_ERR.BUSY);
  release();
  assert.equal((await p1).ok, true);
  assert.equal(bridge.calls.filter(c => c[0] === 'download').length, 1);
});


test('聊天通道偏好：默认关、开后记住档位、脏数据回落默认档', () => {
  const mem = new Map();
  const storage = {
    getItem: k => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  };
  assert.deepEqual(readLocalLlmPref(storage),
    { enabled: false, modelId: QWEN });
  writeLocalLlmPref({ enabled: true, modelId: QWEN }, storage);
  assert.deepEqual(readLocalLlmPref(storage),
    { enabled: true, modelId: QWEN });
  assert.ok(mem.has(LOCAL_LLM_PREF_KEY));
  mem.set(LOCAL_LLM_PREF_KEY, '{坏json');
  assert.equal(readLocalLlmPref(storage).enabled, false);
  mem.set(LOCAL_LLM_PREF_KEY, JSON.stringify({ enabled: true, modelId: 'nope' }));
  assert.deepEqual(readLocalLlmPref(storage),
    { enabled: true, modelId: QWEN });
  assert.equal(readLocalLlmPref(null).enabled, false);
});

// ---- 大模型优先路由（2026-12-23 合入定版） ----
function routeHarness(cloudImpl) {
  const calls = { cloud: 0, local: 0, fallback: [] };
  const base = {
    pref: { enabled: true, modelId: GEMMA },
    online: true, cloudConfigured: true,
    messages: [{ role: 'user', content: '在吗' }],
    onDelta: () => {},
    cloudChat: async (m, d, o) => { calls.cloud += 1; return cloudImpl(m, d, o); },
    localChat: async (m, d) => { calls.local += 1; d('本地'); return '本地回复'; },
    onFallback: (r) => calls.fallback.push(r),
  };
  return { calls, base };
}
const errWith = (code) => Object.assign(new Error(code), { code });

test('路由：兜底开着在线也先走云端大模型，本地不抢活', async () => {
  const { calls, base } = routeHarness(async (m, d) => { d('云'); return '云端回复'; });
  const r = await routeChatWithLocalFallback(base);
  assert.equal(r.via, 'cloud');
  assert.equal(r.text, '云端回复');
  assert.deepEqual([calls.cloud, calls.local, calls.fallback], [1, 0, []]);
});

test('路由：断网走本地并明说 offline，云端不试', async () => {
  const { calls, base } = routeHarness(async () => '不该到');
  const r = await routeChatWithLocalFallback({ ...base, online: false });
  assert.deepEqual([r.via, r.fallbackReason], ['local', 'offline']);
  assert.deepEqual([calls.cloud, calls.local, calls.fallback], [0, 1, ['offline']]);
});

test('路由：云端未配置走本地（unconfigured）', async () => {
  const { calls, base } = routeHarness(async () => '不该到');
  const r = await routeChatWithLocalFallback({ ...base, cloudConfigured: false });
  assert.deepEqual([r.via, r.fallbackReason], ['local', 'unconfigured']);
  assert.equal(calls.cloud, 0);
});

test('路由：云端网络/超时零字失败切本地（cloud-unreachable）', async () => {
  for (const code of ['llm/network', 'llm/timeout']) {
    const { calls, base } = routeHarness(async () => { throw errWith(code); });
    const r = await routeChatWithLocalFallback(base);
    assert.deepEqual([r.via, r.fallbackReason], ['local', 'cloud-unreachable']);
    assert.deepEqual(calls.fallback, ['cloud-unreachable']);
  }
});

test('路由：鉴权/限流/中止不兜底，原错误上抛不装傻', async () => {
  for (const code of ['llm/auth', 'llm/rate-limit', 'llm/aborted', 'llm/server']) {
    const { calls, base } = routeHarness(async () => { throw errWith(code); });
    await assert.rejects(routeChatWithLocalFallback(base), (e) => e.code === code);
    assert.equal(calls.local, 0);
  }
});

test('路由：云端已吐字后断流不兜底（半截不接小模型续写）', async () => {
  const { calls, base } = routeHarness(async (m, d) => {
    d('半截'); throw errWith('llm/network');
  });
  await assert.rejects(routeChatWithLocalFallback(base),
    (e) => e.code === 'llm/network');
  assert.equal(calls.local, 0);
});

test('路由：兜底关闭时断网也只走云端（错误如实上抛）', async () => {
  const { calls, base } = routeHarness(async () => { throw errWith('llm/network'); });
  await assert.rejects(routeChatWithLocalFallback({
    ...base, pref: { enabled: false, modelId: QWEN }, online: false,
  }), (e) => e.code === 'llm/network');
  assert.deepEqual([calls.cloud, calls.local], [1, 0]);
});

// ---- 2026-12-23 low 优化 ----
test('优化：全量 system 只抽记忆事实，工具/规则碎片不进小模型', () => {
  const sys = '你是小桃全量人设'.repeat(50)
    + '\n工具：发照片走生图\n怎么说话最重要：别分段'
    + '\n你本地记住的关于用户的事（自然用上，别逐条复述）：\n- 他住上海嘉定安亭\n- 猫叫团团\n- ' + '长'.repeat(100)
    + '\n记忆是自动记住模式：不要让用户重复说';
  const { messages, meta } = buildLocalPrompt([
    { role: 'system', content: sys }, { role: 'user', content: '在吗' },
  ], { personaId: 'tangtang', mode: 'companion' });
  assert.match(messages[0].content, /你是糖糖/);
  assert.match(messages[0].content, /上海嘉定安亭/);
  assert.match(messages[0].content, /猫叫团团/);
  assert.ok(!messages[0].content.includes('工具：'));
  assert.ok(!messages[0].content.includes('自动记住模式'));
  assert.equal(meta.keptMemoryFacts, 3);
  assert.ok(meta.droppedCallerSystemChars > 300);
  assert.ok(messages[0].content.length <= LOCAL_PROMPT_DEFAULTS.systemMaxChars);
});

test('优化：自定义短 system 保留、长自定义截断、默认结构无记忆整段丢', () => {
  assert.equal(extractLocalCallerContext('你叫阿桃，爱用叠词').text, '你叫阿桃，爱用叠词');
  assert.ok(extractLocalCallerContext('自'.repeat(900)).text.length <= 301);
  assert.equal(extractLocalCallerContext('工具：xxx 怎么说话最重要：yyy').text, '');
});

test('优化：历史 4 轮、旧长回复压短、采样降飘、长度自适应', () => {
  const msgs = [];
  for (let i = 1; i <= 8; i++) {
    msgs.push({ role: 'user', content: `问${i}` });
    msgs.push({ role: 'assistant', content: '长'.repeat(500) });
  }
  msgs.push({ role: 'user', content: '在吗' });
  const { messages } = buildLocalPrompt(msgs);
  assert.equal(messages.filter(m => m.role === 'user').length, 4);
  for (const a of messages.filter(m => m.role === 'assistant')) {
    assert.ok(a.content.length <= LOCAL_PROMPT_DEFAULTS.assistantHistoryMaxChars);
  }
  assert.deepEqual({ ...LOCAL_SAMPLING_DEFAULTS },
    { maxTokens: 256, temperature: 0.8, topP: 0.95, repeatPenalty: 1.15 });
  assert.equal(pickLocalMaxTokens([{ role: 'user', content: '想你了' }]), 192);
  assert.equal(pickLocalMaxTokens([{ role: 'user', content: '详细讲讲为什么' }]), 512);
  assert.equal(pickLocalMaxTokens([{ role: 'user', content: '在吗' }], 64), 64);
});

test('优化：双档已下载选均衡档，不拿弱档顶', () => {
  const entries = new Map([
    [GEMMA, { state: 'ready' }], [QWEN, { state: 'ready' }],
  ]);
  assert.equal(bestReadyLocalModelId(entries), QWEN);
  entries.set(QWEN, { state: 'missing' });
  assert.equal(bestReadyLocalModelId(entries), GEMMA);
});
