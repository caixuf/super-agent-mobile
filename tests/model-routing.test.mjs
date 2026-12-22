// 路由原则钉子（2026-12-22 用户定死）：有 BYOK 大模型永远
// 优先大模型；本地小模型只在私密模式（离线/无 key 兜底语义）
// 才走，绝不优先、绝不静默降级。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { llm } = await import('../src/modules/llm.js');
await llm.ready;

test('BYOK 大模型优先：配了本地小模型端点也不抢路由', async () => {
  await llm.save({
    base: 'https://api.minimax.cn/anthropic', key: 'test-key',
    model: 'MiniMax-M4', protocol: 'anthropic',
    localBase: 'http://127.0.0.1:11434/v1', localModel: 'qwen-small',
    privateMode: false,
  });
  const eff = llm.effectiveCfg;
  assert.equal(eff.local, false);
  assert.equal(eff.model, 'MiniMax-M4');
  assert.equal(eff.base, 'https://api.minimax.cn/anthropic');
});

test('私密模式才切本地小模型；关私密立刻回大模型', async () => {
  await llm.setPrivateMode(true);
  assert.equal(llm.effectiveCfg.local, true);
  assert.equal(llm.effectiveCfg.model, 'qwen-small');
  await llm.setPrivateMode(false);
  assert.equal(llm.effectiveCfg.local, false);
  assert.equal(llm.effectiveCfg.model, 'MiniMax-M4');
});

test('私密无本地端点：拒绝发送，不偷偷降级远程或小模型', async () => {
  await llm.save({ localBase: '', localModel: '', privateMode: true });
  assert.equal(llm.effectiveCfg.base, '');
  assert.equal(llm.configured, false);
  await llm.setPrivateMode(false);
  assert.equal(llm.effectiveCfg.model, 'MiniMax-M4');
});
