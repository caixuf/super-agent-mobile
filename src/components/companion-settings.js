// companion-settings — 陪伴/主动惦记开关（屏 29，线 D 抽共享）。
// 好友页与设置「陪伴设置」页共用一份：开关真源 greeting/proactive
// 模块，两个入口读同一账；refresh() 在进页时重画，防双入口状态漂移。
// 类名沿用 avatar-picker__care-*（既有测试/CSS 钉子不漂移）。
import { el } from './primitives.js';
import { createProactive, formatProactiveLedger } from '../modules/proactive.js';
import { createGreeting, formatGreetingLedger, readTtsMode } from '../modules/greeting.js';
import { loadJealousy, saveJealousy } from '../modules/chat-threads.js';

export function mountCompanionSettings({ store, proactive, greeting: greetingProp, moments = null, say = () => {}, onGoodnight = null } = {}) {
  const wrap = el('section', 'companion-settings');
  wrap.setAttribute('aria-label', '陪伴与主动惦记');
  proactive = proactive || createProactive();
// 主动关怀（P0-③）：默认关，用户主动开；分信号可关；
// 深夜 23:00–07:00 静默、每天最多 3 条、间隔至少 2 小时（proactive 闸门）。
const care = proactive;
const careRows = el('div', 'avatar-picker__care');
const togglePaints = [];
const careToggle = (label, sub, get, set) => {
  const row = el('button', 'avatar-picker__care-row m-press-soft');
  row.type = 'button';
  row.setAttribute('role', 'switch');
  const paint = () => row.setAttribute('aria-checked', get() ? 'true' : 'false');
  row.append(el('span', 'avatar-picker__care-text',
    ''), el('span', 'avatar-picker__care-switch'));
  row.firstChild.append(el('b', '', label), el('small', '', sub));
  row.addEventListener('click', async () => { await set(!get()); paint(); });
  paint();
  togglePaints.push(paint);
  return row;
};
const requestCarePerm = async (id) => {
  const native = globalThis.Capacitor?.Plugins?.Secretary;
  if (!native?.requestPermission) { say('这台设备不支持读本地数据', 'error'); return false; }
  try {
    const r = await native.requestPermission({ id });
    return !r?.status || r.status === 'granted';
  } catch { return false; }
};
const greeting = greetingProp || createGreeting();
// 设计稿 v2 屏4：分组灰标题 + 节奏行（晚安/早安普通列表行，
// 右值是真静默时段；晚安点按走 onGoodnight，设置页底部入口已删）。
const groupTitle = (text) => el('h3', 'settings__group-title settings__group-title--in', text);
const rhythmRow = (label, valueText, onClick) => {
  const row = el('button', 'avatar-picker__care-row companion-settings__rhythm m-press-soft');
  row.type = 'button';
  const tx = el('span', 'avatar-picker__care-text');
  tx.append(el('b', '', label));
  const val = el('span', 'settings__entry-value', valueText);
  const chev = el('span', 'companion-settings__chev', '›');
  row.append(tx, val, chev);
  row.addEventListener('click', onClick);
  return { row, val };
};
const hh = (h) => `${String(h).padStart(2, '0')}:00`;
const goodnightRow = rhythmRow('晚安招呼', '', () => {
  if (typeof onGoodnight === 'function') onGoodnight();
  else say('回聊天跟她说晚安，她会陪你收尾今天', 'ok');
});
const morningRow = rhythmRow('早安招呼', '', () => {
  const on = !greeting.settings().enabled;
  greeting.updateSettings({ enabled: on });
  paintRhythm();
  say(on ? '好，早上进 App 她会先跟你打招呼' : '已关，早安招呼停了', 'ok');
});
function paintRhythm() {
  const g = greeting.settings();
  goodnightRow.val.textContent = hh(g.quietStart);
  morningRow.val.textContent = g.enabled ? `${hh(g.quietEnd)} 后` : '关';
}
paintRhythm();
togglePaints.push(paintRhythm);
careRows.append(
  groupTitle('节奏'), goodnightRow.row, morningRow.row,
  groupTitle('主动招呼'),
  careToggle('进 App 主动问候', '打开 App 或切回来时她先开口，结合时段/日程/天气；同日每时段至多一次',
    () => greeting.settings().enabled,
    (on) => {
      greeting.updateSettings({ enabled: on });
      say(on ? '好，进 App 她会先跟你打招呼' : '已关，进 App 她不再主动问候', 'ok');
    }),
  careToggle('沉默时她先开口', '在 App 里 25 分钟没跟她说话她先开口，聊得越久她越惦记你；深夜 23 点后静默',
    () => greeting.settings().silence,
    (on) => {
      greeting.updateSettings({ silence: on });
      say(on ? '好，冷场了她会先开口' : '已关，沉默时她不再主动开口', 'ok');
    }),
  careToggle('情绪高点主动发', '她开心、低落或紧绷时主动跟你说一句（进消息列表，不发通知）',
    () => greeting.settings().emotion,
    (on) => {
      greeting.updateSettings({ emotion: on });
      say(on ? '好，她情绪上来会主动找你' : '已关，她不再因情绪主动开口', 'ok');
    }),
  careToggle('饭点下班关心你', '午饭/晚饭/下班等时段到点，她主动关心一句',
    () => greeting.settings().timeContext,
    (on) => {
      greeting.updateSettings({ timeContext: on });
      say(on ? '好，到饭点下班她会惦记你' : '已关，不再按时段主动关心', 'ok');
    }),
  careToggle('主动开口时出声', '默认关；只在 App 前台出声（后台只发通知不出声），需自动朗读开着（手动档不出声，卡片会明说）、深夜静默不出声；打开先试听一句',
    () => greeting.settings().speak,
    async (on) => {
      greeting.updateSettings({ speak: on });
      if (!on) { say('已关，她主动开口只出文字', 'ok'); return; }
      // 试听一句：出声链路当场验证，模型没下好等失败明说不假装能念
      const speak = globalThis.__saVoice?.speak;
      if (typeof speak !== 'function') {
        say('开关开了，但这个安装包还没有语音，她主动开口时只出文字；更新 App 后能出声', 'error');
        return;
      }
      try {
        await speak('是我，主动找你的时候，我就这样叫你');
        // 试听是手动点播照念；ttsMode fail-closed 同口径
        // （I线 P2）：手动档/读不出来（垃圾值/读失败）时她
        // 主动开口不出声，明说不误导，不许读不到按自动。
        const ttsMode = readTtsMode(localStorage);
        say(ttsMode === 'manual'
          ? '试听念出来了；但自动朗读现在是手动档，她主动开口时只出文字（卡片会明说），切到自动朗读才会念'
          : ttsMode === 'unknown'
            ? '试听念出来了；但朗读模式读不出来（设置可能损坏），她主动开口时先只出文字，去语音里点自动朗读开关重新选一下才会念'
            : '好，她主动开口时会这样出声叫你（只在 App 前台）',
        ttsMode === 'auto' ? 'ok' : 'error');
      } catch (e) {
        say(`开关开了，但刚才没念出来：${e?.message || '语音没准备好'}。她主动开口时先出文字`, 'error');
      }
    }),
  careToggle('吃醋联动', '每位好友独立聊天线；开后你切去找别人，她可能在朋友圈吃醋发一条（不看你们的私聊）',
    () => loadJealousy(localStorage).enabled,
    (on) => {
      saveJealousy(localStorage, on);
      say(on ? '吃醋联动开啦，她们会互相惦记' : '已关，各聊各的互不打扰', 'ok');
    }),
  groupTitle('主动惦记'),
  careToggle('让她主动惦记我', '久未聊、提醒、日程、重要短信、天气变化时轻轻叫你',
    () => care.settings().enabled,
    async (on) => {
      if (on) {
        // 开启先要通知权限，没权限明说不假装开着
        const native = globalThis.Capacitor?.Plugins?.Secretary;
        if (native?.requestPermission) {
          try {
            const r = await native.requestPermission({ id: 'notifications' });
            if (r?.status && r.status !== 'granted') {
              say('通知权限没给，她叫不到你；去系统设置开通知再来', 'error');
              return;
            }
          } catch { /* 权限桥异常不拦开启，投递时会明说 */ }
        }
      }
      care.updateSettings({ enabled: on });
      say(on ? '好，她会惦记你了：深夜静默、每天最多 3 条' : '已关，她不会主动打扰', 'ok');
    }),
  careToggle('被冷落的她也会惦记你', '久未聊的好友偶尔主动找你（至少 12 小时没聊），通知点开直达她、未读角标攒在她头像上；和所有好友共用每天上限，不刷屏',
    () => care.settings().haremIdle,
    (on) => {
      care.updateSettings({ haremIdle: on });
      say(on ? '好，被冷落的她久了也会惦记你（共用每天上限）' : '已关，只有正在聊的好友会主动找你', 'ok');
    }),
  careToggle('久未聊想念', '超过 8 小时没聊问候一句，聊得越久她越早惦记你',
    () => care.settings().signals.idle,
    (on) => care.updateSettings({ signals: { idle: on } })),
  careToggle('提醒与任务报信', '提醒到点、后台任务办完时报信',
    () => care.settings().signals.reminder && care.settings().signals.task,
    (on) => care.updateSettings({ signals: { reminder: on, task: on } })),
  careToggle('深夜催睡', '22:30 后还聊着时催你休息，23 点后静默',
    () => care.settings().signals['late-night'],
    (on) => care.updateSettings({ signals: { 'late-night': on } })),
  careToggle('情绪高点发通知', '不在 App 里时，她开心/低落/紧绷也发一条通知找你（需先开主动惦记）',
    () => care.settings().signals.emotion,
    (on) => care.updateSettings({ signals: { emotion: on } })),
  careToggle('饭点下班发通知', '不在 App 里时，饭点/下班时段发通知关心你（需先开主动惦记）',
    () => care.settings().signals['time-context'],
    (on) => care.updateSettings({ signals: { 'time-context': on } })),
  ...(moments ? [
    groupTitle('朋友圈'),
    careToggle('她自己发朋友圈', '她会自己记录日常发到朋友圈；私密模式开着时先不发',
      () => moments.snapshot().auto,
      (on) => { moments.setAuto(on); say(on ? '好，她会自己发动态了' : '关啦，她不会自己发动态了', 'ok'); }),
    careToggle('朋友圈场景配图', '发动态时自动生成场景配图；关掉就用预设图，不花钱',
      () => moments.snapshot().sceneImage !== false,
      (on) => { moments.setSceneImage?.(on); say(on ? '场景生图开啦' : '场景生图关啦，配图用预设图', 'ok'); }),
  ] : []),
  // 本地情境四路：逐项开关，开启时才申请对应权限；拒绝明说降级。
  groupTitle('她能知道的'),
  careToggle('知道我的日程', '读本地日历提前预告下一场；日程标题会告诉她（发给你的模型）',
    () => care.settings().signals.calendar,
    async (on) => {
      if (on && !(await requestCarePerm('calendar'))) {
        say('日历权限没给，她看不到日程；可去系统设置 > 权限里开，其余照常', 'error'); return;
      }
      care.updateSettings({ signals: { calendar: on } });
      say(on ? '好，下一场日程会提前叫你' : '已关，她不再看日程', 'ok');
    }),
  careToggle('帮我留意重要短信', '本地识别快递/账单/重要短信提醒你看，正文和验证码永不上传',
    () => care.settings().signals.sms,
    async (on) => {
      if (on && !(await requestCarePerm('sms'))) {
        say('短信权限没给，她不会读短信；可去系统设置 > 权限里开，其余照常', 'error'); return;
      }
      care.updateSettings({ signals: { sms: on } });
      say(on ? '好，有快递或重要短信我提醒你' : '已关，她不再看短信', 'ok');
    }),
  careToggle('出门前说天气', '需要位置权限：用公里级粗位置查天气，下雨降温提前说',
    () => care.settings().signals.weather,
    async (on) => {
      if (on && !(await requestCarePerm('location'))) {
        say('位置权限没给，查不了你那边的天气；可去系统设置 > 权限里开，其余照常', 'error'); return;
      }
      care.updateSettings({ signals: { weather: on } });
      say(on ? '好，下雨降温我提前说' : '已关，不再报天气', 'ok');
    }),
  careToggle('到家跟我打招呼', '用你设的位置提醒围栏判断到家/出门，不记轨迹',
    () => care.settings().signals.place,
    (on) => {
      care.updateSettings({ signals: { place: on } });
      say(on ? '好，到家出门我招呼你（先在秘书里设好位置提醒）' : '已关', 'ok');
    }),
);
// 暂停/恢复 + 频率账提关怀区顶部（先看到能不能停、今天几次，
// 再往下是分项开关）。暂停走装配层同一通路事件：世代作废在途
// 生成/预约 + 原生预约立即取消；装配层不在场时本地直达原生取消。
const ledgerLine = el('p', 'avatar-picker__ledger');
const pauseBtn = el('button', 'avatar-picker__pause-today m-press-soft');
pauseBtn.type = 'button';
const paintLedger = () => {
  const pid = store.currentAssistant().presetId;
  const gl = greeting.ledger(pid);
  const pl = care.ledger();
  // 两本账拆行（J线 P2）：问候账一行、通知账一行，不挤
  // 一行分号串；静默时段只报一遍——问候账已报则通知账
  // 省静默段，问候关着没报静默时通知账照报。
  const greetLine = formatGreetingLedger(gl);
  const careLine = pl.enabled
    ? formatProactiveLedger(pl, Date.now(), { quiet: !greetLine.includes('静默') })
    : '';
  ledgerLine.textContent = [greetLine, careLine].filter(Boolean).join('\n');
  const paused = gl.pausedToday || pl.pausedToday;
  pauseBtn.textContent = paused ? '恢复今天的主动' : '暂停今天的主动';
  pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
};
pauseBtn.addEventListener('click', async () => {
  const pid = store.currentAssistant().presetId;
  const paused = greeting.ledger(pid).pausedToday || care.ledger().pausedToday;
  const wantPause = !paused;
  // 同步段：先落暂停态+刷 UI（不让用户等原生往返才看到生效）
  const detail = { paused: wantPause, handled: false, resultPromise: null };
  try {
    const ev = new Event('sa:proactive-pause');
    ev.detail = detail;
    (globalThis.window || globalThis).dispatchEvent?.(ev);
  } catch { /* 事件通路不可用走本地直达 */ }
  let result;
  if (detail.handled && detail.resultPromise) {
    paintLedger();
    result = await detail.resultPromise;
  } else {
    // 装配层不在场：本地落盘 + 直达原生预约取消，不等下轮评估
    const g = wantPause ? greeting.pauseToday() : greeting.resumeToday();
    const c = wantPause ? care.pauseToday() : care.resumeToday();
    paintLedger();
    let nativeOk = true;
    // 明日预约保留账时不取消原生（与装配层同口径，I线 P1）
    if (wantPause && !c?.retainedWake) {
      const native = globalThis.Capacitor?.Plugins?.Secretary;
      if (native?.scheduleCare) {
        try { await native.scheduleCare({ fireAt: 0 }); }
        catch { nativeOk = false; }
      }
    }
    result = { ok: g?.ok !== false && c?.ok !== false, nativeOk };
  }
  paintLedger();
  if (!result?.ok) {
    say(wantPause
      ? '暂停没存上（存储可能满了），她今天可能还会主动找你，再点一次试试'
      : '恢复没存上，再点一次试试', 'error');
  } else if (wantPause && result.nativeOk === false) {
    say('今天的主动已暂停，但系统里那条预约没取消成，关掉 App 后可能还会收到一条；打开 App 后会再清', 'error');
  } else {
    say(wantPause ? '好，今天她不再主动找你了，明天自动恢复'
      : '好，今天她又会主动惦记你了', 'ok');
  }
});
paintLedger();
wrap.append(pauseBtn, ledgerLine, careRows);
wrap.append(el('p', 'avatar-picker__hint',
  '进 App 问候、沉默开场、情绪与时段关心默认开（App 内卡片，不发通知，每位好友每天最多 6 次、深夜 23:00–07:00 静默）；主动通知默认关，开启后深夜静默，全好友合计每天最多 3 条（被冷落好友的惦记也算在内，提醒/日程这类要紧事最多多发 2 条）、间隔至少 2 小时，触发时刻带一点随机不踩整点。短信正文永不上传；日程标题会告诉她；天气只用公里级粗位置。'));

  return {
    el: wrap,
    refresh() { for (const paint of togglePaints) paint(); paintLedger(); },
  };
}
