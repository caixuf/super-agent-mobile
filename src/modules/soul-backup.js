// soul-backup —— 备份里的「灵魂」段：自定义形象（含图）/人设文本/
// 系统提示词覆盖/相处模式/亲密度/当前形象与用户头像，随记忆备份
// 一并导出导入（2026-12-26 导出稳定性线：此前备份只有记忆，卸载
// 换机 soul 全丢且不自知）。
//
// 边界（明说）：
// - 不含凭据（白名单构造 + 文本 redact，sec: 键永不读）；
// - 不含聊天记录、贴贴包（plugin-pack）、秘书/日程；
// - 不含照片生成原图 photoSrc（可能是真人照片，隐私优先，导入
//   replace 后原图不回来，UI 明说）；自定义形象草稿不进备份
//   （未入库的在途工作，导入不碰本机草稿）。
// 格式：soul 段是外层 JSON 的独立字符串字段 + 独立 checksum
// （storage.js 组装），老版本 App 忽略未知字段只导记忆，不炸。
// 大小纪律：记忆优先，soul 超预算按「生成图集旧图→用户头像图→
// 自定义形象（整只，最旧先）」裁剪并计数明说，文本永不裁；
// 裁到只剩文本仍超预算则整段不带并计数，绝不产出超入境帽的
// 「可导出不可导入」备份。

import { redact } from './security.js';
import { sanitizeCustomPersona } from './custom-persona.js';

// 与各真源模块同键（avatar.js / custom-persona.js / system-prompt.js /
// persona.js）；本模块只读原始键做白名单收口，不 import 重模块防环。
export const SOUL_KEYS = Object.freeze({
  avatar: 'sa_avatar_v1',
  customPersonas: 'sa_custom_personas_v1',
  systemPrompt: 'sa_system_prompt_v1',
  intimacyMode: 'sa_intimacy_mode',
  intimacy: 'sa_intimacy_v1',
});
const MAX_IMAGE_DATA_URL = 600_000; // avatar.js 同口径
const MAX_GENERATED = 8;
const MAX_CUSTOM_PERSONAS = 32;
const MAX_TEXT_ENTRIES = 32;
const PERSONA_TEXT_MAX = 2000;
const PROMPT_MAX = 8000; // system-prompt.js SYSTEM_PROMPT_MAX
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const utf8Len = (s) => {
  try { return new TextEncoder().encode(s).length; } catch { return s.length; }
};
/** 截断不劈代理对（劈开的孤代理进文件/剪贴板会被替换成 �）。 */
export function sliceChars(s, max) {
  const str = String(s ?? '');
  if (str.length <= max) return str;
  let out = str.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out;
}
const cleanText = (v, max) => (typeof v === 'string' && v.trim()
  ? sliceChars(redact(v), max) : '');
const cleanImage = (v) => (typeof v === 'string' && v.length <= MAX_IMAGE_DATA_URL
  && IMAGE_RE.test(v) ? v : '');

function sanitizeAvatar(raw, bad) {
  if (!isObj(raw)) return null;
  const generated = [];
  if (Array.isArray(raw.generated)) {
    for (const g of raw.generated.slice(-MAX_GENERATED)) {
      if (isObj(g) && typeof g.id === 'string' && ID_RE.test(g.id) && cleanImage(g.src)) {
        generated.push({
          id: g.id, src: g.src, at: Number.isFinite(g.at) ? g.at : 0,
          prompt: cleanText(g.prompt, 200), origin: g.origin === 'photo' ? 'photo' : '',
        });
      } else bad.n++;
    }
  }
  const personaTexts = {};
  if (isObj(raw.personaTexts)) {
    for (const [id, text] of Object.entries(raw.personaTexts)) {
      if (Object.keys(personaTexts).length >= MAX_TEXT_ENTRIES) { bad.n++; continue; }
      const clean = ID_RE.test(id) ? cleanText(text, PERSONA_TEXT_MAX) : '';
      if (clean) personaTexts[id] = clean; else if (text) bad.n++;
    }
  }
  const assistantKind = ['preset', 'custom', 'generated'].includes(raw.assistantKind)
    ? raw.assistantKind : 'preset';
  const userKind = ['preset', 'custom', 'generated'].includes(raw.userKind)
    ? raw.userKind : 'preset';
  return {
    presetId: typeof raw.presetId === 'string' && ID_RE.test(raw.presetId)
      ? raw.presetId : 'xiaotao',
    assistantKind,
    customSrc: cleanImage(raw.customSrc),
    generated,
    generatedId: generated.some((g) => g.id === raw.generatedId) ? raw.generatedId : '',
    userName: cleanText(raw.userName, 24),
    userKind,
    userPresetId: typeof raw.userPresetId === 'string' && ID_RE.test(raw.userPresetId)
      ? raw.userPresetId : 'wine-gold',
    userCustomSrc: cleanImage(raw.userCustomSrc),
    userGeneratedSrc: cleanImage(raw.userGeneratedSrc),
    personaTexts,
    // photoSrc/photoConsentAt 永不进备份（见文件头边界）
  };
}

