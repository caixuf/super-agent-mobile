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

// ---------------------------------------------------------------- 归一化

/** 主机任务防御式归一化（字段容错截断，不保留 raw；前端只读归一化字段）。 */
export function normalizeTask(raw) {
  const t = isObj(raw) ? raw : {};
  const status = String(t.status ?? t.state ?? 'unknown').toLowerCase().slice(0, 64);
  const progressRaw = t.progress ?? t.percent;
  return {
    id: String(t.id ?? t.task_id ?? t.card_id ?? '').slice(0, 200),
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
  return {
    id: String(t.id ?? '').slice(0, 200),
    text: String(t.text ?? t.content ?? t.memory ?? '').slice(0, 4000),
    score: typeof t.score === 'number' && Number.isFinite(t.score) ? t.score : null,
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
