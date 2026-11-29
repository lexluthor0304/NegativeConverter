# python3 -I rv.py rect.png out.png edge x0mm x1mm [scale=1] [neg]
# A rebate of a rectified strip, from 0.6 mm outside the film edge to 5.4 mm in (past the holes),
# with a mm grid: thin lines every 0.5 mm across, every 1 mm along (labelled every 5), hole left edges
# in green, the hole-derived film edge in red. A bottom rebate keeps the film edge at the bottom.
import sys, json
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
f, out, edge, x0, x1 = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4]), float(sys.argv[5])
sc = float(sys.argv[6]) if len(sys.argv) > 6 else 1.0
neg = len(sys.argv) > 7 and sys.argv[7] == 'neg'
info = json.load(open(f + '.json')); P = info['ppmm']; M = info['margin']; FW = 34.98
im = Image.open(f).convert('RGB')
if neg: im = ImageOps.autocontrast(ImageOps.invert(im), cutoff=0.5)
if edge == 'top': ya, yb = M - 0.6, M + 5.4
else: ya, yb = M + FW - 5.4, M + FW + 0.6
c = im.crop((int(x0 * P), int(ya * P), int(x1 * P), int(yb * P)))
c = c.resize((int(c.width * sc), int(c.height * sc)), Image.LANCZOS)
d = ImageDraw.Draw(c); font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 11)
q = P * sc
def X(mm): return (mm - x0) * q
def Y(mm_from_edge):
    return ((M + mm_from_edge) - ya) * q if edge == 'top' else ((M + FW - mm_from_edge) - ya) * q
for k in range(0, 11):
    v = k * 0.5
    y = Y(v); d.line([(0, y), (c.width, y)], fill=(255, 0, 0) if k == 0 else ((0, 170, 255) if k % 2 == 0 else (120, 200, 255)), width=1)
    if k % 2 == 0: d.text((2, y - 12 if edge == 'bottom' else y + 1), f'{v:g}', fill=(0, 120, 255), font=font)
for mm in range(int(np.ceil(x0)), int(x1) + 1):
    x = X(mm)
    d.line([(x, Y(-0.6)), (x, Y(-0.4))], fill=(255, 0, 255)); d.line([(x, Y(2.0)), (x, Y(2.15))], fill=(255, 0, 255))
    if mm % 5 == 0: d.text((x + 1, Y(-0.55) if edge == 'top' else Y(-0.05)), str(mm), fill=(255, 0, 255), font=font)
for hc in info['hole_centre_x_mm']:
    x = X(hc - 0.99)
    if 0 <= x <= c.width: d.line([(x, Y(2.0)), (x, Y(5.4))], fill=(0, 220, 0))
c.save(out); print(out, c.size)
