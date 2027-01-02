// 集成真渲染 E2E：headless Chromium 加载 dist 真页面，走完整链路
// 记住→记忆面板→reload 持久→本地召回→mock LLM 流式→私密冷启动
// （落盘→reload→进 settings 明说暂停+发现/测试零外发）→双主题→
// 秘书/连接二级屏。
// 运行：npm run build && node tests/integration-e2e.mjs
// 产物：默认 report/integration-20261221/*.png；SA_E2E_OUT 可改（门禁跑
// 隔离到 /tmp，不覆写仓内截图）；控制台 error 非零即失败。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync, rmSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const outDir = process.env.SA_E2E_OUT || join(root, 'report/integration-20261221');
mkdirSync(outDir, { recursive: true });
if (!existsSync(join(dist, 'index.html'))) { console.error('dist 缺失，先 npm run build'); process.exit(1); }

const CHROME = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';

// ---- 静态服务 + mock LLM（OpenAI 兼容 SSE，抽取请求返回 []） ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.txt': 'text/plain', '.json': 'application/json' };
// mock 请求账本（R7 私密冷启动步）：只记 method+path，不记 body/key
const mockRequests = [];
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/mock/')) mockRequests.push(`${req.method} ${url.pathname}`);
  if (url.pathname === '/mock/v1/chat/completions' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const isExtract = body.includes('抽取');
      const text = isExtract ? '[]' : '你好，我是模拟模型回复，流式输出正常。';
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const chunks = [text.slice(0, 6), text.slice(6, 12), text.slice(12)];
      let i = 0;
      const timer = setInterval(() => {
        if (i < chunks.length) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] })}\n\n`);
        } else { res.write('data: [DONE]\n\n'); res.end(); clearInterval(timer); }
      }, 60);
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

// ---- 启动 Chromium + CDP ----
const port = 9300 + Math.floor(Math.random() * 500);
const profile = join(tmpdir(), `sa-e2e-${Date.now()}`);
const chrome = spawn(CHROME, [
  '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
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
ws.onmessage = (ev) => {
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
  const body = await evaluate('document.body.innerText.slice(0,600)');
  throw new Error(`等待超时: ${desc}\n页面文本: ${body}\nconsole: ${consoleErrors.join(' | ')}`);
}
async function shot(name) {
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outDir, name), Buffer.from(m.result.data, 'base64'));
  console.log('shot', name);
}
const click = sel => evaluate(`document.querySelector(${JSON.stringify(sel)})?.click(), !!document.querySelector(${JSON.stringify(sel)})`);
// 「我的」二级页导航：按入口标题点（首屏四入口 → 设置菜单 → 详情页），
// 返回钮点当前可见页的。旧折叠组已退场（2026-12-22 低密度重做）。
const meEntry = title => evaluate(`(() => {
  const b = [...document.querySelectorAll('#screen-me .settings__entry-row')]
    .find(e => e.querySelector('.settings__entry-title')?.textContent === ${JSON.stringify('__T__')});
  if (!b) return false; b.click(); return true; })()`.replace('__T__', title));
const meBack = () => evaluate(`(() => {
  const v = [...document.querySelectorAll('#screen-me .settings__view')].find(e => !e.hidden);
  const b = v?.querySelector('.settings__page-back');
  if (!b) return false; b.click(); return true; })()`);
async function sendChat(text) {
  // reload/切屏后 composer 装配与焦点有竞态：等 textarea 可见再聚焦，
  // insertText 后核值，丢字则用原生 setter+input 事件补（防 flaky 假红）。
  await waitFor('composer 就绪',
    `!!document.querySelector('#composerMount textarea') && !document.querySelector('#composerMount').hidden`);
  await evaluate(`document.querySelector('#composerMount textarea')?.focus()`);
  await cdp('Input.insertText', { text });
  await sleep(150);
  const landed = await evaluate(
    `document.querySelector('#composerMount textarea')?.value.includes(${JSON.stringify(text)})`);
  if (!landed) {
    await evaluate(`(() => { const ta = document.querySelector('#composerMount textarea');
      if (!ta) return; ta.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(text)});
      ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(150);
  }
  await click('#composerMount .composer__send, #composerMount button[type=submit]');
}

