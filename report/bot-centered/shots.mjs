// bot 为中心真渲染截图：dist 真页面 + CDP。
// 用法: npm run build && node report/bot-centered/shots.mjs
// 种子：小桃暧昧档+本时段已问候+专属人设；澜姐助理档+未问候。
// 图1 澜姐聊天：小桃问候过不挡澜姐主动问候卡。
// 图2 澜姐形象页：相处模式停在普通助理（不带走小桃暧昧档），
//     自定义人设为空（小桃的专属人设不顶她）。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'report/bot-centered');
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
const chrome=spawn(CHROME,['--disable-gpu','--no-sandbox','--hide-scrollbars',`--remote-debugging-port=${port}`,`--user-data-dir=${join(tmpdir(),'sa-bot-'+Date.now())}`,'about:blank'],{stdio:'ignore'});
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
const seed=`
  const now=Date.now(); const d=new Date(now);
  const period=d.getHours()>=5&&d.getHours()<11?'morning':d.getHours()>=11&&d.getHours()<17?'afternoon':d.getHours()>=17&&d.getHours()<23?'evening':'night';
  const today=d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();
  localStorage.setItem('sa_theme','nova');
  localStorage.setItem('sa_intimacy_mode',JSON.stringify({v:2,modes:{xiaotao:'companion',lanjie:'assistant'}}));
  localStorage.setItem('sa_avatar_v1',JSON.stringify({v:1,assistantKind:'preset',presetId:'lanjie',userName:'老李',
    personaTexts:{xiaotao:'你是只属于小桃的专属人设。'}}));
  localStorage.setItem('sa_llm_v1',JSON.stringify({base:'https://api.example.com/v1',key:'sk-shot-seed',model:'mock-1'}));
  localStorage.setItem('sa_greeting_v1',JSON.stringify({enabled:true}));
  localStorage.setItem('sa_greeting_state_v1',JSON.stringify({v:2,lastSeenAt:now-5*3600e3,bots:{
    xiaotao:{lastGreetAt:now-30*60e3,greetDate:today,greetPeriods:[period],countToday:1,log:[]}}}));
  localStorage.setItem('sa_proactive_state_v1',JSON.stringify({v:2,lastSentAt:0,sentDate:'',sentToday:0,sentKeys:[],pendingTasks:[],bots:{
    xiaotao:{lastChatAt:now-30*60e3,idleStreak:0,sentKeys:[],log:[]},
    lanjie:{lastChatAt:now-10*3600e3,idleStreak:0,sentKeys:[],log:[]}}}));
  localStorage.setItem('sa_chat_v1',JSON.stringify({v:2,threads:{
    xiaotao:[{id:'a1',role:'user',text:'小桃，这是只跟你说的悄悄话',at:now-3600e3,status:'done'}],
    lanjie:[{id:'b1',role:'user',text:'澜姐，今晚陪我复盘一下项目',at:now-3600e3,status:'done'},
      {id:'b2',role:'assistant',text:'好，坐下。先说结论，再拆细节，我陪你过一遍。',at:now-3500e3,status:'done'}]}}));`;
async function shot(name,route,waitSel,probe,before){
  await cdp('Emulation.setDeviceMetricsOverride',{width:430,height:932,deviceScaleFactor:2,mobile:true});
  await cdp('Page.navigate',{url:origin+'/#/'+route});
  await sleep(700);
  await evaluate(`(()=>{localStorage.clear();${seed} })()`);
  await cdp('Page.reload',{ignoreCache:true});
  for(let i=0;i<40;i++){ if(await evaluate(`!!document.querySelector('${waitSel}')`)) break; await sleep(300); }
  await sleep(900);
  if(before){ await evaluate(before); await sleep(600); }
  const m=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(join(outDir,name+'.png'),Buffer.from(m.result.data,'base64'));
  console.log(name, await evaluate(probe));
}
await shot('lanjie-greeting-own-account','chat','.greeting-card',
  `document.querySelector('.greeting-card')?.textContent.trim().replace(/\\s+/g,' ')`);
await shot('lanjie-mode-persona-own','avatar','.avatar-picker__mode-btn',
  `[...document.querySelectorAll('.avatar-picker__mode-btn')].map(b=>b.textContent.trim().replace(/\\s+/g,' ')+':'+b.getAttribute('aria-checked')).join(' | ')
   + ' || personaInput=' + JSON.stringify(document.querySelector('.avatar-picker__persona-input')?.value)`,
  `document.querySelector('.greeting-card__close')?.click();
   document.querySelector('.avatar-picker__modes')?.scrollIntoView({block:'center'});`);
console.log('errors',errors.slice(0,5));
ws.close(); chrome.kill(); server.close();
