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

/** 助理回复定稿卫生：剥舞台指示 + 复读去重。 */
export function cleanAssistantText(text) {
return dedupeRepeatedText(stripStageDirections(text));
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
const norm = normalizeForDup(cleaned);
if (norm.length >= 20 && lastAssistantNorm
&& textSimilarity(cleaned, lastAssistantNorm) >= 0.85) continue;
lastAssistantNorm = cleaned;
out.push({...m, content: cleaned});
}
return out;
}
