// 设置子页设计稿 v2 回归（2027-01-02）：菜单图标牌+分组灰标题+右值、
// 晚安只归陪伴节奏行、心情去分数、主题桃粉对勾、黑主钮/红只危险。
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

async function mount() {
  const { mountSettings } = await import('../src/components/settings.js');
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  let goodnight = 0;
  const h = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    onGoodnight: () => { goodnight += 1; },
    llm: {
      cfg: { model: 'mock-1' }, privateMode: false,
      save() {}, clear() {}, setPrivateMode() {}, setMemoryAutoRemember() {},
      cachedModels: () => null,
      async discoverModels() { return { models: [], fetchedAt: Date.now() }; },
    },
    sync: { cfg: {}, save() {}, clear() {} },
    counts: {}, storage: { total: 2048, parts: [{ label: '记忆库', bytes: 2048 }] },
  });
  return { root, h, goodnight: () => goodnight };
}
const rowByTitle = (root, title) => [...root.querySelectorAll('.settings__entry-row')]
  .find((b) => b.querySelector('.settings__entry-title')?.textContent === title);

test('设置菜单：分组灰标题+图标牌+右值，底部无晚安', async () => {
  const { root, h } = await mount();
  const page = root.querySelector('.settings__settings-page');
  const titles = [...page.querySelectorAll('.settings__group-title')].map((e) => e.textContent);
  assert.deepEqual(titles, ['账号与通知', '外观', '模型与连接', '数据']);
  for (const row of page.querySelectorAll('.settings__entry-row')) {
    assert.ok(row.querySelector('.settings__entry-chip svg'), '每行左图标牌');
  }
  assert.doesNotMatch(page.textContent, /说晚安/);
  assert.equal(rowByTitle(root, '陪伴设置')
    .querySelector('.settings__entry-value').textContent, '普通助理');
  h.destroy?.();
});

test('陪伴节奏行：晚安右值时间点按触发，早安同级', async () => {
  const { root, h, goodnight } = await mount();
  const rows = [...root.querySelectorAll('.companion-settings__rhythm')];
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /晚安招呼/);
  assert.match(rows[0].querySelector('.settings__entry-value').textContent, /^\d{2}:00$/);
  assert.match(rows[1].textContent, /早安招呼/);
  rows[0].click();
  assert.equal(goodnight(), 1, '晚安行点按走 onGoodnight');
  h.destroy?.();
});

test('她的心情去分数/进度条，主题列表行对勾', async () => {
  const { root, h } = await mount();
  const emotion = root.querySelector('[aria-label="她的心情"]');
  assert.doesNotMatch(emotion.textContent, /好感度|亲密度\s*\d|涨|跌/);
  assert.match(emotion.textContent, /相处状态/);
  assert.match(emotion.textContent, /重置相处状态/);
  const theme = root.querySelector('[aria-label="主题装扮"]');
  assert.equal(theme.querySelectorAll('.settings__theme-opt').length, 2);
  assert.equal(theme.querySelector('.settings__theme-thumb'), null, '无图片卡');
  assert.match(theme.textContent, /浅色（桃白）/);
  h.destroy?.();
});

test('设计稿 v2 CSS 静态闸：黑主钮/桃粉对勾/红只危险/行高54', () => {
  const css = read('src/components/subpage-polish.css');
  const v2 = css.slice(css.indexOf('设置子页设计稿 v2'));
  assert.match(v2, /settings__btn--primary[\s\S]{0,200}background:var\(--text\)/, '黑底主钮');
  assert.match(v2, /\.settings__theme-check\{[^}]*color:var\(--set-check\)/, '桃粉对勾');
  assert.match(v2, /\.settings__danger-row\{[^}]*color:var\(--set-danger\)/, '红只危险行');
  assert.match(v2, /\.settings__settings-page \.settings__entry-row\{min-height:54px/, '行高54');
  assert.match(v2, /background:var\(--set-plate\)/, '浅灰图标牌');
  const tokens = read('src/styles/tokens.css');
  assert.match(tokens, /--set-check: #c2436b/);
  assert.match(tokens, /--set-danger: #e5484d/);
});
