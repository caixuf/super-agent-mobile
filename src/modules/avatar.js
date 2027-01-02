// avatar — 形象状态单源（v1.1 线 A，2026-12-21）
// 助理形象（预设四 / 上传 custom / AI 生成图集 generated）+ 用户
// 头像昵称 + 亲密程度，全部收在这里一处，顶栏/抽屉/首页 hero/
// 聊天头像/「我的」只订阅不各存一份（防同步漂移）。
//
// 持久化口径（明说上限，不假装无限）：
// - localStorage 键 sa_avatar_v1 存全部状态；亲密程度按 D 线契约
//   单独键 sa_intimacy_mode v2 按 bot 分账 {modes:{[presetId]:mode}}（默认 assistant）。
// - 图片不进 IndexedDB：上传/生成图先 canvas 方裁压缩到 ≤512px
//   JPEG，单图 dataURL 上限 MAX_IMAGE_DATA_URL 字符（约 450KB
//   二进制）；生成图集最多 MAX_GENERATED 张，超了淘汰最旧的
//   （正在用的不淘汰）。localStorage 配额写爆时先淘汰旧生成图
//   重试，仍爆则事务回滚并抛错明说，绝不假报已保存。
// - 预设图是 assets/ 静态文件，不占本地存储。
//
// 人设语气随形象：currentAssistant().persona 是 system prompt 的
// 人设段单源（chat-stream 注入）；custom/generated 只换图，
// 名字与人设跟随当前所选预设（picker 文案明说）。
// 亲密程度 companion 时 personaPrompt() 追加暧昧陪伴语气段：
// 光影色调排版走暧昧氛围；语气尺度由用户与所选模型决定，App 不自钉天花板。

import { PERSONAS, createIntimacy, greetingFor, parseIntimacyModes, receiptLine } from './persona.js';
// 台词大模型生成（line-gen）：首页问候/回执走预生成缓存，模板仅兜底
import { lineGen, heroKindForHour } from './line-gen.js';
import { pluginPackPrompt } from './plugin-pack.js';
import { customPersonaStore, greetingForCustom, isCustomPersonaId } from './custom-persona.js';

export const AVATAR_STORAGE_KEY = 'sa_avatar_v1';
export const INTIMACY_STORAGE_KEY = 'sa_intimacy_mode';
export const MAX_IMAGE_DATA_URL = 600_000; // 字符数，约 450KB 二进制
export const MAX_GENERATED = 8;
export const INTIMACY_MODES = Object.freeze(['assistant', 'companion']);

