// 双协议/局域网本地端点回归（2026-12-22 真机缺陷）：
// 用户在 MiniMax（Anthropic）名下把地址改成家里 llama.cpp
// http://192.168.31.79:8080/v1，App 报连不上。根因三件：
// ① Android cleartext 只放 localhost 拦局域网 http（原生层，
//    security.test.mjs 钉配置）；② 协议挂 anthropic 不切
//    OpenAI 兼容；③ 本地免 key/短 key 被 UI 与绑定闸拦。
// 本文件钉 ②③ 的 llm/providers 层行为（mock 本地服务形态）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { isPrivateBase, resolveProtocolForBase, modelsUrl } =
  await import('../src/modules/providers.js');
const { llm } = await import('../src/modules/llm.js');
await llm.ready;

test('isPrivateBase：局域网/Tailscale/回环认，公网不认', () => {
  for (const b of [
    'http://192.168.31.79:8080/v1', 'http://10.0.0.5:11434/v1',
    'http://172.16.0.9:8080/v1', 'http://100.89.185.68:8080/v1',
    'http://127.0.0.1:8080/v1', 'http://localhost:11434/v1',
    'http://nas.local:8080/v1',
  ]) assert.equal(isPrivateBase(b), true, b);
  for (const b of [
    'https://api.minimax.cn/anthropic', 'https://api.openai.com/v1',
    'http://8.8.8.8:8080/v1', '', 'not-a-url',
  ]) assert.equal(isPrivateBase(b), false, b);
});

test('resolveProtocolForBase：私有地址默认 openai，custom-anthropic 尊重', () => {
  assert.equal(resolveProtocolForBase({
    base: 'http://192.168.31.79:8080/v1', protocol: 'anthropic',
    providerId: 'minimax-cn',
  }), 'openai');
  assert.equal(resolveProtocolForBase({
    base: 'http://192.168.31.79:8080/v1', protocol: 'anthropic',
    providerId: 'custom-anthropic',
  }), 'anthropic');
  assert.equal(resolveProtocolForBase({
    base: 'https://api.minimax.cn/anthropic', protocol: 'anthropic',
    providerId: 'minimax-cn',
  }), 'anthropic');
  assert.equal(modelsUrl('http://192.168.31.79:8080/v1'),
    'http://192.168.31.79:8080/v1/models');
  assert.equal(modelsUrl('http://192.168.31.79:8080'),
    'http://192.168.31.79:8080/v1/models');
});

test('保存自愈：在 MiniMax 名下改局域网地址 → openai + custom-openai + 丢远程 key', async () => {
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: 'remote-key-12345678',
    model: 'MiniMax-M4', protocol: 'anthropic', providerId: 'minimax-cn',
  });
  // 用户真机路径：只改地址、key 留空（复用已存）、协议还挂 anthropic
  await llm.save({
    base: 'http://192.168.31.79:8080/v1', model: 'glimmer-uncensored',
    protocol: 'anthropic', providerId: 'minimax-cn',
  });
  assert.equal(llm.cfg.protocol, 'openai');
  assert.equal(llm.cfg.providerId, 'custom-openai');
  assert.equal(llm.cfg.key, '', '远程 key 不带到局域网');
  assert.equal(llm.configured, true, '本地免 key 算已配置');
});

test('发现：本地服务 /v1/models 免 key 拉列表（llama.cpp 真形态）', async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization || '' });
    res.writeHead(200, { 'content-type': 'application/json' });
    // llama.cpp 真形态：data + models 双字段
    res.end(JSON.stringify({
      object: 'list',
      data: [{ id: 'glimmer-uncensored', object: 'model' }],
      models: [{ name: 'glimmer-uncensored', model: 'glimmer-uncensored' }],
    }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${srv.address().port}/v1`;
    const r = await llm.discoverModels({
      providerId: 'custom-openai', base, protocol: 'openai', force: true,
    });
    assert.deepEqual(r.models, ['glimmer-uncensored']);
    assert.equal(r.protocol, 'openai');
    assert.equal(seen[0].url, '/v1/models');
    assert.equal(seen[0].auth, '', '免 key 不发鉴权头');
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});
