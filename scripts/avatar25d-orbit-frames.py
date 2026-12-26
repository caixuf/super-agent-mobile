#!/usr/bin/env python3
"""环绕视频抽帧入包：360° 回环视频 -> assets/avatar25d/<persona>/orbit/frame-NNN.webp

用法: python3 scripts/avatar25d-orbit-frames.py <video.mp4> <persona> [frames=72]
口径（糖糖 2026-12-26 实测钉死）:
- 帧画布对齐既有视角资产 880x1184（热区表/表情图坐标系），人物头顶/脚底
  按 view-front 包围盒对齐：视频 720x1280 人物 y 35..1261 -> 资产 y 88..1155，
  等比缩放 0.8703 后背景渐变补画布（纯色 pad 留接缝、边缘延展在手臂贴边时拉横纹）。
- 视频转向与方位角约定相反（视频先露右侧面，方位 90° 是左侧面），
  帧按方位角编号：frame-000=0°正面，018=90°左侧，036=180°背面，054=270°右侧。
- 视频转速不均匀：正面/背面停顿、侧面在 t=2.0/5.25s、约 6.9s 转完回正面
  停顿到 8s。THETA_T 是轮廓宽度椭圆模型实测的转角-时间曲线（±10°），
  按目标方位角反查源帧重采样到均匀 5° 网格，拖动才匀速、热区才对得上。
  其它形象视频若同流水线可复用，构图/时序不同先重测曲线与包围盒。
- webp q75：72 帧约 1.2MB（880x1184）。
"""
import subprocess, sys, tempfile, os, json
from PIL import Image
import numpy as np

video, persona = sys.argv[1], sys.argv[2]
count = int(sys.argv[3]) if len(sys.argv) > 3 else 72
out_dir = os.path.join('assets/avatar25d', persona, 'orbit')
os.makedirs(out_dir, exist_ok=True)
SRC_TOP, SRC_BOT, DST_TOP, DST_BOT = 35, 1261, 88, 1155
scale = (DST_BOT - DST_TOP) / (SRC_BOT - SRC_TOP)
# 实测转角曲线 (t秒, 视频转角deg)：0=正面 90=右侧面 180=背面 270=左侧面
THETA_T = [(0,0),(0.5,0),(0.625,10),(0.75,20),(0.875,30),(1.0,38),(1.125,47),
 (1.25,56),(1.375,59),(1.5,63),(1.625,69),(1.75,80),(1.875,86),(2.0,90),
 (2.125,97),(2.25,104),(2.375,108),(2.5,112),(2.625,122),(2.75,132),
 (2.875,145),(3.0,156),(3.125,167),(3.25,180),(3.5,180),(3.625,189),
 (3.75,193),(3.875,197),(4.0,206),(4.125,214),(4.25,226),(4.375,237),
 (4.5,248),(4.625,252),(4.75,257),(4.875,259),(5.0,261),(5.125,262),
 (5.25,270),(5.375,279),(5.5,291),(5.625,302),(5.75,311),(5.875,315),
 (6.0,316),(6.25,320),(6.375,328),(6.5,335),(6.625,347),(6.75,350),
 (6.875,358),(7.0,360),(8.0,360)]
# 去重转角取中位时刻（停顿段）
by_theta = {}
for t, th in THETA_T: by_theta.setdefault(th, []).append(t)
thetas = sorted(by_theta)
times = [sorted(by_theta[th])[len(by_theta[th]) // 2] for th in thetas]
probe = json.loads(subprocess.run(
    ['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
     'stream=avg_frame_rate', '-of', 'json', video],
    capture_output=True, text=True, check=True).stdout)
num, den = probe['streams'][0]['avg_frame_rate'].split('/')
fps = float(num) / float(den)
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
        def edge_colors(col):
            c = arr[:, col, :].copy()
            med = np.stack([np.median(c[max(0, i-25):i+26], axis=0)
                            for i in range(len(c))])
            bad = np.abs(c - med).sum(1) > 25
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
        canvas[oy:oy+h, ox:ox+w] = arr
        padded = canvas.astype('uint8')
        path = os.path.join(out_dir, f'frame-{j:03d}.webp')
        Image.fromarray(padded).save(path, 'WEBP', quality=75, method=6)
        total += os.path.getsize(path)
print(f'{persona} orbit: {count} frames -> {out_dir} total {total}B avg {total//count}B/frame')
