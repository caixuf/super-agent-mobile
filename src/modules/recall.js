// M3 recall —— 混合检索排序（纯函数，零 IO，不碰存储/网络/DOM）
// 契约：docs/backend-modules-contract.md §4 M3（冻结 v2，与契约同版）
// 依赖：M8 security.isSecretLike（secret 判据单一真相源，R2 收敛；
//       本模块无错误路径需抛 SaError，脏数据一律安全跳过/降级打分，
//       绝不因单条坏 item 让整轮召回崩掉）。
//
// 门面（memory.js）组装方式：
//   const qv = await embed(query, true);            // number[] | null
//   const ranked = rankItems(db.items, query,
//     qv && { model: embedState.model, vec: qv },   // 带 model 才能判模型不匹配
//     { limit, now: Date.now() });
//   // hits/last_recalled 回写归门面（本模块不改入参，返回浅拷贝）：
//   for (const r of ranked) { const it = byId(r.id); it.hits++; it.last_recalled = now; }
//   // 懒重嵌：planLazyReembed 给出本轮候选（硬上限 20），门面逐条 embed 后写回 vec；
//   // 本轮排序不等重嵌完成——stale 条目已按 keyword 分参与排名，不丢召回。
//   for (const it of planLazyReembed(db.items, query, qvObj, { now })) { ... }
//
// queryVec 接受形态（item.vec 同理，见 resolveVec）：
//   number[]                                   旧形态，无 model 信息，只按 dim 判匹配
//   { model, vec: number[] }                   门面推荐形态
//   { model, dim, q: 'i8', d: base64 }         冻结数据模型形态（int8 量化，/127 还原）
//   null                                       embedding 不可用 → 全员 keyword-only

import { isSecretLike } from './security.js';
import { actrNorm, plasticityWeight, coactStrength } from './synapse.js';

export const SCORE_WEIGHTS = Object.freeze({ cos: 0.50, keyword: 0.30, confidence: 0.10, recency: 0.10 });
// 阈值评估（R3 收口实测，2026-12-21；36 事实/20 相关查询既有集 +
// 20 无关构造查询，真模型向量，conf=0.85/recency=1 新鲜口径）：
//   真模型 相关 target 分 min=0.373 median=0.533；无关查询最高分
//   median=0.373 max=0.545（bge 余弦各向异性，无关 cos 亦 ~0.3-0.5，
//   加 conf/recency 地板 0.185 后总分天然 >0.33）。
//   阈值 0.05→0.30：相关命中恒 20/20、无关误召回查询恒 20/20，无区分力；
//   0.37 时无关条数 720→23 但相关 min 已贴线，陈旧条目（recency 衰减
//   -0.05~-0.08）与 keyword-only 条目（cos=0，典型分 ~0.28）会被误杀；
//   hash 降级口径相关分 min=0.228 median=0.334，0.37 直接杀掉大半
//   降级召回（模型失败/飞行模式仍须能查）。
// 结论：单阈值不调（保持 0.08，只防陈旧低置信尾巴）；无关注入治理
// 须按 backend 分档 cos 闸另案设计，不在本波凭感觉抬阈值。
export const RECALL_THRESHOLD = 0.08;
export const CLUSTER_CAP = 2;               // 同 cluster 进 top-k 上限（audit 同簇占满教训）
export const LAZY_REEMBED_LIMIT = 20;       // 每轮懒重嵌硬上限，调用方传再大也被钳到 20
export const RECENCY_HALF_LIFE_MS = 180 * 24 * 3600 * 1000; // 个人事实长寿，半衰期取 180d：
                                            // 1 年前的事实 recency≈0.24，不被新鲜琐事碾压；
                                            // 时效性强的 state 靠 valid_until 过期，不靠 recency 杀。
const MAX_LIMIT = 100;
const DEFAULT_CONFIDENCE = 0.5;             // confidence 缺失/非法 → 中性先验，不奖不罚

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const isFiniteNum = (x) => typeof x === 'number' && Number.isFinite(x);

