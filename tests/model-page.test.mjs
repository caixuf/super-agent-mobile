// 模型界面重做钉子（2027-01-02，用户「模型界面好好优化一下吧，
// 现在好垃圾」）：列表页状态卡+分组行（常用/国内/国际/自定义）、
// 无「未实测」黄牌、点行进详情、保存并测试一条龙、已保存切换/
// 删除确认。数据层口径（key 绑定/发现/私密闸）由 R4-R16 旧钉子守。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';
import { readFileSync } from 'node:fs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');

function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-me');
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));

// 带 profiles 的 fake store：当前 MiniMax，另存一条 DeepSeek。
function fakeLlm({ configured = true } = {}) {
  const profiles = configured ? [
    { id: 'p-mm', label: 'MiniMax-M4', sub: 'MiniMax 国内', model: 'MiniMax-M4',
      base: 'https://api.minimax.cn/anthropic', protocol: 'anthropic',
      providerId: 'minimax-cn', hasKey: true, current: true },
    { id: 'p-ds', label: 'deepseek-flash', sub: 'DeepSeek', model: 'deepseek-flash',
      base: 'https://api.deepseek.com/anthropic', protocol: 'anthropic',
      providerId: 'deepseek', hasKey: true, current: false },
  ] : [];
  return {
    cfg: configured ? {
      base: 'https://api.minimax.cn/anthropic', key: 'saved-key-123456',
      model: 'MiniMax-M4', protocol: 'anthropic', providerId: 'minimax-cn',
    } : {},
    profiles, privateMode: false,
    switched: [], removed: [],
    save(c) { this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; this.profiles = []; },
    setPrivateMode(v) { this.privateMode = v; },
    cachedModels: () => null,
    async discoverModels() {
      return { models: ['MiniMax-M4', 'MiniMax-M3.1-Flash'], fetchedAt: Date.now(),
        fromCache: false, stale: false, defaultModel: 'MiniMax-M4', defaultReason: 'current' };
    },
    async switchProfile(id) {
      this.switched.push(id);
      const p = this.profiles.find((x) => x.id === id);
      this.profiles = this.profiles.map((x) => ({ ...x, current: x.id === id }));
      this.cfg = { ...this.cfg, base: p.base, model: p.model,
        protocol: p.protocol, providerId: p.providerId };
      return p;
    },
    async removeProfile(id) {
      this.removed.push(id);
      this.profiles = this.profiles.filter((x) => x.id !== id);
      return { removed: true };
    },
  };
}
const fakeSync = () => ({
  cfg: {}, privateMode: false,
  save(c) { this.cfg = c; }, clear() { this.cfg = {}; }, setPrivateMode() {},
});
function mount(root, llm, fetchImpl) {
  return mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, llm, sync: fakeSync(), fetchImpl,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
}

test('列表页：状态卡一眼清 + 常用/国内/国际/自定义分组行，无未实测黄牌', async () => {
  const root = freshRoot();
  const settings = mount(root, fakeLlm());
  // 状态卡：当前供应商+模型+已配置（未测不假报已连接）
  const card = root.querySelector('.settings__model-status');
  assert.match(card.textContent, /MiniMax 国内/);
  assert.match(card.textContent, /MiniMax-M4/);
  assert.match(card.textContent, /还没测试/, '未测主信号是还没测试');
  assert.doesNotMatch(card.textContent, /已连接/);
  assert.ok(btnByText(root, '测一下'), '状态卡有测试钮');
  // 分组标题与行数（16 家全在，region 归类）。作用域收模型页内：
  // 设置子页重设计后菜单/陪伴等页也有同类分组标题，同在 DOM。
  const titles = [
    ...root.querySelector('.settings__saved-models')
      .querySelectorAll('.settings__group-title'),
    ...root.querySelector('.settings__provider-list')
      .querySelectorAll('.settings__group-title'),
  ]
    .filter((e) => e.textContent !== '这家已保存的')
    .map((e) => e.textContent);
  assert.deepEqual(titles, ['常用', '国内', '国际', '自定义']);
  assert.equal(root.querySelectorAll('.settings__provider-row').length, 16);
  // 常用组三重复去重（R2）：当前在用的只在状态卡报，常用只列可切换
  const saved = root.querySelector('.settings__saved-models').querySelectorAll('.settings__saved-main');
  assert.equal(saved.length, 1);
  assert.doesNotMatch(saved[0].textContent, /当前使用|MiniMax-M4/);
  assert.match(saved[0].textContent, /deepseek-flash/);
  // 行右值：当前家打勾+当前，已保存家=保存的模型，没配=未配置（R6 UI）
  const rowVal = (id) => root.querySelector(`[data-provider-id="${id}"] .settings__provider-value`);
  assert.ok(rowVal('minimax-cn').querySelector('svg'), '当前家只打勾去重，模型名在状态卡');
  assert.equal(rowVal('minimax-cn').dataset.kind, 'current');
  assert.match(rowVal('deepseek').textContent, /deepseek-flash/);
  assert.equal(rowVal('deepseek').dataset.kind, 'saved');
  assert.equal(rowVal('openai').textContent, '未配置', '没配过的行明说未配置（R6 UI）');
  // 黄牌全清：整个列表页无「未实测」
  assert.doesNotMatch(root.querySelector('.settings__provider-list').textContent, /未实测/);
  assert.doesNotMatch(card.textContent, /未实测/);
  settings.destroy();
});

