// web-widget —— 对话内内置 Web 互动（2026-12-28 用户拍板正式做）。
//
// 模型经 show_web 工具生成 HTML 片段，聊天气泡里以沙箱 iframe
// 内嵌渲染，可点/可拖/可动。隔离边界（纵深三层）：
//   1) iframe sandbox="allow-scripts"（不给 allow-same-origin）：
//      文档是 opaque origin，拿不到宿主 localStorage/IndexedDB/
//      DOM/Capacitor 桥，parent/top 访问被浏览器硬拦。
//   2) 注入 CSP：default-src 'none'，只放行内联 script/style
//      与 data:/blob: 图片媒体；connect-src 'none' 禁一切网络
//      （fetch/XHR/WebSocket 全死），frame/object/form/base 全禁，
//      外链资源加载不进来，也发不出去。
//   3) 宿主只认 postMessage 高度回报（校验 event.source 是
//      该 iframe 的 contentWindow + 形状白名单），其余消息丢弃。
// 诚实边界：不是 OS 级沙箱。内联脚本仍可烧 CPU（气泡内小窗、
// 用户可划走/删除消息）；不承诺防 WebView 引擎本身漏洞。
// 体积：零新增依赖，复用 WebView；HTML 上限 30k 字防存储爆炸。

export const WEB_LIMITS = Object.freeze({
  htmlMax: 30_000,
  titleMax: 80,
  heightDefault: 320,
  heightMin: 120,
  heightMax: 560,
  perMessageMax: 2,
});

export const WIDGET_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const HEIGHT_REPORTER = `<script>(function(){function h(){try{parent.postMessage({type:'sa-web-widget-height',height:Math.ceil(document.documentElement.scrollHeight)},'*')}catch(e){}}addEventListener('load',h);addEventListener('resize',h);document.addEventListener('click',function(){setTimeout(h,60)});setTimeout(h,120);setTimeout(h,600)})();<\/script>`;

function clampHeight(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n)
    ? Math.max(WEB_LIMITS.heightMin, Math.min(WEB_LIMITS.heightMax, n))
    : WEB_LIMITS.heightDefault;
}

/** 校验模型给的 HTML。返回 {ok, widget:{html,title,height}} 或 {ok:false,human}。 */
export function validateWidget(input) {
  const html = typeof input?.html === 'string' ? input.html.trim() : '';
  if (!html) return { ok: false, human: '互动页面是空的，没什么可显示的。' };
  if (html.length > WEB_LIMITS.htmlMax) {
    return { ok: false, human: `互动页面超过 ${WEB_LIMITS.htmlMax} 字上限，没显示，写短一点再试。` };
  }
  const title = String(input?.title || '').trim().slice(0, WEB_LIMITS.titleMax);
  return { ok: true, widget: { html, title, height: clampHeight(input?.height) } };
}

/** 持久化/回放时清洗存量 widget（不可信输入同口径）。 */
export function normalizeWidgets(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const w of list) {
    if (out.length >= WEB_LIMITS.perMessageMax) break;
    const v = validateWidget(w);
    if (v.ok) out.push(v.widget);
  }
  return out;
}

/**
 * 把 HTML 片段包成完整沙箱文档（srcdoc 用）。
 * 模型给完整文档也兼容：CSP meta 与高度回报注入 head/body 前，
 * CSP 以先到者为准——注入位置在文档最前，模型自带 CSP 只能
 * 更严不能放宽（多 CSP 取交集）。
 */
export function buildWidgetDocument(widget) {
  const html = String(widget?.html || '');
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP}">`
    + `<style>html,body{margin:0;padding:0;font-family:system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;-webkit-tap-highlight-color:transparent}*{box-sizing:border-box}</style>`;
  if (/<html[\s>]/i.test(html)) {
    let doc = html;
    if (/<head[\s>]/i.test(doc)) doc = doc.replace(/<head[^>]*>/i, (m) => m + head);
    else doc = doc.replace(/<html[^>]*>/i, (m) => `${m}<head>${head}</head>`);
    if (/<\/body>/i.test(doc)) doc = doc.replace(/<\/body>/i, `${HEIGHT_REPORTER}</body>`);
    else doc += HEIGHT_REPORTER;
    return doc;
  }
  return `<!doctype html><html><head>${head}</head><body>${html}${HEIGHT_REPORTER}</body></html>`;
}

/** 内置可点爱心：本地指令与模型示例共用，点一下计数+迸小爱心。 */
export const HEART_WIDGET_HTML = `<div style="min-height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:linear-gradient(180deg,#fff5f7,#ffe0e8);border-radius:16px;padding:18px;user-select:none">
<button id="heart" aria-label="点爱心" style="border:0;background:none;font-size:104px;line-height:1;cursor:pointer;padding:6px;transition:transform .15s">❤️</button>
<div id="tip" style="color:#be185d;font-size:15px;font-weight:600">点我试试</div>
<div id="count" style="color:#9d174d;font-size:13px"></div>
</div>
<script>
var n=0,heart=document.getElementById('heart'),tip=document.getElementById('tip'),count=document.getElementById('count');
var lines=['点我试试','收到啦','再点一下','心跳加速了','满格喜欢','别停呀'];
heart.addEventListener('click',function(e){
  n++;count.textContent='你点了 '+n+' 下';
  tip.textContent=lines[Math.min(n,lines.length-1)];
  heart.style.transform='scale(1.25)';
  setTimeout(function(){heart.style.transform='scale(1)'},150);
  for(var i=0;i<6;i++){var s=document.createElement('span');s.textContent='💗';
    s.style.cssText='position:fixed;left:'+(e.clientX-10)+'px;top:'+(e.clientY-10)+'px;font-size:'+(14+Math.random()*14)+'px;pointer-events:none;transition:all .8s ease-out;opacity:1';
    document.body.appendChild(s);
    (function(el){requestAnimationFrame(function(){el.style.transform='translate('+((Math.random()-0.5)*140)+'px,-'+(70+Math.random()*70)+'px)';el.style.opacity='0'});
    setTimeout(function(){el.remove()},850)})(s);}
});
</script>`;
