import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERSONAS, PERSONA_IDS, PERSONA_CARDS, PERSONA_PROFILES,
  lifeSeedFor, lifeArcFor, personaTurnGuide, personaTurnKind,
} from '../src/modules/persona.js';
import { stockPhraseHits } from '../src/modules/human-chat.js';

test('P0-1 示例不教假回执：办事示例只复述确认，不宣称记好/设好', () => {
  for (const id of PERSONA_IDS) {
    const task = PERSONA_CARDS[id].examples.task;
    assert.doesNotMatch(task, /记好|记下|记了|设好|办完|提醒你备好|喊你准备/, id);
    assert.match(task, /几点|确认|对吧|核对|对一遍|对时间/, id);
  }
});

test('P0-2 sao 不自钉天花板：同档接住、示例只是下限', () => {
  for (const id of PERSONA_IDS) {
    const t = PERSONAS[id].systemPrompt('companion');
    assert.match(t, /没给你设天花板/, id);
    assert.match(t, /至少同档回应/, id);
    assert.match(t, /只是下限/, id);
    assert.doesNotMatch(t, /露骨不做|停在暧昧|隔几轮再直白|偶尔一句直球/, id);
  }
});

test('P0-3 生活种子不每轮串话：基础提示词不含种子，相关轮次才注入', () => {
  const d = new Date(2026, 11, 25);
  for (const id of PERSONA_IDS) {
    const t = PERSONAS[id].systemPrompt('companion', { date: d });
    assert.ok(!t.includes(lifeSeedFor(id, d)), `${id} seed leaked into base prompt`);
  }
  const ask = personaTurnGuide('xiaotao', '你今天忙什么', { mode: 'companion', date: d });
  assert.ok(ask.includes(lifeSeedFor('xiaotao', d)));
  for (const text of ['今晚想我怎么陪你', '刚有个女生夸我帅', '提醒我周五交材料']) {
    const guide = personaTurnGuide('xiaotao', text, { mode: 'companion', date: d, shareLife: true });
    assert.ok(!guide.includes(lifeSeedFor('xiaotao', d)), text);
  }
  const opening = personaTurnGuide('xiaotao', '下班了', { mode: 'companion', date: d, shareLife: true });
  assert.ok(opening.includes(lifeSeedFor('xiaotao', d)));
  const sticky = personaTurnGuide('xiaotao', '嗯', { mode: 'companion', date: d, shareLife: true });
  assert.ok(!sticky.includes(lifeSeedFor('xiaotao', d)), 'sticky 先接冷淡不抢戏');
});

test('P0-4 轨迹不钳死终章：开局五章后持续推进', () => {
  const dates = [
    new Date(2026, 0, 5), new Date(2026, 1, 9), new Date(2026, 5, 1),
    new Date(2026, 11, 25), new Date(2027, 5, 1), new Date(2028, 0, 3),
  ];
  for (const id of PERSONA_IDS) {
    const arcs = dates.map((d) => lifeArcFor(id, d));
    assert.equal(new Set(arcs).size, arcs.length, `${id} ${arcs.join(' | ')}`);
    assert.notEqual(lifeArcFor(id, new Date(2026, 11, 25)), PERSONA_PROFILES[id].arc.at(-1), id);
  }
  assert.equal(lifeArcFor('xiaotao', new Date(2026, 11, 25)), lifeArcFor('xiaotao', new Date(2026, 11, 26)));
});

