#!/usr/bin/env python3
"""工具层模拟器端到端验收（家里 WSL 主机上跑）。

前提：模拟器已装 sam-tool.apk、adb forward 9222、adb reverse 8765。
流程：配模型（若未配）→ 连接页填真主机（127.0.0.1:8765，token 主机
env 注入不打印）→ 聊天派单 → 轮询胶囊 accepted/progress/done 截图。
截图前把 token/key 输入框值抹掉，绝不截到真凭据。
"""
import json, os, subprocess, sys, time

sys.path.insert(0, '/home/caixuf/sam-emu')
from cdp import CDP  # noqa: E402

ADB = '/home/caixuf/sam-emu/sdk/platform-tools/adb'
SHOTS = '/home/caixuf/sam-emu/tool-shots'
os.makedirs(SHOTS, exist_ok=True)


def sh(*args):
    return subprocess.run(args, capture_output=True, text=True).stdout.strip()


def shot(name):
    sh(ADB, 'shell', 'screencap', '-p', '/sdcard/tool-shot.png')
    sh(ADB, 'pull', '/sdcard/tool-shot.png', f'{SHOTS}/{name}.png')
    print('shot', name)


def env_val(path, key):
    for line in open(path):
        line = line.strip()
        if line.startswith(key + '='):
            return line.split('=', 1)[1].strip().strip('"').strip("'")
    return None


c = CDP()


def ev(expr):
    r = c.eval(expr)
    print(str(r)[:400])
    return r


def body():
    return c.eval('document.body.innerText') or ''


def click_text(text, exact=False):
    js = """(()=>{const els=[...document.querySelectorAll('button,a,[role=button]')];
      const el=els.find(e=>%s);
      if(!el) return 'not found: %s';
      el.click(); return 'clicked '+el.textContent.trim().slice(0,40)})()""" % (
        f"e.textContent.trim()==={json.dumps(text)}" if exact
        else f"e.textContent.includes({json.dumps(text)})", text)
    return ev(js)


def set_input(selector, value):
    js = """(()=>{const i=document.querySelector(%s);
      if(!i) return 'input not found '+%s;
      i.focus(); i.value=%s;
      i.dispatchEvent(new Event('input',{bubbles:true}));
      i.dispatchEvent(new Event('change',{bubbles:true}));
      return 'set len='+i.value.length})()""" % (
        json.dumps(selector), json.dumps(selector), json.dumps(value))
    return ev(js)


def mask_secrets():
    ev("""(()=>{for(const i of document.querySelectorAll('input')){
      if(i.type==='password'||/key|token/i.test(i.id+i.name+i.placeholder)) i.value='••••••';
    } return 'masked'})()""")


time.sleep(2)
print('=== home ===')
print(body()[:600])
shot('01-home')

# 1) 模型未配则配（MiniMax 通道 DeepSeek Flash 预设 + CCP key）
if '未填模型' in body():
    click_text('未填模型')
    time.sleep(2)
    ev("""(()=>{const b=document.querySelector('[data-preset-id="minimax-deepseek-flash"]');
      if(!b) return 'preset missing'; b.click(); return 'preset ok'})()""")
    time.sleep(1)
    key = env_val('/home/caixuf/.config/litellm/proxy.env', 'MINIMAX_PLAN_API_KEY')
    assert key and len(key) > 10
    set_input('input[id$="-llm-key"]', key)
    click_text('保存模型配置')
    time.sleep(2)
    mask_secrets()
    shot('02-model-configured')
    click_text('返回')
    time.sleep(1)

# 2) 连接主机：抽屉/入口找「连接主机」
if '连接主机' not in body():
    # 打开左侧抽屉（汉堡/头像按钮兜底点第一个 aria-label 含菜单的）
    ev("""(()=>{const b=[...document.querySelectorAll('button')]
      .find(x=>/菜单|抽屉|更多/.test(x.getAttribute('aria-label')||''));
      if(b){b.click();return 'drawer open'} return 'no drawer btn'})()""")
    time.sleep(1)
click_text('连接主机')
time.sleep(2)
print('=== connect page ===')
print(body()[:900])
# 手动填写展开
click_text('手动')
time.sleep(1)
inputs = ev("""(()=>[...document.querySelectorAll('input')].map(i=>
  i.id+'|'+i.type+'|'+(i.placeholder||'')).join('\\n'))()""")
print('inputs:', inputs)
token = env_val('/home/caixuf/.config/superagent/workbench/workbench.env',
                'SUPER_AGENT_WORKBENCH_TOKEN')
assert token and len(token) > 10
# 按 placeholder/类型定位：地址框填 base，password 框填 token
ev("""(()=>{const ins=[...document.querySelectorAll('input')];
  const addr=ins.find(i=>/地址|http|主机|URL/i.test(i.placeholder+i.id));
  if(addr){addr.focus();addr.value='http://127.0.0.1:8765';
    addr.dispatchEvent(new Event('input',{bubbles:true}));
    addr.dispatchEvent(new Event('change',{bubbles:true}));}
  return 'addr '+(addr?addr.id:'missing')})()""")
ev("""(()=>{const ins=[...document.querySelectorAll('input')];
  const tk=ins.find(i=>i.type==='password'||/token|令牌/i.test(i.placeholder+i.id));
  if(tk){tk.focus();tk.value=%s;
    tk.dispatchEvent(new Event('input',{bubbles:true}));
    tk.dispatchEvent(new Event('change',{bubbles:true}));}
  return 'token '+(tk?tk.id+' len='+tk.value.length:'missing')})()"""
   % json.dumps(token))
time.sleep(0.5)
for label in ('保存并连接', '保存', '连接', '测试连接'):
    if 'clicked' in str(click_text(label)):
        break
time.sleep(4)
print('=== after connect ===')
print(body()[:900])
mask_secrets()
shot('03-connected')

# 3) 回聊天派单
click_text('返回')
time.sleep(1)
# composer 输入框
ev("""(()=>{const t=document.querySelector('textarea')||
  document.querySelector('input[type=text]');
  if(!t) return 'composer missing';
  t.focus(); t.value='帮我派给后台办一件事：只回复「工具层模拟器联调成功」四个字加成功，不要动任何文件、不要跑命令。';
  t.dispatchEvent(new Event('input',{bubbles:true}));
  return 'typed'})()""")
time.sleep(0.5)
sent = ev("""(()=>{const b=[...document.querySelectorAll('button')]
  .find(x=>/发送/.test(x.getAttribute('aria-label')||'')||x.textContent.trim()==='发送');
  if(!b) return 'send missing'; b.click(); return 'sent'})()""")
print(sent)

seen = set()
deadline = time.time() + 240
while time.time() < deadline:
    time.sleep(4)
    text = body()
    for mark, name in (('在处理', '04-accepted'), ('排队中', '04-queued'),
                       ('搞定啦', '05-done'), ('卡住了', '05-failed'),
                       ('状态未明', '05-unknown')):
        if mark in text and name not in seen:
            seen.add(name)
            print('mark', mark)
            shot(name)
    if '搞定啦' in text or '卡住了' in text or '状态未明' in text:
        break
print('=== final chat tail ===')
print(body()[-1500:])
shot('06-final')
print('SEEN', sorted(seen))
