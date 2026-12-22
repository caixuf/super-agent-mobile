// M9 connect —— 连接 super-agent 后端（一等功能，契约 docs/connect-contract.md）
//
// 双层产品：App 独立助理层开箱完整可用；连接自部署 super-agent 解锁重活
// （派单/卡片进度/需要你/主机记忆召回）。断连诚实降级回独立助理模式
// （mode:'standalone'），不设功能墙、不假装已连。
//
// 部署三档：一档家里电脑/NAS（局域网直连、出门 Tailscale，零新增成本）、
// 二档自购云服务器（域名+HTTPS+强 token，月租量级）、三档只用 App 零部署。
// 地址形态 lan/tailscale/domain/loopback 分类与分形态诊断见契约 §1/§6。
//
// 诚实边界（不冒充已通）：
//   - 主机已核实端点：POST /api/chat/stream、GET /api/tasks、
//     GET /api/tasks/pending、GET /api/memories/recall（2026-12-21 实打 401 非 404）。
//   - POST /api/pair 为提案契约，主机未实现：404 显式报错引导手动配置。
//   - 家里 Workbench 绑 127.0.0.1:8765 时手机直连不通是预期卡点，
//     解决为改绑或 tailscale serve，diagnose() 给排查清单不冒充已通。
//   - 局域网 http 在真机大概率被 Android cleartext 策略直接拦截（仅
//     localhost 放行，原生桥与 WebView fetch 同受 network_security_config
//     约束）；warning 明说，解决路径 HTTPS（tailscale serve）/
//     Tailscale 地址（与 M6 llm 本地端点同口径）。
//   - 出站通道（迁桥波）：bearer 主路径默认走原生 HttpStream 桥
//     （与 llm/providers/settings 测试连接同通道，不受主机 CORS 头
//     约束，消「测试通≠实际通」裂缝）；桥不可用（Web 环境/插件未
//     注册）诚实回落全局 fetch 且受 CORS 约束，health.transport
//     明说当前通道（native-bridge/web-fetch/injected）。真主机联调
//     仍未做，迁桥不等于已通。
//   - 无证书 pinning（桥与 WebView fetch 均无 pinning API 暴露）：
//     指纹只做带外一致性校验（二维码 fp 与配对响应回显比对后才存
//     token），不宣称 TLS 层防中间人。
//   - 飞书 session 鉴权为次选（跨源 cookie/CSRF 头名待主机确认），
//     主路径 token。桥无 cookie jar、credentials 字段被桥忽略，
//     该模式保留 WebView fetch（credentials:'include'，仍受 CORS
//     约束，transport 明说 web-fetch），不盲迁静默打断。
//
// 安全纪律：长期 token 只进 M8 secureStore（键 connect_cfg_v1），cfg 回显
// 永不带 token 本体；错误 message 过 redact 且精确抹除当前 token/配对码；
// 派单与配对不自动重试（非幂等/一次性码），GET 幂等重试有界；
// auth-failed 快速失败不拿坏 token 刷主机；配置代际守卫防旧在途请求回写状态；
// 私密模式闸 fail-closed（无法确认即拒绝出站，见 connect/private-gate.js）；
// 状态转移过显式转移表守卫（见 connect/state-machine.js）。
//
// 文件拆分（R2 P1-11，原 1524 行单文件）：本文件只剩工厂组装（状态/健康度/
// 重连/探活/配置生命周期/任务面/水合/公共面），职责子模块在 connect/ 下：
// constants（错误码/上限）、state-machine（转移表）、endpoint（形态校验）、
// pairing（配对 payload）、guide（部署档位/诊断）、normalize（归一化）、
// private-gate（私密闸）、http（HTTP 基础层）、dispatch（SSE 派单）。
// 对外导出 API 不变（新增 CONNECT_TRANSITIONS/isLegalConnectTransition）。
//
// 依赖（无环）：errors（SaError）、security（secureStore/redact）、
// native-http（M12 resolveOutboundFetch 默认出站通道）、connect/*
// 子模块。工厂 createConnect(deps) 供测试注入，单例 connect 为
// 默认环境组装；M7 经 configureSync({connection: connect}) 消费。

import { SaError } from './errors.js';
import {
  secureStore as defaultSecureStore,
  redact,
} from './security.js';
import {
  CONNECT_ERR, CFG_KEY, LEGACY_SYNC_KEY, DOMAIN_TOKEN_MIN, isObj, clamp,
} from './connect/constants.js';
import {
  CONNECT_STATES, STATE_LABELS, CONNECT_TRANSITIONS,
  isLegalConnectTransition, assertConnectTransition,
} from './connect/state-machine.js';
import { classifyEndpointForm, validateConnectEndpoint } from './connect/endpoint.js';
import {
  PAIRING_PROTOCOL, normalizeFingerprint, parsePairingPayload, encodePairingPayload,
} from './connect/pairing.js';
import { deploymentGuide, diagnoseConnection } from './connect/guide.js';
import { normalizeTask, normalizeRecallItem, extractList } from './connect/normalize.js';
import { readPrivateGate, privateGateReasonLabel } from './connect/private-gate.js';
import { createHttpClient, buildFetchInit } from './connect/http.js';
import { createDispatch } from './connect/dispatch.js';
import { resolveOutboundFetch } from './native-http.js';

export {
  CONNECT_ERR, CONNECT_STATES, STATE_LABELS, CONNECT_TRANSITIONS,
  isLegalConnectTransition,
  classifyEndpointForm, validateConnectEndpoint,
  PAIRING_PROTOCOL, normalizeFingerprint, parsePairingPayload, encodePairingPayload,
  deploymentGuide, diagnoseConnection, normalizeTask, normalizeRecallItem,
};
export { HOST_ENDPOINTS } from './connect/constants.js';

