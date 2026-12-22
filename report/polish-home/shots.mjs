// polish-home 真渲染截图：dist 真页面 + CDP，种子 localStorage 双主题双档
// 用法: npm run build && node report/polish-home/shots.mjs before|after
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const phase = process.argv[2] || 'after';
const outDir = join(root, 'report/polish-home', phase);
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME || globSync(join(homedir(), '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-linux64/chrome-headless-shell'))[0] || '/opt/meta-chromium/chrome';
const MIME = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.png':'image/png','.wasm':'application/wasm','.onnx':'application/octet-stream','.json':'application/json','.txt':'text/plain' };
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
const port=9700+Math.floor(Math.random()*200);
const chrome=spawn(CHROME,['--disable-gpu','--no-sandbox','--hide-scrollbars',`--remote-debugging-port=${port}`,`--user-data-dir=${join(tmpdir(),'sa-polish-'+Date.now())}`,'about:blank'],{stdio:'ignore'});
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
async function shot(name,w,h,seed,route){
  await cdp('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:2,mobile:true});
  await cdp('Page.navigate',{url:origin+'/#/'+route});
  await sleep(700);
  await evaluate(`(()=>{localStorage.clear();${seed} })()`);
  await cdp('Page.reload',{ignoreCache:true});
  await sleep(1600);
  // 冻结入场动画终态，避免截到半透明帧
  await evaluate(`document.querySelectorAll('*').forEach(e=>{e.style.animationDelay='-10s'})`);
  await sleep(250);
  const m=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(join(outDir,name+'.png'),Buffer.from(m.result.data,'base64'));
  const info=await evaluate(`(()=>{const q=s=>document.querySelector(s);const r=e=>e?(()=>{const b=e.getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})():null;
    return {mode:q('.app-shell__modebar')?.hidden?'hidden':q('.app-shell__modebar')?.textContent.trim(),
    sub:r(q('.home-hero__sub')),stage:r(q('.home-hero__stage')),pill:r(q('.home-hero__heart-pill')),
    today:r(q('.home-today-wrap')),composer:r(q('#composerMount')),bow:r(q('.app-shell__bow')),
    scrollH:q('#screen-home')?.scrollHeight, clientH:q('#screen-home')?.clientHeight, moments:[...document.querySelectorAll('.moments-post')].map(e=>e.textContent.trim().slice(0,60)), cover:q('.moments-cover__name')?.textContent, raw:(localStorage.getItem('sa_moments_v1')||'').slice(0,220)};})()`);
  console.log(name, JSON.stringify(info));
}
const seed=(theme,mode)=>`localStorage.setItem('sa_theme','${theme}');localStorage.setItem('sa_intimacy_mode','${mode}');
  localStorage.setItem('sa_intimacy_v1',JSON.stringify({v:1,personas:{xiaotao:{score:128,turns:40,facts:6,updatedAt:Date.now()},lanjietest:{score:128},lanjietest2:{score:128},['lan'+'jie']:{score:128,turns:40,facts:6,updatedAt:Date.now()}}}));`;
for(const [theme,mode,label] of [['xiaotao','companion','xiaotao-companion'],['xiaotao','assistant','xiaotao-assistant'],['nova','companion','lanjie-companion'],['nova','assistant','lanjie-assistant']])
  await shot(label,430,932,seed(theme,mode),'home');
await shot('chat-xiaotao',430,932,seed('xiaotao','companion'),'chat');
await shot('chat-lanjie',430,932,seed('nova','assistant'),'chat');
await shot('home-360x640',360,640,seed('xiaotao','companion'),'home');
await shot('home-landscape',932,430,seed('xiaotao','companion'),'home');
await shot('chat-360x640',360,640,seed('xiaotao','companion'),'chat');
const qingSeed=`localStorage.setItem('sa_theme','xiaotao');localStorage.setItem('sa_intimacy_mode','companion');
  localStorage.setItem('sa_avatar_v1',JSON.stringify({v:1,assistantKind:'preset',presetId:'qingchun'}));
  localStorage.setItem('sa_moments_v1',JSON.stringify({v:1,cfg:{auto:true},posts:[{id:'hist1',personaId:'xiaotao',kind:'daily',source:'auto',text:'把今天的小开心都攒起来啦，晚上讲给你听。',image:'assets/xiaotao-card-crop.jpg',createdAt:Date.now()-86400000,liked:false,comments:[{id:'c1',author:'her',text:'嘿嘿，只给你看的，别人都没有。',at:Date.now()-86000000}]}],lastAutoAt:0,lastSeenAt:0,dayCount:{day:'',total:0,auto:0}}));`;
await shot('moments-qingchun',430,932,qingSeed,'moments');
const qingNew=`localStorage.setItem('sa_theme','xiaotao');localStorage.setItem('sa_intimacy_mode','companion');
  localStorage.setItem('sa_avatar_v1',JSON.stringify({v:1,assistantKind:'preset',presetId:'qingchun'}));`;
await shot('moments-qingchun-new',430,932,qingNew,'moments');
console.log('errors',errors.slice(0,5));
ws.close(); chrome.kill(); server.close();
