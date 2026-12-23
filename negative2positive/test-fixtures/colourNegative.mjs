// A colour negative on a light pad, photographed by a digital camera: a scan whose
// scene is known. Everything is an analytic curve over the spectrum (three dyes,
// the coloured couplers of the orange mask, a scan light, a camera and its colour
// matrix), so it owes nothing to the constants of silvercore/print.
const WAVES = Array.from({ length: 31 }, (_, i) => 400 + i * 10);
const bump = (centre, left, right = left) => WAVES.map(w => Math.exp(-0.5 * ((w - centre) / (w < centre ? left : right)) ** 2));
const sum = (...parts) => WAVES.map((_, i) => parts.reduce((total, [share, curve]) => total + share * curve[i], 0));

// Dye density per unit of the layer's own peak, with its unwanted absorptions.
const cyan = bump(680, 58, 50), magenta = bump(548, 34, 34), yellow = bump(446, 36, 42);
const DYES = [sum([1, cyan], [0.12, yellow], [0.13, magenta]), sum([1, magenta], [0.2, yellow], [0.05, cyan]), sum([1, yellow], [0.05, magenta])];
// What a coloured coupler holds where no dye has formed: the mask.
const MASK = [sum([0.28, magenta], [0.24, yellow]), sum([0.42, yellow])];

export const FILMS = {
  masked: { gamma: [0.56, 0.6, 0.68], toe: [0.16, 0.12, 0.2], mask: 1, stain: [0.06, 0.09, 0.14] },
  dense: { gamma: [0.62, 0.68, 0.75], toe: [0.2, 0.16, 0.24], mask: 1.25, stain: [0.1, 0.16, 0.2] },
  unmasked: { gamma: [0.58, 0.63, 0.7], toe: [0.14, 0.12, 0.16], mask: 0, stain: [0.05, 0.06, 0.09] },
};
export const LIGHTS = { led: sum([1, bump(450, 12)], [0.75, bump(560, 55, 75)]), warm: WAVES.map(w => 0.15 + (w - 400) / 220) };
const CAMERA = [sum([1, bump(605, 32, 34)], [0.1, bump(530, 40)]), sum([1, bump(535, 36, 40)]), sum([1, bump(462, 26, 34)], [0.05, bump(540, 30)])];
// From the camera's primaries to linear sRGB, white to white.
const MATRIX = [[1.62, -0.5, -0.12], [-0.17, 1.46, -0.29], [0.01, -0.46, 1.45]];

const encode = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const decode = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

/** Linear light of the three camera channels behind the film, for layer exposures in stops around middle grey. */
function transmitted(stops, film, light) {
  const density = stops.map((s, c) => { const x = Math.log10(2) * s + 1.5; return film.gamma[c] * film.toe[c] * Math.log(1 + Math.exp(x / film.toe[c])); });
  const full = 2.2;
  return CAMERA.map((channel) => WAVES.reduce((total, _, i) => {
    let d = film.stain[0] * cyan[i] + film.stain[1] * magenta[i] + film.stain[2] * yellow[i];
    for (let c = 0; c < 3; c++) d += density[c] * DYES[c][i];
    for (let c = 0; c < 2; c++) d += film.mask * MASK[c][i] * Math.max(0, 1 - density[c] / full);
    return total + light[i] * channel[i] * 10 ** -d;
  }, 0));
}

/**
 * The scan of `scene` ({ width, height, linear: Float64Array RGB, sRGB primaries, 0.18
 * a middle grey }): { image: ImageData-like with a 16-bit plane, base: the film base's
 * codes }. `rebate` leaves that share of the width as bare film on every side.
 */
