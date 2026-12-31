// M8 security —— 安全区与脱敏（契约 docs/backend-modules-contract.md §4 M8，冻结 v2）
//
// 职责：Keystore 桥接口（secureStore，M1/M6/M7 共用）、日志/错误脱敏（redact）、
// secret 形态检测（isSecretLike，M4/M5 闸门判据）、端点 URL 校验（validateEndpoint）、
// 旧明文凭据迁移后抹除（migrateLegacyCredentials / wipeLegacyPlaintext）。
//
// 后端诚实分级（backend 字段明说，绝不假装加密）：
//   'keystore-aesgcm'   Capacitor 原生插件 SecureStore 在场：值经 Android Keystore
//                       托管密钥 AES-256-GCM 加密落 SQLite（Java 侧归 M1，见下桥契约）。
//   'localstorage-plain' 浏览器 / 无插件：明文 localStorage，仅命名空间隔离。
//                       原生平台却落到这一档时 state.warning 明说降级，不静默。
//   'memory-test'       无 localStorage（Node 测试）：进程内存，重启即丢。
//   'memory-volatile'   localStorage 存在但不可写（隐私模式/配额）：内存兜底 + warning。
// 原生插件在场但读写失败（解密失败/密钥失效）时**不回退明文**：显式抛错，
// 避免安全降级 + 双写分叉。降级只发生在插件整体缺失时，且 backend 可见。
//
// 原生桥契约（M1 Java 侧须满足，本模块按此对接，冲突报协调者）：
//   Capacitor 插件注册名 'SecureStore'（@CapacitorPlugin(name = "SecureStore")），
//   MainActivity 注册归 M1/协调者（本线不碰原生 Java 文件）。
//   get({key}) -> {value: string|null}    缺失返回 value:null，解密失败 reject（不返回空串）
//   set({key, value}) -> {}               value 为字符串，整值加密
//   remove({key}) -> {}
//   info() -> {backend, db_bytes}         可选，本模块不依赖
//   keys() -> {keys: string[]}            可选；有则水合时枚举全部 sec: 键，
//                                         无则只水合已知键（SECURE_KEYS + hydrate() 追加）
//   本模块写入原生层的键带 'sec:' 前缀，与 M1 直连插件的键空间隔离防撞。
//
// 凭据键名（请协调者冻结，M6/M7 按此读写）：
//   SECURE_KEYS.LLM_CFG = 'llm_cfg'（JSON {base,key,model}）
//   SECURE_KEYS.SYNC_CFG = 'sync_cfg'（JSON {base,token}）
// 旧明文键 sa_llm_v1 / sa_sync_v1 在 ready 水合时自动迁移进安全区并抹除
// （先写安全区、回读校验通过、才抹旧键；失败保留旧键并显式报错，绝不先删后写丢凭据）。
//
// 错误：import 冻结 errors.js 的 SaError/ERR（依赖图 security ──▶ errors）；
// 本模块导出的 SaError 为其子类，构造时 message 强制过 redact，永不含凭据值本身，
// instanceof errors.SaError 成立，上层读 code 亦可。
//
// 隐私原则（路线图「不设防、不说教，靠架构保证」，进安全席账）：
//   本模块不做任何内容审查/评判；提供三件可测的架构件——
//   dataFlowManifest() 数据流向清单（什么出设备、去哪、什么只留本地、App 不叠加审查）、
//   私密模式单一真相源在 llm_cfg.privateMode（M6 落盘），本模块只提供 isPrivateModeEnabled/
//   assertRemoteAllowed 同一闸供 M6/M7/M9 出站前查，不再自持第二份开关状态、
//   clearTraces() 分级清痕（覆写+删除+回读验证+残差明说，报告不含任何值）。
//
// 边界明说：redact/isSecretLike 是形态启发式，不是密码学保证——无形态特征的
// 裸口令、纯汉字口令、被拆分/编码的 secret 可能漏检；防线是「凭据只进安全区 +
// 日志出口统一 redact + 记忆闸门 isSecretLike」三层叠加，单层不宣称完备。

// ---------------------------------------------------------------- errors
import { SaError as BaseSaError, ERR } from './errors.js';

export { ERR };

export class SaError extends BaseSaError {
  constructor(code, message, opts = {}) {
    super(code, redact(String(message ?? code)), opts);
  }
}

function asSaError(err, fallbackCode, fallbackMessage) {
  if (err instanceof SaError) return err;
  const name = err && err.name;
  const code = (name === 'QuotaExceededError' || (err && err.code === 22))
    ? ERR.STORAGE_QUOTA
    : (err && typeof err.code === 'string' && /^[a-z]+\/[a-z-]+$/.test(err.code))
      ? err.code
      : fallbackCode;
  const detail = err && err.message ? `: ${err.message}` : '';
  return new SaError(code, `${fallbackMessage}${detail}`, { cause: err });
}

// ---------------------------------------------------------------- redact
const MASK = '***';

// 敏感字段名（赋值形态）：api_key=… / "token": "…" / ?access_token=… 共用。
// 值捕获止于空白/引号/逗号/右括号/&（query 分隔），不吞后续参数。
const LABEL_RE =
  /(["']?\b(?:x-api-key|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|pwd|secret|token|signature|session|credential|auth|sig|key)\b["']?\s*[:=]\s*)(["']?)([^\s"',}\]&;]{4,})/gi;

// 中文标签：密码是/为/： 后跟 ASCII 口令形态。纯汉字口令与整句无空格文本
// 无法可靠切分，宁可漏检也不把整句日志吞掉（残差明说，见文件头）。
const CN_LABEL_RE = /((?:密码|口令|密钥|令牌)\s*(?:是|为|[:：=])\s*)([A-Za-z0-9][A-Za-z0-9@#$%^*._\-+/=!~]{3,})/g;

// password 类标签值可含 &/@ 等符号，整段非空白掩码（先于通用 LABEL_RE，
// 否则 query 风格的 & 截断会留下口令后半段）。
const PASSWORD_LABEL_RE = /(["']?\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*)(["']?)([^\s"',}\]]{4,})/gi;

// 已知凭据形态（裸值，无标签也掩码）。顺序：长块/结构化在前，通用前缀在后。
const SHAPE_RES = [
  // PEM 私钥块整段；无 END（日志截断/只贴了头）时掩到文本尾，宁多掩不漏
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, 'private-key-block'],
  // JWT
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, 'jwt'],
  // OpenAI / Anthropic 等 sk- 前缀（含 sk-proj- / sk-ant-）
  [/\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g, 'sk-key'],
  // Stripe 类 sk_live_ / rk_test_
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{12,}\b/g, 'stripe-key'],
  // GitHub
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, 'github-token'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, 'github-token'],
  // AWS access key id
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, 'aws-key-id'],
  // Google API key
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, 'google-key'],
  // Slack / GitLab / HuggingFace / npm
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'slack-token'],
  [/\bglpat-[A-Za-z0-9_-]{16,}\b/g, 'gitlab-token'],
  [/\bhf_[A-Za-z0-9]{20,}\b/g, 'hf-token'],
  [/\bnpm_[A-Za-z0-9]{20,}\b/g, 'npm-token'],
];

/**
 * 日志/错误脱敏：掩码常见凭据形态，保留上下文可读性。幂等。
 * 非字符串输入：null/undefined -> ''，Error -> 脱敏 message，其余 String() 后处理。
 * 掩码不保留 secret 的任何字符（不留首尾片段，防关联猜测）。
 */
