// app-update —— App 自升级（2026-12-23 用户拍板）：App 内检查
// GitHub Release 新版、下载 APK、自己调系统安装器覆盖安装，
// 不用再去浏览器下载安装包。真源 = github.com/caixuf/
// super-agent-mobile 的 latest release（tag vX.Y.Z + .apk 资产）。
//
// 安全口径：只认该仓 release 的 apk 资产；下载 URL 必须 https
// 且 host 在 github.com / *.githubusercontent.com 白名单（JS 与
// 原生双闸）；原生下载后校验包名与本 App 一致、versionCode
// 高于当前版才拉安装器（防装错包/降级）。覆盖安装保数据
// （同签名），系统安装确认弹窗仍由用户点——安卓不允许静默装，
// 文案明说不假装全自动。无原生桥（网页版）明说只能在 App 里升。
//
// 限流口径（2026-12-23 真机实证：未登录 GitHub API 60 次/小时、
// 按出口 IP 计，用户真机一直被限流）：检查结果本地缓存，TTL 内
// 不重复查；过 TTL 带 ETag 条件请求（304 不耗额度）；被限流/
// 断网时用上次结果并明说是旧的、查于何时；限流后按
// Retry-After / X-RateLimit-Reset（都没有就指数退避）静默期
// 内一律不发请求，用户狂点也不狂查。缓存只存 release 公开
// 字段（tag/说明/资产名+URL+大小），资产 URL 每次派生结果时
// 重新过白名单，不信任缓存里的旧值。
export const UPDATE_REPO = 'caixuf/super-agent-mobile';
export const UPDATE_CACHE_KEY = 'sa_update_check_v1';
export const UPDATE_CACHE_TTL_MS = 5 * 60 * 1000;
const UPDATE_BACKOFF_BASE_MS = 5 * 60 * 1000;
const UPDATE_BACKOFF_CAP_MS = 60 * 60 * 1000;
export const RELEASE_API =
  `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const RELEASE_PAGE =
  `https://github.com/${UPDATE_REPO}/releases/latest`;

/** "v1.3.6" / "1.3.6" -> [1,3,6]；解析不了返回 null，不猜。 */
export function parseVersion(v) {
  const m = String(v ?? '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** a>b 返回 1，a<b 返回 -1，相等 0；任一解析不了返回 null。 */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

/** 下载 URL 白名单：https + github 域。 */
export function isTrustedDownloadUrl(url) {
  try {
    const u = new URL(String(url ?? ''));
    if (u.protocol !== 'https:') return false;
    return u.hostname === 'github.com'
      || u.hostname.endsWith('.githubusercontent.com');
  } catch { return false; }
}

/** 从 release JSON 挑 apk 资产（优先 super-agent-mobile-*.apk）。 */
export function pickApkAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const apks = assets.filter(a =>
    typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk')
    && isTrustedDownloadUrl(a.browser_download_url));
  return apks.find(a => a.name.startsWith('super-agent-mobile-'))
    || apks[0] || null;
}

function humanHttpError(status) {
  if (status === 403 || status === 429) {
    return 'GitHub 查得太勤被限流了，过一会儿再试';
  }
  if (status === 404) return '还没查到正式版发布';
  return `GitHub 返回了 ${status}，稍后再试`;
}

/** 「3 分钟前 / 2 小时前 / 刚刚」，缓存明说用。 */
export function formatCheckedAgo(checkedAt, nowMs = Date.now()) {
  const diff = Math.max(0, nowMs - Number(checkedAt || 0));
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.round(diff / 60000)} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) {
    return `${Math.round(diff / 3600000)} 小时前`;
  }
  return `${Math.round(diff / 86400000)} 天前`;
}

function humanWait(ms) {
  const mins = Math.ceil(Math.max(0, ms) / 60000);
  return mins <= 1 ? '约 1 分钟' : `约 ${mins} 分钟`;
}

