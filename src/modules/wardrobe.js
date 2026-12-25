// wardrobe — 换装系统（2026-12-25 糖糖先行，其它形象同引擎）
// 造型预设按档开放：assistant 日常款，companion 夏日/泳装/睡裙款，
// tietie 档专属款尺度走贴贴包本地约定（公开仓只放机制与非露骨
// 造型描述，实际尺度由用户生图模型决定）。换装走 identity-anchor
// 双锚 edits 锁脸、同姿势全身，部位热区不漂移。
import { composeIdentityPrompt, coolOutfitFor } from './identity-anchor.js';

export const WARDROBE_KEY = 'sa_wardrobe_v1';
export const OUTFITS = Object.freeze([
  { id: 'daily', label: '日常', tier: 0, prompt: '日常甜美穿搭，针织上衣配百褶短裙，蝴蝶结发饰' },
  { id: 'office', label: '职业装', tier: 0, prompt: '修身职业装，白衬衫配包臀裙，高跟鞋，干练又好看' },
  { id: 'dress', label: '礼服', tier: 0, prompt: '晚礼服长裙，露肩设计，优雅闪亮，参加晚宴的造型' },
  { id: 'sport', label: '运动装', tier: 0, prompt: '运动短装，短款上衣配运动短裙，元气活力' },
  { id: 'summer', label: '夏日裙', tier: 1, prompt: '夏日细肩带连衣短裙，清凉贴身，锁骨和腿都好看' },
  { id: 'swimsuit', label: '泳装', tier: 1, prompt: '分体泳装，卧室镜前自拍感，身材曲线好看' },
  { id: 'sleepwear', label: '睡裙', tier: 1, prompt: '蕾丝吊带睡裙，柔软贴身，睡前慵懒感' },
  { id: 'tietie', label: '贴贴包专属', tier: 2, prompt: '' }, // prompt 现拼 coolOutfit+专属约定
]);

export const SCENES = Object.freeze([
  { id: 'bedroom', label: '卧室', tier: 0, prompt: '她的卧室，床边梳妆台，带生活杂物' },
  { id: 'cafe', label: '咖啡馆', tier: 0, prompt: '咖啡馆靠窗座位，桌上有咖啡杯' },
  { id: 'beach', label: '海边', tier: 0, prompt: '海边沙滩，阳光海风' },
  { id: 'office', label: '办公室', tier: 0, prompt: '办公室落地窗前，城市夜景' },
  { id: 'street', label: '街头', tier: 0, prompt: '城市街头，橱窗灯光' },
  { id: 'fitting', label: '试衣间', tier: 1, prompt: '服装店试衣间镜前，挂着几件衣服' },
  { id: 'hotspring', label: '温泉', tier: 1, prompt: '温泉池边，雾气缭绕，浴巾搭在肩上' },
  { id: 'bar', label: '小酒馆', tier: 1, prompt: '小酒馆吧台，暖色灯光，手边一杯鸡尾酒' },
  { id: 'tietie-scene', label: '专属场景', tier: 2, prompt: '只属于你们两个人的私密空间，氛围按专属约定' },
]);
export const PROPS = Object.freeze([
  { id: 'none', label: '无道具', tier: 0, prompt: '' },
  { id: 'bow', label: '蝴蝶结', tier: 0, prompt: '头戴大蝴蝶结发饰' },
  { id: 'lipstick', label: '口红', tier: 0, prompt: '手里拿着一支口红，刚补完妆' },
  { id: 'necklace', label: '项链', tier: 0, prompt: '戴着精致项链' },
  { id: 'glasses', label: '眼镜', tier: 0, prompt: '戴着细框眼镜' },
  { id: 'hat', label: '帽子', tier: 0, prompt: '戴着一顶好看的帽子' },
  { id: 'bag', label: '包包', tier: 0, prompt: '拎着精致小包' },
  { id: 'flowers', label: '花束', tier: 0, prompt: '抱着一束花' },
  { id: 'wine', label: '酒杯', tier: 1, prompt: '手里端着一杯红酒' },
  { id: 'selfie', label: '自拍', tier: 1, prompt: '举着手机对镜自拍' },
  { id: 'massager', overlay: true, label: '按摩棒', tier: 1, prompt: '手边放着一支粉色按摩棒' },
  { id: 'feather', overlay: true, label: '羽毛棒', tier: 1, prompt: '手里拿着一支羽毛棒' },
  { id: 'ribbon', overlay: true, label: '丝带', tier: 1, prompt: '手腕系着一条丝带' },
  { id: 'tietie-prop', overlay: true, label: '专属道具', tier: 2, prompt: '带着你们专属约定里的小道具' },
]);
export const sceneById = (id) => SCENES.find(x => x.id === id) || SCENES[0];
export const propById = (id) => PROPS.find(x => x.id === id) || PROPS[0];
export const scenesForTier = (tier) => SCENES.map(x => ({ ...x, locked: tier < x.tier }));
export const propsForTier = (tier) => PROPS.map(x => ({ ...x, locked: tier < x.tier }));

export function outfitById(id) {
  return OUTFITS.find(o => o.id === id) || null;
}
export function outfitsForTier(tier) {
  return OUTFITS.map(o => ({ ...o, locked: tier < o.tier }));
}

/** 换装生图 prompt：身份锚 + 造型 + 同姿势全身（热区坐标不漂）。 */
export function outfitPrompt(personaId, outfitId, { hasReference = true, sceneId = 'bedroom', propId = 'none' } = {}) {
  const o = outfitById(outfitId);
  if (!o) throw new Error(`没有这个造型：${outfitId}`);
  const wear = o.id === 'tietie'
    ? `${coolOutfitFor(personaId)}，造型尺度按你们的专属约定`
    : o.prompt;
  return composeIdentityPrompt(personaId,
    `换上${wear}${propById(propId).prompt ? '，' + propById(propId).prompt : ''}，完整全身站姿正对镜头，手机直出真实照片感，真实皮肤不要过度磨皮，场景：${sceneById(sceneId).prompt}`,
    { hasReference });
}

