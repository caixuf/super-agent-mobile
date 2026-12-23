import sys, time, subprocess, os, json
sys.path.insert(0,'/home/caixuf/sam-emu')
from cdp import CDP
ADB='/home/caixuf/sam-emu/sdk/platform-tools/adb'
SHOTS='/mnt/d/glimmer-test/emu144'
os.makedirs(SHOTS,exist_ok=True)
c=CDP()
def ev(e):
    r=c.eval(e); print(str(r)[:2000],flush=True); return r
def shot(name):
    subprocess.run(f"{ADB} -s emulator-5554 exec-out screencap -p > {SHOTS}/{name}",shell=True)
    print('shot',name,os.path.getsize(f'{SHOTS}/{name}'),flush=True)

print('hash',ev("location.hash"),flush=True)
ev("(()=>{location.hash='#/chat';return 1})()"); time.sleep(3)
shot('01-chat-before.png')
ev("(()=>({bubbles:[...document.querySelectorAll('.message-bubble__text')].slice(-6).map(e=>e.innerText.slice(0,160)),bigImgs:[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80).map(e=>({w:e.naturalWidth,h:e.naturalHeight,src:(e.src||'').slice(0,24)})),tail:document.body.innerText.slice(-600)}))()")
ev("(()=>{location.hash='#/moments';return 1})()"); time.sleep(4)
shot('02-moments-before.png')
ev("(()=>({txt:document.body.innerText.slice(0,1400),imgs:[...document.querySelectorAll('img')].filter(e=>e.getBoundingClientRect().width>80).map(e=>({w:e.naturalWidth,h:e.naturalHeight,src:(e.src||'').slice(0,24)}))}))()")
ev("(()=>{location.hash='#/chat';return 1})()"); time.sleep(2)
print('PROBE DONE',flush=True)