test('P0-5 示例不照抄：八形象问法各异且每轮只注入一组', () => {
  const prompts = [];
  for (const id of PERSONA_IDS) {
    const c = PERSONA_CARDS[id];
    assert.deepEqual(Object.keys(c.examples), ['daily', 'sticky', 'task', 'jealous', 'direct']);
    assert.equal(stockPhraseHits(c.dialogue), 0, `${id} dialogue stock`);
    prompts.push(...Object.values(c.examples).map((x) => x.split('\n')[0]));
    const t = PERSONAS[id].systemPrompt('companion');
    for (const example of Object.values(c.examples)) {
      assert.ok(!t.includes(example), `${id} full example leaked into base prompt`);
    }
  }
  assert.equal(new Set(prompts).size, prompts.length, '示例用户问法不应同题复读');
  assert.equal(personaTurnKind('提醒我周五交材料'), 'task');
  assert.equal(personaTurnKind('刚有个女生夸我帅'), 'jealous');
  assert.equal(personaTurnKind('今晚想我怎么陪你'), 'direct');
  const guide = personaTurnGuide('xiaotao', '提醒我周五交材料', { mode: 'companion' });
  assert.ok(guide.includes(PERSONA_CARDS.xiaotao.examples.task));
  assert.ok(!guide.includes(PERSONA_CARDS.xiaotao.examples.direct));
  assert.match(guide, /禁止复用话题、名词、句式和收尾/);
});

test('角色卡与真实档案齐全，提示词不枚举库存词', () => {
  for (const id of PERSONA_IDS) {
    const c = PERSONA_CARDS[id];
    assert.ok(c.speech.length > 10 && c.contradiction.length > 15 && c.scene.length > 15, id);
    assert.equal(c.life.length, 5, id);
    const prof = PERSONA_PROFILES[id];
    for (const k of ['job', 'city', 'schedule', 'friends', 'worry', 'goal']) {
      assert.ok(prof[k]?.length >= 2, `${id}.${k}`);
    }
    const t = PERSONAS[id].systemPrompt('companion', { date: new Date(2026, 11, 25) });
    assert.ok(t.includes(prof.city) && t.includes(prof.job) && t.includes('不跳戏'), id);
    assert.ok(t.length < 2700, `${id} prompt ${t.length}`);
    for (const w of ['贴着耳朵', '靠我怀里', '想我没', '你负责']) {
      assert.ok(!t.includes(w), `${id} priming ${w}`);
    }
  }
  const a = PERSONAS.xiaotao.systemPrompt('assistant');
  assert.ok(a.includes('你说话的习惯') && a.includes('不无故主动升级暧昧'));
});

test('复评修复：追问闭环/换说法/假成功变体/自定义不串人设', async () => {
  const { parseChatIntent, createChatToolExecutor } = await import('../src/modules/chat-tools.js');
  const { guardFakeToolReceipt, ensureReplyText } = await import('../src/modules/chat-hygiene.js');
  const { personaTurnGuide, personaTurnKinds } = await import('../src/modules/persona.js');
  for (const t of ['设个周五的提醒交材料','到周五喊我交材料','提醒一下我周五交材料','帮我记住周五交材料','提醒我明天交材料']) {
    assert.equal(parseChatIntent(t)?.tool, 'ask_reminder_time', t);
  }
  assert.equal(parseChatIntent('定个闹钟明天7点')?.tool, 'set_reminder');
  assert.equal(parseChatIntent('20分钟后提醒我喝水')?.tool, 'set_reminder');
  assert.equal(parseChatIntent('提醒我三点开会')?.tool, 'set_reminder');
  const ex = createChatToolExecutor({ secretary: { createReminder: async (r) => ({ nextFire: r.rule.at }) } });
  await ex.execute(ex.parse('提醒我周五交材料'));
  const bare = ex.parse('周五9点');
  assert.equal(bare.tool, 'set_reminder');
  assert.equal(bare.args.title, '周五交材料');
  for (const claim of ['设好啦','记住了','闹钟定好了','放心我会提醒你的','已经帮你记上了','我记着了，不过还没收到回执']) {
    assert.match(guardFakeToolReceipt(claim, '提醒我周五交材料', []), /还没真记上/, claim);
  }
  assert.ok(ensureReplyText('', '嗯').length > 3);
  assert.ok(!personaTurnGuide('custom-xyz', '嗯', { mode: 'companion', shareLife: true }).includes('节奏示例'));
  assert.deepEqual(personaTurnKinds('被女生夸了，顺便提醒我交材料'), ['jealous', 'task']);
  assert.equal(personaTurnKinds('几点睡')[0], 'daily');
});

