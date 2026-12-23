import { resolveAnalysisRegion } from '../analysis/analysisRegion.js';
import { picturesOf } from '../analysis/pictureCuts.js';
import { convertFrameWithRouter } from '../pipeline/conversionRouter.js';
import { displayLevelGeometry, resampleDisplayLevel } from '../render/displayPreview.js';
import { cropImageDataRegion } from '../runtime/imageDataOps.js';

const WIDEST = 3 / 2; // of a small print: a panorama as wide as the others would be a sliver

// The display's negative reduced to `maxSide` with the display filter, as an Image16.
export function sampleOfLevel(level, maxSide) {
  const geometry = displayLevelGeometry(level);
  const scale = Math.min(1, maxSide / Math.max(geometry.sourceWidth, geometry.sourceHeight));
  const target = { width: Math.max(1, Math.floor(geometry.sourceWidth * scale)), height: Math.max(1, Math.floor(geometry.sourceHeight * scale)) };
  if (geometry.k === 1 && target.width >= level.width && target.height >= level.height) return level;
  return resampleDisplayLevel(level, geometry, target);
}

/**
 * What a small print shows of a photo of this size, in shares of it: all; of a panorama its
 * middle; of a strip the `picture` in its middle.
 */
export function partShown({ width, height }, picture = null) {
  const part = picture || { left: 0, top: 0, width: 1, height: 1 };
  const wide = part.width * width / (part.height * height);
  if (wide <= WIDEST) return part;
  const share = part.width * WIDEST / wide;
  return { ...part, left: part.left + (part.width - share) / 2, width: share };
}

/**
 * Small prints of the open photo under settings other than its own: the ring-around, the
 * looks and the darkroom's test strip. They are made from the display's negative (#248):
 * the scan itself is never read for them. Their colours are read where the photo's are.
 */
export function createSamplePrints({ state, baseSizeSource, buildRouterSettings, applyAdjustmentsToBuffer, usesSilverCoreConversion, getColorAnalysisSample }) {
  const samples = new WeakMap();
  const negative = () => state.displayLevelImageData || state.conversionSourceImageData;
  function sample(maxSide) {
    const level = negative();
    let sizes = samples.get(level);
    if (!sizes) samples.set(level, sizes = new Map());
    if (!sizes.has(maxSide)) sizes.set(maxSide, sampleOfLevel(level, maxSide));
    return sizes.get(maxSide);
  }
  function part() {
    const { sourceWidth: width, sourceHeight: height } = displayLevelGeometry(negative());
    const pictures = picturesOf(state.autoFrame.lastDiagnostics), corners = pictures?.[pictures.length >> 1].corners;
    const { left, top, ...share } = partShown({ width, height }, corners && resolveAnalysisRegion({ ...state, autoFrameMeta: { imageArea: corners } }, baseSizeSource()));
    return { left, top, ...share, reach: Math.max(share.width * width, share.height * height) / Math.max(width, height) };
  }
  return {
    ready: () => Boolean(state.currentStep >= 3 && negative() && usesSilverCoreConversion(state)),
    // The photo as it would print with `changes` made to its settings, or the part of it that a
    // small print shows (`cut`), `maxSide` on its longer side.
    async print(changes, maxSide, { cut = false } = {}) {
      const shown = cut ? part() : null;
      const converted = await convertFrameWithRouter({
        imageData: sample(shown ? Math.round(maxSide / shown.reach) : maxSide),
        settings: buildRouterSettings({ ...state, autoFrameMeta: state.autoFrame.lastDiagnostics, ...changes }, baseSizeSource()),
        options: { preview: true, scratch: true, includeAnalysisPreview: false, analysisImageData: getColorAnalysisSample(state) }
      });
      const { width, height } = converted, print = new ImageData(width, height);
      applyAdjustmentsToBuffer(converted, state, print, 'preview');
      return shown && (shown.width < 1 || shown.height < 1) ? cropImageDataRegion(print, {
        left: Math.floor(shown.left * width), top: Math.floor(shown.top * height),
        width: Math.max(1, Math.floor(shown.width * width)), height: Math.max(1, Math.floor(shown.height * height))
      }) : print;
    }
  };
}
