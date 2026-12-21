// M9 connect 子模块：私密模式出站闸（fail-closed，R2 可靠性席 E4）。
//
// 病根：旧 privateModeOn() catch→false，配置损坏/未水合/读抛错时私密模式
// 静默失效、dispatch/recallHost 照常出站——闸的失败方向反了。
// 新口径三态：
//   on      私密模式确认开启 → 拒绝出站（detail=private-mode-paused）
//   off     私密模式确认关闭（已水合且配置可解析且 privateMode!==true，
//           或注入函数明确返回 false）→ 放行
//   unknown 无法确认（未水合/水合失败/配置解析失败/配置形状非法/
//           privateMode 非布尔/读抛错/注入函数抛错或返回非布尔）
//           → 拒绝出站并明说原因（detail=private-mode-unknown），
//           绝不默认放行。connection.privateMode 对 unknown 返回 true，
//           M7 sync 同闸暂停（队列留存，不发请求）。
// 单一真相源不变：llm_cfg.privateMode（M6 落盘）。本模块自读原始配置
// 区分「确无配置」与「读不到」，不依赖 M8 isPrivateModeEnabled 的
// fail-open 兜底（该函数口径归 M8 线，本闸不绕过它另造开关状态）。

import { SECURE_KEYS } from '../security.js';

export const PRIVATE_GATE_REASONS = Object.freeze({
  ON: 'private-mode-on',
  OFF: 'private-mode-off',
  NOT_HYDRATED: 'not-hydrated',
  HYDRATION_FAILED: 'hydration-failed',
  READ_FAILED: 'read-failed',
  PARSE_FAILED: 'parse-failed',
  SHAPE_INVALID: 'shape-invalid',
  INJECTED_THREW: 'injected-threw',
  INJECTED_NON_BOOLEAN: 'injected-non-boolean',
});

const REASON_LABELS = Object.freeze({
  'not-hydrated': '私密模式配置尚未水合完成',
  'hydration-failed': '安全区水合失败，读不到私密模式配置',
  'read-failed': '读取私密模式配置失败',
  'parse-failed': '私密模式配置损坏（JSON 解析失败）',
  'shape-invalid': '私密模式配置形状非法',
  'injected-threw': '私密模式判定函数抛错',
  'injected-non-boolean': '私密模式判定函数返回非布尔值',
});

export function privateGateReasonLabel(reason) {
  return REASON_LABELS[reason] || '私密模式状态无法确认';
}

/**
 * 判定私密闸三态。入参：
 * {secureStore, isPrivateMode?, hydrated, hydrationFailed}
 * 注入 isPrivateMode 时以注入为真相源（组装层断言），不看水合；
 * 否则读 secureStore 的 llm_cfg 原始值。
 */
export function readPrivateGate({ secureStore, isPrivateMode, hydrated = true, hydrationFailed = false } = {}) {
  if (typeof isPrivateMode === 'function') {
    let v;
    try { v = isPrivateMode(); } catch {
      return { state: 'unknown', reason: PRIVATE_GATE_REASONS.INJECTED_THREW };
    }
    if (v === true) return { state: 'on', reason: PRIVATE_GATE_REASONS.ON };
    if (v === false) return { state: 'off', reason: PRIVATE_GATE_REASONS.OFF };
    return { state: 'unknown', reason: PRIVATE_GATE_REASONS.INJECTED_NON_BOOLEAN };
  }
  if (hydrationFailed) return { state: 'unknown', reason: PRIVATE_GATE_REASONS.HYDRATION_FAILED };
  if (!hydrated) return { state: 'unknown', reason: PRIVATE_GATE_REASONS.NOT_HYDRATED };
  let raw;
  try {
    raw = secureStore?.get?.(SECURE_KEYS.LLM_CFG);
  } catch {
    return { state: 'unknown', reason: PRIVATE_GATE_REASONS.READ_FAILED };
  }
  if (raw === null || raw === undefined || raw === '') {
    // 已水合且确无 llm_cfg：从未配置过私密模式，确认关闭。
    return { state: 'off', reason: PRIVATE_GATE_REASONS.OFF };
  }
  if (typeof raw !== 'string') {
    return { state: 'unknown', reason: PRIVATE_GATE_REASONS.SHAPE_INVALID };
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch {
    return { state: 'unknown', reason: PRIVATE_GATE_REASONS.PARSE_FAILED };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { state: 'unknown', reason: PRIVATE_GATE_REASONS.SHAPE_INVALID };
  }
  if (parsed.privateMode === true) return { state: 'on', reason: PRIVATE_GATE_REASONS.ON };
  if (parsed.privateMode === false || parsed.privateMode === undefined) {
    return { state: 'off', reason: PRIVATE_GATE_REASONS.OFF };
  }
  // privateMode 存在但非布尔（如字符串 "true"）：口径含糊，按无法确认处理。
  return { state: 'unknown', reason: PRIVATE_GATE_REASONS.SHAPE_INVALID };
}
