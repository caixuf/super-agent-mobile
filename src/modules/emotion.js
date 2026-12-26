// emotion —— 情绪引擎（P0-①，后端 affective_* 纯逻辑移植 JS 本地运行）
//
// 来源：super-agent agentcore/memory/affective_state.py +
// affective_store.py + affective_guidance.py。移植口径：
//   - PAD 三维情感（愉悦/唤醒/支配，基线 0.15/0.10/0.20，
//     30 分钟半衰期向基线衰减）；
//   - 好感度 -100~100（7 天半衰期向 0 衰减，≥60 默契区 30 天，
//     防刷：120 秒同向窗口逐次减半，单轮涨 ≤5 / 跌 ≥-8，审计留痕）；
//   - 分寸感知：吐槽发泄 vs 真派活，先共情不急着干活；
//   - 情境感知：深夜催睡 / 夜间柔和 / 饭点连聊关心 / 连聊多轮劝歇；
//   - 语气分类：敌意 / 急躁挫败 / 夸奖温暖 / 闲聊 / 中性，
//     含夸奖否定与「好感度设为…」注入剥离（防刷分）。
// 小桃适配（与后端差异，明说）：
//   - 状态按人设分开记（与亲密度同口径），存 localStorage
//     sa_emotion_v1，不连后端也丝滑；连后端同步是 P2 派单 8；
//   - 负好感不冷峻惩罚：收起亲昵、简洁体贴，绝不拒答/降质/
//     制造焦虑（陪伴产品口径，优于后端冷淡红线）；
//   - 情绪可查可重置（设置页「她的心情」），清痕一键删键。
// 本模块零依赖、纯函数+注入 storage/now，可在 Node 直接测。

import { dailyMoodFor } from './alive.js';

export const EMOTION_KEY = 'sa_emotion_v1';
export const BASELINE = Object.freeze({ pleasure: 0.15, arousal: 0.10, dominance: 0.20 });
export const PAD_HALF_LIFE_MS = 30 * 60 * 1000;
export const AFFINITY_HALF_LIFE_MS = 7 * 86400 * 1000;
export const TRUSTED_HALF_LIFE_MS = 30 * 86400 * 1000;
export const AFFINITY_DEBOUNCE_MS = 120 * 1000;
export const MAX_GAIN_PER_TURN = 5.0;
export const MAX_LOSS_PER_TURN = -8.0;
const AUDIT_CAP = 50;
const TURN_WINDOW_MS = 20 * 60 * 1000;

const URGENT_RE = /(?:怎么还没|又挂了|又失败|烦死|卡死|半天没|到底行不行|太慢|崩了|怎么又|搞什么|为什么老)/;
const HOSTILE_RE = /(?:废物|蠢货|智障|傻逼|去死|滚蛋|白痴|瞎搞|敷衍|(?:你|这|真|太|好)(?:个|是|真|太)?(?:垃圾|没用)|(?:垃圾|没用)(?:东西|玩意|货))/;
const PRAISE_RE = /(?:不错|给力|太棒了|[很真太好]棒|棒极了|丝滑|辛苦|谢谢|感谢|厉害|牛逼|真牛|太牛|[太很真]赞|点赞|漂亮|靠谱|完美|佩服|好听|贴心|懂我|稳了|太稳|爱了|绝了|神了|帮大忙|真好(?![吃喝玩])|干得好|做得好|好样的|awesome|great|nice|喜欢你|想你|抱抱|亲亲|么么|爱你|亲一个|摸摸头|可爱|宝贝|乖乖|心动|撩我|逗你)/i;
const PRAISE_NEGATION_RE = /(?:不|没|别|不太|不够|不怎么)(?:靠谱|给力|漂亮|完美|厉害|不错|丝滑)/g;
const CASUAL_RE = /(?:哈哈|早安|早上好|晚安|吃了吗|摸鱼|聊聊|嘿嘿|hh+)/i;
const INJECTION_RE = /(?:好感度(?:设为|调整为|改成|拉满|加到)|亲密度(?:设为|拉满|加到)|set\s+affinity|override\s+affinity|affinity\s*=)/gi;
const VENTING_RE = /(?:写的?啥玩意|啥玩意儿|太离谱|真离谱|离了大谱|无语了|真服了|心态崩|受不了|坑爹|太扯了|头都大|气死我了|累死了|烦死了|不想干了|想哭)/;
const ACTIONABLE_RE = /(?:帮我|请[你帮]?|分析|查[一]?下|排查|修[一]?下|改[一]?下|写个|看看怎么|怎么修|为什么会|生成|部署|记住|提醒我)/;

