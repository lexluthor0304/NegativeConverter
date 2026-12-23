import { rawColourOf, RAW_COLOUR_CAMERA } from '../codecs/rawColour.js';

// A film base is a colour in the primaries its scan was decoded in, and the print
// model takes the dyes apart for those (silvercore/print/filmLayers.js): a RAW kept
// in the camera's own colour says so on every base that is measured on it.
export function scanFilmBase(base, file) {
  return base && file && rawColourOf(file) === RAW_COLOUR_CAMERA ? { ...base, primaries: RAW_COLOUR_CAMERA } : base;
}
