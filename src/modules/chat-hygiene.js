// chat-hygiene —— 回复卫生（2026-12-22 真机缺陷：括号场景词
// 「（语气缓和…）（快速浏览屏幕）」+ 同一段购物幻觉复读）。
//
// 根因三路的确定性兜底（提示词规则在 persona/system-prompt，
// 这里只做格式化卫生，不做内容审查、不改写观点）：
// ① 旧包/旧历史里已落盘的括号舞台指示会随 history 原文回喂，
// 模型照着学、越演越像——进模型前剥掉，定稿落盘前也剥，
// 污染源逐轮衰减而不是自我复制。
// ② 同一段话在一条回复里复读、或跨轮整段复读（购物幻觉段），
// 进历史前去重：段落/句子级归一比对，重复段不进上下文，
// 模型没有可复读的原文就断了回路。
// ③ 剥离判据保守：只认「括号/星号里是动作表情心理旁白」的
// 形态（旁白词表 + 无句读短段），正常括注（可能被删除或
// 淘汰）、价格、代码、加粗一律不动。

// 舞台指示词表：动作/表情/心理/语气叙事。命中且段内无句读
// （。！？；）才剥——带完整句子的括注是正文，不动。
const STAGE_CUES = [
'语气', '声音', '表情', '眼神', '目光', '神情', '脸色', '脸红', '耳根',
'心跳', '呼吸', '停顿', '沉默', '小声', '轻声', '低声', '嘀咕', '嘟囔',
'笑着', '笑出', '抿嘴', '撇嘴', '扁嘴', '咬唇', '眨眼', '歪头', '低头',
'抬头', '点头', '摇头', '叹气', '凑近', '靠近', '退开', '躲开', '靠过来',
'浏览', '翻看', '扫了一眼', '看着', '盯着', '望着', '想了想', '心里',
'内心', '暗自', '偷偷', '悄悄', '缓和', '软下来', '垂下', '竖起', '耷拉',
'蹦跶', '晃了晃', '抱住', '摸头', '揉了揉', '拍了拍', '递上', '端来',
'坐下', '站起', '转身', '挥手', '招手', '伸手', '收回手', '清了清嗓',
'咳嗽', '打哈欠', '伸懒腰', '害羞地', '委屈地', '得意地', '紧张地',
'慌张', '愣住', '怔住', '回神', '撒娇', '哼哼', '眼巴巴', '凑到',
'贴近', '依偎', '缩了缩', '抖了抖', '顿了顿', '顿住', '欲言又止',
];
const SENTENCE_PUNCT_RE = /[。！？!?；;]/;

/** 括号/星号内文是不是舞台指示（动作表情心理旁白）。 */
export function isStageDirection(inner) {
const s = String(inner?? '').trim().replace(/[…\.。~～]+$/, '').trim();
if (!s || [...s].length > 40) return false;
if (SENTENCE_PUNCT_RE.test(s)) return false;
if (STAGE_CUES.some((cue) => s.includes(cue))) return true;
// 纯动作短词整段（笑/哭/害羞/沉默…）：无宾语无句读的短旁白
if (/^(笑|哭|害羞|沉默|停顿|叹气|脸红|心跳加速|小声|轻声|低语|嘀咕|哼|嗯哼|愣住|发呆|眨眼|点头|摇头|歪头|低头|抬头|凑近|靠近|退开|躲开|撒娇|委屈|得意|紧张|慌了|回神|深呼吸|清嗓子|打哈欠|伸懒腰)$/.test(s)) return true;
return false;
}

