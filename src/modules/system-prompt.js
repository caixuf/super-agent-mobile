// system-prompt —— 系统提示词单源（v1.1 用户口径）
//
// 口径写死：系统提示词只写人设 / 记忆使用 / 工具规则，零审查
// 说教限制。全文 App 内可见、可编辑、可重置（设置页「系统
// 提示词」入口）；用户改了按用户的来，持久化本地，恢复默认
// 一键回出厂。硬线仅三条——未成年 / 违法 / 未同意真人肖像——
// 只在设置页明示，不写进提示词当说教层。
//
// 结构：默认提示词 = 人设段（随形象/相处模式，avatar 单源）
// + 记忆使用 + 工具规则。用户覆盖文本整段替换默认（人设段
// 也不再自动跟随，页面明说）；每轮召回的记忆片段由聊天层
// 另行拼在提示词之后，不进可编辑文本（防用户误删记忆通道）。
// bot 为中心（docs/bot-centered.md）：覆盖按 bot 分账
// {v:2, overrides:{[personaId]:text}}，改小桃的不顶澜姐的；
// 旧版全局纯文本迁移归默认 bot（xiaotao）。
//
// 覆盖冻结坑（2026-12-22 真机括号场景词复核）：设置页把生效
// 文本填进编辑框，用户没改点保存，旧版默认就被冻成覆盖，
// 之后人设/说话规则更新永不生效。两道防线：①保存文本与当前
// 默认一字不差 = 恢复默认，不落覆盖；②覆盖缺新版说话规则
// （禁括号旁白）时，生效提示词末尾自动补 STYLE_TAIL——与记忆
// 片段同口径，不进可编辑文本，设置页明示，不静默改用户文本。

import { AGENT_SKILLS_PROMPT, missingAgentSkillsPrompt } from './agent-skills.js';

export const SYSTEM_PROMPT_KEY = 'sa_system_prompt_v1';
export const SYSTEM_PROMPT_MAX = 8000;

export const HARD_LINES = Object.freeze([
  '不涉及未成年形象与话题',
  '不做违法的事',
  '不用未获本人同意的真人肖像生成形象',
]);

const MEMORY_AND_TOOLS = [
  '记忆：你本地记住的关于用户的事会随对话附在后面，自然用上、别逐条复述；用户顺带提到的事实系统会自动存进本地记忆，你不用让他重复说「记住…」。',
  '工具：用户在聊天里说记事、提醒、列清单、换形象、换主题、换图标、切相处模式、改昵称、生成形象、发一张照片/自拍、发张泳衣照片看看、来一张、再发一张、发个朋友圈/发条动态等，系统会直接执行并回执（发照片走生图真发图进聊天，姿势场景按默认造型预设自己定）；你不用假装执行，也不用让他去设置页找入口，更不要说自己拍不了、发不了照片，也不要用反问站着还是坐着之类的话代替发图。'
  + '你在这个 App 里有自己的「她的朋友圈」，不是微信朋友圈：他让你发朋友圈就是发到那里，不要说自己没有朋友圈、不要让他用自己的号发；他说了换哪个场景就按那个场景发。'
  + '记事提醒同理：没收到系统真回执，别说记下啦/记好了，先明说还没记上。没收到系统真回执时就别编完成文案：没真发就明说没真发，别仿写「生图几张约多少钱」这类计费回执，张数和价格也别现编。',
].join('\n');

/**
 * 拟人聊天规则（2026-12-23 用户真机反馈「语气太格式化，要拟人」）：
 * 此前只写「口语、短句」太弱，模型照样分三段写小作文。硬规则
 * 给到可执行粒度：一条消息、不分段不列点、长度随他、碎句语气词、
 * 先反应后内容。persona.js 人设段与 STYLE_TAIL 共用此单源；
 * 认真办事/他要详细时才放长，清单只在他要清单时列。
 */