function sanitizeTextMap(raw, maxChars, bad) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const [id, text] of Object.entries(raw)) {
    if (Object.keys(out).length >= MAX_TEXT_ENTRIES) { bad.n++; continue; }
    const clean = ID_RE.test(id) ? cleanText(text, maxChars) : '';
    if (clean) out[id] = clean; else if (text) bad.n++;
  }
  return out;
}

/**
 * soul 段白名单清洗（导出收集与导入入境共用同一判法）。
 * @returns {{soul: object|null, invalid: number}} soul 全空返回 null。
 */
export function sanitizeSoul(raw) {
  const bad = { n: 0 };
  if (!isObj(raw)) return { soul: null, invalid: raw == null ? 0 : 1 };
  const avatar = sanitizeAvatar(raw.avatar, bad);
  const customPersonas = [];
  if (Array.isArray(raw.custom_personas)) {
    const seen = new Set();
    for (const p of raw.custom_personas) {
      if (customPersonas.length >= MAX_CUSTOM_PERSONAS) { bad.n++; continue; }
      const clean = sanitizeCustomPersona(p);
      if (!clean || seen.has(clean.id)) { bad.n++; continue; }
      seen.add(clean.id);
      // 人设文本同样过 redact（用户写进人设的 key 不随备份外发原文）
      clean.personaText = sliceChars(redact(clean.personaText), PERSONA_TEXT_MAX);
      customPersonas.push(clean);
    }
  }
  const promptOverrides = sanitizeTextMap(raw.prompt_overrides, PROMPT_MAX, bad);
  const intimacyModes = {};
  if (isObj(raw.intimacy_modes)) {
    for (const [id, mode] of Object.entries(raw.intimacy_modes)) {
      if (ID_RE.test(id) && (mode === 'assistant' || mode === 'companion')) {
        intimacyModes[id] = mode;
      } else bad.n++;
    }
  }
  const intimacy = {};
  if (isObj(raw.intimacy)) {
    for (const [id, e] of Object.entries(raw.intimacy)) {
      if (Object.keys(intimacy).length >= MAX_TEXT_ENTRIES) { bad.n++; continue; }
      if (!ID_RE.test(id) || !isObj(e)) { bad.n++; continue; }
      const num = (v, cap) => Math.min(cap, Math.max(0,
        Number.isFinite(v) ? Math.floor(v) : 0));
      intimacy[id] = {
        score: num(e.score, 999), turns: num(e.turns, 1_000_000),
        facts: num(e.facts, 1_000_000),
        updatedAt: Number.isFinite(e.updatedAt) ? e.updatedAt : 0,
      };
    }
  }
  const trimmed = isObj(raw.meta?.trimmed) ? Object.fromEntries(
    ['generated_images', 'user_images', 'custom_personas', 'invalid', 'all']
      .map((k) => [k, Math.max(0, Math.floor(Number(raw.meta.trimmed[k]) || 0))]))
    : null;
  const soul = {
    v: 1,
    avatar,
    custom_personas: customPersonas,
    prompt_overrides: promptOverrides,
    intimacy_modes: intimacyModes,
    intimacy,
    ...(trimmed && Object.values(trimmed).some((n) => n > 0)
      ? { meta: { trimmed } } : {}),
  };
  const empty = !avatar && !customPersonas.length
    && !Object.keys(promptOverrides).length
    && !Object.keys(intimacyModes).length && !Object.keys(intimacy).length;
  return { soul: empty ? null : soul, invalid: bad.n };
}

