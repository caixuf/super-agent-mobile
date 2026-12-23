import sys, time, subprocess, os, json, base64, datetime
sys.path.insert(0,'/home/caixuf/sam-emu')
from cdp import CDP
ADB='/home/caixuf/sam-emu/sdk/platform-tools/adb'
SHOTS='/mnt/d/glimmer-test/emu144'
os.makedirs(SHOTS,exist_ok=True)
c=CDP()
def ts(): return datetime.datetime.now().strftime('%H:%M:%S')
def ev(e):
    r=c.eval(e); print(ts(),str(r)[:1800],flush=True); return r
def shot(name):
    subprocess.run(f"{ADB} -s emulator-5554 exec-out screencap -p > {SHOTS}/{name}",shell=True)
    print(ts(),'shot',name,os.path.getsize(f'{SHOTS}/{name}'),flush=True)
def bubbles():
    return c.eval("(()=>[...document.querySelectorAll('.message-bubble__text')].map(e=>e.innerText))()") or []
def big_imgs():
    return c.eval("(()=>[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80).map(e=>({w:e.naturalWidth,h:e.naturalHeight,src:(e.src||'').slice(0,24)})))()") or []
def buttons():
    return c.eval("(()=>[...document.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>b.innerText.trim()).filter(Boolean))()") or []
def send_msg(text):
    r=c.eval("""(()=>{const tas=[...document.querySelectorAll('textarea')];
     const ta=tas.find(e=>e.placeholder&&e.placeholder.includes('说点什么'))||tas[0];
     if(!ta) return 'no ta placeholders='+tas.map(e=>e.placeholder).join('|');
     ta.focus(); document.execCommand('selectAll',false,null);
     document.execCommand('insertText',false,%s);
     ta.dispatchEvent(new Event('input',{bubbles:true})); return 'val='+ta.value+' ph='+ta.placeholder})()""" % json.dumps(text))
    print(ts(),'fill',r,flush=True); time.sleep(1)
    r=c.eval("(()=>{const b=document.querySelector('.composer__send'); if(b&&!b.disabled){b.click();return 'sent'} return 'not sent disabled='+(b&&b.disabled)})()")
    print(ts(),'send',r,flush=True)
    return r=='sent'
def extract_img(idx, path):
    meta=c.eval("""(async()=>{const e=[...document.querySelectorAll('img')].filter(x=>x.getBoundingClientRect().width>80)[%d];
      if(!e) return null; const r=await fetch(e.src); const b=await r.blob();
      window.__imgBuf=new Uint8Array(await b.arrayBuffer());
      return {type:b.type,size:b.size,nw:e.naturalWidth,nh:e.naturalHeight,src:(e.src||'').slice(0,24)};})()""" % idx)
    print(ts(),'extract meta',idx,meta,flush=True)
    if not meta or 'size' not in meta: return None
    data=bytearray()
    for off in range(0,meta['size'],60000):
        chunk=c.eval("""(()=>{const u=window.__imgBuf.subarray(%d,%d); let s='';
          for(let i=0;i<u.length;i+=8192) s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));
          return btoa(s);})()""" % (off,min(off+60000,meta['size'])))
        data+=base64.b64decode(chunk)
    open(path,'wb').write(data)
    print(ts(),'saved',path,len(data),flush=True)
    return meta

ev("(()=>{location.hash='#/chat';return 1})()"); time.sleep(3)
before_imgs=len(big_imgs()); before_bubbles=len(bubbles())
print(ts(),f'=== A PHOTO before_imgs={before_imgs} before_bubbles={before_bubbles}',flush=True)
assert send_msg('再发一张，换日常装在咖啡馆里')
confirm_text=None; clicked=False; photo_done=False
for i in range(60):
    time.sleep(4)
    t=c.eval("document.body.innerText.slice(-2500)") or ''
    imgs=big_imgs(); btns=buttons()
    hits=[l for l in t.split('\n') if any(w in l for w in ['¥','确认','生成中','失败','拍不了','发不了','生图'])]
    print(ts(),f'A wait {i} imgs={len(imgs)} btns={btns[-6:]} hits={hits[-4:]}',flush=True)
    if len(imgs)>before_imgs:
        photo_done=True; break
    if not clicked:
        # detect confirm card: button with confirm wording
        cand=[b for b in btns if any(w in b for w in ['确认发','确认生成','就这样发','确认'])]
        if cand:
            confirm_text=hits
            shot('03-photo-confirm.png')
            print(ts(),'CONFIRM CARD TEXT',t[-1200:],flush=True)
            r=c.eval("""(()=>{const bs=[...document.querySelectorAll('button')].filter(b=>/确认发|确认生成|就这样发|确认/.test(b.innerText)&&b.offsetParent);
             if(!bs.length) return 'no confirm btn'; bs[0].click(); return 'confirm clicked: '+bs[0].innerText})()""")
            print(ts(),'confirm?',r,flush=True)
            if r and 'clicked' in str(r): clicked=True
    if i>8 and '失败' in t and len(imgs)<=before_imgs:
        # keep waiting a bit in case retry text; break after 12
        if i>14: break
