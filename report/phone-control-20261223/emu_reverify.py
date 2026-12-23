# 操控模拟器复验（2026-12-23，v1.4.6/code53，家里 Pixel 6 AVD）
# 执行器直调（__xiaotaoPhoneControl），非模型驱动全链；确认框路径本轮不验。
# 禁用 uiautomator dump（会顶掉无障碍服务）。
import sys, time, subprocess, json
sys.path.insert(0, '/home/caixuf/sam-emu')
from cdp import CDP
ADB = '/home/caixuf/sam-emu/sdk/platform-tools/adb'
SVC = 'top.caixuf.superagent/top.caixuf.superagent.phonecontrol.XiaotaoAccessibilityService'

def sh(cmd):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    out = (r.stdout + r.stderr).strip()
    print('SH', cmd[:110], '->', out[:300], flush=True)
    return out

print('accessibility before:', sh(f"{ADB} -s emulator-5554 shell settings get secure enabled_accessibility_services"))
sh(f"{ADB} -s emulator-5554 shell settings put secure enabled_accessibility_services {SVC}")
sh(f"{ADB} -s emulator-5554 shell settings put secure accessibility_enabled 1")
sh(f"{ADB} -s emulator-5554 shell input keyevent KEYCODE_BACK; {ADB} -s emulator-5554 shell input keyevent KEYCODE_BACK; {ADB} -s emulator-5554 shell input keyevent KEYCODE_HOME")
time.sleep(1)
sh(f"{ADB} -s emulator-5554 forward tcp:9222 localabstract:webview_devtools_remote_0 || true")
sh(f"{ADB} -s emulator-5554 shell monkey -p top.caixuf.superagent -c android.intent.category.LAUNCHER 1")
time.sleep(6)
# webview socket name varies by pid; resolve via /proc/net/unix
unix = sh(f"{ADB} -s emulator-5554 shell cat /proc/net/unix | grep webview_devtools")
sock = unix.split('@')[-1].strip().split()[0] if '@' in unix else ''
print('webview sock:', sock)
if sock:
    sh(f"{ADB} -s emulator-5554 forward tcp:9222 localabstract:{sock}")
time.sleep(2)
c = CDP()
def ev(e):
    r = c.eval(e)
    print('EV', str(r)[:900], flush=True)
    return r

ev("(()=>typeof globalThis.__xiaotaoPhoneControl)()")
ev("(()=>{globalThis.__audit0=__xiaotaoPhoneControl.audit().length;return __audit0})()")
ev("(()=>__xiaotaoPhoneControl.startSession({goal:'emu-reverify-20261223',maxSteps:20,maxMs:180000}))()")
time.sleep(2)
# L1 深链：显示设置（settings tier，无确认）
ev("(()=>__xiaotaoPhoneControl.execute('phone_open_link',{link:'settings_display'}))()")
time.sleep(3)
snap = ev("(()=>__xiaotaoPhoneControl.execute('phone_snapshot',{}).then(r=>({ok:r.ok,error:r.error||null,pkg:r.snapshot&&r.snapshot.package,n:r.snapshot&&r.snapshot.nodes.length,nodes:r.snapshot?r.snapshot.nodes.filter(x=>x.clickable&&(x.text||x.desc)).slice(0,12).map(x=>({id:x.id,t:x.text||x.desc})):[]})))()")
nodes = (snap or {}).get('nodes') or []
target = next((n for n in nodes if 'dark' in n['t'].lower()), None) or (nodes[0] if nodes else None)
print('tap target:', target)
if target:
    # 首次写操作弹悬浮确认（会话确认）：不 await，先扮用户点「同意」
    c.eval(f"(()=>{{globalThis.__tapRes=null;__xiaotaoPhoneControl.execute('phone_tap',{{nodeId:'{target['id']}'}}).then(r=>globalThis.__tapRes={{ok:r.ok,verified:r.verified,error:r.error||null}});return 'pending'}})()", awaitp=False)
    time.sleep(3)
    sh(f"{ADB} -s emulator-5554 exec-out screencap -p > /tmp/phone-confirm.png; ls -l /tmp/phone-confirm.png")
    try:
        from PIL import Image
        im = Image.open('/tmp/phone-confirm.png').convert('RGB')
        w, h = im.size
        px = im.load()
        def isdark(x, y):
            r, g, b = px[x, y]
            return abs(r-31) < 14 and abs(g-36) < 14 and abs(b-48) < 16
        rows = [y for y in range(0, h, 2) if sum(1 for x in range(0, w, 2) if isdark(x, y)) > 150]
        # 取最长连续行段 = 确认框（深色文字行密度远低于整框填充）
        segs = []
        for y in rows:
            if segs and y - segs[-1][-1] <= 4: segs[-1].append(y)
            else: segs.append([y])
        seg = max(segs, key=len)
        cols = [x for x in range(0, w, 2) if isdark(x, seg[len(seg)//2])]
        box = (min(cols), seg[0], max(cols), seg[-1])
        print('confirm box approx:', box, 'screen', im.size)
        # 按钮行在框底：右半区找浅色按钮像素质心（同意在右）
        bx0, by0, bx1, by1 = box
        bw = bx1 - bx0
        btn = [(x, y) for y in range(max(by0, by1-140), by1-8, 2)
               for x in range(int(bx0+bw*0.35), int(bx0+bw*0.78), 2)
               if sum(px[x, y]) > 480]
        cx = sum(p[0] for p in btn)//len(btn); cy = sum(p[1] for p in btn)//len(btn)
        print('agree btn centroid:', cx, cy, 'light px', len(btn))
        sh(f"{ADB} -s emulator-5554 shell input tap {cx} {cy}")
    except Exception as e:
        print('confirm locate failed:', repr(e))
    time.sleep(4)
    ev("(()=>globalThis.__tapRes)()")
for name, args in [('phone_swipe', '{x1:540,y1:1800,x2:540,y2:900}'),
                   ('phone_global', "{action:'back'}")]:
    c.eval(f"(()=>{{globalThis.__r=null;__xiaotaoPhoneControl.execute('{name}',{args}).then(r=>globalThis.__r={{ok:r.ok,verified:r.verified,error:r.error||null}});return 'pending'}})()", awaitp=False)
    for _ in range(15):
        time.sleep(1)
        r = c.eval("(()=>globalThis.__r)()")
        if r: break
    print(name, '->', r, flush=True)
ev("(()=>__xiaotaoPhoneControl.audit().slice(globalThis.__audit0).map(a=>a.action+':'+(a.result||'')))()")
# 急停熔断：之后读屏应拒
ev("(()=>{__xiaotaoPhoneControl.emergencyStop();return 'fused'})()")
time.sleep(1)
ev("(()=>__xiaotaoPhoneControl.execute('phone_snapshot',{}).then(r=>({ok:r.ok,error:r.error||null})))()")
print('foreground:', sh(f"{ADB} -s emulator-5554 shell dumpsys activity activities | grep -m1 topResumedActivity"))
# 恢复现场：无障碍回到本轮开始时的 null
sh(f"{ADB} -s emulator-5554 shell settings put secure enabled_accessibility_services null")
print('accessibility after(restore):', sh(f"{ADB} -s emulator-5554 shell settings get secure enabled_accessibility_services"))
print('DONE')
