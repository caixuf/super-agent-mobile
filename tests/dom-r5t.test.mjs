// R5 集成线 T：settings 接线收口 DOM 测试（S 线残差三变体 UI 层）
// ① 防抖自动发现传 boundOrigin（填写时 origin，防抖内改址零外发
//    明说；同 origin 改路径照常；手动刷新不传）
// ② base/key 编辑调 llm.cancelDiscovery()（在途真取消）
// ③ showCachedModels 传 typed key 验指纹（换账号旧列表不展示）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');
const {
  createStorage, loadDb, saveDb, exportBackup, itemHash,
} = await import('../src/modules/storage.js');

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const CFG = {
  base: 'https://api.deepseek.com/anthropic', key: 'saved-key-123456',
  model: 'deepseek-chat', protocol: 'anthropic', providerId: 'deepseek',
};
function fakeLlm(extra = {}) {
  return {
    cfg: { ...CFG }, privateMode: false,
    discoverCalls: [], cachedCalls: [], cancelCalls: 0,
    save(c) { this.cfg = { ...this.cfg, ...c }; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
    cancelDiscovery() { this.cancelCalls += 1; return 1; },
    cachedModels(opts) { this.cachedCalls.push(opts); return null; },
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
function mountMe(llm, extra = {}) {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  const root = document.querySelector('#screen-me');
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm, sync: { cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; } },
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    ...extra,
  });
  const field = (suffix) => root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith(suffix));
  return { root, settings, keyInput: field('-llm-key'), baseInput: field('-llm-base') };
}

test('R5T 变体1 防抖自动发现传 boundOrigin：防抖内改址零外发明说，手动刷新不传', async () => {
  const llm = fakeLlm({
    async discoverModels(opts) {
      this.discoverCalls.push(opts);
      // 模拟 llm 层 boundOrigin 闸（真闸在 providers.test 已验）
      if (opts.boundOrigin
        && new URL(opts.base).origin !== new URL(opts.boundOrigin).origin) {
        const e = new Error('地址已改动：为原地址填的 key 不会自动发给新地址；确认新地址无误后点「刷新列表」手动拉');
        e.kind = 'key-mismatch';
        throw e;
      }
      return {
        models: ['m-flash-1'], fetchedAt: Date.now(), fromCache: false,
        stale: false, defaultModel: 'm-flash-1', defaultReason: 'cheap',
      };
    },
  });
  const { root, settings, keyInput, baseInput } = mountMe(llm);
  // 为 DeepSeek 地址填 key，防抖窗口内把 base 改到别的 origin
  keyInput.value = 'typed-key-77777';
  dom.fire(keyInput, 'input');
  baseInput.value = 'https://evil.example/v1';
  dom.fire(baseInput, 'input');
  await tick(1050);
  assert.equal(llm.discoverCalls.length, 1, '防抖触发一次自动发现');
  assert.equal(llm.discoverCalls[0].boundOrigin, 'https://api.deepseek.com',
    'boundOrigin = 填 key 当刻的地址 origin');
  assert.equal(llm.discoverCalls[0].base, 'https://evil.example/v1');
  assert.match(root.querySelector('.settings__model-meta').textContent,
    /列表没拉到：地址已改动/);
  assert.equal(root.querySelectorAll('.settings__model-btn').length, 0,
    '改址后无模型列表上屏');
  // 手动刷新是当场意志：不传 boundOrigin
  root.querySelector('.settings__model-refresh').click();
  await tick(60);
  assert.equal(llm.discoverCalls.length, 2);
  assert.equal(llm.discoverCalls[1].boundOrigin, undefined, '手动刷新不传 boundOrigin');
  assert.match(root.textContent, /模型列表已出现/);
  settings.destroy();

  // 同 origin 只改路径：boundOrigin 一致，自动发现照常出列表
  const llm2 = fakeLlm();
  const second = mountMe(llm2);
  second.keyInput.value = 'typed-key-88888';
  dom.fire(second.keyInput, 'input');
  second.baseInput.value = 'https://api.deepseek.com/v1';
  dom.fire(second.baseInput, 'input');
  await tick(1050);
  assert.equal(llm2.discoverCalls.length, 1);
  assert.equal(llm2.discoverCalls[0].boundOrigin, 'https://api.deepseek.com');
  assert.match(second.root.textContent, /模型列表已出现/);
  second.settings.destroy();
});

