import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySms, maskCodes, summarizeSms, summarizeCalendar, weatherAdvice,
  coarseCoord, fetchWeather, placeContext, buildSnapshot, contextGuidance, readContext,
} from '../src/modules/context-signals.js';
import { createProactive } from '../src/modules/proactive.js';

const at = (h, min = 0) => new Date(2026, 11, 22, h, min).getTime();
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};

test('短信分类：验证码/快递/账单/出行/营销/重要', () => {
  assert.equal(classifySms('您的验证码是 123456，5分钟内有效'), 'code');
  assert.equal(classifySms('【菜鸟驿站】包裹已到，取件码 3-2-1188'), 'express');
  assert.equal(classifySms('本月账单已出，请按时还款'), 'bill');
  assert.equal(classifySms('航班 CA1832 明日 08:00 起飞'), 'travel');
  assert.equal(classifySms('限时优惠领券，回复TD退订'), 'promo');
  assert.equal(classifySms('【工商银行】账户变动提醒'), 'important');
  assert.equal(classifySms('今晚一起吃饭吗'), 'other');
});

test('掩码：验证码与取件码不露原文', () => {
  const masked = maskCodes('验证码 123456 取件码 3-2-1188');
  assert.ok(!masked.includes('123456'));
  assert.ok(!masked.includes('1188'));
});

test('短信摘要只计数不带正文；近3h未读重要/快递才 alert', () => {
  const now = at(10);
  const s = summarizeSms([
    { sender: '1069', body: '包裹已到驿站 取件码 3-2-1188', at: at(9, 30), read: false },
    { sender: '95588', body: '账户变动 5000元', at: at(8), read: true },
    { sender: 'x', body: '验证码 999888', at: at(9, 50), read: false },
    { sender: 'old', body: '快递到了', at: now - 30 * 3600e3, read: false },
  ], now);
  assert.equal(s.total, 3);
  assert.equal(s.counts.express, 1);
  assert.equal(s.alert, true);
  assert.ok(!JSON.stringify(s).includes('1188'));
  assert.ok(!JSON.stringify(s).includes('999888'));
  const quiet = summarizeSms([{ sender: 'x', body: '优惠领券回复TD退订', at: at(9), read: false }], now);
  assert.equal(quiet.alert, false);
});

test('日历摘要：今日计数/下一场分钟数/进行中', () => {
  const now = at(10);
  const s = summarizeCalendar([
    { id: 1, title: '晨会', begin: at(9), end: at(9, 30) },
    { id: 2, title: '评审会', begin: at(10, 40), end: at(11, 30), location: '3楼会议室' },
    { id: 3, title: '全天假', begin: at(0), end: at(23), allDay: true },
  ], now);
  assert.equal(s.todayCount, 2); // 已结束晨会不数
  assert.equal(s.next.title, '评审会');
  assert.equal(s.next.minutesUntil, 40);
  assert.equal(s.ongoing, null);
});

test('天气建议：降水带伞/高概率/降温/极端温度/没事不打扰', () => {
  assert.match(weatherAdvice({ temp: 18, code: 61 }), /带伞/);
  assert.match(weatherAdvice({ temp: 20, code: 2, todayPrecipProb: 80 }), /带把伞/);
  assert.match(weatherAdvice({ temp: 15, code: 1, todayTMin: 12, tomorrowTMin: 4 }), /降温/);
  assert.match(weatherAdvice({ temp: 0, code: 0 }), /穿暖和/);
  assert.match(weatherAdvice({ temp: 36, code: 0 }), /防暑/);
  assert.equal(weatherAdvice({ temp: 22, code: 1, todayPrecipProb: 10 }), null);
  assert.equal(weatherAdvice(null), null);
});

test('粗坐标 2 位小数；fetchWeather 只发粗坐标、失败明说', async () => {
  assert.equal(coarseCoord(31.230416), 31.23);
  let seenUrl = '';
  const ok = await fetchWeather({
    lat: 31.230416, lng: 121.473701,
    fetchFn: async (url) => {
      seenUrl = url;
      return { ok: true, json: async () => ({
        current: { temperature_2m: 9.4, weather_code: 61 },
        daily: { temperature_2m_max: [12], temperature_2m_min: [6],
          precipitation_probability_max: [90] },
      }) };
    },
  });
  assert.equal(ok.status, 'ok');
  assert.ok(seenUrl.includes('latitude=31.23'));
  assert.ok(!seenUrl.includes('31.230416'));
  const bad = await fetchWeather({ lat: 31, lng: 121, fetchFn: async () => { throw new Error('offline'); } });
  assert.equal(bad.status, 'unavailable');
  assert.equal((await fetchWeather({})).status, 'no-location');
});

test('位置情境：到家/通勤/未知', () => {
  const fences = [{ id: 'h', label: '家' }, { id: 'w', label: '公司' }];
  assert.equal(placeContext(fences, { geofenceId: 'h', transition: 'enter', at: at(19) }, at(19, 5)).place, 'home');
  assert.equal(placeContext(fences, { geofenceId: 'h', transition: 'exit', at: at(8) }, at(8, 10)).place, 'commute');
  assert.equal(placeContext(fences, null, at(8)).place, 'unknown');
});

