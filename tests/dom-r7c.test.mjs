// R7 修复线 3 定向测试：settings 隐私闭合 + 预览竞态——
// 私密测试连接双卡拦截零外发、sync 孤儿/换 origin token 前置拦截、
// 备份预览代际守卫+确认绑当前预览、保存期编辑保留、外部 update
// 切私密取消在途发现、旧列表 meta 去重复句、导出条数构成同账、
// preview merge 文案如实。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector('#screen-me');
}
function fakeSync(cfg = {}, extra = {}) {
  return {
    cfg, saveCalls: [],
    save(c) { this.saveCalls.push(c); this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; },
    ...extra,
  };
}
function fakeLlm(cfg, extra = {}) {
  return {
    cfg, privateMode: false, discoverCalls: [], saveCalls: [],
    save(c) { this.saveCalls.push(c); this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
    cachedModels: () => null,
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      return {
        models: ['m-flash-1'], fetchedAt: Date.now(), fromCache: false,
        stale: false, defaultModel: 'm-flash-1', defaultReason: 'cheap',
      };
    },
    ...extra,
  };
}
function mountMe({ llm, sync, memory, backupEnv, fetchImpl, privateMode } = {}) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: llm || fakeLlm({}), sync: sync || fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    memory, backupEnv, fetchImpl, privateMode,
  });
  const field = (suffix) => root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith(suffix));
  return {
    root, settings,
    baseInput: field('-llm-base'), keyInput: field('-llm-key'),
    modelInput: field('-llm-model'),
    syncBaseInput: field('-sync-base'), syncTokenInput: field('-sync-token'),
  };
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));
const testBtns = (root) => root.querySelectorAll('button')
  .filter((b) => b.textContent.includes('测试连接'));

const LLM_CFG = {
  base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
  model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
};

test('R7C 私密态点测试连接双卡拦截明说、零外发', async () => {
  const fetchCalls = [];
  const llm = fakeLlm({ ...LLM_CFG }, { privateMode: true });
  const sync = fakeSync({ base: 'http://100.64.1.2:8765', token: 'sync-token-123456' });
  const { root, settings } = mountMe({
    llm, sync, privateMode: true,
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ data: [] }) };
    },
  });
  const [llmTest, syncTest] = testBtns(root);
  llmTest.click();
  await tick();
  assert.equal(fetchCalls.length, 0, '私密 llm 测试零外发');
  assert.match(root.textContent, /私密模式暂停测试连接/);
  assert.match(root.textContent, /没有向供应商发出请求/);
  assert.match(root.textContent, /已保存的 key 没有发出去/);
  assert.match(root.textContent, /关掉私密模式.*恢复测试/);
  syncTest.click();
  await tick();
  assert.equal(fetchCalls.length, 0, '私密 sync 测试零外发');
  assert.match(root.textContent, /没有向主机发出请求/);
  assert.match(root.textContent, /已保存的连接密码没有发出去/);
  assert.ok(!root.textContent.includes(LLM_CFG.key), '已存 key 不进文案');
  assert.ok(!root.textContent.includes('sync-token-123456'), '已存 token 不进文案');
  settings.destroy();
});

test('R7C sync 孤儿 token 填新主机保存/测试同拦要求重填', async () => {
  const fetchCalls = [];
  const sync = fakeSync({ token: 'orphan-token-123456' });
  const { root, settings, syncBaseInput, syncTokenInput } = mountMe({
    sync,
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, json: async () => [] };
    },
  });
  assert.match(syncTokenInput.placeholder, /重新填连接密码/, '孤儿占位不明说留空不改');
  syncBaseInput.value = 'http://100.64.9.9:8765';
  btnByText(root, '保存同步配置').click();
  await tick();
  assert.equal(sync.saveCalls.length, 0, '孤儿保存前置拦截，不进 save');
  assert.match(root.textContent, /没有绑定主机地址/);
  assert.match(root.textContent, /重新填连接密码/);
  assert.doesNotMatch(root.textContent, /已保存主机/, '不假报已保存');
  testBtns(root)[1].click();
  await tick();
  assert.equal(fetchCalls.length, 0, '孤儿测试零外发，已存 token 不发往新主机');
  assert.ok(!root.textContent.includes('orphan-token-123456'), '已存 token 不进文案');
  settings.destroy();
});

test('R7C sync 换 origin 留空 token 同拦（旧 token 不带过去）', async () => {
  const fetchCalls = [];
  const sync = fakeSync({ base: 'http://100.64.1.2:8765', token: 'bound-token-123456' });
  const { root, settings, syncBaseInput } = mountMe({
    sync,
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, json: async () => [] };
    },
  });
  syncBaseInput.value = 'http://100.64.9.9:8765';
  dom.fire(syncBaseInput, 'input');
  btnByText(root, '保存同步配置').click();
  await tick();
  assert.equal(sync.saveCalls.length, 0, '换 origin 保存前置拦截');
  assert.match(root.textContent, /换了主机，要填这台主机的连接密码/);
  testBtns(root)[1].click();
  await tick();
  assert.equal(fetchCalls.length, 0, '换 origin 测试零外发');
  settings.destroy();
});

