// 导出稳定性 UI 线（2026-12-26）：原生导出原子写临时文件→回读
// 校验→改名正式文件；回读不一致拦下坏文件走兜底、不假报已保存；
// 分享失败/取消明说可重试。真引擎导出，Filesystem/Share 内存模拟
// （真机被占用，模拟器/代码层验证口径见报告）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';
import {
  createStorage, loadDb, saveDb, exportBackup, importBackup, itemHash,
} from '../src/modules/storage.js';
import { collectSoul, SOUL_KEYS } from '../src/modules/soul-backup.js';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const NOW = Date.now();

function seedStore() {
  const store = createStorage({});
  const db = loadDb({ store, now: NOW });
  db.items.push({
    id: 'seed-0', text: '导出稳定性记忆', kind: 'fact', source: 'manual',
    status: 'active', confidence: 0.95, verified: true, cluster: null,
    created: NOW, updated: NOW, valid_from: NOW, valid_until: null,
    supersedes: null, superseded_by: null, conflict_with: [], evidence: 1,
    evidence_days: [], hits: 0, last_recalled: null, vec: null, flags: [],
    history: [], version: 1, origin: db.device_id,
    hash: itemHash('导出稳定性记忆', 'seed-0'),
  });
  saveDb(db, { store, now: NOW });
  return store;
}
const soulKv = () => {
  const m = new Map([[SOUL_KEYS.avatar, JSON.stringify({
    v: 1, presetId: 'xiaotao', personaTexts: { xiaotao: 'soul人设' },
    generated: [],
  })]]);
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};
function mountMe(backupEnv) {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  const root = document.querySelector('#screen-me');
  const store = seedStore();
  const kv = soulKv();
  const memory = {
    exportBackup: () => exportBackup(loadDb({ store, now: NOW }),
      { now: NOW, soul: collectSoul(kv) }),
    importBackup: (str, opts) => importBackup(str,
      { ...opts, store, now: NOW, soulStorage: kv }),
  };
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: { cfg: {}, privateMode: false, save() {}, clear() {},
      setPrivateMode() {}, cachedModels: () => null,
      discoverModels: async () => { throw new Error('n/a'); } },
    sync: { cfg: {}, save() {}, clear() {} },
    counts: { memoryActive: 1, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    memory, backupEnv,
  });
  return { root, settings };
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));

// 内存 Filesystem：真插件同形状（writeFile/readFile/rename/deleteFile/getUri）
function fakeFs({ corruptReadback = false, failDirs = [] } = {}) {
  const files = new Map(); // `${dir}:${path}` -> data
  const ops = [];
  return {
    files, ops,
    async writeFile({ path, data, directory }) {
      ops.push(['write', directory, path]);
      if (failDirs.includes(directory)) throw new Error('EACCES');
      files.set(`${directory}:${path}`, data);
      return { uri: `file:///${directory}/${path}` };
    },
    async readFile({ path, directory }) {
      ops.push(['read', directory, path]);
      const data = files.get(`${directory}:${path}`);
      if (data === undefined) throw new Error('ENOENT');
      return { data: corruptReadback ? data.slice(0, 10) : data };
    },
    async rename({ from, to, directory, toDirectory }) {
      ops.push(['rename', directory, from, to]);
      const key = `${directory}:${from}`;
      if (!files.has(key)) throw new Error('ENOENT');
      files.set(`${toDirectory}:${to}`, files.get(key));
      files.delete(key);
    },
    async deleteFile({ path, directory }) {
      ops.push(['delete', directory, path]);
      files.delete(`${directory}:${path}`);
    },
    async getUri({ path, directory }) {
      return { uri: `file:///${directory}/${path}` };
    },
  };
}

test('原生导出：临时文件回读校验后改名，正式文件完整、无临时残留、soul 计数上屏', async () => {
  const fs = fakeFs();
  const shares = [];
  const { root, settings } = mountMe({
    capacitor: { Plugins: { Filesystem: fs,
      Share: { share: async (o) => shares.push(o) } } },
    navigator: {},
    download: () => { throw new Error('不应走下载'); },
  });
  btnByText(root, '导出备份').click();
  await tick(80);
  const finalKeys = [...fs.files.keys()].filter((k) => k.endsWith('.json'));
  assert.equal(finalKeys.length, 1, '只有一个正式备份文件');
  assert.match(finalKeys[0], /^DOCUMENTS:super-agent-memory-backup-\d{8}-\d{6}\.json$/);
  assert.ok(![...fs.files.keys()].some((k) => k.includes('.tmp-')), '临时文件已改名无残留');
  const content = fs.files.get(finalKeys[0]);
  assert.equal(content, root.querySelector('.settings__backup-text').value,
    '落盘内容与导出文本逐字一致');
  assert.ok(content.includes('soul人设'), 'soul 随备份落盘');
  assert.deepEqual(fs.ops.map((o) => o[0]), ['write', 'read', 'rename'],
    '写临时→回读→改名顺序');
  assert.equal(shares.length, 1);
  assert.match(shares[0].url, /\.json$/, '分享的是正式文件不是临时文件');
  assert.match(root.textContent, /备份已保存/);
  assert.match(root.textContent, /已回读校验完整性/);
  assert.match(root.textContent, /含形象人设 soul/);
  settings.destroy();
});