export function soulCounts(soul) {
  if (!soul) return null;
  const images = [];
  if (soul.avatar?.customSrc) images.push(soul.avatar.customSrc);
  for (const g of soul.avatar?.generated || []) images.push(g.src);
  if (soul.avatar?.userCustomSrc) images.push(soul.avatar.userCustomSrc);
  if (soul.avatar?.userGeneratedSrc) images.push(soul.avatar.userGeneratedSrc);
  for (const p of soul.custom_personas || []) if (p.image) images.push(p.image);
  return {
    custom_personas: (soul.custom_personas || []).length,
    persona_texts: Object.keys(soul.avatar?.personaTexts || {}).length,
    prompt_overrides: Object.keys(soul.prompt_overrides || {}).length,
    generated_images: (soul.avatar?.generated || []).length,
    intimacy_personas: Object.keys(soul.intimacy || {}).length,
    images: images.length,
    image_chars: images.reduce((n, s) => n + s.length, 0),
    trimmed: soul.meta?.trimmed || null,
  };
}

/**
 * soul 裁到字节预算内（记忆优先，见文件头裁剪序）。
 * @returns {{soul: object|null, trimmed: object}} trimmed 记入
 *   soul.meta.trimmed 随备份旅行，预览/导入明说不静默。
 */
export function trimSoulToBudget(soulIn, budgetBytes) {
  const trimmed = {
    generated_images: 0, user_images: 0, custom_personas: 0,
    invalid: soulIn?.meta?.trimmed?.invalid || 0, all: 0,
  };
  if (!soulIn) return { soul: null, trimmed };
  const soul = JSON.parse(JSON.stringify(soulIn));
  const size = () => utf8Len(JSON.stringify(soul));
  const over = () => size() > budgetBytes;
  const syncMeta = () => {
    if (Object.values(trimmed).some((n) => n > 0)) soul.meta = { trimmed: { ...trimmed } };
    else delete soul.meta;
  };
  syncMeta();
  // 1) 生成图集旧图（正在用的最后舍，舍了 assistantKind 回落预设）
  while (over() && soul.avatar?.generated?.length) {
    const gen = soul.avatar.generated;
    const idx = gen.findIndex((g) => g.id !== soul.avatar.generatedId);
    const [dropped] = gen.splice(idx >= 0 ? idx : 0, 1);
    trimmed.generated_images++;
    if (dropped.id === soul.avatar.generatedId) {
      soul.avatar.generatedId = '';
      if (soul.avatar.assistantKind === 'generated') soul.avatar.assistantKind = 'preset';
    }
    syncMeta();
  }
  // 2) 用户头像图（可再生/可重传）
  for (const key of ['userGeneratedSrc', 'userCustomSrc']) {
    if (!over()) break;
    if (soul.avatar?.[key]) {
      soul.avatar[key] = '';
      trimmed.user_images++;
      if (soul.avatar.userKind === 'generated' && key === 'userGeneratedSrc') {
        soul.avatar.userKind = 'preset';
      }
      if (soul.avatar.userKind === 'custom' && key === 'userCustomSrc') {
        soul.avatar.userKind = 'preset';
      }
      syncMeta();
    }
  }
  // 3) 当前形象自定义图
  if (over() && soul.avatar?.customSrc) {
    soul.avatar.customSrc = '';
    trimmed.user_images++;
    if (soul.avatar.assistantKind === 'custom') soul.avatar.assistantKind = 'preset';
    syncMeta();
  }
  // 4) 自定义形象整只（最旧先；当前正在用的最后舍）
  while (over() && soul.custom_personas.length) {
    const list = soul.custom_personas;
    let idx = list.findIndex((p) => p.id !== soul.avatar?.presetId);
    if (idx < 0) idx = 0;
    list.splice(idx, 1);
    trimmed.custom_personas++;
    syncMeta();
  }
  if (over()) {
    // 只剩文本仍超预算（记忆段已占满）：整段不带，明说不静默
    trimmed.all = 1;
    return { soul: null, trimmed };
  }
  syncMeta();
  return { soul, trimmed };
}

