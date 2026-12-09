// Chroma noise of a starved channel (docs/raw-decoding.md, "Camera colour").
// A scan exposed for bare light leaves the film low on the sensor's scale,
// and its blue (through the orange base) and red records lowest: what they
// show of the picture is mostly the sensor's noise, which comes out of the
// conversion as coloured speckle. Green carries the picture. Red and blue
// are therefore made to follow green wherever the three agree on the
// picture's structure: a guided filter (He, Sun, Tang) on the logs, green
// the guide. An edge all three share stays; noise green does not have goes.
// Green itself, and with it the film's grain, is not touched.
//
// The filter's coefficients are computed on a reduced grid and applied at
// full size (the "fast guided filter"), so a 60 MP plane needs a few planes
// of a sixteenth its size.

// Reduced-grid radius of the window for red and blue, and the variance (of
// the natural log) below which structure counts as noise. On a full-size
// 60 MP frame the grid is a quarter the size: 13 and 5 px windows.
const RADIUS = { r: 1, b: 3 };
const EPSILON = { r: 0.0012, b: 0.0021 };
// One reduced cell per this share of the frame's width.
const GRID_WIDTH = 2384;
// Samples below this are noise floor; their log is held here.
const FLOOR = 16;

let logTable = null;
function logs() {
  if (!logTable) {
    logTable = new Float32Array(65536);
    for (let v = 0; v < 65536; v++) logTable[v] = Math.log(Math.max(v, FLOOR) / 65535);
  }
  return logTable;
}

// Box mean of radius r over a w x h plane, edges clamped to what exists.
function box(source, w, h, r) {
  const temp = new Float32Array(w * h); const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w; let sum = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) sum += source[row + x];
    for (let x = 0; x < w; x++) {
      const lo = Math.max(0, x - r); const hi = Math.min(w - 1, x + r);
      temp[row + x] = sum / (hi - lo + 1);
      if (x + r + 1 < w) sum += source[row + x + r + 1];
      if (x - r >= 0) sum -= source[row + x - r];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) sum += temp[y * w + x];
    for (let y = 0; y < h; y++) {
      const lo = Math.max(0, y - r); const hi = Math.min(h - 1, y + r);
      out[y * w + x] = sum / (hi - lo + 1);
      if (y + r + 1 < h) sum += temp[(y + r + 1) * w + x];
      if (y - r >= 0) sum -= temp[(y - r) * w + x];
    }
  }
  return out;
}

/** The reduction of a frame `width` wide: 4 at 9536 px, 2 at half size, 1 on small planes. */
export function starvedChromaStep(width) {
  return Math.max(1, Math.min(8, Math.round(width / GRID_WIDTH)));
}

/**
 * In place on an RGBA16 plane `{ width, height, data }`: red and blue follow
 * green where they share its structure. Returns the plane.
 */
export function quietStarvedChroma(image16) {
  const { width, height, data } = image16;
  const s = starvedChromaStep(width);
  const w = Math.floor(width / s); const h = Math.floor(height / s);
  if (w < 16 || h < 16) return image16;
  const ln = logs();
  const n = w * h; const norm = 1 / (s * s);
  // Block means of the guide, the two channels and their products.
  const mg = new Float32Array(n); const mgg = new Float32Array(n);
  const mr = new Float32Array(n); const mb = new Float32Array(n);
  const mgr = new Float32Array(n); const mgb = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let g = 0; let gg = 0; let r = 0; let b = 0; let gr = 0; let gb = 0;
      for (let yy = 0; yy < s; yy++) {
        let o = ((y * s + yy) * width + x * s) * 4;
        for (let xx = 0; xx < s; xx++, o += 4) {
          const lr = ln[data[o]]; const lg = ln[data[o + 1]]; const lb = ln[data[o + 2]];
          g += lg; gg += lg * lg; r += lr; b += lb; gr += lg * lr; gb += lg * lb;
        }
      }
      const c = y * w + x;
      mg[c] = g * norm; mgg[c] = gg * norm; mr[c] = r * norm; mb[c] = b * norm; mgr[c] = gr * norm; mgb[c] = gb * norm;
    }
  }
  const coefficients = (mp, mgp, radius, epsilon) => {
    const bg = box(mg, w, h, radius); const bgg = box(mgg, w, h, radius);
    const bp = box(mp, w, h, radius); const bgp = box(mgp, w, h, radius);
    const a = new Float32Array(n); const b = new Float32Array(n);
    for (let c = 0; c < n; c++) {
      a[c] = (bgp[c] - bg[c] * bp[c]) / (bgg[c] - bg[c] * bg[c] + epsilon);
      b[c] = bp[c] - a[c] * bg[c];
    }
    return { a: box(a, w, h, radius), b: box(b, w, h, radius) };
  };
  const red = coefficients(mr, mgr, RADIUS.r, EPSILON.r);
  const blue = coefficients(mb, mgb, RADIUS.b, EPSILON.b);
  // Applied at full size, the coefficients interpolated between cell centres.
  const fx = new Float32Array(width); const x0s = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    const u = Math.min(Math.max((x + 0.5) / s - 0.5, 0), w - 1);
    x0s[x] = Math.min(Math.floor(u), Math.max(0, w - 2)); fx[x] = u - x0s[x];
  }
  const step = w > 1 ? 1 : 0;
  for (let y = 0; y < height; y++) {
    const v = Math.min(Math.max((y + 0.5) / s - 0.5, 0), h - 1);
    const y0 = Math.min(Math.floor(v), Math.max(0, h - 2)); const fy = v - y0;
    const top = y0 * w; const bottom = Math.min(h - 1, y0 + 1) * w;
    let o = y * width * 4;
    for (let x = 0; x < width; x++, o += 4) {
      const c0 = top + x0s[x]; const c1 = bottom + x0s[x]; const t = fx[x];
      const mix = (plane) => (plane[c0] * (1 - t) + plane[c0 + step] * t) * (1 - fy) + (plane[c1] * (1 - t) + plane[c1 + step] * t) * fy;
      const lg = ln[data[o + 1]];
      const r = Math.exp(mix(red.a) * lg + mix(red.b)) * 65535;
      const b = Math.exp(mix(blue.a) * lg + mix(blue.b)) * 65535;
      data[o] = r > 65535 ? 65535 : r + 0.5; data[o + 2] = b > 65535 ? 65535 : b + 0.5;
    }
  }
  return image16;
}
