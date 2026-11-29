# python3 -I grid.py img out.png [maxdim=1000] [crop x,y,w,h] [step]
# Downsized view with a labelled grid in the ORIGINAL image's pixel coordinates.
import sys
from PIL import Image, ImageDraw, ImageFont
img, out = sys.argv[1], sys.argv[2]
maxdim = int(sys.argv[3]) if len(sys.argv) > 3 else 1000
im = Image.open(img).convert('RGB')
ox = oy = 0
if len(sys.argv) > 4 and sys.argv[4] != '-':
    x, y, w, h = map(int, sys.argv[4].split(','))
    im = im.crop((x, y, x + w, y + h)); ox, oy = x, y
s = min(1.0, maxdim / max(im.size))
v = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.LANCZOS)
d = ImageDraw.Draw(v)
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 11)
step = int(sys.argv[5]) if len(sys.argv) > 5 else max(50, int(round(max(im.size) / 10 / 50)) * 50)
for X in range((ox // step) * step, ox + im.width + 1, step):
    if X < ox: continue
    x = (X - ox) * s; d.line([(x, 0), (x, v.height)], fill=(255, 0, 0)); d.text((x + 2, 2), str(X), fill=(255, 0, 0), font=font)
for Y in range((oy // step) * step, oy + im.height + 1, step):
    if Y < oy: continue
    y = (Y - oy) * s; d.line([(0, y), (v.width, y)], fill=(0, 160, 255)); d.text((2, y + 2), str(Y), fill=(0, 160, 255), font=font)
v.save(out); print(out, v.size, 'scale', round(s, 4))