// ---------------------------------------------------------------- cosine
/** 真余弦（不假设已归一化）。维度不一致/零向量/含 NaN·Infinity/空 → 0。结果钳 [-1,1]。 */
export function cosine(a, b) {
  if (!a || !b || typeof a.length !== 'number' || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y; na += x * x; nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  const c = dot / Math.sqrt(na * nb);
  return c < -1 ? -1 : c > 1 ? 1 : c;
}

// ---------------------------------------------------------------- keyword
// 规范化：NFKC + 小写，去空白与标点符号（保留字母/数字/CJK 等文字字符）。
// 旧口径只去空白，标点参与 bigram 会稀释命中率（「冰美式，不加糖」类）；
// 规范化后 bigram 覆盖率口径不变，金标准回归见 tests/recall.test.mjs。
function normalizeText(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}
function queryGrams(normalizedQuery) {
  const grams = new Set();
  if (normalizedQuery.length === 1) grams.add(normalizedQuery); // 单字查询旧口径恒 0，修掉
  for (let i = 0; i + 1 < normalizedQuery.length; i++) grams.add(normalizedQuery.slice(i, i + 2));
  return grams;
}
function keywordWithGrams(grams, text) {
  if (grams.size === 0) return 0;
  const t = normalizeText(text);
  if (!t) return 0;
  let hit = 0;
  for (const g of grams) if (t.includes(g)) hit++;
  return hit / grams.size;
}
/** 查询 bigram 被文本覆盖的比例，[0,1]。空查询/空文本 → 0。 */
export function keywordScore(q, text) {
  return keywordWithGrams(queryGrams(normalizeText(q)), text);
}

// ---------------------------------------------------------------- secret 二道防线
// 主防线是 M4 治理打 'secret-like' flag；二道防线直接引用 M8
// security.isSecretLike 同一形态表（AIza/glpat/hf_/npm_/stripe/JWT/
// 私钥头等全覆盖，R2 对齐），flag 漏打（迁移/存量）时 secret 仍零召回。
// 本模块不再持形态表副本。
function isSecretLikeItem(item) {
  if (Array.isArray(item.flags) && item.flags.includes('secret-like')) return true;
  return isSecretLike(item.text);
}

// ---------------------------------------------------------------- vec 解析
// 返回 { vec:number[]|null, model:string|null, dim:number, valid:boolean }
// valid=false 表示 vec 存在但损坏（坏 base64/dim 对不上/q 未知/含非有限数），
// 与 vec 缺失同等对待：keyword-only + stale + 进懒重嵌候选（重嵌即修复）。
// 解码缓存：2000 条满库每轮全量 atob+还原约占排序耗时七成，
// 按 d 内容键缓存（门面每轮重读存储生成新对象也命中），上限 1024 条 FIFO 淘汰，
// 512 维时内存上限约 4MB。纯 memoization，不改变任何输出。
const DECODE_CACHE_MAX = 1024;
const decodeCache = new Map();
function decodeI8(d, dim) {
  if (typeof d !== 'string' || d.length === 0) return null;
  const cached = decodeCache.get(d);
  if (cached) {
    if (isFiniteNum(dim) && dim > 0 && cached.length !== dim) return null; // dim 谎报仍拦截
    return cached;
  }
  let bin;
  try { bin = atob(d); } catch { return null; }
  if (isFiniteNum(dim) && dim > 0 && bin.length !== dim) return null;
  if (bin.length === 0) return null;
  const out = new Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    const byte = bin.charCodeAt(i);
    out[i] = (byte > 127 ? byte - 256 : byte) / 127;   // int8 量化约定：round(clamp(v)*127)，M2 同口径
  }
  if (decodeCache.size >= DECODE_CACHE_MAX) decodeCache.delete(decodeCache.keys().next().value);
  decodeCache.set(d, out);
  return out;
}
function asNumberArray(v) {
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    if (v.length === 0) return null;
    const out = Array.from(v);
    return out.every(Number.isFinite) ? out : null;
  }
  return null;
}
function resolveVec(raw) {
  if (raw == null) return { vec: null, model: null, dim: 0, present: false };
  const plain = asNumberArray(raw);
  if (plain) return { vec: plain, model: null, dim: plain.length, present: true };
  if (typeof raw === 'object') {
    const model = typeof raw.model === 'string' && raw.model ? raw.model : null;
    const inner = asNumberArray(raw.vec);
    if (inner) return { vec: inner, model, dim: inner.length, present: true };
    if (raw.q === 'i8' || typeof raw.d === 'string') {
      const decoded = raw.q === 'i8' ? decodeI8(raw.d, raw.dim) : null;
      if (decoded) return { vec: decoded, model, dim: decoded.length, present: true };
      return { vec: null, model, dim: isFiniteNum(raw.dim) ? raw.dim : 0, present: true }; // 损坏
    }
  }
  return { vec: null, model: null, dim: 0, present: true }; // 形态不认识 → 按损坏处理
}

