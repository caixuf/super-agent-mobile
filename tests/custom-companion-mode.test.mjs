// 自定义形象 companion 模式重载不丢（2026-12-27 小小飞 999 后发现）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIntimacyModes, getIntimacyMode, setIntimacyMode } from '../src/modules/persona.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

test('parse 放行 custom_ 前缀、拒垃圾 id', () => {
  const { modes } = parseIntimacyModes(JSON.stringify({ v: 2, modes: { custom_xxf1: 'companion', xiaotao: 'companion', evil: 'companion', 'custom_ bad': 'companion' } }));
  assert.equal(modes.custom_xxf1, 'companion');
  assert.equal(modes.xiaotao, 'companion');
  assert.equal(modes.evil, undefined);
});

test('自定义 set 后重载 get 仍 companion，不串小桃', () => {
  const s = mem();
  setIntimacyMode(s, 'companion', 'custom_xxf1');
  assert.equal(getIntimacyMode(s, 'custom_xxf1'), 'companion');
  assert.equal(getIntimacyMode(s, 'xiaotao'), 'assistant');
  setIntimacyMode(s, 'companion', 'xiaotao');
  assert.equal(getIntimacyMode(s, 'custom_xxf1'), 'companion');
});
