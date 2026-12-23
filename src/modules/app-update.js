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
export const UPDATE_REPO = 'caixuf/super-agent-mobile';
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

/**
 * 查新版。currentVersion = 当前 versionName（如 "1.3.6"，
 * 网页版传 null）。返回：
 * {status:'update', latest, notes, asset:{name,url,size}, pageUrl}
 * {status:'latest', latest, ahead}（ahead=当前版已超前于 latest）
 * / {status:'error', message}
 */
export async function checkForUpdate({ fetchImpl, currentVersion } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') {
    return { status: 'error', message: '这个环境没法联网查更新' };
  }
  let res;
  try {
    res = await doFetch(RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
  } catch {
    return { status: 'error', message: '连不上 GitHub，检查下网络再试' };
  }
  if (!res?.ok) return { status: 'error', message: humanHttpError(res?.status) };
  let release;
  try { release = await res.json(); } catch {
    return { status: 'error', message: 'GitHub 返回看不懂，稍后再试' };
  }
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
