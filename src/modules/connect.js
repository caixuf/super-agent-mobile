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
//   - WebView fetch 无证书 pinning：指纹只做带外一致性校验（二维码 fp 与
//     配对响应回显比对后才存 token），不宣称 TLS 层防中间人。
//   - 飞书 session 鉴权为次选（跨源 cookie/CSRF 头名待主机确认），主路径 token。
//
// 安全纪律：长期 token 只进 M8 secureStore（键 connect_cfg_v1），cfg 回显
// 永不带 token 本体；错误 message 过 redact 且精确抹除当前 token/配对码；
// 派单与配对不自动重试（非幂等/一次性码），GET 幂等重试有界；
// auth-failed 快速失败不拿坏 token 刷主机；配置代际守卫防旧在途请求回写状态。
//
// 依赖（无环）：errors（SaError）、security（secureStore/redact/
// validateEndpoint/classifyHost）。工厂 createConnect(deps) 供测试注入，
// 单例 connect 为默认环境组装；M7 经 configureSync({connection: connect}) 消费。

import { SaError, ERR } from './errors.js';
import {
  secureStore as defaultSecureStore,
  redact,
  validateEndpoint,
  classifyHost,
  isPrivateModeEnabled,
  sanitizeOutboundMessages,
} from './security.js';

// 错误码单一真相源在 errors.js（集成收口并入）；本地别名保持调用点不变。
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
  INSECURE_URL: ERR.SEC_INSECURE_URL, // 复用 M8 冻结码
  STORAGE_UNAVAILABLE: ERR.STORAGE_UNAVAILABLE,
});

export const CONNECT_STATES = Object.freeze([
  'unpaired', 'pairing', 'connecting', 'connected', 'offline', 'auth-failed',
]);

export const STATE_LABELS = Object.freeze({
  unpaired: '未配置', pairing: '配对中', connecting: '连接中',
  connected: '已连', offline: '断连降级', 'auth-failed': '鉴权失败',
});

export const HOST_ENDPOINTS = Object.freeze({
  verified: Object.freeze([
    'POST /api/chat/stream', 'GET /api/tasks', 'GET /api/tasks/pending',
    'GET /api/memories/recall', 'GET /api/memories/lifecycle',
  ]),
  proposed: Object.freeze(['POST /api/pair', 'GET /api/health']),
});

export const PAIRING_PROTOCOL = Object.freeze({
  qr: 'sa-pair://v1?base=<urlencoded>&code=<一次性码>&fp=sha256:<hex>&form=lan|tailscale|domain&name=<主机名>&exp=<unix秒>',
  exchange: 'POST /api/pair {code, device:{id,name,platform,app_version}}',
  response: '{token, token_type:"bearer", host:{name,version,fingerprint}, expires_at}',
  status: 'proposed-not-implemented-on-host',
});

const CFG_KEY = 'connect_cfg_v1';       // secureStore 内整份配置（含 token）
const LEGACY_SYNC_KEY = 'sync_cfg';     // M7/旧 api.js 配置，水合时采纳
const JSON_CAP = 2 * 1024 * 1024;
const SSE_LINE_CAP = 256 * 1024;
const TEXT_CAP = 200 * 1000;
const EVENT_CAP = 10000;
const DOMAIN_TOKEN_MIN = 16;
const TERMINAL_STATUSES = new Set([
  'done', 'completed', 'complete', 'success', 'succeeded',
  'failed', 'failure', 'error', 'cancelled', 'canceled', 'aborted',
]);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- 形态分类

/**
 * 地址形态分类：lan / tailscale / domain / loopback / invalid。
 * 入参可为完整 URL 或裸 hostname。tier：lan/tailscale/loopback=1（家里部署），
 * domain=2（云服务器）。判据见契约 §1。
 */
export function classifyEndpointForm(input) {
  if (typeof input !== 'string' || !input.trim()) return { form: 'invalid', tier: null, host: null };
  let host = input.trim().toLowerCase();
  if (host.includes('://')) {
    try { host = new URL(host).hostname.toLowerCase(); } catch { return { form: 'invalid', tier: null, host: null }; }
  } else {
    host = host.replace(/:\d+$/, '').replace(/\/.*$/, '');
  }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  host = host.replace(/\.$/, '');
  if (!host) return { form: 'invalid', tier: null, host: null };
  // hostname 字符集守卫：含空格/非法字符的裸输入不许被误分类为 domain/IPv6
  const hostOk = host.includes(':')
    ? /^[0-9a-f:]+(%[a-z0-9_-]+)?$/.test(host)
    : /^[a-z0-9]([a-z0-9_-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9_-]*[a-z0-9])?)*$/.test(host);
  if (!hostOk) return { form: 'invalid', tier: null, host };
  const cls = classifyHost(host);
  if (cls === 'invalid') return { form: 'invalid', tier: null, host };
  if (cls === 'loopback') return { form: 'loopback', tier: 1, host };
  // Tailscale：MagicDNS 域名、CGNAT 100.64/10、专用 IPv6 前缀 fd7a:115c:a1e0::/48
  if (host.endsWith('.ts.net')) return { form: 'tailscale', tier: 1, host };
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4 && Number(v4[1]) === 100 && Number(v4[2]) >= 64 && Number(v4[2]) <= 127) {
    return { form: 'tailscale', tier: 1, host };
  }
  if (/^fd7a:115c:a1e0:/.test(host)) return { form: 'tailscale', tier: 1, host };
  if (cls === 'private' || cls === 'link-local') return { form: 'lan', tier: 1, host };
  return { form: 'domain', tier: 2, host };
}

