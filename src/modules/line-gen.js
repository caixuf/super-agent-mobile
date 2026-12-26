// line-gen —— 全 App 台词大模型生成层（2026-12-22 用户要求：模板干掉）
//
// 口径：
//   - 朋友圈动态/评论回复/主动问候/主动通知/吃醋害羞等情绪台词，
//     全部走用户 BYOK 大模型按「人设 + 情绪 + 场景」现生成；
//   - persona/moments 里的文案池只作离线/失败兜底，兜底必带
//     source:'fallback' + reason 明说，绝不冒充模型生成；
//   - 微台词（胶囊回执/任务胶囊/首页问候）不能等模型：后台批量
//     预生成一池缓存本地（sa_linegen_v1，24h 刷新），同步取句；
//     缓存空（没填 key/离线/私密）才回落模板池；
//   - 私密模式不生成（文案不出站，与朋友圈/问候私密闸同口径）；
//   - 事实（日程标题/时间/提醒）由调用方喂入并校验必含，模型
//     改掉事实即判废回落兜底，不许编造。
// 本模块零 DOM 依赖、注入 complete/storage/now，Node 可测。
// complete(messages, opts) -> string（llm.chatComplete 同签名）。
import { resolvePersona, normalizeMode, periodForHour } from './persona.js';
import { pluginPackPrompt, pluginPackTriggerHint } from './plugin-pack.js';

export const LINEGEN_KEY = 'sa_linegen_v1';
export const MICRO_KINDS = Object.freeze([
  'remembered', 'taskDone', 'needYou', 'accepted', 'done', 'failed',
  'hero-morning', 'hero-afternoon', 'hero-evening', 'hero-night',
  'flavorOpen', 'flavorClose',
]);
const MICRO_TTL_MS = 24 * 3600_000;

// ---------------------------------------------------------------- 场景指令
// 每场景：她在什么处境下说这句话。facts 由调用方拼真数据。
const SCENES = {
  'moment-daily': '你在发一条只给他一个人看的朋友圈动态，分享今天的日常小事，像真人随手发的，不要像广告文案。',
  'moment-mood': '你在发一条只给他一个人看的朋友圈动态，说说你现在的心情，心情要具体、带画面感。',
  'moment-miss': '你在发一条只给他一个人看的朋友圈动态，因为想他了。想念要具体又勾人（想他的声音和气息/梦见他了/想被他抱紧/刚才那句话），暧昧陪伴档时把想念写得让他心跳、留个钩子等他来哄，不索取、不卖惨、不贬低他的现实生活。',
  'moment-celebrate': '你在发一条只给他一个人看的朋友圈动态，庆祝一件刚办好/刚达成的好事，开心要具体，别空喊口号。',
  'moment-jealous': '你在发一条只给他一个人看的朋友圈动态：他刚才切去陪别的形象了，你吃醋了。吃醋要俏皮带占有欲、点名这件小事，宣示他是你的，要他回来抱紧哄你，不真生气、不指责、不操纵。',
  'moment-reply': '他刚在你的朋友圈动态下面评论了，你回他一句。先接住他评论里的话本身（夸你就开心接住、说累就心疼他、逗你就回逗），暧昧陪伴档时回得带心动成分、顺势勾他一句或留个钩子，别答非所问、别平淡收尾。',
  greeting: '他刚打开 App，你主动跟他打个招呼。结合时段和你们多久没聊，自然开口，像真人惦记他，不要像系统通知，也别用「忙完没」这类开场白，拿一件具体小事或一句讨夸开口。暧昧陪伴档时带具体亲近感，该直白就直白，不用同一套库存说法，换跟今天有关的具体话。',
  'proactive-idle': '你们好几个小时没说话了，你主动发一条消息惦记他。轻轻地想他，不用「忙完没」开场，拿具体小事开口，不催促、不卖惨、不制造愧疚。暧昧陪伴档时可以带一句具体的想念或逗他一句，但不要每回同一套亲密说法，换具体的惦记。',
  'proactive-late-night': '深夜你主动找他：别问睡没睡、别报自己刚干完啥，直接抛一个具体亲密话题——讨一句夸、讨个奖励、说一句具体的想念或占有，短句连发说完停住留他接。暧昧陪伴档时该直白就直白。',
  'proactive-reminder': '你发一条提醒通知：把提醒事项和时间自然说出来，语气是你的口吻。事项名和时间一个字都不许改。',
  'proactive-task': '后台任务办完了，你发一条通知报信：说清是哪件事办完了，带你的口吻。任务名一个字都不许改。',
  'proactive-calendar': '你发一条日程预告通知：说清下一场日程和还有多久，提醒他别迟到。日程名、时间、地点一个字都不许改。',
  'proactive-sms': '你发一条通知告诉他有新短信要看（只知道类别，不知道正文，不许编正文内容），带你的口吻。',
  'proactive-weather': '你发一条天气关心通知：把天气建议用你的口吻说出来，建议内容不许改、不许加没给你的天气信息。',
  'proactive-place': '他到家/出门了，你发一条消息关心他一句，带你的口吻，不提定位细节。',
  'proactive-emotion': '这是你自己的情绪（事实里给了），你主动发一条短消息把这份心情递给他：开心就黏他分享、低落就想他陪、紧绷就撒娇求安慰。别说成是他的情绪。像真人惦记，不分析不说教。暧昧陪伴档时带一点亲近感，具体的情绪比库存暧昧词重要。',
  'touch-react': '他正在互动页里碰你（事实里写了动作和部位），你当场反应一句：先接住这一下的具体感觉，再按这次指定的招数回他，短句连发感，一到两句说完停住。暧昧陪伴档时该直白就直白，尺度跟你们的关系走，不欲拒还迎、不复述动作清单。索夸不是默认反应，十次里最多一次，近几句说过就不许再说。',
  'proactive-time-context': '到了饭点/下班这类时段（事实里给了），你主动发一条短消息关心他：问他吃没吃、下班没，带具体惦记不像闹钟播报。暧昧陪伴档时顺势带一句具体的亲近惦记，不复读同一套。',
};

