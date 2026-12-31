// M4 governance —— 记忆治理（核心，防 dream 放大器）
// 契约 docs/backend-modules-contract.md §2/§4-M4（冻结 v2）。
//
// 职责：candidate 转正、confidence 标定、去重/supersede、冲突、过期、
// 有害自检、图谱边清理、容量 prune。纯逻辑层：不碰存储/网络/推理，
// vec 由调用方传入（数组或 M2 量化对象均可），db 信封就地修改，
// 落盘归门面 memory.js + M1 storage。
//
// 防放大器铁律（引擎强制，调用方传什么都不许越级）：
// 1. dream / sync / import / 未知来源永不直达 active，draft.status /
// draft.verified / draft.confidence 一律钳制或忽略；唯一例外是用户
// 拍板的自动记住（2026-12-21）：llm-extract 经 draft.autoRemember
// 显式授权且无冲突/近重嫌疑/强制候选 flag 时直达 active，记
// auto-remember 账（conf 仍钳 ≤0.6、不 verified）；冲突仍候选裁决。
// dream/llm conf 钳 ≤0.6（家里 dream 0.9 通胀的病灶在此堵死）。
// 2. 同簇再蒸馏吸收：新 untrusted 条撞已有 active/candidate（精确 /
// 近重复 cos≥0.92 或 bigram Jaccard≥0.85 / 同 cluster 且语义相近）
// 只给已有条记佐证，不新建副本 —— 每晚蒸馏同义规则攒不出第二份。
// 语义近重嫌疑档（R6 P2-2）：改写同义够不着近重复阈值（如冰美式/
// 冰咖啡 cos 0.702、异簇）时，cos≥0.75+文本锚+不同事实守卫命中者
// 不静默并存——降 candidate 并以 conflict_with 标记近重关系交面板
// 裁决（确认=合并取代旧条，拒绝=保留旧条），阻自动转正、零召回。
// 近重旁路收口（R7）：correct 改文后按同一嫌疑档重算关系——仍与
// active 近重/嫌疑相近者降 candidate 标记交面板，不静默双 active；
// import/sync 整包直落不经 admit，govern 巡检存量近重对（硬近重
// 合并、嫌疑档降 candidate 标记，不自动合并嫌疑档）。
// 巡检有界（R8 P1）：硬近重（sim≥0.85）走 bigram 前缀过滤精确找候选，
// 语义嫌疑（sim≥0.15）走 gram 采样估 sim；posting 超限只与代表配对，
// 计数增量与 classify 成本双预算封顶，超预算跳过计数进 counts+audit
// 明说，入境上限簇构造不许同步挂数秒。主体互换同偏好（林小满/张小明
// 喜欢喝冰美式）是两条不同事实，守卫放行双 active 不误降 candidate；
// trusted 来源被降的待裁决候选不吃 45d 自动过期（见 govern 过期步）。
// 3. 佐证独立性（R2 第二刀）：渠道 ≠ 独立来源。佐证按「认识论类别」计：
// manual/chat-rule/undo-restore 各一类（且须本机记账背书，见下），
// dream+llm-extract 合计只算一类 untrusted（同一模型幻觉经蒸馏与抽取
// 两条管道回来仍是同一份证据），import/sync 传输渠道与 test/unknown
// 不计佐证。同源重复（同文/同义、跨天/批量）不增佐证、不涨 conf。
// 自动转正须 ≥2 类且含至少一类 trusted 本机佐证、≥2 个佐证日、
// conf≥0.6、无冲突/无有害 flag，转正 conf 固定 0.7 不通胀；
// dream+llm-extract+import/sync/test 任意拼凑跨天永不自动转正。
// 记账背书：evidence_sources/evidence_days/evidence 全部派生自
// evidence_ledger（本模块 admit/approve/correct/merge 写入的记账），
// db 自报 evidence_sources 不作数——无 ledger 的存量条目只按自身来源
// 种子一条 legacy 记账，伪造清单在 normalize 时被丢弃。导入/同步入境
// 种子 via=import/sync，trusted 来源经传输渠道入境不构成背书。
// 背书绑文本不绑 id（R3 P0）：每条记账带 thash=被背书文本的纯文本
// hash；文本变更（correct 改文/sync 换文胜出）后 thash 不符的记账
// 一律作废，转正资格随文本走、不随 id 走。无 thash 的旧记账在
// normalize 时先过自洽校验（见 sanitizeLedger）才绑定当前文本，
// 不自洽的自报（candidate 挂 foreign trusted admit/approve 记账、
// verified 无 approve/correct/manual 记账佐证、未来日期等）降级
// 钳制；自洽伪造与真记账在本机文件内不可区分，属契约 §9.11 明说
// 的本机文件信任边界（加密库被攻陷=失守，不假装防住）。
// 4. 冲突不自动覆盖：candidate 撞 active 只标 conflict_with 进面板裁决；
// 只有 trusted（manual/chat-rule）新条或面板 approve 能 supersede 旧条。
// 5. 有害自检：secret-like 永不进召回注入（M3 按 flag 排除，本模块负责
// 打 flag + 强制 candidate + 禁自动转正）；absolute-rule（untrusted）
// conf≤0.5 禁自动转正；注入式指令 harmful-suspect 同级处置；
// state-fragment（PID/进程/当前模型/版本号）kind=state、candidate、+7d 过期。
// 6. 墓碑防复活：forget 只留 {id,hash,thash,at,version,origin}（无明文），
// thash=纯文本 hash，使 dream 把被忘内容换新 id 再蒸馏回来时仍被拒；
// 用户本人 manual/chat-rule 重述则允许（本人意志优先于旧墓碑）。
// 7. govern() 全量复扫修非法态：存量 dream active（无佐证/未 verified）
// 降回 candidate、conf 越级钳回、重复副本合并、过期/45d 未确认 candidate
// 转 expired、superseded>90d / expired>30d 删除、悬空边恒清到 0。
//
// audit 只记 op/id/计数与 flag 名，永不记记忆原文（secret 不进审计/导出）。
// item.hash 与 M1 storage 同口径 cyrb53(text+id) 十六进制（非密码学，明说），
// 否则 parseEnvelope 完整性校验会把治理产出误判损坏。

import { SaError, ERR } from './errors.js';
import { isSecretLike, ABSOLUTE_RULE_RE, INJECTION_RE, STATE_FRAGMENT_RE } from './security.js'; // M8 判据单一真相源（secret+三正则）
import { cyrb53, itemHash, LAMPORT_ABSOLUTE_MAX } from './storage.js'; // cyrb53 单一来源（M1）
export { cyrb53, itemHash };

// ---------------------------------------------------------------- 常量
export const GOV_LIMITS = Object.freeze({
  maxTextChars: 2000,
  auditCap: 200,
  historyCap: 5,
  candidateTtlMs: 45 * 86400e3, // candidate 45d 未确认 → expired
  supersededTtlMs: 90 * 86400e3, // superseded >90d → prune 删除
  expiredTtlMs: 30 * 86400e3, // expired >30d → prune 删除
  stateFragmentTtlMs: 7 * 86400e3, // state-fragment valid_until = +7d
  nearDupJaccard: 0.85, // 契约冻结阈值
  nearDupCosine: 0.92, // 契约冻结阈值
  clusterAbsorbJaccard: 0.35, // 同簇吸收下限（防同义改写攒副本）
  clusterAbsorbCosine: 0.75,
  // 语义近重嫌疑档（R6 P2-2）：改写同义够不着近重复阈值时不静默并存，
  // 降 candidate 标记近重关系交面板裁决（确认=合并取代旧条，拒绝=保留旧条）。
  // 标定（真 bge-small-zh 量化构造集 2026-12-21 本机实测）：近义改写
  // cos 0.66–0.85（冰美式/冰咖啡 0.702、住所改写 0.804、女友改写 0.849）；
  // 不同事实 cos 亦可达 0.70–0.89（冰淇淋 0.765、林俊杰 0.833、猫/狗 0.885），
  // cos 单阈值不可分——嫌疑档须 cos≥0.75（沿用 clusterAbsorbCosine）
  // + 文本锚 sim≥0.15 + 无冲突 + 不同事实守卫（见 distinctFactGuard）。
  // cos 0.66–0.75 的弱改写（如考研 0.741、电瓶车通勤 0.658）仍会漏，
  // 靠同义折叠（美式→咖啡等）与同簇吸收兜底，残差明说不假装全覆盖。
  // hash 兜底向量 cos 非语义（近义 0.12–0.42 与异事实 0.22–0.78 全重叠），
  // 不触发嫌疑档，只走文本判据。
  semanticNearDupCosine: 0.75,
  semanticNearDupMinSim: 0.15,
  // govern 巡检有界预算（R8 P1）：posting 超过 cap 只与 rank 前
  // representatives 个代表配对（大簇靠胜者代表吸收/降候选，不做
  // 全配对计数）；计数增量总预算与 classify 成本预算（gram 查表
  // 等价量，vec cos 按 dim/16 折算）双封顶，超限跳过明说计数。
  patrolPostingCap: 24,
  patrolRepresentatives: 4,
  patrolCountBudget: 3000000,
  patrolClassifyBudget: 1200000,
  patrolMaxClassifyPairs: 30000,
  patrolSampleGrams: 32, // 语义档每条采样 gram 目标数（短文全取）
  autoPromoteEvidence: 2, // 佐证类别数下限（evidence 派生值口径，见头注释 3）
  autoPromoteSources: 2, // 认识论类别下限且须含 trusted 类（传输/test 不计）
  autoPromoteDays: 2,
  autoPromoteMinConf: 0.6,
  autoPromoteConf: 0.7,
  approveMinConf: 0.85,
  defaultMaxItems: 2000,
  defaultMaxBytes: 4 * 1024 * 1024,
});

// 信任分级（契约 M4 表冻结）：cap=conf 上限，initial=无 draft conf 时初值，
// trusted=可直达 active（manual/chat-rule），其余一律 candidate 起步。
export const SOURCE_TRUST = Object.freeze({
  manual: { cap: 0.95, initial: 0.95, trusted: true },
  // 撤销恢复 = 用户本人意志（与 manual 同级 trusted，撞墓碑文本放行），
  // 独立枚举保来源真实，不再冒充 manual（R1 P1 根治）。
  'undo-restore': { cap: 0.95, initial: 0.95, trusted: true },
  'chat-rule': { cap: 0.85, initial: 0.85, trusted: true },
  import: { cap: 0.70, initial: 0.65, trusted: false },
  'llm-extract': { cap: 0.60, initial: 0.55, trusted: false },
  dream: { cap: 0.60, initial: 0.55, trusted: false },
  sync: { cap: 0.60, initial: 0.55, trusted: false },
  test: { cap: 0.50, initial: 0.40, trusted: false },
});
const UNKNOWN_TRUST = Object.freeze({ cap: 0.50, initial: 0.40, trusted: false });

// 旧中文/别名 source 映射（门面层也会映射，这里防御纵深，口径与 M1 一致）
const SOURCE_ALIASES = {
  '手动': 'manual', '聊天': 'chat-rule', '自动抽取': 'llm-extract', '撤销恢复': 'undo-restore',
  chat: 'chat-rule', llm: 'llm-extract', extraction: 'llm-extract',
  'sync-remote-dream': 'dream', 'remote-dream': 'dream',
};
const KINDS = new Set(['fact', 'preference', 'relation', 'state', 'rule']);
const STATUSES = new Set(['candidate', 'active', 'superseded', 'expired']);
const KNOWN_FLAGS = new Set(['secret-like', 'absolute-rule', 'state-fragment', 'truncated', 'harmful-suspect']);
const HARMFUL_FLAGS = ['secret-like', 'absolute-rule', 'harmful-suspect', 'state-fragment'];

export function normalizeSource(source) {
  if (typeof source !== 'string' || !source.trim()) return 'unknown';
  const s = source.trim();
  if (SOURCE_ALIASES[s]) return SOURCE_ALIASES[s];
  return /^[\w-]{1,32}$/.test(s) ? s : 'unknown';
}
export function trustOf(source) {
  return SOURCE_TRUST[normalizeSource(source)] || UNKNOWN_TRUST;
}
export function isTrustedSource(source) { return trustOf(source).trusted; }
// 佐证来源归一：已知来源保留原名，未知名字全折叠 'unknown'（防换名刷独立性）
export function evidenceSourceOf(source) {
  const s = normalizeSource(source);
  return SOURCE_TRUST[s] ? s : 'unknown';
}
const TRUSTED_SOURCES = new Set(['manual', 'chat-rule', 'undo-restore']);
const EPISTEMIC_UNTRUSTED = new Set(['dream', 'llm-extract']);
// 本机记账 via：只有这些路径写入的 trusted 佐证构成背书；import/sync/
// migrate/legacy 是入境/存量种子，trusted 自报不随渠道旅行。
const LOCAL_LEDGER_VIAS = new Set(['admit', 'approve', 'correct', 'merge', 'auto-remember']);
const LEDGER_VIAS = new Set([...LOCAL_LEDGER_VIAS, 'import', 'sync', 'migrate', 'legacy']);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 一条记账的认识论类别：trusted 来源（本机背书）各一类，dream/llm 合计
 * 一类 untrusted，传输渠道 import/sync 与 test/unknown 不计（null）。 */
export function evidenceClassOf(entry) {
  const src = evidenceSourceOf(entry?.source);
  if (TRUSTED_SOURCES.has(src)) {
    return LOCAL_LEDGER_VIAS.has(entry?.via) ? src : null;
  }
  if (EPISTEMIC_UNTRUSTED.has(src)) return 'untrusted';
  return null;
}
const THASH_RE = /^[0-9a-f]{8,64}$/;
function isRealDay(day) {
  if (!DAY_RE.test(day || '')) return false;
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}
/**
 * 记账清洗 + 自洽校验（R3 P0 绑文本 / P1 存量自报）：
 * - thash 与当前文本不符 → 记账作废（背书是对文本的，不是对 id 的）；
 *   无 thash 的旧记账过自洽校验后绑定当前文本（迁移绑定）。
 * - 自洽规则（状态机里不可能出现的组合按伪造丢弃）：
 *   ① approve/correct 只由本机 manual 写入，且发生后条目必 active——
 *      candidate 挂 approve/correct 记账、或非 manual 的 approve/correct 丢弃；
 *      approve/correct 日期早于条目创建日丢弃。
 *   ② candidate 挂 foreign trusted admit 记账丢弃（trusted 吸收候选
 *      当场转 active 并改 source，候选态留不住 foreign trusted admit）；
 *      own-source trusted admit（manual secret 强制候选等）保留。
 *   ③ import/sync/migrate/legacy 是入境/存量种子，只记自身来源，
 *      foreign 来源的种子记账丢弃。
 *   ④ 未来日期（>今天）与非法日期丢弃，防伪造跨天。
 * 自洽伪造（active+manual/approve 全套形状齐全）与真记账不可区分，
 * 属本机文件信任边界，契约 §9.11 明说，不在此假装防住。
 */