// storage 注入形态两吃：{get,set} 或 localStorage {getItem,setItem}；
// 显式传 null = 禁用缓存（测试/无存储环境），缺省用 localStorage。
function resolveStorage(storage) {
  if (storage === null) return null;
  const s = storage || globalThis.localStorage;
  if (!s) return null;
  if (typeof s.get === 'function' && typeof s.set === 'function') return s;
  if (typeof s.getItem === 'function' && typeof s.setItem === 'function') {
    return { get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v) };
  }
  return null;
}

function loadCache(storage) {
  if (!storage) return null;
  try {
    const raw = storage.get(UPDATE_CACHE_KEY);
    const c = raw ? JSON.parse(raw) : null;
    if (!c || typeof c !== 'object') return null;
    return {
      checkedAt: Number(c.checkedAt) || 0,
      etag: typeof c.etag === 'string' ? c.etag.slice(0, 200) : '',
      release: c.release && typeof c.release === 'object' ? c.release : null,
      backoffUntil: Number(c.backoffUntil) || 0,
      failures: Math.max(0, Math.floor(Number(c.failures) || 0)),
    };
  } catch { return null; }
}

function saveCache(storage, cache) {
  if (!storage) return;
  try { storage.set(UPDATE_CACHE_KEY, JSON.stringify(cache)); }
  catch { /* 存不上就退化为无缓存，不假装缓存了（结果 cached 标记以读回为准） */ }
}

/** 清检查缓存（设置页/测试用）；下次检查真发请求。 */
export function clearUpdateCache(storage) {
  const s = resolveStorage(storage);
  if (!s) return false;
  try { s.set(UPDATE_CACHE_KEY, ''); return true; } catch { return false; }
}

// 只缓存派生结果需要的公开字段并封顶，防 release body/资产列表膨胀。
function trimRelease(release) {
  return {
    tag_name: String(release?.tag_name ?? '').slice(0, 40),
    body: String(release?.body ?? '').slice(0, 4000),
    html_url: String(release?.html_url ?? '').slice(0, 300),
    assets: (Array.isArray(release?.assets) ? release.assets : [])
      .slice(0, 20)
      .map((a) => ({
        name: String(a?.name ?? '').slice(0, 120),
        browser_download_url: String(a?.browser_download_url ?? '').slice(0, 500),
        size: Number(a?.size) || 0,
      })),
  };
}

// release → 结果（新查与缓存共用同一派生，资产白名单每次重验）。
function resultFromRelease(release, currentVersion) {
  const latest = String(release?.tag_name ?? '').replace(/^v/, '');
  if (!parseVersion(latest)) {
    return { status: 'error', message: '最新版版本号看不懂，先不乱升' };
  }
  const cmp = currentVersion ? compareVersions(latest, currentVersion) : null;
  if (cmp !== null && cmp <= 0) return { status: 'latest', latest, ahead: cmp < 0 };
  const asset = pickApkAsset(release);
  if (!asset) {
    return { status: 'error', message: `有新版 v${latest}，但没找到安装包` };
  }
  return {
    status: 'update',
    latest,
    notes: String(release?.body ?? '').trim(),
    asset: {
      name: asset.name,
      url: asset.browser_download_url,
      size: Number(asset.size) || 0,
    },
    pageUrl: release?.html_url || RELEASE_PAGE,
  };
}

// 限流静默期：优先 GitHub 明示（Retry-After 秒 / X-RateLimit-Reset
// epoch 秒），都没有按连续失败次数指数退避 5→10→20…封顶 60 分钟。
function rateLimitBackoffMs(res, failures, nowMs) {
  const get = (name) => {
    try { return res?.headers?.get?.(name); } catch { return null; }
  };
  const retryAfter = Number(get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, UPDATE_BACKOFF_CAP_MS);
  }
  const reset = Number(get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) {
    const ms = reset * 1000 - nowMs;
    if (ms > 0) return Math.min(ms, UPDATE_BACKOFF_CAP_MS);
  }
  return Math.min(
    UPDATE_BACKOFF_BASE_MS * 2 ** Math.min(failures, 4),
    UPDATE_BACKOFF_CAP_MS);
}

/**
 * 只读本地缓存结果（不发请求）：设置页进页先展示上次结论，
 * 用户不点检查也能看到「有新版/已最新（X 前查的）」。
 * 无缓存返回 null。形状同 checkForUpdate，cached 恒 true。
 */
