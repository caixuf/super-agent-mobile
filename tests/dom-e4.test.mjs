// E4 签名存量能清项回归（安全冲 9.5 线 3）：
// ① verify-apk 进 npm test 默认链（--require，非 opt-in）；
// ② versionCode 按 git 提交数生成、debuggable 显式、release 自用
//    signingConfig 落地（build.gradle 静态对账，实包数字见 docs）；
// ③ keystore 备份口令包裹/解包裹往返 + 错钥必红（真备份/演练在
//    仓外，证据登记 docs/apk-build.md，测试不依赖本机备份件）；
// ④ 旧包处置红线与备份登记在 docs 落字（防文档回退成未确认）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import {
  wrapPassphrase, unwrapPassphrase,
} from '../scripts/keystore-backup.mjs';
import { parseKeytoolFingerprint } from '../scripts/keystore-restore.mjs';
import { EXPECTED_CERT_SHA256 } from '../scripts/verify-apk.mjs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const gradle = readFileSync('android/app/build.gradle', 'utf8');
const apkDoc = readFileSync('docs/apk-build.md', 'utf8');

test('E4-1 verify-apk 进 npm test 默认链且为 --require 口径', () => {
  assert.match(pkg.scripts.test,
    /node scripts\/verify-apk\.mjs --require$/,
    'npm test 链末环必须是 verify-apk --require，缺包/无工具链明说 FAIL 不假绿');
  assert.equal(pkg.scripts['verify:apk'],
    'node scripts/verify-apk.mjs --require');
  assert.ok(!pkg.scripts.test.includes('SA_BUILD_VERIFY_APK'),
    '默认链不许再靠 opt-in 环境变量才验签');
});

test('E4-3 versionCode 按提交数生成，不再恒 1', () => {
  assert.ok(!/^\s*versionCode\s+1\s*$/m.test(gradle), 'versionCode 不许写死 1');
  assert.match(gradle, /rev-list', '--count', 'HEAD'/,
    'versionCode 须由 git 提交数派生（单调递增、同提交可复现）');
  assert.match(gradle, /SA_VERSION_CODE/, '须留显式覆盖口');
  assert.match(gradle, /versionCode saVersionCode/);
  assert.match(gradle, /versionName saVersionName/);
});

test('E4-3 debuggable 显式 + release 自用 signingConfig 落地', () => {
  const buildTypes = gradle.slice(gradle.indexOf('buildTypes {'));
  const debugBlock = buildTypes.match(/debug \{([\s\S]*?)\n        \}/)[1];
  const releaseBlock = buildTypes.match(/release \{([\s\S]*?)\n        \}/)[1];
  assert.match(debugBlock, /debuggable true/);
  assert.match(releaseBlock, /debuggable false/,
    'release 自用包必须关 debuggable（堵 adb run-as 读私有数据）');
  assert.match(releaseBlock, /signingConfig signingConfigs\.debug/,
    'release 自用包同证书签名，install -r 保数据；分发边界见 docs');
});

test('E4-2 口令包裹往返 + 错钥/篡改必红', () => {
  const a = generateKeyPairSync('x25519');
  const b = generateKeyPairSync('x25519');
  const pubA = a.publicKey.export({ type: 'spki', format: 'pem' });
  const privA = a.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const privB = b.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const secret = 'test-passphrase-not-a-real-secret';
  const blob = wrapPassphrase(pubA, secret);
  assert.ok(!JSON.stringify(blob).includes(secret),
    '包裹件不许含明文口令');
  assert.equal(unwrapPassphrase(privA, blob), secret);
  assert.throws(() => unwrapPassphrase(privB, blob), '错钥必须抛错');
  const tampered = { ...blob, ciphertext: Buffer.from('x'.repeat(32)).toString('base64') };
  assert.throws(() => unwrapPassphrase(privA, tampered), '篡改必须抛错');
  assert.throws(() => unwrapPassphrase(privA, { v: 9 }), '未知格式拒绝猜解');
});

test('E4-2 keytool 指纹解析对账固定证书', () => {
  const colon = EXPECTED_CERT_SHA256.toUpperCase().match(/../g).join(':');
  assert.equal(
    parseKeytoolFingerprint(`SHA256: ${colon}`), EXPECTED_CERT_SHA256);
  assert.equal(parseKeytoolFingerprint('no fingerprint here'), null);
});

test('E4-2/4 docs 登记备份+演练+旧包红线，不回退未确认口径', () => {
  assert.match(apkDoc, /super-agent-mobile-keystore-backup/,
    '仓外加密备份位置须登记');
  assert.match(apkDoc, /恢复演练.*PASS|演练.*指纹.*一致/,
    '恢复演练实证须登记');
  assert.ok(!apkDoc.includes('仓外加密备份位置 | **未确认**'),
    '备份已落地，登记表不许再写未确认');
  assert.match(apkDoc, /红线/, '旧包处置红线须落字');
  assert.match(apkDoc, /不要卸载|禁止卸载|不许卸载/,
    '无导出确认不许卸载须明说');
  assert.match(apkDoc, /npm test.*verify|verify.*默认链/,
    'verify 进默认链口径须登记');
});