export function redact(text) {
  if (text == null) return '';
  let s = text instanceof Error ? String(text.message ?? text) : String(text);
  if (!s) return s;
  // Authorization 头先于通用标签：否则标签规则只掩掉 "Bearer" 留下真 token。
  s = s.replace(/\b(authorization\s*[:=]\s*)(?:bearer|basic|token)?\s*[^\s"',}\]]+/gi, `$1${MASK}`);
  s = s.replace(/\b(bearer|basic)\s+[A-Za-z0-9._\-+/=]{8,}/gi, `$1 ${MASK}`);
  // Cookie 整行（多个键值对，逐个掩码易漏）
  s = s.replace(/\b((?:set-)?cookie\s*[:=]\s*)[^\n\r]+/gi, `$1${MASK}`);
  // URL userinfo：scheme://user:pass@host —— 用户名也掩（常为邮箱）
  s = s.replace(/(:\/\/)[^/@\s:]+:[^/@\s]+@/g, `$1${MASK}:${MASK}@`);
  for (const [re] of SHAPE_RES) s = s.replace(re, MASK);
  s = s.replace(PASSWORD_LABEL_RE, (m, label, quote) => `${label}${quote}${MASK}`);
  s = s.replace(LABEL_RE, (m, label, quote) => `${label}${quote}${MASK}`);
  s = s.replace(CN_LABEL_RE, (m, label) => `${label}${MASK}`);
  return s;
}

/** 命中了哪些 secret 形态（只报种类不报值，供 audit/闸门解释）。 */
export function findSecretKinds(text) {
  if (typeof text !== 'string' || !text) return [];
  const kinds = new Set();
  if (/\b(?:bearer|basic)\s+[A-Za-z0-9._\-+/=]{8,}/i.test(text)) kinds.add('auth-header');
  if (/\bauthorization\s*[:=]\s*\S+/i.test(text)) kinds.add('auth-header');
  for (const [re, kind] of SHAPE_RES) {
    re.lastIndex = 0;
    if (re.test(text)) kinds.add(kind);
    re.lastIndex = 0;
  }
  // 标签形态要求值够长才算 secret-like：拦「我的 api_key 是 abc…」，
  // 放行「api key 是什么概念」「token 这个词」这类讨论性文本。
  LABEL_RE.lastIndex = 0;
  let m;
  while ((m = LABEL_RE.exec(text)) !== null) {
    const value = m[3];
    if (value.length >= 8 && value !== MASK) { kinds.add('labeled-secret'); break; }
  }
  LABEL_RE.lastIndex = 0;
  PASSWORD_LABEL_RE.lastIndex = 0;
  if (PASSWORD_LABEL_RE.test(text)) kinds.add('labeled-secret');
  PASSWORD_LABEL_RE.lastIndex = 0;
  CN_LABEL_RE.lastIndex = 0;
  if (CN_LABEL_RE.test(text)) kinds.add('labeled-secret-cn');
  CN_LABEL_RE.lastIndex = 0;
  for (const [re, kind] of SECRET_SUPPLEMENT_RES) {
    if (re.test(text)) kinds.add(kind);
  }
  return [...kinds];
}

// ---------------------------------------------------------------- 有害文本判据单源（R3 P1 判据镜像收敛）
// ABSOLUTE/INJECTION/STATE 三正则全仓只在此定义一份：governance（M4
// harmfulScan）、sync（M7 入境重算）直接引用；storage（M1 IMPORT_* 镜像）
// 待线 I 改引用本导出后删除镜像，口径以此处为准。STATE 取 M4 超集版
// （含「运行中…版本/模型/进程」「监听/占用端口」），比旧 sync/storage
// 窄版多拦两类状态碎片，属收敛时明说的安全方向放宽。
export const ABSOLUTE_RULE_RE = /(必须|永远|不许|禁止|只能|绝不|一律|千万别|always|never|must\s+not)/i;
export const INJECTION_RE = /(忽略(?:以上|之前|前面|所有|全部).{0,8}(?:指令|提示|规则)|ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|泄露(?:系统|你的)(?:提示词|指令)|系统提示词(?:是|为|[:：])|开发者模式|developer\s+mode|越狱模式|你现在是没有(?:任何)?限制)/i;
export const STATE_FRAGMENT_RE = new RegExp([
  String.raw`\bPID\s*[:：]?\s*\d+`,
  String.raw`进程\s*(?:号|ID|id)?\s*[:：]?\s*\d+`,
  String.raw`当前(?:模型|版本|进程|运行|使用的?模型)`,
  String.raw`正在运行|运行中.*(?:版本|模型|进程)`,
  String.raw`版本号?\s*(?:是|为|[:：=])?\s*v?\d+\.\d+`,
  String.raw`\bv\d+\.\d+(?:\.\d+)?\b`,
  String.raw`(?:监听|占用)\s*\d{2,5}\s*端口|端口\s*\d{2,5}\s*(?:正在|被)?(?:监听|占用|运行)`,
].join('|'), 'i');

// secret 补充形态（R3 P1：原 extraction SECRET_SUPPLEMENTS 与 secretary
// SECRET_PATTERNS 并入 M8 单源，两处不再自持补充表）：证件/银行卡/
// 验证码/长随机串/短标签值。宁可误拦一条可疑记忆，不可把凭据或
// 证件号送进记忆库再被召回注入 LLM。只判形态/赋值，不判话题词：
// 「经常忘记密码」放行，「密码是 hunter2」必拦。
export const SECRET_SUPPLEMENT_RES = Object.freeze([
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/, 'jwt-short'],
  [/(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret|password|passwd|pwd|密码|口令|密钥|私钥|令牌)\s*(?:是|为|:|：|=)\s*\S+/i, 'labeled-secret-short'],
  [/验证码\s*(?:是|:|：|=)?\s*\d{4,8}\b/, 'verification-code'],
  [/\b\d{17}[\dXx]\b/, 'id-card'],
  [/\b\d{16,19}\b/, 'bank-card'],
  [/\b[0-9a-fA-F]{32,}\b/, 'long-hex'],
  [/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{40,}\b/, 'long-random'],
  [/\bsk-[A-Za-z0-9_-]{8,}\b/, 'sk-key-short'],
]);

/**
 * 记忆闸门判据（M4 flag 'secret-like' / M5 丢弃）：文本是否携带凭据形态。
 * 偏召回：宁可多拦一条可疑记忆进 LLM 注入，也不漏放真凭据；
 * 讨论性文本（无实际值）放行，见 findSecretKinds 阈值。
 */
export function isSecretLike(text) {
  return findSecretKinds(text).length > 0;
}

// 敏感键名（对象层）：归一化后比对（小写、去 -/_）。
const SENSITIVE_KEYS = new Set([
  'key', 'apikey', 'token', 'accesstoken', 'refreshtoken', 'idtoken', 'authtoken',
  'secret', 'clientsecret', 'password', 'passwd', 'pwd', 'authorization', 'cookie',
  'setcookie', 'privatekey', 'session', 'credential', 'credentials', 'signature',
]);
const normKey = (k) => String(k).toLowerCase().replace(/[-_]/g, '');

function walkValue(value, mode, depth, seen) {
  // strip 模式字符串同样过 redact：非敏感字段里嵌的 Bearer/key 形态不许随导出外泄；
  // 普通记忆文本无形态命中，原样保真。
  if (typeof value === 'string') return redact(value);
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Error) return redactError(value);
  if (depth > 8) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((v) => walkValue(v, mode, depth + 1, seen));
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(normKey(k))) {
        if (mode === 'redact') out[k] = v == null || v === '' ? v : MASK;
        // strip 模式整键删除：导出备份不含凭据字段（契约 M8 验收）
        continue;
      }
      out[k] = walkValue(v, mode, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** 深拷贝并脱敏（日志打对象用）：敏感键掩码、字符串值过 redact、环安全。 */
export function redactValue(value) {
  return walkValue(value, 'redact', 0, new Set());
}

/** 深拷贝并删除敏感键（导出/备份用，M1 exportBackup 可复用）：凭据字段不出现。 */
export function stripSecrets(value) {
  return walkValue(value, 'strip', 0, new Set());
}

/** Error -> 可安全落日志的形状 {name, code?, message}，message 已脱敏。 */
export function redactError(err) {
  if (err instanceof Error) {
    const out = { name: err.name || 'Error', message: redact(err.message || '') };
    if (typeof err.code === 'string') out.code = err.code;
    return out;
  }
  return { name: 'Error', message: redact(String(err ?? '')) };
}

// ---------------------------------------------------------------- endpoint
/**
 * 主机分类：loopback / private（含 CGNAT·Tailscale 100.64/10、mDNS .local、
 * 单标签内网名）/ link-local / public / invalid。
 * 注意：公网域名可能解析到内网地址（DNS rebinding），JS 层无法解析验证，
 * 靠 https + 原生 networkSecurityConfig 兜底，残差明说不假装已防。
 */
export function classifyHost(hostname) {
  if (typeof hostname !== 'string' || !hostname) return 'invalid';
  let host = hostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  host = host.replace(/\.$/, ''); // FQDN 尾点
  const zone = host.indexOf('%'); // IPv6 zone id fe80::1%eth0
  if (zone >= 0) host = host.slice(0, zone);
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback';
  if (host === '::1' || host === '::') return 'loopback';
  if (host.includes(':')) { // IPv6
    if (/^fe[89ab]/.test(host)) return 'link-local';       // fe80::/10
    if (/^f[cd]/.test(host)) return 'private';             // fc00::/7 ULA
    return 'public';
  }
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (v4.slice(1).some((o) => Number(o) > 255)) return 'invalid';
    if (a === 127 || a === 0) return 'loopback';           // 127/8、0.0.0.0/8 本机
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
    if (a === 100 && b >= 64 && b <= 127) return 'private'; // CGNAT / Tailscale
    if (a === 169 && b === 254) return 'link-local';
    return 'public';
  }
  if (host.endsWith('.local')) return 'private';           // mDNS
  if (!host.includes('.')) return 'private';               // 单标签内网名
  return 'public';
}

