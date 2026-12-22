// E2E 常规门禁（R3）：npm test 链末环。先 build 再跑真 Chromium E2E
// + 真渲染热区量测（R6），截图隔离到 /tmp/sa-e2e-shots，不覆写仓内
// report 截图。
// 条件明说（R4 工程）：找不到 Chromium 门禁直接红——SKIP 绿不算
// 门禁。确需在无浏览器机器跑其余链时显式 SA_E2E_ALLOW_SKIP=1，
// 日志明说未验；CI 应保障 Chromium（CHROME 可指定路径）。
import { spawnSync } from 'node:child_process';
import { existsSync, globSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const chrome = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
if (!existsSync(chrome)) {
  if (process.env.SA_E2E_ALLOW_SKIP === '1') {
    console.log(`e2e-gate SKIP（显式 SA_E2E_ALLOW_SKIP=1）：未找到 Chromium（${chrome}），真渲染未验`);
    process.exit(0);
  }
  console.error(`e2e-gate FAIL：未找到 Chromium（${chrome}），真渲染门禁未验不许绿（设 CHROME 指定路径，或显式 SA_E2E_ALLOW_SKIP=1 明说跳过）`);
  process.exit(1);
}
const run = (args, env = {}) => spawnSync(process.execPath, args, {
  stdio: 'inherit', env: { ...process.env, ...env },
});
const build = run(['scripts/build.mjs']);
if (build.status !== 0) { console.error('e2e-gate FAIL：build 失败'); process.exit(1); }
const e2e = run(['tests/integration-e2e.mjs'], {
  CHROME: chrome, SA_E2E_OUT: process.env.SA_E2E_OUT || '/tmp/sa-e2e-shots',
});
if (e2e.status !== 0) { console.error('e2e-gate FAIL：E2E 未过'); process.exit(1); }
// 真渲染热区量测兜底（R6 条件 4）：静态审计判不了的级联/收缩叠加
// 最终尺寸，七屏逐个量 getBoundingClientRect，<44 即门禁红。
const tap = run(['scripts/tap-render-check.mjs'], { CHROME: chrome });
if (tap.status !== 0) { console.error('e2e-gate FAIL：真渲染热区量测未过'); process.exit(1); }
console.log(`e2e-gate PASS（截图 ${process.env.SA_E2E_OUT || '/tmp/sa-e2e-shots'}，含真渲染热区量测）`);
