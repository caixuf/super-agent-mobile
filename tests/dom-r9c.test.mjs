// R9 修复线 3（体验 P3 清零）回归：
// 1) 旧列表 401 标点补齐 + meta/状态卡同句去重（自动发现与刷新两路、
//    stale 旧列表路同口径）；
// 2) 英文名空格 home/secretary 同口径（我是 Nova / 我是小桃）；
// 3) 待办输入回车提交（输入法选词回车不提交）；
// 4) 语义降级态 360 小屏 modeBar 并排折行 CSS 静态断言
//    （真渲染量测：modeBar 106→54px、宫格底 648→596px，见汇报）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const { mountSettings } = await import('../src/components/settings.js');
const { mountHome } = await import('../src/components/home.js');
const { mountSecretary } = await import('../src/components/secretary.js');
const { mountTasks } = await import('../src/components/tasks.js');

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
function freshRoot(id = 'screen-me') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}
const count = (text, needle) => text.split(needle).length - 1;

const CFG = {
  base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
  model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
};
function mountMe(llm) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, llm,
    sync: { cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; } },
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  return { root, settings };
}
const fakeLlm = (extra) => ({
  cfg: { ...CFG }, privateMode: false,
  save(c) { this.cfg = { ...this.cfg, ...c }; },
  clear() {}, setPrivateMode() {},
  cachedModels: () => ({
    models: ['deepseek-chat'], fetchedAt: Date.now() - 60000, stale: false,
  }),
  ...extra,
});
const authError = () => Object.assign(
  new Error('key 被拒绝了（401）：检查有没有粘全、是不是这家的 key、是否已过期'),
  { kind: 'auth', hint: '也可以手动填模型名，不影响保存。' });

test('R9C 旧列表 401 标点补齐+同句只留 meta（自动发现与刷新两路）', async () => {
  const llm = fakeLlm({
    async discoverModels() { throw authError(); },
  });
  const { root, settings } = mountMe(llm);
  const meta = () => root.querySelector('.settings__model-meta').textContent;
  // 路一：点同家供应商触发自动发现（已存 key 同 origin）
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick();
  assert.match(meta(), /旧列表（这次没拉到新列表）：key 被拒绝了（401）：检查有没有粘全、是不是这家的 key、是否已过期。也可以手动填模型名，不影响保存。/);
  assert.doesNotMatch(root.textContent, /是否已过期 也可以/, '句间缺句号已补');
  assert.equal(count(root.textContent, 'key 被拒绝了'), 1, '真因全屏只说一遍');
  assert.equal(count(root.textContent, '也可以手动填模型名'), 1, '手填句全屏只说一遍');
  assert.match(root.textContent, /原因见上方模型列表面板/, '状态卡指向上方不复读');
  assert.match(root.textContent, /面板里现在显示的是旧列表/, '旧列表标注保留');
  // 路二：点「刷新列表」同口径
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.match(meta(), /是否已过期。也可以手动填模型名，不影响保存。/);
  assert.equal(count(root.textContent, 'key 被拒绝了'), 1, '刷新路真因仍只一遍');
  assert.equal(count(root.textContent, '也可以手动填模型名'), 1, '刷新路手填句仍只一遍');
  settings.destroy();
});

test('R9C stale 旧列表路 401 标点+去重同口径', async () => {
  const llm = fakeLlm({
    async discoverModels() {
      return {
        models: ['deepseek-chat'], fetchedAt: Date.now() - 60000,
        fromCache: true, stale: true, defaultModel: 'deepseek-chat',
        defaultReason: 'current',
        error: { kind: 'auth', status: 401, message: 'key 被拒绝了（401）：检查有没有粘全、是不是这家的 key、是否已过期' },
      };
    },
  });
  const { root, settings } = mountMe(llm);
  root.querySelector('.settings__model-refresh').click();
  await tick();
  const meta = root.querySelector('.settings__model-meta').textContent;
  assert.match(meta, /刷新没成功：key 被拒绝了（401）：.*是否已过期。先用 .* 的列表（还没过期，可以直接点选）；也可手填模型名。/);
  assert.equal(count(root.textContent, 'key 被拒绝了'), 1, 'stale 路真因只一遍');
  assert.equal(count(root.textContent, '也可手填模型名'), 1, 'stale 路手填句只一遍');
  assert.match(root.textContent, /原因见上方模型列表面板；当前选：deepseek-chat。/);
  settings.destroy();
});

