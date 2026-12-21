// R6 修复线 C 定向测试：settings 拆分后行为口径——
// 孤儿 key 保存不假报/测试零外发、保存 async 拒绝不假报、
// 测试连接 body 挂起超时、私密不发起发现、粘贴超帽拒绝、
// 导出明文警告+文本默认折叠、预览 counts 跳过/拒绝+replace 墓碑警告、
// 自动发现失败旧列表标注。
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
const fakeSync = () => ({
  cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; },
});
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
function mountMe({ llm, memory, backupEnv, fetchImpl, testTimeoutMs, privateMode } = {}) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: llm || fakeLlm({}), sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    memory, backupEnv, fetchImpl, testTimeoutMs, privateMode,
  });
  const field = (suffix) => root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith(suffix));
  return {
    root, settings,
    baseInput: field('-llm-base'), keyInput: field('-llm-key'),
    modelInput: field('-llm-model'),
  };
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));

const ORPHAN_CFG = { key: 'orphan-saved-key-123', model: 'm-old', protocol: 'openai' };

test('R6C 孤儿 key 保存前置拦截不假报（不调 save、不报已保存）', async () => {
  const llm = fakeLlm({ ...ORPHAN_CFG }, {
    async save(c) {
      this.saveCalls.push(c);
      throw new Error('已保存的 key 只绑定原来的地址，未保存');
    },
  });
  const { root, settings, baseInput, keyInput, modelInput } = mountMe({ llm });
  assert.match(keyInput.placeholder, /重新填这家的 key/, '孤儿占位不明说留空不改');
  baseInput.value = 'https://api.deepseek.com/v1';
  modelInput.value = 'm-new';
  keyInput.value = '';
  btnByText(root, '保存模型配置').click();
  await tick();
  assert.equal(llm.saveCalls.length, 0, 'validate 前置拦截，不进 save');
  assert.match(root.textContent, /没有绑定地址/);
  assert.match(root.textContent, /重新填这家的 key/);
  assert.doesNotMatch(root.textContent, /已保存：m-new/, '不假报已保存');
  settings.destroy();
});

test('R6C 保存 async 拒绝不假报：人话报错、表单保留', async () => {
  const cfg = {
    base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
    model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
  };
  const llm = fakeLlm({ ...cfg }, {
    async save(c) {
      this.saveCalls.push(c);
      throw new Error('换了API 地址但没填新 key：已保存的 key 只绑定原来的地址，未保存');
    },
  });
  const { root, settings, modelInput } = mountMe({ llm });
  modelInput.value = 'm-changed';
  dom.fire(modelInput, 'input');
  btnByText(root, '保存模型配置').click();
  await tick();
  assert.equal(llm.saveCalls.length, 1, 'save 真被调用并 await');
  assert.match(root.textContent, /保存没成功/);
  assert.match(root.textContent, /没有保存/);
  assert.doesNotMatch(root.textContent, /已保存：m-changed/, '拒绝不假报已保存');
  assert.equal(modelInput.value, 'm-changed', '失败保留表单填写');
  settings.destroy();
});

test('R6C 孤儿 key 测试连接零外发（已存 key 不发往新地址）', async () => {
  const fetchCalls = [];
  const llm = fakeLlm({ ...ORPHAN_CFG });
  const { root, settings, baseInput, modelInput } = mountMe({
    llm,
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'm-new' }] }) };
    },
  });
  baseInput.value = 'https://evil.example/v1';
  modelInput.value = 'm-new';
  btnByText(root, '测试连接').click();
  await tick();
  assert.equal(fetchCalls.length, 0, '孤儿态测试连接零外发');
  assert.match(root.textContent, /没有绑定地址/);
  assert.ok(!root.textContent.includes(ORPHAN_CFG.key), '已存 key 不进文案');
  settings.destroy();
});

test('R6C 测试连接 body 挂起超时 settle 并报超时', async () => {
  const cfg = {
    base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
    model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
  };
  const llm = fakeLlm({ ...cfg });
  const { root, settings } = mountMe({
    llm, testTimeoutMs: 150,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: () => new Promise(() => {}), // body 永挂
    }),
  });
  const testBtn = btnByText(root, '测试连接');
  testBtn.click();
  await tick(500);
  assert.match(root.textContent, /没响应（超时）/, 'body 挂起报超时不恒 busy');
  assert.equal(testBtn.disabled, false, '测试按钮恢复');
  assert.match(testBtn.textContent, /测试连接/);
  settings.destroy();
});

test('R6C 私密态同家点击不发起发现，明说暂停+恢复路径', async () => {
  const cfg = {
    base: 'https://api.minimax.cn/anthropic', key: 'minimax-saved-key-aaaa1',
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  };
  const llm = fakeLlm({ ...cfg }, { privateMode: true });
  const { root, settings } = mountMe({ llm, privateMode: true });
  root.querySelector('[data-provider-id="minimax-cn"]').click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, '私密同家点击零发现调用');
  assert.match(root.textContent, /私密模式暂停拉取模型列表/);
  assert.match(root.textContent, /没有向供应商发出请求/);
  assert.match(root.textContent, /关掉私密模式.*恢复/);
  root.querySelector('.settings__model-refresh')?.click();
  await tick();
  assert.equal(llm.discoverCalls.length, 0, '私密手动刷新同样零发现');
  settings.destroy();
});

