// M9 connect 子模块：错误码别名、端点清单与内部上限（单一真相源在 errors.js）。
// 拆分自 connect.js（R2 P1-11）；对外导出面仍由 connect.js 统一 re-export。

import { ERR } from '../errors.js';

// 错误码单一真相源在 errors.js（BAD_TRANSITION 已并入冻结表）；本地别名保持调用点不变。
export const CONNECT_ERR = Object.freeze({
  NOT_CONFIGURED: ERR.CONNECT_NOT_CONFIGURED,
  AUTH: ERR.CONNECT_AUTH,
  OFFLINE: ERR.CONNECT_OFFLINE,
  TIMEOUT: ERR.CONNECT_TIMEOUT,
  SERVER: ERR.CONNECT_SERVER,
  BAD_RESPONSE: ERR.CONNECT_BAD_RESPONSE,
  BUSY: ERR.CONNECT_BUSY,
  ABORTED: ERR.CONNECT_ABORTED,
  STREAM_BROKEN: ERR.CONNECT_STREAM_BROKEN,
  PAIRING_INVALID: ERR.CONNECT_PAIRING_INVALID,
  PAIRING_EXPIRED: ERR.CONNECT_PAIRING_EXPIRED,
  PAIRING_REJECTED: ERR.CONNECT_PAIRING_REJECTED,
  FINGERPRINT_MISMATCH: ERR.CONNECT_FINGERPRINT_MISMATCH,
  ENDPOINT_MISSING: ERR.CONNECT_ENDPOINT_MISSING,
  WEAK_TOKEN: ERR.CONNECT_WEAK_TOKEN,
  BAD_TRANSITION: ERR.CONNECT_BAD_TRANSITION,
  INSECURE_URL: ERR.SEC_INSECURE_URL, // 复用 M8 冻结码
  STORAGE_UNAVAILABLE: ERR.STORAGE_UNAVAILABLE,
});

// 端点清单与实际调用面一致（R2 线 F）：verified=本客户端真调用且主机已核实；
// verified_not_called=主机端点已核实存在但本客户端零调用（不得误读为已接通）；
// proposed_not_called=提案契约、主机未实现、本客户端仅 pair 有调用尝试（404 明说），
// health 零调用。lifecycle/health 均未接通，勿据清单宣称已用。
export const HOST_ENDPOINTS = Object.freeze({
  verified: Object.freeze([
    'POST /api/chat/stream', 'GET /api/tasks', 'GET /api/tasks/pending',
    'GET /api/memories/recall',
  ]),
  verified_not_called: Object.freeze(['GET /api/memories/lifecycle']),
  proposed: Object.freeze(['POST /api/pair', 'GET /api/health']),
  proposed_not_called: Object.freeze(['GET /api/health']),
});

export const CFG_KEY = 'connect_cfg_v1';       // secureStore 内整份配置（含 token）
export const LEGACY_SYNC_KEY = 'sync_cfg';     // M7/旧 api.js 配置，水合时采纳
export const JSON_CAP = 2 * 1024 * 1024;
export const SSE_LINE_CAP = 256 * 1024;
// 单个 SSE 事件 data: 行累积总帽（R10-1）：单行帽在、事件总长
// 旧口径无帽，永不发空行的 data: 行可无限累积（idle 被 chunk
// 重置、总超时默认不限）。与 JSON_CAP 同口径，超限明说拒绝。
export const SSE_EVENT_CAP = JSON_CAP;
export const TEXT_CAP = 200 * 1000;
export const EVENT_CAP = 10000;
// dispatch cards 留存张数帽（R11-2）：单卡已归一化截断且不留 raw
// （~1KB/卡），再加张数帽封顶留存总量；超帽新卡不留存、
// truncated=true + cards_dropped 计数明说，已留存卡的更新不受限。
export const CARD_CAP = 1000;
// dispatch 默认总时限（R11-3②）：keepalive 注释行会重置 idle，
// 旧口径总超时默认不限+装配层无取消路径=可无限消费。默认 1 小时
// 封顶（长任务够用、partial 保留明说），调用方显式 timeoutMs:0
// 才是无限（自担），signal 取消路径照旧。
export const DISPATCH_DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;
export const DOMAIN_TOKEN_MIN = 16;

export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
