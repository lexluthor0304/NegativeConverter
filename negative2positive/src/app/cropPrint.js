import { createAreaResampler } from './areaResample.js';
import { imageAreaFromWorkingRect } from '../analysis/analysisRegion.js';
import { sampledArea } from '../analysis/colourArea.js';

// What is cut is the picture, so a crop is made on the print and not on its negative: the
// whole scan, converted with the photo's own measurement and settings. What lies around the
// picture prints with it, the film's edge black and its holder white.
//
// The scan is reduced for this once, in slices between the page's other work; a setting that
// changes only has the reduced scan converted again. Both go with the scan they were made from.
const LONG_SIDE = 1800;
const SLICE_MS = 8;

/**
 * source(): { image, space } the crop view draws, or null. convert({ imageData, settings,
 * adjust, options }): the finished picture. surfaceOf(imageData): what a canvas can draw.
 * keyOf(value): equal for equal settings. pause(): lets the page do its other work.
 */
export function createCropPrints({ state, source, buildRouterSettings, buildAdjustmentSettings, analysisSample, convert, surfaceOf, keyOf, pause }) {
  const reductions = new WeakMap(), prints = new WeakMap();
  let running = null;

  // The scan the print is made from, once the photo has been converted.
  function whole() {
    const from = state.currentStep >= 3 ? source() : null;
    return from?.space === 'base' ? from.image : null;
  }

  function recipe(image) {
    const meta = state.autoFrame.lastDiagnostics;
    // Its colours are read where the photo's are: in its picture or pictures, else in what is cut now.
    const area = sampledArea(meta) ? { imageArea: meta.imageArea, analysisArea: meta.analysisArea, pictures: meta.pictures }
      : state.cropRegion ? { imageArea: imageAreaFromWorkingRect(state.cropRegion, state, image) } : null;
    const uncut = { ...state, rotationAngle: 0, mirrored: false, cropRegion: null, autoFrameMeta: area };
    const adjust = buildAdjustmentSettings(uncut);
    // Fog is measured over the picture as it is cut now: its map does not fit the whole scan.
    if (adjust.expiredAnalysis?.spatial) adjust.expiredAnalysis = { ...adjust.expiredAnalysis, spatial: null };
    return { settings: buildRouterSettings(uncut, image), adjust };
  }

  function keyFor({ settings, adjust }) {
    const { flatField, ...rest } = settings;
    return keyOf([adjust, rest], 1);
  }

  async function reduced(image, wanted) {
    if (reductions.has(image)) return reductions.get(image);
    const full = image.__image16?.data ? image.__image16 : image;
    const scale = Math.min(1, LONG_SIDE / Math.max(image.width, image.height));
    let plane = full;
    if (scale < 1) {
      const resampler = createAreaResampler(full, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
      for (let row = 0; row < resampler.height;) {
        const end = performance.now() + SLICE_MS;
        do { resampler.rows(row, row + 1); row++; } while (row < resampler.height && performance.now() < end);
        if (row < resampler.height) await pause();
        if (!wanted()) return null;
      }
      plane = { width: resampler.width, height: resampler.height, data: resampler.data };
    }
    // The scan itself, when it is that small, is not held a second time.
    if (plane !== full) reductions.set(image, plane);
    return plane;
  }

  // The print of `image` as the photo is set now, if there is one.
  function current(image = whole()) {
    const print = image && prints.get(image);
    return print && print.key === keyFor(recipe(image)) ? print.surface : null;
  }

  // Resolves with the print, or null when the photo is not converted, or was changed or left.
  function prepare() {
    const image = whole();
    if (!image) return Promise.resolve(null);
    const { settings, adjust } = recipe(image), key = keyFor({ settings, adjust });
    const print = prints.get(image);
    if (print?.key === key) return Promise.resolve(print.surface);
    if (running?.image === image && running.key === key) return running.promise;
    const run = running = { image, key, promise: null };
    const wanted = () => running === run && !image.released;
    run.promise = (async () => {
      const plane = await reduced(image, wanted);
      if (!plane || !wanted()) return null;
      const sample = analysisSample();
      const picture = await convert({
        imageData: plane, settings, adjust,
        options: { preview: true, scratch: true, includeAnalysisPreview: false, ...(sample ? { analysisImageData: sample } : {}) }
      });
      if (!picture || !wanted()) return null;
      const surface = await surfaceOf(picture);
      if (!wanted()) { surface.close?.(); return null; }
      print?.surface.close?.();
      prints.set(image, { key, surface });
      return surface;
    })().finally(() => { if (running === run) running = null; });
    return run.promise;
  }

  return { current, prepare };
}