export function cachedUpdateResult({ currentVersion, storage, now } = {}) {
  const nowMs = typeof now === 'function' ? now() : Date.now();
  const cache = loadCache(resolveStorage(storage));
  if (!cache?.release) return null;
  const ageMs = Math.max(0, nowMs - cache.checkedAt);
  const stale = ageMs >= UPDATE_CACHE_TTL_MS;
  return {
    ...resultFromRelease(cache.release, currentVersion),
    cached: true,
    checkedAt: cache.checkedAt,
    cacheAgeMs: ageMs,
    cacheStale: stale,
    cacheNote: stale
      ? `这是${formatCheckedAgo(cache.checkedAt, nowMs)}查到的缓存结果，`
        + '可能不是最新；点「检查更新」再对一次。'
      : `这是${formatCheckedAgo(cache.checkedAt, nowMs)}查到的结果，`
        + '点「检查更新」可再对一次（刚查过不会重复查，免得被 GitHub 限流）。',
    ...(cache.backoffUntil > nowMs
      ? { rateLimited: true, retryAt: cache.backoffUntil } : {}),
  };
}

/**
 * 检查结论 → 设置页展示文案（评审 P1：缓存安装钮不能冒充最新）。
 * 检查与安装两钮文案严格分开：检查钮只说查，安装钮带版本；
 * 用缓存时安装钮明说「缓存的 vX（多久前查到，可能不是最新）」，
 * 过期缓存的「已最新」也不许说成定论。纯函数，设置页只渲染。
 */
export function updatePresentation(result, { currentVersion, now } = {}) {
  const nowMs = typeof now === 'function' ? now() : Date.now();
  const r = result || {};
  const ageMs = r.checkedAt ? Math.max(0, nowMs - r.checkedAt) : 0;
  const stale = !!r.cached && !r.cacheVerified
    && (r.cacheStale || ageMs >= UPDATE_CACHE_TTL_MS
      || r.rateLimited || r.offline);
  const fromCache = !!r.cached && !r.cacheVerified;
  const ago = r.checkedAt ? formatCheckedAgo(r.checkedAt, nowMs) : '';
  const checkLabel = r.rateLimited
    ? `检查更新（限流中，${humanWait((r.retryAt || nowMs) - nowMs)}后再查）`
    : stale ? '重新检查更新' : '检查更新';
  if (r.status === 'update') {
    const size = formatSize(r.asset?.size);
    const installLabel = r.cacheVerified
      ? `下载并安装 v${r.latest}（刚跟 GitHub 对过）`
      : fromCache
        ? `安装缓存的 v${r.latest}（${ago}查到${stale ? '，可能不是最新' : ''}）`
        : `下载并安装 v${r.latest}`;
    const headline = fromCache
      ? `缓存里有新版 v${r.latest}${size ? `（${size}）` : ''}`
        + `${currentVersion ? `，你现在是 v${currentVersion}` : ''}；`
        + `这是${ago}查到的${stale ? '，可能已经有更新的版' : ''}。`
        + (r.rateLimited
          ? `GitHub 限流中，${humanWait((r.retryAt || nowMs) - nowMs)}后才能再查；想装缓存版点安装钮。`
          : '想确认最新先点「检查更新」，想直接装缓存版点安装钮。')
      : `有新版 v${r.latest}${size ? `（${size}）` : ''}，点安装钮就能装。`;
    return { headline, installLabel, checkLabel, stale, fromCache };
  }
  if (r.status === 'latest') {
    const headline = r.ahead
      ? `你装的 v${currentVersion} 比 GitHub 最新版 v${r.latest} 还新，不用升。`
        + (stale ? `（这是${ago}查到的缓存，可能不是最新。）` : '')
      : stale
        ? `缓存里说已是最新 v${r.latest}，但那是${ago}查的，可能不是最新；点「重新检查更新」再对一次。`
        : `已经是最新版 v${r.latest} 了，不用升。`;
    return { headline, installLabel: '', checkLabel, stale, fromCache };
  }
  return {
    headline: r.message || '检查更新没成，稍后再试',
    installLabel: '', checkLabel, stale, fromCache,
  };
}

