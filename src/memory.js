// 本地记忆引擎（独立 App 内置，权威端在手机）
// 存储: localStorage 适配层（Capacitor WebView 持久化；后续可换 SQLite 插件，接口不变）
// 检索: 关键词(BM25-lite) + 向量余弦 混合。向量默认字 n-gram 哈希嵌入（零模型、离线可用），
//       ONNX 小模型（bge-small-zh int8）经 window.__saEmbed 注入后自动升级，接口不变。
import { embedLocal, embedState } from './embed.js';
const KEY = 'sa_mem_v1';
const DIM = 256;

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { items: [], tombstones: [] }; }
  catch { return { items: [], tombstones: [] }; }
}
function save(db) { localStorage.setItem(KEY, JSON.stringify(db)); }

// ---- 本地嵌入（零依赖兜底；真模型注入后替换）----
export function hashEmbed(text) {
  const v = new Float32Array(DIM);
  const s = String(text).toLowerCase().replace(/\s+/g, '');
  for (let i = 0; i < s.length; i++) {
    for (const n of [1, 2]) {
      if (i + n > s.length) continue;
      const g = s.slice(i, i + n);
      let h = 2166136261;
      for (let j = 0; j < g.length; j++) { h ^= g.charCodeAt(j); h = Math.imul(h, 16777619); }
      v[Math.abs(h) % DIM] += n === 2 ? 1.0 : 0.4;
    }
  }
  let norm = 0; for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return Array.from(v, x => +(x / norm).toFixed(4));
}
async function embed(text, isQuery = false) {
  try {
    const v = await embedLocal(text, isQuery);
    if (v) return v;
  } catch { /* 降级哈希，embedState.error 明说 */ }
  return hashEmbed(text);
}
export { embedState };
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
function keywordScore(q, text) {
  const grams = new Set();
  const s = q.replace(/\s+/g, '');
  for (let i = 0; i + 1 < s.length; i++) grams.add(s.slice(i, i + 2));
  if (!grams.size) return 0;
  let hit = 0;
  for (const g of grams) if (text.includes(g)) hit++;
  return hit / grams.size;
}

export const memory = {
  async add(text, { kind = 'fact', source = 'chat', status = 'active' } = {}) {
    text = String(text).trim();
    if (!text) return null;
    const db = load();
    const dup = db.items.find(i => i.text === text && i.status !== 'forgotten');
    if (dup) { dup.updated = Date.now(); dup.hits = (dup.hits || 0) + 1; save(db); return dup; }
    const item = {
      id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      text, kind, source, status,
      created: Date.now(), updated: Date.now(), hits: 0,
      vec: await embed(text),
    };
    db.items.push(item); save(db);
    return item;
  },
  list(status = 'active') {
    return load().items.filter(i => i.status === status)
      .sort((a, b) => b.updated - a.updated);
  },
  async recall(query, limit = 5) {
    const db = load();
    const qv = await embed(query, true);
    for (const i of db.items) {
      if (i.status === 'active' && i.vec && i.vec.length !== qv.length) i.vec = await embed(i.text);
    }
    save(db);
    return db.items.filter(i => i.status === 'active')
      .map(i => ({ ...i, score: +(0.55 * cosine(qv, i.vec) + 0.45 * keywordScore(query, i.text)).toFixed(3) }))
      .filter(i => i.score > 0.08)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  },
  forget(id) {
    const db = load();
    const it = db.items.find(i => i.id === id);
    if (!it) return false;
    db.items = db.items.filter(i => i.id !== id);
    db.tombstones.push({ id, text: it.text, at: Date.now() }); // 墓碑：同步时防复活
    save(db); return true;
  },
  async correct(id, text) {
    const db = load();
    const it = db.items.find(i => i.id === id);
    if (!it) return false;
    it.text = text.trim(); it.updated = Date.now(); it.vec = await embed(it.text);
    save(db); return true;
  },
  approve(id) {
    const db = load();
    const it = db.items.find(i => i.id === id);
    if (!it) return false;
    it.status = 'active'; it.updated = Date.now(); save(db); return true;
  },
  stats() {
    const db = load();
    return {
      active: db.items.filter(i => i.status === 'active').length,
      candidate: db.items.filter(i => i.status === 'candidate').length,
      tombstones: db.tombstones.length,
      bytes: (localStorage.getItem(KEY) || '').length,
    };
  },
};

// ---- 规则层抽取（本地跑，不依赖模型）----
const RULES = [
  /记住[：:，,]?\s*(.+)/,
  /我(?:很)?喜欢(.+)/,
  /我(?:很)?讨厌(.+)/,
  /我叫(.+)/,
  /我的(.{1,12}?)(?:是|叫)(.+)/,
  /以后(?:都)?(.+)/,
  /别忘了(.+)/,
];
export function extractByRules(text) {
  const out = [];
  for (const re of RULES) {
    const m = text.match(re);
    if (m) { out.push(text.trim()); break; }
  }
  return out;
}
