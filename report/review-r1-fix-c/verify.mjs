// C 线真浏览器复验：秘书本地待办(假零)/needYou 角标口径/二级屏键盘/
// 编辑态保护/主题单写/无 __sa/CSS 静态顺序。运行：npm run build && node report/review-r1-fix-c/verify.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync, rmSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'dist');
const outDir = join(root, 'report/review-r1-fix-c');
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.txt': 'text/plain', '.json': 'application/json' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = join(dist, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const port = 9600 + Math.floor(Math.random() * 300);
const profile = join(tmpdir(), `sa-fixc-${Date.now()}`);
const chrome = spawn(CHROME, ['--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 50 && !wsUrl; i++) {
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
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    consoleErrors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push('exception: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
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
async function waitFor(desc, expr, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evaluate(expr)) return;
    await sleep(250);
  }
  throw new Error(`等待超时: ${desc}\n页面: ${await evaluate('document.body.innerText.slice(0,800)')}\nconsole: ${consoleErrors.join(' | ')}`);
}
async function shot(name) {
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', name);
}
const assert = (cond, msg) => { if (!cond) throw new Error('断言失败: ' + msg); console.log('✔', msg); };

try {
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp('Page.navigate', { url: origin + '/' });
  await waitFor('boot', `window.__saBooted === true && document.querySelector('#screen-home')?.innerText.length > 30`);

  assert(await evaluate(`window.__sa === undefined`), 'window.__sa 已删（M11）');
  const links = await evaluate(`[...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href'))`);
  assert(links[0] === 'styles/tokens.css' && links.at(-1) === 'style.css' && links.length === 18,
    `CSS 静态顺序确定（${links.length} link，tokens 首/style.css 尾）`);

  // 种本地待办：1 逾期 + 1 今晚，reload 后角标与秘书都应看见真数据
  await evaluate(`(() => {
    const d = new Date(); const pad = n => String(n).padStart(2,'0');
    const today = d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
    localStorage.setItem('sa_tasks_v1', JSON.stringify([
      { id:'v1', t:'00:01', b:'交周报给组长', s:'', done:false, date:today },
      { id:'v2', t:'23:59', b:'晚上健身', s:'', done:false, date:today },
    ]));
  })()`);
  await cdp('Page.reload');
  await waitFor('reload boot', `window.__saBooted === true`);
  await sleep(800);
  const badge = await evaluate(`document.querySelector('#tab-tasks .app-shell__badge')?.textContent`);
  assert(badge === '1', `needYou 角标=候选0+逾期1=1（实际 ${badge}，M6 单口径）`);

  await evaluate(`location.hash = '#/secretary'`);
  await waitFor('秘书屏', `!document.querySelector('#screen-secretary').hidden && document.querySelector('#screen-secretary').innerText.includes('快速捕获')`);
  await sleep(600);
  const secText = await evaluate(`document.querySelector('#screen-secretary').innerText`);
  assert(secText.includes('交周报给组长') && secText.includes('晚上健身'),
    '秘书屏显示本地待办（假零已修）');
  await shot('secretary-local-tasks.png');

  // 二级屏键盘：恰一个 tab 可达，聚焦后方向键导航
  const reachable = await evaluate(`[...document.querySelectorAll('.app-shell__tab')].filter(t => t.tabIndex === 0).map(t => t.id)`);
  assert(reachable.length === 1, `二级屏恰一个 tab 可 Tab（${reachable}）`);
  await evaluate(`document.querySelector('#${reachable[0]}').focus()`);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' });
  await sleep(400);
  assert(await evaluate(`location.hash`) !== '#/secretary', '方向键从二级屏导航离开（M9）');

  // 编辑态保护：任务页输入框打字中触发 refreshAll（focus 事件），草稿与焦点不丢
  await evaluate(`location.hash = '#/tasks'`);
  await waitFor('任务屏', `!document.querySelector('#screen-tasks').hidden && document.querySelector('#screen-tasks').innerText.includes('交周报')`);
  await evaluate(`(() => { const i = document.querySelector('#screen-tasks input'); i.focus(); i.value = '草稿不要丢'; i.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await evaluate(`window.dispatchEvent(new Event('focus')); window.dispatchEvent(new StorageEvent('storage'))`);
  await sleep(700);
  const draft = await evaluate(`(() => { const i = document.querySelector('#screen-tasks input'); return { v: i?.value, focused: document.activeElement === i }; })()`);
  assert(draft.v === '草稿不要丢' && draft.focused, `编辑态保护：草稿与焦点保留（${JSON.stringify(draft)}）`);
  await shot('tasks-editing.png');

  // 主题经 settings 回调单写：body/meta/localStorage 三处一致
  await evaluate(`location.hash = '#/me'`);
  await waitFor('设置屏', `!document.querySelector('#screen-me').hidden && document.querySelector('#screen-me').innerText.length > 50`);
  await sleep(500);
  await evaluate(`[...document.querySelectorAll('#screen-me button')].find(b => b.textContent.includes('深空'))?.click()`);
  await sleep(600);
  const theme = await evaluate(`({ body: document.body.dataset.theme, meta: document.querySelector('meta[name="theme-color"]').content, saved: localStorage.getItem('sa_theme') })`);
  assert(theme.body === 'nova' && theme.meta === '#070d22' && theme.saved === 'nova',
    `主题三处一致（${JSON.stringify(theme)}）`);
  await shot('settings-nova.png');
  await evaluate(`[...document.querySelectorAll('#screen-me button')].find(b => b.textContent.includes('小桃'))?.click()`);
  await sleep(400);

  // toast/confirm 单份：菜单清空 -> C12 dialog
  await evaluate(`document.querySelector('[aria-label="更多操作"]').click()`);
  await sleep(300);
  await evaluate(`[...document.querySelectorAll('.app-shell__menu button')].find(b => b.textContent.includes('清空'))?.click()`);
  await sleep(500);
  assert(await evaluate(`!!document.querySelector('.states-dialog')`), 'confirm 走 C12 states 单份');
  await evaluate(`document.querySelector('.states-dialog [data-action="cancel"]')?.click()`);
  await sleep(300);

  if (consoleErrors.length) throw new Error('控制台 error 非零:\n' + consoleErrors.join('\n'));
  console.log('✔ 控制台零 error');
  console.log('VERIFY PASS ->', outDir);
} finally {
  ws.close();
  chrome.kill();
  server.close();
  rmSync(profile, { recursive: true, force: true });
}
