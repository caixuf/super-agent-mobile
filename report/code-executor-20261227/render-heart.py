#!/usr/bin/env python3
"""证据图渲染：回放 code-executor 真跑 HEART_CODE 记录的绘图命令。
Node 无 canvas，真机走 WebView canvas 回放同一批命令出 PNG；
这里用 PIL 近似回放（渐变按竖直方向、阴影忽略），只作视觉证据。
用法: node 导出命令 JSON 后 python3 render-heart.py commands.json heart.png
"""
import json, math, sys
from PIL import Image, ImageDraw

W = H = 720
SS = 2  # 超采样抗锯齿
cmds = json.load(open(sys.argv[1]))
img = Image.new('RGB', (W*SS, H*SS), 'white')
d = ImageDraw.Draw(img, 'RGBA')
grads, state, path = {}, {'fillStyle': '#000'}, []
cur = (0, 0)

def parse_color(c):
    if isinstance(c, dict): return c
    c = str(c)
    if c.startswith('#'):
        h = c[1:]
        if len(h) == 3: h = ''.join(ch*2 for ch in h)
        return tuple(int(h[i:i+2], 16) for i in (0, 2, 4)) + (255,)
    if c.startswith('rgba'):
        p = [float(x) for x in c[5:-1].split(',')]
        return (int(p[0]), int(p[1]), int(p[2]), int(p[3]*255))
    return (0, 0, 0, 255)

def gradient_fill(mask, grad):
    """竖直渐变填充 mask 区域"""
    y0, y1 = grad['args'][1]*SS, grad['args'][3]*SS
    stops = sorted(grad['stops'])
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    for y in range(img.height):
        t = 0 if y1 == y0 else max(0.0, min(1.0, (y-y0)/(y1-y0)))
        for (o1, c1), (o2, c2) in zip(stops, stops[1:]):
            if o1 <= t <= o2:
                f = 0 if o2 == o1 else (t-o1)/(o2-o1)
                col = tuple(int(a+(b-a)*f) for a, b in zip(parse_color(c1), parse_color(c2)))
                break
        else:
            col = parse_color(stops[-1][1])
        ld.line([(0, y), (img.width, y)], fill=col)
    img.paste(Image.composite(layer, img.convert('RGBA'), mask).convert('RGB'), (0, 0))

def fill_path():
    if len(path) < 3: return
    pts = [(x*SS, y*SS) for x, y in path]
    style = state.get('fillStyle')
    if isinstance(style, dict) and '__grad' in style:
        mask = Image.new('L', img.size, 0)
        ImageDraw.Draw(mask).polygon(pts, fill=255)
        gradient_fill(mask, grads[style['__grad']])
    else:
        d.polygon(pts, fill=parse_color(style))

def bezier(p0, p1, p2, p3, n=60):
    for i in range(1, n+1):
        t = i/n; u = 1-t
        yield (u**3*p0[0]+3*u*u*t*p1[0]+3*u*t*t*p2[0]+t**3*p3[0],
               u**3*p0[1]+3*u*u*t*p1[1]+3*u*t*t*p2[1]+t**3*p3[1])

for c in cmds:
    op = c['op']
    if op == 'gradient':
        grads[c['id']] = {'args': c['args'], 'stops': []}
    elif op == 'colorStop':
        grads[c['id']]['stops'].append((c['args'][0], c['args'][1]))
    elif op == 'set':
        state[c['name']] = c['value']
    elif op == 'call':
        name, a = c['name'], c['args']
        if name == 'fillRect':
            style = state.get('fillStyle')
            if isinstance(style, dict) and '__grad' in style:
                mask = Image.new('L', img.size, 0)
                ImageDraw.Draw(mask).rectangle(
                    [a[0]*SS, a[1]*SS, (a[0]+a[2])*SS, (a[1]+a[3])*SS], fill=255)
                gradient_fill(mask, grads[style['__grad']])
                d = ImageDraw.Draw(img, 'RGBA')
            else:
                d.rectangle([a[0]*SS, a[1]*SS, (a[0]+a[2])*SS, (a[1]+a[3])*SS],
                            fill=parse_color(style))
        elif name == 'beginPath': path = []
        elif name == 'moveTo': cur = (a[0], a[1]); path.append(cur)
        elif name == 'lineTo': cur = (a[0], a[1]); path.append(cur)
        elif name == 'bezierCurveTo':
            path.extend(bezier(cur, (a[0], a[1]), (a[2], a[3]), (a[4], a[5])))
            cur = (a[4], a[5])
        elif name == 'ellipse':
            cx, cy, rx, ry, rot = a[:5]
            pts = []
            for i in range(61):
                t = a[5] + (a[6]-a[5])*i/60
                x, y = rx*math.cos(t), ry*math.sin(t)
                pts.append((cx + x*math.cos(rot)-y*math.sin(rot),
                            cy + x*math.sin(rot)+y*math.cos(rot)))
            path = pts
        elif name == 'arc':
            cx, cy, r = a[:3]
            path = [(cx+r*math.cos(a[3]+(a[4]-a[3])*i/40),
                     cy+r*math.sin(a[3]+(a[4]-a[3])*i/40)) for i in range(41)]
        elif name == 'fill':
            fill_path(); d = ImageDraw.Draw(img, 'RGBA')
        elif name == 'closePath':
            if path: path.append(path[0])

img = img.resize((W, H), Image.LANCZOS)
img.save(sys.argv[2])
print('saved', sys.argv[2], img.size)
