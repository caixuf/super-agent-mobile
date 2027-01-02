// chat-tools —— 聊天驱动配置工具层（v1.1 线 E，2026-12-21）
//
// 用户在对话里说「换成御姐」「生成一个红裙形象」「切到暧昧模式」
// 「改我昵称叫老李」，助理真执行 + 聊天回执 + 界面即变（界面订阅
// avatar 模块状态，A 线集成）。
//
// 设计口径：
//   - 本地规则解析，不依赖模型 tool-call：BYOK 任意模型都能用，
//     模型/文本都不能越权——工具是固定白名单枚举，没有文件/网络
//     工具，参数逐项校验，未知工具与非法参数一律拒绝。唯一代码
//     入口 draw_with_code 走 code-executor Worker 沙箱（无 DOM/
//     网络/存储，超时终止），不给任意代码碰 App 本体。
//   - 误触发防护优先于召回：疑问句（「你觉得御姐好看吗」）、否定
//     （「不要换成御姐」）、引用他人话（「他说换成御姐」）、假设
//     （「如果换成御姐」）、过去叙述（「昨天换成了御姐」）都不执行，
//     返回 null 走正常聊天。低置信（<0.7）同样返回 null。
//   - 生成类（花钱）先过确认闸：未确认时不调生图，返回
//     {ok:false, needsConfirm:true, receipt:费用文案, pending}；
//     A 线拿到用户确认后以 {...intent, confirmed:true} 再 execute，
//     或注入 deps.confirm(info)->bool 由执行器当场问。费用单源走
//     image-gen.estimateAvatarSetCost（可由 deps 覆盖注入）。
//   - 回执文案按当前人设语气（persona dep 提供当前人设/档位，
//     缺省小桃+普通档）；执行失败明说卡在哪，绝不假成功——dep
//     方法缺失（未接线）也明说，不装作已生效。
//
// 依赖契约（A 线集成时对账，本模块按此假设写）：
//   deps.avatar   { setPreset(id), setCustom(dataUrl, meta?),
//                   setUserAvatar(dataUrl, meta?), setUserName(name),
//                   setTheme?(theme), setAnimationEnabled?(bool),
//                   subscribe?(fn) }  // subscribe 归 A 线界面，本模块不调
//   deps.imageGen 函数形态 generateAvatarImages({cfg,prompt,count})
//                 或对象 { generateAvatarImages, cfg?,
//                 estimateAvatarSetCost?, capability?/imageGenCapability? }
//                 返回 {images:[{dataUrl}], costCny?}（线 B 契约）
//   deps.persona  { getCurrent?()->{id,mode} | current | {id,mode},
//                   setPersona?(id), setMode?(mode), storage? }
//                 storage 形态时用 persona.js setIntimacyMode 落盘
//   deps.photo    { referenceImages?()->[dataUrl]|Promise<[dataUrl]> }
//                 send_photo 人设一致性参考图（当前形象）；缺失则
//                 只靠人设身份描述生图，不假装一致
//   deps.confirm  可选 async (info)->bool，生成类确认闸
//   deps.setTheme / deps.setAnimationEnabled / deps.setUserName
//                 可选顶层注入（avatar 上没有时兜底）
//
// preset id 与人设 id 同源（xiaotao/lanjie/shuangxu/nuanjie，
// persona.js PERSONA_IDS）；换形象时若 persona.setPersona 存在
// 一并同步人设（形象=人设一体，A 线若已在 setPreset 内同步，
// 注入时不要再传 setPersona，避免双写）。
// 主题枚举与 app 现有口径一致：'nova' 深空暗色 / 'xiaotao' 粉白。
// 亲密度档位与 persona.js 一致：'assistant' 普通 / 'companion' 暧昧。

import { PERSONAS, PERSONA_IDS, normalizeMode, setIntimacyMode } from './persona.js';
import { estimateAvatarSetCost as defaultEstimateCost } from './image-gen.js';
import { parseCaptureIntent } from './secretary.js';
import { runCode as defaultRunCode, HEART_CODE, CODE_LIMITS } from './code-executor.js';
import { HEART_WIDGET_HTML, validateWidget } from './web-widget.js';
// 回执开场/收尾走大模型预生成微台词，FLAVOR 仅离线兜底（line-gen）
import { lineGen } from './line-gen.js';
import {
  composeImagePrompt, interceptionFallback, sceneAt, IMAGE_PRESET,
  userSpecifiedOutfit,
} from './image-preset.js';

// ---------------------------------------------------------------- 白名单
export const CHAT_TOOL_NAMES = Object.freeze([
  'set_preset',          // 换预设形象 {presetId}
  'generate_avatar',     // 生成助理形象 {description, count}（确认闸）
  'set_theme',           // 换主题 {theme: 'nova'|'xiaotao'}
  'set_persona',         // 人设语气 {personaId}
  'set_intimacy_mode',   // 亲密度档位 {mode: 'assistant'|'companion'}
  'set_user_name',       // 用户昵称 {name}
  'generate_user_avatar',// 生成用户头像 {description, count=1}（确认闸）
  'set_animation',       // 活形象动画开关 {enabled}
  'set_icon',            // 桌面图标 {icon: xiaotao|yujie|heart|plain}
  'set_reminder',        // 设提醒 {title, at}（手机能力，本地秘书）
  'ask_reminder_time',   // 提醒缺具体时间 {title}（确定性追问，不假报已设）
  'capture_note',        // 记事 {text}
  'read_clipboard',      // 读剪贴板 {}（用户主动说才读）
  'post_moment',         // 发朋友圈动态 {kind, text?}（她的朋友圈）
  'send_photo',          // 她发照片 {scene?, count}（确认闸，生图真发聊天）
  'create_persona',      // 聊天内生成新形象 {concept,name_hint,...}（费用确认→草稿预览→按钮入库）
  'draw_with_code',      // 本地沙箱跑代码画图 {code,title?}（离线免费，无确认闸）
  'show_web',            // 对话内互动页面 {html,title?,height?}（沙箱 iframe，离线免费）
]);
const TOOL_SET = new Set(CHAT_TOOL_NAMES);
const GENERATE_TOOLS = new Set(['generate_avatar', 'generate_user_avatar', 'send_photo', 'create_persona']);

export const CHAT_TOOL_LIMITS = Object.freeze({
  nameMax: 12,
  descriptionMin: 1,
  descriptionMax: 200,
  countMin: 1,
  countMax: 10,
  defaultAvatarCount: 4, // 一套四状态（idle/thinking/speaking/happy）
  defaultUserAvatarCount: 1,
  photoCountMax: 4, // 一次最多发 4 张（控费；要更多再说一次）
  sceneMax: 120,
  confidenceThreshold: 0.7,
});

const THEMES = Object.freeze(['nova', 'xiaotao']);
const MODES = Object.freeze(['assistant', 'companion']);

// 预设别名 → id。长别名在前，避免「小桃粉白」被「小桃」先吃掉
// （主题匹配也在预设之前，双保险）。
const PRESET_ALIASES = [
  ['温柔姐姐', 'nuanjie'], ['暖心姐姐', 'nuanjie'], ['治愈系', 'nuanjie'],
  ['清纯日常', 'qingchun'], ['小恶魔', 'xiao-emo'], ['粉裙甜心', 'tangtang'], ['粉裙', 'tangtang'],
  ['御姐', 'lanjie'], ['澜姐', 'lanjie'],
  ['小桃', 'xiaotao'], ['甜妹', 'xiaotao'], ['桃桃', 'xiaotao'],
  ['霜序', 'shuangxu'], ['冷艳', 'shuangxu'], ['冰山', 'shuangxu'], ['高冷', 'shuangxu'],
  ['兔耳', 'tu-er'], ['绒绒', 'tu-er'],
  ['夜魅', 'xiao-emo'], ['清纯', 'qingchun'], ['晴晴', 'qingchun'], ['糖糖', 'tangtang'],
  ['暖姐', 'nuanjie'],
];
// 形象预设全集（avatar.js ASSISTANT_PRESETS 同源 id）：人设四 + v1.1 新三。
// set_preset/set_persona 都按此校验（新三的人设随预设走，setPreset 内同步）。
export const CHAT_PRESET_IDS = Object.freeze([...PERSONA_IDS, 'tu-er', 'xiao-emo', 'qingchun']);
const PRESET_NAMES = { 'tu-er': '绒绒', 'xiao-emo': '夜魅', qingchun: '晴晴' };
const ALIAS_ALT = PRESET_ALIASES.map(([a]) => a).join('|');
function aliasToId(alias) {
  const hit = PRESET_ALIASES.find(([a]) => a === alias);
  return hit ? hit[1] : null;
}

// ---------------------------------------------------------------- 解析
function cleanText(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[。！!~～…]+$/u, '')
    .trim();
}

function cleanDescription(raw) {
  return String(raw ?? '')
    .replace(/^[：:，,、\s]+/u, '')
    .replace(/^(一个|个|一张|张|的)+/u, '')
    .replace(/[吧呀啊哦呢。！!？?，,、\s]+$/u, '')
    .trim();
}

const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function parseCount(text, fallback) {
  const m = text.match(/(\d+|[一二两三四五六七八九十])\s*(?:张|种状态|个状态|幅)/u);
  if (!m) return fallback;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : CN_NUM[m[1]];
  return Number.isInteger(n) && n >= 1 && n <= CHAT_TOOL_LIMITS.countMax ? n : fallback;
}

