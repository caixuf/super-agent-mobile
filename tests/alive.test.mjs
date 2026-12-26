// alive 活起来主动陪伴：每日心情/生活动态/未完话题回扣。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dailyMoodFor, lifeNowFor, openThreadsFrom, aliveHook,
  openThreadGuidance, aliveFacts,
} from '../src/modules/alive.js';
import { createEmotionEngine } from '../src/modules/emotion.js';

const DAY = 86400e3;
const at = (y, mo, d, h = 12) => new Date(y, mo, d, h).getTime();

test('每日心情：同人同天确定性一致，换天换人有波动，范围克制', () => {
  const d = new Date(2026, 11, 26, 10);
  assert.deepEqual(dailyMoodFor('tangtang', d), dailyMoodFor('tangtang', new Date(2026, 11, 26, 22)));
  const pleasures = new Set();
  for (let i = 0; i < 30; i++) {
    const m = dailyMoodFor('tangtang', new Date(2026, 11, 1 + i));
    assert.ok(m.pleasure >= -0.2 && m.pleasure <= 0.22);
    assert.ok(m.arousal >= -0.17 && m.arousal <= 0.19);
    assert.ok(['low', 'mid', 'high'].includes(m.energy));
    assert.ok(m.label && m.cause);
    pleasures.add(m.pleasure);
  }
  assert.ok(pleasures.size > 10, '天天不一样');
  const people = ['xiaotao', 'lanjie', 'shuangxu', 'nuanjie', 'tu-er', 'xiao-emo', 'qingchun', 'tangtang']
    .map((id) => dailyMoodFor(id, d).pleasure);
  assert.ok(new Set(people).size > 3, '人人不一样');
});

test('生活动态：八形象作息各异，夜猫子凌晨在酒吧，自定义回落通用', () => {
  const night = new Date(2026, 11, 26, 1);
  assert.match(lifeNowFor('xiao-emo', night).activity, /调酒/);
  assert.equal(lifeNowFor('xiao-emo', night).pace, 'busy');
  assert.equal(lifeNowFor('xiaotao', night).pace, 'rest');
  const noon = new Date(2026, 11, 26, 12);
  assert.match(lifeNowFor('qingchun', noon).activity, /食堂|午饭/);
  assert.ok(lifeNowFor('custom-xyz', noon).statusLine);
  for (const id of ['xiaotao', 'lanjie', 'shuangxu', 'nuanjie', 'tu-er', 'xiao-emo', 'qingchun', 'tangtang']) {
    for (const h of [0, 6, 10, 15, 20, 23]) {
      const l = lifeNowFor(id, new Date(2026, 11, 26, h));
      assert.ok(l.activity && l.place && l.statusLine, `${id}@${h}`);
    }
  }
});

test('未完话题：承诺/没做完/情绪/计划四类，了结销账，敏感纯指令不进', () => {
  const now = at(2026, 11, 26, 20);
  const thread = [
    { role: 'user', text: '那个报表还没做完，卡在数据口径上了', at: now - DAY },
    { role: 'assistant', text: '辛苦啦', at: now - DAY + 60e3 },
    { role: 'user', text: '昨天头疼得厉害，睡不着', at: now - DAY + 3600e3 },
    { role: 'user', text: '搞定了，报表交了', at: now - 3600e3 },
    { role: 'user', text: '周末打算带你去看展，说好了哦', at: now - 1800e3 },
    { role: 'user', text: '帮我查一下天气', at: now - 900e3 },
    { role: 'user', text: '我的密码还没改完呢', at: now - 600e3 },
  ];
  const open = openThreadsFrom(thread, { now });
  assert.ok(open.some((o) => o.kind === 'plan' || o.kind === 'promise'));
  assert.ok(!open.some((o) => o.text.includes('密码')), '敏感不进');
  assert.ok(!open.some((o) => o.text.includes('查一下')), '纯指令不进');
  // 了结销掉最近一条（头疼），报表挂账仍在
  assert.ok(!open.some((o) => o.text.includes('头疼')));
  assert.ok(open.some((o) => o.kind === 'unfinished' && o.crossDay));
});

test('aliveHook：未完话题钩子带昨天口径，同条不连带', () => {
  const now = at(2026, 11, 26, 20);
  const thread = [{ role: 'user', text: '项目还没搞定，卡在联调上了', at: now - DAY }];
  const hook = aliveHook(thread, { now });
  assert.equal(hook.kind, 'open-thread');
  assert.match(hook.text, /昨天/);
  assert.match(hook.text, /别查岗/);
  assert.equal(aliveHook(thread, { now, lastKey: hook.key }), null);
  assert.equal(aliveHook([], { now }), null);
});

test('openThreadGuidance：跨天才回扣，热聊不插话，禁施压', () => {
  const now = at(2026, 11, 26, 20);
  const yesterday = [{ role: 'user', text: '明天要去复查，有点紧张', at: now - DAY }];
  const g = openThreadGuidance(yesterday, { now, lastChatAt: now - DAY });
  assert.match(g, /没聊完/);
  assert.match(g, /绝不连环追问/);
  const fresh = [{ role: 'user', text: '报表还没做完呢', at: now - 600e3 }];
  assert.equal(openThreadGuidance(fresh, { now, lastChatAt: now - 600e3 }), '');
});

test('aliveFacts：生活+心情事实串', () => {
  const f = aliveFacts('tangtang', new Date(2026, 11, 26, 15));
  assert.match(f, /拍图/);
  assert.match(f, /今天/);
});

test('情绪引擎：PAD 向当日基线衰减，snapshot 带 dailyMood，指导含能量档', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  let t = at(2026, 11, 26, 10);
  const e = createEmotionEngine({ storage, now: () => t });
  e.processTurn('tangtang', '你真棒，太厉害了');
  const daily = dailyMoodFor('tangtang', new Date(t));
  t += 6 * 3600e3; // 12 个半衰期，基本回到当日基线
  const s = e.snapshot('tangtang');
  assert.ok(Math.abs(s.pleasure - (0.15 + daily.pleasure)) < 0.03);
  assert.equal(s.dailyMood.label, daily.label);
  const turn = e.processTurn('tangtang', '在干嘛呢');
  assert.match(turn.guidance, /今天的底色/);
});
