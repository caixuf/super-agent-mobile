// polish-me 真渲染截图：dist 真页面 + CDP，「我的」页双主题 AB
// 用法: npm run build && node report/polish-me/shots.mjs before|after
// 种子：模型已配（正常态）+ 暧昧档亲密度 128 + 用户昵称，验首屏无技术提醒。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const phase = process.argv[2] || 'after';
const outDir = join(root, 'report/polish-me', phase);
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0] || '/opt/meta-chromium/chrome';
const MIME = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.wasm':'application/wasm','.onnx':'application/octet-stream','.json':'application/json','.txt':'text/plain','.svg':'image/svg+xml' };
const dist = join(root, 'dist');
const server = createServer((req,res)=>{
  const url=new URL(req.url,'http://x');
  let p=join(dist, decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
  if(!p.startsWith(dist)||!existsSync(p)){res.writeHead(404);res.end('nf');return;}
  res.writeHead(200,{'content-type':MIME[extname(p)]||'application/octet-stream'});
  res.end(readFileSync(p));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const port=9900+Math.floor(Math.random()*90);
const chrome=spawn(CHROME,['--disable-gpu','--no-sandbox','--hide-scrollbars',`--remote-debugging-port=${port}`,`--user-data-dir=${join(tmpdir(),'sa-polish-me-'+Date.now())}`,'about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let wsUrl=null;
for(let i=0;i<50&&!wsUrl;i++){try{const l=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();wsUrl=l.find(t=>t.type==='page')?.webSocketDebuggerUrl;}catch{await sleep(200);}}
const ws=new WebSocket(wsUrl); await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
let seq=0; const pending=new Map(); const errors=[];
ws.onmessage=ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}
  if(m.method==='Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description||'');};
const cdp=(method,params={})=>new Promise(res=>{const id=++seq;pending.set(id,res);ws.send(JSON.stringify({id,method,params}));});
async function evaluate(expr){const m=await cdp('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});
  if(m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0,300)); return m.result?.result?.value;}
await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Emulation.setTimezoneOverride',{timezoneId:'Asia/Shanghai'});
const seed=(theme,preset)=>`
  localStorage.setItem('sa_theme','${theme}');
  localStorage.setItem('sa_intimacy_mode','companion');
  localStorage.setItem('sa_intimacy_v1',JSON.stringify({v:1,personas:{xiaotao:{score:128,turns:40,facts:6,updatedAt:Date.now()},lanjietest:{score:128},['lan'+'jie']:{score:128,turns:40,facts:6,updatedAt:Date.now()}}}));
  localStorage.setItem('sa_avatar_v1',JSON.stringify({v:1,assistantKind:'preset',presetId:'${preset}',userName:'老李'}));
  localStorage.setItem('sa_llm_v1',JSON.stringify({base:'https://api.example.com/v1',key:'sk-shot-seed',model:'mock-1'}));`;
async function load(w,h,theme,preset){
  await cdp('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:2,mobile:true});
  await cdp('Page.navigate',{url:origin+'/#/me'});
  await sleep(700);
  await evaluate(`(()=>{localStorage.clear();${seed(theme,preset)} })()`);
  await cdp('Page.reload',{ignoreCache:true});
  for(let i=0;i<40;i++){ if(await evaluate(`document.querySelectorAll('#screen-me button').length>3`)) break; await sleep(300); }
  await sleep(900);
  await evaluate(`document.querySelectorAll('*').forEach(e=>{e.style.animationDelay='-10s'})`);
  await sleep(250);
}
async function shot(name){
  const m=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(join(outDir,name+'.png'),Buffer.from(m.result.data,'base64'));
  const info=await evaluate(`(()=>{const q=s=>document.querySelector(s);
    const me=q('#screen-me');
    const vis=e=>{if(!e)return false;const b=e.getBoundingClientRect();return b.height>0&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden';};
    return {scrollH:me?.scrollHeight,clientH:me?.clientHeight,
      mode:q('.app-shell__modebar')?.hidden?'hidden':q('.app-shell__modebar')?.textContent.trim().slice(0,60),
      visibleCards:[...document.querySelectorAll('#screen-me .settings__card')].filter(vis).length,
      totalCards:document.querySelectorAll('#screen-me .settings__card').length,
      head:[...document.querySelectorAll('#screen-me button')].filter(vis).slice(0,8).map(e=>e.textContent.trim().replace(/\\s+/g,' ').slice(0,40))};})()`);
  console.log(name, JSON.stringify(info));
}
for(const [theme,preset,label] of [['xiaotao','xiaotao','me-xiaotao'],['nova','lanjie','me-lanjie']]){
  await load(430,932,theme,preset);
  await shot(label);
  // 二级页：点「设置」入口（新版）/ 折叠组（旧版），截设置二级面
  await evaluate(`(()=>{const b=[...document.querySelectorAll('#screen-me button')].find(e=>/设置/.test(e.textContent)&&e.getBoundingClientRect().height>0);b?.click();})()`);
  await sleep(600);
  await shot(label+'-settings');
  // 三级：模型 API（新版菜单行 / 旧版已展开卡片则跳过点击）
  await evaluate(`(()=>{const b=[...document.querySelectorAll('#screen-me button')].find(e=>/模型 API|用自己的模型/.test(e.textContent)&&e.getBoundingClientRect().height>0);b?.click();})()`);
  await sleep(600);
  await shot(label+'-model');
}
await load(360,640,'xiaotao','xiaotao');
await shot('me-360x640');
console.log('errors',errors.slice(0,5));
ws.close(); chrome.kill(); server.close();
