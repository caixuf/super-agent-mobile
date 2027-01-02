// 线 L 验收：供应商目录 + 上游模型自动发现（mock 上游全链路，零真 key）。
// 覆盖：目录一手来源标注、双协议发现头/URL、401/402/404/429/5xx/空列表/
// 形态异常/超时/断网分类、key 不进错误、默认选中策略、缓存新鲜/过期兜底/
// 强制刷新、私密同闸（远程拒绝/本地不带远程 key）、公网 http 拒绝、
// 点选模型不丢 key、缓存落盘不含 key。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const {
  PROVIDERS, DEFAULT_PROVIDER_ID, providerById, providerByBase,
  modelsUrl, parseModelsPayload, pickDefaultModel, discoverModels, authHeaders,
  DiscoveryError, MODELS_CACHE_TTL_MS, sanitizeModelsCache, isCacheFresh,
  keyFingerprint, isUsableModelId, readBodyCapped,
} = await import('../src/modules/providers.js');
const { llm } = await import('../src/modules/llm.js');
const { secureStore } = await import('../src/modules/security.js');
await llm.ready;

const KEY = 'test-discovery-key-67890';

async function withServer(handler, fn) {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push({ url: req.url, method: req.method, headers: req.headers });
    handler(req, res, seen.length);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${srv.address().port}`;
  try {
    return await fn(origin, seen);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
}
const json = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};

test('目录：id 唯一、来源标注、note 人话（无溯源黑话）、region 分组、无内置 key', () => {
  const ids = PROVIDERS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(DEFAULT_PROVIDER_ID, 'minimax-cn');
  const mm = providerById('minimax-cn');
  assert.equal(mm.base, 'https://api.minimax.cn/anthropic');
  assert.equal(mm.source, 'ccp');
  assert.equal(mm.verified, true);
  assert.match(mm.note, /国内站的 key/);
  assert.equal(providerById('minimax-intl').base, 'https://api.minimax.io/anthropic');
  assert.equal(providerById('minimax-intl').verified, false);
  assert.equal(providerById('deepseek').source, 'ccp');
  assert.equal(providerById('kimi-cn').base, 'https://api.moonshot.cn/v1');
  assert.equal(providerById('kimi-cn').verified, false);
  const go = providerById('opencode-go');
  assert.equal(go.base, 'https://opencode.ai/zen/go/v1');
  assert.equal(go.protocol, 'openai');
  assert.equal(go.verified, false);
  assert.equal(providerByBase('https://opencode.ai/zen/go/v1', 'openai').id, 'opencode-go');
  assert.equal(modelsUrl(go.base), 'https://opencode.ai/zen/go/v1/models');
  // 阿里云 Token Plan：专属地址/key 与百炼按量分开，用途边界明说
  const tp = providerById('aliyun-token-plan');
  assert.equal(tp.base, 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1');
  assert.equal(tp.protocol, 'openai');
  assert.equal(tp.verified, false);
  assert.notEqual(tp.base, providerById('alibaba-cn').base);
  assert.equal(providerByBase(tp.base, 'openai').id, 'aliyun-token-plan');
  assert.equal(modelsUrl(tp.base), `${tp.base}/models`);
  assert.match(tp.note, /sk-sp-/);
  assert.match(tp.note, /不通用/);
  assert.match(tp.note, /交互式使用/);
  assert.ok(tp.fallbackModels.includes('qwen3.7-max'));
  assert.equal(tp.imageGen.supported, false);
  // OpenDesign 中国站：真 key 清单实测 35 模型（2026-12-25），Seedream 便宜档已接（2026-12-26）
  const od = providerById('opendesign-cn');
  assert.equal(od.base, 'https://api.opendesign.cn/v1');
  assert.equal(od.protocol, 'openai');
  assert.equal(providerByBase(od.base, 'openai').id, 'opendesign-cn');
  assert.equal(modelsUrl(od.base), `${od.base}/models`);
  assert.ok(od.fallbackModels.includes('deepseek-v4.1-flash'));
  assert.equal(od.imageGen.supported, true);
  assert.equal(od.imageGen.model, 'seedream-5.0-flash');
  assert.match(od.note, /Seedream/);
  assert.ok(providerById('custom-openai'));
  assert.ok(providerById('custom-anthropic'));
  // 旧预设 id 别名认供应商
  assert.equal(providerById('minimax-flash').id, 'minimax-cn');
  assert.equal(providerByBase('https://api.deepseek.com/anthropic', 'anthropic').id, 'deepseek');
  for (const p of PROVIDERS) {
    assert.equal(p.auth, 'api_key', p.id);
    assert.ok(!('key' in p) && !('apiKey' in p), `${p.id} 不许内置 key`);
    if (p.base) assert.match(p.base, /^https:\/\//, p.id);
    // 2027-01-02 重做：note 不挂「未实测」，实测状态由 verified
    // 标志在供应商详情头人话明说一句；region 决定列表分组。
    assert.doesNotMatch(p.note, /未实测/, p.id);
    assert.ok(['cn', 'intl', 'custom'].includes(p.region), `${p.id} region 分组`);
    // 用户面 note 禁溯源黑话（R4 体验 P1）：CCP/Hermes/profile/ping/OAuth/协议口/端点
    assert.doesNotMatch(p.note, /CCP|Hermes|profile|ping|OAuth|协议口|端点/, p.id);
  }
});

test('OpenCode Go：x-opencode-session 稳定头只发 opencode.ai，不串别家', async () => {
  const h1 = authHeaders({ protocol: 'openai', providerId: 'opencode-go', base: 'https://opencode.ai/zen/go/v1', key: KEY });
  const h2 = authHeaders({ protocol: 'openai', base: 'https://opencode.ai/zen/go/v1', key: KEY });
  assert.equal(h1.Authorization, `Bearer ${KEY}`);
  assert.ok(h1['x-opencode-session']);
  assert.equal(h1['x-opencode-session'], h2['x-opencode-session'], '同进程稳定');
  const other = authHeaders({ protocol: 'openai', providerId: 'openai', base: 'https://api.openai.com/v1', key: KEY });
  assert.equal(other['x-opencode-session'], undefined);
  // 自动发现同口径：注入 fetch 抓头（真端点 URL 不出站）
  let seen;
  const r = await discoverModels({
    base: 'https://opencode.ai/zen/go/v1', protocol: 'openai', key: KEY,
    fetchImpl: async (url, init) => {
      seen = { url, headers: init.headers };
      return new Response(JSON.stringify({ data: [{ id: 'glm-5.2' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  assert.deepEqual(r.models, ['glm-5.2']);
  assert.equal(seen.url, 'https://opencode.ai/zen/go/v1/models');
  assert.equal(seen.headers['x-opencode-session'], h1['x-opencode-session']);
});

test('modelsUrl：/vN 结尾、裸 base、完整 endpoint 粘贴都不拼双层', () => {
  assert.equal(modelsUrl('https://api.minimax.cn/anthropic'),
    'https://api.minimax.cn/anthropic/v1/models');
  assert.equal(modelsUrl('https://api.moonshot.cn/v1'),
    'https://api.moonshot.cn/v1/models');
  assert.equal(modelsUrl('https://api.z.ai/api/paas/v4'),
    'https://api.z.ai/api/paas/v4/models');
  assert.equal(modelsUrl('https://x.example/v1/chat/completions'),
    'https://x.example/v1/models');
  assert.equal(modelsUrl('https://x.example/anthropic/v1/messages'),
    'https://x.example/anthropic/v1/models');
  assert.equal(modelsUrl(''), '');
});

test('发现成功双协议：URL 与鉴权头正确，只带必需头', async () => {
  await withServer((req, res) => json(res, 200, {
    data: [{ id: 'MiniMax-M4' }, { id: 'MiniMax-M3.1-Flash' }, { id: 'MiniMax-M4' }],
  }), async (origin, seen) => {
    const r = await discoverModels({
      base: `${origin}/anthropic`, protocol: 'anthropic', key: KEY,
    });
    assert.deepEqual(r.models, ['MiniMax-M4', 'MiniMax-M3.1-Flash']);
    assert.equal(seen[0].url, '/anthropic/v1/models');
    assert.equal(seen[0].method, 'GET');
    // CORS 钉子：Anthropic 兼容发现默认 Bearer 单头（MiniMax
    // 预检不放行 x-api-key/anthropic-version，2026-12-21 实测）。
    assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
    assert.equal(seen[0].headers['x-api-key'], undefined);
    assert.equal(seen[0].headers['anthropic-version'], undefined);
    assert.ok(!seen[0].url.includes(KEY), 'key 不进 URL');
  });
  await withServer((req, res) => json(res, 200, {
    data: [{ id: 'kimi-k2' }, { id: 'moonshot-v1-8k' }],
  }), async (origin, seen) => {
    const r = await discoverModels({
      base: `${origin}/v1`, protocol: 'openai', key: KEY,
    });
    assert.deepEqual(r.models, ['kimi-k2', 'moonshot-v1-8k']);
    assert.equal(seen[0].url, '/v1/models');
    assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`);
    assert.equal(seen[0].headers['x-api-key'], undefined);
  });
});

