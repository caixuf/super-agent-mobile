// R9 修复线 1 定向测试：connect 真拆（派单/管理/任务分区独立件、
// 本体 <800 行、行为文案不变）、备份 busy 早退收口（空/超大文本
// 取代在途解析后 busy 不残留）、mountField.update value:null 清值
// + secret 显示态换值重新掩码。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const prim = await import('../src/components/primitives.js');
const { mountConnect } = await import('../src/components/connect.js');
const sections = await import('../src/components/connect-sections.js');
const { mountSettings } = await import('../src/components/settings.js');

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
function freshRoot(id = 'screen-me') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));
const lineCount = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
  .replace(/\n$/, '').split('\n').length;

test('R9A connect 真拆：本体 <800 行，派单/管理/任务分区在独立件', () => {
  assert.ok(lineCount('../src/components/connect.js') < 800,
    `connect.js ${lineCount('../src/components/connect.js')} 行应 <800`);
  assert.ok(lineCount('../src/components/connect-sections.js') < 800,
    '分区件也不许长成新上帝组件');
  for (const name of ['renderDispatch', 'renderManage', 'renderTasks',
    'renderUnconfigured', 'renderHealth', 'guideSteps']) {
    assert.equal(typeof sections[name], 'function', `${name} 在 connect-sections.js`);
  }
  const body = readFileSync(new URL('../src/components/connect.js', import.meta.url), 'utf8');
  assert.match(body, /from '\.\/connect-sections\.js'/, '本体真 import 分区件');
  assert.doesNotMatch(body, /function renderDispatch|function renderManage/,
    '本体不再混居派单/管理渲染');
});

test('R9A 已连态分区行为不变：派单示例填充+发送、管理展开、任务卡', async () => {
  const root = freshRoot('screen-connect');
  const dispatched = [];
  const handle = mountConnect(root, {
    theme: 'xiaotao', status: 'connected', tier: 'home',
    config: { address: 'http://192.168.1.20:8765', addressKind: 'lan',
      tokenSaved: true, hostName: '家里主机' },
    health: { latencyMs: 12, version: '1.0', checks: [] },
    tasks: [{ id: 't1', title: '修 CI', botName: '主机', status: 'running',
      stage: '跑测试', progress: 40, updatedAt: Date.now() }],
    needYou: [],
    onDispatch: async (text) => { dispatched.push(text); },
    onTaskOpen() {}, onDisconnect() {}, onForgetHost() {},
  });
  assert.match(root.textContent, /派个重活给主机/);
  assert.match(root.textContent, /前台不阻塞，进度看卡片/);
  assert.match(root.textContent, /主机任务/);
  assert.match(root.textContent, /修 CI/);
  assert.match(root.textContent, /连接管理 · 一档 · 家里部署/);

  // 派单：示例填充 -> 发送 -> 成功文案（拆分前逐字）
  btnByText(root, '把这个仓库的 CI 修绿').click();
  const input = root.querySelector('[data-field="dispatchText"]');
  // shim 的 textarea value 不反射文本内容（真浏览器会），断言文本+计数
  assert.equal(input.textContent, '把这个仓库的 CI 修绿');
  assert.equal(root.querySelector('.connect__count').textContent, '12/2000');
  btnByText(root, '派给主机').click();
  await tick(20);
  assert.deepEqual(dispatched, ['把这个仓库的 CI 修绿']);
  assert.match(root.textContent, /已派给主机，进度在下方任务卡片里，前台照常聊天。/);

  // 管理：展开出配置表单 + 断开/忘记危险区，确认框文案不变
  root.querySelector('[data-act="manage-toggle"]').click();
  assert.match(root.textContent, /改地址或换档位会重新走配对与健康检查/);
  assert.ok(root.querySelector('[data-form="config"]'), '管理区配置表单在');
  root.querySelector('[data-act="forget"]').click();
  assert.match(root.textContent, /忘记这台主机？地址和连接密码会从这台手机删掉/);
  root.querySelector('[data-act="confirm-cancel"]').click();
  assert.doesNotMatch(root.textContent, /确认忘记/);
  handle.destroy();
});

test('R9A 未配置态分区行为不变：引导+配对主路径文案', () => {
  const root = freshRoot('screen-connect');
  const handle = mountConnect(root, {
    theme: 'nova', status: 'unconfigured', tier: 'home',
    config: {}, health: {}, tasks: [], needYou: [],
  });
  assert.match(root.textContent, /连上你的 super-agent，助理长出肌肉/);
  assert.match(root.textContent, /澜姐也是完整的个人助理/); // v1.1 中文名不留空格
  assert.match(root.textContent, /部署引导/);
  assert.match(root.textContent, /配对这台手机/);
  assert.match(root.textContent, /扫码配对（还没接入）/);
  assert.ok(root.querySelector('[data-field="pairCode"]'), '配对字段挂载');
  handle.destroy();
  // 中文名与「也是」之间不留空格（澜姐/小桃同口径）
  const root2 = freshRoot('screen-connect');
  const handle2 = mountConnect(root2, {
    theme: 'xiaotao', status: 'unconfigured', tier: 'home',
    config: {}, health: {}, tasks: [], needYou: [],
  });
  assert.match(root2.textContent, /小桃也是完整的个人助理/);
  assert.doesNotMatch(root2.textContent, /小桃 也是/);
  handle2.destroy();
});

