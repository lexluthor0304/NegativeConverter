// Focus peaking for the live view of a scan: the pixels where the camera's
// picture has fine detail (film grain, the edge of a line) are painted in one
// colour over the converted view, so the sharpest focus is the one that lights
// up most. Pure functions on pixel arrays.
//
// The measure is the luminance step across a pixel (left to right plus top to
// bottom), as a fraction of the frame's own tonal range (1st to 99th
// percentile): a negative on a light table is a low-contrast picture, and a
// fixed step in 8-bit levels would never light on it. The threshold is fixed
// on that scale, so a frame that is out of focus everywhere lights nothing.

// 0.4: on a real negative at 1280 px it lights 3.7 % of the picture in focus,
// half of that blurred by 1.5 pixels and a fifteenth blurred by 3.
export const FOCUS_PEAKING_THRESHOLD = 0.4;
// A frame with next to no tonal range (the lens cap, the bare light table)
// has nothing to focus on: its noise is not detail.
const MIN_RANGE = 24;

function luminance(data, pixels) {
  const luma = new Uint8Array(pixels);
  for (let i = 0, p = 0; i < pixels; i++, p += 4) luma[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  return luma;
}

function tonalRange(luma) {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < luma.length; i++) histogram[luma[i]]++;
  const cut = luma.length * 0.01;
  let low = 0, high = 255;
  for (let sum = 0; low < 255 && (sum += histogram[low]) <= cut;) low++;
  for (let sum = 0; high > 0 && (sum += histogram[high]) <= cut;) high--;
  return high - low;
}

/**
 * The in-focus pixels of an RGBA frame: a Uint8Array of width × height, 1
 * where the detail passes the threshold. `count` is how many do.
 */
export function focusPeakingMask(data, width, height, { threshold = FOCUS_PEAKING_THRESHOLD } = {}) {
  const mask = new Uint8Array(width * height);
  if (width < 3 || height < 3) return { mask, width, height, count: 0 };
  const luma = luminance(data, width * height);
  const range = tonalRange(luma);
  if (range < MIN_RANGE) return { mask, width, height, count: 0 };
  const limit = threshold * range;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    let i = y * width + 1;
    for (let x = 1; x < width - 1; x++, i++) {
      const step = Math.abs(luma[i + 1] - luma[i - 1]) + Math.abs(luma[i + width] - luma[i - width]);
      if (step > limit) { mask[i] = 1; count++; }
    }
  }
  return { mask, width, height, count };
}

/**
 * Paints a mask over an RGBA picture of any size (the converted view is
 * smaller than the frame the mask was measured on): a picture pixel takes the
 * colour when any mask pixel it covers is set.
 */
export function paintFocusPeaking(target, peaking, color = [255, 48, 48]) {
  if (!peaking?.count) return target;
  const { mask, width: maskWidth, height: maskHeight } = peaking;
  const { data, width, height } = target;
  const scaleX = width / maskWidth, scaleY = height / maskHeight;
  for (let y = 0; y < maskHeight; y++) {
    const row = Math.min(height - 1, Math.floor(y * scaleY)) * width;
    for (let x = 0, i = y * maskWidth; x < maskWidth; x++, i++) {
      if (!mask[i]) continue;
      const p = (row + Math.min(width - 1, Math.floor(x * scaleX))) * 4;
      data[p] = color[0]; data[p + 1] = color[1]; data[p + 2] = color[2]; data[p + 3] = 255;
    }
  }
  return target;
}
