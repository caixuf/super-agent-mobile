// 设置 R5 必须修钉子（2027-01-02 双席复评 UI8.8顶封/体验8.8）：
// 权限行不说假话+resume 刷新+通知总开关、禁用提示组头一遍、
// 暂停层下开总闸反馈对账、私密警告独立盒、空白补真内容+脚注
// 一行、通知图标/右值/人话、两钮语义/暂停降权/去孤字/字母牌
// 不撞牌。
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
const { mountSettings } = await import('../src/components/settings.js');
const { mountCompanionSettings } = await import('../src/components/companion-settings.js');
const { PROVIDERS, providerTileText } = await import('../src/modules/providers.js');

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
function mount(extra = {}) {
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    llm: fakeLlm(), sync: { cfg: {}, save() {}, clear() {} },
    counts: {}, storage: { total: 0, parts: [] },
    ...extra,
  });
  return { root, h };
}
const rowByTitle = (root, title) => [...root.querySelectorAll('.settings__entry-row')]
  .find((b) => b.querySelector('.settings__entry-title')?.textContent === title);
const pageOf = (root, label) => root.querySelector(`[aria-label="${label}"]`);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function companionStub({ greetOn = false, careOn = false, paused = false } = {}) {
  const st = { greetOn, careOn, paused };
  const signals = { idle: true, reminder: true, task: true,
    'late-night': true, emotion: true, 'time-context': true,
    calendar: false, sms: false, weather: false, place: false };
  const greeting = {
    settings: () => ({ enabled: st.greetOn, silence: true, emotion: true,
      timeContext: true, speak: false }),
    updateSettings(patch) { if ('enabled' in patch) st.greetOn = patch.enabled; },
    ledger: () => ({ enabled: st.greetOn, pausedToday: st.paused, countToday: 0,
      quietStart: 23, quietEnd: 7, nextEarliestAt: null }),
    pauseToday: () => { st.paused = true; return { ok: true }; },
    resumeToday: () => { st.paused = false; return { ok: true }; },
  };
  const proactive = {
    settings: () => ({ enabled: st.careOn, haremIdle: true, signals }),
    updateSettings(patch) { if ('enabled' in patch) st.careOn = patch.enabled; },
    ledger: () => ({ enabled: st.careOn, pausedToday: st.paused, sentToday: 0,
      nextEarliestAt: null }),
    pauseToday: () => { st.paused = true; return { ok: true }; },
    resumeToday: () => { st.paused = false; return { ok: true }; },
  };
  const said = [];
  const m = mountCompanionSettings({
    store: { currentAssistant: () => ({ presetId: 'xiaotao' }) },
    proactive, greeting, say: (msg) => said.push(msg),
  });
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  root.append(m.el);
  return { root, m, said, st };
}
const careByLabel = (root, t) => [...root.querySelectorAll('.avatar-picker__care-row')]
  .find((r) => r.textContent.includes(t));

test('R5-1 权限行不说假话：跳失败如实报，回来自动刷新', async () => {
  let perm = 'denied';
  globalThis.Capacitor = { Plugins: { Secretary: {
    permissionStatus: async () => ({ notifications: perm }),
    openAppSettings: async () => { throw new Error('no activity'); },
  } } };
  try {
    const { root, h } = mount();
    rowByTitle(root, '设置').click();
    rowByTitle(root, '新消息通知').click();
    await tick(10);
    const notify = pageOf(root, '新消息通知');
    const permRow = rowByTitle(notify, '系统通知权限');
    assert.match(permRow.querySelector('.settings__entry-value').textContent, /未允许/);
    permRow.click();
    await tick(10);
    assert.match(notify.textContent, /没打开系统设置，手动去/);
    assert.doesNotMatch(notify.textContent, /已打开系统设置/);
    // 系统里开好回来：visibilitychange 触发重画，不用退出重进
    perm = 'granted';
    document.dispatchEvent(new Event('visibilitychange'));
    await tick(10);
    assert.match(permRow.querySelector('.settings__entry-value').textContent, /已允许/,
      'resume 后权限状态刷新');
    h.destroy?.();
  } finally {
    delete globalThis.Capacitor;
  }
});

