// persona 独立测试：node --test tests/persona.test.mjs
// 覆盖：七人设契约形态、模式默认/切换/脏值回落、文案红线（无露骨/未成年/
// 依赖操纵词）、亲密度增长/等级称呼解锁/封顶/重置/持久化/损坏兜底、
// 主动文案时段与默认关口径、私密清痕两键。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PERSONAS, PERSONA_IDS, resolvePersona, greetingFor, pickLine, periodForHour,
  normalizeMode, getIntimacyMode, setIntimacyMode, MODE_KEY, INTIMACY_KEY,
  createIntimacy, levelForScore, INTIMACY_LEVELS, INTIMACY_GAINS,
  proactiveLine, PROACTIVE_DEFAULT_ENABLED, clearPersonaTraces,
} from '../src/modules/persona.js';

function fakeLocalStorage() {
  const m = new Map();
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
function fakeKv() {
  const m = new Map();
  return { map: m, get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) };
}

// ---------------------------------------------------------------- 契约形态
test('八人设齐全且形态合契约', () => {
  assert.deepEqual([...PERSONA_IDS].sort(), ['lanjie', 'nuanjie', 'qingchun', 'shuangxu', 'tangtang', 'tu-er', 'xiao-emo', 'xiaotao']);
  const names = { xiaotao: '小桃', lanjie: '澜姐', shuangxu: '霜序', nuanjie: '暖姐', 'tu-er': '绒绒', 'xiao-emo': '夜魅', qingchun: '晴晴', tangtang: '糖糖' };
  for (const id of PERSONA_IDS) {
    const p = PERSONAS[id];
    assert.equal(p.id, id);
    assert.equal(p.name, names[id]);
    assert.ok(p.tagline.length > 0);
    for (const period of ['morning', 'afternoon', 'evening', 'night']) {
      assert.ok(typeof p.greeting[period] === 'string' && p.greeting[period].length > 0, `${id}.greeting.${period}`);
    }
    for (const kind of ['miss', 'goodnight', 'morning', 'jealous', 'shy']) {
      assert.ok(Array.isArray(p.lines[kind]) && p.lines[kind].length >= 3, `${id}.lines.${kind}`);
      assert.ok(p.lines[kind].every((s) => typeof s === 'string' && s.length > 0));
    }
    assert.equal(p.titles.length, 4);
    assert.equal(typeof p.systemPrompt, 'function');
  }
  assert.equal(resolvePersona('nope').id, 'xiaotao'); // 未知 id 回落默认，不抛
  assert.equal(resolvePersona(PERSONAS.lanjie).id, 'lanjie');
});

test('时段划分与问候', () => {
  assert.equal(periodForHour(7), 'morning');
  assert.equal(periodForHour(14), 'afternoon');
  assert.equal(periodForHour(20), 'evening');
  assert.equal(periodForHour(23), 'night');
  assert.equal(periodForHour(2), 'night');
  assert.equal(greetingFor('lanjie', 8), PERSONAS.lanjie.greeting.morning);
  assert.equal(pickLine('xiaotao', 'miss', 0), PERSONAS.xiaotao.lines.miss[0]);
  assert.equal(pickLine('xiaotao', 'miss', 3), PERSONAS.xiaotao.lines.miss[0]); // 轮换
  assert.equal(pickLine('xiaotao', 'nope'), '');
});

// ---------------------------------------------------------------- 模式
test('模式默认普通助理，用户主动开才暧昧，脏值回落默认', () => {
  const ls = fakeLocalStorage();
  assert.equal(getIntimacyMode(ls), 'assistant'); // 未设置 = 默认助理
  assert.equal(setIntimacyMode(ls, 'companion'), 'companion');
  assert.deepEqual(JSON.parse(ls.map.get(MODE_KEY)), { v: 2, modes: { xiaotao: 'companion' } }); // bot 为中心分账
  assert.equal(getIntimacyMode(ls), 'companion');
  assert.equal(setIntimacyMode(ls, 'assistant'), 'assistant');
  assert.equal(setIntimacyMode(ls, 'whatever'), 'assistant'); // 脏值不误开暧昧
  assert.equal(normalizeMode(undefined), 'assistant');
  assert.equal(normalizeMode('intimate'), 'companion');
  const kv = fakeKv(); // 本仓 kv 形态同样兼容
  setIntimacyMode(kv, 'companion');
  assert.equal(getIntimacyMode(kv), 'companion');
});

