import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_SKILLS, AGENT_SKILLS_PROMPT, hasAgentSkills, missingAgentSkillsPrompt } from '../src/modules/agent-skills.js';
import { defaultSystemPrompt, effectiveSystemPrompt, setSystemPromptOverride } from '../src/modules/system-prompt.js';

test('内置技能八件齐全且有来源标注', () => {
  assert.deepEqual(AGENT_SKILLS.map((s) => s.id),
    ['persona-craft', 'emotional-intelligence', 'intimacy-communication', 'turn-craft',
      'memory-recall', 'image-iteration', 'voice-prosody', 'phone-control']);
  for (const s of AGENT_SKILLS) {
    assert.ok(s.name && s.source && s.anchor && s.prompt.includes(s.anchor) && s.prompt.length > 40, s.id);
  }
});

test('技能段进默认系统提示词，长度克制不稀释人设', () => {
  const p = defaultSystemPrompt('你是小桃。');
  assert.ok(hasAgentSkills(p));
  assert.ok(AGENT_SKILLS_PROMPT.length < 1300, `技能段 ${AGENT_SKILLS_PROMPT.length} 字`);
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

test('旧版四件技能覆盖只补新四件，不重复堆叠', () => {
  const oldFour = AGENT_SKILLS.slice(0, 4).map((s) => s.prompt).join('');
  const missing = missingAgentSkillsPrompt(oldFour);
  assert.ok(missing.includes('记忆只认本轮附带'));
  assert.ok(missing.includes('生图三层锚'));
  assert.ok(missing.includes('语音像真人说话'));
  assert.ok(missing.includes('手机操控真调工具'));
  assert.ok(!missing.includes('人设靠具体不靠形容词'));
  assert.equal(missingAgentSkillsPrompt(oldFour + missing), '');
});

test('四件能力技能钉死真回执与硬停口径', () => {
  for (const phrase of ['不假装记得', '绝不假成功', '私密绝不上云', '验证码硬停交还', '不假派单']) {
    assert.ok(AGENT_SKILLS_PROMPT.includes(phrase), phrase);
  }
});