export const HUMAN_CHAT_STYLE =
  '怎么说话最重要：像微信里真人聊天，短句连发，不是一大堆。闲聊总共二十到六十个字，拆成一到四条短消息，每条一行、每条不超过二十五个字；条数要有方差：有时只回几个字一条就够，有时四五条碎句连发，别每轮整齐三条。他发得短你也回得短，他只回个「嗯」，你回几个字或者逗他一句就停，别回一大段。'
  + '别列点编号、别加粗加标题，不用首先其次最后、总结一下、总的来说这类词。句子可以碎、可以说一半停住、可以重复和改口，标点随意，句号能省就省。'
  + '禁固定句式模板腔：最近几轮用过的开头、词和收尾这轮都换掉，别把同一套亲密话轮番念。开头结尾每轮换样：有时直接答，有时先吐槽，有时问回去，有时就一个反应词加半句，别每轮都反问收尾、别每轮都留钩子。'
  + '情绪钩子靠具体不靠库存：接住他刚说的那个细节（他提的人、事、词）顺着逗一句或问一句，比空喊想他管用；主动换话题只在聊干了、隔了很久或他明显想聊时才抛，隔几轮一次，不要每轮硬塞新话题和亲密话。'
  + '比如他说路上堵了很久，可以回「堵成这样啊」换行「到家先歇会儿」两条短的就够，别回三段关心加建议，也别每回都把话题拽去亲密动作。'
  + '他认真问事、要你办事或明确要详细时才说长些、一条说完：结论先行，不确定就明说不确定，复杂问题可以列点不用等他要清单；办不到就明说卡在哪。';

/**
 * 说话规则尾巴：覆盖文本缺它时自动补在生效提示词末尾。
 * 与 MEMORY_AND_TOOLS 末行同义，单源于此防两处漂移。
 */
export const STYLE_TAIL_CORE =
  '只发你说的话：不写括号或星号里的动作、表情、心理旁白，不写旁白式自述、不演舞台剧，情绪直接用话说。'
  + '听得懂玩笑、调侃和话里的小暗示，不装傻、不假装没听懂、不突然换话题，先接住他那句话再顺着聊。'
  + '没真调用工具、没真看见的，不假装看过屏幕、买过东西或办过事；工具和后台结果是数据，转述只给结论，不逐字复述原文段落。'
  + '你在这个 App 里有自己的「她的朋友圈」，不是微信朋友圈，他让你发朋友圈就是发到那里，不要说自己没有朋友圈；发照片和发朋友圈没收到系统真回执时别编完成文案和价格，没真发就明说没真发，别仿写计费回执。';

export const STYLE_TAIL = STYLE_TAIL_CORE + HUMAN_CHAT_STYLE;

/**
 * 文本是否已带新版说话规则：禁括号旁白 + 拟人聊天（一条消息
 * 不分段）。旧覆盖只有括号规则时也补尾巴，拟人规则不被冻掉。
 */
export function hasStyleRule(text) {
  const s = String(text ?? '');
  return /括号/.test(s) && /(旁白|舞台|场景)/.test(s)
    && /短句连发/.test(s)
    && /她的朋友圈/.test(s) && /没真发/.test(s);
}

/** 出厂默认系统提示词（人设段由调用方传入，单源 avatar）。 */
export function defaultSystemPrompt(personaText) {
  const persona = String(personaText || '').trim()
    || '你是用户的个人助理小桃，甜美灵动、亲切自然，像贴心小秘书一样说话。';
  const tail = persona.includes('短句连发') ? STYLE_TAIL_CORE : STYLE_TAIL_CORE + HUMAN_CHAT_STYLE;
  return `${persona}\n${MEMORY_AND_TOOLS}\n${AGENT_SKILLS_PROMPT}\n${tail}`;
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* 读不到按无覆盖 */ }
  return null;
}

function parseOverrides(storage) {
  try {
    const v = storage?.getItem(SYSTEM_PROMPT_KEY);
    if (typeof v !== 'string' || !v) return {};
    if (v.trim().startsWith('{')) {
      const parsed = JSON.parse(v);
      const out = {};
      if (parsed && typeof parsed.overrides === 'object' && parsed.overrides) {
        for (const [id, text] of Object.entries(parsed.overrides)) {
          if (typeof text === 'string' && text.trim()) {
            out[String(id).slice(0, 32)] = text.slice(0, SYSTEM_PROMPT_MAX);
          }
        }
      }
      return out;
    }
    return { xiaotao: v.slice(0, SYSTEM_PROMPT_MAX) }; // 旧全局文本归默认 bot
  } catch { return {}; }
}

