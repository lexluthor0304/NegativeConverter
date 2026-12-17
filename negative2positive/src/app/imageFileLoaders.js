import { allocPlane16, sharedPlanesAvailable, markDerivedEightBit } from './crossOriginIsolation.js';
import { settleRawColour, noteRawDecode, RAW_COLOUR_CAMERA } from './rawColour.js';

// The lists live in importFormats.js (#268, #321); kept here for importers.
export { RAW_LIKE_EXTENSIONS, isRawLikeFileName } from './importFormats.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

// Enough for the PNG signature + IHDR chunk header + IHDR payload.
export const IMAGE_SNIFF_BYTES = 128;

function asBytes(source) {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return null;
}

/**
 * Identify an image container from its leading bytes.
 *
 * Extension/MIME dispatch is not enough on its own: `File.type` is empty for
 * some drag-and-drop sources, so a 48-bit PNG scan can silently land in the
 * browser decoder and lose half its precision. This only classifies containers
 * we can act on — TIFF-based RAW containers (NEF/CR2/ARW/DNG…) all share the
 * plain TIFF magic, so extension routing stays authoritative for those.
 *
 * @param {ArrayBuffer|Uint8Array} source first bytes of the file
 * @returns {{kind: string, depth?: number, colorType?: number, littleEndian?: boolean} | null}
 */
export function sniffImageKind(source) {
  const bytes = asBytes(source);
  if (!bytes || bytes.length < 4) return null;

  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    // IHDR payload starts at 16: 8 signature + 4 length + 4 type.
    if (bytes.length >= 26 && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
      return { kind: 'png', depth: bytes[24], colorType: bytes[25] };
    }
    return { kind: 'png' };
  }

  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return { kind: 'jpeg' };

  if (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2A && bytes[3] === 0x00) {
    return { kind: 'tiff', littleEndian: true };
  }
  if (bytes[0] === 0x4D && bytes[1] === 0x4D && bytes[2] === 0x00 && bytes[3] === 0x2A) {
    return { kind: 'tiff', littleEndian: false };
  }

  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (/^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|heif|mif1|msf1)$/.test(brand)) return { kind: 'heif', brand };
    if (/^avi[fs]$/.test(brand)) return { kind: 'avif', brand };
    return { kind: 'iso-bmff', brand };
  }

  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return { kind: 'gif' };
  if (bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { kind: 'webp' };
  }

  return null;
}

// Every engine refuses beyond one of these; Chrome's 256 MP area cap is the
// most generous, Safari's 32767 px side the tightest of the ones that throw.
export const MAX_CANVAS_SIDE = 32767;
export const MAX_CANVAS_AREA = 268_435_456;
// iOS Safari historically silently produces a blank backing store past this
// area instead of throwing, so anything larger gets a read-back sanity check.
export const CANVAS_BLANK_PROBE_AREA = 16_777_216;

export function imageTooLargeError(width, height) {
  const err = new Error(`Image is too large for this browser to process (${width}x${height}).`);
  err.code = 'IMAGE_TOO_LARGE';
  err.width = width;
  err.height = height;
  return err;
}

/**
 * Throw a coded, translatable error instead of handing an over-limit size to a
 * canvas, which either throws a raw DOM error or silently returns black.
 */
export function assertCanvasSize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw imageTooLargeError(width, height);
  }
  if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE || width * height > MAX_CANVAS_AREA) {
    throw imageTooLargeError(width, height);
  }
  return true;
}

/**
 * A canvas that exceeded the platform limit reads back as transparent black.
 * Sampling the alpha channel catches that; scans are never fully transparent,
 * and we only probe past the size where the failure actually happens.
 */
export function looksLikeBlankReadback(data, width, height) {
  if (!data || width * height <= CANVAS_BLANK_PROBE_AREA) return false;
  const pixelCount = width * height;
  const samples = 512;
  const step = Math.max(1, Math.floor(pixelCount / samples));
  for (let i = 0; i < pixelCount; i += step) {
    if (data[i * 4 + 3] !== 0) return false;
  }
  return true;
}

export function isPngFile(file) {
  return String(file?.type || '').toLowerCase() === 'image/png'
    || /\.png$/i.test(String(file?.name || ''));
}

