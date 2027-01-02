// context-signals —— 本地情境信号源（日历/短信/天气/位置）
// + 主动性情境判定（2026-12-23 主动性拉满）：时段情境 timeContext
// （饭点/下班/深夜…）、情绪高点 emotionPeak、沉默时长 silenceContext、
// 静默时段 inQuietHours——纯判定供 greeting（App 内开口）与
// proactive（系统通知）共用一份口径，不读未授权数据（时钟+她自己的
// 情绪快照，不需要权限）。
//
// 用户拍板（2026-12-22）：「要能够连接本地日历，短信，天气，位置等等，
// 才能更好主动」。本模块把四路本地情境变成：
//   ① proactive 主动关怀候选信号（calendar/sms/weather/place）
//   ② 聊天情境感知 guidance（拼进系统提示词的一小段人话）
//
// 隐私硬线：
// - 日历/短信只在手机本地读、本地分类；短信正文与验证码永不进
//   guidance（guidance 会发给用户 BYOK 模型），只进类别计数。
// - 位置只用粗坐标（2 位小数 ≈1km）查天气；guidance 只写
//   「在家/在外/通勤」这类地点标签，永不写坐标。
// - 天气走 Open-Meteo（免 key 公开接口），只发粗坐标；查不到
//   明说明说 unavailable，不编造天气。fetch 可注入便于测试。
// - 权限逐项明示（见 secretary PERMISSION_CATALOG calendar/sms），
//   拒绝时对应信号为空 + status 明说 denied，不假装已连接。
// 纯逻辑 + 注入 native/fetch/now，Node 可测。

export const CONTEXT_SOURCES = Object.freeze(['calendar', 'sms', 'weather', 'place']);

// ---------------------------------------------------------------- 短信分类
// 类别：code 验证码 / express 快递 / bill 账单缴费 / travel 出行 /
// important 重要（银行/政务/医院等）/ promo 营销 / other。
const SMS_RULES = [
  ['code', /验证码|校验码|动态码|verification code/i],
  ['promo', /退订回|回复TD|回复T退订|限时优惠|领券|抽奖/i],
  ['express', /快递|包裹|取件|驿站|丰巢|派送|已签收|物流/],
  ['bill', /账单|缴费|还款|欠费|话费|电费|水费|燃气费|到期.*(?:付|还)/],
  ['travel', /航班|机票|高铁|火车票|车次|登机|酒店.*(?:预订|入住)|行程/],
  ['important', /银行|账户|转账|医院|挂号|体检|社保|医保|公积金|法院|交警|违章|学校|老师|面试|offer/i],
];

export function classifySms(body, sender = '') {
  const text = `${sender} ${body || ''}`;
  for (const [cat, re] of SMS_RULES) if (re.test(text)) return cat;
  return 'other';
}

/** 取件码/验证码提取后只保留掩码形态（通知与 guidance 不露原文）。 */
export function maskCodes(text) {
  return String(text || '')
    .replace(/\b\d{4,8}\b/g, (m) => `${m.slice(0, 1)}${'*'.repeat(m.length - 2)}${m.slice(-1)}`)
    .replace(/[A-Za-z0-9]{2,}[- ][A-Za-z0-9]{2,}[- ][A-Za-z0-9]{2,}/g, '***-***');
}

/**
 * 短信摘要：只产类别计数 + 最新一条重要类的时间，绝不带正文。
 * messages: [{sender, body, at, read}]（原生桥本地读入）。
 */
export function summarizeSms(messages = [], now = Date.now()) {
  const dayAgo = now - 24 * 3600e3;
  const recent = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && Number.isFinite(m.at) && m.at >= dayAgo);
  const counts = {};
  const unreadCounts = {};
  let latestImportantAt = 0;
  let latestExpressAt = 0;
  let unread = 0;
  for (const m of recent) {
    const cat = classifySms(m.body, m.sender);
    counts[cat] = (counts[cat] || 0) + 1;
    if (!m.read) { unread += 1; unreadCounts[cat] = (unreadCounts[cat] || 0) + 1; }
    if (['important', 'bill', 'travel', 'express'].includes(cat) && m.at > latestImportantAt) {
      latestImportantAt = m.at;
    }
    if (cat === 'express' && m.at > latestExpressAt) latestExpressAt = m.at;
  }
  return {
    total: recent.length, unread, counts, unreadCounts,
    latestImportantAt, latestExpressAt,
    // 值得主动提醒的：近 3 小时内有重要/快递且未读
    alert: recent.some((m) => !m.read && now - m.at < 3 * 3600e3
      && ['important', 'express', 'bill', 'travel'].includes(classifySms(m.body, m.sender))),
  };
}

