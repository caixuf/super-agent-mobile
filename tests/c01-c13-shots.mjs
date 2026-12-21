// C01/C13 真渲染截图：无头 Chromium 加载真实 tokens/base/motion.css 渲染样张页
// 运行：node tests/c01-c13-shots.mjs   产物：report/polish-fe/c01-c13/*.png
// 样张页只用 token 排版（零硬编码颜色），明确标注非产品页、不造假数据；
// 产品页截图待 C02 把 style.css 汇总接上后由各组件线出。
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, globSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir, homedir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'report/polish-fe/c01-c13');
mkdirSync(outDir, { recursive: true });
// 本机 meta-chromium 直启被 WebGL 策略拦，用 puppeteer 缓存的 headless-shell
const CHROME = process.env.CHROME
  || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0]
  || '/opt/meta-chromium/chrome';
const css = (n) => pathToFileURL(join(root, 'src/styles', n)).href;
const asset = (n) => pathToFileURL(join(root, 'assets', n)).href;

function harness(theme, mode) {
  const nova = theme === 'nova';
  const name = nova ? 'Nova' : '小桃';
  const avatar = asset(nova ? 'nova-avatar.jpg' : 'xiaotao-avatar.jpg');
  const heroImg = asset(nova ? 'nova-hero-crop.jpg' : 'xiaotao-card-crop.jpg');
  const mid = mode === 'midframe';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="stylesheet" href="${css('tokens.css')}">
<link rel="stylesheet" href="${css('base.css')}">
<link rel="stylesheet" href="${css('motion.css')}">
<style>
  /* 样张排版（非产品组件）：只引用 token，与组件纪律一致 */
  .phone{width:min(430px,100vw);height:100dvh;margin:0 auto;display:flex;flex-direction:column;
    background:var(--bg-image);color:var(--text);overflow:hidden}
  .top{display:flex;align-items:center;gap:var(--space-3);padding:var(--space-4) var(--page-pad) var(--space-2)}
  .avatar{width:46px;height:46px;border-radius:var(--radius-round);object-fit:cover;border:2px solid var(--brand-3)}
  .who{flex:1}.who b{font-size:var(--fs-l)}
  .who small{display:flex;align-items:center;gap:5px;color:var(--muted)}
  .dot{width:7px;height:7px;border-radius:var(--radius-round);background:var(--ok)}
  .theme-chip{background:var(--accent-soft);color:var(--on-accent-soft);border-radius:var(--radius-pill);
    padding:5px 12px;font-size:var(--fs-xs);font-weight:var(--fw-semibold)}
  main{flex:1;padding:var(--space-2) var(--page-pad);display:flex;flex-direction:column;gap:var(--space-3);min-height:0}
  .hero{display:flex;border-radius:var(--radius-xl);overflow:hidden;background:var(--grad-hero);min-height:150px}
  .hero-tx{flex:1;padding:var(--space-5) var(--space-2) var(--space-4) var(--space-5)}
  .hero h1{color:var(--hero-text);font-size:var(--fs-2xl)}
  .hero p{color:var(--hero-muted);font-size:var(--fs-s);margin:var(--space-2) 0 var(--space-3)}
  .date{background:var(--surface);color:var(--accent-text);border-radius:var(--radius-pill);
    padding:4px 11px;font-size:var(--fs-xs);font-weight:var(--fw-medium)}
  .hero img{width:42%;height:100%;align-self:stretch;object-fit:cover;object-position:top}
  .row{display:flex;gap:var(--space-2);align-items:flex-end}
  .mini{width:32px;height:32px;border-radius:var(--radius-round);object-fit:cover}
  .bubble{background:var(--bubble-other-bg);border:1px solid var(--bubble-other-border);
    border-radius:6px var(--radius-bubble) var(--radius-bubble) var(--radius-bubble);
    padding:10px 14px;font-size:var(--fs-m);box-shadow:var(--shadow-s);max-width:80%}
  .bubble.me{margin-left:auto;background:var(--bubble-me-bg);color:var(--bubble-me-text);border:0;
    border-radius:var(--radius-bubble) 6px var(--radius-bubble) var(--radius-bubble)}
  .chips{display:flex;gap:var(--space-2)}
  .chip{border:1px solid var(--border);background:var(--surface);color:var(--muted);
    border-radius:var(--radius-pill);padding:7px 13px;font-size:var(--fs-s)}
  .chip.on{background:var(--accent-soft);color:var(--on-accent-soft);border-color:transparent;font-weight:var(--fw-semibold)}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:var(--space-3)}
  .card{position:relative;text-align:left;background:var(--surface);border:1px solid var(--border);
    border-radius:var(--radius-l);padding:var(--space-4);box-shadow:var(--shadow)}
  .ic{width:40px;height:40px;border-radius:var(--radius-s);background:var(--accent-soft);
    color:var(--on-accent-soft);display:flex;align-items:center;justify-content:center;margin-bottom:var(--space-2)}
  .ic svg{width:21px;height:21px}
  .card b{display:block;font-size:var(--fs-m)}
  .card small{color:var(--muted)}
  .badge{position:absolute;top:12px;right:12px;background:var(--badge-bg);color:var(--badge-text);
    border-radius:var(--radius-pill);min-width:20px;height:20px;padding:0 6px;font-size:var(--fs-xs);
    font-weight:var(--fw-bold);display:flex;align-items:center;justify-content:center}
  .btns{display:flex;gap:var(--space-2);align-items:center}
  .btn-primary{background:var(--grad-accent);color:var(--on-accent);border-radius:var(--radius-pill);
    padding:12px 22px;font-weight:var(--fw-semibold);box-shadow:var(--glow);min-height:var(--tap)}
  .btn-ghost{border:1.5px solid var(--border-strong);color:var(--accent-text);
    border-radius:var(--radius-pill);padding:11px 20px;font-weight:var(--fw-semibold);min-height:var(--tap)}
  .field{flex:1;background:var(--input-bg);border:1.5px solid var(--input-border);
    border-radius:var(--radius-pill);padding:11px 16px;color:var(--placeholder);font-size:1rem;min-height:var(--tap)}
  .sem{display:flex;gap:var(--space-2)}
  .pill{border-radius:var(--radius-pill);padding:5px 12px;font-size:var(--fs-xs);font-weight:var(--fw-semibold)}
  .pill.ok{background:var(--ok-soft);color:var(--on-ok-soft)}
  .pill.warn{background:var(--warn-soft);color:var(--on-warn-soft)}
  .pill.danger{background:var(--danger-soft);color:var(--on-danger-soft)}
  .skel{display:flex;flex-direction:column;gap:7px;flex:1}
  .skel i{display:block;height:13px;border-radius:7px}
  .skel i:last-child{width:62%}
  .caption{color:var(--muted);font-size:var(--fs-xs);text-align:center}
  .swatches{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--space-2)}
  .sw i{display:block;height:42px;border-radius:var(--radius-m);border:1px solid var(--border)}
  .sw small{display:block;color:var(--muted);text-align:center;margin-top:4px}
  .tabbar{display:flex;align-items:flex-end;justify-content:space-around;padding:var(--space-2) var(--space-3)
    calc(var(--space-2) + var(--safe-b));background:var(--tabbar-bg);border-top:1px solid var(--border);
    backdrop-filter:blur(14px)}
  .tab{display:flex;flex-direction:column;align-items:center;gap:2px;color:var(--tab-inactive);
    font-size:var(--fs-xs);min-width:52px;min-height:var(--tap);justify-content:center}
  .tab svg{width:23px;height:23px}
  .tab.on{color:var(--tab-active);font-weight:var(--fw-semibold)}
  .center{width:54px;height:54px;border-radius:var(--radius-round);background:var(--grad-accent);
    color:var(--on-accent);display:flex;align-items:center;justify-content:center;
    box-shadow:var(--glow);margin-top:-20px}
  .center svg{width:25px;height:25px}
  @media (max-height:700px){ .swatches,.caption{display:none} .hero{min-height:108px} .hero h1{font-size:var(--fs-xl)} main{gap:var(--space-2)} }
  ${mid ? `/* 中途帧冻结：负延迟 + 暂停，截到动画进行中的真实一帧 */
  *{animation-play-state:paused !important}
  .m-screen-enter{animation-delay:-150ms !important}
  .m-bubble-in{animation-delay:-110ms !important}
  .m-stagger>*{animation-delay:-60ms !important}
  .m-pop{animation-delay:-90ms !important}
  .m-shimmer::after{animation-delay:-.65s !important}
  .m-typing>i{animation-delay:-.42s !important}
  .m-typing>i:nth-child(2){animation-delay:-.27s !important}
  .m-typing>i:nth-child(3){animation-delay:-.12s !important}
  .m-center-breathe{animation-delay:-1.4s !important}` : ''}
