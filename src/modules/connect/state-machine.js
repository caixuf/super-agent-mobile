// M9 connect 子模块：连接状态机（词表冻结 + 显式转移表 + 守卫）。
// 拆分自 connect.js（R2 P1-11：1524 行上帝模块无转移表、setState 靠调用点自觉）。
//
// 转移表口径（契约 docs/connect-contract.md §2 同步）：
//   - 同态自转移合法（探活/成功回写重复确认同一状态，不算非法）；
//   - unpaired 只能去 pairing（扫码）/ connecting（手动配置探活）/ offline
//     （水合采纳已存配置，未证实不宣称已连）；直达 connected/auth-failed 非法
//     ——没有配置就没有「已连/鉴权失败」，那是状态撒谎；
//   - auth-failed 恢复必须经 connecting（probe/改配置/重新配对），不许被
//     迟到的在途成功直接写回 connected（代际守卫之外的第二道闸）；
//   - pairing 不直达 connected（R3 口径对齐：表内禁，非靠调用顺序）；
//     配对成功经 connecting 探活定状态，配对失败回配对前状态——
//     prev=connected 时经 connecting 重新探活定状态（旧配置不毁，
//     但不凭记忆宣称已连）；pairing 可回 unpaired/offline/auth-failed/connecting；
//   - 其余已配置态（connecting/connected/offline）互转合法：调用成功自愈、
//     网络失败降级、401 鉴权失败、unpair 回 unpaired、重新配对进 pairing。
// 非法转移：同步生命周期调用 setState 抛 connect/bad-transition 明说且状态
// 不变；异步在途回写（noteSuccess/noteFailure）拒绝转移、记 last_error 与
// rejected_transitions 计数并 emit，不掩盖请求本身的结果。

import { SaError } from '../errors.js';
import { CONNECT_ERR } from './constants.js';

export const CONNECT_STATES = Object.freeze([
  'unpaired', 'pairing', 'connecting', 'connected', 'offline', 'auth-failed',
]);

export const STATE_LABELS = Object.freeze({
  unpaired: '未配置', pairing: '配对中', connecting: '连接中',
  connected: '已连', offline: '断连降级', 'auth-failed': '鉴权失败',
});

export const CONNECT_TRANSITIONS = Object.freeze({
  unpaired: Object.freeze(['unpaired', 'pairing', 'connecting', 'offline']),
  pairing: Object.freeze(['pairing', 'connecting', 'unpaired', 'offline', 'auth-failed']),
  connecting: Object.freeze(['connecting', 'connected', 'offline', 'auth-failed', 'pairing', 'unpaired']),
  connected: Object.freeze(['connected', 'connecting', 'offline', 'auth-failed', 'pairing', 'unpaired']),
  offline: Object.freeze(['offline', 'connecting', 'connected', 'auth-failed', 'pairing', 'unpaired']),
  'auth-failed': Object.freeze(['auth-failed', 'connecting', 'offline', 'pairing', 'unpaired']),
});

export function isLegalConnectTransition(from, to) {
  return Array.isArray(CONNECT_TRANSITIONS[from])
    && CONNECT_TRANSITIONS[from].includes(to);
}

/** 守卫：非法转移抛 SaError(connect/bad-transition)，调用方状态保持不变。 */
export function assertConnectTransition(from, to) {
  if (!CONNECT_STATES.includes(to)) {
    throw new SaError(CONNECT_ERR.BAD_TRANSITION,
      `连接状态非法：未知状态「${String(to)}」（词表：${CONNECT_STATES.join('/')}），状态保持「${from}」`,
      { retryable: false });
  }
  if (!isLegalConnectTransition(from, to)) {
    throw new SaError(CONNECT_ERR.BAD_TRANSITION,
      `连接状态转移非法：${from} → ${to} 不在转移表内，已拒绝且状态保持「${from}」`,
      { retryable: false });
  }
  return to;
}
