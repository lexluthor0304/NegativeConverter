// Synthetic scanner responses, not a film simulation. The left quarter of
// every row is achromatic. The rest has one dominant colour. Apply a known
// orange mask, unequal layer slopes, small offsets and deterministic noise.
export const base = { r16: 58000, g16: 40200, b16: 25500 };
export const scenes = {
  blue: [1.17, 1.02, 0.65],
  green: [1.14, 0.72, 1.09],
  amber: [0.67, 0.93, 1.2],
  neutral: [1, 1, 1]
};

export function chart(scene, width = 128, height = 128) {
  const data = new Uint16Array(width * height * 4);
  const mask = [base.r16, base.g16, base.b16];
  for (let y = 0; y < height; y++) {
    const t = 0.12 + 0.68 * y / (height - 1);
    for (let x = 0; x < width; x++) {
      const p = 4 * (y * width + x);
      const rgb = x < width / 4 ? scenes.neutral : scenes[scene];
      const tr = [0.953 * t * rgb[0] + 0.012, t * rgb[1], 1.035 * t * rgb[2] - 0.007];
      for (let c = 0; c < 3; c++) {
        const noise = ((x * 83 + y * 61 + c * 29) % 101) - 50;
        data[p + c] = Math.round(mask[c] * tr[c] + noise);
      }
      data[p + 3] = 65535;
    }
  }
  return { width, height, data };
}

export function measure({ data, width, height }) {
  const neutral = [], subject = [0, 0, 0];
  let clipped = 0, n = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const lo = Math.min(data[i], data[i + 1], data[i + 2]);
    const hi = Math.max(data[i], data[i + 1], data[i + 2]);
    if (lo === 0 || hi === 65535) clipped++;
    if (x < width / 4) neutral.push((hi - lo) / 257);
    else if (y >= height / 4 && y < height * 0.75) {
      for (let c = 0; c < 3; c++) subject[c] += data[i + c];
      n++;
    }
  }
  neutral.sort((a, b) => a - b);
  return {
    mean: neutral.reduce((a, b) => a + b) / neutral.length,
    p95: neutral[Math.floor(0.95 * neutral.length)],
    clippedPercent: clipped * 100 / (width * height),
    rgb: subject.map(v => Math.round(v / (n * 257)))
  };
}