test('guidance：短信只计数、位置只标签、无情境返回空', () => {
  const snap = buildSnapshot({
    now: at(10),
    calendar: { status: 'ok', events: [{ id: 1, title: '评审会', begin: at(11), end: at(12), location: '3楼' }] },
    sms: { status: 'ok', messages: [{ sender: 'x', body: '快递已到驿站 取件码 3-2-1188', at: at(9), read: false }] },
    weather: { status: 'ok', temp: 9, code: 61, text: '小雨' },
    place: { place: 'home', label: '家', since: at(9) },
  });
  const g = contextGuidance(snap, at(10));
  assert.match(g, /评审会/);
  assert.match(g, /快递/);
  assert.match(g, /小雨/);
  assert.match(g, /在家/);
  assert.ok(!g.includes('1188') && !g.includes('123456'));
  assert.equal(contextGuidance(buildSnapshot({ now: at(10) }), at(10)), '');
});

test('readContext：无桥/拒绝逐路降级明说，不编造', async () => {
  const none = await readContext({ native: null, now: at(10) });
  assert.equal(none.calendar.status, 'unavailable');
  assert.equal(none.sms.status, 'unavailable');
  assert.equal(none.weather.status, 'unavailable');
  const denied = await readContext({
    now: at(10),
    native: {
      readCalendar: async () => ({ status: 'denied', events: [] }),
      readSmsDigest: async () => ({ status: 'denied', messages: [] }),
      getCoarseLocation: async () => ({ status: 'denied' }),
    },
  });
  assert.equal(denied.calendar.status, 'denied');
  assert.equal(denied.sms.status, 'denied');
  assert.equal(denied.weather.status, 'denied');
});

async function careEngine() {
  const sent = [];
  const p = createProactive({ storage: memStorage(), deliver: async (n) => { sent.push(n); return 'native'; } });
  p.updateSettings({ enabled: true, signals: { calendar: true, sms: true, weather: true, place: true } });
  p.noteChat(at(9));
  return { p, sent };
}

test('proactive 日历信号：15-60分钟预告，太早不发', async () => {
  const { p } = await careEngine();
  const snap = (mins) => buildSnapshot({ now: at(10), calendar: { status: 'ok',
    events: [{ id: 7, title: '评审会', begin: at(10) + mins * 60e3, end: at(11) }] } });
  assert.equal((await p.evaluate({ now: at(10), context: snap(120) })).send, false);
  const r = await p.evaluate({ now: at(10), context: snap(40), persona: 'xiaotao', mode: 'assistant' });
  assert.equal(r.send, true);
  assert.equal(r.signal, 'calendar');
  assert.match(r.body, /评审会/);
});

test('proactive 短信/天气/位置信号与优先级（日历>短信）', async () => {
  const { p } = await careEngine();
  const snap = buildSnapshot({
    now: at(8, 30),
    calendar: { status: 'ok', events: [{ id: 1, title: '晨会', begin: at(9, 10), end: at(9, 40) }] },
    sms: { status: 'ok', messages: [{ sender: 'x', body: '快递已到驿站', at: at(8), read: false }] },
    weather: { status: 'ok', temp: 16, code: 61, text: '小雨' },
  });
  const r = await p.evaluate({ now: at(8, 30), context: snap, persona: 'xiaotao', mode: 'companion' });
  assert.equal(r.signal, 'calendar');
  // 关掉日历分信号 → 短信
  const { p: p2 } = await careEngine();
  p2.updateSettings({ signals: { calendar: false } });
  const r2 = await p2.evaluate({ now: at(8, 30), context: snap, persona: 'xiaotao', mode: 'assistant' });
  assert.equal(r2.signal, 'sms');
  assert.ok(!/取件码|\d{4,}/.test(r2.body));
});

test('proactive 天气前台抑制、位置到家招呼', async () => {
  const { p } = await careEngine();
  const weatherSnap = buildSnapshot({ now: at(8), weather: { status: 'ok', temp: 16, code: 61, text: '小雨' } });
  assert.equal((await p.evaluate({ now: at(8), context: weatherSnap, foreground: true })).send, false);
  const r = await p.evaluate({ now: at(8), context: weatherSnap, foreground: false, persona: 'xiaotao' });
  assert.equal(r.signal, 'weather');
  assert.match(r.body, /带伞/);

  const { p: p2 } = await careEngine();
  const homeSnap = buildSnapshot({ now: at(19, 5), place: { place: 'home', label: '家', since: at(19) } });
  const r2 = await p2.evaluate({ now: at(19, 5), context: homeSnap, persona: 'xiaotao', mode: 'companion' });
  assert.equal(r2.signal, 'place');
  assert.match(r2.body, /到家/);
});

test('契约：PERMISSION_CATALOG runtime id 在 Java requestPermission 都有 case', async () => {
  const { readFileSync } = await import('node:fs');
  const { PERMISSION_CATALOG } = await import('../src/modules/secretary.js');
  const java = readFileSync(new URL(
    '../android/app/src/main/java/top/caixuf/superagent/secretary/SecretaryPlugin.java',
    import.meta.url), 'utf8');
  const reqBody = java.slice(java.indexOf('public void requestPermission'),
    java.indexOf('public void openAppSettings'));
  for (const p of PERMISSION_CATALOG.filter((x) => x.kind === 'runtime')) {
    assert.ok(reqBody.includes(`case "${p.id}"`), `Java requestPermission 缺 case: ${p.id}`);
  }
});

test('情境四路默认关，老设置缺省也不静默开启', async () => {
  const { normalizeSettings, PROACTIVE_DEFAULTS } = await import('../src/modules/proactive.js');
  for (const id of ['calendar', 'sms', 'weather', 'place']) {
    assert.equal(PROACTIVE_DEFAULTS.signals[id], false);
    assert.equal(normalizeSettings({ enabled: true }).signals[id], false);
    assert.equal(normalizeSettings({ signals: { [id]: true } }).signals[id], true);
  }
});