export function defaultSoulStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* 读不到按无 soul 存储 */ }
  return null;
}

const readJson = (storage, key) => {
  try {
    const raw = storage?.getItem(key);
    return typeof raw === 'string' && raw ? JSON.parse(raw) : null;
  } catch { return null; }
};

/** 从本机存储收集 soul（导出用）。无任何 soul 数据返回 null。 */
export function collectSoul(storage = defaultSoulStorage()) {
  if (!storage) return null;
  const avatar = readJson(storage, SOUL_KEYS.avatar);
  const custom = readJson(storage, SOUL_KEYS.customPersonas);
  const promptRaw = (() => {
    try { return storage.getItem(SOUL_KEYS.systemPrompt); } catch { return null; }
  })();
  let promptOverrides = {};
  if (typeof promptRaw === 'string' && promptRaw.trim()) {
    if (promptRaw.trim().startsWith('{')) {
      promptOverrides = readJson(storage, SOUL_KEYS.systemPrompt)?.overrides || {};
    } else {
      promptOverrides = { xiaotao: promptRaw }; // 旧全局文本归默认 bot
    }
  }
  let intimacyModes = {};
  const modeRaw = (() => {
    try { return storage.getItem(SOUL_KEYS.intimacyMode); } catch { return null; }
  })();
  if (typeof modeRaw === 'string' && modeRaw.trim().startsWith('{')) {
    intimacyModes = readJson(storage, SOUL_KEYS.intimacyMode)?.modes || {};
  } else if (modeRaw === 'assistant' || modeRaw === 'companion') {
    intimacyModes = { xiaotao: modeRaw };
  }
  const intimacy = readJson(storage, SOUL_KEYS.intimacy)?.personas || {};
  const { soul, invalid } = sanitizeSoul({
    avatar,
    custom_personas: Array.isArray(custom?.personas) ? custom.personas : [],
    prompt_overrides: promptOverrides,
    intimacy_modes: intimacyModes,
    intimacy,
  });
  if (soul && invalid > 0) {
    soul.meta = { trimmed: { generated_images: 0, user_images: 0,
      custom_personas: 0, invalid, all: 0 } };
  }
  return soul;
}

/**
 * 把备份 soul 写回本机（导入用）。先快照五键、整组写、任一失败
 * 回滚快照再抛人话错误——不留半套 soul。
 * merge：本机已有不顶掉（人设/覆盖/模式只补缺，自定义形象按 id
 * 并集本机胜，亲密度取大，生成图按 id 并入上限内）；
 * replace：soul 整段替换（草稿与照片原图不碰本机现有）。
 * @returns 实际落地计数（soulCounts 口径 + added_personas）
 */