// 并发去重：连点/多入口同时查只发一个请求（限流额度不浪费在竞态上）。
let inflight = null;

/**
 * 查新版。currentVersion = 当前 versionName（如 "1.3.6"，
 * 网页版传 null）。返回：
 * {status:'update', latest, notes, asset:{name,url,size}, pageUrl}
 * {status:'latest', latest, ahead}（ahead=当前版已超前于 latest）
 * / {status:'error', message}
 * 缓存/限流附加字段：cached=true 表示没发请求、用的是本地结果，
 * checkedAt=那次检查时刻，cacheNote=可直接展示的人话明说；
 * rateLimited/retryAt 表示 GitHub 限流中、retryAt 前不会再发请求。
 * force=true 只绕过 TTL 新鲜期，不绕过限流静默期。
 */
export function checkForUpdate(opts = {}) {
  if (inflight) return inflight;
  inflight = checkForUpdateInner(opts).finally(() => { inflight = null; });
  return inflight;
}

async function checkForUpdateInner({
  fetchImpl, currentVersion, storage, now, force = false,
} = {}) {
  const nowMs = typeof now === 'function' ? now() : Date.now();
  const store = resolveStorage(storage);
  const cache = loadCache(store);
  const cachedResult = (note, extra = {}) => {
    if (!cache?.release) return null;
    const r = resultFromRelease(cache.release, currentVersion);
    // 派生为 error（如有新版没安装包）也如实回缓存结论，不为它反复真查。
    const ageMs = Math.max(0, nowMs - cache.checkedAt);
    return {
      ...r, cached: true, checkedAt: cache.checkedAt,
      cacheAgeMs: ageMs, cacheStale: ageMs >= UPDATE_CACHE_TTL_MS,
      cacheNote: note, ...extra,
    };
  };
  // 限流静默期内零请求：有缓存明说用旧结果，没有明说等多久。
  if (cache && cache.backoffUntil > nowMs) {
    const wait = humanWait(cache.backoffUntil - nowMs);
    const hit = cachedResult(
      `GitHub 被限流了，这是${formatCheckedAgo(cache.checkedAt, nowMs)}`
      + `查到的结果，可能不是最新；${wait}后再查。`,
      { rateLimited: true, retryAt: cache.backoffUntil });
    if (hit) return hit;
    return {
      status: 'error', rateLimited: true, retryAt: cache.backoffUntil,
      message: `GitHub 查得太勤被限流了，${wait}后再试（这段时间点多少次都不会真查，免得越查越限）。`,
    };
  }
  // TTL 新鲜期内零请求，直接用缓存并明说刚查过。
  if (!force && cache?.release
    && nowMs - cache.checkedAt < UPDATE_CACHE_TTL_MS) {
    const hit = cachedResult(
      `这是${formatCheckedAgo(cache.checkedAt, nowMs)}刚查到的，`
      + '没重复查 GitHub（查太勤会被限流）。');
    if (hit) return hit;
  }
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    return cachedResult('这个环境没法联网，这是上次查到的结果，可能不是最新。', { offline: true })
      || { status: 'error', message: '这个环境没法联网查更新' };
  }
  let res;
  try {
    res = await doFetch(RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        // ETag 条件请求：没新版回 304，不耗未登录额度。
        ...(cache?.etag ? { 'If-None-Match': cache.etag } : {}),
      },
    });
  } catch {
    return cachedResult(
      `连不上 GitHub，这是${formatCheckedAgo(cache?.checkedAt, nowMs)}`
      + '查到的结果，可能不是最新。', { offline: true })
      || { status: 'error', message: '连不上 GitHub，检查下网络再试' };
  }
  if (res?.status === 304 && cache?.release) {
    // 没新版：刷新检查时刻（TTL 重新计时），结果仍是缓存那份，明说。
    saveCache(store, { ...cache, checkedAt: nowMs, failures: 0, backoffUntil: 0 });
    const hit = cachedResult('刚跟 GitHub 对过，没有更新的发布（条件请求，不耗额度）。');
    return hit ? { ...hit, checkedAt: nowMs, cacheAgeMs: 0, cacheStale: false, cacheVerified: true }
      : { status: 'error', message: 'GitHub 返回看不懂，稍后再试' };
  }
  if (!res?.ok) {
    if (res?.status === 403 || res?.status === 429) {
      const failures = (cache?.failures || 0) + 1;
      const backoffUntil = nowMs
        + rateLimitBackoffMs(res, failures - 1, nowMs);
      saveCache(store, {
        checkedAt: cache?.checkedAt || 0, etag: cache?.etag || '',
        release: cache?.release || null, backoffUntil, failures,
      });
      const wait = humanWait(backoffUntil - nowMs);
      const hit = cachedResult(
        `GitHub 被限流了，这是${formatCheckedAgo(cache?.checkedAt, nowMs)}`
        + `查到的结果，可能不是最新；${wait}后再查。`,
        { rateLimited: true, retryAt: backoffUntil });
      if (hit) return hit;
      return {
        status: 'error', rateLimited: true, retryAt: backoffUntil,
        message: `GitHub 查得太勤被限流了，${wait}后再试。`,
      };
    }
    return { status: 'error', message: humanHttpError(res?.status) };
  }
  let release;
  try { release = await res.json(); } catch {
    return { status: 'error', message: 'GitHub 返回看不懂，稍后再试' };
  }
  const result = resultFromRelease(release, currentVersion);
  if (parseVersion(String(release?.tag_name ?? '').replace(/^v/, ''))) {
    let etag = '';
    try { etag = String(res.headers?.get?.('etag') || '').slice(0, 200); }
    catch { etag = ''; }
    saveCache(store, {
      checkedAt: nowMs, etag, release: trimRelease(release),
      backoffUntil: 0, failures: 0,
    });
  }
  return { ...result, cached: false, checkedAt: nowMs };
}