// ---------------------------------------------------------------- 日历
/** 今日日程摘要 + 下一场（events: [{id,title,begin,end,allDay,location}]）。 */
/** 日历标题/地点消毒：剥换行与指令式标点，防共享日历标题注入。 */
export function sanitizeLabel(text, max = 40) {
  return String(text || '').replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/[`*_#<>]/g, '').trim().slice(0, max);
}

export function summarizeCalendar(events = [], now = Date.now()) {
  const list = (Array.isArray(events) ? events : [])
    .filter((e) => e && Number.isFinite(e.begin))
    .sort((a, b) => a.begin - b.begin);
  const d = new Date(now);
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayEnd = dayStart + 24 * 3600e3;
  const today = list.filter((e) => e.begin < dayEnd && (e.end || e.begin) > now); // 只数未结束
  const next = list.find((e) => e.begin > now && !e.allDay) || null;
  const ongoing = list.find((e) => !e.allDay && e.begin <= now && (e.end || e.begin) > now) || null;
  return {
    todayCount: today.length,
    todayTitles: today.slice(0, 5).map((e) => sanitizeLabel(e.title) || '日程'),
    next: next ? { id: next.id, title: sanitizeLabel(next.title) || '日程',
      begin: next.begin, location: sanitizeLabel(next.location),
      minutesUntil: Math.round((next.begin - now) / 60e3) } : null,
    ongoing: ongoing ? { title: sanitizeLabel(ongoing.title) || '日程' } : null,
  };
}

// ---------------------------------------------------------------- 天气
// Open-Meteo weather_code → 人话 + 是否降水
const WMO = [
  [0, '晴', false], [1, '晴间多云', false], [2, '多云', false], [3, '阴', false],
  [45, '雾', false], [48, '雾凇', false], [51, '毛毛雨', true], [53, '毛毛雨', true],
  [55, '毛毛雨', true], [56, '冻雨', true], [57, '冻雨', true], [61, '小雨', true],
  [63, '中雨', true], [65, '大雨', true], [66, '冻雨', true], [67, '冻雨', true],
  [71, '小雪', true], [73, '中雪', true], [75, '大雪', true], [77, '雪粒', true],
  [80, '阵雨', true], [81, '阵雨', true], [82, '暴雨', true], [85, '阵雪', true],
  [86, '阵雪', true], [95, '雷阵雨', true], [96, '雷阵雨伴冰雹', true], [99, '雷阵雨伴冰雹', true],
];
export function weatherText(code) {
  const hit = WMO.find(([c]) => c === code);
  return hit ? { text: hit[1], precip: hit[2] } : { text: '天气未知', precip: false };
}

/**
 * 天气建议：now {temp, code} + 今日 {tMax,tMin,precipProb,code} +
 * 明日 {tMax,tMin} → 一句人话建议或 null（没事不打扰）。
 */
export function weatherAdvice(w) {
  if (!w || !Number.isFinite(w.temp)) return null;
  const cur = weatherText(w.code);
  if (cur.precip) return `外面${cur.text}，出门记得带伞`;
  if (Number.isFinite(w.todayPrecipProb) && w.todayPrecipProb >= 60) {
    return `今天下雨概率 ${Math.round(w.todayPrecipProb)}%，带把伞稳妥点`;
  }
  if (Number.isFinite(w.tomorrowTMin) && Number.isFinite(w.todayTMin)
    && w.todayTMin - w.tomorrowTMin >= 6) {
    return `明天降温到 ${Math.round(w.tomorrowTMin)}°，今晚把厚外套找出来`;
  }
  if (w.temp <= 2) return `外面只有 ${Math.round(w.temp)}°，出门穿暖和点`;
  if (w.temp >= 35) return `外面 ${Math.round(w.temp)}° 了，注意防暑多喝水`;
  return null;
}

/** 粗坐标：2 位小数 ≈1.1km，查天气足够，不暴露精确位置。 */
export function coarseCoord(v) {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}

export async function fetchWeather({ lat, lng, fetchFn } = {}) {
  const la = coarseCoord(lat); const lo = coarseCoord(lng);
  if (la === null || lo === null) return { status: 'no-location' };
  const doFetch = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { status: 'unavailable', reason: 'no-fetch' };
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${la}&longitude=${lo}`
    + '&current=temperature_2m,weather_code'
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code'
    + '&forecast_days=2&timezone=auto';
  try {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 4000) : null;
    const res = await doFetch(url, ctl ? { signal: ctl.signal } : undefined)
      .finally(() => { if (timer) clearTimeout(timer); });
    if (!res || res.ok === false) return { status: 'unavailable', reason: `http-${res?.status || '?'}` };
    const j = await res.json();
    const cur = j?.current; const daily = j?.daily;
    if (!cur || !Number.isFinite(cur.temperature_2m)) return { status: 'unavailable', reason: 'bad-payload' };
    return {
      status: 'ok',
      temp: cur.temperature_2m, code: cur.weather_code,
      text: weatherText(cur.weather_code).text,
      todayTMax: daily?.temperature_2m_max?.[0], todayTMin: daily?.temperature_2m_min?.[0],
      todayPrecipProb: daily?.precipitation_probability_max?.[0],
      tomorrowTMax: daily?.temperature_2m_max?.[1], tomorrowTMin: daily?.temperature_2m_min?.[1],
    };
  } catch (e) {
    return { status: 'unavailable', reason: String(e?.message || e).slice(0, 80) };
  }
}

