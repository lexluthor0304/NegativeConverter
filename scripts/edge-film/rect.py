# python3 -I rect.py img out.png "x1,y1 x2,y2 x3,y3 x4,y4" [--ppmm 30] [--holes bright|dark] [--flip] [--fixlen]
# Rectifies one 35 mm strip in a photograph from its perforations.
# The quad is rough: film outer edge corners, in order: top-left, top-right, bottom-right, bottom-left,
# where "top" is the film edge that should end up on top and the film runs left to right.
# A rough perspective warp finds the holes; their centres (KS: 1.98 x 2.80 mm, pitch 4.75 mm, the
# outer hole edge 2.01 mm in from the film edge, so centres 3.41 mm and 31.57 mm from the top edge)
# then fit the final homography. Output: the strip at ppmm px/mm, y = 0 the (ideal) top film edge,
# 34.98 mm tall plus a 1.5 mm margin above and below; the json sidecar gives the hole columns.
import sys, json
import numpy as np, cv2
args = sys.argv[1:]
img, out, quad = args[0], args[1], args[2]
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
ppmm = float(opt('--ppmm', 30)); pol = opt('--holes', 'bright'); flip = '--flip' in args
FW, PITCH, HW, HH, EDGE2HOLE = 34.98, 4.75, 1.98, 2.80, 2.01
MARGIN = 1.5
src = np.array([[float(v) for v in p.split(',')] for p in quad.split()], np.float32)
if '--holes4' in args:
    # the quad is four hole centres: top row left, top row right, bottom row right, bottom row left
    across = (np.linalg.norm(src[3] - src[0]) + np.linalg.norm(src[2] - src[1])) / 2
    pxmm = across / 28.16
    n = round(np.linalg.norm(src[1] - src[0]) / pxmm / 4.75)
    ext = (3.41 / 28.16)
    d0, d1 = src[3] - src[0], src[2] - src[1]
    along0, along1 = (src[1] - src[0]) / (n * 4.75), (src[2] - src[3]) / (n * 4.75)
    mr, ml = float(opt('--more', 0)) * 4.75, float(opt('--less', 0)) * 4.75
    src = np.array([src[0] - d0 * ext - along0 * (2.0 + ml), src[1] - d1 * ext + along0 * (2.0 + mr), src[2] + d1 * ext + along1 * (2.0 + mr), src[3] + d0 * ext - along1 * (2.0 + ml)], np.float32)
a = cv2.imread(img, cv2.IMREAD_COLOR)
g = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)
side = (np.linalg.norm(src[3] - src[0]) + np.linalg.norm(src[2] - src[1])) / 2
length = (np.linalg.norm(src[1] - src[0]) + np.linalg.norm(src[2] - src[3])) / 2
Lmm = length / side * FW
def H_to(dst_mm):
    return dst_mm * ppmm + np.array([0, MARGIN * ppmm], np.float32)
dst = H_to(np.array([[0, 0], [Lmm, 0], [Lmm, FW], [0, FW]], np.float32))
H0 = cv2.getPerspectiveTransform(src, dst)
W, Ht = int(round(Lmm * ppmm)), int(round((FW + 2 * MARGIN) * ppmm))
r0 = cv2.warpPerspective(g, H0, (W, Ht), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=-1)
def holes(r):
    found = []
    for row, cy in (('top', EDGE2HOLE + HH / 2), ('bottom', FW - EDGE2HOLE - HH / 2)):
        pad = float(opt('--pad', 0.8))
        y0 = int((MARGIN + cy - HH / 2 - pad) * ppmm); y1 = int((MARGIN + cy + HH / 2 + pad) * ppmm)
        band = r[max(0, y0):y1].copy()
        if (band >= 0).any(): band[band < 0] = np.median(band[band >= 0])  # outside the photograph
        med = np.median(band)
        ext = np.percentile(band, 99) if pol == 'bright' else np.percentile(band, 1)
        thr = float(opt('--thr')) if opt('--thr') else (med + ext) / 2
        m = (band > thr) if pol == 'bright' else (band < thr)
        m = cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        n, lab, st, cen = cv2.connectedComponentsWithStats(m)
        area = HW * HH * ppmm * ppmm
        for i in range(1, n):
            x, y, w, h, ar = st[i]
            if not (0.35 * area < ar < 1.8 * area): continue
            if not (0.6 < w / (HW * ppmm) < 1.45 and 0.6 < h / (HH * ppmm) < 1.45): continue
            if x <= 1 or x + w >= r.shape[1] - 1: continue
            found.append((row, cen[i][0], cen[i][1] + max(0, y0)))
    return found