/**
 * 连接端点校验（M8 validateEndpoint + M9 形态规则）。
 * opts: {token, auth='bearer', requireToken=false}
 * domain 强制 https（M8 已拒公网 http）+ 强 token；userinfo 拒绝。
 * 返回 {ok, form, tier, normalized, warnings[], code?}，不抛错。
 */
export function validateConnectEndpoint(base, { token, auth = 'bearer', requireToken = false } = {}) {
  const warnings = [];
  const fail = (code, msg, extra = {}) => ({
    ok: false, form: 'invalid', tier: null, normalized: null,
    warnings: [...warnings, msg], code, ...extra,
  });
  if (typeof base !== 'string' || !base.trim()) {
    return fail(CONNECT_ERR.INSECURE_URL, '主机地址为空');
  }
  let u = null;
  try { u = new URL(base.trim()); } catch { /* validateEndpoint 给统一报错 */ }
  if (u && (u.username || u.password)) {
    return fail(CONNECT_ERR.INSECURE_URL, '地址内嵌了用户名/密码：凭据会进日志与历史记录，请改用 token 鉴权');
  }
  const v = validateEndpoint(base);
  warnings.push(...v.warnings);
  if (!v.ok) return fail(v.code || CONNECT_ERR.INSECURE_URL, '主机地址不安全或无效');
  const { form, tier, host } = classifyEndpointForm(v.normalized);
  if (form === 'invalid') return fail(CONNECT_ERR.INSECURE_URL, '主机地址形态无法识别');
  if (form === 'loopback') {
    warnings.push('127.0.0.1/localhost 在手机上指的是手机自己，不是家里主机；请填局域网或 Tailscale 地址（开发模拟器除外）');
  }
  if (form === 'lan' && v.scheme === 'http') {
    warnings.push('局域网 http：同网段可嗅探 token 与内容，且 Android 原生层 cleartext 仅放行 localhost，真机可能被拦；推荐 tailscale serve 的 https');
  }
  if (form === 'tailscale' && v.scheme === 'http') {
    warnings.push('Tailscale http：隧道内有 WireGuard 加密，但 Android cleartext 策略可能拦截；推荐 tailscale serve 的 https');
  }
  if (form === 'domain') {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
      warnings.push('公网 IP 直连：证书通常无法签给 IP，建议用域名+正规 HTTPS 证书');
    }
    if (auth === 'bearer') {
      if (!token) {
        if (requireToken) {
          return { ok: false, form, tier, normalized: v.normalized, warnings: [...warnings, '域名形态（公网）必须配置强 token'], code: CONNECT_ERR.WEAK_TOKEN };
        }
        warnings.push('域名形态（公网）必须配置强 token（≥16 字符）');
      } else if (String(token).length < DOMAIN_TOKEN_MIN) {
        return { ok: false, form, tier, normalized: v.normalized, warnings: [...warnings, `域名形态（公网）token 太弱：至少 ${DOMAIN_TOKEN_MIN} 字符，请在主机侧换强 token 或重新配对`], code: CONNECT_ERR.WEAK_TOKEN };
      }
    }
  }
  return { ok: true, form, tier, normalized: v.normalized, warnings };
}

// ---------------------------------------------------------------- 指纹/配对码

/** 指纹归一化：接受 sha256:<64hex> / 裸 64hex / base64url(32B)，返回 64 位小写 hex 或 null。 */
export function normalizeFingerprint(fp) {
  if (typeof fp !== 'string') return null;
  let s = fp.trim().toLowerCase();
  if (s.startsWith('sha256:')) s = s.slice('sha256:'.length);
  if (/^[0-9a-f]{64}$/.test(s)) return s;
  // base64url 32 字节 = 43 字符（可带 = 填充）
  const b64 = fp.trim().replace(/^sha256:/i, '');
  if (/^[A-Za-z0-9_-]{43}={0,2}$/.test(b64)) {
    try {
      const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
      if (bin.length === 32) {
        return [...bin].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
      }
    } catch { /* 落到 null */ }
  }
  return null;
}

function pairingError(code, message, opts = {}) {
  const e = new SaError(code, redact(message), { retryable: !!opts.retryable, cause: opts.cause });
  if (opts.detail) e.detail = opts.detail;
  return e;
}

/**
 * 解析扫码配对 payload（URI 规范编码或 JSON 等价编码或已解析对象）。
 * 严格校验：版本、地址形态与声明一致、配对码形态、指纹形态、过期。
 * 返回 {version, base, form, tier, code, fingerprint, name, expires_at, warnings}。
 * 失败抛 SaError（pairing-invalid / pairing-expired / insecure-url），不发任何请求。
 */
