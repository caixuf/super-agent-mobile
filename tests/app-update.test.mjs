// app-update 自升级：版本比较/资产挑选/URL 白名单/查新版口径。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cachedUpdateResult, checkForUpdate, clearUpdateCache, compareVersions,
  downloadAndInstall, formatCheckedAgo, formatSize,
  isTrustedDownloadUrl, parseVersion, pickApkAsset, UPDATE_CACHE_TTL_MS,
} from '../src/modules/app-update.js';

const RELEASE = {
  tag_name: 'v1.3.7',
  body: '新版说明',
  html_url: 'https://github.com/caixuf/super-agent-mobile/releases/tag/v1.3.7',
  assets: [
    { name: 'notes.txt', browser_download_url: 'https://github.com/x/notes.txt', size: 10 },
    {
      name: 'super-agent-mobile-v1.3.7.apk',
      browser_download_url: 'https://github.com/caixuf/super-agent-mobile/releases/download/v1.3.7/super-agent-mobile-v1.3.7.apk',
      size: 48365760,
    },
  ],
};
const fetchOf = (body, { ok = true, status = 200 } = {}) =>
  async () => ({ ok, status, json: async () => body });

test('parseVersion/compareVersions', () => {
  assert.deepEqual(parseVersion('v1.3.6'), [1, 3, 6]);
  assert.deepEqual(parseVersion('1.3.6'), [1, 3, 6]);
  assert.equal(parseVersion('1.3'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(compareVersions('1.3.7', '1.3.6'), 1);
  assert.equal(compareVersions('1.4.0', '1.3.9'), 1);
  assert.equal(compareVersions('1.3.6', 'v1.3.6'), 0);
  assert.equal(compareVersions('1.3.5', '1.3.6'), -1);
  assert.equal(compareVersions('x', '1.3.6'), null);
});

test('isTrustedDownloadUrl 只认 https github 域', () => {
  assert.equal(isTrustedDownloadUrl('https://github.com/a/b.apk'), true);
  assert.equal(isTrustedDownloadUrl('https://objects.githubusercontent.com/x'), true);
  assert.equal(isTrustedDownloadUrl('http://github.com/a.apk'), false);
  assert.equal(isTrustedDownloadUrl('https://evil-github.com/a.apk'), false);
  assert.equal(isTrustedDownloadUrl('https://github.com.evil.com/a.apk'), false);
  assert.equal(isTrustedDownloadUrl('not a url'), false);
});

test('pickApkAsset 挑 super-agent-mobile apk，跳过不可信', () => {
  assert.equal(pickApkAsset(RELEASE).name, 'super-agent-mobile-v1.3.7.apk');
  assert.equal(pickApkAsset({ assets: [
    { name: 'a.apk', browser_download_url: 'https://evil.com/a.apk' },
  ] }), null);
  assert.equal(pickApkAsset(null), null);
});

test('checkForUpdate 有新版', async () => {
  const r = await checkForUpdate({
    fetchImpl: fetchOf(RELEASE), currentVersion: '1.3.6',
  });
  assert.equal(r.status, 'update');
  assert.equal(r.latest, '1.3.7');
  assert.equal(r.asset.name, 'super-agent-mobile-v1.3.7.apk');
  assert.equal(r.notes, '新版说明');
});

test('checkForUpdate 已最新/更新版不降级', async () => {
  for (const cur of ['1.3.7', '1.3.8']) {
    const r = await checkForUpdate({
      fetchImpl: fetchOf(RELEASE), currentVersion: cur,
    });
    assert.equal(r.status, 'latest');
  }
  // 当前版超前于 latest 要能区分，文案不能说「已经是最新版 v旧版」
  const ahead = await checkForUpdate({
    fetchImpl: fetchOf(RELEASE), currentVersion: '1.4.0',
  });
  assert.equal(ahead.ahead, true);
  const same = await checkForUpdate({
    fetchImpl: fetchOf(RELEASE), currentVersion: '1.3.7',
  });
  assert.equal(same.ahead, false);
});

test('checkForUpdate 错误人话：限流/断网/无资产', async () => {
  const limited = await checkForUpdate({
    fetchImpl: fetchOf({}, { ok: false, status: 403 }), currentVersion: '1.3.6',
  });
  assert.match(limited.message, /限流/);
  const offline = await checkForUpdate({
    fetchImpl: async () => { throw new Error('x'); }, currentVersion: '1.3.6',
  });
  assert.match(offline.message, /连不上/);
  const noAsset = await checkForUpdate({
    fetchImpl: fetchOf({ tag_name: 'v9.9.9', assets: [] }),
    currentVersion: '1.3.6',
  });
  assert.match(noAsset.message, /没找到安装包/);
});

test('downloadAndInstall 无桥/不可信 URL 明说不假装', async () => {
  await assert.rejects(
    downloadAndInstall({ url: 'https://github.com/a.apk', name: 'a.apk' }),
    /安卓 App/);
});

test('formatSize', () => {
  assert.equal(formatSize(48365760), '46.1 MB');
  assert.equal(formatSize(0), '');
});

// ---- 限流缓存（2026-12-23 真机被 GitHub 未登录额度限流）----
const memStore = () => {
  const m = new Map();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), _m: m };
};
const headersOf = (obj) => ({
  get: (name) => obj[String(name).toLowerCase()] ?? null,
});

