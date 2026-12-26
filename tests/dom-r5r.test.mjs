// R5 修复线 R 定向测试：导出/导入 UI 全链（真引擎备份往返）、
// 记忆健康度暂停横幅回归（props 签名根因）、modeBar 长段、
// P2：刷新真因/不误标过期、短 key 提示、切自定义清继承地址、
// 放弃修改、401 真因就近面板。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';
import {
  createStorage, loadDb, saveDb, exportBackup, importBackup, itemHash,
} from '../src/modules/storage.js';

const dom = installDom();
const { document } = dom;
const { mountSettings } = await import('../src/components/settings.js');
const { mountMemoryHealth } = await import('../src/components/memory-health.js');
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
const { createProps, ROUTE_DEPS } = await import('../src/app/props.js');

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
function freshRoot(screen = '#screen-me') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(screen);
}
const fakeSync = () => ({
  cfg: {}, save(c) { this.cfg = c; }, clear() { this.cfg = {}; },
});
function fakeLlm(cfg, extra = {}) {
  return {
    cfg, privateMode: false, discoverCalls: [],
    save(c) { this.cfg = { ...this.cfg, ...c }; },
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
const NOW = Date.now();
function seedDb(store, texts) {
  const db = loadDb({ store, now: NOW });
  texts.forEach((text, i) => {
    const id = `seed-${i}-${Math.random().toString(36).slice(2, 7)}`;
    db.items.push({
      id, text, kind: 'fact', source: 'manual', status: 'active',
      confidence: 0.95, verified: true, cluster: null,
      created: NOW, updated: NOW, valid_from: NOW, valid_until: null,
      supersedes: null, superseded_by: null, conflict_with: [],
      evidence: 1, evidence_days: [], hits: 0, last_recalled: null,
      vec: null, flags: [], history: [], version: 1, origin: db.device_id,
      hash: itemHash(text, id),
    });
  });
  saveDb(db, { store, now: NOW });
  return db;
}
// 真引擎门面形状：exportBackup/importBackup 直通 storage 真实现。
function realMemory(store) {
  return {
    exportBackup: () => exportBackup(loadDb({ store, now: NOW }), { now: NOW }),
    importBackup: (str, opts) => importBackup(str, { ...opts, store, now: NOW }),
  };
}
function mountMe({ llm, memory, backupEnv, onBackupImported } = {}) {
  const root = freshRoot();
  const settings = mountSettings(root, {
    theme: 'xiaotao', onThemeChange() {},
    llm: llm || fakeLlm({}), sync: fakeSync(),
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
    memory, backupEnv, onBackupImported,
  });
  return { root, settings };
}
const btnByText = (root, text) => root.querySelectorAll('button')
  .find((b) => b.textContent.includes(text));

test('R5R 导出：真引擎备份经下载路保存，文件名带日期，文本兜底常驻，不含凭据', async () => {
  const store = createStorage({});
  const db = seedDb(store, ['我喜欢喝冰美式', '妈妈生日是3月5号']);
  db.meta.api_key = 'sk-should-not-export';
  saveDb(db, { store, now: NOW });
  const downloads = [];
  const { root, settings } = mountMe({
    memory: realMemory(store),
    backupEnv: {
      capacitor: null, navigator: {},
      download: (filename, text) => downloads.push({ filename, text }),
      now: () => new Date(2026, 11, 21, 17, 40).getTime(),
    },
  });
  assert.match(root.textContent, /记忆备份（导出 \/ 导入）/);
  assert.match(root.textContent, /不含 API Key/);
  btnByText(root, '导出备份').click();
  await tick(60);
  assert.equal(downloads.length, 1, '走下载保存');
  assert.equal(downloads[0].filename, 'super-agent-memory-backup-20261221-174000.json'); // 带秒防同分钟覆盖
  assert.ok(!downloads[0].text.includes('sk-should-not-export'), '凭据不进备份');
  const out = root.querySelector('.settings__backup-out');
  assert.equal(out.hidden, false, '文本兜底区显示');
  assert.equal(root.querySelector('.settings__backup-text').value, downloads[0].text);
  assert.match(root.textContent, /已触发下载/);
  assert.match(root.textContent, /确认文件真的下载存好了再卸载旧版/);
  settings.destroy();
});

test('R5R 导出：原生 Filesystem+Share 在场走原生；分享取消不假成功', async () => {
  const store = createStorage({});
  seedDb(store, ['原生导出一条']);
  const writes = [];
  const { root, settings } = mountMe({
    memory: realMemory(store),
    backupEnv: {
      capacitor: {
        Plugins: {
          Filesystem: {
            writeFile: async (opts) => { writes.push(opts); return { uri: 'file:///docs/x.json' }; },
          },
          Share: { share: async () => {} },
        },
      },
      navigator: {},
      download: () => { throw new Error('不应走下载'); },
    },
  });
  btnByText(root, '导出备份').click();
  await tick(60);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].directory, 'DOCUMENTS');
  assert.match(writes[0].path, /^super-agent-memory-backup-\d{8}-\d{6}\.json$/);
  assert.match(root.textContent, /备份已保存/);
  settings.destroy();

  // 系统分享取消：明说还没导出，文本兜底在
  const store2 = createStorage({});
  seedDb(store2, ['取消分享一条']);
  const abort = new Error('cancel'); abort.name = 'AbortError';
  const second = mountMe({
    memory: realMemory(store2),
    backupEnv: {
      capacitor: null,
      navigator: { share: async () => { throw abort; }, canShare: () => true },
      download: () => { throw new Error('取消后不许偷偷下载冒充成功'); },
    },
  });
  btnByText(second.root, '导出备份').click();
  await tick(60);
  assert.match(second.root.textContent, /你取消了分享，备份还没导出/);
  assert.ok(second.root.querySelector('.settings__backup-text').value.length > 50);
  second.settings.destroy();
});

