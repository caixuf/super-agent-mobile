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
  modelsUrl, parseModelsPayload, pickDefaultModel, discoverModels,
  DiscoveryError, MODELS_CACHE_TTL_MS,
} = await import('../src/modules/providers.js');
const { llm } = await import('../src/modules/llm.js');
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

test('目录：id 唯一、来源标注、未实测明说、无内置 key、OAuth 走 key 明说', () => {
  const ids = PROVIDERS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(DEFAULT_PROVIDER_ID, 'minimax-cn');
  const mm = providerById('minimax-cn');
  assert.equal(mm.base, 'https://api.minimax.cn/anthropic');
  assert.equal(mm.source, 'ccp');
  assert.equal(mm.verified, true);
  assert.match(mm.note, /OAuth.*走 key/);
  assert.equal(providerById('minimax-intl').base, 'https://api.minimax.io/anthropic');
  assert.equal(providerById('minimax-intl').verified, false);
  assert.equal(providerById('deepseek').source, 'ccp');
  assert.equal(providerById('kimi-cn').base, 'https://api.moonshot.cn/v1');
  assert.equal(providerById('kimi-cn').verified, false);
  assert.ok(providerById('custom-openai'));
  assert.ok(providerById('custom-anthropic'));
  // 旧预设 id 别名认供应商
  assert.equal(providerById('minimax-flash').id, 'minimax-cn');
  assert.equal(providerByBase('https://api.deepseek.com/anthropic', 'anthropic').id, 'deepseek');
  for (const p of PROVIDERS) {
    assert.equal(p.auth, 'api_key', p.id);
    assert.ok(!('key' in p) && !('apiKey' in p), `${p.id} 不许内置 key`);
    if (p.base) assert.match(p.base, /^https:\/\//, p.id);
    if (!p.verified && p.source !== 'custom') assert.match(p.note, /未.*实测|未 ping/, p.id);
  }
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
    assert.equal(seen[0].headers['x-api-key'], KEY);
    assert.equal(seen[0].headers['anthropic-version'], '2023-06-01');
    assert.equal(seen[0].headers.authorization, undefined);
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

test('默认选中：当前保留 > 便宜档(flash/mini 非 MiniMax) > fallback > 首个明说', () => {
  assert.deepEqual(
    pickDefaultModel(['MiniMax-M4', 'MiniMax-M3.1-Flash'], { current: 'MiniMax-M4' }),
    { model: 'MiniMax-M4', reason: 'current' });
  assert.deepEqual(
    pickDefaultModel(['MiniMax-M4', 'MiniMax-M3.1-Flash']),
    { model: 'MiniMax-M3.1-Flash', reason: 'cheap' });
  assert.deepEqual(
    pickDefaultModel(['gpt-6.1-sol', 'gpt-6.1-mini']),
    { model: 'gpt-6.1-mini', reason: 'cheap' });
  // 真上游形态（2026-12-21 MiniMax 实测列表）：便宜档优先目录推荐档
  assert.deepEqual(
    pickDefaultModel(
      ['DeepSeek-Flash', 'MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
      { fallbackModels: ['MiniMax-M3.1-Flash', 'MiniMax-M4'] }),
    { model: 'MiniMax-M3.1-Flash', reason: 'cheap' });
  // MiniMax 本身不许被 mini 规则误判便宜
  assert.deepEqual(
    pickDefaultModel(['MiniMax-M4', 'other-pro'], { fallbackModels: ['other-pro'] }),
    { model: 'other-pro', reason: 'fallback' });
  assert.deepEqual(
    pickDefaultModel(['only-pro', 'second-pro']),
    { model: 'only-pro', reason: 'first' });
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
    assert.equal(r1.defaultModel, 'MiniMax-M3.1-Flash');
    assert.equal(r1.defaultReason, 'cheap');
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
      providerId: 'deepseek', base, protocol: 'anthropic', key: KEY, now: () => t0,
    });
    assert.equal(r1.stale, false);
    fail = true;
    const r2 = await llm.discoverModels({
      providerId: 'deepseek', base, protocol: 'anthropic', key: KEY,
      now: () => t0 + MODELS_CACHE_TTL_MS + 1000,
    });
    assert.deepEqual(r2.models, ['deepseek-flash'], '旧列表保留不清空');
    assert.equal(r2.stale, true);
    assert.equal(r2.error.kind, 'server');
    // 无缓存的另一家失败 → 抛错明说，不假装空列表
    await assert.rejects(
      llm.discoverModels({
        providerId: 'kimi-cn', base: `${origin}/v1`, protocol: 'openai',
        key: KEY, force: true,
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

test('公网 http 拒绝带 key 发现（fail-closed）', async () => {
  await llm.setPrivateMode(false);
  await assert.rejects(
    llm.discoverModels({
      base: 'http://api.example.com/v1', protocol: 'openai', key: KEY, force: true,
    }),
    (e) => e.kind === 'insecure');
});