function deferred() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const countsOf = (items) => ({
  items, tombstones: 0, edges: 0, active: items, candidate: 0,
  expiredOrSuperseded: 0, invalid: 0,
});

test('R7C 备份预览竞态：旧结果不覆盖新预览，确认绑当前预览', async () => {
  const pending = [];
  const imported = [];
  const memory = {
    previewBackup(text) {
      const d = deferred();
      pending.push({ text, ...d });
      return d.promise;
    },
    importBackup(text, opts) {
      imported.push({ text, opts });
      return { added: 1, skipped: 0, tombstoned: 0, rejected: 0 };
    },
    exportBackup: () => '{}',
  };
  const { root, settings } = mountMe({
    memory, backupEnv: { capacitor: null, navigator: {} },
  });
  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  const preview = root.querySelector('.settings__backup-preview');
  // 先发起 A（111 条，慢），再发起 B（222 条，快）
  paste.value = 'backup-A';
  btnByText(root, '解析并预览').click();
  await tick(10);
  paste.value = 'backup-B';
  btnByText(root, '解析并预览').click();
  await tick(10);
  assert.equal(pending.length, 2);
  pending[1].resolve({
    kind: 'sa-memory-backup', schema: 2, exported_at: Date.now(),
    counts: countsOf(222), checksumOk: true,
  });
  await tick();
  assert.equal(preview.hidden, false);
  assert.match(preview.textContent, /共 222 条记忆/, '新预览上屏');
  // 旧 A 后 resolve：不覆盖、不抢状态
  pending[0].resolve({
    kind: 'sa-memory-backup', schema: 2, exported_at: Date.now(),
    counts: countsOf(111), checksumOk: true,
  });
  await tick();
  assert.match(preview.textContent, /共 222 条记忆/, '旧结果不覆盖新预览');
  assert.doesNotMatch(preview.textContent, /共 111 条记忆/);
  // 确认导入的是当前预览 B
  btnByText(root, '确认合并导入').click();
  await tick();
  assert.equal(imported.length, 1);
  assert.equal(imported[0].text, 'backup-B', '确认绑当前预览，不导旧备份');
  settings.destroy();
});

test('R7C 保存期编辑不被回填冲掉，明说还没保存', async () => {
  const saveGate = deferred();
  const llm = fakeLlm({ ...LLM_CFG }, {
    async save(c) {
      this.saveCalls.push(c);
      await saveGate.promise;
      this.cfg = { ...this.cfg, ...c };
    },
  });
  const { root, settings, modelInput, keyInput } = mountMe({ llm });
  modelInput.value = 'm-saving';
  dom.fire(modelInput, 'input');
  btnByText(root, '保存模型配置').click();
  await tick(10);
  assert.equal(llm.saveCalls.length, 1, 'save 在途');
  // 保存期间继续编辑
  modelInput.value = 'm-edited-while-saving';
  dom.fire(modelInput, 'input');
  keyInput.value = 'typed-during-save-key';
  dom.fire(keyInput, 'input');
  saveGate.resolve();
  await tick(60);
  assert.equal(llm.cfg.model, 'm-saving', '提交的那份真落盘');
  assert.equal(modelInput.value, 'm-edited-while-saving', '保存期模型名编辑保留');
  assert.equal(keyInput.value, 'typed-during-save-key', '保存期 key 编辑保留');
  assert.match(root.textContent, /保存期间你改的内容还没保存/);
  assert.match(root.textContent, /有未保存修改/, 'badge 明说未保存');
  settings.destroy();
});

test('R7C 外部 update 切私密取消在途发现，晚到结果不上屏', async () => {
  const discGate = deferred();
  const llm = fakeLlm({ ...LLM_CFG }, {
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      return discGate.promise;
    },
  });
  const { root, settings } = mountMe({ llm });
  root.querySelector('.settings__model-refresh').click();
  await tick(10);
  assert.equal(llm.discoverCalls.length, 1, '发现在途');
  settings.update({ privateMode: true });
  await tick(10);
  assert.equal(llm.discoverCalls[0].signal.aborted, true, '外部切私密真 abort 在途发现');
  assert.match(root.textContent, /私密模式暂停远程/, 'llm pill 同步私密口径');
  discGate.resolve({
    models: ['m-late-arrival'], fetchedAt: Date.now(), fromCache: false,
    stale: false, defaultModel: 'm-late-arrival', defaultReason: 'cheap',
  });
  await tick(60);
  assert.ok(!root.textContent.includes('m-late-arrival'), '晚到发现结果不上屏');
  settings.destroy();
});