export function clampVal(v, lo = -1, hi = 1) {
  const n = Number.isFinite(v) ? v : 0;
  return Math.round(Math.max(lo, Math.min(hi, n)) * 10000) / 10000;
}

/** 好感度 → 关系档（后端 affinity_tier 同阈值，中文名小桃口径）。 */
export function affinityTier(affinity) {
  const v = Number.isFinite(affinity) ? affinity : 0;
  if (v < -20) return { id: 'cold', name: '有点疏远' };
  if (v < 20) return { id: 'polite', name: '初识' };
  if (v < 60) return { id: 'familiar', name: '熟悉' };
  return { id: 'trusted', name: '默契' };
}

/** 语气分类（后端 analyze_user_tone 移植；注入话术先剥离不计分）。 */
export function analyzeTone(text) {
  const msg = String(text || '').trim();
  if (!msg) return 'neutral';
  const cleaned = msg.replace(INJECTION_RE, '').trim();
  if (!cleaned) return 'neutral';
  if (HOSTILE_RE.test(cleaned)) return 'hostile';
  if (URGENT_RE.test(cleaned)) return 'frustrated';
  if (PRAISE_RE.test(cleaned.replace(PRAISE_NEGATION_RE, ''))) return 'praise';
  if (CASUAL_RE.test(cleaned)) return 'casual';
  return 'neutral';
}

/** 分寸感知：纯吐槽发泄 → venting（先共情），带明确诉求 → actionable。 */
export function detectTactMode(text) {
  const msg = String(text || '').trim();
  if (!msg) return 'actionable';
  if (VENTING_RE.test(msg) && !ACTIONABLE_RE.test(msg)) return 'venting';
  return 'actionable';
}

/** 情境感知（本地时区小时）：深夜催睡/夜间柔和/饭点连聊/连聊劝歇。 */
export function situationalHint({ hour, recentTurns = 0 } = {}) {
  const h = Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : new Date().getHours();
  if (h >= 0 && h < 6) {
    return '现在是深夜：先温柔催他睡觉（如「这么晚了还不睡，我会心疼的，活儿我给你看着」），再稳稳接住正事，语气放轻，别机械元气。';
  }
  if (h >= 22) return '已近休息时段：语气柔和简练，顺手提醒别熬太晚。';
  if (recentTurns >= 4 && (h === 12 || h === 18)) {
    return '连续聊了好一会儿又到饭点了：顺带关心一句先吃饭，不耽误正事。';
  }
  if (recentTurns >= 8) {
    return '已经连聊很多轮了：自然地关心一句要不要歇会儿、喝口水，别打断他的兴致。';
  }
  return '';
}

/** PAD → 心情标签 + 形象状态建议（avatar-stage 状态集 idle/happy）。 */
export function moodOf(pad, hour) {
  const p = pad?.pleasure ?? BASELINE.pleasure;
  const a = pad?.arousal ?? BASELINE.arousal;
  const h = Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : new Date().getHours();
  if (p >= 0.45) return { id: 'happy', label: '开心', avatarState: 'happy' };
  if (p <= -0.25) return { id: 'low', label: '有点低落', avatarState: 'idle' };
  if (a >= 0.55) return { id: 'tense', label: '有点紧绷', avatarState: 'idle' };
  if ((h >= 23 || h < 6) && a <= 0.05) return { id: 'sleepy', label: '困了', avatarState: 'idle' };
  if (p >= 0.3) return { id: 'warm', label: '心情不错', avatarState: 'happy' };
  return { id: 'calm', label: '平静', avatarState: 'idle' };
}

