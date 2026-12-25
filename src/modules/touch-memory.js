// touch-memory — 互动记忆（2026-12-25 摸摸接记忆/好感）
// 数据口径：只存手机本地 localStorage（sa_touch_memory_v1），按形象隔离；
// 聚合计数（部位×动作×道具）+ 最近 30 条事件 + 互动好感分；不上传、
// 不进公开仓、不用作训练；私密模式不写（调用方闸门）；清痕可清
// （clearTouchMemory 接清痕链）；聊天/主动/朋友圈只读摘要自然回扣，
// 不逐条复述。道具只记中性名（按摩棒等），露骨尺度走贴贴包本地约定。
export const TOUCH_MEMORY_KEY = 'sa_touch_memory_v1';
const EVENT_CAP = 30;

function loadAll(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(TOUCH_MEMORY_KEY) || 'null');
    if (parsed && typeof parsed === 'object' && parsed.personas) return parsed;
  } catch { /* 脏数据回空 */ }
  return { v: 1, personas: {} };
}
function saveAll(storage, all) {
  try { storage?.setItem(TOUCH_MEMORY_KEY, JSON.stringify(all)); return true; }
  catch { return false; }
}
function entryOf(all, personaId) {
  const id = String(personaId || 'tangtang').slice(0, 32);
  if (!all.personas[id]) {
    all.personas[id] = { total: 0, counts: {}, events: [], affection: 0, lastAt: 0 };
  }
  return all.personas[id];
}

/** 记一次互动事件 {zone,zoneLabel,action,prop,propLabel,tier,combo,at}。
 *  返回 {total, affection, gain}；gain 供好感展示（亲密部位/道具加权）。 */
export function recordTouch(storage, personaId, event = {}) {
  const all = loadAll(storage);
  const e = entryOf(all, personaId);
  const at = Number.isFinite(event.at) ? event.at : Date.now();
  const zone = String(event.zone || '').slice(0, 24);
  const action = String(event.action || '').slice(0, 8);
  const prop = String(event.prop || 'none').slice(0, 24);
  if (!zone || !action) return { total: e.total, affection: e.affection, gain: 0 };
  const key = `${zone}:${action}${prop !== 'none' ? ':' + prop : ''}`;
  e.counts[key] = (e.counts[key] || 0) + 1;
  e.total += 1;
  e.lastAt = at;
  e.events = [...e.events, {
    zone, zoneLabel: String(event.zoneLabel || zone).slice(0, 12),
    action, prop, propLabel: String(event.propLabel || '').slice(0, 12),
    tier: Math.max(0, Math.min(2, event.tier || 0)), at,
  }].slice(-EVENT_CAP);
  const gain = (1 + (event.tier || 0)) * (action === '亲' || action === '抱' ? 1.5 : 1)
    * (prop !== 'none' ? 1.5 : 1);
  e.affection = Math.round((e.affection + gain) * 10) / 10;
  saveAll(storage, all);
  return { total: e.total, affection: e.affection, gain };
}

export function touchStats(storage, personaId) {
  const e = loadAll(storage).personas[String(personaId || 'tangtang').slice(0, 32)];
  if (!e) return { total: 0, affection: 0, lastAt: 0, top: [], recent: [] };
  const top = Object.entries(e.counts || {})
    .sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([key, n]) => ({ key, n }));
  return { total: e.total || 0, affection: e.affection || 0, lastAt: e.lastAt || 0, top, recent: e.events || [] };
}

function agoText(at, now) {
  const mins = Math.max(0, Math.round((now - at) / 60000));
  if (mins < 2) return '刚刚';
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  return `${Math.round(hours / 24)}天前`;
}

/** 聊天注入摘要：最近一次 + 最常互动 + 总量好感，她能回扣不复述清单。 */
export function touchSummary(storage, personaId, now = Date.now()) {
  const s = touchStats(storage, personaId);
  if (!s.total || !s.recent.length) return '';
  const last = s.recent[s.recent.length - 1];
  const lastText = `${agoText(last.at, now)}他在互动页${last.propLabel ? `用${last.propLabel}` : ''}${last.action}了你的${last.zoneLabel}`;
  const topText = s.top.length
    ? `你们互动里最常的是${s.top.map(t => {
      const [zone, action, prop] = t.key.split(':');
      const ev = [...s.recent].reverse().find(r => r.zone === zone && r.action === action);
      return `${action}${ev?.zoneLabel || zone}${prop ? '（带道具）' : ''}×${t.n}`;
    }).join('、')}` : '';
  return `互动记忆（本地记录，自然回扣别逐条复述）：${lastText}。${topText}。累计互动${s.total}次，互动好感${s.affection}。他问起刚才/最近的互动时据此如实回答，说对部位和动作。`;
}

/** 主动/朋友圈钩子：72h 内有互动才给，文案只报事实。 */
export function touchHook(storage, personaId, now = Date.now()) {
  const s = touchStats(storage, personaId);
  if (!s.total || !s.recent.length || now - s.lastAt > 72 * 3600e3) return null;
  const last = s.recent[s.recent.length - 1];
  return {
    text: `${agoText(last.at, now)}他${last.propLabel ? `用${last.propLabel}` : ''}${last.action}了你的${last.zoneLabel}，你还记着那一下的感觉`,
    key: `touch:${last.at}`, kind: 'touch',
  };
}

export function clearTouchMemory(storage, personaId) {
  if (!personaId) { try { storage?.removeItem(TOUCH_MEMORY_KEY); } catch { /* 同上 */ } return; }
  const all = loadAll(storage);
  delete all.personas[String(personaId).slice(0, 32)];
  saveAll(storage, all);
}
