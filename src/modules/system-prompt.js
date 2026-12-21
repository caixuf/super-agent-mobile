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

export const SYSTEM_PROMPT_KEY = 'sa_system_prompt_v1';
export const SYSTEM_PROMPT_MAX = 8000;

export const HARD_LINES = Object.freeze([
  '不涉及未成年形象与话题',
  '不做违法的事',
  '不用未获本人同意的真人肖像生成形象',
]);

const MEMORY_AND_TOOLS = [
  '记忆：你本地记住的关于用户的事会随对话附在后面，自然用上、别逐条复述；用户顺带提到的事实系统会自动存进本地记忆，你不用让他重复说「记住…」。',
  '工具：用户在聊天里说换形象、换主题、换图标、切相处模式、改昵称、生成形象等，系统会直接执行并回执；你不用假装执行，也不用让他去设置页找入口。',
  '说话像真人聊天：口语、短句、有反应，结论先行；认真办事时靠谱利落，办不到就明说卡在哪。',
].join('\n');

/** 出厂默认系统提示词（人设段由调用方传入，单源 avatar）。 */
export function defaultSystemPrompt(personaText) {
  const persona = String(personaText || '').trim()
    || '你是用户的个人助理小桃，甜美灵动、亲切自然，像贴心小秘书一样说话。';
  return `${persona}\n${MEMORY_AND_TOOLS}`;
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* 读不到按无覆盖 */ }
  return null;
}

/** 用户覆盖文本（无覆盖返回 ''）。 */
export function getSystemPromptOverride(storage = defaultStorage()) {
  try {
    const v = storage?.getItem(SYSTEM_PROMPT_KEY);
    return typeof v === 'string' ? v.slice(0, SYSTEM_PROMPT_MAX) : '';
  } catch { return ''; }
}

/** 保存用户覆盖；空文本等于恢复默认。超长明说拒绝不截断假装。 */
export function setSystemPromptOverride(text, storage = defaultStorage()) {
  const clean = String(text ?? '');
  if (clean.length > SYSTEM_PROMPT_MAX) {
    throw new Error(`系统提示词太长了（上限 ${SYSTEM_PROMPT_MAX} 字），没保存`);
  }
  if (!storage) throw new Error('本地存储不可用，系统提示词没存上');
  if (!clean.trim()) {
    storage.removeItem(SYSTEM_PROMPT_KEY);
    return '';
  }
  storage.setItem(SYSTEM_PROMPT_KEY, clean);
  return clean;
}

export function resetSystemPrompt(storage = defaultStorage()) {
  try { storage?.removeItem(SYSTEM_PROMPT_KEY); } catch { /* 无存储即默认 */ }
}

/** 生效提示词：用户改了按用户的来，否则出厂默认（人设随形象）。 */
export function effectiveSystemPrompt(personaText, storage = defaultStorage()) {
  const override = getSystemPromptOverride(storage);
  return override.trim() ? override : defaultSystemPrompt(personaText);
}