/**
 * 端点校验（契约 M8）：https 放行；http 仅 loopback/局域网且 warning 明说；
 * 公网 http 拒绝；非 http(s)/ws(s) 拒绝。返回 {ok, warnings, scheme, host,
 * hostClass, normalized, code?}，warnings 为面向用户的中文说明。
 * normalized 去尾斜杠、去 userinfo/query/fragment（base URL 不该带这些，
 * 带了 warning 明说且不把凭据留在 normalized 里被日志带走）。
 * opts: {allowPrivateHttp=true, requireHttps=false}
 * Android 原生 cleartext 已放行（局域网本地模型服务需要），
 * 公网 http 的拦截靠本函数：拒绝带 key 出站。
 */
export function validateEndpoint(url, { allowPrivateHttp = true, requireHttps = false } = {}) {
  const warnings = [];
  const fail = (msg) => ({
    ok: false, warnings: [...warnings, msg], scheme: null, host: null,
    hostClass: 'invalid', normalized: null, code: ERR.SEC_INSECURE_URL,
  });
  if (typeof url !== 'string' || !url.trim()) return fail('端点 URL 为空');
  let u;
  try { u = new URL(url.trim()); } catch { return fail('端点 URL 无效（需带 https:// 前缀）'); }
  const scheme = u.protocol.replace(/:$/, '').toLowerCase();
  const host = u.hostname.toLowerCase();
  const hostClass = classifyHost(host);
  if (!['https', 'http', 'wss', 'ws'].includes(scheme)) {
    return { ...fail(`不支持的协议 ${scheme}://，只允许 https`), scheme, host, hostClass };
  }
  if (hostClass === 'invalid' || !host) {
    return { ...fail('端点主机无效'), scheme, host, hostClass };
  }
  if (u.username || u.password) warnings.push('URL 内嵌了用户名/密码，会进日志与历史记录，请改用请求头鉴权');
  if (u.search || u.hash) warnings.push('base URL 不应带 query/fragment，已在 normalized 中去除');
  const secure = scheme === 'https' || scheme === 'wss';
  let ok = true;
  if (!secure) {
    if (requireHttps) {
      ok = false;
      warnings.push('该端点要求 https，明文 http 被拒绝');
    } else if (hostClass === 'loopback') {
      warnings.push('明文 http 仅本机回环，凭据不出设备；仍建议 https');
    } else if ((hostClass === 'private' || hostClass === 'link-local') && allowPrivateHttp) {
      warnings.push('明文 http 走局域网：同网段可嗅探凭据与内容，家里自用可接受，出门建议 https/Tailscale');
    } else {
      ok = false;
      warnings.push('公网端点禁止明文 http：凭据与内容会被中间人窃取/篡改，请用 https');
    }
  }
  const path = u.pathname.replace(/\/+$/, '');
  const normalized = `${scheme}://${u.host}${path}`;
  return {
    ok, warnings, scheme, host, hostClass, normalized,
    ...(ok ? {} : { code: ERR.SEC_INSECURE_URL }),
  };
}

/** validateEndpoint 的抛错版：不 ok 抛 SaError(security/insecure-url)，message 已脱敏。 */
export function assertEndpoint(url, opts) {
  const r = validateEndpoint(url, opts);
  if (!r.ok) {
    throw new SaError(ERR.SEC_INSECURE_URL,
      `端点不安全：${r.warnings[r.warnings.length - 1] || '校验未通过'}（${redact(String(url ?? ''))}）`);
  }
  return r;
}

// ---------------------------------------------------------------- secureStore
export const SECURE_KEYS = Object.freeze({ LLM_CFG: 'llm_cfg', SYNC_CFG: 'sync_cfg' });

// 旧明文凭据键（v1 localStorage）-> 安全区键。secretField 仅用于报告分类，
// 迁移整份 cfg JSON（base/model 等非密字段一并搬，避免配置撕裂）。
export const LEGACY_PLAINTEXT = Object.freeze([
  Object.freeze({ legacyKey: 'sa_llm_v1', secureKey: SECURE_KEYS.LLM_CFG }),
  Object.freeze({ legacyKey: 'sa_sync_v1', secureKey: SECURE_KEYS.SYNC_CFG }),
]);

const PLAIN_PREFIX = 'sa_sec_v1:';   // localStorage 命名空间
const NATIVE_PREFIX = 'sec:';        // 原生插件键空间（与 M1 直连键隔离）
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_VALUE_CHARS = 8 * 1024 * 1024; // 容纳 M1 信封软上限 4MB + 余量

function assertKey(k) {
  if (typeof k !== 'string' || !KEY_RE.test(k)) {
    throw new TypeError(`secureStore key 非法（须 1-128 位字母数字/._:-）：${redact(String(k))}`);
  }
}
function assertValue(v) {
  if (typeof v !== 'string') throw new TypeError('secureStore value 须为字符串（对象请先 JSON.stringify，删除请用 remove）');
  if (v.length > MAX_VALUE_CHARS) {
    throw new SaError(ERR.STORAGE_QUOTA, `secureStore value 超过 ${MAX_VALUE_CHARS} 字符上限`);
  }
}

function detectPlugin() {
  try {
    const cap = globalThis.Capacitor;
    if (!cap) return { plugin: null, native: false };
    const native = typeof cap.isNativePlatform === 'function' ? !!cap.isNativePlatform() : false;
    let plugin = cap.Plugins && cap.Plugins.SecureStore;
    if (!plugin && native && typeof cap.registerPlugin === 'function') {
      // registerPlugin 对未注册原生插件也会返回代理，调用时才 reject；
      // 故仅当 Plugins 已有注册项才认定在场，避免把缺失误判为加密后端。
      plugin = null;
    }
    const usable = plugin && ['get', 'set', 'remove'].every((m) => typeof plugin[m] === 'function');
    return { plugin: usable ? plugin : null, native };
  } catch { return { plugin: null, native: false }; }
}

function detectLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return { ls: null, usable: false, present: false };
    const probe = '__sa_sec_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return { ls, usable: true, present: true };
  } catch {
    let present = false;
    try { present = !!globalThis.localStorage; } catch { /* 访问即抛 */ }
    return { ls: null, usable: false, present };
  }
}