test('发现失败分类：401/402/404/429/500/空列表/形态异常/非JSON，key 不进错误', async () => {
  const cases = [
    [401, { error: { message: `bad key ${KEY}` } }, 'auth'],
    [403, {}, 'auth'],
    [402, {}, 'balance'],
    [404, {}, 'not-supported'],
    [429, {}, 'rate-limit'],
    [500, {}, 'server'],
    [400, {}, 'http'],
    [200, { data: [] }, 'empty'],
    [200, { hello: 'world' }, 'bad-shape'],
    [200, { data: [{ nope: 1 }] }, 'empty'],
  ];
  for (const [status, body, kind] of cases) {
    await withServer((req, res) => json(res, status, body), async (origin) => {
      await assert.rejects(
        discoverModels({ base: `${origin}/v1`, protocol: 'openai', key: KEY }),
        (e) => {
          assert.ok(e instanceof DiscoveryError);
          assert.equal(e.kind, kind, `status=${status}`);
          assert.ok(!e.message.includes(KEY), '错误不许带 key');
          assert.match(e.hint, /手动填模型名/);
          return true;
        });
    });
  }
  await withServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html>not json</html>');
  }, async (origin) => {
    await assert.rejects(
      discoverModels({ base: `${origin}/v1`, protocol: 'openai', key: KEY }),
      (e) => e.kind === 'bad-shape');
  });
  assert.throws(() => parseModelsPayload(null), (e) => e.kind === 'bad-shape');
  assert.deepEqual(parseModelsPayload({ models: [{ name: 'a' }, 'b'] }), ['a', 'b']);
});

test('发现失败：超时/断网/无 key/无地址', async () => {
  const hangFetch = (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    });
  });
  await assert.rejects(
    discoverModels({ base: 'https://x.example/v1', key: KEY, fetchImpl: hangFetch, timeoutMs: 30 }),
    (e) => e.kind === 'timeout');
  await assert.rejects(
    discoverModels({
      base: 'https://x.example/v1', key: KEY,
      fetchImpl: async () => { throw new TypeError('fetch failed'); },
    }),
    (e) => e.kind === 'network');
  await assert.rejects(
    discoverModels({ base: 'https://x.example/v1', key: '' }),
    (e) => e.kind === 'no-key');
  await assert.rejects(
    discoverModels({ base: '', key: KEY }),
    (e) => e.kind === 'no-base');
});

test('默认选中：大模型优先（当前保留 > 目录推荐大档 > 非小模型首个 > 全小才兜底）', () => {
  // 用户定死（2026-12-22）：有大模型绝不优先小模型
  assert.deepEqual(
    pickDefaultModel(['MiniMax-M4', 'MiniMax-M3.1-Flash'], { current: 'MiniMax-M3.1-Flash' }),
    { model: 'MiniMax-M3.1-Flash', reason: 'current' }); // 用户自己选的尊重
  assert.deepEqual(
    pickDefaultModel(['MiniMax-M4', 'MiniMax-M3.1-Flash']),
    { model: 'MiniMax-M4', reason: 'flagship' });
  assert.deepEqual(
    pickDefaultModel(['gpt-6.1-mini', 'gpt-6.1-sol']),
    { model: 'gpt-6.1-sol', reason: 'flagship' });
  // 真上游形态：目录推荐大档优先于列表里的 flash
  assert.deepEqual(
    pickDefaultModel(
      ['DeepSeek-Flash', 'MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
      { fallbackModels: ['MiniMax-M4', 'MiniMax-M3.1-Flash'] }),
    { model: 'MiniMax-M4', reason: 'fallback' });
  // MiniMax 本身不许被 mini 规则误判小模型
  assert.deepEqual(
    pickDefaultModel(['MiniMax-M4', 'other-mini']),
    { model: 'MiniMax-M4', reason: 'flagship' });
  // 列表全是小模型才兜底选小
  assert.deepEqual(
    pickDefaultModel(['only-flash', 'second-lite']),
    { model: 'only-flash', reason: 'small-only' });
  assert.deepEqual(pickDefaultModel([]), { model: '', reason: 'empty' });
});

test('llm.discoverModels：拉列表+缓存新鲜免请求+强制刷新+点选不丢 key', async () => {
  await llm.clear();
  await withServer((req, res, count) => json(res, 200, {
    data: [{ id: 'MiniMax-M4' }, { id: 'MiniMax-M3.1-Flash' }],
  }), async (origin, seen) => {
    const base = `${origin}/anthropic`;
    // 未保存配置、只传填写值发现：key 不落盘
    const r1 = await llm.discoverModels({
      providerId: 'minimax-cn', base, protocol: 'anthropic', key: KEY,
    });
    assert.deepEqual(r1.models, ['MiniMax-M4', 'MiniMax-M3.1-Flash']);
    assert.equal(r1.fromCache, false);
    assert.equal(r1.defaultModel, 'MiniMax-M4'); // 大模型优先，不默认小模型
    assert.equal(r1.defaultReason, 'fallback');
    assert.ok(!JSON.stringify(llm.cfg.modelsCache).includes(KEY), '缓存不含 key');
    assert.notEqual(llm.cfg.key, KEY, '发现不偷偷保存 key');

    const r2 = await llm.discoverModels({
      providerId: 'minimax-cn', base, protocol: 'anthropic', key: KEY,
    });
    assert.equal(r2.fromCache, true);
    assert.equal(r2.stale, false);
    assert.equal(seen.length, 1, '新鲜缓存不发请求');

    const r3 = await llm.discoverModels({
      providerId: 'minimax-cn', base, protocol: 'anthropic', key: KEY, force: true,
    });
    assert.equal(r3.fromCache, false);
    assert.equal(seen.length, 2, '手动刷新强制重拉');

    const cached = llm.cachedModels({ providerId: 'minimax-cn', base, protocol: 'anthropic' });
    assert.equal(cached.fresh, true);
    assert.ok(cached.fetchedAt > 0);

    // 保存后点选切换：key/base 保留
    await llm.save({
      base, key: KEY, model: 'MiniMax-M4', protocol: 'anthropic',
      providerId: 'minimax-cn',
    });
    await llm.selectModel('MiniMax-M3.1-Flash');
    assert.equal(llm.cfg.model, 'MiniMax-M3.1-Flash');
    assert.equal(llm.cfg.key, KEY, '切换模型不丢 key');
    assert.equal(llm.cfg.providerId, 'minimax-cn');
    assert.equal(llm.cfg.presetId, 'minimax-cn');
  });
});

test('过期缓存：刷新失败保留旧列表并明说 stale+原因；无缓存失败抛 kind', async () => {
  let fail = false;
  await withServer((req, res) => (fail
    ? json(res, 500, { error: { message: 'boom' } })
    : json(res, 200, { data: [{ id: 'deepseek-flash' }] })),
  async (origin) => {
    const base = `${origin}/anthropic`;
    const t0 = Date.now();
    const r1 = await llm.discoverModels({
      providerId: 'deepseek', base, protocol: 'anthropic', key: 'deepseek-key-11111', now: () => t0,
    });
    assert.equal(r1.stale, false);
    fail = true;
    const r2 = await llm.discoverModels({
      providerId: 'deepseek', base, protocol: 'anthropic', key: 'deepseek-key-11111',
      now: () => t0 + MODELS_CACHE_TTL_MS + 1000,
    });
    assert.deepEqual(r2.models, ['deepseek-flash'], '旧列表保留不清空');
    assert.equal(r2.stale, true);
    assert.equal(r2.error.kind, 'server');
    // 无缓存的另一家失败 → 抛错明说，不假装空列表
    await assert.rejects(
      llm.discoverModels({
        providerId: 'kimi-cn', base: `${origin}/v1`, protocol: 'openai',
        key: 'kimi-key-22222', force: true,
      }),
      (e) => e.kind === 'server');
  });
});

test('私密同闸：无本地端点拒绝远程发现；有本地端点只走本地且不带远程 key', async () => {
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  await llm.setPrivateMode(true);
  await assert.rejects(
    llm.discoverModels({ providerId: 'minimax-cn', key: KEY, force: true }),
    (e) => e.kind === 'private');
  // cachedModels 读不抛（R4 P1：私密进设置页不炸、关私密路径可达）
  assert.equal(llm.cachedModels({ providerId: 'minimax-cn' }), null);
  assert.equal(llm.cachedModels(), null);

  await withServer((req, res) => json(res, 200, { data: [{ id: 'local-llama' }] }),
    async (origin, seen) => {
      await llm.setPrivateMode(true, { localBase: `${origin}/v1`, localModel: '' });
      const r = await llm.discoverModels({ force: true });
      assert.deepEqual(r.models, ['local-llama']);
      assert.equal(seen[0].url, '/v1/models');
      assert.equal(seen[0].headers.authorization, undefined, '远程 key 不发往本地');
      assert.equal(seen[0].headers['x-api-key'], undefined);
    });
  await llm.setPrivateMode(false);
});

test('公网 http 拒绝带 key 发现（fail-closed，llm 层+纯函数自带闸）', async () => {
  await llm.setPrivateMode(false);
  await assert.rejects(
    llm.discoverModels({
      base: 'http://api.example.com/v1', protocol: 'openai',
      key: 'other-key-33333', force: true,
    }),
    (e) => e.kind === 'insecure');
  // 纯 discoverModels 直调同样拒绝，零 fetch（不靠调用方自觉）
  let fetched = 0;
  await assert.rejects(
    discoverModels({
      base: 'http://api.example.com/v1', protocol: 'openai', key: 'other-key-33333',
      fetchImpl: async () => { fetched++; throw new Error('should not fetch'); },
    }),
    (e) => e.kind === 'insecure');
  assert.equal(fetched, 0);
  // modelsUrl 剥 userinfo/query，凭据不进 URL
  assert.equal(modelsUrl('https://user:pass@x.example/v1?key=zzz#frag'),
    'https://x.example/v1/models');
});

// ---------- R4 线 N 对抗：key 绑定 / 代际 / 回显过滤 / 指纹 ----------

function captureFetch(models = ['m-flash-1']) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ data: models.map((id) => ({ id })) }) };
  };
  return { calls, fetchImpl };
}
const MM_KEY = 'minimax-saved-key-aaaa1';
const DS_KEY = 'deepseek-saved-key-bbbb2';

