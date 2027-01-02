// 设置 R2 阻塞修复钉子（2027-01-02 双席复评 UI8.4/体验7.6）：
// 返回落点污染、通知两份同步、供应商进门误报/串家、外观右值、
// 陪伴依赖置灰补全、模型页去重。CSS 静态闸同文件尾。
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

// 当前 DeepSeek，另存一条 MiniMax（复评截图同款局面）
function fakeLlm() {
  return {
    cfg: {
      base: 'https://api.deepseek.com/anthropic', key: 'saved-key-123456',
      model: 'deepseek-flash', protocol: 'anthropic', providerId: 'deepseek',
    },
    profiles: [
      { id: 'p-ds', label: 'deepseek-flash', sub: 'DeepSeek', model: 'deepseek-flash',
        base: 'https://api.deepseek.com/anthropic', protocol: 'anthropic',
        providerId: 'deepseek', hasKey: true, current: true },
      { id: 'p-mm', label: 'MiniMax-M4', sub: 'MiniMax 国内', model: 'MiniMax-M4',
        base: 'https://api.minimax.cn/anthropic', protocol: 'anthropic',
        providerId: 'minimax-cn', hasKey: true, current: false },
    ],
    privateMode: false,
    save(c) { this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; this.profiles = []; },
    setPrivateMode(v) { this.privateMode = v; },
    setMemoryAutoRemember() {},
    cachedModels: () => null,
    async discoverModels() {
      return { models: ['MiniMax-M4', 'MiniMax-M3.1-Flash'], fetchedAt: Date.now(),
        fromCache: false, stale: false, defaultModel: '', defaultReason: '' };
    },
    async switchProfile() {}, async removeProfile() { return { removed: true }; },
  };
}
function mount() {
  const root = document.createElement('main');
  document.body.replaceChildren(root);
  const h = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {}, onGoto() {},
    llm: fakeLlm(),
    sync: { cfg: {}, save() {}, clear() {} },
    counts: {}, storage: { total: 0, parts: [] },
  });
  return { root, h };
}
const rowByTitle = (root, title) => [...root.querySelectorAll('.settings__entry-row')]
  .find((b) => b.querySelector('.settings__entry-title')?.textContent === title);
const visiblePage = (root) => [...root.querySelectorAll('.settings__view')]
  .find((v) => !v.hidden);
const clickBack = (root) => visiblePage(root)
  .querySelector('.settings__page-back').click();

test('返回落点不污染：账号→模型后菜单进数据页，返回落设置菜单', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  assert.equal(root.dataset.meView, 'settings');
  rowByTitle(root, '账号与安全').click();
  assert.equal(root.dataset.meView, 'account');
  rowByTitle(root, '模型 API Key').click();
  assert.equal(root.dataset.meView, 'model');
  clickBack(root);
  assert.equal(root.dataset.meView, 'account', '模型返回账号（来路保留）');
  clickBack(root);
  assert.equal(root.dataset.meView, 'settings');
  rowByTitle(root, '数据与私密').click();
  assert.equal(root.dataset.meView, 'privacy');
  clickBack(root);
  assert.equal(root.dataset.meView, 'settings',
    '菜单进数据页返回落设置菜单，不落账号页（阻塞 A）');
  h.destroy?.();
});

test('返回落点不污染：模型经账号、陪伴经通知后菜单进，返回落设置', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  rowByTitle(root, '模型 API Key').click();
  assert.equal(root.dataset.meView, 'model');
  clickBack(root);
  assert.equal(root.dataset.meView, 'account');
  clickBack(root);
  rowByTitle(root, '模型 API').click();
  clickBack(root);
  assert.equal(root.dataset.meView, 'settings', '菜单进模型返回设置');
  rowByTitle(root, '新消息通知').click();
  const notify = root.querySelector('[aria-label="新消息通知"]');
  [...notify.querySelectorAll('.settings__entry-row')]
    .find((b) => b.textContent.includes('让她主动惦记我')).click();
  assert.equal(root.dataset.meView, 'companion');
  clickBack(root);
  assert.equal(root.dataset.meView, 'notify', '陪伴返回通知（来路保留）');
  clickBack(root);
  rowByTitle(root, '陪伴设置').click();
  clickBack(root);
  assert.equal(root.dataset.meView, 'settings', '菜单进陪伴返回设置');
  h.destroy?.();
});

