// 设置 R4 必须修钉子（2027-01-02 双席复评 UI8.7/体验8.8）：
// 私密警告盒人话一遍+反馈不常驻+跨页不说假话、供应商名字一遍、
// 通知页纯指路+权限状态行+锚点、陪伴总闸显形+禁用字可读、
// 主机高级可点+字母牌首字、两总闸都关暂停钮隐藏、e2e 清理竞态。
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(rootDir, p), 'utf8');
const { mountSettings } = await import('../src/components/settings.js');
const { mountCompanionSettings } = await import('../src/components/companion-settings.js');

function fakeLlm(over = {}) {
  return {
    cfg: {}, profiles: [], privateMode: false,
    save(c) { this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; this.profiles = []; },
    setPrivateMode(v) { this.privateMode = v; },
    setMemoryAutoRemember() {},
    cachedModels: () => null,
    async discoverModels() {
      return { models: [], fetchedAt: Date.now(), fromCache: false,
        stale: false, defaultModel: '', defaultReason: '' };
    },
    async switchProfile() {}, async removeProfile() { return { removed: true }; },
    ...over,
  };
}
function mount(llm = fakeLlm()) {
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    llm, sync: { cfg: {}, save() {}, clear() {} },
    counts: {}, storage: { total: 0, parts: [] },
  });
  return { root, h };
}
const rowByTitle = (root, title) => [...root.querySelectorAll('.settings__entry-row')]
  .find((b) => b.querySelector('.settings__entry-title')?.textContent === title);
const pageOf = (root, label) => root.querySelector(`[aria-label="${label}"]`);
const careByLabel = (root, t) => [...root.querySelectorAll('.avatar-picker__care-row')]
  .find((r) => r.textContent.includes(t));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const back = (root) => [...root.querySelectorAll('.settings__view')]
  .find((v) => !v.hidden).querySelector('.settings__page-back').click();

test('R4-1 私密盒跨页不说假话：私密页关后账号页警告收起', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = pageOf(root, '账号与安全');
  account.querySelector('[aria-label="私密模式"]').click();
  await tick();
  const box = account.querySelector('.settings__private-warn');
  assert.equal(box.hidden, false, '警告盒在账号页');
  assert.match(box.textContent, /没设本地模型，聊天现在发不出去/);
  assert.doesNotMatch(box.textContent, /派单|端点|拒绝发送/);
  // 数据行右值不再复读私密状态
  assert.equal(rowByTitle(account, '数据与私密')
    .querySelector('.settings__entry-value').hidden, true);
  // 去数据与私密页关掉，回账号页警告必须收起
  rowByTitle(account, '数据与私密').click();
  const privacy = pageOf(root, '数据与私密');
  privacy.querySelector('[aria-label="私密模式"]').click();
  await tick();
  back(root);
  assert.equal(root.dataset.meView, 'account');
  assert.equal(box.hidden, true, '私密已关，账号页警告不常驻说假话');
  h.destroy?.();
});

test('R4-1b 设好本地模型后警告更新；成功反馈自动收', async () => {
  const llm = fakeLlm();
  const { root, h } = mount(llm);
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = pageOf(root, '账号与安全');
  const sw = account.querySelector('[aria-label="私密模式"]');
  sw.click();
  await tick();
  const box = account.querySelector('.settings__private-warn');
  assert.equal(box.hidden, false);
  // 设好本地模型再进账号页：警告不再成立
  llm.cfg.localBase = 'http://127.0.0.1:8080';
  back(root);
  rowByTitle(root, '账号与安全').click();
  assert.equal(box.hidden, true, '本地模型设好，警告收起');
  // 关私密的成功反馈不常驻：4.5 秒自动收
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    sw.click();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const fb = [...account.querySelectorAll('.settings__account-status')]
      .find((b) => !b.classList.contains('settings__private-warn'));
    assert.match(fb.textContent, /私密模式已关闭/);
    assert.equal(fb.hidden, false, '成功反馈先可见');
    mock.timers.tick(4600);
    assert.equal(fb.hidden, true, '成功反馈自动收起');
  } finally {
    mock.timers.reset();
  }
  h.destroy?.();
});