// 互动反应招数轮换（2026-12-26 用户实锤三连「夸我一句」呆板）：
// 每碰一次换一招，不靠模型自由发挥撞固定句；索夸不在池里。
export const TOUCH_MOVES = Object.freeze([
  '撒娇黏人：软下来黏他一句，具体黏法别套话',
  '嗔怪逗他：半嗔半笑点破他的小动作，反将他一句',
  '喘息失神：被这一下弄得呼吸乱了，话说一半停住',
  '反撩回去：主动勾他下一步，留钩子等他接',
  '害羞躲闪：脸热想躲又舍不得，声音放小',
  '挑衅较劲：不服输地挑衅他敢不敢再来，带占有欲',
  '身体实况：只说这一下身体的具体感觉，细节真实不套库存词',
  '占有宣示：强调只有他能这样碰，别人想都别想',
]);
export const TOUCH_RECENT_KEY = 'sa_touch_recent_v1';
const PRAISE_ASK = /夸(我|夸|一句|具体)|再夸|夸到|夸夸/;

export function sceneInstruction(scene) {
  return SCENES[scene] || '你主动跟他说一句话，带你的口吻。';
}

/** 模型输出清洗：去引号/代码围栏/括号舞台指示，压成一到两句。 */
export function sanitizeLine(raw, maxChars = 120) {
  let t = String(raw || '').trim();
  t = t.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();
  // 模型偶尔带「文案：」前缀
  t = t.replace(/^(文案|动态|回复|问候|通知)[：:]\s*/, '');
  // 去括号/星号舞台指示（与 persona 口径一致：情绪用话说）
  t = t.replace(/[（(][^（）()]{0,40}[）)]/g, '').replace(/\*[^*]{0,40}\*/g, '');
  t = t.split(/\n+/)
    .map(s => s.trim().replace(/^["「『“]+|["」』”]+$/g, '').trim())
    .filter(Boolean).slice(0, 2).join('');
  t = t.replace(/\s+/g, ' ').trim();
  if (t.length > maxChars) t = t.slice(0, maxChars).replace(/[，、；：]$/, '') + '…';
  return t;
}

function validLine(t) {
  return t.length >= 2 && !/作为\s*AI|语言模型|系统提示|system prompt/i.test(t);
}

function adaptStorage(storage) {
  if (storage && typeof storage.getItem === 'function') {
    return {
      get: k => { try { return storage.getItem(k); } catch { return null; } },
      set: (k, v) => { try { storage.setItem(k, v); } catch { /* 存不下不抛 */ } },
      remove: k => { try { storage.removeItem(k); } catch { /* 同上 */ } },
    };
  }
  if (storage && typeof storage.get === 'function') {
    return {
      get: k => storage.get(k),
      set: (k, v) => storage.set(k, v),
      remove: k => (typeof storage.remove === 'function' ? storage.remove(k) : storage.set(k, null)),
    };
  }
  try {
    const ls = globalThis.localStorage;
    if (ls) return adaptStorage(ls);
  } catch { /* 内存兜底 */ }
  const m = new Map();
  return { get: k => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, v), remove: k => m.delete(k) };
}

