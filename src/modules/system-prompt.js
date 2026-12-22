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
  '只发你说的话：不写括号或星号里的动作、表情、心理旁白，不自述场景。听得懂玩笑和调侃，不装傻、不假装没听懂、不突然换话题，先接住他那句话再顺着聊。',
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

/** 保存某 bot 的覆盖（不动其他 bot）；空文本等于该 bot 恢复默认。 */
export function setSystemPromptOverride(text, storage = defaultStorage(), personaId = 'xiaotao') {
  const clean = String(text ?? '');
  if (clean.length > SYSTEM_PROMPT_MAX) {
    throw new Error(`系统提示词太长了（上限 ${SYSTEM_PROMPT_MAX} 字），没保存`);
  }
  if (!storage) throw new Error('本地存储不可用，系统提示词没存上');
  const overrides = parseOverrides(storage);
  if (!clean.trim()) delete overrides[botKey(personaId)];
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

/** 生效提示词：该 bot 有覆盖按覆盖来，否则出厂默认（人设随形象）。 */
export function effectiveSystemPrompt(personaText, storage = defaultStorage(), personaId = 'xiaotao') {
  const override = getSystemPromptOverride(storage, personaId);
  return override.trim() ? override : defaultSystemPrompt(personaText);
}