test('R5T 变体2 base/key 编辑调 llm.cancelDiscovery 取消在途发现', async () => {
  const llm = fakeLlm({
    discoverModels(opts) {
      this.discoverCalls.push(opts);
      return new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => {
          const e = new Error('aborted'); e.kind = 'aborted'; reject(e);
        });
      });
    },
  });
  const { root, settings, keyInput, baseInput } = mountMe(llm);
  const refreshBtn = root.querySelector('.settings__model-refresh');
  refreshBtn.click();
  await tick(30);
  assert.equal(llm.discoverCalls.length, 1, '在途发现已发起');
  assert.equal(refreshBtn.disabled, true, '在途刷新按钮禁用');
  const cancelsBeforeBase = llm.cancelCalls;
  baseInput.value = 'https://api.deepseek.com/v2';
  dom.fire(baseInput, 'input');
  assert.ok(llm.cancelCalls > cancelsBeforeBase, 'base 编辑调 llm.cancelDiscovery');
  assert.equal(llm.discoverCalls[0].signal.aborted, true, '在途请求真 abort');
  await tick(30);
  assert.equal(refreshBtn.disabled, false, '取消后刷新按钮恢复');

  refreshBtn.click();
  await tick(30);
  assert.equal(llm.discoverCalls.length, 2, '第二次在途发现已发起');
  const cancelsBeforeKey = llm.cancelCalls;
  keyInput.value = 'another-key-99999';
  dom.fire(keyInput, 'input');
  assert.ok(llm.cancelCalls > cancelsBeforeKey, 'key 编辑调 llm.cancelDiscovery');
  assert.equal(llm.discoverCalls[1].signal.aborted, true, '旧 key 在途请求真 abort');
  settings.destroy(); // 清防抖 timer，不等自动发现
});

test('R5T 变体3 showCachedModels 传 typed key 验指纹：换账号旧列表不展示', async () => {
  const hanging = () => new Promise(() => {});
  const llm = fakeLlm({
    discoverModels(opts) { this.discoverCalls.push(opts); return hanging(); },
    cachedModels(opts) {
      this.cachedCalls.push(opts);
      // 模拟 llm 层指纹闸：typed key 与缓存指纹不一致返回 null
      if (opts.key && opts.key !== 'acct-a-key-12345') return null;
      return {
        models: ['acct-a-model'], fetchedAt: Date.now() - 60 * 1000, stale: false,
      };
    },
  });
  const { root, settings, keyInput } = mountMe(llm);
  assert.equal(llm.cachedCalls[0].key, undefined, '进屏无 typed key 不传 key');
  assert.match(root.querySelector('.settings__model-list').textContent,
    /acct-a-model/, '已存 key 上下文缓存展示');
  // 换账号 typed key 后点供应商：showCachedModels 必须带 typed key，
  // 指纹不一致的旧账号列表被清掉不残留上屏
  keyInput.value = 'other-acct-key-99999';
  dom.fire(keyInput, 'input');
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick(30);
  const lastCached = llm.cachedCalls.at(-1);
  assert.equal(lastCached.key, 'other-acct-key-99999',
    'showCachedModels 传 typed key 验指纹');
  assert.equal(root.querySelectorAll('.settings__model-btn').length, 0,
    '旧账号模型按钮不残留');
  assert.doesNotMatch(root.querySelector('.settings__model-list').textContent,
    /acct-a-model/);
  settings.destroy();

  // typed key 与缓存指纹一致：缓存照常展示
  const llm2 = fakeLlm({
    discoverModels(opts) { this.discoverCalls.push(opts); return hanging(); },
    cachedModels: llm.cachedModels,
  });
  llm2.cachedCalls = [];
  const second = mountMe(llm2);
  second.keyInput.value = 'acct-a-key-12345';
  dom.fire(second.keyInput, 'input');
  second.root.querySelector('[data-provider-id="deepseek"]').click();
  await tick(30);
  assert.equal(llm2.cachedCalls.at(-1).key, 'acct-a-key-12345');
  assert.match(second.root.querySelector('.settings__model-list').textContent,
    /acct-a-model/, '指纹一致缓存展示');
  second.settings.destroy();
});

