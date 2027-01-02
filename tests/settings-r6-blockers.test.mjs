// 设置 R6 两条真账钉子（2027-01-02 双席复评 8.8/8.8）：
// 通知三行标主动惦记作用域+陪伴页节奏现读同账、连接主机右值
// 三态（账号/设置同口径）、主页右值双闸对齐通知页、模型列表
// 行状态右值、警告盒/两钮说明去孤字。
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
const valOf = (row) => row.querySelector('.settings__entry-value').textContent;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('R6-1 通知三行标主动惦记作用域，主页右值双闸与通知页同账', async () => {
  delete globalThis.Capacitor;
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  // 主页右值：惦记/问候分开报（默认惦记关、问候开），
  // 不再一个「主动关」盖住问候开着
  assert.equal(valOf(rowByTitle(root, '新消息通知')), '惦记关 · 问候开');
  rowByTitle(root, '新消息通知').click();
  await tick(10);
  const notify = pageOf(root, '新消息通知');
  assert.equal(valOf(rowByTitle(notify, '让她主动惦记我')), '关');
  assert.equal(valOf(rowByTitle(notify, '进 App 主动问候')), '开');
  const titles = [...notify.querySelectorAll('.settings__group-title')]
    .map((e) => e.textContent);
  assert.ok(titles.includes('主动惦记的节奏'), `组题标作用域：${titles}`);
  assert.ok(!titles.includes('安静时段'), '旧无作用域组题退场');
  const info = [...notify.querySelectorAll('.settings__info-row')]
    .map((r) => r.textContent);
  assert.equal(info.length, 3);
  for (const line of info) assert.match(line, /^惦记/, `行面标作用域：${line}`);
  h.destroy?.();
});

test('R6-2 陪伴页节奏现读真值，与通知页同账不写死', async () => {
  const signals = { idle: true, reminder: true, task: true,
    'late-night': true, emotion: true, 'time-context': true,
    calendar: false, sms: false, weather: false, place: false };
  const st = { careOn: false, cap: 5, gapMs: 90 * 60000 };
  const greeting = {
    settings: () => ({ enabled: true, silence: true, emotion: true,
      timeContext: true, speak: false }),
    updateSettings() {},
    ledger: () => ({ enabled: true, pausedToday: false, countToday: 0,
      quietStart: 23, quietEnd: 7, nextEarliestAt: null }),
    pauseToday: () => ({ ok: true }), resumeToday: () => ({ ok: true }),
  };
  const proactive = {
    settings: () => ({ enabled: st.careOn, haremIdle: true, signals,
      quietStart: 23, quietEnd: 7, dailyCap: st.cap, minGapMs: st.gapMs }),
    updateSettings(patch) { if ('enabled' in patch) st.careOn = patch.enabled; },
    ledger: () => ({ enabled: st.careOn, pausedToday: false, sentToday: 0,
      nextEarliestAt: null }),
    pauseToday: () => ({ ok: true }), resumeToday: () => ({ ok: true }),
  };
  const said = [];
  const m = mountCompanionSettings({
    store: { currentAssistant: () => ({ presetId: 'xiaotao' }) },
    proactive, greeting, say: (msg) => said.push(msg),
  });
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  root.append(m.el);
  // 插件改过的 cap/间隔现读，不报写死的 3 条/2 小时
  assert.match(m.el.textContent, /主动惦记每天最多 5 条，间隔至少 1\.5 小时。/);
  assert.doesNotMatch(m.el.textContent, /每天最多 3 条/);
  const master = [...m.el.querySelectorAll('.avatar-picker__care-row')]
    .find((r) => r.textContent.includes('让她主动惦记我'));
  master.click();
  await tick(10);
  assert.match(said.at(-1), /每天最多 5 条/, '开启反馈也现读');
  // 值再变，refresh 后脚注跟上
  st.cap = 2; st.gapMs = 45 * 60000;
  m.refresh();
  assert.match(m.el.textContent, /主动惦记每天最多 2 条，间隔至少 45 分钟。/);
});

test('R6-3 连接主机右值三态，账号页与设置菜单同口径', async () => {
  // 未配置
  let { root, h } = mount();
  rowByTitle(root, '设置').click();
  assert.equal(valOf(rowByTitle(root, '连接主机')), '未配置');
  rowByTitle(root, '账号与安全').click();
  assert.equal(valOf(rowByTitle(pageOf(root, '账号与安全'), '连接主机')), '未配置');
  h.destroy?.();
  // 已配置未连接：配过主机但没探活成功，不许报已连接
  ({ root, h } = mount({
    sync: { cfg: { base: 'http://100.0.0.2:8765' }, save() {}, clear() {} },
    connectState: 'offline',
  }));
  rowByTitle(root, '设置').click();
  assert.equal(valOf(rowByTitle(root, '连接主机')), '已配置未连接');
  rowByTitle(root, '账号与安全').click();
  assert.equal(valOf(rowByTitle(pageOf(root, '账号与安全'), '连接主机')),
    '已配置未连接');
  // 探活连上：update 推 connectState，右值即时跟上
  h.update({ connectState: 'connected' });
  assert.equal(valOf(rowByTitle(pageOf(root, '账号与安全'), '连接主机')), '已连接');
  const back = [...root.querySelectorAll('.settings__view')]
    .find((v) => !v.hidden).querySelector('.settings__page-back');
  back.click();
  assert.equal(valOf(rowByTitle(root, '连接主机')), '已连接');
  // 掉线回落已配置未连接，不粘着已连接
  h.update({ connectState: 'offline' });
  assert.equal(valOf(rowByTitle(root, '连接主机')), '已配置未连接');
  h.destroy?.();
  // props 通路：me 路由带 connectState 且在依赖表里
  const props = read('src/app/props.js');
  assert.match(props, /connectState: s\.connectState/);
  assert.match(props, /me: \[[^\]]*'connectState'/);
  // 主机页摘要同样只报配置，不报已连上
  const cfg = read('src/components/settings-config.js');
  assert.doesNotMatch(cfg, /已连上主机/);
  assert.match(cfg, /已配置主机/);
});

test('R6-4 模型列表每行状态右值、警告盒与两钮说明去孤字', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '模型 API').click();
  const values = [...root.querySelectorAll('.settings__provider-value')];
  assert.ok(values.length >= 9, '供应商行齐');
  for (const v of values) {
    assert.ok(v.textContent.trim(), '每行右值不空');
    assert.equal(v.textContent, '未配置');
    assert.equal(v.dataset.kind, 'none');
  }
  h.destroy?.();
  const settings = read('src/components/settings.js');
  assert.match(settings, /去「本地模型」设好就能聊，不会偷走远程。/,
    '警告盒短句收尾不孤字');
  assert.doesNotMatch(settings, /她不会偷偷走外面的服务/);
  assert.match(settings, /「保存并测试」存下再测；「测试连接」只测不存。/,
    '两钮说明一行收尾');
});
