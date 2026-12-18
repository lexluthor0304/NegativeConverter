import { linearToSrgb, srgbToLinear } from '../src/silvercore/color/transfer.js';

// The cross-software set uses tagged, opaque RGB16 PNGs. Estimate relative
// luminance after converting the profiles to the common sRGB working space.
const max = 65535;
let linear;
export function medianY16(data) {
  if (!(data instanceof Uint16Array) || !data.length || data.length % 4) throw new Error('Expected RGBA16');
  linear ??= Float64Array.from({ length: max + 1 }, (_, i) => srgbToLinear(i / max));
  const histogram = new Uint32Array(max + 1);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== max) throw new Error('Expected opaque samples');
    const y = .2126 * linear[data[i]] + .7152 * linear[data[i + 1]] + .0722 * linear[data[i + 2]];
    histogram[Math.round(y * max)]++;
  }
  let rank = Math.floor((data.length / 4 - 1) / 2);
  return histogram.findIndex(count => (rank -= count) < 0);
}

export function matchedScenes(scenes) {
  const pairs = scenes.filter(scene => scene.type === 'software');
  if (!pairs.every(s => s.entries.every(e => Number.isInteger(e.medianY) && e.medianY > 0 && e.medianY <= max))) {
    return [];
  }
  return pairs.map(scene => {
    // Dimming only avoids clipping highlights or applying a different
    // tone curve to each image. A single gain preserves linear RGB ratios.
    const target = Math.min(...scene.entries.map(e => e.medianY));
    return { ...scene, type: 'matched', entries: scene.entries.map(entry =>
      ({ ...entry, previewGain: target / entry.medianY })) };
  });
}

// Make a display copy. The file, 16-bit plane and normal preview are immutable.
export function matchedPixels(data, { medianY, previewGain }) {
  if (!(previewGain > 0 && previewGain <= 1) || !Number.isFinite(previewGain) || medianY16(data) !== medianY) {
    throw new Error('Mismatched exposure reference');
  }
  const curve = Uint8Array.from(linear, value => Math.round(255 * linearToSrgb(previewGain * value)));
  const pixels = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    pixels[i] = curve[data[i]];
    pixels[i + 1] = curve[data[i + 1]];
    pixels[i + 2] = curve[data[i + 2]];
    pixels[i + 3] = 255;
  }
  return pixels;
}