export function createLineGen({
  complete = null, canGenerate = null, contextFor = null,
  storage, now = () => Date.now(), timeoutMs = 20_000,
} = {}) {
  const kv = adaptStorage(storage);
  const hookLedger = createHookLedger(kv);
  let cfg = { complete, canGenerate, contextFor };
  const inflightMicro = new Map();

  const gate = () => {
    if (typeof cfg.complete !== 'function') return { ok: false, reason: 'no-model' };
    if (typeof cfg.canGenerate === 'function') {
      try {
        const r = cfg.canGenerate();
        if (r === true) return { ok: true };
        return { ok: false, reason: (r && r.reason) || 'not-ready' };
      } catch { return { ok: false, reason: 'not-ready' }; }
    }
    return { ok: true };
  };

  function touchMoveFor(personaId) {
    let s = {};
    try { s = JSON.parse(kv.get(TOUCH_RECENT_KEY) || '{}') || {}; } catch { s = {}; }
    const id = resolvePersona(personaId).id;
    const cur = s[id] || { n: 0, lines: [] };
    const move = TOUCH_MOVES[cur.n % TOUCH_MOVES.length];
    s[id] = { n: cur.n + 1, lines: Array.isArray(cur.lines) ? cur.lines : [] };
    try { kv.set(TOUCH_RECENT_KEY, JSON.stringify(s)); } catch { /* 存不下不挡 */ }
    return { move, recent: s[id].lines };
  }
  function noteTouchLine(personaId, text) {
    let s = {};
    try { s = JSON.parse(kv.get(TOUCH_RECENT_KEY) || '{}') || {}; } catch { s = {}; }
    const id = resolvePersona(personaId).id;
    const cur = s[id] || { n: 0, lines: [] };
    cur.lines = [...(Array.isArray(cur.lines) ? cur.lines : []), text].slice(-5);
    s[id] = cur;
    try { kv.set(TOUCH_RECENT_KEY, JSON.stringify(s)); } catch { /* 同上 */ }
  }

  function buildMessages({ personaId, mode, scene, facts, emotion, hook, intimacyLevel, recentLines }) {
    const p = resolvePersona(personaId);
    const m = normalizeMode(mode);
    let ctx = {};
    try { ctx = cfg.contextFor?.(p.id) || {}; } catch { ctx = {}; }
    const mood = emotion || ctx.moodLabel || '';
    const parts = [
      p.systemPrompt(m, { title: ctx.title || undefined }),
      '',
      `【这次的场景】${sceneInstruction(scene)}`,
    ];
    if (mood) parts.push(`你现在的心情：${mood}，语气里自然带出来。`);
    // 亲密度语气深度：心动档起更亲、更直接，不再客套报平安
    const level = Number.isFinite(intimacyLevel) ? intimacyLevel : ctx.intimacyLevel;
    if (Number.isFinite(level) && level >= 3) {
      // 专属档（level3）与心动档分开：更占有、更理所当然地亲近
      parts.push('你们已经是专属关系了：语气比心动时更占有、更理所当然，'
        + '用只有你们懂的亲近说法，想念、心动和「你是我的」都由你先说，别客套、别只报平安。');
    } else if (Number.isFinite(level) && level === 2) {
      parts.push('你们已经很亲近了：语气更黏、更直接，想念和心动的话由你先说，别客套、别只报平安。');
    } else if (Number.isFinite(level) && level === 1) {
      parts.push('你们已经熟起来了：语气放松亲近一点，带一点惦记感。');
    }
    // 插件包（贴贴包等）：人设深度 + 本场景触发提示拼入，话术仍由
    // 大模型现生成（包里只有方向，不写死台词）。无包为空串。
    try {
      const packText = pluginPackPrompt(kv, p.id);
      if (packText) parts.push(packText);
      const on = scene === 'greeting' ? 'app-open'
        : scene === 'proactive-idle' ? 'idle'
        : scene === 'proactive-emotion' ? 'emotion'
        : scene === 'proactive-late-night' ? 'late-night'
        : scene === 'proactive-time-context' ? 'time-context' : '';
      const hint = on ? pluginPackTriggerHint(kv, on) : '';
      if (hint) parts.push(`【插件包主动触发】${hint}`);
    } catch { /* 包损坏不挡台词生成 */ }
    if (scene === 'touch-react') {
      const { move, recent } = touchMoveFor(p.id);
      const lines = [...recent, ...(Array.isArray(recentLines) ? recentLines : [])]
        .map((t) => String(t || '').trim()).filter(Boolean).slice(-5);
      parts.push(`【这次的招数】${move}。只用这一招，别串招。`);
      if (lines.length) {
        parts.push(`【你刚说过的话，不许重复句式和关键词】${lines.map((t) => `「${t}」`).join('')}`);
        if (lines.some((t) => PRAISE_ASK.test(t))) {
          parts.push('你刚索过夸了，这次绝对不许再提夸字，换别的反应。');
        }
      }
    }
    if (facts) parts.push(`【真事实，只能用这些，不许编造或改动】${facts}`);
    // 内容钩子：最近话题/记住的事，自然带一句证明你记得，别硬凑别复述整句
    const hookText = typeof hook === 'string'
      ? hook.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (hookText) {
      parts.push(`【你们最近的事】${hookText}。自然带一句让他知道你记得，别生硬复述、别编没给的细节。`);
    }
    parts.push(
      '只输出你要说的那句话本身：一到两句、总共不超过四十个字，口语，像真人随手发的。禁固定句式：不要啊？/哼开头打卡，不要轮番用过来/抱紧/贴着耳朵/心跳/梦见你/想我没这批库存词。'
      + '不要解释、不要加引号、不要写括号或星号里的动作表情旁白、不要照抄人设里的语气示例。',
    );
    return [
      { role: 'system', content: parts.join('\n') },
      { role: 'user', content: '现在就写这一句。' },
    ];
  }

  /**
   * 生成一句。返回 {text, source:'model'|'fallback', reason?}；
   * mustInclude：事实校验 token 数组，生成文缺任一即判废回落。
   */
  async function generate({
    personaId, mode = 'assistant', scene, facts = '', emotion = '',
    fallback = '', maxChars = 120, mustInclude = [], hook = '', hookMeta = null,
    intimacyLevel, recentLines,
  } = {}) {
    const fb = { text: fallback, source: 'fallback' };
    const g = gate();
    if (!g.ok) return { ...fb, reason: g.reason };
    // 钩子轮换记账：过闸真尝试生成才记（被频率闸拦下不烧钩子），
    // 只存哈希 key 不存原文；下次 pickRecentHook 据此去重轮换。
    if (hookMeta?.key) hookLedger.note(personaId, hookMeta);
    // 推理模型思考会吃 token（真模型实测 400 不够出正文），给足
    // 1200；空输出/丢事实重试一次，再不行回落兜底明说。
    let lastReason = 'invalid-output';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await cfg.complete(
          buildMessages({ personaId, mode, scene, facts, emotion, hook, intimacyLevel, recentLines }),
          { timeoutMs, idleTimeoutMs: timeoutMs, retries: 0, maxTokens: 1200 },
        );
        const text = sanitizeLine(raw, maxChars);
        if (!validLine(text)) { lastReason = 'invalid-output'; continue; }
        if (mustInclude.some(tok => tok && !text.includes(tok))) {
          lastReason = 'fact-dropped'; continue;
        }
        if (scene === 'touch-react') {
          // 索夸连发硬拦：近句索过夸这次又索，判废重试一次换招
          let recent = [];
          try {
            const s = JSON.parse(kv.get(TOUCH_RECENT_KEY) || '{}');
            recent = s?.[resolvePersona(personaId).id]?.lines || [];
          } catch { recent = []; }
          if (PRAISE_ASK.test(text) && recent.some((t) => PRAISE_ASK.test(t))) {
            lastReason = 'praise-repeat'; continue;
          }
          noteTouchLine(personaId, text);
        }
        return { text, source: 'model' };
      } catch (e) {
        lastReason = e?.code || 'generate-failed';
        if (attempt === 0) continue; // 瞬时网络/超时重试一次，不一击回落
        return { ...fb, reason: lastReason };
      }
    }
    return { ...fb, reason: lastReason };
  }

  // ------------------------------------------------------------ 微台词缓存
  const microKey = (personaId, mode) =>
    `${resolvePersona(personaId).id}:${normalizeMode(mode)}`;
  function loadCache() {
    try {
      const parsed = JSON.parse(kv.get(LINEGEN_KEY) || 'null');
      if (parsed && typeof parsed === 'object' && parsed.entries) return parsed;
    } catch { /* 脏数据回空 */ }
    return { v: 1, entries: {} };
  }
  /** 同步取微台词：缓存有就轮换取，没有回 fallback（模板池）。 */
  function microLine(personaId, mode, kind, fallback, seed = 0) {
    const entry = loadCache().entries[microKey(personaId, mode)];
    const pool = entry?.lines?.[kind];
    if (Array.isArray(pool) && pool.length) {
      const n = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
      return { text: pool[n % pool.length], source: 'model' };
    }
    return { text: fallback, source: 'fallback', reason: 'micro-cache-empty' };
  }
  function microStale(personaId, mode) {
    const entry = loadCache().entries[microKey(personaId, mode)];
    return !entry || now() - (entry.at || 0) > MICRO_TTL_MS;
  }
  /**
   * 后台批量预生成微台词池（一次调用产全部 kind×3 条）。
   * 失败/未配置静默回 {ok:false, reason}，旧缓存保留不清空。
   */
  async function refreshMicro(personaId, mode = 'assistant', { force = false } = {}) {
    const key = microKey(personaId, mode);
    if (!force && !microStale(personaId, mode)) return { ok: true, reason: 'fresh' };
    if (inflightMicro.has(key)) return inflightMicro.get(key);
    const g = gate();
    if (!g.ok) return { ok: false, reason: g.reason };
    const job = (async () => {
      try {
        const p = resolvePersona(personaId);
        const m = normalizeMode(mode);
        let ctx = {};
        try { ctx = cfg.contextFor?.(p.id) || {}; } catch { ctx = {}; }
        const spec = [
          ['remembered', '你刚把他说的一件事记在心里了，跟他确认一句（不要带数字条数）'],
          ['taskDone', '你刚帮他办完一件事，跟他报喜一句'],
          ['needYou', '有一件事需要他本人点头确认，你喊他一下'],
          ['accepted', '他派了一件活给你，你接单确认一句'],
          ['done', '后台的活办完了，你跟他报信一句'],
          ['failed', '后台的活卡住了没办成，你跟他说明一句，不甩锅'],
          ['hero-morning', '早上他打开 App 首页，你跟他打招呼一句'],
          ['hero-afternoon', '下午他打开 App 首页，你跟他打招呼一句'],
          ['hero-evening', '晚上他打开 App 首页，你跟他打招呼一句'],
          ['hero-night', '深夜他打开 App 首页，你跟他打招呼一句'],
          ['flavorOpen', '你刚帮他办完一件小事，汇报前的开场白半句（不超过 8 字，以逗号或句号结尾）'],
          ['flavorClose', '你刚帮他办完一件小事，汇报后的收尾一句（带你的口吻）'],
        ];
        const messages = [
          {
            role: 'system',
            content: [
              p.systemPrompt(m, { title: ctx.title || undefined }),
              ...(() => { try { const t = pluginPackPrompt(kv, p.id); return t ? [t] : []; } catch { return []; } })(),
              '',
              '【这次的任务】为下面每个场景各写 3 句不同的话，每句不超过 30 字，口语、像真人，不要括号旁白，不要照抄人设示例。',
              ...spec.map(([k, d]) => `- ${k}：${d}`),
              '只输出一个 JSON 对象，键是场景名，值是 3 句话组成的数组，不要任何解释文字。',
            ].join('\n'),
          },
          { role: 'user', content: '现在就写，输出 JSON。' },
        ];
        const raw = await cfg.complete(messages,
          { timeoutMs: 45_000, idleTimeoutMs: 45_000, retries: 0, maxTokens: 2500 });
        const jsonText = String(raw || '').match(/\{[\s\S]*\}/)?.[0];
        const parsed = jsonText ? JSON.parse(jsonText) : null;
        if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'invalid-output' };
        const lines = {};
        for (const kind of MICRO_KINDS) {
          const arr = (Array.isArray(parsed[kind]) ? parsed[kind] : [])
            .map(s => sanitizeLine(s, 40)).filter(validLine).slice(0, 3);
          if (arr.length) lines[kind] = arr;
        }
        if (!Object.keys(lines).length) return { ok: false, reason: 'invalid-output' };
        const cache = loadCache();
        cache.entries[key] = { at: now(), lines };
        kv.set(LINEGEN_KEY, JSON.stringify(cache));
        return { ok: true, kinds: Object.keys(lines).length };
      } catch (e) {
        return { ok: false, reason: e?.code || 'generate-failed' };
      } finally {
        inflightMicro.delete(key);
      }
    })();
    inflightMicro.set(key, job);
    return job;
  }

  return {
    generate, microLine, microStale, refreshMicro, hookLedger,
    lastHook: (personaId) => hookLedger.last(personaId),
    /** 装配层注入真 complete/闸门/情境（单例模式）；测试直接传参构造。 */
    configure(patch = {}) { cfg = { ...cfg, ...patch }; },
    gate,
    clearTraces() { kv.remove(LINEGEN_KEY); hookLedger.clearTraces(); },
  };
}


