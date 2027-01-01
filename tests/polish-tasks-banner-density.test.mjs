// 小桃优化回归（2026-12-31）：日程界面精致化（藏二级保留）+
// 模型横幅常驻去重（只留壳 modeBar 一处、点按深链子页）+
// 消息列表密度收档（行 64px/头像 46px 定版）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAppShell, createStore, ROUTES } = await import('../src/components/app-shell.js');
const { mountSettings } = await import('../src/components/settings.js');

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(rootDir, p), 'utf8');

function freshPhone() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  dom.localStorage.clear();
  delete globalThis.__saPendingMeView;
  return buildPhone(document);
}
const makeStore = (patch = {}) => createStore({
  route: 'home', theme: 'xiaotao', online: true,
  llmConfigured: false, llmSavedConfigured: false, privateMode: false,
  modelName: null, embed: { ready: true, error: null },
  syncConfigured: false, connectState: 'unpaired', hostPending: 0,
  writePause: null,
  counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  chatBusy: false, ...patch,
});
const fakeSync = () => ({ cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; } });
const fakeLlm = () => ({
  cfg: {}, privateMode: false,
  save(c) { this.cfg = { ...this.cfg, ...c }; },
  clear() { this.cfg = {}; },
  setPrivateMode() {}, setMemoryAutoRemember() {},
  cachedModels: () => null,
  async discoverModels() { return { models: [], fetchedAt: Date.now() }; },
});
const visibleViews = (root) => root.querySelectorAll('.settings__view')
  .filter((v) => !v.hidden).map((v) => v.getAttribute('aria-label'));

test('日程藏二级保留：不进底栏四 tab，入口仍是服务行/发现', () => {
  const tabs = ROUTES.filter((r) => !r.secondary).map((r) => r.key);
  assert.deepEqual(tabs, ['home', 'avatar', 'discover', 'me']);
  assert.equal(ROUTES.find((r) => r.key === 'tasks').secondary, true);
});

test('模型横幅常驻去重：只有壳 modeBar 一处，聊天/我页无第二条', () => {
  const settingsJs = read('src/components/settings.js');
  const chatJs = read('src/components/chat-stream.js');
  assert.doesNotMatch(settingsJs, /settings__alert-line|alertLine/,
    '我页同文案横幅死代码已删');
  assert.doesNotMatch(chatJs, /chat-stream__guide|renderGuide/,
    '聊天面引导卡死代码已删');
  assert.doesNotMatch(read('src/components/settings.css'), /alert-line/);
  assert.doesNotMatch(read('src/components/chat-stream.css'), /guide-card|guide-cta/);
  // 文案真源只在壳一处（发送回执/空态人话不算横幅，不在此闸）
  const shellJs = read('src/components/app-shell.js');
  assert.match(shellJs, /还没配模型，配好就能聊天 · 点这里陪我配好/);
  assert.doesNotMatch(settingsJs, /还没配模型，配好就能聊天 · 点这里陪我配好/);
});

test('横幅点按深链：未配模型直达模型 API 子页，不落我根页', () => {
  const phone = freshPhone();
  const store = makeStore();
  const shell = mountAppShell(phone, { store });
  const settings = mountSettings(phone.querySelector('#screen-me'), {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    llm: fakeLlm(), sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
  });
  const seg = phone.querySelector('.app-shell__modebar button');
  assert.match(seg.textContent, /还没配模型/);
  dom.fire(seg, 'click', {});
  assert.equal(store.get().route, 'me');
  assert.deepEqual(visibleViews(phone.querySelector('#screen-me')), ['模型 API'],
    '横幅直达模型子页');
  assert.equal(globalThis.__saPendingMeView, undefined, 'pending 消费后清掉');
  settings.destroy();
  shell.destroy();
});

test('横幅深链懒装配：设置屏未挂时 pending 装配后消费，陈旧不劫持', () => {
  const phone = freshPhone();
  const store = makeStore({
    llmConfigured: false, llmSavedConfigured: true,
    privateMode: true, modelName: 'mock-1',
  });
  const shell = mountAppShell(phone, { store });
  const seg = phone.querySelector('.app-shell__modebar button');
  assert.match(seg.textContent, /私密模式暂停远程/);
  dom.fire(seg, 'click', {});
  assert.equal(globalThis.__saPendingMeView?.view, 'privacy',
    '未挂载时留 pending');
  const settings = mountSettings(phone.querySelector('#screen-me'), {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    llm: fakeLlm(), sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
  });
  assert.deepEqual(visibleViews(phone.querySelector('#screen-me')), ['数据与私密'],
    '装配后消费 pending 直达私密子页');
  settings.destroy();
  shell.destroy();
});

test('日程精致化静态闸：整幅白面分组/发丝线/去渐变卡与光带', () => {
  const css = read('src/components/tasks.css');
  const flat = css.slice(css.indexOf('日程精致化'));
  assert.match(flat, /#phone > main#screen-tasks\{padding:0;background:var\(--bg\)\}/);
  assert.match(flat, /\.tasks__progress,\.tasks__need,\.tasks__local,\.tasks__host,\.tasks__save-note\{[^}]*background:var\(--surface\)[^}]*box-shadow:none/);
  assert.match(flat, /\.tasks__item \+ \.tasks__item\{border-top:1px solid var\(--hairline\)\}/);
  assert.match(flat, /\.tasks__item::before\{display:none\}/, '左光带删');
  assert.match(flat, /\.tasks__head-ic\{display:none\}/, '页内大图标删（顶栏已有标题）');
  assert.match(flat, /\.tasks__add-btn\{background:var\(--accent\);box-shadow:none/);
  assert.doesNotMatch(flat, /linear-gradient|radial-gradient/, '精致化段无渐变装饰');
});

test('列表密度收档静态闸：行 64/头像 46/发丝线 74/搜索行 60', () => {
  const css = read('src/components/home.css');
  const tier = css.slice(css.indexOf('列表密度收档'));
  assert.match(tier, /\.home-row\{min-height:64px;padding:9px var\(--page-pad\)\}/);
  assert.match(tier, /\.home-row__av,\.home-row__svc\{width:46px;height:46px\}/);
  assert.match(tier, /\.home-row::after\{left:74px\}/);
  assert.match(tier, /\.home-hit\{min-height:60px/);
  assert.doesNotMatch(css, /min-height:68px/, '旧 68 档不留双份');
});
