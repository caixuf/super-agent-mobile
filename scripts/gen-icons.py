#!/usr/bin/env python3
"""小桃 App 图标生成（v1.1）：设计稿三款裁切 + 低调纯色程序生成。

源图：~/workspace/imagine_media/media-generation-app-0-01b23720-...webp
（左=小桃粉白默认 / 中=御姐金线 / 右=极简爱心；低调纯色无设计稿，
粉白渐变+淡爱心程序绘制）。产物：
- android mipmap 各密度 ic_launcher[_yujie|_heart|_plain][_round|_foreground]
- mipmap-anydpi-v26 adaptive icon xml（前景图 + 背景色）
- drawable*/splash.png 粉白底 + 小桃图标居中
- assets/icons/*.png 设置页预览（256px）
重跑：python3 scripts/gen-icons.py（需 Pillow）
"""
import math
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), '..')
SRC = os.path.expanduser(
    '~/workspace/imagine_media/'
    'media-generation-app-0-01b23720-4b15-471d-ae48-1b13cd79a649.webp')
RES = os.path.join(ROOT, 'android/app/src/main/res')

# 设计稿 1600x1600，三图标中心与边长（像素实测边缘）
CROPS = {
    '': (305, 800, 452),        # 小桃粉白（默认 ic_launcher）
    '_yujie': (800, 800, 448),  # 御姐金线
    '_heart': (1297, 800, 452),  # 极简爱心
}
BG = {'': '#FCE7EF', '_yujie': '#3D0A16', '_heart': '#101014', '_plain': '#F9E3EC'}
DENSITIES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}


def plain_icon(size=512):
    """低调纯色：粉白渐变 + 中央淡粉爱心，无人物无文字。"""
    img = Image.new('RGB', (size, size))
    top, bottom = (253, 240, 245), (246, 205, 220)
    px = img.load()
    for y in range(size):
        t = y / size
        c = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        for x in range(size):
            px[x, y] = c
    d = ImageDraw.Draw(img, 'RGBA')
    cx, cy, s = size / 2, size * 0.54, size * 0.30
    pts = []
    for i in range(200):
        t = i / 200 * 2 * math.pi
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x / 17 * s, cy - y / 17 * s))
    d.polygon(pts, fill=(244, 143, 177, 150))
    return img


def round_mask(img):
    size = img.size[0]
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size, size), fill=255)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main():
    src = Image.open(SRC).convert('RGB')
    icons = {}
    for suffix, (cx, cy, side) in CROPS.items():
        box = (cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2)
        icons[suffix] = src.crop(box).resize((512, 512), Image.LANCZOS)
    icons['_plain'] = plain_icon(512)

    for suffix, icon in icons.items():
        for density, px in DENSITIES.items():
            d = os.path.join(RES, f'mipmap-{density}')
            os.makedirs(d, exist_ok=True)
            icon.resize((px, px), Image.LANCZOS).save(
                os.path.join(d, f'ic_launcher{suffix}.png'))
            round_mask(icon.resize((px, px), Image.LANCZOS)).save(
                os.path.join(d, f'ic_launcher{suffix}_round.png'))
            fg = round(px * 108 / 48)
            icon.resize((fg, fg), Image.LANCZOS).save(
                os.path.join(d, f'ic_launcher{suffix}_foreground.png'))
        anydpi = os.path.join(RES, 'mipmap-anydpi-v26')
        os.makedirs(anydpi, exist_ok=True)
        for name in (f'ic_launcher{suffix}', f'ic_launcher{suffix}_round'):
            with open(os.path.join(anydpi, f'{name}.xml'), 'w') as f:
                f.write('<?xml version="1.0" encoding="utf-8"?>\n'
                        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                        f'    <background android:drawable="@color/ic_launcher{suffix}_background"/>\n'
                        f'    <foreground android:drawable="@mipmap/ic_launcher{suffix}_foreground"/>\n'
                        '</adaptive-icon>\n')
        # 设置页预览
        prev = os.path.join(ROOT, 'assets/icons')
        os.makedirs(prev, exist_ok=True)
        label = suffix.lstrip('_') or 'xiaotao'
        icon.resize((256, 256), Image.LANCZOS).save(os.path.join(prev, f'{label}.png'))

    with open(os.path.join(RES, 'values/ic_launcher_background.xml'), 'w') as f:
        f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n')
        for suffix, color in BG.items():
            f.write(f'    <color name="ic_launcher{suffix}_background">{color}</color>\n')
        f.write('</resources>\n')

    # splash：粉白底 + 小桃图标居中（圆角裁切）
    splash_sizes = {
        'drawable': (480, 320),
        'drawable-port-mdpi': (320, 480), 'drawable-port-hdpi': (480, 800),
        'drawable-port-xhdpi': (720, 1280), 'drawable-port-xxhdpi': (960, 1600),
        'drawable-port-xxxhdpi': (1280, 1920),
        'drawable-land-mdpi': (480, 320), 'drawable-land-hdpi': (800, 480),
        'drawable-land-xhdpi': (1280, 720), 'drawable-land-xxhdpi': (1600, 960),
        'drawable-land-xxxhdpi': (1920, 1280),
    }
    icon = icons['']
    for folder, (w, h) in splash_sizes.items():
        img = Image.new('RGB', (w, h), (253, 240, 245))
        side = int(min(w, h) * 0.42)
        tile = icon.resize((side, side), Image.LANCZOS)
        mask = Image.new('L', (side, side), 0)
        ImageDraw.Draw(mask).rounded_rectangle(
            (0, 0, side, side), radius=int(side * 0.22), fill=255)
        img.paste(tile, ((w - side) // 2, (h - side) // 2), mask)
        d = os.path.join(RES, folder)
        os.makedirs(d, exist_ok=True)
        img.save(os.path.join(d, 'splash.png'))
    print('icons ok:', ', '.join(k or 'xiaotao' for k in icons))


if __name__ == '__main__':
    main()