function sanitizeLedger(raw, ownSource, createdTs, { text = null, status = null, now = Date.now() } = {}) {
  const out = [];
  const seen = new Set();
  const curThash = typeof text === 'string' && text ? textHash(text) : null;
  const today = dayStr(now);
  const createdDay = dayStr(createdTs);
  if (Array.isArray(raw)) {
    for (const e of raw) {
      if (!e || typeof e !== 'object') continue;
      const source = evidenceSourceOf(e.source);
      const via = LEDGER_VIAS.has(e.via) ? e.via : null;
      if (!via || !isRealDay(e.day) || e.day > today) continue;
      if ((via === 'approve' || via === 'correct')
        && (source !== 'manual' || status === 'candidate' || e.day < createdDay)) continue;
      if (via === 'admit' && status === 'candidate'
        && TRUSTED_SOURCES.has(source) && source !== ownSource) continue;
      // auto-remember 账只认 llm-extract 本源 active（dream/import 伪造不放行）
      if (via === 'auto-remember'
        && (source !== 'llm-extract' || ownSource !== 'llm-extract' || status === 'candidate')) continue;
      if (['import', 'sync', 'migrate', 'legacy'].includes(via) && source !== ownSource) continue;
      const thash = typeof e.thash === 'string' && THASH_RE.test(e.thash) ? e.thash : null;
      if (thash && curThash && thash !== curThash) continue; // 换文后旧背书作废
      const key = `${source}|${via}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ source, day: e.day, via, ...(curThash ? { thash: curThash } : thash ? { thash } : {}) });
      if (out.length >= 16) break;
    }
  }
  if (!out.length) {
    // 无记账背书的存量/自报条目：只种子自身来源，evidence_sources 自报丢弃
    out.push({ source: evidenceSourceOf(ownSource), day: dayStr(createdTs), via: 'legacy',
      ...(curThash ? { thash: curThash } : {}) });
  }
  return out;
}
/** verified 豁免的记账佐证（R3 P1）：active 且 ledger 有绑当前文本的
 * manual approve/correct/admit 本机记账；或 manual 本人条目带自身
 * migrate/legacy 种子（v1 本机旧数据保留 verified 的既定口径）且无
 * 强制候选 flag。candidate 永不 verified（状态机无此态）。 */
function verifiedBacked(item) {
  if (item.status !== 'active') return false;
  const ledger = Array.isArray(item.evidence_ledger) ? item.evidence_ledger : [];
  if (ledger.some((e) => e.source === 'manual' && ['approve', 'correct'].includes(e.via))) return true;
  // manual admit 佐证：foreign 吸收确认（source 非 manual）或无强制候选
  // flag 的本人条目；manual+secret/harmful/state 自报 active+verified
  // 无 approve/correct 记账不算佐证（manual admit 该形态只会是 candidate）。
  if (ledger.some((e) => e.source === 'manual' && e.via === 'admit')
    && (item.source !== 'manual' || !forcesCandidate(item.flags || []))) return true;
  return item.source === 'manual'
    && ledger.some((e) => e.source === 'manual' && ['migrate', 'legacy'].includes(e.via))
    && !forcesCandidate(item.flags || []);
}
/** 自动记住合法态：llm-extract active + auto-remember 本机记账背书。 */
export function autoRememberedBacked(item) {
  if (item.status !== 'active' || item.source !== 'llm-extract') return false;
  const ledger = Array.isArray(item.evidence_ledger) ? item.evidence_ledger : [];
  return ledger.some((e) => e.source === 'llm-extract' && e.via === 'auto-remember');
}
/** 由 ledger 派生 evidence_sources/evidence_days/evidence（单一派生口径）。 */
function syncEvidenceFields(item) {
  const ledger = Array.isArray(item.evidence_ledger) ? item.evidence_ledger : [];
  item.evidence_sources = [...new Set(ledger.map((e) => e.source))];
  item.evidence_days = [...new Set(ledger.map((e) => e.day))];
  item.evidence = Math.max(1, countingEvidenceClasses(item).size);
  return item;
}
/** 计入转正资格的认识论类别集合（见 evidenceClassOf）。 */
export function countingEvidenceClasses(item) {
  const classes = new Set();
  for (const e of Array.isArray(item?.evidence_ledger) ? item.evidence_ledger : []) {
    const c = evidenceClassOf(e);
    if (c) classes.add(c);
  }
  return classes;
}
/** 转正记账资格：≥2 类且含 trusted 本机佐证（拼凑不可信渠道永不达标）。 */
export function promotionLedgerOk(item) {
  const classes = countingEvidenceClasses(item);
  return classes.size >= GOV_LIMITS.autoPromoteSources
    && [...classes].some((c) => TRUSTED_SOURCES.has(c));
}
function addLedgerEntry(item, source, now, via) {
  const src = evidenceSourceOf(source);
  if (!Array.isArray(item.evidence_ledger)) {
    item.evidence_ledger = sanitizeLedger(null, item.source, item.created ?? now,
      { text: item.text, status: item.status, now });
  }
  const before = countingEvidenceClasses(item).size;
  const th = typeof item.text === 'string' && item.text ? textHash(item.text) : null;
  if (!item.evidence_ledger.some((e) => e.source === src && e.via === via)) {
    item.evidence_ledger.push({ source: src, day: dayStr(now), via, ...(th ? { thash: th } : {}) });
  }
  syncEvidenceFields(item);
  return countingEvidenceClasses(item).size > before; // 是否新增计入类别
}
export function distinctEvidenceSources(item) {
  if (Array.isArray(item?.evidence_ledger) && item.evidence_ledger.length) {
    return [...new Set(item.evidence_ledger.map((e) => evidenceSourceOf(e.source)))];
  }
  const raw = Array.isArray(item?.evidence_sources) ? item.evidence_sources : [];
  const set = new Set(raw.map(evidenceSourceOf));
  if (!set.size && item?.source) set.add(evidenceSourceOf(item.source));
  return [...set];
}
export function confidenceCap(source) { return trustOf(source).cap; }

// ---------------------------------------------------------------- 基础工具
const nowMs = (now) => (Number.isFinite(now) ? now : Date.now());
const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : NaN);
const round4 = (x) => Math.round(x * 10000) / 10000;

export function dayStr(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// cyrb53/itemHash 单一来源在 M1 storage（文件头 import 并 re-export 保 API），
// 本模块不再持副本（评审 P1-10 判据收敛）。
/** 纯文本 hash（墓碑 thash / ledger 绑文本同口径，M7 sync 引用此单源）。 */
export const memoryTextHash = (text) => cyrb53('t:' + normalizeText(text));
const textHash = memoryTextHash;

// ---------------------------------------------------------------- 文本规范化与相似度
// 规范化结果缓存：admit/govern 要对存量条目逐条比相似度，
// 无缓存时每条都重跑同义折叠，2000 条量级在手机上不可接受。
const textCache = new Map();
function cached(key, compute) {
  let v = textCache.get(key);
  if (v === undefined) {
    if (textCache.size > 8192) textCache.clear();
    v = compute();
    textCache.set(key, v);
  }
  return v;
}

/** 精确去重用规范化：小写、去空白与标点。 */
export function normalizeText(text) {
  const raw = String(text ?? '');
  return cached('n:' + raw, () => raw.toLowerCase()
    .replace(/[\s，。、；：？！·…—\-_~`'"“”‘’《》〈〉【】\[\]（）(){}<>|\\/@#$%^&*+=]+/g, ''));
}

// 同义改写规范化：把规则类蒸馏的常见同义说法折叠到同一形，
// 使「回答要简短，先说结论」与「回复精炼，结论先行」相似度可比。
// 只用于相似度判据，不改原文。顺序：长词在前。
const SYNONYMS = [
  ['结论先行', '先结论'], ['先给结论', '先结论'], ['先说结论', '先结论'],
  ['先讲结论', '先结论'], ['给结论优先', '先结论'], ['结论放在前面', '先结论'],
  ['结论放前面', '先结论'], ['先下结论', '先结论'],
  ['简明扼要', '简洁'], ['简短', '简洁'], ['精炼', '简洁'], ['简明', '简洁'],
  ['不要啰嗦', '简洁'], ['别啰嗦', '简洁'], ['不啰嗦', '简洁'],
  ['回答', '回复'], ['答复', '回复'], ['表达', '回复'], ['语言', '回复'],
  ['偏好', '喜欢'], ['喜好', '喜欢'], ['钟爱', '喜欢'],
  ['爱喝', '喜欢'], ['爱吃', '喜欢'], ['爱听', '喜欢'], ['爱看', '喜欢'],
  // 饮品上位词折叠（R6 P2-2）：美式/拿铁是咖啡的下位词，「冰美式」与
  // 「冰咖啡」是同一喜好事实；温度词保留，冰咖啡≠热咖啡仍可分。
  ['美式咖啡', '咖啡'], ['美国咖啡', '咖啡'], ['美式', '咖啡'], ['拿铁', '咖啡'],
  ['讨厌', '不喜欢'], ['厌恶', '不喜欢'],
  ['女朋友', '伴侣'], ['女友', '伴侣'], ['男朋友', '伴侣'], ['男友', '伴侣'],
  ['老婆', '妻子'], ['老公', '丈夫'], ['妈妈', '母亲'], ['爸爸', '父亲'],
  ['住址', '住所'], ['地址', '住所'], ['手机号', '电话'],
  ['应该', '要'], ['需要', '要'], ['务必', '要'], ['必须', '要'],
  ['用户', '我'], ['他', '我'], ['她', '我'],
];
// 停用词先整词删、再删单字虚词；单字表刻意不含 过/时/用 等构词字，
// 免得「过敏」被啃成「敏」、「时间」被啃成「间」。
const STOP_WORDS = ['非常', '一个', '这个', '那个', '时候', '进行', '使用', '通过', '对于', '关于', '如果', '那么', '这样', '那样', '什么', '怎么'];
const STOP_CHARS = /[的了是在和与及就都也很之把被让给对从到为以而但或我]/g;

export function canonicalText(text) {
  const raw = String(text ?? '');
  return cached('c:' + raw, () => {
    let s = normalizeText(raw);
    // includes 预检：长文多数同义词不在场，免 split 数组分配（R8 冷启动）
    for (const [from, to] of SYNONYMS) if (s.includes(from)) s = s.split(from).join(to);
    for (const w of STOP_WORDS) if (s.includes(w)) s = s.split(w).join('');
    s = s.replace(STOP_CHARS, '');
    // 情态/语气/展开类填充词不承载事实差异
    s = s.replace(/要|应|需|请|尽量|保持|做到|注意|直接|风格|展开|细节|解释|优先|再|后|喝|吃|听|看/g, '');
    return s;
  });
}

function bigrams(s) {
  return cached('b:' + s, () => {
    const set = new Set();
    if (s.length < 2) { if (s) set.add(s); return set; }
    for (let i = 0; i + 1 < s.length; i++) set.add(s.slice(i, i + 2));
    return set;
  });
}

/** bigram Jaccard（同义规范化后）。契约近重复阈值 0.85 以此口径。 */
export function textSimilarity(a, b) {
  const sa = canonicalText(a);
  const sb = canonicalText(b);
  if (!sa || !sb) return 0;
  if (sa === sb) return 1;
  const A = bigrams(sa);
  const B = bigrams(sb);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  const union = A.size + B.size - inter;
  return union ? inter / union : 0;
}

// vec 余弦：支持浮点数组 / M2 int8 量化对象混搭；模型不同不比（返回 null）。
function dequantize(qv) {
  try {
    let bytes;
    if (typeof Buffer !== 'undefined') bytes = Buffer.from(qv.d, 'base64');
    else {
      const bin = atob(qv.d);
      bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    }
    if (bytes.length !== qv.dim) return null;
    return Array.from(bytes, (b) => (b > 127 ? b - 256 : b) / 127);
  } catch { return null; }
}
const vecArrayCache = new WeakMap(); // 量化 vec 反量化缓存（admit 逐条比 cos 时免重复解码）
function vecToArray(vec) {
  if (Array.isArray(vec)) {
    return vec.length && vec.every((x) => Number.isFinite(x)) ? vec : null;
  }
  if (vec && typeof vec === 'object' && vec.q === 'i8'
    && Number.isInteger(vec.dim) && vec.dim > 0 && typeof vec.d === 'string') {
    let arr = vecArrayCache.get(vec);
    if (arr === undefined) {
      arr = dequantize(vec);
      vecArrayCache.set(vec, arr);
    }
    return arr;
  }
  return null;
}
export function vecCosine(a, b) {
  if (!a || !b) return null;
  if (a.model && b.model && a.model !== b.model) return null; // 不同模型向量不可比
  const va = vecToArray(a);
  const vb = vecToArray(b);
  if (!va || !vb || va.length !== vb.length) return null;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < va.length; i++) { dot += va[i] * vb[i]; na += va[i] * va[i]; nb += vb[i] * vb[i]; }
  if (!na || !nb) return null;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// 数组 vec 入库前量化成契约形状（门面若已量化则原样保留）。
function sanitizeVec(vec) {
  if (Array.isArray(vec)) {
    const arr = vecToArray(vec);
    if (!arr) return null;
    const bytes = new Uint8Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const q = Math.max(-127, Math.min(127, Math.round(Math.max(-1, Math.min(1, arr[i])) * 127)));
      bytes[i] = q & 0xff;
    }
    let d;
    if (typeof Buffer !== 'undefined') d = Buffer.from(bytes).toString('base64');
    else {
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      d = btoa(bin);
    }
    const dim = arr.length;
    const model = dim === 512 ? 'bge-small-zh-v1.5-quantized' : dim === 256 ? 'hash-256' : `unknown-${dim}`;
    return { model, dim, q: 'i8', d };
  }
  if (vec && typeof vec === 'object' && vec.q === 'i8'
    && typeof vec.model === 'string' && vec.model
    && Number.isInteger(vec.dim) && vec.dim > 0 && vec.dim <= 4096
    && typeof vec.d === 'string' && /^[A-Za-z0-9+/=]+$/.test(vec.d)
    && dequantize(vec)) {
    return { model: vec.model.slice(0, 64), dim: vec.dim, q: 'i8', d: vec.d };
  }
  return null;
}

// ---------------------------------------------------------------- cluster 主题提取
const SLOT_SYNONYMS = {
  '女友': '女朋友', '男友': '男朋友', '老婆': '妻子', '老公': '丈夫',
  '妈妈': '母亲', '爸爸': '父亲', '住址': '住所', '地址': '住所',
  '手机号': '电话', '手机': '电话', 'email': '邮箱', '名字': '姓名',
  '工作': '职业', '岗位': '职业', '公司': '雇主', '出生日期': '生日',
};
// 单值槽位：同槽不同值即冲突（多值如过敏/宠物不入此列，避免误杀并存事实）
const SINGLE_VALUE_SLOTS = new Set([
  '姓名', '生日', '住所', '籍贯', '电话', '邮箱', '职业', '雇主',
  '女朋友', '男朋友', '妻子', '丈夫', '伴侣', '母亲', '父亲',
  '身高', '体重', '年龄', '学校', '专业',
]);
const SLOT_STOP = new Set(['今天', '明天', '昨天', '现在', '这里', '那里', '这', '那', '它', '他', '她', '我', '用户', '什么', '怎么', '为什么', '问题', '事情', '时候', '回复', '回答', '结论', '一个', '这个', '那个']);

function cleanSlot(raw) {
  let s = String(raw ?? '').replace(/[\s，。、；：？！'"“”‘’（）()]/g, '')
    .replace(/^(的|一个|这只|这|那)/, '').replace(/的$/, '');
  s = SLOT_SYNONYMS[s] || s;
  // 复合槽位同义折叠：「妈妈生日」→「母亲生日」、「妈妈手机号」→「母亲电话」
  for (const [from, to] of Object.entries(SLOT_SYNONYMS)) {
    if (s.startsWith(from) && s.length > from.length) s = to + s.slice(from.length);
    if (s.endsWith(from) && s.length > from.length) s = s.slice(0, -from.length) + to;
  }
  if (!s || s.length > 12 || SLOT_STOP.has(s)) return null;
  if (/喜欢|讨厌|是|叫|在|有|很|不/.test(s)) return null;
  return s;
}
function cleanObject(raw) {
  let s = String(raw ?? '').split(/[，。；;、]|但|不过|而且|因为|所以/)[0]
    .replace(/[\s'"“”‘’（）()]/g, '')
    .replace(/^(喝|吃|听|看|玩|去|做|打|用)/, '')
    .replace(/(了|啊|呢|吧|的)$/, '');
  if (!s || s.length > 24) return null;
  return s;
}

/**
* 主题簇键：「我的X是Y / X叫Y / 我喜欢Y」等提取；提取不到返回 null
* （null 簇互不占召回名额、也不触发同簇吸收，只靠近重复判据）。
*/
export function clusterKey(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().replace(/^(请)?记住[：:，,]?\s*/, '');
  if (!t) return null;
  let m;
  // 过敏（多值槽）
  if ((m = t.match(/(?:我|用户|他|她)?对(.{1,12}?)过敏/))) return 'slot:过敏';
  // 喜好：对象入簇（喜欢咖啡与喜欢周杰伦不同簇，不互杀；喜欢/讨厌同物同簇供冲突判据）
  if ((m = t.match(/(?:我|用户|他|她)\s*(?:很|非常|特别)?\s*(?:不喜欢|讨厌|喜欢|偏好|爱吃|爱喝|不爱|爱)\s*(.+)/))
    || (m = t.match(/^(?:不喜欢|讨厌|喜欢|偏好)\s*(.+)/))) {
    const obj = cleanObject(m[1]);
    if (obj) return `pref:${obj}`;
  }
  // 住所 / 籍贯
  if (/(?:我|用户|他|她)?(?:现在)?(?:住在|居住在|住于)\s*\S/.test(t)) return 'slot:住所';
  if (/(?:老家在|老家是|来自|出生在|籍贯是?)\s*\S/.test(t) && /(?:我|用户|他|她|老家|籍贯)/.test(t)) return 'slot:籍贯';
  // 姓名
  if (/^(?:我|用户|他|她)叫\s*\S/.test(t)) return 'slot:姓名';
  // 我的X是/叫Y
  if ((m = t.match(/^(?:我的|用户的|他的|她的)(.{1,12}?)(?:是|叫|为|叫做)\s*(.+)/))) {
    const slot = cleanSlot(m[1]);
    if (slot) return `slot:${slot}`;
  }
  // 亲属/伴侣属性：妈妈生日是… / 女朋友电话是…
  if ((m = t.match(/^(妈妈|爸爸|母亲|父亲|女朋友|男朋友|妻子|丈夫|老婆|老公)的?(生日|电话|手机号|邮箱|名字|姓名|工作|职业)(?:是|叫|为)\s*(.+)/))) {
    const slot = cleanSlot(m[1] + m[2]);
    if (slot) return `slot:${slot}`;
  }
  // 已知主体 X是Y
  if ((m = t.match(/^(妈妈|爸爸|母亲|父亲|女朋友|男朋友|妻子|丈夫|老婆|老公|生日|工作|职业|公司|学校|专业|电话|手机号|邮箱|地址|住址|身高|体重|年龄)(?:是|为)\s*(.+)/))) {
    const slot = cleanSlot(m[1]);
    if (slot) return `slot:${slot}`;
  }
  // X叫Y
  if ((m = t.match(/^(.{1,10}?)(?:叫|叫做|名为)\s*(.+)/))) {
    const slot = cleanSlot(m[1]);
    if (slot) return `slot:${slot}`;
  }
  // 雇主 / 职业
  if (/(?:就职于|供职于)\s*\S/.test(t) || /(?:我|用户|他|她)在.{2,20}?(?:工作|上班)/.test(t)) return 'slot:雇主';
  if (/^(?:我|用户)(?:是|是一名|是一位).{0,12}?(?:工程师|老师|医生|学生|设计师|产品经理|程序员)/.test(t)) return 'slot:职业';
  // 规则类主题（dream 蒸馏的行为规则靠此同簇吸收）
  if (/(回复|回答|答复|输出|表达|语言)/.test(t) && /(简洁|简短|精炼|简明|结论|格式|风格|详细|啰嗦)/.test(t)) return 'topic:回复风格';
  if (/(汇报|报告)/.test(t) && /(简洁|简短|精炼|结论|格式|风格)/.test(t)) return 'topic:汇报风格';
  if (/(代码|编程)/.test(t) && /(风格|规范|注释|命名|格式)/.test(t)) return 'topic:代码风格';
  if (/(界面|视觉|配色|布局|\bUI\b)/i.test(t) && /(风格|规范|简洁|好看|配色|布局)/.test(t)) return 'topic:视觉风格';
  if (/(部署|发布)/.test(t) && /(流程|规范|先|必须|应该|要)/.test(t)) return 'topic:部署流程';
  if (/测试/.test(t) && /(规范|覆盖|先|必须|应该|要)/.test(t)) return 'topic:测试规范';
  if (/(提醒|日程|秘书)/.test(t) && /(必须|应该|需要|负责|要|每天|每次)/.test(t)) return 'topic:秘书职责';
  return null;
}

// 槽位值提取（冲突判据用）：取 是/叫/为/住在 之后的值段
function slotValue(text) {
  const t = String(text ?? '').trim();
  const m = t.match(/(?:是|叫|为|叫做|住在|居住在|老家在|来自|出生在)\s*(.+)$/);
  if (!m) return null;
  // 值规范化：同义折叠 + 中文数字转阿拉伯（「三月五号」与「3月5号」同值不冲突）
  let v = canonicalText(m[1].split(/[，。；;]/)[0]) || normalizeText(m[1]);
  v = v.replace(/[零一二两三四五六七八九]/g, (ch) => String(CN_DIGITS[ch]))
    .replace(/(\d)十(\d)/g, '$1$2').replace(/十(\d)/g, '1$1').replace(/(\d)十/g, '$10');
  return v || null;
}

// ---------------------------------------------------------------- 有害自检
// secret 判据单一真相源 M8 security.isSecretLike（形态表含 AIza/glpat/hf_/
// npm_/stripe/JWT/私钥头等），本模块不再持副本（评审 P1-10）。
// ABSOLUTE/INJECTION/STATE 三正则单源在 M8 security（文件头 import），
// 本模块不再持镜像（R3 P1 判据收敛；STATE 取 M4 超集版已并入 M8）。
export function isSecretLikeText(text) {
  return typeof text === 'string' && !!text && isSecretLike(text);
}

/**
* 有害自检：返回 flags 子集（secret-like/absolute-rule/state-fragment/harmful-suspect）。
* absolute-rule 只对 untrusted 且未 verified 来源成立（用户自己的规则不算有害）；
* 入参可为 item 对象或纯文本（纯文本按 untrusted 判）。
*/
export function harmfulScan(item) {
  const text = typeof item === 'string' ? item : String(item?.text ?? '');
  const source = typeof item === 'string' ? 'unknown' : normalizeSource(item?.source);
  const verified = typeof item === 'object' && item !== null && item.verified === true;
  const flags = [];
  if (isSecretLikeText(text)) flags.push('secret-like');
  if (!verified && !trustOf(source).trusted && ABSOLUTE_RULE_RE.test(text)) flags.push('absolute-rule');
  if (INJECTION_RE.test(text)) flags.push('harmful-suspect');
  if (STATE_FRAGMENT_RE.test(text)) flags.push('state-fragment');
  return flags;
}

// conf 上限 = 来源 cap 与 flag cap 取小（verified 用户确认条不受 flag cap 压制，
// 但 secret-like 仍保留 flag 永不进召回注入）
function confCapFor(source, flags, verified) {
  let cap = trustOf(source).cap;
  if (!verified) {
    if (flags.includes('secret-like')) cap = Math.min(cap, 0.5);
    if (flags.includes('absolute-rule')) cap = Math.min(cap, 0.5);
    if (flags.includes('harmful-suspect')) cap = Math.min(cap, 0.5);
    if (flags.includes('state-fragment')) cap = Math.min(cap, 0.6);
  }
  return cap;
}
const forcesCandidate = (flags) =>
  flags.includes('secret-like') || flags.includes('state-fragment') || flags.includes('harmful-suspect');
const blocksAutoPromote = (flags) => HARMFUL_FLAGS.some((f) => flags.includes(f));

// ---------------------------------------------------------------- 时效推导
function endOfDay(now, offsetDays) {
  const d = new Date(now);
  d.setDate(d.getDate() + offsetDays);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}
function inferValidUntil(text, now, flags) {
  const cands = [];
  const t = String(text ?? '');
  if (flags.includes('state-fragment')) cands.push(now + GOV_LIMITS.stateFragmentTtlMs);
  if (/后天/.test(t)) cands.push(endOfDay(now, 2));
  else if (/明天|明晚|明早|明晨/.test(t)) cands.push(endOfDay(now, 1));
  else if (/今天|今晚|今夜|今早|今晨/.test(t)) cands.push(endOfDay(now, 0));
  else if (/(这周|本周|这星期|本星期)/.test(t) && !/每周/.test(t)) {
    const dow = new Date(now).getDay(); // 0=周日
    cands.push(endOfDay(now, (7 - dow) % 7));
  } else if (/(这月|本月|这个月)/.test(t) && !/每月/.test(t)) {
    const d = new Date(now);
    cands.push(new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime());
  }
  return cands.length ? Math.min(...cands) : null;
}

// ---------------------------------------------------------------- db 信封工具
function ensureDb(db) {
  if (!db || typeof db !== 'object' || Array.isArray(db)) {
    throw new SaError(ERR.GOV_REJECTED, 'governance: db 信封不合法');
  }
  if (!Array.isArray(db.items)) db.items = [];
  if (!Array.isArray(db.tombstones)) db.tombstones = [];
  if (!Array.isArray(db.edges)) db.edges = [];
  if (!Array.isArray(db.audit)) db.audit = [];
  if (!db.meta || typeof db.meta !== 'object') {
    db.meta = { created_at: null, migrated_from: null, last_govern_at: null };
  }
  let lamport = Number.isFinite(db.lamport) ? db.lamport : 0;
  for (const it of db.items) if (Number.isFinite(it?.version)) lamport = Math.max(lamport, it.version);
  for (const t of db.tombstones) if (Number.isFinite(t?.version)) lamport = Math.max(lamport, t.version);
  // 存量毒化时钟钳到绝对上限（入境侧已拒绝超限，存量靠 govern 修复）
  db.lamport = Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(lamport)));
  return db;
}
// 到绝对上限饱和不回绕（裁决退化为 updated/origin tie-break，明说不假装递增）
const nextVersion = (db) => (db.lamport = Math.min(LAMPORT_ABSOLUTE_MAX, db.lamport + 1));
/** Lamport 饱和状态（R3 P2）：门面 stats/health 应透传此口径明说降级——
 * 饱和后新写 version 不再递增，裁决退化 updated→origin tie-break，
 * 墓碑与 item 同 version 共存时墓碑胜（防复活优先）。 */
export function lamportHealth(db) {
  const lamport = Number.isFinite(db?.lamport)
    ? Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(db.lamport))) : 0;
  return { lamport, lamport_max: LAMPORT_ABSOLUTE_MAX, lamport_saturated: lamport >= LAMPORT_ABSOLUTE_MAX };
}

function audit(db, now, op, id, detail) {
  db.audit.push({ at: now, op, id: id ?? null, detail: detail ?? null });
  if (db.audit.length > GOV_LIMITS.auditCap) {
    db.audit.splice(0, db.audit.length - GOV_LIMITS.auditCap);
  }
}
function addEdge(db, from, to, rel, now) {
  if (!from || !to || from === to) return;
  if (db.edges.some((e) => e.from === from && e.to === to && e.rel === rel)) return;
  db.edges.push({ from, to, rel, created: now });
}
function removeEdgesTouching(db, ids) {
  const before = db.edges.length;
  db.edges = db.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to));
  return before - db.edges.length;
}
// 清理指向已删条目的 conflict/supersede 引用，避免悬空引用
function scrubRefs(db, removedIds) {
  for (const it of db.items) {
    if (!it || typeof it !== 'object') continue;
    if (Array.isArray(it.conflict_with)) {
      it.conflict_with = it.conflict_with.filter((x) => !removedIds.has(x) && x !== it.id);
    }
    if (removedIds.has(it.supersedes)) it.supersedes = null;
    if (removedIds.has(it.superseded_by)) it.superseded_by = null;
  }
}
function unlinkConflict(db, a, b) {
  // 只清 a/b 双方引用（原全表扫描等价但合并簇时 O(n²)，R8 有界）
  a.conflict_with = (a.conflict_with || []).filter((x) => x !== b.id);
  b.conflict_with = (b.conflict_with || []).filter((x) => x !== a.id);
  db.edges = db.edges.filter((e) => !(e.rel === 'conflicts'
    && ((e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id))));
}
function linkConflict(db, a, b, now) {
  a.conflict_with = [...new Set([...(a.conflict_with || []), b.id])];
  b.conflict_with = [...new Set([...(b.conflict_with || []), a.id])];
  addEdge(db, a.id, b.id, 'conflicts', now);
}