export function scanNegative(scene, { film = 'masked', light = 'led', exposure = 0, level = 0.72, rebate = 0, camera = false } = {}) {
  const stock = FILMS[film], source = LIGHTS[light];
  const white = CAMERA.map(channel => channel.reduce((total, value, i) => total + value * source[i], 0));
  const render = stops => {
    const raw = transmitted(stops, stock, source).map((value, c) => value / white[c]);
    return camera ? raw : MATRIX.map(row => row[0] * raw[0] + row[1] * raw[1] + row[2] * raw[2]);
  };
  const bare = render([-40, -40, -40]);
  const gain = level / Math.max(...bare);
  const code = value => Math.max(0, Math.min(65535, Math.round(encode(Math.max(0, value * gain)) * 65535)));
  const { width, height, linear } = scene;
  const edge = Math.round(width * rebate);
  const data = new Uint16Array(width * height * 4), rgba = new Uint8ClampedArray(width * height * 4);
  const base = bare.map(code), known = new Map();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    let codes = base;
    if (x >= edge && x < width - edge && y >= edge && y < height - edge) {
      const colour = [linear[p * 3], linear[p * 3 + 1], linear[p * 3 + 2]], key = colour.join();
      codes = known.get(key);
      if (!codes) known.set(key, codes = render(colour.map(v => Math.log2(Math.max(v, 1e-4) / 0.18) + exposure)).map(code));
    }
    data.set([...codes, 65535], p * 4);
    rgba.set([codes[0] >> 8, codes[1] >> 8, codes[2] >> 8, 255], p * 4);
  }
  return { image: { width, height, data: rgba, __image16: { width, height, data } }, base: { r: base[0] >> 8, g: base[1] >> 8, b: base[2] >> 8, r16: base[0], g16: base[1], b16: base[2] } };
}

// The 24 colours of a ColorChecker, in linear sRGB.
export const PATCHES = [
  [115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170],
  [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [8, 133, 161],
  [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52],
].map(rgb => rgb.map(v => decode(v / 255)));

/** A picture with the chart in it: sky, ground, foliage and grey tones around it. `chart` lists each patch's place. */
export function chartScene(width = 240, height = 160) {
  const linear = new Float64Array(width * height * 3);
  const put = (x, y, colour) => { for (let c = 0; c < 3; c++) linear[(y * width + x) * 3 + c] = Math.round(colour[c] * 512) / 512; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const shade = 0.35 + 0.65 * (((x * 7 + y * 13) >> 4) % 9) / 8;
    const colour = y < height * 0.3 ? [0.34, 0.5, 0.78] : y > height * 0.72 ? (x < width * 0.5 ? [0.1, 0.19, 0.05] : [0.36, 0.3, 0.23]) : [0.3, 0.29, 0.27];
    put(x, y, colour.map(v => v * shade));
  }
  const size = Math.floor(width / 12), left = Math.floor(width / 4), top = Math.floor(height * 0.3);
  const chart = PATCHES.map((colour, i) => {
    const x0 = left + (i % 6) * size, y0 = top + Math.floor(i / 6) * size;
    for (let y = y0; y < y0 + size - 2; y++) for (let x = x0; x < x0 + size - 2; x++) put(x, y, colour);
    return { x: x0 + (size >> 1) - 1, y: y0 + (size >> 1) - 1, colour };
  });
  return { width, height, linear, chart };
}

/** CIE L*a*b* (D65) of one sRGB-coded colour (0..1). */
export function labOf(rgb) {
  const [r, g, b] = rgb.map(decode);
  const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** How far a positive's chart is from the scene's: chroma left in the greys, hue error and chroma share of the colours. */
export function chartErrors(positive, scene) {
  const data = positive.__image16?.data || positive.data, max = positive.__image16 ? 65535 : 255;
  const at = ({ x, y }) => labOf([0, 1, 2].map(c => data[(y * scene.width + x) * 4 + c] / max));
  const greys = [], hues = [], shares = [];
  for (const patch of scene.chart) {
    const [, a, b] = at(patch), [, ta, tb] = labOf(patch.colour.map(encode));
    const chroma = Math.hypot(a, b), wanted = Math.hypot(ta, tb);
    if (wanted < 5) { greys.push(chroma); continue; }
    const turn = Math.abs(Math.atan2(b, a) - Math.atan2(tb, ta)) * 180 / Math.PI;
    hues.push(Math.min(turn, 360 - turn));
    shares.push(chroma / wanted);
  }
  const middle = list => [...list].sort((p, q) => p - q)[list.length >> 1];
  return { grey: greys.reduce((s, v) => s + v, 0) / greys.length, hue: middle(hues), chroma: middle(shares) };
}
