import test from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAS, PERSONA_IDS, PERSONA_CARDS, PERSONA_PROFILES, lifeSeedFor, lifeArcFor } from '../src/modules/persona.js';
import { stockPhraseHits } from '../src/modules/human-chat.js';

test('角色卡：八形象都有说话习惯/生活/三组示例对话', () => {
  for (const id of PERSONA_IDS) {
    const c = PERSONA_CARDS[id];
    assert.ok(c, id);
    assert.ok(c.speech.length > 10);
    assert.ok(c.contradiction.length > 15, `${id} contradiction`);
    assert.ok(c.scene.length > 15, `${id} scene`);
    assert.equal(c.life.length, 3);
    assert.equal((c.dialogue.match(/^他：/gm) || []).length, 5, id);
    // 示例本身不带模板腔库存词
    assert.equal(stockPhraseHits(c.dialogue), 0, `${id} dialogue stock`);
  }
});

test('companion 提示词：带示例对话与当日生活，不枚举库存词、不堆长段', () => {
  for (const id of PERSONA_IDS) {
    const t = PERSONAS[id].systemPrompt('companion', { date: new Date(2026, 11, 25) });
    assert.ok(t.includes('示例对话只学节奏'), id);
    assert.ok(t.includes('你心里的小矛盾'), id);
    assert.ok(t.includes('相处场景'), id);
    assert.ok(t.includes(lifeSeedFor(id, new Date(2026, 11, 25))), id);
    assert.ok(t.length < 2700, `${id} prompt ${t.length}`);
    // 禁词枚举会启动模型：提示词里不许出现库存词清单
    for (const w of ['贴着耳朵', '靠我怀里', '想我没', '你负责']) {
      assert.ok(!t.includes(w), `${id} priming ${w}`);
    }
  }
});

test('生活种子按日确定、同日稳定', () => {
  const d = new Date(2026, 11, 25);
  assert.equal(lifeSeedFor('xiaotao', d), lifeSeedFor('xiaotao', d));
  assert.ok(PERSONA_CARDS.xiaotao.life.includes(lifeSeedFor('xiaotao', d)));
});

test('assistant 档也带卡但不主动暧昧', () => {
  const t = PERSONAS.xiaotao.systemPrompt('assistant');
  assert.ok(t.includes('你说话的习惯'));
  assert.ok(t.includes('不无故主动升级暧昧'));
});

test('八形象真实档案齐全：职业城市作息朋友烦恼目标+轨迹推进', () => {
  for (const id of PERSONA_IDS) {
    const prof = PERSONA_PROFILES[id];
    for (const k of ['job', 'city', 'schedule', 'friends', 'worry', 'goal']) {
      assert.ok(prof[k]?.length >= 2, `${id}.${k}`);
    }
    assert.equal(prof.arc.length, 5, id);
    const t = PERSONAS[id].systemPrompt('companion', { date: new Date(2026, 11, 25) });
    assert.ok(t.includes(prof.city) && t.includes(prof.job), id);
    assert.ok(t.includes('不跳戏'), id);
    assert.ok(t.includes('会饿会困'), id);
  }
  // 轨迹随周推进、同周稳定
  const w1 = lifeArcFor('xiaotao', new Date(2026, 0, 5));
  const w2 = lifeArcFor('xiaotao', new Date(2026, 0, 12));
  assert.notEqual(w1, w2);
  assert.equal(w1, lifeArcFor('xiaotao', new Date(2026, 0, 6)));
});