if '--rough' in args: cv2.imwrite(out + '.rough.png', r0)
f0 = holes(r0)
if '--debug' in args: print(sorted((r, round(x/ppmm,2), round(y/ppmm-MARGIN,2)) for r,x,y in f0))
if len(f0) < 4: raise SystemExit(f'only {len(f0)} holes found in the rough warp')
Hi = np.linalg.inv(H0)
def toimg(cx, cy):
    p = Hi @ np.array([cx, cy, 1.0]); return p[:2] / p[2]
# indices per row from successive gaps, then the bottom row's offset from the top row's (holes face each other)
rows = {}
for row, cx, cy in f0: rows.setdefault(row, []).append((cx, cy))
idxs = {}
for row, pts in rows.items():
    pts.sort(); gaps = np.diff([p[0] for p in pts]); med = np.median(gaps) if len(gaps) else PITCH * ppmm
    k = [0]
    for gpx in gaps: k.append(k[-1] + max(1, round(gpx / med)))
    idxs[row] = k
if len(rows) == 2:
    t, b = rows['top'], rows['bottom']
    best = None
    for off in range(-len(b) - 3, len(t) + 4):
        dd = [abs(tp[0] - bp[0]) for tp, kt in zip(t, idxs['top']) for bp, kb in zip(b, idxs['bottom']) if kb + off == kt]
        if dd and (best is None or (np.median(dd), -len(dd)) < best[0]): best = ((np.median(dd), -len(dd)), off)
    idxs['bottom'] = [k + best[1] for k in idxs['bottom']]
lo = min(min(v) for v in idxs.values())
src, uv = [], []
for row, pts in rows.items():
    for (cx, cy), k in zip(pts, idxs[row]):
        src.append(toimg(cx, cy)); uv.append((2.0 + (k - lo) * PITCH, EDGE2HOLE + HH / 2 if row == 'top' else FW - EDGE2HOLE - HH / 2))
src, uv = np.array(src), np.array(uv)
deg = int(opt('--deg', 3))
def basis(u, v):
    u = u / 100.0; v = v / FW
    degv = int(opt('--degv', deg))
    return np.stack([u ** i * v ** j for j in range(2) for i in range((deg if j == 0 else degv) + 1)], axis=-1)
keep = np.ones(len(src), bool)
for it in range(4):
    A = basis(uv[keep, 0], uv[keep, 1])
    cx_, *_ = np.linalg.lstsq(A, src[keep, 0], rcond=None); cy_, *_ = np.linalg.lstsq(A, src[keep, 1], rcond=None)
    pred = np.stack([basis(uv[:, 0], uv[:, 1]) @ cx_, basis(uv[:, 0], uv[:, 1]) @ cy_], axis=1)
    # residual in mm: image px per mm locally ~ the median hole pitch in the image
    scale = np.median(np.linalg.norm(np.diff(src[np.argsort(uv[:, 0] + 1000 * (uv[:, 1] > 10))], axis=0), axis=1)) / PITCH
    err = np.linalg.norm(pred - src, axis=1) / scale
    newkeep = err < max(0.2, 3 * np.median(err[keep]))
    if (newkeep == keep).all(): break
    keep = newkeep
nidx = int(max(max(v) for v in idxs.values()) - lo)
W1 = int(round((2.0 + nidx * PITCH + 2.0) * ppmm))
gu, gv = np.meshgrid((np.arange(W1) + 0.5) / ppmm, (np.arange(Ht) + 0.5) / ppmm - MARGIN)
Bm = basis(gu.ravel(), gv.ravel())
mx = (Bm @ cx_).reshape(gu.shape).astype(np.float32); my = (Bm @ cy_).reshape(gu.shape).astype(np.float32)
res = cv2.remap(a, mx, my, cv2.INTER_CUBIC, borderValue=(128, 128, 128))
if '--rot180' in args: res = res[::-1, ::-1]
if flip: res = res[:, ::-1]
cv2.imwrite(out, res)
hc = [2.0 + i * PITCH for i in range(nidx + 1)]
if flip or '--rot180' in args: hc = [W1 / ppmm - x for x in hc][::-1]
info = dict(ppmm=ppmm, margin=MARGIN, holes=int(keep.sum()), of=len(src), rms_mm=float(np.sqrt((err[keep] ** 2).mean())), max_mm=float(err[keep].max()),
            hole_centre_x_mm=hc, flip=flip, top=int(sum(1 for r, k in zip([r for r in rows for _ in rows[r]], keep) if r == 'top' and k)))
json.dump(info, open(out + '.json', 'w'))
print(json.dumps({k: (round(v, 3) if isinstance(v, float) else v) for k, v in info.items() if k != 'hole_centre_x_mm'}), 'size', res.shape[1], res.shape[0])