</style></head>
<body data-theme="${theme}">
<div class="phone">
  <header class="top">
    <img class="avatar" src="${avatar}" alt="" width="46" height="46">
    <div class="who"><b>${name}</b>
      <small><i class="dot m-pulse-dot"></i><span id="sub">在线 · 随时陪你</span></small></div>
    <span class="theme-chip">${nova ? '深空 Nova' : '小桃粉白'}</span>
  </header>
  <main class="m-screen-enter">
    <section class="hero">
      <div class="hero-tx"><h1>${nova ? '晚上好，<br>我是 Nova' : '下午好呀，<br>我是小桃'}</h1>
        <p>${nova ? '你的星际智能助手' : '今天也要一起把生活变美好哦～'}</p>
        <span class="date">主题样张 · token 真渲染</span></div>
      <img src="${heroImg}" alt="">
    </section>
    <div class="row"><img class="mini" src="${avatar}" alt="">
      <p class="bubble m-bubble-in">有什么想让我帮忙的吗？<span class="m-typing" aria-hidden="true"><i></i><i></i><i></i></span></p></div>
    <div class="row"><p class="bubble me m-bubble-in m-bubble-in--me">记住我喜欢喝冰美式</p></div>
    <div class="chips"><button class="chip on m-press">今日日程</button>
      <button class="chip m-press">我的记忆</button><button class="chip m-press">需要你</button></div>
    <section class="grid m-stagger">
      <button class="card m-press-soft"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg></span>
        <b>日程提醒</b><small>本地待办 · 杀进程不丢</small></button>
      <button class="card m-press-soft"><span class="badge m-pop">2</span><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20.5S4 15.6 4 9.9A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.9c0 5.7-8 10.6-8 10.6Z"/></svg></span>
        <b>我的记忆</b><small>本地记忆 · 不出手机</small></button>
    </section>
    <div class="btns"><button class="btn-primary m-press">主按钮</button>
      <button class="btn-ghost m-press">次按钮</button>
      <button class="btn-ghost" disabled>禁用</button></div>
    <div class="btns"><div class="field focus-visible">输入框占位文字（焦点环）</div></div>
    <div class="sem"><span class="pill ok">成功</span><span class="pill warn">提醒</span>
      <span class="pill danger">错误</span>
      <span class="skel"><i class="m-shimmer"></i><i class="m-shimmer"></i></span></div>
    <div class="swatches">
      <span class="sw"><i style="background:var(--brand)"></i><small>--brand 装饰</small></span>
      <span class="sw"><i style="background:var(--accent)"></i><small>--accent 填充</small></span>
      <span class="sw"><i style="background:var(--accent-soft)"></i><small>--accent-soft</small></span>
      <span class="sw"><i style="background:var(--surface-2)"></i><small>--surface-2</small></span>
    </div>
    <p class="caption">C01 token · C13 motion 样张（非产品页，无假数据）</p>
  </main>
  <nav class="tabbar">
    <button class="tab on m-tab-pop"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 11.5 12 4l8 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20Z"/></svg>首页</button>
    <button class="tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H9l-5 4Z"/></svg>对话</button>
    <button class="center m-center-breathe" aria-label="记忆"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 20.5S4 15.6 4 9.9A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.9c0 5.7-8 10.6-8 10.6Z"/></svg></button>
    <button class="tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>日程</button>
    <button class="tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>我的</button>
  </nav>