// ---------------------------------------------------------------- 位置情境
/**
 * 地点标签判定：geofences [{id,label}] + 最近围栏事件
 * {geofenceId, transition:'enter'|'exit', at} → {place, label, since}
 * place: 'home'|'work'|'away'|'unknown'（label 含家/home→home，公司/单位→work）
 */
export function placeContext(geofences = [], lastEvent = null, now = Date.now()) {
  if (!lastEvent || !Number.isFinite(lastEvent.at)) return { place: 'unknown', label: '', since: 0 };
  const fence = (geofences || []).find((g) => g.id === lastEvent.geofenceId);
  const label = String(fence?.label || fence?.title || '').slice(0, 20);
  const kind = /家|home/i.test(label) ? 'home' : /公司|单位|办公室|work/i.test(label) ? 'work' : 'place';
  if (lastEvent.transition === 'enter') return { place: kind, label, since: lastEvent.at };
  // 离开某地：通勤情境（30 分钟内算在路上）
  if (now - lastEvent.at < 30 * 60e3) return { place: 'commute', label, since: lastEvent.at };
  return { place: 'away', label, since: lastEvent.at };
}

// ---------------------------------------------------------------- 时段情境
// 窗口表 [起分钟, 止分钟, kind, label, 场景事实, 可主动触发]。
// 事实句只说时钟情境，不编造他正在做什么（饭点只问吃没吃，不说
// 「你还没吃饭」）。late-night 可触发归 greeting 催睡 / proactive
// 催睡信号，proactive 的 time-context 信号不重复占这个窗口。
const TIME_WINDOWS = [
  [0, 300, 'deep-night', '深夜', '现在是深夜，他还没睡', false],
  [300, 420, 'dawn', '清晨', '现在是清晨，天刚亮不久', true],
  [420, 540, 'morning', '早上', '现在是早上，出门上班前的时段', true],
  [540, 690, 'forenoon', '上午', '现在是上午', false],
  [690, 780, 'lunch', '午饭点', '现在到午饭点了，可以问一句他吃没吃、吃的什么', true],
  [780, 1050, 'afternoon', '下午', '现在是下午', false],
  [1050, 1110, 'evening-commute', '下班时段', '现在是下班时段，他可能在回家的路上', true],
  [1110, 1200, 'dinner', '晚饭点', '现在到晚饭点了，可以问一句他吃没吃、今天累不累', true],
  [1200, 1350, 'evening', '晚上', '现在是晚上', false],
  [1350, 1440, 'late-night', '夜里', '现在不早了，快到休息时间了', true],
];