test('R4 P0 key 绑定双向探针：已存 key 只发已存 origin，换家未填新 key 不出站', async () => {
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  const { calls, fetchImpl } = captureFetch();
  // ① 点 DeepSeek（只给 providerId）：不拿 MiniMax key 出站
  await assert.rejects(
    llm.discoverModels({ providerId: 'deepseek', fetchImpl, force: true }),
    (e) => e.kind === 'no-key');
  // ② 给 DeepSeek 地址不给 key：同样扣住已存 key
  await assert.rejects(
    llm.discoverModels({
      providerId: 'deepseek', base: 'https://api.deepseek.com/anthropic',
      protocol: 'anthropic', fetchImpl, force: true,
    }),
    (e) => e.kind === 'no-key');
  // ③ 显式把已存 MiniMax key 传给 DeepSeek 地址：key-mismatch 拒绝
  await assert.rejects(
    llm.discoverModels({
      providerId: 'deepseek', base: 'https://api.deepseek.com/anthropic',
      protocol: 'anthropic', key: MM_KEY, fetchImpl, force: true,
    }),
    (e) => e.kind === 'key-mismatch');
  assert.equal(calls.length, 0, '三路拒绝全程零出站');
  // ④ 给 DeepSeek 新 key 不给地址：去目录地址，不去已存 MiniMax 地址
  const r = await llm.discoverModels({
    providerId: 'deepseek', key: DS_KEY, fetchImpl, force: true,
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/api\.deepseek\.com\//);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${DS_KEY}`);
  assert.equal(calls[0].init.redirect, 'error', '发现出站拒绝重定向');
  assert.deepEqual(r.models, ['m-flash-1']);
  // ⑤ 同 origin 复用已存 key 合法（不传 key 去已存地址）
  const r2 = await llm.discoverModels({ fetchImpl, force: true });
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /^https:\/\/api\.minimax\.cn\//);
  assert.equal(calls[1].init.headers.Authorization, `Bearer ${MM_KEY}`);
  assert.ok(r2.models.length);
  // 反向：已存 DeepSeek 时点 MiniMax 不复用 DeepSeek key
  await llm.save({
    base: 'https://api.deepseek.com/anthropic', key: DS_KEY,
    model: 'deepseek-flash', protocol: 'anthropic', providerId: 'deepseek',
  });
  // R5 P2-9：已存 key 被扣住时旧账号缓存列表不展示（指纹无从
  // 验证），抛 no-key 明说且零出站——不再 stale 展示旧列表。
  await assert.rejects(
    llm.discoverModels({ providerId: 'minimax-cn', fetchImpl, force: true }),
    (e) => e.kind === 'no-key');
  assert.equal(calls.length, 2, '反向同样零出站');
  // 保存路径：换 origin 留空 key 不重新绑定旧 key
  await assert.rejects(
    llm.save({ base: 'https://api.minimax.cn/anthropic', providerId: 'minimax-cn' }),
    (e) => e.code === 'gov/rejected' && /不会自动带到新地址/.test(e.message));
  assert.equal(llm.cfg.base, 'https://api.deepseek.com/anthropic', '拒绝保存不改配置');
  assert.equal(llm.cfg.key, DS_KEY);
});

test('R4 P0 discover 代际：clear/换配置/开私密在途完成一律丢弃不落盘', async () => {
  const hanging = () => {
    let release;
    const fetchImpl = () => new Promise((resolve) => {
      release = () => resolve({
        ok: true, status: 200,
        json: async () => ({ data: [{ id: 'm-flash-1' }] }),
      });
    });
    return { fetchImpl, release: () => release() };
  };
  const tick = () => new Promise((r) => setTimeout(r, 10));

  // clear 在途：完成不复活 llm_cfg（只剩 modelsCache 形态也不许）
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  let h = hanging();
  let pending = llm.discoverModels({ fetchImpl: h.fetchImpl, force: true });
  const clearAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
  await tick();
  await llm.clear();
  h.release();
  await clearAssert;
  assert.deepEqual(llm.cfg, {}, '清后发现完成不复活配置/缓存');

  // 换配置在途：结果丢弃，新配置不被旧列表缓存污染
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  h = hanging();
  pending = llm.discoverModels({ fetchImpl: h.fetchImpl, force: true });
  const swapAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
  await tick();
  await llm.save({ model: 'MiniMax-M4' });
  h.release();
  await swapAssert;
  assert.equal(llm.cfg.model, 'MiniMax-M4');

  // 开私密在途：远程结果丢弃 kind=private，不落缓存
  h = hanging();
  pending = llm.discoverModels({ fetchImpl: h.fetchImpl, force: true });
  const privAssert = assert.rejects(pending, (e) => e.kind === 'private');
  await tick();
  await llm.setPrivateMode(true);
  h.release();
  await privAssert;
  assert.equal(llm.cachedModels(), null, '私密丢弃后无缓存可读（且不抛）');
  await llm.setPrivateMode(false);
});

test('R4 P1 模型 id 过滤：回显 key/secret 形态不进列表不落缓存', async () => {
  const echoKey = 'echo-secret-key-99999';
  const r = await discoverModels({
    base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({ data: [
        { id: echoKey }, { id: `prefix-${echoKey}` },
        { id: 'sk-1234567890abcdef' }, { id: 'good-model-1' },
      ] }),
    }),
  });
  assert.deepEqual(r.models, ['good-model-1']);
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
      fetchImpl: async () => ({
        ok: true, status: 200, json: async () => ({ data: [{ id: echoKey }] }),
      }),
    }),
    (e) => e.kind === 'empty');
  // 存量毒化缓存清洗：secret 形态 id 丢弃
  const clean = sanitizeModelsCache({
    k: { models: ['sk-1234567890abcdef', 'good-model-1'], fetchedAt: Date.now(),
      providerId: 'x', base: 'https://x.example', protocol: 'openai' },
  });
  assert.deepEqual(clean.k.models, ['good-model-1']);
});