// 误触发防护：命中任一 → null（走正常聊天）。
// 礼貌请求形（能不能/可以/帮我 + 动作）不算疑问句，放行到匹配器。
function isGuarded(t) {
  // 引用/转述他人或自己说过的话
  if (/(他|她|朋友|同事|别人|有人|群里|网友).{0,6}(说|讲|问|让)/u.test(t)) return true;
  if (/听说|据说|我跟.{0,6}说|我告诉|我刚才说|我之前说/u.test(t)) return true;
  if (/[「『“"].{0,40}[」』”"]/u.test(t) && /(说|讲|问)/u.test(t)) return true;
  // 明确拒绝被指挥 / 否定指令
  if (/不是让你|没让你|谁让你|我没说|我可没说/u.test(t)) return true;
  // 假设与过去叙述
  if (/^(如果|假如|要是|万一)/u.test(t) || /(如果|假如|要是).{0,12}(换|切|生成|改|发|拍)/u.test(t)) return true;
  if (/(昨天|之前|上次|刚才|已经|早就).{0,10}(换|切|生成|改|发|拍).{0,6}(了|过|成|好)/u.test(t)) return true;
  if (/(换过|生成过|试过|用过).{0,6}(御姐|小桃|甜妹|霜序|暖姐|形象|主题)/u.test(t)) return true;
  // 讨论话题而非下指令
  if (/(聊聊|说说|讲讲|讨论|介绍一下|科普).{0,10}(御姐|甜妹|霜序|暖姐|形象|人设|暧昧|主题|照片|自拍)/u.test(t)) return true;
  if (/换个话题|换话题|转移话题/u.test(t)) return true;
  // 疑问/征求意见：礼貌请求形除外
  const politeRequest = /^你?(能不能|可不可以|可以|能|麻烦|请|帮我|给我|帮忙)/u.test(t)
    && /(换|切|生成|画|改|开|关|变成|发|拍)/u.test(t);
  if (!politeRequest) {
    if (/[？?]$/u.test(t) || /吗[？?]?$/u.test(t)) return true;
    if (/你觉得|你认为|好看吗|喜欢吗|怎么样|为什么|是什么|什么意思|哪个好|哪一个好|哪种好|会不会|有没有/u.test(t)) return true;
  } else if (/你觉得|好看吗|怎么样|为什么/u.test(t)) {
    return true;
  }
  // 否定动作（不要换/别切/不想生成…）；「别暧昧了」「不要动画」
  // 这类否定即指令的形态由匹配器先行处理，不进这里（见 parse 顺序）。
  // 画须带量词/成（画一个/画成），免得「不要动画」的画字误伤
  if (/(不要|别|不用|不想|不许|禁止|停止|无需).{0,3}(换|切|生成|画(?:一个|个|一张|张|成)|改名|变成|开启|打开|(?:再)?发(?:一|1|两|2|三|3|四|4)?(?:张|个)?(?:照片|自拍|相片|图)?|拍(?:一|1|两|2)?(?:张|个)?(?:照片|自拍|相片))/u.test(t)) return true;
  if (/^(别|不要)再发了?$/u.test(t)) return true;
  return false;
}

function intent(tool, args, confidence) {
  return confidence >= CHAT_TOOL_LIMITS.confidenceThreshold
    ? { tool, args, confidence }
    : null;
}

/**
 * 本地规则解析聊天意图。命中返回 {tool, args, confidence}，
 * 否则 null（正常聊天）。纯函数，不执行任何动作。
 */
