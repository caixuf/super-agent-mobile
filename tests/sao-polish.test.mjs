// 暧昧打磨钉子：七形象独立人设包、暧昧档问候/回执、自定义人设覆盖
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAS, PERSONA_IDS, greetingFor, receiptLine } from '../src/modules/persona.js';
import { createAvatarStore } from '../src/modules/avatar.js';

const fake = () => { const m = new Map(); return {
  getItem: k => m.get(k) ?? null, setItem: (k,v)=>m.set(k,String(v)), removeItem: k=>m.delete(k) }; };

test('七形象提示词各异且暧昧档大胆、助理档得体', () => {
  const prompts = PERSONA_IDS.map(id => PERSONAS[id].systemPrompt('companion'));
  assert.equal(new Set(prompts).size, 7);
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