test('R5R 导入：粘贴预览条数/来源→合并确认→真引擎落库+计数明说；坏文件拒绝不进确认', async () => {
  const storeA = createStorage({});
  seedDb(storeA, ['导入记忆一', '导入记忆二']);
  const backup = realMemory(storeA).exportBackup();

  const storeB = createStorage({});
  seedDb(storeB, ['本机已有记忆']);
  let imported = 0;
  const { root, settings } = mountMe({
    memory: realMemory(storeB),
    backupEnv: { capacitor: null, navigator: {} },
    onBackupImported: () => { imported++; },
  });
  btnByText(root, '粘贴文本导入').click();
  const paste = root.querySelectorAll('.settings__backup-text')[1];
  paste.value = backup;
  btnByText(root, '解析并预览').click();
  await tick(60);
  const preview = root.querySelector('.settings__backup-preview');
  assert.equal(preview.hidden, false, '预览出现');
  assert.match(preview.textContent, /共 2 条记忆/);
  assert.match(preview.textContent, /手动记的 2 条/);
  assert.match(preview.textContent, /合并导入：.*现有记忆不删/);
  assert.match(preview.textContent, /不含 API Key/);
  assert.match(root.textContent, /现在还没导入/);
  btnByText(root, '确认合并导入').click();
  await tick(60);
  assert.match(root.textContent, /合并导入完成/);
  assert.match(root.textContent, /新增\/更新 2 条/);
  assert.equal(imported, 1, '通知装配层刷新');
  const dbB = loadDb({ store: storeB, now: NOW });
  assert.equal(dbB.items.length, 3, '本机 1 + 导入 2 真落库');

  // 坏文件：预览阶段拒绝，确认区不出现，现有记忆没动
  paste.value = '{"kind":"other"}';
  btnByText(root, '解析并预览').click();
  await tick(60);
  assert.equal(preview.hidden, true);
  assert.match(root.textContent, /这份备份导入不了/);
  assert.match(root.textContent, /现有记忆没动/);
  // 篡改 payload：完整性校验拒绝
  const outer = JSON.parse(backup);
  outer.payload = outer.payload.replace('导入记忆一', '篡改记忆一');
  paste.value = JSON.stringify(outer);
  btnByText(root, '解析并预览').click();
  await tick(60);
  assert.match(root.textContent, /完整性校验不过/);
  assert.equal(loadDb({ store: storeB, now: NOW }).items.length, 3);
  settings.destroy();
});

