// 共享错误码（契约 docs/backend-modules-contract.md §3，冻结版 v1；
// 2026-12-21 集成收口并入 M9 connect/*、M10 secretary/*、M5 extraction/failed，
// 各模块本地常量 CONNECT_ERR/SECRETARY_ERR 改为引用本表，单一真相源）。
// 唯一跨模块共享文件：改动须协调者批准并升契约版本号。
// 原则：错误显式、分类、可观测；禁止静默吞错返回空。降级允许，但必须在 state/stats 明说。

export class SaError extends Error {
  /**
   * @param {string} code ERR 枚举值，如 'storage/corrupt'
   * @param {string} message 面向用户可读的中文说明（不得含 key/token 等凭据）
   * @param {{retryable?: boolean, cause?: unknown, partial?: string, retryAfterMs?: number}} [opts]
   *   partial: 流式中断时已生成的部分内容（LLM_STREAM_BROKEN 用）
   *   retryAfterMs: 限流时服务端建议的等待毫秒（LLM_RATE_LIMIT 用）
   */
  constructor(code, message, { retryable = false, cause, partial, retryAfterMs } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'SaError';
    this.code = code;
    this.retryable = retryable;
    if (partial !== undefined) this.partial = partial;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

export const ERR = Object.freeze({
  STORAGE_CORRUPT: 'storage/corrupt',
  STORAGE_QUOTA: 'storage/quota',
  STORAGE_UNAVAILABLE: 'storage/unavailable',
  MIGRATION_FAILED: 'storage/migration-failed',
  IMPORT_INVALID: 'storage/import-invalid',
  EMBED_LOAD_FAILED: 'embed/load-failed',
  EMBED_INFER_FAILED: 'embed/infer-failed',
  LLM_NOT_CONFIGURED: 'llm/not-configured',
  LLM_AUTH: 'llm/auth', // 401/403
  LLM_RATE_LIMIT: 'llm/rate-limit', // 429，带 retryAfterMs
  LLM_SERVER: 'llm/server', // 5xx
  LLM_NETWORK: 'llm/network',
  LLM_TIMEOUT: 'llm/timeout',
  LLM_ABORTED: 'llm/aborted',
  LLM_BAD_RESPONSE: 'llm/bad-response',
  LLM_STREAM_BROKEN: 'llm/stream-broken', // 带 partial
  SYNC_NOT_CONFIGURED: 'sync/not-configured',
  SYNC_AUTH: 'sync/auth',
  SYNC_OFFLINE: 'sync/offline',
  SYNC_CONFLICT: 'sync/conflict',
  SYNC_SERVER: 'sync/server',
  GOV_REJECTED: 'gov/rejected',
  SEC_INSECURE_URL: 'security/insecure-url',
  // M5 extraction
  EXTRACTION_FAILED: 'extraction/failed',
  // M9 connect（docs/connect-contract.md §5）
  CONNECT_NOT_CONFIGURED: 'connect/not-configured',
  CONNECT_AUTH: 'connect/auth',
  CONNECT_OFFLINE: 'connect/offline',
  CONNECT_TIMEOUT: 'connect/timeout',
  CONNECT_SERVER: 'connect/server',
  CONNECT_BAD_RESPONSE: 'connect/bad-response',
  CONNECT_BUSY: 'connect/busy',
  CONNECT_ABORTED: 'connect/aborted',
  CONNECT_STREAM_BROKEN: 'connect/stream-broken', // 带 partial
  CONNECT_PAIRING_INVALID: 'connect/pairing-invalid',
  CONNECT_PAIRING_EXPIRED: 'connect/pairing-expired',
  CONNECT_PAIRING_REJECTED: 'connect/pairing-rejected',
  CONNECT_FINGERPRINT_MISMATCH: 'connect/fingerprint-mismatch',
  CONNECT_ENDPOINT_MISSING: 'connect/endpoint-missing',
  CONNECT_BAD_TRANSITION: 'connect/bad-transition', // R2 状态机守卫，值冻结
  CONNECT_WEAK_TOKEN: 'connect/weak-token',
  // M10 secretary
  SECRETARY_INVALID: 'secretary/invalid-input',
  SECRETARY_INVALID_TIME: 'secretary/invalid-time',
  SECRETARY_NOT_FOUND: 'secretary/not-found',
  SECRETARY_BAD_TRANSITION: 'secretary/bad-transition',
  SECRETARY_ALREADY_DECIDED: 'secretary/already-decided',
  SECRETARY_CONFIRM_REQUIRED: 'secretary/confirm-required',
  SECRETARY_PERMISSION_DENIED: 'secretary/permission-denied',
  SECRETARY_NATIVE_UNAVAILABLE: 'secretary/native-unavailable',
  SECRETARY_OCR_UNAVAILABLE: 'secretary/ocr-unavailable',
  SECRETARY_SPEECH_UNAVAILABLE: 'secretary/speech-unavailable',
  SECRETARY_STORE_CORRUPT: 'secretary/store-corrupt',
  SECRETARY_QUOTA: 'secretary/quota',
  SECRETARY_NOT_LOADED: 'secretary/not-loaded', // R3 P2 未 load 写守卫（原 invalid-input 语义误导）
});
