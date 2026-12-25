// human-chat —— 拟人短句连发（2026-12-25 用户真机评「聊天一大堆
// 很固定、人话好 low」）
//
// 根因：旧规则「一条消息说完」+「每轮必有心动/第二句必须抛亲密
// 话题」把模型逼成单气泡小作文，句式轮换同一批库存词（过来/靠
// 怀里/贴着耳朵/心跳/哼/啊？）。真人微信聊天是短句连发：一条
// 几字到二十几字，中间有停顿，有时只回几个字，有时不接钩子。
//
// 本模块纯函数：把模型回复拆成连发气泡、给每条随机停顿、识别
// 认真办事（不拆不压）、量化模板腔库存词命中（AB 样本验收用）。
// 提示词口径在 system-prompt HUMAN_CHAT_STYLE，两边同源字数预算。

/** 闲聊字数预算（提示词与拆分共用口径）。 */
export const CASUAL_TOTAL_MAX = 90; // 闲聊总长软顶，超了仍拆但不截断内容
export const BUBBLE_MAX = 30; // 单气泡软顶（字）
export const BUBBLE_COUNT_MAX = 5;

/** 模板腔库存词：AB 量化与提示词禁单同源。命中越多越像模板。 */
export const STOCK_PHRASES = Object.freeze([
  '过来', '靠我怀里', '靠过来', '贴着耳朵', '贴近点', '抱紧', '抱一下',
  '心跳', '你负责', '想我没', '今晚陪我', '多陪我一会儿', '别松',
  '梦见你', '气息', '体温', '舍不得', '惦记你', '听见没', '乖乖',
  '累成这样', '先歇会儿', '我在呢', '陪你说说话',
]);

const STOCK_OPENERS = /^(啊？|啊，|哼[，、]|哼哼|唉[，、]|诶[，、]|嗯哼)/;

/** 一条回复的模板腔计数：库存词命中数 + 固定开头。 */
export function stockPhraseHits(text) {
  const t = String(text || '');
  let hits = STOCK_OPENERS.test(t.trim()) ? 1 : 0;
  for (const p of STOCK_PHRASES) {
    let i = t.indexOf(p);
    while (i !== -1) { hits += 1; i = t.indexOf(p, i + p.length); }
  }
  return hits;
}

/**
 * 认真办事/要详细：不拆气泡、不压字数。判据窄：代码/列表/详细
 * 讲解/长问题。闲聊短问（吃饭了吗）不算认真。
 */
export function isSeriousRequest(userText) {
  const t = String(userText || '').trim();
  if (!t) return false;
  if (/```|代码|报错|bug|列表|清单|步骤|教程|详细|展开讲|分析一下|为什么|原理|怎么做|方案|总结一下|翻译|写一[篇封首]|帮我写/.test(t)) return true;
  if (t.length > 80) return true;
  return false;
}

function splitLongPiece(piece) {
  // 单句超气泡软顶：在逗号/顿号/省略号处切，切不动就整句保留
  // （宁可一条长点，不把词切碎）。
  const out = [];
  let rest = piece;
  while ([...rest].length > BUBBLE_MAX) {
    const head = [...rest].slice(0, BUBBLE_MAX + 8).join('');
    const cut = Math.max(
      head.lastIndexOf('，'), head.lastIndexOf('、'),
      head.lastIndexOf('…'), head.lastIndexOf('；'),
    );
    if (cut < 6) break;
    out.push(rest.slice(0, cut + 1).replace(/[，、；]$/, ''));
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * 回复拆连发气泡：换行优先（模型按提示词一条一行），其次句读。
 * 认真内容（代码/列表/长文）原样一条；闲聊拆 1–5 条短气泡，
 * 内容一字不丢（拼接去空白等于原文去空白）。
 */
export function splitBubbles(text, { serious = false } = {}) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (serious || t.includes('```') || /(^|\n)\s*([-*•]|\d+[.、)])\s/.test(t)
    || [...t].length > 220) {
    return [t];
  }
  let pieces = t.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (pieces.length === 1) {
    pieces = pieces[0].split(/(?<=[。！？!?…])\s*/).map((s) => s.trim()).filter(Boolean);
  }
  pieces = pieces.flatMap(splitLongPiece);
  // 太碎的尾巴并回上一条（「嗯」单独一条可以，标点碎片不行）
  const merged = [];
  for (const p of pieces) {
    if (merged.length && [...p].length <= 2 && !/[一-鿿a-zA-Z0-9]/.test(p)) {
      merged[merged.length - 1] += p;
    } else merged.push(p);
  }
  if (merged.length <= BUBBLE_COUNT_MAX) return merged;
  return [...merged.slice(0, BUBBLE_COUNT_MAX - 1),
    merged.slice(BUBBLE_COUNT_MAX - 1).join('')];
}

/**
 * 连发停顿：第一条立刻，后面随机 350–1050ms + 按字数微增，
 * 封顶 1400ms——像真人打字间隔，不等速不机械。rng 可注入测。
 */
export function burstDelays(bubbles, rng = Math.random) {
  return (bubbles || []).map((b, i) => {
    if (i === 0) return 0;
    const base = 350 + rng() * 700;
    return Math.round(Math.min(1400, base + [...String(b)].length * 14));
  });
}

/** AB 量化一行：字数/气泡数/最长气泡/模板腔命中。 */
export function chatMetrics(text) {
  const t = String(text || '').trim();
  const bubbles = splitBubbles(t);
  return {
    chars: [...t.replace(/\s/g, '')].length,
    bubbles: bubbles.length,
    maxBubble: bubbles.reduce((m, b) => Math.max(m, [...b].length), 0),
    stockHits: stockPhraseHits(t),
  };
}