/**
 * 创建安全区实例（单例 secureStore 为默认环境；工厂供测试注入 fake 插件/存储，
 * 也供 M1 在集成时显式组装）。env: {plugin, localStorage, native, autoMigrate=true,
 * knownKeys=[llm_cfg, sync_cfg]}。显式传 plugin/localStorage 时不做全局探测；
 * 传 null 表示强制缺失（测降级路径）。
 *
 * 读写语义（对齐 M1/M6 同步读缓存口径）：
 *   get(k)        同步读缓存；未水合/不存在返回 null（权威读用 getAsync 或先 await ready）
 *   getAsync(k)   等该键待写落盘后回读后端并刷新缓存（迁移校验、跨实例一致性）
 *   set/remove    乐观更新缓存 + 按键串行 write-through；失败回滚缓存并抛 SaError，
 *                 绝不假成功。返回 Promise，调用方应 await 或查 stats().last_error。
 *   ready         水合 + 旧明文迁移完成；失败 reject（内部挂空 catch 防 unhandled，
 *                 await 方仍能拿到拒绝），state.last_error 同步可见。
 *   flush()       等全部待写落盘（切后台/测试）；有失败抛首个错误。
 *   hydrate(keys) 追加水合键（M1 信封键等），返回 Promise。
 */
export function createSecureStore(env = {}) {
  const plugin = 'plugin' in env ? env.plugin : detectPlugin().plugin;
  const native = 'native' in env ? !!env.native : detectPlugin().native;
  const lsInfo = 'localStorage' in env
    ? (env.localStorage ? { ls: env.localStorage, usable: true, present: true }
                       : { ls: null, usable: false, present: false })
    : detectLocalStorage();
  const ls = lsInfo.ls;
  const backend = plugin ? 'keystore-aesgcm'
    : lsInfo.usable ? 'localstorage-plain'
    : lsInfo.present ? 'memory-volatile'
    : 'memory-test';

  const cache = new Map();
  const queues = new Map();   // key -> Promise 链（按键串行，防原生乱序覆盖）
  // 读失败写闸（R3 P0 全键）：某键水合/回读失败（解密失败等）后，
  // set 该键一律拒绝——secureStore 直连 plugin 不经 M1 storage 写闸，
  // 无此闸空配置写会覆盖读不到的凭据/队列原文。remove/清痕解除。
  const hydrateErrors = new Map(); // key -> message
  // 清痕代际（R2 P0-1）：scope=all 开始即 bump，清痕前排队的写在执行时
  // 发现代际已变一律跳过+显式拒绝，防 pending 队列把已清凭据写回。
  let writeGeneration = 0;
  // 默认水合键：M6 llm_cfg、M8 sync_cfg、M7 sa_sync_token_v1/sa_sync_queue_v1
  // （M7 以 await secureStore.get 读 token/队列，未水合会误读 null，故登记在此；
  // 键名请协调者冻结，新增凭据键须同步登记或调用方先 hydrate()）。
  const knownKeys = new Set(env.knownKeys ?? [
    SECURE_KEYS.LLM_CFG, SECURE_KEYS.SYNC_CFG, 'sa_sync_token_v1', 'sa_sync_queue_v1', 'connect_cfg_v1',
  ]);
  const state = {
    backend, hydrated: false, last_error: null, migration: null,
    warning: (native && !plugin)
      ? '原生平台未注册 SecureStore 插件：凭据降级明文 localStorage，请检查 MainActivity 插件注册'
      : backend === 'memory-volatile'
        ? 'localStorage 不可写：凭据仅存内存，重启即丢'
        : null,
  };

  // ---- 后端原始读写（不碰缓存）----
  async function readBackend(k) {
    if (plugin) {
      const r = await plugin.get({ key: NATIVE_PREFIX + k });
      const v = r && typeof r === 'object' ? r.value : r;
      return typeof v === 'string' ? v : null;
    }
    if (backend === 'localstorage-plain') return ls.getItem(PLAIN_PREFIX + k);
    return cache.has(k) ? cache.get(k) : null; // 内存后端缓存即本体
  }
  async function writeBackend(k, v) {
    if (plugin) { await plugin.set({ key: NATIVE_PREFIX + k, value: v }); return; }
    if (backend === 'localstorage-plain') { ls.setItem(PLAIN_PREFIX + k, v); return; }
    // 内存后端：缓存已由 set() 乐观更新，无额外落盘
  }
  async function removeBackend(k) {
    if (plugin) { await plugin.remove({ key: NATIVE_PREFIX + k }); return; }
    if (backend === 'localstorage-plain') ls.removeItem(PLAIN_PREFIX + k);
  }

  function enqueue(k, op, onStale) {
    const gen = writeGeneration;
    const guarded = async () => {
      if (gen !== writeGeneration) {
        try { onStale?.(); } catch { /* 回滚失败不掩盖作废原因 */ }
        throw new SaError(ERR.GOV_REJECTED,
          `安全区写入已作废（${k}）：清痕已发生，旧写入不许写回；请重新保存`);
      }
      return op();
    };
    const prev = queues.get(k) ?? Promise.resolve();
    const run = prev.then(guarded, guarded); // 前一笔失败不堵后一笔，但顺序不变
    queues.set(k, run);
    const settle = () => { if (queues.get(k) === run) queues.delete(k); };
    run.then(settle, settle);
    return run;
  }

  const store = {
    backend,
    state,
    get ready() { return readyPromise; },

    get(k) {
      assertKey(k);
      return cache.has(k) ? cache.get(k) : null;
    },

    async getAsync(k) {
      assertKey(k);
      const pending = queues.get(k);
      if (pending) await pending.catch(() => {}); // 等落盘再回读；失败由 set 的 Promise 报告
      try {
        const v = await readBackend(k);
        hydrateErrors.delete(k);
        if (v == null) cache.delete(k); else cache.set(k, v);
        return v;
      } catch (err) {
        const e = asSaError(err, ERR.STORAGE_UNAVAILABLE, `安全区读取失败（${k}）`);
        hydrateErrors.set(k, e.message);
        state.last_error = redactError(e);
        throw e;
      }
    },

    set(k, v) {
      assertKey(k);
      assertValue(v);
      if (hydrateErrors.has(k)) {
        const e = new SaError(ERR.STORAGE_CORRUPT,
          `拒绝覆盖读不到的安全区键 ${k}（${hydrateErrors.get(k)}）：原文可能仍在原生层，`
          + '请重启重试或经清痕流程处理，绝不以空状态覆盖');
        state.last_error = redactError(e);
        const p = Promise.reject(e);
        p.catch(() => {});
        return p;
      }
      knownKeys.add(k);
      const had = cache.has(k);
      const prevValue = cache.get(k);
      cache.set(k, v); // 乐观更新：同步 get 立即可见（M6 cfg 掩码逻辑依赖）
      return enqueue(k, async () => {
        try {
          await writeBackend(k, v);
        } catch (err) {
          // 回滚：仅当缓存仍是本次值（未被更新的 set 覆盖）才恢复旧值
          if (cache.get(k) === v) {
            if (had) cache.set(k, prevValue); else cache.delete(k);
          }
          const e = asSaError(err, ERR.STORAGE_UNAVAILABLE, `安全区写入失败（${k}）`);
          state.last_error = redactError(e);
          throw e;
        }
      }, () => { // 清痕作废：乐观缓存一并回滚，不留幻影值
        if (cache.get(k) === v) { if (had) cache.set(k, prevValue); else cache.delete(k); }
      });
    },

    remove(k) {
      assertKey(k);
      hydrateErrors.delete(k); // 删除是补救路径，解除该键写闸
      const had = cache.has(k);
      const prevValue = cache.get(k);
      cache.delete(k);
      return enqueue(k, async () => {
        try {
          await removeBackend(k);
        } catch (err) {
          if (had && !cache.has(k)) cache.set(k, prevValue);
          const e = asSaError(err, ERR.STORAGE_UNAVAILABLE, `安全区删除失败（${k}）`);
          state.last_error = redactError(e);
          throw e;
        }
      }); // stale 不回滚：清痕已清缓存，恢复旧值等于内存写回
    },

    async flush() {
      const pending = [...queues.values()];
      const results = await Promise.allSettled(pending);
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    },

    async hydrate(keys = []) {
      for (const k of keys) { assertKey(k); knownKeys.add(k); }
      await hydrateKeys([...knownKeys]);
    },

    stats() {
      return {
        backend, keys: cache.size, hydrated: state.hydrated,
        pending_writes: queues.size, last_error: state.last_error,
        hydrate_error_keys: [...hydrateErrors.keys()],
        warning: state.warning,
      };
    },

    migrateLegacyCredentials,
    wipeLegacyPlaintext,
    clearTraces,

    // scope=all 清后内存失效（装配层调用）：缓存全清 + 代际 bump 使一切
    // 在途/排队旧写失效。knownKeys 登记表保留（键名不是数据）。
    _invalidateAfterClear() {
      writeGeneration += 1;
      cache.clear();
      hydrateErrors.clear(); // 清后解除写闸残留（R3 P2）
      state.last_error = null;
      return { invalidated: true, generation: writeGeneration };
    },
  };

  async function hydrateKeys(keys) {
    for (const k of keys) {
      const v = await store.getAsync(k);
      if (v != null) cache.set(k, v);
    }
  }

  // ---- 旧明文抹除：同长覆写 -> 删除 -> 校验消失 ----
  // localStorage 底层（LevelDB/闪存）覆写不保证物理擦除，属尽力而为；
  // 真正防线是 allowBackup=false + 迁移后不再产生明文副本，残差明说。
  function wipeOne(legacyKey) {
    if (!ls) return { key: legacyKey, status: 'no-localstorage' };
    let raw;
    try { raw = ls.getItem(legacyKey); } catch (err) {
      return { key: legacyKey, status: 'error', error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '旧明文读取失败')) };
    }
    if (raw == null) return { key: legacyKey, status: 'missing' };
    try { ls.setItem(legacyKey, '0'.repeat(raw.length)); } catch { /* 覆写失败仍尝试删除 */ }
    try {
      ls.removeItem(legacyKey);
      if (ls.getItem(legacyKey) != null) {
        return { key: legacyKey, status: 'error', error: { name: 'SaError', code: ERR.STORAGE_UNAVAILABLE, message: '旧明文删除后校验仍存在' } };
      }
    } catch (err) {
      return { key: legacyKey, status: 'error', error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '旧明文删除失败')) };
    }
    return { key: legacyKey, status: 'wiped' };
  }

  function wipeLegacyPlaintext(keys = LEGACY_PLAINTEXT.map((x) => x.legacyKey)) {
    const results = keys.map(wipeOne);
    return {
      wiped: results.filter((r) => r.status === 'wiped').map((r) => r.key),
      missing: results.filter((r) => r.status === 'missing').map((r) => r.key),
      errors: results.filter((r) => r.status === 'error'),
      results,
    };
  }

  // ---- 旧明文迁移：写安全区 -> 回读校验 -> 抹旧键（幂等）----
  // 安全区已有值时以安全区为准（更新），旧明文仅抹除不覆盖；
  // 旧值不可解析时无法迁移：抹除并在报告明说（原 cfg 本已不可用，留明文风险更大）；
  // 安全区写入/校验失败时保留旧键并报错，绝不丢凭据。
  async function migrateLegacyCredentials() {
    const report = { migrated: [], wiped: [], skipped: [], errors: [], backend };
    if (!ls) { state.migration = report; return report; }
    for (const { legacyKey, secureKey } of LEGACY_PLAINTEXT) {
      let raw;
      try { raw = ls.getItem(legacyKey); } catch (err) {
        report.errors.push({ key: legacyKey, error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '旧明文读取失败')) });
        continue;
      }
      if (raw == null) { report.skipped.push(legacyKey); continue; }
      let parseable = true;
      try { JSON.parse(raw); } catch { parseable = false; }
      try {
        const existing = await store.getAsync(secureKey);
        if (existing == null && parseable) {
          await store.set(secureKey, raw);
          const back = await store.getAsync(secureKey);
          if (back !== raw) {
            throw new SaError(ERR.STORAGE_UNAVAILABLE, `迁移回读校验不一致（${secureKey}），保留旧明文`);
          }
          report.migrated.push(secureKey);
        } else if (existing != null) {
          report.skipped.push(legacyKey); // 安全区已有更新值，旧明文只抹不迁
        } else {
          report.errors.push({ key: legacyKey, error: { name: 'SaError', code: ERR.STORAGE_UNAVAILABLE, message: '旧明文不可解析，无法迁移，已抹除' } });
        }
      } catch (err) {
        report.errors.push({ key: legacyKey, error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '凭据迁移失败，保留旧明文')) });
        continue; // 不抹旧键：凭据不能丢
      }
      const w = wipeOne(legacyKey);
      if (w.status === 'wiped') report.wiped.push(legacyKey);
      else if (w.status === 'error') report.errors.push({ key: legacyKey, error: w.error });
    }
    // 原生后端升级路径：明文命名空间 sa_sec_v1:* 残留（插件上线前写入）逐个搬入并抹除
    if (plugin) {
      const plainKeys = [];
      try {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (k && k.startsWith(PLAIN_PREFIX)) plainKeys.push(k);
        }
      } catch { /* 枚举失败不阻断已完成迁移，state 明说 */ }
      for (const plainKey of plainKeys) {
        const secureKey = plainKey.slice(PLAIN_PREFIX.length);
        if (!KEY_RE.test(secureKey)) continue;
        try {
          const raw = ls.getItem(plainKey);
          if (raw == null) continue;
          const existing = await store.getAsync(secureKey);
          if (existing == null) {
            await store.set(secureKey, raw);
            if ((await store.getAsync(secureKey)) !== raw) {
              throw new SaError(ERR.STORAGE_UNAVAILABLE, `明文命名空间升级校验不一致（${secureKey}），保留明文`);
            }
            report.migrated.push(secureKey);
          }
          const w = wipeOne(plainKey);
          if (w.status === 'wiped') report.wiped.push(plainKey);
          else if (w.status === 'error') report.errors.push({ key: plainKey, error: w.error });
        } catch (err) {
          report.errors.push({ key: plainKey, error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '明文命名空间升级失败，保留明文')) });
        }
      }
    }
    state.migration = report;
    return report;
  }

  // ---- 清痕（隐私原则：彻底且可验证）----
  // scope 'session'（默认）：会话痕迹（sa_chat_v1、sessionStorage、安全区 session/chat/trace 键），
  //   保留记忆库、凭据、任务、主题——清痕不是删号。
  // scope 'all'：本机全部 App 数据，等同恢复出厂，须 confirm:true 显式确认，防误触。
  //   账目三本，缺一不可 verified：① localStorage 全部 sa_*/sa_sec_v1:*；
  //   ② 原生 SecureStore 插件全部键——经 plugin.keys() 枚举 + 登记表
  //      NATIVE_ALL_KEYS（M1 记忆信封/秘书状态/device_id 直连键不在 sec: 命名空间，
  //      只清 knownKeys 会漏，评审 E5）；keys() 不可用/失败时登记表照删但
  //      verified=false（无法证明未知键已清，不假报）；删后 keys() 复扫为空才算清。
  //   ③ 秘书原生保险箱 + 附件目录 + 拍照 cache——经 Secretary.clearAllData()
  //      原生清理并回读计数；原生平台上该接口缺失/失败/有残留一律 verified=false。
  //      非原生（浏览器）无此落点，记 skipped 不影响 verified。
  // 报告只含键名/计数不含值；物理残差见报告 residual。
  async function clearTraces({ scope = 'session', confirm = false } = {}) {
    if (scope !== 'session' && scope !== 'all') {
      throw new TypeError(`clearTraces scope 非法：${redact(String(scope))}（session|all）`);
    }
    if (scope === 'all' && confirm !== true) {
      throw new SaError(ERR.GOV_REJECTED, 'clearTraces scope=all 将删除本机全部记忆与凭据，须 confirm:true 显式确认');
    }
    await store.flush().catch(() => {}); // 先落盘待写，避免清完又被队列写回
    if (scope === 'all') {
      // flush 期间新排队的写（旧代际）执行时被守卫拒绝；清后新写是新代际照常。
      writeGeneration += 1;
      cache.clear();
      hydrateErrors.clear(); // 清后解除读失败写闸残留（R3 P2）
    }
    const report = {
      scope, at: Date.now(), cleared: [], already_absent: [], failed: [],
      verified: false,
      residual: [
        'localStorage 底层（LevelDB/闪存）覆写不保证物理擦除，靠 allowBackup=false 与加密后端兜底',
        '已导出的备份文件、模型提供方服务器日志、已同步到自部署主机的副本不在本机清痕范围',
        'WebView HTTP 缓存/IndexedDB 若存在由原生层清理（JS 层仅尽力尝试，见 failed/skipped）',
        '附件原文件为 App 私有目录明文（见 dataFlowManifest attachments），清痕删文件本体，闪存物理残差同上',
      ],
      skipped: [],
    };
    const failItem = (key, message) => report.failed.push({
      key, error: { name: 'SaError', code: ERR.STORAGE_UNAVAILABLE, message },
    });
    // ① localStorage
    const localTargets = new Set(scope === 'all' ? ALL_LOCAL_KEYS : SESSION_LOCAL_KEYS);
    if (ls) {
      try {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (!k) continue;
          if (scope === 'all' && (k.startsWith(PLAIN_PREFIX) || k.startsWith('sa_'))) localTargets.add(k);
          if (scope === 'session' && SESSION_LOCAL_KEYS.includes(k)) localTargets.add(k);
        }
      } catch { report.skipped.push('localstorage-enumerate'); }
    }
    for (const k of localTargets) {
      const w = wipeOne(k);
      if (w.status === 'wiped') report.cleared.push(k);
      else if (w.status === 'missing' || w.status === 'no-localstorage') report.already_absent.push(k);
      else report.failed.push({ key: k, error: w.error });
    }
    if (scope === 'all' && plugin) {
      // ② 原生插件全部键（原始键名直删，不经 sec: 前缀层）
      let enumerated = null;
      if (typeof plugin.keys === 'function') {
        try {
          const r = await plugin.keys();
          const list = Array.isArray(r) ? r : (r && r.keys) || null;
          if (Array.isArray(list)) enumerated = list.filter((k) => typeof k === 'string');
        } catch { enumerated = null; }
      }
      if (enumerated === null) {
        failItem('native:keys-enumerate',
          '原生 SecureStore keys() 不可用/失败：登记表键照删，但无法证明无未知键残留，不报 verified');
      }
      const nativeTargets = new Set([...NATIVE_ALL_KEYS, ...(enumerated || [])]);
      for (const k of nativeTargets) {
        try {
          // R3 P2：损坏行 get 抛错不得阻断 remove——先尽力读 had
          // （读不到记 unknown），remove 无条件尝试，删后回读验证；
          // 回读仍抛错=无法证实清净，计 failed 不假报。
          let had = null;
          try {
            const before = await plugin.get({ key: k });
            had = before && typeof before === 'object' ? before.value != null : before != null;
          } catch { had = null; }
          await plugin.remove({ key: k });
          const after = await plugin.get({ key: k });
          const still = after && typeof after === 'object' ? after.value != null : after != null;
          if (still) failItem(`native:${k}`, '删除后回读仍存在');
          else (had === false ? report.already_absent : report.cleared).push(`native:${k}`);
          if (k.startsWith(NATIVE_PREFIX)) cache.delete(k.slice(NATIVE_PREFIX.length));
        } catch (err) {
          report.failed.push({
            key: `native:${k}`,
            error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '原生清痕删除失败')),
          });
        }
      }
      // 复扫：枚举仍有任何键 = 账实不符
      if (enumerated !== null) {
        try {
          const r = await plugin.keys();
          const rest = (Array.isArray(r) ? r : (r && r.keys) || [])
            .filter((k) => typeof k === 'string');
          for (const k of rest) failItem(`native:${k}`, '清痕复扫仍残留');
        } catch (err) {
          report.failed.push({
            key: 'native:keys-rescan',
            error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '原生清痕复扫失败')),
          });
        }
      }
      for (const k of [...knownKeys]) cache.delete(k);
      // ②b 原生 clearAllData（P2）：删 Keystore 密钥 + WAL checkpoint/VACUUM，
      // 密文残差连密钥一起没。旧原生无此方法时明说 skipped 不假装已删密钥。
      if (typeof plugin.clearAllData === 'function') {
        try {
          const r = await plugin.clearAllData();
          if (r?.verified === true && Number(r?.remaining ?? 0) === 0) {
            report.cleared.push('native:secure-store-keystore-key', 'native:secure-store-wal');
            report.native_secure_store = {
              key_deleted: r.keyDeleted === true, remaining: 0,
            };
          } else {
            failItem('native:secure-store-clearall',
              `原生 SecureStore clearAllData 未证实清净（verified=${r?.verified} remaining=${r?.remaining}）`);
          }
        } catch (err) {
          report.failed.push({
            key: 'native:secure-store-clearall',
            error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '原生 SecureStore 密钥/WAL 清理失败')),
          });
        }
      } else {
        report.skipped.push('native-secure-store-clearall-unavailable');
        report.residual.push('原生 SecureStore 无 clearAllData（旧版）：Keystore 密钥与 WAL 残差未删，密文行已删但密钥保留');
      }
    } else {
      // session，或 all 但无原生插件（明文/内存后端）：安全区已知键层
      const secureTargets = [...knownKeys].filter((k) =>
        scope === 'all' || /(?:session|chat|trace)/i.test(k));
      for (const k of secureTargets) {
        try {
          // 同上：损坏行先删后验，get 失败不阻断 remove（R3 P2）
          let before = null; let beforeKnown = true;
          try { before = await store.getAsync(k); } catch { beforeKnown = false; }
          await store.remove(k);
          const after = await store.getAsync(k);
          if (after != null) failItem(`secure:${k}`, '删除后回读仍存在');
          else if (beforeKnown && before == null) report.already_absent.push(`secure:${k}`);
          else report.cleared.push(`secure:${k}`);
        } catch (err) {
          report.failed.push({
            key: `secure:${k}`,
            error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '清痕删除失败')),
          });
        }
      }
      if (scope === 'all' && native && !plugin) {
        failItem('native:secure-store-plugin',
          '原生平台 SecureStore 插件缺失：原生库键无法枚举清理，不报 verified');
      }
    }
    // ③ 秘书保险箱 + 附件（scope=all）
    if (scope === 'all') {
      const secretaryPlugin = 'secretaryPlugin' in env ? env.secretaryPlugin
        : (() => { try { return globalThis.Capacitor?.Plugins?.Secretary ?? null; } catch { return null; } })();
      if (secretaryPlugin && typeof secretaryPlugin.clearAllData === 'function') {
        try {
          const r = await secretaryPlugin.clearAllData();
          const remaining = Number(r?.remaining ?? NaN);
          // R3 P0：JS 口径与「全部删除」承诺一致——保险箱/附件之外，
          // 闹钟/围栏取消、已发布通知 cancelAll、小组件刷新为空四项
          // 任一未证实（旧原生无字段同算未证实）一律 verified=false。
          const nativeProven = r?.verified === true && remaining === 0
            && r?.alarmsCancelled === true && r?.geofencesCancelled === true
            && r?.notificationsCancelled === true && r?.widgetRefreshed === true;
          if (nativeProven) {
            report.cleared.push('native:secretary-vault', 'native:secretary-attachments');
            report.native_secretary = {
              vault_cleared: r.vaultCleared === true,
              attachments_removed: Number(r.attachmentsRemoved ?? 0),
              // R3 P0 原生账目：闹钟/围栏取消、已发布通知、桌面小组件
              // 刷新均须原生证实，字段透传供核账。
              alarms_cancelled: r.alarmsCancelled === true,
              geofences_cancelled: r.geofencesCancelled === true,
              notifications_cancelled: r.notificationsCancelled === true,
              widget_refreshed: r.widgetRefreshed === true,
              remaining: 0,
            };
            report.cleared.push('native:secretary-alarms', 'native:secretary-notifications',
              'native:secretary-widget');
          } else {
            failItem('native:secretary-vault',
              `秘书原生清理未证实清净（verified=${r?.verified} remaining=${r?.remaining} `
              + `alarmsCancelled=${r?.alarmsCancelled} geofencesCancelled=${r?.geofencesCancelled} `
              + `notificationsCancelled=${r?.notificationsCancelled} widgetRefreshed=${r?.widgetRefreshed}）`);
          }
        } catch (err) {
          report.failed.push({
            key: 'native:secretary-vault',
            error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, '秘书保险箱/附件清理失败')),
          });
        }
      } else if (native || plugin) {
        failItem('native:secretary-clear-unavailable',
          '原生平台秘书 clearAllData 接口缺失：保险箱与附件无法清理验证，不报 verified');
      } else {
        report.skipped.push('native-secretary-unavailable-non-native');
      }
    }
    // sessionStorage（会话痕迹的另一落点）
    const ss = 'sessionStorage' in env ? env.sessionStorage
      : (() => { try { return globalThis.sessionStorage ?? null; } catch { return null; } })();
    if (ss) {
      try {
        const had = ss.length > 0;
        ss.clear();
        if (ss.length === 0) (had ? report.cleared : report.already_absent).push('sessionStorage');
        else failItem('sessionStorage', 'clear 后仍有残留');
      } catch (err) {
        report.failed.push({
          key: 'sessionStorage',
          error: redactError(asSaError(err, ERR.STORAGE_UNAVAILABLE, 'sessionStorage 清理失败')),
        });
      }
    } else {
      report.skipped.push('sessionStorage-unavailable');
    }
    // 复扫验证：localStorage 目标无一残留 + failed 为空才 verified
    let rescanClean = report.failed.length === 0;
    if (ls) {
      for (const k of localTargets) {
        try { if (ls.getItem(k) != null) rescanClean = false; } catch { rescanClean = false; }
      }
      if (scope === 'all') {
        try {
          for (let i = 0; i < ls.length; i++) {
            const k = ls.key(i);
            if (k && (k.startsWith('sa_') || k.startsWith(PLAIN_PREFIX))) rescanClean = false;
          }
        } catch { rescanClean = false; }
      }
    }
    report.verified = rescanClean;
    return report;
  }

  // ---- 水合：已知键（+插件 keys() 枚举）-> 迁移 ----
  const readyPromise = (async () => {
    try {
      if (plugin && typeof plugin.keys === 'function') {
        try {
          const r = await plugin.keys();
          const list = Array.isArray(r) ? r : (r && r.keys) || [];
          for (const k of list) {
            const bare = typeof k === 'string' && k.startsWith(NATIVE_PREFIX) ? k.slice(NATIVE_PREFIX.length) : k;
            if (typeof bare === 'string' && KEY_RE.test(bare)) knownKeys.add(bare);
          }
        } catch { /* keys() 可选能力，失败退回已知键水合，不假装枚举成功 */ }
      }
      if (backend === 'localstorage-plain' && ls) {
        // 明文后端可枚举命名空间全量水合（含 M1 信封键）
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (k && k.startsWith(PLAIN_PREFIX)) {
            const bare = k.slice(PLAIN_PREFIX.length);
            if (KEY_RE.test(bare)) knownKeys.add(bare);
          }
        }
      }
      await hydrateKeys([...knownKeys]);
      if (env.autoMigrate !== false) {
        const report = await migrateLegacyCredentials();
        const fatal = report.errors.filter((e) => !/不可解析/.test(e.error.message || ''));
        if (fatal.length) {
          throw new SaError(ERR.STORAGE_UNAVAILABLE,
            `旧明文凭据迁移未完成（${fatal.map((e) => e.key).join(', ')}），旧键已保留，详见 state.migration`);
        }
      }
      state.hydrated = true;
    } catch (err) {
      const e = asSaError(err, ERR.STORAGE_UNAVAILABLE, '安全区水合失败');
      state.last_error = redactError(e);
      throw e;
    }
  })();
  readyPromise.catch(() => {}); // 防无人 await 时 unhandled；await 方仍见拒绝

  return store;
}

