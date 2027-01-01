// 子界面波5 结构重做回归（2027-01-02，iOS 微信两席 UI6.6/体验6.9）：
// token 钉死 / 日程单列表+推迟 / 记忆单搜索栏+计数一处 / 通讯录摘徽标 /
// 新朋友分组列表 / 朋友圈沉浸+相机 / 红色语义 / 徽标单源 / 黑话清零。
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
const wave5 = css.slice(css.indexOf('子界面波5 结构重做')).replace(/\/\*[\s\S]*?\*\//g, '');

test('波5静态闸：token 尺度 + ··灰方块44 + 沉浸导航，主界面零覆盖', () => {
  assert.doesNotMatch(wave5, /\.home-row(?![\w-])|#screen-home|message-bubble/, '不碰主界面/气泡');
  assert.doesNotMatch(wave5, /#[0-9a-fA-F]{3,8}\b|data-theme/, '颜色全 token');
  const tokens = read('src/styles/tokens.css');
  for (const t of ['--wx-nav-h: 44px', '--wx-title-size: 17px', '--wx-row-h: 56px',
    '--wx-avatar: 40px', '--wx-hairline-w: 0.5px', '--wx-radius: 8px',
    '--wx-sub-size: 13px', '--wx-gray: #888888', '--wx-bg: #ededed']) {
    assert.ok(tokens.includes(t), `token ${t}`);
  }
  assert.match(tokens, /红色语义表/, '红色语义表写进 tokens 注释');
  assert.match(wave5, /\.tasks__menu-btn,\.mem-item__menu-btn,\.moments-dots\{[^}]*width:44px;height:44px/, '·· 热区 44');
  assert.match(wave5, /\.tasks__addbar\{[^}]*position:sticky;bottom:0/, '日程输入贴底');
  assert.match(wave5, /\.mem-panel__addbar\{[^}]*position:sticky;bottom:0/, '记忆添加贴底');
  assert.match(wave5, /\.phone\[data-route="moments"\] #topbarMount\{[^}]*position:absolute/, '朋友圈沉浸导航压封面');
  assert.match(wave5, /\.app-shell__badge,\.discover-row__dot\{background:var\(--badge-bg\)/, '徽标红语义');
  assert.match(wave5, /text-align:left/, '搜索左对齐（P2 明说）');
});

test('日程：单列表无镜像、··推迟真落盘、首次轻提示一次性', async () => {
  dom.localStorage.clear();
  const now = new Date();
  const dk = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([
    { id: 't1', t: '00:01', b: '逾期的事', s: '', done: false, date: dk(now) },
    { id: 't2', t: '23:59', b: '今晚的事', s: '', done: false, date: dk(now) },
  ]));
  const { mountTasks } = await import('../src/components/tasks.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountTasks(root, { counts: { memoryCandidate: 2 }, syncConfigured: false, onGoto() {}, onCountsChange() {} });
  assert.equal(root.querySelector('.tasks__need'), null, '镜像区已删');
  assert.equal([...root.querySelectorAll('.tasks__item-title')].filter((e) => e.textContent === '逾期的事').length, 1, '逾期条目只出现一次');
  assert.match(root.textContent, /2 条记忆待确认/, '候选入口一行保留');
  assert.ok(root.querySelector('.dots-hint'), '首次轻提示出现');
  root.querySelector('[data-act="menu"]').click();
  const labels = [...root.querySelectorAll('.tasks__menu-item')].map((e) => e.textContent);
  assert.deepEqual(labels, ['推迟 1 小时', '推迟到明天', '改时间', '删除'], '··展开含推迟/改时间');
  assert.equal(root.querySelector('.dots-hint'), null, '点开 ·· 后轻提示消失');
  root.querySelector('[data-act="postpone-tomorrow"]').click();
  const saved = JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  const tomorrow = dk(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  assert.equal(saved.find((t) => t.id === 't1').date, tomorrow, '推迟到明天真落盘');
  assert.doesNotMatch(root.textContent, /需要你/);
  h.destroy();
});

test('记忆：单搜索栏、计数一处、空状态无重复 CTA、添加贴底', async () => {
  const { mountMemoryPanel } = await import('../src/components/memory-panel.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const items = [{ id: 'i1', text: '妈妈生日是3月5号', kind: 'event', source: '手动', status: 'active', created: Date.now(), updated: Date.now(), hits: 0 }];
  const memory = {
    list: (s) => (s === 'active' ? items : []),
    stats: () => ({ active: 1, candidate: 0, tombstones: 0, bytes: 10 }),
    recall: async () => [], add: async () => null,
  };
  const h = mountMemoryPanel(root, { memory, toast() {}, onCountsChange() {} });
  assert.equal(root.querySelectorAll('form').length, 2, '只有搜索+添加两个表单');
  assert.ok(root.querySelector('.mem-panel__addbar form'), '添加在贴底栏');
  assert.equal([...root.querySelectorAll('button')].filter((b) => b.textContent === '搜索').length, 0, '无搜索 pill 表单');
  assert.equal((root.textContent.match(/已记住 1 条/g) || []).length, 1, '计数只出现一处');
  assert.doesNotMatch(root.textContent, /个人事实|显示 \d+ 条/);
  h.destroy();
  const root2 = document.createElement('main');
  document.body.replaceChildren(root2);
  const h2 = mountMemoryPanel(root2, {
    memory: { ...memory, list: () => [], stats: () => ({ active: 0, candidate: 0 }) },
    toast() {}, onCountsChange() {},
  });
  assert.match(root2.textContent, /还没有记住什么/);
  assert.equal([...root2.querySelectorAll('button')].filter((b) => b.textContent === '去记一条').length, 0, '空状态不重复 CTA');
  h2.destroy();
});

test('通讯录：无徽标、总数收尾、全字母索引、好友在册', async () => {
  dom.localStorage.clear();
  const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountAvatarPicker(root, { mode: 'assistant', onGoto() {}, onBack() {} });
  assert.equal(root.querySelectorAll('.avatar-picker__tile-badge').length, 0, '通讯录不挂徽标');
  assert.match(root.textContent, /8 位朋友/, '好友总数收尾一行');
  for (const name of ['小桃', '夜魅', '澜姐']) assert.match(root.textContent, new RegExp(name), `${name} 在册`);
  assert.equal(root.querySelectorAll('.avatar-picker__index-letter').length, 27, 'A-Z# 全索引');
  assert.match(root.textContent, /添加朋友/);
  assert.doesNotMatch(root.textContent, /新的朋友/, '与微信语义明确区分');
  h.destroy();
});

test('新朋友：无胶囊步骤条、分组列表、chip 选中态、禁用 CTA 有出路', async () => {
  dom.localStorage.clear();
  const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountAvatarPicker(root, {
    mode: 'assistant', onGoto() {}, onBack() {},
    deps: { imageGenCapability: () => ({ supported: false, reason: 'no' }) },
  });
  [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '添加朋友').click();
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes('描述生成新朋友')).click();
  assert.equal(root.querySelector('.avatar-picker__steps-row'), null, '胶囊步骤条已删');
  assert.ok(root.querySelector('.avatar-picker__form-group'), '分组列表表单');
  assert.match(root.textContent, /第 1 步 · 描述她/);
  const chip = [...root.querySelectorAll('.avatar-picker__chip')][0];
  chip.click();
  assert.equal(chip.dataset.on, 'true', 'chip 有选中态');
  assert.equal(chip.getAttribute('aria-pressed'), 'true');
  assert.equal(root.querySelector('.avatar-picker__voice-toggle-chev').textContent, '›', '声音行 chevron');
  const go = root.querySelector('.avatar-picker__gen-btn');
  assert.equal(go.disabled, true);
  assert.match(root.textContent, /还没配能生图的模型，这条路走不通。可以从相册选一张/, '禁用明说出路');
  assert.doesNotMatch(root.textContent, /生成候选|定版/);
  h.destroy();
});

test('朋友圈：相机句柄、删除进 ··、同脸不凑图、分隔线', async () => {
  const { mountMoments } = await import('../src/components/moments.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  let posted = 0; let removed = '';
  const post = { id: 'p1', personaId: 'xiaotao', text: '云很好看', createdAt: Date.now(), image: 'assets/hero.jpg', liked: false, comments: [] };
  const post2 = { ...post, id: 'p2', text: '第二条', image: '' };
  const h = mountMoments(root, {
    theme: 'xiaotao', userName: '老李',
    assistant: { name: '小桃', src: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg', presetId: 'xiaotao' },
    personaMap: { xiaotao: { name: '小桃', avatarSrc: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg' } },
    moments: {
      snapshot: () => ({ posts: [post, post2], auto: true }), maybeAuto() {}, markSeen() {},
      postNow: async () => { posted += 1; return { ok: true }; },
      remove: (id) => { removed = id; },
      toggleLike: () => ({ ok: true }),
    },
    toast() {}, onCountsChange() {}, confirmDlg: async () => true,
  });
  assert.equal(root.querySelector('.moments-post__photo'), null, '帖图与封面同图不凑');
  assert.ok(root.querySelector('.moments-cover__ava--letter'), '无用户头像用字牌不借脸');
  assert.ok(root.querySelector('.moments-hr'), '帖间分割线');
  root.querySelector('[data-action="menu"]').click();
  assert.ok(root.querySelector('[data-action="delete"]'), '删除在 ·· 里可达');
  root.querySelector('[data-action="delete"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(removed, 'p1');
  await h.postNow();
  assert.equal(posted, 1, '相机入口 postNow 真流程');
  h.destroy();
});

test('徽标单源：日程行红徽标只数逾期，与日程页口径一致', async () => {
  const { buildSystemSignals } = await import('../src/modules/friend-scope.js');
  const now = new Date(2027, 0, 2, 12, 0, 0);
  const rows = buildSystemSignals({
    now,
    tasks: [
      { b: '已逾期', t: '09:00', date: '2027-01-02', done: false },
      { b: '今晚还没到', t: '20:00', date: '2027-01-02', done: false },
      { b: '无时间', t: '--:--', date: '2027-01-02', done: false },
    ],
  });
  const sched = rows.find((r) => r.systemKind === 'schedule');
  assert.equal(sched.unread, 1, '只数逾期（无时间永不逾期）');
});

test('黑话清零：子界面表面文案无 agent 黑话', () => {
  for (const f of ['src/components/tasks.js', 'src/components/memory-panel.js',
    'src/components/memory-item.js', 'src/components/avatar-picker.js',
    'src/components/moments.js', 'src/components/secretary.js',
    'src/components/connect-sections.js', 'src/components/app-shell.js']) {
    const src = read(f).replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /需要你|个人事实|生成候选|定版|模型还没配好/, f);
  }
});

test('波5修复·朋友圈：相机先给选择、我发真落、生成忙碌态、封面无脸出血', async () => {
  const { mountMoments } = await import('../src/components/moments.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  let mine = ''; let release;
  const h = mountMoments(root, {
    theme: 'xiaotao', userName: '老李',
    assistant: { name: '小桃', src: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg', presetId: 'xiaotao' },
    personaMap: { xiaotao: { name: '小桃', avatarSrc: 'assets/avatar.jpg' } },
    moments: {
      snapshot: () => ({ posts: [], auto: true }), maybeAuto() {}, markSeen() {},
      postMine: (t) => { mine = t; return { ok: true }; },
      postNow: () => new Promise((r) => { release = () => r({ ok: true }); }),
      remove() {}, toggleLike: () => ({ ok: true }),
    },
    toast() {}, onCountsChange() {}, confirmDlg: async () => true,
  });
  assert.ok(root.querySelector('.moments-cover__art'), '封面无脸渐变真出血');
  assert.equal(root.querySelector('.moments-cover__hero'), null, '不借她的脸压我的名牌');
  h.openPostMenu();
  assert.match(root.textContent, /我发一条/);
  assert.match(root.textContent, /让小桃发一条/, '相机先给选择不一键计费');
  root.querySelector('[data-action="compose-mine"]').click();
  root.querySelector('.moments-compose__input').value = '今天云很好看';
  root.querySelector('[data-action="compose-send"]').click();
  assert.equal(mine, '今天云很好看', '我发一条真落');
  h.openPostMenu();
  root.querySelector('[data-action="compose-her"]').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.match(root.textContent, /小桃正在发一条/, '生成忙碌态明说');
  release();
  await new Promise((r) => setTimeout(r, 0));
  h.destroy();
});

test('波5修复·添加/通讯录：删死行真搜、贴贴包直达、自定义拼音分组、无群聊死入口', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_custom_personas_v1', JSON.stringify({
    personas: [{ id: 'custom_wang1', name: '王小明', concept: '邻家姐姐', personality: '温柔', image: 'assets/w.jpg', createdAt: 1 }],
    drafts: [],
  }));
  const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountAvatarPicker(root, { mode: 'assistant', onGoto() {}, onBack() {}, deps: {} });
  assert.doesNotMatch(root.textContent, /群聊/, '群聊死入口摘掉');
  assert.ok(root.querySelector('#contacts-group-W'), '自定义好友按拼音首字母 W 分组不落 #');
  [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === '添加朋友').click();
  assert.doesNotMatch(root.textContent, /可能认识的人/, '已在册死行删掉');
  const input = root.querySelector('.avatar-picker__add-search .avatar-picker__search-input');
  input.value = '王小';
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.match(root.textContent, /王小明/, '搜索框真搜真滤');
  input.value = '不存在的人';
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.match(root.textContent, /通讯录里没有/, '搜不到明说出路');
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes('导入贴贴包')).click();
  assert.equal(root.querySelector('.avatar-picker__pack-view').hidden, false, '贴贴包直达导入流程');
  assert.match(root.textContent, /一键装贴贴包|导入插件包文件/);
  h.destroy();
});
