// polish-home 第一波回归（L1-L12）：技术状态收抽屉、首屏人话细提示、
// 双档差异类、亲密度语义、今天 0 件压缩、版心/光晕/间距 CSS 静态闸。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';
const dom = installDom();
const { document } = dom;
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
const { mountHome } = await import('../src/components/home.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

test('L1 正常态无技术胶囊，语义降级不占首屏，未配模型人话细提示', () => {
  document.body.replaceChildren();
  const phone = buildPhone(document);
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true, llmConfigured: true,
    llmSavedConfigured: true, privateMode: false, modelName: 'm',
    embed: { ready: false, error: 'x' }, syncConfigured: false,
    connectState: 'unpaired', writePause: null,
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  const shell = mountAppShell(phone, { store });
  const bar = phone.querySelector('.app-shell__modebar');
  assert.equal(bar.hidden, true, '语义降级内部状态不占首屏');
  assert.match(phone.querySelector('.app-shell__drawer').textContent, /本地语义记忆/);
  store.set({ llmConfigured: false, llmSavedConfigured: false });
  assert.match(bar.textContent, /模型还没配好 · 点这里陪我配好/);
  assert.doesNotMatch(bar.textContent, /API|语义模型|关键词兜底/);
  shell.destroy();
});

test('L6/L7/L8 双档类+亲密度语义+今天0件压缩类，update 切档重渲染', () => {
  document.body.replaceChildren();
  const phone = buildPhone(document);
  const screen = phone.querySelector('#screen-home');
  const view = { levelName: '心动', score: 128, progress: 0.6, title: '桃桃的哥哥' };
  const home = mountHome(screen, {
    theme: 'xiaotao', counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
    intimacy: 'companion',
    assistant: { name: '小桃', greeting: '这么晚还不睡，是在想我吗？我也在想你。', intimacyView: view },
  });
  assert.ok(screen.classList.contains('home--companion'));
  // 用户定版：亲密度/心动不上消息列表表面（只作后台/资料页深处）
  assert.equal(screen.querySelector('.home-row__lv'), null);
  assert.doesNotMatch(screen.textContent, /心动 128/);
  assert.match(screen.textContent, /今天没有待办/, '0 件人话');
  home.update({ intimacy: 'assistant' });
  assert.ok(screen.classList.contains('home--assistant'), '切档 update 不被签名早退吞掉');
  assert.equal(screen.querySelector('.home-row__lv'), null);
  home.destroy();
});

test('L2-L5/L9/L11/L12 CSS 静态闸：版心不重叠、光晕渐隐、层级、间距、小屏', () => {
  const home = read('src/components/home.css');
  assert.match(home, /\.home-hero__text\{max-width:54%/);
  assert.match(home, /radial-gradient\(ellipse 92% 88%/);
  assert.match(home, /\.home-hero__summary\{[^}]*font-weight:650/);
  assert.match(home, /@media \(max-width:380px\) and \(max-height:700px\)/);
  const shell = read('src/components/app-shell.css');
  assert.match(shell, /\.app-shell__bow\{width:52px;height:52px;margin-top:-13px\}/);
  const chat = read('src/components/chat-stream.css');
  // 模型横幅常驻去重（2026-12-31）：聊天面引导卡已删，只留壳 modeBar
  assert.doesNotMatch(chat, /chat-stream__guide/);
  const stage = read('src/components/avatar-stage.css');
  assert.match(stage, /shape-arch \.avatar-stage__fade\{height:14%/);
});

test('朋友圈历史动态按 personaId 署名/头像/配图，当前晴晴不串小桃', async () => {
  const { mountMoments } = await import('../src/components/moments.js');
  document.body.replaceChildren();
  const phone = buildPhone(document);
  const screen = phone.querySelector('#screen-moments') || phone.querySelector('main');
  const posts = [
    { id: 'n1', personaId: 'qingchun', kind: 'daily', source: 'auto', text: '阳光正好，像你笑起来的样子。', image: 'assets/presets/qingchun-hero.jpg', createdAt: Date.now(), liked: false, comments: [] },
    { id: 'h1', personaId: 'xiaotao', kind: 'daily', source: 'auto', text: '把今天的小开心都攒起来啦。', image: '', imageRef: 'current', createdAt: Date.now() - 86400000, liked: false, comments: [{ id: 'c1', author: 'her', text: '嘿嘿，只给你看的。', at: Date.now() }] },
  ];
  const view = mountMoments(screen, {
    theme: 'xiaotao',
    assistant: { name: '晴晴', presetId: 'qingchun', src: 'assets/presets/qingchun-avatar.jpg', heroSrc: 'assets/presets/qingchun-hero.jpg', tag: '清纯日常' },
    personaMap: {
      qingchun: { name: '晴晴', avatarSrc: 'assets/presets/qingchun-avatar.jpg', heroSrc: 'assets/presets/qingchun-hero.jpg' },
      xiaotao: { name: '小桃', avatarSrc: 'assets/xiaotao-avatar.jpg', heroSrc: 'assets/xiaotao-card-crop.jpg' },
    },
    moments: { snapshot: () => ({ posts, auto: true }), maybeAuto: () => ({ ok: false }), markSeen: () => 0 },
  });
  const rows = screen.querySelectorAll('.moments-post');
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /晴晴/);
  assert.match(rows[0].querySelector('.moments-post__photo').src, /qingchun-avatar/, '帖图与封面同图时换另一张（波3）');
  assert.match(rows[1].textContent, /小桃/, '历史动态保留小桃署名');
  assert.match(rows[1].querySelector('.moments-post__ava').src, /xiaotao-avatar/);
  assert.match(rows[1].querySelector('.moments-post__photo').src, /xiaotao-card-crop/,
    '历史配图按 personaId，不借当前晴晴 hero');
  view.destroy();
});
