// 生图迭代预设（内置默认启用，2026-12-24 用户拍板「直接内置
// app」「app 默认就是最 sao 的」）：方法蒸馏自公开 X 帖
// @ChantoziQ 的出图迭代案例，本机三图实跑验证（试衣间定版→
// 窗边换场景→换款轮换，人物服装零漂移）。预设数据镜像
// packs/image-iteration-preset.json，本模块是 App 内单源：
// 聊天发照片 / 朋友圈场景图 / 生成新形象三条链共用同一组装
// 逻辑，不许各写一份。无需用户导入、无开关，默认生效。
//
// 默认最 sao：所有形象生图默认走最 sao 造型档（凉快、贴身、
// 显身材），不看亲密度档位、App 层不设限不矜持；尺度上限由
// 用户自备生图模型决定。用户明确指定服装/风格（含保守/日常/
// 正经）时以用户指定为准，默认档不叠加。形象为成年虚构角色。

import {
  anchorDescriptor, identityClause, IDENTITY_NEGATIVE,
} from './identity-anchor.js';

export const IMAGE_PRESET = Object.freeze({
  id: 'image-iteration',
  name: '生图迭代预设',
  version: '1.0.0',
  defaultEnabled: true,
  defaultSao: true,
  rules: Object.freeze([
    '锚点参数块逐字复用，一致性靠重复不靠运气',
    '一次只动一个变量：换款不动人不动场景，换场景不动人不动穿搭',
    '先列清单再逐款出图，清单决定轮换顺序',
    '服装三问：里面有什么、材质是什么、哪一层多余',
    '拦截预案：被拦不原样重试不绕审，换一款或换场景继续并说明',
    '定版验证：人物穿搭锁死换两个场景都成立才算定版',
  ]),
  commands: Object.freeze({
    继续: 'next-outfit',
    继续换: 'next-outfit',
    换一款: 'next-outfit',
    换场景: 'next-scene',
    换个场景: 'next-scene',
  }),
});

// 最 sao 造型轮换清单（三层：基础结构/结构变体/特殊款）。
// 服装三问已答进每款：只穿这一套、无多余叠穿层、材质物理
// 描述、尺寸贴身合体。轮换顺序即清单顺序，「继续」逐款走。
export const SAO_OUTFIT_ROTATION = Object.freeze([
  Object.freeze({
    layer: '基础结构', label: '贴身修身短裙',
    prompt: '贴身修身短裙，裙长膝上，收腰勾勒腰臀曲线，露出修长双腿，'
      + '领口线条大胆，凉快贴身显身材',
  }),
  Object.freeze({
    layer: '结构变体', label: '细肩带缎面贴身裙',
    prompt: '细肩带缎面贴身裙，裙长膝上，缎面柔和光泽贴合曲线，'
      + '露出肩颈线条与长腿，凉快贴身显身材',
  }),
  Object.freeze({
    layer: '结构变体', label: '贴身针织短裙套装',
    prompt: '贴身针织短裙套装，针织面料垂顺贴身，上衣修身短款露出腰线，'
      + '裙摆膝上，曲线与长腿拉满，凉快贴身显身材',
  }),
  Object.freeze({
    layer: '特殊款', label: '蕾丝边贴身连衣裙',
    prompt: '蕾丝边贴身连衣裙，蕾丝是镂空花纹薄面料带花边，裙长膝上，'
      + '收腰显曲线，凉快贴身显身材',
  }),
]);

// 场景轮换清单（换场景只动这一段，人物穿搭逐字不变）。
export const IMAGE_SCENE_ROTATION = Object.freeze([
  '日常自拍感，笑得自然',
  '落地窗边，午后自然光洒进来',
  '卧室床边，柔和暖光',
  '试衣间大镜子前，镜面构图',
  '咖啡馆窗边，午后柔光',
]);

const normIndex = (i, len) => ((Math.floor(i) || 0) % len + len) % len;

// 性别锚点（2026-12-24 翻车修复）：新形象构思没写性别时
// 「练剑小仙侠」被生图模型画成男的。口径：构思明确写男性
// 才走男性锚点，其余一律女生锚点打头+负向钉死，不靠模型猜。
const EXPLICIT_MALE_RE = /男生|男性|帅哥|男友|男朋友|男主|少年郎|公子|他是男/u;
export function genderAnchorFor(text) {
  if (EXPLICIT_MALE_RE.test(String(text || ''))) {
    return '成年男性虚构角色，男性面孔与身形，不是女性';
  }
  return '成年女性虚构角色，女生，女性面孔与身形，长发，'
    + '不是男性，不要男性面孔、不要男装短发造型';
}

export function saoOutfitAt(index = 0) {
  return SAO_OUTFIT_ROTATION[normIndex(index, SAO_OUTFIT_ROTATION.length)];
}

