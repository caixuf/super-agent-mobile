// line-gen 回归（2026-12-22 用户要求：全 App 模板干掉）：
// 台词走 BYOK 大模型按人设+情绪+场景生成，模板仅离线/失败兜底
// 且 source 明说。覆盖生成层 + 朋友圈/评论/问候/主动通知全链路。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLineGen, sanitizeLine, LINEGEN_KEY } from '../src/modules/line-gen.js';
import { createMoments } from '../src/modules/moments.js';
import { createGreeting } from '../src/modules/greeting.js';
import { createProactive } from '../src/modules/proactive.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const at = (h, min = 0) => new Date(2026, 11, 22, h, min).getTime();
const H = 3600e3;

// 假模型：记录 prompt，按场景回一句带标记的话
function fakeComplete(reply = '模型现写的一句，心跳都快了。') {
  const calls = [];
  const fn = async (messages, opts) => { calls.push({ messages, opts }); return reply; };
  fn.calls = calls;
  return fn;
}

test('generate：人设+情绪+场景进 prompt，模型句 source=model', async () => {
  const complete = fakeComplete('「想你想得心都软了，晚上陪我聊会儿嘛。」');
  const gen = createLineGen({ complete, storage: memStorage() });
  const r = await gen.generate({
    personaId: 'xiaotao', mode: 'companion', scene: 'moment-miss',
    emotion: '开心', fallback: '兜底句',
  });
  assert.equal(r.source, 'model');
  assert.equal(r.text, '想你想得心都软了，晚上陪我聊会儿嘛。');
  const sys = complete.calls[0].messages[0].content;
  assert.match(sys, /小桃/);
  assert.match(sys, /暧昧陪伴档/);
  assert.match(sys, /心情：开心/);
  assert.match(sys, /朋友圈动态/);
  assert.equal(complete.calls[0].opts.retries, 0);
});

test('generate 兜底明说：无模型/私密闸/模型抛错/空输出/事实被改', async () => {
  const noModel = createLineGen({ storage: memStorage() });
  assert.deepEqual(
    await noModel.generate({ personaId: 'xiaotao', scene: 'greeting', fallback: '兜底' }),
    { text: '兜底', source: 'fallback', reason: 'no-model' });

  const priv = createLineGen({
    complete: fakeComplete(), canGenerate: () => ({ ok: false, reason: 'private' }),
    storage: memStorage(),
  });
  const rp = await priv.generate({ personaId: 'xiaotao', scene: 'greeting', fallback: '兜底' });
  assert.equal(rp.source, 'fallback');
  assert.equal(rp.reason, 'private');

  const boom = createLineGen({
    complete: async () => { throw Object.assign(new Error('x'), { code: 'http-500' }); },
    storage: memStorage(),
  });
  const rb = await boom.generate({ personaId: 'xiaotao', scene: 'greeting', fallback: '兜底' });
  assert.deepEqual(rb, { text: '兜底', source: 'fallback', reason: 'http-500' });

  const empty = createLineGen({ complete: fakeComplete('（害羞地低头）'), storage: memStorage() });
  const re = await empty.generate({ personaId: 'xiaotao', scene: 'greeting', fallback: '兜底' });
  assert.equal(re.reason, 'invalid-output');

  const factDrop = createLineGen({ complete: fakeComplete('快到时间啦，准备一下哦。'), storage: memStorage() });
  const rf = await factDrop.generate({
    personaId: 'xiaotao', scene: 'proactive-reminder',
    facts: '提醒事项：「给妈妈打电话」', mustInclude: ['给妈妈打电话'], fallback: '兜底',
  });
  assert.deepEqual(rf, { text: '兜底', source: 'fallback', reason: 'fact-dropped' });
});

test('sanitizeLine：去舞台指示/引号/前缀，压两句内', () => {
  assert.equal(sanitizeLine('文案：（脸红）「想你了嘛」\n第二行不该留太多太多太多'), '想你了嘛第二行不该留太多太多太多');
  assert.equal(sanitizeLine('*坏笑*过来，离我近点。'), '过来，离我近点。');
});