test('R9A mountField.update value:null 清值（普通+secret）', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const field = prim.mountField(root, { id: 'r9a-f', label: '地址', value: 'v1' });
  field.update({ value: null });
  assert.equal(field.input.value, '', 'value:null 清值');
  field.update({ value: 'v2' });
  assert.equal(field.input.value, 'v2');
  field.update({}); // 无 value 键不动
  assert.equal(field.input.value, 'v2', 'undefined 不动值');
  field.destroy();

  const sroot = document.createElement('div');
  document.body.append(sroot);
  const secret = prim.mountField(sroot, {
    id: 'r9a-s', secret: true, secretLabel: '连接密码', value: 'tok-1',
  });
  secret.update({ value: null });
  assert.equal(secret.input.value, '', 'secret value:null 清值');
  assert.equal(secret.input.type, 'password');
  secret.destroy();
});

test('R9A secret 显示态：同值 update 不打断查看，换新值先掩码', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const field = prim.mountField(root, {
    id: 'r9a-eye', secret: true, secretLabel: '连接密码',
  });
  const eye = root.querySelector('.prim-field__eye');
  field.input.value = 'tok-old';
  dom.fire(field.input, 'input');
  eye.click();
  assert.equal(field.input.type, 'text', '眼睛显示刚输入值');
  assert.equal(eye.getAttribute('aria-pressed'), 'true');

  field.update({ value: 'tok-old', hint: '父层重渲染' });
  assert.equal(field.input.type, 'text', '同值 update 不打断查看');

  field.update({ value: 'tok-new-saved' });
  assert.equal(field.input.value, 'tok-new-saved');
  assert.equal(field.input.type, 'password', '换新值重新掩码，不裸奔');
  assert.equal(eye.getAttribute('aria-pressed'), 'false');

  eye.click();
  assert.equal(field.input.type, 'text');
  field.setValue('tok-third');
  assert.equal(field.input.type, 'password', 'setValue 换值同样先掩码');
  field.destroy();
});

// ---- 备份 busy 早退（settings-backup stageImport）----
const PREVIEW = {
  kind: 'super-agent-memory-backup', schema: 1, exported_at: Date.now(),
  checksumOk: true,
  counts: { items: 1, active: 1, candidate: 0, tombstones: 0,
    expiredOrSuperseded: 0, invalid: 0, trimmed: 0 },
  exportTrimmed: null,
};
function mountMe(previewBackup) {
  const root = freshRoot('screen-me');
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: { cfg: {}, privateMode: false, save() {}, clear() {},
      setPrivateMode() {}, cachedModels: () => null },
    sync: { cfg: {}, save() {}, clear() {} },
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    memory: {
      exportBackup: () => '{}',
      previewBackup,
      importBackup: () => ({ added: 0, skipped: 0, tombstoned: 0, rejected: 0 }),
    },
    backupEnv: { capacitor: null, navigator: {} },
  });
  btnByText(root, '粘贴文本导入').click();
  return { root, settings, paste: root.querySelectorAll('.settings__backup-text')[1] };
}

test('R9A 备份 busy：解析在途时粘贴空文本，busy 收起不残留', async () => {
  let resolvePreview;
  const { root, settings, paste } = mountMe(
    () => new Promise((r) => { resolvePreview = r; }));
  paste.value = '{"payload":"{\\"items\\":[]}"}';
  btnByText(root, '解析并预览').click();
  await tick(10);
  const parseBox = root.querySelector('.settings__backup-parse');
  assert.equal(parseBox.hidden, false, '解析 A 在途 busy 上屏');

  paste.value = '   ';
  btnByText(root, '解析并预览').click();
  await tick(10);
  assert.equal(parseBox.hidden, true, '空文本早退收 busy（R9 P3）');
  assert.match(root.textContent, /没有可导入的内容/);

  resolvePreview(structuredClone(PREVIEW)); // A 晚到：不复活、不重开 busy
  await tick(40);
  assert.equal(parseBox.hidden, true, '旧解析晚到 busy 仍收起');
  assert.equal(root.querySelector('.settings__backup-preview').hidden, true,
    '旧预览不复活');
  settings.destroy();
});

test('R9A 备份 busy：解析在途时粘贴超大文本，busy 收起不残留', async () => {
  let resolvePreview;
  const { root, settings, paste } = mountMe(
    () => new Promise((r) => { resolvePreview = r; }));
  paste.value = '{"payload":"{\\"items\\":[]}"}';
  btnByText(root, '解析并预览').click();
  await tick(10);
  const parseBox = root.querySelector('.settings__backup-parse');
  assert.equal(parseBox.hidden, false, '解析 A 在途 busy 上屏');

  paste.value = 'x'.repeat(20 * 1024 * 1024 + 1);
  btnByText(root, '解析并预览').click();
  await tick(10);
  assert.equal(parseBox.hidden, true, '超大文本早退收 busy（R9 P3）');
  assert.match(root.textContent, /内容太大了，不像记忆备份/);

  resolvePreview(structuredClone(PREVIEW));
  await tick(40);
  assert.equal(parseBox.hidden, true, '旧解析晚到 busy 仍收起');
  settings.destroy();
});