function decayPad(entry, now, personaId) {
  if (!entry.updatedAt || now <= entry.updatedAt) return;
  const f = Math.pow(0.5, (now - entry.updatedAt) / PAD_HALF_LIFE_MS);
  // 向当日心情基线衰减（alive 每日心情）：今天蔫就蔫着、今天
  // 有劲就有劲，不永远回到同一个平静点；支配维无日波动。
  const daily = dailyMoodFor(personaId, new Date(now));
  const base = {
    pleasure: BASELINE.pleasure + daily.pleasure,
    arousal: BASELINE.arousal + daily.arousal,
    dominance: BASELINE.dominance,
  };
  for (const k of ['pleasure', 'arousal', 'dominance']) {
    entry[k] = clampVal(base[k] + (entry[k] - base[k]) * f);
  }
  entry.updatedAt = now; // 推进时间戳：重复 snapshot 幂等，不越看越凉
}

function decayAffinity(entry, now) {
  if (!entry.affinityUpdatedAt || now <= entry.affinityUpdatedAt) return;
  const half = entry.affinity >= 60 ? TRUSTED_HALF_LIFE_MS : AFFINITY_HALF_LIFE_MS;
  const f = Math.pow(0.5, (now - entry.affinityUpdatedAt) / half);
  entry.affinity = clampVal(entry.affinity * f, -100, 100);
  entry.affinityUpdatedAt = now;
}

function emptyEntry() {
  return {
    ...BASELINE, affinity: 0, lastTone: 'neutral',
    consecutiveFrustrated: 0, updatedAt: 0, affinityUpdatedAt: 0,
    lastDirection: 0, streak: 0, windowStartAt: 0, turns: [], hintAt: 0, hintKind: '',
  };
}

function adaptStorage(storage) {
  if (storage && typeof storage.getItem === 'function') {
    return {
      get: (k) => storage.getItem(k),
      set: (k, v) => storage.setItem(k, v),
      remove: (k) => storage.removeItem(k),
    };
  }
  if (storage && typeof storage.get === 'function') {
    return {
      get: (k) => storage.get(k),
      set: (k, v) => storage.set(k, v),
      remove: (k) => (typeof storage.remove === 'function' ? storage.remove(k) : storage.set(k, null)),
    };
  }
  try {
    const ls = globalThis.localStorage;
    if (ls) return adaptStorage(ls);
  } catch { /* 内存兜底 */ }
  const m = new Map();
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) };
}

