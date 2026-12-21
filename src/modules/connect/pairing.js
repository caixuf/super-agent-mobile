// M9 connect 子模块：扫码配对 payload 解析/编码与指纹归一化（纯函数）。
// 拆分自 connect.js（R2 P1-11）。POST /api/pair 为提案契约，主机未实现，
// 交换流程在 connect.js 工厂内；本文件只管 payload 严格校验，不发请求。

import { SaError } from '../errors.js';
import { redact } from '../security.js';
import { CONNECT_ERR, isObj } from './constants.js';
import { classifyEndpointForm, validateConnectEndpoint } from './endpoint.js';

export const PAIRING_PROTOCOL = Object.freeze({
  qr: 'sa-pair://v1?base=<urlencoded>&code=<一次性码>&fp=sha256:<hex>&form=lan|tailscale|domain&name=<主机名>&exp=<unix秒>',
  exchange: 'POST /api/pair {code, device:{id,name,platform,app_version}}',
  response: '{token, token_type:"bearer", host:{name,version,fingerprint}, expires_at}',
  status: 'proposed-not-implemented-on-host',
});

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