test('R4 P1 缓存绑 key 指纹+fetchedAt 未来毒化；本地免 key 发现', async () => {
  await llm.clear();
  const { calls, fetchImpl } = captureFetch(['local-flash-1']);
  const base = 'http://127.0.0.1:9/v1';
  const r1 = await llm.discoverModels({
    providerId: 'custom-openai', base, protocol: 'openai',
    key: 'local-key-aaaa1', fetchImpl,
  });
  assert.equal(r1.fromCache, false);
  const r2 = await llm.discoverModels({
    providerId: 'custom-openai', base, protocol: 'openai',
    key: 'local-key-aaaa1', fetchImpl,
  });
  assert.equal(r2.fromCache, true, '同 key 新鲜缓存免请求');
  assert.equal(calls.length, 1);
  const r3 = await llm.discoverModels({
    providerId: 'custom-openai', base, protocol: 'openai',
    key: 'local-key-bbbb2', fetchImpl,
  });
  assert.equal(r3.fromCache, false, '换 key 不吃新鲜缓存掩盖鉴权');
  assert.equal(calls.length, 2);
  assert.ok(!JSON.stringify(llm.cfg.modelsCache).includes('local-key'),
    '缓存只记指纹不记 key');
  assert.ok(JSON.stringify(llm.cfg.modelsCache).includes(keyFingerprint('local-key-bbbb2')));
  // fetchedAt 未来毒化：不新鲜 + sanitize 丢弃
  assert.equal(isCacheFresh(
    { models: ['a'], fetchedAt: Date.now() + 10 * 365 * 86400e3 }), false);
  assert.deepEqual(sanitizeModelsCache({
    k: { models: ['a'], fetchedAt: Date.now() + 10 * 365 * 86400e3 },
  }), {});
  // 非私密本地端点免 key 发现（与 configured 口径一致），不带鉴权头
  await llm.clear();
  const r4 = await llm.discoverModels({
    providerId: 'custom-openai', base: 'http://127.0.0.1:9/v1',
    protocol: 'openai', fetchImpl, force: true,
  });
  assert.deepEqual(r4.models, ['local-flash-1']);
  assert.equal(calls.at(-1).init.headers.Authorization, undefined);
});

test('R4 P1 discovery 可取消：AbortSignal 中止 kind=aborted', async () => {
  const ctrl = new AbortController();
  const pending = discoverModels({
    base: 'https://api.example.com/v1', protocol: 'openai', key: 'cancel-key-11111',
    signal: ctrl.signal,
    fetchImpl: (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      });
    }),
  });
  const assertAborted = assert.rejects(pending, (e) => e.kind === 'aborted');
  ctrl.abort();
  await assertAborted;
});

// ---------- R5 线 S 对抗：落盘窗口 / body 阶段 / key 变体 / 编码回显 ----------

const tick = () => new Promise((r) => setTimeout(r, 10));

// 挂起 secureStore.set 模拟原生 IPC 窗口：armed 后第一次 set 等
// release 才真写，后续 set 直通。restore 必须调用。
function hangNextSecureSet() {
  const orig = secureStore.set;
  let release;
  let armed = true;
  const gate = new Promise((r) => { release = r; });
  secureStore.set = async (k, v) => {
    if (armed) { armed = false; await gate; }
    return orig.call(secureStore, k, v);
  };
  return { release: () => release(), restore: () => { secureStore.set = orig; } };
}

test('R5 P0 落盘窗口开私密：远程列表不继承落盘，「没有保存」是真话', async () => {
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  const { fetchImpl } = captureFetch(['remote-model-r5']);
  const hang = hangNextSecureSet();
  try {
    const pending = llm.discoverModels({ fetchImpl, force: true });
    const privAssert = assert.rejects(pending, (e) => e.kind === 'private'
      && /没有保存/.test(e.message));
    await tick(); await tick(); // discover 完成、落盘 set 挂起中
    const privSave = llm.setPrivateMode(true); // 窗口内开私密
    hang.release();
    await privAssert;
    await privSave;
    assert.equal(llm.privateMode, true);
    assert.ok(!JSON.stringify(llm.cfg.modelsCache || {}).includes('remote-model-r5'),
      '内存 cache 不继承远程列表');
    const raw = await secureStore.getAsync('llm_cfg');
    assert.ok(raw && !raw.includes('remote-model-r5'),
      '落盘 llm_cfg 不含远程列表（私密 snapshot 未继承污染）');
    assert.equal(JSON.parse(raw).privateMode, true);
  } finally {
    hang.restore();
    await llm.setPrivateMode(false);
  }
});

test('R5 P0 落盘窗口 clear/_invalidateAfterClear：最终为空不复活', async () => {
  for (const mode of ['clear', 'invalidate']) {
    await llm.clear();
    await llm.save({
      base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
      model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
    });
    const { fetchImpl } = captureFetch(['remote-model-r5']);
    const hang = hangNextSecureSet();
    try {
      const pending = llm.discoverModels({ fetchImpl, force: true });
      const abortAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
      await tick(); await tick();
      const clearing = mode === 'clear' ? llm.clear() : llm._invalidateAfterClear();
      hang.release();
      await abortAssert;
      await clearing;
      assert.deepEqual(llm.cfg, {}, `${mode} 后配置为空`);
      const raw = await secureStore.getAsync('llm_cfg');
      assert.ok(raw == null || !raw.includes('remote-model-r5'),
        `${mode} 后安全区无远程列表残留`);
    } finally { hang.restore(); }
  }
});

test('R5 P0 落盘排队窗口开私密：落盘前复检真丢弃不 set', async () => {
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  const { fetchImpl } = captureFetch(['remote-model-r5']);
  const hang = hangNextSecureSet();
  try {
    // 先占住落盘队列（save 的 set 挂起），discover 落盘排队在后
    const savePending = llm.save({ model: 'MiniMax-M4' });
    const pending = llm.discoverModels({ fetchImpl, force: true });
    const privAssert = assert.rejects(pending, (e) => e.kind === 'private');
    await tick(); await tick();
    const privSave = llm.setPrivateMode(true);
    hang.release();
    await privAssert;
    await savePending;
    await privSave;
    const raw = await secureStore.getAsync('llm_cfg');
    assert.ok(raw && !raw.includes('remote-model-r5'), '排队落盘被复检丢弃');
    assert.equal(JSON.parse(raw).privateMode, true);
  } finally {
    hang.restore();
    await llm.setPrivateMode(false);
  }
});