// item vec 与 query vec 的匹配判定：
//   'ok'      可算 cos
//   'stale'   模型/维度不匹配、缺失或损坏 → cos=0、stale_vec:true、懒重嵌候选
//   'noquery' queryVec 不可用 → cos=0 但不算 item 的 stale（不能因查询侧故障触发重嵌风暴）
function vecMatch(itemVec, queryVec) {
  if (!queryVec.vec) return 'noquery';
  if (!itemVec.vec) return 'stale';
  if (itemVec.dim !== queryVec.dim) return 'stale';
  // 同维不同模型无法靠 dim 区分（审计病灶）：双方 model 都已知且不同 → stale。
  // item 为旧形态数组（model 未知）而 query model 已知 → 同样 stale，
  // 宁可 keyword-only + 懒重嵌打标，不拿来历不明的向量算 cos 冒充语义分。
  if (queryVec.model && itemVec.model !== queryVec.model) return 'stale';
  return 'ok';
}

// ---------------------------------------------------------------- 资格闸门
function isEligible(item, now) {
  if (!item || typeof item !== 'object') return false;
  if (typeof item.id !== 'string' || !item.id) return false;
  if (typeof item.text !== 'string' || !item.text.trim()) return false;
  if (item.status !== 'active') return false;              // candidate/superseded/expired/未知态全挡
  if (isFiniteNum(item.valid_until) && item.valid_until <= now) return false;  // 已过期
  if (isFiniteNum(item.valid_from) && item.valid_from > now) return false;     // 尚未生效
  if (isSecretLikeItem(item)) return false;                // secret 永不进召回注入
  // harmful-suspect 永不进召回（评审 E9）：召回文本会被拼进 system 角色，
  // 注入式指令条目即提示注入通道；面板仍可见可删，只挡召回注入面。
  if (Array.isArray(item.flags) && item.flags.includes('harmful-suspect')) return false;
  return true;
}
function confidenceOf(item) {
  return isFiniteNum(item.confidence) ? clamp01(item.confidence) : DEFAULT_CONFIDENCE;
}
function recencyOf(item, now) {
  const ts = isFiniteNum(item.updated) ? item.updated
    : isFiniteNum(item.created) ? item.created : null;
  if (ts === null) return 0;                               // 无时间证据 → 不给新鲜度加成
  const age = Math.max(0, now - ts);                       // 未来时间戳（时钟漂移）钳到 0
  return Math.pow(0.5, age / RECENCY_HALF_LIFE_MS);
}
function updatedOf(item) {
  return isFiniteNum(item.updated) ? item.updated
    : isFiniteNum(item.created) ? item.created : 0;
}
function sanitizeLimit(limit, fallback) {
  if (!isFiniteNum(limit)) return fallback;
  return Math.min(MAX_LIMIT, Math.max(0, Math.floor(limit)));
}
function sanitizeNow(now) {
  return isFiniteNum(now) ? now : Date.now();
}