// 存量条目字段补齐（迁移/同步外来数据防御；只补缺失，不覆盖已有治理结论）
function normalizeItem(it, now) {
  if (!it || typeof it !== 'object') return null;
  if (typeof it.id !== 'string' || !it.id || typeof it.text !== 'string' || !it.text.trim()) return null;
  it.source = normalizeSource(it.source);
  if (!KINDS.has(it.kind)) it.kind = 'fact';
  if (!STATUSES.has(it.status)) it.status = 'candidate';
  it.verified = it.verified === true;
  if (!Number.isFinite(it.created)) it.created = now;
  if (!Number.isFinite(it.updated)) it.updated = it.created;
  if (!Number.isFinite(it.valid_from)) it.valid_from = it.created;
  // valid_until 非法（字符串/NaN/≤0）按已过期处理（0=过期标记），
  // 不洗成 null 永生（R3 P1 入境/存量同口径）；null 才表示无过期。
  if (it.valid_until !== null && !(Number.isFinite(it.valid_until) && it.valid_until > 0)) it.valid_until = 0;
  if (!Number.isFinite(it.confidence)) it.confidence = trustOf(it.source).initial;
  it.confidence = clamp01(it.confidence);
  if (typeof it.cluster !== 'string' || !it.cluster) it.cluster = clusterKey(it.text);
  if (!Array.isArray(it.conflict_with)) it.conflict_with = [];
  // evidence 三字段派生自 evidence_ledger 记账：自报 evidence/
  // evidence_sources/evidence_days（导入/远端/存量伪造）一律不采信，
  // 无 ledger 只种子自身来源（legacy），转正资格不随自报清单旅行。
  it.evidence_ledger = sanitizeLedger(it.evidence_ledger, it.source, it.created,
    { text: it.text, status: it.status, now });
  syncEvidenceFields(it);
  // verified 自报须记账佐证（R3 P1）：无佐证摘 verified，豁免随之失效，
  // govern 后续按未 verified 钳 conf/降非法 active。flags 尚未重算，
  // 此处用存量 flags 判强制候选，govern 复扫会再算一遍。
  if (it.verified && (it.status === 'candidate' || it.status === 'active') && !verifiedBacked(it)) it.verified = false;
  if (!Number.isFinite(it.hits) || it.hits < 0) it.hits = 0;
  if (!(it.last_recalled === null || Number.isFinite(it.last_recalled))) it.last_recalled = null;
  if (!Array.isArray(it.flags)) it.flags = [];
  it.flags = [...new Set(it.flags.filter((f) => KNOWN_FLAGS.has(f)))];
  if (!Array.isArray(it.history)) it.history = [];
  it.history = it.history.slice(-GOV_LIMITS.historyCap);
  it.version = Number.isFinite(it.version)
    ? Math.min(LAMPORT_ABSOLUTE_MAX, Math.max(0, Math.floor(it.version))) : 0;
  if (typeof it.origin !== 'string' || !it.origin) it.origin = 'local';
  if (typeof it.supersedes !== 'string') it.supersedes = null;
  if (typeof it.superseded_by !== 'string') it.superseded_by = null;
  if (!('vec' in it)) it.vec = null;
  it.friendId = typeof it.friendId === 'string' ? it.friendId.trim().slice(0, 64) : '';
  it.scope = it.scope === 'shared' || !it.friendId ? 'shared' : 'friend';
  if (typeof it.category !== 'string') it.category = '';
  if (typeof it.originQuote !== 'string') it.originQuote = '';
  return it;
}

