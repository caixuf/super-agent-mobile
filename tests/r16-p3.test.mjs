// R16 修复线 3（安全/架构 P3）回归：
// ① keystore-backup/restore/verify-apk 主入口守卫空格路径不假绿
//    （旧 `file://${argv[1]}` 拼接在含空格路径静默 exit 0）；
// ② transport 连接中心 UI 呈现（native-bridge/web-fetch 明说）；
// ③ transport 双判定源收单源 + 旧三调用方（llm/providers/
//    settings）明说口径统一；
// ④ secretary 组件头注更正；⑤ versionCode 复现口径 docs 点破。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installDom, buildPhone } from './dom-shim.mjs';
import {
  resolveOutboundFetch, transportLabel,
} from '../src/modules/native-http.js';
import { buildFetchInit } from '../src/modules/connect/http.js';
import { discoverModels } from '../src/modules/providers.js';

const root = new URL('..', import.meta.url).pathname;
const read = (f) => readFileSync(join(root, f), 'utf8');

// ---- ① 空格路径主入口守卫：真跑 main 且可观测失败，不静默 exit 0
test('P3-1 三脚本拷至含空格/# 路径运行：main 真执行（FAIL 明说非静默 0）', () => {
  const base = mkdtempSync(join(tmpdir(), 'sa p3 space #1-'));
  try {
    const dir = join(base, 'my scripts');
    mkdirSync(dir, { recursive: true });
    for (const f of ['keystore-backup.mjs', 'keystore-restore.mjs',
      'verify-apk.mjs']) {
      copyFileSync(join(root, 'scripts', f), join(dir, f));
    }
    const run = (file, args, env) => spawnSync(
      process.execPath, [join(dir, file), ...args],
      { encoding: 'utf8', env: { ...process.env, ...env } });

    const v = run('verify-apk.mjs', ['/nonexistent/no.apk'], {});
    assert.equal(v.status, 1, 'verify-apk 空格路径须真验并 FAIL，不许静默 exit 0');
    assert.match(v.stderr, /verify-apk FAIL: APK 不存在/);

    const b = run('keystore-backup.mjs', [], {
      SA_KEYSTORE_BACKUP_DIR: join(base, 'backup'),
      SUPER_AGENT_DEBUG_KEYSTORE: join(base, 'no.keystore'),
      SA_KEYSTORE_WRAP_KEY: join(base, 'wrap.key'),
    });
    assert.equal(b.status, 1, 'keystore-backup 空格路径须真跑并 FAIL');
    assert.match(b.stderr, /keystore-backup FAIL: keystore 不存在/);

    const r = run('keystore-restore.mjs', [], {
      SA_KEYSTORE_BACKUP_DIR: join(base, 'empty-backup'),
      SA_KEYSTORE_WRAP_KEY: join(base, 'no-wrap.key'),
    });
    assert.equal(r.status, 1, 'keystore-restore 空格路径须真跑并 FAIL');
    assert.match(r.stderr, /keystore-restore FAIL: 缺件/);

    // 静态钉子：四脚本（含同病 audit）守卫一律 pathToFileURL，
    // 不许回退字符串拼 file://。
    for (const f of ['keystore-backup.mjs', 'keystore-restore.mjs',
      'verify-apk.mjs', 'audit-tap-targets.mjs']) {
      const src = read(join('scripts', f));
      assert.match(src, /pathToFileURL\(process\.argv\[1\]\)\.href/, f);
      assert.doesNotMatch(src, /`file:\/\/\$\{process\.argv\[1\]\}`/, f);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// ---- ③a 通道解析收紧：无 fetch 报 none + rejected，不同步抛
test('P3-3 resolveOutboundFetch 无桥无 fetch：transport=none 且 rejected 明说', async () => {
  const none = resolveOutboundFetch({});
  assert.equal(none.transport, 'none', '不报 web-fetch 假绿');
  await assert.rejects(none.fetchImpl('https://x.example/', {}),
    /无可用出站通道/);
  assert.equal(transportLabel('native-bridge'), '原生桥（不受 CORS 约束）');
  assert.equal(transportLabel('web-fetch'), '网页请求（受 CORS 约束）');
  assert.equal(transportLabel('none'), '无可用通道');
  assert.equal(transportLabel(null), '未出站');
});

// ---- ③b connect 单源：buildFetchInit 独占 credentials 判定
test('P3-3 buildFetchInit 单源：credentials 只由 cfg.auth 决定，extra 不覆盖', () => {
  const feishu = buildFetchInit({ auth: 'feishu-session' });
  assert.equal(feishu.credentials, 'include');
  assert.equal(feishu.redirect, 'error');
  const bearer = buildFetchInit({ auth: 'bearer' },
    { credentials: 'include' });
  assert.equal(bearer.credentials, undefined,
    'extra 塞 credentials 不许让 bearer 偷走 cookie 例外通道');
  assert.equal(buildFetchInit(null).credentials, undefined);
  const connectSrc = read('src/modules/connect.js');
  assert.match(connectSrc, /outbound\(buildFetchInit\(cfg\)\)\.transport/,
    'health.transport 与实际出站同喂 outbound(init) 单源');
  assert.doesNotMatch(connectSrc, /cfg\?\.auth === 'feishu-session'\) return 'web-fetch'/,
    '旧双判定源（health 按 cfg.auth 另判）不许复活');
});

// ---- ③c providers 旧调用方明说：结果/错误带 transport
test('P3-3 providers discoverModels 结果与错误带 transport 明说', async () => {
  const ok = await discoverModels({
    base: 'https://api.example.com/v1', key: 'k-test-123456',
    fetchImpl: async () => new Response(
      JSON.stringify({ data: [{ id: 'm1' }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual(ok.models, ['m1']);
  assert.equal(ok.transport, 'injected');
  await assert.rejects(discoverModels({
    base: 'https://api.example.com/v1', key: 'k-test-123456',
    fetchImpl: async () => { throw new Error('boom'); },
  }), (e) => e.transport === 'injected' && e.kind === 'network');
  // 出站前拒绝不冒充通道
  await assert.rejects(discoverModels({ base: '', key: 'x' }),
    (e) => e.transport === undefined);
});

// ---- ③d llm/settings 旧调用方明说（静态接线钉子 + getter 实测）
test('P3-3 llm.transport getter 与 settings 测试结果通道标签接线', async () => {
  const { llm } = await import('../src/modules/llm.js');
  assert.ok(['native-bridge', 'web-fetch', 'none'].includes(llm.transport),
    `llm.transport 明说当前默认通道，实测 ${llm.transport}`);
  const llmSrc = read('src/modules/llm.js');
  assert.match(llmSrc, /err\.transport = transport/,
    'chat 错误带实际通道');
  assert.doesNotMatch(llmSrc, /defaultFetch\(\)/,
    'llm 不许回退静默 defaultFetch');
  assert.doesNotMatch(read('src/modules/providers.js'), /defaultFetch\(\)/);
  assert.doesNotMatch(read('src/components/settings.js'), /defaultFetch\(\)/);
  // 2027-01-02 双席评审：通道/CORS 是内部账，不上设置屏面
  // （transport 仍在 API 面明说，连接中心健康卡保留）。
  assert.doesNotMatch(read('src/components/settings-config.js'),
    /通道：|耗时 \$\{ms\}/, 'settings 测试结果不露通道/耗时内部账');
  assert.doesNotMatch(read('src/components/settings-provider.js'),
    /通道：/, '模型列表 meta 不露通道内部账');
  assert.match(read('src/components/settings-provider.js'),
    /transport === 'injected' \? fetchImpl : undefined/,
    '发现层自解析真实通道，不冒充 injected');
});

// ---- ② 连接中心 UI 呈现 transport
test('P3-2 连接中心健康卡连接方式人话（内部账不上屏）', async () => {
  const dom = installDom();
  const { document } = dom;
  document.body.replaceChildren();
  buildPhone(document);
  const el = document.querySelector('#screen-connect');
  const { mountConnect } = await import('../src/components/connect.js');
  const handle = mountConnect(el, {
    theme: 'xiaotao', status: 'connected', tier: 'home',
    config: { address: 'http://192.168.1.20:8765', addressKind: 'lan',
      tokenSaved: true, hostName: '家里主机' },
    health: { transport: 'web-fetch', latencyMs: 12, checks: [] },
    tasks: [], needYou: [],
    onDispatch: async () => {}, onDisconnect() {}, onForgetHost() {},
  });
  assert.match(el.textContent, /走网页方式连主机，可能被浏览器拦下/,
    '回落模式人话明说可能被拦，不露 CORS 内部账');
  assert.doesNotMatch(el.textContent, /CORS|出站通道|原生桥|健康度|项正常/);
  assert.ok(el.querySelector('[data-transport="web-fetch"]'));
  handle.update({
    theme: 'xiaotao', status: 'connected', tier: 'home',
    config: { address: 'http://192.168.1.20:8765', addressKind: 'lan',
      tokenSaved: true, hostName: '家里主机' },
    health: { transport: 'native-bridge', latencyMs: 12, checks: [] },
    tasks: [], needYou: [],
    onDispatch: async () => {}, onDisconnect() {}, onForgetHost() {},
  });
  assert.match(el.textContent, /和主机直连，不受网页限制/);
  handle.destroy();
  // props 装配真传 transport（非组件特供）
  assert.match(read('src/app/props.js'), /transport: h\.transport/);
});

// ---- ④ secretary 头注 + ⑤ versionCode docs 点破（防回退钉子）
test('P3-4/5 secretary 头注更正与 versionCode 复现口径落字', () => {
  const sec = read('src/components/secretary.js');
  assert.doesNotMatch(sec, /M10 尚未落地/);
  assert.match(sec, /M10 已落地\(src\/modules\/secretary\.js/);
  assert.match(sec, /任务数据双真源仍在/, '双真源债明说不藏');
  const apkDoc = read('docs/apk-build.md');
  assert.match(apkDoc, /出货包本身不可由其基线提交复现/);
  assert.match(apkDoc, /改写历史后首次出包必须人工抬号/);
  assert.match(apkDoc, /无正整数校验/);
});
