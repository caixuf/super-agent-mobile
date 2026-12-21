// debug keystore 仓外加密备份（E4）：固定签名 keystore 是单点，
// 丢失即证书不可再生、已装包无法 install -r 升级（docs/apk-build.md
// 「签名固定」）。本脚本把 keystore 加密备份到 toolchain 之外：
//   ~/workspace/user/super-agent-mobile-keystore-backup/
//     debug.keystore.gpg   gpg 对称加密包（AES256，标准格式，可移植）
//     passphrase.wrap.json 备份口令的包裹件（见下，不含明文口令）
//     wrap-public-key.pem  包裹公钥（公开件，可随包登记）
//     manifest.json        指纹/sha256/时间登记（无秘密）
//
// 口令托管口径（不落盘明文、不打印）：备份口令为随机生成，只在
// 进程内存出现；落盘的只有用专用 X25519 密钥包裹后的密文
// （ephemeral X25519 + HKDF-SHA256 + AES-256-GCM）。包裹私钥在
// ~/.ssh/sa-mobile-backup-wrap.key（600，与 SSH 私钥同托管口径，
// 不进 workspace、不进 git）。恢复走 scripts/keystore-restore.mjs。
// 残差明说：这防的是 toolchain 误删 + workspace 单独泄漏；整机/
// home 丢失时包裹私钥与备份包同失，用户侧离机托管（把 .gpg 包
// 拷回家机/密码管理器并自设口令重加密）仍是待办，见 docs。
//
// 加密后立即在内存中解密回读对 sha256，不写明文临时件；对不上
// 删包报错，不留坏备份冒充成功。已有备份默认拒绝覆盖（--force
// 才重做），防手滑毁掉唯一备份。
//
// 环境覆盖：SA_KEYSTORE_BACKUP_DIR / SUPER_AGENT_DEBUG_KEYSTORE /
// SA_KEYSTORE_WRAP_KEY。
import {
  existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  createHash, randomBytes, generateKeyPairSync, createPublicKey,
  createPrivateKey, diffieHellman, hkdfSync, createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { EXPECTED_CERT_SHA256 } from './verify-apk.mjs';
import { pathToFileURL } from 'node:url';

export const BACKUP_DIR_DEFAULT = join(
  homedir(), 'workspace/user/super-agent-mobile-keystore-backup');
export const WRAP_KEY_DEFAULT = join(
  homedir(), '.ssh/sa-mobile-backup-wrap.key');
const WRAP_INFO = 'sa-mobile-keystore-backup-passphrase-v1';

export function sha256hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** 用 X25519 公钥包裹口令，返回可落盘的 JSON 对象（无明文）。 */
export function wrapPassphrase(publicKeyPem, passphrase) {
  const eph = generateKeyPairSync('x25519');
  const shared = diffieHellman({
    privateKey: eph.privateKey,
    publicKey: createPublicKey(publicKeyPem),
  });
  const ephPubPem = eph.publicKey.export({ type: 'spki', format: 'pem' });
  const salt = createHash('sha256').update(ephPubPem).digest();
  const key = Buffer.from(hkdfSync('sha256', shared, salt, WRAP_INFO, 32));
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(passphrase, 'utf8'), cipher.final()]);
  return {
    v: 1,
    alg: 'x25519-hkdf-sha256-aes-256-gcm',
    ephemeralPublicKeyPem: ephPubPem,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ct.toString('base64'),
  };
}

