#!/usr/bin/env python3
import json, os, subprocess, sys, time
sys.path.insert(0, '/home/caixuf/sam-emu')
from cdp import CDP
ADB = '/home/caixuf/sam-emu/sdk/platform-tools/adb'
SHOTS = '/home/caixuf/sam-emu/tool-shots'
os.makedirs(SHOTS, exist_ok=True)
def sh(*a): return subprocess.run(a, capture_output=True, text=True).stdout.strip()
def shot(name):
    sh(ADB,'shell','screencap','-p','/sdcard/tool-shot.png')
    sh(ADB,'pull','/sdcard/tool-shot.png',f'{SHOTS}/{name}.png'); print('shot',name,flush=True)
def env_val(path,key):
    for line in open(path):
        line=line.strip()
        if line.startswith(key+'='): return line.split('=',1)[1].strip().strip('"').strip("'")
c=CDP()
def ev(e):
    r=c.eval(e); print(str(r)[:600],flush=True); return r
def body(): return c.eval('document.body.innerText') or ''
def click_text(text):
    return ev("""(()=>{const els=[...document.querySelectorAll('button,a,[role=button]')];
      const el=els.find(e=>e.offsetParent!==null&&e.textContent.includes(%s));
      if(!el) return 'not found '+%s; el.click(); return 'clicked '+el.textContent.trim().slice(0,40)})()"""%(json.dumps(text),json.dumps(text)))
def mask():
    ev("""(()=>{for(const i of document.querySelectorAll('input')){if(i.type==='password')i.value='••••••'}return 'masked'})()""")

time.sleep(1)
if '配对这台手机' not in body():
    click_text('连接 super-agent 主机'); time.sleep(2)
if '配对这台手机' not in body():
    click_text('连接主机'); time.sleep(2)
print('connect page?', '配对这台手机' in body(), flush=True)
ev("""(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('手动填地址'));
  const addr=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('192.168'));
  if(b&&(!addr||addr.offsetParent===null)){b.click();return 'expanded'} return 'already'})()""")
time.sleep(1)
print(ev("""(()=>[...document.querySelectorAll('input')].map(i=>i.id+'|'+i.type+'|'+(i.placeholder||'')+'|vis='+(i.offsetParent!==null)).join('\\n'))()"""))
token=env_val('/home/caixuf/.config/superagent/workbench/workbench.env','SUPER_AGENT_WORKBENCH_TOKEN')
assert token and len(token)>10
print(ev("""(()=>{const addr=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('192.168'));
  if(!addr) return 'addr missing';
  const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
  setter.call(addr,'http://127.0.0.1:8765');
  addr.dispatchEvent(new Event('input',{bubbles:true}));addr.dispatchEvent(new Event('change',{bubbles:true}));
  return 'addr set '+addr.value})()"""))
print(ev("""(()=>{const tk=[...document.querySelectorAll('input')].find(i=>i.type==='password'&&i.offsetParent!==null);
  if(!tk) return 'token missing';
  const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
  setter.call(tk,%s);
  tk.dispatchEvent(new Event('input',{bubbles:true}));tk.dispatchEvent(new Event('change',{bubbles:true}));
  return 'token set len='+tk.value.length})()"""%json.dumps(token)))
time.sleep(0.5)
click_text('保存并连接')
for i in range(15):
    time.sleep(2); t=body()
    print('wait connect',i,[w for w in ('已连接','连接成功','未连主机','连接失败') if w in t],flush=True)
    if '已连接' in t or '连接成功' in t: break
mask(); shot('03-connected')
print(body()[:800],flush=True)
click_text('对话'); time.sleep(2)
print(ev("""(()=>[...document.querySelectorAll('textarea,input')].filter(i=>i.offsetParent!==null).map(i=>i.tagName+'#'+i.id+'|'+(i.placeholder||'')).join('\\n'))()"""))
shot('04-chat')
print(ev("""(()=>{const t=[...document.querySelectorAll('textarea')].find(x=>x.offsetParent!==null);
  if(!t) return 'composer missing';
  const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;
  setter.call(t,'帮我派给后台办一件事：只回复「工具层模拟器联调成功」，不要动任何文件、不要跑命令。');
  t.dispatchEvent(new Event('input',{bubbles:true})); return 'typed len='+t.value.length})()"""))
time.sleep(0.5)
print(ev("""(()=>{const b=[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null)
  .find(x=>/发送/.test(x.getAttribute('aria-label')||'')||x.textContent.trim()==='发送');
  if(!b) return 'send missing: '+[...document.querySelectorAll('button')].filter(x=>x.offsetParent!==null).map(x=>x.textContent.trim().slice(0,12)).join('/');
  b.click(); return 'sent'})()"""))
seen=set(); deadline=time.time()+300
while time.time()<deadline:
    time.sleep(4); text=body()
    for mark,name in (('在处理','05-accepted'),('排队中','05-queued'),('搞定啦','06-done'),('卡住了','06-failed'),('状态未明','06-unknown')):
        if mark in text and name not in seen:
            seen.add(name); print('mark',mark,flush=True); shot(name)
    if seen & {'06-done','06-failed','06-unknown'}: break
print('SEEN',sorted(seen),flush=True)
print(body()[-1800:],flush=True)
shot('07-final')