export function applySoul(storage, soul, mode) {
  if (!storage) throw new Error('本机存储不可用，形象人设没能恢复');
  if (!soul) return null;
  const snapshot = {};
  for (const key of Object.values(SOUL_KEYS)) {
    try { snapshot[key] = storage.getItem(key); } catch { snapshot[key] = null; }
  }
  const write = (key, value) => {
    if (value === null || value === undefined) storage.removeItem(key);
    else storage.setItem(key, value);
  };
  try {
    const replace = mode === 'replace';
    // avatar
    if (soul.avatar) {
      const local = readJson(storage, SOUL_KEYS.avatar);
      let next;
      if (replace || !isObj(local)) {
        next = {
          v: 1, ...soul.avatar,
          personaText: soul.avatar.personaTexts[soul.avatar.presetId] || '',
          photoSrc: isObj(local) && typeof local.photoSrc === 'string' ? local.photoSrc : '',
          photoConsentAt: isObj(local) && Number(local.photoConsentAt) > 0
            ? Number(local.photoConsentAt) : 0,
        };
      } else {
        const personaTexts = { ...soul.avatar.personaTexts, ...(local.personaTexts || {}) };
        const genById = new Map((soul.avatar.generated || []).map((g) => [g.id, g]));
        for (const g of Array.isArray(local.generated) ? local.generated : []) {
          if (g && typeof g.id === 'string') genById.set(g.id, g);
        }
        next = {
          ...local,
          personaTexts,
          personaText: personaTexts[local.presetId] || '',
          generated: [...genById.values()].slice(-MAX_GENERATED),
          customSrc: local.customSrc || soul.avatar.customSrc || '',
          userName: local.userName || soul.avatar.userName || '',
          userCustomSrc: local.userCustomSrc || soul.avatar.userCustomSrc || '',
          userGeneratedSrc: local.userGeneratedSrc || soul.avatar.userGeneratedSrc || '',
        };
      }
      write(SOUL_KEYS.avatar, JSON.stringify(next));
    }
    // 自定义形象（草稿保留本机）
    const localCustom = readJson(storage, SOUL_KEYS.customPersonas);
    const localPersonas = Array.isArray(localCustom?.personas) ? localCustom.personas : [];
    const byId = new Map();
    if (!replace) for (const p of localPersonas) if (p?.id) byId.set(p.id, p);
    let addedPersonas = 0;
    for (const p of soul.custom_personas || []) {
      if (!byId.has(p.id)) { byId.set(p.id, p); addedPersonas++; }
    }
    if (replace || (soul.custom_personas || []).length) {
      write(SOUL_KEYS.customPersonas, JSON.stringify({
        personas: [...byId.values()].slice(-MAX_CUSTOM_PERSONAS),
        drafts: Array.isArray(localCustom?.drafts) ? localCustom.drafts : [],
      }));
    }
    // 系统提示词覆盖
    const localOverrides = (() => {
      const raw = snapshot[SOUL_KEYS.systemPrompt];
      if (typeof raw !== 'string' || !raw.trim()) return {};
      if (raw.trim().startsWith('{')) {
        try { return JSON.parse(raw)?.overrides || {}; } catch { return {}; }
      }
      return { xiaotao: raw };
    })();
    const overrides = replace
      ? { ...soul.prompt_overrides }
      : { ...soul.prompt_overrides, ...localOverrides };
    if (replace || Object.keys(soul.prompt_overrides).length) {
      write(SOUL_KEYS.systemPrompt, Object.keys(overrides).length
        ? JSON.stringify({ v: 2, overrides }) : null);
    }
    // 相处模式
    const localModes = (() => {
      const raw = snapshot[SOUL_KEYS.intimacyMode];
      if (typeof raw === 'string' && raw.trim().startsWith('{')) {
        try { return JSON.parse(raw)?.modes || {}; } catch { return {}; }
      }
      return raw === 'assistant' || raw === 'companion' ? { xiaotao: raw } : {};
    })();
    const modes = replace
      ? { ...soul.intimacy_modes }
      : { ...soul.intimacy_modes, ...localModes };
    if (replace || Object.keys(soul.intimacy_modes).length) {
      write(SOUL_KEYS.intimacyMode, Object.keys(modes).length
        ? JSON.stringify({ v: 2, modes }) : null);
    }
    // 亲密度
    const localIntimacy = readJson(storage, SOUL_KEYS.intimacy)?.personas || {};
    const intimacy = replace ? { ...soul.intimacy } : { ...localIntimacy };
    if (!replace) {
      for (const [id, e] of Object.entries(soul.intimacy)) {
        const cur = intimacy[id];
        if (!cur || e.score > (cur.score || 0)) intimacy[id] = e;
      }
    }
    if (replace || Object.keys(soul.intimacy).length) {
      write(SOUL_KEYS.intimacy, JSON.stringify({ v: 1, personas: intimacy }));
    }
    return { ...soulCounts(soul), added_personas: addedPersonas };
  } catch (e) {
    // 回滚快照（best effort），不留半套
    for (const [key, value] of Object.entries(snapshot)) {
      try { write(key, value); } catch { /* 回滚失败也明说在错误里 */ }
    }
    throw new Error(`形象人设恢复没成（已回滚到导入前）：${e?.message || e}。`
      + '多半是本机存储空间不够，删几张旧生成图后重新导入这份备份即可');
  }
}
