// Where on its scan the colours of a photo are read.
import { cropWithinArea, imageAreaFromDetection } from './analysisRegion.js';
import { picturesOf } from './pictureCuts.js';

/**
 * What a frame that was found says about it (autoFrameMeta): its picture (`imageArea`), or the
 * `pictures` of a scan of several.
 */
export function colourAreaOf(result, source) {
  return result.pictures ? { imageArea: null, pictures: result.pictures } : { imageArea: imageAreaFromDetection(result, source) };
}

/**
 * The area itself, as four corners in fractions of the scan: the picture, or else what a person
 * cut or the one of several windows that was picked (`analysisArea`). A strip is one film: all
 * its pictures, or those that a cut left whole, are measured one by one and printed as one, and
 * this is a list of their areas then. A cut inside one of them is read as that picture. Null:
 * all there is.
 */
export function sampledArea(meta) {
  if (meta?.imageArea) return meta.imageArea;
  const cut = meta?.analysisArea || null, pictures = (picturesOf(meta) || []).map(({ corners }) => corners);
  const kept = cut ? pictures.filter((corners) => cropWithinArea(cut, corners)) : pictures;
  return kept.length > 1 ? kept : kept[0] || pictures.find((corners) => cropWithinArea(corners, cut)) || cut;
}

/** Whether a cut of a strip shows pictures that are known: nothing in it has to be looked for. */
export const showsPictures = (meta, cut) => sampledArea({ analysisArea: cut, pictures: meta?.pictures }) !== cut;

/**
 * What is said about a photo that shows its whole scan again: a strip is read in all its
 * pictures then, and any other photo still where it was cut, which had no border in it.
 */
export const uncutArea = (meta) => ({ ...meta, appliedMode: 'none', ...(picturesOf(meta) ? { analysisArea: null } : {}) });

/** How many pictures the sample of that area holds (sampleAnalysisArea). */
export function picturesSampled(meta) {
  const area = sampledArea(meta);
  return Array.isArray(area?.[0]) ? area.length : 1;
}
