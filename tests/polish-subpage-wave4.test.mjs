// 子界面波4 P0 回归（2026-12-31，iOS 微信狠评 UI6.2/体验6.8）：
// 灰底白面基线 / 操作收进「··」菜单 / 红色收敛；主界面零覆盖。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(rootDir, p), 'utf8');
const css = read('src/components/subpage-polish.css');
const wave4 = css.slice(css.indexOf('子界面波4 P0')).replace(/\/\*[\s\S]*?\*\//g, '');

test('波4静态闸：微信基线 token + 行高56 + 红色收敛，主界面零覆盖', () => {
  assert.doesNotMatch(wave4, /\.home-row(?![\w-])|#screen-home|message-bubble/, '不碰主界面/气泡');
  assert.doesNotMatch(wave4, /#[0-9a-fA-F]{3,8}\b|data-theme/, '颜色全 token');
  const tokens = read('src/styles/tokens.css');
  assert.match(tokens, /--wx-bg: #ededed/, '子界面灰底 #EDEDED');
  assert.match(tokens, /--wx-link: #576b95/, '朋友圈昵称微信蓝灰');
  assert.match(wave4, /--bg:var\(--wx-bg\)/, '子屏画布重映射灰底');
  assert.match(wave4, /min-height:calc\(var\(--safe-t\) \+ 44px\)/, '导航栏 44');
  assert.match(wave4, /\.settings__me \.settings__entry-row[^}]*min-height:56px/, '行高收敛 56');
  assert.match(wave4, /font-size:13px;color:var\(--wx-gray\)/, '次级 13 灰');
  assert.match(wave4, /\.tasks__badge\{background:var\(--accent\)/, '徽标去红改桃色');
  assert.match(wave4, /\.avatar-picker__delete-friend\{color:var\(--text\)/, '常驻删除字去红');
  assert.match(wave4, /\.moments-menu\{[^}]*background:var\(--wx-menu-bg\)/, '朋友圈深色浮层');
});

test('日程：编辑/删除收进「··」，点开真能删、点外收起', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([
    { id: 't1', t: '18:30', b: '健身', s: '', done: false, date: '2099-01-01' },
  ]));
  const { mountTasks } = await import('../src/components/tasks.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountTasks(root, { counts: { memoryCandidate: 0 }, syncConfigured: false, onGoto() {}, onCountsChange() {} });
  assert.equal(root.querySelector('[data-act="delete"]'), null, '删除不常驻外露');
  assert.equal(root.querySelector('[data-act="edit"]'), null, '编辑不常驻外露');
  root.querySelector('[data-act="menu"]').click();
  assert.ok(root.querySelector('.tasks__menu'), '点「··」出菜单');
  assert.ok(root.querySelector('[data-act="edit"]') && root.querySelector('[data-act="delete"]'));
  root.querySelector('.tasks__head').click();
  assert.equal(root.querySelector('.tasks__menu'), null, '点菜单外收起');
  root.querySelector('[data-act="menu"]').click();
  root.querySelector('[data-act="delete"]').click();
  assert.equal(JSON.parse(dom.localStorage.getItem('sa_tasks_v1')||'[]').length,0,'菜单删除真生效');
  assert.equal(root.querySelector('.tasks__undo').hidden, false, '删除可撤销');
  h.destroy();
});

test('记忆：纠正/忘掉收进「··」，确认态仍红（破坏性确认）', async () => {
  const { mountMemoryItem } = await import('../src/components/memory-item.js');
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  let forgot = null;
  const item = {
    id: 'i1', text: '妈妈生日是3月5号', kind: 'event', source: '手动',
    status: 'active', created: Date.now(), updated: Date.now(), hits: 0,
  };
  const h = mountMemoryItem(root, { item, mode: 'active', onForget: (id) => { forgot = id; return true; } });
  const btnTexts = [...root.querySelectorAll('button')].map((b) => b.textContent);
  assert.ok(!btnTexts.includes('纠正') && !btnTexts.includes('忘掉'), '纠正/忘掉不常驻外露');
  root.querySelector('[data-op="menu"]').click();
  assert.ok(root.querySelector('.mem-item__menu'), '点「··」出菜单');
  root.querySelector('[data-op="forget"]').click();
  assert.match(root.textContent, /确认忘掉/, '忘掉先进确认态');
  assert.ok(root.querySelector('.mem-item__btn--danger'), '确认态保留红色');
  [...root.querySelectorAll('button')].find((b) => b.textContent === '确认忘掉').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(forgot, 'i1');
  h.destroy();
});

test('朋友圈：赞/评论收进「··」浮层，点赞真生效', async () => {
  const { mountMoments } = await import('../src/components/moments.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  let liked = false;
  const post = {
    id: 'p1', personaId: 'xiaotao', text: '今天的云很好看', createdAt: Date.now(),
    image: '', liked: false, comments: [],
  };
  const h = mountMoments(root, {
    theme: 'xiaotao', userName: '老李',
    assistant: { name: '小桃', src: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg', presetId: 'xiaotao' },
    personaMap: { xiaotao: { name: '小桃', avatarSrc: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg' } },
    moments: {
      snapshot: () => ({ posts: [{ ...post, liked }], auto: true }),
      maybeAuto() {}, markSeen() {},
      toggleLike: () => { liked = !liked; return { ok: true, gained: liked }; },
    },
    toast() {}, onCountsChange() {},
  });
  assert.equal(root.querySelector('[data-action="like"]'), null, '赞不常驻外露');
  assert.equal(root.querySelector('[data-action="comment-open"]'), null, '评论不常驻外露');
  root.querySelector('[data-action="menu"]').click();
  assert.ok(root.querySelector('.moments-menu'), '点「··」出浮层');
  root.querySelector('[data-action="like"]').click();
  assert.equal(liked, true, '浮层点赞真生效');
  assert.equal(root.querySelector('.moments-menu'), null, '点赞后浮层收起');
  h.destroy();
});