test('R5 P1 discover body 阶段：挂死超时/取消/超限都 settle 明说', async () => {
  const hangBody = (status = 200) => async () => ({
    ok: status < 400, status,
    json: () => new Promise(() => {}), // body 永挂
    text: () => new Promise(() => {}),
  });
  // 成功体挂死 + 超时
  await assert.rejects(
    discoverModels({ base: 'https://x.example/v1', key: KEY,
      fetchImpl: hangBody(200), timeoutMs: 40 }),
    (e) => e.kind === 'timeout');
  // 错误体挂死 + 超时（不被状态分类掩盖成永挂）
  await assert.rejects(
    discoverModels({ base: 'https://x.example/v1', key: KEY,
      fetchImpl: hangBody(401), timeoutMs: 40 }),
    (e) => e.kind === 'timeout');
  // body 阶段外部取消
  const ctrl = new AbortController();
  const pending = discoverModels({ base: 'https://x.example/v1', key: KEY,
    fetchImpl: hangBody(200), signal: ctrl.signal, timeoutMs: 5000 });
  const abortAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
  await tick();
  ctrl.abort();
  await abortAssert;
  // reader 分片慢滴 + 超限截断
  const bigReader = async () => ({
    ok: true, status: 200,
    body: { getReader: () => {
      let n = 0;
      return { read: async () => (n++ < 10
        ? { done: false, value: new TextEncoder().encode('x'.repeat(64)) }
        : { done: true }), cancel: async () => {} };
    } },
  });
  await assert.rejects(
    discoverModels({ base: 'https://x.example/v1', key: KEY,
      fetchImpl: bigReader, maxBodyBytes: 128 }),
    (e) => e.kind === 'too-large');
  // content-length 预检超限
  await assert.rejects(
    discoverModels({ base: 'https://x.example/v1', key: KEY,
      maxBodyBytes: 128,
      fetchImpl: async () => ({ ok: true, status: 200,
        headers: { get: (h) => (h === 'content-length' ? '99999' : null) },
        json: async () => ({ data: [{ id: 'm' }] }) }) }),
    (e) => e.kind === 'too-large');
  // reader 正常分片拼 JSON
  const payload = JSON.stringify({ data: [{ id: 'chunked-model' }] });
  const chunked = async () => ({
    ok: true, status: 200,
    body: { getReader: () => {
      const parts = [payload.slice(0, 10), payload.slice(10)];
      let i = 0;
      return { read: async () => (i < parts.length
        ? { done: false, value: new TextEncoder().encode(parts[i++]) }
        : { done: true }), cancel: async () => {} };
    } },
  });
  const r = await discoverModels({ base: 'https://x.example/v1', key: KEY,
    fetchImpl: chunked });
  assert.deepEqual(r.models, ['chunked-model']);
});

test('R5 P2 key 变体：boundOrigin 防抖改址不外发/cancelDiscovery/孤儿 key', async () => {
  await llm.clear();
  const { calls, fetchImpl } = captureFetch(['m-flash-1']);
  // typed key 为 MiniMax 填的，防抖内 base 改 evil：自动发现零出站
  await assert.rejects(
    llm.discoverModels({
      providerId: 'minimax-cn', base: 'https://evil.example/v1',
      protocol: 'openai', key: 'typed-key-77777', fetchImpl, force: true,
      boundOrigin: 'https://api.minimax.cn/anthropic',
    }),
    (e) => e.kind === 'key-mismatch');
  assert.equal(calls.length, 0, 'boundOrigin 不一致零出站');
  // boundOrigin 一致正常拉；纯函数同口径
  const ok = await llm.discoverModels({
    providerId: 'minimax-cn', base: 'https://api.minimax.cn/anthropic',
    protocol: 'anthropic', key: 'typed-key-77777', fetchImpl, force: true,
    boundOrigin: 'https://api.minimax.cn/anthropic',
  });
  assert.deepEqual(ok.models, ['m-flash-1']);
  await assert.rejects(
    discoverModels({ base: 'https://evil.example/v1', key: 'typed-key-77777',
      fetchImpl, boundOrigin: 'https://api.minimax.cn' }),
    (e) => e.kind === 'key-mismatch');
  assert.equal(calls.length, 1);

  // 在途取消：cancelDiscovery 真 abort，旧结果不落缓存
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  const hangingFetch = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    });
  });
  const pending = llm.discoverModels({ fetchImpl: hangingFetch, force: true });
  const abortAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
  await tick();
  assert.equal(llm.cancelDiscovery(), 1, '取消一个在途发现');
  await abortAssert;
  assert.ok(!JSON.stringify(llm.cfg.modelsCache || {}).includes('m-flash-1')
    || llm.cachedModels() === null, '取消后旧结果不落缓存');

  // 孤儿 key（有 key 无 base）留空/透传保存不换绑新 origin
  await llm.clear();
  await llm.save({ key: 'orphan-key-55555', model: 'x' });
  assert.equal(llm.cfg.base, '');
  await assert.rejects(
    llm.save({ base: 'https://api.deepseek.com/anthropic', model: 'deepseek-flash' }),
    (e) => e.code === 'gov/rejected');
  await assert.rejects(
    llm.save({ base: 'https://api.deepseek.com/anthropic',
      key: 'orphan-key-55555', model: 'deepseek-flash' }),
    (e) => e.code === 'gov/rejected', '透传已存同值 key 同样拒绝');
  assert.equal(llm.cfg.base, '', '拒绝后孤儿状态不变');
  // 填异值新 key 正常配对
  await llm.save({ base: 'https://api.deepseek.com/anthropic',
    key: DS_KEY, model: 'deepseek-flash' });
  assert.equal(llm.cfg.key, DS_KEY);
});

test('R5 P2 缓存展示验 keyFp + sanitize 编码/嵌入回显过滤', async () => {
  await llm.clear();
  const { fetchImpl } = captureFetch(['acct-a-model']);
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  await llm.discoverModels({ fetchImpl, force: true });
  assert.deepEqual(llm.cachedModels().models, ['acct-a-model'], '同 key 展示');
  assert.equal(llm.cachedModels().keyFpVerified, true);
  // 换账号 key（同 origin 异 key 保存）：旧列表不展示
  await llm.save({ key: 'minimax-other-acct-99999' });
  assert.equal(llm.cachedModels(), null, '换 key 后旧账号列表不展示');
  // 显式传旧 key 才验得过（指纹对得上）
  assert.deepEqual(
    llm.cachedModels({ key: MM_KEY }).models, ['acct-a-model']);

  // 编码回显：base64/倒序/嵌入 id 全过滤，只剩正常 id
  const echoKey = 'echo-secret-key-99999';
  const b64 = Buffer.from(echoKey).toString('base64');
  const reversed = [...echoKey].reverse().join('');
  const r = await discoverModels({
    base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({ data: [
        { id: b64 }, { id: `x${b64}` }, { id: reversed },
        { id: `x${echoKey}` }, { id: 'good-model-1' },
      ] }),
    }),
  });
  assert.deepEqual(r.models, ['good-model-1']);
  // sanitize 带 key 过滤存量嵌入/编码回显
  const clean = sanitizeModelsCache({
    k: { models: [`x${echoKey}`, b64, reversed, 'good-model-1'],
      fetchedAt: Date.now(), providerId: 'x',
      base: 'https://x.example', protocol: 'openai' },
  }, Date.now(), [echoKey]);
  assert.deepEqual(clean.k.models, ['good-model-1']);
});

// ---------- R6 线 A 对抗：落盘后校验失败回滚写（E1 变体） ----------

