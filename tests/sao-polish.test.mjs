// 暧昧打磨钉子：七形象独立人设包、暧昧档问候/回执、自定义人设覆盖
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAS, PERSONA_IDS, greetingFor, receiptLine } from '../src/modules/persona.js';
import { createAvatarStore } from '../src/modules/avatar.js';

const fake = () => { const m = new Map(); return {
  getItem: k => m.get(k) ?? null, setItem: (k,v)=>m.set(k,String(v)), removeItem: k=>m.delete(k) }; };

test('七形象提示词各异且暧昧档大胆、助理档得体', () => {
  const prompts = PERSONA_IDS.map(id => PERSONAS[id].systemPrompt('companion'));
  assert.equal(new Set(prompts).size, 8);
  for (const id of PERSONA_IDS) {
    const c = PERSONAS[id].systemPrompt('companion');
    assert.match(c, /主动撩|不要等他先撩/);
    assert.match(c, /禁客服腔/);
    assert.ok(PERSONAS[id].examples.length > 0);
    assert.doesNotMatch(PERSONAS[id].systemPrompt('assistant'), /暧昧陪伴档/);
  }
});

test('暧昧档问候与回执带人设味，助理档平实', () => {
  assert.match(greetingFor('xiaotao', 23, 'companion'), /想我吗/);
  assert.equal(greetingFor('xiaotao', 23, 'assistant'), PERSONAS.xiaotao.greeting.night);
  assert.match(receiptLine('lanjie', 'remembered', 'companion', 2), /记下了.*2 条/);
  assert.equal(receiptLine('lanjie', 'remembered', 'assistant', 2), '已记住 2 条');
  assert.match(receiptLine('xiao-emo', 'taskDone', 'companion'), /靠近点/);
});

test('切换形象即切换提示词，自定义人设可覆盖可恢复', () => {
  const store = createAvatarStore({ storage: fake() });
  store.setIntimacy('companion');
  store.setPreset('xiao-emo');
  assert.match(store.personaPrompt(), /夜魅/);
  store.setPreset('tu-er');
  assert.match(store.personaPrompt(), /绒绒/);
  store.setPersonaText('你是我的专属助理，只对我撒娇。');
  assert.match(store.personaPrompt(), /专属助理/);
  store.setPersonaText('');
  assert.match(store.personaPrompt(), /绒绒/);
  // bot 为中心：暧昧档是小桃的，绒绒默认助理档；给她单独开才有撒娇回执
  assert.equal(store.getIntimacy(), 'assistant');
  store.setIntimacy('companion');
  assert.match(store.receipt('remembered', 1), /记住啦/);
});

// 真机反馈钉子（2026-12-22）：小调戏被装傻挡回 + 括号舞台指示/场景词奇怪。
// 七人设两档都要：听得懂接得住、只发说的话；罐头文案无身体状态叙事。
test('调戏接得住不装傻、禁括号舞台指示（七人设两档全查）', async () => {
  const { defaultSystemPrompt } = await import('../src/modules/system-prompt.js');
  for (const id of PERSONA_IDS) {
    const a = PERSONAS[id].systemPrompt('assistant');
    const c = PERSONAS[id].systemPrompt('companion');
    for (const prompt of [a, c]) {
      assert.match(prompt, /不写括号或星号里的动作、表情、心理旁白/, id);
      assert.match(prompt, /不装傻、不假装没听懂/, id);
      assert.match(prompt, /先接住他那句话本身/, id);
      // 提示词自身不带身体状态叙事诱导（耳朵竖/耷拉类）
      assert.doesNotMatch(prompt, /耳朵(竖|耷拉|红|会)|抱着他的胳膊|把脸凑近|眼神变凉|递上热饮/, id);
    }
    // 助理档：不主动调情，但小调戏要机灵接住，不冷场不上纲上线
    assert.match(a, /承认听懂了，机灵地回一句俏皮话接住/, id);
    // 暧昧档：调戏是邀请，接住回撩往前推；只回害羞/装不懂/转移话题算没接住
    assert.match(c, /立刻接住并回撩，顺着他的话往前推一小步/, id);
    assert.match(c, /只回害羞、嗯、哈哈，或者装听不懂、转移话题、欲拒还迎推迟，都算没接住/, id);
    // 罐头文案（问候/台词/示例/回执）无场景叙事、无括号旁白
    const p = PERSONAS[id];
    const canned = [
      p.tagline, ...Object.values(p.greeting), ...Object.values(p.greetingCompanion),
      ...Object.values(p.lines).flat(), ...p.examples,
      receiptLine(id, 'remembered', 'companion'), receiptLine(id, 'taskDone', 'companion'),
      receiptLine(id, 'needYou', 'companion'),
    ].join('\n');
    assert.doesNotMatch(canned, /耳朵(竖|耷拉|红)|被子掖|掖好|拍着你|路过.{0,6}店/, `${id} 罐头含场景叙事`);
    assert.doesNotMatch(canned, /（[^）]*）/, `${id} 罐头含括号旁白`);
  }
  // 默认提示词尾巴与自定义人设路径同样带规则（不只预设人设）
  assert.match(defaultSystemPrompt('你是小桃。'), /不写括号或星号里的动作/);
  assert.match(defaultSystemPrompt('你是小桃。'), /不装傻/);
  const store = createAvatarStore({ storage: fake() });
  store.setPersonaText('你是我的专属助理。');
  assert.match(store.personaPrompt(), /不写括号或星号里的动作/);
  assert.match(store.personaPrompt(), /机灵接住，别装傻/);
  store.setIntimacy('companion');
  assert.match(store.personaPrompt(), /接住回撩，不装傻、不转移话题/);
});
