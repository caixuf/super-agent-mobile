// R8 修复线 2 定向测试：mountField.update 全生效（label/icon/
// required/hint/error 从无到有/从有到无）、export_trimmed UI 三处
// 上屏（导出句/导入预览/导入结果）、备份解析在途 busy 明说+取消可达。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const prim = await import('../src/components/primitives.js');
const { mountSettings } = await import('../src/components/settings.js');

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-me');
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));

test('R8B mountField.update 全生效：label/icon/required/hint/error 增删改', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const field = prim.mountField(root, { id: 'r8b-f', ariaLabel: '旧名', value: 'v1' });
  const label = root.querySelector('.prim-field__label');
  const iconBox = root.querySelector('.prim-field__ic');
  const req = root.querySelector('.prim-field__req');
  assert.equal(label.hidden, true, '无 label 时隐藏');
  assert.equal(iconBox.hidden, true, '无 icon 时隐藏');
  assert.equal(req.hidden, true);

  field.update({ label: '主机地址', icon: 'wifi', required: true,
    hint: '填局域网地址', error: '地址不对', ariaLabel: '新名',
    placeholder: 'http://…', value: 'v2' });
  assert.equal(label.hidden, false, 'update 加 label 生效');
  assert.match(label.textContent, /主机地址/);
  assert.equal(label.getAttribute('for'), 'r8b-f');
  assert.equal(iconBox.hidden, false, 'update 加 icon 生效');
  assert.match(iconBox.innerHTML, /<svg/);
  assert.equal(req.hidden, false, 'update 加 required 星号生效');
  assert.equal(field.input.getAttribute('aria-required'), 'true');
  assert.equal(field.hintEl.hidden, false);
  assert.match(field.hintEl.textContent, /填局域网地址/);
  assert.equal(field.errEl.hidden, false);
  assert.match(field.errEl.textContent, /地址不对/);
  assert.equal(field.input.getAttribute('aria-label'), '新名');
  assert.equal(field.input.placeholder, 'http://…');
  assert.equal(field.input.value, 'v2');

  field.update({ label: '改名了', icon: 'cloud', required: false,
    hint: '', error: '', disabled: true, readOnly: true, clearable: false });
  assert.match(label.textContent, /改名了/);
  assert.equal(iconBox.hidden, false, '换 icon 仍显示');
  assert.equal(req.hidden, true, 'required 关星号隐藏');
  assert.equal(field.input.getAttribute('aria-required'), null);
  assert.equal(field.hintEl.hidden, true);
  assert.equal(field.errEl.hidden, true);
  assert.equal(field.input.disabled, true);
  assert.equal(field.input.readOnly, true);
  assert.equal(root.querySelector('.prim-field__clear').hidden, true,
    'clearable 关清除钮隐藏');

  field.update({ label: '', icon: '', disabled: false, readOnly: false, clearable: true });
  assert.equal(label.hidden, true, 'label 清空隐藏');
  assert.equal(iconBox.hidden, true, 'icon 清空隐藏');
  assert.equal(root.querySelector('.prim-field__clear').hidden, false,
    'clearable 开+有值清除钮回来');
  field.destroy();
});

// 引擎形状 fake：previewBackup 带 counts.trimmed + exportTrimmed 分项
// （storage.previewBackup 真形状），exportBackup 给可解析 payload。
const TRIMMED_PREVIEW = {
  kind: 'super-agent-memory-backup', schema: 1, exported_at: Date.now(),
  checksumOk: true,
  counts: { items: 2000, active: 1900, candidate: 100, tombstones: 2000,
    expiredOrSuperseded: 0, invalid: 0, trimmed: 3500 },
  exportTrimmed: { items: 500, live_items: 500, tombstones: 2000, edges: 1000,
    audit: 0, history_entries: 0, evidence_ledger_entries: 0, vec: 12,
    version_renumbered: 0, sanitized_fields: 0 },
};
function trimmedMemory(extra = {}) {
  const text = JSON.stringify({ payload: JSON.stringify({ items: [] }) });
  return {
    exportBackup: () => text,
    previewBackup: async () => structuredClone(TRIMMED_PREVIEW),
    importBackup: () => ({ added: 2000, skipped: 0, tombstoned: 2000, rejected: 0 }),
    ...extra,
  };
}
function mountMe(memory, backupEnv) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: { cfg: {}, privateMode: false, save() {}, clear() {},
      setPrivateMode() {}, cachedModels: () => null },
    sync: { cfg: {}, save() {}, clear() {} },
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] }, memory, backupEnv,
  });
  return { root, settings };
}