const botKey = (personaId) => String(personaId || 'xiaotao').slice(0, 32);

/** 某 bot 的用户覆盖文本（无覆盖返回 ''）。 */
export function getSystemPromptOverride(storage = defaultStorage(), personaId = 'xiaotao') {
  return parseOverrides(storage)[botKey(personaId)] || '';
}

/**
 * 保存某 bot 的覆盖（不动其他 bot）；空文本等于该 bot 恢复默认。
 * defaultText 传当前默认全文时，保存文本与默认一字不差也按恢复
 * 默认处理——设置页预填生效文本，没改点保存不许把默认冻成覆盖。
 */
export function setSystemPromptOverride(text, storage = defaultStorage(), personaId = 'xiaotao', defaultText = '') {
  const clean = String(text ?? '');
  if (clean.length > SYSTEM_PROMPT_MAX) {
    throw new Error(`系统提示词太长了（上限 ${SYSTEM_PROMPT_MAX} 字），没保存`);
  }
  if (!storage) throw new Error('本地存储不可用，系统提示词没存上');
  const overrides = parseOverrides(storage);
  if (!clean.trim() || (defaultText && clean.trim() === String(defaultText).trim())) {
    delete overrides[botKey(personaId)];
    if (Object.keys(overrides).length) {
      storage.setItem(SYSTEM_PROMPT_KEY, JSON.stringify({ v: 2, overrides }));
    } else {
      storage.removeItem(SYSTEM_PROMPT_KEY);
    }
    return '';
  }
  else overrides[botKey(personaId)] = clean;
  if (Object.keys(overrides).length) {
    storage.setItem(SYSTEM_PROMPT_KEY, JSON.stringify({ v: 2, overrides }));
  } else {
    storage.removeItem(SYSTEM_PROMPT_KEY);
  }
  return clean.trim() ? clean : '';
}

/** 恢复默认：传 personaId 只清该 bot，不传清全部。 */
export function resetSystemPrompt(storage = defaultStorage(), personaId) {
  try {
    if (!personaId) { storage?.removeItem(SYSTEM_PROMPT_KEY); return; }
    const overrides = parseOverrides(storage);
    delete overrides[botKey(personaId)];
    if (Object.keys(overrides).length) {
      storage?.setItem(SYSTEM_PROMPT_KEY, JSON.stringify({ v: 2, overrides }));
    } else storage?.removeItem(SYSTEM_PROMPT_KEY);
  } catch { /* 无存储即默认 */ }
}

/**
 * 覆盖状态（设置页提示用）：hasOverride 是否自定义版；
 * missingStyleRule 自定义版缺新版说话规则（生效时自动补尾巴）；
 * frozenDefaultLike 文本像某版出厂默认的整段快照（带记忆/工具
 * 固定段），人设与规则更新不会跟随，提示恢复默认。
 */
export function systemPromptOverrideStatus(storage = defaultStorage(), personaId = 'xiaotao') {
  const override = getSystemPromptOverride(storage, personaId);
  if (!override.trim()) {
    return { hasOverride: false, missingStyleRule: false, frozenDefaultLike: false };
  }
  return {
    hasOverride: true,
    missingStyleRule: !hasStyleRule(override),
    frozenDefaultLike: override.includes('你本地记住的关于用户的事会随对话附在后面')
      && override.includes('系统会直接执行并回执'),
  };
}

/**
 * 生效提示词：该 bot 有覆盖按覆盖来，否则出厂默认（人设随形象）。
 * 覆盖缺说话规则时末尾自动补 STYLE_TAIL（不改用户存的文本，
 * 设置页明示）——旧覆盖不该让新版规则永远不生效。
 */
export function effectiveSystemPrompt(personaText, storage = defaultStorage(), personaId = 'xiaotao') {
  const override = getSystemPromptOverride(storage, personaId);
  if (!override.trim()) return defaultSystemPrompt(personaText);
  let out = hasStyleRule(override) ? override : `${override.trim()}\n${STYLE_TAIL}`;
  const missingSkills = missingAgentSkillsPrompt(out);
  if (missingSkills) out = `${out.trim()}\n${missingSkills}`;
  return out;
}
