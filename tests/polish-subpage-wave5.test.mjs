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
  assert.doesNotMatch(root.textContent, /第 1 步/, 'kicker 已删（波5修复后半）');
  const chip = [...root.querySelectorAll('.avatar-picker__chip')][0];
  chip.click();
  assert.equal(chip.dataset.on, 'true', 'chip 有选中态');
  assert.equal(chip.getAttribute('aria-pressed'), 'true');
  assert.equal(root.querySelector('.avatar-picker__voice-toggle-chev').textContent, '›', '声音行 chevron');
  const go = root.querySelector('.avatar-picker__gen-btn');
  assert.equal(go.disabled, true);
  assert.match(root.textContent, /没配生图模型：可从相册选，或去模型 API 配好。/, '禁用明说出路（一行）');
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
    'src/components/connect-sections.js', 'src/components/app-shell.js',
    'src/components/home.js', 'src/components/touch-interact.js',
    'src/components/memory-health.js']) {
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

test('波5修复后半·记忆：去分段器待确认入口、来源不复读、顶行无说明尾巴、忘掉人话', async () => {
  const { mountMemoryPanel } = await import('../src/components/memory-panel.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const now = Date.now();
  const active = [{ id: 'a1', text: '妈妈生日是3月5号', kind: 'event', source: '手动', status: 'active', created: now, updated: now, hits: 0 }];
  const cand = [{ id: 'c1', text: '他喝咖啡加糖', kind: 'pref', source: 'llm-extract', status: 'candidate', created: now, updated: now, hits: 0 }];
  const memory = {
    list: (st) => (st === 'active' ? active : cand),
    stats: () => ({ active: 1, candidate: 1, tombstones: 0, bytes: 10 }),
    recall: async () => [], add: async () => null,
    approve: () => true, forget: () => true, correct: async () => true,
  };
  const h = mountMemoryPanel(root, { memory, toast() {}, onCountsChange() {} });
  assert.equal(root.querySelector('.mem-panel__seg'), null, '分段器已去');
  assert.equal(root.querySelector('.prim-seg'), null, '无 segmented 残留');
  assert.doesNotMatch(root.textContent, /搜索先按关键词找|你记的/, '说明尾巴与来源复读清掉');
  const entry = root.querySelector('.mem-panel__cand-entry');
  assert.ok(entry && !entry.hidden, '待确认入口行出现');
  assert.match(entry.textContent, /待确认\s*1/);
  entry.click();
  assert.match(root.textContent, /他喝咖啡加糖/, '点入口进待确认列表');
  assert.match(root.querySelector('.mem-panel__cand-entry').textContent, /已记住/, '待确认页有回程行');
  root.querySelector('.mem-panel__cand-entry').click();
  assert.match(root.textContent, /妈妈生日是3月5号/, '回程行回已记住');
  // 忘掉确认人话（无墓碑机制上屏）
  root.querySelector('.mem-item__menu-btn').click();
  [...root.querySelectorAll('.mem-item__menu-item')].find((b) => b.textContent === '忘掉').click();
  assert.match(root.textContent, /忘掉后她就不会再想起这条了/);
  assert.doesNotMatch(root.textContent, /已忘掉记录|旧版本和同步/);
  h.destroy();
});

test('波5修复后半·日程：明天/后天解析真落盘、改时间带日期', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([]));
  const { mountTasks } = await import('../src/components/tasks.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountTasks(root, { counts: {}, syncConfigured: false, onGoto() {}, onCountsChange() {} });
  const dk = (off) => { const d = new Date(); const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + off);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const input = root.querySelector('.tasks__input');
  input.value = '明天 18:30 健身';
  root.querySelector('.tasks__add').dispatchEvent({ type: 'submit', bubbles: true, cancelable: true, preventDefault() {} });
  let saved = JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  assert.equal(saved[0].date, dk(1), '明天真落盘');
  assert.equal(saved[0].t, '18:30');
  assert.equal(saved[0].b, '健身');
  assert.match(root.textContent, /明天/, '列表明说哪天');
  input.value = '后天买耳机';
  root.querySelector('.tasks__add').dispatchEvent({ type: 'submit', bubbles: true, cancelable: true, preventDefault() {} });
  saved = JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  assert.equal(saved.find((t) => t.b === '买耳机').date, dk(2), '后天无时间也落盘');
  // 改时间带日期
  root.querySelector('[data-act="menu"]').click();
  root.querySelector('[data-act="edit"]').click();
  const dateInput = root.querySelector('.tasks__edit-date');
  assert.ok(dateInput, '改时间表单有日期');
  dateInput.value = dk(5);
  root.querySelector('.tasks__edit').dispatchEvent({ type: 'submit', bubbles: true, cancelable: true, preventDefault() {} });
  saved = JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  assert.ok(saved.some((t) => t.date === dk(5)), '改日期真落盘');
  h.destroy();
});

test('波5修复后半·创建分组行/停播理顺/灰底', () => {
  const stop = read('src/components/proactive-speak-stop.css');
  assert.match(stop, /z-index: calc\(var\(--z-toast, 90\) - 1\)/, '停播在 toast 之下');
  assert.match(stop, /bottom: calc\(var\(--safe-b, 0px\) \+ 5\.5rem\)/, '停播贴输入栏上沿');
  assert.match(stop, /right: 12px/, '停播右下贴边不压气泡正文（波5二轮）');
  assert.match(wave5, /\.tasks__local\{flex:none\}/, '日程白面不拉伸');
  assert.match(wave5, /\.mem-panel__list\{background:transparent\}/, '记忆下半屏灰底');
  assert.match(wave5, /\.dots-hint\{background:transparent/, '提示不占白卡');
  assert.match(wave5, /\.avatar-picker__alt-row\{/, '创建出路分组行');
});

test('波5二轮·待确认行内小钮+··/成因全文/警告一行/回程计数', async () => {
  const { mountMemoryPanel } = await import('../src/components/memory-panel.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const now = Date.now();
  const active = [{ id: 'a1', text: '他喝咖啡不加糖，冰美式最好', kind: 'pref', source: '手动', status: 'active', created: now, updated: now, hits: 0 }];
  const cand = [
    { id: 'c1', text: '他喝咖啡加糖，加很多糖', kind: 'pref', source: 'llm-extract', status: 'candidate', created: now, updated: now, hits: 0, conflict_with: ['a1'] },
    { id: 'c2', text: '周末想去爬山', kind: 'plan', source: 'llm-extract', status: 'candidate', created: now, updated: now, hits: 0 },
  ];
  const memory = {
    list: (st) => (st === 'active' ? active : cand),
    stats: () => ({ active: 1, candidate: 2, tombstones: 0, bytes: 10 }),
    recall: async () => [], add: async () => null,
    approve: () => true, forget: () => true, correct: async () => true,
    writePauseInfo: { paused: true, kind: 'unknown', reason: '模型配置还没读完', recovery: 'x' },
  };
  const h = mountMemoryPanel(root, { memory, toast() {}, onCountsChange() {} });
  assert.match(root.textContent, /先不记新的；去「我的 → 模型 API」保存一下/);
  assert.doesNotMatch(root.textContent, /模型配置还没读完|未确证/);
  root.querySelector('.mem-panel__cand-entry').click();
  assert.match(root.querySelector('.mem-panel__cand-entry').textContent, /回到已记住（1 条）/);
  assert.match(root.textContent, /确认后取代已记住的「他喝咖啡不加糖，冰美式最好」/, '冲突对象全文+取代后果');
  assert.match(root.textContent, /聊天里学到的，还没确认/);
  assert.equal(root.querySelector('.mem-item__ops'), null, '三钮纵排已删');
  const row = root.querySelector('.mem-item--candidate .mem-item__line');
  assert.ok(row.querySelector('[data-op="approve"]'), '确认记住与正文同行');
  assert.ok(row.querySelector('.mem-item__menu-btn'), '·· 与正文同行');
  row.querySelector('.mem-item__menu-btn').click();
  const labels = [...root.querySelectorAll('.mem-item__menu-item')].map((b) => b.textContent);
  assert.deepEqual(labels, ['先纠正', '拒绝，保留旧的']);
  h.destroy();
});

test('波5二轮·相机底部sheet遮罩/封面风景/系统行红点/停播贴边', async () => {
  const { mountMoments } = await import('../src/components/moments.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountMoments(root, {
    theme: 'xiaotao', userName: '老李',
    assistant: { name: '小桃', src: 'assets/avatar.jpg', heroSrc: 'assets/hero.jpg', presetId: 'xiaotao' },
    personaMap: {},
    moments: {
      snapshot: () => ({ posts: [], auto: true }), maybeAuto() {}, markSeen() {},
      postMine: () => ({ ok: true }), postNow: async () => ({ ok: true }),
      remove() {}, toggleLike: () => ({ ok: true }),
    },
    toast() {}, onCountsChange() {}, confirmDlg: async () => true,
  });
  h.openPostMenu();
  const mask = root.querySelector('.moments-sheet-mask');
  assert.ok(mask, '全屏 dim 遮罩');
  assert.ok(mask.querySelector('.moments-postmenu__group [data-action="compose-mine"]'));
  assert.ok(mask.querySelector('.moments-postmenu__group [data-action="compose-her"]'));
  assert.equal(mask.querySelector('.moments-postmenu__group [data-action="compose-cancel"]'), null,
    '取消独立组不在选项组内');
  mask.click();
  assert.equal(root.querySelector('.moments-sheet-mask'), null, '点遮罩关闭');
  h.destroy();
  // 徽标算术：系统行红点无数字，好友行数字进总数
  const { mountHome } = await import('../src/components/home.js');
  const homeRoot = document.createElement('main');
  document.body.replaceChildren(homeRoot);
  const hh = mountHome(homeRoot, {
    counts: { memoryActive: 3, memoryCandidate: 0, tasksOpen: 1, tasksOverdue: 1, needYou: 1 },
    conversations: [
      { id: 'c1', friendId: 'xiaotao', name: '小桃', preview: 'hi', unread: 2, timeLabel: '19:05' },
      { id: 'sys-schedule', kind: 'system', systemKind: 'schedule', name: '日程提醒', goto: 'tasks', preview: '已逾期：回电话', unread: 1, timeLabel: '17:05' },
    ],
    onGoto() {},
  });
  const badges = [...homeRoot.querySelectorAll('.home-row__avbadge')].map((b) => b.textContent);
  assert.deepEqual(badges, ['2'], '只有好友行挂数字徽标');
  assert.ok(homeRoot.querySelector('.home-row__avdot--alert'), '系统行无数字红点');
  assert.doesNotMatch(homeRoot.textContent, /\[1条通知\]/);
  hh.destroy();
});

test('波5二轮·日程星期词/具体日期真落盘，认不准明说不吞', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([]));
  const { mountTasks } = await import('../src/components/tasks.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountTasks(root, { counts: {}, syncConfigured: false, onGoto() {}, onCountsChange() {} });
  const dk = (off) => { const d = new Date(); const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + off);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const submit = (v) => {
    root.querySelector('.tasks__input').value = v;
    root.querySelector('.tasks__add').dispatchEvent({ type: 'submit', bubbles: true, cancelable: true, preventDefault() {} });
    return JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  };
  // 下周一：锚下周一，offset 1..7
  const cur = new Date().getDay();
  const toNextMon = ((8 - (cur === 0 ? 7 : cur)) % 7) || 7;
  let saved = submit('下周一 09:00 交报告');
  assert.equal(saved[0].date, dk(toNextMon), '下周一真落盘');
  assert.equal(saved[0].b, '交报告');
  // 周X：最近的该星期几（含今天），标题不带日期词
  const toFri = (5 - cur + 7) % 7;
  saved = submit('周五 18:30 接她');
  assert.equal(saved.find((t) => t.b === '接她').date, dk(toFri), '周五真落盘不吞标题');
  // 具体日期：今年已过按明年，标题干净
  saved = submit('3月5号订花');
  const flower = saved.find((t) => t.b === '订花');
  assert.match(flower.date, /^\d{4}-03-05$/, '3月5号真落盘');
  // 认不准：明说且不落盘
  const before = saved.length;
  saved = submit('下个月去旅行');
  assert.equal(saved.length, before, '认不准不静默落今天');
  assert.match(root.textContent, /认不准，没给你记到今天/);
  saved = submit('周末爬山');
  assert.equal(saved.length, before);
  h.destroy();
});

test('波5三轮·日程日期变体真解析，绝不静默吞落今天', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([]));
  const { mountTasks } = await import('../src/components/tasks.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountTasks(root, { counts: {}, syncConfigured: false, onGoto() {}, onCountsChange() {} });
  const dk = (off) => { const d = new Date(); const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + off);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const submit = (v) => {
    root.querySelector('.tasks__input').value = v;
    root.querySelector('.tasks__add').dispatchEvent({ type: 'submit', bubbles: true, cancelable: true, preventDefault() {} });
    return JSON.parse(dom.localStorage.getItem('sa_tasks_v1'));
  };
  const cur = new Date().getDay();
  const toNextMon = ((8 - (cur === 0 ? 7 : cur)) % 7) || 7;
  const nextFri = toNextMon + 4;
  let saved = submit('下礼拜五 18:30 接她');
  assert.equal(saved.find((t) => t.b === '接她').date, dk(nextFri), '下礼拜五真落盘');
  saved = submit('下个周五买花');
  assert.equal(saved.find((t) => t.b === '买花').date, dk(nextFri), '下个周五真落盘');
  saved = submit('下个星期五订蛋糕');
  assert.equal(saved.find((t) => t.b === '订蛋糕').date, dk(nextFri), '下个星期五真落盘');
  saved = submit('明年3月5号订花');
  const flower = saved.filter((t) => t.b === '订花').at(-1);
  assert.equal(flower.date, `${new Date().getFullYear() + 1}-03-05`, '明年3月5号真落盘带年份');
  assert.match(root.textContent, new RegExp(`${new Date().getFullYear() + 1}年3月5日`), '反馈带年份');
  saved = submit('周五晚上8点接她下班');
  const night = saved.find((t) => t.b === '接她下班');
  assert.equal(night.t, '20:00', '晚上8点真解析不吞标题');
  assert.equal(night.date, dk((5 - cur + 7) % 7));
  saved = submit('下午3点半开会');
  assert.equal(saved.find((t) => t.b === '开会').t, '15:30', '下午3点半真解析');
  // 认不准变体：明说且不落盘，绝不静默落今天
  const before = saved.length;
  for (const v of ['明年去旅行', '下个周去旅行', '上周五补报告', '前天忘了交']) {
    saved = submit(v);
    assert.equal(saved.length, before, `「${v}」不静默落今天`);
    assert.match(root.textContent, /认不准，没给你记到今天/);
  }
  h.destroy();
});

test('波5三轮·待确认后果可见/警告整行可点跳模型页', async () => {
  const { mountMemoryPanel } = await import('../src/components/memory-panel.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const now = Date.now();
  const active = [{ id: 'a1', text: '他喝咖啡不加糖，冰美式最好', kind: 'pref', source: '手动', status: 'active', created: now, updated: now, hits: 0 }];
  const cand = [
    { id: 'c1', text: '他喝咖啡加糖，加很多糖', kind: 'pref', source: 'llm-extract', status: 'candidate', created: now, updated: now, hits: 0, conflict_with: ['a1'] },
    { id: 'c2', text: '周末想去爬山', kind: 'plan', source: 'llm-extract', status: 'candidate', created: now, updated: now, hits: 0 },
  ];
  const memory = {
    list: (st) => (st === 'active' ? active : cand),
    stats: () => ({ active: 1, candidate: 2, tombstones: 0, bytes: 10 }),
    recall: async () => [], add: async () => null,
    approve: () => true, forget: () => true, correct: async () => true,
    writePauseInfo: { paused: true, kind: 'unknown', reason: 'x', recovery: 'y' },
  };
  let gotoRoute = '';
  const h = mountMemoryPanel(root, { memory, toast() {}, onCountsChange() {}, onGoto: (r) => { gotoRoute = r; } });
  const warn = root.querySelector('.mem-health__note--action');
  assert.ok(warn && warn.tagName === 'BUTTON', '警告整行是按钮');
  assert.match(warn.textContent, /先不记新的；去「我的 → 模型 API」保存一下›/);
  warn.click();
  assert.equal(gotoRoute, 'me', '警告行真跳「我的」');
  assert.equal(globalThis.__saPendingMeView?.view, 'model', '深链直达模型 API 子页');
  delete globalThis.__saPendingMeView;
  root.querySelector('.mem-panel__cand-entry').click();
  assert.match(root.textContent, /确认后取代已记住的/, '取代后果可见小字不只 aria');
  h.destroy();
});

test('波5三轮·设置右值真状态/晚安行/色温与创建底部静态闸', async () => {
  const { mountSettings } = await import('../src/components/settings.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const llm = {
    cfg: { base: 'https://api.example.com/v1', key: 'k', model: 'mock-1' },
    privateMode: false, save() {}, clear() {}, setPrivateMode() {},
    setMemoryAutoRemember() {}, cachedModels: () => null,
    async discoverModels() { return { models: [], fetchedAt: Date.now() }; },
  };
  const h = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    llm, sync: { cfg: {}, save() {}, clear() {} },
    counts: {}, storage: { total: 1024, parts: [] },
  });
  const rowVal = (title) => [...root.querySelectorAll('.settings__entry-row')]
    .find((b) => b.querySelector('.settings__entry-title')?.textContent === title)
    ?.querySelector('.settings__entry-value')?.textContent;
  assert.equal(rowVal('外观'), '浅色', '外观右值报浅色/深色（R2）');
  assert.equal(rowVal('模型 API'), 'mock-1', '当前模型右值');
  assert.equal(rowVal('连接主机'), '未配置'); // R6 三态
  assert.equal(rowVal('数据与私密'), '私密关着');
  assert.ok(rowVal('声音'), '声音右值在场');
  // 设计稿 v2：设置页底部晚安入口删，晚安归陪伴设置节奏行
  const settingsPage = root.querySelector('.settings__settings-page');
  assert.doesNotMatch(settingsPage.textContent, /说晚安/, '设置页无晚安入口');
  assert.match(root.textContent, /晚安招呼/, '陪伴设置节奏行保留晚安');
  h.destroy?.();
  // 静态闸：chevron 可见/行高 token/晚安行/双钮降一个/白面不拉伸/
  // 创建底部 wx 灰+禁用可见/聊天底与提示带 wx 灰
  assert.match(wave5, /\.settings__chev\{opacity:1;color:var\(--wx-gray\)/, 'chevron 可见');
  assert.match(wave5, /\.settings__me,\.settings__settings-page\{display:block\}/, '设置分组不被 grid 裁行');
  assert.match(wave5, /\.settings__settings-page \.settings__entry-row\{\s*min-height:var\(--wx-row-h/, '设置行高 56 token');
  assert.match(wave5, /\.settings__group-title\{font-size:13px/, '设计稿v2分组灰标题');
  assert.match(wave5, /\.mem-panel__list\{flex:none\}/, '待确认白面只包内容');
  assert.match(wave5, /article:not\(:first-of-type\) \.mem-item__approve\{\s*background:var\(--accent-soft\)/, '双玫红降一个');
  assert.match(wave5, /\.avatar-picker__create-actions\{\s*background:var\(--wx-bg\)/, '创建底部 wx 灰无暖缝');
  assert.match(wave5, /\.avatar-picker__gen-btn:disabled\{\s*background:color-mix/, '禁用钮可见底色');
  assert.match(read('src/components/chat-stream.css'), /\.chat-stream\{background:var\(--wx-bg\)\}/, '聊天底 wx 灰');
  assert.match(read('src/components/app-shell.css'), /\.app-shell__modebar\{[^}]*background:var\(--wx-bg\)\}/, '主页提示带 wx 灰');
  assert.match(read('src/components/home.css'), /\.home-row--pin\{background:var\(--wx-bg\)\}/, '置顶行 wx 灰');
});
