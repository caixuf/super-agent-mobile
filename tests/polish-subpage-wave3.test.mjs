// 子界面精致化 v2 波3返工回归（2026-12-31，波2评审 UI7.8/体验8.4）：
// toast 不截断不串页 / 日程砍仪表盘 / 记忆计数一行 / 朋友圈封面贴边
// 不同图无兜底字 / 横幅子页隐藏 / 生成页 CTA 吸底声音折叠 /
// iOS 微信细节；主界面消息列表零覆盖。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(rootDir, p), 'utf8');
const css = read('src/components/subpage-polish.css');
const wave3 = css.slice(css.indexOf('波3返工')).replace(/\/\*[\s\S]*?\*\//g, '');

test('波3静态闸：iOS细节+贴边+吸底，主界面零覆盖', () => {
  assert.doesNotMatch(wave3, /\.home-row(?![\w-])|#screen-home/, '不碰消息列表');
  assert.doesNotMatch(wave3, /#[0-9a-fA-F]{3,8}\b|data-theme/, '颜色全 token');
  assert.match(wave3, /#phone>main#screen-moments\{padding:0/);
  assert.match(wave3, /\.moments-cover\{height:260px;margin:0/);
  assert.match(wave3, /\.moments-act\{min-height:44px[^}]*100% 36px no-repeat/);
  assert.match(wave3, /\.tasks__item\{min-height:56px;padding:8px 16px/);
  assert.match(wave3, /\.mem-item\{[^}]*border-radius:0/);
  assert.match(wave3, /\.avatar-picker__create-actions\{position:sticky;bottom:0/);
  assert.match(wave3, /\.phone\.is-subview \.app-shell__tabbar\{display:none\}/);
  assert.match(wave3, /min-height:calc\(var\(--safe-t\) \+ 44px\)/);
  const states = read('src/components/states.css');
  assert.match(states, /\.states-toast__msg\{[^}]*flex:1 1 auto;min-width:0;white-space:normal;overflow-wrap:anywhere/,
    'toast 可换行不截断');
  assert.match(states, /\.states-toasts\{[^}]*top:calc\(var\(--safe-t,0px\) \+ 56px\);bottom:auto/,
    'toast 顶部落位不遮底部操作行');
});

test('日程：无进度卡/保存墙/镜像区（波5 单列表），工程词不上表面', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([
    { id: 't1', t: '18:30', b: '健身', s: '', done: false, date: '2099-01-01' },
  ]));
  const { mountTasks } = await import('../src/components/tasks.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountTasks(root, { counts: { memoryCandidate: 0 }, syncConfigured: false, onGoto() {}, onCountsChange() {} });
  assert.match(root.textContent, /健身/);
  assert.equal(root.querySelector('.tasks__progress'), null);
  assert.equal(root.querySelector('.tasks__save-note'), null);
  assert.equal(root.querySelector('.tasks__need'), null, '波5：镜像区整区删除，只留单列表');
  assert.doesNotMatch(root.textContent, /本地|主机|杀进程|未接入|今日进度|暂时没有需要你/);
  h.destroy();
});

test('记忆：计数一行，无健康度仪表盘与说明墙', async () => {
  const { mountMemoryHealth } = await import('../src/components/memory-health.js');
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const h = mountMemoryHealth(root, {
    stats: { active: 12, candidate: 1, tombstones: 3, bytes: 4096 },
    embed: { ready: true }, docCount: 2, lastUpdated: Date.now(),
  });
  assert.match(root.textContent, /已记住 12 条 · 文档 2 条/);
  assert.doesNotMatch(root.textContent, /待确认/, '波5：计数只留一处，待确认数在分段器徽标');
  assert.doesNotMatch(root.textContent, /健康度|本地|占用|已忘掉/);
  assert.equal(root.querySelectorAll('p').length, 1, '只一行');
  h.destroy();
});

test('朋友圈：无兜底表面字，封面与帖图不同图', async () => {
  const { mountMoments } = await import('../src/components/moments.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const post = {
    id: 'p1', personaId: 'xiaotao', text: '今天的云很好看', createdAt: Date.now(),
    textSource: 'fallback', image: 'assets/hero.jpg', imageStatus: 'fallback',
    liked: false, comments: [{ author: 'her', text: '想你了', source: 'fallback' }],
  };
  const h = mountMoments(root, {
    theme: 'xiaotao', userName: '老李',
    assistant: { name: '小桃', src: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg', presetId: 'xiaotao' },
    personaMap: { xiaotao: { name: '小桃', avatarSrc: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg' } },
    moments: { snapshot: () => ({ posts: [post], auto: true }), maybeAuto() {}, markSeen() {} },
    toast() {}, onCountsChange() {},
  });
  assert.doesNotMatch(root.textContent, /离线兜底|预设图/);
  // 波5 修复：封面归属定版为「我」——无脸渐变真出血，不再借她的
  // hero 图压我的名牌（两席硬伤：封面身份错位+图源白边假出血）
  assert.ok(root.querySelector('.moments-cover__art'), '封面无脸渐变');
  assert.equal(root.querySelector('.moments-cover__hero'), null, '封面不借她的脸');
  assert.equal(root.querySelector('.moments-post__photo'), null,
    '波5：帖图与封面同图时纯文字，不凑同脸三连');
  h.destroy();
});

test('toast 换页清 + 横幅子页隐藏 + 子页收底栏', async () => {
  const states = await import('../src/components/states.js');
  const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
  document.body.replaceChildren();
  dom.localStorage.clear();
  const phone = buildPhone(document);
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true, llmConfigured: false,
    llmSavedConfigured: false, privateMode: false, modelName: null,
    embed: { ready: true }, syncConfigured: false, writePause: null,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  const shell = mountAppShell(phone, { store });
  const bar = phone.querySelector('.app-shell__modebar');
  assert.equal(bar.hidden, false, '消息页横幅显示');
  states.toast('旧页的提示');
  assert.equal(document.body.querySelectorAll('.states-toast').length, 1);
  shell.navigate('moments');
  assert.equal(bar.hidden, true, '朋友圈子页横幅隐藏');
  assert.equal(document.body.querySelectorAll('.states-toast').length, 0, '换页清 toast 不串页');
  shell.navigate('avatar');
  document.dispatchEvent({ type: 'sa:subview', detail: { title: '描述生成新朋友' } });
  assert.equal(phone.classList.contains('is-subview'), true, '子页收底栏类');
  assert.equal(bar.hidden, true, '生成子页横幅隐藏');
  document.dispatchEvent({ type: 'sa:subview', detail: { title: null } });
  shell.destroy();
});