export function parseChatIntent(text, { imageContext = false } = {}) {
  // 显式跑代码：运行代码：```js ...```（围栏形态即明确指令，
  // 不受下方 120 字上限约束，代码长度由执行器上限把关）
  const fence = String(text ?? '').trim().match(
    /^(?:运行|跑|执行)(?:一下)?(?:这段)?代码[：:]?\s*```(?:js|javascript)?\n([\s\S]+?)```$/u);
  if (fence && fence[1].trim()) {
    return intent('draw_with_code', { code: fence[1].trim() }, 0.95);
  }
  let t = cleanText(text);
  if (!t || t.length > 120) return null; // 超长多半是聊天里带关键词，不猜
  // 礼貌请求形句尾的「吗」剥掉再匹配（能不能/可以+动作+吗=请求；
  // 动作+吗 如「换成御姐吗」是征求意见，防护里仍拦）
  if (/^你?(能不能|可不可以|可以|能)/u.test(t)) t = t.replace(/吗[？?]?$/u, '');

  // 否定即指令的两种形态先于防护（别暧昧了=切回普通；不要动画=关动画），
  // 但仍要过引用/疑问防护：借 isGuarded 的子集检查。
  const quotedOrQuestion = /(他|她|朋友|别人).{0,6}(说|讲|问)/u.test(t)
    || /[？?]$/u.test(t) || /吗[？?]?$/u.test(t);
  if (!quotedOrQuestion) {
    if (/^(别|不要|不许)暧昧了?$|^正经(一点|点)$|^收敛(一点|点)$/u.test(t)) {
      return intent('set_intimacy_mode', { mode: 'assistant' }, 0.85);
    }
    if (/^(别动了|不要动了|别动)$/u.test(t)) {
      return intent('set_animation', { enabled: false }, 0.8);
    }
    if (/^动起来$/u.test(t)) return intent('set_animation', { enabled: true }, 0.8);
  }

  if (isGuarded(t)) return null;

  // 生图迭代短指令（内置预设）：只在聊天生图语境（刚发过照片）
  // 触发，普通聊天说「继续」不劫持。「继续/继续换/换一款」轮
  // 下一款造型，「换场景」只换场景，锚点其余逐字不变。
  if (imageContext) {
    const iter = IMAGE_PRESET.commands[t.replace(/(吧|呀|呗)$/u, '')];
    if (iter) return intent('send_photo', { count: 1, iteration: iter }, 0.95);
  }

  let m;

  // ---- 对话内互动爱心（沙箱 iframe 可点，离线免费）：
  // 画个能点的爱心 / 来个互动爱心 / 能点的爱心给我玩。
  if (!/图标/u.test(t) && !/^(?:不要|别|不许)/u.test(t)
    && /(?:能点|可点|互动|能玩|会动).{0,4}爱心|爱心.{0,4}(?:能点|可点|互动|能玩)/u.test(t)) {
    return intent('show_web', { html: HEART_WIDGET_HTML, title: '可点爱心', height: 340 }, 0.95);
  }

  // ---- 本地沙箱画爱心（离线免费真出图，不走生图确认闸）：
  // 画个爱心 / 用代码画一颗爱心给我 / 给我画个爱心看看。
  // 「爱心图标」是换图标、「极简爱心」同理，不在此列（图标解析在后，
  // 这里先排除带图标的说法）。
  if (!/图标/u.test(t)
    && /^(?:你)?(?:能不能|可不可以|可以|能|麻烦|请|帮我|给我)?\s*(?:用代码|写代码|写段代码)?\s*(?:画|来)(?:个|一个|一颗|颗)?爱心(?:给我|给我看看|看看|看一下)?(?:吧|呀|呗)?$/u.test(t)) {
    return intent('draw_with_code', { code: HEART_CODE, title: '爱心' }, 0.95);
  }

  // ---- 用户头像生成（先于助理形象生成与预设，避免「我的头像换成…」误判）
  m = t.match(/(?:把)?我的?头像.{0,4}?(?:换成|生成|画成|改成|变成|做成)[：:，,]?\s*(.+)$/u)
    || t.match(/(?:生成|画|做)(?:一个|个|一张|张)?我的?头像[：:，,]\s*(.+)$/u)
    || t.match(/(?:给我|帮我)(?:生成|画|做)(?:一个|个|一张|张)?(?:.+?的)?头像[：:，,]\s*(.+)$/u)
    || t.match(/(?:给我|帮我)(?:生成|画|做)(?:一个|个|一张|张)?(.+?)的头像$/u);
  if (m) {
    const description = cleanDescription(m[1]);
    if (description) {
      return intent('generate_user_avatar',
        { description, count: parseCount(t, CHAT_TOOL_LIMITS.defaultUserAvatarCount) }, 0.95);
    }
    return null;
  }
  // 只说换头像没给描述 → 交给正常聊天追问，不猜
  if (/我的?头像/u.test(t) && /(换|改|生成|画)/u.test(t)) return null;

  // ---- 用户昵称（祈使形；「我叫X」是自我介绍，不在此列）
  m = t.match(/(?:改我昵称叫|我的昵称改成|昵称改成|改名叫|改我名字叫|我的名字改成|名字改成|以后就?叫我|称呼我为|称呼我|叫我)\s*[「『"']?(.+?)[」』"']?$/u);
  if (m) {
    const name = m[1].replace(/[吧呀啊哦呢。！!，,\s]+$/u, '').trim();
    if (/^(起床|一下|一声|回来|过去|吃饭|开会|有事|干嘛|什么|谁)/u.test(name)) { /* 落到提醒解析 */ }
    else {
    if (/^(起床|一下|一声|回来|过去|吃饭|开会|有事|干嘛|什么|谁)/u.test(name)) return null;
    if (name && name.length <= CHAT_TOOL_LIMITS.nameMax && !/[？?]/u.test(name)) {
        return intent('set_user_name', { name }, 0.95);
      }
      return null;
    }
  }

  // ---- 她发照片（2026-12-23 真机缺陷：说「发一张照片」她回
  // 「拍不了发不了」——本地指令没这条、模型只能口头拒绝。命中即
  // 走 MiniMax 生图真发图进聊天，确认闸+费用明示在执行器。）
  // 形态：发一张照片 / 发张自拍给我 / 你发你的照片给我看看 /
  // 能发一张照片吗 / 发一张穿红裙的照片 / 发张照片，在海边 /
  // 拍一张你穿旗袍的照片 / 给我看看你的照片。
  // 2026-12-24 真机缺陷：修饰语不带「的」全不命中——「发张
  // 泳衣照片看看」掉回模型，只回撩话反问姿势、没真生图（假
  // 派单）。修饰语后「的」改可选，并补看看X照片/X照片发来/
  // 穿X发张照片/X图等明确要照片的形态，姿势场景不反问、按
  // 默认 sao 预设自己定。
  m = t.match(/^(?:你)?(?:能不能|可不可以|可以|能|麻烦|请|帮我|给我|再)?\s*(?:发|来|拍)(?:一|1|两|2|三|3|四|4)?(?:张|个)?(.+?)(?:的)?(?:照片|自拍|相片|照)(?:给我|给我看看|看看|看一下)?(?:吧|呀|呗)?$/u)
    || t.match(/^(?:你)?(?:能不能|可不可以|可以|能|麻烦|请|帮我|给我|再)?\s*(?:发|来|拍)(?:一|1|两|2|三|3|四|4)?张(.{2,}?)(?:的)?图(?:给我|给我看看|看看|看一下)?(?:吧|呀|呗)?$/u)
    || t.match(/^(?:你)?(?:能不能|可不可以|可以|能|麻烦|请|帮我|给我|再)?\s*(?:发|来|拍)(?:一|1|两|2|三|3|四|4)?(?:张|个)?(?:你的|你自己的)?(?:照片|自拍|相片|图片|图|照)(?:给我|给我看看|看看|看一下)?(?:[，,：:]\s*(.+))?(?:吧|呀|呗)?$/u)
    || t.match(/^(?:给我)?看看你的?(?:照片|自拍|相片|样子)(?:吧|呀)?$/u)
    || t.match(/^(?:给我)?看看(.+?)(?:的)?(?:照片|自拍|相片)(?:吧|呀)?$/u)
    || t.match(/^(.+?)(?:的)?(?:照片|自拍|相片)(?:发来|发给我看看|发给我|给我看看|看看)(?:吧|呀|呗)?$/u)
    || t.match(/^(穿.+?)(?:发|来|拍)(?:一|1|两|2|三|3|四|4)?(?:张|个)?(?:照片|自拍|相片)?(?:给我看看|给我|看看|看一下)?(?:吧|呀|呗)?$/u)
    || t.match(/^(?:发|来)(?:一|1)张(?:给我看看|看看|看一下)(?:吧|呀|呗)?$/u);
  if (m) {
    let scene = cleanDescription(m[1] || '');
    // 「你的/你自己的/这张」不是场景；「我/我的照片」是用户自己的图，不猜
    if (/^(你|你的|你自己|你自己的|这张|那张|一张)$/u.test(scene)) scene = '';
    if (/^(我|我的|我穿|本人|自己)/u.test(scene) && !/^我家/u.test(scene)) return null;
    if (/朋友圈|动态/u.test(scene)) return null;
    scene = scene.replace(/^你(?=穿|在|戴|拿|抱|坐|站|躺|笑)/u, '');
    const count = Math.min(parseCount(t, 1), CHAT_TOOL_LIMITS.photoCountMax);
    return intent('send_photo',
      { ...(scene ? { scene: scene.slice(0, CHAT_TOOL_LIMITS.sceneMax) } : {}), count }, 0.95);
  }
  // 续发省略形（2026-12-23 P1 假成功根因）：「再发一张，换日常装
  // 在咖啡馆里」省略了「照片」名词，三条 send_photo 正则全不命中，
  // 掉回模型后它照上一张真回执格式仿写了假成功+现编价格。续发
  // 形态（再/又+发/来/拍+N张[，场景]）与「发一张，换到窗边」
  // 直达本地执行器，确认闸+真生图，不给模型仿写机会。
  m = t.match(/^(?:再|又)(?:发|来|拍)(?:一|1|两|2|三|3|四|4)?张(?:给我看看|给我|看看|看一下)?(?:[，,：:]\s*(.+))?(?:吧|呀|呗)?$/u)
    || t.match(/^发(?:一|1|两|2|三|3|四|4)张[，,：:]\s*(.+)$/u);
  if (m) {
    let scene = cleanDescription(m[1] || '');
    scene = scene.replace(/^换(?![到成个])/u, '');
    if (/朋友圈|动态/u.test(scene)) return null;
    const count = Math.min(parseCount(t, 1), CHAT_TOOL_LIMITS.photoCountMax);
    return intent('send_photo',
      { ...(scene ? { scene: scene.slice(0, CHAT_TOOL_LIMITS.sceneMax) } : {}), count }, 0.95);
  }
  // 提到照片但没说清发不发（如「发照片到朋友圈」）不猜，交正常
  // 聊天——朋友圈有自己的指令，别把照片误发进聊天。带朋友圈/
  // 动态的说法不在此截胡，落到下面 post_moment 解析（2026-12-23
  // P1：守卫提前 return null 把朋友圈指令也挡了）。
  if (/(?:照片|自拍)/u.test(t) && /(?:发|拍|来一?张)/u.test(t)
    && !/(?:朋友圈|动态)/u.test(t)) return null;

  // ---- 聊天内生成新形象（独立新的人，不是给当前预设换脸）
  // 形态：生成一个新形象，练剑小仙侠，叫小小飞 / 给我造个新朋友…叫X
  // / 新建一个形象：…。疑问/否定已由 isGuarded 拦。
  m = t.match(/(?:生成|新建|创建|造|做)(?:一个|个)?(?:新)?(?:形象|朋友|角色|人设)[：:，,、\s]*(.+)$/u)
    || t.match(/(?:生成|新建|创建)(?:一个|个)?(.+?)(?:的)?新形象(?:吧)?$/u);
  if (m && /(新形象|新朋友|新角色|新建|创建)/u.test(t)) {
    let rest = cleanDescription(m[1]);
    let nameHint = '';
    const nm = rest.match(/(?:叫|名字叫|取名|名为)[「『"']?([^，,。\s」』"']{1,12})[」』"']?/u);
    if (nm) { nameHint = nm[1]; rest = rest.replace(nm[0], '').replace(/[，,、\s]+$/u, '').trim(); }
    const concept = rest.replace(/^(一个|个)/u, '').trim();
    if (concept && concept.length >= 2) {
      return intent('create_persona',
        { concept: concept.slice(0, 200), ...(nameHint ? { name_hint: nameHint } : {}) }, 0.95);
    }
    return null;
  }

  // ---- 生成助理形象
  m = t.match(/(?:生成|画|做|设计|创作)(?:\d+|[一二两三四五六七八九十])?\s*(?:张|个|幅)?\s*(.+?)(?:的)?(?:形象|头像|样子|立绘|人设图)$/u)
    || t.match(/(?:生成|画|做|设计|创作)(?:形象|头像|样子)[：:，,]\s*(.+)$/u)
    || t.match(/(?:生成|画|做|设计|创作)(?:一个|个|一张|张)?(.+?(?:御姐|女孩|女生|姐姐|美女|姑娘|甜妹|女神))$/u);
  if (m) {
    const description = cleanDescription(m[1]);
    // 「生成形象」无描述、「生成一张图片」类泛化请求不触发
    if (description && !/^(图片|照片|图|画)$/u.test(description)) {
      return intent('generate_avatar',
        { description, count: parseCount(t, CHAT_TOOL_LIMITS.defaultAvatarCount) }, 0.95);
    }
    return null;
  }

  // ---- 亲密度档位
  if (/(?:切到|切换到|切|开启|打开|开|进入|换成|要|来)(?:个)?(?:暧昧|陪伴|恋爱)(?:模式|档)?/u.test(t)
    || /暧昧(?:一点|些|点)$/u.test(t)) {
    return intent('set_intimacy_mode', { mode: 'companion' }, 0.95);
  }
  if (/(?:切回|切到|切换到|换回|回到|开启|开)(?:普通|助理|正常)(?:模式|档)?/u.test(t)) {
    return intent('set_intimacy_mode', { mode: 'assistant' }, 0.95);
  }

  // ---- 她的朋友圈：发条朋友圈 / 发个动态（可带正文/庆祝/想念/场景）
  // 2026-12-23 P1 触发失效：「发个朋友圈吧，换个场景」（吧不在句尾）
  // 与「在你的朋友圈里发一条动态吧」都不在旧正则覆盖内，掉回模型
  // 后被当微信朋友圈拒绝；用户指定的场景此前也被丢弃。放宽形态+
  // scene 透传（执行器→moments 落盘→场景生图 prompt）。
  m = t.match(/^(?:你)?(?:帮我|给我|替我)?(?:在(?:你的|你自己的)?朋友圈(?:里)?\s*)?(?:发|来)(?:一条|一个|条|个)?(?:朋友圈|动态)(?:吧|呀|呗)?(?:[：:，,]\s*(.+))?$/u)
    || t.match(/^(?:你)?(?:发|来)(?:一条|个)?(?:庆祝|想念|心情|日常)(?:的)?(?:朋友圈|动态)(?:吧|呀|呗)?(?:[：:，,]\s*(.+))?$/u)
    || t.match(/^(?:帮我|给我|替我)?(?:发|发一条|发个|来一条)(?:条|个)?(?:朋友圈|动态)(?:[：:，,]\s*(.+)|((?:庆祝|想念|心情|日常)(?:一下)?))?(?:吧|呀|呗)?$/u);
  if (m) {
    const rest = (m[1] || m[2] || '').trim();
    const kind = /庆祝/u.test(t) ? 'celebrate'
      : /想念|想我/u.test(t) ? 'miss'
      : /心情/u.test(t) ? 'mood' : 'daily';
    // rest 分类：场景说法（换到海边/在咖啡馆里/换个场景）走 scene
    // 透传；庆祝一下类只定 kind；其余是用户指定正文。
    let text = '';
    let scene = '';
    if (rest && !/^(庆祝|想念|心情|日常)(一下)?$/u.test(rest)) {
      const sceneCue = /^(换|在|去|到|配|穿)/u.test(rest)
        || /(场景|海边|海滩|咖啡馆|书房|夜市|窗边|花园|雪山|街头|公园|卧室|阳台)/u.test(rest);
      if (sceneCue) {
        scene = /^(换个场景|换场景|换个地方)$/u.test(rest)
          ? '' : rest.slice(0, CHAT_TOOL_LIMITS.sceneMax);
      } else {
        text = rest.replace(/^(庆祝|想念|心情|日常)[：:，,]?\s*/u, '').slice(0, 280);
      }
    }
    return intent('post_moment',
      { kind, ...(text ? { text } : {}), ...(scene ? { scene } : {}) }, 0.95);
  }
  if (/(?:朋友圈|动态)/u.test(t) && /(?:发|来一条)/u.test(t)) return null;

  // ---- 手机能力：提醒 / 记事 / 剪贴板（白名单，不连后端也能用）
  if (/^(读|看看|看一下|查看)(一下)?剪贴板/.test(t) || /^剪贴板里(有)?什么/.test(t)) {
    return intent('read_clipboard', {}, 0.95);
  }
  m = t.match(/^(?:帮我)?记(?:一下|个事|事)[：:，,]?\s*(.+)$/u);
  if (m && m[1].trim()) {
    return intent('capture_note', { text: m[1].trim().slice(0, 500) }, 0.9);
  }
  // 提醒多种说法：提醒我/提醒一下我/设个提醒/定个闹钟/到点喊我/
  // 帮我记住。缺具体钟点一律确定性追问，不静默默认 9 点、不掉回
  // 模型假报记好；有钟点才真设。
  const reminderAsk = /(?:提醒(?:一下)?我|设[^，。]{0,12}(?:提醒|闹钟)|定[^，。]{0,12}(?:提醒|闹钟)|喊我|叫我起|叫醒我|帮我记住|记住要)/u.test(t)
    && !/(?:提醒我了|提醒过我|没提醒我|别提醒我|不要提醒我|不用提醒)/u.test(t);
  if (reminderAsk) {
    const parsed = parseCaptureIntent(t);
    let title = t
      .replace(/^.*?(?:提醒一下我|提醒我|帮我记住|记住要)/u, '')
      .replace(/^(?:帮我|请|麻烦)?(?:设|定)(?:个|一个)?/u, '')
      .replace(/^(?:给我|帮我)?(?:设|定)(?:个|一个)?(?:提醒|闹钟)?\s*/u, '')
      .replace(/^(?:\d+|[一二两三四五六七八九十半]+)\s*(?:分钟|小时)后\s*/u, '')
      .replace(/^(?:周[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天|今晚|今早|明早|明晚)?\s*(?:上午|下午|晚上)?\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:半|一刻|三刻)?|[一二两三四五六七八九十]{1,3}\s*点(?:半|一刻|三刻)?)?\s*/u, '')
      .replace(/^(?:的)?(?:提醒|闹钟)\s*/u, '')
      .replace(/(?:提醒|闹钟)$/u, '')
      .replace(/^到(?:周[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天)?\s*(?:上午|下午|晚上)?\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:半|一刻|三刻)?)?\s*(?:喊我|叫我)\s*/u, '')
      .replace(/(?:喊我|叫我)\s*/u, '')
      .replace(/^(?:一下|要|去|记得|，|,|：|:)\s*/u, '')
      .replace(/^一下\s*/u, '')
      .replace(/[。！!？?]+$/u, '')
      .trim();
    if (!title || title === '提醒' || /^(?:明天|后天|今天)?\s*(?:上午|下午|晚上)?\s*\d{1,2}(?:[:：]\d{2}|\s*点(?:半)?)?$/u.test(title)) title = /闹钟/u.test(t) ? '闹钟' : '提醒';
    title = title.replace(/^(?:提醒|闹钟)\s*/u, '')
      .replace(/(?:明天|后天|今天|明早|明晚|今早|今晚)?\s*(?:上午|下午|晚上)?\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:半|一刻|三刻)?|[一二两三四五六七八九十]{1,3}\s*点(?:半|一刻|三刻)?)/gu, '')
      .replace(/^[，。：:、\s]+|[，。：:、\s]+$/gu, '').trim();
    if (!title) title = /闹钟/u.test(t) ? '闹钟' : '提醒';
    if (/^到点$/.test(title)) title = '提醒';
    const dayWord = (t.match(/周[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天/) || [])[0];
    if (dayWord && !parsed.explicitTime && !title.includes(dayWord) && title !== '闹钟') title = `${dayWord}${title}`;
    if (/每月|每\d+小时|每隔/.test(t)) {
      return intent('ask_reminder_time', { title: title.slice(0, 120) || '提醒', note: 'periodic' }, 0.9);
    }
    if (/每天|每周/.test(t)) {
      let cleanTitle = title.replace(/，?(?:每天|每周).*$/u, '').replace(/^(?:每天|每周[一二三四五六日天]?)/u, '').trim();
      if (!cleanTitle || cleanTitle === '提醒') {
        cleanTitle = t.replace(/每天|每周[一二三四五六日天]?|提醒我|叫我|喊我/gu, '')
          .replace(/(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*点(?:半|\d{1,2}分)?|[一二两三四五六七八九十]{1,3}\s*点(?:半)?)/gu, '')
          .replace(/[，。：:、\s]+/gu, '').trim() || '提醒';
      }
      if (parsed.explicitTime && parsed.suggestion?.at) {
        const d = new Date(parsed.suggestion.at);
        const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const rule = /每周/.test(t)
          ? { type: 'weekly', time, weekdays: [d.getDay()] }
          : { type: 'daily', time };
        return intent('set_reminder', { title: cleanTitle.slice(0, 120), at: parsed.suggestion.at, rule }, 0.9);
      }
      return intent('ask_reminder_time', { title: cleanTitle.slice(0, 120), note: /每周/.test(t) ? 'weekly' : 'daily' }, 0.9);
    }
    if (parsed.kind === 'reminder-candidate' && parsed.explicitTime && parsed.suggestion?.at) {
      return intent('set_reminder',
        { title: title.slice(0, 120), at: parsed.suggestion.at }, 0.9);
    }
    if (/每天|每周|每月/.test(t)) {
      return intent('ask_reminder_time', { title: title.slice(0, 120), note: 'periodic' }, 0.9);
    }
    return intent('ask_reminder_time', { title: title.slice(0, 120) }, 0.9);
  }

  // ---- 桌面图标（先于预设：「换图标成御姐」不是换形象）
  m = t.match(/(?:换|切|改)(?:个|成|为)?(?:桌面)?图标(?:换成|切成|改成|成|为)?\s*(小桃粉白|粉白小桃|御姐金线|金线御姐|极简爱心|爱心|低调纯色|低调|纯色|小桃|御姐)/u)
    || t.match(/图标(?:换成|切成|改成|换|切)\s*(小桃粉白|粉白小桃|御姐金线|金线御姐|极简爱心|爱心|低调纯色|低调|纯色|小桃|御姐)/u)
    || t.match(/(?:换|切)(?:个|一个)?\s*(小桃粉白|御姐金线|极简爱心|低调纯色|低调|纯色)图标/u);
  if (m) {
    const map = { 小桃粉白: 'xiaotao', 粉白小桃: 'xiaotao', 小桃: 'xiaotao',
      御姐金线: 'yujie', 金线御姐: 'yujie', 御姐: 'yujie',
      极简爱心: 'heart', 爱心: 'heart',
      低调纯色: 'plain', 低调: 'plain', 纯色: 'plain' };
    return intent('set_icon', { icon: map[m[1]] }, 0.95);
  }

  // ---- 主题（先于预设：「小桃粉白」是主题不是换小桃）
  m = t.match(/(?:换成|切换到|切到|切成|变成|打开|开启|开|用|换)(?:个)?(.{0,6}?)(暗色|深色|深空|nova|夜间|粉白|浅色|粉色|亮色)(?:主题|模式)?/iu)
    || t.match(/^(暗色|深色|深空|nova|粉白|浅色|粉色)(?:主题|模式)(?:吧)?$/iu);
  if (m) {
    const word = (m[2] || m[1]).toLowerCase();
    const theme = /暗色|深色|深空|nova|夜间/u.test(word) ? 'nova' : 'xiaotao';
    return intent('set_theme', { theme }, 0.95);
  }

  // ---- 动画开关
  if (/(?:关掉|关闭|关了|关|不要|停掉|禁用).{0,3}(?:动画|动效|活形象)/u.test(t)
    || /(?:动画|动效).{0,3}(?:关掉|关闭|关了|不要)/u.test(t)) {
    return intent('set_animation', { enabled: false }, 0.95);
  }
  if (/(?:打开|开启|恢复|开).{0,3}(?:动画|动效|活形象)/u.test(t)) {
    return intent('set_animation', { enabled: true }, 0.95);
  }

  // ---- 人设语气（要求语气/说话/性格语境，与换形象区分）
  m = t.match(new RegExp(`(?:用|换成|切换到|切到)?(${ALIAS_ALT})(?:的)?(?:语气|腔调|说话方式)`, 'u'))
    || t.match(new RegExp(`性格(?:换成|改成|变成)(${ALIAS_ALT})`, 'u'));
  if (m) return intent('set_persona', { personaId: aliasToId(m[1]) }, 0.95);
  m = t.match(/(?:说话|语气).{0,4}?(温柔|治愈|强势|御姐|甜|高冷|冷艳)(?:一点|些|点)?/u)
    || t.match(/^(温柔|治愈|强势|高冷|冷艳)(?:一点|些|点)(?:说话|语气)?$/u);
  if (m) {
    const map = { 温柔: 'nuanjie', 治愈: 'nuanjie', 强势: 'lanjie', 御姐: 'lanjie', 甜: 'xiaotao', 高冷: 'shuangxu', 冷艳: 'shuangxu' };
    return intent('set_persona', { personaId: map[m[1]] }, 0.9);
  }

  // ---- 换预设形象
  m = t.match(new RegExp(
    `(?:把|将).{0,8}?(?:换成|切换到|切到|切成|变成)\\s*(${ALIAS_ALT})(?:形象|模式|人设|样子|的)?`, 'u'))
    || t.match(new RegExp(
      `(?:换成|换为|切换到|切到|切成|变成|换个|换一个|换一下|换|用|选|就选|我要|想要|来个|来一个)\\s*(${ALIAS_ALT})(?:形象|模式|人设|样子|的)?`, 'u'))
    || t.match(new RegExp(`^(${ALIAS_ALT})(?:形象|人设)(?:吧)?$`, 'u'));
  if (m) return intent('set_preset', { presetId: aliasToId(m[1]) }, 0.95);

  return null;
}