// 双时态：valid 窗口内按距过期远近降权（临过期 state 弱于长效事实），
// 无 valid_until 长效=1；valid_from 未来已由资格闸挡。event_time（发生时）
// 与 recorded（created）分离：有 event_time 按事件新近度微调。
export function temporalScore(item, now) {
  let t = 1;
  if (isFiniteNum(item.valid_until)) {
    const remainDays = (item.valid_until - now) / 86400e3;
    t = remainDays <= 0 ? 0 : Math.min(1, 0.35 + 0.65 * Math.min(1, remainDays / 30));
  }
  if (isFiniteNum(item.event_time)) {
    const ageDays = Math.max(0, (now - item.event_time) / 86400e3);
    t *= 0.7 + 0.3 * Math.pow(0.5, ageDays / 90);
  }
  return clamp01(t);
}
export const RRF_K = 60;
export const HEBBIAN_WEIGHT = 0.18;

// ---------------------------------------------------------------- rankItems
/**
 * 混合检索排序。纯函数：不改 items、不改 item，返回浅拷贝数组。
 * 打分（契约冻结）：0.50·cos + 0.30·keyword + 0.10·confidence + 0.10·recency_decay，
 * 阈值 0.08，且至少一个相关性通道为正（cos>0 或 keyword>0）——
 * confidence/recency 只是加成，永不单独把无关记忆顶进召回（否则新鲜高 conf
 * 记忆 score 恒 ≥0.17，每轮查询都被注入，与查询无关）。
 * 同 cluster 上限 2 条进 top-k（cluster 为 null/空 = 各自独立，不互占名额）；
 * 规范化文本全等的重复条目只留最高分一条（治理漏网时的刷屏二道防线）。
 * 排序确定性：score 降序 → updated 降序 → id 字典序，跨设备同输入同输出。
 * @returns {Array<object>} item 浅拷贝 + { score, parts:{cos,keyword,confidence,recency}, stale_vec }
 */
