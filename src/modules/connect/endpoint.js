// M9 connect 子模块：地址形态分类与端点校验（lan/tailscale/domain/loopback）。
// 拆分自 connect.js（R2 P1-11）；校验复用 M8 validateEndpoint/classifyHost。
// LAN http 口径（与 M6 llm 本地端点同口径，R2 可靠性席 E9）：JS 层放行 +
// warning 明说——Android 原生 cleartext 仅放行 localhost，局域网 http 在
// 真机大概率被原生层直接拦截（不是「可能」），解决路径只有 HTTPS
// （tailscale serve 自带证书 / 主机 HTTPS 反代）或 Tailscale 地址。

import { validateEndpoint, classifyHost } from '../security.js';
import { CONNECT_ERR, DOMAIN_TOKEN_MIN } from './constants.js';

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
    warnings.push('局域网 http 明文：同网段可嗅探 token 与内容；且 Android 原生 cleartext 策略仅放行 localhost，局域网 http 在真机大概率被原生层直接拦截（浏览器里能通不等于真机能通）。解决路径：tailscale serve 的 https（推荐）、主机配 HTTPS 反代，或改用 Tailscale 地址');
  }
  if (form === 'tailscale' && v.scheme === 'http') {
    warnings.push('Tailscale http：隧道内有 WireGuard 加密，但 Android 原生 cleartext 策略仅放行 localhost，真机大概率被原生层直接拦截。解决路径：tailscale serve 的 https（自带证书，推荐）');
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
