// synapse —— ACT-R 激活 + plasticity（吸收 super-agent synapse/plasticity 纯逻辑移植）
// 纯函数零 IO。治理硬线：本模块只算权重，资格闸在 recall.isEligible
// （candidate/superseded/墓碑/secret 永不进召回，权重再高也挡）。
const DAY = 86400e3;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

/** ACT-R base-level activation 近似：B = ln(Σ t_j^-d)，d=0.5。
 *  无逐次时间账本，用 hits + last_recalled + created 近似均匀分布访问。 */
const actrCache = new Map();
export function actrActivation(item, now = Date.now()) {
  const ck = `${item?.id}|${item?.hits}|${item?.last_recalled}|${Math.floor(now / DAY)}`;
  if (actrCache.has(ck)) return actrCache.get(ck);
  const v = actrRaw(item, now);
  if (actrCache.size >= 4096) actrCache.clear();
  actrCache.set(ck, v); return v;
}
function actrRaw(item, now) {
  const hits = fin(item?.hits) ? Math.max(0, item.hits) : 0;
  if (hits === 0) return 0;
  const last = fin(item.last_recalled) ? item.last_recalled : now;
  const first = fin(item.created) ? item.created : last;
  const spanDays = Math.max(1, (last - first) / DAY);
  let sum = 0;
  const n = Math.min(hits, 50);
  for (let j = 0; j < n; j++) {
    const ageDays = Math.max(0.01, ((now - last) / DAY) + (spanDays * j) / Math.max(1, hits));
    sum += Math.pow(ageDays, -0.5);
  }
  return Math.log(sum + 1e-9);
}
/** 归一 [0,1]：B≈2.5 饱和（约近30天高频召回）。 */
export const actrNorm = (item, now) => clamp(actrActivation(item, now) / 2.5, 0, 1);

/** plasticity 权重账本：item.synapse_w ∈ [-1,1]，成功强化/失败抑制，单次步长封顶防刷。 */
export function plasticityWeight(item) {
  return fin(item?.synapse_w) ? clamp(item.synapse_w, -1, 1) : 0;
}
export const PLASTICITY_STEP = 0.08;
export const COACT_CAP = 20;      // 共激活边计数上限
export const COACT_EDGES_CAP = 32; // 每条目边数上限（防悬空边膨胀）

/** 一轮召回后强化：ids 为同轮共激活集合。success=true 强化，false 抑制。
 *  单任务强化上限：同 id 一轮只动一步。返回实际改动条数。 */
export function reinforceCoactivation(items, ids, { success = true, now = Date.now() } = {}) {
  const byId = new Map((Array.isArray(items) ? items : []).map((i) => [i?.id, i]));
  // 只在 active 间建边（candidate 不预建强图）；强化集合封顶 top-8 防团污染
  const uniq = [...new Set(Array.isArray(ids) ? ids : [])]
    .filter((id) => byId.get(id)?.status === 'active').slice(0, 8);
  const dayKey = Math.floor(now / DAY);
  let changed = 0;
  for (const id of uniq) {
    const it = byId.get(id);
    // distinct-day 门：同日重复召回只强化一次，防刷；权重按距上次强化天数衰减（半衰 30d）
    if (it.synapse_day === dayKey) continue;
    const gapDays = Number.isFinite(it.synapse_day) ? Math.max(0, dayKey - it.synapse_day) : 0;
    const decayed = plasticityWeight(it) * Math.pow(0.5, gapDays / 30);
    it.synapse_day = dayKey;
    it.synapse_w = clamp(decayed + (success ? PLASTICITY_STEP : -PLASTICITY_STEP), -1, 1);
    if (!it.coact || typeof it.coact !== 'object') it.coact = {};
    for (const other of uniq) {
      if (other === id) continue;
      it.coact[other] = Math.min(COACT_CAP, (fin(it.coact[other]) ? it.coact[other] : 0) + 1);
    }
    const edges = Object.entries(it.coact).filter(([k, v]) => k !== id && Number.isFinite(v)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, COACT_EDGES_CAP);
    it.coact = Object.fromEntries(edges);
    changed++;
  }
  return changed;
}
/** 赫布边强 [0,1]：a→b 共激活计数归一。 */
export function coactStrength(item, otherId) {
  const c = item?.coact?.[otherId];
  return fin(c) ? clamp(c / COACT_CAP, 0, 1) : 0;
}
