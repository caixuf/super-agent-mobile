// 形象固定化（2026-12-23，学 super-agent multimodal/persona.py
// + prompt_craft.py 的机制移植，内容按小桃八形象重写）：
// super-agent 防漂移靠三件套——①canonical/modern/fallback 三级
// 锚点图按场景优先级解析，参考图永远先于文生图；②每角色一份
// identity_clause（STRICTLY PRESERVE 英文强约束 + 中文复述），
// 有参考图时强制前置进 prompt；③negative_prompt 固定后缀。
// 小桃此前漂移根因：朋友圈场景图只在当前形象图是 dataUrl 时才
// 带参考图，预设形象是 assets 路径→纯文生图必漂；身份描述只
// 有一句弱中文。本模块单源：锚点候选顺序、身份子句、负面词、
// prompt 拼装，发照片/朋友圈/形象生成共用，不再各写一份。
//
// 锚点优先级（对齐 super-agent resolve_anchor）：
//   canonical = 用户当前启用的形象图（自定义/生成图，她现在的脸）
//   modern    = 预设 hero 大图（全身/半身，场景生图首选）
//   fallback  = 预设 avatar 方裁（脸部特写，补五官锚定）
// edits 通道最多带 2 张（hero+avatar 双锚：构图锚+脸锚），
// 官方上限 16 张，2 张够且请求体小。

import { ASSISTANT_PRESETS } from './avatar.js';

// 每形象视觉锚点描述：发型/发色/标志配饰/配色，生图时与参考图
// 互相印证（参考图读不到时靠它兜底不漂成路人）。
export const IDENTITY_ANCHORS = Object.freeze({
  xiaotao: '甜美灵动的年轻女性，长发微卷，粉白配色，笑起来眼睛弯弯，柔和亲切',
  lanjie: '成熟御姐，长发微卷，酒红与墨黑配色鎏金点缀，优雅有气场',
  'tu-er': '成年女性，粉白兔耳发饰与蕾丝裙装，软萌元气，圆脸大眼睛',
  'xiao-emo': '成年女性，小恶魔角发饰，暗红蕾丝礼服，魅惑带坏笑',
  qingchun: '成年女性，清纯日常风，奶白针织衫，长直发，温柔干净',
  tangtang: '成年女性，粉色百褶短裙与大蝴蝶结发饰，长卷发，甜心展示型',
  shuangxu: '冷艳女性，银白长发，冰蓝与深空黑配色，清冷克制',
  nuanjie: '温柔姐姐型女性，栗色长发，奶咖与暖白配色，治愈体贴',
});

export const IDENTITY_NEGATIVE = '避免：换脸、变成另一个人、五官变形、'
  + '多余手指、肢体畸形、塑料皮肤、画面文字、水印、拼图、多人同框';

const presetById = (id) => ASSISTANT_PRESETS.find((p) => p.id === id) || null;

export function anchorDescriptor(personaId) {
  return IDENTITY_ANCHORS[personaId] || '成年女性，形象与参考图一致';
}

// 身份子句：有参考图走强约束版（对齐 super-agent
// _DEFAULT_IDENTITY_CLAUSE 的结构：英文 STRICTLY PRESERVE +
// 中文复述 + 只放行发型服饰场景）；无参考图走描述锚定版。
export function identityClause(personaId, { hasReference = false } = {}) {
  const desc = anchorDescriptor(personaId);
  if (!hasReference) {
    return `人物形象固定为：${desc}，每次生成保持同一张脸、同一发型与标志配饰`;
  }
  return 'STRICTLY PRESERVE the exact face, facial features, eye shape, '
    + 'nose, lips and jawline of the woman in image 1 without alteration; '
    + 'she must remain recognizably the same person. '
    + `Her fixed look: ${desc}. `
    + 'Only adapt outfit, pose, action and setting to the scene below. '
    + '（严格保持 image 1 参考图同一人、同一张脸、五官骨相与标志配饰不变，'
    + '只按场景换服饰、姿势与背景，绝不换脸）';
}

// prompt 单源拼装：身份子句前置 + 场景 + 负面后缀。
// 已含 STRICTLY PRESERVE 时不重复前置（对齐 PromptComposer）。
export function composeIdentityPrompt(personaId, scene, { hasReference = false } = {}) {
  const body = String(scene || '').trim();
  if (body.includes('STRICTLY PRESERVE')) return body;
  const clause = identityClause(personaId, { hasReference });
  return [clause, body, IDENTITY_NEGATIVE].filter(Boolean).join('。');
}

// 锚点候选 src 列表（dataUrl 或 assets 路径，调用方转码）：
// 当前形象与目标 persona 一致且有自定义/生成图时它排第一
// （canonical），其后预设 hero（modern）+ avatar（fallback）。
// 目标不是当前形象时只用该 persona 预设双锚，不串别人的脸。
export function anchorCandidates(personaId, currentAssistant = null) {
  const out = [];
  const push = (src) => {
    if (typeof src === 'string' && src && !out.includes(src)) out.push(src);
  };
  const cur = currentAssistant;
  if (cur && cur.presetId === personaId) {
    // 自定义/生成图是 dataUrl 且与预设图不同：她现在的脸优先。
    const preset = presetById(personaId);
    if (typeof cur.src === 'string' && cur.src.startsWith('data:image/')
      && cur.src !== preset?.avatarSrc) push(cur.src);
    push(cur.heroSrc);
    push(cur.src);
  }
  const preset = presetById(personaId);
  if (preset) {
    push(preset.heroSrc);
    push(preset.avatarSrc);
  }
  return out.slice(0, 2);
}