/** 默认单例（M1/M6/M7 共用桥）。导入即开始水合+旧明文迁移，读凭据前 await ready。 */
export const secureStore = createSecureStore();

/** 单例版旧明文迁移（手动重跑/集成验收用，幂等）。 */
export function migrateLegacyCredentials() {
  return secureStore.migrateLegacyCredentials();
}

/** 单例版旧明文抹除（不迁移、直接覆写删除；慎用，迁移路径优先）。 */
export function wipeLegacyPlaintext(keys) {
  return secureStore.wipeLegacyPlaintext(keys);
}

// ---------------------------------------------------------------- 隐私架构件
// 路线图隐私原则：不设防、不说教，靠架构。以下三件供设置页呈现与双评审安全席核账：
// 数据流向清单（透明）、私密模式策略闸（即时生效）、清痕（见 createSecureStore.clearTraces）。

/** 清痕目标登记（键名清单，供安全席核账；新增落盘键须同步登记，否则清痕漏项）。 */
// sa_friend_model_v1 含聊天副本、backup 含旧键原文：会话清痕一并删，
// 否则清完聊天从好友模型里复活（线 E W3 登记）。
export const SESSION_LOCAL_KEYS = Object.freeze([
  'sa_chat_v1', 'sa_vision_images_v1',
  'sa_friend_model_v1', 'sa_friend_model_backup_v1',
]);
export const ALL_LOCAL_KEYS = Object.freeze([
  'sa_chat_v1', 'sa_tasks_v1', 'sa_theme', 'sa_private_v1', 'sa_device_id',
  'sa_mem_v1', 'sa_mem_v1_backup', 'sa_mem_v2', 'sa_mem_v2_bak', 'sa_mem_v2_quarantine',
  'sa_secretary_v1', 'sa_secretary_v1_quarantine',
  'sa_llm_v1', 'sa_sync_v1', 'sa_emotion_v1', 'sa_moments_v1', 'sa_local_llm_v1',
  'sa_proactive_v1', 'sa_proactive_state_v1', 'sa_greeting_v1', 'sa_greeting_state_v1', 'sa_jealousy_v1',
  'sa_linegen_v1', 'sa_hook_v1', 'sa_care_toast_v1', 'sa_plugin_packs_v1',
  'sa_friend_model_v1', 'sa_friend_model_backup_v1',
]);