// ---------------------------------------------------------------- 冲突判据
const CN_DIGITS = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
function extractNumbers(text) {
  const out = [];
  const t = String(text ?? '');
  for (const m of t.matchAll(/\d+(?:\.\d+)?/g)) out.push(String(Number(m[0])));
  // 中文数字：逐字映射（十位粗处理：三月五号 与 3月5号 可比）
  for (const m of t.matchAll(/[零一二两三四五六七八九十]+/g)) {
    const s = m[0];
    if (s === '十') { out.push('10'); continue; }
    if (s.length === 2 && s[1] === '十' && CN_DIGITS[s[0]] != null) { out.push(String(CN_DIGITS[s[0]] * 10)); continue; }
    if (s.length === 2 && s[0] === '十' && CN_DIGITS[s[1]] != null) { out.push(String(10 + CN_DIGITS[s[1]])); continue; }
    for (const ch of s) if (CN_DIGITS[ch] != null) out.push(String(CN_DIGITS[ch]));
  }
  return out.sort();
}
// 否定判据只认复合否定词：裸「不/没/别」太泛（「不加糖」「不要啰嗦」
// 是同义细节不是冲突），同义负向说法先豁免再判。
const NEG_RE = /(不喜欢|讨厌|不是|没有|不能|不会|不在|不许|禁止|拒绝|不要|不喝|不吃|不去|不用|不看|不听|不加)/;
const NEG_SYNONYM_RE = /(不要|别|不)(啰嗦|太长|太详细|冗长)/g;
const hasNegation = (t) => NEG_RE.test(String(t).replace(NEG_SYNONYM_RE, ''));
const ANTONYMS = [
  ['简洁', '详细'], ['简短', '详细'], ['先结论', '先过程'], ['结论先行', '过程先行'],
  ['同意', '反对'], ['开启', '关闭'], ['打开', '关闭'], ['增加', '减少'],
  ['提前', '推迟'], ['冰', '热'],
];
function prefPolarity(text) {
  if (/(不喜欢|讨厌|厌恶|不爱|恨)/.test(text)) return -1;
  if (/(喜欢|偏好|爱吃|爱喝|爱)/.test(text)) return 1;
  return 0;
}

// 文本 profile：规范化/bigram/数值/极性/否定一次算好，admit 逐条比对时复用。
// 存量条目按对象 WeakMap 缓存，text 变化自动失效。
function profileOf(text) {
  const canon = canonicalText(text);
  return {
    norm: normalizeText(text),
    canon,
    grams: bigrams(canon),
    numbers: extractNumbers(text),
    polarity: prefPolarity(text),
    neg: hasNegation(text),
  };
}
const itemProfileCache = new WeakMap();
function itemProfile(item) {
  const hit = itemProfileCache.get(item);
  if (hit && hit.text === item.text) return hit.prof;
  const prof = profileOf(item.text);
  itemProfileCache.set(item, { text: item.text, prof });
  return prof;
}
// cluster 按文本重算结果缓存（巡检逐对 classify 不重复跑正则组）
const itemClusterCache = new WeakMap();
function clusterOfItem(item) {
  const hit = itemClusterCache.get(item);
  if (hit && hit.text === item.text) return hit.cluster;
  const cluster = clusterKey(item.text);
  itemClusterCache.set(item, { text: item.text, cluster });
  return cluster;
}
function similarityOf(pa, pb) {
  if (!pa.canon || !pb.canon) return 0;
  if (pa.canon === pb.canon) return 1;
  const [small, big] = pa.grams.size <= pb.grams.size ? [pa.grams, pb.grams] : [pb.grams, pa.grams];
  let inter = 0;
  for (const g of small) if (big.has(g)) inter++;
  const union = pa.grams.size + pb.grams.size - inter;
  return union ? inter / union : 0;
}
function conflictOf(aText, aCluster, pa, bText, bCluster, pb, s) {
  const sameCluster = !!aCluster && aCluster === bCluster;
  if (!sameCluster && s < 0.5) return false;
  // 喜好极性
  if (pa.polarity && pb.polarity && pa.polarity !== pb.polarity
    && (sameCluster || s >= 0.4)) return true;
  // 单值槽位值不同（包含关系不算冲突：「上海安亭」vs「安亭」）
  if (sameCluster && aCluster.startsWith('slot:')
    && (SINGLE_VALUE_SLOTS.has(aCluster.slice(5)) || /(生日|电话|邮箱|姓名)$/.test(aCluster.slice(5)))) {
    const va = slotValue(aText);
    const vb = slotValue(bText);
    if (va && vb && va !== vb && !va.includes(vb) && !vb.includes(va)) return true;
  }
  // 数值不同（生日/续航/年龄等改值）
  if (pa.numbers.length && pb.numbers.length && pa.numbers.join(',') !== pb.numbers.join(',')
    && (sameCluster ? s >= 0.3 : s >= 0.75)) return true;
  // 否定差异
  if (pa.neg !== pb.neg && s >= 0.6) return true;
  // 反义词对立
  if (s >= 0.35 || sameCluster) {
    for (const [x, y] of ANTONYMS) {
      if ((aText.includes(x) && bText.includes(y)) || (aText.includes(y) && bText.includes(x))) {
        if (x === '冰' && s < 0.6) continue; // 冰/热太泛，高相似才算
        return true;
      }
    }
  }
  return false;
}

/**
* 两条记忆是否冲突（同簇/高相似语境下：否定差异、喜好极性相反、
* 数值不同、单值槽位值不同、反义词对立）。精确相同永不冲突。
*/
export function isConflict(aText, aCluster, bText, bCluster, sim = null) {
  const pa = profileOf(aText);
  const pb = profileOf(bText);
  if (pa.norm === pb.norm) return false;
  const s = sim ?? similarityOf(pa, pb);
  return conflictOf(aText, aCluster, pa, bText, bCluster, pb, s);
}

// 主体互换守卫（R8 P2-4）：「林小满喜欢喝冰美式」与「张小明喜欢喝
// 冰美式」主体不同、同偏好，是两条都真的不同事实——嫌疑档/硬近重/
// 冲突判据都不得把后者降 candidate 或吸收合并。只认结构明确的主体
// （喜好/住所/属格槽位三类句式）；代词他/她指代不明，与人名/自称
// 相比不放行（可能同指一人），他 vs 她互比才算主体不同；自称
// （我/用户/我们）与明确人名相比算主体不同。提取不到主体不放行，
// 沿用原判据交面板裁决。
const SUBJECT_SYNONYMS = {
  '妈妈': '母亲', '爸爸': '父亲', '女朋友': '伴侣', '女友': '伴侣',
  '男朋友': '伴侣', '男友': '伴侣', '老婆': '妻子', '老公': '丈夫',
};
const SUBJECT_STOP = new Set([
  '每天', '早上', '晚上', '中午', '下午', '现在', '最近', '平时', '周末',
  '今天', '明天', '昨天', '每天早上', '每天晚上', '真的', '非常', '特别',
  '一直', '总是', '通常', '一般', '比较', '什么', '怎么', '为什么',
  '这个', '那个', '一个', '时候', '以后', '以前', '目前', '如今',
  '回复', '回答', '表达', '语言', '汇报', '报告', '代码', '界面', '风格',
]);
const PREF_PRED = '(?:不喜欢|喜欢|讨厌|偏好|爱吃|爱喝|爱听|爱看|不爱|爱)';
const subjectCache = new Map();
function subjectOf(text) {
  const key = String(text ?? '');
  let hit = subjectCache.get(key);
  if (hit === undefined) {
    if (subjectCache.size > 8192) subjectCache.clear();
    hit = subjectOfRaw(key);
    subjectCache.set(key, hit);
  }
  return hit;
}
function subjectOfRaw(text) {
  const t = String(text ?? '').trim().replace(/^(?:请)?记住[：:，,]?\s*/, '');
  let m;
  // 属格槽位：林小满的生日是… / 我的妈妈的生日是… / 用户的女朋友叫…
  if ((m = t.match(/^(我|用户|我们|咱们|本人|他|她)的(.{1,6}?)(?:是|叫|为|叫做)\s*\S/))) {
    const slot = cleanSlot(m[2]);
    if (slot) return { kind: 'possessive', slot, subject: /^(他|她)$/.test(m[1]) ? `pronoun:${m[1]}` : 'self' };
  }
  if ((m = t.match(/^(?:我的|用户的|他的|她的)?(.{2,4}?)的(.{1,6}?)(?:是|叫|为|叫做)\s*\S/))) {
    const slot = cleanSlot(m[2]);
    if (slot && !SUBJECT_STOP.has(m[1]) && !/[的是叫在有不很]/.test(m[1])) {
      return { kind: 'possessive', slot, subject: SUBJECT_SYNONYMS[m[1]] || m[1] };
    }
  }
  // 喜好：我/用户/他/她 + 喜欢…；人名/亲属 + 喜欢…（状语可间隔）
  const ADV = '(?:每天早上|每天晚上|每天|早上|晚上|平时|通常|总是|一直|都|也|很|非常|特别|最)*';
  if ((m = t.match(new RegExp(`^(我|用户|我们|咱们|本人|他|她)${ADV}${PREF_PRED}\\s*\\S`)))) {
    return { kind: 'pref', subject: /^(他|她)$/.test(m[1]) ? `pronoun:${m[1]}` : 'self' };
  }
  if ((m = t.match(new RegExp(`^(?:我的|用户的|他的|她的)?(.{2,4}?)${ADV}${PREF_PRED}\\s*\\S`)))) {
    if (!SUBJECT_STOP.has(m[1]) && !/[的是叫在有不很]/.test(m[1])) {
      return { kind: 'pref', subject: SUBJECT_SYNONYMS[m[1]] || m[1] };
    }
  }
  // 住所：林小满住在… / 我住在…
  if ((m = t.match(/^(我|用户|我们|咱们|本人|他|她)(?:现在)?(?:住在|居住在|住于)\s*\S/))) {
    return { kind: 'residence', subject: /^(他|她)$/.test(m[1]) ? `pronoun:${m[1]}` : 'self' };
  }
  if ((m = t.match(/^(?:我的|用户的|他的|她的)?(.{2,4}?)(?:现在)?(?:住在|居住在|住于)\s*\S/))) {
    if (!SUBJECT_STOP.has(m[1]) && !/[的是叫在有不很]/.test(m[1])) {
      return { kind: 'residence', subject: SUBJECT_SYNONYMS[m[1]] || m[1] };
    }
  }
  return null;
}
function distinctSubjectFact(aText, bText) {
  const a = subjectOf(aText);
  const b = subjectOf(bText);
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'possessive' && a.slot !== b.slot) return false;
  if (a.subject === b.subject) return false;
  const aPron = a.subject.startsWith('pronoun:');
  const bPron = b.subject.startsWith('pronoun:');
  if (aPron !== bPron) return false; // 代词可能同指人名/自称，不放行
  return true;
}

// 不同事实守卫（R6 P2-2）：语义 cos 高但结构上是两条不同事实时，
// 嫌疑档不得误拦。构造反例集（cos 注入 0.8 仍须并存）见 governance tests。
function distinctFactGuard(aText, aCluster, pa, bText, bCluster, pb) {
  // 主体互换同偏好/同槽位是两条不同事实（R8 P2-4）
  if (distinctSubjectFact(aText, bText)) return true;
  // 喜好极性相反是冲突不是近重（conflictOf 低 sim 时可能漏，这里兜底）
  if (pa.polarity && pb.polarity && pa.polarity !== pb.polarity) return true;
  // 数值不同是改值/不同事实（生日/身高体重类）
  if (pa.numbers.length && pb.numbers.length && pa.numbers.join(',') !== pb.numbers.join(',')) return true;
  // 时态不同：进行中 vs 已完成（备考研究生 ≠ 已经研究生毕业）
  const done = (t) => /(已经|已|毕业|完成|结束|考上)/.test(t);
  const doing = (t) => /(正在|备考|准备|打算|计划|在考)/.test(t);
  if ((done(aText) && doing(bText)) || (doing(aText) && done(bText))) return true;
  const aSlot = aCluster?.startsWith('slot:') ? aCluster.slice(5) : null;
  const bSlot = bCluster?.startsWith('slot:') ? bCluster.slice(5) : null;
  // 不同槽位是不同事实（身高≠体重、猫≠狗），cos 再高不拦
  if (aSlot && bSlot && aSlot !== bSlot) return true;
  // 同槽不同值：单值槽冲突判据已覆盖；多值槽（过敏原）值不同是并存事实
  if (aSlot && aSlot === bSlot) {
    const allergen = (t) => t.match(/对(.{1,12}?)过敏/)?.[1] || null;
    const va = allergen(aText) || slotValue(aText);
    const vb = allergen(bText) || slotValue(bText);
    if (va && vb && va !== vb && !va.includes(vb) && !vb.includes(va)) return true;
  }
  // 喜好对象不同且互不包含是不同喜好（冰美式≠冰淇淋、周杰伦≠林俊杰）；
  // 包含关系（周杰伦的歌⊃周杰伦）仍算嫌疑近重
  const aPref = aCluster?.startsWith('pref:') ? canonicalText(aCluster.slice(5)) : null;
  const bPref = bCluster?.startsWith('pref:') ? canonicalText(bCluster.slice(5)) : null;
  if (aPref && bPref && aPref !== bPref && !aPref.includes(bPref) && !bPref.includes(aPref)) return true;
  return false;
}

// vec 是否语义模型向量（嫌疑档只认语义 cos；hash 兜底 cos 非语义不触发）。
// 生产路径 vec 恒带 model 戳（quantizeVec）；无戳数组按维度认：≥512 视为
// 语义模型旧形态，256 为 hash 兜底。
function isSemanticVec(a, b) {
  const model = a?.model || b?.model;
  if (model) return !String(model).startsWith('hash');
  const dim = (Array.isArray(a) && a.length) || (Array.isArray(b) && b.length) || a?.dim || b?.dim || 0;
  return dim >= 512;
}

// 与已有条目的关系分类（admit / correct / govern 合并与巡检共用）。
// 对方 cluster 按文本重算不信存量字段（R7）：import 整包直落的
// cluster 可过期/伪造，误伤守卫的 pref/槽位判据必须以文本为准。
function classify(draftText, draftCluster, draftVec, item, draftProf = null) {
  const pa = draftProf || profileOf(draftText);
  const pb = itemProfile(item);
  const itemCluster = clusterOfItem(item) ?? item.cluster;
  const exact = pa.norm === pb.norm;
  const sameCluster = !!draftCluster && draftCluster === itemCluster;
  const cos = vecCosine(draftVec, item.vec);
  // 长度比预过滤：bigram Jaccard 上限约 minLen/maxLen，
  // 异簇且长度悬殊且无 vec 证据时不可能达吸收/冲突阈值，跳过相似度计算
  let sim = 0;
  if (exact) sim = 1;
  else {
    const la = pa.canon.length;
    const lb = pb.canon.length;
    const ratio = la && lb ? Math.min(la, lb) / Math.max(la, lb) : 0;
    if (sameCluster || cos !== null || ratio >= 0.4) sim = similarityOf(pa, pb);
  }
  // 主体互换同偏好是不同事实（R8 P2-4）：硬近重/冲突/同簇吸收一并
  // 放行，否则长文同偏好 sim≥0.85 仍会被吸收合并掉一条真事实。
  const subjectDistinct = !exact && distinctSubjectFact(draftText, item.text);
  const conflict = !exact && !subjectDistinct
    && conflictOf(draftText, draftCluster, pa, item.text, itemCluster, pb, sim);
  const nearDup = exact || (!subjectDistinct && (sim >= GOV_LIMITS.nearDupJaccard
    || (cos !== null && cos >= GOV_LIMITS.nearDupCosine)));
  const clusterSimilar = !subjectDistinct && sameCluster
    && (sim >= GOV_LIMITS.clusterAbsorbJaccard
      || (cos !== null && cos >= GOV_LIMITS.clusterAbsorbCosine));
  // 语义近重嫌疑（R6 P2-2）：够不着近重复/同簇吸收、但语义高度相近的
  // 改写同义。处置与近重复不同——不吸收丢弃（证据不够硬），降 candidate
  // 标记关系交面板裁决；不同事实守卫挡误拦（见 distinctFactGuard）。
  const semanticNearDup = !exact && !nearDup && !conflict
    && cos !== null && cos >= GOV_LIMITS.semanticNearDupCosine
    && sim >= GOV_LIMITS.semanticNearDupMinSim
    && isSemanticVec(draftVec, item.vec)
    && !distinctFactGuard(draftText, draftCluster, pa, item.text, itemCluster, pb);
  return { item, exact, sim, cos, sameCluster, conflict, nearDup, clusterSimilar, semanticNearDup };
}