test('微台词：批量预生成缓存，同步取句；无缓存回落模板明说', async () => {
  const storage = memStorage();
  const batch = Object.fromEntries(
    ['remembered', 'taskDone', 'needYou', 'accepted', 'done', 'failed',
      'hero-morning', 'hero-afternoon', 'hero-evening', 'hero-night',
      'flavorOpen', 'flavorClose']
      .map(k => [k, [`${k}甲`, `${k}乙`, `${k}丙`]]));
  const complete = fakeComplete(JSON.stringify(batch));
  const gen = createLineGen({ complete, storage, now: () => at(9) });
  // 缓存空 → 兜底
  assert.deepEqual(gen.microLine('xiaotao', 'companion', 'remembered', '模板句'),
    { text: '模板句', source: 'fallback', reason: 'micro-cache-empty' });
  const r = await gen.refreshMicro('xiaotao', 'companion');
  assert.equal(r.ok, true);
  assert.equal(gen.microLine('xiaotao', 'companion', 'remembered', '模板句', 1).text, 'remembered乙');
  assert.equal(gen.microLine('xiaotao', 'companion', 'remembered', '模板句', 1).source, 'model');
  // 档位隔离：assistant 档没缓存仍兜底
  assert.equal(gen.microLine('xiaotao', 'assistant', 'remembered', '模板句').source, 'fallback');
  // 新鲜期内不重复调用
  assert.equal((await gen.refreshMicro('xiaotao', 'companion')).reason, 'fresh');
  assert.equal(complete.calls.length, 1);
  // 清痕删键
  gen.clearTraces();
  assert.equal(storage.getItem(LINEGEN_KEY), null);
});

test('朋友圈：postAsync 模型文案落盘 textSource=model；失败兜底明说', async () => {
  const gen = createLineGen({ complete: fakeComplete('今天的云像棉花糖，想分你一半。'), storage: memStorage() });
  const moments = createMoments({
    storage: memStorage(), now: () => at(15),
    generateLine: (a) => gen.generate(a),
  });
  const r = await moments.postAsync({ personaId: 'xiaotao', mode: 'companion', kind: 'daily', source: 'manual' });
  assert.equal(r.ok, true);
  assert.equal(r.post.text, '今天的云像棉花糖，想分你一半。');
  assert.equal(r.post.textSource, 'model');

  const dead = createLineGen({ complete: async () => { throw new Error('offline'); }, storage: memStorage() });
  const moments2 = createMoments({
    storage: memStorage(), now: () => at(15),
    generateLine: (a) => dead.generate(a),
  });
  const r2 = await moments2.postAsync({ personaId: 'xiaotao', mode: 'companion', kind: 'daily', source: 'manual' });
  assert.equal(r2.ok, true);
  assert.equal(r2.post.textSource, 'fallback');
  assert.ok(r2.post.text.length > 2);
});

test('朋友圈评论：commentAsync 模型回复接住评论；私密不生成不回', async () => {
  const complete = fakeComplete('被你夸得心跳好快，只给你看的哦。');
  const gen = createLineGen({ complete, storage: memStorage() });
  const moments = createMoments({
    storage: memStorage(), now: () => at(15),
    generateLine: (a) => gen.generate(a),
  });
  const post = (await moments.postAsync({ personaId: 'xiaotao', mode: 'companion', source: 'manual' })).post;
  const r = await moments.commentAsync(post.id, '这张好好看', { mode: 'companion' });
  assert.equal(r.reply.text, '被你夸得心跳好快，只给你看的哦。');
  assert.equal(r.reply.source, 'model');
  // prompt 带动态原文+他的评论
  const sys = complete.calls.at(-1).messages[0].content;
  assert.match(sys, /这张好好看/);

  const callsBefore = complete.calls.length;
  const r2 = await moments.commentAsync(post.id, '在吗', { mode: 'companion', privateMode: true });
  assert.equal(r2.reply, null);
  assert.equal(complete.calls.length, callsBefore);
});

test('吃醋动态：jealous 事件走 moment-jealous 场景模型生成', async () => {
  const complete = fakeComplete('哼，刚去陪别人了？回来哄我，要双倍的。');
  const gen = createLineGen({ complete, storage: memStorage() });
  const moments = createMoments({
    storage: memStorage(), now: () => at(15),
    generateLine: (a) => gen.generate(a),
  });
  const r = await moments.maybeAutoAsync({
    personaId: 'lanjie', mode: 'companion',
    event: { type: 'jealous', personaId: 'xiaotao' },
  });
  assert.equal(r.ok, true);
  assert.equal(r.post.personaId, 'xiaotao');
  assert.equal(r.post.textSource, 'model');
  assert.match(complete.calls[0].messages[0].content, /吃醋/);
});

test('主动问候：evaluateAsync 模型句 + 情境事实句拼接；闸住不调模型', async () => {
  const complete = fakeComplete('早呀哥哥，睁眼就想你，今天也要黏着我。');
  const gen = createLineGen({ complete, storage: memStorage() });
  const g = createGreeting({ storage: memStorage(), generateLine: (a) => gen.generate(a) });
  const d = await g.evaluateAsync({
    now: at(9), persona: 'xiaotao', mode: 'companion', emotionMood: '开心',
    context: { calendar: { status: 'ok', next: { title: '晨会', minutesUntil: 40 } } },
  });
  assert.equal(d.greet, true);
  assert.equal(d.source, 'model');
  assert.match(d.body, /睁眼就想你/);
  assert.match(d.body, /「晨会」还有 40 分钟/); // 事实句不经模型改写
  assert.ok(!d.chips.includes('离线文案'));
  // 间隔内再评估被闸挡，模型不重复调用
  const d2 = await g.evaluateAsync({ now: at(9, 30), persona: 'xiaotao', mode: 'companion' });
  assert.equal(d2.greet, false);
  assert.equal(complete.calls.length, 1);
});

