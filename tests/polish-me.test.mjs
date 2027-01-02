// polish-me 回归（2026-12-22「我的界面太长」）：首屏只留头像昵称/
// 亲密度/核心入口（形象·朋友圈·记忆·设置），技术内容全收二级页，
// 正常态零技术提醒，异常一条人话细提示直达处理页；三行 append
// 互相搬节点摊开整页的根因不回潮（root.append 单次装配静态闸）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const fakeSync = () => ({ cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; } });
function fakeLlm(cfg, extra = {}) {
  return {
    cfg, privateMode: false,
    save(c) { this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
    setMemoryAutoRemember() {},
    cachedModels: () => null,
    async discoverModels() { return { models: [], fetchedAt: Date.now() }; },
    ...extra,
  };
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const CONFIGURED = {
  base: 'https://api.example.com/v1', key: 'saved-key-123456',
  model: 'mock-1', protocol: 'openai',
};
function mountMe({ llm, onGoto } = {}) {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  const root = document.querySelector('#screen-me');
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, onGoto,
    llm: llm || fakeLlm({ ...CONFIGURED }), sync: fakeSync(),
    counts: { memoryActive: 12, memoryCandidate: 2, tasksOpen: 0, needYou: 0 },
    storage: { total: 1024, parts: [{ label: '记忆库', bytes: 1024 }] },
  });
  return { root, settings };
}
const visibleViews = (root) => root.querySelectorAll('.settings__view')
  .filter((v) => !v.hidden).map((v) => v.getAttribute('aria-label'));
const visibleSubpage = (root) => root.querySelectorAll('.settings__subpage')
  .find((v) => !v.hidden);
const entryByTitle = (root, title) => root.querySelectorAll('.settings__entry-row')
  .filter((b) => !b.closest('.settings__view')?.hidden)
  .find((b) => b.querySelector('.settings__entry-title')?.textContent === title);

test('我的表面微信式：资料行+六入口分组，亲密度不上表面', () => {
  const { root, settings } = mountMe();
  assert.deepEqual(visibleViews(root), ['我的'], '只首屏可见，技术页全 hidden');
  const me = root.querySelector('.settings__me');
  const titles = me.querySelectorAll('.settings__entry-row .settings__entry-title')
    .map((e) => e.textContent);
  assert.deepEqual(titles, ['服务', '朋友圈', '收藏', '贴身秘书', '状态与快捷提问', '设置']);
  assert.equal(me.querySelector('.settings__intimacy'), null, '亲密度不许上我的表面');
  assert.doesNotMatch(me.textContent, /亲密度|心动|专属/);
  assert.equal(me.querySelector('.settings__alert-line'), null,
    '异常提示只留壳 modeBar 一处，我的表面不叠横幅');
  assert.doesNotMatch(me.textContent, /供应商|API Key|主动惦记|系统提示词/,
    '技术细节不进我的表面');
  assert.equal(root.querySelectorAll('.settings__me .settings__card').length, 0,
    '首屏无技术卡片');
  settings.destroy();
});

test('核心入口 goto：朋友圈/收藏/秘书走路由，设置进二级页再进详情', async () => {
  const routes = [];
  const { root, settings } = mountMe({ onGoto: (r) => routes.push(r) });
  entryByTitle(root, '朋友圈').click();
  entryByTitle(root, '收藏').click();
  entryByTitle(root, '贴身秘书').click();
  assert.deepEqual(routes, ['moments', 'memory', 'secretary']);
  entryByTitle(root, '设置').click();
  assert.deepEqual(visibleViews(root), ['设置']);
  const setTitles = root.querySelectorAll('.settings__settings-page .settings__entry-title')
    .map((e) => e.textContent);
  assert.deepEqual(setTitles, ['账号与安全', '新消息通知', '陪伴设置', '声音',
    '她的心情', '外观', 'App 图标', '模型 API', '本地模型', '联网搜索', '连接主机',
    '操控手机', '数据与私密', '本地数据', '系统提示词', '关于小桃']);
  // 本地模型下载入口：二级页双档目录+离线兜底口径（无桥明说 App 内下载）
  entryByTitle(root, '本地模型').click();
  assert.deepEqual(visibleViews(root), ['本地模型']);
  assert.match(visibleSubpage(root).textContent, /离线兜底/);
  assert.match(visibleSubpage(root).textContent, /Gemma 3 1B/);
  document.dispatchEvent({ type: 'sa:subview-back' });
  assert.deepEqual(visibleViews(root), ['设置']);
  entryByTitle(root, '模型 API').click();
  assert.deepEqual(visibleViews(root), ['模型 API']);
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick(30);
  assert.match(visibleSubpage(root).textContent,
    /key 只存这台手机/, '供应商表单只在模型详情页');
  // 返回链：供应商详情 → 模型 API → 设置 → 我的
  document.dispatchEvent({ type: 'sa:subview-back' });
  assert.deepEqual(visibleViews(root), ['模型 API']);
  document.dispatchEvent({ type: 'sa:subview-back' });
  assert.deepEqual(visibleViews(root), ['设置']);
  document.dispatchEvent({ type: 'sa:subview-back' });
  assert.deepEqual(visibleViews(root), ['我的']);
  settings.destroy();
});

test('异常提示只留壳一处：我的表面无横幅，设置内可直达处理页', () => {
  const unconfigured = mountMe({ llm: fakeLlm({}) });
  assert.equal(unconfigured.root.querySelector('.settings__me .settings__alert-line'), null,
    '未配模型也不在我的表面叠横幅（壳 modeBar 单行提示）');
  entryByTitle(unconfigured.root, '设置').click();
  entryByTitle(unconfigured.root, '模型 API').click();
  assert.deepEqual(visibleViews(unconfigured.root), ['模型 API']);
  unconfigured.settings.destroy();
});

test('根因静态闸：root 单次装配、无折叠组摊开、二级页 CSS 去面板化', () => {
  const js = readFileSync(join(rootDir, 'src/components/settings.js'), 'utf8');
  assert.equal((js.match(/root\.append\(/g) || []).length, 1,
    'root.append 只许一次（多次 append 互相搬节点=整页摊开根因）');
  assert.doesNotMatch(js, /foldGroup|settings__fold-toggle/);
  const css = readFileSync(join(rootDir, 'src/components/settings.css'), 'utf8');
  assert.match(css, /\.settings__view\[hidden\] \{ display: none !important; \}/);
  assert.match(css, /\.settings__page-body \.settings__card \{[^}]*border: 0/);
  assert.match(css, /\.settings__entry-row \{[^}]*min-height: 4rem/);
});
