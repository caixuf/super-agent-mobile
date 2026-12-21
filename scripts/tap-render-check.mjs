// 真渲染热区量测（R6 条件 4 兜底）：静态审计抓声明层缩小，级联/
// 继承/% 父级/收缩叠加的最终计算值只有真渲染能判。headless
// Chromium 加载 dist，390x844 视口逐屏（hash 路由七屏）量全部可见
// 可点元素（button/a/role/tabindex/input/select/textarea/summary）
// 的 getBoundingClientRect，任一维 <44px 即红并列清单。
// 口径下限：冷启动空数据态的主屏面；弹窗/展开态/有数据列表不在
// 此量测内（静态审计 + E2E 交互步覆盖）。clip-path inset 裁剪
// rect 看不见，量测内按 computed inset 扣减（R7）；非 inset
// clip 形态由静态审计不可证口径抓，量测不重复判。pointer-
// events:none / content-visibility:hidden 的可见可点元素 rect
// 达标但点不到（R8），按 computed 值判，禁用态与祖先
// opacity:0 收起态（如消息 ops 默认收起）豁免。sr-only 1x1 视觉隐藏件、
// hidden 屏、tabindex=-1 非原生件不算热区；checkbox/radio 本体小
// 但 label 热区 ≥44 时按 label 判。无 Chromium 直接红，不假绿
// （e2e-gate 已先行门禁，此处 standalone 同口径）。
// 前置：dist 已 build（e2e-gate 链内保证；standalone 先 npm run build）。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, globSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) {
  console.error('tap-render-check FAIL: dist 缺失，先 npm run build（不拿陈旧/不存在产物冒充量测）');
  process.exit(1);
}
const CHROME = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
if (!existsSync(CHROME)) {
  console.error(`tap-render-check FAIL: 未找到 Chromium（${CHROME}），真渲染量测未验不许绿`);
  process.exit(1);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.txt': 'text/plain', '.json': 'application/json' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = join(dist, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const port = 9400 + Math.floor(Math.random() * 400);
const profile = join(tmpdir(), `sa-tap-${Date.now()}`);
const chrome = spawn(CHROME, ['--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
  } catch { await sleep(200); }
}
if (!wsUrl) {
  console.error('tap-render-check FAIL: Chromium CDP 未起来');
  chrome.kill(); server.close(); process.exit(1);
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const cdp = (method, params = {}) => new Promise(res => {
  const id = ++seq; pending.set(id, res);
  ws.send(JSON.stringify({ id, method, params }));
});
async function evaluate(expr) {
  const m = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) {
    throw new Error('evaluate 失败: ' + JSON.stringify(m.result.exceptionDetails).slice(0, 300));
  }
  return m.result?.result?.value;
}

const MEASURE = `(() => {
  const sel = 'button, a[href], [role="button"], [role="tab"], [role="switch"], input, select, textarea, summary, [tabindex]';
  const bad = [];
  let visible = 0;
  for (const el of document.querySelectorAll(sel)) {
    const native = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName);
    if (el.tabIndex < 0 && !native) continue;
    if (el.closest('[hidden]')) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
    if (r.width <= 1 && r.height <= 1) continue; // sr-only 视觉隐藏件
    visible++;
    // 不可点构造（R8）：computed pointer-events:none /
    // content-visibility:hidden，rect 达标也点不到。禁用态与
    // 祖先 opacity:0 收起态豁免（收起件显现时须恢复 auto，
    // 由静态审计 + 交互步覆盖）。
    const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
    let ancestorHidden = false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).opacity === '0') { ancestorHidden = true; break; }
    }
    if (!disabled && !ancestorHidden
      && (cs.pointerEvents === 'none' || cs.contentVisibility === 'hidden')) {
      bad.push(el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ').join('.')
        + ' "' + (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 24) + '" '
        + '不可点（pointer-events:' + cs.pointerEvents
        + ' content-visibility:' + cs.contentVisibility + '）');
      continue;
    }
    let w = r.width; let h = r.height;
    const type = el.getAttribute('type') || '';
    if (el.tagName === 'INPUT' && (type === 'checkbox' || type === 'radio')) {
      const label = el.closest('label');
      if (label) {
        const lr = label.getBoundingClientRect();
        w = Math.max(w, lr.width); h = Math.max(h, lr.height);
      }
    }
    // clip-path inset 扣减：rect 是裁前盒，热区是裁后盒
    const clip = cs.clipPath || '';
    const insetM = /^inset\(([^)]+)\)$/.exec(clip.trim());
    if (insetM) {
      const args = insetM[1].split(/\bround\b/)[0].trim().split(/\s+/)
        .map(a => a.endsWith('%') ? parseFloat(a) : parseFloat(a));
      const pct = insetM[1].split(/\bround\b/)[0].trim().split(/\s+/)
        .map(a => a.endsWith('%'));
      const sides = args.length === 1 ? [args[0], args[0], args[0], args[0]]
        : args.length === 2 ? [args[0], args[1], args[0], args[1]]
        : args.length === 3 ? [args[0], args[1], args[2], args[1]] : args;
      const sidePct = pct.length === 1 ? [pct[0], pct[0], pct[0], pct[0]]
        : pct.length === 2 ? [pct[0], pct[1], pct[0], pct[1]]
        : pct.length === 3 ? [pct[0], pct[1], pct[2], pct[1]] : pct;
      const px = sides.map((a, idx) => sidePct[idx]
        ? a / 100 * (idx % 2 === 0 ? h : w) : a);
      if (px.every(a => Number.isFinite(a))) { h -= px[0] + px[2]; w -= px[1] + px[3]; }
    }
    if (w < 43.5 || h < 43.5) {
      bad.push(el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ').join('.')
        + ' "' + (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 24) + '" '
        + Math.round(w * 10) / 10 + 'x' + Math.round(h * 10) / 10);
    }
  }
  return { visible, bad };
})()`;

const ROUTES = ['home', 'chat', 'memory', 'tasks', 'me', 'secretary', 'connect'];
let failures = 0;
try {
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp('Page.navigate', { url: origin + '/' });
  await sleep(2000);
  for (const route of ROUTES) {
    await evaluate(`location.hash = '#/${route}'`);
    // 等懒加载屏装配完（屏可见且有子节点），超时也量测并明说
    let mounted = false;
    for (let i = 0; i < 40 && !mounted; i++) {
      mounted = await evaluate(`(() => { const s = document.querySelector('#screen-${route}');
        return !!s && !s.hidden && s.children.length > 0; })()`);
      if (!mounted) await sleep(150);
    }
    await sleep(350); // 转场/布局 settle
    const { visible, bad } = await evaluate(MEASURE);
    if (!mounted) {
      failures++;
      console.error(`tap-render-check FAIL: ${route} 屏未装配（量测无效不许绿）`);
    }
    if (bad.length) {
      failures += bad.length;
      console.error(`tap-render-check FAIL: ${route} 屏 ${bad.length} 处热区 <44px:\n  ${bad.join('\n  ')}`);
    } else {
      console.log(`tap-render ${route}: 可见可点 ${visible}，热区均 ≥44px`);
    }
  }
} finally {
  chrome.kill();
  server.close();
}
if (failures) {
  console.error(`tap-render-check FAIL: 共 ${failures} 处`);
  process.exit(1);
}
console.log('tap-render-check PASS: 七屏冷启动可见可点元素热区均 ≥44px（390x844 真渲染）');
