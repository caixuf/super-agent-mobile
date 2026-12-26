#!/usr/bin/env python3
"""环绕视频抽帧入包：360° 回环视频 -> assets/avatar25d/<persona>/orbit/frame-NNN.webp

用法: python3 scripts/avatar25d-orbit-frames.py <video.mp4> <persona> [frames=72]
口径（糖糖 2026-12-26 实测钉死，六形象同日泛化）:
- 帧画布对齐既有视角资产 880x1184（热区表/表情图坐标系），人物头顶/脚底
  对齐资产 y 88..1155，等比缩放后背景渐变补画布（纯色 pad 留接缝、
  边缘延展在手臂贴边时拉横纹）。源包围盒逐视频自动测（首段帧人物
  非背景像素行范围中位），糖糖沿用实测值 35..1261。
- 视频转向与方位角约定相反（视频先露右侧面，方位 90° 是左侧面），
  帧按方位角编号：frame-000=0°正面，018=90°左侧，036=180°背面，054=270°右侧。
- 视频转速不均匀，按实测转角曲线重采样到均匀 5° 网格，拖动才匀速、
  热区才对得上。糖糖用轮廓宽度椭圆模型实测曲线 THETA_T（±10°）；
  其它形象自动测：上半身轮廓宽度椭圆反演 + 侧/背/侧/回正地标
  分段线性混合，单调化后反查源帧。地标与曲线打印出来供目视核对，
  构图/时序离谱时先看打印值再决定是否手调。
- webp q75：72 帧约 1.2MB（880x1184）。
"""
import subprocess, sys, tempfile, os, json
from PIL import Image
import numpy as np

video, persona = sys.argv[1], sys.argv[2]
count = int(sys.argv[3]) if len(sys.argv) > 3 else 72
out_dir = os.path.join('assets/avatar25d', persona, 'orbit')
os.makedirs(out_dir, exist_ok=True)
DST_TOP, DST_BOT = 88, 1155
# 糖糖实测转角曲线 (t秒, 视频转角deg)：0=正面 90=右侧面 180=背面 270=左侧面
THETA_T = [(0,0),(0.5,0),(0.625,10),(0.75,20),(0.875,30),(1.0,38),(1.125,47),
 (1.25,56),(1.375,59),(1.5,63),(1.625,69),(1.75,80),(1.875,86),(2.0,90),
 (2.125,97),(2.25,104),(2.375,108),(2.5,112),(2.625,122),(2.75,132),
 (2.875,145),(3.0,156),(3.125,167),(3.25,180),(3.5,180),(3.625,189),
 (3.75,193),(3.875,197),(4.0,206),(4.125,214),(4.25,226),(4.375,237),
 (4.5,248),(4.625,252),(4.75,257),(4.875,259),(5.0,261),(5.125,262),
 (5.25,270),(5.375,279),(5.5,291),(5.625,302),(5.75,311),(5.875,315),
 (6.0,316),(6.25,320),(6.375,328),(6.5,335),(6.625,347),(6.75,350),
 (6.875,358),(7.0,360),(8.0,360)]

probe = json.loads(subprocess.run(
    ['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
     'stream=width,height,avg_frame_rate', '-of', 'json', video],
    capture_output=True, text=True, check=True).stdout)['streams'][0]
SRC_W, SRC_H = probe['width'], probe['height']
num, den = probe['avg_frame_rate'].split('/')
fps = float(num) / float(den)