test('R5-1b 原生 permissionStatus 并入 App 通知总开关', () => {
  const java = read('android/app/src/main/java/top/caixuf/superagent/secretary/SecretaryPlugin.java');
  assert.match(java, /areNotificationsEnabled\(\)/, '总开关判定在');
  assert.match(java, /private boolean notificationsGranted\(\)/);
  assert.equal((java.match(/notificationsGranted\(\)/g) || []).length >= 4, true,
    'permissionStatus/requestPermission/回调三处同口径');
  assert.doesNotMatch(java,
    /r\.put\("notifications", Build\.VERSION\.SDK_INT < 33/,
    '旧口径（<33 直接 granted）删净');
});

test('R5-2 禁用提示组头一遍，子行不复读，她能知道的不假缩进', () => {
  const { root } = companionStub();
  assert.equal(root.querySelectorAll('.avatar-picker__care-hint').length, 0,
    '子行零复读提示');
  const hints = [...root.querySelectorAll('.avatar-picker__care-group-hint')]
    .filter((h) => !h.hidden);
  assert.equal(hints.length, 3, '问候/惦记/她能知道的各一句');
  assert.match(hints[0].textContent, /先打开「进 App 主动问候」/);
  assert.match(hints[1].textContent, /先打开「让她主动惦记我」/);
  assert.match(hints[2].textContent, /跟着「让她主动惦记我」走/);
  assert.equal(careByLabel(root, '久未聊想念').classList
    .contains('avatar-picker__care-row--child'), true, '同组子行仍缩进');
  assert.equal(careByLabel(root, '知道我的日程').classList
    .contains('avatar-picker__care-row--child'), false,
    '她能知道的总闸不在组内，不缩进');
  assert.equal(careByLabel(root, '知道我的日程').disabled, true,
    '仍受总闸管（禁用真生效）');
});

test('R5-3 暂停层压着开总闸，反馈与账本对账不报假', async () => {
  delete globalThis.Capacitor;
  const { root, said } = companionStub({ paused: true });
  careByLabel(root, '进 App 主动问候').click();
  await tick(10);
  assert.match(said.at(-1), /开关开了，但今天已暂停/);
  assert.doesNotMatch(said.at(-1), /先跟你打招呼/);
  careByLabel(root, '让她主动惦记我').click();
  await tick(10);
  assert.match(said.at(-1), /开关开了，但今天已暂停/);
  assert.doesNotMatch(said.at(-1), /她会惦记你了/);
  assert.match(root.querySelector('.avatar-picker__ledger').textContent,
    /今天已暂停主动/, '账本同口径');
  const pauseBtn = root.querySelector('.avatar-picker__pause-today');
  assert.equal(pauseBtn.hidden, false, '恢复钮在场，反馈指得到');
});

test('R5-4 私密警告独立盒，清痕反馈顶不掉', async () => {
  const { root, h } = mount({
    onClearTraces: async () => ({ verified: true, cleared: ['chat'] }),
  });
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = pageOf(root, '账号与安全');
  account.querySelector('[aria-label="私密模式"]').click();
  await tick();
  const warn = account.querySelector('.settings__private-warn');
  const fb = [...account.querySelectorAll('.settings__account-status')]
    .find((b) => !b.classList.contains('settings__private-warn'));
  assert.equal(warn.hidden, false, '警告独立盒挂着');
  assert.match(warn.textContent, /没设本地模型，聊天现在发不出去/);
  assert.equal(fb.hidden, false, '反馈盒与警告并存，互不顶掉');
  // 去数据与私密页清痕：成功反馈不许冲掉警告
  rowByTitle(account, '数据与私密').click();
  const privacy = pageOf(root, '数据与私密');
  const pWarn = privacy.querySelector('.settings__private-warn');
  assert.equal(pWarn.hidden, false);
  [...privacy.querySelectorAll('button')]
    .find((b) => b.textContent.includes('清除对话痕迹')).click();
  [...privacy.querySelectorAll('button')]
    .find((b) => b.textContent.includes('确认清除')).click();
  await tick(10);
  assert.match(privacy.textContent, /痕迹已清/);
  assert.equal(pWarn.hidden, false, '清痕后警告仍在');
  assert.match(pWarn.textContent, /聊天现在发不出去/);
  h.destroy?.();
});

test('R5-5 空白补真内容，脚注收一行', async () => {
  delete globalThis.Capacitor;
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = pageOf(root, '账号与安全');
  assert.match(rowByTitle(account, '本地模型')
    .querySelector('.settings__entry-value').textContent, /未设置/);
  assert.match(rowByTitle(account, '连接主机')
    .querySelector('.settings__entry-value').textContent, /未连接/);
  const foot = [...account.querySelectorAll('.settings__hint')].at(-1);
  assert.equal(foot.textContent, '小桃没有账号和密码，数据只存这台手机。');
  assert.ok(foot.textContent.length <= 20, '账号脚注一行');
  // 通知页
  const backBtn = [...root.querySelectorAll('.settings__view')]
    .find((v) => !v.hidden).querySelector('.settings__page-back');
  backBtn.click();
  rowByTitle(root, '新消息通知').click();
  await tick(10);
  const notify = pageOf(root, '新消息通知');
  assert.match(notify.textContent, /每天最多/);
  assert.match(notify.textContent, /3 条/);
  assert.match(notify.textContent, /两次间隔至少/);
  assert.match(notify.textContent, /2 小时/);
  const nFoot = [...notify.querySelectorAll('.settings__hint')].at(-1);
  assert.equal(nFoot.textContent, '细项在陪伴设置里调，提醒在贴身秘书里管。');
  assert.ok(nFoot.textContent.length <= 22, '通知脚注一行');
  h.destroy?.();
});

test('R5-6 通知页图标去重、静默行对齐、秘书右值、网页人话', async () => {
  delete globalThis.Capacitor;
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '新消息通知').click();
  await tick(10);
  const notify = pageOf(root, '新消息通知');
  const permRow = rowByTitle(notify, '系统通知权限');
  assert.match(permRow.querySelector('.settings__entry-value').textContent,
    /装 App 后可看/, '网页版改人话');
  assert.doesNotMatch(notify.textContent, /网页版不可用/);
  const secRow = rowByTitle(notify, '贴身秘书');
  assert.match(secRow.querySelector('.settings__entry-value').textContent,
    /提醒和日程/, '秘书右值补齐');
  assert.notEqual(
    permRow.querySelector('.settings__entry-chip').innerHTML,
    secRow.querySelector('.settings__entry-chip').innerHTML,
    '铃铛只留权限行，秘书换图标');
  const quietRow = [...notify.querySelectorAll('.settings__info-row')]
    .find((r) => r.textContent.includes('深夜静默'));
  assert.ok(quietRow.querySelector('.settings__entry-chip'),
    '深夜静默带图标牌，左缘对齐');
  assert.match(quietRow.textContent, /23:00–07:00/, '静默时段现读真值');
  h.destroy?.();
});

