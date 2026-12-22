// APK 签名指纹对账（R6 条件 4）：debug 包证书必须恒为固定 keystore
// 的 SHA-256，漂移即红——证书一变手机上 install -r 就因签名不一致
// 失败（实发过，见 docs/apk-build.md「签名固定」），不许等装机才发现。
//
// 用法：
//   node scripts/verify-apk.mjs [apk路径]
//   缺省依次找仓根 super-agent-mobile-debug.apk、
//   android/app/build/outputs/apk/debug/app-debug.apk。
// apksigner 查找顺序：$APKSIGNER → PATH → $ANDROID_HOME/build-tools/*
// → ~/workspace/toolchain/android-sdk/build-tools/*（本机离线工具链，
// build-tools/34.0.0/apksigner；env.sh 的 PATH 只前置 platform-tools
// 与 cmdline-tools，不含 build-tools，故需此兜底）。apksigner 是
// shell 脚本需 java：JAVA_HOME 未设且 toolchain jdk17 存在时自动指过去。
// 口径诚实：找不到 apksigner 时明说 SKIP 未验并 exit 0（不报 PASS
// 假绿）；APK 不存在 / apksigner 验签失败 / 证书不符或多签，一律
// exit 非零。SA_VERIFY_APK_NO_TOOLCHAIN=1 可关 toolchain 兜底
// （测 SKIP 路径 / 纯 PATH 环境口径）。
//
// 进链口径（R7 立、E4 落地）：standalone SKIP exit 0 一旦串进
// npm test/发布链就是假绿（链绿但证书没验）。进链必须用
// --require（或 SA_VERIFY_APK_REQUIRE=1）：无 apksigner 直接 FAIL
// exit 非零明说未验。npm test 默认链末环已串 --require（非
// opt-in，缺 APK 同样链红明说）；验的是仓根现存 APK 证书，不
// 证明资产新鲜。build 可选段 SA_BUILD_VERIFY_APK=1 保留（web
// build 不产 APK，默认关）。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, delimiter } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';

export const EXPECTED_CERT_SHA256 =
  '1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75';

const DEFAULT_APKS = [
  'super-agent-mobile-debug.apk',
  'android/app/build/outputs/apk/debug/app-debug.apk',
];

/** 解析 apksigner --print-certs 输出的全部签名者证书 SHA-256。 */
export function parseCertDigests(out) {
  return [...String(out).matchAll(/certificate SHA-256 digest:\s*([0-9a-fA-F]{64})/g)]
    .map(m => m[1].toLowerCase());
}

/** 按查找顺序定位 apksigner；找不到返回 null（调用方明说 SKIP）。 */
export function findApksigner(env = process.env) {
  if (env.APKSIGNER) return existsSync(env.APKSIGNER) ? env.APKSIGNER : null;
  for (const dir of (env.PATH || '').split(delimiter).filter(Boolean)) {
    const p = join(dir, 'apksigner');
    if (existsSync(p)) return p;
  }
  const sdkRoots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT].filter(Boolean);
  if (env.SA_VERIFY_APK_NO_TOOLCHAIN !== '1') {
    sdkRoots.push(join(homedir(), 'workspace/toolchain/android-sdk'));
  }
  for (const root of sdkRoots) {
    const bt = join(root, 'build-tools');
    if (!existsSync(bt)) continue;
    // 版本目录取最高（字典序对 34.0.0 类版本号够用）
    for (const ver of readdirSync(bt).sort().reverse()) {
      const p = join(bt, ver, 'apksigner');
      if (existsSync(p)) return p;
    }
  }
  return null;
}

function main() {
  const args = process.argv.slice(2);
  const requireMode = args.includes('--require')
    || process.env.SA_VERIFY_APK_REQUIRE === '1';
  const apkArg = args.find(a => !a.startsWith('--'));
  const apk = apkArg || DEFAULT_APKS.find(p => existsSync(p));
  if (!apk || !existsSync(apk)) {
    console.error(`verify-apk FAIL: APK 不存在（${apkArg || DEFAULT_APKS.join(' / ')}），先打 debug 包`);
    process.exit(1);
  }
  const apksigner = findApksigner();
  if (!apksigner) {
    const msg = '未找到 apksigner（已查 PATH/$ANDROID_HOME'
      + `${process.env.SA_VERIFY_APK_NO_TOOLCHAIN === '1' ? '，toolchain 兜底已关' : '/toolchain'}），`
      + `证书指纹未验；装 Android SDK build-tools 或设 APKSIGNER 后重跑核 ${apk}`;
    if (requireMode) {
      console.error(`verify-apk FAIL（--require 进链模式）: ${msg}。进链不许 SKIP 假绿`);
      process.exit(1);
    }
    console.log(`verify-apk SKIP: ${msg}，不报 PASS（standalone 口径；进链请用 --require）`);
    process.exit(0);
  }
  const env = { ...process.env };
  if (!env.JAVA_HOME) {
    const jdk = join(homedir(), 'workspace/toolchain/jdk17');
    if (env.SA_VERIFY_APK_NO_TOOLCHAIN !== '1' && existsSync(join(jdk, 'bin/java'))) {
      env.JAVA_HOME = jdk;
      env.PATH = `${join(jdk, 'bin')}${delimiter}${env.PATH || ''}`;
    }
  }
  const r = spawnSync(apksigner, ['verify', '--print-certs', apk],
    { encoding: 'utf8', env });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.status !== 0) {
    console.error(`verify-apk FAIL: apksigner 验签失败（exit ${r.status}）${apk}\n${out.trim()}`);
    process.exit(1);
  }
  const digests = parseCertDigests(out);
  if (!digests.length) {
    console.error(`verify-apk FAIL: apksigner 输出无证书 SHA-256，无法对账 ${apk}\n${out.trim()}`);
    process.exit(1);
  }
  const bad = digests.filter(d => d !== EXPECTED_CERT_SHA256);
  if (bad.length) {
    console.error(`verify-apk FAIL: 证书指纹漂移 ${apk}\n  期望 ${EXPECTED_CERT_SHA256}\n  实测 ${digests.join(', ')}`);
    process.exit(1);
  }
  // 本地小模型引擎 .so 在场提醒（2026-12-23 合入）：.so 不进 git，
  // 打包前须跑 scripts/build-local-llm-native.sh（或已有 jniLibs）。
  // 现存旧 APK 无 .so 属预期（合入前包），先 WARN 不 FAIL；下次
  // 发版打包后应升为硬闸，缺 .so 的包本地兜底生成必失败。
  try {
    const buf = readFileSync(apk);
    if (!buf.includes('lib/arm64-v8a/liblocal_llm.so')) {
      console.log('verify-apk WARN: APK 内无 lib/arm64-v8a/liblocal_llm.so'
        + '（本地小模型引擎未打包；发版包必须带，见 docs/local-llm.md）');
    }
  } catch { /* 读不到不掩盖验签结论 */ }
  console.log(`verify-apk PASS: ${apk} 证书 SHA-256 ${EXPECTED_CERT_SHA256}（apksigner ${apksigner}）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