export function rankItems(items, query, queryVec, { limit = 5, now = Date.now() } = {}) {
  const cap = sanitizeLimit(limit, 5);
  if (cap === 0 || !Array.isArray(items)) return [];
  const qNorm = normalizeText(query);
  if (!qNorm) return [];                                   // 空查询无意图，不注入任何记忆
  const ts = sanitizeNow(now);
  const grams = queryGrams(qNorm);
  const qv = resolveVec(queryVec);

  const scored = [];
  for (const item of items) {
    if (!isEligible(item, ts)) continue;
    const iv = resolveVec(item.vec);
    const match = vecMatch(iv, qv);
    const cos = match === 'ok' ? cosine(qv.vec, iv.vec) : 0;
    const keyword = keywordWithGrams(grams, item.text);
    if (cos <= 0 && keyword <= 0) continue;                // 相关性闸门，见上
    const confidence = confidenceOf(item);
    const recency = recencyOf(item, ts);
    const synapse = clamp01(0.75 * actrNorm(item, ts) + 0.25 * Math.max(0, plasticityWeight(item)));
    const temporal = temporalScore(item, ts);
    scored.push({
      item, stale: match === 'stale', cos, keyword, confidence, recency, synapse, temporal,
    });
  }
  // RRF 倒数秩融合：cos/keyword/synapse 三通道各自排名，1/(K+rank) 融合，
  // 通道量纲无关（bge 各向异性下比加权和稳）；confidence/recency/temporal 作乘性先验。
  const channels = [['cos', 1.0], ['keyword', 0.9], ['synapse', 0.45]];
  for (const [key, w] of channels) {
    const rankedCh = scored.filter((x) => x[key] > 0)
      .sort((a, b) => b[key] - a[key] || updatedOf(b.item) - updatedOf(a.item) || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
    rankedCh.forEach((x, i) => { x.rrf = (x.rrf || 0) + w / (RRF_K + i + 1); });
  }
  const rrfMax = scored.reduce((m, x) => Math.max(m, x.rrf || 0), 1e-9);
  for (const x of scored) {
    const base = (x.rrf || 0) / rrfMax; // [0,1]
    // 绝对相关性锚：旧加权分保阈值语义（弱相关不因 RRF 归一被顶入），
    // RRF 只做排序质变乘子，temporal/synapse 微调。
    const anchor = SCORE_WEIGHTS.cos * x.cos + SCORE_WEIGHTS.keyword * x.keyword
      + SCORE_WEIGHTS.confidence * x.confidence + SCORE_WEIGHTS.recency * x.recency;
    x.score = round6(anchor * (0.55 + 0.45 * base) * (0.8 + 0.2 * x.temporal) * (1 + 0.12 * x.synapse));
    x.parts = {
      cos: round6(x.cos), keyword: round6(x.keyword),
      confidence: round6(x.confidence), recency: round6(x.recency),
      synapse: round6(x.synapse), temporal: round6(x.temporal), rrf: round6(base),
    };
  }
  // 赫布 1-hop 扩散：top 种子沿共激活边给邻居加成（邻居须已过资格闸+
  // 相关性闸，candidate/墓碑永不借扩散复活）；同 cluster 弱边 0.3。
  const seeds = [...scored].sort((a, b) => b.score - a.score || updatedOf(b.item) - updatedOf(a.item) || (a.item.id < b.item.id ? -1 : 1)).slice(0, 5);
  for (const x of scored) {
    let spread = 0;
    for (const seed of seeds) {
      if (seed === x) continue;
      const edge = Math.max(coactStrength(seed.item, x.item.id), coactStrength(x.item, seed.item.id),
        seed.item.cluster && seed.item.cluster === x.item.cluster ? 0.3 : 0);
      spread = Math.max(spread, edge * seed.score);
    }
    x.parts.hebbian = round6(spread);
    x.score = round6(x.score + HEBBIAN_WEIGHT * spread);
  }
  // 赫布候选通道：与种子强共激活（边≥0.5）但本身零相关性的 eligible 条目
  // 以扩散分入选（跨事实联想召回）；candidate/superseded/墓碑/secret 仍被
  // isEligible 挡死，扩散不复活。分数封顶种子分一半，不喧宾夺主。
  const inScored = new Set(scored.map((x) => x.item.id));
  for (const item of items) {
    if (!item || inScored.has(item.id) || !isEligible(item, ts)) continue;
    let spread = 0;
    for (const seed of seeds) {
      const edge = Math.max(coactStrength(seed.item, item.id), coactStrength(item, seed.item.id));
      if (edge >= 0.5) spread = Math.max(spread, edge * seed.score);
    }
    if (spread <= 0) continue;
    const score = round6(Math.min(spread * 0.5, (seeds[0]?.score || 0) * 0.5));
    if (score <= RECALL_THRESHOLD) continue;
    scored.push({ item, stale: false, score, parts: {
      cos: 0, keyword: 0, confidence: round6(confidenceOf(item)),
      recency: round6(recencyOf(item, ts)), synapse: round6(actrNorm(item, ts)),
      temporal: round6(temporalScore(item, ts)), rrf: 0, hebbian: round6(spread) } });
  }
  let kept = scored.filter((x) => x.score > RECALL_THRESHOLD);
  // 相对闸：低于 top 分 35% 的直接项不注入（误召回治理）；赫布联想预算 ≤2
  const topScore = kept.reduce((m, x) => Math.max(m, x.score), 0);
  kept = kept.filter((x) => x.parts.rrf === 0 || x.score >= topScore * 0.35);
  const hebbianOnly = kept.filter((x) => x.parts.rrf === 0).sort((a, b) => b.score - a.score);
  if (hebbianOnly.length > 2) { const drop = new Set(hebbianOnly.slice(2)); kept = kept.filter((x) => !drop.has(x)); }
  for (const x of kept) x.parts.via = x.parts.rrf === 0 ? 'hebbian' : 'direct';
  scored.length = 0; scored.push(...kept);
  scored.sort((a, b) =>
    b.score - a.score
    || updatedOf(b.item) - updatedOf(a.item)
    || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));

  const out = [];
  const clusterCount = new Map();
  const seenText = new Set();
  for (const s of scored) {
    if (out.length >= cap) break;
    const textKey = normalizeText(s.item.text);
    if (seenText.has(textKey)) continue;
    const cluster = typeof s.item.cluster === 'string' && s.item.cluster.trim()
      ? s.item.cluster : null;
    if (cluster !== null && (clusterCount.get(cluster) || 0) >= CLUSTER_CAP) continue;
    seenText.add(textKey);
    if (cluster !== null) clusterCount.set(cluster, (clusterCount.get(cluster) || 0) + 1);
    // 拷贝隔离：数组字段复制，调用方改返回对象不回污染 db 条目（浅拷贝残差）
    out.push({
      ...s.item,
      flags: Array.isArray(s.item.flags) ? [...s.item.flags] : s.item.flags,
      conflict_with: Array.isArray(s.item.conflict_with) ? [...s.item.conflict_with] : s.item.conflict_with,
      evidence_sources: Array.isArray(s.item.evidence_sources) ? [...s.item.evidence_sources] : s.item.evidence_sources,
      evidence_days: Array.isArray(s.item.evidence_days) ? [...s.item.evidence_days] : s.item.evidence_days,
      evidence_ledger: Array.isArray(s.item.evidence_ledger)
        ? s.item.evidence_ledger.map((e) => ({ ...e })) : s.item.evidence_ledger,
      coact: s.item.coact && typeof s.item.coact === 'object' ? { ...s.item.coact } : s.item.coact,
      score: s.score, parts: s.parts, stale_vec: s.stale,
    });
  }
  return out;
}

