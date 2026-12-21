// D 线修复复验：dist 真渲染双主题截图 + 关键尺寸量测（R1 fe-experience 对照）
// 运行：npm run build && node report/review-r1/fix-d/shoot.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync, rmSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const dist = join(root, 'dist');
const outDir = join(root, 'report/review-r1/fix-d');
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.txt': 'text/plain', '.json': 'application/json' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/mock/v1/chat/completions' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const isExtract = body.includes('抽取');
      const text = isExtract ? '[{"text":"用户周末喜欢爬山","confidence":0.5}]' : '好呀，周末爬山记得带水，我帮你留意天气和路线。';
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const chunks = [text.slice(0, 8), text.slice(8)];
      let i = 0;
      const timer = setInterval(() => {
        if (i < chunks.length) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] })}\n\n`);
        else { res.write('data: [DONE]\n\n'); res.end(); clearInterval(timer); }
      }, 50);
    });
    return;
  }
  if (url.pathname === '/mock/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'mock-1' }] }));
    return;
  }
  let p = join(dist, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const port = 9400 + Math.floor(Math.random() * 400);
const profile = join(tmpdir(), `sa-fixd-${Date.now()}`);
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
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map(); const consoleErrors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
    consoleErrors.push(m.params.args.map(a => a.value || a.description || '').join(' '));
  if (m.method === 'Runtime.exceptionThrown')
    consoleErrors.push('exception: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text));
};
const cdp = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
async function evaluate(expr) {
  const m = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error('evaluate 失败: ' + JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result?.result?.value;
}
async function waitFor(desc, expr, timeout = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await evaluate(expr)) return; await sleep(250); }
  throw new Error(`等待超时: ${desc}\n` + await evaluate('document.body.innerText.slice(0,500)') + '\nconsole:' + consoleErrors.join('|'));
}
async function shot(name) {
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', name);
}
const click = sel => evaluate(`document.querySelector(${JSON.stringify(sel)})?.click(), !!document.querySelector(${JSON.stringify(sel)})`);
async function sendChat(text) {
  await evaluate(`document.querySelector('#composerMount textarea')?.focus()`);
  await cdp('Input.insertText', { text });
  await sleep(150);
  await click('#composerMount .composer__send');
}
const measure = {};
try {
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp('Page.navigate', { url: origin + '/' });
  await waitFor('boot', `window.__saBooted === true`);
  await waitFor('home', `document.querySelector('#screen-home')?.innerText.length > 30`);
  await sleep(600);
  await shot('xiaotao-home.png');
  measure.home = await evaluate(`(() => {
    const chips = document.querySelector('.home-chips:not(.home-chips--guess)');
    const cards = [...document.querySelectorAll('.home-card')];
    const composer = document.querySelector('#composerMount');
    return {
      chipsH: chips?.getBoundingClientRect().height,
      chipCount: chips?.children.length,
      cardBottoms: cards.map(c => Math.round(c.getBoundingClientRect().bottom)),
      composerTop: Math.round(composer?.getBoundingClientRect().top),
      heroH: Math.round(document.querySelector('.home-hero')?.getBoundingClientRect().height),
      overflowX: document.documentElement.scrollWidth - innerWidth,
    }; })()`);

  // 聊天记住（无 key 回执 + 底部锚定）
  await click('#tab-chat');
  await sendChat('记住我喜欢喝冰美式');
  await waitFor('回执', `document.querySelector('#screen-chat').innerText.includes('记下来啦')`);
  await sleep(500);
  await shot('xiaotao-chat-remember.png');
  measure.chat = await evaluate(`(() => {
    const copy = document.querySelector('.message-bubble__op');
    const foot = document.querySelector('.message-bubble__footnote:not([hidden])');
    const list = document.querySelector('.chat-stream__list');
    const scroll = document.querySelector('.chat-stream__scroll');
    return {
      copyH: copy?.getBoundingClientRect().height,
      footnoteH: foot?.getBoundingClientRect().height,
      footnoteText: foot?.innerText,
      listBottomGap: Math.round(scroll.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom),
    }; })()`);

  // 记忆面板（前缀剥离 + 圆钮比例 + 黑话）
  await click('#tab-memory');
  await waitFor('记忆', `document.querySelector('#screen-memory').innerText.includes('冰美式')`);
  await sleep(500);
  await shot('xiaotao-memory.png');
  measure.memory = await evaluate(`(() => {
    const pill = document.querySelector('.mem-panel__pill');
    const seg = document.querySelector('.mem-panel__seg');
    const txt = document.querySelector('#screen-memory').innerText;
    return {
      pillW: Math.round(pill?.getBoundingClientRect().width),
      pillH: Math.round(pill?.getBoundingClientRect().height),
      segH: Math.round(seg?.getBoundingClientRect().height),
      segBtn: (() => { const b=document.querySelector('.mem-panel__seg-btn'); const cs=getComputedStyle(b);
        return {h:b.getBoundingClientRect().height, height:cs.height, minH:cs.minHeight, pad:cs.padding, fs:cs.fontSize, lh:cs.lineHeight, box:cs.boxSizing}; })(),
      hasPrefix: txt.includes('记住我喜欢'),
      hasJargon: /墓碑|防复活|bge-small/.test(txt),
      hasClean: txt.includes('我喜欢喝冰美式'),
    }; })()`);

  // 忘掉 -> 撤销 -> 来源标「撤销恢复」不冒充手动添加
  await evaluate(`[...document.querySelectorAll('#screen-memory button')].find(b => b.innerText.trim() === '忘掉')?.click()`);
  await sleep(400);
  await evaluate(`[...document.querySelectorAll('#screen-memory button')].find(b => b.innerText.includes('确认忘掉'))?.click()`);
  await sleep(600);
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === '撤销')?.click()`);
  await waitFor('撤销恢复标注', `document.querySelector('#screen-memory').innerText.includes('撤销恢复')`);
  await sleep(400);
  await shot('xiaotao-memory-restored.png');
  measure.restored = await evaluate(`document.querySelector('#screen-memory').innerText.includes('撤销恢复')`);

  // mock LLM 候选脚注
  await evaluate(`localStorage.setItem('sa_llm_v1', JSON.stringify({base:${JSON.stringify(origin + '/mock/v1')},key:'test-key',model:'mock-1'}))`);
  await cdp('Page.reload');
  await waitFor('boot2', `window.__saBooted === true`);
  await click('#tab-chat');
  await sendChat('我周末喜欢爬山');
  await waitFor('候选脚注', `document.querySelector('#screen-chat').innerText.includes('待你确认')`, 30000);
  await sleep(500);
  await shot('xiaotao-chat-candidate.png');
  measure.candidate = await evaluate(`document.querySelector('.message-bubble__footnote:not([hidden])')?.innerText`);

  // 连接屏 hero + 配对主路径
  await evaluate(`location.hash = '#/connect'`);
  await waitFor('连接', `!document.querySelector('#screen-connect').hidden && document.querySelector('#screen-connect').innerText.includes('选一档开始')`);
  await sleep(600);
  await shot('xiaotao-connect.png');
  measure.connect = await evaluate(`(() => {
    const hero = document.querySelector('.connect__hero');
    return {
      heroH: Math.round(hero?.getBoundingClientRect().height),
      backBtn: !!document.querySelector('.connect__back'),
    }; })()`);
  await evaluate(`document.querySelector('.connect__pair')?.scrollIntoView({block:'start'})`);
  await sleep(500);
  await shot('xiaotao-connect-pair.png');
  measure.pair = await evaluate(`(() => {
    const scan = document.querySelector('[data-act="scan"]');
    const pairBtn = document.querySelector('[data-act="pair-code"]');
    return { scanDisabled: scan?.disabled, scanText: scan?.innerText, pairBtnText: pairBtn?.innerText,
      pairPrimary: pairBtn?.className.includes('prim-btn--primary') };
  })()`);

  // 秘书返回钮
  await evaluate(`location.hash = '#/secretary'`);
  await waitFor('秘书', `!document.querySelector('#screen-secretary').hidden && document.querySelector('#screen-secretary').innerText.includes('快速捕获')`);
  await sleep(500);
  await shot('xiaotao-secretary.png');
  measure.secretaryBack = await evaluate(`!!document.querySelector('.sec-back')`);

  // 设置主机卡收敛
  await click('#tab-me');
  await waitFor('设置', `document.querySelector('#screen-me')?.innerText.includes('连接主机')`);
  await evaluate(`[...document.querySelectorAll('.settings__card')].find(c => c.innerText.includes('连接主机（可选增强）'))?.scrollIntoView({block:'start'})`);
  await sleep(500);
  await shot('xiaotao-settings-host.png');
  measure.settings = await evaluate(`(() => {
    const adv = document.querySelector('.settings__sync-advanced');
    return { advancedHidden: adv?.hidden, gotoBtn: document.body.innerText.includes('去连接中心配对') };
  })()`);

  // Nova 双主题
  await evaluate(`document.querySelector('[aria-label="切换到深空 Nova 主题"]')?.click()`);
  await waitFor('nova', `document.body.dataset.theme === 'nova'`);
  await click('#tab-home');
  await sleep(700);
  await shot('nova-home.png');
  await evaluate(`location.hash = '#/connect'`);
  await waitFor('nova连接', `!document.querySelector('#screen-connect').hidden`);
  await sleep(600);
  await shot('nova-connect.png');
  await click('#tab-memory');
  await sleep(600);
  await shot('nova-memory.png');
  await click('#tab-chat');
  await sleep(600);
  await shot('nova-chat.png');

  // composer: 隐藏期间 setValue 填草稿, 切回可见不裁切 + busy spinner 对比
  measure.composer = await evaluate(`(async () => {
    const { mountComposer } = await import('/components/composer.js');
    const host = document.createElement('div');
    host.style.display = 'none';
    document.body.append(host);
    const c = mountComposer(host, { theme: 'xiaotao', busy: false, onSend() {} });
    c.setValue('这是一段在输入栏隐藏期间填入的很长很长的草稿文字，用来验证切回可见时高度重算不会把上半截裁掉，继续补充到第二行第三行。');
    const ta = host.querySelector('textarea');
    const hiddenH = ta.style.height;
    host.style.display = 'block';
    await new Promise(r => setTimeout(r, 350));
    const shown = { h: ta.getBoundingClientRect().height, scrollH: ta.scrollHeight, styleH: ta.style.height };
    c.update({ busy: true });
    const send = host.querySelector('.composer__send');
    const spin = host.querySelector('.composer__spinner');
    const cs = getComputedStyle(spin); const bs = getComputedStyle(send);
    const busy = { aria: send.getAttribute('aria-label'), spinDisplay: cs.display,
      spinTop: cs.borderTopColor, bg: bs.backgroundImage.slice(0, 40) };
    c.destroy(); host.remove();
    return { hiddenH, shown, busy };
  })()`);

  console.log('MEASURE ' + JSON.stringify(measure, null, 1));
  if (consoleErrors.length) throw new Error('控制台 error:\n' + consoleErrors.join('\n'));
  console.log('FIX-D SHOTS PASS');
} finally {
  ws.close(); chrome.kill(); server.close();
  rmSync(profile, { recursive: true, force: true });
}
