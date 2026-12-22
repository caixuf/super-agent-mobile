// 主动问候回归（2026-12-22）：进 App/回前台她先开口，情境信号
// （时段/久未聊/日程/天气/情绪）拼一句人话，频率闸防烦，设置可关。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGreeting } from '../src/modules/greeting.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const H = 3600e3;
const at = (h, min = 0) => new Date(2026, 11, 22, h, min).getTime();

test('首次进 App 主动问候：人设时段句 + 日程情境句 + chips', () => {
  const g = createGreeting({ storage: memStorage() });
  const d = g.evaluate({
    now: at(9), trigger: 'boot', persona: 'xiaotao', mode: 'companion',
    context: { calendar: { status: 'ok', next: { title: '晨会', minutesUntil: 40, location: '3 楼' } },
      weather: { status: 'ok', advice: '今天降温，出门多穿一件' } },
    emotionMood: '开心',
  });
  assert.equal(d.greet, true);
  assert.equal(d.title, '小桃');
  assert.match(d.body, /晨会/);
  assert.match(d.body, /40 分钟/);
  assert.ok(d.chips.includes('日程'));
  assert.ok(d.chips.includes('天气'));
  assert.ok(d.chips.some((c) => c.includes('心情')));
});

test('频率闸：短暂切后台不打扰、间隔内不连发、新时段才再问候', () => {
  const g = createGreeting({ storage: memStorage() });
  assert.equal(g.evaluate({ now: at(9), persona: 'xiaotao', mode: 'assistant' }).greet, true);
  g.noteSeen(at(9, 5));
  const brief = g.evaluate({ now: at(9, 20), trigger: 'foreground', persona: 'xiaotao' });
  assert.equal(brief.greet, false);
  assert.equal(brief.reason, 'brief-away');
  // 离开 1 小时但距上次问候 <2 小时：间隔闸
  g.noteSeen(at(9, 20));
  const gap = g.evaluate({ now: at(10, 30), trigger: 'foreground', persona: 'xiaotao' });
  assert.equal(gap.greet, false);
  assert.equal(gap.reason, 'min-gap');
  // 下午新时段 + 间隔够：再问候
  const afternoon = g.evaluate({ now: at(14), trigger: 'foreground', persona: 'xiaotao', mode: 'assistant' });
  assert.equal(afternoon.greet, true);
  assert.equal(afternoon.period, 'afternoon');
});

test('久未聊：暧昧档想念句 + 久未聊 chip；普通档好久不见', () => {
  const g = createGreeting({ storage: memStorage() });
  g.evaluate({ now: at(9) - 24 * H, persona: 'lanjietest', mode: 'companion' });
  const d = g.evaluate({
    now: at(20), trigger: 'boot', persona: 'lanjie', mode: 'companion',
    lastChatAt: at(20) - 10 * H,
  });
  assert.equal(d.greet, true);
  assert.ok(d.chips.some((c) => c.includes('久未聊 10 小时')));
  assert.ok(d.body.length > 4);

  const g2 = createGreeting({ storage: memStorage() });
  const d2 = g2.evaluate({
    now: at(20), persona: 'xiaotao', mode: 'assistant',
    lastChatAt: at(20) - 12 * H,
  });
  assert.match(d2.body, /好久不见/);
});

test('设置可关：关后不问候；清痕删键回默认开', () => {
  const storage = memStorage();
  const g = createGreeting({ storage });
  assert.equal(g.settings().enabled, true, '默认开');
  g.updateSettings({ enabled: false });
  const d = g.evaluate({ now: at(9), persona: 'xiaotao' });
  assert.equal(d.greet, false);
  assert.equal(d.reason, 'disabled');
  g.clearTraces();
  assert.equal(g.settings().enabled, true);
  assert.equal(storage.getItem('sa_greeting_v1'), null);
  assert.equal(storage.getItem('sa_greeting_state_v1'), null);
});

test('没授权情境不编造：无 context 时只有时段问候', () => {
  const g = createGreeting({ storage: memStorage() });
  const d = g.evaluate({ now: at(9), persona: 'qingchun', mode: 'assistant' });
  assert.equal(d.greet, true);
  assert.doesNotMatch(d.body, /日程|天气|降温|分钟/);
  // 同步路径=离线兜底文案，chips 明说不冒充模型生成
  assert.deepEqual(d.chips, ['离线文案']);
  assert.equal(d.source, 'fallback');
});