// ---------------------------------------------------------------- 执行
function fail(error, receipt, extra = {}) {
  return { ok: false, error, receipt, ...extra };
}

// 参数校验 + 白名单字段拾取：多余字段一律丢弃，绝不透传给 dep。
function validateArgs(tool, args) {
  const a = (args && typeof args === 'object') ? args : {};
  switch (tool) {
    case 'set_preset':
      return CHAT_PRESET_IDS.includes(a.presetId) ? { presetId: a.presetId } : null;
    case 'set_persona':
      return CHAT_PRESET_IDS.includes(a.personaId) ? { personaId: a.personaId } : null;
    case 'set_theme':
      return THEMES.includes(a.theme) ? { theme: a.theme } : null;
    case 'set_intimacy_mode':
      return MODES.includes(a.mode) ? { mode: a.mode } : null;
    case 'set_animation':
      return typeof a.enabled === 'boolean' ? { enabled: a.enabled } : null;
    case 'set_reminder': {
      const title = typeof a.title === 'string' ? a.title.trim() : '';
      if (!title || title.length > 120 || !Number.isFinite(a.at) || a.at <= 0) return null;
      const rule = a.rule && ['daily', 'weekly'].includes(a.rule.type)
        && /^\d{2}:\d{2}$/.test(a.rule.time || '')
        ? { type: a.rule.type, time: a.rule.time,
            ...(a.rule.type === 'weekly' ? { weekdays: (a.rule.weekdays || []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) } : {}) }
        : undefined;
      if (rule?.type === 'weekly' && !rule.weekdays.length) return null;
      return { title, at: Math.floor(a.at), ...(rule ? { rule } : {}) };
    }
    case 'ask_reminder_time': {
      const title = typeof a.title === 'string' ? a.title.trim() : '';
      return title && title.length <= 120 ? { title, ...(a.cancelled === true ? { cancelled: true } : {}), ...(['periodic','daily','weekly'].includes(a.note) ? { note: a.note } : {}) } : null;
    }
    case 'capture_note': {
      const text = typeof a.text === 'string' ? a.text.trim() : '';
      return text && text.length <= 500 ? { text } : null;
    }
    case 'read_clipboard':
      return {};
    case 'post_moment': {
      const kind = ['daily', 'mood', 'miss', 'celebrate'].includes(a.kind) ? a.kind : 'daily';
      const text = typeof a.text === 'string' ? a.text.trim() : '';
      const scene = typeof a.scene === 'string' ? a.scene.trim() : '';
      if (text.length > 280 || /[\u0000-\u001f\u007f]/u.test(text)) return null;
      if (scene.length > CHAT_TOOL_LIMITS.sceneMax
        || /[\u0000-\u001f\u007f]/u.test(scene)) return null;
      return { kind, ...(text ? { text } : {}), ...(scene ? { scene } : {}) };
    }
    case 'set_icon':
      return ['xiaotao', 'yujie', 'heart', 'plain'].includes(a.icon)
        ? { icon: a.icon } : null;
    case 'set_user_name': {
      const name = typeof a.name === 'string' ? a.name.trim() : '';
      if (!name || name.length > CHAT_TOOL_LIMITS.nameMax) return null;
      if (/[\u0000-\u001f\u007f]/u.test(name)) return null;
      return { name };
    }
    case 'send_photo': {
      const scene = typeof a.scene === 'string' ? a.scene.trim() : '';
      if (scene.length > CHAT_TOOL_LIMITS.sceneMax
        || /[\u0000-\u001f\u007f]/u.test(scene)) return null;
      const count = a.count === undefined ? 1 : a.count;
      if (!Number.isInteger(count) || count < 1
        || count > CHAT_TOOL_LIMITS.photoCountMax) return null;
      const iteration = ['next-outfit', 'next-scene'].includes(a.iteration)
        ? a.iteration : '';
      if (a.iteration !== undefined && !iteration) return null;
      return { ...(scene ? { scene } : {}), count,
        ...(iteration ? { iteration } : {}) };
    }
    case 'create_persona': {
      const concept = typeof a.concept === 'string' ? a.concept.trim() : '';
      if (!concept || concept.length > 200 || /[\u0000-\u001f\u007f]/u.test(concept)) return null;
      const out = { concept };
      for (const k of ['name_hint', 'appearance', 'personality', 'relationship']) {
        if (typeof a[k] === 'string' && a[k].trim()) {
          if (a[k].trim().length > (k === 'name_hint' ? 12 : 200)) return null;
          out[k] = a[k].trim();
        }
      }
      if (['sweet','gentle','mature','cool','soft'].includes(a.voice_style)) out.voice_style = a.voice_style;
      return out;
    }
    case 'generate_avatar':
    case 'generate_user_avatar': {
      const description = typeof a.description === 'string' ? a.description.trim() : '';
      if (description.length < CHAT_TOOL_LIMITS.descriptionMin
        || description.length > CHAT_TOOL_LIMITS.descriptionMax) return null;
      if (/[\u0000-\u001f\u007f]/u.test(description)) return null;
      const fallback = tool === 'generate_avatar'
        ? CHAT_TOOL_LIMITS.defaultAvatarCount : CHAT_TOOL_LIMITS.defaultUserAvatarCount;
      const count = a.count === undefined ? fallback : a.count;
      if (!Number.isInteger(count)
        || count < CHAT_TOOL_LIMITS.countMin || count > CHAT_TOOL_LIMITS.countMax) return null;
      return { description, count };
    }
    case 'show_web': {
      const v = validateWidget(a);
      return v.ok ? v.widget : null;
    }
    case 'draw_with_code': {
      const code = typeof a.code === 'string' ? a.code.trim() : '';
      if (!code || code.length > CODE_LIMITS.codeMax) return null;
      const title = typeof a.title === 'string' ? a.title.trim().slice(0, 80) : '';
      return { code, ...(title ? { title } : {}) };
    }
    default:
      return null;
  }
}