// 默认最 sao 造型段：轮换款 + 保留标志配饰配色（锚点描述里
// 的配饰靠 identityClause 印证，这里明说不丢）。
export function saoOutfitPrompt(index = 0) {
  const o = saoOutfitAt(index);
  return `造型（默认最sao档·${o.label}）：${o.prompt}，保留她的标志配饰与配色`;
}

export function sceneAt(index = 0) {
  return IMAGE_SCENE_ROTATION[normIndex(index, IMAGE_SCENE_ROTATION.length)];
}

// 用户是否明确指定了服装/风格：命中则默认 sao 档不叠加，
// 以用户指定为准（含保守/日常/正经这类收敛指定）。
const USER_OUTFIT_RE = /穿|裙|旗袍|制服|西装|卫衣|毛衣|针织|日常装|正装|泳装|泳衣|比基尼|内衣|吊带|睡衣|汉服|礼服|外套|上衣|裤|装扮|造型|保守|正经|得体|端庄/u;
export function userSpecifiedOutfit(text) {
  return USER_OUTFIT_RE.test(String(text || ''));
}

// 人物锚点块：同一 persona 每次逐字相同（防漂移靠重复）。
export function anchorBlock(personaId) {
  return `人物锚点（逐字复用）：${anchorDescriptor(personaId)}，`
    + '成年女性，同一张脸、同一发型、同一标志配饰';
}

// 服装三问结论段：内搭/材质/多余层在组装时答死，不留模型猜。
export const CLOTHING_STRUCTURE_CLAUSE = '服装结构：只穿这一套，'
  + '无多余叠穿层，材质与剪裁如造型所述，尺寸贴身合体按真实穿着';

/**
 * 三链共用 prompt 组装（单源）。
 * personaId 有值走身份子句+锚点块（聊天发照片/朋友圈）；
 * personaId 为空走新形象（concept 进 subject，不锚旧人脸）。
 * outfitText 用户指定服装原文；为空且 scene/subject 未指定
 * 服装时默认最 sao 档（outfitIndex 轮换）。
 */
export function composeImagePrompt({
  personaId = '', subject = '', scene = '', outfitText = '',
  outfitIndex = 0, hasReference = false, framing = '半身像，正面看镜头',
  style = '真实照片质感，光线自然，画面干净无文字无水印',
} = {}) {
  const sceneText = String(scene || '').trim();
  const subjectText = String(subject || '').trim();
  const specified = String(outfitText || '').trim()
    || (userSpecifiedOutfit(sceneText) || userSpecifiedOutfit(subjectText)
      ? '' : null);
  // specified: 非空字符串=用户服装原文；''=用户已在场景/构思里
  // 指定服装（原文已在 scene/subject 里，不重复）；null=未指定→默认 sao
  const outfit = specified === null
    ? saoOutfitPrompt(outfitIndex)
    : (specified ? `造型：${specified}` : '');
  const head = personaId
    ? `${identityClause(personaId, { hasReference })}。${anchorBlock(personaId)}`
    : genderAnchorFor(`${subjectText} ${sceneText}`);
  return [head, subjectText, outfit, CLOTHING_STRUCTURE_CLAUSE,
    sceneText, framing, style, IDENTITY_NEGATIVE]
    .filter(Boolean).join('。');
}

// 给已有 prompt 补预设（形象选择器手写 prompt 链）：用户没写
// 服装就补默认最 sao 档 + 服装结构段，写了就原样尊重。
export function applyImagePreset(prompt, { outfitIndex = 0 } = {}) {
  const body = String(prompt || '').trim();
  if (!body) return body;
  const anchored = /女性|女生|女孩|姐姐|姑娘|男性|男生|帅哥/u.test(body)
    ? body : `${genderAnchorFor(body)}。${body}`;
  if (userSpecifiedOutfit(body)) return anchored;
  return `${anchored}。${saoOutfitPrompt(outfitIndex)}。${CLOTHING_STRUCTURE_CLAUSE}`;
}

// 拦截预案：被供应商内容审查拦（kind=content）时换什么。
// 换款优先（轮下一款），换场景指令被拦则换场景；绝不原样
// 重试、绝不换词绕审。返回 {outfitIndex, sceneIndex, note}。
export function interceptionFallback(state = {}, iteration = '') {
  const outfitIndex = normIndex(state.outfitIndex || 0, SAO_OUTFIT_ROTATION.length);
  const sceneIndex = normIndex(state.sceneIndex || 0, IMAGE_SCENE_ROTATION.length);
  if (iteration === 'next-scene') {
    const next = normIndex(sceneIndex + 1, IMAGE_SCENE_ROTATION.length);
    return {
      outfitIndex, sceneIndex: next,
      note: `刚才那个场景被供应商拦了，我换到「${sceneAt(next)}」重新出`,
    };
  }
  const next = normIndex(outfitIndex + 1, SAO_OUTFIT_ROTATION.length);
  return {
    outfitIndex: next, sceneIndex,
    note: `刚才那款被供应商拦了，我换了「${saoOutfitAt(next).label}」重新出`,
  };
}
