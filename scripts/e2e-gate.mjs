// E2E 常规门禁（R3）：npm test 链末环。先 build 再跑真 Chromium E2E，
// 截图隔离到 /tmp/sa-e2e-shots，不覆写仓内 report 截图。
// 条件明说：找不到 Chromium 时打印 SKIP 并以 0 退出（无浏览器机器不
// 假装真渲染过）；有 Chromium 时 E2E 失败即门禁失败。CHROME 可指定路径。
import { spawnSync } from 'node:child_process';
import { existsSync, globSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const chrome = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
if (!existsSync(chrome)) {
  console.log(`e2e-gate SKIP：未找到 Chromium（${chrome}），真渲染未验（设 CHROME 指定路径）`);
  process.exit(0);
}
const run = (args, env = {}) => spawnSync(process.execPath, args, {
  stdio: 'inherit', env: { ...process.env, ...env },
});
const build = run(['scripts/build.mjs']);
if (build.status !== 0) { console.error('e2e-gate FAIL：build 失败'); process.exit(1); }
const e2e = run(['tests/integration-e2e.mjs'], {
  CHROME: chrome, SA_E2E_OUT: '/tmp/sa-e2e-shots',
});
if (e2e.status !== 0) { console.error('e2e-gate FAIL：E2E 未过'); process.exit(1); }
console.log('e2e-gate PASS（截图 /tmp/sa-e2e-shots）');