def analyze():
    """小图全帧扫描：上半身轮廓宽度曲线 + 人物包围盒（源像素坐标）。"""
    w2, h2 = 360, round(SRC_H * 360 / SRC_W / 2) * 2
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', video, '-vf',
                          'scale=360:-2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                         stdout=subprocess.PIPE)
    widths, tops, bots = [], [], []
    while True:
        buf = p.stdout.read(w2 * h2 * 3)
        if len(buf) < w2 * h2 * 3:
            break
        a = np.frombuffer(buf, dtype=np.uint8).reshape(h2, w2, 3).astype(int)
        bg = np.median(np.concatenate(
            [a[:8, :8].reshape(-1, 3), a[:8, -8:].reshape(-1, 3)]), axis=0)
        mask = np.abs(a - bg).sum(2) > 60
        band = mask[int(h2 * .08):int(h2 * .38)]
        cols = np.where(band.sum(0) > 4)[0]
        widths.append(cols.max() - cols.min() if len(cols) else 0)
        rows = np.where(mask.sum(1) > 4)[0]
        if len(rows):
            tops.append(rows.min() * SRC_H / h2)
            bots.append(rows.max() * SRC_H / h2)
    p.wait()
    return np.array(widths, float), float(np.median(tops)), float(np.median(bots))

