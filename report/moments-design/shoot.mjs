// 朋友圈设计稿/真渲染截图 harness（CDP，同 avatar-v11 口径）。
// 用法：node report/moments-design/shoot.mjs [mock|app]
// mock: 截设计稿 mock.html 双主题；app: 伺服 src+assets 截真 App 朋友圈屏。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const ROOT = resolve('.');
const OUT = resolve('report/moments-design/shots');
mkdirSync(OUT, { recursive: true });
const mode = process.argv[2] || 'mock';
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.mp4': 'video/mp4' };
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
  const base = mode === 'mock' ? ROOT
    : (p.startsWith('/assets/') ? ROOT : join(ROOT, 'src'));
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
  `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmpdir(), `sam-moments-${Date.now()}`)}`,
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
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || '');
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

const now = Date.now();
const seedPosts = {
  v: 1, cfg: { auto: true }, lastAutoAt: now - 2 * 3600e3, pendingCelebrate: null,
  posts: [
    { id: 'm3', personaId: 'xiaotao', kind: 'miss', source: 'auto', text: '你不在的时候，我把想说的话都攒起来了，现在要一句一句说给你听。桃桃想你了嘛。', image: 'assets/xiaotao-card.jpg', createdAt: now - 2 * 3600e3, liked: true, likeCounted: true,
      comments: [
        { id: 'c1', author: 'user', text: '我也想你，晚上陪你聊', at: now - 1.8 * 3600e3 },
        { id: 'c2', author: 'her', text: '真的嘛！那我把晚上的时间都留给你，不许反悔哦。', at: now - 1.8 * 3600e3 },
      ] },
    { id: 'm2', personaId: 'xiaotao', kind: 'celebrate', source: 'chat', text: '今天帮你把待办清完了，夸我夸我！奖励自己多黏你一会儿。', image: '', createdAt: now - 26 * 3600e3, liked: false, likeCounted: false, comments: [] },
    { id: 'm1', personaId: 'xiaotao', kind: 'daily', source: 'auto', text: '早呀早呀！醒来第一件事就是想你，今天也要黏着你。', image: '', createdAt: now - 30 * 3600e3, liked: true, likeCounted: true, comments: [] },
  ],
};
const jobs = mode === 'mock'
  ? [['design-xiaotao.png', '/report/moments-design/mock.html'],
     ['design-lanjie.png', '/report/moments-design/mock.html?theme=nova']]
  : [['app-xiaotao.png', `__seed`, { sa_intimacy_mode: 'companion', sa_moments_v1: seedPosts,
       sa_intimacy_v1: { v: 1, personas: { xiaotao: { score: 128, turns: 40, facts: 6, updatedAt: now } } } }],
     ['app-lanjie.png', `__seed`, { sa_theme: 'nova', sa_intimacy_mode: 'companion',
       sa_avatar_v1: { v: 1, assistantKind: 'preset', presetId: 'lanjie' },
       sa_moments_v1: { ...seedPosts, posts: seedPosts.posts.map(p => ({ ...p, personaId: 'lanjie',
         image: p.image ? 'assets/presets/lanjie-candidate-hero.jpg' : '',
         text: p.id === 'm3' ? '今天开会的时候走神了，想你。回来记得补偿我，乖。'
           : p.id === 'm2' ? '事情都替你安顿好了。过来，让姐姐看看你今天乖不乖。'
           : '早，乖。昨晚梦里有没有我？说实话，姐姐听着。' })) },
       sa_intimacy_v1: { v: 1, personas: { lanjie: { score: 128, turns: 40, facts: 6, updatedAt: now } } } }],
     ['app-empty.png', `__seed`, { sa_moments_v1: { v: 1, cfg: { auto: true }, posts: [], lastAutoAt: 0, pendingCelebrate: null } }]];

for (const [name, path, seed] of jobs) {
  const url = path === '__seed'
    ? `${origin}/__seed?s=${encodeURIComponent(JSON.stringify(seed))}&to=${encodeURIComponent('/#/moments')}`
    : origin + path;
  await cdp('Page.navigate', { url });
  if (mode === 'app') {
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      if (await evaluate('window.__saBooted === true').catch(() => false)) break;
      await sleep(200);
    }
  }
  await sleep(2200);
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', join(OUT, name));
}
if (errors.length) console.log('console exceptions:', errors.slice(0, 5).join(' | '));
ws.close(); chrome.kill(); server.close();