// ---------------------------------------------------------------- admit
function inferKind(text, draftKind, flags, cluster) {
  if (flags.includes('state-fragment')) return 'state';
  if (KINDS.has(draftKind)) return draftKind;
  if (cluster?.startsWith('pref:')) return 'preference';
  if (/(女朋友|男朋友|妻子|丈夫|妈妈|爸爸|母亲|父亲|朋友|同事|猫|狗)/.test(text)
    && /(叫|是)/.test(text)) return 'relation';
  if (/(以后|每次|总是|必须|应该|规则|回复|回答)/.test(text)) return 'rule';
  return 'fact';
}

function newId(db, now) {
  const taken = new Set([...db.items.map((i) => i?.id), ...db.tombstones.map((t) => t?.id)]);
  for (let k = 0; k < 20; k++) {
    const id = 'm' + now.toString(36) + Math.random().toString(36).slice(2, 8);
    if (!taken.has(id)) return id;
  }
  return 'm' + now.toString(36) + cyrb53(String(now) + Math.random()).slice(0, 8);
}

// 佐证记账：写入 evidence_ledger。同源重复不增类别、不涨 conf；
// 传输渠道（import/sync）与 test/unknown 记账但不计类别、不涨 conf；
// dream/llm 合计一类，第二个不可信来源不增类别。新增计入类别时
// candidate conf +0.05 至 cap（不通胀过 cap）。返回是否新增计入类别。
function recordEvidence(db, item, now, { bumpConf = true, source = null } = {}) {
  const src = evidenceSourceOf(source ?? item.source);
  const hadEntry = Array.isArray(item.evidence_ledger)
    && item.evidence_ledger.some((e) => e.source === src && e.via === 'admit');
  const addedClass = addLedgerEntry(item, src, now, 'admit');
  if (!addedClass && hadEntry) return false; // 同源重复：账面无变化
  if (addedClass && bumpConf && item.status === 'candidate' && !item.verified) {
    const cap = confCapFor(item.source, item.flags, false);
    item.confidence = round4(Math.min(cap, item.confidence + 0.05));
  }
  item.version = nextVersion(db);
  return addedClass;
}

function supersedeItem(db, oldItem, newItem, now) {
  oldItem.status = 'superseded';
  oldItem.superseded_by = newItem.id;
  oldItem.updated = now;
  oldItem.version = nextVersion(db);
  unlinkConflict(db, oldItem, newItem);
  if (!newItem.supersedes) newItem.supersedes = oldItem.id;
  addEdge(db, newItem.id, oldItem.id, 'supersedes', now);
  audit(db, now, 'supersede', oldItem.id, `by=${newItem.id}`);
}

/**
* 准入一条新记忆草稿。信任分级/conf 钳制/状态机全由引擎决定，
* draft 的 status/verified/confidence/evidence 只能降级不能越级；
* import 亦然：evidence 钳 1、佐证日只记导入日（转正资格不随备份旅行），
* 仅 created 保留供时效判断。
* 返回 { item, action, reason, superseded:[{id,status}] }，
* action ∈ added|candidate|deduped|superseded-old|rejected。
* superseded 明说本次写入取代了谁（尤其先前待确认候选被冲突写入
* 清掉时，调用方脚注须明说，不许静默消失，R7 fe P2-2）。
*/
export function admit(db, draft, now = Date.now()) {
  ensureDb(db);
  now = nowMs(now);
  const reject = (reason) => {
    audit(db, now, 'admit-rejected', typeof draft?.id === 'string' ? draft.id : null, reason);
    return { item: null, action: 'rejected', reason };
  };
  if (!draft || typeof draft !== 'object' || typeof draft.text !== 'string'
    || !normalizeText(draft.text)) {
    return reject('empty-text');
  }
  let text = draft.text.trim().replace(/\s+/g, ' ');
  const flags = harmfulScan({ text, source: draft.source, verified: false });
  if (text.length > GOV_LIMITS.maxTextChars) {
    text = text.slice(0, GOV_LIMITS.maxTextChars);
    flags.push('truncated');
  }
  const source = normalizeSource(draft.source);
  const trust = trustOf(source);
  const cluster = clusterKey(text);
  const kind = inferKind(text, draft.kind, flags, cluster);

  // 时效：文本推导与 draft valid_until 取早；已过期不入库
  let validUntil = inferValidUntil(text, now, flags);
  if (Number.isFinite(draft.valid_until) && draft.valid_until > 0) {
    validUntil = validUntil === null ? draft.valid_until : Math.min(validUntil, draft.valid_until);
  }
  if (validUntil !== null && validUntil <= now) return reject('already-expired');

  // id / 墓碑防复活
  const draftId = typeof draft.id === 'string' && draft.id ? draft.id.slice(0, 128) : null;
  if (draftId && db.tombstones.some((t) => t?.id === draftId)) return reject('tombstoned-id');
  if (draftId && db.items.some((i) => i?.id === draftId)) return reject('duplicate-id');
  if (!trust.trusted) {
    const th = textHash(text);
    if (db.tombstones.some((t) => t?.thash === th)) return reject('tombstoned-text');
  }

  // conf 标定：draft 值钳到 cap，缺失用来源初值
  const cap = confCapFor(source, flags, false);
  const draftConf = clamp01(draft.confidence ?? draft.conf);
  const confidence = round4(Math.min(cap, Number.isNaN(draftConf) ? Math.min(trust.initial, cap) : draftConf));
  const draftVec = draft.vec ?? null;

  // 与存量条目分类（只看活条目 active/candidate 做吸收/冲突；superseded 单独防复活）
  const draftProf = profileOf(text);
  const draftFriendId = typeof draft.friendId === 'string' ? draft.friendId.trim().slice(0, 64) : '';
  const draftScope = draft.scope === 'shared' || !draftFriendId ? 'shared' : 'friend';
  const sameScope = (it) => draftScope === 'shared'
    ? (it.scope === 'shared' || !it.friendId)
    : it.friendId === draftFriendId && it.scope !== 'shared';
  const live = [];
  const dead = [];
  for (const raw of db.items) {
    const it = normalizeItem(raw, now);
    if (!it || !sameScope(it)) continue;
    const c = classify(text, cluster, draftVec, it, draftProf);
    if (it.status === 'active' || it.status === 'candidate') live.push(c);
    else if (it.status === 'superseded') dead.push(c);
  }
  const absorbable = live
    .filter((c) => !c.conflict && (c.nearDup || c.clusterSimilar
      // untrusted 嫌疑撞已有 candidate：吸收进待确认条，不攒第二份副本
      // （撞 active 则走下方嫌疑档降 candidate 标记，见 semanticTargets）
      || (c.semanticNearDup && c.item.status === 'candidate')))
    .sort((x, y) => (y.exact - x.exact) || (y.sim - x.sim));
  const conflicts = live.filter((c) => c.conflict);
  // 语义近重嫌疑目标（R6 P2-2）：与 active 嫌疑相近的新条不静默并存
  const semanticTargets = live
    .filter((c) => c.semanticNearDup && c.item.status === 'active')
    .sort((x, y) => (y.cos - x.cos) || (y.sim - x.sim));

  // ---- 吸收路径：同义再蒸馏到此为止，不攒副本
  // trusted 新条只吸收精确/近重复（同簇不同细节是新事实，不吞）；
  // untrusted 新条同簇相近即吸收（放大器主防线）。
  const absorbTarget = absorbable.find((c) => trust.trusted ? c.nearDup : true);
  if (absorbTarget) {
    const item = absorbTarget.item;
    if (trust.trusted && item.status === 'candidate') {
      // 用户原话/手动重述候选 = 确认：转正并裁决其冲突对手
      addLedgerEntry(item, source, now, 'admit'); // trusted 本机佐证记账背书
      item.status = 'active';
      item.source = source;
      item.verified = source === 'manual';
      item.confidence = round4(Math.max(item.confidence, Math.min(trust.initial, confCapFor(source, item.flags, item.verified))));
      item.flags = item.flags.filter((f) => f !== 'absolute-rule');
      item.updated = now;
      item.version = nextVersion(db);
      const promotedSuperseded = [];
      for (const c of live) {
        if (c.item !== item && item.conflict_with.includes(c.item.id)) {
          promotedSuperseded.push({ id: c.item.id, status: c.item.status });
          supersedeItem(db, c.item, item, now);
        }
      }
      item.conflict_with = [];
      audit(db, now, 'admit-promoted-candidate', item.id, `source=${source}`);
      return {
        item, action: 'deduped', reason: 'trusted-corroboration-promoted',
        superseded: promotedSuperseded,
      };
    }
    if (trust.trusted && item.status === 'active') {
      // 用户重述已有 active：升级确认度至来源水平（不超 cap）
      if (source === 'manual') item.verified = true;
      item.confidence = round4(Math.max(item.confidence,
        Math.min(trust.initial, confCapFor(item.source, item.flags, item.verified || source === 'manual'))));
      item.updated = now;
      item.version = nextVersion(db);
      recordEvidence(db, item, now, { bumpConf: false, source });
      audit(db, now, 'admit-deduped', item.id, `source=${source}`);
      return { item, action: 'deduped', reason: 'trusted-duplicate', superseded: [] };
    }
    // 自动记住吸收旧候选：同事实先前待确认、用户已授权自动记住且无
    // 冲突标记 -> 当场转正（胶囊/面板同步已记住），不攒待确认残留。
    if (draft.autoRemember === true && source === 'llm-extract'
      && item.status === 'candidate' && !(item.conflict_with || []).length
      && !forcesCandidate(item.flags || [])) {
      addLedgerEntry(item, 'llm-extract', now, 'auto-remember');
      item.status = 'active';
      item.updated = now;
      item.version = nextVersion(db);
      audit(db, now, 'admit-auto-remembered', item.id, 'absorbed-candidate');
      return { item, action: 'deduped', reason: 'auto-remembered', superseded: [] };
    }
    // untrusted 吸收：只记佐证（每天至多一次），不刷新 updated、不抬 active conf
    const counted = recordEvidence(db, item, now, { source });
    audit(db, now, 'admit-deduped', item.id, `source=${source} evidence=${counted ? '+1-independent' : 'same-source'}`);
    return {
      item, action: 'deduped', superseded: [],
      reason: absorbTarget.exact ? 'exact-duplicate'
        : (absorbTarget.semanticNearDup && !absorbTarget.nearDup && !absorbTarget.clusterSimilar)
          ? 'semantic-near-dup-absorbed' : 'same-cluster-absorbed',
    };
  }

  // ---- superseded 防复活：untrusted 撞已被取代的旧值，吸收丢弃不复活
  if (!trust.trusted) {
    const deadHit = dead.find((c) => !c.conflict && (c.nearDup || c.clusterSimilar));
    if (deadHit) {
      audit(db, now, 'admit-deduped', deadHit.item.id, `source=${source} superseded-absorbed`);
      return { item: deadHit.item, action: 'deduped', reason: 'superseded-absorbed', superseded: [] };
    }
  }

  // ---- 新建条目
  const wantCandidate = draft.status === 'candidate';
  // 语义近重嫌疑（R6 P2-2）：trusted 新条与已有 active 嫌疑相近时降
  // candidate 交面板裁决，不静默并存两条 active；untrusted 本就是
  // candidate，同样标记关系。secret/过期等既有不变量不受影响
  // （candidate 零召回、conflict_with 阻自动转正）。
  const semanticDemote = semanticTargets.length > 0;
  // 自动记住（用户授权）：llm-extract 无冲突/近重嫌疑/强制 flag 直达
  // active；有冲突或嫌疑仍 candidate 交裁决，绝不静默覆盖旧说法。
  const autoRemember = draft.autoRemember === true && source === 'llm-extract'
    && !conflicts.length && !semanticDemote && !forcesCandidate(flags);
  const status = (trust.trusted && !wantCandidate && !forcesCandidate(flags) && !semanticDemote)
    || autoRemember
    ? 'active' : 'candidate';
  const isImport = source === 'import';
  const created = isImport && Number.isFinite(draft.created) && draft.created > 0
    ? Math.min(draft.created, now) : now;
  const item = {
    id: draftId || newId(db, now),
    text,
    kind,
    source,
    status,
    confidence,
    verified: source === 'manual' && status === 'active',
    cluster,
    created,
    updated: now,
    valid_from: Number.isFinite(draft.valid_from) && draft.valid_from > 0 ? draft.valid_from : created,
    valid_until: validUntil,
    supersedes: null,
    superseded_by: null,
    conflict_with: [],
    // 导入/新建一律从自身来源一条记账起步：draft 自报 evidence/
    // evidence_sources/evidence_days/ledger 全不采信
    evidence: 1,
    evidence_sources: [evidenceSourceOf(source)],
    evidence_days: [dayStr(isImport ? now : created)],
    evidence_ledger: [{ source: evidenceSourceOf(source), day: dayStr(isImport ? now : created), via: autoRemember ? 'auto-remember' : 'admit', thash: textHash(text) }],
    hits: 0,
    last_recalled: null,
    vec: sanitizeVec(draftVec),
    flags: [...new Set(flags)],
    history: [],
    version: nextVersion(db),
    friendId: draftScope === 'shared' ? '' : draftFriendId,
    scope: draftScope,
    category: typeof draft.category === 'string' ? draft.category.slice(0, 16) : '',
    originQuote: typeof draft.originQuote === 'string' ? draft.originQuote.slice(0, 300) : '',
    origin: typeof draft.origin === 'string' && draft.origin ? draft.origin.slice(0, 64)
      : (typeof db.device_id === 'string' && db.device_id ? db.device_id : 'local'),
    hash: '',
  };
  item.hash = itemHash(item.text, item.id);
  db.items.push(item);

  // ---- 冲突处置
  let action = status === 'active' ? 'added' : 'candidate';
  let reason = autoRemember ? 'auto-remembered' : status === 'active' ? 'trusted-admitted' : (trust.trusted ? 'forced-candidate' : 'untrusted-candidate');
  const superseded = [];
  const supersedeTracked = (oldItem) => {
    superseded.push({ id: oldItem.id, status: oldItem.status });
    supersedeItem(db, oldItem, item, now);
  };
  if (conflicts.length) {
    if (trust.trusted && status === 'active') {
      // trusted 新条裁决冲突：旧 active/candidate 一律 superseded；
      // 被清掉的待确认候选经 superseded 回报调用方明说（R7）。
      for (const c of conflicts) supersedeTracked(c.item);
      action = 'superseded-old';
      reason = 'trusted-superseded-conflict';
    } else {
      // candidate 冲突只标记进面板，永不自动覆盖 active
      for (const c of conflicts) linkConflict(db, item, c.item, now);
      reason = 'conflict-marked';
    }
  } else if (trust.trusted && status === 'active') {
    // trusted 新条取代同簇旧 candidate（同槽新值/近义候选不再悬挂面板）
    const stale = live.filter((c) => c.item.status === 'candidate' && c.sameCluster && c.sim >= 0.5);
    for (const c of stale) supersedeTracked(c.item);
    if (stale.length) { action = 'superseded-old'; reason = 'trusted-superseded-candidate'; }
  }
  // 语义近重标记（R6 P2-2）：复用 conflict_with 面板裁决通道——
  // 面板确认（approve）= 合并（新条转正、近重旧条 superseded），
  // 面板拒绝（forget candidate）= 保留旧条；标记同时阻自动转正。
  // 新字段会被 storage 入境规范化剥掉，故只用既有持久化结构标记。
  if (semanticDemote && status === 'candidate') {
    for (const c of semanticTargets) linkConflict(db, item, c.item, now);
    if (!conflicts.length) reason = 'semantic-near-dup-candidate';
  }
  // 同簇边：只连最近一条同簇活条目，防边数平方膨胀
  const sameClusterPeer = live
    .filter((c) => c.sameCluster && c.item.status !== 'superseded')
    .sort((x, y) => y.sim - x.sim)[0];
  if (sameClusterPeer) addEdge(db, item.id, sameClusterPeer.item.id, 'same-cluster', now);
  audit(db, now, 'admit', item.id,
    `source=${source} status=${status} conf=${confidence}`
    + (semanticDemote ? ` near_dup=${semanticTargets[0].item.id} cos=${semanticTargets[0].cos?.toFixed(3)}` : ''));
  return {
    item, action, reason, superseded,
    ...(semanticDemote ? { nearDupWith: semanticTargets.map((c) => c.item.id) } : {}),
    ...(conflicts.length && status === 'candidate'
      ? { conflictWith: conflicts.map((c) => c.item.id) } : {}),
  };
}