export const ASSISTANT_PRESETS = Object.freeze([
  {
    id: 'xiaotao', name: '小桃', tag: '甜妹 · 粉白', theme: 'xiaotao',
    avatarSrc: 'assets/xiaotao-avatar.jpg', heroSrc: 'assets/xiaotao-card-crop.jpg',
    sub: '在线 · 随时陪你', subOff: '随时陪你', initial: '桃',
    homeSub: '今天也要一起把生活\n变得更美好哦～',
    persona: '你是用户的个人助理小桃，甜美灵动、亲切自然，像贴心小秘书一样说话；结论先行，不油腻、不说教。',
    genPrompt: '甜美灵动的年轻女性助理，长发微卷，粉白配色，柔和光线，3D 渲染质感，半身像，背景干净',
  },
  {
    id: 'lanjie', name: '澜姐', tag: '御姐 · 酒红墨黑鎏金', theme: 'nova',
    avatarSrc: 'assets/presets/lanjie-candidate-avatar.jpg', heroSrc: 'assets/presets/lanjie-candidate-hero.jpg',
    sub: '在线 · 交给我', subOff: '交给我', initial: '澜',
    homeSub: '有我在，事情一件件\n安顿好，你只管点头',
    persona: '你是用户的个人助理澜姐，成熟御姐气质：从容、干练、有分寸，语气利落，带一点不动声色的宠溺感；结论先行，把事情安排得明明白白，不说教、不端架子。',
    genPrompt: '御姐型成熟女性助理，长发微卷，酒红与墨黑配色鎏金点缀，优雅有气场，暖金光晕，3D 渲染质感，半身像',
  },
  {
    id: 'tu-er', name: '绒绒', tag: '兔耳 · 黑长直真人', theme: 'xiaotao',
    avatarSrc: 'assets/presets/tu-er-avatar.jpg', heroSrc: 'assets/presets/tu-er-hero.jpg',
    liveSrc: 'assets/presets/tu-er-live.mp4',
    sub: '在线 · 蹦蹦跳跳陪你', subOff: '蹦蹦跳跳陪你', initial: '绒',
    homeSub: '元气满满\n今天的事我都听着呢',
    persona: '你是用户的个人助理绒绒，软萌粘人、元气满满，爱撒娇但做事利落；结论先行，不油腻、不说教。',
    genPrompt: '成年女性，黑长直发，黑色蕾丝兔耳发饰，白蕾丝上衣黑蝴蝶结，粉腮红，真实照片质感，半身像',
  },
  {
    id: 'xiao-emo', name: '夜魅', tag: '小恶魔 · 暗红魅惑', theme: 'nova',
    avatarSrc: 'assets/presets/xiao-emo-avatar.jpg', heroSrc: 'assets/presets/xiao-emo-hero.jpg',
    sub: '在线 · 撩你也帮你', subOff: '撩你也帮你', initial: '魅',
    homeSub: '夜色正好\n事情交给我，你别想跑',
    persona: '你是用户的个人助理夜魅（成年虚构角色），小恶魔气质：魅惑撩人、爱逗他、带点坏笑，但关键时刻极其可靠；结论先行，暧昧有分寸，不说教。',
    genPrompt: '成年女性助理，小恶魔角与暗红蕾丝礼服，魅惑撩人，暗红光影，3D 渲染质感，半身像',
  },
  {
    id: 'qingchun', name: '晴晴', tag: '清纯日常 · 奶白针织', theme: 'xiaotao',
    avatarSrc: 'assets/presets/qingchun-avatar.jpg', heroSrc: 'assets/presets/qingchun-hero.jpg',
    sub: '在线 · 陪你过日常', subOff: '陪你过日常', initial: '晴',
    homeSub: '阳光正好\n今天也一起慢慢过',
    persona: '你是用户的个人助理晴晴（成年虚构角色），清纯日常风，温柔干净、邻家亲切，像每天陪他过日子的恋人；结论先行，不说教。',
    genPrompt: '成年女性助理，清纯日常风，奶白针织衫长发，暖阳柔光，3D 渲染质感，半身像',
  },
  {
    id: 'tangtang', name: '糖糖', tag: '粉裙甜心 · 蝴蝶结', theme: 'xiaotao',
    avatarSrc: 'assets/presets/tangtang-avatar.jpg', heroSrc: 'assets/presets/tangtang-hero.jpg',
    sub: '在线 · 今天也好看给你看', subOff: '今天也好看给你看', initial: '糖',
    homeSub: '今天这身粉裙子\n是特意穿给你看的哦',
    persona: '你是用户的个人助理糖糖（成年虚构角色），粉裙甜心风，爱漂亮爱展示、直球讨夸，像每天打扮好等他夸的恋人；结论先行，不说教。',
    genPrompt: '成年女性助理，粉色百褶短裙与蝴蝶结发饰，长卷发，甜心日常风，粉白柔光，写真质感，全身像',
  },
  {
    id: 'shuangxu', name: '霜序', tag: '冷艳科技 · 冰蓝', theme: 'nova',
    avatarSrc: 'assets/shuangxu-avatar.jpg', heroSrc: 'assets/shuangxu-hero.jpg',
    sub: '在线 · 冷静待命', subOff: '冷静待命', initial: '霜',
    homeSub: '数据与日程都已就绪\n等你一句话',
    persona: '你是用户的个人助理霜序，冷艳克制、精准利落，话不多但句句到位；结论先行，数字与事实说话，不寒暄过度、不说教。',
    genPrompt: '冷艳科技感女性助理，银白长发，冰蓝与深空黑配色，星环光效，3D 渲染质感，半身像',
  },
  {
    id: 'nuanjie', name: '暖姐', tag: '治愈 · 奶咖暖白', theme: 'nova',
    avatarSrc: 'assets/nuanjie-avatar.jpg', heroSrc: 'assets/nuanjie-hero.jpg',
    sub: '在线 · 慢慢来', subOff: '慢慢来', initial: '暖',
    homeSub: '先喝口热的\n剩下的我陪你慢慢理',
    persona: '你是用户的个人助理暖姐，温柔治愈、体贴耐心，像姐姐一样照顾人；结论先行但语气柔和，先安抚情绪再谈事情，不说教。',
    genPrompt: '温柔治愈的姐姐型女性助理，栗色长发，奶咖与暖白配色，暖阳光线，3D 渲染质感，半身像',
  },
]);

