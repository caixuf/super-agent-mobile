// 自升级截图：dist 真 App + 桩 AppUpdate 桥（当前 v1.3.5）+
// 真查 GitHub latest（v1.3.6）→ 出新版 → 点下载（桩桥模拟进度
// 与拉安装器）。原生真下载/真安装须模拟器/真机验，桩不冒充。
import { spawn } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const root = join(import.meta.dirname, '..', '..');
const dist = join(root, 'dist');
const outDir = join(import.meta.dirname, 'shots');
mkdirSync(outDir, { recursive: true });
const CHROME = globSync(join(homedir(),
  '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = join(dist, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(CHROME, ['--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${join(tmpdir(), `sa-upd-${Date.now()}`)}`, 'about:blank'],
  { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
  } catch { await sleep(200); }
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const cdp = (method, params = {}) => new Promise(res => {
  const id = ++seq; pending.set(id, res);
  ws.send(JSON.stringify({ id, method, params }));
});
async function evaluate(expr) {
  const m = await cdp('Runtime.evaluate',
    { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result?.result?.value;
}
async function waitFor(desc, expr, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evaluate(expr)) return;
    await sleep(250);
  }
  throw new Error(`超时 ${desc}: ` + await evaluate('document.body.innerText.slice(0,800)'));
}
async function shot(name) {
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', name);
}
const clickText = (scope, text) => evaluate(`(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(scope)})]
    .find(e => e.textContent.includes(${JSON.stringify(text)}) && e.offsetParent !== null);
  if (!b) return false; b.click(); return true; })()`);

// 浏览器直连 github 被代理挡：node 先真查 latest，载荷注入页面
// fetch 桩（真 API 已在 node 侧验，截图不冒充浏览器直连）。
const release = await (await fetch(
  'https://api.github.com/repos/caixuf/super-agent-mobile/releases/latest',
  { headers: { Accept: 'application/vnd.github+json' } })).json();
console.log('real latest', release.tag_name);
await cdp('Page.enable');
await cdp('Emulation.setDeviceMetricsOverride',
  { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
  const __release = JSON.parse(${JSON.stringify(JSON.stringify(release))});
  const __fetch = window.fetch.bind(window);
  window.fetch = (u, o) => String(u).includes('api.github.com')
    ? Promise.resolve(new Response(JSON.stringify(__release),
        { status: 200, headers: { 'content-type': 'application/json' } }))
    : __fetch(u, o);
  window.Capacitor = { Plugins: { AppUpdate: {
    getVersion: async () => ({ versionName: '1.3.5', versionCode: 45, canInstall: true }),
    addListener: (ev, cb) => { window.__updCb = cb; return { remove: async () => {} }; },
    downloadAndInstall: async () => {
      for (const p of [18, 46, 78, 100]) {
        window.__updCb?.({ received: p, total: 100, percent: p });
        await new Promise(r => setTimeout(r, 350));
      }
      return { installed: true, needsPermission: false, versionName: '1.3.6' };
    },
    installDownloaded: async () => ({ installed: true, needsPermission: false }),
  } } };
`});
await cdp('Page.navigate', { url: origin });
await waitFor('首页', `document.body.innerText.includes('小桃')`);
await sleep(1500);
console.log('tab 我的', await clickText('#tabbarMount button, #tabbarMount a', '我的'));
await sleep(800);
console.log('入口 设置', await evaluate(`(() => {
  const b = [...document.querySelectorAll('#screen-me .settings__entry-row')]
    .find(e => e.querySelector('.settings__entry-title')?.textContent === '设置');
  if (!b) return false; b.click(); return true; })()`));
await sleep(600);
await shot('01-settings-menu.png');
console.log('入口 版本与更新', await evaluate(`(() => {
  const b = [...document.querySelectorAll('#screen-me .settings__entry-row')]
    .find(e => e.querySelector('.settings__entry-title')?.textContent === '版本与更新');
  if (!b) return false; b.click(); return true; })()`));
await waitFor('当前版本', `document.body.innerText.includes('当前版本 v1.3.5')`);
await shot('02-update-page.png');
console.log('检查更新', await clickText('.settings__update button', '检查更新'));
await waitFor('有新版', `document.body.innerText.includes('有新版 v')`, 30000);
await shot('03-new-version.png');
console.log('下载并安装', await clickText('.settings__update button', '下载并安装新版'));
await sleep(900);
await shot('04-downloading.png');
await waitFor('安装窗', `document.body.innerText.includes('系统安装窗已经弹出')`);
await shot('05-install-prompt.png');
console.log('ALL PASS');
chrome.kill(); server.close(); process.exit(0);