// ---------------------------------------------------------------- 懒重嵌计划
// 模型质量序（防降级覆盖）：hash 兜底 vec 绝不覆盖真模型 vec。
// 模型真故障时 query 侧降级 hash，若把库里 bge vec 批量重嵌成 hash，
// 模型恢复后语义质量永久受损——stale 标记照打（keyword-only 参与本轮），
// 但不进重嵌计划。未知模型按真模型档（1）对待。
function modelQuality(model) {
  if (!model) return null;
  return model.startsWith('hash') ? 0 : 1;
}
/**
 * 本轮懒重嵌候选（返回 item 原引用，门面 embed(item.text) 后写回 item.vec）。
 * 硬上限 LAZY_REEMBED_LIMIT=20，limit 传再大也钳 20（防全量重嵌卡顿，审计病灶）。
 * 只规划有资格进召回的条目（active/未过期/非 secret）；
 * queryVec 无 model 信息时只规划 vec 缺失/损坏者（目标模型不明，不动已有 vec）；
 * hash 查询不规划覆盖真模型 vec（防降级，见上）。
 * 优先级：与当前查询 keyword 相关性高者先（先修最可能被召回的），
 * 其次 updated 新者，id 字典序定序。
 */
export function planLazyReembed(items, query, queryVec, { limit = LAZY_REEMBED_LIMIT, now = Date.now() } = {}) {
  const cap = Math.min(LAZY_REEMBED_LIMIT, sanitizeLimit(limit, LAZY_REEMBED_LIMIT));
  if (cap === 0 || !Array.isArray(items)) return [];
  const qv = resolveVec(queryVec);
  if (!qv.vec) return [];                                  // 查询侧都嵌不出来，无目标可重嵌
  const ts = sanitizeNow(now);
  const grams = queryGrams(normalizeText(query));
  const qQuality = modelQuality(qv.model);

  const candidates = [];
  for (const item of items) {
    if (!isEligible(item, ts)) continue;
    const iv = resolveVec(item.vec);
    if (vecMatch(iv, qv) !== 'stale') continue;
    if (iv.vec) {                                          // 已有可用 vec，只是模型/维度不匹配
      if (qQuality === null) continue;                     // 目标模型不明 → 不动
      const iQuality = modelQuality(iv.model);
      if (iQuality !== null && qQuality < iQuality) continue;      // 防 hash 覆盖真模型
      if (iQuality === null && qQuality === 0 && iv.dim > 256) continue; // 旧形态 512 维疑似真模型 vec
    }
    candidates.push({ item, keyword: keywordWithGrams(grams, item.text) });
  }
  candidates.sort((a, b) =>
    b.keyword - a.keyword
    || updatedOf(b.item) - updatedOf(a.item)
    || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  return candidates.slice(0, cap).map((c) => c.item);
}

// ---------------------------------------------------------------- 写放大治理（门面接线件）
// 评审 P1-7：recall 每轮整信封 saveDb + 串行重嵌阻塞返回。门面改法：
//   const writeback = createRecallWriteback(); // 门面单例
//   const { needsPersist } = writeback.record(store.items, ranked, now);
//   if (needsPersist) saveDb(store);
//   void runLazyReembedBackground(stale, embedQuantized, {
//     onDone: () => saveDb(store),
//     onError: (id, err) => { /* 明说记账，不静默 */ },
//   });
//   return ranked; // 不等重嵌、不等 hits 落盘
// hits 内存计数永不丢，落盘节流合并；进程被杀最多丢一个节流窗的 hits
// 计数（非记忆本体，明说取舍）。

/** hits/last_recalled 回写节流器：内存即时计数，needsPersist 按间隔合并。 */
export function createRecallWriteback({ persistIntervalMs = 30_000 } = {}) {
  let lastPersistAt = null;
  let pendingHits = 0;
  return {
    record(items, ranked, now = Date.now()) {
      const byId = new Map((Array.isArray(items) ? items : []).map((i) => [i?.id, i]));
      let updated = 0;
      for (const r of Array.isArray(ranked) ? ranked : []) {
        const it = byId.get(r?.id);
        if (!it) continue;
        it.hits = (Number.isFinite(it.hits) ? it.hits : 0) + 1;
        it.last_recalled = now;
        updated++;
      }
      pendingHits += updated;
      const needsPersist = pendingHits > 0
        && (lastPersistAt === null || now - lastPersistAt >= persistIntervalMs);
      if (needsPersist) { lastPersistAt = now; pendingHits = 0; }
      return { updated, needsPersist, pendingHits };
    },
    /** 切后台/关机前强制落盘判定：有未落盘 hits 即 needsPersist。 */
    flush(now = Date.now()) {
      const needsPersist = pendingHits > 0;
      if (needsPersist) { lastPersistAt = now; pendingHits = 0; }
      return { needsPersist };
    },
    get pendingHits() { return pendingHits; },
  };
}

/**
 * 懒重嵌后台执行：逐条 embed 写回 item.vec，不阻塞召回返回。
 * 失败逐条收集并经 onError 明说（绝不静默吞），Promise resolve 报告
 * {done, failed:[{id,error}]}；全部完成调 onDone（门面落盘）。
 * embedFn(text) 应返回量化 vec 或 null（null 计 failed 明说）。
 */
export function runLazyReembedBackground(plan, embedFn, { onDone, onError } = {}) {
  const items = Array.isArray(plan) ? plan : [];
  return (async () => {
    let done = 0;
    const failed = [];
    for (const item of items) {
      try {
        const vec = await embedFn(item.text);
        if (!vec) throw new Error('embed 返回空 vec');
        item.vec = vec;
        done++;
      } catch (e) {
        failed.push({ id: item?.id ?? null, error: e?.message || String(e) });
        try { onError?.(item?.id ?? null, e); } catch { /* 回调异常不掩盖报告 */ }
      }
    }
    const report = { done, failed };
    try { onDone?.(report); } catch (e) {
      report.onDoneError = e?.message || String(e); // 落盘失败明说进报告
    }
    return report;
  })();
}