test('通知指路同步：通知页无开关，点只读行进陪伴页关总闸置灰（含补全 8 开关）', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '新消息通知').click();
  const notify = root.querySelector('[aria-label="新消息通知"]');
  // R4：总闸只留陪伴页，通知页是只读状态行+跳转
  assert.equal(notify.querySelectorAll('.settings__switch[role="switch"]').length, 0,
    '通知页零开关');
  rowByTitle(notify, '让她主动惦记我').click();
  assert.equal(root.dataset.meView, 'companion', '点指路行直达陪伴页');
  const masterRow = [...root.querySelectorAll('.avatar-picker__care-row')]
    .find((r) => r.textContent.includes('让她主动惦记我'));
  if (masterRow.getAttribute('aria-checked') !== 'true') masterRow.click();
  masterRow.click(); // 关总闸
  assert.equal(masterRow.getAttribute('aria-checked'), 'false');
  const care = [...root.querySelectorAll('.avatar-picker__care-row')];
  const byLabel = (t) => care.find((r) => r.textContent.includes(t));
  assert.equal(byLabel('让她主动惦记我').getAttribute('aria-checked'), 'false',
    '进陪伴页 refresh，主开关同真源');
  for (const t of ['被冷落的她也会惦记你', '久未聊想念', '提醒与任务报信',
    '深夜催睡', '情绪高点发系统通知', '饭点下班发系统通知',
    '知道我的日程', '帮我留意重要短信', '出门前说天气', '到家跟我打招呼']) {
    assert.equal(byLabel(t).disabled, true, `${t} 主开关关时置灰`);
  }
  // 近义分清：App 里开口（greeting）不受通知主开关影响
  assert.equal(byLabel('情绪高点她先开口').disabled, false);
  assert.equal(byLabel('饭点下班她先开口').disabled, false);
  assert.doesNotMatch(root.textContent, /情绪高点主动发|饭点下班关心你|情绪高点发通知(?!系统)/);
  h.destroy?.();
});

test('供应商详情进门：不误报未保存、模型名不串家、说明一行', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '模型 API').click();
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  assert.equal(root.dataset.meView, 'model-detail');
  const modelInput = [...root.querySelectorAll('input')]
    .find((i) => (i.id || '').endsWith('-llm-model'));
  assert.equal(modelInput.value, 'MiniMax-M4',
    '这家保存过回填这家的模型，不串 deepseek-flash');
  const detail = root.querySelector('.settings__model-detail');
  assert.doesNotMatch(detail.textContent, /有未保存修改/, '进门不误报');
  assert.match(detail.textContent, /未启用/, '徽章未X式');
  assert.doesNotMatch(detail.textContent, /还没切换到这家|已选 MiniMax/);
  assert.doesNotMatch(detail.textContent, /旧 key 不会带过来，填这家的 key。/,
    '占位与脚注不复读');
  assert.doesNotMatch(detail.textContent, /粘上 key 后模型列表会自动出现，点选即可/);
  const note = detail.querySelector('.settings__provider-head-note');
  assert.doesNotMatch(note.textContent, /画图|朗读/, '说明砍半：额度句不上屏');
  // 回列表进当前家：模型是当前家的，同样不误报
  clickBack(root);
  root.querySelector('[data-provider-id="deepseek"]').click();
  assert.equal(modelInput.value, 'deepseek-flash');
  assert.doesNotMatch(detail.textContent, /有未保存修改/);
  assert.doesNotMatch(detail.textContent, /当前用的就是/, '名字不三重复');
  h.destroy?.();
});

