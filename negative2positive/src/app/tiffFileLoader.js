import { compileWasm } from '../runtime/compileWasm.js';
import { toImageData8 } from '../silvercore/util/image16.js';
import { assertCanvasSize } from './imageFileLoaders.js';

const decoder = await compileWasm(new URL('../workers/tiff-decode.wasm', import.meta.url), 'TIFF decoder');
const errors = [
  null, 'Invalid TIFF directory', 'Unsupported TIFF pixel format',
  'TIFF strip or tile exceeds device limits', 'Invalid TIFF colour profile', 'Damaged TIFF pixel data',
];
const codes = [null, 'TIFF_INVALID', 'TIFF_UNSUPPORTED_PHOTOMETRIC', 'DEVICE_MEMORY_LIMIT', 'ICC_PROFILE_ERROR', 'TIFF_DECODE_ERROR'];

// The output pixel index is origin + x * step + y * stride. Orient while
// copying, including separately stored channels and padded edge tiles.
function placement(w, h, orientation) {
  const end = w * h - 1;
  const map = [
    null, [0, 1, w], [w - 1, -1, w], [end, -1, -w], [end - w + 1, 1, -w],
    [0, h, 1], [h - 1, h, -1], [end, -h, -1], [end - h + 1, -h, 1],
  ];
  return map[orientation] || map[1];
}

// No host file system, environment variables, terminal or clock access.
// LibTIFF receives only the in-memory read/seek callbacks in scan.c.
const unavailable = () => 52; // WASI ENOSYS
const wasi = {
  clock_time_get: unavailable, fd_close: unavailable, fd_seek: unavailable, fd_write: unavailable,
  environ_sizes_get: unavailable, environ_get: unavailable,
};

export function decodeTiffBuffer(buffer, { alloc = null } = {}) {
  const input = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (input.length < 8 || input.length > 0xffffffff) throw new Error('Invalid TIFF length');
  let width, height, channels, grey, invert, associated, max, origin, step, stride;
  let pixels, profile;
  const instance = new WebAssembly.Instance(decoder, {
    wasi_snapshot_preview1: wasi,
    env: { emscripten_notify_memory_growth() {} },
    tiff: {
      copy(offset, ptr, length) {
        if (offset + length > input.length) throw new RangeError('Truncated TIFF');
        new Uint8Array(instance.exports.memory.buffer, ptr, length).set(input.subarray(offset, offset + length));
      },
      profile(ptr, length) {
        profile = new Uint8Array(instance.exports.memory.buffer, ptr, length).slice();
      },
      begin(w, h, depth, count, photo, alpha, orientation) {
        assertCanvasSize(w, h);
        [origin, step, stride] = placement(w, h, orientation);
        [width, height] = orientation >= 5 && orientation <= 8 ? [h, w] : [w, h];
        channels = count;
        grey = photo < 2;
        invert = photo === 0;
        associated = alpha === 1 && (count === 2 || count === 4);
        max = depth === 16 ? 65535 : 255;
        const length = w * h * 4;
        pixels = depth === 16 ? (alloc ? alloc(length) : new Uint16Array(length)) : new Uint8ClampedArray(length);
      },
      row(ptr, x, y, count, plane) {
        const n = plane < 0 ? channels : 1;
        const heap = instance.exports.memory.buffer;
        const src = max === 65535 ? new Uint16Array(heap, ptr, count * n) : new Uint8Array(heap, ptr, count * n);
        let dst = (origin + x * step + y * stride) * 4;
        const delta = step * 4;
        if (plane < 0 && n === 4 && step === 1) {
          pixels.set(src, dst);
        } else if (plane >= 0) {
          // A planar alpha channel is the second grey or fourth RGB plane.
          const offset = grey && plane === 1 ? 3 : plane;
          for (let i = 0; i < count; i++, dst += delta) {
            const value = invert && !plane ? max - src[i] : src[i];
            pixels[dst + offset] = value;
            if (grey && !plane) pixels[dst + 1] = pixels[dst + 2] = value;
            if (channels === 3 && !plane) pixels[dst + 3] = max;
          }
        } else if (grey) {
          for (let i = 0; i < src.length; i += n, dst += delta) {
            pixels[dst] = pixels[dst + 1] = pixels[dst + 2] = invert ? max - src[i] : src[i];
            pixels[dst + 3] = n === 2 ? src[i + 1] : max;
          }
        } else {
          for (let i = 0; i < src.length; i += n, dst += delta) {
            pixels[dst] = src[i];
            pixels[dst + 1] = src[i + 1];
            pixels[dst + 2] = src[i + 2];
            pixels[dst + 3] = n === 4 ? src[i + 3] : max;
          }
        }
      },
    },
  });
  instance.exports._initialize();
  const status = instance.exports.decode(input.length);
  if (status || !pixels) throw Object.assign(new Error(errors[status] || errors[1]), { code: codes[status] || codes[1] });
  if (associated) {
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha === max) continue;
      const scale = alpha === 0 ? 0 : max / alpha;
      for (let c = i; c < i + 3; c++) pixels[c] = Math.min(max, Math.round(pixels[c] * scale));
    }
  }
  const plane = max === 65535 ? { width, height, data: pixels } : null;
  const image = plane ? toImageData8(plane) : new ImageData(pixels, width, height);
  if (plane) image.__image16 = plane;
  if (profile) image.__iccProfile = profile;
  return image;
}