// ---------------------------------------------------------------- 工厂

/**
 * 创建连接实例。deps 注入（测试/组装）：
 * {secureStore, fetchImpl（注入优先；缺省按请求解析原生桥→全局
 *  fetch 回落，飞书 session 例外见文件头）, now, random, sleep,
 *  setTimeout, clearTimeout,
 *  autoProbe=true, autoReconnect=true, maxReconnectAttempts=8,
 *  isPrivateMode?():boolean（缺省读 llm_cfg.privateMode 单一真相源；
 *  抛错/返回非布尔/配置损坏/未水合一律 fail-closed 拒绝出站并明说）,
 *  device:{name,platform,app_version}}
 * 单例 connect 为默认环境；测试用工厂隔离状态与 mock server。
 */
export function createConnect(deps = {}) {
  const secureStore = deps.secureStore || defaultSecureStore;
  const now = deps.now || Date.now;
  const random = deps.random || Math.random;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const setTimer = deps.setTimeout || setTimeout;
  const clearTimer = deps.clearTimeout || clearTimeout;
  const autoProbe = deps.autoProbe !== false;
  const autoReconnect = deps.autoReconnect !== false;
  const maxReconnectAttempts = deps.maxReconnectAttempts ?? 8;
  const device = {
    name: deps.device?.name || 'super-agent-client', // 客户端自报字段，缺省通用名不绑 mobile
    platform: deps.device?.platform || safePlatform(),
    app_version: deps.device?.app_version || '0.1.0',
  };

  let state = 'unpaired';
  let cfg = null; // {base,token,auth,csrf_token,form,tier,host_name,host_version,
                  //  fingerprint,source,paired_at,device_id,model}
  let generation = 0; // 配置代际：旧在途请求不许回写新配置的状态
  let lastOkAt = null;
  let lastProbeAt = null;
  let latencyMs = null;
  let lastError = null; // {code,message,detail,at}
  let consecutiveFailures = 0;
  let warnings = [];
  let manualDisconnect = false;
  let reconnectAttempt = 0;
  let nextRetryAt = null;
  let reconnectTimer = null;
  let probeInFlight = null;
  let pairing = false;
  let listenerErrors = 0;
  let rejectedTransitions = 0; // 非法转移被守卫拒绝的次数（health 明说）
  // 私密闸水合跟踪：secureStore.ready 未 settle 前私密状态无法确认，
  // dispatch/recallHost fail-closed；ready reject 同理（见 private-gate）。
  let privateHydrated = !(secureStore.ready && typeof secureStore.ready.then === 'function');
  let privateHydrationFailed = false;
  if (!privateHydrated) {
    secureStore.ready.then(
      () => { privateHydrated = true; },
      () => { privateHydrationFailed = true; },
    );
  }
  const listeners = new Set();
  const secrets = new Set(); // 当前 token/配对码，错误信息精确抹除

  // 出站通道按请求解析（迁桥波，R16 P3 收单源）：outbound(init)
  // 是唯一判定源——注入 fetchImpl 优先；init.credentials===
  // 'include'（飞书 session 靠 WebView cookie jar，桥无 cookie
  // 存储且忽略 credentials，该次选模式保留全局 fetch 不盲迁）；
  // 其余缺省原生 HttpStream 桥优先（与 llm/providers 同通道，
  // 绕 CORS），桥不可用回落全局 fetch、皆无报 none。实际请求
  // 与 health.transport 同喂此函数：health 用 buildFetchInit(cfg)
  // 构造与真实请求同源的等价 init，不再按 cfg.auth 另判一源
  // （旧双判定源只因 fetchInit 是唯一置位源才等价，可静默分叉）。
  // 逐请求解析而非工厂期冻结：桥晚注入不被单例创建时间锁死。
  function outbound(init) {
    if (deps.fetchImpl) return { fetchImpl: deps.fetchImpl, transport: 'injected' };
    if (init?.credentials === 'include') {
      if (typeof globalThis.fetch !== 'function') {
        return {
          fetchImpl: async () => {
            throw new TypeError('无可用出站通道：飞书 session 需 WebView fetch 且环境无 fetch 实现');
          },
          transport: 'none',
        };
      }
      return { fetchImpl: (u, i) => globalThis.fetch(u, i), transport: 'web-fetch' };
    }
    return resolveOutboundFetch();
  }
  function transport() {
    // 未配置无当前出站通道：报 'none' 明说，不拿「若出站将走的
    // 通道」冒充当前通道（R16 架构席 P3-1 附带）。
    if (!cfg) return 'none';
    return outbound(buildFetchInit(cfg)).transport;
  }
  const fetchImpl = (url, init) => outbound(init).fetchImpl(url, init);

  function safePlatform() {
    try { return globalThis.Capacitor?.getPlatform?.() || 'web'; } catch { return 'web'; }
  }
  function scrub(text) {
    let s = redact(String(text ?? ''));
    for (const secret of secrets) {
      if (secret && secret.length >= 4) s = s.split(secret).join('***');
    }
    return s;
  }
  function makeError(code, message, { retryable = false, cause, partial, detail, status, retryAfterMs } = {}) {
    const e = new SaError(code, scrub(message), { retryable, cause, partial, retryAfterMs });
    if (detail !== undefined) e.detail = detail;
    if (status !== undefined) e.status = status;
    return e;
  }
  function randomId(prefix) {
    try {
      if (globalThis.crypto?.randomUUID) return `${prefix}-${globalThis.crypto.randomUUID()}`;
    } catch { /* 落到随机串 */ }
    let s = '';
    for (let i = 0; i < 16; i++) s += Math.floor(random() * 16).toString(16);
    return `${prefix}-${s}`;
  }

  // 私密模式闸（与 M6/M7 同一真相源 llm_cfg.privateMode，fail-closed）：
  // 确认开启或无法确认（未水合/配置损坏/读失败/注入判定异常）时派单与
  // 主机召回一律拒绝发出并明说原因，绝不默认放行；health 明说
  // private_mode_paused/private_mode_unknown，connection.privateMode 对
  // unknown 返回 true 使 M7 sync 同闸暂停。探活/任务列表为无内容读，
  // 不在此闸（token 仍只发给用户自配主机）。
  function privateGate() {
    return readPrivateGate({
      secureStore,
      isPrivateMode: deps.isPrivateMode,
      hydrated: privateHydrated,
      hydrationFailed: privateHydrationFailed,
    });
  }
  function privateModeOn() {
    return privateGate().state !== 'off';
  }
  function gatePrivate(flow) {
    const gate = privateGate();
    if (gate.state === 'on') {
      throw makeError('gov/rejected',
        `私密模式已开启：${flow}已暂停，未向主机发出；关掉私密模式再试`,
        { detail: 'private-mode-paused' });
    }
    if (gate.state === 'unknown') {
      throw makeError('gov/rejected',
        `无法确认私密模式状态（${privateGateReasonLabel(gate.reason)}）：${flow}已拒绝发出（fail-closed，不默认放行）；请等配置水合完成或检查/修复模型配置后重试`,
        { detail: 'private-mode-unknown', retryable: true });
    }
  }
  // ---- 快照与订阅 ----
  // 配对 token 过期（R2 线 F）：expires_at 落盘保存；过期明说且拒绝出站，
  // 不拿过期 token 撞主机 401 含糊带过。null=主机未给过期（不臆造）。
  const tokenExpired = () => !!(cfg?.expires_at && cfg.expires_at <= now());
  function health() {
    return {
      state,
      state_label: STATE_LABELS[state],
      mode: state === 'connected' ? 'host-enhanced' : 'standalone',
      configured: !!cfg,
      form: cfg?.form ?? null,
      tier: cfg?.tier ?? null,
      base: cfg?.base ?? null,
      host_name: cfg?.host_name ?? null,
      host_version: cfg?.host_version ?? null,
      auth: cfg?.auth ?? null,
      has_token: !!cfg?.token,
      fingerprint_short: cfg?.fingerprint ? cfg.fingerprint.slice(0, 12) : null,
      latency_ms: latencyMs,
      last_ok_at: lastOkAt,
      last_probe_at: lastProbeAt,
      last_error: lastError ? { ...lastError } : null,
      consecutive_failures: consecutiveFailures,
      next_retry_at: nextRetryAt,
      manual_disconnect: manualDisconnect,
      private_mode_paused: privateGate().state !== 'off',
      private_mode_unknown: privateGate().state === 'unknown',
      private_gate_reason: privateGate().state === 'off' ? null : privateGate().reason,
      rejected_transitions: rejectedTransitions,
      expires_at: cfg?.expires_at ?? null,
      token_expired: tokenExpired(),
      // 当前出站通道明说（迁桥波，单源 outbound(init)）：native-
      // bridge 不受 CORS 约束；web-fetch 为桥不可用回落或飞书
      // session cookie 例外，受主机 CORS 约束；injected 为测试/
      // 组装注入；none 为未配置或桥与 fetch 皆无。
      transport: transport(),
      storage_backend: secureStore.backend || 'unknown',
      warnings: [...warnings],
    };
  }
  function emit() {
    const snap = health();
    for (const fn of [...listeners]) {
      try { fn(snap); } catch { listenerErrors += 1; }
    }
  }
  // 同步生命周期转移：过转移表守卫，非法转移抛 connect/bad-transition
  // 明说且状态不变（不靠调用点自觉）。
  function setState(next) {
    assertConnectTransition(state, next);
    state = next;
    emit();
  }
  // 异步在途回写转移：非法转移拒绝执行、记 last_error 与计数并 emit 明说，
  // 不抛错掩盖请求本身的结果（如迟到成功撞 auth-failed 不许写回 connected）。
  function transitionFromAsync(next, source) {
    if (isLegalConnectTransition(state, next)) {
      state = next;
      return true;
    }
    rejectedTransitions += 1;
    recordError(makeError(CONNECT_ERR.BAD_TRANSITION,
      `连接状态转移非法：${state} → ${next}（${source} 回写）不在转移表内，已拒绝且状态保持「${state}」`,
      { detail: 'bad-transition' }));
    return false;
  }
  function recordError(err) {
    lastError = {
      code: err.code || 'connect/server',
      message: scrub(err.message || String(err)),
      detail: err.detail ?? null,
      at: now(),
    };
  }

  // ---- 重连退避（auth-failed/手动断开/未配置不自动重试）----
  function cancelReconnect() {
    if (reconnectTimer !== null) { try { clearTimer(reconnectTimer); } catch { /* noop */ } }
    reconnectTimer = null;
    nextRetryAt = null;
  }
  function scheduleReconnect() {
    cancelReconnect();
    if (!autoReconnect || manualDisconnect || !cfg) return;
    if (tokenExpired()) return; // R3 P1：重连不带过期 token 出站
    if (state === 'auth-failed' || state === 'unpaired' || state === 'pairing') return;
    reconnectAttempt += 1;
    if (reconnectAttempt > maxReconnectAttempts) return; // 停在 offline，人工重试
    const delay = Math.min(1000 * 2 ** (reconnectAttempt - 1), 60_000)
      + Math.floor(random() * 250);
    nextRetryAt = now() + delay;
    reconnectTimer = setTimer(() => {
      reconnectTimer = null;
      nextRetryAt = null;
      probe().catch(() => { /* 失败已记 health 并再排退避 */ });
    }, delay);
    try { reconnectTimer?.unref?.(); } catch { /* 浏览器 timer 无 unref */ }
  }

  // ---- 成功/失败回写（代际守卫）----
  function noteSuccess(gen, { latency, version } = {}) {
    if (gen !== generation) return;
    lastOkAt = now();
    if (typeof latency === 'number') latencyMs = Math.round(latency);
    if (version && cfg) cfg.host_version = String(version).slice(0, 64);
    consecutiveFailures = 0;
    reconnectAttempt = 0;
    lastError = null;
    cancelReconnect();
    if (state !== 'pairing') transitionFromAsync('connected', 'noteSuccess');
    emit();
  }
  function noteFailure(gen, err) {
    if (gen !== generation) return;
    recordError(err);
    consecutiveFailures += 1;
    if (!cfg) { transitionFromAsync('unpaired', 'noteFailure'); emit(); return; }
    if (err.code === CONNECT_ERR.AUTH) {
      transitionFromAsync('auth-failed', 'noteFailure');
      cancelReconnect();
      emit();
      return;
    }
    if (state !== 'pairing') transitionFromAsync('offline', 'noteFailure');
    emit();
    scheduleReconnect();
  }


  // ---- 子模块组装（HTTP 基础层 + SSE 派单，状态经回调回写本工厂）----
  const http = createHttpClient({
    getCfg: () => cfg,
    getGeneration: () => generation,
    fetchImpl, now, sleep, setTimer, clearTimer, makeError, scrub,
    noteSuccess, noteFailure,
  });
  const { authHeaders, rawRequest, readJson, versionOf, getJson } = http;
  const { dispatch } = createDispatch({
    getCfg: () => cfg,
    getGeneration: () => generation,
    gateConfigured, gatePrivate,
    fetchImpl, now, setTimer, clearTimer, makeError, scrub, randomId,
    authHeaders: http.authHeaders, fetchInit: http.fetchInit,
    classifyHttp: http.classifyHttp, networkDetail: http.networkDetail,
    versionOf: http.versionOf,
    noteSuccess, noteFailure,
  });

  function gateConfigured() {
    if (!cfg) {
      throw makeError(CONNECT_ERR.NOT_CONFIGURED,
        '尚未连接主机：当前为独立助理模式，连接后可派重活（部署三档见引导）');
    }
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    if (tokenExpired()) {
      throw makeError(CONNECT_ERR.PAIRING_EXPIRED,
        '配对连接密码已过期：请在主机侧重新生成配对二维码扫码，或手动更新连接密码（未向主机发请求）',
        { detail: 'token-expired' });
    }
    if (state === 'auth-failed') {
      throw makeError(CONNECT_ERR.AUTH,
        '主机鉴权失败：请重新扫码配对或更新连接密码（未向主机发请求）',
        { detail: 'auth-failed-fast' });
    }
  }

  // ---- 探活 ----
  async function probe({ timeoutMs = 8000, signal } = {}) {
    if (!cfg) throw makeError(CONNECT_ERR.NOT_CONFIGURED, '尚未连接主机（独立助理模式）');
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    // R3 P1 expires_at 闸：probe 与 gateConfigured 同口径，过期 token
    // 绝不出站（旧实现 probe 不查过期、带过期 token 转 connected 实测）。
    // 过期转移走合法路径：unpaired 先 offline 再 auth-failed。
    if (tokenExpired()) {
      cancelReconnect();
      const e = makeError(CONNECT_ERR.PAIRING_EXPIRED,
        '配对连接密码已过期：请在主机侧重新生成配对二维码扫码，或手动更新连接密码（未向主机发请求）',
        { detail: 'token-expired' });
      recordError(e);
      if (state === 'unpaired') setState('offline');
      if (state !== 'auth-failed') setState('auth-failed');
      else emit();
      throw e;
    }
    if (probeInFlight) return probeInFlight;
    manualDisconnect = false;
    const gen = generation;
    const prev = state;
    if (prev !== 'connected') setState('connecting');
    lastProbeAt = now();
    probeInFlight = (async () => {
      try {
        const { res, latencyMs: lat, guard } = await rawRequest('/api/tasks/pending', { timeoutMs, signal });
        // 探活只看可达+鉴权，body 坏（非 JSON/读失败）不判死；
        // 但 R11-3①：body 阶段超时/取消/超帽三态不许吞成
        // connected——取消原样上抛（不回写 connected/不清
        // lastError），超时/超帽走 noteFailure 明说状态；
        // guard 罩 settle（R10-1），dispose 收 timer。
        const body = await readJson(res, guard).catch((e) => {
          if (e?.code === CONNECT_ERR.ABORTED || e?.code === CONNECT_ERR.TIMEOUT
            || e?.detail === 'oversize') throw e;
          return null;
        }).finally(() => guard.dispose());
        noteSuccess(gen, { latency: lat, version: versionOf(res, body) });
        return health();
      } catch (e) {
        if (e.code === CONNECT_ERR.ABORTED) {
          if (gen === generation && state === 'connecting') setState(prev === 'connecting' ? 'offline' : prev);
          throw e;
        }
        noteFailure(gen, e);
        throw e;
      } finally {
        probeInFlight = null;
      }
    })();
    return probeInFlight;
  }

  // ---- 配置落盘 ----
  async function persistCfg(next) {
    try {
      await secureStore.set(CFG_KEY, JSON.stringify(next));
    } catch (e) {
      throw makeError(CONNECT_ERR.STORAGE_UNAVAILABLE,
        '连接配置写入安全区失败，未保存（旧配置未动）', { cause: e, detail: 'persist-failed' });
    }
  }
  function adoptCfg(next, nextWarnings) {
    cfg = next;
    generation += 1;
    warnings = nextWarnings || [];
    secrets.clear();
    if (cfg.token) secrets.add(cfg.token);
    manualDisconnect = false;
    reconnectAttempt = 0;
    consecutiveFailures = 0;
    lastError = null;
    cancelReconnect();
  }

  /**
   * 手动配置地址+token。校验失败抛错且不改状态/不落盘；
   * 落盘成功后探活定状态，探活失败不抛（配置保留，health 明说 offline/auth-failed）。
   * token===undefined 且地址未变时保留已存 token（设置表单留空不改）；token==='' 显式清除。
   */
  async function configureManual(input = {}) {
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    const auth = input.auth === 'feishu-session' ? 'feishu-session' : 'bearer';
    const baseRaw = typeof input.base === 'string' ? input.base.trim() : '';
    const keepToken = input.token === undefined && cfg && baseRaw
      && validateConnectEndpoint(baseRaw).normalized === cfg.base;
    const token = input.token === undefined
      ? (keepToken ? cfg.token : '')
      : String(input.token ?? '').trim();
    const v = validateConnectEndpoint(baseRaw, { token, auth });
    if (!v.ok) {
      throw makeError(v.code || CONNECT_ERR.INSECURE_URL,
        `主机地址配置无效：${v.warnings[v.warnings.length - 1] || ''}`, { detail: 'manual-invalid' });
    }
    if (v.form === 'domain' && auth === 'bearer' && !token) {
      throw makeError(CONNECT_ERR.WEAK_TOKEN, '域名形态（公网）必须配置强 token（≥16 字符）',
        { detail: 'domain-token-required' });
    }
    const nextWarnings = [...v.warnings];
    if (auth === 'bearer' && !token) nextWarnings.push('未填 token：主机若开启鉴权将返回 401');
    if (auth === 'feishu-session') nextWarnings.push('飞书 session 鉴权在 App 内可能被跨源 cookie 策略拦截，推荐 token');
    const next = {
      base: v.normalized, token, auth,
      csrf_token: typeof input.csrfToken === 'string' ? input.csrfToken : (cfg?.csrf_token || ''),
      form: v.form, tier: v.tier,
      host_name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 64) : (cfg?.host_name ?? null),
      host_version: cfg?.base === v.normalized ? cfg.host_version : null,
      fingerprint: cfg?.base === v.normalized ? cfg.fingerprint : null,
      source: 'manual', paired_at: cfg?.paired_at ?? null, expires_at: null, // 手动连接密码过期未知，不臆造
      device_id: cfg?.device_id || randomId('dev'),
      model: typeof input.model === 'string' && input.model ? input.model : (cfg?.model ?? null),
    };
    await persistCfg(next); // 先落盘成功才换内存配置，失败旧配置完好
    adoptCfg(next, nextWarnings);
    setState('connecting');
    try { await probe(); } catch { /* 状态已由 probe 回写，health 明说 */ }
    return health();
  }

  /**
   * 扫码配对：解析 → 一次性码交换（不重试）→ 指纹比对 → 落盘 → 探活。
   * 交换/指纹/强度失败抛分类错误且回到配对前状态、旧配置不毁、token 不落盘；
   * 落盘后探活失败不抛，health 明说 offline/auth-failed。
   */
  async function pair(payloadInput, { signal, timeoutMs = 15_000 } = {}) {
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    const parsed = parsePairingPayload(payloadInput, { now: now() }); // 抛错时状态未动
    const prevState = state;
    pairing = true;
    secrets.add(parsed.code);
    setState('pairing');
    try {
      let body;
      try {
        const { res, guard } = await rawRequest('/api/pair', {
          method: 'POST', timeoutMs, signal, context: 'pair', auth: false,
          baseOverride: parsed.base,
          body: {
            code: parsed.code,
            device: { id: cfg?.device_id || randomId('dev'), ...device },
          },
        });
        try { body = await readJson(res, guard); } finally { guard.dispose(); }
      } catch (e) {
        if (e.code === CONNECT_ERR.AUTH) {
          throw makeError(CONNECT_ERR.PAIRING_REJECTED,
            '配对码无效或已被使用，请在主机侧重新生成二维码', { detail: e.detail, status: e.status });
        }
        throw e;
      }
      const token = isObj(body) && typeof body.token === 'string' ? body.token : '';
      if (!token) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机配对响应缺少 token，未保存任何配置',
          { detail: 'pair-no-token' });
      }
      secrets.add(token);
      const hostFp = normalizeFingerprint(body.host?.fingerprint ?? body.fingerprint);
      if (!hostFp || hostFp !== parsed.fingerprint) {
        throw makeError(CONNECT_ERR.FINGERPRINT_MISMATCH,
          '主机指纹与二维码不一致，已拒绝配对且未保存 token（可能连错主机或二维码被调包）',
          { detail: 'fingerprint-mismatch' });
      }
      if (parsed.form === 'domain' && token.length < DOMAIN_TOKEN_MIN) {
        throw makeError(CONNECT_ERR.WEAK_TOKEN,
          '主机为公网域名形态下发了弱 token，已拒绝保存；请在主机侧换强 token 后重新配对',
          { detail: 'pair-weak-token' });
      }
      // expires_at：主机响应可给秒/毫秒/ISO；已过期直接拒绝不落盘，
      // 形态非法明说拒绝（不静默当永不过期）。
      let expiresAt = null;
      const expRaw = body.expires_at ?? body.expiresAt ?? null;
      if (expRaw !== null && expRaw !== undefined && expRaw !== '') {
        const n = typeof expRaw === 'number' ? expRaw : Date.parse(String(expRaw));
        const ms = Number.isFinite(n) ? (n > 0 && n < 1e12 ? n * 1000 : n) : NaN;
        if (!Number.isFinite(ms) || ms <= 0) {
          throw makeError(CONNECT_ERR.BAD_RESPONSE,
            '主机配对响应 expires_at 形态无效，未保存任何配置', { detail: 'pair-bad-expires-at' });
        }
        if (ms <= now()) {
          throw makeError(CONNECT_ERR.PAIRING_EXPIRED,
            '主机下发的配对连接密码已过期，未保存；请在主机侧重新生成配对二维码',
            { detail: 'pair-token-expired' });
        }
        expiresAt = ms;
      }
      const next = {
        base: parsed.base, token, auth: 'bearer', csrf_token: '', expires_at: expiresAt,
        form: parsed.form, tier: parsed.tier,
        host_name: (typeof body.host?.name === 'string' && body.host.name.slice(0, 64)) || parsed.name,
        host_version: typeof body.host?.version === 'string' ? body.host.version.slice(0, 64) : null,
        fingerprint: parsed.fingerprint, source: 'pair', paired_at: now(),
        device_id: cfg?.device_id || randomId('dev'),
        model: cfg?.model ?? null,
      };
      await persistCfg(next);
      adoptCfg(next, parsed.warnings);
      pairing = false;
      setState('connecting');
      try { await probe(); } catch { /* health 明说 */ }
      return health();
    } catch (e) {
      pairing = false;
      secrets.delete(parsed.code);
      if (state === 'pairing') {
        recordError(e);
        if (!cfg) setState('unpaired');
        else if (prevState === 'connected') {
          // pairing 不直达 connected（转移表口径）：经 connecting
          // 重新探活定状态，旧配置不毁、不凭记忆宣称已连。
          setState('connecting');
          void probe().catch(() => { /* health 明说 */ });
        } else setState(prevState);
      }
      throw e;
    } finally {
      secrets.delete(parsed.code);
    }
  }

  async function unpair() {
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    cancelReconnect();
    try {
      await secureStore.remove(CFG_KEY); // 先删落盘，失败则内存配置保留并抛错
    } catch (e) {
      throw makeError(CONNECT_ERR.STORAGE_UNAVAILABLE, '清除连接配置失败，token 可能仍在安全区',
        { cause: e, detail: 'unpair-persist-failed' });
    }
    cfg = null;
    generation += 1;
    secrets.clear();
    warnings = [];
    lastError = null;
    latencyMs = null;
    consecutiveFailures = 0;
    reconnectAttempt = 0;
    manualDisconnect = false;
    setState('unpaired');
    return health();
  }

  /** 断开：默认保留配置（offline，可 connect 恢复）；forget=true 等同 unpair 删 token。 */
  async function disconnect({ forget = false } = {}) {
    if (forget) return unpair();
    cancelReconnect();
    manualDisconnect = true;
    if (cfg) setState('offline'); else emit();
    return health();
  }

  // ---- 任务 / 需要你 / 主机召回 ----
  async function listTasks(opts = {}) {
    gateConfigured();
    const body = await getJson('/api/tasks', opts);
    const list = extractList(body, ['tasks', 'items', 'data']);
    if (!list) {
      const e = makeError(CONNECT_ERR.BAD_RESPONSE, '主机任务列表形状无法识别', { detail: 'bad-tasks-shape' });
      noteFailure(generation, e);
      throw e;
    }
    const tasks = list.map(normalizeTask);
    return { tasks, count: tasks.length };
  }
  async function pendingTasks(opts = {}) {
    gateConfigured();
    const body = await getJson('/api/tasks/pending', opts);
    const list = extractList(body, ['tasks', 'pending', 'items', 'data']);
    if (!list) {
      const e = makeError(CONNECT_ERR.BAD_RESPONSE, '主机「需要你」列表形状无法识别', { detail: 'bad-pending-shape' });
      noteFailure(generation, e);
      throw e;
    }
    const tasks = list.map((t) => ({ ...normalizeTask(t), needs_you: true }));
    return { tasks, count: tasks.length };
  }
  async function recallHost(query, { limit = 10, depth, scope, ...opts } = {}) {
    gateConfigured();
    gatePrivate('主机召回');
    const q = typeof query === 'string' ? query.trim() : '';
    if (!q) throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机召回 query 不能为空', { detail: 'invalid-query' });
    const params = new URLSearchParams({
      q, limit: String(clamp(Math.floor(limit) || 10, 1, 50)),
    });
    if (depth !== undefined) params.set('depth', String(depth));
    if (scope !== undefined) params.set('scope', String(scope));
    const body = await getJson(`/api/memories/recall?${params.toString()}`, opts);
    // 真主机形状（2026-12-22 联调实证）：图谱式 {seeds:[id],nodes:[{statement,...}],edges}
    const list = extractList(body, ['items', 'results', 'memories', 'data', 'nodes']);
    if (!list) {
      const e = makeError(CONNECT_ERR.BAD_RESPONSE, '主机召回结果形状无法识别', { detail: 'bad-recall-shape' });
      noteFailure(generation, e);
      throw e;
    }
    const items = list.map(normalizeRecallItem);
    return { items, count: items.length };
  }

  /**
   * 任务插话（v1.1 连接补强）：POST /api/tasks/{id}/message 提案
   * 端点。后端未就绪（404/405/501）明说「插话接口待后端接入」，
   * 不假装已送达；其余错误按连接分类回写状态。
   */
  async function interject(taskId, text, { timeoutMs = 10_000, signal } = {}) {
    gateConfigured();
    gatePrivate('任务插话');
    const id = String(taskId ?? '').trim();
    const msg = String(text ?? '').trim();
    if (!id) throw makeError(CONNECT_ERR.BAD_RESPONSE, '插话需要任务 id', { detail: 'invalid-task-id' });
    if (!msg) throw makeError(CONNECT_ERR.BAD_RESPONSE, '插话内容不能为空', { detail: 'invalid-message' });
    if (msg.length > 2000) throw makeError(CONNECT_ERR.BAD_RESPONSE, '插话内容过长（>2000 字）', { detail: 'invalid-message' });
    const gen = generation;
    try {
      const { res, latencyMs: lat, guard } = await rawRequest(
        `/api/tasks/${encodeURIComponent(id)}/message`,
        { method: 'POST', body: { text: msg }, timeoutMs, signal, context: 'interject' });
      let body = null;
      try { body = await readJson(res, guard); } catch { body = null; }
      finally { guard.dispose(); }
      noteSuccess(gen, { latency: lat, version: versionOf(res, body) });
      return { ok: true, taskId: id, text: msg };
    } catch (e) {
      if (e?.status === 404 || e?.status === 405 || e?.status === 501
        || /404|405|501/.test(String(e?.message || ''))) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE,
          '插话接口待后端接入（主机还没提供 /api/tasks/{id}/message），这句没有送达主机',
          { detail: 'interject-not-ready', cause: e });
      }
      if (e.code !== CONNECT_ERR.ABORTED) noteFailure(gen, e);
      throw e;
    }
  }

  /**
   * 订阅单任务进度：无单任务端点，轮询 /api/tasks 按 id 找（防御式）。
   * 终态返回任务；auth 失败立即抛；离线连续失败超限抛；超时抛 timeout
   * （任务可能仍在主机跑，明说不等于失败）。取消抛 aborted。
   */
  async function watchTask(taskId, {
    onUpdate, intervalMs = 3000, timeoutMs = 10 * 60_000, signal, maxErrors = 5,
  } = {}) {
    gateConfigured();
    const id = String(taskId ?? '');
    if (!id) throw makeError(CONNECT_ERR.BAD_RESPONSE, 'watchTask 需要 taskId', { detail: 'invalid-task-id' });
    const deadline = now() + timeoutMs;
    let errors = 0;
    let seen = false;
    let lastStatus = null;
    for (;;) {
      if (signal?.aborted) throw makeError(CONNECT_ERR.ABORTED, '任务订阅已取消', { detail: 'aborted' });
      try {
        const { tasks } = await listTasks({ signal, retries: 0 });
        errors = 0;
        const task = tasks.find((t) => t.id === id) || null;
        if (task) {
          seen = true;
          if (task.status !== lastStatus || task.terminal) {
            lastStatus = task.status;
            if (typeof onUpdate === 'function') {
              try { onUpdate(task); } catch { listenerErrors += 1; }
            }
          }
          if (task.terminal) return task;
        }
      } catch (e) {
        if (e.code === CONNECT_ERR.ABORTED || e.code === CONNECT_ERR.AUTH) throw e;
        errors += 1;
        if (errors > maxErrors) throw e;
      }
      if (now() >= deadline) {
        throw makeError(CONNECT_ERR.TIMEOUT,
          seen ? '等待任务完成超时（任务可能仍在主机运行，不等于失败）'
               : '等待超时且未在主机任务列表找到该任务（id 可能不对或任务已清理）',
          { retryable: true, detail: seen ? 'watch-timeout' : 'task-not-found' });
      }
      const wait = Math.min(intervalMs * (errors ? Math.min(2 ** errors, 8) : 1),
        Math.max(0, deadline - now()));
      await sleep(wait);
    }
  }

  // ---- 水合：安全区配置 / 旧 sync_cfg 采纳 ----
  async function hydrate() {
    try { await secureStore.ready; } catch { /* 水合失败在下面读配置时再明说 */ }
    let raw = null;
    try {
      raw = typeof secureStore.getAsync === 'function'
        ? await secureStore.getAsync(CFG_KEY) : await secureStore.get(CFG_KEY);
    } catch (e) {
      recordError(makeError(CONNECT_ERR.STORAGE_UNAVAILABLE, '读取连接配置失败，按未配置启动',
        { cause: e, detail: 'hydrate-failed' }));
      return;
    }
    if (raw) {
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { /* 下面统一处理 */ }
      if (isObj(parsed) && typeof parsed.base === 'string') {
        const v = validateConnectEndpoint(parsed.base, {
          token: parsed.token || '', auth: parsed.auth || 'bearer',
        });
        if (v.ok) {
          adoptCfg({
            base: v.normalized, token: String(parsed.token || ''),
            auth: parsed.auth === 'feishu-session' ? 'feishu-session' : 'bearer',
            csrf_token: String(parsed.csrf_token || ''),
            form: v.form, tier: v.tier,
            host_name: parsed.host_name ?? null, host_version: parsed.host_version ?? null,
            fingerprint: normalizeFingerprint(parsed.fingerprint || ''),
            source: parsed.source || 'manual', paired_at: parsed.paired_at ?? null,
            expires_at: Number.isFinite(parsed.expires_at) && parsed.expires_at > 0 ? parsed.expires_at : null,
            device_id: parsed.device_id || randomId('dev'),
            model: parsed.model ?? null,
          }, v.warnings);
          if (tokenExpired()) {
            warnings = [...warnings, '配对连接密码已过期：请重新扫码配对或手动更新连接密码'];
            // 合法转移（R3 P1）：unpaired 直达 auth-failed 非法曾使
            // ready reject；经 offline（已配置未证实）再 auth-failed。
            setState('offline');
            setState('auth-failed'); // 过期明说，不探活撞 401
          } else {
            setState('offline'); // 已配置未证实：探活成功前不宣称已连
          }
          return;
        }
        warnings = ['已存连接配置未通过安全校验，未采纳（原数据保留，重新配置后覆盖）', ...v.warnings];
      } else {
        warnings = ['已存连接配置损坏，未采纳（原数据保留，重新配置后覆盖）'];
      }
      emit();
      return;
    }
    // 旧版 sync 配置采纳（M7/旧 api.js 用户升级不丢连接；不删旧键保 M7 兼容）
    try {
      const legacyRaw = typeof secureStore.getAsync === 'function'
        ? await secureStore.getAsync(LEGACY_SYNC_KEY) : await secureStore.get(LEGACY_SYNC_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (isObj(legacy) && typeof legacy.base === 'string' && legacy.base) {
          const v = validateConnectEndpoint(legacy.base, { token: legacy.token || '' });
          if (v.ok) {
            const next = {
              base: v.normalized, token: String(legacy.token || ''), auth: 'bearer',
              csrf_token: '', form: v.form, tier: v.tier,
              host_name: null, host_version: null, fingerprint: null,
              source: 'legacy-sync', paired_at: null, expires_at: null,
              device_id: randomId('dev'), model: null,
            };
            await persistCfg(next);
            adoptCfg(next, ['已采纳旧版同步配置为连接配置（旧键保留）', ...v.warnings]);
            setState('offline');
          } else {
            warnings = ['旧版同步配置未通过安全校验，未采纳', ...v.warnings];
            emit();
          }
        }
      }
    } catch (e) {
      recordError(makeError(CONNECT_ERR.STORAGE_UNAVAILABLE, '旧版连接配置采纳失败，按未配置启动',
        { cause: e, detail: 'legacy-adopt-failed' }));
      emit();
    }
  }

  const ready = hydrate();
  ready.catch(() => { /* hydrate 内部已明说，防 unhandled */ });
  const initialProbe = ready.then(async () => {
    if (cfg && autoProbe) {
      try { return await probe(); } catch { return health(); }
    }
    return health();
  });

  // ---- 公共面（含 M7 sync 注入形状）----
  const api = {
    get state() { return state; },
    get stateLabel() { return STATE_LABELS[state]; },
    get mode() { return state === 'connected' ? 'host-enhanced' : 'standalone'; },
    get configured() { return !!cfg; },
    get cfg() {
      if (!cfg) return null;
      return {
        base: cfg.base, form: cfg.form, tier: cfg.tier, auth: cfg.auth,
        host_name: cfg.host_name, host_version: cfg.host_version,
        has_token: !!cfg.token, // 永不回显 token 本体
        fingerprint_short: cfg.fingerprint ? cfg.fingerprint.slice(0, 12) : null,
        source: cfg.source, paired_at: cfg.paired_at, expires_at: cfg.expires_at ?? null, model: cfg.model,
      };
    },
    get ready() { return ready; },
    get initialProbe() { return initialProbe; },
    get storageBackend() { return secureStore.backend || 'unknown'; },
    get listenerErrors() { return listenerErrors; },
    health,
    subscribe(fn) {
      if (typeof fn !== 'function') throw new TypeError('subscribe 需要函数');
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    probe,
    connect: probe,
    pair,
    configureManual,
    disconnect,
    unpair,
    dispatch,
    interject,
    listTasks,
    pendingTasks,
    recallHost,
    watchTask,
    diagnose() {
      return diagnoseConnection({
        form: cfg?.form, state, auth: cfg?.auth,
        errorCode: lastError?.code, errorDetail: lastError?.detail,
      });
    },
    deploymentGuide,
    // M7 sync 注入形状（契约 §7）
    getState: () => state,
    get privateMode() { return privateModeOn(); },
    getBase: () => cfg?.base ?? null,
    getAuthHeaders: () => authHeaders(),
    onAuthFailure() {
      if (!cfg || pairing || state === 'unpaired') return;
      const e = makeError(CONNECT_ERR.AUTH, '主机鉴权失败（同步通道上报）：请重新配对或更新 token',
        { detail: 'sync-reported-auth' });
      recordError(e);
      cancelReconnect();
      setState('auth-failed');
    },
  };
  return api;
}

/** 默认单例（前端/M7 组装用；水合后已配置则自动探活定状态）。 */
export const connect = createConnect();