// 桃白主框架：聊天是消息列表点入的二级屏，无 #tab-chat。
async function goChat() {
  if (await evaluate(`!document.querySelector('#screen-chat').hidden`)) return;
  await click('#tab-home');
  await waitFor('消息列表', `!!document.querySelector('#screen-home .home-row--pin')`);
  await click('#screen-home .home-row--pin');
  await waitFor('chat 屏', `!document.querySelector('#screen-chat').hidden`);
}
const steps = [];
const step = (name) => { steps.push(name); console.log('✔', name); };
try {
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp('Page.navigate', { url: origin + '/' });
  await waitFor('boot', `window.__saBooted === true && document.body.innerText.includes('小桃')`);
  await waitFor('home 组件', `document.querySelector('#screen-home')?.innerText.length > 30`);
  step('首页真渲染（小桃主题）');
  await shot('xiaotao-home-430x932.png');

  await goChat();
  await waitFor('chat 屏', `!document.querySelector('#screen-chat').hidden`);
  await sendChat('记住我喜欢喝冰美式');
  await waitFor('记下来啦回执', `document.querySelector('#screen-chat').innerText.includes('记下来啦')`);
  step('记住→回执（规则抽取落盘）');
  await shot('xiaotao-chat-remember.png');

  await evaluate(`location.hash = '#/memory'`);
  await waitFor('记忆面板可见', `!document.querySelector('#screen-memory').hidden && document.querySelector('#screen-memory').innerText.includes('冰美式')`);
  step('记忆面板可见真数据');
  await shot('xiaotao-memory.png');

  await cdp('Page.reload');
  await waitFor('reload boot', `window.__saBooted === true`);
  await goChat();
  await sendChat('我喜欢喝什么？');
  await waitFor('本地召回命中', `document.querySelector('#screen-chat').innerText.includes('冰美式')`);
  step('reload 持久 + 本地召回命中');

  // mock LLM：旧键种子走迁移路径（sa_llm_v1 -> 安全区）
  await evaluate(`localStorage.setItem('sa_llm_v1', JSON.stringify({base:${JSON.stringify(origin + '/mock/v1')},key:'test-key',model:'mock-1'}))`);
  await cdp('Page.reload');
  await waitFor('reload2 boot', `window.__saBooted === true`);
  await goChat();
  await sendChat('你好，介绍一下你自己');
  await waitFor('mock 流式回复', `document.querySelector('#screen-chat').innerText.includes('模拟模型回复')`, 30000);
  step('聊天流式 mock（SSE 增量渲染）');
  await shot('xiaotao-chat-stream-mock.png');

  // 日程屏（R4 E2E 补盲区）：真装配渲染
  await evaluate(`location.hash = '#/tasks'`);
  await waitFor('日程屏', `!document.querySelector('#screen-tasks').hidden && document.querySelector('#screen-tasks').innerText.length > 20`);
  await shot('xiaotao-tasks.png');
  step('日程屏真渲染');

  // 设置屏（R4 E2E 补盲区）：供应商区装配 + 表单顺序 地址→Key→列表→模型名
  await click('#tab-me');
  await waitFor('我的页低密度首屏', `document.querySelectorAll('#screen-me .settings__me .settings__entry-row').length >= 4
    && !document.querySelector('#screen-me').innerText.includes('供应商')`);
  await meEntry('设置');
  await meEntry('模型 API');
  await waitFor('设置屏', `!document.querySelector('#screen-me').hidden && !!document.querySelector('#screen-me [data-provider-id="minimax-cn"]')`);
  const formOrder = await evaluate(`(() => {
    const q = sel => document.querySelector('#screen-me ' + sel);
    const base = q('[id$="-llm-base"]'), key = q('[id$="-llm-key"]'),
      panel = q('.settings__model-panel'), model = q('[id$="-llm-model"]');
    if (!base || !key || !panel || !model) return 'missing';
    const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return before(base, key) && before(key, panel) && before(panel, model) ? 'ok' : 'wrong-order';
  })()`);
  if (formOrder !== 'ok') throw new Error('设置表单顺序应为地址→Key→列表→模型名，实际: ' + formOrder);
  await shot('xiaotao-settings.png');
  step('设置屏真渲染 + 表单顺序');

  // 私密态假状态回归（R4 P1）：已配置开私密，modeBar/引导卡明说
  // 「模型已配置 · 私密模式暂停远程与记忆写入」，禁未填/还没接。
  await meBack();
  await meEntry('数据与私密');
  await click('#screen-me [aria-label="私密模式"]');
  await waitFor('私密 modeBar', `document.querySelector('.app-shell__modebar').innerText.includes('模型已配置 · 私密模式暂停远程与记忆写入')`);
  const modeText = await evaluate(`document.querySelector('.app-shell__modebar').innerText`);
  if (/未填模型|还没接/.test(modeText)) throw new Error('私密态 modeBar 假状态文案: ' + modeText);
  await goChat();
  // 私密提示只留 modeBar 常驻一处（去重），聊天屏不再复读同句
  await waitFor('私密空态文案', `document.querySelector('.app-shell__modebar').innerText.includes('模型已配置 · 私密模式暂停远程与记忆写入')`);
  const chatText = await evaluate(`document.querySelector('#screen-chat').innerText`);
  if (/还没接模型 API/.test(chatText)) throw new Error('私密态聊天引导卡假状态文案');
  await shot('xiaotao-chat-private-configured.png');
  step('私密态已配置文案（modeBar 常驻一处）');
  await click('#tab-me');
  await click('#screen-me [aria-label="私密模式"]');
  // B 版：正常态细提示整条 hidden 零占屏（已接模型进抽屉状态组）
  await waitFor('关私密恢复', `document.querySelector('.app-shell__modebar').hidden === true`);
  step('关私密恢复（异常细提示消失）');

  // 私密冷启动（R7 条件 6）：私密开→落盘→reload 冷启动（同
  // profile 真重载，非会话内开关）→进 settings 明说暂停，且发现
  // （刷新列表）+双测试连接零外发（mock 账本计数）。会话内点
  // 开关的旧步覆盖不了落盘恢复与冷启动装配口径。
  await click('#screen-me [aria-label="私密模式"]');
  await waitFor('私密再开', `document.querySelector('.app-shell__modebar').innerText.includes('私密模式暂停远程')`);
  mockRequests.length = 0;
  await cdp('Page.reload');
  await waitFor('私密冷启动 boot', `window.__saBooted === true`);
  await waitFor('冷启动私密态恢复', `document.querySelector('.app-shell__modebar').innerText.includes('私密模式暂停远程')`);
  await click('#tab-me');
  // 冷启动落低密度首屏；异常横幅只留壳 modeBar 常驻一处（去重，
  // 「我」页不叠第二条），点横幅深链直达私密页。
  await waitFor('冷启动横幅明说暂停',
    `!document.querySelector('#screen-me').hidden
     && document.querySelector('.app-shell__modebar').innerText.includes('私密模式暂停远程')
     && !document.querySelector('#screen-me .settings__alert-line')`);
  await click('.app-shell__modebar button');
  // R4 文案：警告盒人话一遍「私密开着：…」，后果在开关副标题
  // 「开后暂停记忆写入」一处，不再找旧「已暂停」复读句。
  await waitFor('私密详情页明说私密开着+暂停记忆写入',
    `document.querySelector('#screen-me').innerText.includes('私密开着')
     && document.querySelector('#screen-me').innerText.includes('暂停记忆写入')`);
  await meBack(); // 回首屏
  await meEntry('设置');
  await meEntry('连接主机');
  // sync 测试要真有目标才测得出外发：填 mock 主机地址+密码（不保存）
  await evaluate(`(() => {
    const set = (sel, v) => { const el = document.querySelector(sel);
      if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
    set('#screen-me [id$="-sync-base"]', ${JSON.stringify(origin + '/mock')});
    set('#screen-me [id$="-sync-token"]', 'e2e-sync-token');
  })()`);
  await meBack();
  await meEntry('模型 API');
  // 2027-01-02 重做：列表页点供应商行进详情子页，表单在详情里
  await click('#screen-me [data-provider-id="minimax-cn"]');
  await sleep(600);
  // 发现：点刷新列表应被私密拦截明说；测试：llm+sync 两颗测试连接
  await click('#screen-me .settings__model-refresh');
  await waitFor('私密发现明说暂停',
    `document.querySelector('#screen-me').innerText.includes('私密模式暂停拉取模型列表')`);
  const testClicked = await evaluate(`(() => {
    const btns = [...document.querySelectorAll('#screen-me button')]
      .filter(b => b.innerText.trim() === '测试连接');
    btns.forEach(b => b.click());
    return btns.length;
  })()`);
  if (testClicked !== 2) throw new Error('settings 应有 llm+sync 两颗测试连接，实际 ' + testClicked);
  await sleep(2000); // 给防抖/异步外发留足窗口，账本为零才算零外发
  if (mockRequests.length) {
    throw new Error('私密冷启动后发现/测试外发了请求: ' + mockRequests.join(', '));
  }
  await shot('xiaotao-settings-private-coldstart.png');
  step('私密冷启动：落盘→reload→settings 明说暂停+发现/测试零外发');
  await meBack();
  await meEntry('数据与私密');
  await click('#screen-me [aria-label="私密模式"]');
  await waitFor('冷启动步后关私密恢复', `document.querySelector('.app-shell__modebar').hidden === true`);

  // 双主题
  await evaluate(`document.querySelector('[aria-label="切换到深色"]')?.click()`);
  await waitFor('nova 主题', `document.body.dataset.theme === 'nova'`);
  await click('#tab-home');
  await sleep(600);
  await shot('nova-home-430x932.png');
  step('Nova 主题切换');
  await evaluate(`document.querySelector('[aria-label="切换到浅色"]')?.click()`);
  await waitFor('回小桃', `document.body.dataset.theme === 'xiaotao'`);

  // 聊天驱动配置（v1.1）：「换成御姐」本地真执行+回执，不走模型；
  // 主题解绑（2026-12-24）：换形象不换皮肤，theme 保持粉白。
  await goChat();
  await sendChat('换成御姐');
  await waitFor('聊天换御姐回执', `document.querySelector('#screen-chat').innerText.includes('换成澜姐了')`);
  await waitFor('聊天换御姐皮肤不变', `document.body.dataset.theme === 'xiaotao'`);
  await shot('chat-set-lanjie.png');
  step('聊天驱动配置：换成御姐真执行+回执+皮肤不变（解绑）');
  await sendChat('换成小桃');
  await waitFor('聊天换回小桃', `document.body.dataset.theme === 'xiaotao'
    && document.querySelector('#screen-chat').innerText.includes('换成小桃了')`);
  step('聊天驱动配置：换回小桃');

  // 二级屏：秘书 / 连接
  await evaluate(`location.hash = '#/secretary'`);
  await waitFor('秘书屏', `!document.querySelector('#screen-secretary').hidden && document.querySelector('#screen-secretary').innerText.includes('随手记给我')`);
  await sleep(500);
  await shot('xiaotao-secretary.png');
  step('贴身秘书二级屏装配');
  await evaluate(`location.hash = '#/connect'`);
  await waitFor('连接屏', `!document.querySelector('#screen-connect').hidden && document.querySelector('#screen-connect').innerText.includes('选一档开始')`);
  await sleep(500);
  await shot('xiaotao-connect.png');
  step('连接中心二级屏装配（未配置诚实态）');

  // 横屏（R4 P2 / B 版）：932×430 首页 hero+「今天」两行进首屏（面底在 footer 之上）
  await cdp('Emulation.setDeviceMetricsOverride', { width: 932, height: 430, deviceScaleFactor: 2, mobile: true });
  await click('#tab-home');
  await sleep(700);
  const land = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('#screen-home .home-row')].slice(0, 2);
    const footer = document.querySelector('#footerMount');
    if (cards.length !== 2 || !footer) return { ok: false, why: 'rows=' + cards.length };
    const bottom = Math.max(...cards.map(c => c.getBoundingClientRect().bottom));
    const top = footer.getBoundingClientRect().top;
    return { ok: bottom <= top + 1, bottom: Math.round(bottom), footerTop: Math.round(top) };
  })()`);
  await shot('xiaotao-home-landscape-932x430.png');
  if (!land.ok) throw new Error(`横屏消息列表前两行未进首屏: ${JSON.stringify(land)}`);
  step(`横屏消息列表前两行进首屏（行底 ${land.bottom} ≤ footer ${land.footerTop}）`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });

  const embed = await evaluate(`window.__sa ? document.body.innerText.slice(0,80) : ''`);
  console.log('embed/page head:', embed.replace(/\n/g, ' '));
  // embedding 模型是 gitignore 本地资产：缺席时 hash 降级是设计
  // 路径（build 已 WARN 明说），只豁免这一条已知降级并报计数，
  // 其余 console error 照红，不许整类放行。
  const knownDegraded = consoleErrors.filter((e) => e.includes('embed/load-failed')
    && e.includes('降级哈希嵌入'));
  const realErrors = consoleErrors.filter((e) => !knownDegraded.includes(e));
  if (knownDegraded.length) {
    console.log(`已知降级 ${knownDegraded.length} 条（embedding 模型缺席走 hash 嵌入）`);
  }
  if (realErrors.length) throw new Error('控制台 error 非零:\n' + realErrors.join('\n'));
  step('控制台零 error');
  console.log(`E2E PASS ${steps.length} 步，截图 -> ${outDir}`);
} finally {
  ws.close();
  server.close();
  // 清理竞态修（R4 体验）：kill 后 Chrome 子进程还在写 profile，
  // 立刻 rmSync 撞 ENOTEMPTY 把 PASS 翻成 FAIL。先等进程真退出
  // （超时升级 SIGKILL），再带重试删；实在删不掉明说留 tmp，
  // 不许清理失败冒充 E2E 本体失败。
  const waitExit = (ms) => Promise.race([
    new Promise((r) => chrome.once('exit', r)),
    sleep(ms).then(() => false),
  ]);
  if (chrome.exitCode === null) {
    chrome.kill();
    if (await waitExit(3000) === false && chrome.exitCode === null) {
      chrome.kill('SIGKILL');
      await waitExit(2000);
    }
  }
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (e) {
    console.warn(`e2e 清理警告：profile 未删净（${profile}）：${e?.code || e?.message || e}`);
  }
}
