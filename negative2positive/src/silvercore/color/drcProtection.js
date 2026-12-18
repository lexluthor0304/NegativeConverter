export const DRC_LUMA = Object.freeze([0.2126, 0.7152, 0.0722]);

/**
 * Saturation protection, after the curves: a pixel the compression darkened
 * loses up to `protect` of its chroma (around its Rec. 709 luminance), in
 * proportion to its weight (drcProtectWeight: 255 at PROTECT_STOPS of
 * darkening). Brought down from the shoulder of the film's curve, highlights
 * regain colour the curve had compressed and can come back stronger and more
 * cast than they look; lifted shadows (which lose saturation instead) are
 * left alone.
 *
 * @param {{ width, height, data: Uint16Array }} image16 - the positive, in place
 * @param {Uint8Array} weights - one per pixel
 * @param {number} protect - drcMethodParams(settings).protect
 */
export function applyDrcProtection(image16, weights, protect) {
  if (!(protect > 0) || !weights || weights.length !== image16.width * image16.height) return image16;
  const d = image16.data;
  // The share of chroma each weight keeps (the same products as 1 - w * protect / 255).
  const k = protect / 255;
  const keepOf = new Float64Array(256);
  for (let w = 0; w < 256; w++) keepOf[w] = 1 - w * k;
  const lr = DRC_LUMA[0]; const lg = DRC_LUMA[1]; const lb = DRC_LUMA[2];
  for (let p = 0, n = weights.length; p < n; p++) {
    const w = weights[p];
    if (w === 0) continue;
    const keep = keepOf[w];
    const i = p << 2;
    const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
    const Y = lr * r + lg * g + lb * b;
    // Math.round(x) is floor(x + 0.5); the clamp to the 16-bit range first.
    let x = Y + (r - Y) * keep + 0.5;
    d[i] = x < 0 ? 0 : x >= 65535 ? 65535 : x | 0;
    x = Y + (g - Y) * keep + 0.5;
    d[i + 1] = x < 0 ? 0 : x >= 65535 ? 65535 : x | 0;
    x = Y + (b - Y) * keep + 0.5;
    d[i + 2] = x < 0 ? 0 : x >= 65535 ? 65535 : x | 0;
  }
  return image16;
}