test('R4-2 供应商详情名字一遍，info 盒与占位只留占位', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '模型 API').click();
  // 字母牌首字+区分字（R5）：阿里两家不撞牌，不再抽百/云单字
  const tileOf = (id) => root.querySelector(`[data-provider-id="${id}"]`)
    .querySelector('.settings__provider-tile').textContent;
  assert.equal(tileOf('alibaba-cn'), '阿·百');
  assert.equal(tileOf('aliyun-token-plan'), '阿·云');
  assert.equal(tileOf('ark'), '火');
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  const detailPage = [...root.querySelectorAll('.settings__subpage')]
    .find((v) => !v.hidden);
  assert.match(detailPage.querySelector('.settings__page-title').textContent,
    /MiniMax 国内/, '名字在导航标题');
  const detail = root.querySelector('.settings__model-detail');
  assert.equal(detail.querySelector('.settings__provider-head-name'), null,
    '页头不再大字复读名字');
  assert.doesNotMatch(detail.textContent, /已选 MiniMax|当前用的就是/);
  assert.doesNotMatch(detail.textContent, /粘上这家的 key，模型列表会自动出现/,
    'info 盒不再与占位重复');
  const modelInput = [...detail.querySelectorAll('input')]
    .find((i) => (i.id || '').endsWith('-llm-model'));
  assert.match(modelInput.getAttribute('placeholder') || modelInput.placeholder || '',
    /填 key 后点选/, '占位保留一处');
  assert.match(detail.textContent, /未启用/, '徽章未X式');
  h.destroy?.();
});

test('R4-3 通知页纯指路：零开关、权限状态行、锚点直达主动惦记组', async () => {
  delete globalThis.Capacitor;
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '新消息通知').click();
  const notify = pageOf(root, '新消息通知');
  assert.equal(notify.querySelectorAll('.settings__switch[role="switch"]').length, 0,
    '总闸只留陪伴页，通知页零开关');
  const perm = rowByTitle(notify, '系统通知权限');
  assert.ok(perm, '系统通知权限状态行填空');
  assert.match(perm.querySelector('.settings__entry-value').textContent,
    /装 App 后可看/, '无原生桥人话明说，不假报已允许');
  const care = rowByTitle(notify, '让她主动惦记我');
  assert.match(care.querySelector('.settings__entry-value').textContent,
    /^(开|关)$/, '只读状态行报真值');
  assert.match(notify.textContent, /23:00–07:00/, '静默时段行填空');
  care.click();
  assert.equal(root.dataset.meView, 'companion', '点指路行进陪伴页');
  assert.ok(root.querySelector('[data-companion-group="proactive"]'),
    '主动惦记组锚点存在');
  await tick(60); // 锚点滚动 timer 不炸
  h.destroy?.();
});

test('R4-3b 系统通知权限未允许：状态行报未允许并明说去哪开', async () => {
  globalThis.Capacitor = { Plugins: { Secretary: {
    permissionStatus: async () => ({ notifications: 'denied' }),
    openAppSettings: async () => ({}),
  } } };
  try {
    const { root, h } = mount();
    rowByTitle(root, '设置').click();
    rowByTitle(root, '新消息通知').click();
    await tick(10);
    const notify = pageOf(root, '新消息通知');
    const perm = rowByTitle(notify, '系统通知权限');
    assert.match(perm.querySelector('.settings__entry-value').textContent,
      /未允许/);
    assert.match(notify.textContent, /她在 App 外叫不到你/);
    h.destroy?.();
  } finally {
    delete globalThis.Capacitor;
  }
});

test('R4-4 陪伴总闸显形：总闸标记、子行缩进类、禁用明说先开总闸', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '陪伴设置').click();
  const master = careByLabel(root, '进 App 主动问候');
  assert.ok(master.classList.contains('avatar-picker__care-row--master'),
    '问候总闸显形');
  assert.ok(careByLabel(root, '让她主动惦记我').classList
    .contains('avatar-picker__care-row--master'), '惦记总闸显形');
  const child = careByLabel(root, '沉默时她先开口');
  assert.ok(child.classList.contains('avatar-picker__care-row--child'),
    '子行缩进类');
  assert.equal(careByLabel(root, '吃醋联动').classList
    .contains('avatar-picker__care-row--child'), false, '吃醋独立不缩进');
  if (master.getAttribute('aria-checked') === 'true') { master.click(); await tick(); }
  // R5：禁用原因只在组头说一遍，子行不挂复读提示
  assert.equal(child.querySelector('.avatar-picker__care-hint'), null,
    '子行不挂复读提示');
  const hints = [...root.querySelectorAll('.avatar-picker__care-group-hint')]
    .filter((h) => !h.hidden && h.textContent.includes('进 App 主动问候'));
  assert.equal(hints.length, 1, '组头只说一遍');
  master.click(); await tick(); // 恢复
  assert.equal(hints[0].hidden, true, '总闸开后组头提示收起');
  h.destroy?.();
});