test('未配置态：状态卡明说未配置，常用组不占位', async () => {
  const root = freshRoot();
  const settings = mount(root, fakeLlm({ configured: false }));
  const card = root.querySelector('.settings__model-status');
  assert.match(card.textContent, /还没配置模型/);
  assert.doesNotMatch(card.textContent, /未配置/, '空态只说一遍，pill 不复读');
  assert.equal(root.querySelector('.settings__saved-models').hidden, true);
  const titles = root.querySelector('.settings__provider-list')
    .querySelectorAll('.settings__group-title')
    .map((e) => e.textContent);
  assert.deepEqual(titles, ['国内', '国际', '自定义']);
  settings.destroy();
});

test('点行进详情：详情头 note+实测一句，表单预填，保存并测试一条龙', async () => {
  const root = freshRoot();
  const llm = fakeLlm({ configured: false });
  const fetchCalls = [];
  const settings = mount(root, llm, async (url, init) => {
    fetchCalls.push(url);
    return { ok: true, status: 200,
      json: async () => ({ type: 'message', content: [{ type: 'text', text: 'ok' }] }) };
  });
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick();
  // 进详情子页（backTo 模型列表）
  const detail = root.querySelector('[aria-label="供应商"]')
    || root.querySelectorAll('.settings__subpage')
      .find((v) => !v.hidden && v.querySelector('.settings__provider-head'));
  assert.ok(detail && !detail.hidden, '详情子页可见');
  // R4：名字只在导航标题一遍，页头不再大字复读
  assert.equal(root.querySelector('.settings__provider-head-name'), null);
  assert.match(detail.querySelector('.settings__page-title').textContent, /DeepSeek/);
  // 说明砍半（R2）：note 首句+实测并一段，不再单独一行
  assert.match(root.querySelector('.settings__provider-head-note').textContent,
    /这家测过，填上就能用/);
  assert.equal(root.querySelector('.settings__provider-head-verified').textContent, '');
  const byId = (suf) => root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith(suf));
  assert.equal(byId('-llm-base').value, 'https://api.deepseek.com/anthropic',
    'Base URL 预设填好');
  byId('-llm-key').value = 'typed-deepseek-key-1';
  dom.fire(byId('-llm-key'), 'input');
  await tick(1000); // 防抖发现（fake discoverModels）
  assert.match(root.querySelector('.settings__model-list').textContent, /MiniMax-M4|deepseek/);
  byId('-llm-model').value = 'deepseek-flash';
  dom.fire(byId('-llm-model'), 'input');
  btnByText(root, '保存并测试').click();
  await tick(60);
  assert.equal(llm.cfg.model, 'deepseek-flash', '保存落盘');
  assert.equal(llm.cfg.key, 'typed-deepseek-key-1');
  assert.equal(fetchCalls.length, 1, '保存后自动测一次');
  assert.match(root.textContent, /连接成功|可用/, '测试结果人话反馈');
  assert.ok(!root.textContent.includes('typed-deepseek-key-1'), 'key 不进文案');
  settings.destroy();
});

test('已保存切换与删除确认：点行切换，删除先确认才删', async () => {
  const root = freshRoot();
  const llm = fakeLlm();
  const settings = mount(root, llm);
  // 切换到 DeepSeek 已保存
  root.querySelector('[data-profile-id="p-ds"]').click();
  await tick();
  assert.deepEqual(llm.switched, ['p-ds']);
  assert.match(root.querySelector('.settings__model-status').textContent, /DeepSeek/);
  // 删除 MiniMax 已保存：先出确认，不直接删
  const del = root.querySelectorAll('.settings__saved-del')[0];
  del.click();
  await tick();
  assert.deepEqual(llm.removed, [], '未确认不删');
  assert.match(root.textContent, /删掉已保存的 MiniMax-M4/);
  btnByText(root, '确认删除').click();
  await tick();
  assert.deepEqual(llm.removed, ['p-mm']);
  settings.destroy();
});

test('状态卡测一下：已配置真测并回状态，未配置进详情', async () => {
  const root = freshRoot();
  const fetchCalls = [];
  const settings = mount(root, fakeLlm(), async (url) => {
    fetchCalls.push(url);
    return { ok: true, status: 200, type: 'message',
      json: async () => ({ type: 'message', content: [{ type: 'text', text: 'ok' }] }) };
  });
  btnByText(root, '测一下').click();
  await tick(60);
  assert.equal(fetchCalls.length, 1, '状态卡测试真发一次');
  assert.match(root.querySelector('.settings__model-status').textContent, /已连接/);
  settings.destroy();

  const root2 = freshRoot();
  const settings2 = mount(root2, fakeLlm({ configured: false }),
    async () => { throw new Error('未配置不许发请求'); });
  // R3：未配置测一下直接隐藏，不给假按钮
  assert.equal(btnByText(root2, '测一下').hidden, true, '未配置测一下隐藏');
  settings2.destroy();
});

test('删除钮行尾对齐钉子 + 配色克制（设计稿 v2）', () => {
  const css = readFileSync(
    new URL('../src/components/settings.css', import.meta.url), 'utf8');
  // 悬空根因回归：JS 行类名 saved-row 必须有 flex，旧误名 saved-line 不许回潮
  assert.match(css, /\.settings__saved-row\{display:flex/);
  assert.doesNotMatch(css, /saved-line/);
  // 图标牌浅灰、当前家黑牌、主钮黑底、测一下白描边：无大块桃粉/红胶囊
  assert.doesNotMatch(css, /\.settings__provider-tile\{[^}]*accent-soft/);
  assert.match(css, /data-current="true"\] \.settings__provider-tile\{\s*background:var\(--st-text\)/);
  assert.match(css, /\.settings__model-detail \.settings__btn--primary\{\s*background:var\(--st-text\)/);
  assert.doesNotMatch(css, /\.settings__model-test-btn\{[^}]*accent-soft/);
  assert.doesNotMatch(css, /\.settings__saved-confirm\{[^}]*danger-soft/);
});
