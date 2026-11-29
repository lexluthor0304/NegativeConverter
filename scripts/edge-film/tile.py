# python3 -I tile.py out.png set stroke digitWidth capFrom capTo scale spec... ; spec = rect.png:edge:ink:x0:x1:char:label
# Film glyph (0-2.1 mm from the film edge) above ours (the style's band, same mm scale), aligned on the film's left ink.
import sys, json, subprocess, tempfile, os, numpy as np, cv2
HERE = os.path.dirname(os.path.abspath(__file__))
TMP = os.path.join(tempfile.mkdtemp(), 'g.pgm')
from PIL import Image, ImageDraw, ImageFont
out, gset, stroke, dw, c0, c1, sc = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5]), float(sys.argv[6]), float(sys.argv[7])
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 14)
adv0 = 0.9
tiles = []
for spec in sys.argv[8:]:
    f, edge, ink, x0, x1, ch, label = spec.split(':'); x0, x1 = float(x0), float(x1)
    info = json.load(open(f + '.json')); P = info['ppmm']; M = info['margin']; FW = 34.98
    a = cv2.imread(f, cv2.IMREAD_GRAYSCALE)
    if edge == 'bottom': a = a[::-1, :]
    if ink == 'bright': a = 255 - a
    e0 = int(M * P); H = int(2.1 * P)
    crop = a[e0:e0 + H, int(x0 * P):int(x1 * P)].astype(np.float32)
    base = np.percentile(crop, 85); dk = np.percentile(crop, 1)
    m = crop < (base + dk) / 2
    cols = np.where(m[int(0.1 * P):int(1.95 * P)].mean(axis=0) > 0.02)[0]; rows = np.where(m.mean(axis=1) > 0.03)[0]
    lx = cols[0] if len(cols) else 0
    film = 255 - np.clip((crop - dk) / max(1, base - dk) * 255, 0, 255)  # ink white
    cap = (c1 - c0) * P
    ws = dw / adv0 if ch.isdigit() else dw
    subprocess.run(['node', os.path.join(HERE, 'glyph.mjs'), gset, ch, str(cap), str(stroke), str(ws), TMP], check=True)
    g = np.asarray(Image.open(TMP)).astype(np.float32)
    ours = np.zeros_like(film)
    if edge == 'bottom': g = g[::-1]
    top = int(round(c0 * P)) - 1
    gx = lx - 1
    h, w = g.shape
    ys, xs = slice(max(0, top), min(H, top + h)), slice(max(0, gx), min(ours.shape[1], gx + w))
    ours[ys, xs] = g[:ys.stop - ys.start, :xs.stop - xs.start]
    # film edge at the bottom in both (as on the DX edge); flip back so the edge is down
    ff, oo = (film[::-1], ours[::-1]) if edge == 'bottom' else (film, ours)
    fi = Image.fromarray(ff.astype(np.uint8)); oi = Image.fromarray(oo.astype(np.uint8))
    W2, H2 = int(fi.width * sc), int(fi.height * sc)
    t = Image.new('L', (W2, H2 * 2 + 24), 128)
    t.paste(fi.resize((W2, H2), Image.NEAREST), (0, 20)); t.paste(oi.resize((W2, H2), Image.NEAREST), (0, 24 + H2))
    d = ImageDraw.Draw(t); d.text((2, 2), f'{label} {ch}', fill=255, font=font)
    fr = (rows[0] / P, (rows[-1] + 1) / P) if len(rows) else (0, 0)
    def runs(v):
        o = []; n = 0
        for t in list(v) + [False]:
            if t: n += 1
            elif n: o.append(n); n = 0
        return o
    mm = m[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1] if len(rows) and len(cols) else m
    hh = mm.shape[0]
    hr = [r for y in range(int(hh * 0.3), int(hh * 0.7)) for r in runs(mm[y])]
    vr = [r for x in range(mm.shape[1]) for r in runs(mm[:, x])]
    stem = np.median(hr) / P if hr else 0; bar = np.percentile(vr, 35) / P if vr else 0
    print(f'{label} {ch}: film ink {fr[0]:.2f}-{fr[1]:.2f} mm, width {(cols[-1]-cols[0]+1)/P if len(cols) else 0:.2f}, stem {stem:.2f} bar {bar:.2f}; ours {c0:.2f}-{c1:.2f}, width {w/P - 2/P:.2f}')
    tiles.append(t.convert('RGB'))
Wt = sum(t.width + 8 for t in tiles); Ht = max(t.height for t in tiles)
canvas = Image.new('RGB', (Wt, Ht), (255, 255, 255)); x = 0
for t in tiles: canvas.paste(t, (x, 0)); x += t.width + 8
canvas.save(out)