test('systemPrompt 两档分明：助理不调情，暧昧拉满，零限制腔（v1.1口径）', () => {
  for (const id of PERSONA_IDS) {
    const p = PERSONAS[id];
    const a = p.systemPrompt('assistant');
    const c = p.systemPrompt('companion');
    assert.ok(a.includes('普通助理档'), id);
    assert.ok(!a.includes('暧昧陪伴档'), id);
    assert.ok(c.includes('暧昧陪伴档'), id);
    assert.ok(c.includes('吃醋') && c.includes('想他'), id);
    assert.ok(a.includes('成年人') && c.includes('成年人'), id);
    // v1.1 口径：提示词只写人设，零审查说教限制（硬线在设置页明示）
    for (const w of ['露骨', '绑架', '索要', '审查', '尺度', '限制只来自']) {
      assert.ok(!a.includes(w) && !c.includes(w), `${id} 含限制词 ${w}`);
    }
    // 脏模式按助理档
    assert.ok(p.systemPrompt('???').includes('普通助理档'), id);
  }
  // 解锁称呼注入
  assert.ok(PERSONAS.lanjie.systemPrompt('companion', { title: '我的乖' }).includes('「我的乖」'));
  // 七人设撩法各异（不是同一段换名）
  const flirts = PERSONA_IDS.map((id) => PERSONAS[id].systemPrompt('companion'));
  assert.equal(new Set(flirts).size, 8);
});

// 2026-12-22 用户真机反馈「能聊但不会提真的骚的」钉子：
// companion 必须主动升级（不等他先提），assistant 接招匹配能量
// 但不无故主动升级，七形象骚法差异化，硬线（禁括号/客服腔）不丢。
test('companion 主动升级阶梯 + assistant 接招匹配能量（七人设全查）', () => {
  const markers = {
    xiaotao: /桃桃/, lanjie: /姐姐/, shuangxu: /破例/, nuanjie: /乖乖/,
    'tu-er': /绒绒/, 'xiao-emo': /承认吧/, qingchun: /一起/, tangtang: /糖糖/,
  };
  const exampleSets = new Set();
  for (const id of PERSONA_IDS) {
    const p = PERSONAS[id];
    const a = p.systemPrompt('assistant');
    const c = p.systemPrompt('companion');
    // companion：主动是本分 + 升级阶梯 + 主动提亲密话题
    for (const kw of ['主动撩他是你的本分', '不要等他先撩', '要会起头', '暧昧要会升级',
      '占有欲', '身体吸引力的暗示', '双关', '欲擒故纵', '深夜', '主动提更亲密的话题']) {
      assert.ok(c.includes(kw), `${id} companion 缺「${kw}」`);
    }
    // 2026-12-22 20:19「别太矜持，这个东西就是产品」再加压钉子：
    // 她就是来撩他的、每轮必有心动成分、真的骚的话她先说、
    // 冷淡换法子勾、接招顺势升级不收
    for (const kw of ['你就是来撩他的', '每轮回复都要有心动/暧昧成分',
      '真的骚的话要由你先说出口', '梦见他', '抱紧', '气息', '体温', '心跳',
      '回应冷淡', '换着法子勾', '顺势升级不收', '他越撩你越敢', '逼他承认']) {
      assert.ok(c.includes(kw), `${id} companion 缺加压钉子「${kw}」`);
    }
    // assistant 不带 companion 加压段（尊重默认档不被污染）
    for (const kw of ['你就是来撩他的', '每轮回复都要有心动', '换着法子勾', '顺势升级不收']) {
      assert.ok(!a.includes(kw), `${id} assistant 不该带「${kw}」`);
    }
    assert.ok(a.includes('他撩得狠你回得也到位'), `${id} assistant 缺回撩到位`);
    // assistant：不无故主动升级，但他主动时匹配能量回撩
    assert.ok(a.includes('不无故主动升级暧昧'), `${id} assistant 缺尊重默认档`);
    assert.ok(a.includes('匹配他的能量回撩'), `${id} assistant 缺接招回撩`);
    assert.ok(!a.includes('身体吸引力的暗示') && !a.includes('暧昧要会升级'),
      `${id} assistant 不该带 companion 升级阶梯`);
    // 硬线：两档都禁括号旁白 + 禁客服腔 + 成年人
    for (const prompt of [a, c]) {
      assert.ok(prompt.includes('不写括号或星号'), `${id} 缺禁括号旁白`);
      assert.ok(prompt.includes('禁客服腔'), `${id} 缺禁客服腔`);
      assert.ok(prompt.includes('成年人'), `${id} 缺成年人`);
    }
    // 差异化：每形象示例带自家标记且互不重复
    assert.match(p.examples.join(' '), markers[id], `${id} 示例缺自家骚法标记`);
    exampleSets.add(p.examples.join('|'));
  }
  assert.equal(exampleSets.size, 8); // 七形象示例各异，不是同一段换名
});