test('R5R 导入替换：语义明说+二段确认，单点不执行', async () => {
  const storeA = createStorage({});
  seedDb(storeA, ['替换后只剩这条']);
  const backup = realMemory(storeA).exportBackup();
  const storeB = createStorage({});
  seedDb(storeB, ['将被替换一', '将被替换二']);
  const { root, settings } = mountMe({
    memory: realMemory(storeB),
    backupEnv: { capacitor: null, navigator: {} },
  });
  btnByText(root, '粘贴文本导入').click();
  root.querySelectorAll('.settings__backup-text')[1].value = backup;
  btnByText(root, '解析并预览').click();
  await tick(60);
  const replaceRadio = root.querySelectorAll('input')
    .find((i) => i.type === 'radio' && i.value === 'replace');
  replaceRadio.checked = true;
  dom.fire(replaceRadio, 'change');
  assert.match(root.textContent, /整库替换.*不可恢复/);
  btnByText(root, '确认替换导入').click();
  await tick(30);
  assert.equal(loadDb({ store: storeB, now: NOW }).items.length, 2, '第一点只武装不执行');
  assert.match(root.textContent, /替换会删掉现有记忆/);
  btnByText(root, '再点一次确认替换').click();
  await tick(60);
  assert.match(root.textContent, /替换导入完成/);
  const items = loadDb({ store: storeB, now: NOW }).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].text, '替换后只剩这条');
  settings.destroy();
});

test('R5R 健康度横幅回归：props 签名含暂停态 + 组件常驻横幅 + 关私密消失', async () => {
  // 根因断言：memory 屏 props/deps 必须含 writePause/privateMode，
  // 否则 router 签名不变跳过 update，横幅永不出现（R5 P1）。
  assert.ok(ROUTE_DEPS.memory.includes('writePause'));
  assert.ok(ROUTE_DEPS.memory.includes('privateMode'));
  const pause = {
    paused: true, kind: 'private',
    reason: '私密模式开着', recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
  };
  const store = createStore({
    theme: 'xiaotao', counts: {}, online: true,
    writePause: pause, privateMode: true,
  });
  const propsFor = createProps({
    store, navigate() {}, refreshAll() {}, refreshHost() {},
    refreshSecretaryPerms() {}, sendText() {}, toast() {},
    confirmDlg: async () => true, applyTheme() {}, clearTraces: async () => {},
    memory: {}, llm: {}, sync: {}, connect: {}, secretary: {},
    parseCaptureIntent: () => null, chatStream: null,
    getHostCache: () => ({ tasks: [], pending: [] }),
    resetHostCache() {}, getSecretaryPerms: () => null,
  });
  const memProps = propsFor('memory');
  assert.equal(memProps.writePause, pause);
  assert.equal(memProps.privateMode, true);
  assert.ok(propsFor('me').memory, 'settings 拿到 memory 注入');

  // 组件层：私密暂停常驻横幅（原因+恢复路径+没丢），无同义重复
  const root = freshRoot('#screen-memory');
  const health = mountMemoryHealth(root, {
    stats: { active: 1, candidate: 0, tombstones: 0, bytes: 100, write_paused: true },
    embed: { ready: true },
    writePause: { ...pause, reason: '私密模式开着，记忆写入已暂停' },
  });
  const banner = root.querySelector('.mem-health__note--paused');
  assert.ok(banner, '私密态健康度横幅存在');
  assert.match(banner.textContent, /记忆写入已暂停：私密模式开着。关掉私密模式/);
  assert.match(banner.textContent, /已有记忆照常可查，没有丢/);
  assert.doesNotMatch(banner.textContent, /记忆写入已暂停：.*记忆写入已暂停/);
  health.update({
    writePause: { paused: false, kind: null, reason: null, recovery: null },
    stats: { active: 1, candidate: 0, tombstones: 0, bytes: 100, write_paused: false },
  });
  assert.equal(root.querySelector('.mem-health__note--paused'), null, '关私密横幅消失');
  health.destroy();
});

test('R5R modeBar 私密长段 is-long 整行换行类，恢复路径全文在 DOM', () => {
  const root = freshRoot('#screen-home');
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true, counts: {},
    llmConfigured: false, llmSavedConfigured: true, privateMode: true,
    modelName: 'mockb-flash-1', syncConfigured: false,
    embed: { ready: true, error: null },
    writePause: {
      paused: true, kind: 'private', reason: '私密模式开着',
      recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
    },
    chatBusy: false,
  });
  const shell = mountAppShell(document.body, { store });
  const seg = document.querySelector('.app-shell__mode-seg.is-long');
  assert.ok(seg, '长状态段带 is-long');
  assert.match(seg.textContent, /模型已配置 · 私密模式暂停远程与记忆写入/);
  assert.match(seg.textContent, /关掉私密模式（我的 → 数据与私密）后就能记。已有记忆照常可查，没有丢/);
  shell.destroy();
});

