import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_SKILLS, AGENT_SKILLS_PROMPT, hasAgentSkills } from '../src/modules/agent-skills.js';
import { defaultSystemPrompt, effectiveSystemPrompt, setSystemPromptOverride } from '../src/modules/system-prompt.js';

test('内置技能四件齐全且有来源标注', () => {
  assert.deepEqual(AGENT_SKILLS.map((s) => s.id),
    ['persona-craft', 'emotional-intelligence', 'intimacy-communication', 'turn-craft']);
  for (const s of AGENT_SKILLS) {
    assert.ok(s.name && s.source && s.prompt.length > 40, s.id);
  }
});

test('技能段进默认系统提示词，长度克制不稀释人设', () => {
  const p = defaultSystemPrompt('你是小桃。');
  assert.ok(hasAgentSkills(p));
  assert.ok(AGENT_SKILLS_PROMPT.length < 900, `技能段 ${AGENT_SKILLS_PROMPT.length} 字`);
});

test('旧覆盖自动补技能段，不改用户存的文本', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  setSystemPromptOverride('我的自定义人设，括号旁白不要，短句连发，她的朋友圈，没真发就明说。', storage, 'xiaotao');
  const eff = effectiveSystemPrompt('你是小桃。', storage, 'xiaotao');
  assert.ok(hasAgentSkills(eff));
  assert.ok(!store.get('sa_system_prompt_v1').includes('连接信号'));
});

test('技能段不写露骨台词、不授予工具', () => {
  assert.ok(!/(口交|乳交|鸡巴|骚逼)/.test(AGENT_SKILLS_PROMPT));
  assert.ok(AGENT_SKILLS_PROMPT.includes('说停就停'));
});
