import { deflateSync } from 'node:zlib';
import { buildTiff, bytesEntry, longEntry, shortEntry } from '../src/workers/tiffWriter.js';

// Test data is specified in natural pixel order, before orientation. Pad
// partial tiles with zeros and store complete planes in TIFF order.
export function scanTiff(samples, width, height, {
  channels = 3, depth = 16, photo = 2, planar = false, tile = 0, strip = height,
  orientation = 1, alpha = null, compression = 1, profile = null, extra = [],
} = {}) {
  const blocks = [];
  const cols = tile || width;
  const rows = tile || strip;
  const planes = planar ? channels : 1;
  const n = channels / planes;
  for (let plane = 0; plane < planes; plane++) {
    for (let y = 0; y < height; y += rows) for (let x = 0; x < width; x += cols) {
      const lines = tile || Math.min(rows, height - y);
      const data = new DataView(new ArrayBuffer(cols * lines * n * depth / 8));
      let pos = 0;
      for (let j = 0; j < lines; j++) for (let i = 0; i < cols; i++) {
        for (let c = 0; c < n; c++) {
          const sample = i + x < width && y + j < height
            ? samples[((y + j) * width + x + i) * channels + plane * n + c] : 0;
          if (depth === 16) data.setUint16(pos, sample, true);
          else data.setUint8(pos, sample);
          pos += depth / 8;
        }
      }
      const bytes = new Uint8Array(data.buffer);
      blocks.push({ tag: tile ? 324 : 273, bytes: compression === 8 ? deflateSync(bytes) : bytes });
    }
  }
  return buildTiff({ entries: [
    longEntry(256, width), longEntry(257, height), shortEntry(258, Array(channels).fill(depth)),
    shortEntry(259, compression), shortEntry(262, photo), shortEntry(274, orientation),
    shortEntry(277, channels), shortEntry(284, planar ? 2 : 1),
    ...(tile ? [longEntry(322, tile), longEntry(323, tile)] : [longEntry(278, strip)]),
    longEntry(tile ? 325 : 279, blocks.map(b => b.bytes.length)),
    ...(alpha === null ? [] : [shortEntry(338, alpha)]),
    ...(profile ? [bytesEntry(34675, profile)] : []), ...extra,
  ], blocks });
}
