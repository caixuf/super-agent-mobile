// 设置 R3 必须修钉子（2027-01-02 双席复评 UI8.7/体验8.5）：
// 禁用灰轨+greeting 依赖、边距圆角一档、重复话术清到底、
// 账号页对齐/头像/反馈本页、右值一式、账本一句、返回恢复
// 滚动、proactive 去双份。CSS 静态闸同文件。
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
const tick = () => new Promise((r) => setTimeout(r, 0));

test('R3-1 greeting 子开关挂总闸：总闸关四子开关置灰不可拨，吃醋独立', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '陪伴设置').click();
  const master = careByLabel(root, '进 App 主动问候');
  if (master.getAttribute('aria-checked') === 'true') { master.click(); await tick(); }
  assert.equal(master.getAttribute('aria-checked'), 'false');
  for (const t of ['沉默时她先开口', '情绪高点她先开口',
    '饭点下班她先开口', '主动开口时出声']) {
    assert.equal(careByLabel(root, t).disabled, true, `${t} 总闸关置灰`);
    assert.ok(careByLabel(root, t).classList
      .contains('avatar-picker__care-row--disabled'), `${t} 禁用类`);
  }
  assert.equal(careByLabel(root, '吃醋联动').disabled, false, '吃醋独立不挂');
  master.click(); await tick(); // 恢复开，不污染后续
  for (const t of ['沉默时她先开口', '主动开口时出声']) {
    assert.equal(careByLabel(root, t).disabled, false, `${t} 总闸开可拨`);
  }
  h.destroy?.();
});

test('R3-2/6 分组末行下圆角打标、账本一句、暂停钮明说范围', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '陪伴设置').click();
  const ends = root.querySelectorAll('.avatar-picker__care-row--group-end');
  assert.ok(ends.length >= 4, `每组末行打标（实际 ${ends.length}）`);
  const ledger = root.querySelector('.avatar-picker__ledger');
  assert.doesNotMatch(ledger.textContent, /\n/, '账本不再两行');
  assert.equal((ledger.textContent.match(/。/g) || []).length, 1,
    `账本收一句：${ledger.textContent}`);
  const pause = root.querySelector('.avatar-picker__pause-today');
  assert.match(pause.textContent, /暂停今天的主动（问候和通知）|恢复今天的主动（问候和通知）/,
    '暂停钮明说管问候和通知');
  h.destroy?.();
});

test('R3-3 主机只说一遍、模型空态不复读、key 隐私一遍、测一下隐藏', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '连接主机').click();
  const host = pageOf(root, '连接主机');
  assert.equal((host.textContent.match(/还没连主机/g) || []).length, 1,
    '主机未连只说一遍');
  assert.doesNotMatch(host.textContent, /独立运行不受影响|配对在连接中心/);
  const hostStatus = host.querySelector('.settings__status');
  assert.equal(hostStatus.hidden, true, '主机状态盒不复读');
  const back = host.querySelector('.settings__page-back');
  back.click();
  rowByTitle(root, '模型 API').click();
  const model = [...root.querySelectorAll('.settings__subpage')]
    .find((v) => v.getAttribute('aria-label') === '模型 API');
  const card = model.querySelector('.settings__model-status');
  assert.match(card.textContent, /还没配置模型/);
  assert.doesNotMatch(card.textContent, /未配置/, 'pill 不复读未配置');
  assert.equal(card.querySelector('.settings__model-test-btn').hidden, true,
    '未配置测一下隐藏');
  assert.equal(card.querySelector('.settings__model-status-foot').hidden, true,
    '空态脚行收起');
  const values = [...model.querySelectorAll('.settings__provider-value')]
    .map((v) => v.textContent);
  assert.ok(values.length >= 9 && values.every((v) => v === '未配置'),
    `供应商行右值全报未配置（R6 UI）：${JSON.stringify(values)}`);
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  const detail = root.querySelector('.settings__model-detail');
  assert.equal((detail.textContent.match(/只存/g) || []).length, 1,
    'key 隐私只说一遍');
  assert.doesNotMatch(detail.textContent, /API Key（只存本机）/);
  h.destroy?.();
});

test('R3-4 账号页：私密行图标牌对齐、头像灰阶、数据组、私密反馈写本页', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = pageOf(root, '账号与安全');
  const sw = account.querySelector('[aria-label="私密模式"]');
  const row = sw.closest('.settings__switch-row');
  assert.ok(row.querySelector('.settings__entry-chip'), '私密行补图标牌左对齐');
  assert.ok(account.querySelector('.settings__account-img--preset'),
    '预设头像灰阶去红棕');
  assert.match(account.textContent, /数据与私密/);
  assert.match(account.textContent, /本地数据/);
  assert.match(row.textContent, /没设会停聊/, '拨之前明说后果（R5 去孤字）');
  sw.click();
  await tick();
  // R5：警告独立盒 + 反馈盒并存，互不顶掉
  const box = account.querySelector('.settings__private-warn');
  assert.equal(box.hidden, false, '警告写账号页本页');
  assert.match(box.textContent, /没设本地模型，聊天现在发不出去/, '后果明说');
  assert.doesNotMatch(box.textContent, /派单|端点|拒绝发送/, '内部账清零');
  assert.doesNotMatch(row.textContent, /聊天现在发不出去/, '副文案不复读');
  const fb = [...account.querySelectorAll('.settings__account-status')]
    .find((b) => !b.classList.contains('settings__private-warn'));
  assert.equal(fb.hidden, false, '成功反馈写账号页本页');
  sw.click();
  await tick();
  assert.match(fb.textContent, /私密模式已关闭/);
  assert.equal(box.hidden, true, '私密关后警告收起');
  h.destroy?.();
});