test('R4-5 主机高级钮有面有箭头，展开态同步', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '连接主机').click();
  const host = pageOf(root, '连接主机');
  const btn = host.querySelector('.settings__sync-advanced-btn');
  assert.ok(btn, '高级钮专属类');
  assert.ok(btn.querySelector('.settings__sync-advanced-chev'), '展开箭头');
  assert.match(btn.textContent, /高级：直接填同步地址/);
  btn.click();
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.match(btn.textContent, /收起高级同步设置/);
  btn.click();
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  h.destroy?.();
});

test('R4-6 两总闸都关暂停钮隐藏，恢复文案不说假话', async () => {
  // 陪伴件直挂 stub：两总闸都关 + 今天暂停着
  let greetOn = false; let careOn = false; let paused = true;
  const signals = { idle: true, reminder: true, task: true,
    'late-night': true, emotion: true, 'time-context': true,
    calendar: false, sms: false, weather: false, place: false };
  const greeting = {
    settings: () => ({ enabled: greetOn, silence: true, emotion: true,
      timeContext: true, speak: false }),
    updateSettings(patch) { if ('enabled' in patch) greetOn = patch.enabled; },
    ledger: () => ({ enabled: greetOn, pausedToday: paused, countToday: 0,
      quietStart: 23, quietEnd: 7, nextEarliestAt: null }),
    pauseToday: () => { paused = true; return { ok: true }; },
    resumeToday: () => { paused = false; return { ok: true }; },
  };
  const proactive = {
    settings: () => ({ enabled: careOn, haremIdle: true, signals }),
    updateSettings(patch) { if ('enabled' in patch) careOn = patch.enabled; },
    ledger: () => ({ enabled: careOn, pausedToday: paused, sentToday: 0,
      nextEarliestAt: null }),
    pauseToday: () => { paused = true; return { ok: true }; },
    resumeToday: () => { paused = false; return { ok: true }; },
  };
  const said = [];
  const m = mountCompanionSettings({
    store: { currentAssistant: () => ({ presetId: 'xiaotao' }) },
    proactive, greeting, say: (msg) => said.push(msg),
  });
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  root.append(m.el);
  const pauseBtn = root.querySelector('.avatar-picker__pause-today');
  assert.equal(pauseBtn.hidden, true, '两总闸都关，暂停钮隐藏不演假动作');
  assert.match(root.querySelector('.avatar-picker__ledger').textContent,
    /她不会主动找你/);
  // 开一个总闸：暂停钮回来，恢复文案按真状态说
  greetOn = true;
  m.refresh();
  assert.equal(pauseBtn.hidden, false, '总闸开着暂停钮回来');
  assert.match(pauseBtn.textContent, /恢复今天的主动/);
  pauseBtn.click();
  await tick(10);
  assert.equal(paused, false, '恢复真落盘');
  assert.match(said.at(-1), /又会主动惦记你了/, '总闸开着恢复文案为真');
  // 源码钉子：总闸关着恢复不许报假
  assert.match(read('src/components/companion-settings.js'),
    /主动开关还关着，她不会主动找你/);
});

test('R4-7 e2e 清理竞态：等退出+重试删，不翻案', () => {
  const src = read('tests/integration-e2e.mjs');
  assert.match(src, /waitExit/, '等 Chrome 真退出');
  assert.match(src, /SIGKILL/, '超时升级强杀');
  assert.match(src, /maxRetries: 10/, 'rmSync 带重试');
  assert.doesNotMatch(src, /chrome\.kill\(\);\s*\n\s*server\.close\(\);\s*\n\s*rmSync/,
    '旧竞态写法删净');
});

test('R4 CSS 静态闸：总闸/缩进/禁用对比度/高级钮面/暂停真隐藏', () => {
  const css = read('src/components/subpage-polish.css');
  const r4 = css.slice(css.indexOf('设置 R4 必须修'));
  assert.ok(r4.length > 400, 'R4 段存在');
  assert.match(r4, /care-row--master[\s\S]{0,120}font-weight:600/, '总闸加粗');
  assert.match(r4, /care-row--child\{padding-left:28px\}/, '子行缩进');
  assert.match(r4, /care-row--disabled \.avatar-picker__care-text b\{\s*\n?\s*color:color-mix\(in srgb,var\(--text\) 72%/,
    '禁用标题对比度回调');
  assert.match(r4, /care-row--disabled \.avatar-picker__care-text small\{\s*\n?\s*color:color-mix\(in srgb,var\(--wx-gray\) 72%,var\(--text\)\)\}/,
    '禁用小字可读灰');
  assert.match(r4, /pause-today\[hidden\]\{display:none\}/, '暂停钮真隐藏');
  assert.match(r4, /sync-advanced-btn\{\s*\n?\s*background:var\(--set-plate\)/,
    '高级钮灰面');
  assert.match(r4, /provider-head-top \.settings__badge\{margin-left:auto\}/,
    '详情徽章靠右');
});