function nativePlugin() {
  try { return globalThis.Capacitor?.Plugins?.AppUpdate || null; }
  catch { return null; }
}

export function hasUpdateBridge() {
  return Boolean(nativePlugin()?.getVersion);
}

/** 当前版本（原生真源）：{versionName, versionCode, canInstall} | null */
export async function currentAppVersion() {
  const plugin = nativePlugin();
  if (!plugin?.getVersion) return null;
  try {
    const r = await plugin.getVersion();
    if (!r?.versionName) return null;
    return {
      versionName: String(r.versionName),
      versionCode: Number(r.versionCode) || 0,
      canInstall: r.canInstall !== false,
    };
  } catch { return null; }
}

/**
 * 下载并拉系统安装器。onProgress({received,total,percent})。
 * 返回原生结果 {installed:true} 拉起安装器（用户点确认覆盖装）；
 * {needsPermission:true} = 还没给「安装未知应用」权限，已跳系统
 * 设置，回来再点 installDownloaded()。无桥/URL 不可信抛人话错。
 */
export async function downloadAndInstall(asset, onProgress) {
  const plugin = nativePlugin();
  if (!plugin?.downloadAndInstall) {
    throw new Error('自升级只能在安卓 App 里用，网页版去 GitHub 下载');
  }
  if (!isTrustedDownloadUrl(asset?.url)) {
    throw new Error('下载地址不是 GitHub 的，不敢装');
  }
  let handle = null;
  if (typeof onProgress === 'function' && plugin.addListener) {
    try {
      // Capacitor 原生桥 addListener 可能同步返回 handle（已知坑），两吃。
      handle = await Promise.resolve(
        plugin.addListener('downloadProgress', onProgress));
    } catch { handle = null; }
  }
  try {
    return await plugin.downloadAndInstall({
      url: asset.url, fileName: asset.name || 'update.apk',
    });
  } finally {
    try { await handle?.remove?.(); } catch { /* 监听清理失败不掩盖结果 */ }
  }
}

/** 权限给完后装已下载好的包（不重下）。 */
export async function installDownloaded() {
  const plugin = nativePlugin();
  if (!plugin?.installDownloaded) {
    throw new Error('自升级只能在安卓 App 里用');
  }
  return plugin.installDownloaded();
}

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  return n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;
}