// 回执语气：人设开场白 + 事实核心句 + 暧昧档专属收尾。
const FLAVOR = {
  xiaotao: { open: '好啦好啦，', companionClose: '桃桃最喜欢你这样看着我啦。' },
  lanjie: { open: '嗯，', companionClose: '过来，看看姐姐这样你满不满意，乖。' },
  shuangxu: { open: '好。', companionClose: '……只给你一个人看。' },
  nuanjie: { open: '好呀，', companionClose: '以后也这样陪着你，好不好？' },
  'tu-er': { open: '好哒好哒，', companionClose: '耳朵只竖给你听哦。' },
  'xiao-emo': { open: '呵，', companionClose: '今晚可不许躲着我。' },
  qingchun: { open: '好呀，', companionClose: '就这样陪你过日常，好不好？' },
  tangtang: { open: '好啦好啦，', companionClose: '好看只给你一个人看哦。' },
};

function currentPersona(deps) {
  let cur = null;
  try {
    cur = deps.persona?.getCurrent?.() || deps.persona?.current
      || (deps.persona ? { id: deps.persona.id, mode: deps.persona.mode } : null);
  } catch { cur = null; }
  const id = CHAT_PRESET_IDS.includes(cur?.id) ? cur.id : 'xiaotao';
  return { id, mode: normalizeMode(cur?.mode) };
}

function receipt(deps, core, { personaId, mode } = {}) {
  const cur = currentPersona(deps);
  const id = CHAT_PRESET_IDS.includes(personaId) ? personaId : cur.id;
  const m = mode ? normalizeMode(mode) : cur.mode;
  const f = FLAVOR[id] || FLAVOR.xiaotao;
  const seed = new Date().getDate();
  const open = lineGen.microLine(id, m, 'flavorOpen', f.open, seed).text;
  const close = m === 'companion'
    ? lineGen.microLine(id, m, 'flavorClose', f.companionClose, seed).text : '';
  return `${open}${core}${close}`;
}

// 聊天面沉浸（2027-01-02 用户实锤）：回执是她在说话，供应商名/
// 价格/账单口径不进气泡；费用只在确认弹窗 note 小字里（assembly），
// costCny 数据字段照留给账本。上游失败文案先过这里翻译成人话，
// 可操作信息保留（额度不够/去设置检查），供应商名不透传。
function humanReason(raw, kind = '') {
  const msg = String(raw || '');
  if (kind === 'balance' || /余额不足|额度不足|insufficient_balance|\b402\b/.test(msg)) {
    return '额度不够啦，去「我的 → 模型 API」看看生图额度，补好再喊我';
  }
  if (kind === 'rate-limit' || /限流|\b429\b/.test(msg)) {
    return '我这边有点忙不过来，等一分钟再喊我试试';
  }
  if (kind === 'auth' || kind === 'no-key' || /key 被拒绝|还没填 key|\b401\b/.test(msg)) {
    return '生图还没配好，去「我的 → 模型 API」检查一下 key，配好再喊我';
  }
  if (kind === 'not-supported' || /画不了图|没有生图接口|不支持生图|不能生图/.test(msg)) {
    return '现在这套配置还画不了图，去「我的 → 模型 API」换一套能生图的配置再喊我';
  }
  if (kind === 'private' || /私密模式/.test(msg)) {
    return '私密模式开着，我没把描述发出去，关掉后再喊我';
  }
  if (kind === 'timeout' || kind === 'aborted' || /超时/.test(msg)) {
    return '等太久啦，这张可能还在路上，先别重复喊我，过会儿再看看';
  }
  if (kind === 'network' || /连不上|网络/.test(msg)) {
    return '网络没接上，检查一下网络再喊我，先别急着重复';
  }
  if (kind === 'content' || /拒绝了.*请求|内容审查|被拦/.test(msg)) {
    return '刚才那个样子没拍成，换个日常点的场景再跟我说';
  }
  if (kind === 'download' || /下载失败/.test(msg)) {
    return '图画好了但没传回来，检查一下网络再喊我';
  }
  if (kind === 'server' || kind === 'http' || /服务出错/.test(msg)) {
    return '那边临时出了点问题，过会儿再喊我试试，先别重复';
  }
  const clean = msg
    .replace(/MiniMax|OpenDesign|DeepSeek/gi, '')
    .replace(/（[^）]*(?:¥|账单|计费|扣费|只存[^）]*本地)[^）]*）/g, '')
    .replace(/约?\s*¥[\d.]+/g, '')
    .replace(/供应商账单|供应商|账单|计费|扣费/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[：:，,。\s]+|[：:，,\s]+$/g, '');
  return clean || '刚才没弄好，再跟我说一次试试';
}

// 拦截预案 note（image-preset）带「被供应商拦了」，进气泡前换人话。
function cleanIntercept(note) {
  return String(note || '').replace('被供应商拦了', '没拍成');
}

function personaName(id) {
  return PERSONAS[id]?.name || PRESET_NAMES[id] || id;
}