/** 用 X25519 私钥解包裹口令；错钥/篡改抛错（GCM 校验）。 */
export function unwrapPassphrase(privateKeyPem, blob) {
  if (blob?.v !== 1 || blob?.alg !== 'x25519-hkdf-sha256-aes-256-gcm') {
    throw new Error('passphrase.wrap.json 格式/算法不认识，拒绝猜解');
  }
  const shared = diffieHellman({
    privateKey: createPrivateKey(privateKeyPem),
    publicKey: createPublicKey(blob.ephemeralPublicKeyPem),
  });
  const salt = createHash('sha256').update(blob.ephemeralPublicKeyPem).digest();
  const key = Buffer.from(hkdfSync('sha256', shared, salt, WRAP_INFO, 32));
  const decipher = createDecipheriv(
    'aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function gpgEncrypt(passphrase, inPath, outPath) {
  // 口令走 stdin（--passphrase-fd 0），不进 argv（ps 可见）。
  const r = spawnSync('gpg', [
    '--batch', '--yes', '--pinentry-mode', 'loopback',
    '--passphrase-fd', '0', '--symmetric', '--cipher-algo', 'AES256',
    '--s2k-mode', '3', '--s2k-digest-algo', 'SHA256',
    '--s2k-count', '65011712', '-o', outPath, inPath,
  ], { input: `${passphrase}\n`, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`gpg 加密失败（exit ${r.status}）：${(r.stderr || '').trim()}`);
  }
}

export function gpgDecryptToBuffer(passphrase, inPath) {
  const r = spawnSync('gpg', [
    '--batch', '--yes', '--pinentry-mode', 'loopback',
    '--passphrase-fd', '0', '--decrypt', inPath,
  ], { input: `${passphrase}\n`, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    throw new Error(`gpg 解密失败（exit ${r.status}）：${String(r.stderr || '').trim()}`);
  }
  return r.stdout;
}

function ensureWrapKey(wrapKeyPath) {
  if (existsSync(wrapKeyPath)) {
    const priv = readFileSync(wrapKeyPath, 'utf8');
    const pub = createPublicKey(createPrivateKey(priv))
      .export({ type: 'spki', format: 'pem' });
    return { priv, pub, created: false };
  }
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  mkdirSync(join(wrapKeyPath, '..'), { recursive: true });
  writeFileSync(wrapKeyPath, priv, { mode: 0o600 });
  chmodSync(wrapKeyPath, 0o600);
  return { priv, pub, created: true };
}

function main() {
  const force = process.argv.includes('--force');
  const backupDir = process.env.SA_KEYSTORE_BACKUP_DIR || BACKUP_DIR_DEFAULT;
  const keystore = process.env.SUPER_AGENT_DEBUG_KEYSTORE
    || join(homedir(), 'workspace/toolchain/debug.keystore');
  const wrapKeyPath = process.env.SA_KEYSTORE_WRAP_KEY || WRAP_KEY_DEFAULT;
  if (!existsSync(keystore)) {
    console.error(`keystore-backup FAIL: keystore 不存在 ${keystore}`);
    process.exit(1);
  }
  const pkgPath = join(backupDir, 'debug.keystore.gpg');
  if (existsSync(pkgPath) && !force) {
    console.error(`keystore-backup FAIL: 备份已存在 ${pkgPath}，拒绝覆盖唯一备份；重做请显式 --force`);
    process.exit(1);
  }
  const ksBytes = readFileSync(keystore);
  const ksSha = sha256hex(ksBytes);
  const { pub, created } = ensureWrapKey(wrapKeyPath);
  const passphrase = randomBytes(32).toString('base64url');
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  chmodSync(backupDir, 0o700);
  gpgEncrypt(passphrase, keystore, pkgPath);
  chmodSync(pkgPath, 0o600);
  // 内存回读对账：解密字节必须与原 keystore 逐字节一致才算备份成立。
  const back = gpgDecryptToBuffer(passphrase, pkgPath);
  if (sha256hex(back) !== ksSha) {
    rmSync(pkgPath, { force: true });
    console.error('keystore-backup FAIL: 加密包回读 sha256 与原 keystore 不符，已删坏包');
    process.exit(1);
  }
  const wrapPath = join(backupDir, 'passphrase.wrap.json');
  writeFileSync(wrapPath,
    `${JSON.stringify(wrapPassphrase(pub, passphrase), null, 2)}\n`,
    { mode: 0o600 });
  chmodSync(wrapPath, 0o600);
  writeFileSync(join(backupDir, 'wrap-public-key.pem'), pub, { mode: 0o644 });
  const manifest = {
    v: 1,
    createdAt: new Date().toISOString(),
    certSha256: EXPECTED_CERT_SHA256,
    keystoreFileSha256: ksSha,
    packageFile: 'debug.keystore.gpg',
    packageSha256: sha256hex(readFileSync(pkgPath)),
    packageFormat: 'gpg symmetric AES256 s2k-mode3 sha256 count65011712',
    passphraseCustody: 'random passphrase wrapped with X25519 key; '
      + 'private wrap key at ~/.ssh/sa-mobile-backup-wrap.key (600), '
      + 'never stored or printed in plaintext',
    restore: 'node scripts/keystore-restore.mjs [--out <path>]',
  };
  writeFileSync(join(backupDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
  console.log(`keystore-backup PASS: ${pkgPath}`);
  console.log(`  keystore sha256 ${ksSha}，证书指纹登记 ${EXPECTED_CERT_SHA256}`);
  console.log(`  包 sha256 ${manifest.packageSha256}，回读解密对账一致`);
  console.log(`  包裹私钥 ${wrapKeyPath}（600${created ? '，本次新建' : '，复用'}）；口令未落盘明文、未打印`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