test('R6 E1 落盘窗口取消（cancelDiscovery/外部 signal）：回滚写后磁盘无远程列表', async () => {
  for (const mode of ['cancelDiscovery', 'signal']) {
    await llm.clear();
    await llm.save({
      base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
      model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
    });
    const { fetchImpl } = captureFetch(['remote-model-r6']);
    const hang = hangNextSecureSet();
    try {
      const ctrl = new AbortController();
      const pending = llm.discoverModels({
        fetchImpl, force: true,
        ...(mode === 'signal' ? { signal: ctrl.signal } : {}),
      });
      const abortAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
      await tick(); await tick(); // discover 完成、落盘 set 挂起中（已在途）
      if (mode === 'cancelDiscovery') {
        assert.equal(llm.cancelDiscovery(), 1, '取消一个在途发现');
      } else ctrl.abort();
      hang.release(); // 在途 set 真落盘，落盘后校验才发现已取消
      await abortAssert;
      assert.ok(!JSON.stringify(llm.cfg.modelsCache || {}).includes('remote-model-r6'),
        `${mode} 后内存 cache 无远程列表`);
      const raw = await secureStore.getAsync('llm_cfg');
      assert.ok(raw && !raw.includes('remote-model-r6'),
        `${mode} 后磁盘 llm_cfg 无远程列表（重启不复活）`);
      const disk = JSON.parse(raw);
      assert.equal(disk.privateMode, false, `${mode} 后磁盘私密态与内存一致`);
      assert.equal(disk.model, 'MiniMax-M3.1-Flash', `${mode} 回滚写保留原配置`);
      assert.equal(disk.key, MM_KEY, `${mode} 回滚写保留已存 key`);
    } finally { hang.restore(); }
  }
});

test('R6 E1 复合变体：落盘窗口开私密且私密 save 落盘失败，磁盘最终私密开且无远程列表', async () => {
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  const { fetchImpl } = captureFetch(['remote-model-r6']);
  const hang = hangNextSecureSet();
  // 第二次 set（私密 save）失败，之后直通（回滚写应成功）
  const hangSet = secureStore.set;
  let setCalls = 0;
  secureStore.set = async (k, v) => {
    setCalls += 1;
    if (setCalls === 2) throw new Error('mock secure set failure');
    return hangSet.call(secureStore, k, v);
  };
  try {
    const pending = llm.discoverModels({ fetchImpl, force: true });
    const privAssert = assert.rejects(pending, (e) => e.kind === 'private'
      && /没有保存/.test(e.message));
    await tick(); await tick(); // discover 落盘 set 挂起中
    const privSave = llm.setPrivateMode(true); // 窗口内开私密，其 save 排队且将失败
    const privSaveAssert = assert.rejects(privSave, /未能落盘/);
    hang.release();
    await privAssert;
    await privSaveAssert; // 私密保存失败本身显式报错，不假装已保存
    assert.equal(llm.privateMode, true, '内存私密态为开');
    assert.ok(!JSON.stringify(llm.cfg.modelsCache || {}).includes('remote-model-r6'),
      '内存 cache 无远程列表');
    const raw = await secureStore.getAsync('llm_cfg');
    assert.ok(raw && !raw.includes('remote-model-r6'),
      '磁盘 llm_cfg 无远程列表（回滚写覆盖，重启不复活）');
    assert.equal(JSON.parse(raw).privateMode, true,
      '磁盘私密态与内存一致（回滚写当前 cache）');
  } finally {
    secureStore.set = hangSet;
    hang.restore();
    await llm.setPrivateMode(false);
  }
});

test('R6 E1 落盘窗口取消后紧跟合法 save：最终以新 save 为准且无远程列表', async () => {
  await llm.clear();
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: MM_KEY,
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  const { fetchImpl } = captureFetch(['remote-model-r6']);
  const hang = hangNextSecureSet();
  try {
    const pending = llm.discoverModels({ fetchImpl, force: true });
    const abortAssert = assert.rejects(pending, (e) => e.kind === 'aborted');
    await tick(); await tick();
    assert.equal(llm.cancelDiscovery(), 1);
    const savePending = llm.save({ model: 'MiniMax-M4' }); // 窗口内合法新配置
    hang.release();
    await abortAssert;
    await savePending;
    const raw = await secureStore.getAsync('llm_cfg');
    assert.ok(raw && !raw.includes('remote-model-r6'), '磁盘无远程列表');
    assert.equal(JSON.parse(raw).model, 'MiniMax-M4',
      '回滚写不覆盖更新的合法 save');
    assert.equal(llm.cfg.model, 'MiniMax-M4');
  } finally { hang.restore(); }
});

// ---------- R8 线 5 对抗：E5 回显大小写/去分隔符变体 ----------

test('R8 E5 回显变体不进列表不落缓存：大写/去横线/换分隔符/编码变体', async () => {
  const echoKey = 'echo-secret-key-99999';
  const b64 = Buffer.from(echoKey).toString('base64');
  const b64url = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hex = Buffer.from(echoKey).toString('hex');
  const reversed = [...echoKey].reverse().join('');
  const variants = [
    echoKey.toUpperCase(), // 全大写
    'Echo-Secret-Key-99999', // 大小写混合
    echoKey.replace(/-/g, ''), // 去横线
    echoKey.replace(/-/g, '').toUpperCase(), // 去横线+大写
    'echo_secret_key_99999', // 分隔符换下划线
    'echo.secret.key.99999', // 分隔符换点
    'echo/secret/key/99999', // 分隔符换斜杠
    `x-${echoKey.toUpperCase()}-pro`, // 变体嵌入正常前后缀
    b64.toUpperCase(), // base64 大写
    b64url.toUpperCase(), // base64url 大写
    b64.replace(/(.{4})/g, '$1-'), // base64 插横线分段
    hex.toUpperCase(), // hex 大写
    hex.replace(/(.{8})/g, '$1-'), // hex 插横线分段
    reversed.toUpperCase(), // 倒序大写
    reversed.replace(/-/g, '_'), // 倒序换分隔符
  ];
  for (const v of variants) {
    assert.equal(isUsableModelId(v, echoKey), false, `变体应过滤: ${v}`);
  }
  // 发现列表：变体全过滤，只剩正常 id
  const r = await discoverModels({
    base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({
        data: [...variants.map((id) => ({ id })), { id: 'good-model-1' }],
      }),
    }),
  });
  assert.deepEqual(r.models, ['good-model-1']);
  // 存量缓存清洗同口径（多 key 数组路径）
  const clean = sanitizeModelsCache({
    k: { models: [...variants, 'good-model-1'], fetchedAt: Date.now(),
      providerId: 'x', base: 'https://x.example', protocol: 'openai' },
  }, Date.now(), [echoKey]);
  assert.deepEqual(clean.k.models, ['good-model-1']);
});

test('R8 E5 回显变体不进错误 detail：401 原文与网络错误同口径抹除', async () => {
  const echoKey = 'echo-secret-key-99999';
  const b64 = Buffer.from(echoKey).toString('base64');
  const hex = Buffer.from(echoKey).toString('hex');
  const leaked = [
    echoKey.toUpperCase(),
    echoKey.replace(/-/g, ''),
    'echo_secret_key_99999',
    b64.toUpperCase(),
    hex.toUpperCase(),
  ];
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  // 401 错误体原文带变体回显：detail 抹除、message 本就不拼原文
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({
          error: { message: `bad key ${leaked.join(' ')}` },
        }),
      }),
    }),
    (e) => {
      assert.equal(e.kind, 'auth');
      for (const v of leaked) {
        assert.ok(!e.detail.includes(v), `detail 不许含变体: ${v}`);
        assert.ok(!norm(e.detail).includes(norm(v)),
          `detail 归一化后不许含变体: ${v}`);
        assert.ok(!e.message.includes(v), `message 不许含变体: ${v}`);
      }
      return true;
    });
  // 网络错误 message 带变体回显：同样抹除
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
      fetchImpl: async () => {
        throw new Error(`connect failed for ${echoKey.toUpperCase()}`);
      },
    }),
    (e) => e.kind === 'network'
      && !norm(e.detail || '').includes(norm(echoKey)));
});