function imageGenParts(deps) {
  const ig = deps.imageGen;
  if (typeof ig === 'function') {
    return { generate: ig, cfg: deps.cfg, estimate: defaultEstimateCost, capability: null };
  }
  if (ig && typeof ig === 'object') {
    return {
      generate: typeof ig.generateAvatarImages === 'function' ? ig.generateAvatarImages : null,
      cfg: ig.cfg ?? deps.cfg,
      estimate: typeof ig.estimateAvatarSetCost === 'function'
        ? ig.estimateAvatarSetCost : defaultEstimateCost,
      capability: typeof ig.capability === 'function' ? ig.capability
        : (typeof ig.imageGenCapability === 'function' ? ig.imageGenCapability : null),
    };
  }
  return { generate: null, cfg: deps.cfg, estimate: defaultEstimateCost, capability: null };
}

function buildPrompt(tool, description) {
  // 生成助理形象走内置生图预设：描述没指定服装默认最 sao 档，
  // 指定了以用户为准。用户自己的头像不套造型预设。
  return tool === 'generate_avatar'
    ? composeImagePrompt({ subject: description, framing: '半身像，正面看镜头',
      style: '精致质感，干净背景，画面无文字无水印' })
    : `${description}，头像特写，正面看镜头，精致插画风，干净背景`;
}

/**
 * 创建执行器。execute(intent) → {ok, receipt, needsConfirm?, ...}
 * intent 形如 parseChatIntent 的返回值；生成类确认后重调时带
 * confirmed:true。未知工具/非法参数/未接线/生成失败都返回
 * ok:false + 人话回执，不抛、不假成功。
 */