test('外观右值报浅色/深色；模型页常用不复读当前、无孤行', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  assert.equal(rowByTitle(root, '外观')
    .querySelector('.settings__entry-value').textContent, '浅色');
  rowByTitle(root, '模型 API').click();
  const modelPage = [...root.querySelectorAll('.settings__subpage')]
    .find((v) => v.getAttribute('aria-label') === '模型 API');
  assert.doesNotMatch(modelPage.textContent, /key 只存这台手机。/,
    '反馈条下孤行已删');
  const saved = modelPage.querySelector('.settings__saved-models');
  assert.doesNotMatch(saved.textContent, /当前使用|deepseek-flash/,
    '常用只列可切换，当前只在状态卡报');
  assert.match(saved.textContent, /MiniMax-M4/);
  h.destroy?.();
});

test('R2 CSS 静态闸：禁用可读/绿横幅克制/圆角12/占位裁切/头像克制', () => {
  const css = read('src/components/subpage-polish.css');
  const r2 = css.slice(css.indexOf('设置 R2 阻塞修复'));
  assert.ok(r2.length > 500, 'R2 段存在');
  assert.match(r2, /switch-row--disabled,\s*\n\.avatar-picker__care-row--disabled\{opacity:1\}/,
    '禁用态不再整行 .45 洗白');
  assert.doesNotMatch(css, /set-switch\) 38%/,
    'R3 删半绿：禁用轨不再灰绿');
  assert.match(r2, /status\[data-kind="ok"\]\{\s*\n\s*background:var\(--set-plate\)/,
    '成功反馈灰底，不整块绿');
  assert.match(r2, /\.settings__model-row\{/, '模型列表行');
  assert.match(r2, /model-row-check\{color:var\(--set-check\)/, '选中桃粉对勾');
  assert.match(r2, /settings__field input\{padding:0/, '占位裁切修：input 不叠 padding');
  assert.match(r2, /border-radius:12px\}/, '卡圆角收 12');
  assert.match(css, /settings__account-img--preset\{filter:grayscale\(1\)\}/,
    'R3 账号预设头像灰阶去红棕');
  assert.match(r2, /settings__subpage \.settings__hint\{margin:12px 20px\}/,
    '脚注边距统一 20');
});

test('账号页私密行是真开关：原地拨动不跳页，与私密页同账', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '账号与安全').click();
  const account = root.querySelector('[aria-label="账号与安全"]');
  const sw = account.querySelector('[aria-label="私密模式"]');
  assert.equal(sw.getAttribute('role'), 'switch');
  assert.equal(sw.getAttribute('aria-checked'), 'false');
  sw.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(root.dataset.meView, 'account', '拨开关不跳页');
  assert.equal(sw.getAttribute('aria-checked'), 'true');
  clickBack(root);
  rowByTitle(root, '数据与私密').click();
  const privacy = root.querySelector('[aria-label="数据与私密"]');
  const psw = [...privacy.querySelectorAll('[role="switch"]')]
    .find((x) => x.getAttribute('aria-label')?.includes('私密'));
  assert.equal(psw?.getAttribute('aria-checked'), 'true',
    '私密页开关同真源');
  h.destroy?.();
});

test('两段确认武装态离页解除：返回再进点同一行不直达执行', async () => {
  const { root, h } = mount();
  rowByTitle(root, '设置').click();
  rowByTitle(root, '系统提示词').click();
  const btn = [...root.querySelectorAll('button')]
    .find((b) => b.textContent === '恢复默认');
  btn.click();
  assert.equal(btn.textContent, '再点一次，确认恢复默认');
  clickBack(root);
  rowByTitle(root, '系统提示词').click();
  assert.equal(btn.textContent, '恢复默认', '离页武装解除');
  h.destroy?.();
});
