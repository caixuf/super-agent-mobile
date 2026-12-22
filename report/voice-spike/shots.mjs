// 语音 spike 子任务 C 真渲染截图：CDP 驱动 headless Chromium 加载真实
// src/（与 avatar-v11/shots.mjs 同法），seed 聊天记录后经
// window.__saVoiceUi.debugSet 冻结到各状态截图（波形确定性，不靠运气）。
// 用法：node report/voice-spike/shots.mjs   产物：report/voice-spike/shots/*.png
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const ROOT = resolve(process.env.SAM_ROOT || '.');
const OUT = resolve(process.env.SAM_OUT || 'report/voice-spike/shots');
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
  `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmpdir(), `sam-voice-shots-${Date.now()}`)}`,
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

const MB = 1024 * 1024;
const chatSeed = (theme) => ({
  ...(theme === 'nova' ? { sa_theme: 'nova' } : {}),
  sa_chat_v1: {
    v: 1,
    messages: [
      { id: 'm1', role: 'assistant', text: theme === 'nova' ? '回来了？今天想聊点什么，慢慢说，我听着。' : '回来啦！今天过得怎么样？想说什么都可以慢慢说。', at: Date.now() - 600000, status: 'done' },
      { id: 'm2', role: 'user', text: '刚下班，路上有点堵', at: Date.now() - 540000, status: 'done' },
      { id: 'm3', role: 'assistant', text: '辛苦啦，先喝口水歇一歇。想让我帮你记点什么，或者陪你聊聊都可以。', at: Date.now() - 480000, status: 'done' },
    ],
  },
});
const dbg = (state, opts) => `window.__saVoiceUi.debugSet(${JSON.stringify(state)}, ${JSON.stringify(opts || {})})`;
const readyModel = { status: 'ready', sizeBytes: 169 * MB, downloadedBytes: 169 * MB };
const partial = '帮我记一下，明天上午十点提醒我给妈妈打电话';
const reply = '好呀，已经记下啦。明天上午十点，我会提醒你给妈妈打电话。';

const jobs = [
  // [文件名, 主题, 截图前 JS, 视口?]
  ['01-chat-mic-xiaotao.png', 'xiaotao', null],
  ['02-guide-xiaotao.png', 'xiaotao', dbg('guide', { model: { status: 'missing', sizeBytes: 169 * MB } })],
  ['03-downloading-xiaotao.png', 'xiaotao', dbg('downloading', { model: { status: 'downloading', sizeBytes: 169 * MB, downloadedBytes: 143 * MB } })],
  ['04-ready-xiaotao.png', 'xiaotao', dbg('ready', { model: readyModel })],
  ['05-listening-xiaotao.png', 'xiaotao', dbg('listening', { model: readyModel, transcript: partial, level: 0.72 })],
  ['06-thinking-xiaotao.png', 'xiaotao', dbg('thinking', { model: readyModel, transcript: partial })],
  ['07-speaking-xiaotao.png', 'xiaotao', dbg('speaking', { model: readyModel, reply, level: 0.58 })],
  ['08-guide-nova.png', 'nova', dbg('guide', { model: { status: 'missing', sizeBytes: 169 * MB } })],
  ['09-listening-nova.png', 'nova', dbg('listening', { model: readyModel, transcript: partial, level: 0.72 })],
  ['10-speaking-nova.png', 'nova', dbg('speaking', { model: readyModel, reply, level: 0.58 })],
  ['11-listening-small-360.png', 'xiaotao', dbg('listening', { model: readyModel, transcript: partial, level: 0.72 }), [360, 740]],
];

for (const [name, theme, pre, viewport] of jobs) {
  const [w, h] = viewport || [430, 932];
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  const url = `${origin}/__seed?s=${encodeURIComponent(JSON.stringify(chatSeed(theme)))}&to=${encodeURIComponent('/#/chat')}`;
  await cdp('Page.navigate', { url });
  const t0 = Date.now();
  let booted = false;
  while (Date.now() - t0 < 15000) {
    if (await evaluate('window.__saBooted === true && !!window.__saVoiceUi').catch(() => false)) { booted = true; break; }
    await sleep(200);
  }
  if (!booted) throw new Error(`${name}: App/语音 UI 未装配完成`);
  await sleep(1600);
  if (pre) { await evaluate(pre); await sleep(650); }
  const mic = await evaluate(`!!document.querySelector('.composer__form .voice-mic')`);
  const state = await evaluate(`window.__saVoiceUi.getState()`);
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', join(OUT, name), `mic=${mic} state=${state}`);
}
if (consoleErrors.length) console.log('console exceptions:', consoleErrors.slice(0, 5).join(' | '));
ws.close(); chrome.kill(); server.close();
