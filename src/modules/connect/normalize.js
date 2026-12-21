// M9 connect 子模块：主机任务/召回防御式归一化（纯函数，保留 raw）。
// 拆分自 connect.js（R2 P1-11）。

import { isObj, clamp } from './constants.js';

const TERMINAL_STATUSES = new Set([
  'done', 'completed', 'complete', 'success', 'succeeded',
  'failed', 'failure', 'error', 'cancelled', 'canceled', 'aborted',
]);

// ---------------------------------------------------------------- 归一化

/** 主机任务防御式归一化（字段容错，保留 raw；前端只读归一化字段）。 */
export function normalizeTask(raw) {
  const t = isObj(raw) ? raw : {};
  const status = String(t.status ?? t.state ?? 'unknown').toLowerCase();
  const progressRaw = t.progress ?? t.percent;
  return {
    id: String(t.id ?? t.task_id ?? t.card_id ?? ''),
    title: String(t.title ?? t.name ?? t.summary ?? t.goal ?? '(无标题任务)').slice(0, 200),
    status,
    terminal: TERMINAL_STATUSES.has(status),
    needs_you: t.needs_you === true || t.pending === true
      || ['waiting', 'pending', 'blocked', 'needs-input', 'awaiting'].includes(status),
    progress: typeof progressRaw === 'number' && Number.isFinite(progressRaw)
      ? clamp(progressRaw > 1 ? progressRaw / 100 : progressRaw, 0, 1) : null,
    created_at: t.created_at ?? t.created ?? null,
    updated_at: t.updated_at ?? t.updated ?? null,
    raw: t,
  };
}

export function normalizeRecallItem(raw) {
  const t = isObj(raw) ? raw : {};
  return {
    id: String(t.id ?? ''),
    text: String(t.text ?? t.content ?? t.memory ?? '').slice(0, 4000),
    score: typeof t.score === 'number' && Number.isFinite(t.score) ? t.score : null,
    kind: typeof t.kind === 'string' ? t.kind : null,
    source: typeof t.source === 'string' ? t.source : null,
    raw: t,
  };
}

export function extractList(body, keys) {
  if (Array.isArray(body)) return body;
  if (isObj(body)) {
    for (const k of keys) if (Array.isArray(body[k])) return body[k];
  }
  return null;
}