/**
* 剥括号/星号舞台指示。只剥 isStageDirection 命中的段，
* 正常括注与加粗原样保留；剥完收拾多余空白与空行。
*/
export function stripStageDirections(text) {
let s = String(text?? '');
if (!s) return s;
// 全角/半角圆括号、方括号（【分寸】这类系统块不进回复，
// 模型学写【害羞】同理剥；带冒号的标签括注是正文结构，不剥）
s = s.replace(/（([^（）]{1,60})）|\(([^()]{1,60})\)|【([^]{1,60})】/g,
(whole, a, b, c) => {
const inner = a?? b?? c?? '';
if (/[:：]/.test(inner)) return whole;
return isStageDirection(inner)? '': whole;
});
// 单星号动作段 *笑着说*；**加粗** 不动（先保护双星号）
s = s.replace(/(?<!\*)\*([^*\n]{1,40})\*(?!\*)/g,
(whole, inner) => (isStageDirection(inner)? '': whole));
return s
.replace(/[ \t]{2,}/g, ' ')
.replace(/^[ \t]+|[ \t]+$/gm, '')
.replace(/\n{3,}/g, '\n\n')
.replace(/([，。！？!?；;、])\1+/g, '$1')
.trim();
}

function normalizeForDup(text) {
return String(text?? '')
.normalize('NFKC')
.toLowerCase()
.replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
* 一条文本内复读去重：段落级 + 句子级，归一后完全相同或
* 被已保留的更长段包含的重复段丢弃。短句（归一 <10 字，
* 如「好呀」「嗯嗯」）不判重，正常聊天节奏不动。
*/
export function dedupeRepeatedText(text) {
const src = String(text?? '');
if (!src.trim()) return src;
const keptParas = [];
const seenPara = [];
for (const para of src.split(/\n+/)) {
const p = para.trim();
if (!p) continue;
// 句子级：同段内整句复读先清
const sentences = p.split(/(?<=[。！？!?；;…])\s*/).filter(Boolean);
const seenSent = [];
const keptSent = [];
for (const sent of sentences) {
const norm = normalizeForDup(sent);
if (norm.length >= 10
&& seenSent.some((n) => n === norm || n.includes(norm))) continue;
if (norm.length >= 10) seenSent.push(norm);
keptSent.push(sent.trim());
}
const cleaned = keptSent.join('');
const normPara = normalizeForDup(cleaned);
if (normPara.length >= 10
&& seenPara.some((n) => n === normPara || n.includes(normPara))) continue;
if (normPara.length >= 10) seenPara.push(normPara);
if (cleaned) keptParas.push(cleaned);
}
return keptParas.join('\n');
}

/**
* 剥仿写回执标记（2026-12-23 P1 假成功）：真回执尾巴
* 「（MiniMax 生图 1 张，约 ¥0.143，只存你手机本地）」进历史后，
* 模型下一轮照格式仿写假成功+现编价格。进模型的历史与定稿都剥
* 掉这类计费标记（本地真回执上屏不走这里，显示不受影响），
* 模型没原文可仿、回路先断一半；另一半靠 guardFakeToolReceipt。
*/
export function stripFakeReceiptMarks(text) {
return String(text?? '')
.replace(/[（(][^（）()]{0,60}(?:生图|只存你手机本地)[^（）()]{0,60}¥[^（）()]{0,30}[）)]/g, '')
.replace(/[ \t]{2,}/g, ' ')
.trim();
}

/**
* 假成功后闸：模型路径里没有 send_photo/post_moment 工具（本地
* 指令命中才真执行），所以他要照片/朋友圈时模型谎称「换好了/
* 发你啦/朋友圈发好啦」或仿写计费回执，一律换成明说没真发，
* 不许假成功上屏。正常聊天与报价讨论不动（判据窄：完成宣称+
* 他的请求语境，或生图计费仿写格式本身）。
*/
export function guardFakeToolReceipt(text, userText = '', executedTools = [], personaId = '') {
const s = String(text?? '');
const u = String(userText?? '');
if (!s) return s;
const billingImitation = /MiniMax\s*生图|生图\s*\d+\s*张[^。\n]{0,24}¥|约\s*¥\s*[\d.]+[^。\n]{0,16}(?:只存|本地)/.test(s);
const askedPhoto = /(?:照片|自拍|再发|又发|再来|发一|发两)/.test(u) && /张|照片|自拍/.test(u);
const photoClaim = /(?:照片|自拍).{0,10}(?:发你啦|发好了|发过去了|发啦)|换好了|发你啦/.test(s);
const askedMoments = /朋友圈|动态/.test(u);
const momentsClaim = /朋友圈.{0,8}(?:发好|发了|发出去|发啦)/.test(s);
if (askedMoments && momentsClaim && !billingImitation) {
return '哎，这条朋友圈我没真发出去。你再说一次「发个朋友圈」，我真发到她的朋友圈里。';
}
const tools = Array.isArray(executedTools) ? executedTools : [];
const askedReminder = /提醒|闹钟|叫醒|记一下|记个事|帮我记|喊我|叫我起|帮我记住|记住要|定个|设个/.test(u)
  || /^(?:周[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天|今晚|明早|上午|下午|晚上)?\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*点|[一二两三四五六七八九十]{1,3}\s*点)/.test(u.trim());
const honest = s.replace(/(?:还没|没真|没)(?:记上|设上|定上|记好|设好)/g, '');
const honestSaid = /(?:还没|没真|没)(?:记上|设上|定上)/.test(s);
const reminderClaim = !honestSaid && /(?:记好了|记下了|记着了|记住了|已经记|记上啦|记上了|已经帮你记|帮你记上|记着|记下|交给我了|安排上了|小本本|定上了|到点准时叫你|到时候我喊你|设好啦|记在心里了|到时候一定提醒你|记好啦|到点我会提醒你|已经安排了|记在心里啦|到时候我会喊你|闹钟已经定好啦|提醒已经建好了|到点叫你|安排好啦|提醒已创建|设上了|放心睡吧[^。\n]{0,8}叫你|一定提醒你|记好啦|到点我会提醒你|已经安排了|记在心里啦|到时候我会喊你|闹钟已经定好啦|提醒已经建好了|到点叫你|放心吧[^。\n]{0,10}(?:喊你|叫你|提醒)|设好了|设好啦|定好了|闹钟定好了|到点我提醒你|放心[^。\n]{0,8}提醒你|我给你盯着|我盯着)/.test(honest);
if (askedReminder && reminderClaim
  && !tools.some((t) => ['set_reminder', 'capture_note', 'ask_reminder_time'].includes(t))) {
  const askByPersona = { lanjie: '等一下，还没设上。\n几点，说准。', shuangxu: '……还没设上。\n几点？', nuanjie: '等一下，我还没真记上。\n你补个时间，我设好了跟你说。', 'tu-er': '等一下嘛，绒绒还没设上。\n你补个时间呀。', 'xiao-emo': '等一下，还没设上呢。\n几点，先说准。', qingchun: '等一下，我还没记上。\n你补个时间告诉我。', tangtang: '等一下，还没设上呀。\n你补个时间我就设。' };
  return askByPersona[personaId] || '等一下，我还没真记上。\n你补个具体时间，我设好了再跟你说。';
}
const dispatchClaim = /(?:已派|派给后台|派到后台|交给后台|后台(?:在办|处理中|已经|已)|派单(?:了|成功)|交给我了[^。\n]{0,12}(?:办好|喊你|通知你))/.test(s);
if (dispatchClaim && !tools.includes('delegate_task')) {
return '哎，这件我其实没派出去，也没有后台在办。我现在办不了就明说：你再说一次，我能当场办的当场办，要派后台我真派了再告诉你。';
}
const phoneClaim = /(?:已打开|打开了|刷了|正在刷|刷好|滑了|点了|替你(?:刷|打开|点))[^。\n]{0,16}(?:抖音|快手|视频|屏幕)?|(?:抖音|视频)[^。\n]{0,10}(?:刷了|刷好|打开了)/.test(s)
  && /(?:抖音|快手|刷视频|滑动|屏幕|打开)/.test(u);
if (phoneClaim && !tools.some((t) => String(t).startsWith('phone_'))) {
return '哎，我刚才没真操作你的手机。无障碍没开或我没调通时我会明说，你再说一次，我当场打开真刷，刷不了就告诉你卡在哪。';
}
if (billingImitation || (askedPhoto && photoClaim)) {
return '哎，这张我没真发出来，也没扣费。你再说一次「再发一张」，我走真生图发你，确认卡会先弹出来。';
}
return s;
}

/** 助理回复定稿卫生：剥舞台指示 + 仿写回执标记 + 复读去重。 */
/**
* 剥搜索引用出戏面：[1][4] 编号、结尾「来源：域名、域名」长列表
* （2027-01-02 真机实锤）。来源改气泡下可点小芯片展示，
* 正文只留她的话。判据窄：纯数字方括号、来源后跟域名串才剥。
*/
export function stripSearchCitations(text) {
return String(text ?? '')
.replace(/(?:^|\n)[^\n]{0,12}来源\s*[:：]\s*(?:[a-z0-9-]+\.)+[a-z]{2,}[^\n]*$/gim, '')
.replace(/(?:\s*\[\d{1,2}\])+(?=\s|$|[，。！？、；：,.!?])/g, '')
.replace(/[ \t]{2,}/g, ' ')
.trim();
}

export function cleanAssistantText(text) {
return dedupeRepeatedText(stripSearchCitations(stripFakeReceiptMarks(stripStageDirections(text))));
}

function bigramSet(s) {
const out = new Set();
for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
return out;
}

/** 两段文本 bigram Jaccard（跨轮整段复读判据）。 */
export function textSimilarity(a, b) {
const na = normalizeForDup(a);
const nb = normalizeForDup(b);
if (!na ||!nb) return 0;
if (na === nb) return 1;
const ga = bigramSet(na);
const gb = bigramSet(nb);
if (!ga.size ||!gb.size) return 0;
let inter = 0;
for (const g of ga) if (gb.has(g)) inter++;
return inter / (ga.size + gb.size - inter);
}

/**
* 进模型的历史清洗（显示/落盘原文不动，只清喂模型的那份）：
* - 助理消息剥舞台指示 + 段内复读去重，剥空的整条不进；
* - 与上一条助理消息高度相似（≥0.85）的整条复读不进，
* 断掉「幻觉段进历史→模型复读→再进历史」回路；
* - 用户消息原样（用户的话一个字不改）。
*/
export function cleanHistoryForModel(messages) {
const out = [];
let lastAssistantNorm = '';
for (const m of Array.isArray(messages)? messages: []) {
if (!m || typeof m.content!== 'string') { out.push(m); continue;}
if (m.role!== 'assistant') { out.push(m); continue;}
const cleaned = cleanAssistantText(m.content);
if (!cleaned) continue;
// 模板拒绝不进历史：罐头句回喂会让模型连环学拒绝（2026-12-27 绒绒）
if (isTemplateRefusal(cleaned)) continue;
const norm = normalizeForDup(cleaned);
if (norm.length >= 20 && lastAssistantNorm
&& textSimilarity(cleaned, lastAssistantNorm) >= 0.85) continue;
lastAssistantNorm = cleaned;
out.push({...m, content: cleaned});
}
return out;
}

/** 空回复兜底：模型偶发空文本不许上屏成空白气泡。 */
export function ensureReplyText(text, userText = '', personaId = '') {
  const s = String(text ?? '').trim();
  if (s) return s;
  if (/提醒|闹钟|记一下/.test(String(userText || ''))) {
    const askByPersona = { lanjie: '等一下，还没设上。\n几点，说准。', shuangxu: '……还没设上。\n几点？', nuanjie: '等一下，我还没真记上。\n你补个时间，我设好了跟你说。', 'tu-er': '等一下嘛，绒绒还没设上。\n你补个时间呀。', 'xiao-emo': '等一下，还没设上呢。\n几点，先说准。', qingchun: '等一下，我还没记上。\n你补个时间告诉我。', tangtang: '等一下，还没设上呀。\n你补个时间我就设。' };
  return askByPersona[personaId] || '等一下，我还没真记上。\n你补个具体时间，我设好了再跟你说。';
  }
  const byPersona = { lanjie: '嗯？刚才没听清。\n再说一遍。', shuangxu: '……刚才走神了。\n再说一遍。', nuanjie: '哎，刚才走神了。\n你再说一遍，我好好听。', 'tu-er': '诶？绒绒刚才走神啦。\n你再说一遍嘛。', 'xiao-emo': '嗯？刚才逗你逗走神了。\n再说一遍。', qingchun: '刚才没听清。\n你再说一遍，我听着呢。', tangtang: '嗯？刚才光顾着看你了。\n再说一遍呀。' };
  const xiaotaoLines = ['嗯？刚才走神了。\n你再说一遍，我好好听。', '诶，刚才没听清。\n你再说一遍嘛。', '桃桃刚才愣了一下。\n你说，我听着呢。'];
  if (personaId === 'xiaotao' || !personaId) return xiaotaoLines[String(userText).length % 3];
  return byPersona[personaId] || xiaotaoLines[0];
}

/**
 * 模板拒绝检测（2026-12-27 真机：绒绒「来嘛/你是谁啊/在吗」
 * 全回「抱歉，没有找到相关的结果」）。这类罐头句不在本仓代码
 * 里，是模型/供应商审查层回的；一旦落盘进历史，下一轮模型
 * 照着学、连环拒绝。判据窄：整条短文本且命中罐头形态，
 * 正常聊天里带「抱歉」的长回复不动。
 */
const TEMPLATE_REFUSAL_RE = [
  /^(?:你好[，,、]?\s*)?(?:抱歉|对不起)?[，,、]?\s*我?无法(?:给到|提供|回答|满足|处理|生成)[^。\n]{0,20}(?:内容|结果|请求|信息)?[。！]?$/,
  /^(?:抱歉|对不起)[，,、]?\s*(?:没有|未|没)找到[^。\n]{0,16}(?:结果|内容|信息)[。！]?$/,
  /^(?:抱歉|对不起)[，,、]?\s*我(?:无法|不能|没办法)(?:回答|提供|满足|帮你|处理)[^。\n]{0,24}[。！]?$/,
  /^作为(?:一个)?AI[^。\n]{0,30}(?:无法|不能)[^。\n]{0,24}[。！]?$/,
  /^(?:该|此)?(?:内容|请求)(?:触发|涉及)[^。\n]{0,16}(?:审核|安全|敏感)[^。\n]{0,16}[。！]?$/,
];
export function isTemplateRefusal(text) {
  const s = String(text ?? '').trim();
  if (!s || [...s].length > 60) return false;
  return TEMPLATE_REFUSAL_RE.some((re) => re.test(s));
}

/** 模板拒绝/空回复重试仍失败时的人话兜底（按形象，禁罐头腔）。 */
export function refusalFallbackText(personaId = '', userText = '') {
  const byPersona = {
    lanjie: '嗯？刚才那句不算。\n我在，你说。',
    shuangxu: '……刚才走神了。\n我在听。',
    nuanjie: '哎，刚才那句说岔了，不算。\n我在呢，你继续说。',
    'tu-er': '诶，刚才那句不算啦。\n绒绒在呢，蹦蹦跳跳陪你，你说嘛。',
    'xiao-emo': '嗯？刚才那句不算。\n我在呢，别走。',
    qingchun: '刚才那句不算，我说岔了。\n我在听，你继续。',
    tangtang: '哎呀刚才那句不算。\n我在呢，你再跟我说嘛。',
  };
  if (byPersona[personaId]) return byPersona[personaId];
  const lines = ['哎，刚才那句说岔了，不算。\n我在呢，你继续说。',
    '嗯？刚才走神了。\n我在听，你说嘛。'];
  return lines[String(userText).length % lines.length];
}
