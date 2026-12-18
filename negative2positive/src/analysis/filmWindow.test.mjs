import assert from 'node:assert/strict';
import { detectFilmType } from './filmTypeDetection.js';
import { agreesWithMount, measuredWindow, hasPerforations } from './filmWindow.js';
import { autoDetectFilmBase, sanitizeFilmBaseForSettings } from './filmBaseDetection.js';
import { resolveSilverCoreParams, convertColorWithSilverCore } from '../pipeline/silverAdapter.js';
import { fromImageData8 } from '../silvercore/util/image16.js';
import { convertInBands } from '../pipeline/silverBands.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
function picture(kind, rotated = false, high = false) {
  const width = rotated ? 400 : 600, height = rotated ? 600 : 400;
  const out = new ImageData(new Uint8ClampedArray(width * height * 4), width, height);
  const plane = high ? new Uint16Array(out.data.length) : null;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = rotated ? y : x, v = rotated ? 399 - x : y;
    const t = (u + .4 * v) / 760;
    const holder = u < 84 || u >= 546 || v < 56 || v >= 364;
    const mounted = [148 + 90 * t, 72 + 130 * t, 126 + 82 * t, 255];
    let rgba = mounted;
    if (kind === 'holes' || kind === 'broken') {
      rgba = [62 + 103 * t, 23 + 77 * t, 7 + 83 * t, 255];
      if (v < 23 || v > 375) rgba = [181, 117, 85, 255];
      if (v < 18 && kind === 'holes' && u % 70 < 23) rgba = [255, 255, 255, 255];
    } else if (kind === 'warm') {
      rgba = [130 + 100 * t, 100 + 125 * t, 70 + 149 * t, 255];
    } else if (kind === 'bw') {
      const code = 20 + 181 * t;
      rgba = [code, code, code, 255];
    } else if (holder && kind !== 'open') {
      rgba = kind === 'alpha' ? [80, 70, 50, 0] : [60, 42, 28, 255];
    }
    const p = (y * width + x) * 4;
    out.data.set(rgba, p);
    if (plane) for (let c = 0; c < 4; c++) plane[p + c] = out.data[p + c] * 257;
  }
  if (high) out.__image16 = { width, height, data: plane };
  return out;
}

for (const high of [false, true]) for (const rotate of [false, true]) {
  const source = picture('holder', rotate, high);
  const plane = source.__image16 || source;
  const max = high ? 65535 : 255;
  const aperture = measuredWindow(plane, max);
  assert.equal(aperture?.inset, 16);
  assert.ok(aperture.magenta && aperture.b16 > 45000);
  const { left, top, right, bottom } = aperture.edges;
  const points = [[left, top], [right, top], [right, bottom], [left, bottom]]
    .map(([x, y]) => ({ x: x * plane.width, y: y * plane.height }));
  const candidate = { points, confidence: 0.91, evidence: { support: 0.94 } };
  assert.equal(agreesWithMount(candidate, plane, aperture.edges), true);
  assert.equal(agreesWithMount(null, plane, aperture.edges), false);
  const moved = points.map(p => ({ ...p }));
  moved[2].x -= plane.width * 0.04;
  for (const change of [
    { incomplete: true }, { requiresReview: true }, { ambiguous: true }, { film: points },
    { points: moved }, { points: points.slice(0, 3) }, { confidence: 0.79 }, { evidence: { support: 0.8 } },
  ]) assert.equal(agreesWithMount({ ...candidate, ...change }, plane, aperture.edges), false);
  assert.equal(detectFilmType(source).filmType, 'color');
  const filmBase = autoDetectFilmBase(source);
  assert.equal(filmBase.windowInset, 16);
  assert.equal(sanitizeFilmBaseForSettings(filmBase).windowInset, 16);
  assert.ok(!sanitizeFilmBaseForSettings({ ...filmBase, method: 'manual' }).windowInset);
  const settings = { filmBase, colorModel: 'neutral-axis', filmType: 'color' };
  const metering = opts => resolveSilverCoreParams('color', { ...settings, ...opts }).analysisRegion;
  assert.equal(metering({}).left, 0.16);
  assert.equal(metering({ borderBuffer: 0 }), null);
  assert.equal(metering({ colorModel: 'standard' }), null);
  assert.equal(metering({ cropRegion: { width: 100, height: 200 } }), null);
  assert.equal(metering({ analysisRegion: { left: .01 } }).left, .01);
  for (const kind of ['alpha', 'open', 'warm', 'bw']) {
    const control = picture(kind, rotate, high);
    assert.equal(measuredWindow(control.__image16 || control, max), null);
    if (kind === 'warm' || kind === 'bw') assert.notEqual(detectFilmType(control).filmType, 'color');
  }
  for (const kind of ['holes', 'broken']) {
    const strip = picture(kind, rotate, high);
    assert.equal(hasPerforations(strip.__image16 || strip, max), kind === 'holes');
    if (kind === 'holes') assert.equal(detectFilmType(strip).filmType, 'color');
  }
  const options = { forceFullProcess: true };
  const single = await convertColorWithSilverCore(source, settings, options);
  source.__image16 ??= fromImageData8(source);
  const bands = await convertInBands({ imageData: source, settings, options }, 5);
  assert.deepEqual(bands.data16, single.__image16.data);
}
console.log('Carrier aperture, strip perforations, 8/16-bit orientation, positive controls, sensor metering and band parity passed');
