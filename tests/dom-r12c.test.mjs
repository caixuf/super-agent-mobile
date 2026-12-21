// R12 修复线 3（体验 P3 一件）回归：
// 短 key 自动路（改 key 防抖分支不走 runDiscovery）此前只出
// 字段级错误，面板 meta 仍挂「刚拉到的列表」无 stale 标注，
// 与 R11 已修的刷新路就近口径不一致。修：短 key 反馈一处
// 收口（syncShortKeyFeedback），自动/刷新/点供应商三路同走；
// 零出站不变，粘全后自动路恢复拉取、meta 回刚拉到、stale 清。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
// 防抖 900ms（settings-provider key input handler），等满再断言
const debounce = () => tick(1050);
function freshRoot(id = 'screen-me') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}

const CFG = {
  base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
  model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
};
function mountMe(llm) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, llm,
    sync: { cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; } },
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  return { root, settings };
}
const countingLlm = ({ cached = true } = {}) => ({
  cfg: { ...CFG }, privateMode: false, discoverCalls: [],
  save(c) { this.cfg = { ...this.cfg, ...c }; },
  clear() {}, setPrivateMode() {},
  cachedModels: () => (cached ? {
    models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-coder'],
    fetchedAt: Date.now() - 60000, stale: false,
  } : null),
  async discoverModels(args) {
    this.discoverCalls.push(args);
    return {
      models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-coder'],
      fetchedAt: Date.now(), fromCache: false,
      stale: false, defaultModel: 'deepseek-chat', defaultReason: 'current',
    };
  },
});
const keyInputOf = (root) => root.querySelectorAll('.prim-field__input')
  .find((i) => i.id.endsWith('-llm-key'));
const metaOf = (root) => root.querySelector('.settings__model-meta').textContent;
const staleOf = (root) => /settings__model-list--stale/
  .test(root.querySelector('.settings__model-list').className);

// 前置态（评审复现）：长 key 真拉一次，meta 挂「刚拉到的列表」
async function mountWithFreshList() {
  const llm = countingLlm();
  const { root, settings } = mountMe(llm);
  const keyInput = keyInputOf(root);
  keyInput.value = 'sk-long-enough-key';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 1, '长 key 刷新真出站');
  assert.match(metaOf(root), /刚拉到的列表（.*共 3 个）/, '前置态 meta 为刚拉到');
  assert.equal(staleOf(root), false, '前置态无 stale');
  return { llm, root, settings, keyInput };
}
function assertShortKeyCalibre(root, llm, path) {
  assert.equal(llm.discoverCalls.length, 1, `${path}路短 key 零出站`);
  assert.equal(metaOf(root), 'key 太短，这次没拉新列表，列表还是上次拉到的。',
    `${path}路 meta 同步明说没拉新列表（不挂刚拉到）`);
  assert.doesNotMatch(metaOf(root), /多半没粘全|不到 8 位/,
    `${path}路 meta 不复读字段级文案`);
  assert.match(root.textContent,
    /这个 key 太短了（不到 8 位），多半没粘全；粘全后会自动拉模型列表。/,
    `${path}路字段级人话在场`);
  assert.equal(staleOf(root), true, `${path}路旧列表 stale 标注`);
  assert.equal(root.querySelectorAll('.settings__model-btn').length, 3,
    `${path}路旧列表保留可点选`);
  assert.equal(root.querySelector('.settings__model-panel').hidden, false,
    `${path}路面板保持展示`);
}

test('R12C 短 key 三路口径一致：自动防抖/刷新/点供应商 meta+stale+零出站', async () => {
  // 自动路：改短 key 等防抖，不点任何按钮（R12 P3 本体）
  {
    const { llm, root, settings, keyInput } = await mountWithFreshList();
    keyInput.value = 'abc';
    dom.fire(keyInput, 'input');
    await debounce();
    assertShortKeyCalibre(root, llm, '自动');
    settings.destroy();
  }
  // 刷新路：改短 key 点「刷新列表」（R11 P3-2 口径不回退）
  {
    const { llm, root, settings, keyInput } = await mountWithFreshList();
    keyInput.value = 'abc';
    dom.fire(keyInput, 'input');
    root.querySelector('.settings__model-refresh').click();
    await tick();
    assertShortKeyCalibre(root, llm, '刷新');
    settings.destroy();
  }
  // 点供应商路：短 key 在框时点本家供应商按钮
  {
    const { llm, root, settings, keyInput } = await mountWithFreshList();
    keyInput.value = 'abc';
    dom.fire(keyInput, 'input');
    root.querySelector('[data-provider-id="deepseek"]').click();
    await tick();
    assertShortKeyCalibre(root, llm, '点供应商');
    settings.destroy();
  }
});

test('R12C 自动路粘全恢复 + 删空不挂短 key meta', async () => {
  const { llm, root, settings, keyInput } = await mountWithFreshList();
  // 改短 key 自动路被闸
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  await debounce();
  assertShortKeyCalibre(root, llm, '自动');
  // 粘全：防抖后自动拉取恢复，meta 回刚拉到、stale/字段错清
  keyInput.value = 'sk-long-enough-key-2';
  dom.fire(keyInput, 'input');
  await debounce();
  assert.equal(llm.discoverCalls.length, 2, '粘全后自动路真出站');
  assert.equal(llm.discoverCalls[1].key, 'sk-long-enough-key-2');
  assert.match(metaOf(root), /刚拉到的列表（.*共 3 个）/, '恢复后 meta 回刚拉到');
  assert.equal(staleOf(root), false, '恢复后 stale 标注清除');
  assert.doesNotMatch(root.textContent, /这个 key 太短了/, '恢复后字段级错误清除');
  // 再改短被闸后删空：meta 不再挂「key 太短」与空框矛盾，
  // 旧列表 stale 保留、零出站
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  await debounce();
  assert.equal(metaOf(root), 'key 太短，这次没拉新列表，列表还是上次拉到的。');
  keyInput.value = '';
  dom.fire(keyInput, 'input');
  await debounce();
  assert.equal(llm.discoverCalls.length, 2, '删空零出站（不拿已存 key 自动拉）');
  assert.doesNotMatch(metaOf(root), /key 太短/, '删空后 meta 不挂短 key 表述');
  assert.match(metaOf(root), /列表还是上次拉到的/, '删空后仍明说列表是上次的');
  assert.equal(staleOf(root), true, '删空后 stale 标注保留');
  assert.doesNotMatch(root.textContent, /这个 key 太短了/, '删空后字段级错误清除');
  settings.destroy();
});

test('R12C 自动路短 key 无旧列表：不硬弹面板、零出站、字段级明说', async () => {
  const llm = countingLlm({ cached: false });
  const { root, settings } = mountMe(llm);
  const keyInput = keyInputOf(root);
  const panel = root.querySelector('.settings__model-panel');
  assert.equal(panel.hidden, true, '无缓存面板初始收起');
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  await debounce();
  assert.equal(llm.discoverCalls.length, 0, '自动路短 key 零出站');
  assert.match(root.textContent, /这个 key 太短了（不到 8 位）/,
    '字段级明说（无面板时唯一反馈不缺席）');
  assert.equal(panel.hidden, true, '无旧列表不为一句 meta 硬弹空面板');
  assert.doesNotMatch(metaOf(root), /刚拉到|还是上次/, 'meta 不冒充已拉到/旧列表');
  settings.destroy();
});