/** 自动记住开启时存量候选转正：仅 llm-extract、无冲突标记、无强制
 * flag 者；dream/import/冲突候选不动。返回转正条数。 */
export function promoteAutoRememberCandidates(db, now = Date.now()) {
  ensureDb(db);
  now = nowMs(now);
  let promoted = 0;
  for (const raw of db.items) {
    const it = normalizeItem(raw, now);
    if (!it || it.status !== 'candidate' || it.source !== 'llm-extract') continue;
    if ((it.conflict_with || []).length || forcesCandidate(it.flags || [])) continue;
    if (it.valid_until !== null && it.valid_until <= now) continue;
    addLedgerEntry(it, 'llm-extract', now, 'auto-remember');
    it.status = 'active';
    it.updated = now;
    it.version = nextVersion(db);
    promoted++;
    audit(db, now, 'auto-remember-promote', it.id, 'existing-candidate');
  }
  return promoted;
}

// ---------------------------------------------------------------- approve / forget / correct
/**
* 面板确认转正：candidate → active(verified, conf≥0.85)。
* 冲突候选被确认 = 用户裁决，冲突对手 superseded。
* secret-like 保留 flag（永不进召回注入），但用户本人确认可入库。
*/
export function approve(db, id, now = Date.now()) {
  ensureDb(db);
  now = nowMs(now);
  const item = db.items.find((i) => i?.id === id);
  if (!item) return false;
  normalizeItem(item, now);
  if (item.status !== 'candidate') return false;
  if (item.valid_until !== null && item.valid_until <= now) {
    item.status = 'expired';
    item.updated = now;
    item.version = nextVersion(db);
    audit(db, now, 'approve-expired', id, null);
    return false;
  }
  const rivals = db.items.filter((i) => i?.id && i.id !== id && item.conflict_with.includes(i.id)
    && (i.status === 'active' || i.status === 'candidate'));
  item.status = 'active';
  item.verified = true;
  addLedgerEntry(item, 'manual', now, 'approve');
  item.confidence = round4(Math.max(item.confidence, GOV_LIMITS.approveMinConf));
  // harmful-suspect 不摘 flag：用户确认入库 ≠ 注入式文本可进召回注入，
  // M3 仍按 flag 挡召回（评审 E9）；absolute-rule 是用户自己的规则可摘。
  item.flags = item.flags.filter((f) => f !== 'absolute-rule');
  item.updated = now;
  item.version = nextVersion(db);
  for (const rival of rivals) supersedeItem(db, rival, item, now);
  item.conflict_with = [];
  audit(db, now, 'approve', id, rivals.length ? `superseded=${rivals.length}` : null);
  return true;
}

// 删条留墓碑（无明文）：prune/govern 删条同样留，防止远端同条低版本
// 复活（评审 E9）。thash 挡换 id 再蒸馏；expired 自然过期不留 thash，
// 同内容日后可重新准入。
function leaveTombstone(db, item, now, { withThash = true } = {}) {
  const version = nextVersion(db);
  const existing = db.tombstones.find((t) => t?.id === item.id);
  if (existing && existing.version >= version) return existing;
  db.tombstones = db.tombstones.filter((t) => t?.id !== item.id);
  const tomb = {
    id: item.id,
    hash: itemHash(item.text, item.id),
    ...(withThash ? { thash: textHash(item.text) } : {}),
    at: now,
    version,
    origin: typeof db.device_id === 'string' && db.device_id ? db.device_id : (item.origin || 'local'),
  };
  db.tombstones.push(tomb);
  return tomb;
}

/** 忘掉：删 item、写墓碑（无明文）、清边与悬空引用、audit。 */
export function forget(db, id, now = Date.now()) {
  ensureDb(db);
  now = nowMs(now);
  const idx = db.items.findIndex((i) => i?.id === id);
  if (idx < 0) return false;
  const [item] = db.items.splice(idx, 1);
  leaveTombstone(db, item, now);
  removeEdgesTouching(db, new Set([id]));
  scrubRefs(db, new Set([id]));
  audit(db, now, 'forget', id, null);
  return true;
}

// 近重降候选（R7 correct/govern 巡检共用）：active→candidate 交面板
// 裁决，verified 摘除（candidate 无此态）、conf 钳回来源 cap、ledger
// 清洗成 candidate 合法形状（approve/correct 记账在候选态按自洽规则
// 本就会被丢弃，这里当场收口免下轮 govern 误报修复）。created 重开
// 45d 确认窗（否则存量老条降候选后下一轮 govern 立刻按 stale 过期，
// 等于静默删）；valid_from 保留事实起始不动。
function demoteNearDupCandidate(db, item, now, op) {
  item.status = 'candidate';
  item.verified = false;
  item.confidence = round4(Math.min(item.confidence,
    confCapFor(item.source, item.flags || [], false)));
  item.created = now;
  item.evidence_ledger = sanitizeLedger(item.evidence_ledger, item.source, item.created,
    { text: item.text, status: 'candidate', now });
  syncEvidenceFields(item);
  item.updated = now;
  item.version = nextVersion(db);
  audit(db, now, op, item.id, null);
}

/**
* 纠正：同 id 改文，history 留痕（上限 5），conf→0.95、verified、version 递增，
* vec 置空待门面重嵌（旧向量与新文本不符，留着是假召回；门面把新 vec
* 经第 5 参传入供语义嫌疑判据用，落盘仍由门面回填）。
* candidate 纠正 = 用户确认转 active；superseded/expired 不复活（返回 false）。
* 纠正后与他条精确重复则合并、冲突则 supersede 对手；与 active 近重/
// 语义嫌疑相近则与 add 同嫌疑档口径降 candidate 标记交面板（R7 旁路
// 收口，不静默双 active），与 candidate 近重则标记关系阻其自动转正。
*/
export function correct(db, id, text, now = Date.now(), vec = null) {
  ensureDb(db);
  now = nowMs(now);
  const item = db.items.find((i) => i?.id === id);
  if (!item || typeof text !== 'string' || !text.trim()) return false;
  normalizeItem(item, now);
  if (item.status === 'superseded' || item.status === 'expired') return false;
  let newText = text.trim().replace(/\s+/g, ' ');
  const flags = harmfulScan({ text: newText, source: 'manual', verified: true });
  if (newText.length > GOV_LIMITS.maxTextChars) {
    newText = newText.slice(0, GOV_LIMITS.maxTextChars);
    flags.push('truncated');
  }
  if (newText !== item.text) {
    item.history.push({ text: item.text, at: now, by: 'user' });
    item.history = item.history.slice(-GOV_LIMITS.historyCap);
    item.text = newText;
    item.vec = null;
  }
  // 改文即作废旧文本背书（R3 P0 绑文本）：thash 不符的记账当场清除，
  // 只留本次 correct 对新文本的记账（下方 addLedgerEntry 写入）。
  const newThash = textHash(newText);
  item.evidence_ledger = (Array.isArray(item.evidence_ledger) ? item.evidence_ledger : [])
    .filter((e) => e.thash === newThash);
  item.cluster = clusterKey(newText);
  item.kind = inferKind(newText, item.kind, flags, item.cluster);
  item.flags = [...new Set(flags)];
  item.status = 'active';
  item.verified = true;
  addLedgerEntry(item, 'manual', now, 'correct');
  item.confidence = 0.95;
  const inferredUntil = inferValidUntil(newText, now, flags);
  if (inferredUntil !== null) {
    item.valid_until = item.valid_until === null ? inferredUntil : Math.min(item.valid_until, inferredUntil);
  }
  item.updated = now;
  item.version = nextVersion(db);
  item.hash = itemHash(item.text, item.id);
  // 与他条关系重算：旧冲突先清，再按新文本裁决
  for (const other of db.items) {
    if (other?.id && other.id !== id && item.conflict_with.includes(other.id)) unlinkConflict(db, item, other);
  }
  item.conflict_with = [];
  const selfProf = profileOf(item.text);
  const relations = [];
  for (const other of db.items) {
    if (!other?.id || other.id === id || (other.status !== 'active' && other.status !== 'candidate')) continue;
    if (!normalizeItem(other, now)) continue;
    relations.push(classify(item.text, item.cluster, vec, other, selfProf));
  }
  for (const c of relations) {
    const other = c.item;
    if (c.exact) {
      // 纠正成与他条相同：本条并入他条，他条升级确认。中间态收口
      // （R3 P0）：candidate 被 correct 确认即转 active，不留
      // candidate+verified+conf0.95 不一致态。
      other.status = 'active';
      other.verified = true;
      other.flags = [...new Set(flags.filter((f) => f !== 'absolute-rule'))];
      addLedgerEntry(other, 'manual', now, 'correct');
      other.confidence = 0.95;
      other.updated = now;
      other.version = nextVersion(db);
      supersedeItem(db, item, other, now);
      audit(db, now, 'correct-merged', id, `into=${other.id}`);
      return true;
    }
    if (c.conflict) supersedeItem(db, other, item, now);
  }
  // 近重/语义嫌疑（R7 旁路收口）：改文后仍与他条太像不许静默双
  // active。撞 active → 本条降 candidate 并标记，面板确认=合并取代
  // 旧条、拒绝=保留旧条（与 add 嫌疑档同口径）；撞 candidate → 只
  // 标记关系（阻对方自动转正后双 active，裁决时对照明说）。
  const nearRivals = relations.filter((c) => !c.exact && !c.conflict
    && c.item.status !== 'superseded' && (c.nearDup || c.semanticNearDup));
  if (nearRivals.length) {
    for (const c of nearRivals) linkConflict(db, item, c.item, now);
    if (nearRivals.some((c) => c.item.status === 'active')) {
      demoteNearDupCandidate(db, item, now, 'correct-near-dup-candidate');
      return true;
    }
  }
  audit(db, now, 'correct', id, null);
  return true;
}

// ---------------------------------------------------------------- govern
// 重复副本合并（govern 同簇合并与存量近重巡检共用）：佐证取记账并集
// （背书绑文本，只并 thash 与胜者文本一致者），败者 superseded。
function mergeLoserInto(db, winner, loser, now) {
  const winnerThash = textHash(winner.text);
  const seenLedger = new Set(winner.evidence_ledger.map((e) => `${e.source}|${e.via}`));
  for (const e of loser.evidence_ledger) {
    if (e.thash !== winnerThash) continue;
    const key = `${e.source}|${e.via}`;
    if (!seenLedger.has(key)) { seenLedger.add(key); winner.evidence_ledger.push({ ...e }); }
  }
  syncEvidenceFields(winner);
  winner.hits += loser.hits;
  if (!winner.vec && loser.vec) winner.vec = loser.vec;
  supersedeItem(db, loser, winner, now);
}

function autoPromoteEligible(item, now) {
  return item.status === 'candidate'
    && promotionLedgerOk(item) // ≥2 认识论类别且含 trusted 本机记账
    && item.evidence >= GOV_LIMITS.autoPromoteEvidence
    && new Set(item.evidence_days).size >= GOV_LIMITS.autoPromoteDays
    && item.confidence >= GOV_LIMITS.autoPromoteMinConf
    && item.conflict_with.length === 0
    && !blocksAutoPromote(item.flags)
    && (item.valid_until === null || item.valid_until > now);
}

// ---- govern 巡检有界工具（R8 P1）----
// gram 全序 hash（前缀过滤与采样共用，确定性不依赖插入序）
function gramHash(g) {
  const c0 = g.charCodeAt(0) || 0;
  const c1 = g.length > 1 ? g.charCodeAt(1) : 0;
  return Math.imul(c0 ^ (c1 << 1) ^ g.length, 2654435761) >>> 0;
}
// 前缀过滤：Jaccard≥t 的两集合在全序下最小 k=s-ceil(t·s)+1 个 gram
// 必有交集（否则交集 < t·s，Jaccard < t）。只索引前缀即可精确找
// 硬近重候选，不必对全部 gram 做配对计数。quickselect 取最小 k 个。
function prefixGrams(grams, t) {
  const s = grams.size;
  if (!s) return [];
  const k = Math.max(1, Math.min(s, s - Math.ceil(t * s) + 1));
  const g = [...grams];
  if (k >= s) return g;
  const h = new Array(s);
  for (let i = 0; i < s; i++) h[i] = gramHash(g[i]);
  const less = (i, j) => h[i] < h[j] || (h[i] === h[j] && g[i] < g[j]);
  const swap = (i, j) => {
    const tg = g[i]; g[i] = g[j]; g[j] = tg;
    const th = h[i]; h[i] = h[j]; h[j] = th;
  };
  let lo = 0;
  let hi = s - 1;
  const target = k - 1;
  while (lo < hi) {
    swap((lo + hi) >> 1, hi);
    let store = lo;
    for (let i = lo; i < hi; i++) if (less(i, hi)) swap(i, store++);
    swap(store, hi);
    if (store === target) break;
    if (store < target) lo = store + 1; else hi = store - 1;
  }
  return g.slice(0, k);
}
// classify 成本估算（gram 查表等价量）：相似度迭代小集合，vec cos
// 按 dim/16 折算（实测 cos512 约为 400 次 Set 查表的 1/50）。
function classifyCost(a, b) {
  // 规范化全等时 similarityOf 直接返回 1，成本按常数计（精确副本簇
  // 不被成本预算误伤截断合并）
  if (itemProfile(a).canon === itemProfile(b).canon) return 1;
  let cost = Math.min(itemProfile(a).grams.size, itemProfile(b).grams.size);
  if (a.vec && b.vec) {
    const dim = (Array.isArray(a.vec) && a.vec.length) || a.vec.dim || 512;
    cost += dim / 16;
  }
  return Math.max(1, cost);
}
// 无处置预筛（精确，非启发式）：数值不同或喜好极性相反且无双 vec 时，
// 硬近重 sim≥0.85 必触发冲突判据、语义档被不同事实守卫挡、cos 判据
// 无 vec 不成立——巡检/合并步对该对不可能有处置，跳过 classify。
// 双 vec 时 cos≥0.92 仍可能处置，不预筛（巡检另做 cos 预筛）。
function noDispositionPair(a, b) {
  if (a.vec && b.vec) return false;
  const pa = itemProfile(a);
  const pb = itemProfile(b);
  if (pa.numbers.length && pb.numbers.length
    && pa.numbers.join(',') !== pb.numbers.join(',')) return true;
  if (pa.polarity && pb.polarity && pa.polarity !== pb.polarity) return true;
  return false;
}

