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
