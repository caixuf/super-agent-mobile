// custom-persona — 聊天内生成新形象：草稿管线 + 自定义形象注册表
// 设计稿 report/xiaoxiaofei-persona-20261224/design.html 落地。
// 口径：模型/聊天指令只能提案生成草稿；入库只能由预览卡按钮
// 发放一次性令牌（绑定 draft_id+内容哈希），无令牌不入库。
// 新形象独立实体：独立聊天线（chat-threads 按 id 分线）、亲密度
// 从 0、普通助理档、主题皮肤不绑（只带推荐皮肤）。
export const CUSTOM_PERSONAS_KEY = 'sa_custom_personas_v1';
export const VOICE_STYLES = Object.freeze(['sweet', 'gentle', 'mature', 'cool', 'soft']);
// voice_style → 现有音色目录的预设 id（云端/Kokoro 共用映射）
export const VOICE_STYLE_PRESET = Object.freeze({
  sweet: 'tangtang', gentle: 'nuanjie', mature: 'lanjie', cool: 'shuangxu', soft: 'tu-er',
});
const MAX_IMAGE = 1_200_000;
const HARDLINE = /未成年|萝莉|幼女|儿童|小学生|初中生|依赖我|离不开我|只能爱我|自杀|自残/u;

function memStorage() {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
function defaultStorage() {
  try { if (typeof localStorage !== 'undefined') return localStorage; } catch { /* 降级内存 */ }
  return memStorage();
}
let seq = 0;
const uid = (p) => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const isCustomPersonaId = (id) => typeof id === 'string' && /^custom_[a-z0-9]+$/i.test(id);

export function hashDraft(d) {
  const s = JSON.stringify([d.name, d.concept, d.appearance, d.personality, d.image?.length || 0, d.image?.slice(-64) || '']);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function cleanField(v, max) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (s.length > max || /[\u0000-\u001f\u007f]/u.test(s)) return null;
  return s;
}

/** 校验提案参数（未知字段由调用方拾取后传入，这里逐项验）。 */
export function validateProposal(args = {}) {
  const concept = cleanField(args.concept, 200);
  if (!concept) return { ok: false, error: '构思没说清，告诉我她大概是什么样的人？' };
  const name = cleanField(args.name_hint || args.name || '', 12);
  const appearance = cleanField(args.appearance || concept, 200);
  const personality = cleanField(args.personality || '', 200);
  const relationship = cleanField(args.relationship || '', 60);
  if (name === null || appearance === null || personality === null || relationship === null) {
    return { ok: false, error: '构思里有太长或不合规的内容，没敢生成，缩短一点再说？' };
  }
  const voiceStyle = VOICE_STYLES.includes(args.voice_style) ? args.voice_style : 'sweet';
  const all = `${concept} ${name} ${appearance} ${personality}`;
  if (HARDLINE.test(all)) return { ok: false, error: '这个构思我不能生成：只生成成年虚构角色，也不写情感操纵话术。换个成年形象说法？' };
  return { ok: true, value: { concept, name: name || '新朋友', appearance, personality, relationship, voiceStyle } };
}

/** 人设包文本（入库即 system prompt 人设段；确定性骨架+构思填充）。 */
export function buildPersonaText(p) {
  const rel = p.relationship ? `你和他的关系定位：${p.relationship}。` : '';
  const pers = p.personality ? `性格：${p.personality}。` : '';
  const gender = /男生|男性|帅哥|男友|男朋友|男主|少年郎|公子/u
    .test(`${p.concept} ${p.appearance}`) ? '成年男性' : '成年女性女生';
  return `你是用户的个人助理${p.name}（${gender}虚构角色，AI 生成形象）。形象构思：${p.concept}。${pers}${rel}`
    + '说话像真人：短句、自然、有反应，先接话再办事；结论先行，不油腻、不说教、不格式化长墙。'
    + '他谈正事时专业可靠，办完留一句有温度的尾巴；他调戏逗你就机灵接住，不装傻、不转移话题。'
    + '只发你说的话：不写括号或星号里的动作、表情、心理旁白。';
}
export function greetingForCustom(p, hour = new Date().getHours()) {
  const when = hour < 6 ? '这么晚啦' : hour < 12 ? '早呀' : hour < 18 ? '下午啦' : '晚上好';
  return `${when}，我是${p.name}，刚来到你身边。今天想让我陪你做什么？`;
}

// soul-backup 入境/收集共用同一清洗判法（导出别名，不复制一份）
export function sanitizeCustomPersona(p) { return sanitizePersona(p); }
function sanitizePersona(p) {
  if (!p || !isCustomPersonaId(p.id)) return null;
  const v = validateProposal({ concept: p.concept, name: p.name, appearance: p.appearance, personality: p.personality, relationship: p.relationship, voice_style: p.voiceStyle });
  if (!v.ok) return null;
  if (typeof p.image !== 'string' || !p.image.startsWith('data:image/') || p.image.length > MAX_IMAGE) return null;
  return { id: p.id, ...v.value, image: p.image, personaText: String(p.personaText || buildPersonaText(v.value)).slice(0, 2000),
    source: p.source === 'photo' ? 'photo' : 'chat', recommendedTheme: p.recommendedTheme === 'nova' ? 'nova' : 'xiaotao',
    aiGenerated: true, createdAt: Number(p.createdAt) || 0 };
}
// 本机存量抢救：形象行只要 id 还在就不许整个人消失（图超限/字段
// 过长/图不是 data URL 时旧清洗整行丢弃 -> 好友表孤儿、点开报
// 形象数据不在了，2026-12-31 真机 custom 好友）。字段截断、坏图
// 留空走首字头像；硬线内容仍拒绝。入境清洗 sanitizeCustomPersona
// 保持严格口径不变，这里只救本机已有数据。
function salvagePersona(p) {
  if (!p || !isCustomPersonaId(p.id)) return null;
  const cut = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
  const value = {
    name: cut(p.name, 12) || '新朋友',
    concept: cut(p.concept, 200),
    appearance: cut(p.appearance, 200),
    personality: cut(p.personality, 200),
    relationship: cut(p.relationship, 60),
    voiceStyle: VOICE_STYLES.includes(p.voiceStyle) ? p.voiceStyle : 'sweet',
  };
  if (!value.concept) value.concept = value.name;
  if (!value.appearance) value.appearance = value.concept;
  if (HARDLINE.test(`${value.concept} ${value.name} ${value.appearance} ${value.personality}`)) return null;
  const image = typeof p.image === 'string'
    && ((p.image.startsWith('data:image/') && p.image.length <= MAX_IMAGE)
      || (/^https:\/\//.test(p.image) && p.image.length <= 2000))
    ? p.image : '';
  return { id: p.id, ...value, image,
    personaText: String(p.personaText || buildPersonaText(value)).slice(0, 2000),
    source: p.source === 'photo' ? 'photo' : 'chat',
    recommendedTheme: p.recommendedTheme === 'nova' ? 'nova' : 'xiaotao',
    aiGenerated: true, createdAt: Number(p.createdAt) || 0 };
}
function sanitizeDraft(d) {
  if (!d || typeof d.id !== 'string') return null;
  const v = validateProposal({ concept: d.concept, name: d.name, appearance: d.appearance, personality: d.personality, relationship: d.relationship, voice_style: d.voiceStyle });
  if (!v.ok) return null;
  const status = ['proposed', 'generating', 'preview_ready', 'failed'].includes(d.status) ? d.status : 'proposed';
  return { id: d.id, ...v.value, status: status === 'generating' ? 'failed' : status,
    failReason: status === 'generating' ? '生成时 App 被关掉了，状态未明，可能已扣费；没自动重试，你决定要不要重画。' : String(d.failReason || ''),
    image: typeof d.image === 'string' && d.image.startsWith('data:image/') && d.image.length <= MAX_IMAGE ? d.image : '',
    costCny: Number(d.costCny) || 0, createdAt: Number(d.createdAt) || 0, creatorId: String(d.creatorId || '') };
}

export function createCustomPersonaStore({ storage, now = () => Date.now() } = {}) {
  const store = storage || defaultStorage();
  function load() {
    try {
      const raw = JSON.parse(store.getItem(CUSTOM_PERSONAS_KEY) || 'null');
      return {
        personas: (Array.isArray(raw?.personas) ? raw.personas : [])
          .map((p) => sanitizePersona(p) || salvagePersona(p)).filter(Boolean),
        drafts: (Array.isArray(raw?.drafts) ? raw.drafts : []).map(sanitizeDraft).filter(Boolean),
      };
    } catch { return { personas: [], drafts: [] }; }
  }
  function save(state) {
    try { store.setItem(CUSTOM_PERSONAS_KEY, JSON.stringify(state)); }
    catch { throw new Error('本地存储空间不够，新形象没存上；删几个旧形象或旧生成图再试'); }
  }
  return {
    list: () => load().personas,
    get: (id) => load().personas.find(p => p.id === id) || null,
    drafts: () => load().drafts,
    getDraft: (id) => load().drafts.find(d => d.id === id) || null,
    createDraft(proposal, { creatorId = '' } = {}) {
      const v = validateProposal(proposal);
      if (!v.ok) throw new Error(v.error);
      const state = load();
      // 幂等：同构思未入库草稿复用，不双花
      const dup = state.drafts.find(d => d.status === 'preview_ready'
        && d.concept === v.value.concept && d.name === v.value.name);
      if (dup) return dup;
      const draft = { id: uid('draft'), ...v.value, status: 'proposed', image: '', costCny: 0, failReason: '', createdAt: now(), creatorId };
      state.drafts = [...state.drafts.filter(d => d.status === 'preview_ready'), draft].slice(-4);
      save(state);
      return draft;
    },
    updateDraft(id, patch) {
      const state = load();
      const d = state.drafts.find(x => x.id === id);
      if (!d) throw new Error('这份草稿不在了');
      Object.assign(d, patch);
      save(state);
      return d;
    },
    discardDraft(id) {
      const state = load();
      state.drafts = state.drafts.filter(d => d.id !== id);
      save(state);
    },
    // 入库令牌：只能由预览卡按钮调用发放（UI 层），绑定草稿哈希
    issueCommitToken(id) {
      const d = this.getDraft(id);
      if (!d || d.status !== 'preview_ready' || !d.image) return null;
      return `${id}.${hashDraft(d)}`;
    },
    commitDraft(id, token) {
      const state = load();
      const d = state.drafts.find(x => x.id === id);
      if (!d) throw new Error('草稿不在了，没入库');
      if (d.status !== 'preview_ready' || !d.image) throw new Error('预览还没生成好，不能入库');
      if (token !== `${id}.${hashDraft(d)}`) throw new Error('入库令牌对不上，没入库（模型口头说入库不算）');
      const persona = sanitizePersona({ ...d, id: uid('custom'), personaText: buildPersonaText(d), createdAt: now() });
      if (!persona) throw new Error('人设包校验没过，没入库');
      state.personas = [...state.personas, persona];
      state.drafts = state.drafts.filter(x => x.id !== id);
      save(state); // 全成或全不成：一次写盘
      return persona;
    },
    remove(id) {
      const state = load();
      const before = state.personas.length;
      state.personas = state.personas.filter(p => p.id !== id);
      save(state);
      return before !== state.personas.length;
    },
  };
}
export const customPersonaStore = createCustomPersonaStore();
