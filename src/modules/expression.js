// expression — 逐句情绪段 + 时间场景（吸收 muse-talk 机制重写）
//
// 来源机制（nyosegawa/muse-talk，Apache-2.0，2026-12-23 静态
// 审查后只学机制、代码重写，未抄素材/3D 不透明包/日语语音栈）：
//   1. 回复拆成逐句情绪段 [{emotion, text}]，播哪句切哪张脸；
//      十种情绪 neutral/happy/laugh/shy/surprised/sad/angry/
//      thinking/troubled/sleepy。
//   2. 时间感场景：6–16 白天、16–19 黄昏、其余夜里，背景
//      自动切且可手动选、存本地。
// 小桃适配（与 muse-talk 差异，明说）：
//   - 情绪不让模型输出结构化标签（会污染拟人短句/历史/朗读），
//     本地按句分类：强线索才切表情，无线索回 neutral，克制
//     不夸张表演；分类是启发式，不是模型自报情绪。
//   - 表情图集：舞台 statesSrc 双图层交叉淡化+预加载已就绪，
//     但八形象暂无逐情绪立绘资产（生图额度/资产未备），当前
//     靠 avatar-stage 每状态动作/腮红/光晕区分小表情；资产
//     到位后把 statesSrc 喂进舞台即真换脸，不改本模块。
// 本模块零依赖纯函数，可在 Node 直接测。

export const EMOTIONS = Object.freeze([
  'neutral', 'happy', 'laugh', 'shy', 'surprised',
  'sad', 'angry', 'thinking', 'troubled', 'sleepy',
]);

export const EMOTION_LABELS = Object.freeze({
  neutral: '平静', happy: '开心', laugh: '笑', shy: '害羞',
  surprised: '惊讶', sad: '难过', angry: '生气',
  thinking: '思考', troubled: '为难', sleepy: '困了',
});

// 情绪 -> avatar-stage 状态：neutral 回 idle，其余同名状态
// （舞台已为每种情绪备了动作/腮红/光晕，见 avatar-stage.css）。
export function avatarStateForEmotion(emotion) {
  if (!EMOTIONS.includes(emotion)) {
    throw new RangeError(
      `expression: emotion 必须是 ${EMOTIONS.join('|')}，收到 ${JSON.stringify(emotion)}`);
  }
  return emotion === 'neutral' ? 'idle' : emotion;
}

// 强线索才切（顺序即优先级）：困/笑/害羞这类标志性表达先判，
// 泛泛的感叹号不算开心——克制，避免每句都夸张表演。
const CUES = [
  ['sleepy', /(好困|困了|想睡|打哈欠|眼皮.*打架|晚安啦|先睡)/],
  ['laugh', /(哈哈+|嘿嘿+|笑死|笑出声|太好笑|乐死|😂|🤣)/],
  ['shy', /(害羞|脸红|别逗我|讨厌啦|人家.*不好意思|不好意思啦|心跳.*快|被你.*撩)/],
  ['surprised', /(哇+|诶[？?]|真的吗|不会吧|居然|竟然|天哪|！？|!\?|😲|😮)/],
  ['sad', /(难过|心疼你|对不起|抱歉|可惜|唉[，,。…]|委屈|想哭|低落)/],
  ['angry', /(气死我|哼[！!]|不许你|讨厌你|生气了|别惹我|😤)/],
  ['troubled', /(头大|麻烦了|卡住了|怎么办才好|有点难办|为难|纠结|搞不定)/],
  ['thinking', /(让我想想|我想想|嗯[，,…]+让我|查一下|分析一下|琢磨|算一算)/],
  ['happy', /(开心|太好啦|好耶|好棒|喜欢你|最喜欢|真好[呀啊]|太好了|幸福|🥰|😊)/],
];

/** 单句情绪分类：无强线索回 neutral（克制口径）。 */
export function classifySentenceEmotion(text) {
  const t = String(text || '').trim();
  if (!t) return 'neutral';
  for (const [emotion, re] of CUES) {
    if (re.test(t)) return emotion;
  }
  return 'neutral';
}

