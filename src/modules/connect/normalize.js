// M9 connect 子模块：主机任务/召回防御式归一化（纯函数）。
// 拆分自 connect.js（R2 P1-11）。
// R11-2：不再保留 raw 整对象——前端只读归一化字段（全仓零 .raw
// 消费方），raw 留存让 dispatch 流式路可被异 id 大卡灌到 OOM
// （2000 卡×50KB pad 留存 102MB、truncated=false）；listTasks/
// recall 路虽有 2MiB body 帽兜底，同一归一化口径一并去掉。
// 归一化字段逐个截断/限型，单卡留存有界（~1KB 量级）。

import { isObj, clamp } from './constants.js';

const TERMINAL_STATUSES = new Set([
  'done', 'completed', 'complete', 'success', 'succeeded',
  'failed', 'failure', 'error', 'cancelled', 'canceled', 'aborted',
]);

// 时间戳只留标量短串：主机塞巨串/嵌套对象不进留存。
const stamp = (v) => (typeof v === 'number' && Number.isFinite(v) ? v
  : typeof v === 'string' ? v.slice(0, 64) : null);

// id 截断碰撞（R12-2②）：旧口径 id 直接 slice(0,200)，两异 id
// 共享 200 前缀时 dispatch 留存 Map 里第二张静默覆盖第一张，
// dropped=0/truncated=false 不明说。现超长 id 截为「183 前缀 +
// # + 全长双 FNV 哈希 16 hex」恒 200 长：同前缀异 id 靠全长哈希
// 区分（碰撞需哈希同撞，非密码学但完整性足够），并置
// id_truncated=true 明说发生过截断，dispatch 计数汇总。
const ID_MAX = 200;
function truncateId(raw) {
  const s = String(raw ?? '');
  if (s.length <= ID_MAX) return { id: s, id_truncated: false };
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193);
    h2 = Math.imul(h2 ^ s.charCodeAt(s.length - 1 - i), 0x811c9dc5);
  }
  const hash = (h1 >>> 0).toString(16).padStart(8, '0')
    + (h2 >>> 0).toString(16).padStart(8, '0');
  return { id: `${s.slice(0, ID_MAX - 17)}#${hash}`, id_truncated: true };
}

// ---------------------------------------------------------------- 归一化

/** 主机任务防御式归一化（字段容错截断，不保留 raw；前端只读归一化字段）。 */
export function normalizeTask(raw) {
  const t = isObj(raw) ? raw : {};
  const status = String(t.status ?? t.state ?? 'unknown').toLowerCase().slice(0, 64);
  const progressRaw = t.progress ?? t.percent;
  const { id, id_truncated } = truncateId(t.id ?? t.task_id ?? t.card_id ?? '');
  return {
    id,
    ...(id_truncated ? { id_truncated: true } : {}),
    title: String(t.title ?? t.name ?? t.summary ?? t.goal ?? '(无标题任务)').slice(0, 200),
    status,
    terminal: TERMINAL_STATUSES.has(status),
    needs_you: t.needs_you === true || t.pending === true
      || ['waiting', 'pending', 'blocked', 'needs-input', 'awaiting'].includes(status),
    progress: typeof progressRaw === 'number' && Number.isFinite(progressRaw)
      ? clamp(progressRaw > 1 ? progressRaw / 100 : progressRaw, 0, 1) : null,
    created_at: stamp(t.created_at ?? t.created),
    updated_at: stamp(t.updated_at ?? t.updated),
  };
}

export function normalizeRecallItem(raw) {
  const t = isObj(raw) ? raw : {};
  const { id, id_truncated } = truncateId(t.id ?? '');
  return {
    id,
    ...(id_truncated ? { id_truncated: true } : {}),
    text: String(t.text ?? t.content ?? t.memory ?? t.statement ?? t.label ?? '').slice(0, 4000),
    score: [t.score, t.activation, t.confidence].find((x) => typeof x === 'number' && Number.isFinite(x)) ?? null,
    kind: typeof t.kind === 'string' ? t.kind.slice(0, 64) : null,
    source: typeof t.source === 'string' ? t.source.slice(0, 200) : null,
  };
}

export function extractList(body, keys) {
  if (Array.isArray(body)) return body;
  if (isObj(body)) {
    for (const k of keys) if (Array.isArray(body[k])) return body[k];
  }
  return null;
}
