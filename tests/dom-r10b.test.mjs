// R10 修复线 2 定向测试：settings 私密 unknown 态 fail-closed
// （测试连接/模型发现零外发+明说）、备份 UI 帽与 storage 入境
// 16MiB 字节口径统一（粘贴按 UTF-8 字节判、文案 16MB）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-me');
}
const fakeSync = () => ({
  cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; },
});
function fakeLlm(cfg, extra = {}) {
  return {
    cfg, privateMode: false, discoverCalls: [], saveCalls: [],
    save(c) { this.saveCalls.push(c); this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
    cachedModels: () => null,
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      return {
        models: ['m-flash-1'], fetchedAt: Date.now(), fromCache: false,
        stale: false, defaultModel: 'm-flash-1', defaultReason: 'cheap',
      };
    },
    ...extra,
  };
}
function mountMe({ llm, memory, backupEnv, fetchImpl } = {}) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: llm || fakeLlm({}), sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    memory, backupEnv, fetchImpl,
  });
  return { root, settings };
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));

test('R10-3 私密 unknown 态：测试连接零外发、明说状态未确认', async () => {
  const cfg = {
    base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
    model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
  };
  // privateMode bool 显示关，但 unknown=true（配置损坏/未水合）
  const llm = fakeLlm({ ...cfg }, { privateModeUnknown: true });
  const fetchCalls = [];
  const { root, settings } = mountMe({
    llm,
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deepseek-chat' }] }) };
    },
  });
  btnByText(root, '测试连接').click();
  await tick();
  assert.equal(fetchCalls.length, 0, 'unknown 态测试连接零外发（typed/saved key 不出站）');
  assert.match(root.textContent, /私密状态未确认，暂停测试连接/);
  assert.match(root.textContent, /没有发出请求/);
  settings.destroy();
});

test('R10-3 私密 unknown 态：模型发现零调用、明说状态未确认', async () => {
  const cfg = {
    base: 'https://api.minimax.cn/anthropic', key: 'minimax-saved-key-aaaa1',
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  };
  const llm = fakeLlm({ ...cfg }, { privateModeUnknown: true });
  const { root, settings } = mountMe({ llm });
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, 'unknown 态发现零调用');
  assert.match(root.textContent, /私密状态未确认，暂停拉取模型列表/);
  root.querySelector('.settings__model-refresh')?.click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, 'unknown 态手动刷新同样零发现');
  settings.destroy();
});

test('R10-3 备份帽统一 16MiB：17MiB 粘贴拒绝、多字节按 UTF-8 字节拒绝、文案 16MB', async () => {
  const previewCalls = [];
  const memory = {
    exportBackup: () => '{"kind":"sa-memory-backup","schema":2}',
    previewBackup(text) {
      previewCalls.push(text);
      return {
        kind: 'sa-memory-backup', schema: 2, exported_at: Date.now(),
        counts: {
          items: 0, tombstones: 0, edges: 0, active: 0, candidate: 0,
          expiredOrSuperseded: 0, invalid: 0,
        },
        checksumOk: true,
      };
    },
    importBackup: () => ({ added: 0, skipped: 0, tombstoned: 0, rejected: 0 }),
  };
  const { root, settings } = mountMe({
    memory, backupEnv: { capacitor: null, navigator: {} },
  });
  assert.match(root.textContent, /粘贴上限 16MB/, '文案与入境帽统一 16MB');
  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  // 17MiB ASCII：旧 20MB UI 帽放行、storage 16MiB 拒绝——现 UI 先拒
  paste.value = 'x'.repeat(17 * 1024 * 1024);
  btnByText(root, '解析并预览').click();
  await tick(80);
  assert.match(root.textContent, /超过 16MB 上限/);
  assert.equal(previewCalls.length, 0, '超帽不进引擎预览解析');
  // 6M 汉字 = 18MB UTF-8 字节、字符数远低于帽：按字节拒绝
  paste.value = '汉'.repeat(6 * 1024 * 1024);
  btnByText(root, '解析并预览').click();
  await tick(80);
  assert.match(root.textContent, /超过 16MB 上限/);
  assert.equal(previewCalls.length, 0, '多字节超帽同样不进解析');
  settings.destroy();
});