test('R5R P2 刷新失败说真因不误标过期；401 真因就近面板', async () => {
  const cfg = {
    base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
    model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
  };
  const llm = fakeLlm({ ...cfg }, {
    cachedModels: () => ({
      models: ['deepseek-chat'], fetchedAt: Date.now() - 60 * 1000, stale: false,
    }),
    async discoverModels() {
      return {
        models: ['deepseek-chat'], fetchedAt: Date.now() - 60 * 1000,
        fromCache: true, stale: true, defaultModel: 'deepseek-chat',
        defaultReason: 'current',
        error: { kind: 'auth', status: 401, message: 'key 被拒绝了（401）：检查有没有粘全、是不是这家的 key、是否已过期' },
      };
    },
  });
  const { root, settings } = mountMe({ llm });
  root.querySelector('.settings__model-refresh').click();
  await tick(60);
  const meta = root.querySelector('.settings__model-meta');
  assert.match(meta.textContent, /刷新没成功：key 被拒绝了（401）/);
  assert.match(meta.textContent, /还没过期/);
  assert.doesNotMatch(meta.textContent, /旧列表（已过期）/);
  assert.match(root.textContent, /刷新没成功，列表还是旧的/);
  settings.destroy();

  // 无缓存 401 抛错：真因直接进面板 meta，不用下滑
  const llm2 = fakeLlm({ ...cfg }, {
    async discoverModels() {
      const e = new Error('key 被拒绝了（401）：检查有没有粘全、是不是这家的 key、是否已过期');
      e.kind = 'auth';
      throw e;
    },
  });
  const second = mountMe({ llm: llm2 });
  second.root.querySelector('[data-provider-id="deepseek"]').click();
  await tick(60);
  assert.match(second.root.querySelector('.settings__model-meta').textContent,
    /列表没拉到：key 被拒绝了（401）/);
  second.settings.destroy();
});

test('R5R P2 短 key 粘入提示、切自定义清继承地址、放弃修改恢复已保存', async () => {
  const cfg = {
    base: 'https://api.deepseek.com/v1', key: 'saved-key-123456',
    model: 'deepseek-chat', protocol: 'openai', providerId: 'deepseek',
  };
  const llm = fakeLlm({ ...cfg });
  const { root, settings } = mountMe({ llm });
  const keyInput = root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith('-llm-key'));
  const baseInput = root.querySelectorAll('.prim-field__input')
    .find((i) => i.id.endsWith('-llm-base'));
  // 短 key：防抖后明说，不静默
  keyInput.value = 'abc';
  dom.fire(keyInput, 'input');
  await tick(1000);
  assert.match(root.textContent, /key 太短了（不到 8 位）/);
  assert.equal(llm.discoverCalls.length, 0, '短 key 不出站');
  // 切自定义：继承的 DeepSeek 预设地址清空明说
  root.querySelector('[data-provider-id="deepseek"]').click();
  await tick(30);
  assert.equal(baseInput.value, 'https://api.deepseek.com/anthropic');
  root.querySelector('[data-provider-id="custom-openai"]').click();
  await tick(30);
  assert.equal(baseInput.value, '', '上一家地址不挂自定义名下');
  assert.match(root.textContent, /上一家的地址已清空/);
  // 坏改动后放弃修改：恢复已保存
  baseInput.value = 'https://dead.example/v1';
  dom.fire(baseInput, 'input');
  await tick(30);
  const discard = btnByText(root, '放弃修改');
  assert.ok(discard && !discard.hidden, 'dirty 时放弃入口出现');
  discard.click();
  await tick(30);
  assert.equal(baseInput.value, cfg.base, '恢复已保存地址');
  assert.equal(keyInput.value, '', '未保存 key 框清空');
  assert.match(root.textContent, /已放弃未保存的修改/);
  assert.match(root.textContent, /已恢复已保存的配置/);
  settings.destroy();
});
