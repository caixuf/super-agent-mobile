// companion-settings — 陪伴/主动惦记开关（屏 29，线 D 抽共享）。
// 好友页与设置「陪伴设置」页共用一份：开关真源 greeting/proactive
// 模块，两个入口读同一账；refresh() 在进页时重画，防双入口状态漂移。
// 类名沿用 avatar-picker__care-*（既有测试/CSS 钉子不漂移）。
import { el } from './primitives.js';
import { createProactive } from '../modules/proactive.js';
import { createGreeting, humanTime, readTtsMode } from '../modules/greeting.js';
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
const careToggle = (label, sub, get, set,
  { dependsOn = null, master = false, indent = true } = {}) => {
  const row = el('button', 'avatar-picker__care-row m-press-soft');
  row.type = 'button';
  row.setAttribute('role', 'switch');
  // 总闸显形（R4 UI）：总闸行加粗、同组子行缩进，层级一眼分清；
  // 吃醋等独立行不缩进。「她能知道的」总闸不在组内（R5 体验）：
  // 子行不缩进假装父级在组内，依赖关系只在组头一句说清。
  if (master) row.classList.add('avatar-picker__care-row--master');
  if (dependsOn && indent) row.classList.add('avatar-picker__care-row--child');
  const paint = () => {
    row.setAttribute('aria-checked', get() ? 'true' : 'false');
    // 依赖型开关：主开关关着就置灰，不让用户拨了没效果靠读小字。
    const off = dependsOn ? !dependsOn() : false;
    row.disabled = off;
    row.classList.toggle('avatar-picker__care-row--disabled', off);
  };
  row.append(el('span', 'avatar-picker__care-text',
    ''), el('span', 'avatar-picker__care-switch'));
  row.firstChild.append(el('b', '', label), el('small', '', sub));
  row.addEventListener('click', async () => {
    await set(!get());
    for (const p of togglePaints) p();
    paintLedger(); // 总闸开关后账本即时重画，不报过时的下次
  });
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
// 禁用原因只在组头说一遍（R5 体验）：默认态不再 10 行子开关
// 每行复读同一句；子行只留缩进+灰轨+可读小字。
const groupHint = (dependsOn, text) => {
  const hint = el('p', 'avatar-picker__care-group-hint', text);
  const paint = () => { hint.hidden = !!dependsOn(); };
  paint();
  togglePaints.push(paint);
  return hint;
};
// 暂停层是否压着（R5 体验）：开总闸的反馈先查它，压着就不许
// 报「她会惦记你了」与账本当面打架。
const pausedNow = () => {
  try {
    return !!(greeting.ledger(store.currentAssistant().presetId).pausedToday
      || care.ledger().pausedToday);
  } catch { return false; }
};
const PAUSED_SAY = '开关开了，但今天已暂停，明天恢复；想今天就来点上面「恢复今天的主动」';
// 主动惦记节奏现读真值（R6 体验）：插件改过 cap/间隔后与通知页
// 同账，不写死 3 条/2 小时。读不到返回空，文案不编数字。
const carePace = () => {
  try {
    const cs = care.settings();
    if (!Number.isFinite(cs.dailyCap) || !Number.isFinite(cs.minGapMs)) return null;
    const gapH = cs.minGapMs / 3600000;
    const gap = gapH >= 1
      ? `${Number.isInteger(gapH) ? gapH : gapH.toFixed(1)} 小时`
      : `${Math.round(cs.minGapMs / 60000)} 分钟`;
    return { cap: cs.dailyCap, gap };
  } catch { return null; }
};
// 设计稿 v2 屏4：分组灰标题 + 节奏行（晚安/早安普通列表行，
// 右值是真静默时段；晚安点按走 onGoodnight，设置页底部入口已删）。
const groupTitle = (text, anchor = '') => {
  const h = el('h3', 'settings__group-title settings__group-title--in', text);
  if (anchor) h.dataset.companionGroup = anchor;
  return h;
};
const rhythmRow = (label, sub, valueText, onClick) => {
  const row = el('button', 'avatar-picker__care-row companion-settings__rhythm m-press-soft');
  row.type = 'button';
  const tx = el('span', 'avatar-picker__care-text');
  tx.append(el('b', '', label), el('small', '', sub));
  const val = el('span', 'settings__entry-value', valueText);
  row.append(tx, val);
  row.addEventListener('click', onClick);
  return { row, val };
};
// 晚安行语义诚实（体验席阻塞）：它不是时间选择器，点按就回聊天
// 发一句「晚安」——右值明说「点按发送」，不挂伪装的时间/›。
// 早安与「进 App 主动问候」是同一状态，只留下面一个真开关。
const goodnightRow = rhythmRow('晚安招呼', '回聊天跟她道晚安', '点按发送', () => {
  if (typeof onGoodnight === 'function') onGoodnight();
  else say('回聊天跟她说晚安，她会陪你收尾今天', 'ok');
});
careRows.append(
  groupTitle('节奏'), goodnightRow.row,
  groupTitle('主动招呼', 'greeting'),
  careToggle('进 App 主动问候', '打开 App 她先开口，早上也一样',
    () => greeting.settings().enabled,
    (on) => {
      greeting.updateSettings({ enabled: on });
      say(on
        ? (pausedNow() ? PAUSED_SAY : '好，进 App 她会先跟你打招呼')
        : '已关，进 App 她不再主动问候', 'ok');
    }, { master: true }),
  groupHint(() => greeting.settings().enabled,
    '下面几项要先打开「进 App 主动问候」才能调'),
  careToggle('沉默时她先开口', '25 分钟没说话她先开口，越聊越惦记，深夜静默',
    () => greeting.settings().silence,
    (on) => {
      greeting.updateSettings({ silence: on });
      say(on ? '好，冷场了她会先开口' : '已关，沉默时她不再主动开口', 'ok');
    }, { dependsOn: () => greeting.settings().enabled }),
  careToggle('情绪高点她先开口', '在 App 里主动跟你说一句',
    () => greeting.settings().emotion,
    (on) => {
      greeting.updateSettings({ emotion: on });
      say(on ? '好，她情绪上来会主动找你' : '已关，她不再因情绪主动开口', 'ok');
    }, { dependsOn: () => greeting.settings().enabled }),
  careToggle('饭点下班她先开口', '在 App 里关心一句',
    () => greeting.settings().timeContext,
    (on) => {
      greeting.updateSettings({ timeContext: on });
      say(on ? '好，到饭点下班她会惦记你' : '已关，不再按时段主动关心', 'ok');
    }, { dependsOn: () => greeting.settings().enabled }),
  careToggle('主动开口时出声', '打开先试听一句；手动档只出文字',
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
    }, { dependsOn: () => greeting.settings().enabled }),
  careToggle('吃醋联动', '独立聊天线；你去找别人她可能吃醋',
    () => loadJealousy(localStorage).enabled,
    (on) => {
      saveJealousy(localStorage, on);
      say(on ? '吃醋联动开啦，她们会互相惦记' : '已关，各聊各的互不打扰', 'ok');
    }),
  groupTitle('主动惦记', 'proactive'),
  careToggle('让她主动惦记我', '久未聊、提醒、日程时轻轻叫你',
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
      const pace = carePace();
      say(on
        ? (pausedNow() ? PAUSED_SAY
          : `好，她会惦记你了：深夜静默${pace ? `、每天最多 ${pace.cap} 条` : ''}`)
        : '已关，她不会主动打扰', 'ok');
    }, { master: true }),
  groupHint(() => care.settings().enabled,
    '下面几项要先打开「让她主动惦记我」才能调'),
  careToggle('被冷落的她也会惦记你', '12 小时没聊的好友偶尔找你，共用上限',
    () => care.settings().haremIdle,
    (on) => {
      care.updateSettings({ haremIdle: on });
      say(on ? '好，被冷落的她久了也会惦记你（共用每天上限）' : '已关，只有正在聊的好友会主动找你', 'ok');
    },
    { dependsOn: () => care.settings().enabled }),
  careToggle('久未聊想念', '8 小时没聊问候一句，越聊越早惦记',
    () => care.settings().signals.idle,
    (on) => care.updateSettings({ signals: { idle: on } }),
    { dependsOn: () => care.settings().enabled }),
  careToggle('提醒与任务报信', '提醒到点、后台任务办完时报信',
    () => care.settings().signals.reminder && care.settings().signals.task,
    (on) => care.updateSettings({ signals: { reminder: on, task: on } }),
    { dependsOn: () => care.settings().enabled }),
  careToggle('深夜催睡', '22:30 后还聊着时催你休息',
    () => care.settings().signals['late-night'],
    (on) => care.updateSettings({ signals: { 'late-night': on } }),
    { dependsOn: () => care.settings().enabled }),
  careToggle('情绪高点发系统通知', '不在 App 里时，弹一条通知找你',
    () => care.settings().signals.emotion,
    (on) => care.updateSettings({ signals: { emotion: on } }),
    { dependsOn: () => care.settings().enabled }),
  careToggle('饭点下班发系统通知', '不在 App 里时，饭点下班弹通知',
    () => care.settings().signals['time-context'],
    (on) => care.updateSettings({ signals: { 'time-context': on } }),
    { dependsOn: () => care.settings().enabled }),
  ...(moments ? [
    groupTitle('朋友圈'),
    careToggle('她自己发朋友圈', '她自己记录日常发动态',
      () => moments.snapshot().auto,
      (on) => { moments.setAuto(on); say(on ? '好，她会自己发动态了' : '关啦，她不会自己发动态了', 'ok'); }),
    careToggle('朋友圈场景配图', '关掉就用预设图，不花钱',
      () => moments.snapshot().sceneImage !== false,
      (on) => { moments.setSceneImage?.(on); say(on ? '场景生图开啦' : '场景生图关啦，配图用预设图', 'ok'); }),
  ] : []),
  // 本地情境四路：逐项开关，开启时才申请对应权限；拒绝明说降级。
  groupTitle('她能知道的'),
  groupHint(() => care.settings().enabled,
    '这组跟着「让她主动惦记我」走，先打开它才能调'),
  careToggle('知道我的日程', '提前预告下一场日程',
    () => care.settings().signals.calendar,
    async (on) => {
      if (on && !(await requestCarePerm('calendar'))) {
        say('日历权限没给，她看不到日程；可去系统设置 > 权限里开，其余照常', 'error'); return;
      }
      care.updateSettings({ signals: { calendar: on } });
      say(on ? '好，下一场日程会提前叫你' : '已关，她不再看日程', 'ok');
    },
    { dependsOn: () => care.settings().enabled, indent: false }),
  careToggle('帮我留意重要短信', '快递、账单短信提醒你看，正文不上传',
    () => care.settings().signals.sms,
    async (on) => {
      if (on && !(await requestCarePerm('sms'))) {
        say('短信权限没给，她不会读短信；可去系统设置 > 权限里开，其余照常', 'error'); return;
      }
      care.updateSettings({ signals: { sms: on } });
      say(on ? '好，有快递或重要短信我提醒你' : '已关，她不再看短信', 'ok');
    },
    { dependsOn: () => care.settings().enabled, indent: false }),
  careToggle('出门前说天气', '下雨降温提前说，只用粗位置',
    () => care.settings().signals.weather,
    async (on) => {
      if (on && !(await requestCarePerm('location'))) {
        say('位置权限没给，查不了你那边的天气；可去系统设置 > 权限里开，其余照常', 'error'); return;
      }
      care.updateSettings({ signals: { weather: on } });
      say(on ? '好，下雨降温我提前说' : '已关，不再报天气', 'ok');
    },
    { dependsOn: () => care.settings().enabled, indent: false }),
  careToggle('到家跟我打招呼', '判断到家/出门，不记轨迹',
    () => care.settings().signals.place,
    (on) => {
      care.updateSettings({ signals: { place: on } });
      say(on ? '好，到家出门我招呼你（先在秘书里设好位置提醒）' : '已关', 'ok');
    },
    { dependsOn: () => care.settings().enabled, indent: false }),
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
  // 账本收成一句人话（R3 UI）：今天几次+下次+深夜不打扰，
  // 不再两行调度账；静默时段只报一遍。
  const quiet = `深夜 ${String(gl.quietStart).padStart(2, '0')}:00–${String(gl.quietEnd).padStart(2, '0')}:00 不打扰`;
  const nextAt = [gl.enabled ? gl.nextEarliestAt : null,
    pl.enabled ? pl.nextEarliestAt : null]
    .filter((t) => Number.isFinite(t)).sort((a, b) => a - b)[0];
  const next = nextAt === undefined ? ''
    : nextAt <= Date.now() + 5 * 60000 ? '现在就可能找你'
      : `下次最早${humanTime(nextAt, Date.now())} 找你`;
  let line;
  if (!gl.enabled && !pl.enabled) {
    // 两总闸都关：暂停与否都不影响今天，账本只说这一句真话
    line = '她不会主动找你，想聊时你先开口就行。';
  } else if (gl.pausedToday || pl.pausedToday) {
    line = `今天已暂停主动，明天 ${String(gl.quietEnd).padStart(2, '0')}:00 后恢复。`;
  } else if (gl.enabled && pl.enabled) {
    const today = gl.countToday > 0
      ? `今天她主动找过你 ${gl.countToday} 次` : '今天她还没主动找你';
    const sent = pl.sentToday > 0 ? `发过 ${pl.sentToday} 条通知` : '还没发过通知';
    line = `${today}、${sent}${next ? `，${next}` : ''}，${quiet}。`;
  } else if (gl.enabled) {
    const today = gl.countToday > 0
      ? `今天她主动找过你 ${gl.countToday} 次` : '今天她还没主动找你';
    line = `${today}${next ? `，${next}` : ''}，${quiet}。`;
  } else if (pl.enabled) {
    const sent = pl.sentToday > 0
      ? `主动通知今天发了 ${pl.sentToday} 条` : '主动通知开着，今天还没发';
    line = `${sent}${next ? `，${next}` : ''}，${quiet}。`;
  } else {
    line = '她不会主动找你，想聊时你先开口就行。';
  }
  ledgerLine.textContent = line;
  const paused = gl.pausedToday || pl.pausedToday;
  // 两总闸都关时暂停是假动作（R4 体验）：藏钮，不埋「开了总闸
  // 还被暂停层压着」的雷；任一总闸开着才给暂停/恢复。
  pauseBtn.hidden = !gl.enabled && !pl.enabled;
  // 暂停钮明说管哪一套（问候+通知），不靠猜（R3）
  pauseBtn.textContent = paused
    ? '恢复今天的主动（问候和通知）' : '暂停今天的主动（问候和通知）';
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
  } else if (wantPause) {
    say('好，今天她不再主动找你了，明天自动恢复', 'ok');
  } else {
    // 恢复文案说真话（R4 体验）：总闸关着就不许报「又会惦记你」
    const anyMaster = greeting.settings().enabled || care.settings().enabled;
    say(anyMaster ? '好，今天她又会主动惦记你了'
      : '已恢复，但主动开关还关着，她不会主动找你', 'ok');
  }
});
// 分组卡下圆角（R3 UI）：每组最后一行打标，CSS 给下圆角
{
  const kids = [...careRows.children];
  kids.forEach((node, i) => {
    const nextNode = kids[i + 1];
    if (node.classList?.contains('avatar-picker__care-row')
      && (!nextNode || nextNode.classList?.contains('settings__group-title'))) {
      node.classList.add('avatar-picker__care-row--group-end');
    }
  });
}
paintLedger();
wrap.append(pauseBtn, ledgerLine, careRows);
const paceHint = el('p', 'avatar-picker__hint', '');
const paintPaceHint = () => {
  const pace = carePace();
  paceHint.textContent = pace
    ? `主动惦记每天最多 ${pace.cap} 条，间隔至少 ${pace.gap}。`
    : '主动惦记有每天上限和间隔，深夜静默。';
};
paintPaceHint();
wrap.append(paceHint);

  return {
    el: wrap,
    refresh() { for (const paint of togglePaints) paint(); paintLedger(); paintPaceHint(); },
    // 通知页指路直达分组（R4 体验）：滚到组标题，不让用户翻页找
    scrollToGroup(anchor) {
      const target = wrap.querySelector(`[data-companion-group="${anchor}"]`);
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'start' });
      }
      return !!target;
    },
  };
}
