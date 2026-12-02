# python3 -I box.py rect.png edge ink x0mm x1mm [ymin=0.05] [ymax=1.97] [thr=0.5]
# The print inside one box of a rebate: its extent along the film (mm, and perforations past the
# left edge of the hole at or before it), across (mm from the hole-derived film edge, and from the
# edge found in the picture), the stems' width (median horizontal run in the middle rows) and the
# bars' height (median vertical run), on a background flattened by a closing over 1.6 mm.
import sys, json
import numpy as np, cv2
f, edge, ink = sys.argv[1], sys.argv[2], sys.argv[3]
x0, x1 = float(sys.argv[4]), float(sys.argv[5])
ymin = float(sys.argv[6]) if len(sys.argv) > 6 else 0.05
ymax = float(sys.argv[7]) if len(sys.argv) > 7 else 1.97
thr = float(sys.argv[8]) if len(sys.argv) > 8 else 0.5
info = json.load(open(f + '.json')); P = info['ppmm']; M = info['margin']; FW = 34.98
a = cv2.imread(f, cv2.IMREAD_GRAYSCALE).astype(np.float32)
if ink == 'bright': a = 255 - a
if edge == 'bottom': a = a[::-1]  # edge on top, mm from it downwards
e0 = M * P
A, B = int(x0 * P), int(x1 * P)
reg = a[int(e0 - 0.8 * P):int(e0 + 2.6 * P), max(0, A - int(2 * P)):B + int(2 * P)]
k = max(3, int(1.6 * P) | 1)
bg = cv2.morphologyEx(reg, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
d = bg - reg
oy, ox = int(e0 - 0.8 * P), max(0, A - int(2 * P))
ya, yb = int(e0 + ymin * P) - oy, int(e0 + ymax * P) - oy
xa, xb = A - ox, B - ox
win = d[ya:yb, xa:xb]
m = win > thr * np.percentile(win, 99.5)
rows = np.where(m.mean(axis=1) > 0.004)[0]; cols = np.where(m.any(axis=0))[0]
if not len(rows): raise SystemExit('no ink')
# the film edge in the picture: strongest step of the column-median profile near the ideal edge
prof = np.median(a[int(e0 - 0.8 * P):int(e0 + 0.6 * P), A:B], axis=1)
found = (int(e0 - 0.8 * P) + np.argmax(np.abs(np.diff(prof))) + 0.5 - e0) / P
y0, y1 = (ya + rows[0] + oy - e0) / P, (ya + rows[-1] + 1 + oy - e0) / P
X0, X1 = (A + cols[0]) / P, (A + cols[-1] + 1) / P
holes = np.array(info['hole_centre_x_mm']) - 0.99
k = holes[holes <= X0 + 1e-9]
ph = (X0 - (k.max() if len(k) else holes.min())) / 4.75
def runs(v):
    out = []; n = 0
    for t in list(v) + [False]:
        if t: n += 1
        elif n: out.append(n); n = 0
    return out
sub = m[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1]
hh = sub.shape[0]
hr = [r for y in range(hh // 4, hh - hh // 4 + 1) for r in runs(sub[y])]
vr = [r for x in range(sub.shape[1]) for r in runs(sub[:, x])]
print(f'{f.split("/")[-1]} {edge} x {X0:.2f}-{X1:.2f} mm (len {X1 - X0:.2f} = {(X1 - X0) / 4.75:.2f}p, start {ph:+.2f}p past a hole) '
      f'y {y0:.2f}-{y1:.2f} (cap {y1 - y0:.2f}; picture edge at {found:+.2f}, so {y0 - found:.2f}-{y1 - found:.2f}) '
      f'stem {np.median(hr) / P if hr else 0:.2f} bar {np.percentile(vr, 30) / P if vr else 0:.2f} mm')
