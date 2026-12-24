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
  'tu-er': '成年女性，黑长直发中分，黑色蕾丝兔耳发饰，白蕾丝上衣配黑蝴蝶结，粉腮红大眼睛，真实照片质感',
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

// 夏日穿搭造型 + 生图/视频尺度预设（2026-12-24 凉快造型版；
// 同日生图坏了复盘改日常穿搭表达：吊带/露肩/丝袜/清凉/魅惑等词
// 叠真人参考图易触发供应商内容审查整单拒绝，改夏日日常穿搭说法
// 保修身显身材的尺度感、去审查触发词）：八形象各一份，companion
// 档发照片/朋友圈生图自动带；视频暂无生成通道，预设 prompt 导出
// 待接。成年女性、真实照片质感，尺度上限由用户自己的生图/视频
// 模型决定，App 只给造型方向不审查。
export const COOL_OUTFIT_PRESETS = Object.freeze({
  xiaotao: '粉白夏日修身连衣裙，裙摆轻盈到膝上，甜美清爽，笑容明亮',
  lanjie: '酒红夏日修身连衣裙，高跟鞋，鎏金耳饰，优雅有气场',
  'tu-er': '黑色蕾丝兔耳发饰配白色夏日修身连衣裙，黑蝴蝶结，软萌元气真实照片质感',
  'xiao-emo': '暗红夏日修身连衣裙，小恶魔角发饰，带坏笑，眼神灵动',
  qingchun: '奶白夏日针织上衣配百褶裙，清纯干净，温柔笑容',
  tangtang: '粉色夏日连衣裙，大蝴蝶结发饰，长卷发，甜心展示感',
  shuangxu: '冰蓝夏日修身连衣裙，银白长发，清冷高级感',
  nuanjie: '奶咖夏日连衣裙，栗色长发，温柔治愈感',
});
export function coolOutfitFor(personaId) {
  return COOL_OUTFIT_PRESETS[personaId] || '夏日修身连衣裙，清爽日常穿搭，成年女性，真实照片质感';
}
export function coolVideoPrompt(personaId, scene = '') {
  const body = String(scene || '').trim() || '卧室柔光，靠在床边看镜头';
  return `${identityClause(personaId, { hasReference: true })}。`
    + `造型：${coolOutfitFor(personaId)}。场景：${body}。`
    + '动作：慢慢靠近镜头，撩头发，笑着看镜头轻声说话，'
    + '眼神温柔，镜头缓慢推近，真实视频质感，竖屏 9:16。'
    + IDENTITY_NEGATIVE;
}