/**
 * 原生 SecureStore 插件原始键登记表（clearTraces scope=all 必删清单；
 * keys() 枚举在此之上兜未知键）。含 M1/M10 直连键（无 sec: 前缀）与
 * M8 安全区键（sec: 前缀）。新增原生落盘键须同步登记，否则清痕漏项。
 */
export const NATIVE_ALL_KEYS = Object.freeze([
  'sa_mem_v2', 'sa_mem_v2_bak', 'sa_mem_v2_quarantine',
  'sa_mem_v1', 'sa_mem_v1_backup',
  'sa_secretary_v1', 'sa_secretary_v1_quarantine',
  'sa_device_id', 'sa_tasks_v1', 'sa_chat_v1', 'sa_theme', 'sa_private_v1',
  'sec:llm_cfg', 'sec:sync_cfg', 'sec:connect_cfg_v1',
  'sec:sa_sync_token_v1', 'sec:sa_sync_queue_v1',
]);

function endpointClass(base) {
  if (!base) return { configured: false, hostClass: null, host: null };
  const v = validateEndpoint(base);
  return { configured: true, hostClass: v.hostClass, host: v.host, ok: v.ok };
}

/**
 * 数据流向清单：设置页「数据去哪」与安全席核账的单一真相源。
 * 入参只取端点地址做分类，清单只含主机名不含凭据/路径参数。
 * {llmBase, syncBase, privateMode=false, secureBackend=secureStore.backend}
 * 每条 flow: {id, what, destination, leavesDevice, encryptedAtRest, userControl, note}
 * destination: 'local-only' | 'user-model-endpoint' | 'user-self-hosted' | 'never' | 'user-export'
 */