// 切句：句末标点/换行断句，保留标点；无标点整段一句。
export function splitSentences(text) {
  const t = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!t) return [];
  const parts = t.match(/[^。！？!?；;…\n]+[。！？!?；;…]*|\n+/g) || [t];
  return parts.map(s => s.trim()).filter(Boolean);
}

/**
 * 逐句情绪段：[{emotion, state, text}]，相邻同情绪合并，
 * 段数钳制（默认 ≤12，超了尾部并入末段不丢字）。
 */
export function splitEmotionSegments(text, { maxSegments = 12 } = {}) {
  const cap = Math.max(1, Math.floor(maxSegments) || 12);
  const segs = [];
  for (const sentence of splitSentences(text)) {
    const emotion = classifySentenceEmotion(sentence);
    const last = segs[segs.length - 1];
    if (last && last.emotion === emotion) last.text += sentence;
    else segs.push({ emotion, state: avatarStateForEmotion(emotion), text: sentence });
  }
  if (segs.length > cap) {
    const tail = segs.splice(cap - 1);
    segs.push({
      emotion: tail[0].emotion,
      state: tail[0].state,
      text: tail.map(s => s.text).join(''),
    });
  }
  return segs;
}

/**
 * 流式尾巴情绪：优先最后一句完整句（已落标点），尾巴未完
 * 且带强线索也切（她笑到一半脸先动），否则 neutral。
 */
export function latestEmotion(text) {
  const sentences = splitSentences(text);
  if (!sentences.length) return 'neutral';
  return classifySentenceEmotion(sentences[sentences.length - 1]);
}

// ---- 时间场景（昼/黄昏/夜） ----

export const SCENES = Object.freeze([
  Object.freeze({ id: 'day', label: '白天' }),
  Object.freeze({ id: 'dusk', label: '黄昏' }),
  Object.freeze({ id: 'night', label: '夜里' }),
]);
export const SCENE_IDS = Object.freeze(SCENES.map(s => s.id));
export const SCENE_OVERRIDE_KEY = 'sa_scene_override_v1';
// 手动选择循环：跟随时间 -> 白天 -> 黄昏 -> 夜里 -> 跟随时间
export const SCENE_OVERRIDE_CYCLE = Object.freeze(['auto', ...SCENE_IDS]);

/** 现实时间 -> 场景（muse-talk 口径：6–16 昼、16–19 黄昏、其余夜）。 */
export function sceneForHour(hour) {
  const h = Number.isFinite(hour)
    ? ((Math.floor(hour) % 24) + 24) % 24
    : new Date().getHours();
  if (h >= 6 && h < 16) return 'day';
  if (h >= 16 && h < 19) return 'dusk';
  return 'night';
}

/** 手动覆盖优先于时钟；非法覆盖回落 auto，不猜。 */
export function resolveScene({ hour, override } = {}) {
  if (SCENE_IDS.includes(override)) return override;
  return sceneForHour(hour);
}

export function nextSceneOverride(current) {
  const i = SCENE_OVERRIDE_CYCLE.indexOf(current);
  return SCENE_OVERRIDE_CYCLE[(i + 1) % SCENE_OVERRIDE_CYCLE.length];
}

export function sceneLabel(sceneId) {
  return SCENES.find(s => s.id === sceneId)?.label || '白天';
}

/** 读手动覆盖（storage 注入可测；坏值回 auto）。 */
export function readSceneOverride(storage) {
  try {
    const raw = storage?.getItem?.(SCENE_OVERRIDE_KEY);
    return SCENE_OVERRIDE_CYCLE.includes(raw) ? raw : 'auto';
  } catch { return 'auto'; }
}

/** 写手动覆盖；auto 存 auto（明说跟随时间，不删键装没选过）。 */
export function writeSceneOverride(storage, override) {
  const v = SCENE_OVERRIDE_CYCLE.includes(override) ? override : 'auto';
  try { storage?.setItem?.(SCENE_OVERRIDE_KEY, v); return true; }
  catch { return false; }
}
