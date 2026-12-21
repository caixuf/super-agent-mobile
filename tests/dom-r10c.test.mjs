// R10 修复线 3（体验 P3 清零）回归：
// 1) 降级 modeBar 等分口径 ≤380px 扩到 ≤430px（R11 P3-1 再去
//    视口条件常开，断言随口径适配、等分本体断言不放水）+
//    keep-all 词界断行 + ≤390px 三段藏图标让宽（真渲染量测：
//    双主题 360/390/430 降级 modeBar 全 54px、段高 44、
//    overflowX=0、390×740 宫格底 750 = 就绪态 750 不再额外压、
//    断行「未填模型 API ·/点这里去配置」「语义模型未加载 ·/
//    关键词兜底」词组不拆，见汇报）；
// 2) 刷新列表同走短 key 闸（与自动发现同文案、零出站；长 key 与
//    已保存 key 刷新不误伤）；
// 3) 待办空/纯空格回车不静默：行内轻提示 + 清旧可见反馈。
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
const { mountTasks } = await import('../src/components/tasks.js');

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
function freshRoot(id = 'screen-me') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}

test('R10C modeBar 等分常开（R11 去视口断点）+ keep-all 断词 + 三段藏图标 CSS', () => {
  const css = readFileSync(join(rootDir, 'src/components/app-shell.css'), 'utf8');
  // R11 P3-1：壳封顶 430 但视口可 >430（440/折叠/高横屏），等分
  // 不许再被视口 max-width 断点包住（断崖回 106px），常开段本体
  // 断言与 R10 同强度不放水。矮横屏恢复自然宽的覆盖段在横屏
  // media 内单独断言（见 dom-r11c），此处取常开段（首处等分规则
  // 起、≤390 藏图标段前）。
  assert.doesNotMatch(css, /@media \(max-width: 430px\)/,
    '等分口径不再按视口判（440/480 降级不再回 106px）');
  const eqStart = css.indexOf('.app-shell__modebar:has(.app-shell__mode-seg.is-warn)');
  const eqEnd = css.indexOf('@media (max-width: 390px)');
  assert.ok(eqStart >= 0 && eqEnd > eqStart, '常开等分段存在且在藏图标段之前');
  const block430 = css.slice(eqStart, eqEnd);
  assert.match(block430, /modebar:has\(\.app-shell__mode-seg\.is-warn\):not\(:has\(\.app-shell__mode-seg\.is-long\)\)/,
    'warn 段在场且无长段才等分（私密长段整行口径不破）');
  assert.match(block430, /flex-wrap: nowrap/, 'modeBar 不折两行（390 不再叠 106px）');
  assert.match(block430, /mode-seg:not\(\.is-long\) \{\s*\n\s*flex: 1 1 0; min-width: 0; white-space: normal;/,
    '短段等分并排、段内折行不截断');
  assert.match(block430, /word-break: keep-all; overflow-wrap: break-word;/,
    '词界断行（关键词兜底不拆），break-word 仅兜底防溢出');
  assert.doesNotMatch(block430, /overflow-wrap: anywhere/,
    'anywhere 碎词断行已去（关/键词兜底不再出现）');
  assert.doesNotMatch(block430, /mode-seg[^{]*\{[^}]*min-height:\s*(?:[0-3]\d|4[0-3])px/,
    '热区不缩到 44 以下');
  const block390 = css.match(/@media \(max-width: 390px\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(block390, /:has\(> :nth-child\(3\)\)[\s\S]*?\.app-shell__mode-seg:not\(\.is-long\) svg \{ display: none; \}/,
    '≤390 三段叠加藏装饰图标让宽给文案（三段全干净折两行）');
  // 380 旧断点不再独占 modeBar 口径（防回退到只修小屏）
  const block380 = css.match(/@media \(max-width: 380px\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.doesNotMatch(block380, /modebar:has/, 'modeBar 等分已迁常开口径，380 不留双份');
});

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
const countingLlm = () => ({
  cfg: { ...CFG }, privateMode: false, discoverCalls: [],
  save(c) { this.cfg = { ...this.cfg, ...c }; },
  clear() {}, setPrivateMode() {},
  cachedModels: () => ({
    models: ['deepseek-chat'], fetchedAt: Date.now() - 60000, stale: false,
  }),
  async discoverModels(args) {
    this.discoverCalls.push(args);
    return {
      models: ['deepseek-chat'], fetchedAt: Date.now(), fromCache: false,
      stale: false, defaultModel: 'deepseek-chat', defaultReason: 'current',
    };
  },
});
const keyInputOf = (root) => root.querySelectorAll('.prim-field__input')
  .find((i) => i.id.endsWith('-llm-key'));

test('R10C 刷新列表同走短 key 闸：同文案、零出站，长/已存 key 不误伤', async () => {
  const llm = countingLlm();
  const { root, settings } = mountMe(llm);
  const keyInput = keyInputOf(root);
  // typed 短 key 点刷新：此前绕闸直发吃 401，现与自动发现同待遇
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, '短 key 刷新零出站');
  assert.match(root.textContent,
    /这个 key 太短了（不到 8 位），多半没粘全；粘全后会自动拉模型列表。/,
    '字段级人话与自动发现路逐字一致');
  assert.doesNotMatch(root.querySelector('.settings__model-meta').textContent, /401|没拉到/,
    '不再吃一个 401 真因重复教育');
  // 粘全后刷新照常出站（闸不误伤）
  keyInput.value = 'sk-long-enough-key';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 1, '长 key 刷新真出站');
  assert.equal(llm.discoverCalls[0].key, 'sk-long-enough-key');
  settings.destroy();

  // typed 空、只用已保存 key 刷新：照常出站（存量短 key 不误伤）
  const llm2 = countingLlm();
  const second = mountMe(llm2);
  second.root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm2.discoverCalls.length, 1, '已保存 key 刷新出站');
  assert.equal(llm2.discoverCalls[0].key, CFG.key);
  second.settings.destroy();
});

test('R10C 待办空回车轻提示 + 清旧反馈，不静默不误读', () => {
  dom.localStorage.clear();
  const root = freshRoot('screen-tasks');
  const handle = mountTasks(root, {
    counts: { memoryCandidate: 0 }, syncConfigured: false,
    onGoto() {}, onCountsChange() {},
  });
  const input = root.querySelector('.tasks__input');
  const formErr = root.querySelector('.tasks__form-err');
  const feedback = root.querySelector('.tasks__feedback');
  input.value = '19:00 读书';
  dom.keydown(input, 'Enter');
  assert.equal(handle.getCounts().tasksOpen, 1);
  // 勾选完成产生可见反馈（旧 toast 挂屏的真路径）
  const box = root.querySelector('[data-act="toggle-box"]');
  box.checked = true;
  dom.fire(box, 'change');
  assert.match(feedback.textContent, /已完成「读书」/, '旧反馈在屏');
  // 空回车：轻提示明说 + 旧反馈清掉，不误读成本次提交反馈
  input.value = '';
  dom.keydown(input, 'Enter');
  assert.equal(formErr.hidden, false, '空提交行内轻提示可见');
  assert.match(formErr.textContent, /先写一条待办吧/);
  assert.equal(feedback.textContent, '', '旧「已完成」反馈已清，不挂屏');
  assert.equal(handle.getCounts().tasksTotal, 1, '空提交不新增');
  // 纯空格同口径
  input.value = '   ';
  dom.keydown(input, 'Enter');
  assert.equal(formErr.hidden, false, '纯空格同轻提示');
  assert.equal(handle.getCounts().tasksTotal, 1);
  // 之后正常添加不受影响，报错收起
  input.value = '20:00 瑜伽';
  dom.keydown(input, 'Enter');
  assert.equal(formErr.hidden, true, '正常添加后报错收起');
  assert.equal(handle.getCounts().tasksOpen, 1, '瑜伽真添加（读书已完成）');
  handle.destroy();
});