// The colour the file is decoded into (rawColour.js), decided from its
// embedded preview before its first decode and the same for every later one.
async function withRawColour(options) {
  const file = options?.sourceBlob;
  const decided = !file || typeof file.name !== 'string' || options.cameraColour !== undefined;
  const camera = decided ? options?.cameraColour === true : await settleRawColour(file) === RAW_COLOUR_CAMERA;
  noteRawDecode(camera);
  return camera && !decided ? { ...options, cameraColour: true } : options;
}

export async function loadRawImageData(buffer, fileName, options) {
  const { loadRawFile } = await import('./rawFileLoader.js');
  return loadRawFile(buffer, fileName, await withRawColour(options));
}

export async function loadRawImageDataPreview(buffer, fileName, options) {
  const { loadRawFile } = await import('./rawFileLoader.js');
  return loadRawFile(buffer, fileName, { ...(await withRawColour(options)), preview: true });
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw signal.reason?.name === 'AbortError' ? signal.reason
    : new DOMException('Image decode was aborted', 'AbortError');
}

/**
 * Decode a PNG buffer.
 *
 * Only genuinely 16-bit PNGs go through png-rs in a disposable decode worker
 * (with a synchronous fallback when workers are unavailable). Everything else — 8-bit, palette,
 * 1/2/4-bit, interlaced, tRNS — is handed to the browser decoder, which is
 * off-thread, handles every colour type correctly and costs ~1/5 the memory.
 */
export async function loadPngImageData(buffer, { signal = null, sharedPlanes = false, reserveDecode = null } = {}) {
  const aborted = () => signal?.reason?.name === 'AbortError' ? signal.reason
    : new DOMException('PNG decode was aborted', 'AbortError');
  if (signal?.aborted) throw aborted();
  let admissionError = null;
  const admit = async (size) => {
    throwIfAborted(signal);
    try { if (reserveDecode) await reserveDecode(size); }
    catch (error) { admissionError = error; throw error; }
    throwIfAborted(signal);
  };
  const options = { signal, sharedPlanes, ...(reserveDecode ? { reserveDecode: admit } : {}) };
  const header = sniffImageKind(buffer);
  const sixteenBit = header?.kind === 'png' && header.depth === 16;

  if (!sixteenBit && typeof createImageBitmap === 'function' && typeof Blob === 'function') {
    try {
      const image = await loadStandardImage(new Blob([buffer], { type: 'image/png' }), options);
      if (signal?.aborted) throw aborted();
      return image;
    } catch (err) {
      if (signal?.aborted) throw aborted();
      if (err?.name === 'AbortError' || err === admissionError) throw err;
      if (err?.code === 'IMAGE_TOO_LARGE') throw err;
      // Fall through: png-rs also handles palette/low-bit-depth correctly.
    }
  }

  const { decodeScanInWorker } = await import('./scanDecodeClient.js');
  throwIfAborted(signal);
  // `sharedPlanes` (#264): a 16-bit PNG's plane in shared memory where the
  // page is cross-origin isolated (the editor's scans).
  const decoded = await decodeScanInWorker(buffer, 'png', options);
  if (decoded) return decoded;
  if (signal?.aborted) throw aborted();
  const { loadPngFile } = await import('./pngFileLoader.js');
  throwIfAborted(signal);
  // Worker unavailability and lazy fallback imports yield too.
  if (reserveDecode) await admit({ kind: 'scan' });
  throwIfAborted(signal);
  const alloc = sharedPlanes && sharedPlanesAvailable() ? (length) => allocPlane16(length, { shared: true }) : null;
  const image = loadPngFile(buffer, { alloc });
  if (image.__iccProfile) {
    const { normalizeScanColor } = await import('../silvercore/color/iccTransform.js');
    await normalizeScanColor(image, signal);
  }
  if (image.__image16) markDerivedEightBit(image);
  return image;
}

// No eager __image16 in either path below: an 8-bit source holds no extra
// precision, and silverAdapter promotes to 16-bit on demand — on the cropped
// region instead of the full scan. For a 90+ MP scan the eager mirror cost
// ~750 MB and a 370M-iteration loop at load time.

function imageSourceToImageData(source, width, height) {
  assertCanvasSize(width, height);
  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = width;
  tempCanvas.height = height;
  // willReadFrequently keeps the canvas on the CPU, so the immediate
  // getImageData below avoids a GPU readback of the whole scan.
  const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
  if (!tempCtx) throw imageTooLargeError(width, height);
  tempCtx.drawImage(source, 0, 0);
  const imageData = tempCtx.getImageData(0, 0, width, height);
  if (looksLikeBlankReadback(imageData.data, width, height)) {
    throw imageTooLargeError(width, height);
  }
  return imageData;
}