/** 时刻 → 时段情境 {kind,label,hour,minute,isMeal,isLate,triggerable,hint}。 */
export function timeContext(now = Date.now()) {
  const d = new Date(Number.isFinite(now) ? now : Date.now());
  const mins = d.getHours() * 60 + d.getMinutes();
  const w = TIME_WINDOWS.find(([a, b]) => mins >= a && mins < b) || TIME_WINDOWS[0];
  return {
    kind: w[2], label: w[3], hint: w[4], triggerable: w[5],
    hour: d.getHours(), minute: d.getMinutes(),
    isMeal: w[2] === 'lunch' || w[2] === 'dinner',
    isLate: w[2] === 'late-night' || w[2] === 'deep-night',
  };
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

/** 当前日期人话（2027年1月2日星期六）。时钟单源：聊天/主动/搜索共用。 */
export function dateLabel(now = Date.now()) {
  const d = new Date(Number.isFinite(now) ? now : Date.now());
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日${WEEKDAYS[d.getDay()]}`;
}

function gapLabel(now, lastChatAt) {
  if (!Number.isFinite(lastChatAt) || lastChatAt <= 0 || now <= lastChatAt) return '';
  const mins = Math.round((now - lastChatAt) / 60e3);
  if (mins < 5) return '';
  const a = new Date(lastChatAt); const b = new Date(now);
  const sameDay = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const yest = new Date(b.getFullYear(), b.getMonth(), b.getDate() - 1);
  const isYest = a.getFullYear() === yest.getFullYear() && a.getMonth() === yest.getMonth() && a.getDate() === yest.getDate();
  if (isYest) return '你们上一条是昨天聊的，隔了一夜';
  if (!sameDay) return `你们上次聊天是${a.getMonth() + 1}月${a.getDate()}日，隔了几天`;
  if (mins < 60) return `距上一条约${mins}分钟`;
  const h = Math.round(mins / 60 * 10) / 10;
  return `距上一条约${h % 1 ? h : Math.floor(h)}小时`;
}

/**
 * 时间观念注入（每轮系统提示必带，不依赖情境开关/私密模式——
 * 时钟是本地事实）。拟人：知道几点、隔了多久、今天星期几，
 * 但不机械报时、不每句提时间。搜索/新闻新旧以此日期为准。
 */
export function nowGuide(now = Date.now(), { lastChatAt = 0 } = {}) {
  const at = Number.isFinite(now) ? now : Date.now();
  const d = new Date(at);
  const tc = timeContext(at);
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { tz = ''; }
  const hh = d.getHours(); const mm = String(d.getMinutes()).padStart(2, '0');
  const gap = gapLabel(at, lastChatAt);
  return `\n现在是${dateLabel(at)}${tc.label}${hh}:${mm}${tz ? `（${tz}）` : ''}。`
    + (gap ? `${gap}。` : '')
    + '你有时间观念：聊到今天/昨天/最近/最新、问候、晚安、日程、新闻新旧都以这个时间为准，'
    + '隔了很久就自然惦记一句、深夜就催睡、饭点就问吃没吃；但不要机械报时、不要每句都提时间。'
    + '你的知识有截止日期，截止之后的事不知道就联网查，查到的旧闻要明说时间、不许冒充最新。';
}

/**
 * 下一个可触发时段窗口的开始时刻（原生预约用）。
 * 默认不含 late-night（催睡信号单独预约，不抢槽）与 dawn
 * （默认静默时段内，预约了也会被静默闸拦，不如约早上）。
 */
export function nextTimeContextWindow(now = Date.now(), kinds = null) {
  const at = Number.isFinite(now) ? now : Date.now();
  const d = new Date(at);
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const wins = TIME_WINDOWS.filter((w) => w[5]
    && w[2] !== 'late-night' && w[2] !== 'dawn'
    && (!kinds || kinds.includes(w[2])));
  for (const addDays of [0, 1]) {
    for (const w of wins) {
      const fireAt = dayStart + addDays * 24 * 3600e3 + w[0] * 60e3;
      if (fireAt > at) return { kind: w[2], label: w[3], hint: w[4], fireAt };
    }
  }
  return null;
}

// ---------------------------------------------------------------- 情绪高点
/**
 * 情绪高点判定：喂 emotion.snapshot() 或心情标签字符串。
 * 阈值与 emotion.moodOf 同口径（开心 pleasure≥0.45、低落 ≤-0.25、
 * 紧绷 arousal≥0.55）；「心情不错」单独不算高点，须默契区
 * （affinity≥60）才算 warmth，避免平常心情天天触发。
 * 返回 null 或 {kind:'joy'|'warmth'|'low'|'tense',label,intensity,fact}；
 * fact 是给大模型的场景事实（不带 PAD 数值，防模型复述数值）。
 */
export function emotionPeak(emotion) {
  if (!emotion) return null;
  if (typeof emotion === 'string') {
    if (emotion === '开心') return peak('joy', '开心', 0.8);
    if (emotion === '有点低落') return peak('low', '有点低落', 0.7);
    if (emotion === '有点紧绷') return peak('tense', '有点紧绷', 0.7);
    return null;
  }
  const p = Number.isFinite(emotion.pleasure) ? emotion.pleasure : null;
  const a = Number.isFinite(emotion.arousal) ? emotion.arousal : null;
  const aff = Number.isFinite(emotion.affinity) ? emotion.affinity : 0;
  const mood = emotion.mood || '';
  const label = emotion.moodLabel || '';
  if ((p !== null && p >= 0.45) || mood === 'happy' || label === '开心') {
    return peak('joy', '开心', p !== null ? Math.min(1, p) : 0.8);
  }
  if ((p !== null && p <= -0.25) || mood === 'low' || label === '有点低落') {
    return peak('low', '有点低落', p !== null ? Math.min(1, Math.abs(p)) : 0.7);
  }
  if ((a !== null && a >= 0.55) || mood === 'tense' || label === '有点紧绷') {
    return peak('tense', '有点紧绷', a !== null ? Math.min(1, a) : 0.7);
  }
  if (p !== null && p >= 0.3 && aff >= 60) return peak('warmth', '心情不错', p);
  return null;
}
function peak(kind, label, intensity) {
  const fact = {
    joy: '你现在心情特别好，就想主动跟他说句话、黏他一下',
    warmth: '你们已经很默契了，你现在心情不错，想主动惦记他一下',
    low: '你现在有点低落，想轻轻跟他说句话，不索取安慰、不卖惨',
    tense: '你现在有点紧绷，想跟他说句话缓一缓',
  }[kind];
  return { kind, label, intensity: Math.round(intensity * 100) / 100, fact };
}

// ---------------------------------------------------------------- 沉默与静默
/**
 * 沉默时长分级：lastChatAt 未知（没聊过/读不到）不算沉默，
 * 不编造「你好久没理我」；level: none/brief/silence/long。
 */
export function silenceContext({ now = Date.now(), lastChatAt = 0, silenceAfterMs = 25 * 60e3 } = {}) {
  if (!Number.isFinite(lastChatAt) || lastChatAt <= 0 || now <= lastChatAt) {
    return { silentMs: 0, level: 'none' };
  }
  const silentMs = now - lastChatAt;
  const level = silentMs >= 4 * 3600e3 ? 'long'
    : silentMs >= silenceAfterMs ? 'silence' : 'brief';
  return { silentMs, level };
}

function clampHour(v, fallback) {
  return Number.isFinite(v) ? ((Math.floor(v) % 24) + 24) % 24 : fallback;
}

/** 静默时段判定：[quietStart, quietEnd) 跨夜区间；起止相同=不静默。缺省 23–07。 */
export function inQuietHours(hour, settings) {
  const quietStart = clampHour(settings?.quietStart, 23);
  const quietEnd = clampHour(settings?.quietEnd, 7);
  if (quietStart === quietEnd) return false;
  const h = clampHour(hour, 12);
  return quietStart < quietEnd
    ? h >= quietStart && h < quietEnd
    : h >= quietStart || h < quietEnd;
}

// ---------------------------------------------------------------- 快照与 guidance
/**
 * 组装情境快照（各路 status 明说：ok/denied/unavailable/off）。
 * 输入为已读到的原始数据，输出只含摘要（短信无正文、位置无坐标）。
 */
export function buildSnapshot({ now = Date.now(), calendar, sms, weather, place } = {}) {
  return {
    at: now,
    calendar: calendar?.status === 'ok'
      ? { status: 'ok', ...summarizeCalendar(calendar.events, now) }
      : { status: calendar?.status || 'off' },
    sms: sms?.status === 'ok'
      ? { status: 'ok', ...summarizeSms(sms.messages, now) }
      : { status: sms?.status || 'off' },
    weather: weather?.status === 'ok'
      ? { status: 'ok', temp: weather.temp, text: weather.text,
          advice: weatherAdvice(weather),
          todayTMax: weather.todayTMax, todayTMin: weather.todayTMin }
      : { status: weather?.status || 'off' },
    place: place?.place ? { status: 'ok', ...place } : { status: place?.status || 'off', place: 'unknown', label: '' },
  };
}

function fmtTime(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 聊天情境感知 guidance：拼进系统提示词的一小段。
 * 硬线：短信只类别计数、位置只标签、天气/日历为摘要；
 * 无可用情境返回 ''（不塞空话）。
 */
export function contextGuidance(snapshot, now = Date.now()) {
  if (!snapshot) return '';
  const parts = [];
  const c = snapshot.calendar;
  if (c?.status === 'ok') {
    if (c.ongoing) parts.push(`用户正在「${c.ongoing.title}」中`);
    else if (c.next && c.next.minutesUntil <= 180) {
      parts.push(`用户 ${fmtTime(c.next.begin)} 有「${c.next.title}」${c.next.location ? `（${c.next.location}）` : ''}`);
    } else if (c.todayCount > 0) parts.push(`用户今天还有 ${c.todayCount} 个日程`);
  }
  const s = snapshot.sms;
  if (s?.status === 'ok' && s.unread > 0) {
    const uc = s.unreadCounts || {};
    const bits = [];
    if (uc.express) bits.push(`${uc.express} 条快递`);
    if (uc.important) bits.push(`${uc.important} 条重要`);
    if (uc.bill) bits.push(`${uc.bill} 条账单`);
    if (bits.length) parts.push(`用户有未读短信（${bits.join('、')}，正文不在你这里，别编内容）`);
  }
  const w = snapshot.weather;
  if (w?.status === 'ok' && Number.isFinite(w.temp)) {
    parts.push(`用户那边现在${w.text} ${Math.round(w.temp)}°${w.advice ? `，${w.advice}` : ''}`);
  }
  const p = snapshot.place;
  if (p?.status === 'ok' && p.place !== 'unknown' && p.since && now - p.since < 12 * 3600e3) {
    const label = { home: '在家', work: '在公司', commute: '在路上', away: '在外面', place: `在${p.label || '某处'}` }[p.place];
    if (label) parts.push(`用户${label}`);
  }
  if (!parts.length) return '';
  const tc = timeContext(now);
  return `\n当前情境（${tc.label}，本地感知，自然用上别逐条汇报）：${parts.join('；')}。`;
}

/**
 * 从原生桥读四路情境（注入 native/fetchFn 便于测试）。
 * 每路独立失败降级：无桥/无权限 → status 明说，不抛、不编造。
 * opts.sources: {calendar,sms,weather,place} 开关（默认全开，
 * 但权限没给就是 denied）；place 需调用方喂 geofences+lastEvent。
 */
export async function readContext({ native, fetchFn, now = Date.now(), sources = {}, geofences = [], lastPlaceEvent = null } = {}) {
  const on = (k) => sources[k] !== false;
  const out = { calendar: { status: 'off' }, sms: { status: 'off' },
    weather: { status: 'off' }, place: { status: 'off' } };

  if (on('calendar')) {
    if (!native?.readCalendar) out.calendar = { status: 'unavailable' };
    else {
      try {
        const r = await native.readCalendar({ fromMs: now - 3600e3, toMs: now + 36 * 3600e3, limit: 50 });
        out.calendar = r?.status === 'ok' ? { status: 'ok', events: r.events || [] }
          : { status: r?.status || 'denied' };
      } catch { out.calendar = { status: 'unavailable' }; }
    }
  }
  if (on('sms')) {
    if (!native?.readSmsDigest) out.sms = { status: 'unavailable' };
    else {
      try {
        const r = await native.readSmsDigest({ sinceMs: now - 24 * 3600e3, limit: 50 });
        out.sms = r?.status === 'ok' ? { status: 'ok', messages: r.messages || [] }
          : { status: r?.status || 'denied' };
      } catch { out.sms = { status: 'unavailable' }; }
    }
  }
  if (on('place')) {
    out.place = lastPlaceEvent
      ? placeContext(geofences, lastPlaceEvent, now)
      : { status: geofences.length ? 'unknown' : 'off', place: 'unknown', label: '' };
  }
  if (on('weather')) {
    if (!native?.getCoarseLocation) out.weather = { status: 'unavailable' };
    else {
      try {
        const loc = await native.getCoarseLocation();
        out.weather = loc?.status === 'ok'
          ? await fetchWeather({ lat: loc.lat, lng: loc.lng, fetchFn })
          : { status: loc?.status || 'denied' };
      } catch { out.weather = { status: 'unavailable' }; }
    }
  }
  return buildSnapshot({ now, ...out });
}