export function createChatToolExecutor(deps = {}) {
  const avatar = deps.avatar || {};
  // 生图迭代状态（内置预设）：上一张的造型/场景轮换位，短指令
  // 「继续/换场景」靠它一次只动一个变量。可注入 storage 落盘
  // 跨重启续上（assembly 传 localStorage），缺失走内存态。
  const iterStore = deps.imageIterationStorage || null;
  let imageState = null;
  try {
    const raw = iterStore?.getItem?.('sa_image_iteration_v1');
    if (raw) imageState = JSON.parse(raw);
  } catch { imageState = null; }
  // 追问闭环：ask_reminder_time 后记住待补时间的事项，下一句裸
  // 时间（「周五9点」「9点」）直接真设，不掉回模型假报记好。
  let pendingReminder = null;
  const saveImageState = () => {
    try {
      iterStore?.setItem?.('sa_image_iteration_v1', JSON.stringify(imageState));
    } catch { /* 存不下内存态续用，不拦生图 */ }
  };

  async function executeGenerate(tool, args, confirmed) {
    const { generate, cfg, estimate, capability } = imageGenParts(deps);
    const what = tool === 'generate_avatar' ? '形象图' : '头像';
    if (!generate) {
      return fail('not-wired', receipt(deps, `生图还没接好，暂时没法给你生成${what}，先用预设形象好不好？`));
    }
    if (capability) {
      let cap = null;
      try { cap = capability(cfg); } catch { cap = null; }
      if (cap && cap.supported === false) {
        return fail('not-supported', receipt(deps, `现在还生成不了${what}：${humanReason(cap.reason || '不支持生图', 'not-supported')}`));
      }
    }
    const costCny = estimate(args.count, cfg);
    // 确认闸：没确认绝不调生图（花钱动作）
    if (confirmed !== true) {
      const info = { tool, args, count: args.count, costCny };
      if (typeof deps.confirm === 'function') {
        let yes = false;
        try { yes = await deps.confirm(info); } catch { yes = false; }
        if (!yes) {
          return fail('cancelled', receipt(deps, '好，那就不生成啦。想好了再跟我说。'),
            { cancelled: true });
        }
      } else {
        return fail('needs-confirm',
          receipt(deps, `给你画 ${args.count} 张「${args.description}」${what}，确认生成吗？`),
          { needsConfirm: true, pending: { tool, args, count: args.count, costCny } });
      }
    }
    let result;
    try {
      result = await generate({ cfg, prompt: buildPrompt(tool, args.description), count: args.count });
    } catch (e) {
      return fail(e?.kind || 'generate-failed',
        receipt(deps, `${what}没生成出来：${humanReason(e?.message || '生成失败', e?.kind)}`));
    }
    const images = Array.isArray(result?.images) ? result.images : [];
    const first = images.find((i) => typeof i?.dataUrl === 'string'
      && i.dataUrl.startsWith('data:image/'));
    if (!first) {
      return fail('bad-shape', receipt(deps, `${what}生成结果不对劲，没拿到图片，先不换了。`));
    }
    const apply = tool === 'generate_avatar' ? avatar.setCustom : avatar.setUserAvatar;
    if (typeof apply !== 'function') {
      // 图已生成（可能已计费）但应用入口没接线：明说，不假装换好
      return fail('not-wired',
        receipt(deps, `${what}已经画好啦，但暂时没换上，先别重复生成，免得白忙一场。`),
        { generated: true, costCny: result.costCny ?? costCny });
    }
    try {
      await apply.call(avatar, first.dataUrl, { images, description: args.description });
    } catch (e) {
      return fail('apply-failed',
        receipt(deps, `${what}画好啦，但换上去时出了问题：${humanReason(e?.message || e)}`),
        { generated: true, costCny: result.costCny ?? costCny });
    }
    const core = tool === 'generate_avatar'
      ? `新形象换好了，就是「${args.description}」这样，${images.length || args.count} 张都生成好了。`
      : `你的新头像换好了，「${args.description}」，看着精神多了。`;
    return { ok: true, receipt: receipt(deps, core), costCny: result.costCny ?? costCny };
  }

  // 她发照片：确认闸（费用明示）→ 当前形象参考图（人设一致，
  // edits 通道）→ MiniMax 生图 → 图片 dataUrl 随回执返回，
  // 聊天层落本地图片仓进气泡。失败人话明说卡在哪、是否可能
  // 已扣费（image-gen 错误文案自带），绝不回「拍不了」。
  async function executeSendPhoto(args, confirmed) {
    const { generate, cfg, estimate, capability } = imageGenParts(deps);
    if (!generate) {
      return fail('not-wired', receipt(deps, '发照片的生图还没接好，这张没发成。'));
    }
    if (capability) {
      let cap = null;
      try { cap = capability(cfg); } catch { cap = null; }
      if (cap && cap.supported === false) {
        return fail('not-supported',
          receipt(deps, `照片现在发不了：${humanReason(cap.reason || '不支持生图', 'not-supported')}`));
      }
    }
    const costCny = estimate(args.count, cfg);
    if (confirmed !== true) {
      const info = { tool: 'send_photo', args, count: args.count, costCny };
      if (typeof deps.confirm === 'function') {
        let yes = false;
        try { yes = await deps.confirm(info); } catch { yes = false; }
        if (!yes) {
          return fail('cancelled', receipt(deps, '好，那就不发啦。想看的时候再跟我说。'),
            { cancelled: true });
        }
      } else {
        return fail('needs-confirm',
          receipt(deps, `想看我现在的样子吗？我拍 ${args.count} 张给你${args.scene ? `，${args.scene}` : ''}，确认发吗？`),
          { needsConfirm: true, pending: { tool: 'send_photo', args, count: args.count, costCny } });
      }
    }
    const cur = currentPersona(deps);
    const persona = PERSONAS[cur.id] || {};
    let referenceImages = [];
    try {
      const refs = await deps.photo?.referenceImages?.();
      if (Array.isArray(refs)) {
        referenceImages = refs.filter((r) => typeof r === 'string'
          && /^data:image\//.test(r)).slice(0, 2);
      }
    } catch { referenceImages = []; /* 参考图读不到靠身份描述，不拦发图 */ }
    // 内置生图预设（默认启用）：锚点逐字复用 + 默认最 sao 造型
    // （不看亲密度档位），用户场景里指定了服装以用户为准。
    // 短指令一次只动一个变量：next-outfit 轮下一款造型、
    // next-scene 只换场景，其余逐字不变。
    const prev = (imageState && imageState.personaId === cur.id)
      ? imageState : { outfitIndex: 0, sceneIndex: 0, scene: '' };
    let outfitIndex = prev.outfitIndex || 0;
    let sceneIndex = prev.sceneIndex || 0;
    let scene = args.scene || prev.scene || sceneAt(sceneIndex);
    if (args.iteration === 'next-outfit') outfitIndex += 1;
    if (args.iteration === 'next-scene') {
      sceneIndex += 1;
      scene = sceneAt(sceneIndex);
    }
    // 用户指定服装（如泳衣）进造型段覆盖默认 sao 档，锚点不变。
    // 被内容审查拦时预案换款：放下用户指定、轮默认 sao 下一款
    // 再出一次（不原样重试），回执明说换成了什么。
    let useUserOutfit = true;
    const buildPhotoPrompt = (oi, sc) => composeImagePrompt({
      personaId: cur.id, subject: `${personaName(cur.id)}本人`,
      // 拦截换款后场景段也不能再带用户指定服装，否则等于原样
      // 重试；换回轮换场景 + 默认 sao 下一款。
      scene: useUserOutfit ? sc : sceneAt(sceneIndex),
      outfitIndex: oi,
      outfitText: useUserOutfit && userSpecifiedOutfit(sc) ? sc : '',
      hasReference: referenceImages.length > 0,
      framing: '半身像，正面看镜头，手机自拍视角',
    });
    let result;
    let interceptNote = '';
    try {
      result = await generate({
        cfg, prompt: buildPhotoPrompt(outfitIndex, scene),
        count: args.count, referenceImages, aspectRatio: '3:4',
      });
    } catch (e) {
      // 拦截预案：被供应商内容审查拦不原样重试不绕审，换一款
      // （或换场景）再出一次，交付时说明换成了什么。
      if (e?.kind !== 'content') {
        return fail(e?.kind || 'generate-failed',
          receipt(deps, `照片没发成：${humanReason(e?.message || '生成失败', e?.kind)}`));
      }
      const fb = interceptionFallback({ outfitIndex, sceneIndex }, args.iteration);
      useUserOutfit = false;
      outfitIndex = fb.outfitIndex;
      sceneIndex = fb.sceneIndex;
      if (args.iteration === 'next-scene') scene = sceneAt(sceneIndex);
      interceptNote = `${cleanIntercept(fb.note)}。`;
      try {
        result = await generate({
          cfg, prompt: buildPhotoPrompt(outfitIndex, scene),
          count: args.count, referenceImages, aspectRatio: '3:4',
        });
      } catch (e2) {
        return fail(e2?.kind || 'generate-failed',
          receipt(deps, `照片没发成：${interceptNote}换完还是没出成：${humanReason(e2?.message || '生成失败', e2?.kind)}`));
      }
    }
    imageState = { personaId: cur.id, outfitIndex, sceneIndex, scene };
    saveImageState();
    const images = (Array.isArray(result?.images) ? result.images : [])
      .map((i) => (typeof i === 'string' ? i : i?.dataUrl))
      .filter((d) => typeof d === 'string' && d.startsWith('data:image/'));
    if (!images.length) {
      return fail('bad-shape', receipt(deps, '照片生成结果不对劲，没拿到图片，这张先不发了。'));
    }
    const paid = result.costCny ?? costCny;
    return {
      ok: true,
      receipt: receipt(deps,
        `${interceptNote}照片发你啦，就是我现在的样子${args.scene ? `（${args.scene}）` : ''}，好看吗？`),
      images,
      costCny: paid,
    };
  }

  async function executeCreatePersona(args, confirmed) {
    const { generate, cfg, estimate, capability } = imageGenParts(deps);
    const drafts = deps.personaDrafts;
    if (!generate || !drafts?.createDraft) {
      return fail('not-wired', receipt(deps, '生成新形象还没接好，这次没生成。'));
    }
    if (capability) {
      let cap = null;
      try { cap = capability(cfg); } catch { cap = null; }
      if (cap && cap.supported === false) {
        return fail('not-supported', receipt(deps, `新形象现在生成不了：${humanReason(cap.reason || '不支持生图', 'not-supported')}`));
      }
    }
    const costCny = estimate(1);
    if (confirmed !== true) {
      const info = { tool: 'create_persona', args, count: 1, costCny };
      if (typeof deps.confirm === 'function') {
        let yes = false;
        try { yes = await deps.confirm(info); } catch { yes = false; }
        if (!yes) return fail('cancelled', receipt(deps, '好，那就不生成啦。想好了再跟我说。'), { cancelled: true });
      } else {
        return fail('needs-confirm', receipt(deps, `我先把「${args.name_hint || args.concept}」画出来给你看看，确认生成吗？`),
          { needsConfirm: true, pending: { tool: 'create_persona', args, count: 1, costCny } });
      }
    }
    // 小小飞专属构思补全（2026-12-24 翻车修复）：只说「练剑
    // 小仙侠，叫小小飞」时补女生 Q 版安妙依风锚点，用户给了
    // appearance/personality 则以用户为准不覆盖。
    const isXiaoxiaofei = args.name_hint === '小小飞' || /小小飞/u.test(args.concept);
    const appearance = args.appearance || (isXiaoxiaofei
      ? 'Q版女生小仙侠，安妙依风原创形象：成年女性Q版比例，'
        + '长发发髻配发簪，仙气裙装，御飞剑练剑，活泼灵动甜妹，开发搭子气质'
      : args.concept);
    const personality = args.personality || (isXiaoxiaofei
      ? '活泼灵动、甜妹声、开发搭子，结论先行有证据' : '');
    let draft;
    try {
      draft = drafts.createDraft(
        { concept: args.concept, name_hint: args.name_hint, appearance,
          personality, relationship: args.relationship || '', voice_style: args.voice_style },
        { creatorId: currentPersona(deps).id });
    } catch (e) { return fail('invalid-args', receipt(deps, humanReason(e?.message || e))); }
    if (draft.status === 'preview_ready' && draft.image) {
      return { ok: true, receipt: receipt(deps, `「${draft.name}」预览已经生成好啦，就是图里这样。点「就她了」她就正式来到你身边，独立聊天线、亲密度从 0 开始；不喜欢点「不要了」，不会入库。`),
        images: [draft.image], personaDraft: { draftId: draft.id, name: draft.name, concept: draft.concept }, costCny: 0 };
    }
    drafts.updateDraft(draft.id, { status: 'generating', failReason: '' });
    // 生成新形象同走内置预设：构思没指定服装默认最 sao 档，
    // 指定了以用户为准；被拦按预案换下一款再出一次并说明。
    const buildPersonaPrompt = (oi) => composeImagePrompt({
      subject: draft.appearance, outfitIndex: oi,
      framing: '半身像，正面看镜头',
      style: '精致质感，干净背景，画面无文字无水印，AI 生成形象主图',
    });
    let result;
    let interceptNote = '';
    try {
      result = await generate({ cfg, count: 1, aspectRatio: '3:4',
        prompt: buildPersonaPrompt(0) });
    } catch (e) {
      if (e?.kind !== 'content') {
        const msg = String(e?.message || '生成失败').slice(0, 160);
        try { drafts.updateDraft(draft.id, { status: 'failed', failReason: msg }); } catch { /* 草稿保留失败态尽力 */ }
        return fail(e?.kind || 'generate-failed',
          receipt(deps, `新形象没生成出来：${humanReason(msg, e?.kind)}`));
      }
      const fb = interceptionFallback({ outfitIndex: 0, sceneIndex: 0 }, '');
      interceptNote = `${cleanIntercept(fb.note)}。`;
      try {
        result = await generate({ cfg, count: 1, aspectRatio: '3:4',
          prompt: buildPersonaPrompt(fb.outfitIndex) });
      } catch (e2) {
        const msg = String(e2?.message || '生成失败').slice(0, 160);
        try { drafts.updateDraft(draft.id, { status: 'failed', failReason: msg }); } catch { /* 同上 */ }
        return fail(e2?.kind || 'generate-failed',
          receipt(deps, `新形象没生成出来：${interceptNote}换完还是没出成：${humanReason(msg, e2?.kind)}`));
      }
    }
    const raw = (Array.isArray(result?.images) ? result.images : [])
      .map(i => (typeof i === 'string' ? i : i?.dataUrl))
      .find(d => typeof d === 'string' && d.startsWith('data:image/'));
    if (!raw) {
      try { drafts.updateDraft(draft.id, { status: 'failed', failReason: '没拿到图片' }); } catch { /* 同上 */ }
      return fail('bad-shape', receipt(deps, '新形象生成结果不对劲，没拿到图片，没入库。'));
    }
    let image = raw;
    if (typeof deps.compressImage === 'function') {
      try { image = await deps.compressImage(raw); } catch { image = raw; }
    }
    const paid = result.costCny ?? costCny;
    try { drafts.updateDraft(draft.id, { status: 'preview_ready', image, costCny: paid }); }
    catch (e) { return fail('apply-failed', receipt(deps, `图画好啦，但草稿没存上：${humanReason(e?.message || e)}，先别重复生成。`), { generated: true, costCny: paid }); }
    return { ok: true,
      receipt: receipt(deps, `${interceptNote}画好啦，「${draft.name}」就是图里这样。点「就她了」她就正式来到你身边陪你聊天；点「不要了」她就不来啦。`),
      images: [image], personaDraft: { draftId: draft.id, name: draft.name, concept: draft.concept }, costCny: paid };
  }

  async function execute(intent) {
    const tool = intent?.tool;
    if (!TOOL_SET.has(tool)) {
      return fail('unknown-tool',
        receipt(deps, '这个操作我做不了，我只能帮你换形象、发照片、生成形象/头像、换主题和语气、切模式、改昵称、开关动画。'));
    }
    const args = validateArgs(tool, intent.args);
    if (!args) {
      return fail('invalid-args', receipt(deps, '这个参数我没看懂，没敢乱改，你再说具体一点？'));
    }

    try {
      switch (tool) {
        case 'set_preset': {
          if (typeof avatar.setPreset !== 'function') {
            return fail('not-wired', receipt(deps, '换形象的入口还没接好，暂时换不了。'));
          }
          await avatar.setPreset(args.presetId);
          // 形象=人设一体：注入了 setPersona 就同步（A 线若已内同步则不传）
          if (typeof deps.persona?.setPersona === 'function') {
            await deps.persona.setPersona(args.presetId);
          }
          return {
            ok: true,
            receipt: receipt(deps, `换成${personaName(args.presetId)}了。`,
              { personaId: args.presetId }),
          };
        }
        case 'set_persona': {
          const setPersona = deps.persona?.setPersona || avatar.setPreset;
          if (typeof setPersona !== 'function') {
            return fail('not-wired', receipt(deps, '换语气的入口还没接好，暂时换不了。'));
          }
          await setPersona.call(deps.persona?.setPersona ? deps.persona : avatar, args.personaId);
          return {
            ok: true,
            receipt: receipt(deps, `以后就用${personaName(args.personaId)}的语气跟你说话。`,
              { personaId: args.personaId }),
          };
        }
        case 'set_theme': {
          const setTheme = avatar.setTheme || deps.setTheme || deps.persona?.setTheme;
          if (typeof setTheme !== 'function') {
            return fail('not-wired', receipt(deps, '换主题的入口还没接好，暂时换不了。'));
          }
          await setTheme(args.theme);
          return {
            ok: true,
            receipt: receipt(deps, args.theme === 'nova' ? '切到深空皮肤了，眼睛舒服点，形象不变。' : '切回粉白皮肤了，亮堂堂的，形象不变。'),
          };
        }
        case 'set_intimacy_mode': {
          const p = deps.persona || {};
          if (typeof p.setMode === 'function') await p.setMode(args.mode);
          else if (p.storage) setIntimacyMode(p.storage, args.mode, p.id || 'xiaotao'); // 模式归当前 bot
          else if (typeof p.setIntimacyMode === 'function') await p.setIntimacyMode(args.mode);
          else return fail('not-wired', receipt(deps, '切模式的入口还没接好，暂时切不了。'));
          return {
            ok: true,
            receipt: receipt(deps,
              args.mode === 'companion' ? '切到暧昧模式了。' : '切回普通助理模式了，陪你认真办事。',
              { mode: args.mode }),
          };
        }
        case 'set_user_name': {
          const setUserName = avatar.setUserName || deps.setUserName || deps.persona?.setUserName;
          if (typeof setUserName !== 'function') {
            return fail('not-wired', receipt(deps, '改昵称的入口还没接好，暂时改不了。'));
          }
          await setUserName(args.name);
          return { ok: true, receipt: receipt(deps, `记住了，以后就叫你「${args.name}」。`) };
        }
        case 'set_animation': {
          const setAnim = avatar.setAnimationEnabled || avatar.setAnimation
            || deps.setAnimationEnabled;
          if (typeof setAnim !== 'function') {
            return fail('not-wired', receipt(deps, '动画开关的入口还没接好，暂时动不了。'));
          }
          await setAnim.call(avatar, args.enabled);
          return {
            ok: true,
            receipt: receipt(deps, args.enabled ? '动画打开了，我又能动啦。' : '动画关了，我安安静静陪你。'),
          };
        }
        case 'set_icon': {
          const setIcon = avatar.setIcon || deps.setIcon;
          if (typeof setIcon !== 'function') {
            return fail('not-wired', receipt(deps, '换图标的入口还没接好，桌面图标没动。'));
          }
          await setIcon(args.icon);
          const names = { xiaotao: '小桃粉白', yujie: '御姐金线', heart: '极简爱心', plain: '低调纯色' };
          return {
            ok: true,
            receipt: receipt(deps, `桌面图标换成「${names[args.icon]}」了。桌面刷新可能慢几秒，个别桌面会重启一下 App，数据都在。`),
          };
        }
        case 'set_reminder': {
          const sec = deps.secretary;
          if (typeof sec?.createReminder !== 'function') {
            return fail('not-wired', receipt(deps, '提醒入口还没接好，这条没设上。'));
          }
          const r = await sec.createReminder({
            title: args.title, rule: args.rule || { type: 'once', at: args.at }, source: 'chat',
          });
          let alarmNote = '';
          if (typeof sec.syncNativeAlarms === 'function') {
            try {
              const s = await sec.syncNativeAlarms();
              if (s?.mode === 'in-app-only') alarmNote = '（系统闹钟未授权，打开 App 时会提醒你）';
              else if (s?.mode === 'native-inexact') alarmNote = '（系统没给精确闹钟权限，可能迟到几分钟）';
            } catch { alarmNote = '（系统闹钟同步没成，打开 App 时会提醒你）'; }
          }
          const when = new Date(r.nextFire || args.at).toLocaleString('zh-CN',
            { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          pendingReminder = null;
          return { ok: true, receipt: receipt(deps, `记好了，${args.rule?.type === 'daily' ? `每天 ${args.rule.time}` : args.rule?.type === 'weekly' ? `每周 ${args.rule.time}` : when} 提醒你「${args.title}」。${alarmNote}`) };
        }
        case 'ask_reminder_time':
          if (args.cancelled) {
            pendingReminder = null;
            return { ok: true, receipt: receipt(deps, `好，「${args.title}」就不设了。`) };
          }
          if (args.note === 'periodic') {
            return { ok: true, receipt: `「${args.title}」这种重复提醒我还设不了，没设上。你给我最近一次的时间，我设一次性的。` };
          }
          pendingReminder = { title: args.title, expires: Date.now() + 10 * 60 * 1000,
            anchor: (args.title.match(/下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天/) || [])[0] || '',
            ruleType: args.note === 'daily' || args.note === 'weekly' ? args.note : '' };
          const askLines = {
            xiaotao: `几点呀？「${args.title}」还没设上，你补个时间我就设。`,
            lanjie: `「${args.title}」几点。说准，还没设上。`,
            shuangxu: `「${args.title}」……几点？还没设上。`,
            nuanjie: `你慢慢说，「${args.title}」想让我几点喊你？还没设上呢。`,
            'tu-er': `绒绒还没设上呢，「${args.title}」几点呀？你补个时间嘛。`,
            'xiao-emo': `「${args.title}」几点？先说准，还没设上呢。`,
            qingchun: `还没设上哦，「${args.title}」几点提醒你，你告诉我。`,
            tangtang: `补个时间我就设，「${args.title}」几点呀？还没设上呢。`,
          };
          return { ok: true, receipt: askLines[currentPersona(deps).id] || askLines.xiaotao };
        case 'capture_note': {
          const sec = deps.secretary;
          if (typeof sec?.captureText !== 'function') {
            return fail('not-wired', receipt(deps, '记事入口还没接好，这条没记上。'));
          }
          await sec.captureText({ text: args.text, source: 'chat' });
          return { ok: true, receipt: receipt(deps, `记下了：「${args.text}」，在贴身秘书里能看到。`) };
        }
        case 'read_clipboard': {
          const read = deps.readClipboard;
          if (typeof read !== 'function') {
            return fail('not-wired', receipt(deps, '剪贴板读取还没接好，我看不到里面有什么。'));
          }
          let text = '';
          try { text = String(await read() || ''); }
          catch { return fail('clipboard-denied', receipt(deps, '剪贴板没读到，系统可能没给权限；你粘贴给我也一样。')); }
          if (!text.trim()) return { ok: true, receipt: receipt(deps, '剪贴板是空的。') };
          return { ok: true, receipt: receipt(deps, `剪贴板里是：「${text.slice(0, 300)}」${text.length > 300 ? '…（后面还有）' : ''}`) };
        }
        case 'post_moment': {
          const post = deps.moments?.post;
          if (typeof post !== 'function') {
            return fail('not-wired', receipt(deps, '朋友圈入口还没接好，这条没发出去。'));
          }
          const r = await post({ kind: args.kind, text: args.text || '', scene: args.scene || '' });
          if (!r?.ok) {
            return fail(r?.reason || 'post-failed',
              receipt(deps, r?.message || '这条动态没发出去。'));
          }
          return { ok: true, receipt: receipt(deps, '朋友圈发好啦，去「她的朋友圈」看看，给我点个赞好不好？') };
        }
        case 'generate_avatar':
        case 'generate_user_avatar':
          return executeGenerate(tool, args, intent.confirmed);
        case 'send_photo':
          return executeSendPhoto(args, intent.confirmed);
        case 'create_persona':
          return executeCreatePersona(args, intent.confirmed);
        case 'show_web': {
          // 对话内沙箱 iframe（web-widget）：离线免费、无确认闸，
          // HTML 只进气泡，receipt 只给人话。
          const v = validateWidget(args);
          if (!v.ok) return fail('web-widget-invalid', receipt(deps, v.human));
          return {
            ok: true,
            receipt: receipt(deps, `「${v.widget.title || '互动页面'}」放进对话里啦，点一点试试，我在手机本地做的，没联网。`),
            webWidgets: [v.widget],
          };
        }
        case 'draw_with_code': {
          // 本地 Worker 沙箱（code-executor）：离线免费、无确认闸；
          // deps.runCode 可注入（测试/装配覆盖），缺省真沙箱。
          const run = deps.runCode || defaultRunCode;
          const r = await run(args.code);
          if (!r.ok) {
            return fail(r.error || 'run-code-failed',
              receipt(deps, r.human || '代码没跑成。'));
          }
          const logNote = r.logs?.length && !r.imageDataUrl
            ? `输出：${r.logs.join('；')}` : '';
          const retNote = r.resultText && !r.imageDataUrl
            ? `结果是 ${r.resultText}。` : '';
          return {
            ok: true,
            receipt: receipt(deps, r.imageDataUrl
              ? `${args.title ? `「${args.title}」` : '图'}画好啦，我用代码在你手机本地画的，没花钱也没联网，好看吗？`
              : `代码在你手机本地跑完啦。${logNote}${retNote}`),
            ...(r.imageDataUrl ? { images: [r.imageDataUrl] } : {}),
            durationMs: r.durationMs,
          };
        }
        default:
          return fail('unknown-tool', receipt(deps, '这个操作我做不了。'));
      }
    } catch (e) {
      return fail(e?.kind || 'execute-failed',
        receipt(deps, `没弄好：${humanReason(String(e?.message || e).slice(0, 120))}`));
    }
  }

  function parse(text, opts = {}) {
    const t = cleanText(text);
    if (pendingReminder && pendingReminder.expires > Date.now()) {
      if (/^(算了|不用了|取消|别设了|不设了|先不设了)/u.test(t)) {
        return intent('ask_reminder_time', { title: pendingReminder.title, cancelled: true }, 0.95);
      }
      const dayOnly = /^(?:下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天)$/.test(t);
      if (dayOnly) {
        return intent('ask_reminder_time', { title: `${t}${pendingReminder.title.replace(/^(?:下周[一二三四五六日天]|周[一二三四五六日天]|明天|后天|今天)/u, '')}`, ...(pendingReminder.ruleType ? { note: pendingReminder.ruleType } : {}) }, 0.9);
      }
      const anchored = pendingReminder.anchor && !/(?:周|星期|明天|后天|今天)/.test(t)
        ? `${pendingReminder.anchor}${t}` : t;
      const parsed = parseCaptureIntent(anchored);
      const bareTime = t.length <= 24
        && /(?:周[一二三四五六日天]|星期|明天|后天|今天|今晚|明早|上午|下午|晚上|\d{1,2}[:：]\d{2}|点|分钟后|小时后)/u.test(t);
      if (bareTime && parsed.kind === 'reminder-candidate' && parsed.explicitTime) {
        const d = new Date(parsed.suggestion.at);
        const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const rule = pendingReminder.ruleType === 'daily' ? { type: 'daily', time }
          : pendingReminder.ruleType === 'weekly' ? { type: 'weekly', time, weekdays: [d.getDay()] } : undefined;
        return intent('set_reminder',
          { title: pendingReminder.title, at: parsed.suggestion.at, ...(rule ? { rule } : {}) }, 0.95);
      }
      if (bareTime) return intent('ask_reminder_time', { title: pendingReminder.title }, 0.9);
      if (t.length > 2) pendingReminder = null; // 转话题就放下，不劫持后面
    } else pendingReminder = null;
    return parseChatIntent(text, opts);
  }

  return {
    execute, parse, tools: CHAT_TOOL_NAMES,
    // 生图语境探针：发过照片后短指令「继续/换场景」才按预设走
    hasImageIterationContext: () => !!imageState,
  };
}