test('R6C 自动发现失败旧列表标注', async () => {
  const cfg = {
    base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
    model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
  };
  const llm = fakeLlm({ ...cfg }, {
    cachedModels: () => ({
      models: ['deepseek-chat'], fetchedAt: Date.now() - 60000, stale: false,
    }),
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      const e = new Error('key 被拒绝了（401）：检查有没有粘全');
      e.kind = 'auth';
      throw e;
    },
  });
  const { root, settings } = mountMe({ llm });
  assert.match(root.querySelector('.settings__model-list').textContent, /deepseek-chat/);
  root.querySelector('.settings__model-refresh').click();
  await tick(80);
  assert.match(root.querySelector('.settings__model-meta').textContent,
    /旧列表（这次没拉到新列表）/);
  assert.ok(root.querySelector('.settings__model-list')
    .classList.contains('settings__model-list--stale'), '旧列表视觉标注');
  settings.destroy();
});

function fakeMemory(counts) {
  return {
    previewCalls: [],
    exportBackup: () => '{"kind":"sa-memory-backup","schema":2}',
    previewBackup(text) {
      this.previewCalls.push(text);
      return {
        kind: 'sa-memory-backup', schema: 2, exported_at: Date.now(),
        counts, checksumOk: true,
      };
    },
    importBackup: () => ({ added: 0, skipped: 0, tombstoned: 0, rejected: 0 }),
  };
}

test('R6C 粘贴超 16MB 帽拒绝（解析前拦截，R10 备份帽统一 16MiB）', async () => {
  const memory = fakeMemory({
    items: 0, tombstones: 0, edges: 0, active: 0, candidate: 0,
    expiredOrSuperseded: 0, invalid: 0,
  });
  const { root, settings } = mountMe({
    memory, backupEnv: { capacitor: null, navigator: {} },
  });
  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  paste.value = 'x'.repeat(16 * 1024 * 1024 + 1);
  btnByText(root, '解析并预览').click();
  await tick(80);
  assert.match(root.textContent, /超过 16MB 上限/);
  assert.match(root.textContent, /现有记忆没动/);
  assert.equal(memory.previewCalls.length, 0, '超帽不进引擎预览解析');
  assert.equal(root.querySelector('.settings__backup-preview').hidden, true);
  settings.destroy();
});

test('R6C 导出明文警告在场 + 裸 JSON 默认折叠', async () => {
  const memory = fakeMemory({
    items: 2, tombstones: 1, edges: 0, active: 2, candidate: 0,
    expiredOrSuperseded: 0, invalid: 0,
  });
  const downloads = [];
  const { root, settings } = mountMe({
    memory,
    backupEnv: {
      capacitor: null, navigator: {},
      download: (filename, text) => downloads.push({ filename, text }),
    },
  });
  // 导出前明说：明文 + 拿到可读全部 + 妥善保管 + 不含边界
  assert.match(root.textContent, /备份是明文记忆/);
  assert.match(root.textContent, /拿到备份文件的人就能读到全部记忆/);
  assert.match(root.textContent, /妥善保管/);
  assert.match(root.textContent, /记进记忆原文里的 key/);
  btnByText(root, '导出备份').click();
  await tick(80);
  assert.equal(downloads.length, 1);
  assert.match(root.textContent, /这是明文备份，拿到文件就能读全部记忆/);
  const fold = root.querySelector('.settings__backup-fold');
  assert.equal(fold.hidden, true, '导出文本默认折叠');
  assert.ok(root.querySelector('.settings__backup-text').value.length > 10,
    '折叠内文本完整可复制');
  btnByText(root, '查看备份文本').click();
  assert.equal(fold.hidden, false, '点展开可见');
  settings.destroy();
});

test('R6C 预览 counts 明说跳过/拒绝数 + replace 抹墓碑警告', async () => {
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
  assert.match(preview.textContent, /共 5 条记忆/);
  // R7 arch P2：merge 默认口径如实——invalid 是 replace 口径计数，
  // 不宣称必跳过/忘掉的不带回。
  assert.match(preview.textContent, /2 条按替换口径算无效/);
  assert.match(preview.textContent, /可能被当作忘掉后新记的带回来/);
  assert.doesNotMatch(preview.textContent, /你已经忘掉的不会被带回来/);
  assert.match(preview.textContent, /已过期\/已被替代 1/);
  const replaceRadio = root.querySelectorAll('input')
    .find((i) => i.type === 'radio' && i.value === 'replace');
  replaceRadio.checked = true;
  dom.fire(replaceRadio, 'change');
  assert.match(preview.textContent, /2 条无效条目替换导入时会被跳过\/拒绝/);
  assert.match(preview.textContent, /已忘掉记录（墓碑）也会被抹掉/);
  assert.match(preview.textContent, /可能重新回来/);
  assert.match(preview.textContent, /记进记忆原文的 key 除外/);
  settings.destroy();
});
