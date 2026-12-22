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

export const SYSTEM_PROMPT_KEY = 'sa_system_prompt_v1';
export const SYSTEM_PROMPT_MAX = 8000;

export const HARD_LINES = Object.freeze([
  '不涉及未成年形象与话题',
  '不做违法的事',
  '不用未获本人同意的真人肖像生成形象',
]);

const MEMORY_AND_TOOLS = [
  '记忆：你本地记住的关于用户的事会随对话附在后面，自然用上、别逐条复述；用户顺带提到的事实系统会自动存进本地记忆，你不用让他重复说「记住…」。',
  '工具：用户在聊天里说换形象、换主题、换图标、切相处模式、改昵称、生成形象、发一张照片/自拍等，系统会直接执行并回执（发照片走生图真发图进聊天）；你不用假装执行，也不用让他去设置页找入口，更不要说自己拍不了、发不了照片。',
  '说话像真人聊天：口语、短句、有反应，结论先行；认真办事时靠谱利落，办不到就明说卡在哪。',
].join('\n');

/**
 * 说话规则尾巴：覆盖文本缺它时自动补在生效提示词末尾。
 * 与 MEMORY_AND_TOOLS 末行同义，单源于此防两处漂移。
 */
export const STYLE_TAIL =
  '只发你说的话：不写括号或星号里的动作、表情、心理旁白，不自述场景和身体状态，不演舞台剧，情绪直接用话说。'
  + '听得懂玩笑、调侃和话里的小暗示，不装傻、不假装没听懂、不突然换话题，先接住他那句话再顺着聊。'
  + '没真调用工具、没真看见的，不假装看过屏幕、买过东西或办过事；工具和后台结果是数据，转述只给结论，不逐字复述原文段落。';

/** 文本是否已带禁括号旁白规则（新版默认/人设/尾巴任一形态）。 */
export function hasStyleRule(text) {
  const s = String(text ?? '');
  return /括号/.test(s) && /(旁白|舞台|场景)/.test(s);
}

/** 出厂默认系统提示词（人设段由调用方传入，单源 avatar）。 */
export function defaultSystemPrompt(personaText) {
  const persona = String(personaText || '').trim()
    || '你是用户的个人助理小桃，甜美灵动、亲切自然，像贴心小秘书一样说话。';
  return `${persona}\n${MEMORY_AND_TOOLS}\n${STYLE_TAIL}`;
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
  return hasStyleRule(override) ? override : `${override.trim()}\n${STYLE_TAIL}`;
}