test('R8B trimmed 三处上屏：导出句/导入预览/导入结果都明说裁剪数', async () => {
  const downloads = [];
  const { root, settings } = mountMe(trimmedMemory(), {
    capacitor: null, navigator: {},
    download: (filename, text) => downloads.push({ filename, text }),
  });
  btnByText(root, '导出备份').click();
  await tick(60);
  assert.equal(downloads.length, 1);
  assert.match(root.textContent, /裁掉了 3500 条/, '导出处明说裁剪总数');
  assert.match(root.textContent, /记忆条目 500 条（其中还没忘掉的 500 条）/);
  assert.match(root.textContent, /已忘掉记录 2000 条/);
  assert.match(root.textContent, /关联边 1000 条/);
  assert.match(root.textContent, /卸载\/换机后被裁掉的就找不回来了/);
  assert.match(root.textContent, /向量 12 条/, '附带数据舍弃也明说');

  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  paste.value = downloads[0].text;
  btnByText(root, '解析并预览').click();
  await tick(60);
  const preview = root.querySelector('.settings__backup-preview');
  assert.equal(preview.hidden, false);
  assert.match(preview.textContent, /裁掉了 3500 条/, '导入预览明说裁剪');
  assert.match(preview.textContent, /导入也不会回来/);

  btnByText(root, '确认合并导入').click();
  await tick(60);
  assert.match(root.textContent, /合并导入完成/);
  assert.match(root.textContent, /裁掉了 3500 条/, '导入结果明说裁剪');
  settings.destroy();
});

test('R8B trimmed=0 不吓人：无裁剪句', async () => {
  const memory = trimmedMemory({
    previewBackup: async () => ({
      ...structuredClone(TRIMMED_PREVIEW),
      counts: { ...TRIMMED_PREVIEW.counts, trimmed: 0 }, exportTrimmed: null,
    }),
  });
  const { root, settings } = mountMe(memory, {
    capacitor: null, navigator: {}, download: () => {},
  });
  btnByText(root, '导出备份').click();
  await tick(60);
  assert.doesNotMatch(root.textContent, /裁掉了/);
  settings.destroy();
});

test('R8B 解析在途 busy 明说+取消可达，晚到结果不复活', async () => {
  let resolvePreview;
  const memory = trimmedMemory({
    previewBackup: () => new Promise((r) => { resolvePreview = r; }),
  });
  const { root, settings } = mountMe(memory, { capacitor: null, navigator: {} });
  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  paste.value = '{"payload":"{\\"items\\":[]}"}';
  btnByText(root, '解析并预览').click();
  await tick(10);
  const parseBox = root.querySelector('.settings__backup-parse');
  assert.equal(parseBox.hidden, false, '解析中 busy 区上屏');
  assert.match(parseBox.textContent, /正在解析粘贴的文本/);
  assert.match(parseBox.textContent, /现有记忆没动/);
  const cancelBtn = btnByText(parseBox, '取消解析');
  assert.ok(cancelBtn, '取消钮在途可达');
  cancelBtn.click();
  assert.equal(parseBox.hidden, true, '取消后 busy 区收起');
  assert.match(root.textContent, /已取消解析/);
  resolvePreview(structuredClone(TRIMMED_PREVIEW));
  await tick(60);
  assert.equal(root.querySelector('.settings__backup-preview').hidden, true,
    '晚到结果不复活已取消预览');
  assert.doesNotMatch(root.textContent, /备份已解析/);
  settings.destroy();
});

test('R8B 解析正常完成：busy 收起、预览上屏', async () => {
  let resolvePreview;
  const memory = trimmedMemory({
    previewBackup: () => new Promise((r) => { resolvePreview = r; }),
  });
  const { root, settings } = mountMe(memory, { capacitor: null, navigator: {} });
  btnByText(root, '粘贴文本导入').click();
  root.querySelectorAll('.settings__backup-text')[1].value = '{"payload":"{\\"items\\":[]}"}';
  btnByText(root, '解析并预览').click();
  await tick(10);
  assert.equal(root.querySelector('.settings__backup-parse').hidden, false);
  resolvePreview(structuredClone(TRIMMED_PREVIEW));
  await tick(60);
  assert.equal(root.querySelector('.settings__backup-parse').hidden, true, '完成 busy 收起');
  assert.equal(root.querySelector('.settings__backup-preview').hidden, false, '预览上屏');
  settings.destroy();
});
