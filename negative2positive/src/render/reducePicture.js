// The longer side of a photo's tile, in the strip and on the contact sheet. A tile 190 px wide
// is sharp on a screen of two pixels to one, and one filled with the roll still reads.
export const TILE_SIDE = 384;

// So many source pixels are read at most: enough to average a tile's, while a screen-size
// stand-in for a photo stays a plain sample, a few ms from a frame of any size.
const MOST_READS = 1_600_000;
const MOST_ACROSS = 4;

/**
 * A finished RGBA picture (sRGB numbers) reduced to `maxSize` on its longer side, never
 * enlarged: each pixel is the mean of up to 4 x 4 spread over what it covers. `source` keeps
 * its pixels; the result has its own.
 */
export function reducePicture(source, maxSize = TILE_SIDE) {
  const scale = Math.min(1, maxSize / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const most = Math.min(MOST_ACROSS, Math.max(1, Math.floor(Math.sqrt(MOST_READS / (width * height)))));
  const across = Math.min(most, Math.max(1, Math.round(1 / scale)));
  const data = new Uint8ClampedArray(width * height * 4);
  if (across === 1) copyPixels(source, data, width, height, scale);
  else averagePixels(source, data, width, height, across);
  return { data, width, height };
}

function copyPixels(source, data, width, height, scale) {
  const at = (i, size) => Math.min(size - 1, Math.floor(i / scale));
  const from = source.data;
  if ((from instanceof Uint8ClampedArray || from instanceof Uint8Array) && from.byteOffset % 4 === 0) {
    // Whole pixels at a time.
    const words = new Uint32Array(from.buffer, from.byteOffset, from.length >> 2), to = new Uint32Array(data.buffer);
    const columns = Int32Array.from({ length: width }, (_, x) => at(x, source.width));
    for (let y = 0; y < height; y++) {
      const row = at(y, source.height) * source.width, out = y * width;
      for (let x = 0; x < width; x++) to[out + x] = words[row + columns[x]];
    }
    return;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (at(y, source.height) * source.width + at(x, source.width)) * 4;
      data.set(from.subarray(i, i + 4), (y * width + x) * 4);
    }
  }
}

function averagePixels(source, data, width, height, across) {
  const from = source.data, sum = new Uint32Array(width * 4);
  // The middles of `across` equal parts of each output pixel, in source pixels.
  const places = (size, count) => Int32Array.from({ length: count * across },
    (_, i) => Math.min(size - 1, Math.floor((i + .5) / across * size / count)));
  const columns = places(source.width, width).map(x => x * 4), rows = places(source.height, height);
  const all = across * across;
  for (let y = 0; y < height; y++) {
    sum.fill(0);
    for (let j = 0; j < across; j++) {
      const row = rows[y * across + j] * source.width * 4;
      for (let x = 0, c = 0, o = 0; x < width; x++, o += 4) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < across; k++, c++) {
          const i = row + columns[c];
          r += from[i]; g += from[i + 1]; b += from[i + 2]; a += from[i + 3];
        }
        sum[o] += r; sum[o + 1] += g; sum[o + 2] += b; sum[o + 3] += a;
      }
    }
    for (let i = 0, out = y * width * 4; i < sum.length; i++) data[out + i] = sum[i] / all;
  }
}
