import { isPrintModel } from '../silvercore/print/printLooks.js';
import { sanitizeFilmBaseForSettings } from '../analysis/filmBaseDetection.js';

// The print reads the densities of a picture over the film without one. Where a scan shows
// some of that film its colour is measured there: on the rim around the picture in its holder
// (analysis/rebate.js), beside the perforations (analysis/perforationRows.js), along the edge
// with the film's own print (analysis/filmEdgeReader.js). A guess from the picture is off by a
// quarter of a stop in the median, this by a hundredth at most (docs/print-model.md).
export const CLEAR_FILM = 'rebate';

export function isMeasuredBase(base) {
  return base?.method === CLEAR_FILM || base?.method === 'manual' || base?.method === 'picked';
}

/** The film base for a colour that was read off clear film, in 8-bit levels ([r, g, b] or { r, g, b }). */
export function clearFilmBase(colour, { primaries } = {}) {
  const [r, g, b] = (Array.isArray(colour) ? colour : [colour.r, colour.g, colour.b]).map(Number);
  return sanitizeFilmBaseForSettings({
    r, g, b, r16: r * 257, g16: g * 257, b16: b * 257,
    method: CLEAR_FILM, bare: true, confidence: .95, precision: 8, ...(primaries ? { primaries } : {})
  });
}

/**
 * `settings` with the base read off clear film. What a person measured stays, and so does the
 * base of the older colour models: they were tuned on the one that is read off the picture.
 */
export function onClearFilm(settings, colour) {
  if (!colour || !isPrintModel(settings.coreColorModel) || isMeasuredBase(settings.filmBase)) return settings;
  return { ...settings, filmBase: clearFilmBase(colour, settings.filmBase || {}) };
}
