// debug keystore 备份恢复/演练（E4）：解包裹口令 → gpg 解密 →
// keytool 核证书指纹恒为固定值 1089c560…，全程明文只进 700 临时
// 目录的 600 文件，演练结束覆写删除。指纹对不上即 FAIL，不产出
// 可用 keystore 冒充恢复成功。
//
// 用法：
//   node scripts/keystore-restore.mjs            恢复演练（不落盘）
//   node scripts/keystore-restore.mjs --out <path> [--force]
//     真恢复到 <path>（默认拒绝覆盖已有文件；指纹核过才写）
// 环境覆盖同 keystore-backup.mjs：SA_KEYSTORE_BACKUP_DIR /
// SA_KEYSTORE_WRAP_KEY；keytool 找 $JAVA_HOME → toolchain jdk17 → PATH。
import {
  existsSync, readFileSync, writeFileSync, chmodSync, mkdtempSync,
  rmSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join, delimiter } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { EXPECTED_CERT_SHA256 } from './verify-apk.mjs';
import {
  BACKUP_DIR_DEFAULT, WRAP_KEY_DEFAULT, unwrapPassphrase,
  gpgDecryptToBuffer, sha256hex,
} from './keystore-backup.mjs';
import { pathToFileURL } from 'node:url';

/** 解析 keytool -list -v 输出的证书 SHA256 指纹（去冒号小写）。 */
export function parseKeytoolFingerprint(out) {
  const m = String(out).match(/SHA256:\s*([0-9A-Fa-f:]{95})/);
  return m ? m[1].replaceAll(':', '').toLowerCase() : null;
}

function findKeytool() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(join(process.env.JAVA_HOME, 'bin/keytool'));
  candidates.push(join(homedir(), 'workspace/toolchain/jdk17/bin/keytool'));
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    candidates.push(join(dir, 'keytool'));
  }
  return candidates.find(p => existsSync(p)) || null;
}

function shred(path) {
  try {
    const len = readFileSync(path).length;
    writeFileSync(path, randomBytes(len));
  } catch { /* 已不存在则直接删 */ }
  rmSync(path, { force: true });
}

function main() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  const force = args.includes('--force');
  if (outIdx >= 0 && !outPath) {
    console.error('keystore-restore FAIL: --out 缺路径');
    process.exit(1);
  }
  if (outPath && existsSync(outPath) && !force) {
    console.error(`keystore-restore FAIL: 目标已存在 ${outPath}，拒绝覆盖（--force 才覆盖）`);
    process.exit(1);
  }
  const backupDir = process.env.SA_KEYSTORE_BACKUP_DIR || BACKUP_DIR_DEFAULT;
  const wrapKeyPath = process.env.SA_KEYSTORE_WRAP_KEY || WRAP_KEY_DEFAULT;
  const pkgPath = join(backupDir, 'debug.keystore.gpg');
  const wrapPath = join(backupDir, 'passphrase.wrap.json');
  const manifestPath = join(backupDir, 'manifest.json');
  for (const p of [pkgPath, wrapPath, wrapKeyPath]) {
    if (!existsSync(p)) {
      console.error(`keystore-restore FAIL: 缺件 ${p}，备份不完整，不猜解`);
      process.exit(1);
    }
  }
  const keytool = findKeytool();
  if (!keytool) {
    console.error('keystore-restore FAIL: 未找到 keytool（JAVA_HOME/toolchain jdk17/PATH 均无），指纹未验不报恢复成功');
    process.exit(1);
  }
  let passphrase;
  try {
    passphrase = unwrapPassphrase(
      readFileSync(wrapKeyPath, 'utf8'),
      JSON.parse(readFileSync(wrapPath, 'utf8')));
  } catch (e) {
    console.error(`keystore-restore FAIL: 口令解包裹失败（包裹私钥不符或包裹件损坏）：${e.message}`);
    process.exit(1);
  }
  let ksBytes;
  try {
    ksBytes = gpgDecryptToBuffer(passphrase, pkgPath);
  } catch (e) {
    console.error(`keystore-restore FAIL: ${e.message}`);
    process.exit(1);
  }
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.keystoreFileSha256
        && manifest.keystoreFileSha256 !== sha256hex(ksBytes)) {
      console.error('keystore-restore FAIL: 解密字节 sha256 与 manifest 登记不符，备份已损坏/被换');
      process.exit(1);
    }
  }
  const tmp = mkdtempSync(join(tmpdir(), 'sa-keystore-restore-'));
  chmodSync(tmp, 0o700);
  const tmpKs = join(tmp, 'debug.keystore');
  try {
    writeFileSync(tmpKs, ksBytes, { mode: 0o600 });
    // alias/口令为 Android debug 标准值（docs/apk-build.md 登记，非秘密）。
    const r = spawnSync(keytool, [
      '-list', '-v', '-keystore', tmpKs,
      '-storepass', 'android', '-alias', 'androiddebugkey',
    ], { encoding: 'utf8' });
    const fp = parseKeytoolFingerprint(`${r.stdout || ''}${r.stderr || ''}`);
    if (r.status !== 0 || !fp) {
      console.error(`keystore-restore FAIL: keytool 读不出证书指纹（exit ${r.status}）`);
      process.exit(1);
    }
    if (fp !== EXPECTED_CERT_SHA256) {
      console.error(`keystore-restore FAIL: 证书指纹漂移\n  期望 ${EXPECTED_CERT_SHA256}\n  实测 ${fp}`);
      process.exit(1);
    }
    if (outPath) {
      writeFileSync(outPath, ksBytes, { mode: 0o600 });
      chmodSync(outPath, 0o600);
      console.log(`keystore-restore PASS: 已恢复到 ${outPath}（600），证书 SHA-256 ${fp}`);
    } else {
      console.log(`keystore-restore PASS（演练，未落盘）: 备份包可解密，证书 SHA-256 ${fp} 与固定指纹一致`);
    }
    console.log(`  keystore sha256 ${sha256hex(ksBytes)}，临时件已覆写清理`);
  } finally {
    shred(tmpKs);
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