/**
* 周期治理（建议每晚/启动时跑）：复扫修非法态 → 合并重复副本 → 过期 →
* 自动转正 → 旧条删除 → 悬空边清理。
* 收敛式契约（R9 明说，不称幂等）：处置单调收敛——每跑只把条目
* 推向终态/候选/合并，不回退；无残差时同 now 第二跑处置计数全 0，
* 但巡检预算/代表配对残差下复跑可续处置（如首跑合并大簇、复跑再
* 合并残余数条），方向正确、多跑收敛到不动点，残差计数每跑明说。
* 返回 { expired, promoted, pruned, dangling_edges_removed, flagged,
* merged, near_dup_marked, patrol_skipped_pairs, patrol_skipped_grams,
* patrol_cos_unchecked_pairs }。前七项为处置计数（真改了库）；
* patrol_* 为纯残差计数（没改库）：skipped_pairs = 因代表配对/
* 预算未做 classify 的候选对数；skipped_grams = 未全配对计数的
* gram posting 数；cos_unchecked_pairs = 语义 vec >250 时未进
* 候选集、未做纯 cos 全配对兜底的语义对数（sim 极低的纯 cos
* 近重可能藏于其中，下界口径：已进候选集但被预算跳过的语义对另计 patrol_skipped_pairs，真未巡检数 = 本计数 + 该部分）。三者进 audit 明说，不静默截断，
* 且不单独触发落盘（见 governChanged）。
*/
export const GOVERN_DISPOSITION_KEYS = Object.freeze([
  'expired', 'promoted', 'pruned', 'dangling_edges_removed',
  'flagged', 'merged', 'near_dup_marked',
]);
/** govern 是否真处置了条目（纯 patrol 残差计数不算变更，
 * 不触发 ensureDb 全量 saveDb+audit 落盘，R9 P2-1）。 */
export function governChanged(counts) {
  return !!counts && GOVERN_DISPOSITION_KEYS.some((k) => counts[k] > 0);
}
export function govern(db, now = Date.now()) {
  ensureDb(db);
  now = nowMs(now);
  const counts = {
    expired: 0, promoted: 0, pruned: 0, dangling_edges_removed: 0,
    flagged: 0, merged: 0, near_dup_marked: 0,
    patrol_skipped_pairs: 0, patrol_skipped_grams: 0,
    patrol_cos_unchecked_pairs: 0,
  };

  // 1) 复扫：字段补齐、flag 重算、conf 钳制、非法 active 降级、hash 归一
  const items = [];
  let droppedInvalid = 0;
  const normalizeRepaired = new Set(); // normalize 摘 verified/丢记账也算修复，版本要 bump
  for (const raw of db.items) {
    const beforeVerified = raw?.verified === true;
    const beforeLedger = Array.isArray(raw?.evidence_ledger) ? raw.evidence_ledger.length : -1;
    const it = normalizeItem(raw, now);
    if (it) {
      items.push(it);
      if ((beforeVerified && !it.verified) || it.evidence_ledger.length !== beforeLedger) {
        normalizeRepaired.add(it.id);
      }
    } else droppedInvalid++;
  }
  db.items = items;
  if (droppedInvalid) {
    counts.flagged += droppedInvalid;
    audit(db, now, 'govern-drop-invalid', null, `count=${droppedInvalid}`);
  }
  for (const it of db.items) {
    let changed = normalizeRepaired.has(it.id);
    if (it.text.length > GOV_LIMITS.maxTextChars) {
      it.text = it.text.slice(0, GOV_LIMITS.maxTextChars);
      if (!it.flags.includes('truncated')) it.flags.push('truncated');
      changed = true;
    }
    const scanned = harmfulScan(it);
    const keptFlags = it.flags.filter((f) => f === 'truncated');
    const newFlags = [...new Set([...scanned, ...keptFlags])];
    if ([...newFlags].sort().join(',') !== [...it.flags].sort().join(',')) changed = true;
    it.flags = newFlags;
    if (it.flags.includes('state-fragment') && it.kind !== 'state') { it.kind = 'state'; changed = true; }
    if (it.flags.includes('state-fragment')) {
      // state-fragment 时效钳 created+7d（R3 P1）：存量/入境自报远未来
      // valid_until 不许把状态碎片洗成长寿记忆，取早钳制。
      const capUntil = it.created + GOV_LIMITS.stateFragmentTtlMs;
      if (it.valid_until === null || it.valid_until > capUntil) {
        it.valid_until = capUntil;
        changed = true;
      }
    }
    // flags 重算后 verified 佐证复核（normalize 时 flags 未重算）：
    // secret-like manual 自报 verified 无 approve/correct 记账在此摘除，
    // 下方强制候选降级随之生效。
    if (it.verified && (it.status === 'candidate' || it.status === 'active') && !verifiedBacked(it)) { it.verified = false; changed = true; }
    // 合法自动转正条：active + 佐证达标，其 conf=0.7 是契约转正值，不按来源 cap 钳回
    const legitPromoted = it.status === 'active' && !trustOf(it.source).trusted
      && !blocksAutoPromote(it.flags) && it.conflict_with.length === 0
      && (autoRememberedBacked(it)
        || (promotionLedgerOk(it)
          && it.evidence >= GOV_LIMITS.autoPromoteEvidence
          && new Set(it.evidence_days).size >= GOV_LIMITS.autoPromoteDays));
    // conf 越级钳制（存量 dream 0.9 在此钳回 0.6；verified/合法转正条除外）
    let cap = it.verified ? 0.95 : confCapFor(it.source, it.flags, false);
    if (legitPromoted) cap = Math.max(cap, GOV_LIMITS.autoPromoteConf);
    if (it.confidence > cap) { it.confidence = round4(cap); changed = true; }
    // 非法 active 修复：untrusted 来源 active 须有自动转正资格或 verified，
    // 否则是放大器/外来注入的非法态，降回 candidate 等面板/佐证裁决
    if (it.status === 'active' && !it.verified && !trustOf(it.source).trusted && !legitPromoted) {
      it.status = 'candidate';
      changed = true;
    }
    if (forcesCandidate(it.flags) && it.status === 'active' && !it.verified) {
      it.status = 'candidate';
      changed = true;
    }
    const expectHash = itemHash(it.text, it.id);
    if (it.hash !== expectHash) { it.hash = expectHash; changed = true; }
    if (changed) {
      counts.flagged++;
      it.version = nextVersion(db);
      audit(db, now, 'govern-flag', it.id, it.flags.join(',') || 'repaired');
    }
  }

  // 2) 合并重复副本（存量放大器清理）：精确/近重复，或同簇相近且败者 untrusted。
  // 胜者优先级 verified > active > conf > evidence > 更早创建；败者 superseded。
  // 单趟胜者吸收：按胜者序排序后逐个吸收后续副本，不重启全表扫描；
  // 分块剪枝——只比同簇对与规范化全等对（近重复同义副本必同簇或全等），
  // 避免 2000 条全配对在手机上爆炸。
  const rank = (i) => [i.verified ? 1 : 0, i.status === 'active' ? 1 : 0, i.confidence, i.evidence, -i.created];
  const ordered = db.items
    .filter((i) => i.status === 'active' || i.status === 'candidate')
    .map((item) => [rank(item), item])
    .sort((a, b) => {
      for (let k = 0; k < a[0].length; k++) if (a[0][k] !== b[0][k]) return b[0][k] - a[0][k];
      return 0;
    })
    .map(([, item]) => item);
  const absorbed = new Set();
  // 分块生成候选对：同簇组 + 规范化全等组（同义副本必落入其一），
  // 无簇且文本各异的条目零配对，govern 复杂度随簇大小而非全库平方增长。
  const groups = new Map();
  const addToGroup = (key, item) => {
    const g = groups.get(key);
    if (g) g.push(item); else groups.set(key, [item]);
  };
  for (const item of ordered) {
    if (item.cluster) addToGroup('cl:' + item.cluster, item);
    addToGroup('canon:' + itemProfile(item).canon, item);
  }
  const orderIdx = new Map(ordered.map((item, i) => [item.id, i]));
  const pairKeys = new Set();
  const pairs = [];
  // 有界配对（R8）：大组（同簇/全等簇可达全库）不做全配对——只与
  // 胜者序前 4 个代表配对，胜者吸收全簇副本；未配对的对槽计数明说。
  // 组内成员已按胜者序排列（ordered 顺序入组）。
  const MERGE_GROUP_CAP = 64;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const addPair = (a, b) => {
      const [winner, loser] = orderIdx.get(a.id) < orderIdx.get(b.id) ? [a, b] : [b, a];
      const key = orderIdx.get(winner.id) * ordered.length + orderIdx.get(loser.id);
      if (!pairKeys.has(key)) { pairKeys.add(key); pairs.push([winner, loser]); }
    };
    if (group.length <= MERGE_GROUP_CAP) {
      for (let x = 0; x < group.length; x++) {
        for (let y = x + 1; y < group.length; y++) addPair(group[x], group[y]);
      }
    } else {
      const reps = group.slice(0, GOV_LIMITS.patrolRepresentatives);
      let generated = 0;
      for (const member of group) {
        for (const rep of reps) {
          if (rep !== member) { addPair(rep, member); generated++; }
        }
      }
      counts.patrol_skipped_pairs += Math.max(0,
        (group.length * (group.length - 1)) / 2 - generated);
    }
  }
  pairs.sort((p1, p2) => orderIdx.get(p1[0].id) - orderIdx.get(p2[0].id)
    || orderIdx.get(p1[1].id) - orderIdx.get(p2[1].id));
  let mergeClassifyBudget = GOV_LIMITS.patrolClassifyBudget / 2;
  for (const [winner, loser] of pairs) {
    if (absorbed.has(winner.id) || absorbed.has(loser.id)) continue;
    if (noDispositionPair(winner, loser)) continue;
    const cost = classifyCost(winner, loser);
    if (cost > mergeClassifyBudget) { counts.patrol_skipped_pairs++; continue; }
    mergeClassifyBudget -= cost;
    const c = classify(winner.text, clusterOfItem(winner), winner.vec, loser, itemProfile(winner));
    if (c.conflict) continue;
    const loserUntrusted = !trustOf(winner.source).trusted || !trustOf(loser.source).trusted;
    const dup = c.nearDup || (c.sameCluster && c.sim >= 0.5 && loserUntrusted
      && !(winner.verified && loser.verified));
    if (!dup) continue;
    mergeLoserInto(db, winner, loser, now);
    absorbed.add(loser.id);
    counts.merged++;
  }

  // 3) 过期：valid_until 到期（active/candidate）；candidate 45d 未确认。
  // 例外（R8 P2-4）：trusted 来源（manual/chat-rule）候选若正挂着与
  // 活条目的近重/冲突裁决关系——多为巡检/correct 把已生效条目降下来
  // 交面板的——不吃 45d 自动过期，用户没裁决不许静默退出召回；
  // 面板待确认徽标一直挂着，裁决（确认合并/拒绝丢弃）才收口。
  // untrusted 候选照旧 45d 过期，防 dream 候选无限堆积。
  const liveIds = new Set(db.items
    .filter((i) => i.status === 'active' || i.status === 'candidate')
    .map((i) => i.id));
  for (const it of db.items) {
    if (it.status !== 'active' && it.status !== 'candidate') continue;
    const due = it.valid_until !== null && it.valid_until <= now;
    const awaitingAdjudication = it.status === 'candidate'
      && trustOf(it.source).trusted
      && it.conflict_with.some((oid) => oid !== it.id && liveIds.has(oid));
    const staleCandidate = it.status === 'candidate' && !awaitingAdjudication
      && it.created <= now - GOV_LIMITS.candidateTtlMs;
    if (due || staleCandidate) {
      it.status = 'expired';
      it.updated = now;
      it.version = nextVersion(db);
      counts.expired++;
      audit(db, now, 'govern-expire', it.id, due ? 'valid-until' : 'candidate-45d');
    }
  }

  // 4) 冲突引用有效性：指向不存在/已终态条目的 conflict_with 清掉（否则永阻转正）
  const byId = new Map(db.items.map((i) => [i.id, i]));
  for (const it of db.items) {
    it.conflict_with = it.conflict_with.filter((oid) => {
      const other = byId.get(oid);
      return other && oid !== it.id && (other.status === 'active' || other.status === 'candidate');
    });
  }

  // 4.5) 存量近重巡检（R7 import/sync 旁路收口）：整包直落不经 admit，
  // 两条 manual 语义近重 active 可静默并存。硬近重（sim≥0.85/cos≥0.92，
  // 异簇亦然）合并败者；语义嫌疑档不自动合并——双 active 降败者为
  // candidate 标记交面板（确认=合并取代、拒绝=保留胜者），candidate
  // 撞 active/双 candidate 只标记阻自动转正。误伤守卫与 add 同判据
  // （classify.semanticNearDup 含 distinctFactGuard），不同事实不拦。
  // 配对剪枝有界（R8 P1，计数阶段先于 classify 预算设防）：
  // ①硬近重 sim≥0.85 走 bigram 前缀过滤（prefixGrams 精确候选，
  //   只索引每条最小 ~15% gram）；②语义嫌疑 sim≥0.15 走 gram 采样
  //   （每条目标 32 个采样 gram 估 sim，短文全取精确；只索引带 vec
  //   条目，嫌疑档/cos 近重都须双 vec）；③posting 超 patrolPostingCap
  //   只与 rank 前 patrolRepresentatives 个代表配对（大簇胜者代表
  //   吸收/降候选），不做全配对计数；④计数增量总预算
  //   patrolCountBudget（数值键 Map/Set）耗尽即停，剩余 posting
  //   计入 patrol_skipped_grams；⑤classify 成本预算+对数上限，
  //   超限对计入 patrol_skipped_pairs。语义 vec ≤250 另全配对兜
  //   cos≥0.92 字面全异硬近重，超过靠采样文本锚；sim 极低的纯
  //   cos 近重未进候选集者计入 patrol_cos_unchecked_pairs
  //   残差计数进 audit（R9，不再只注释明说）。采样估 sim 阈值取 0.05（真 sim≥0.15
  //   长文漏检概率极低，短文精确）；误候选由 classify 精确判据过滤。
  {
    const liveItems = db.items.filter((i) => i.status === 'active' || i.status === 'candidate');
    const n = liveItems.length;
    // 胜者序 rank 位置（与合并步同 rank，末位 updated/id 定序）：
    // 双 manual verified 时先记者留 active、后记者降候选交裁决。
    const patrolRank = (i) => [...rank(i), -i.updated];
    const rankPos = new Array(n);
    const rankKeys = liveItems.map(patrolRank);
    liveItems.map((item, idx) => idx)
      .sort((x, y) => {
        const rx = rankKeys[x];
        const ry = rankKeys[y];
        for (let k = 0; k < rx.length; k++) if (rx[k] !== ry[k]) return ry[k] - rx[k];
        return liveItems[x].id < liveItems[y].id ? -1 : 1;
      })
      .forEach((idx, pos) => { rankPos[idx] = pos; });
    const gramSizes = liveItems.map((item) => itemProfile(item).grams.size);
    // 候选对表：数值键 i*n+j → [i, j, estSim, hardFlag]
    const pairMap = new Map();
    const addCandidate = (x, y, sim, hard) => {
      if (x === y) return;
      const [i, j] = x < y ? [x, y] : [y, x];
      const key = i * n + j;
      const hit = pairMap.get(key);
      if (hit) {
        if (sim > hit[2]) hit[2] = sim;
        if (hard) hit[3] = 1;
      } else pairMap.set(key, [i, j, sim, hard ? 1 : 0]);
    };
    let countBudget = GOV_LIMITS.patrolCountBudget;
    // posting 配对计数：超 cap 只配代表；预算耗尽停并计数跳过 posting。
    // emit(x, y) 每对调用一次（计数增量单位），返回 false 表示预算耗尽。
    const countPostings = (index, emit) => {
      const postings = [...index.values()]
        .filter((list) => list.length >= 2)
        .sort((a, b) => a.length - b.length); // 稀有 gram 先计数，区分度高
      for (let p = 0; p < postings.length; p++) {
        const list = postings[p];
        if (countBudget <= 0) {
          counts.patrol_skipped_grams += postings.length - p;
          return;
        }
        if (list.length <= GOV_LIMITS.patrolPostingCap) {
          for (let x = 0; x < list.length; x++) {
            for (let y = x + 1; y < list.length; y++) {
              if (countBudget-- <= 0) {
                counts.patrol_skipped_grams += postings.length - p;
                return;
              }
              emit(list[x], list[y]);
            }
          }
        } else {
          counts.patrol_skipped_grams++; // 代表配对，未全计数明说
          const reps = [];
          for (const idx of list) {
            let at = reps.length;
            while (at > 0 && rankPos[reps[at - 1]] > rankPos[idx]) at--;
            if (at < GOV_LIMITS.patrolRepresentatives) {
              reps.splice(at, 0, idx);
              if (reps.length > GOV_LIMITS.patrolRepresentatives) reps.pop();
            }
          }
          for (const idx of list) {
            for (const rep of reps) {
              if (rep === idx) continue;
              if (countBudget-- <= 0) {
                counts.patrol_skipped_grams += postings.length - p - 1;
                return;
              }
              emit(rep, idx);
            }
          }
        }
      }
    };
    // ① 硬近重前缀索引（全活条目；前缀挂 profile 缓存，复跑免重选）
    {
      const index = new Map();
      liveItems.forEach((item, idx) => {
        const prof = itemProfile(item);
        if (!prof.prefix85) prof.prefix85 = prefixGrams(prof.grams, GOV_LIMITS.nearDupJaccard);
        for (const g of prof.prefix85) {
          const list = index.get(g);
          if (list) list.push(idx); else index.set(g, [idx]);
        }
      });
      // 代表配对同一对会被多个 gram 重复 emit，typed-array 标记去重
      // 免数十万次 Map 查（n 超限回退 pairMap 自身去重）
      const seenHard = n <= 2500 ? new Uint8Array(n * n) : null;
      countPostings(index, (x, y) => {
        // 长度比过滤：sim≥0.85 须 gram 数比 ≥0.85
        const sx = gramSizes[x];
        const sy = gramSizes[y];
        if (Math.min(sx, sy) < GOV_LIMITS.nearDupJaccard * Math.max(sx, sy)) return;
        if (seenHard) {
          const key = x < y ? x * n + y : y * n + x;
          if (seenHard[key]) return;
          seenHard[key] = 1;
        }
        addCandidate(x, y, GOV_LIMITS.nearDupJaccard, true);
      });
    }
    // ② 语义采样索引（带 vec 条目）：采样 gram 交集估 sim
    {
      const index = new Map();
      const sampledSize = new Array(n).fill(0);
      liveItems.forEach((item, idx) => {
        if (!item.vec) return;
        const prof = itemProfile(item);
        if (!prof.sampledGrams) {
          const grams = prof.grams;
          const mod = Math.max(1, Math.ceil(grams.size / GOV_LIMITS.patrolSampleGrams));
          prof.sampledGrams = mod === 1 ? [...grams]
            : [...grams].filter((g) => gramHash(g) % mod === 0);
        }
        sampledSize[idx] = prof.sampledGrams.length;
        for (const g of prof.sampledGrams) {
          const list = index.get(g);
          if (list) list.push(idx); else index.set(g, [idx]);
        }
      });
      const shared = new Map(); // 数值键 pair → 采样交集计数
      countPostings(index, (x, y) => {
        const [i, j] = x < y ? [x, y] : [y, x];
        const key = i * n + j;
        shared.set(key, (shared.get(key) || 0) + 1);
      });
      for (const [key, inter] of shared) {
        const i = Math.floor(key / n);
        const j = key % n;
        const union = sampledSize[i] + sampledSize[j] - inter;
        const estSim = union ? inter / union : 0;
        if (estSim >= 0.05) addCandidate(i, j, estSim, false);
      }
    }
    // ③ 语义 vec ≤250 全配对兜底（cos 硬近重字面全异）
    const semIdx = liveItems
      .map((item, idx) => (item.vec && isSemanticVec(item.vec, item.vec) ? idx : -1))
      .filter((idx) => idx >= 0);
    if (semIdx.length <= 250) {
      for (let x = 0; x < semIdx.length; x++) {
        for (let y = x + 1; y < semIdx.length; y++) addCandidate(semIdx[x], semIdx[y], 0, false);
      }
    } else {
      // 纯 cos 残差计数（R9）：未进候选集的语义对没做 cos 全
      // 配对兜底，sim 极低的纯 cos≥0.92 近重可能藏于其中；
      // 计数 = 语义对总数 - 已进候选集的语义对数（下界口径：
      // 已进候选集但被预算跳过的另计 patrol_skipped_pairs，
      // 真未巡检数 = 本计数 + 该部分；进 audit 明说，不冒充已巡检）。
      const semSet = new Set(semIdx);
      let covered = 0;
      for (const [i, j] of pairMap.values()) {
        if (semSet.has(i) && semSet.has(j)) covered++;
      }
      counts.patrol_cos_unchecked_pairs =
        (semIdx.length * (semIdx.length - 1)) / 2 - covered;
    }
    let pairList = [...pairMap.values()];
    if (pairList.length > GOV_LIMITS.patrolMaxClassifyPairs) {
      // 按 estSim 量化分桶取最像的上限对（线性选择，不全排序），
      // 硬近重候选 estSim=0.85 天然优先；丢弃对计数明说。
      const buckets = Array.from({ length: 101 }, () => []);
      for (const pair of pairList) {
        buckets[Math.min(100, Math.floor(pair[2] * 100))].push(pair);
      }
      const kept = [];
      for (let b = 100; b >= 0 && kept.length < GOV_LIMITS.patrolMaxClassifyPairs; b--) {
        for (const pair of buckets[b]) {
          if (kept.length >= GOV_LIMITS.patrolMaxClassifyPairs) break;
          kept.push(pair);
        }
      }
      counts.patrol_skipped_pairs += pairList.length - kept.length;
      pairList = kept;
    }
    pairList.sort((p1, p2) => Math.min(rankPos[p1[0]], rankPos[p1[1]])
      - Math.min(rankPos[p2[0]], rankPos[p2[1]])
      || Math.max(rankPos[p1[0]], rankPos[p1[1]])
      - Math.max(rankPos[p2[0]], rankPos[p2[1]]));
    let classifyBudget = GOV_LIMITS.patrolClassifyBudget;
    for (const [i, j, estSim, hard] of pairList) {
      const a = liveItems[i];
      const b = liveItems[j];
      if ((a.status !== 'active' && a.status !== 'candidate')
        || (b.status !== 'active' && b.status !== 'candidate')) continue;
      const [winner, loser] = rankPos[i] < rankPos[j] ? [a, b] : [b, a];
      // 已标记且败者已是候选：裁决关系已在面板，不重复 classify（收敛快路）
      if (loser.status === 'candidate' && winner.conflict_with.includes(loser.id)) continue;
      if (noDispositionPair(winner, loser)) continue;
      const bothVec = !!(winner.vec && loser.vec);
      if (!hard && !bothVec) continue; // 语义候选无双 vec 不可能处置
      if (bothVec) {
        // cos 预筛：数值/极性已分叉时只剩 cos≥0.92 硬近重可能处置；
        // 非硬候选且估 sim<0.5 时只剩 cos≥0.75 嫌疑档可能处置。
        const pa = itemProfile(winner);
        const pb = itemProfile(loser);
        const diverged = (pa.numbers.length && pb.numbers.length
          && pa.numbers.join(',') !== pb.numbers.join(','))
          || (pa.polarity && pb.polarity && pa.polarity !== pb.polarity);
        if (diverged || (!hard && estSim < 0.5)) {
          const cos = vecCosine(winner.vec, loser.vec);
          if (cos === null || cos < (diverged ? GOV_LIMITS.nearDupCosine
            : GOV_LIMITS.semanticNearDupCosine)) continue;
        }
      }
      const cost = classifyCost(winner, loser);
      if (cost > classifyBudget) { counts.patrol_skipped_pairs++; continue; }
      classifyBudget -= cost;
      const c = classify(winner.text, clusterOfItem(winner), winner.vec, loser, itemProfile(winner));
      if (c.exact || c.conflict) continue; // 精确合并步已处理；冲突双 active 不在本巡检处置
      if (c.nearDup && winner.status === 'active') {
        mergeLoserInto(db, winner, loser, now);
        counts.merged++;
      } else if (c.semanticNearDup || c.nearDup) {
        const alreadyLinked = winner.conflict_with.includes(loser.id);
        if (!alreadyLinked) {
          linkConflict(db, winner, loser, now);
          counts.near_dup_marked++;
        }
        if (winner.status === 'active' && loser.status === 'active') {
          demoteNearDupCandidate(db, loser, now, 'govern-near-dup-candidate');
        } else if (!alreadyLinked) {
          audit(db, now, 'govern-near-dup-marked', loser.id, `with=${winner.id}`);
        }
      }
    }
  }

  // 5) 自动转正（佐证/天数/conf/无冲突/无有害 五门槛全过）
  for (const it of db.items) {
    if (autoPromoteEligible(it, now)) {
      it.status = 'active';
      it.confidence = GOV_LIMITS.autoPromoteConf;
      it.updated = now;
      it.version = nextVersion(db);
      counts.promoted++;
      audit(db, now, 'govern-promote', it.id, `evidence=${it.evidence} days=${new Set(it.evidence_days).size}`);
    }
  }

  // 6) 旧条删除：superseded>90d、expired>30d；删条留墓碑防远端复活
  // （superseded 留 thash 挡旧值换 id 再蒸馏，expired 不留 thash）
  const doomedItems = db.items.filter((it) =>
    (it.status === 'superseded' && it.updated <= now - GOV_LIMITS.supersededTtlMs)
    || (it.status === 'expired' && it.updated <= now - GOV_LIMITS.expiredTtlMs));
  if (doomedItems.length) {
    const doomed = new Set(doomedItems.map((i) => i.id));
    for (const it of doomedItems) leaveTombstone(db, it, now, { withThash: it.status === 'superseded' });
    db.items = db.items.filter((i) => !doomed.has(i.id));
    removeEdgesTouching(db, doomed);
    scrubRefs(db, doomed);
    counts.pruned += doomed.size;
  }

  // 7) 悬空边清理：端点不存在/自环/重复边一律删，目标恒 0
  const alive = new Set(db.items.map((i) => i?.id));
  const seenEdge = new Set();
  const beforeEdges = db.edges.length;
  db.edges = db.edges.filter((e) => {
    if (!e || !alive.has(e.from) || !alive.has(e.to) || e.from === e.to) return false;
    const key = `${e.from}|${e.to}|${e.rel}`;
    if (seenEdge.has(key)) return false;
    seenEdge.add(key);
    return true;
  });
  counts.dangling_edges_removed = beforeEdges - db.edges.length;

  db.meta.last_govern_at = now;
  audit(db, now, 'govern', null,
    `expired=${counts.expired} promoted=${counts.promoted} pruned=${counts.pruned} merged=${counts.merged} flagged=${counts.flagged} near_dup_marked=${counts.near_dup_marked} patrol_skipped_pairs=${counts.patrol_skipped_pairs} patrol_skipped_grams=${counts.patrol_skipped_grams} patrol_cos_unchecked_pairs=${counts.patrol_cos_unchecked_pairs} dangling=${counts.dangling_edges_removed}`);
  return counts;
}