test('R5-7 两钮语义分清、字母牌全表不撞、副标题去孤字', async () => {
  const tiles = PROVIDERS.map((p) => providerTileText(p));
  assert.equal(new Set(tiles).size, tiles.length,
    `字母牌全表唯一：${tiles.join('/')}`);
  assert.equal(providerTileText(PROVIDERS.find((p) => p.id === 'minimax-cn')), 'M·国');
  assert.equal(providerTileText(PROVIDERS.find((p) => p.id === 'minimax-intl')), 'M·际');
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '模型 API').click();
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  const detail = root.querySelector('.settings__model-detail');
  assert.match(detail.textContent,
    /「保存并测试」存下这份配置再测；「测试连接」只测当前填的，不保存。/,
    '两钮增量语义明说');
  assert.match(detail.querySelector('.settings__provider-head-sub').textContent,
    /国内 · Anthropic 兼容/, '页头中段不空');
  h.destroy?.();
  const settings = read('src/components/settings.js');
  assert.match(settings, /开后只用本地模型，没设会停聊/, '账号副标题去孤字');
  const companion = read('src/components/companion-settings.js');
  assert.match(companion, /打开先试听一句；手动档只出文字/, '出声副标题去孤字');
});

test('R5 CSS 静态闸：组头提示/暂停降权/双字牌/警告盒/均衡折行', () => {
  const css = read('src/components/subpage-polish.css');
  const r5 = css.slice(css.indexOf('设置 R5 必须修'));
  assert.ok(r5.length > 400, 'R5 段存在');
  assert.match(r5, /care-group-hint\[hidden\]\{display:none\}/);
  assert.match(r5, /pause-today\{\s*\n?\s*min-height:44px;font-size:14\.5px/,
    '暂停钮降权');
  assert.match(r5, /provider-tile--duo\{font-size:12\.5px/, '双字牌收字号');
  assert.match(r5, /private-warn\[hidden\]\{display:none\}/, '警告盒真隐藏');
  assert.match(r5, /text-wrap:balance/, '副标题均衡折行');
});
