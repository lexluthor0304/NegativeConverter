// Keep room for the full-resolution decode and its input even when a
// provisional RAW has already been installed. The main ledger accounts for
// existing photos, other workers and outstanding reservations.
import { estimateRawDecodeBytes } from './rawDecodeEstimate.js';

export function rawStageBudget({ width, height, fileBytes = 0, memory } = {}) {
  if (!memory || !Number.isFinite(memory.budget)) return null;
  if (!(width > 0 && height > 0)) return { preview: false, concurrent: false };
  const available = Math.max(0, memory.budget - (memory.retained || 0) - (memory.reserved || 0));
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
  const input = Math.max(0, Number(fileBytes) || 0);
  const full = estimateRawDecodeBytes(width, height) + input;
  // Once the preview worker exits, its 16-bit RGBA plane and 8-bit mirror
  // remain until promotion. Overlapping the workers needs two complete heaps.
  return {
    preview: full + 12 * w * h <= available,
    concurrent: full + estimateRawDecodeBytes(w, h) + input <= available,
  };
}
