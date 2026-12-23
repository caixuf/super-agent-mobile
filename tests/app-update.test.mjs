// app-update 自升级：版本比较/资产挑选/URL 白名单/查新版口径。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkForUpdate, compareVersions, downloadAndInstall, formatSize,
  isTrustedDownloadUrl, parseVersion, pickApkAsset,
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