test('复评二轮：pending日期锚/标题清洗/假成功变体/周期明说', async () => {
  const { parseChatIntent, createChatToolExecutor } = await import('../src/modules/chat-tools.js');
  const { guardFakeToolReceipt } = await import('../src/modules/chat-hygiene.js');
  assert.equal(parseChatIntent('设个提醒明天9点开会').args.title, '开会');
  assert.equal(parseChatIntent('定个闹钟明早七点').args.title, '闹钟');
  assert.equal(parseChatIntent('明天7点叫我起床').args.title, '起床');
  assert.equal(parseChatIntent('提醒我25点开会').tool, 'ask_reminder_time');
  assert.equal(parseChatIntent('提醒我吃药，每天9点').args.rule.type, 'daily');
  assert.equal(parseChatIntent('每天7点叫我起床').args.title, '起床');
  const ex = createChatToolExecutor({ secretary: { createReminder: async (r) => ({ nextFire: r.rule.at }) } });
  await ex.execute(ex.parse('提醒我后天交材料'));
  const bare = ex.parse('9点');
  const d = new Date(); d.setDate(d.getDate() + 2); d.setHours(9, 0, 0, 0);
  assert.equal(bare.args.at, d.getTime());
  for (const claim of ['好嘞，交给我了','放心吧，到时候我喊你','已经给你安排上了','记在小本本上了','我记着呢，周五喊你','闹钟给你定上了','到点准时叫你']) {
    assert.match(guardFakeToolReceipt(claim, '提醒我周五交材料', [], 'lanjie'), /还没设上/, claim);
  }
  assert.equal(guardFakeToolReceipt('我记着这事，还没设上，几点？', '提醒我周五交材料', []), '我记着这事，还没设上，几点？');
});

test('sao冲9.5：续推进分类+招数库+糖糖拟人秘籍+动态避让', () => {
  for (const t of ['然后呢', '继续', '别停', '接下来呢']) {
    assert.equal(personaTurnKind(t), 'continue', t);
  }
  assert.equal(personaTurnKind('亲我一下'), 'direct');
  const g = personaTurnGuide('tangtang', '然后呢', { mode: 'companion', recentTexts: ['抱着我听声音'] });
  assert.match(g, /续推进轮/);
  assert.match(g, /拟人秘籍/);
  assert.match(g, /已用过这些说法：抱、声音/);
  assert.match(g, /强度不许比示例更含糊/);
  const d = personaTurnGuide('lanjie', '想你了，今晚你想我怎么陪你', { mode: 'companion' });
  assert.match(d, /三步走完/);
  assert.match(d, /命令掌控/);
});

test('冲9 r3：逼答配额+小桃身体签名+未答禁复问+气泡方差', () => {
  // direct 示例末行逼答问句 ≤2/8（只留掌控/逗人型）
  const ends = Object.values(PERSONA_CARDS).map(c => c.examples.direct.split('\n').pop());
  const interrog = ends.filter(l => /[？?]$/.test(l.trim()) || /说[，,]|是不是|想不想|归谁/.test(l));
  assert.ok(interrog.length <= 2, `逼答末行 ${interrog.length}/8`);
  // 小桃身体签名在、报数审计不在
  const xt = PERSONA_CARDS.xiaotao.examples.direct + PERSONAS.xiaotao.systemPrompt('companion');
  assert.match(xt, /勾住|踮脚|衣角|围裙系带/);
  assert.ok(!/几点睡、睡前想谁|管我一辈子/.test(xt));
  // 最近用过逼答 -> 本轮禁问句收尾
  const g = personaTurnGuide('xiaotao', '然后呢', { mode: 'companion', recentTexts: ['想我了没？', '说，是不是只想我'] });
  assert.match(g, /逼答配额已用/);
  assert.match(g, /别再问第二遍/);
  // 没用过逼答不触发配额
  const g2 = personaTurnGuide('xiaotao', '想你了，今晚怎么陪我', { mode: 'companion', recentTexts: ['嗯，陪你', '就这样靠着'] });
  assert.ok(!g2.includes('逼答配额已用'));
  // 气泡方差提示
  const g3 = personaTurnGuide('tangtang', '想你了', { mode: 'companion', recentTexts: ['一句\n两句', '一句\n两句\n三句'] });
  assert.match(g3, /气泡方差/);
});