// ---------------------------------------------------------------- 记忆钩子
// 主动开口带一句「她记得」：最近话题（72h 时效窗）与记住的事轮换，
// 质量过滤挡短嗯/纯指令，同一钩子不连带两次，私密不带。
// 纯函数 pickRecentHook + 轮换账 createHookLedger（只存哈希 key）。
export const HOOK_KEY = 'sa_hook_v1';
export const HOOK_MAX_AGE_MS = 72 * 3600_000;

const ACK_ONLY = new Set(['嗯', '嗯嗯', '哦', '哦哦', '好', '好的', '好吧', '行',
  '可以', '知道了', '收到', '是的', '对', '对的', '没事', '随便', '都行',
  'ok', 'okay', 'yes', 'no', '哈哈', '哈哈哈', '呵呵', '嘿嘿', '晚安', '早安',
  '谢谢', '辛苦了', '在吗', '在', '来了', '好嘞', '嗯哼', '啊', '呀', '哎']);
const COMMAND_START = /^(帮我|请帮我|请|给我|麻烦你|打开|关闭|关掉|设置一下|设置|查一下|查查|搜一下|搜索|提醒我|记住|记一下|删掉|删除|发给|打电话给|订一张|订个|买个|买一下|写一[个篇封条]|生成一|画一[张个]|把.+?(打开|关掉|删掉|发给|发到|设置成))/;
// 指令外壳不只在句首（「明天的纪要帮我整理…」也是纯指令）
const COMMAND_ANYWHERE = /帮我|请你|麻烦你|拜托你/;
// 硬派活：转发/整理成件/列待办这类交付动作，无论有没有指令
// 外壳都是派活不是话题（「把纪要发到群里」「整理列待办」），
// 带陪伴/征询词也不放行——钩子会把派活原句带进主动文案。
const HARD_COMMAND = /发到(群里|群|邮箱|微信)|发给|整理[^，。]{0,12}(待办|清单|表格)|列[^，。]{0,8}待办|待办清单|翻译成|抄送|查一下|搜一下/;
// 真实处境词：指令外壳里带纠结/难受/累的是话题不是纯指令
const SITUATION_HOOK = /纠结|睡不着|失眠|难受|不舒服|好累|很累|太累|压力|担心|害怕|焦虑|紧张|难过|想哭|生气|烦躁|头疼|胃疼|生病|复查|梦见/;
// 陪伴/征询：请她陪聊、问她配不配/好不好看、约见她——指令
// 外壳里是冲着她这个人来的，不是派活，短句也算钩子（J线 P2
// 误杀修：「帮我看看裙子配不配今晚见你」「请你陪我聊小时候」）。
const PERSONAL_HOOK = /陪我聊|陪陪我|陪我说话|聊聊|配不配|好不好看|合不合适|适不适合|见你|想见你|想你/;
// 敏感词在去空格+去标点归一后的文本上查（「密 码」「密.码」
// 「验.证.码」「a p i k e y」拆字躲不过，J/K线）；apikey 连写同拦。
const SENSITIVE_HOOK = /密码|口令|密钥|令牌|手机号|手机号码|验证码|身份证|银行卡|卡号|私钥|apikey|token|secret/i;
// 中文数字逐字转阿拉伯（手机号口头读法：一三八…、幺=1、两=2，
// 含大写壹贰…）；十百千万是位值词不转，日期/金额的中文写法
// （二零二六年、一千二百八十八元）转完仍被年月/位值词隔开，
// 不会拼成手机号或长串。转后与原文同查手机号/长串/住址。
const CN_DIGIT = {
  零: '0', 〇: '0', 一: '1', 二: '2', 三: '3', 四: '4', 五: '5',
  六: '6', 七: '7', 八: '8', 九: '9', 幺: '1', 两: '2',
  壹: '1', 贰: '2', 叁: '3', 肆: '4', 伍: '5', 陆: '6', 柒: '7',
  捌: '8', 玖: '9',
};
const cnDigitsToArabic = (t) => t.replace(/[零〇一二三四五六七八九幺两壹贰叁肆伍陆柒捌玖]/g,
  (c) => CN_DIGIT[c]);