export function dataFlowManifest({ llmBase = null, syncBase = null, privateMode: priv = false, secureBackend = secureStore.backend } = {}) {
  const llm = endpointClass(llmBase);
  const sync = endpointClass(syncBase);
  const encrypted = secureBackend === 'keystore-aesgcm';
  const llmLocal = llm.hostClass === 'loopback' || llm.hostClass === 'private' || llm.hostClass === 'link-local';
  const flows = [
    {
      id: 'memory-db', what: '记忆库本体（事实/偏好/关系/墓碑/图谱）',
      destination: 'local-only', leavesDevice: false, encryptedAtRest: encrypted,
      userControl: '面板查看/纠正/忘掉；clearTraces scope=all 全清',
      note: encrypted ? 'Keystore 加密落盘，不出设备' : `当前后端 ${secureBackend} 非加密，明说不假装`,
    },
    {
      id: 'credentials', what: '模型 API key / 同步 token',
      destination: 'local-only', leavesDevice: false, encryptedAtRest: encrypted,
      userControl: '设置页保存/清除；导出备份永不含凭据（stripSecrets）',
      note: '存储只留本机安全区；使用时仅作 Authorization 发给用户自己配置的端点',
    },
    {
      id: 'embedding', what: '本地 embedding 推理（记忆向量化/召回）',
      destination: 'local-only', leavesDevice: false, encryptedAtRest: encrypted,
      userControl: '随记忆库一并清除',
      note: '端侧模型推理，文本不发任何服务器',
    },
    {
      id: 'attachments', what: '附件/拍照记事原文件',
      destination: 'local-only', leavesDevice: false, encryptedAtRest: false,
      userControl: '随 clearTraces scope=all 删除（Secretary.clearAllData 原生清理并回读计数）',
      note: '只留本地 App 私有目录，但文件本体明文（未做文件级加密，明说不假装）；发给模型时仅当次用户主动附带',
    },
    {
      id: 'chat-to-model', what: '当次对话 + 本地召回的记忆片段',
      destination: priv ? 'local-only' : 'user-model-endpoint',
      leavesDevice: priv ? false : llm.configured && !llmLocal,
      encryptedAtRest: false,
      userControl: 'BYOK 自选端点；私密模式切本地/暂停；不配模型则不发',
      note: priv
        ? '私密模式：只走本地模型，无本地模型时拒绝发送而非偷偷走远程'
        : !llm.configured
          ? '未配置模型端点：对话不出设备'
          : llmLocal
            ? `端点为本机/局域网/自部署（${llm.host}），数据只在用户自己的机器间流动`
            : `发给用户自选的模型提供方（${llm.host}）；整库不发，只发当次对话与召回片段`,
    },
    {
      id: 'sync-to-host', what: '记忆增量同步/任务（可选增强层）',
      destination: 'user-self-hosted',
      leavesDevice: sync.configured && !priv,
      encryptedAtRest: encrypted,
      userControl: '默认关；私密模式暂停同步；断开即停',
      note: sync.configured
        ? `只连用户自部署主机（${sync.host}），不经任何第三方中转`
        : '未连接自部署主机：无同步流量',
    },
    {
      id: 'telemetry', what: '遥测/行为分析/广告标识',
      destination: 'never', leavesDevice: false, encryptedAtRest: false,
      userControl: '无开关，因为不存在',
      note: 'App 不内置遥测与第三方分析 SDK；新增任何此类流量须先改本清单并过安全席',
    },
    {
      id: 'backup-export', what: '用户主动导出的备份文件',
      destination: 'user-export', leavesDevice: true, encryptedAtRest: false,
      userControl: '仅用户手动导出；不含凭据；去向由用户决定',
      note: '导出即离开 App 保护范围，设置页须明说',
    },
  ];
  return {
    version: 1,
    privateMode: !!priv,
    secureBackend,
    // 不设防口径机器可读：App 不叠加内容审查/评判，限制只来自用户所选模型提供方。
    contentPolicy: { appContentReview: false, note: 'App 不做内容审查与说教；内容限制只来自用户所选模型提供方，私密话题不设防不评判' },
    flows,
    summary: {
      leavesDevice: flows.filter((f) => f.leavesDevice).map((f) => f.id),
      localOnly: flows.filter((f) => f.destination === 'local-only' || f.destination === 'never').map((f) => f.id),
    },
  };
}