test('R3-4b 账号页私密拨失败：失败原因写本页，开关不动', async () => {
  const llm = fakeLlm({
    setPrivateMode() { throw new Error('storage down'); },
  });
  const { root, h } = mount(llm);
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = pageOf(root, '账号与安全');
  const sw = account.querySelector('[aria-label="私密模式"]');
  sw.click();
  await tick();
  const box = [...account.querySelectorAll('.settings__account-status')]
    .find((b) => !b.classList.contains('settings__private-warn'));
  assert.equal(box.hidden, false, '失败反馈写账号页本页');
  assert.match(box.textContent, /私密模式没切成/);
  assert.equal(sw.getAttribute('aria-checked'), 'false', '开关状态不变');
  h.destroy?.();
});

test('R3-5 主页右值未X一式、显示组与外观行不重名', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  const val = (t) => rowByTitle(root, t)
    .querySelector('.settings__entry-value').textContent;
  assert.equal(val('模型 API'), '未配置');
  assert.equal(val('本地模型'), '未下载');
  assert.equal(val('连接主机'), '未配置'); // R6 三态：没配过报未配置
  assert.equal(val('操控手机'), '未开启');
  assert.equal(val('数据与私密'), '私密关着');
  const titles = [...root.querySelector('.settings__settings-page')
    .querySelectorAll('.settings__group-title')]
    .map((e) => e.textContent);
  assert.ok(titles.includes('显示') && !titles.includes('外观'),
    `组名显示、行名外观不重：${titles.join('/')}`);
  h.destroy?.();
});

test('R3-7 返回恢复滚动位置，进新页回顶', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  root.scrollTop = 321;
  rowByTitle(root, '关于小桃').click();
  assert.equal(root.scrollTop, 0, '进新页回顶');
  root.scrollTop = 99;
  const visible = [...root.querySelectorAll('.settings__view')]
    .find((v) => !v.hidden);
  visible.querySelector('.settings__page-back').click();
  assert.equal(root.dataset.meView, 'settings');
  assert.equal(root.scrollTop, 321, '返回恢复设置菜单滚动位置');
  h.destroy?.();
});

test('R3-8 proactive 去双份：通知页纯指路无开关，细项归陪伴页', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '新消息通知').click();
  const notify = pageOf(root, '新消息通知');
  // R4：总闸只留陪伴页一处，通知页零开关
  assert.equal(notify.querySelectorAll('.settings__switch[role="switch"]').length, 0,
    '通知页无开关，总闸只在陪伴页');
  for (const t of ['提醒与任务报信', '情绪高点发系统通知',
    '饭点下班发系统通知', '深夜催睡']) {
    assert.ok(careByLabel(root, t), `陪伴页保留 ${t}`);
  }
  assert.match(notify.textContent, /细项在陪伴设置里调/);
  h.destroy?.();
});

test('R3 CSS 静态闸：灰轨/边距一档/下圆角/按钮同宽/暂停居中', () => {
  const css = read('src/components/subpage-polish.css');
  const r3 = css.slice(css.indexOf('设置 R3 必须修'));
  assert.ok(r3.length > 500, 'R3 段存在');
  assert.doesNotMatch(css, /set-switch\) 38%/, '半绿删净');
  assert.match(r3, /care-row--disabled\[aria-checked="true"\][\s\S]{0,300}--wx-gray\) 26%/,
    '禁用开态灰轨');
  assert.match(r3, /aria-label="模型 API"\] \.settings__model-status\{margin:0 14px\}/,
    '模型状态卡内缩 14');
  assert.match(r3, /aria-label="模型 API"\] \.settings__provider-rows\{margin:0 14px\}/,
    '供应商组内缩 14');
  assert.match(r3, /care-row--group-end\{\s*\n?\s*border-radius:0 0 12px 12px\}/,
    '陪伴分组下圆角');
  assert.match(r3, /\.settings__model-detail \.settings__btn-row\{padding-inline:0\}/,
    '供应商按钮与字段同宽');
  assert.match(r3, /pause-today\{\s*\n?\s*text-align:center/, '暂停钮居中文字钮');
  assert.match(r3, /account-img--preset\{filter:grayscale\(1\)\}/, '头像灰阶');
});