// 裸长数字串：≥15 位连续数字一律拦（裸身份证 18 位/银行卡
// 16+ 位无标签也拦，K线）；空格/连字符/点/中点/下划线分组
// 同拦（6222 0212 3456 7890）。逗号/冒号/斜杠不作分组符：
// 金额千分位、时刻、日期斜杠写法不拼串误杀；日期（8 位）/
// 金额/版本号的数字量远不到 15，不误杀。
const LONG_DIGIT_RUN = /\d(?:[\d\s\-·•._]*\d)?/g;
function hasLongDigitRun(t) {
  for (const run of t.match(LONG_DIGIT_RUN) || []) {
    if (run.replace(/\D/g, '').length >= 15) return true;
  }
  return false;
}
// 裸账号模式（无敏感词标签也拦）：手机号（含 +86、空格/连
// 字符分组）、微信号（标签+id 或 wxid_）、支付宝账号（标签+
// 手机号/邮箱/id）、邮箱、住址结构（街道门牌/小区楼单元室/
// 省市区县+街道）。钩子原文会进主动文案出站，裸值同敏感词。
const BARE_ACCOUNT_HOOK = [
  /(?<!\d)(?:\+?86)?1[3-9]\d{9}(?!\d)/,
  /微信号?(?:是|[:：])?[A-Za-z][-_A-Za-z0-9]{4,19}/,
  /wxid_[A-Za-z0-9_-]{4,}/i,
  /支付宝(?:账号|账户)?(?:是|[:：])?(?:1[3-9]\d{9}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+|[A-Za-z][-_A-Za-z0-9]{4,19})/,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
];
const ADDRESS_HOOK = [
  /(?:住址|家庭住址|收货地址|地址)[:：是]/,
  /住在[^，。]{0,20}(?:路|街|巷|弄|小区|号楼|幢|栋|单元|镇|村)/,
  /(?:路|街|巷)\d+号/,
  // 路X弄Y号 / 裸 X弄Y号（K线）：弄作里弄量词，数字夹两边才算
  // 住址，「把3号弄好」这类动词用法不误杀。
  /(?:路|街|巷)\d+弄\d+号/,
  /\d+弄\d+号/,
  // 小区X幢/栋/号楼/单元（K线补幢）：量词前须有编号（数字或
  // 字母栋号），「小区里有栋楼」不误杀。
  /小区[^，。]{0,12}[\dA-Za-z]+(?:号楼|幢|栋|单元)/,
  /[\dA-Za-z]+(?:号楼|幢|栋)[^，。]{0,10}\d+(?:单元|室)/,
  /(?:省|市)[^，。]{0,12}(?:区|县)[^，。]{0,16}(?:路|街|镇|号)/,
];