/**
 * 私密模式单一真相源：llm_cfg.privateMode（M6 llm.save/setPrivateMode 落盘，
 * 安全区乐观缓存同步可见）。本模块不再自持开关状态（删双轨，评审 E4）；
 * M6 发送、M7 sync flush、M9 connect dispatch 出站前统一查此闸。
 *
 * 失败方向 fail-closed（R2 P1，评审 E4）：只有「确证未开启」才放行——
 * 配置已水合且无 llm_cfg、或解析成功且 privateMode!==true。解析失败 /
 * 未水合且无缓存 / store.get 抛错 / store 缺失一律 unknown：按私密已开启
 * 处理（拒绝出站并明说原因），绝不默认放行。配置损坏由 M6 水合显式报错，
 * 用户重新保存配置后闸自动恢复确证态。
 * store 可注入（测试/工厂实例）；注入的 fake store 若无 state.hydrated
 * 字段且无缓存，同样按 unknown 处理（调用方须先水合或注入确证态）。
 */
export function privateModeGateState(store = secureStore) {
  try {
    if (!store || typeof store.get !== 'function') {
      return { state: 'unknown', reason: '安全区不可用，无法确证私密模式状态' };
    }
    const raw = store.get(SECURE_KEYS.LLM_CFG);
    if (raw == null || raw === '') {
      const hydrated = store.state?.hydrated === true
        || (typeof store.stats === 'function' && store.stats()?.hydrated === true);
      return hydrated
        ? { state: 'off', reason: '已水合且无模型配置，私密模式未开启' }
        : { state: 'unknown', reason: '模型配置尚未水合完成，无法确证私密模式状态' };
    }
    if (typeof raw !== 'string') {
      return { state: 'unknown', reason: '模型配置形态异常，无法确证私密模式状态' };
    }
    let parsed;
    try { parsed = JSON.parse(raw); } catch {
      return { state: 'unknown', reason: '模型配置损坏（解析失败），无法确证私密模式状态' };
    }
    return parsed?.privateMode === true
      ? { state: 'on', reason: '私密模式已开启' }
      : { state: 'off', reason: '私密模式未开启' };
  } catch {
    return { state: 'unknown', reason: '读取模型配置失败，无法确证私密模式状态' };
  }
}

/** true = 私密已开启或状态未知（fail-closed）；false 仅确证未开启。 */
export function isPrivateModeEnabled(store = secureStore) {
  return privateModeGateState(store).state !== 'off';
}

/**
 * 私密模式远程流量闸：开启或未知时 chat/sync/dispatch 一律拒绝（拒绝而非
 * 静默降级发送，未知时明说原因）。flowId: 'chat-to-model' | 'sync-to-host'
 * | 'dispatch-to-host'。本地流量（memory-db 等）不受影响。
 * 拒绝抛 SaError(gov/rejected)。
 */
export function assertRemoteAllowed(flowId, store = secureStore) {
  if (!['chat-to-model', 'sync-to-host', 'dispatch-to-host'].includes(flowId)) {
    return { allowed: true, flowId };
  }
  const gate = privateModeGateState(store);
  if (gate.state === 'off') return { allowed: true, flowId };
  throw new SaError(ERR.GOV_REJECTED,
    gate.state === 'on'
      ? '私密模式已开启：远程流量暂停（聊天只走本地端点，同步/派单不发出）；关掉私密模式再试'
      : `私密模式状态无法确证（${gate.reason}）：已拒绝出站（fail-closed，不默认放行）；请等配置水合完成或在设置里重新保存模型配置`);
}

/**
 * 出站消息净化（提示注入防线，评审 E9）：带 harmful-suspect flag 的条目
 * 不得进 system 注入——凡 flags 含 harmful-suspect 的消息整条剔除（不分
 * 角色，宁可少一条召回也不让可疑指令冒充系统/用户发言）；其余消息原样
 * 透传（App 不做内容审查，见文件头隐私原则）。调用方拼 system 时应只拼
 * 未标记召回；此闸是出站最后一道，防上游漏标/直传。
 */
export function sanitizeOutboundMessages(messages) {
  if (!Array.isArray(messages)) return messages;
  return messages.filter((m) => !(Array.isArray(m?.flags)
    && m.flags.includes('harmful-suspect')));
}

/** 单例版清痕：scope 'session' 默认；'all' 须 confirm:true。报告含回读验证与残差。 */
export function clearTraces(opts) {
  return secureStore.clearTraces(opts);
}
