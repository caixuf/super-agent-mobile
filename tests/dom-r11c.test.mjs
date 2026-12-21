// R11 修复线 3（体验 P3 两件）回归：
// 1) modeBar 等分断崖：壳宽封顶 430px 但媒体查询按视口判，
//    440/480 视口降级态回 106px。等分口径去视口条件常开
//    （:has(.is-warn):not(:has(.is-long)) 本身即条件），矮横屏
//    已有 nowrap 单行口径、恢复自然宽防 760 壳 pill 拉伸。
//    真渲染量测（双主题 360/390/430/440/480+800×600/1024×768
//    降级与三段 modeBar 全 54px、段高 44、overflowX=0；932×430
//    矮横屏 46px 自然 pill；私密长段整行、正常无 warn 态 pill
//    自然宽不受影响，见汇报）。
// 2) 短 key 点「刷新列表」被闸时面板 meta 仍挂「刚拉到的列表」
//    就近无反馈：meta 同步明说这次没拉、列表还是上次的 + 旧
//    列表 stale 标注，与字段级文案不复读；零出站保持（R10 闸）。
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

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
function freshRoot(id = 'screen-me') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}

test('R11C modeBar 等分常开：无视口断点、长段/正常态不触发、矮横屏自然宽', () => {
  const css = readFileSync(join(rootDir, 'src/components/app-shell.css'), 'utf8');
  // 断崖根源不许回退：壳封顶 430，任何按视口 max-width 包等分
  // 都会让 440/折叠/高横屏降级态回 106px。
  assert.doesNotMatch(css, /@media \(max-width: 430px\)/,
    '等分不按视口判（440/480 降级 modeBar 54px 不回 106px）');
  const eqStart = css.indexOf('.app-shell__modebar:has(.app-shell__mode-seg.is-warn)');
  const eqEnd = css.indexOf('@media (max-width: 390px)');
  assert.ok(eqStart >= 0 && eqEnd > eqStart, '常开等分段存在');
  const eq = css.slice(eqStart, eqEnd);
  // 触发条件本身即口径：warn 在场才等分（正常无 warn 态 pill
  // 自然宽不受影响），is-long 在场整段排除（私密长段整行）。
  assert.match(eq, /:has\(\.app-shell__mode-seg\.is-warn\):not\(:has\(\.app-shell__mode-seg\.is-long\)\)/,
    'warn 触发 + 长段排除（正常态/私密长段口径不破）');
  assert.match(eq, /flex-wrap: nowrap/, '等分态不折两行');
  assert.match(eq, /mode-seg:not\(\.is-long\) \{\s*\n\s*flex: 1 1 0; min-width: 0; white-space: normal;/,
    '短段等分并排、段内折行不截断');
  assert.doesNotMatch(eq, /mode-seg[^{]*\{[^}]*min-height:\s*(?:[0-3]\d|4[0-3])px/,
    '热区不缩到 44 以下');
  // 私密长段整行口径本体保留
  assert.match(css, /\.app-shell__mode-seg\.is-long \{\s*\n\s*flex: 1 1 100%;/,
    '长段整行占满（私密恢复路径全可见）');
  // 矮横屏：壳 760 + nowrap 已单行，等分恢复自然宽防 pill 拉伸
  const land = css.slice(css.lastIndexOf('@media (orientation: landscape)'));
  assert.match(land,
    /modebar:has\(\.app-shell__mode-seg\.is-warn\):not\(:has\(\.app-shell__mode-seg\.is-long\)\):not\(:has\(\.app-shell__mode-seg\.is-stacked\)\)\s*\n\s*\.app-shell__mode-seg:not\(\.is-long\) \{\s*\n\s*flex: none; white-space: nowrap;/,
    '矮横屏降级段自然宽单行（不拉伸成横幅；R16 P3-1 叠加摘要条同排除）');
  assert.match(land, /\.app-shell__mode-seg\.is-long \{\s*\n\s*flex: 1 1 auto;/,
    '横屏长段收缩占剩余宽口径保留');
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
const countingLlm = ({ cached = true } = {}) => ({
  cfg: { ...CFG }, privateMode: false, discoverCalls: [],
  save(c) { this.cfg = { ...this.cfg, ...c }; },
  clear() {}, setPrivateMode() {},
  cachedModels: () => (cached ? {
    models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-coder'],
    fetchedAt: Date.now() - 60000, stale: false,
  } : null),
  async discoverModels(args) {
    this.discoverCalls.push(args);
    return {
      models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-coder'],
      fetchedAt: Date.now(), fromCache: false,
      stale: false, defaultModel: 'deepseek-chat', defaultReason: 'current',
    };
  },
});
const keyInputOf = (root) => root.querySelectorAll('.prim-field__input')
  .find((i) => i.id.endsWith('-llm-key'));

test('R11C 短 key 点刷新被闸：meta 就近明说没拉新列表，不挂刚拉到、不复读、零出站', async () => {
  const llm = countingLlm();
  const { root, settings } = mountMe(llm);
  const keyInput = keyInputOf(root);
  const meta = () => root.querySelector('.settings__model-meta').textContent;
  // 先真拉一次，meta 挂「刚拉到的列表」（评审复现前置态）
  keyInput.value = 'sk-long-enough-key';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 1, '长 key 刷新真出站');
  assert.match(meta(), /刚拉到的列表（.*共 3 个）/, '前置态 meta 为刚拉到');
  // 换短 key 点刷新：被闸，meta 就近明说、清刚拉到表述
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 1, '短 key 刷新零出站（R10 闸保持）');
  assert.match(meta(), /key 太短，这次没拉新列表，列表还是上次拉到的。/,
    'meta 就近明说短 key 原因 + 列表是上次的');
  assert.doesNotMatch(meta(), /刚拉到的列表/, '不再挂刚拉到冒充刷新成功');
  assert.doesNotMatch(meta(), /多半没粘全|不到 8 位/,
    'meta 不复读字段级位数/粘全文案');
  assert.match(root.textContent,
    /这个 key 太短了（不到 8 位），多半没粘全；粘全后会自动拉模型列表。/,
    '字段级人话保持（两处分工不冲突）');
  assert.match(root.querySelector('.settings__model-list').className,
    /settings__model-list--stale/, '旧列表 stale 标注（与刷新失败路同口径）');
  assert.equal(root.querySelectorAll('.settings__model-btn').length, 3,
    '旧列表保留可点选，不清空');
  // 再点一次仍同口径、仍零出站（不因重复点击变假成功）
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 1, '重复点刷新仍零出站');
  assert.match(meta(), /这次没拉新列表/, '重复点击 meta 口径不变');
  // 粘全后刷新恢复：meta 回刚拉到、stale 标注清除
  keyInput.value = 'sk-long-enough-key-2';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 2, '粘全后刷新真出站');
  assert.match(meta(), /刚拉到的列表（.*共 3 个）/, '恢复后 meta 回刚拉到');
  assert.doesNotMatch(root.querySelector('.settings__model-list').className,
    /--stale/, '恢复后 stale 标注清除');
  settings.destroy();
});

test('R11C 短 key 被闸无旧列表：不硬弹面板、meta 不冒充已拉到', async () => {
  const llm = countingLlm({ cached: false });
  const { root, settings } = mountMe(llm);
  const keyInput = keyInputOf(root);
  const panel = root.querySelector('.settings__model-panel');
  assert.equal(panel.hidden, true, '无缓存面板初始收起');
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  root.querySelector('.settings__model-refresh').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, '短 key 零出站');
  assert.match(root.textContent, /这个 key 太短了（不到 8 位）/,
    '字段级明说（无面板时唯一反馈不缺席）');
  assert.equal(panel.hidden, true, '无旧列表不为一句 meta 硬弹空面板');
  assert.doesNotMatch(root.querySelector('.settings__model-meta').textContent,
    /刚拉到|还是上次/, 'meta 不冒充已拉到/旧列表');
  settings.destroy();
});
