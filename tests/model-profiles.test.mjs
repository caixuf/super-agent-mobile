// 已保存模型一键切换（2026-12-22 用户反馈：保存后切换太麻烦）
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

test('保存过的自动入列，一键切换不用重填地址/key', async () => {
  await llm.clear();
  await llm.save({ base: 'https://api.minimax.cn/anthropic', key: 'key-minimax-1234',
    model: 'MiniMax-M4', protocol: 'anthropic', providerId: 'minimax' });
  await llm.save({ base: 'https://api.minimax.cn/anthropic', key: 'key-minimax-1234',
    model: 'deepseek-flash', protocol: 'anthropic', providerId: 'minimax' });
  await llm.save({ base: 'http://192.168.31.79:8080/v1', key: '',
    model: 'glimmer-uncensored', protocol: 'openai', providerId: 'custom-openai' });

  const list = llm.profiles;
  assert.equal(list.length, 3);
  assert.equal(list[0].model, 'glimmer-uncensored');
  assert.equal(list[0].current, true);
  // 掩码版不带 key
  assert.ok(!JSON.stringify(list).includes('key-minimax-1234'));

  const m4 = list.find((p) => p.model === 'MiniMax-M4');
  await llm.switchProfile(m4.id);
  assert.equal(llm.cfg.model, 'MiniMax-M4');
  assert.equal(llm.cfg.key, 'key-minimax-1234');
  assert.equal(llm.cfg.protocol, 'anthropic');
  assert.equal(llm.profiles[0].model, 'MiniMax-M4', '切换后置顶');

  const glimmer = llm.profiles.find((p) => p.model === 'glimmer-uncensored');
  await llm.switchProfile(glimmer.id);
  assert.equal(llm.cfg.key, '', '切本地免 key 不带远程 key');
  assert.equal(llm.configured, true);
});

test('删已保存：非当前可删，当前拒绝', async () => {
  const flash = llm.profiles.find((p) => p.model === 'deepseek-flash');
  await llm.removeProfile(flash.id);
  assert.ok(!llm.profiles.some((p) => p.model === 'deepseek-flash'));
  const cur = llm.profiles.find((p) => p.current);
  await assert.rejects(llm.removeProfile(cur.id), /正在用/);
  await assert.rejects(llm.switchProfile('nope'), /不存在/);
});

test('同身份重存更新 key 不重复入列', async () => {
  const before = llm.profiles.length;
  await llm.save({ base: 'http://192.168.31.79:8080/v1', key: 'local',
    model: 'glimmer-uncensored', protocol: 'openai', providerId: 'custom-openai' });
  assert.equal(llm.profiles.length, before);
  assert.equal(llm.cfg.key, 'local');
});