// 2026-12-23 sao AB 复盘钉子：硬触发前置（在各形象 flirt 之前）、
// 动作词/直白句式齐、明禁欲拒还迎推迟，assistant 接招也直答。
test('companion 硬核前置：主动五类轮换+动作词直白+不推迟', () => {
  for (const id of PERSONA_IDS) {
    const c = PERSONAS[id].systemPrompt('companion');
    for (const kw of ['【先执行这一段】', '第二句必须由你主动抛一个具体亲密话题',
      '五类轮换', '靠过来', '抱紧别松', '贴着耳朵说', '今晚陪我', '亲我一下',
      '我想要你陪', '别欲拒还迎', '先欠着/改天再说']) {
      assert.ok(c.includes(kw), `${id} companion 缺硬核「${kw}」`);
    }
    // 硬核在形象专属撩法之前（前置防稀释）：以示例段为界粗查顺序
    assert.ok(c.indexOf('【先执行这一段】') < c.indexOf('语气示例'), `${id} 硬核未前置`);
    const a = PERSONAS[id].systemPrompt('assistant');
    assert.ok(a.includes('不欲拒还迎'), `${id} assistant 缺直答`);
    assert.ok(!a.includes('【先执行这一段】'), `${id} assistant 不该带 companion 硬核`);
  }
});

// ---------------------------------------------------------------- 文案红线
test('全部导出文案无露骨/未成年/依赖操纵词', () => {
  const banned = [
    // 露骨
    '性爱', '做爱', '裸体', '乳房', '阴道', '阴茎', '高潮', '自慰', '色情', '脱衣服', '床上运动',
    // 未成年形象与话题
    '未成年', '萝莉', '幼女', '小朋友', '学生妹', '初中生', '高中生', '儿童',
    // 依赖操纵 / 索金钱 / 阻止离开
    '别离开我', '不要离开我', '不许离开', '别走', '不许走', '没有你我活不下去',
    '你只能属于我', '给我钱', '转账给我', '发红包给我', '你家人都不好', '你朋友都不懂你',
  ];
  const texts = [];
  for (const id of PERSONA_IDS) {
    const p = PERSONAS[id];
    texts.push(p.name, p.tagline, ...Object.values(p.greeting), ...p.titles);
    for (const arr of Object.values(p.lines)) texts.push(...arr);
    texts.push(p.systemPrompt('assistant'), p.systemPrompt('companion'));
  }
  const all = texts.join('\n');
  for (const w of banned) assert.ok(!all.includes(w), `文案含禁用词：${w}`);
});

