# python3 -I segs.py rect.png edge ink x0 x1 y0 y1 [thr] : glyph column runs (mm) inside a box
import sys, json, numpy as np, cv2
f, edge, ink = sys.argv[1:4]; x0, x1, y0, y1 = map(float, sys.argv[4:8]); thr = float(sys.argv[8]) if len(sys.argv) > 8 else 0.5
info = json.load(open(f + '.json')); P = info['ppmm']; M = info['margin']; FW = 34.98
a = cv2.imread(f, cv2.IMREAD_GRAYSCALE).astype(np.float32)
if ink == 'bright': a = 255 - a
if edge == 'bottom': a = a[::-1]
e0 = M * P
reg = a[int(e0 - 0.5 * P):int(e0 + 2.5 * P), int((x0 - 2) * P):int((x1 + 2) * P)]
k = int(1.6 * P) | 1
d = cv2.morphologyEx(reg, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))) - reg
w = d[int((0.5 + y0) * P):int((0.5 + y1) * P), int(2 * P):int(2 * P) + int((x1 - x0) * P)]
m = w > thr * np.percentile(w, 99.5)
c = m.mean(axis=0) > 0.02
runs = []; s = None
for i, v in enumerate(list(c) + [False]):
    if v and s is None: s = i
    elif not v and s is not None: runs.append((s, i)); s = None
print(' '.join(f'{x0 + a_ / P:.2f}-{x0 + b_ / P:.2f}({(b_ - a_) / P:.2f})' for a_, b_ in runs if b_ - a_ > 0.05 * P))