test('R9C 英文名空格 home/secretary 同口径', () => {
  for (const [theme, want, ban] of [
    ['nova', /我是澜姐/, /我是 澜姐/], // v1.1 澜姐中文名不留空格
    ['xiaotao', /我是小桃/, /我是 小桃/],
  ]) {
    const homeRoot = freshRoot('screen-home');
    const home = mountHome(homeRoot, {
      theme, counts: {}, onAsk() {}, onGoto() {},
    });
    // 桃白消息列表无 hero 标题：名字口径落在会话行名 + 页脚问候，
    // 英文名空格规则仍由 secretary hero 守（同口径单源）。
    const rowName = homeRoot.querySelector('.home-row--pin .home-row__name').textContent;
    assert.match(rowName, theme === 'nova' ? /澜姐/ : /小桃/,
      `home ${theme} 会话行名字`);
    assert.doesNotMatch(rowName, / (澜姐|小桃)/, '中文名前不留空格');
    home.destroy();

    const secRoot = freshRoot('screen-secretary');
    const sec = mountSecretary(secRoot, { theme });
    assert.match(secRoot.querySelector('.sec-hero__greet').textContent, want,
      `secretary ${theme} 名字空格口径`);
    assert.doesNotMatch(secRoot.querySelector('.sec-hero__greet').textContent, ban);
    sec.destroy();
  }
});

test('R9C 待办输入回车提交、输入法选词回车不提交', () => {
  dom.localStorage.clear();
  const root = freshRoot('screen-tasks');
  const handle = mountTasks(root, {
    counts: { memoryCandidate: 0 }, syncConfigured: false,
    onGoto() {}, onCountsChange() {},
  });
  const input = root.querySelector('.tasks__input');
  assert.equal(input.getAttribute('enterkeyhint'), 'go');
  input.value = '19:00 读书';
  dom.keydown(input, 'Enter');
  assert.match(root.textContent, /读书/, '回车真添加');
  assert.equal(input.value, '', '添加后清空');
  assert.equal(handle.getCounts().tasksOpen, 1);
  // 中文输入法选词回车不误提交
  input.value = '20:00 瑜伽';
  dom.keydown(input, 'Enter', { isComposing: true });
  assert.doesNotMatch(root.textContent, /瑜伽/, '选词回车不提交');
  assert.equal(handle.getCounts().tasksOpen, 1);
  dom.keydown(input, 'Enter');
  assert.match(root.textContent, /瑜伽/, '选词结束回车提交');
  assert.equal(handle.getCounts().tasksOpen, 2);
  handle.destroy();
});

test('R9C 语义降级态小屏 modeBar 并排折行 CSS（长段排除）', () => {
  const css = readFileSync(join(rootDir, 'src/components/app-shell.css'), 'utf8');
  // R10 P3-1 等分扩 ≤430px、R11 P3-1 再去视口条件常开（壳封顶
  // 430、视口可 >430）：断言同 dom-r10c 法抽常开段（首处等分规则
  // 起、≤390 藏图标段前）+ 反回退 @media 430，本体断言不放水。
  assert.doesNotMatch(css, /@media \(max-width: 430px\)/,
    '等分口径不再按视口判（防回退 430 断点）');
  const eqStart = css.indexOf('.app-shell__modebar:has(.app-shell__mode-seg.is-warn)');
  const eqEnd = css.indexOf('@media (max-width: 390px)');
  assert.ok(eqStart >= 0 && eqEnd > eqStart, '常开等分段存在且在藏图标段之前');
  const block = css.slice(eqStart, eqEnd);
  assert.match(block, /modebar:has\(\.app-shell__mode-seg\.is-warn\):not\(:has\(\.app-shell__mode-seg\.is-long\)\)/,
    'warn 段在场且无长段才并排（私密长段整行口径不破）');
  assert.match(block, /flex-wrap: nowrap/, 'modeBar 不折两行');
  assert.match(block, /mode-seg:not\(\.is-long\) \{\s*\n\s*flex: 1 1 0; min-width: 0; white-space: normal;/,
    '短段等分并排、段内折行不截断');
  assert.doesNotMatch(block, /mode-seg[^{]*\{[^}]*min-height:\s*(?:[0-3]\d|4[0-3])px/,
    '热区不缩到 44 以下');
});