function loadAll(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(WARDROBE_KEY) || 'null');
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* 脏数据回空 */ }
  return {};
}
/** 换装组合图本地缓存：键=形象+造型+场景+道具（+视角/表情后缀），
 *  命中零生成零扣费。体积上限：最多 24 张 / 约 4.5MB，超限 LRU 淘汰
 *  最久未用（localStorage 配额约 5MB，留余量给记忆/设置）。可查可清：
 *  wardrobeCacheStats / clearWardrobeCache，互动页换装栏有入口。 */
export const WARDROBE_CACHE_MAX_ENTRIES = 24;
export const WARDROBE_CACHE_MAX_BYTES = 4.5 * 1024 * 1024;
const META_KEY = '__cacheMeta';
function cacheEntries(all) {
  const out = [];
  for (const [pid, bag] of Object.entries(all || {})) {
    if (!bag || typeof bag !== 'object') continue;
    for (const [key, val] of Object.entries(bag)) {
      if (key.startsWith('__') || typeof val !== 'string') continue;
      out.push({ pid, key, bytes: val.length, at: all[META_KEY]?.[`${pid}|${key}`] || 0 });
    }
  }
  return out;
}
export function wardrobeCacheStats(storage) {
  const entries = cacheEntries(loadAll(storage));
  return {
    count: entries.length,
    bytes: entries.reduce((n, e) => n + e.bytes, 0),
    maxEntries: WARDROBE_CACHE_MAX_ENTRIES,
    maxBytes: WARDROBE_CACHE_MAX_BYTES,
  };
}
export function clearWardrobeCache(storage, personaId) {
  const all = loadAll(storage);
  if (personaId) {
    const cur = all[personaId]?.__current;
    all[personaId] = cur ? { __current: cur } : {};
    if (all[META_KEY]) {
      for (const k of Object.keys(all[META_KEY])) {
        if (k.startsWith(`${personaId}|`)) delete all[META_KEY][k];
      }
    }
  } else {
    for (const pid of Object.keys(all)) {
      if (pid === META_KEY) continue;
      const cur = all[pid]?.__current;
      all[pid] = cur ? { __current: cur } : {};
    }
    all[META_KEY] = {};
  }
  try { storage.setItem(WARDROBE_KEY, JSON.stringify(all)); return true; }
  catch { return false; }
}
function evictWardrobeCache(all, keepPid, keepKey) {
  let entries = cacheEntries(all).sort((a, b) => a.at - b.at);
  let bytes = entries.reduce((n, e) => n + e.bytes, 0);
  while (entries.length > WARDROBE_CACHE_MAX_ENTRIES || bytes > WARDROBE_CACHE_MAX_BYTES) {
    const victim = entries.find(e => !(e.pid === keepPid && e.key === keepKey));
    if (!victim) break;
    delete all[victim.pid][victim.key];
    if (all[META_KEY]) delete all[META_KEY][`${victim.pid}|${victim.key}`];
    bytes -= victim.bytes;
    entries = entries.filter(e => e !== victim);
  }
}
/** 已生成造型图（本机存，dataUrl）：{personaId:{comboKey:dataUrl}}，
 *  comboKey=造型|场景|道具，视角图 comboKey|view-<id>，表情 comboKey|expr-<id>。 */
export function wardrobeImage(storage, personaId, outfitId) {
  const all = loadAll(storage);
  const hit = all?.[personaId]?.[outfitId] || '';
  if (hit) { // LRU 触摸：命中刷新使用时间
    all[META_KEY] = { ...(all[META_KEY] || {}), [`${personaId}|${outfitId}`]: Date.now() };
    try { storage.setItem(WARDROBE_KEY, JSON.stringify(all)); } catch { /* 触摸失败不影响命中 */ }
  }
  return hit;
}
export function saveWardrobeImage(storage, personaId, outfitId, dataUrl) {
  if (!dataUrl?.startsWith('data:image/')) return false;
  const all = loadAll(storage);
  all[personaId] = { ...(all[personaId] || {}), [outfitId]: dataUrl };
  all[META_KEY] = { ...(all[META_KEY] || {}), [`${personaId}|${outfitId}`]: Date.now() };
  evictWardrobeCache(all, personaId, outfitId);
  try { storage.setItem(WARDROBE_KEY, JSON.stringify(all)); return true; }
  catch { return false; } // 配额爆明说失败，不假报已存
}
/** 造型八视角缓存齐套才返回 {viewId:dataUrl}，缺一张回 null 走单图。 */
export const VIEW_IDS = Object.freeze(['front', 'front-left45', 'left90', 'back-left135', 'back', 'back-right225', 'right90', 'front-right315']);
export function wardrobeViewSet(storage, personaId, comboKey) {
  const out = {};
  for (const id of VIEW_IDS) {
    const img = wardrobeImage(storage, personaId, `${comboKey}|view-${id}`);
    if (!img) return null;
    out[id] = img;
  }
  return out;
}
export function currentOutfit(storage, personaId) {
  return loadAll(storage)?.[personaId]?.__current || 'daily';
}
export function setCurrentOutfit(storage, personaId, outfitId) {
  const all = loadAll(storage);
  all[personaId] = { ...(all[personaId] || {}), __current: outfitId };
  try { storage.setItem(WARDROBE_KEY, JSON.stringify(all)); } catch { /* 同上 */ }
}
