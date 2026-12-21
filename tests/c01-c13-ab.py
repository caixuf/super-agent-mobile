#!/usr/bin/env python3
"""C01/C13 AB 并排图：A=设计稿手机屏裁切，B=token 真渲染样张。
运行：python3 tests/c01-c13-ab.py（先跑 c01-c13-shots.mjs）
产物：report/polish-fe/c01-c13/ab-{xiaotao,nova}.png
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "report/polish-fe/c01-c13"
DESIGN = ROOT / "../../imagine_media"
FONT = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"

# 设计稿中手机屏的裁切框（像素，人工对位）
CASES = [
    ("xiaotao", "media-generation-app-ui-bot-0-994aba1b-ef7e-4b64-9f9c-870bbe33dac8.webp",
     (369, 85, 730, 1183), "A 设计稿 · 小桃粉白", "B token 样张 · 小桃"),
    ("nova", "media-generation-super-agent-app-ui-bot-0-ce86386b-d00f-4936-b82c-1f83dd384c78.webp",
     (295, 180, 855, 1785), "A 设计稿 · 深空 Nova", "B token 样张 · Nova"),
]
H = 1400          # 并排图统一高度
LABEL_H = 56
GAP = 24
BG = (24, 24, 28)
FG = (245, 245, 245)


def fit(img: Image.Image, h: int) -> Image.Image:
    w = round(img.width * h / img.height)
    return img.resize((w, h), Image.LANCZOS)


for theme, design_name, box, label_a, label_b in CASES:
    a = fit(Image.open(DESIGN / design_name).convert("RGB").crop(box), H)
    b = fit(Image.open(OUT / f"{theme}-specimen-430x932.png").convert("RGB"), H)
    canvas = Image.new("RGB", (a.width + b.width + GAP * 3, H + LABEL_H + GAP), BG)
    canvas.paste(a, (GAP, LABEL_H))
    canvas.paste(b, (GAP * 2 + a.width, LABEL_H))
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.truetype(FONT, 30)
    draw.text((GAP, 10), label_a, font=font, fill=FG)
    draw.text((GAP * 2 + a.width, 10), label_b, font=font, fill=FG)
    out = OUT / f"ab-{theme}.png"
    canvas.save(out)
    print("ab", out.name, canvas.size)