test('R8 E5 正常模型名不误伤：与 key 共享词元/短 key 阈值反例', async () => {
  // key 与正常模型名共享词元（minimax/flash/secret/99999），
  // 归一化子串不成立的正常名一律放行
  const echoKey = 'echo-secret-key-99999';
  const normals = [
    'MiniMax-M3.1-Flash', 'MiniMax-M4', 'deepseek-flash', 'glm-5.2',
    'claude-sonnet-4-5', 'gpt-5-mini', 'echo-model-1',
    'secret-model-99999', 'key-model-99999',
  ];
  for (const id of normals) {
    assert.equal(isUsableModelId(id, echoKey), true, `正常名应放行: ${id}`);
  }
  const r = await discoverModels({
    base: 'https://api.example.com/v1', protocol: 'openai', key: echoKey,
    fetchImpl: async () => ({
      ok: true, status: 200,
      json: async () => ({ data: normals.map((id) => ({ id })) }),
    }),
  });
  assert.deepEqual(r.models, normals);
  // 短 key（归一化 <8）只做大小写不敏感精确匹配：大写回显照拦，
  // 但去分隔符后与正常名撞串不误伤（明说取舍，真实 key 远长于此）
  assert.equal(isUsableModelId('CLAUDE-3', 'claude-3'), false);
  assert.equal(isUsableModelId('claude3-sonnet', 'claude-3'), true);
  assert.equal(isUsableModelId('abcd12-pro', 'ab-cd-12'), true);
  assert.equal(isUsableModelId('AB-CD-12', 'ab-cd-12'), false);
});

test('R9-1 readBodyCapped 逐块帽：20MiB 灌入保留有界且 cancel 发生', async () => {
  // reader 按 64KiB/块供数至 20MiB（settings 测试连接/llm 共用此帽）
  const stats = { pulled: 0, cancels: 0 };
  const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
  const flood = { body: { getReader: () => ({
    read: async () => {
      if (stats.pulled >= 20 * 1024 * 1024) return { done: true };
      stats.pulled += chunk.byteLength;
      return { done: false, value: chunk };
    },
    cancel: async () => { stats.cancels += 1; },
    releaseLock: () => {},
  }) } };
  const r = await readBodyCapped(flood, 1024 * 1024);
  assert.equal(r.truncated, true);
  assert.equal(r.source, 'reader');
  assert.equal(r.bytes, 1024 * 1024, '入账字节恰帽');
  assert.ok(r.text.length <= 1024 * 1024, '保留文本不超帽');
  assert.equal(stats.cancels, 1, '超帽必须 cancel 断流');
  assert.ok(stats.pulled <= 1024 * 1024 + 64 * 1024,
    `只许拉帽+单块，实际拉取 ${stats.pulled} 字节`);
  // 单块即 20MiB：只切帽内前缀入账，不整块拼接
  let singleCancels = 0;
  const single = { body: { getReader: () => ({
    read: async () => ({ done: false, value: new Uint8Array(20 * 1024 * 1024).fill(120) }),
    cancel: async () => { singleCancels += 1; },
    releaseLock: () => {},
  }) } };
  const s = await readBodyCapped(single, 8192);
  assert.equal(s.truncated, true);
  assert.equal(s.text.length, 8192);
  assert.equal(singleCancels, 1);
  // 字符串块按 UTF-8 字节计数：恰帽通过、帽外一字节截断
  const strBody = () => {
    const parts = ['你好', '世界'];
    let i = 0;
    return { body: { getReader: () => ({
      read: async () => (i < parts.length
        ? { done: false, value: parts[i++] } : { done: true }),
      cancel: async () => {},
      releaseLock: () => {},
    }) } };
  };
  const exact = await readBodyCapped(strBody(), 12);
  assert.deepEqual([exact.text, exact.bytes, exact.truncated], ['你好世界', 12, false]);
  const over = await readBodyCapped(strBody(), 11);
  assert.equal(over.truncated, true);
  assert.equal(over.bytes, 11);
  // asyncIterator body：超帽触发 return() 断流
  let returned = false;
  const iterBody = { body: {
    [Symbol.asyncIterator]: () => {
      let n = 0;
      return {
        next: async () => (n++ < 100
          ? { done: false, value: new TextEncoder().encode('y'.repeat(1024)) }
          : { done: true }),
        return: async () => { returned = true; return { done: true }; },
      };
    },
  } };
  const it = await readBodyCapped(iterBody, 4096);
  assert.equal(it.truncated, true);
  assert.equal(it.source, 'iterator');
  assert.equal(returned, true, 'iterator 超帽必须 return 断流');
  // text() 兜底（无流式 body）：保留量裁帽明说 truncated
  const fb = await readBodyCapped({ text: async () => 'x'.repeat(100000) }, 1000);
  assert.deepEqual([fb.text.length, fb.truncated, fb.source], [1000, true, 'text']);
  const none = await readBodyCapped({}, 1000);
  assert.deepEqual([none.text, none.truncated, none.source], ['', false, 'none']);
});

test('R9-2 scrub 超长 key：norm>512 变体与截断碎片全抹，正常文案不误伤', async () => {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const raw = Array.from({ length: 600 }, (_, i) => alphabet[(i * 7 + 3) % 36]).join('');
  const longKey = raw.replace(/(.{8})/g, '$1-').replace(/-$/, '');
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  assert.ok(norm(longKey).length > 512, '构造 norm>512 的 JWT 形长 key');
  const variants = [
    raw, // 去横线
    raw.toUpperCase(), // 大写去横线
    raw.replace(/(.{8})/g, '$1_'), // 换分隔符
    raw.slice(0, 200), // 截断前段（detail 160 截断后旧口径泄前段）
    raw.slice(100, 320), // 中段碎片（任意偏移）
    raw.slice(400).toUpperCase(), // 后段大写
  ];
  for (const v of variants) {
    await assert.rejects(
      discoverModels({
        base: 'https://api.example.com/v1', protocol: 'openai', key: longKey,
        fetchImpl: async () => ({
          ok: false, status: 401,
          text: async () => JSON.stringify({ error: { message: `bad ${v} end` } }),
        }),
      }),
      (e) => {
        assert.equal(e.kind, 'auth');
        assert.ok(!norm(e.detail || '').includes(norm(v).slice(0, 48)),
          `detail 不许含超长 key 变体前段: ${v.slice(0, 24)}…`);
        assert.ok(!norm(e.detail || '').includes(raw.slice(0, 48)),
          'detail 不许含 key 本体前段');
        return true;
      });
  }
  // 正常英文错误文案不被分段锚点误抹
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key: longKey,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({
          error: { message: 'invalid api key provided, check your credentials' },
        }),
      }),
    }),
    (e) => (e.detail || '').includes('invalid api key'));
  // 普通长度 key 的截断碎片同样抹（正则要全文命中，分段扩张兜底）
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key: 'echo-secret-key-99999',
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({ error: { message: 'bad echosecretkey9999 end' } }),
      }),
    }),
    (e) => !norm(e.detail || '').includes('echosecretkey9999'));
});