test('R5T 导出兜底：DOCUMENTS 写失败走 CACHE+原生 Share，取消不假报已保存', async () => {
  const NOW = Date.now();
  const seedMemory = () => {
    const store = createStorage({});
    const db = loadDb({ store, now: NOW });
    db.items.push({
      id: 'seed-t', text: '兜底导出一条', kind: 'fact', source: 'manual',
      status: 'active', confidence: 0.95, verified: true, cluster: null,
      created: NOW, updated: NOW, valid_from: NOW, valid_until: null,
      supersedes: null, superseded_by: null, conflict_with: [],
      evidence: 1, evidence_days: [], hits: 0, last_recalled: null,
      vec: null, flags: [], history: [], version: 1, origin: db.device_id,
      hash: itemHash('兜底导出一条', 'seed-t'),
    });
    saveDb(db, { store, now: NOW });
    return { exportBackup: () => exportBackup(loadDb({ store, now: NOW }), { now: NOW }) };
  };
  const btnByText = (root, text) => root.querySelectorAll('button')
    .find((b) => b.textContent.includes(text));

  // Android 11+ 分区存储 DOCUMENTS 直写被拒 -> CACHE 子目录 + Share
  const writes = [];
  const shares = [];
  const first = mountMe(fakeLlm(), {
    memory: seedMemory(),
    backupEnv: {
      capacitor: {
        Plugins: {
          Filesystem: {
            writeFile: async (opts) => {
              writes.push(opts);
              if (opts.directory === 'DOCUMENTS') throw new Error('EACCES');
              return { uri: `file:///cache/${opts.path}` };
            },
          },
          Share: { share: async (opts) => { shares.push(opts); } },
        },
      },
      navigator: {},
      download: () => { throw new Error('不应走下载'); },
    },
  });
  btnByText(first.root, '导出备份').click();
  await tick(60);
  assert.equal(writes.length, 2, '先 DOCUMENTS 后 CACHE');
  assert.equal(writes[0].directory, 'DOCUMENTS');
  assert.equal(writes[1].directory, 'CACHE');
  assert.match(writes[1].path, /^memory-backup\/super-agent-memory-backup-/);
  assert.equal(writes[1].recursive, true);
  assert.equal(shares.length, 1);
  assert.match(shares[0].url, /memory-backup/);
  assert.match(first.root.textContent, /已打开系统分享/);
  assert.match(first.root.textContent, /暂存在 App 缓存里，卸载会一起清掉/);
  assert.doesNotMatch(first.root.textContent, /已存到手机文档目录/);
  first.settings.destroy();

  // CACHE+Share 取消：明说还没导出，文本兜底在，不偷偷下载
  const second = mountMe(fakeLlm(), {
    memory: seedMemory(),
    backupEnv: {
      capacitor: {
        Plugins: {
          Filesystem: {
            writeFile: async (opts) => {
              if (opts.directory === 'DOCUMENTS') throw new Error('EACCES');
              return { uri: `file:///cache/${opts.path}` };
            },
          },
          Share: { share: async () => { throw new Error('Share canceled'); } },
        },
      },
      navigator: {},
      download: () => { throw new Error('取消后不许偷偷下载冒充成功'); },
    },
  });
  btnByText(second.root, '导出备份').click();
  await tick(60);
  assert.match(second.root.textContent, /你取消了分享，备份还没导出/);
  assert.ok(second.root.querySelector('.settings__backup-text').value.length > 50);
  second.settings.destroy();
});