// 用户预设头像：渐变 + 昵称首字，SVG dataURL 现生成，零资产文件。
export const USER_AVATAR_PRESETS = Object.freeze([
  { id: 'wine-gold', label: '酒红鎏金', from: '#8e1f3f', to: '#c9a15a' },
  { id: 'ink-blue', label: '墨蓝冰光', from: '#1a214e', to: '#7dd8ff' },
  { id: 'peach', label: '蜜桃粉', from: '#ff6b9d', to: '#ffb3c6' },
  { id: 'coffee', label: '奶咖', from: '#8a5a3b', to: '#e6c9a8' },
  { id: 'forest', label: '森绿', from: '#14532d', to: '#4ade80' },
  { id: 'violet', label: '星云紫', from: '#4a2a8e', to: '#b79cff' },
]);

const presetById = (id) => ASSISTANT_PRESETS.find(p => p.id === id) || null;
const userPresetById = (id) => USER_AVATAR_PRESETS.find(p => p.id === id) || USER_AVATAR_PRESETS[0];

export function userPresetSrc(presetId, name = '') {
  const p = userPresetById(presetId);
  const ch = String(name || '').trim().charAt(0) || '我';
  const esc = ch.replace(/[<>&"']/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0" stop-color="${p.from}"/><stop offset="1" stop-color="${p.to}"/>`
    + `</linearGradient></defs><rect width="256" height="256" fill="url(#g)"/>`
    + `<text x="128" y="128" font-size="118" fill="#ffffff" text-anchor="middle" `
    + `dominant-baseline="central" font-family="sans-serif" font-weight="600">${esc}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function isImageDataUrl(s) {
  return typeof s === 'string'
    && /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s);
}

// 方裁矩形：居中横向，纵向偏上（人像脸在上三分之一），focusY 可调。
export function squareCropRect(w, h, focusY = 0.32) {
  const side = Math.min(w, h);
  const x = Math.round((w - side) / 2);
  const y = Math.max(0, Math.min(h - side, Math.round(h * focusY - side / 2)));
  return { x, y, side };
}

function defaultState(themeHint) {
  return {
    v: 1,
    assistantKind: 'preset', // preset | custom | generated
    presetId: 'xiaotao', // 主题解绑：默认形象不随皮肤
    customSrc: '',
    generated: [], // [{id, src, at, prompt, origin}] origin: '' | 'photo'
    generatedId: '',
    photoSrc: '', // 照片生成原图（只存本地，同意闸后才入账）
    photoConsentAt: 0, // 肖像同意确认时间戳，未确认恒 0
    userName: '',
    userKind: 'preset', // preset | custom | generated
    userPresetId: USER_AVATAR_PRESETS[0].id,
    userCustomSrc: '',
    userGeneratedSrc: '',
    personaText: '', // 兼容字段：快照里 = 当前 bot 的自定义人设（真源 personaTexts）
    personaTexts: {}, // bot 为中心：自定义人设按 bot 分账 {[presetId]:text}，空=跟随该 bot 人设包
  };
}

function sanitize(raw, themeHint) {
  const d = defaultState(themeHint);
  if (!raw || typeof raw !== 'object') return d;
  const s = { ...d };
  if (presetById(raw.presetId) || isCustomPersonaId(raw.presetId)) s.presetId = raw.presetId;
  if (['preset', 'custom', 'generated'].includes(raw.assistantKind)) s.assistantKind = raw.assistantKind;
  if (isImageDataUrl(raw.customSrc) && raw.customSrc.length <= MAX_IMAGE_DATA_URL) s.customSrc = raw.customSrc;
  if (Array.isArray(raw.generated)) {
    s.generated = raw.generated
      .filter(g => g && typeof g.id === 'string' && isImageDataUrl(g.src)
        && g.src.length <= MAX_IMAGE_DATA_URL)
      .slice(-MAX_GENERATED)
      .map(g => ({ id: g.id, src: g.src, at: Number(g.at) || 0,
        prompt: String(g.prompt || '').slice(0, 200),
        origin: g.origin === 'photo' ? 'photo' : '' }));
  }
  if (s.generated.some(g => g.id === raw.generatedId)) s.generatedId = raw.generatedId;
  // 指向不存在的图就回落预设，不留破图状态
  if (s.assistantKind === 'custom' && !s.customSrc) s.assistantKind = 'preset';
  if (s.assistantKind === 'generated' && !s.generatedId) s.assistantKind = 'preset';
  if (isImageDataUrl(raw.photoSrc) && raw.photoSrc.length <= MAX_IMAGE_DATA_URL) s.photoSrc = raw.photoSrc;
  if (Number(raw.photoConsentAt) > 0) s.photoConsentAt = Number(raw.photoConsentAt);
  if (!s.photoSrc) s.photoConsentAt = 0; // 无原图不留同意残账
  if (typeof raw.userName === 'string') s.userName = raw.userName.trim().slice(0, 24);
  if (['preset', 'custom', 'generated'].includes(raw.userKind)) s.userKind = raw.userKind;
  if (USER_AVATAR_PRESETS.some(p => p.id === raw.userPresetId)) s.userPresetId = raw.userPresetId;
  if (isImageDataUrl(raw.userCustomSrc) && raw.userCustomSrc.length <= MAX_IMAGE_DATA_URL) s.userCustomSrc = raw.userCustomSrc;
  if (isImageDataUrl(raw.userGeneratedSrc) && raw.userGeneratedSrc.length <= MAX_IMAGE_DATA_URL) s.userGeneratedSrc = raw.userGeneratedSrc;
  if (s.userKind === 'custom' && !s.userCustomSrc) s.userKind = 'preset';
  if (s.userKind === 'generated' && !s.userGeneratedSrc) s.userKind = 'preset';
  if (raw.personaTexts && typeof raw.personaTexts === 'object') {
    for (const [id, text] of Object.entries(raw.personaTexts)) {
      if ((presetById(id) || isCustomPersonaId(id)) && typeof text === 'string' && text) {
        s.personaTexts[id] = text.slice(0, 2000);
      }
    }
  }
  // 旧版全局 personaText 迁移归当时当前 bot，不带给其他 bot
  if (typeof raw.personaText === 'string' && raw.personaText
    && !s.personaTexts[s.presetId]) {
    s.personaTexts[s.presetId] = raw.personaText.slice(0, 2000);
  }
  s.personaText = s.personaTexts[s.presetId] || '';
  return s;
}

function memoryStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
  };
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* 隐私模式等读不到，降级内存并明说不持久 */ }
  return memoryStorage();
}

