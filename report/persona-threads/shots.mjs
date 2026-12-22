// greeting 真渲染截图：dist 真页面 + CDP，进 App 主动问候卡双主题
// 用法: npm run build && node report/persona-threads/shots.mjs
// 种子：暧昧档 + 久未聊 10 小时（proactive lastChatAt）+ 昨天问候过。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, globSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'report/persona-threads');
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
const port=9800+Math.floor(Math.random()*90);
const chrome=spawn(CHROME,['--disable-gpu','--no-sandbox','--hide-scrollbars',`--remote-debugging-port=${port}`,`--user-data-dir=${join(tmpdir(),'sa-threads-'+Date.now())}`,'about:blank'],{stdio:'ignore'});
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
  localStorage.setItem('sa_avatar_v1',JSON.stringify({v:1,assistantKind:'preset',presetId:'${preset}',userName:'老李'}));
  localStorage.setItem('sa_llm_v1',JSON.stringify({base:'https://api.example.com/v1',key:'sk-shot-seed',model:'mock-1'}));
  localStorage.setItem('sa_proactive_state_v1',JSON.stringify({lastChatAt:Date.now()-10*3600e3,lastSentAt:0,sentDate:'',sentToday:0,sentKeys:[],log:[],pendingTasks:[],idleStreak:0}));
  localStorage.setItem('sa_greeting_v1',JSON.stringify({enabled:false}));
  localStorage.setItem('sa_chat_v1',JSON.stringify({v:2,threads:{
    xiaotao:[{id:'a1',role:'user',text:'小桃，这是只跟你说的悄悄话',at:Date.now()-3600e3,status:'done'},{id:'a2',role:'assistant',text:'收到啦，只属于我们俩，我谁也不告诉。',at:Date.now()-3500e3,status:'done'}],
    lanjie:[{id:'b1',role:'user',text:'澜姐，今晚陪我复盘一下项目',at:Date.now()-3600e3,status:'done'},{id:'b2',role:'assistant',text:'好，坐下。先说结论，再拆细节，我陪你过一遍。',at:Date.now()-3500e3,status:'done'}]}}));`;
async function shot(name,theme,preset,route,waitSel){
  await cdp('Emulation.setDeviceMetricsOverride',{width:430,height:932,deviceScaleFactor:2,mobile:true});
  await cdp('Page.navigate',{url:origin+'/#/'+route});
  await sleep(700);
  await evaluate(`(()=>{localStorage.clear();${seed(theme,preset)} })()`);
  await cdp('Page.reload',{ignoreCache:true});
  for(let i=0;i<40;i++){ if(await evaluate(`!!document.querySelector('${waitSel}')`)) break; await sleep(300); }
  await sleep(700);
  const m=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(join(outDir,name+'.png'),Buffer.from(m.result.data,'base64'));
  console.log(name, await evaluate(`document.querySelector('.moments-bar')?.textContent.trim().replace(/\\s+/g,' ') + ' | ' + [...document.querySelectorAll('.moments-post__scene')].map(e=>e.textContent).join(' / ') + ' | fab=' + !!document.querySelector('.moments-fab')`));
}
await shot('thread-xiaotao','xiaotao','xiaotao','chat','.chat-stream');
await shot('thread-lanjie','nova','lanjie','chat','.chat-stream');
await shot('jealousy-toggle','xiaotao','xiaotao','avatar','.avatar-picker__care-row');
console.log('errors',errors.slice(0,5));
ws.close(); chrome.kill(); server.close();
