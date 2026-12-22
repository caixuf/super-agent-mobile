// local-llm 设置页区 DOM 钉子：双档渲染、下载/开启离线兜底/
// 关闭兜底/删除、无桥列目录明说。真状态机 + 假原生桥。
// 语义：大模型优先，本地只离线兜底（开关=兜底已开启）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountLocalLlmSection } = await import(
  '../src/components/settings-local-llm.js');
const { createLocalLlm, localModelById, readLocalLlmPref } = await import(
  '../src/modules/local-llm.js');

const tick = () => new Promise(r => setImmediate(r));
const GEMMA = 'gemma3-1b-qat-int4';

function fakeBridge() {
  const listeners = new Set();
  const disk = {};
  return {
    disk,
    async addListener(name, fn) {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    async status() {
      return {
        models: Object.fromEntries(
          Object.entries(disk).map(([k, v]) => [k, { ...v }])),
        loadedModelId: null, generating: false,
      };
    },
    async download(o) {
      const m = localModelById(o.id);
      disk[o.id] = {
        state: 'ready', downloadedBytes: m.approxBytes,
        totalBytes: m.approxBytes, sha256: m.sha256,
      };
      return { id: o.id, bytes: m.approxBytes, sha256: m.sha256 };
    },
    async cancelDownload() {},
    async deleteModel(o) { delete disk[o.id]; },
    async load() {}, async unload() {},
    async generate() { return { text: '好', finishReason: 'stop' }; },
    async stop() {},
  };
}

function mount(bridge) {
  document.body.replaceChildren();
  localStorage.clear();
  const manager = createLocalLlm({ bridge });
  const view = mountLocalLlmSection({
    localLlm: { manager, bridge },
    confirmDlg: async () => true,
    toast: () => {},
  });
  document.body.append(view.el);
  return { manager, view };
}
const buttons = () => document.body.querySelectorAll('button');
const btnByText = text => buttons().find(b => b.textContent === text);

test('无桥：列双档目录+明说 App 内下载，不放假下载钮', () => {
  document.body.replaceChildren();
  const view = mountLocalLlmSection({ localLlm: { manager: null, bridge: null } });
  document.body.append(view.el);
  assert.match(document.body.textContent, /只能在安卓 App 里下载和使用/);
  assert.match(document.body.textContent, /Gemma 3 1B/);
  assert.match(document.body.textContent, /Qwen3 1\.7B/);
  assert.match(document.body.textContent, /平时永远先走你的云端大模型/);
  assert.equal(buttons().length, 0);
});

test('双档渲染：体积/状态/能力边界明说，下载->开启兜底->关闭兜底', async () => {
  const { view } = mount(fakeBridge());
  await tick();
  const text = document.body.textContent;
  assert.match(text, /Gemma 3 1B/);
  assert.match(text, /687 MB/);
  assert.match(text, /Qwen3 1\.7B/);
  assert.match(text, /1\.19 GB/);
  assert.match(text, /离线兜底/);
  assert.match(text, /发热耗电/);
  assert.match(text, /还没下载本地模型，不占空间/);

  btnByText('下载').click();
  await tick(); await tick();
  assert.match(document.body.textContent, /下载好了/);
  assert.match(document.body.textContent, /文件校验通过/);
  assert.ok(btnByText('开启离线兜底'));

  btnByText('开启离线兜底').click();
  await tick();
  assert.deepEqual(readLocalLlmPref(), { enabled: true, modelId: GEMMA });
  assert.match(document.body.textContent, /离线兜底已开启 · 平时走云端大模型/);
  assert.ok(btnByText('关闭兜底'));

  btnByText('关闭兜底').click();
  await tick();
  assert.equal(readLocalLlmPref().enabled, false);
  view.destroy();
});

test('删除已下载模型：释放空间、偏好自动关', async () => {
  const bridge = fakeBridge();
  const m = localModelById(GEMMA);
  bridge.disk[GEMMA] = {
    state: 'ready', downloadedBytes: m.approxBytes,
    totalBytes: m.approxBytes, sha256: m.sha256,
  };
  const { view } = mount(bridge);
  await tick(); await tick();
  btnByText('开启离线兜底').click();
  await tick();
  assert.equal(readLocalLlmPref().enabled, true);
  btnByText('删除').click();
  await tick(); await tick();
  assert.equal(readLocalLlmPref().enabled, false);
  assert.match(document.body.textContent, /已删除，释放了 687 MB/);
  assert.match(document.body.textContent, /还没下载/);
  view.destroy();
});