test('缓存 TTL：新鲜期内零请求，明说刚查过；过 TTL 带 ETag 条件请求 304', async () => {
  const storage = memStore();
  let t = 1_700_000_000_000;
  const now = () => t;
  let fetches = 0;
  let seenHeaders = null;
  const fetchImpl = async (url, init) => {
    fetches += 1;
    seenHeaders = init.headers;
    if (init.headers['If-None-Match'] === 'W/"abc"') {
      return { ok: false, status: 304, headers: headersOf({}), json: async () => ({}) };
    }
    return { ok: true, status: 200, headers: headersOf({ etag: 'W/"abc"' }), json: async () => RELEASE };
  };
  const r1 = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(r1.status, 'update');
  assert.equal(r1.cached, false);
  assert.equal(fetches, 1);

  t += 60 * 1000; // TTL 内连点
  const r2 = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(fetches, 1, 'TTL 内不发请求');
  assert.equal(r2.cached, true);
  assert.equal(r2.latest, '1.3.7');
  assert.match(r2.cacheNote, /刚查到/);
  assert.match(r2.cacheNote, /限流/);

  t += UPDATE_CACHE_TTL_MS; // 过 TTL：条件请求
  const r3 = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(fetches, 2);
  assert.equal(seenHeaders['If-None-Match'], 'W/"abc"');
  assert.equal(r3.status, 'update');
  assert.equal(r3.cached, true);
  assert.equal(r3.checkedAt, t, '304 刷新检查时刻');
  assert.match(r3.cacheNote, /没有更新的发布/);

  // 304 后 TTL 重新计时，紧接着查仍零请求
  const r4 = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(fetches, 2);
  assert.equal(r4.cached, true);
});

test('限流：有缓存用旧结果明说+退避静默期零请求；Retry-After 优先', async () => {
  const storage = memStore();
  let t = 1_700_000_000_000;
  const now = () => t;
  let mode = 'ok';
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    if (mode === 'limited') {
      return { ok: false, status: 403, headers: headersOf({ 'retry-after': '1800' }), json: async () => ({}) };
    }
    return { ok: true, status: 200, headers: headersOf({}), json: async () => RELEASE };
  };
  await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  t += UPDATE_CACHE_TTL_MS + 1000;
  mode = 'limited';
  const r = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(r.status, 'update', '限流时仍能看到上次结论');
  assert.equal(r.cached, true);
  assert.equal(r.rateLimited, true);
  assert.equal(r.retryAt, t + 1800 * 1000, 'Retry-After 定静默期');
  assert.match(r.cacheNote, /被限流了/);
  assert.match(r.cacheNote, /可能不是最新/);
  assert.match(r.cacheNote, /约 30 分钟/);

  const before = fetches;
  t += 10 * 60 * 1000; // 静默期内狂点（含 force）零请求
  for (const force of [false, true]) {
    const again = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now, force });
    assert.equal(again.rateLimited, true);
    assert.equal(again.cached, true);
  }
  assert.equal(fetches, before, '退避期内不狂查');

  t = r.retryAt + 1000; // 静默期过后恢复真查
  mode = 'ok';
  const after = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(after.cached, false);
  assert.equal(fetches, before + 1);
});

test('限流无缓存：明说等多久且静默期零请求；X-RateLimit-Reset 口径', async () => {
  const storage = memStore();
  const t = 1_700_000_000_000;
  const now = () => t;
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    return {
      ok: false, status: 429,
      headers: headersOf({ 'x-ratelimit-reset': String(t / 1000 + 900) }),
      json: async () => ({}),
    };
  };
  const r = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(r.status, 'error');
  assert.equal(r.rateLimited, true);
  assert.equal(r.retryAt, t + 900 * 1000);
  assert.match(r.message, /约 15 分钟/);
  const again = await checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage, now });
  assert.equal(fetches, 1, '无缓存限流后也不狂查');
  assert.match(again.message, /点多少次都不会真查/);
});

test('断网用缓存明说；cachedUpdateResult 零请求读缓存；清缓存后真查', async () => {
  const storage = memStore();
  let t = 1_700_000_000_000;
  const now = () => t;
  await checkForUpdate({
    fetchImpl: fetchOf(RELEASE), currentVersion: '1.3.7', storage, now,
  });
  const peek = cachedUpdateResult({ currentVersion: '1.3.7', storage, now });
  assert.equal(peek.status, 'latest');
  assert.equal(peek.cached, true);
  assert.match(peek.cacheNote, /刚查到|查到的结果/);
  assert.equal(cachedUpdateResult({ currentVersion: '1.3.7', storage: memStore(), now }), null);

  t += UPDATE_CACHE_TTL_MS + 1000;
  const offline = await checkForUpdate({
    fetchImpl: async () => { throw new Error('down'); },
    currentVersion: '1.3.7', storage, now,
  });
  assert.equal(offline.status, 'latest');
  assert.equal(offline.cached, true);
  assert.match(offline.cacheNote, /连不上 GitHub/);
  assert.match(offline.cacheNote, /可能不是最新/);

  assert.equal(clearUpdateCache(storage), true);
  assert.equal(cachedUpdateResult({ currentVersion: '1.3.7', storage, now }), null);
});