// ---------- R10-2/R10-3 对抗：碎片线对齐 / 全角 / scrub 先截 ----------
test('R10-2 模型 id 碎片与 scrub ≥31 线对齐：31–39 碎片拒绝、30 明说取舍', () => {
  const key = 'sk-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';
  const norm = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  for (const len of [31, 35, 39]) {
    assert.equal(isUsableModelId(norm.slice(2, 2 + len), key), false,
      `${len} 字符碎片作 id 应拒绝`);
    assert.equal(isUsableModelId(`x-${norm.slice(5, 5 + len)}-pro`, key), false,
      `${len} 字符碎片嵌入前后缀应拒绝`);
  }
  // 编码形态碎片同线
  const b64 = Buffer.from(key).toString('base64').replace(/[^a-z0-9]/gi, '');
  assert.equal(isUsableModelId(b64.slice(3, 34), key), false, 'base64 31 碎片拒绝');
  const hex = Buffer.from(key).toString('hex');
  assert.equal(isUsableModelId(hex.slice(4, 35), key), false, 'hex 31 碎片拒绝');
  // <31 与 scrub 同取舍（明说）：不因碎片拒绝（secret 形态另拦）
  assert.equal(isUsableModelId(norm.slice(2, 32), key), true, '30 碎片与 scrub 同线放行');
  // 正常模型名不误伤
  assert.equal(isUsableModelId('deepseek-flash', key), true);
});

test('R10-3 全角变体：模型 id 拒绝 + 错误 detail 抹除', async () => {
  const key = 'sk-abcdef1234567890XYZ';
  const full = (s) => [...s].map((c) => (/[a-zA-Z0-9]/.test(c)
    ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join('');
  assert.equal(isUsableModelId(full(key), key), false, '全角 key 作 id 应拒绝');
  assert.equal(isUsableModelId(full('skabcdef1234567890xyz'), key), false);
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({
          error: { message: `bad key ${full(key)} end` },
        }),
      }),
    }),
    (e) => {
      const folded = [...(e.detail || '')].map((c) => {
        const code = c.charCodeAt(0);
        return code >= 0xff10 && code <= 0xff5a
          ? String.fromCharCode(code - 0xfee0) : c;
      }).join('').toLowerCase().replace(/[^a-z0-9]/g, '');
      assert.ok(!folded.includes('skabcdef1234567890xyz'),
        `全角回显必须抹除，detail=${e.detail}`);
      return true;
    });
});

test('R10-3 scrub 1MiB detail 先截后抹：耗时有界、碎片不泄、detail ≤160', async () => {
  const key = 'sk-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';
  const norm = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const detail = `${norm.slice(0, 40)} ${'-'.repeat(1024 * 1024)}`;
  // 计时口径（R15 工程 P3 同面）：三跑中位数，不拿单跑墙钟
  // 在并行负载下假红；500ms 绝对线不变。
  const runs = [];
  for (let round = 0; round < 3; round++) {
  const t0 = Date.now();
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({ error: { message: detail } }),
      }),
    }),
    (e) => {
      assert.ok((e.detail || '').length <= 160);
      assert.ok(!(e.detail || '').toLowerCase().includes(norm.slice(0, 31)),
        '巨 detail 里的碎片必须抹除');
      return true;
    });
  runs.push(Date.now() - t0);
  }
  const median = [...runs].sort((a, b) => a - b)[1];
  assert.ok(median < 500,
    `1MiB detail scrub 应先截后抹，实际中位 ${median}ms（三跑 ${runs.join('/')}ms）`);
});

test('R11-3 西里尔同形字变体：31 碎片 id 拒绝 + detail 抹除、正常名不误伤', async () => {
  // key norm 富含同形字可映射字母（a/e/o/p/c/x/y/k/m/h/t/b/s/i/j）
  const key = `sk-${'aceopxykmhtbsij'.repeat(3)}0123456789`;
  const norm = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const cyr = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у',
    k: 'к', m: 'м', h: 'н', t: 'т', b: 'в', s: 'ѕ', i: 'і', j: 'ј' };
  const disguise = (s) => [...s].map((ch) => cyr[ch] || ch).join('');
  const frag31 = norm.slice(2, 33);
  assert.equal(frag31.length, 31);
  assert.equal(isUsableModelId(disguise(frag31), key), false,
    '西里尔同形字 31 碎片作 id 应拒绝');
  assert.equal(isUsableModelId(disguise(norm), key), false,
    '西里尔同形字整 key 作 id 应拒绝');
  assert.equal(isUsableModelId('модель-1', key), true,
    '正常西里尔模型名不误伤');
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({
          error: { message: `bad key ${disguise(frag31)} end` },
        }),
      }),
    }),
    (e) => {
      const folded = [...(e.detail || '')]
        .map((ch) => Object.entries(cyr).find(([, v]) => v === ch)?.[0] || ch)
        .join('').toLowerCase().replace(/[^a-z0-9]/g, '');
      assert.ok(!folded.includes(frag31),
        `西里尔同形字回显必须抹除，detail=${e.detail}`);
      return true;
    });
});

test('R12-2① 希腊/切罗基同形字变体：31 碎片 id 拒绝 + detail 抹除、正常名不误伤', async () => {
  // key norm 富含希腊同形字可映射字母（a/e/i/k/v/o/p/t/u/x/w/c）
  const key = `sk-${'aeikvoptuxwc'.repeat(3)}0123456789`;
  const norm = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const greek = { a: 'α', e: 'ε', i: 'ι', k: 'κ', v: 'ν', o: 'ο',
    p: 'ρ', t: 'τ', u: 'υ', x: 'χ', w: 'ω', c: 'ϲ' };
  const greekUpper = { a: 'Α', e: 'Ε', i: 'Ι', k: 'Κ', o: 'Ο',
    p: 'Ρ', t: 'Τ', x: 'Χ', c: 'Ϲ' };
  // 切罗基同形（Ꭺ/Ꭼ/Ꮯ/Ꮋ/Ꭹ/Ꮢ/Ꮩ/Ꮪ/Ꮤ 大写形 + 小写形）
  const cherokee = { a: '\u13aa', e: '\u13ac', c: '\u13df', h: '\u13bb',
    y: '\u13a9', r: '\u13d2', v: '\u13d9', s: '\u13da', w: '\u13d4' };
  const cherokeeSmall = { a: '\uab7a', e: '\uab7c', c: '\uabaf' };
  const disguise = (map) => (s) => [...s].map((ch) => map[ch] || ch).join('');
  const frag31 = norm.slice(2, 33);
  assert.equal(frag31.length, 31);
  assert.equal(isUsableModelId(disguise(greek)(frag31), key), false,
    '希腊同形字 31 碎片作 id 应拒绝');
  assert.equal(isUsableModelId(disguise(greek)(norm), key), false,
    '希腊同形字整 key 作 id 应拒绝');
  assert.equal(isUsableModelId(disguise(greekUpper)(frag31), key), false,
    '希腊大写同形字 31 碎片作 id 应拒绝');
  // 切罗基：碎片须含可映射字母，另造 key 查 a/c/e/h/y/r/v/s/w 段
  const key2 = `sk-${'acehyrvsw'.repeat(4)}0123456789`;
  const norm2 = key2.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const frag2 = norm2.slice(2, 33);
  assert.equal(isUsableModelId(disguise(cherokee)(frag2), key2), false,
    '切罗基同形字 31 碎片作 id 应拒绝');
  assert.equal(isUsableModelId(disguise(cherokeeSmall)(frag2), key2), false,
    '切罗基小写同形字 31 碎片作 id 应拒绝');
  assert.equal(isUsableModelId('μοντέλο-1', key), true,
    '正常希腊模型名不误伤');
  assert.equal(isUsableModelId('\u13e3\u13b3\u13a9-1', key2), true,
    '正常切罗基模型名不误伤');
  await assert.rejects(
    discoverModels({
      base: 'https://api.example.com/v1', protocol: 'openai', key,
      fetchImpl: async () => ({
        ok: false, status: 401,
        text: async () => JSON.stringify({
          error: { message: `bad key ${disguise(greek)(frag31)} end` },
        }),
      }),
    }),
    (e) => {
      const folded = [...(e.detail || '')]
        .map((ch) => Object.entries(greek).find(([, v]) => v === ch)?.[0] || ch)
        .join('').toLowerCase().replace(/[^a-z0-9]/g, '');
      assert.ok(!folded.includes(frag31),
        `希腊同形字回显必须抹除，detail=${e.detail}`);
      return true;
    });
});