def theta_curve(widths):
    """宽度椭圆反演 + 地标分段线性混合 -> (times, thetas) 单调曲线。"""
    n = len(widths)
    t = np.arange(n) / fps
    pad = np.pad(widths, 3, mode='edge')
    w = np.convolve(pad, np.ones(7) / 7, mode='valid')
    def arg_extreme(lo, hi, fn):
        seg = w[int(lo * fps):int(hi * fps)]
        return (int(fn(seg)) + int(lo * fps)) / fps
    t_s1 = arg_extreme(1.5, 2.3, np.argmin)  # 先验窗：同流水线侧/背/侧约 1.9/3.5/5.5s
    t_b = arg_extreme(3.1, 4.0, np.argmax)
    t_s2 = arg_extreme(5.0, 6.1, np.argmin)
    tail = w[int((t_s2 + 0.5) * fps):int(7.9 * fps)]
    hit = np.where(tail >= 0.97 * tail.max())[0]
    t_f = (int(hit[0]) + int((t_s2 + 0.5) * fps)) / fps if len(hit) else 7.0
    marks = [(0.0, 0), (t_s1, 90), (t_b, 180), (t_s2, 270), (t_f, 360)]
    print(f'{persona} landmarks t: side1={t_s1:.2f} back={t_b:.2f} '
          f'side2={t_s2:.2f} front={t_f:.2f}')
    w_at = lambda tt: float(np.interp(tt, t, w))
    w_fb = [w_at(0.3), w_at(t_s1), w_at(t_b), w_at(t_s2), w_at(t_f)]
    theta = np.zeros(n)
    for q in range(4):
        (t0, th0), (t1, th1) = marks[q], marks[q + 1]
        sel = (t >= t0) & (t <= t1)
        wa, wb = w_fb[q], w_fb[q + 1]
        w_side, w_wide = min(wa, wb), max(wa, wb)
        c2 = np.clip((w[sel] ** 2 - w_side ** 2) /
                     max(w_wide ** 2 - w_side ** 2, 1), 0, 1)
        phi = np.degrees(np.arccos(np.sqrt(c2)))  # 0=正/背面 90=侧面
        ell = [phi, 180 - phi, 180 + phi, 360 - phi][q]
        lin = th0 + (th1 - th0) * (t[sel] - t0) / max(t1 - t0, 1e-6)
        theta[sel] = 0.35 * ell + 0.65 * lin  # 宽度前期掉太快，椭圆只作修正
    theta[t > t_f] = 360
    theta = np.maximum.accumulate(theta)
    print(f'{persona} theta@0.5s:', ' '.join(
        f'{np.interp(tt, t, theta):.0f}' for tt in np.arange(0, 8.01, 0.5)))
    # 去重转角取中位时刻（停顿段）
    by_theta = {}
    for tt, th in zip(t, theta):
        by_theta.setdefault(round(float(th), 1), []).append(float(tt))
    thetas = sorted(by_theta)
    times = [sorted(by_theta[th])[len(by_theta[th]) // 2] for th in thetas]
    return times, thetas

if persona == 'tangtang':
    SRC_TOP, SRC_BOT = 35, 1261
    by_theta = {}
    for t, th in THETA_T:
        by_theta.setdefault(th, []).append(t)
    thetas = sorted(by_theta)
    times = [sorted(by_theta[th])[len(by_theta[th]) // 2] for th in thetas]
else:
    widths, SRC_TOP, SRC_BOT = analyze()
    print(f'{persona} src bbox y {SRC_TOP:.0f}..{SRC_BOT:.0f} of {SRC_H}')
    times, thetas = theta_curve(widths)
scale = (DST_BOT - DST_TOP) / (SRC_BOT - SRC_TOP)
# 目标方位角 -> 视频转角（反向）-> 源帧号；0° 用首帧（与表情图对齐验过）
src_frames = []
for j in range(count):
    azimuth = j * 360 / count
    theta = (360 - azimuth) % 360
    t = float(np.interp(theta, thetas, times)) if azimuth else 0.0
    src_frames.append(round(t * fps))
print('src frames:', src_frames)
with tempfile.TemporaryDirectory() as tmp:
    select = '+'.join(f'eq(n\\,{n})' for n in sorted(set(src_frames)))
    subprocess.run(['ffmpeg', '-v', 'error', '-i', video, '-vf',
                    f"select='{select}'", '-fps_mode', 'passthrough',
                    os.path.join(tmp, 's%03d.png')], check=True)
    by_src = {n: os.path.join(tmp, f's{i+1:03d}.png')
              for i, n in enumerate(sorted(set(src_frames)))}
    total = 0
    for j, n in enumerate(src_frames):
        im = Image.open(by_src[n]).convert('RGB')
        w, h = round(im.width * scale), round(im.height * scale)
        im = im.resize((w, h), Image.LANCZOS)
        ox, oy = (880 - w) // 2, round(DST_TOP - SRC_TOP * scale)
        # 补画布用背景渐变而非边缘延展：手臂贴源帧边缘时延展会拉出皮肤色横纹。
        # 左右背景色逐行采样，贴边手臂行用垂直中值滤波剔除后插值。
        arr = np.asarray(im).astype(float)
        bg = np.median(np.concatenate(
            [arr[:8, :8].reshape(-1, 3), arr[:8, -8:].reshape(-1, 3)]), axis=0)
        def edge_colors(col):
            c = arr[:, col, :].copy()
            med = np.stack([np.median(c[max(0, i-25):i+26], axis=0)
                            for i in range(len(c))])
            # 裙摆/尾巴贴边行：与背景差太远或偏离垂直中值都算坏行，插值剔除，
            # 否则延展成黑横条（夜魅实测）。
            bad = (np.abs(c - med).sum(1) > 25) | (np.abs(c - bg).sum(1) > 90)
            good = ~bad
            for ch in range(3):
                c[bad, ch] = np.interp(np.where(bad)[0], np.where(good)[0], c[good, ch])
            return c
        left, right = edge_colors(2), edge_colors(w - 3)
        canvas = np.zeros((1184, 880, 3))
        for y in range(1184):
            sy = min(max(y - oy, 0), h - 1)
            grad = np.linspace(0, 1, 880)[:, None]
            canvas[y] = left[sy] * (1 - grad) + right[sy] * grad
        # 缩放后可能超出画布（窄源放大/人物贴边）：裁剪粘贴防越界
        x0, y0 = max(ox, 0), max(oy, 0)
        x1, y1 = min(ox + w, 880), min(oy + h, 1184)
        canvas[y0:y1, x0:x1] = arr[y0-oy:y1-oy, x0-ox:x1-ox]
        padded = canvas.astype('uint8')
        path = os.path.join(out_dir, f'frame-{j:03d}.webp')
        Image.fromarray(padded).save(path, 'WEBP', quality=75, method=6)
        total += os.path.getsize(path)
print(f'{persona} orbit: {count} frames -> {out_dir} total {total}B avg {total//count}B/frame')
