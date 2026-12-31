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

test('我的表面微信式：资料行+九入口分组，亲密度不上表面', () => {
  const { root, settings } = mountMe();
  assert.deepEqual(visibleViews(root), ['我的'], '只首屏可见，技术页全 hidden');
  const me = root.querySelector('.settings__me');
  const titles = me.querySelectorAll('.settings__entry-row .settings__entry-title')
    .map((e) => e.textContent);
  assert.deepEqual(titles, ['好友', '好友动态', '贴身秘书', '连接主机', '模型 API', '深色模式', '数据与私密', '设置', '关于小桃']);
  assert.equal(me.querySelector('.settings__intimacy'), null, '亲密度不许上我的表面');
  assert.doesNotMatch(me.textContent, /亲密度|心动|专属/);
  assert.equal(me.querySelector('.settings__alert-line').hidden, true,
    '模型已配+非私密=正常态，异常提示零占屏');
  assert.doesNotMatch(me.textContent, /供应商|API Key|主动惦记|系统提示词/,
    '技术细节不进我的表面');
  assert.equal(root.querySelectorAll('.settings__me .settings__card').length, 0,
    '首屏无技术卡片');
  settings.destroy();
});

test('核心入口 goto：好友/动态/秘书走路由，设置进二级页再进详情', () => {
  const routes = [];
  const { root, settings } = mountMe({ onGoto: (r) => routes.push(r) });
  entryByTitle(root, '好友').click();
  entryByTitle(root, '好友动态').click();
  entryByTitle(root, '贴身秘书').click();
  assert.deepEqual(routes, ['avatar', 'moments', 'secretary']);
  entryByTitle(root, '设置').click();
  assert.deepEqual(visibleViews(root), ['设置']);
  const setTitles = root.querySelectorAll('.settings__settings-page .settings__entry-title')
    .map((e) => e.textContent);
  assert.deepEqual(setTitles, ['账号与资料', '陪伴设置', '通知', '深色模式', '主题皮肤',
    '声音', '模型 API', '连接主机', '数据与私密', '检查更新', '关于小桃', '本地模型',
    '贴身秘书与权限', '操控手机', '她的心情', 'App 图标', '系统提示词', '本地数据']);
  // 本地模型下载入口：二级页双档目录+离线兜底口径（无桥明说 App 内下载）
  entryByTitle(root, '本地模型').click();
  assert.deepEqual(visibleViews(root), ['本地模型']);
  assert.match(visibleSubpage(root).textContent, /离线兜底/);
  assert.match(visibleSubpage(root).textContent, /Gemma 3 1B/);
  visibleSubpage(root).querySelector('.settings__page-back').click();
  assert.deepEqual(visibleViews(root), ['设置']);
  entryByTitle(root, '模型 API').click();
  assert.deepEqual(visibleViews(root), ['模型 API']);
  assert.match(visibleSubpage(root).textContent,
    /用自己的模型 API/, '供应商表单只在模型详情页');
  // 返回链：详情 → 设置 → 我的
  visibleSubpage(root).querySelector('.settings__page-back').click();
  assert.deepEqual(visibleViews(root), ['设置']);
  root.querySelector('.settings__settings-page .settings__page-back').click();
  assert.deepEqual(visibleViews(root), ['我的']);
  settings.destroy();
});

test('异常细提示：未配模型/私密暂停各一条人话直达处理页', () => {
  const unconfigured = mountMe({ llm: fakeLlm({}) });
  let alert = unconfigured.root.querySelector('.settings__alert-line');
  assert.equal(alert.hidden, false);
  assert.match(alert.textContent, /模型还没配好 · 点这里陪我配好/);
  alert.click();
  assert.deepEqual(visibleViews(unconfigured.root), ['模型 API']);
  visibleSubpage(unconfigured.root).querySelector('.settings__page-back').click();
  assert.deepEqual(visibleViews(unconfigured.root), ['我的'],
    '异常提示直达的详情页返回首屏，不绕设置菜单');
  unconfigured.settings.destroy();

  const priv = mountMe({ llm: fakeLlm({ ...CONFIGURED }, { privateMode: true }) });
  alert = priv.root.querySelector('.settings__alert-line');
  assert.equal(alert.hidden, false);
  assert.match(alert.textContent, /私密模式开着/);
  alert.click();
  assert.deepEqual(visibleViews(priv.root), ['数据与私密']);
  priv.settings.destroy();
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
