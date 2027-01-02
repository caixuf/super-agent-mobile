// R4 修复线 N 定向测试：settings 供应商区 key 绑定接线 / 私密态挂载不炸。
// 对抗口径（评审 R4 P0/P1）：已存 MiniMax 配置点 DeepSeek 按钮不触发
// 带旧 key 的自动发现；为上一家填的 key 切家作废；私密+无本地端点
// settings 可挂载、已配置文案不说未填、关私密恢复路径可达。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');

function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-me');
}
const tick = () => new Promise((r) => setTimeout(r, 20));

function fakeLlm(cfg, { privateMode = false, cachedThrows = false } = {}) {
  return {
    cfg, privateMode,
    discoverCalls: [],
    save(c) { this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
    cachedModels() {
      if (cachedThrows) {
        const e = new Error('私密模式开着且未设置本地模型端点');
        e.kind = 'private';
        throw e;
      }
      return null;
    },
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      return {
        models: ['m-flash-1'], fetchedAt: Date.now(), fromCache: false,
        stale: false, defaultModel: 'm-flash-1', defaultReason: 'cheap',
      };
    },
  };
}
const fakeSync = () => ({
  cfg: {}, privateMode: false,
  save(c) { this.cfg = c; }, clear() { this.cfg = {}; }, setPrivateMode() {},
});
const SAVED_MM = {
  base: 'https://api.minimax.cn/anthropic', key: 'minimax-saved-key-aaaa1',
  model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
};

test('R4 P0 settings 点供应商行不带旧 key 自动发现；列表无未实测黄牌', async () => {
  const root = freshRoot();
  const llm = fakeLlm({ ...SAVED_MM });
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, llm, sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  // 2027-01-02 重做：列表行不挂「未实测」黄牌，实测状态只在
  // 供应商详情头人话一句（点 Kimi 进详情才说还没真 key 测过）。
  const kimiBtn = root.querySelector('[data-provider-id="kimi-cn"]');
  const mmBtn = root.querySelector('[data-provider-id="minimax-cn"]');
  assert.doesNotMatch(kimiBtn.textContent, /未实测/);
  assert.doesNotMatch(mmBtn.textContent, /未实测/);
  kimiBtn.click();
  await tick();
  // 说明砍半（R2）：实测状态并进 note 一段
  assert.match(root.querySelector('.settings__provider-head-note').textContent,
    /这家还没测过/);
  assert.doesNotMatch(root.querySelector('.settings__provider-list').textContent, /未实测/);
  // 点 DeepSeek：base 切过去，但不触发发现、旧 key 不出站，明说
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, '换家未填新 key 不自动发现');
  assert.match(root.textContent, /已保存的旧 key 不会发给这家/);
  assert.ok(!root.textContent.includes(SAVED_MM.key), '旧 key 不进文案');
  // 手动刷新同样明说不死按钮、不出站
  root.querySelector('.settings__model-refresh')?.click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0);
  settings.destroy();
});

test('R4 P0 为上一家填的 key 切供应商作废，不发给新家', async () => {
  const root = freshRoot();
  const llm = fakeLlm({});
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, llm, sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  const keyInput = root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith('-llm-key'));
  keyInput.value = 'typed-for-minimax-1234';
  dom.fire(keyInput, 'input');
  // 立刻切 DeepSeek（防抖未到）：typed key 清空、不发现
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick();
  assert.equal(keyInput.value, '', '上一家的 key 切家作废');
  assert.equal(llm.discoverCalls.length, 0, '作废 key 不发给新家');
  assert.match(root.textContent, /为上一家填的 key 已清空/);
  settings.destroy();
});

test('R4 P1 私密+无本地端点 settings 可挂载、文案不假报、可关私密恢复', async () => {
  const root = freshRoot();
  // cachedModels 按旧形状抛错，挂载也不许炸（两处 try/catch）
  const llm = fakeLlm({ ...SAVED_MM }, { privateMode: true, cachedThrows: true });
  let settings;
  assert.doesNotThrow(() => {
    settings = mountSettings(root, {
      theme: 'xiaotao', onThemeChange() {}, llm, sync: fakeSync(),
      privateMode: true,
      counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
      storage: { total: 0, parts: [] },
    });
  }, '私密态挂载不抛错');
  assert.match(root.textContent, /模型已配置 · 私密模式暂停远程/);
  assert.doesNotMatch(root.textContent, /未填模型 API|还没接模型 API/);
  // 点供应商按钮同样不炸
  assert.doesNotThrow(() => {
    root.querySelector('[data-provider-id="deepseek"]').click();
  });
  await tick();
  assert.equal(llm.discoverCalls.length, 0, '私密态不自动发现');
  // 关私密恢复路径可达
  const sw = root.querySelector('.settings__switch');
  sw.click();
  await tick();
  assert.equal(llm.privateMode, false, '私密可关、恢复正常');
  settings.destroy();
});