test('主动通知：idle 模型文案 source 入账；提醒事实必含校验', async () => {
  const storage = memStorage();
  const complete = fakeComplete('好久没理我了，想你想得走神，在忙什么呢。');
  const gen = createLineGen({ complete, storage: memStorage() });
  const sent = [];
  const pro = createProactive({
    storage, generateLine: (a) => gen.generate(a),
    deliver: async (m) => { sent.push(m); return 'native'; },
  });
  pro.updateSettings({ enabled: true });
  pro.noteChat(at(9), 'xiaotao');
  const d = await pro.evaluate({ now: at(18), persona: 'xiaotao', mode: 'companion' });
  assert.equal(d.send, true);
  assert.equal(d.signal, 'idle');
  assert.equal(d.source, 'model');
  assert.match(d.body, /想你想得走神/);
  assert.equal(pro.state('xiaotao').log.at(-1).source, 'model');

  // 提醒：模型丢标题 → 回落模板（含标题）
  const storage2 = memStorage();
  const gen2 = createLineGen({ complete: fakeComplete('快到啦，准备一下哦。'), storage: memStorage() });
  const pro2 = createProactive({
    storage: storage2, generateLine: (a) => gen2.generate(a),
    deliver: async () => 'native',
  });
  pro2.updateSettings({ enabled: true });
  const d2 = await pro2.evaluate({
    now: at(14), persona: 'xiaotao', mode: 'companion',
    reminders: [{ id: 'r1', title: '给妈妈打电话', at: at(14, 20), status: 'pending' }],
  });
  assert.equal(d2.send, true);
  assert.equal(d2.source, 'fallback');
  assert.match(d2.body, /给妈妈打电话/);
});

test('预约文案：nextWakeAsync 模型生成，失败回落模板明说', async () => {
  const storage = memStorage();
  const gen = createLineGen({ complete: fakeComplete('想你了，忙完记得回来陪我。'), storage: memStorage() });
  const pro = createProactive({ storage, generateLine: (a) => gen.generate(a) });
  pro.updateSettings({ enabled: true });
  pro.noteChat(at(9), 'xiaotao');
  const wake = await pro.nextWakeAsync({ now: at(10), persona: 'xiaotao', mode: 'companion' });
  assert.equal(wake.signal, 'idle');
  assert.equal(wake.source, 'model');
  assert.match(wake.body, /想你了/);

  const pro2 = createProactive({ storage: memStorage() });
  pro2.updateSettings({ enabled: true });
  pro2.noteChat(at(9), 'xiaotao');
  const wake2 = await pro2.nextWakeAsync({ now: at(10), persona: 'xiaotao', mode: 'companion' });
  assert.equal(wake2.source, 'fallback');
  assert.ok(wake2.body.length > 2);
});

test('touch-react 招数轮换+近句去重+索夸连发硬拦', async () => {
  const replies = ['夸我一句嘛。', '夸我一句嘛。', '腿都软了，你手别停。', '哼，专挑这儿，坏死了。'];
  let i = 0;
  const complete = fakeComplete();
  complete.calls.length = 0;
  const fn = async (messages, opts) => { complete.calls.push({ messages, opts }); return replies[Math.min(i++, replies.length - 1)]; };
  const gen = createLineGen({ complete: fn, storage: memStorage() });
  const r1 = await gen.generate({ personaId: 'tangtang', mode: 'companion', scene: 'touch-react', facts: '动作亲，部位脸颊', fallback: '' });
  assert.equal(r1.text, '夸我一句嘛。');
  const r2 = await gen.generate({ personaId: 'tangtang', mode: 'companion', scene: 'touch-react', facts: '动作摸，部位腿', fallback: '' });
  assert.ok(!r2.text.includes('夸'));
  const sys2 = complete.calls[1].messages[0].content;
  assert.match(sys2, /这次的招数/);
  assert.match(sys2, /刚说过的话/);
  assert.match(sys2, /绝对不许再提夸字/);
  const moves = complete.calls.map((c) => c.messages[0].content.match(/【这次的招数】([^。]+)/)?.[1]);
  assert.notEqual(moves[0], moves[1]);
});