</div>
<script>
  if (matchMedia('(prefers-reduced-motion: reduce)').matches)
    document.getElementById('sub').textContent = 'reduced-motion 已生效 · 动画静止';
</script>
</body></html>`;
}

function shot(theme, mode, w, h, extra = []) {
  const file = join(tmpdir(), `c01c13-${theme}-${mode}.html`);
  writeFileSync(file, harness(theme, mode));
  const name = `${theme}-${mode}-${w}x${h}.png`;
  execFileSync(CHROME, [
    '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--window-size=${w},${h}`, '--virtual-time-budget=3500',
    '--force-device-scale-factor=2',
    ...extra, `--screenshot=${join(outDir, name)}`, pathToFileURL(file).href,
  ], { stdio: 'pipe' });
  console.log('shot', name);
  return name;
}

if (!existsSync(CHROME)) { console.error('找不到 Chromium：', CHROME); process.exit(1); }
for (const theme of ['xiaotao', 'nova']) {
  shot(theme, 'specimen', 430, 932);
  shot(theme, 'specimen', 360, 640);
  shot(theme, 'midframe', 430, 932);
  shot(theme, 'reduced', 430, 932, ['--force-prefers-reduced-motion']);
}
// reduced-motion 真生效校验：dump-dom 看 matchMedia 标记是否写入
const file = join(tmpdir(), 'c01c13-reduced-check.html');
writeFileSync(file, harness('xiaotao', 'reduced'));
const dom = execFileSync(CHROME, [
  '--disable-gpu', '--no-sandbox', '--force-prefers-reduced-motion',
  '--virtual-time-budget=2000', '--dump-dom', pathToFileURL(file).href,
], { encoding: 'utf8' });
if (!dom.includes('reduced-motion 已生效')) {
  console.error('FAIL reduced-motion 未生效'); process.exit(1);
}
console.log('reduced-motion matchMedia 校验 PASS');