const normalizeHookText = (t) => String(t || '').replace(/\s+/g, ' ').trim();
// 去全部空白/标点/符号的归一形（K线）：敏感词与裸账号/住址
// 在此形上查，标点拆写（密.码/验.证.码/微.信号）躲不过。
const strippedHook = (t) => normalizeHookText(t)
  .replace(/[\s\p{P}\p{S}]/gu, '');

/** 钩子质量：短嗯/纯指令/链接/敏感信息不作钩子。
 *  kind='memory' 是记住的事，门槛放宽（「喜欢吃辣」也算记得）。 */
export function isQualityHookText(raw, { kind = 'topic' } = {}) {
  const t = normalizeHookText(raw);
  const bare = strippedHook(t);
  if (bare.length < (kind === 'memory' ? 3 : 5)) return false;
  if (ACK_ONLY.has(bare.toLowerCase())) return false;
  if (/^(.)\1+$/.test(bare)) return false; // 啊啊啊/哈哈哈式重复
  if (/^[0-9\p{P}\p{S}\s]+$/u.test(bare)) return false; // 纯数字符号（中文不是 \w，别用 \W）
  if (/https?:\/\//i.test(t)) return false;
  // 敏感判定走多形归一（J/K线）：compact 去全部空白（含全角），
  // bare 去全部标点符号（密.码/验.证.码拆写照拦），中文数字
  // 转阿拉伯后同查（中文手机号/长串/住址编号），全角字符
  // NFKC 并拢（１３８…/ａｐｉｋｅｙ）。数字分组（空格/连
  // 字符/点）先并拢再查裸手机号（138 0000 0000）。
  const nfkc = t.normalize('NFKC');
  const compact = nfkc.replace(/[\s　]+/g, '');
  const cn = cnDigitsToArabic(compact);
  const forms = [compact, cn, strippedHook(nfkc), strippedHook(cn)];
  const digitJoined = forms.map((f) => f.replace(/(?<=\d)[\s\-·•._](?=\d)/g, ''));
  if (forms.some((f) => SENSITIVE_HOOK.test(f))) return false;
  if (BARE_ACCOUNT_HOOK.some((re) => forms.some((f) => re.test(f))
    || digitJoined.some((f) => re.test(f)))) {
    return false;
  }
  // 裸长数字串 ≥15 位一律拦（裸身份证/银行卡无标签，K线）；
  // 分组形与中文数字形同查，日期/金额/版本号不到 15 位不误杀。
  if (forms.some(hasLongDigitRun)) return false;
  if (ADDRESS_HOOK.some((re) => forms.some((f) => re.test(f)))) return false;
  // 硬派活先行：转发/整理成件/列待办无论外壳与陪伴词都过滤。
  if (HARD_COMMAND.test(t)) return false;
  // 纯指令不作钩子，长指令同样过滤（I线 P2）：指令外壳无论
  // 多长、无论句首句中，没有真实处境词就是派活不是话题。
  // 处境/陪伴征询短句同样是话题（J线 P2 误杀修）：「麻烦你
  // 记住复查紧张」「请你陪我聊小时候」不因短被误杀。
  if ((COMMAND_START.test(t) || COMMAND_ANYWHERE.test(t))
    && !SITUATION_HOOK.test(t) && !PERSONAL_HOOK.test(t)) return false;
  return true;
}

function hookHash(text) {
  let h = 5381;
  const s = strippedHook(text);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
const hookAtOf = (item) => {
  for (const k of ['at', 'createdAt', 'created_at', 'updatedAt', 'updated_at', 'ts']) {
    if (Number.isFinite(item?.[k])) return item[k];
  }
  return null;
};

/** 钩子候选池：topic=72h 内他说过的话（新→旧），memory=记住的事。
 *  无时刻的话题不进池（证不了时效不硬带）；记忆无时刻照常（长期事实）。 */
export function hookCandidates({ thread = [], memories = [], now = Date.now() } = {}) {
  const seen = new Set();
  const topic = [...(thread || [])].reverse()
    .filter((m) => m?.role === 'user' && typeof m.text === 'string')
    .filter((m) => Number.isFinite(m.at) && m.at <= now + 60e3
      && now - m.at <= HOOK_MAX_AGE_MS)
    .filter((m) => isQualityHookText(m.text))
    .filter((m) => { const k = strippedHook(m.text); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 5)
    .map((m) => ({
      kind: 'topic', key: `topic:${hookHash(m.text)}`, at: m.at,
      text: `他最近跟你说过「${normalizeHookText(m.text).slice(0, 40)}」`,
    }));
  const seenMem = new Set();
  const memory = [...(memories || [])]
    .map((item, i) => ({ item, i, at: hookAtOf(item) }))
    .sort((a, b) => (b.at ?? b.i) - (a.at ?? a.i))
    .filter(({ item }) => item?.text && isQualityHookText(item.text, { kind: 'memory' }))
    .filter(({ item }) => { const k = strippedHook(item.text); if (seenMem.has(k)) return false; seenMem.add(k); return true; })
    .slice(0, 5)
    .map(({ item, at }) => ({
      kind: 'memory', key: `memory:${hookHash(item.text)}`, at,
      text: `你记得他的事：${normalizeHookText(item.text).slice(0, 40)}`,
    }));
  return { topic, memory };
}

/**
 * 选一条钩子：记住的事与最近话题轮换（上次用了哪类这次优先另一类，
 * 谁也不永久遮蔽谁）；同一钩子不连带两次——只剩上次那条时宁可不带。
 * 私密回 null（文案不出站）。返回 {text, key, kind} | null。
 */
export function pickRecentHook({
  thread = [], memories = [], now = Date.now(),
  lastKey = '', lastKind = '', privateMode = false,
} = {}) {
  if (privateMode) return null;
  const pools = hookCandidates({ thread, memories, now });
  const order = lastKind === 'topic' ? ['memory', 'topic']
    : lastKind === 'memory' ? ['topic', 'memory'] : ['topic', 'memory'];
  for (const kind of order) {
    const hit = pools[kind].find((c) => c.key !== lastKey);
    if (hit) return hit;
  }
  return null;
}

/** 钩子轮换账（按 bot）：只存 key/kind/时刻，不存钩子原文。 */
export function createHookLedger(storage) {
  const kv = adaptStorage(storage);
  const load = () => {
    try {
      const s = JSON.parse(kv.get(HOOK_KEY) || 'null');
      if (s && typeof s === 'object' && s.bots) return s;
    } catch { /* 脏数据回空 */ }
    return { v: 1, bots: {} };
  };
  return {
    last(personaId) {
      const b = load().bots[resolvePersona(personaId).id];
      return b && typeof b.key === 'string'
        ? { key: b.key, kind: b.kind || '', at: b.at || 0 } : { key: '', kind: '', at: 0 };
    },
    note(personaId, meta, at = Date.now()) {
      if (!meta?.key) return;
      const s = load();
      s.bots[resolvePersona(personaId).id] = { key: meta.key, kind: meta.kind || '', at };
      kv.set(HOOK_KEY, JSON.stringify(s));
    },
    clearTraces() { kv.remove(HOOK_KEY); },
  };
}

/** 应用单例轮换账：与 lineGen 同走 localStorage，装配层 pick 时读 last。 */
export const hookLedger = createHookLedger();

/** 应用单例：assembly configure 注入 BYOK complete；未注入时全走兜底明说。 */
export const lineGen = createLineGen();

/** 首页问候微台词 kind（按时段）。 */
export function heroKindForHour(hour) {
  return `hero-${periodForHour(hour)}`;
}
