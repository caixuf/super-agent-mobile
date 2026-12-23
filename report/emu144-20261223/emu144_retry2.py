import sys, time, subprocess, os, json, base64, datetime
sys.path.insert(0,'/home/caixuf/sam-emu')
from cdp import CDP
ADB='/home/caixuf/sam-emu/sdk/platform-tools/adb'
SHOTS='/mnt/d/glimmer-test/emu144'
c=CDP()
def ts(): return datetime.datetime.now().strftime('%H:%M:%S')
def shot(name):
    subprocess.run(f"{ADB} -s emulator-5554 exec-out screencap -p > {SHOTS}/{name}",shell=True)
    print(ts(),'shot',name,os.path.getsize(f'{SHOTS}/{name}'),flush=True)
def bubbles():
    return c.eval("(()=>[...document.querySelectorAll('.message-bubble__text')].map(e=>e.innerText))()") or []
def big_imgs():
    return c.eval("(()=>[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80).map(e=>({w:e.naturalWidth,h:e.naturalHeight,src:(e.src||'').slice(0,24)})))()") or []
def send_msg(text):
    r=c.eval("""(()=>{const tas=[...document.querySelectorAll('textarea')];
     const ta=tas.find(e=>e.placeholder&&e.placeholder.includes('说点什么'))||tas[0];
     if(!ta) return 'no ta'; ta.focus(); document.execCommand('selectAll',false,null);
     document.execCommand('insertText',false,%s);
     ta.dispatchEvent(new Event('input',{bubbles:true})); return 'val='+ta.value})()""" % json.dumps(text))
    print(ts(),'fill',r,flush=True); time.sleep(1)
    r=c.eval("(()=>{const b=document.querySelector('.composer__send'); if(b&&!b.disabled){b.click();return 'sent'} return 'not sent disabled='+(b&&b.disabled)})()")
    print(ts(),'send',r,flush=True); return r=='sent'
def extract_img(idx,path):
    meta=c.eval("""(async()=>{const e=[...document.querySelectorAll('img')].filter(x=>x.getBoundingClientRect().width>80)[%d];
      if(!e) return null; const r=await fetch(e.src); const b=await r.blob();
      window.__imgBuf=new Uint8Array(await b.arrayBuffer());
      return {type:b.type,size:b.size,nw:e.naturalWidth,nh:e.naturalHeight};})()""" % idx)
    print(ts(),'extract',idx,meta,flush=True)
    if not meta or 'size' not in meta: return
    data=bytearray()
    for off in range(0,meta['size'],60000):
        chunk=c.eval("""(()=>{const u=window.__imgBuf.subarray(%d,%d); let s='';
          for(let i=0;i<u.length;i+=8192) s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));
          return btoa(s);})()""" % (off,min(off+60000,meta['size'])))
        data+=base64.b64decode(chunk)
    open(path,'wb').write(data); print(ts(),'saved',path,len(data),flush=True)

c.eval("(()=>{location.hash='#/chat';return 1})()"); time.sleep(3)
print(ts(),'tail after restart',(c.eval("document.body.innerText.slice(-600)") or ''),flush=True)
shot('15-chat-after-restart.png')
before=len(big_imgs())
print(ts(),f'=== A RETRY2 before_imgs={before}',flush=True)
assert send_msg('再发一张，换日常装在咖啡馆里')
clicked=False
for i in range(45):
    time.sleep(4)
    imgs=big_imgs(); bs=bubbles(); last=bs[-1] if bs else ''
    print(ts(),f'AR2 wait {i} imgs={len(imgs)} last={last[:140]}',flush=True)
    if len(imgs)>before: break
    if not clicked:
        cand=c.eval("""(()=>{const bs=[...document.querySelectorAll('button')].filter(b=>/确认发|确认生成|就这样发/.test(b.innerText)&&b.offsetParent);
         return bs.map(b=>b.innerText)})()""") or []
        if cand:
            shot('16-photo-retry2-confirm.png')
            print(ts(),'confirm card',(c.eval("document.body.innerText.slice(-700)") or ''),flush=True)
            r=c.eval("""(()=>{const bs=[...document.querySelectorAll('button')].filter(b=>/确认发|确认生成|就这样发/.test(b.innerText)&&b.offsetParent);
             bs[0].click(); return 'confirm clicked: '+bs[0].innerText})()""")
            print(ts(),r,flush=True); clicked=True
    if clicked and any(w in last for w in ['没发成','限流','失败','发不了']):
        print(ts(),'AR2 explicit fail',last,flush=True); break
time.sleep(3)
shot('17-photo-retry2-sent.png')
imgs=big_imgs()
print(ts(),'AR2 imgs',imgs,'clicked',clicked,flush=True)
print(ts(),'AR2 last bubbles',bubbles()[-3:],flush=True)
if len(imgs)>before:
    extract_img(len(imgs)-1,f'{SHOTS}/chat-img-new.jpg')
print(ts(),'RETRY2 DONE success=',len(imgs)>before,flush=True)