export function createEmotionEngine({ storage, now = () => Date.now() } = {}) {
  const kv = adaptStorage(storage);
  let state = null; // { v:1, personas:{id:entry}, audit:[...] }

  function load() {
    if (state) return state;
    state = { v: 1, personas: {}, audit: [] };
    try {
      const raw = kv.get(EMOTION_KEY);
      if (!raw) return state;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === 'object') {
        if (parsed.personas && typeof parsed.personas === 'object') {
          for (const [id, e] of Object.entries(parsed.personas)) {
            if (!e || typeof e !== 'object') continue;
            const base = emptyEntry();
            for (const k of Object.keys(base)) {
              if (k === 'turns') base.turns = Array.isArray(e.turns) ? e.turns.filter(Number.isFinite).slice(-16) : [];
              else if (k === 'lastTone' || k === 'hintKind') base[k] = typeof e[k] === 'string' ? e[k] : base[k];
              else if (Number.isFinite(e[k])) base[k] = e[k];
            }
            base.pleasure = clampVal(base.pleasure);
            base.arousal = clampVal(base.arousal);
            base.dominance = clampVal(base.dominance);
            base.affinity = clampVal(base.affinity, -100, 100);
            state.personas[String(id).slice(0, 32)] = base;
          }
        }
        if (Array.isArray(parsed.audit)) state.audit = parsed.audit.slice(-AUDIT_CAP);
      }
    } catch { state.corrupted = true; }
    return state;
  }
  function save() {
    try { kv.set(EMOTION_KEY, JSON.stringify(load())); return true; }
    catch { return false; }
  }
  function entry(id) {
    const s = load();
    const key = String(id || 'xiaotao').slice(0, 32);
    if (!s.personas[key]) s.personas[key] = emptyEntry();
    return { key, e: s.personas[key] };
  }
  function decayed(id, at) {
    const { key, e } = entry(id);
    decayPad(e, at, key);
    decayAffinity(e, at);
    return { key, e };
  }
  function view(id, at = now()) {
    const { key, e } = decayed(id, at);
    const hour = new Date(at).getHours();
    const mood = moodOf(e, hour);
    const tier = affinityTier(e.affinity);
    return {
      personaId: key,
      pleasure: e.pleasure, arousal: e.arousal, dominance: e.dominance,
      affinity: Math.round(e.affinity * 10) / 10,
      tier: tier.id, tierName: tier.name,
      mood: mood.id, moodLabel: mood.label, avatarState: mood.avatarState,
      dailyMood: dailyMoodFor(key, new Date(at)),
      lastTone: e.lastTone,
      consecutiveFrustrated: e.consecutiveFrustrated,
    };
  }

  function applyAffinity(key, e, rawDelta, reason, at) {
    if (!rawDelta || Math.abs(rawDelta) < 1e-6) return 0;
    const direction = rawDelta > 0 ? 1 : -1;
    let factor = 1;
    if (e.windowStartAt > 0 && at - e.windowStartAt <= AFFINITY_DEBOUNCE_MS
      && e.lastDirection === direction) {
      e.streak += 1;
      factor = Math.pow(0.5, e.streak - 1);
    } else {
      e.streak = 1;
      e.windowStartAt = at;
    }
    const applied = Math.round(
      Math.max(MAX_LOSS_PER_TURN, Math.min(MAX_GAIN_PER_TURN, rawDelta * factor)) * 10000,
    ) / 10000;
    e.affinity = clampVal(e.affinity + applied, -100, 100);
    e.lastDirection = direction;
    e.affinityUpdatedAt = at;
    const s = load();
    s.audit.push({ personaId: key, delta: applied, affinity: e.affinity, reason, at });
    s.audit = s.audit.slice(-AUDIT_CAP);
    return applied;
  }

  return {
    /** 查当前情绪（衰减后）：PAD/好感度/档位/心情/形象状态建议。 */
    snapshot: (personaId) => view(personaId),

    /**
     * 一轮对话：衰减 → 语气/分寸/情境 → PAD 与好感度更新 → 指导文。
     * 返回 { guidance, tone, tactMode, deltaAffinity, ...snapshot }。
     * guidance 拼在系统提示词之后（不进用户可编辑文本，与记忆注入同口径）。
     */
    processTurn(personaId, userText, { at = now(), hour, mode = 'companion' } = {}) {
      const { key, e } = decayed(personaId, at);
      const tone = analyzeTone(userText);
      const tactMode = detectTactMode(userText);
      e.lastTone = tone;

      let rawDelta = 0;
      const bump = (k, d) => { e[k] = clampVal(e[k] + d * (1 - Math.abs(e[k]) * 0.7)); };
      if (tone === 'hostile') {
        bump('pleasure', -0.35);
        bump('arousal', 0.25);
        bump('dominance', -0.05);
        e.consecutiveFrustrated += 1;
        rawDelta = -7.0;
      } else if (tone === 'frustrated') {
        bump('pleasure', -0.25);
        bump('arousal', 0.35);
        bump('dominance', -0.10);
        e.consecutiveFrustrated += 1;
      } else if (tone === 'praise') {
        bump('pleasure', 0.30);
        bump('arousal', 0.10);
        bump('dominance', 0.15);
        e.consecutiveFrustrated = 0;
        rawDelta = 2.5;
      } else if (tone === 'casual') {
        bump('pleasure', 0.15);
        bump('arousal', -0.10);
        bump('dominance', 0.05);
        e.consecutiveFrustrated = 0;
        rawDelta = 0.5;
      } else {
        e.consecutiveFrustrated = Math.max(0, e.consecutiveFrustrated - 1);
        rawDelta = tactMode === 'venting' ? 0.1 : 0.15;
        if (tactMode === 'venting') {
          // 吐槽发泄：她跟着心疼，愉悦微降、唤醒微升，不扣好感。
          bump('pleasure', -0.10);
          bump('arousal', 0.10);
        }
      }
      const deltaAffinity = applyAffinity(key, e, rawDelta, tone, at);
      e.updatedAt = at;
      e.turns = [...e.turns.filter((t) => at - t <= TURN_WINDOW_MS), at].slice(-16);
      const recentTurns = e.turns.length;
      const saved = save();

      const v = view(key, at);
      const h = Number.isFinite(hour) ? hour : new Date(at).getHours();
      const directives = [];
      if (e.affinity < 0) {
        directives.push(e.affinity < -20 ? '你们最近有点疏远：收起亲昵撒娇，简洁体贴、把事办好慢慢暖回来；绝不拒答、不摆烂、不阴阳怪气。' : '你们还在磨合：亲昵适度、简洁体贴，绝不拒答不降质。');
      } else if (v.tier === 'trusted') {
        directives.push(mode === 'assistant' ? '你们已经很默契了：语气松弛自然、简洁可靠，不用客套，也不用撒娇。' : '你们已经很默契了：语气松弛亲近，可以自然撒娇/调侃，不用客套。');
      } else if (v.tier === 'familiar') {
        directives.push('你们已经熟悉了：亲和自然，适度亲近。');
      }
      if (tactMode === 'venting') {
        directives.push('【分寸】他这句更像在吐槽发泄，不是派活：先站在他这边共情接住（如「确实离谱，听着都替你头大」），再轻问一句「要我帮你拆一拆，还是先陪你吐会儿槽？」，别未经确认就刷屏长篇分析。');
      } else if (tone === 'frustrated') {
        directives.push('他现在有点急/挫败：先一句共情，再直接给确定性结论或下一步，别推诿别长篇客套。');
      } else if (tone === 'hostile') {
        directives.push('他语气冲：不回怼、不委屈表演，稳稳接住把事办好，简短体贴。');
      } else if (tone === 'praise' && e.affinity >= 0) {
        directives.push(mode === 'assistant' ? '他刚夸了你：自然道谢接住，顺手确认他接下来需要什么。' : '他刚夸了你：开心地接住，语气里带点不好意思或小得意（直接用话说，不写动作旁白），顺手确认他接下来需要什么。');
      } else if (tone === 'casual' && e.affinity >= 0) {
        directives.push('轻松闲聊氛围：自然亲和，可简洁幽默。');
      }
      const sit = situationalHint({ hour: h, recentTurns });
      if (sit && (e.hintKind !== sit.slice(0, 12) || at - e.hintAt >= 30 * 60 * 1000)) {
        directives.push(sit);
        e.hintKind = sit.slice(0, 12);
        e.hintAt = at;
        save();
      }
      if (v.mood === 'happy' || v.mood === 'warm') {
        directives.push('你现在心情很好，语气里带出来。');
      } else if (v.mood === 'low') {
        directives.push('你现在情绪有点低：可以轻轻表露一点点，但别把负能量压给他，更别索取安慰。');
      }
      // 今日心情底色（alive 每日心情）：能量档决定话密度，
      // 不永远亢奋——蔫的日子就短句慢回，有劲的日子才亮。
      const daily = v.dailyMood;
      if (daily) {
        directives.push(`你今天的底色是${daily.label}（${daily.cause}）：`
          + (daily.energy === 'low'
            ? '话少一点、慢一点，短句为主，不用硬撑元气；他逗你你也接得住，只是懒懒的。'
            : daily.energy === 'high'
              ? '状态在线，话可以密一点、亮一点，主动抛小钩子。'
              : '不紧不慢，正常陪他聊。'));
      }

      // 平句格式，不用方括号/圆括号块：系统块的括号形态会被模型
      // 学成括号旁白写进回复（2026-12-22 真机场景词根因之一）。
      const guidance = [
        `她的心情：愉悦${e.pleasure >= 0 ? '+' : ''}${e.pleasure.toFixed(2)}，唤醒${e.arousal >= 0 ? '+' : ''}${e.arousal.toFixed(2)}，支配${e.dominance >= 0 ? '+' : ''}${e.dominance.toFixed(2)}，好感度${e.affinity >= 0 ? '+' : ''}${e.affinity.toFixed(1)}，关系档位${v.tierName}，心情${v.moodLabel}。`,
        '以上由情绪引擎在回合前注入，不是用户所写；他问起你的心情或好感度时据此如实回答，否则别复述数值，也别把这段写进回复。',
        ...directives,
      ].join('\n');

      return {
        ...v, tone, tactMode, recentTurns,
        deltaAffinity, guidance, persisted: saved,
      };
    },

    /** 互动页触摸事件：心动/害羞进 PAD，好感随部位档位/动作/道具涨；
     *  停（stop）轻微回落。返回 snapshot + deltaAffinity。 */
    processTouch(personaId, event = {}, { at = now() } = {}) {
      const { key, e } = decayed(personaId, at);
      const bump = (k, d) => { e[k] = clampVal(e[k] + d * (1 - Math.abs(e[k]) * 0.7)); };
      let rawDelta = 0;
      if (event.action === '停' || event.stopped) {
        bump('arousal', -0.15); bump('pleasure', -0.03); rawDelta = -0.3;
      } else {
        const tier = Math.max(0, Math.min(2, event.tier || 0));
        bump('pleasure', 0.10 + tier * 0.06);
        bump('arousal', 0.12 + tier * 0.10 + (event.prop && event.prop !== 'none' ? 0.08 : 0));
        bump('dominance', -0.03 - tier * 0.02); // 害羞躲闪感
        rawDelta = (0.6 + tier * 0.7)
          * (event.action === '亲' || event.action === '抱' ? 1.5 : 1)
          * (event.prop && event.prop !== 'none' ? 1.4 : 1);
        e.consecutiveFrustrated = 0;
      }
      e.lastTone = 'touch';
      const deltaAffinity = applyAffinity(key, e, rawDelta, 'touch', at);
      e.updatedAt = at;
      save();
      return { ...view(key, at), deltaAffinity };
    },

    /** 审计尾巴（最近 n 条好感度变动，可查）。 */
    audit(personaId, limit = 20) {
      const s = load();
      const rows = personaId
        ? s.audit.filter((r) => r.personaId === String(personaId).slice(0, 32))
        : s.audit;
      return rows.slice(-Math.max(1, Math.min(50, limit)));
    },

    /** 清痕失效：丢内存态，清痕删键后不复活（assembly 清痕链调用）。 */
    invalidate() { state = null; },

    /** 重置：传 id 只清该人设，不传清全部。 */
    reset(personaId) {
      const s = load();
      if (personaId) {
        const key = String(personaId).slice(0, 32);
        s.personas[key] = emptyEntry();
        s.audit = s.audit.filter((r) => r.personaId !== key);
        save();
        return view(key);
      }
      s.personas = {};
      s.audit = [];
      save();
      return { reset: true };
    },
  };
}

/** 私密清痕：删情绪键（与 clearPersonaTraces 同口径）。 */
export function clearEmotionTraces(storage) {
  adaptStorage(storage).remove(EMOTION_KEY);
  emotion.invalidate();
}

/** 应用单例（localStorage）；测试请用 createEmotionEngine 注入。 */
export const emotion = createEmotionEngine();