test('R7C 外部 update 切私密 abort 在途测试连接', async () => {
  const fetchCalls = [];
  const llm = fakeLlm({ ...LLM_CFG });
  const { root, settings } = mountMe({
    llm,
    fetchImpl: (url, init) => {
      fetchCalls.push({ url, init });
      return new Promise(() => {}); // 在途挂起
    },
  });
  testBtns(root)[0].click();
  await tick(10);
  assert.equal(fetchCalls.length, 1, '测试在途');
  settings.update({ privateMode: true });
  await tick(10);
  assert.equal(fetchCalls[0].init.signal.aborted, true, '切私密 abort 在途测试');
  settings.destroy();
});

test('R7C 旧列表 meta 手填提示只说一遍', async () => {
  const llm = fakeLlm({ ...LLM_CFG }, {
    cachedModels: () => ({
      models: ['deepseek-chat'], fetchedAt: Date.now() - 60000, stale: false,
    }),
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      const e = new Error('key 被拒绝了（401）：检查有没有粘全。也可以手动填模型名，不影响保存。');
      e.kind = 'auth';
      throw e;
    },
  });
  const { root, settings } = mountMe({ llm });
  root.querySelector('.settings__model-refresh').click();
  await tick(80);
  const meta = root.querySelector('.settings__model-meta').textContent;
  assert.match(meta, /旧列表（这次没拉到新列表）/);
  const handFillCount = (meta.match(/手填模型名|手动填模型名/g) || []).length;
  assert.equal(handFillCount, 1, `meta 手填提示不复读（实际 ${handFillCount} 遍：${meta}）`);
  settings.destroy();
});

function fakeMemory(counts) {
  return {
    exportBackup: () => '{"kind":"sa-memory-backup","schema":2}',
    previewBackup() {
      return {
        kind: 'sa-memory-backup', schema: 2, exported_at: Date.now(),
        counts, checksumOk: true,
      };
    },
    importBackup: () => ({ added: 0, skipped: 0, tombstoned: 0, rejected: 0 }),
  };
}

test('R7C 导出句条数构成与导入预览同账（补已被替代）', async () => {
  const memory = fakeMemory({
    items: 3, tombstones: 0, edges: 0, active: 1, candidate: 0,
    expiredOrSuperseded: 2, invalid: 0,
  });
  const downloads = [];
  const { root, settings } = mountMe({
    memory,
    backupEnv: {
      capacitor: null, navigator: {},
      download: (filename, text) => downloads.push({ filename, text }),
    },
  });
  btnByText(root, '导出备份').click();
  await tick(80);
  assert.equal(downloads.length, 1);
  assert.match(root.textContent,
    /共 3 条记忆（已记住 1 · 待确认 0 · 已过期\/已被替代 2（导入后也不会被想起）），已忘掉记录 0 条/,
    '导出构成 1+0+2=3 对得上');
  settings.destroy();
});

test('R7C preview merge 文案如实：不宣称 invalid 必跳过/忘掉的不带回', async () => {
  const memory = fakeMemory({
    items: 5, tombstones: 2, edges: 0, active: 3, candidate: 1,
    expiredOrSuperseded: 1, invalid: 2,
  });
  const { root, settings } = mountMe({
    memory, backupEnv: { capacitor: null, navigator: {} },
  });
  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  paste.value = '{"kind":"sa-memory-backup","payload":"{\\"items\\":[]}"}';
  btnByText(root, '解析并预览').click();
  await tick(80);
  const preview = root.querySelector('.settings__backup-preview');
  assert.equal(preview.hidden, false);
  assert.match(preview.textContent, /2 条按替换口径算无效/);
  assert.match(preview.textContent, /合并导入时多数会被跳过/);
  assert.match(preview.textContent, /可能被当作忘掉后新记的带回来/);
  assert.doesNotMatch(preview.textContent, /无效条目导入时会被跳过\/拒绝，不会进记忆库/);
  assert.doesNotMatch(preview.textContent, /你已经忘掉的不会被带回来/);
  assert.match(preview.textContent, /和你已经忘掉内容相同的不会被带回来/);
  // 切 replace 后 invalid 口径换成 replace 如实说法
  const replaceRadio = root.querySelectorAll('input')
    .find((i) => i.type === 'radio' && i.value === 'replace');
  replaceRadio.checked = true;
  dom.fire(replaceRadio, 'change');
  assert.match(preview.textContent, /2 条无效条目替换导入时会被跳过\/拒绝，不会进记忆库/);
  settings.destroy();
});