export function parsePairingPayload(input, { now = Date.now() } = {}) {
  let fields = null;
  if (isObj(input)) {
    fields = input;
  } else if (typeof input === 'string') {
    const s = input.trim();
    if (!s) throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码内容为空');
    if (s.startsWith('{')) {
      try { fields = JSON.parse(s); } catch {
        throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码 JSON 无法解析');
      }
    } else {
      let u;
      try { u = new URL(s); } catch {
        throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码格式无法识别（应为 sa-pair://v1?...）');
      }
      if (u.protocol !== 'sa-pair:') {
        throw pairingError(CONNECT_ERR.PAIRING_INVALID, `配对二维码协议不支持：${u.protocol}//（应为 sa-pair://）`);
      }
      const ver = (u.hostname || u.pathname.replace(/\//g, '')).toLowerCase();
      if (ver !== 'v1') {
        throw pairingError(CONNECT_ERR.PAIRING_INVALID, `配对协议版本不支持：${ver || '(缺失)'}，请升级 App 或主机`);
      }
      fields = Object.fromEntries(u.searchParams.entries());
      fields.v = 1;
    }
  }
  if (!isObj(fields)) throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码内容无法识别');
  if (fields.type !== undefined && fields.type !== 'super-agent-pair') {
    throw pairingError(CONNECT_ERR.PAIRING_INVALID, '这不是 super-agent 配对二维码');
  }
  const version = Number(fields.v ?? fields.version ?? 1);
  if (version !== 1) {
    throw pairingError(CONNECT_ERR.PAIRING_INVALID, `配对协议版本不支持：v${fields.v}，请升级 App 或主机`);
  }
  const base = typeof fields.base === 'string' ? fields.base.trim() : '';
  if (!base) throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码缺少主机地址（base）');
  const v = validateConnectEndpoint(base);
  if (!v.ok) {
    throw pairingError(v.code || CONNECT_ERR.INSECURE_URL,
      `配对二维码中的主机地址不安全或无效：${v.warnings[v.warnings.length - 1] || ''}`,
      { detail: 'pairing-base-invalid' });
  }
  const warnings = [...v.warnings];
  const declaredForm = typeof fields.form === 'string' ? fields.form.trim().toLowerCase() : '';
  if (declaredForm && declaredForm !== v.form) {
    throw pairingError(CONNECT_ERR.PAIRING_INVALID,
      `配对二维码声明形态 ${declaredForm} 与地址实际形态 ${v.form} 不一致，已拒绝（主机配置错误或二维码被篡改）`,
      { detail: 'form-mismatch' });
  }
  const code = typeof fields.code === 'string' ? fields.code.trim() : '';
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(code)) {
    throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对码形态无效（应为 6–64 位字母数字），请在主机侧重新生成二维码');
  }
  const fingerprint = normalizeFingerprint(fields.fp ?? fields.fingerprint);
  if (!fingerprint) {
    throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码缺少或指纹形态无效（fp 应为 sha256 指纹），已拒绝');
  }
  let expiresAt = null;
  const expRaw = fields.exp ?? fields.expires_at;
  if (expRaw !== undefined && expRaw !== null && expRaw !== '') {
    const expNum = Number(expRaw);
    if (!Number.isFinite(expNum) || expNum <= 0) {
      throw pairingError(CONNECT_ERR.PAIRING_INVALID, '配对二维码过期时间无效');
    }
    expiresAt = expNum < 1e12 ? expNum * 1000 : expNum; // 秒或毫秒
    if (expiresAt < now - 60_000) { // 容忍 60s 时钟偏差
      throw pairingError(CONNECT_ERR.PAIRING_EXPIRED, '配对二维码已过期，请在主机侧重新生成后扫码');
    }
    if (expiresAt - now > 3600_000) {
      warnings.push('配对码有效期超过 1 小时：一次性码应短时效，请确认主机侧配置');
    }
  }
  const name = typeof fields.name === 'string' && fields.name.trim()
    ? fields.name.trim().slice(0, 64) : null;
  return {
    version: 1, base: v.normalized, form: v.form, tier: v.tier,
    code, fingerprint, name, expires_at: expiresAt, warnings,
  };
}

/** 生成规范配对 URI（主机侧参考实现/测试往返用；App 本身只解析）。 */
export function encodePairingPayload({ base, code, fingerprint, form, name, exp } = {}) {
  const fp = normalizeFingerprint(fingerprint);
  const params = new URLSearchParams();
  params.set('base', String(base ?? ''));
  params.set('code', String(code ?? ''));
  if (fp) params.set('fp', `sha256:${fp}`);
  params.set('form', form || classifyEndpointForm(base).form);
  if (name) params.set('name', String(name).slice(0, 64));
  if (exp !== undefined && exp !== null) params.set('exp', String(exp));
  return `sa-pair://v1?${params.toString()}`;
}

// ---------------------------------------------------------------- 引导与诊断

/** 部署三档结构化引导数据（前端渲染用；成本量级明说，不设功能墙）。 */
export function deploymentGuide() {
  return {
    tiers: [
      {
        tier: 1, key: 'home', title: '一档 · 家里部署（推荐先这样用起来）',
        summary: '家里电脑/NAS/迷你主机跑 super-agent，手机连上就能派重活。',
        cost: '零新增成本（电费量级）',
        forms: ['lan', 'tailscale'],
        steps: [
          '在家里电脑部署 super-agent 并启动 Workbench（默认 8765 端口）',
          '在家用局域网地址连接（如 http://192.168.1.10:8765）；主机若只绑 127.0.0.1，需改绑 0.0.0.0 或用 tailscale serve 映射',
          '出门在外：手机和主机都装 Tailscale，用 *.ts.net 地址远程连接（免费档够用）',
          '在主机侧生成配对二维码，App 扫码配对；或手动填地址+admin token',
        ],
      },
      {
        tier: 2, key: 'cloud', title: '二档 · 自购云服务器（24h 常开）',
        summary: '没有常开设备、或要全天候监工/晨报时，把 super-agent 放云服务器。',
        cost: '服务器月租量级（轻量云几十元/月起，按配置与流量浮动）',
        forms: ['domain'],
        steps: [
          '买一台轻量云服务器，部署 super-agent',
          '域名解析到服务器，配 HTTPS 证书（反向代理），公网只开 443',
          '主机侧设强 token（≥16 字符）或扫码配对下发长期 token；管理面不直接暴露公网',
          'App 填 https 域名地址配对连接',
        ],
      },
      {
        tier: 3, key: 'app-only', title: '三档 · 只用 App（零部署）',
        summary: '独立助理层开箱完整可用：本地记忆、聊天、任务与提醒。',
        cost: '零',
        forms: [],
        steps: [
          '无需连接任何主机，先把助理用起来',
          '之后随时升级一档/二档解锁重活执行，不丢本地记忆',
        ],
      },
    ],
  };
}

/**
 * 按形态+失败细分给诊断清单（纯函数）。浏览器 fetch 网络错误不区分
 * refused/timeout/DNS/TLS，detail 仅在运行时暴露 cause 时有值；
 * 本函数给的是按形态排序的排查清单，不是断言根因。
 */
export function diagnoseConnection({ form, state, errorCode, errorDetail, auth } = {}) {
  const tier = form === 'domain' ? 2 : form ? 1 : null;
  const causes = [];
  const steps = [];
  if (state === 'unpaired' || errorCode === CONNECT_ERR.NOT_CONFIGURED) {
    return {
      form: form ?? null, tier: 3,
      likely_causes: ['尚未连接主机（当前为独立助理模式，功能完整可用）'],
      steps: ['想解锁重活：按一档（家里部署，零新增成本）或二档（云服务器，月租量级）部署 super-agent 后扫码配对'],
    };
  }
  if (state === 'auth-failed' || errorCode === CONNECT_ERR.AUTH) {
    causes.push(auth === 'feishu-session'
      ? '飞书 session 已过期（App 内推荐改用 token 鉴权）'
      : 'token 错误、已在主机侧轮换、或配对已被主机撤销');
    steps.push('在主机侧重新生成配对二维码扫码，或手动更新 token 后重试');
    if (form === 'domain') steps.push('公网域名形态须强 token（≥16 字符），弱 token 会被客户端拒绝');
    return { form: form ?? null, tier, likely_causes: causes, steps };
  }
  if (errorDetail === 'endpoint-not-found' || errorCode === CONNECT_ERR.ENDPOINT_MISSING) {
    causes.push('地址能连通但不是 super-agent 接口（路径/端口填错，或主机版本太旧无此端点）');
    steps.push('确认地址指向 super-agent Workbench（如 http://192.168.1.10:8765，不要带多余路径）');
    steps.push('配对端点 404 说明主机未实现扫码配对：改用手动填地址+admin token');
    return { form: form ?? null, tier, likely_causes: causes, steps };
  }
  if (form === 'loopback') {
    causes.push('填的是 127.0.0.1/localhost：那指的是手机自己，不是家里主机');
    steps.push('改填主机局域网地址（如 192.168.x.x:8765）或 Tailscale 地址（*.ts.net）');
    steps.push('主机 Workbench 若只绑 127.0.0.1:8765，手机仍连不上：主机改绑 0.0.0.0:8765，或用 tailscale serve 把 127.0.0.1:8765 映射到 tailnet');
    return { form, tier, likely_causes: causes, steps };
  }
  if (form === 'lan') {
    causes.push('手机与主机不在同一 Wi-Fi/网段，或路由器开了 AP 隔离');
    causes.push('主机 Workbench 只绑 127.0.0.1:8765（回环），局域网地址连过去被拒——这是已知卡点');
    causes.push('主机 IP 被 DHCP 换掉、防火墙拦 8765、或 http 被 Android cleartext 策略拦截');
    steps.push('确认手机连家里 Wi-Fi 且与主机同网段');
    steps.push('主机二选一：改绑 0.0.0.0:8765 并放行防火墙；或 tailscale serve 映射 127.0.0.1:8765（推荐，不改绑不暴露公网）');
    steps.push('给主机设固定 IP 或用 mDNS 名（*.local），避免 IP 漂移');
    steps.push('http 连不上时改 https（tailscale serve 自带证书），绕开 cleartext 拦截');
  } else if (form === 'tailscale') {
    causes.push('手机 Tailscale 未在线，或主机不在 tailnet 在线');
    causes.push('主机未开启 tailscale serve，或 ACL 未放行手机访问');
    steps.push('打开手机 Tailscale 确认已连接，主机在 tailnet 中显示在线');
    steps.push('主机执行 tailscale serve 把 127.0.0.1:8765 映射为 https，App 用 *.ts.net 地址');
    steps.push('检查 tailnet ACL 是否允许手机访问主机该端口');
  } else if (form === 'domain') {
    causes.push('DNS 解析、HTTPS 证书过期/链不全、反向代理或云防火墙/安全组未放行 443');
    if (errorDetail === 'tls') causes.push('TLS 握手失败：证书过期、自签或域名不匹配');
    if (errorDetail === 'dns') causes.push('域名解析失败：解析未生效或填错域名');
    steps.push('浏览器打开该域名确认能访问且证书正常');
    steps.push('云服务器安全组/防火墙只放行 443，super-agent 本体不直接暴露公网');
    steps.push('确认强 token 未轮换；轮换后重新配对');
  } else {
    causes.push('主机不可达（离线、休眠或网络变化）');
    steps.push('确认主机开机且 super-agent 在运行，稍后重试；期间 App 独立助理模式照常可用');
  }
  if (errorDetail === 'timeout') steps.push('本次为超时：主机可能休眠/高负载，或网络延迟过高，唤醒主机后重试');
  if (errorDetail === 'refused') steps.push('本次为连接被拒：端口上没有服务在听，优先查主机绑定地址与进程是否在跑');
  return { form: form ?? null, tier, likely_causes: causes, steps };
}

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

function extractList(body, keys) {
  if (Array.isArray(body)) return body;
  if (isObj(body)) {
    for (const k of keys) if (Array.isArray(body[k])) return body[k];
  }
  return null;
}

// ---------------------------------------------------------------- 工厂

/**
 * 创建连接实例。deps 注入（测试/组装）：
 * {secureStore, fetchImpl, now, random, sleep, setTimeout, clearTimeout,
 *  autoProbe=true, autoReconnect=true, maxReconnectAttempts=8,
 *  isPrivateMode?():boolean（缺省读 llm_cfg.privateMode 单一真相源，M8 闸）,
 *  device:{name,platform,app_version}}
 * 单例 connect 为默认环境；测试用工厂隔离状态与 mock server。
 */
export function createConnect(deps = {}) {
  const secureStore = deps.secureStore || defaultSecureStore;
  const fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
  const now = deps.now || Date.now;
  const random = deps.random || Math.random;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const setTimer = deps.setTimeout || setTimeout;
  const clearTimer = deps.clearTimeout || clearTimeout;
  const autoProbe = deps.autoProbe !== false;
  const autoReconnect = deps.autoReconnect !== false;
  const maxReconnectAttempts = deps.maxReconnectAttempts ?? 8;
  const device = {
    name: deps.device?.name || 'super-agent-mobile',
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
  const listeners = new Set();
  const secrets = new Set(); // 当前 token/配对码，错误信息精确抹除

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

  // 私密模式闸（与 M6/M7 同一真相源 llm_cfg.privateMode）：开启时派单/
  // 主机召回拒绝发出，health 明说 private_mode_paused；探活/任务列表为
  // 无内容读，不在此闸（token 仍只发给用户自配主机）。
  function privateModeOn() {
    try {
      return typeof deps.isPrivateMode === 'function'
        ? !!deps.isPrivateMode() : isPrivateModeEnabled(secureStore);
    } catch { return false; }
  }
  function gatePrivate(flow) {
    if (privateModeOn()) {
      throw makeError(ERR.GOV_REJECTED,
        `私密模式已开启：${flow}已暂停，未向主机发出；关掉私密模式再试`,
        { detail: 'private-mode-paused' });
    }
  }

  // ---- 快照与订阅 ----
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
      private_mode_paused: privateModeOn(),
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
  function setState(next) {
    state = next;
    emit();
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
    if (state !== 'pairing') state = 'connected';
    emit();
  }
  function noteFailure(gen, err) {
    if (gen !== generation) return;
    recordError(err);
    consecutiveFailures += 1;
    if (!cfg) { state = 'unpaired'; emit(); return; }
    if (err.code === CONNECT_ERR.AUTH) {
      state = 'auth-failed';
      cancelReconnect();
      emit();
      return;
    }
    if (state !== 'pairing') state = 'offline';
    emit();
    scheduleReconnect();
  }

  // ---- 鉴权头 ----
  function authHeaders() {
    if (!cfg) return {};
    if (cfg.auth === 'feishu-session') {
      return cfg.csrf_token ? { 'X-CSRF-Token': cfg.csrf_token } : {};
    }
    return cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {};
  }
  function fetchInit(extra = {}) {
    const init = { ...extra, headers: { ...(extra.headers || {}) } };
    if (cfg?.auth === 'feishu-session') init.credentials = 'include';
    return init;
  }

  // ---- HTTP 基础：超时/取消/错误分类（token 永不进错误信息）----
  function networkDetail(err) {
    const code = err?.cause?.code || err?.code || '';
    const msg = `${code} ${err?.cause?.message || err?.message || ''}`;
    if (/ECONNREFUSED/.test(msg)) return 'refused';
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) return 'dns';
    if (/CERT|TLS|SSL|UNABLE_TO_VERIFY|DEPTH_ZERO/i.test(msg)) return 'tls';
    if (/ECONNRESET|EPIPE|socket/i.test(msg)) return 'reset';
    return 'network';
  }
  function parseRetryAfterMs(headers) {
    try {
      const ra = headers?.get ? headers.get('retry-after') : headers?.['retry-after'];
      if (ra == null) return undefined;
      const secs = Number(ra);
      if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
      const t = Date.parse(ra);
      if (Number.isFinite(t)) return Math.max(0, t - now());
    } catch { /* 忽略 */ }
    return undefined;
  }
  function classifyHttp(status, headers, context) {
    const retryAfterMs = parseRetryAfterMs(headers);
    if (status === 401 || status === 403) {
      return makeError(CONNECT_ERR.AUTH,
        `主机鉴权失败（${status}）：token 错误/已轮换或配对被撤销，请重新配对或更新 token`,
        { detail: `http-${status}`, status });
    }
    if (status === 404) {
      if (context === 'pair') {
        return makeError(CONNECT_ERR.ENDPOINT_MISSING,
          '主机未实现扫码配对端点（POST /api/pair 404，提案契约待主机实现）：请改用手动填地址+admin token',
          { detail: 'pair-endpoint-missing', status });
      }
      return makeError(CONNECT_ERR.BAD_RESPONSE,
        '主机无此接口（404）：地址可能填错（路径/端口），或主机版本太旧',
        { detail: 'endpoint-not-found', status });
    }
    if (status === 410 && context === 'pair') {
      return makeError(CONNECT_ERR.PAIRING_EXPIRED, '配对码已过期，请在主机侧重新生成二维码', { detail: 'http-410', status });
    }
    if (status === 429) {
      return makeError(context === 'pair' ? CONNECT_ERR.PAIRING_REJECTED : CONNECT_ERR.SERVER,
        '主机限流（429），请稍后再试', { retryable: true, detail: 'http-429', status, retryAfterMs });
    }
    if (status >= 500) {
      return makeError(CONNECT_ERR.SERVER, `主机错误（${status}），已降级独立助理模式`,
        { retryable: true, detail: `http-${status}`, status, retryAfterMs });
    }
    return makeError(CONNECT_ERR.BAD_RESPONSE, `主机返回 ${status}`,
      { detail: `http-${status}`, status });
  }

  /**
   * 发请求并返回 {res, latencyMs}；非 2xx 抛分类错误（尝试读主机 error 文案，脱敏截断）。
   * 调用方负责 noteSuccess/noteFailure 与读 body（流式派单走 dispatch 自有路径）。
   */
  async function rawRequest(path, {
    method = 'GET', body, timeoutMs = 10_000, signal, context = 'api',
    auth = true, headers = {}, baseOverride = null,
  } = {}) {
    const base = baseOverride || cfg?.base;
    if (!base) throw makeError(CONNECT_ERR.NOT_CONFIGURED, '尚未连接主机（独立助理模式）');
    const ctl = new AbortController();
    let timedOut = false;
    const timer = timeoutMs > 0 ? setTimer(() => { timedOut = true; ctl.abort(); }, timeoutMs) : null;
    const onAbort = () => ctl.abort();
    if (signal) {
      if (signal.aborted) ctl.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const started = now();
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, fetchInit({
        method,
        headers: {
          ...(auth ? authHeaders() : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: ctl.signal,
      }));
    } catch (e) {
      if (signal?.aborted) throw makeError(CONNECT_ERR.ABORTED, '请求已取消', { cause: e, detail: 'aborted' });
      if (timedOut) {
        throw makeError(CONNECT_ERR.TIMEOUT, `连接主机超时（${timeoutMs}ms），已降级独立助理模式`,
          { retryable: true, cause: e, detail: 'timeout' });
      }
      const detail = networkDetail(e);
      throw makeError(CONNECT_ERR.OFFLINE,
        '连接主机失败（主机离线/休眠或网络不通），已降级独立助理模式',
        { retryable: true, cause: e, detail });
    } finally {
      if (timer !== null) clearTimer(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
    const latency = now() - started;
    if (!res.ok) {
      let hostMsg = '';
      try {
        const text = await res.text();
        if (text && text.length <= JSON_CAP) {
          try {
            const j = JSON.parse(text);
            hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200);
          } catch { hostMsg = text.slice(0, 200); }
        }
      } catch { /* 错误体读不到不掩盖状态码分类 */ }
      const err = classifyHttp(res.status, res.headers, context);
      if (hostMsg) err.message = scrub(`${err.message}（主机：${hostMsg}）`);
      throw err;
    }
    return { res, latencyMs: latency };
  }

  async function readJson(res) {
    let text;
    try { text = await res.text(); } catch (e) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应读取失败', { cause: e, detail: 'read-failed' });
    }
    if (text.length > JSON_CAP) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应过大，已拒绝解析', { detail: 'oversize' });
    }
    if (!text.trim()) return null;
    try { return JSON.parse(text); } catch (e) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '主机响应不是合法 JSON（地址可能指向了别的服务）',
        { cause: e, detail: 'bad-json' });
    }
  }
  function versionOf(res, body) {
    try {
      const h = res.headers?.get?.('x-super-agent-version');
      if (h) return h;
    } catch { /* noop */ }
    if (isObj(body) && typeof body.version === 'string') return body.version;
    if (isObj(body?.host) && typeof body.host.version === 'string') return body.host.version;
    return null;
  }

  /** GET JSON（幂等重试有界；auth/4xx 不重试）。成功/最终失败回写状态。 */
  async function getJson(path, { timeoutMs = 10_000, signal, retries = 1 } = {}) {
    const gen = generation;
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const { res, latencyMs: lat } = await rawRequest(path, { timeoutMs, signal });
        const body = await readJson(res);
        noteSuccess(gen, { latency: lat, version: versionOf(res, body) });
        return body;
      } catch (e) {
        lastErr = e;
        if (e.code === CONNECT_ERR.ABORTED) throw e; // 用户取消不改状态
        if (!e.retryable || attempt === retries) break;
        await sleep(Math.min(e.retryAfterMs ?? 300 * (attempt + 1), 5000));
        if (signal?.aborted) throw makeError(CONNECT_ERR.ABORTED, '请求已取消', { detail: 'aborted' });
      }
    }
    noteFailure(gen, lastErr);
    throw lastErr;
  }

  function gateConfigured() {
    if (!cfg) {
      throw makeError(CONNECT_ERR.NOT_CONFIGURED,
        '尚未连接主机：当前为独立助理模式，连接后可派重活（部署三档见引导）');
    }
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    if (state === 'auth-failed') {
      throw makeError(CONNECT_ERR.AUTH,
        '主机鉴权失败：请重新扫码配对或更新 token（未向主机发请求）',
        { detail: 'auth-failed-fast' });
    }
  }

  // ---- 探活 ----
  async function probe({ timeoutMs = 8000, signal } = {}) {
    if (!cfg) throw makeError(CONNECT_ERR.NOT_CONFIGURED, '尚未连接主机（独立助理模式）');
    if (pairing) throw makeError(CONNECT_ERR.BUSY, '正在配对中，请稍候');
    if (probeInFlight) return probeInFlight;
    manualDisconnect = false;
    const gen = generation;
    const prev = state;
    if (prev !== 'connected') setState('connecting');
    lastProbeAt = now();
    probeInFlight = (async () => {
      try {
        const { res, latencyMs: lat } = await rawRequest('/api/tasks/pending', { timeoutMs, signal });
        const body = await readJson(res).catch(() => null); // 探活只看可达+鉴权，body 坏不判死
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
      source: 'manual', paired_at: cfg?.paired_at ?? null,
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
        const { res } = await rawRequest('/api/pair', {
          method: 'POST', timeoutMs, signal, context: 'pair', auth: false,
          baseOverride: parsed.base,
          body: {
            code: parsed.code,
            device: { id: cfg?.device_id || randomId('dev'), ...device },
          },
        });
        body = await readJson(res);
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
      const next = {
        base: parsed.base, token, auth: 'bearer', csrf_token: '',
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
        setState(cfg ? prevState : 'unpaired');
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

  // ---- 派单（POST /api/chat/stream，SSE 卡片进度）----
  function normalizeStreamEvent(data, eventType) {
    if (!isObj(data)) return { kind: 'raw', data };
    const type = String(data.type ?? eventType ?? '').toLowerCase();
    const cardRaw = isObj(data.card) ? data.card : isObj(data.task) ? data.task : null;
    if (cardRaw || ['card', 'task', 'progress', 'card_update', 'task_update'].includes(type)) {
      const card = normalizeTask(cardRaw || data);
      if (typeof data.message === 'string') card.message = data.message.slice(0, 500);
      return { kind: 'card', card };
    }
    if (type === 'error' || isObj(data.error) || typeof data.error === 'string') {
      const msg = typeof data.error === 'string' ? data.error
        : data.error?.message || data.message || '主机流式返回错误';
      return { kind: 'error', message: scrub(String(msg).slice(0, 500)) };
    }
    const delta = typeof data.delta === 'string' ? data.delta
      : typeof data.content === 'string' ? data.content
      : typeof data.text === 'string' ? data.text
      : typeof data.choices?.[0]?.delta?.content === 'string' ? data.choices[0].delta.content
      : typeof data.message?.content === 'string' ? data.message.content
      : null;
    if (delta !== null) return { kind: 'delta', text: delta };
    return { kind: 'raw', data };
  }

  /**
   * 派单到主机并订阅卡片进度。不自动重试（非幂等，防重复派重活）；
   * 流中断抛 connect/stream-broken 带 partial；取消抛 connect/aborted 带 partial
   * 且不改连接状态；idle 超时（默认 120s）与总超时（默认不限）分离。
   * onEvent({kind:'delta'|'card'|'raw'|'error', ...}) 实时回调，回调异常不打断流。
   */
  async function dispatch({
    text, messages, conversationId, model, onEvent, signal,
    timeoutMs = 0, idleTimeoutMs = 120_000,
  } = {}) {
    gateConfigured();
    gatePrivate('派单');
    let msgs = sanitizeOutboundMessages(messages);
    if (msgs === undefined && typeof text === 'string' && text.trim()) {
      msgs = [{ role: 'user', content: text }];
    }
    if (!Array.isArray(msgs) || msgs.length === 0 || msgs.length > 200) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '派单 messages 须为 1–200 条数组', { detail: 'invalid-messages' });
    }
    let totalChars = 0;
    for (const m of msgs) {
      if (!isObj(m) || !['system', 'user', 'assistant', 'tool'].includes(m.role)
        || typeof m.content !== 'string') {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, '派单 messages 每条须为 {role, content 字符串}',
          { detail: 'invalid-messages' });
      }
      totalChars += m.content.length;
    }
    if (totalChars > 200_000) {
      throw makeError(CONNECT_ERR.BAD_RESPONSE, '派单内容过长（>200k 字符）', { detail: 'invalid-messages' });
    }
    const conversation_id = typeof conversationId === 'string' && conversationId
      ? conversationId : randomId('mobile');
    const useModel = typeof model === 'string' && model ? model : cfg.model;
    const body = {
      conversation_id,
      messages: msgs.map((m) => ({ role: m.role, content: m.content })),
      ...(useModel ? { model: useModel } : {}), // 未知时省略，不发 null 赌主机容错
    };
    const gen = generation;
    const ctl = new AbortController();
    let abortKind = null; // 'caller' | 'idle' | 'total'
    const onAbort = () => { abortKind = 'caller'; ctl.abort(); };
    if (signal) {
      if (signal.aborted) abortKind = 'caller';
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    let idleTimer = null;
    let totalTimer = null;
    const armIdle = () => {
      if (idleTimer !== null) clearTimer(idleTimer);
      if (idleTimeoutMs > 0) {
        idleTimer = setTimer(() => { abortKind = 'idle'; ctl.abort(); }, idleTimeoutMs);
      }
    };
    if (timeoutMs > 0) totalTimer = setTimer(() => { abortKind = 'total'; ctl.abort(); }, timeoutMs);
    armIdle();

    let accText = '';
    let truncated = false;
    let eventCount = 0;
    let listenerErrorCount = 0;
    const cards = new Map();
    let streamError = null;
    const emitEvent = (ev) => {
      eventCount += 1;
      if (ev.kind === 'delta') {
        if (accText.length < TEXT_CAP) {
          accText += ev.text.slice(0, TEXT_CAP - accText.length);
          if (accText.length >= TEXT_CAP) truncated = true;
        } else truncated = true;
      } else if (ev.kind === 'card') {
        if (ev.card.id) cards.set(ev.card.id, ev.card);
        else cards.set(`anon-${eventCount}`, ev.card);
      } else if (ev.kind === 'error') {
        streamError = ev.message;
      }
      if (typeof onEvent === 'function') {
        try { onEvent(ev); } catch { listenerErrorCount += 1; }
      }
    };
    const handleData = (dataStr, eventType) => {
      const s = dataStr.trim();
      if (!s || s === '[DONE]') return;
      if (eventCount >= EVENT_CAP) { truncated = true; return; }
      let parsed = null;
      try { parsed = JSON.parse(s); } catch { /* 非 JSON 按纯文本增量 */ }
      if (parsed === null) emitEvent({ kind: 'delta', text: s });
      else emitEvent(normalizeStreamEvent(parsed, eventType));
    };

    const started = now();
    try {
      if (abortKind === 'caller') {
        throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { partial: '', detail: 'aborted' });
      }
      let res;
      try {
        res = await fetchImpl(`${cfg.base}/api/chat/stream`, fetchInit({
          method: 'POST',
          headers: {
            ...authHeaders(),
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'Idempotency-Key': randomId('idem'), // 提案：主机可忽略，支持后才谈安全重试
          },
          body: JSON.stringify(body),
          signal: ctl.signal,
        }));
      } catch (e) {
        if (abortKind === 'caller') throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { cause: e, partial: accText, detail: 'aborted' });
        if (abortKind) throw makeError(CONNECT_ERR.TIMEOUT, `派单${abortKind === 'idle' ? '长时间无响应' : '总超时'}`, { retryable: true, cause: e, partial: accText, detail: `${abortKind}-timeout` });
        throw makeError(CONNECT_ERR.OFFLINE, '连接主机失败，派单未发出（已降级独立助理模式）',
          { retryable: true, cause: e, partial: accText, detail: networkDetail(e) });
      }
      const ttfb = now() - started;
      if (!res.ok) {
        let hostMsg = '';
        try {
          const t = await res.text();
          if (t && t.length <= JSON_CAP) {
            try { const j = JSON.parse(t); hostMsg = String(j?.error?.message || j?.error || j?.message || '').slice(0, 200); }
            catch { hostMsg = t.slice(0, 200); }
          }
        } catch { /* noop */ }
        const err = classifyHttp(res.status, res.headers, 'dispatch');
        if (hostMsg) err.message = scrub(`${err.message}（主机：${hostMsg}）`);
        err.partial = accText;
        throw err;
      }
      armIdle();
      // SSE 增量解析：容忍 \r\n、多行 data:、注释/keepalive、event: 类型行
      let buffer = '';
      let dataLines = [];
      let eventType = '';
      const flushEvent = () => {
        if (dataLines.length) handleData(dataLines.join('\n'), eventType);
        dataLines = [];
        eventType = '';
      };
      const feedLine = (line) => {
        if (line.length > SSE_LINE_CAP) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式单行过大，已中断',
            { partial: accText, detail: 'oversize-line' });
        }
        if (line === '') { flushEvent(); return; }
        if (line.startsWith(':')) return; // keepalive 注释
        if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        else if (line.startsWith('event:')) eventType = line.slice(6).trim();
      };
      const feed = (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          feedLine(line);
        }
        if (buffer.length > SSE_LINE_CAP) {
          throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式单行过大，已中断',
            { partial: accText, detail: 'oversize-line' });
        }
      };
      try {
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            armIdle();
            feed(decoder.decode(value, { stream: true }));
          }
          feed(decoder.decode());
        } else {
          feed(await res.text()); // 无流式 body 的环境兜底（整包解析）
        }
        if (buffer.trim()) feedLine(buffer.replace(/\r$/, ''));
        flushEvent();
      } catch (e) {
        if (e instanceof SaError) throw e;
        if (abortKind === 'caller') {
          throw makeError(CONNECT_ERR.ABORTED, '派单已取消', { cause: e, partial: accText, detail: 'aborted' });
        }
        if (abortKind) {
          throw makeError(CONNECT_ERR.TIMEOUT,
            `派单${abortKind === 'idle' ? '长时间无新进度（idle 超时）' : '总超时'}，已生成部分保留`,
            { retryable: true, cause: e, partial: accText, detail: `${abortKind}-timeout` });
        }
        throw makeError(CONNECT_ERR.STREAM_BROKEN, '主机流式连接中断，已生成部分保留（未自动重发，防重复派单）',
          { retryable: true, cause: e, partial: accText, detail: networkDetail(e) });
      }
      if (streamError) {
        throw makeError(CONNECT_ERR.BAD_RESPONSE, `主机派单失败：${streamError}`,
          { partial: accText, detail: 'host-stream-error' });
      }
      noteSuccess(gen, { latency: ttfb, version: versionOf(res, null) });
      return {
        text: accText, conversation_id, cards: [...cards.values()],
        events: eventCount, truncated, listener_errors: listenerErrorCount,
      };
    } catch (e) {
      if (e.code !== CONNECT_ERR.ABORTED) noteFailure(gen, e);
      throw e;
    } finally {
      if (idleTimer !== null) clearTimer(idleTimer);
      if (totalTimer !== null) clearTimer(totalTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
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
    const list = extractList(body, ['items', 'results', 'memories', 'data']);
    if (!list) {
      const e = makeError(CONNECT_ERR.BAD_RESPONSE, '主机召回结果形状无法识别', { detail: 'bad-recall-shape' });
      noteFailure(generation, e);
      throw e;
    }
    const items = list.map(normalizeRecallItem);
    return { items, count: items.length };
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
            device_id: parsed.device_id || randomId('dev'),
            model: parsed.model ?? null,
          }, v.warnings);
          state = 'offline'; // 已配置未证实：探活成功前不宣称已连
          emit();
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
              source: 'legacy-sync', paired_at: null,
              device_id: randomId('dev'), model: null,
            };
            await persistCfg(next);
            adoptCfg(next, ['已采纳旧版同步配置为连接配置（旧键保留）', ...v.warnings]);
            state = 'offline';
            emit();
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
        source: cfg.source, paired_at: cfg.paired_at, model: cfg.model,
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
      if (!cfg || pairing) return;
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
