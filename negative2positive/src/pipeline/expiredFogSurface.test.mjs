// The uneven-fog surface of the expired-film rescue must not invent colour.
//
// A neutral frame's three channel floors differ only by noise. Fitted one by
// one, they could take different models: on a B&W reversal camera scan
// (2026-11-29) red and blue fell back to planes while green's quadratic, at a
// range of 0.2455, passed the 0.25 plausibility limit, so green alone lost up
// to 0.15 of the range, and the colour table measured on that flattened frame
// turned the shadows green and magenta. The floors here are synthetic: a bowl
// whose depth straddles the limit, 0.26 in red and blue and 0.245 in green.
//
// NC_RESCUE_MODULE=/path/to/expiredRescue.js runs the checks against another
// copy of the module (the cast reproduces against the module before the fix).
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const {
  fitExpiredSpatial, buildExpiredSpatialStage, applyExpiredSpatial, analyzeExpiredFilm, buildExpiredRescueStages,
  applyExpiredTone, EXPIRED_RESCUE_DEFAULTS
} = await import(process.env.NC_RESCUE_MODULE ? pathToFileURL(process.env.NC_RESCUE_MODULE).href : './expiredRescue.js');

const GW = 32;
const GH = 20;
const FRACTION = { left: 0, top: 0, width: 1, height: 1 };

function maps(floor) {
  const low = [0, 1, 2].map((c) => {
    const grid = new Float32Array(GW * GH);
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) grid[j * GW + i] = floor(c, (i + 0.5) / GW, (j + 0.5) / GH);
    return grid;
  });
  return { gridWidth: GW, gridHeight: GH, low, mean: new Float32Array(GW * GH).fill(0.3), fraction: FRACTION };
}

// The fog the stage removes from each channel at (u, v), 0..1 of the range.
function removed(spatial, u, v) {
  const stage = buildExpiredSpatialStage({ ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true, expiredLocalContrast: 0, expiredAnalysis: { spatial } });
  if (!stage) return [0, 0, 0];
  const px = new Float32Array([0.5 * 255, 0.5 * 255, 0.5 * 255]);
  applyExpiredSpatial(stage, u, v, px);
  // 0.5 - fog, rescaled by 1 / (1 - fog): solve back for the fog.
  return Array.from(px, (value) => (0.5 - value / 255) / (1 - value / 255));
}

function spread(values) {
  return Math.max(...values) - Math.min(...values);
}

const positions = [];
for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) positions.push([i / 8, j / 8]);

// 1. A neutral floor whose depth differs by noise between channels: one
//    model for all three, so every channel loses the same fog everywhere.
{
  const depth = [0.26, 0.245, 0.26];
  const spatial = fitExpiredSpatial(maps((c, u) => 0.02 + depth[c] * 4 * (u - 0.5) * (u - 0.5)));
  assert.ok(spatial, 'a surface is fitted');
  let worst = 0;
  for (const [u, v] of positions) worst = Math.max(worst, spread(removed(spatial, u, v)));
  assert.ok(worst < 0.01, `a neutral floor is removed alike from every channel (worst channel spread ${worst.toFixed(4)} of the range)`);
}

// 2. The same through the whole rescue, as the app measures it: a neutral
//    frame with dark, slightly noisy shadows comes out neutral. The frame's
//    tones are a left-to-right ramp with a dark band (the "tree") and noise
//    of a few levels per channel; the fog floor straddles the limit as above.
{
  const W = 192, H = 120;
  const data = new Uint8ClampedArray(W * H * 4);
  let seed = 7;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5) * 4;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, v = (y + 0.5) / H;
    const tone = u > 0.6 && v < 0.6 ? 6 : 30 + 200 * v * (0.5 + 0.5 * Math.sin(u * 9));
    const i = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) data[i + c] = tone + noise();
    data[i + 3] = 255;
  }
  const image = { width: W, height: H, data };
  const spatial = fitExpiredSpatial(maps((c, u) => [0.26, 0.245, 0.26][c] * 4 * (u - 0.5) * (u - 0.5)));
  const flatten = buildExpiredSpatialStage({ ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true, expiredLocalContrast: 0, expiredAnalysis: { spatial } });
  const analysis = { ...analyzeExpiredFilm(image, { borderBuffer: 0, spatial: flatten }), spatial };
  const settings = { ...EXPIRED_RESCUE_DEFAULTS, expiredEnabled: true, expiredAnalysis: analysis };
  const spatialStage = buildExpiredSpatialStage(settings);
  const stages = buildExpiredRescueStages(settings);
  const px = new Float32Array(3);
  // The cast in the darkest quarter of the output, per 16 × 12 tile: (2G - R - B) / 2.
  let worst = 0;
  for (let ty = 0; ty < H / 12; ty++) for (let tx = 0; tx < W / 16; tx++) {
    let cast = 0, n = 0;
    for (let y = ty * 12; y < ty * 12 + 12; y++) for (let x = tx * 16; x < tx * 16 + 16; x++) {
      const i = (y * W + x) * 4;
      px[0] = data[i]; px[1] = data[i + 1]; px[2] = data[i + 2];
      if (spatialStage) applyExpiredSpatial(spatialStage, (x + 0.5) / W, (y + 0.5) / H, px);
      if (stages) applyExpiredTone(stages, px);
      if ((px[0] + px[1] + px[2]) / 3 > 64) continue;
      cast += (2 * px[1] - px[0] - px[2]) / 2; n++;
    }
    if (n > 40) worst = Math.max(worst, Math.abs(cast / n));
  }
  assert.ok(worst < 2, `the rescue leaves a neutral frame's shadows neutral (worst tile cast ${worst.toFixed(2)} levels)`);
}

// 3. A fog in one dye layer is still a coloured fog: here only blue is
//    fogged, rising to the right, and only blue is lifted off.
{
  const spatial = fitExpiredSpatial(maps((c, u) => 0.03 + (c === 2 ? 0.12 * u : 0)));
  const right = removed(spatial, 1, 0.5), left = removed(spatial, 0, 0.5);
  assert.ok(right[2] - left[2] > 0.1, `the blue layer's fog is removed (${(right[2] - left[2]).toFixed(3)})`);
  assert.ok(Math.abs(right[0] - left[0]) < 0.01 && Math.abs(right[1] - left[1]) < 0.01, `red and green are left alone (${right[0].toFixed(3)}, ${right[1].toFixed(3)})`);
}

// 4. An even fog over a neutral frame: the same surface in every channel.
{
  const spatial = fitExpiredSpatial(maps((c, u, v) => 0.02 + 0.1 * u * v));
  let worst = 0;
  for (const [u, v] of positions) worst = Math.max(worst, spread(removed(spatial, u, v)));
  assert.ok(worst < 0.002, `a neutral corner fog is removed alike (${worst.toFixed(4)})`);
  const [r] = removed(spatial, 1, 1);
  assert.ok(r > 0.08, `and it is removed (${r.toFixed(3)})`);
}

console.log('expiredFogSurface: one fog shape for the three channels; neutral frames stay neutral, a one-layer fog is still removed');
