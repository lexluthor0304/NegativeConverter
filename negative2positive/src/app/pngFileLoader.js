import { assertCanvasSize } from './imageFileLoaders.js';

// This module is lazy in both the scan worker and the main-thread fallback.
// Compile once per realm. Only the small, per-decode instance owns WASM memory.
async function loadDecoder() {
  const url = new URL('../workers/png-decode.wasm', import.meta.url);
  if (url.protocol === 'file:') {
    const fs = 'node:fs/promises';
    const { readFile } = await import(/* @vite-ignore */ fs);
    return WebAssembly.compile(await readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`PNG decoder unavailable (${response.status})`);
  return WebAssembly.compile(await response.arrayBuffer());
}
const decoder = await loadDecoder();

// Samples per pixel for each PNG colour type.
// 0 = greyscale, 2 = truecolour, 3 = palette (one index per pixel),
// 4 = greyscale+alpha, 6 = truecolour+alpha.
const PNG_CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function pngChannelCount(colorType) {
  const channels = PNG_CHANNELS_BY_COLOR_TYPE[colorType];
  return channels === undefined ? 0 : channels;
}

export function isNativeSixteenBitPng(colorType, depth) {
  return depth === 16 && pngChannelCount(colorType) > 0 && colorType !== 3;
}

// png-rs expands palettes, tRNS and sub-byte greys. Each non-interlaced
// row or sparse Adam7 row lands directly in the final planes. Preserve
// straight alpha and every low byte, including in shared-memory planes.
export function loadPngFile(buffer, { alloc = null } = {}) {
  const input = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!input.length || input.length > 0xffffffff) throw new Error('Invalid PNG length');
  let width, height, channels, rgba8, rgba16, profile;
  const instance = new WebAssembly.Instance(decoder, { scan: {
    copy_input(offset, ptr, length) {
      new Uint8Array(instance.exports.memory.buffer, ptr, length).set(input.subarray(offset, offset + length));
    },
    profile(ptr, length) {
      profile = new Uint8Array(instance.exports.memory.buffer, ptr, length).slice();
    },
    begin(w, h, count, depth) {
      assertCanvasSize(w, h);
      width = w;
      height = h;
      channels = count;
      const length = w * h * 4;
      if (depth === 16) rgba16 = alloc ? alloc(length) : new Uint16Array(length);
      rgba8 = new Uint8ClampedArray(length);
    },
    row(ptr, length, y, x, step) {
      const bytes = new Uint8Array(instance.exports.memory.buffer, ptr, length);
      const green = channels >= 3 ? 1 : 0, blue = green * 2;
      const alpha = channels === 2 || channels === 4;
      let dst = 4 * (y * width + x);
      const stride = 4 * step;
      if (rgba16) {
        const ai = (channels - 1) * 2;
        for (let i = 0; i < length; i += channels * 2, dst += stride) {
          const g = i + green * 2, b = i + blue * 2;
          rgba16[dst] = (bytes[i] << 8) | bytes[i + 1];
          rgba16[dst + 1] = (bytes[g] << 8) | bytes[g + 1];
          rgba16[dst + 2] = (bytes[b] << 8) | bytes[b + 1];
          rgba16[dst + 3] = alpha ? (bytes[i + ai] << 8) | bytes[i + ai + 1] : 65535;
          rgba8[dst] = bytes[i];
          rgba8[dst + 1] = bytes[g];
          rgba8[dst + 2] = bytes[b];
          rgba8[dst + 3] = alpha ? bytes[i + ai] : 255;
        }
      } else {
        for (let i = 0; i < length; i += channels, dst += stride) {
          rgba8[dst] = bytes[i];
          rgba8[dst + 1] = bytes[i + green];
          rgba8[dst + 2] = bytes[i + blue];
          rgba8[dst + 3] = alpha ? bytes[i + channels - 1] : 255;
        }
      }
    }
  } });
  if (!instance.exports.decode_png(input.length)) throw new Error('Invalid or incomplete PNG');
  const image = new ImageData(rgba8, width, height);
  if (profile) image.__iccProfile = profile;
  if (rgba16) image.__image16 = { width, height, data: rgba16 };
  return image;
}