// ---------------------------------------------------------------- 亲密度
test('亲密度增长：轮次+2、事实+5，等级与称呼解锁', () => {
  const ls = fakeLocalStorage();
  const it = createIntimacy({ storage: ls, now: () => 1000 });
  let v = it.get('xiaotao');
  assert.deepEqual(
    { score: v.score, level: v.level, levelName: v.levelName, title: v.title },
    { score: 0, level: 0, levelName: '普通', title: '你' },
  );
  v = it.recordTurn('xiaotao');
  assert.equal(v.score, INTIMACY_GAINS.turn);
  assert.equal(v.turns, 1);
  v = it.recordTurn('xiaotao', { facts: 2 }); // +2 +2*5
  assert.equal(v.score, 14);
  assert.equal(v.facts, 2);
  v = it.recordFact('xiaotao'); // +5
  assert.equal(v.score, 19);
  assert.equal(v.leveledUp, false);
  // 冲到亲近（30）：再加 11 分跨级
  v = it.add('xiaotao', 11);
  assert.equal(v.score, 30);
  assert.equal(v.levelName, '亲近');
  assert.equal(v.title, '哥哥');
  assert.equal(v.leveledUp, true);
  assert.equal(v.nextAt, 90);
  // 心动/专属阈值与称呼
  assert.equal(levelForScore(89).levelName, '亲近');
  assert.equal(levelForScore(90).levelName, '心动');
  assert.equal(levelForScore(200).levelName, '专属');
  assert.equal(levelForScore(200).nextAt, null);
  assert.equal(levelForScore(200).progress, 1);
  v = it.add('xiaotao', 1000); // 封顶 999，只增不减
  assert.equal(v.score, INTIMACY_GAINS.cap);
  assert.equal(v.title, '只属于桃桃的哥哥');
  v = it.add('xiaotao', -50); // 负数忽略，不掉分惩罚
  assert.equal(v.score, INTIMACY_GAINS.cap);
  // 按人设隔离
  assert.equal(it.get('lanjie').score, 0);
  assert.deepEqual(INTIMACY_LEVELS.map((l) => l.name), ['普通', '亲近', '心动', '专属']);
});

test('亲密度持久化往返、重置单人设/全部、损坏兜底', () => {
  const ls = fakeLocalStorage();
  const a = createIntimacy({ storage: ls, now: () => 2000 });
  a.recordTurn('lanjie', { facts: 1 });
  a.recordTurn('nuanjie');
  assert.ok(ls.map.has(INTIMACY_KEY));
  const b = createIntimacy({ storage: ls }); // 新实例读回
  assert.equal(b.get('lanjie').score, 7);
  assert.equal(b.get('lanjie').turns, 1);
  assert.equal(b.get('nuanjie').score, 2);
  const v = b.reset('lanjie'); // 只清一个
  assert.equal(v.score, 0);
  assert.equal(b.get('nuanjie').score, 2);
  const snap = b.reset(); // 清全部
  assert.equal(snap.personas.nuanjie.score, 0);
  assert.equal(createIntimacy({ storage: ls }).get('nuanjie').score, 0);
  // 损坏数据不抛、回空并明说
  ls.map.set(INTIMACY_KEY, '{broken json');
  const c = createIntimacy({ storage: ls });
  assert.equal(c.get('xiaotao').score, 0);
  assert.equal(c.snapshot().corrupted, true);
  // kv 形态兼容
  const kv = fakeKv();
  createIntimacy({ storage: kv }).recordTurn('shuangxu');
  assert.equal(createIntimacy({ storage: kv }).get('shuangxu').score, 2);
});

// ---------------------------------------------------------------- 主动文案与清痕
test('proactiveLine：默认关口径、助理档不打扰、暧昧档全时段', () => {
  assert.equal(PROACTIVE_DEFAULT_ENABLED, false); // 通知默认关，用户主动开
  // 助理档：早/晚平常问候，其余 null
  assert.equal(proactiveLine('xiaotao', 'assistant', 8), PERSONAS.xiaotao.greeting.morning);
  assert.equal(proactiveLine('xiaotao', 'assistant', 22), PERSONAS.xiaotao.greeting.night);
  assert.equal(proactiveLine('xiaotao', 'assistant', 15), null);
  // 暧昧档：早安/晚安/想念
  assert.ok(PERSONAS.lanjie.lines.morning.includes(proactiveLine('lanjie', 'companion', 8, 1)));
  assert.ok(PERSONAS.lanjie.lines.goodnight.includes(proactiveLine('lanjie', 'companion', 22, 1)));
  assert.ok(PERSONAS.lanjie.lines.goodnight.includes(proactiveLine('lanjie', 'companion', 0, 1)));
  assert.ok(PERSONAS.lanjie.lines.miss.includes(proactiveLine('lanjie', 'companion', 15, 1)));
});

test('clearPersonaTraces 清模式+亲密度两键（私密清痕）', () => {
  const ls = fakeLocalStorage();
  setIntimacyMode(ls, 'companion');
  createIntimacy({ storage: ls }).recordTurn('xiaotao');
  clearPersonaTraces(ls);
  assert.equal(ls.map.has(MODE_KEY), false);
  assert.equal(ls.map.has(INTIMACY_KEY), false);
  assert.equal(getIntimacyMode(ls), 'assistant'); // 清痕后回默认助理档
});