test('并发检查只发一个请求；formatCheckedAgo 人话', async () => {
  const storage = memStore();
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    await new Promise((r) => setTimeout(r, 10));
    return { ok: true, status: 200, headers: headersOf({}), json: async () => RELEASE };
  };
  const [a, b] = await Promise.all([
    checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage }),
    checkForUpdate({ fetchImpl, currentVersion: '1.3.6', storage }),
  ]);
  assert.equal(fetches, 1);
  assert.equal(a.latest, '1.3.7');
  assert.equal(b.latest, '1.3.7');
  const t = 1_700_000_000_000;
  assert.equal(formatCheckedAgo(t, t + 5000), '刚刚');
  assert.equal(formatCheckedAgo(t, t + 3 * 60000), '3 分钟前');
  assert.equal(formatCheckedAgo(t, t + 2 * 3600000), '2 小时前');
  assert.equal(formatCheckedAgo(t, t + 2 * 86400000), '2 天前');
});

// ---- 冲9.0 C线 P1-6：缓存安装钮明说新旧，检查/安装不混淆 ----
import { updatePresentation } from '../src/modules/app-update.js';

test('P1-6 安装钮文案：真查/刚查缓存/过期缓存/限流缓存四档明说', () => {
  const t = 1_700_000_000_000;
  const now = () => t;
  const base = { status: 'update', latest: '1.4.6', asset: { size: 1024 } };
  const fresh = updatePresentation({ ...base, cached: false, checkedAt: t },
    { currentVersion: '1.4.5', now });
  assert.equal(fresh.installLabel, '下载并安装 v1.4.6');
  assert.equal(fresh.checkLabel, '检查更新');
  assert.equal(fresh.stale, false);

  const justCached = updatePresentation(
    { ...base, cached: true, checkedAt: t - 2 * 60000 },
    { currentVersion: '1.4.5', now });
  assert.match(justCached.installLabel, /安装缓存的 v1\.4\.6（2 分钟前查到）/);
  assert.doesNotMatch(justCached.installLabel, /可能不是最新/);

  const stale = updatePresentation(
    { ...base, cached: true, checkedAt: t - 2 * 3600000 },
    { currentVersion: '1.4.5', now });
  assert.match(stale.installLabel, /安装缓存的 v1\.4\.6（2 小时前查到，可能不是最新）/);
  assert.match(stale.headline, /可能已经有更新的版/);
  assert.match(stale.headline, /你现在是 v1\.4\.5/);
  assert.equal(stale.checkLabel, '重新检查更新', '检查钮与安装钮文案分开');
  assert.equal(stale.stale, true);

  const limited = updatePresentation(
    { ...base, cached: true, checkedAt: t - 60000, rateLimited: true, retryAt: t + 30 * 60000 },
    { currentVersion: '1.4.5', now });
  assert.match(limited.installLabel, /可能不是最新/, '限流缓存哪怕刚查也明说');
  assert.match(limited.checkLabel, /限流中.*约 30 分钟后再查/);
  assert.match(limited.headline, /想装缓存版点安装钮/);

  const verified = updatePresentation(
    { ...base, cached: true, cacheVerified: true, checkedAt: t },
    { currentVersion: '1.4.5', now });
  assert.match(verified.installLabel, /刚跟 GitHub 对过/);
  assert.equal(verified.stale, false);
});

test('P1-6 过期缓存的「已最新」不说成定论；cachedUpdateResult 标 stale', async () => {
  const t = 1_700_000_000_000;
  const staleLatest = updatePresentation(
    { status: 'latest', latest: '1.4.5', cached: true, checkedAt: t - 3 * 3600000 },
    { currentVersion: '1.4.5', now: () => t });
  assert.match(staleLatest.headline, /缓存里说已是最新/);
  assert.match(staleLatest.headline, /可能不是最新/);
  assert.doesNotMatch(staleLatest.headline, /^已经是最新版/);

  const storage = memStore();
  let clock = t;
  await checkForUpdate({
    fetchImpl: fetchOf(RELEASE), currentVersion: '1.3.6', storage, now: () => clock,
  });
  clock = t + 2 * 3600000;
  const peek = cachedUpdateResult({ currentVersion: '1.3.6', storage, now: () => clock });
  assert.equal(peek.cacheStale, true);
  assert.match(peek.cacheNote, /可能不是最新/);
  const pres = updatePresentation(peek, { currentVersion: '1.3.6', now: () => clock });
  assert.match(pres.installLabel, /安装缓存的 v1\.3\.7.*可能不是最新/);
});