function decodeFailureError(file) {
  const name = String(file?.name || '');
  const type = String(file?.type || '');
  const err = new Error(`Could not decode ${name || 'image'} (${type || 'unknown type'})`);
  // HEIC/HEIF is what phone camera rolls hand over and what Chrome/Firefox
  // cannot decode; it deserves its own message instead of "[object Event]".
  err.code = /\.(heic|heif|hif)$/i.test(name) || /hei[cf]/i.test(type)
    ? 'HEIC_DECODE_FAILED'
    : 'IMAGE_DECODE_FAILED';
  return err;
}

async function sniffBlobHeader(file) {
  if (!file || typeof file.slice !== 'function') return null;
  try {
    const head = await file.slice(0, IMAGE_SNIFF_BYTES).arrayBuffer();
    return sniffImageKind(head);
  } catch {
    return null;
  }
}

export async function loadStandardImage(file, { signal = null, reserveDecode = null, sharedPlanes = false } = {}) {
  const admit = async () => {
    throwIfAborted(signal);
    if (reserveDecode) await reserveDecode({ kind: 'scan' });
    throwIfAborted(signal);
  };
  throwIfAborted(signal);
  // Route by content, not by name: a 16-bit PNG whose File.type is empty would
  // otherwise be flattened to 8 bits here without any warning.
  const sniffed = await sniffBlobHeader(file);
  throwIfAborted(signal);
  if (sniffed?.kind === 'png' && sniffed.depth === 16) {
    const buffer = await file.arrayBuffer();
    throwIfAborted(signal);
    return loadPngImageData(buffer, { signal, reserveDecode, sharedPlanes });
  }

  // Preferred path. Chromium decodes Blob-sourced ImageBitmaps off the main
  // thread; WebKit (WKWebView, WebKitGTK) decodes them synchronously on the
  // calling thread, so there this still blocks the page for the decode.
  if (typeof createImageBitmap === 'function') {
    if (reserveDecode) await admit();
    throwIfAborted(signal);
    try {
      const bitmap = await createImageBitmap(file);
      try {
        throwIfAborted(signal);
        return imageSourceToImageData(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    } catch (err) {
      throwIfAborted(signal);
      if (err?.name === 'AbortError') throw err;
      if (err?.code === 'IMAGE_TOO_LARGE') throw err;
      // Fall through to the <img> path (unsupported format edge cases).
    }
  }

  const img = new Image();
  if (reserveDecode) await admit();
  throwIfAborted(signal);
  const nativeImage = new Promise((resolve, reject) => {
    let objectUrl = null;
    let finished = false;
    const finish = (error, image) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener?.('abort', onAbort);
      img.onload = img.onerror = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      img.src = '';
      if (error) reject(error); else resolve(image);
    };
    const onAbort = () => {
      try { throwIfAborted(signal); } catch (error) { finish(error); }
      img.src = '';
    };

    img.onload = () => {
      try {
        throwIfAborted(signal);
        finish(null, imageSourceToImageData(img, img.width, img.height));
      } catch (err) {
        finish(err);
      }
    };

    img.onerror = () => {
      // The raw event stringifies to "[object Event]"; reject with something
      // the UI can actually translate.
      try { throwIfAborted(signal); } catch (error) { finish(error); return; }
      finish(decodeFailureError(file));
    };

    signal?.addEventListener?.('abort', onAbort, { once: true });
    if (signal?.aborted) { onAbort(); return; }
    try {
      objectUrl = URL.createObjectURL(file);
      img.src = objectUrl;
    } catch (error) { finish(error); }
  });
  try { return await nativeImage; }
  catch (error) {
    throwIfAborted(signal);
    if (error?.name === 'AbortError') throw error;
    if (error?.code === 'IMAGE_TOO_LARGE') throw error;
    if (sniffed?.kind !== 'heif' && !/\.(heic|heif|hif)$/i.test(file?.name || '') && !/hei[cf]/i.test(file?.type || '')) throw error;
    const { decodeHeifInWorker } = await import('./heifLoader.js');
    throwIfAborted(signal);
    const decoded = await decodeHeifInWorker(file, { signal, reserveDecode });
    throwIfAborted(signal);
    assertCanvasSize(decoded.width, decoded.height);
    return new ImageData(new Uint8ClampedArray(decoded.data), decoded.width, decoded.height);
  }
}
