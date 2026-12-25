// 系统提示词口径钉子（v1.1）：只写人设/记忆/工具，零审查说教
// 限制；用户覆盖持久化+恢复默认；硬线仅三条只在设置页明示。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HARD_LINES, defaultSystemPrompt, effectiveSystemPrompt,
  getSystemPromptOverride, setSystemPromptOverride, resetSystemPrompt,
} from '../src/modules/system-prompt.js';
import { createAvatarStore } from '../src/modules/avatar.js';
import { PERSONAS } from '../src/modules/persona.js';
import { parseChatIntent } from '../src/modules/chat-tools.js';

function fakeStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
  };
}

const RESTRICTION_WORDS = ['露骨', '审查', '尺度', '绑架', '索要', '别离开', '不许', '禁止'];

test('默认提示词只有人设/记忆/工具，无限制腔', () => {
  const p = defaultSystemPrompt('你是小桃。');
  assert.match(p, /小桃/);
  assert.match(p, /记忆/);
  assert.match(p, /工具/);
  for (const w of RESTRICTION_WORDS) assert.ok(!p.includes(w), `含限制词 ${w}`);
});

test('各预设人设与暧昧段无限制腔（审计 persona/avatar）', () => {
  const store = createAvatarStore({ storage: fakeStorage() });
  for (const id of ['xiaotao', 'lanjie', 'tu-er', 'xiao-emo', 'qingchun', 'tangtang', 'shuangxu', 'nuanjie']) {
    store.setPreset(id);
    store.setIntimacy('companion');
    const text = store.personaPrompt();
    for (const w of RESTRICTION_WORDS) {
      assert.ok(!text.includes(w), `${id} 含限制词 ${w}: ${text}`);
    }
  }
  for (const [id, persona] of Object.entries(PERSONAS)) {
    for (const mode of ['assistant', 'companion']) {
      const text = persona.systemPrompt(mode);
      for (const w of RESTRICTION_WORDS) {
        assert.ok(!text.includes(w), `${id}/${mode} 含限制词 ${w}`);
      }
    }
  }
});

test('用户覆盖按用户的来，持久化，恢复默认回出厂', () => {
  const storage = fakeStorage();
  assert.equal(effectiveSystemPrompt('人设A', storage), defaultSystemPrompt('人设A'));
  setSystemPromptOverride('我的专属提示词', storage);
  assert.equal(getSystemPromptOverride(storage), '我的专属提示词');
  // 覆盖缺说话规则时生效文本末尾自动补尾巴（存的文本不改）
  const eff = effectiveSystemPrompt('人设B', storage);
  assert.ok(eff.startsWith('我的专属提示词'));
  assert.match(eff, /不写括号或星号里的动作/);
  resetSystemPrompt(storage);
  assert.equal(effectiveSystemPrompt('人设B', storage), defaultSystemPrompt('人设B'));
  setSystemPromptOverride('   ', storage);
  assert.equal(getSystemPromptOverride(storage), '');
  assert.throws(() => setSystemPromptOverride('x'.repeat(8001), storage), /太长/);
});

test('拟人聊天规则：八形象双档+默认+旧覆盖补尾巴（2026-12-23 格式化修复）', () => {
  for (const [id, persona] of Object.entries(PERSONAS)) {
    for (const mode of ['assistant', 'companion']) {
      const text = persona.systemPrompt(mode);
      assert.match(text, /短句连发/, `${id}/${mode} 缺短句连发`);
      assert.match(text, /禁固定句式模板腔/, `${id}/${mode} 缺禁模板腔`);
      assert.match(text, /别列点/, `${id}/${mode} 缺别列点`);
      assert.match(text, /语气词/, `${id}/${mode} 缺语气词`);
    }
  }
  assert.match(defaultSystemPrompt('你是小桃。'), /短句连发/);
  // 旧覆盖只有括号规则：生效时自动补拟人尾巴，存的文本不改
  const storage = fakeStorage();
  setSystemPromptOverride('我的提示词。不写括号旁白，不演舞台剧。', storage);
  const eff = effectiveSystemPrompt('人设B', storage);
  assert.ok(eff.startsWith('我的提示词'));
  assert.match(eff, /短句连发/);
  assert.equal(getSystemPromptOverride(storage), '我的提示词。不写括号旁白，不演舞台剧。');
});

test('硬线仅三条', () => {
  assert.equal(HARD_LINES.length, 3);
  assert.match(HARD_LINES.join(' '), /未成年/);
  assert.match(HARD_LINES.join(' '), /违法/);
  assert.match(HARD_LINES.join(' '), /肖像/);
});

test('聊天换图标意图解析（四款）', () => {
  assert.deepEqual(parseChatIntent('换图标成御姐金线').args, { icon: 'yujie' });
  assert.deepEqual(parseChatIntent('图标换成极简爱心').args, { icon: 'heart' });
  assert.deepEqual(parseChatIntent('换个低调图标').args, { icon: 'plain' });
  assert.deepEqual(parseChatIntent('换图标成小桃粉白').args, { icon: 'xiaotao' });
  assert.equal(parseChatIntent('换成御姐').tool, 'set_preset', '换形象不误判图标');
});
