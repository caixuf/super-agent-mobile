// v1.1 线 A 真渲染截图 harness（CDP，非 virtual-time：App 有常驻
// 定时器，--virtual-time-budget 会拖死 headless-shell）。
// 静态伺服 src/ + assets/（与 dist 布局一致：index 在根、assets 在
// /assets），seed 经同源页写 localStorage 后跳目标 hash。
// 用法：SAM_JOBS='[["name.png","me",{"sa_theme":"nova"},2500]]' \
//       SAM_OUT=report/avatar-v11/shots node report/avatar-v11/shots.mjs
// job 第四项可选：等待毫秒；第五项可选：截图前在页面执行的 JS 表达式。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const ROOT = resolve(process.env.SAM_ROOT || '.');
const OUT = resolve(process.env.SAM_OUT || 'report/avatar-v11/shots');
mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__seed') {
    const seed = u.searchParams.get('s') || '{}';
    const to = u.searchParams.get('to') || '/';
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><meta charset="utf-8"><script>try{localStorage.clear();const s=${seed};for(const[k,v]of Object.entries(s))localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v))}catch(e){}location.replace(${JSON.stringify(to)})</script>`);
    return;
  }
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const base = p.startsWith('/assets/') ? ROOT : join(ROOT, 'src');
  const file = resolve(base, '.' + p);
  if (!file.startsWith(base + sep) || !existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const CHROME = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn(CHROME, ['--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmpdir(), `sam-shots-${Date.now()}`)}`,
  'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
  } catch { await sleep(200); }
}
if (!wsUrl) { console.error('Chromium CDP 未起来'); chrome.kill(); server.close(); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
const consoleErrors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  }
};
const cdp = (method, params = {}) => new Promise(res => {
  const id = ++seq; pending.set(id, res);
  ws.send(JSON.stringify({ id, method, params }));
});
async function evaluate(expr) {
  const m = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error('evaluate 失败: ' + JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result?.result?.value;
}
await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });

const jobs = JSON.parse(process.env.SAM_JOBS || '[]');
for (const [name, route, seed, wait = 2600, pre] of jobs) {
  const url = `${origin}/__seed?s=${encodeURIComponent(JSON.stringify(seed || {}))}&to=${encodeURIComponent('/#/' + route)}`;
  await cdp('Page.navigate', { url });
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    if (await evaluate('window.__saBooted === true').catch(() => false)) break;
    await sleep(200);
  }
  await sleep(wait);
  if (pre) { await evaluate(pre); await sleep(700); }
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', join(OUT, name));
}
if (consoleErrors.length) console.log('console exceptions:', consoleErrors.slice(0, 5).join(' | '));
ws.close(); chrome.kill(); server.close();