test('回读不一致：坏文件被拦下不以正式名出现，走下载兜底不明说已保存', async () => {
  const fs = fakeFs({ corruptReadback: true });
  const downloads = [];
  const { root, settings } = mountMe({
    capacitor: { Plugins: { Filesystem: fs,
      Share: { share: async () => { throw new Error('不应分享坏文件'); } } } },
    navigator: {},
    download: (filename, text) => downloads.push({ filename, text }),
  });
  btnByText(root, '导出备份').click();
  await tick(80);
  assert.ok(![...fs.files.keys()].some((k) => k.endsWith('.json')),
    '校验不过的坏文件不以正式名落盘');
  assert.ok(![...fs.files.keys()].some((k) => k.includes('.tmp-')),
    '临时坏文件已清理');
  assert.equal(downloads.length, 1, '走下载兜底');
  assert.doesNotMatch(root.textContent, /备份已保存/);
  assert.match(root.textContent, /已触发下载|没能自动保存/);
  settings.destroy();
});

test('DOCUMENTS 被拒走 CACHE 原子写+分享；分享取消明说还没导出可重试', async () => {
  const fs = fakeFs({ failDirs: ['DOCUMENTS'] });
  const shares = [];
  const { root, settings } = mountMe({
    capacitor: { Plugins: { Filesystem: fs,
      Share: { share: async (o) => shares.push(o) } } },
    navigator: {},
    download: () => { throw new Error('不应走下载'); },
  });
  btnByText(root, '导出备份').click();
  await tick(80);
  assert.ok([...fs.files.keys()].some(
    (k) => /^CACHE:memory-backup\/super-agent-memory-backup-\d{8}-\d{6}\.json$/.test(k)),
  'CACHE 正式文件在');
  assert.match(root.textContent, /已打开系统分享/);
  assert.match(root.textContent, /已回读校验完整性/);
  settings.destroy();

  const fs2 = fakeFs({ failDirs: ['DOCUMENTS'] });
  const second = mountMe({
    capacitor: { Plugins: { Filesystem: fs2,
      Share: { share: async () => { throw new Error('Share canceled'); } } } },
    navigator: {},
    download: () => { throw new Error('取消后不许偷偷下载冒充成功'); },
  });
  btnByText(second.root, '导出备份').click();
  await tick(80);
  assert.match(second.root.textContent, /取消了分享，备份还没导出/);
  assert.doesNotMatch(second.root.textContent, /备份已保存/);
  second.settings.destroy();
});

test('分享挂死不卡导出：进度立刻上屏，20秒超时后按已保存收口、按钮恢复', async () => {
  const fs = fakeFs();
  const { root, settings } = mountMe({
    capacitor: { Plugins: { Filesystem: fs,
      Share: { share: () => new Promise(() => {}) } } },
    navigator: {},
    download: () => { throw new Error('已落盘不许走下载'); },
  });
  const btn = btnByText(root, '导出备份');
  const t0 = Date.now();
  btn.click();
  await tick(80);
  assert.match(root.textContent, /正在导出备份/, '进度提示立刻上屏不静默');
  assert.equal(btn.disabled, true, '导出中按钮禁用防连点');
  // 分享永不返回：withTimeout 20s 必须自动收口
  for (let i = 0; i < 60 && btn.disabled; i++) await tick(500);
  const elapsed = Date.now() - t0;
  assert.equal(btn.disabled, false, '超时后按钮恢复不卡死');
  assert.ok(elapsed >= 19000 && elapsed < 30000, `超时收口耗时 ${elapsed}ms`);
  assert.match(root.textContent, /备份已保存/, '文件已落盘回读，分享挂死不算导出失败');
  assert.match(root.textContent, /已回读校验完整性/);
  settings.destroy();
});