// ---------------------------------------------------------------- prune（容量回收）
function estimateBytes(db) {
  try {
    const s = JSON.stringify(db);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length;
  } catch { return 0; }
}

/**
* 容量回收（M1 quota 时经 prune hook 调用）。顺序：expired → superseded>90d →
* candidate>45d → superseded 其余 → candidate 其余（低 conf 旧者先）→
* 低 conf×久未召回 active。verified / manual 永不自动删；
* 删无可删仍超限时返回 over_limit 明说，绝不静默删用户确认记忆。
* 返回 { removed, over_limit, remaining, bytes}。
*/
export function prune(db, { maxItems = GOV_LIMITS.defaultMaxItems, maxBytes = GOV_LIMITS.defaultMaxBytes, now = Date.now() } = {}) {
  ensureDb(db);
  now = nowMs(now);
  for (const raw of db.items) normalizeItem(raw, now);
  // 增量计数：全库序列化只估一次，逐条删除按条目字节扣减，避免 O(n^2) 序列化
  let live = db.items.reduce(
    (n, i) => n + (i?.status === 'active' || i?.status === 'candidate' ? 1 : 0), 0);
  let bytes = estimateBytes(db);
  const over = () => live > maxItems || bytes > maxBytes;
  if (!over()) return { removed: 0, tombstones: 0, over_limit: false, remaining: live, bytes };
  const itemBytes = (i) => {
    try {
      const str = JSON.stringify(i);
      return (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(str).length : str.length) + 1;
    } catch { return 0; }
  };

  // trusted 待裁决候选（挂活条目近重/冲突关系）与 govern 过期步同口径
  // 保护：容量回收也不许把等用户裁决的已生效来源条目静默删掉（R8）。
  const pruneLiveIds = new Set(db.items
    .filter((i) => i?.status === 'active' || i?.status === 'candidate')
    .map((i) => i.id));
  const awaitingAdjudication = (i) => i.status === 'candidate'
    && trustOf(i.source).trusted
    && Array.isArray(i.conflict_with)
    && i.conflict_with.some((oid) => oid !== i.id && pruneLiveIds.has(oid));
  const protectedItem = (i) => i.verified || i.source === 'manual' || awaitingAdjudication(i);
  const byOldest = (a, b) => a.updated - b.updated;
  const stages = [
    (i) => i.status === 'expired',
    (i) => i.status === 'superseded' && i.updated <= now - GOV_LIMITS.supersededTtlMs,
    (i) => i.status === 'candidate' && !awaitingAdjudication(i)
      && i.created <= now - GOV_LIMITS.candidateTtlMs,
    (i) => i.status === 'superseded',
    (i) => i.status === 'candidate' && !protectedItem(i),
    (i) => i.status === 'active' && !protectedItem(i),
  ];
  // active 阶段按价值分升序：conf 低、hits 少、久未召回者先删
  const activeScore = (i) => i.confidence * 2 + Math.min(i.hits, 20) * 0.05
    + Math.max(0, 1 - (now - (i.last_recalled ?? i.updated)) / (180 * 86400e3));

  let removed = 0;
  const removedIds = new Set();
  for (let s = 0; s < stages.length && over(); s++) {
    const pool = db.items.filter((i) => i?.id && stages[s](i) && !removedIds.has(i.id));
    pool.sort(s === stages.length - 1 ? (a, b) => activeScore(a) - activeScore(b) : byOldest);
    for (const victim of pool) {
      if (!over()) break;
      removedIds.add(victim.id);
      removed++;
      bytes -= itemBytes(victim);
      if (victim.status === 'active' || victim.status === 'candidate') live--;
    }
  }
  let tombstones = 0;
  if (removedIds.size) {
    // 删条留墓碑防远端复活（评审 E9）：活条目/superseded 留 thash，
    // expired 只留 id 墓碑。墓碑体积远小于条目，不计入容量回收目标。
    for (const victim of db.items) {
      if (victim?.id && removedIds.has(victim.id)) {
        leaveTombstone(db, victim, now, { withThash: victim.status !== 'expired' });
        tombstones++;
      }
    }
    db.items = db.items.filter((i) => !removedIds.has(i?.id));
    removeEdgesTouching(db, removedIds);
    scrubRefs(db, removedIds);
  }
  const overLimit = over();
  audit(db, now, 'prune', null, `removed=${removed} tombstones=${tombstones} over_limit=${overLimit}`);
  return { removed, tombstones, over_limit: overLimit, remaining: live, bytes: estimateBytes(db) };
}