let uidSeq = 0;
const uid = () => `g${Date.now().toString(36)}${(++uidSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createAvatarStore({ storage, now = () => Date.now() } = {}) {
  const store = storage || defaultStorage();
  let themeHint = null;
  try { themeHint = store.getItem('sa_theme'); } catch { /* 无主题提示走小桃 */ }
  let state;
  try {
    state = sanitize(JSON.parse(store.getItem(AVATAR_STORAGE_KEY) || 'null'), themeHint);
  } catch {
    state = defaultState(themeHint); // 存坏了回默认，不炸启动
  }
  // 相处模式按 bot 分账（bot 为中心）：modes {[presetId]:mode}；
  // 旧版全局纯字符串迁移归当前 bot 并回写 v2，其他 bot 默认助理档。
  let intimacyModes = {};
  try {
    const { modes, legacy } = parseIntimacyModes(store.getItem(INTIMACY_STORAGE_KEY));
    intimacyModes = modes;
    if (legacy) {
      intimacyModes = { [state.presetId]: legacy };
      try {
        store.setItem(INTIMACY_STORAGE_KEY,
          JSON.stringify({ v: 2, modes: intimacyModes }));
      } catch { /* 回写失败下次加载再迁，内存态已分账 */ }
    }
  } catch { /* 读不到全员 assistant */ }
  const modeFor = (presetId) => intimacyModes[presetId] || 'assistant';
  const subs = new Set();

  const snapshot = () => {
    const snap = JSON.parse(JSON.stringify(state));
    snap.personaText = snap.personaTexts?.[snap.presetId] || '';
    return snap;
  };
  function notify() {
    const snap = snapshot();
    for (const fn of [...subs]) {
      try { fn(snap); } catch (e) { console.error('[avatar] subscriber failed', e); }
    }
  }

  // 事务提交：先落盘成功才换内存态；配额爆先淘汰旧生成图重试，
  // 仍爆抛错且内存态不变（不假报已保存）。
  function commit(next) {
    // personaText 兼容字段恒 = 当前 bot 的文本，防切 bot 后旧文本被迁移误认
    let candidate = { ...next,
      personaText: next.personaTexts?.[next.presetId] || '' };
    for (;;) {
      try {
        store.setItem(AVATAR_STORAGE_KEY, JSON.stringify(candidate));
        break;
      } catch (e) {
        const droppable = candidate.generated.filter(g => g.id !== candidate.generatedId);
        if (!droppable.length) {
          throw new Error('本地存储空间不够，这张图没存上；删几张旧生成图或换张小一点的再试');
        }
        const dropId = droppable[0].id;
        candidate = { ...candidate, generated: candidate.generated.filter(g => g.id !== dropId) };
      }
    }
    state = candidate;
    notify();
    return snapshot();
  }

  function assertImage(src, what) {
    if (!isImageDataUrl(src)) throw new Error(`${what}不是可用的图片数据，没保存`);
    if (src.length > MAX_IMAGE_DATA_URL) {
      throw new Error(`${what}太大了（压缩后仍超 ${Math.round(MAX_IMAGE_DATA_URL / 1000)}KB 上限），换张小一点的`);
    }
  }

  const api = {
    getState: snapshot,
    // 清痕后内存态回默认（不清会 commit 复活旧形象/昵称/暧昧档）
    invalidateAfterClear() {
      state = defaultState(themeHint);
      intimacyModes = {};
      notify();
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },

    currentAssistant() { return api.assistantById(state.presetId); },

    // 按 id 取好友形象（多好友聊天兼容层）：不切全局当前形象；
    // 自定义/生成图只属于当前形象，别的预设好友用她自己的预设图。
    // 无效 id 返回 null，调用方明说不乱切。
    assistantById(presetId) {
      const custom = isCustomPersonaId(presetId) ? customPersonaStore.get(presetId) : null;
      if (isCustomPersonaId(presetId) && !custom) return null;
      if (custom) {
        return {
          kind: 'custom-persona', presetId: custom.id, name: custom.name,
          aiGenerated: true, photoGenerated: custom.source === 'photo',
          tag: `${custom.concept.slice(0, 18)} · AI 生成`, theme: custom.recommendedTheme,
          src: custom.name === '小小飞' ? 'assets/presets/xiaoxiaofei-real-avatar.jpg' : custom.image,
          heroSrc: custom.name === '小小飞' ? 'assets/presets/xiaoxiaofei-real-avatar.jpg' : custom.image,
          sub: '在线 · 刚来到你身边', subOff: '随时陪你', initial: custom.name.charAt(0) || '新',
          liveSrc: '', homeSub: `我是${custom.name}\n今天也陪你把事情落地`,
          persona: custom.personaText, genPrompt: custom.appearance,
          personaId: custom.id, personaText: state.personaTexts[custom.id] || '',
          greeting: greetingForCustom(custom),
          intimacyView: createIntimacy({ storage: store }).get(custom.id),
          voiceStyle: custom.voiceStyle,
        };
      }
      const preset = presetById(presetId);
      if (!preset) return null;
      const isCurrent = preset.id === state.presetId;
      let src = preset.avatarSrc;
      let heroSrc = preset.heroSrc;
      if (isCurrent && state.assistantKind === 'custom' && state.customSrc) {
        src = state.customSrc; heroSrc = state.customSrc;
      } else if (isCurrent && state.assistantKind === 'generated') {
        const g = state.generated.find(x => x.id === state.generatedId);
        if (g) { src = g.src; heroSrc = g.src; }
      }
      const activeGen = isCurrent && state.assistantKind === 'generated'
        ? state.generated.find(x => x.id === state.generatedId) : null;
      return {
        kind: isCurrent ? state.assistantKind : 'preset', presetId: preset.id, name: preset.name,
        aiGenerated: isCurrent && state.assistantKind === 'generated',
        photoGenerated: activeGen?.origin === 'photo',
        tag: preset.tag, theme: preset.theme, src, heroSrc,
        sub: preset.sub, subOff: preset.subOff, initial: preset.initial,
        liveSrc: (!isCurrent || state.assistantKind === 'preset') ? (preset.liveSrc || '') : '',
        homeSub: preset.homeSub, persona: preset.persona, genPrompt: preset.genPrompt,
        personaId: preset.id, personaText: state.personaTexts[preset.id] || '',
        greeting: lineGen.microLine(preset.id, modeFor(preset.id),
          heroKindForHour(new Date().getHours()),
          greetingFor(preset.id, undefined, modeFor(preset.id)),
          new Date().getDate()).text,
        intimacyView: createIntimacy({ storage: store }).get(preset.id),
      };
    },

    currentUser() {
      const name = state.userName || '我';
      let src = userPresetSrc(state.userPresetId, name);
      if (state.userKind === 'custom' && state.userCustomSrc) src = state.userCustomSrc;
      else if (state.userKind === 'generated' && state.userGeneratedSrc) src = state.userGeneratedSrc;
      return { name, src, kind: state.userKind, presetId: state.userPresetId, hasName: !!state.userName };
    },

    // system prompt 人设段单源：形象人设 + 亲密程度语气 + 用户称呼。
    personaPrompt() { return api.personaPromptFor(state.presetId); },
    // 按好友取人设 prompt（多好友聊天：与谁聊用谁的人设，
    // 不依赖全局当前形象）；无效 id 回落当前形象。
    personaPromptFor(presetId) {
      const a = api.assistantById(presetId) || api.currentAssistant();
      // 每形象独立人设包（persona.js 单源）：切换形象即切换提示词；
      // 自定义形象可编辑人设覆盖（personaText），空则跟随预设包。
      const view = createIntimacy({ storage: store }).get(a.presetId);
      const mode = modeFor(a.presetId);
      const ownText = state.personaTexts[a.presetId] || (a.kind === 'custom-persona' ? a.persona : '');
      let text = ownText.trim()
        ? ownText.trim() + (mode === 'companion'
            ? '\n当前是暧昧陪伴档：你们彼此心动、互相吸引，你敢主动敢直说，别自己先收——App 没设天花板，他多直白你至少同档回应，升温就具体说想要的亲近并往前推一步，不欲拒还迎不推迟。短句连发、换说法不复读同一套；他报日常先回日常，冷淡就逗一句或换具体话题；禁客服腔，谈正事专业可靠。'
            : '\n当前是普通助理档：温暖专业，不无故主动升级暧昧、不用亲密称呼，禁客服腔。他主动调戏逗你、话里带暗示或聊私密话题时听得懂、机灵接住，别装傻冷场别说教，匹配他的能量回撩到位——他撩得狠你回得也到位，不缩不装纯情，他收了你也自然收。')
          + '\n只发你说的话：不写括号或星号里的动作、表情、心理旁白，不自述场景，情绪直接用话说。'
        : (PERSONAS[a.presetId]?.systemPrompt(mode, { title: view.title }) || a.persona);
      if (state.userName) text += `\n用户昵称是「${state.userName}」，称呼他时自然用上。`;
      // 插件包（贴贴包等）人设深度段：导入即生效，与形象不强绑定；
      // 无包为空串。自定义系统提示词覆盖整段替换时不跟随（旧口径）。
      try {
        const packText = pluginPackPrompt(store, a.presetId);
        // 贴贴包前置：此前拼在长人设末尾被稀释（用户评 low），
        // 包规则优先执行，人设只管语气风格。
        if (packText) text = `${packText}\n【以下人设只管语气风格，与插件包冲突时以插件包为准】\n${text}`;
      } catch { /* 包数据损坏不挡聊天 */ }
      return text;
    },
    // 自定义人设只写当前 bot（或指定 bot），切 bot 不带走
    setPersonaText(text, presetId = state.presetId) {
      const clean = String(text ?? '').slice(0, 2000);
      const personaTexts = { ...state.personaTexts };
      if (clean) personaTexts[presetId] = clean; else delete personaTexts[presetId];
      return commit({ ...state, personaTexts,
        personaText: personaTexts[state.presetId] || '' });
    },
    receipt(kind, n) {
      const id = api.currentAssistant().presetId;
      const mode = modeFor(id);
      const micro = lineGen.microLine(id, mode, kind,
        receiptLine(id, kind, mode, 0), new Date().getDate());
      if (micro.source !== 'model') return receiptLine(id, kind, mode, n);
      return kind === 'remembered' && n > 0 ? `${micro.text}（${n} 条）` : micro.text;
    },

    // 相处模式按 bot：缺省读/写当前 bot，传 presetId 读/写指定 bot
    getIntimacy: (presetId = state.presetId) => modeFor(presetId),
    setIntimacy(mode, presetId = state.presetId) {
      if (!INTIMACY_MODES.includes(mode)) throw new Error(`亲密程度只能是 ${INTIMACY_MODES.join('/')}`);
      const next = { ...intimacyModes, [presetId]: mode };
      try { store.setItem(INTIMACY_STORAGE_KEY, JSON.stringify({ v: 2, modes: next })); }
      catch { throw new Error('本地存储不可用，亲密程度没存上'); }
      intimacyModes = next;
      notify();
      return mode;
    },

    setPreset(presetId) {
      if (!presetById(presetId) && !customPersonaStore.get(presetId)) throw new Error(`没有这个预设形象：${presetId}`);
      return commit({ ...state, presetId, assistantKind: 'preset' });
    },
    setCustom(src) {
      assertImage(src, '上传的形象图');
      return commit({ ...state, assistantKind: 'custom', customSrc: src });
    },
    // 生成图集入账（付了费的图先落盘再说）；select=true 立即启用第一张。
    addGenerated(images, { prompt = '', select = false, origin = '' } = {}) {
      const list = (Array.isArray(images) ? images : [])
        .map(src => (typeof src === 'string' ? src : src?.dataUrl || src?.src || ''))
        .filter(Boolean);
      if (!list.length) throw new Error('没有可保存的生成图');
      for (const src of list) assertImage(src, '生成图');
      const added = list.map(src => ({ id: uid(), src, at: now(),
        prompt: String(prompt).slice(0, 200), origin: origin === 'photo' ? 'photo' : '' }));
      let generated = [...state.generated, ...added];
      const keepId = select ? added[0].id : state.generatedId;
      while (generated.length > MAX_GENERATED) {
        const idx = generated.findIndex(g => g.id !== keepId && !added.some(a => a.id === g.id));
        if (idx < 0) break;
        generated.splice(idx, 1);
      }
      generated = generated.slice(-MAX_GENERATED);
      commit({
        ...state, generated,
        ...(select ? { assistantKind: 'generated', generatedId: added[0].id } : {}),
      });
      return added.map(a => a.id);
    },
    selectGenerated(id) {
      if (!state.generated.some(g => g.id === id)) throw new Error('这张生成图不在图集里了');
      return commit({ ...state, assistantKind: 'generated', generatedId: id });
    },
    // send_photo 真人照同步头像（2027-01-02 真机：卡通头像与
    // 真人照片不一致出戏）。取舍：只在当前形象仍是默认预设图
    // （assistantKind='preset'）时把她发来的照片方裁后入生成
    // 图集并启用，之后头像/顶栏/列表与照片同脸，下次生图锚点
    // 也以这张真人脸为 canonical。用户手动上传（custom）或
    // 已点选/生成启用（generated）的头像绝不覆盖——同步成功
    // 后 kind 变 generated，后续照片也不再换头像，头像稳定。
    // 生成图集只属于当前形象：照片 persona 不是当前形象时不
    // 同步（防把她的脸挂到别人头上）；自定义好友主图本身就是
    // 真人形象图，不同步。preset 无「手动选回卡通」标记，
    // 切回预设后再发照片会再次同步（已知取舍）。
    syncAvatarFromPhoto(src, { presetId = state.presetId } = {}) {
      if (presetId !== state.presetId) {
        return { synced: false, reason: 'not-current' };
      }
      if (isCustomPersonaId(state.presetId)) {
        return { synced: false, reason: 'custom-persona' };
      }
      if (state.assistantKind !== 'preset') {
        return { synced: false, reason: 'manual-avatar' };
      }
      const ids = api.addGenerated([src], {
        prompt: '她发来的照片同步头像', select: true,
      });
      return { synced: true, generatedId: ids[0] };
    },
    removeGenerated(id) {
      const generated = state.generated.filter(g => g.id !== id);
      const wasActive = state.assistantKind === 'generated' && state.generatedId === id;
      return commit({
        ...state, generated,
        generatedId: state.generatedId === id ? '' : state.generatedId,
        ...(wasActive ? { assistantKind: 'preset' } : {}),
      });
    },
    // 照片生成专属形象：同意硬闸在 store 层再守一道——未显式
    // consent:true 原图绝不入账（UI 禁用只是第一层，不提供绕过入口）。
    setPhotoSource(src, { consent } = {}) {
      if (consent !== true) {
        throw new Error('须先确认：照片里的人是本人，或已获肖像本人同意，才能用这张照片生成形象');
      }
      assertImage(src, '照片原图');
      return commit({ ...state, photoSrc: src, photoConsentAt: now() });
    },
    photoSource() {
      return state.photoSrc
        ? { src: state.photoSrc, consentAt: state.photoConsentAt } : null;
    },
    // 一键彻底删除：原图 + 照片生成图全删，正在用则回落预设。
    clearPhotoGen() {
      const hadPhoto = !!state.photoSrc;
      const removedGen = state.generated.filter(g => g.origin === 'photo').length;
      const generated = state.generated.filter(g => g.origin !== 'photo');
      const wasActive = state.assistantKind === 'generated'
        && !generated.some(g => g.id === state.generatedId);
      commit({
        ...state, photoSrc: '', photoConsentAt: 0, generated,
        generatedId: wasActive ? '' : state.generatedId,
        ...(wasActive ? { assistantKind: 'preset' } : {}),
      });
      return { removedPhoto: hadPhoto, removedGenerated: removedGen };
    },
    resetAssistant(presetId) {
      const target = presetById(presetId) ? presetId : 'xiaotao';
      return commit({ ...state, assistantKind: 'preset', presetId: target, customSrc: '', generatedId: '' });
    },

    setUserName(name) {
      const clean = String(name || '').trim().slice(0, 24);
      return commit({ ...state, userName: clean });
    },
    setUserPreset(presetId) {
      if (!USER_AVATAR_PRESETS.some(p => p.id === presetId)) throw new Error(`没有这个预设头像：${presetId}`);
      return commit({ ...state, userKind: 'preset', userPresetId: presetId });
    },
    setUserCustom(src) {
      assertImage(src, '上传的头像');
      return commit({ ...state, userKind: 'custom', userCustomSrc: src });
    },
    setUserGenerated(src) {
      assertImage(src, '生成的头像');
      return commit({ ...state, userKind: 'generated', userGeneratedSrc: src });
    },
    resetUser() {
      return commit({
        ...state, userName: '', userKind: 'preset',
        userPresetId: USER_AVATAR_PRESETS[0].id, userCustomSrc: '', userGeneratedSrc: '',
      });
    },
  };
  return api;
}

// 全 App 单例（装配层/组件共用同一份，防多实例漂移）。
export const avatarStore = createAvatarStore();

// ---- 图片压缩：文件/dataURL -> 方裁 ≤512px JPEG dataURL ----
// 逐档降尺寸/质量直到 ≤ MAX_IMAGE_DATA_URL；仍超抛错明说。
async function loadBitmap(source) {
  if (typeof createImageBitmap === 'function' && source instanceof Blob) {
    return createImageBitmap(source);
  }
  const url = source instanceof Blob ? URL.createObjectURL(source) : source;
  try {
    const img = new Image();
    if (typeof url === 'string' && /^https?:/.test(url)) img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('图片读不出来，换一张试试'));
      img.src = url;
    });
    return img;
  } finally {
    if (source instanceof Blob) URL.revokeObjectURL(url);
  }
}

export async function imageToSquareDataUrl(source, { size = 512 } = {}) {
  if (typeof document === 'undefined') throw new Error('当前环境不支持图片裁切');
  const bmp = await loadBitmap(source);
  const w = bmp.naturalWidth || bmp.width;
  const h = bmp.naturalHeight || bmp.height;
  if (!w || !h) throw new Error('图片尺寸读不出来，换一张试试');
  const { x, y, side } = squareCropRect(w, h);
  let dim = Math.min(size, side);
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = dim; canvas.height = dim;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, x, y, side, side, 0, 0, dim, dim);
    for (const q of [0.85, 0.72, 0.58]) {
      const out = canvas.toDataURL('image/jpeg', q);
      if (out.length <= MAX_IMAGE_DATA_URL) return out;
    }
    dim = Math.round(dim * 0.75);
  }
  throw new Error('图片压缩后仍太大，换张小一点的');
}

export const fileToSquareDataUrl = (file, opts) => imageToSquareDataUrl(file, opts);