time.sleep(3)
shot('04-photo-sent.png')
imgs=big_imgs(); bs=bubbles()
print(ts(),'A imgs now',imgs,flush=True)
print(ts(),'A last bubbles',bs[-3:],flush=True)
print(ts(),'A confirm_clicked',clicked,'photo_done',photo_done,flush=True)
if len(imgs)>before_imgs:
    extract_img(len(imgs)-1, f'{SHOTS}/chat-img-new.jpg')

print(ts(),'=== WAIT 75s moments anti-spam',flush=True)
time.sleep(75)

# --- B moments ---
ev("(()=>{location.hash='#/chat';return 1})()"); time.sleep(2)
before_b=len(bubbles())
print(ts(),f'=== B MOMENTS before_bubbles={before_b}',flush=True)
assert send_msg('发个朋友圈吧，换到海边')
m_clicked=False; m_reply=None
for i in range(60):
    time.sleep(4)
    t=c.eval("document.body.innerText.slice(-2500)") or ''
    bs=bubbles(); btns=buttons()
    hits=[l for l in t.split('\n') if any(w in l for w in ['朋友圈','¥','确认','生成','失败','发好','发啦','动态','海边','微信','没有'])]
    print(ts(),f'B wait {i} bubbles={len(bs)} btns={btns[-6:]} hits={hits[-4:]}',flush=True)
    if not m_clicked:
        cand=[b for b in btns if any(w in b for w in ['确认发','确认生成','就这样发'])]
        if cand:
            shot('05-moments-confirm.png')
            print(ts(),'MOMENTS CONFIRM TEXT',t[-1200:],flush=True)
            r=c.eval("""(()=>{const bs=[...document.querySelectorAll('button')].filter(b=>/确认发|确认生成|就这样发/.test(b.innerText)&&b.offsetParent);
             if(!bs.length) return 'no'; bs[0].click(); return 'confirm clicked: '+bs[0].innerText})()""")
            print(ts(),'m confirm?',r,flush=True)
            if r and 'clicked' in str(r): m_clicked=True
    if len(bs)>before_b+1:
        last=bs[-1]
        # reply settled if mentions moments posted or refusal or gate
        if any(w in last for w in ['朋友圈','动态','发好','发啦','微信','没有自己的','太频繁','等一','上限','5 条','五条']):
            # wait one more cycle to ensure final
            time.sleep(4)
            bs2=bubbles()
            if bs2 and bs2[-1]==last:
                m_reply=last; break
            m_reply=bs2[-1] if bs2 else last
            if i>10: break
time.sleep(3)
shot('06-moments-reply.png')
bs=bubbles()
print(ts(),'B last bubbles',bs[-3:],flush=True)
print(ts(),'B reply',m_reply,flush=True)

# moments page + scene backfill poll
for round_ in range(12):
    ev("(()=>{location.hash='#/moments';return 1})()"); time.sleep(4)
    info=c.eval("(()=>({txt:document.body.innerText.slice(0,1600),imgs:[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80).map(e=>({w:e.naturalWidth,h:e.naturalHeight,src:(e.src||'').slice(0,24)}))}))()")
    print(ts(),f'MOMENTS PAGE round {round_}',str(info)[:1800],flush=True)
    if round_==0: shot('07-moments-page.png')
    imgs=(info or {}).get('imgs',[]) if isinstance(info,dict) else []
    data_imgs=[im for im in imgs if im.get('src','').startswith('data:')]
    txt=(info or {}).get('txt','') if isinstance(info,dict) else ''
    if data_imgs:
        print(ts(),'scene data img found',data_imgs,flush=True)
        break
    if round_>=2 and '海边' not in txt and '08:43' in txt:
        print(ts(),'no new moment yet / gate?',flush=True)
        # keep polling a bit for backfill only if new post exists; else break after round 4
        if round_>=4: break
    time.sleep(15)
shot('08-moments-scene.png')
# extract data imgs on moments page
n=c.eval("(()=>[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80&&(e.src||'').startsWith('data:')).length)()")
print(ts(),'moments data imgs',n,flush=True)
for idx in range(int(n or 0)):
    # find global index of data img
    gidx=c.eval("""(()=>{const all=[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80);
      const datas=all.map((e,i)=>({e,i})).filter(x=>(x.e.src||'').startsWith('data:'));
      return datas[%d]?datas[%d].i:-1})()""" % (idx,idx))
    if gidx is not None and int(gidx)>=0:
        extract_img(int(gidx), f'{SHOTS}/moments-img{idx}.jpg')

# --- C plain chat ---
ev("(()=>{location.hash='#/chat';return 1})()"); time.sleep(3)
before_c=len(bubbles())
print(ts(),f'=== C CHAT before={before_c}',flush=True)
assert send_msg('在吗')
reply=None; last=None; stable=0
for i in range(40):
    time.sleep(3)
    bs=bubbles(); cur=bs[-1] if bs else ''
    print(ts(),f'C wait {i} bubbles={len(bs)} lastlen={len(cur)}',flush=True)
    if len(bs)>before_c+1 and cur==last and len(cur)>0:
        stable+=1
        if stable>=2: reply=cur; break
    else:
        stable=0
    last=cur
shot('09-chat-zai-ma.png')
print(ts(),'C reply',reply,flush=True)
print(ts(),'DONE144',flush=True)
