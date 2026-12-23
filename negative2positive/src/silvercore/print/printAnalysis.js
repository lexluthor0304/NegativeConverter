// The print model's frame analysis, in the engine's per-channel form: levels as
// every colour model reports them, and in `print` what the print curve reads.

import { baseLevels, sensorLight, toeOf } from './filmLayers.js';
import { clearestLight, measureTones } from './greyNegative.js';
import { PRINT_GREYS, gridStops, measureGreys } from './printBalance.js';
import { printLevels } from './printCurve.js';
import { PRINT_MODEL } from './printLooks.js';
import { rollPrintData } from './printRoll.js';

/** Whether a conversion's resolved parameters use this model. */
export function usesPrintModel(params) {
  return params.colorModel === PRINT_MODEL && params.imageType !== 'positive';
}

const NAMES = ['ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'];
const LUMA = [0.3, 0.5, 0.2];
const LEVELS = PRINT_GREYS.length;

// Bare film is only what nothing in the picture outshines. A base that a real
// part of the picture (more than one cell in fifty) is brighter than was not
// bare film, whatever the recipe says.
const BRIGHTER = -0.6;
const TOLERATED = 0.02;
function provenBase(grid) {
  const stops = gridStops(grid, false);
  let seen = 0, brighter = 0;
  for (let i = 0; i < stops.length; i += 3) {
    if (!(stops[i] === stops[i])) continue;
    seen++;
    if ([0, 1, 2].some((c) => stops[i + c] - toeOf(c) < BRIGHTER)) brighter++;
  }
  return seen > 0 && brighter <= seen * TOLERATED;
}

// The greys of a picture too small or empty to say anything: a middle exposure of the
// average film.
const PLAIN = PRINT_GREYS.map((grey) => grey / 1.25);

// One channel's data as the engine keeps it.
const channelOf = (c, greys, print) => ({ ...printLevels(greys, c, print), meanPoint: 0.5, settingName: NAMES[c], print });

/**
 * channelData of a frame from its balance grid, by the resolved parameters of its
 * conversion: `printBase`, the scan's film base (16-bit codes), `printBaseBare`, whether
 * it was measured on bare film. In `print`: `luma`, the stops of the scene's four greys;
 * `cast`, how far this layer lies from them; `film`, the part of the cast the whole roll
 * shares (0 until a roll has been measured); `black`, the light of the picture's darkest
 * parts, and `white`, the luminance of its brightest; `spread`, the expected error of the
 * balance; `at`, where the film base lies in the scan (filmLayers.js, baseLevels), which a
 * recipe does not keep; `grey`, on a black and white negative, the light of its base.
 */
export function printChannelData(grid, { printBase: base, printBaseBare: bare = false, printGrey = false, scanPrimaries: primaries }) {
  return printGrey ? greyChannelData(grid, base) : colourChannelData(grid, base, Boolean(bare && base) && provenBase(grid), primaries);
}

function colourChannelData(grid, base, measured, primaries = 'srgb') {
  const { greys, spread, black, white } = measureGreys(gridStops(grid, measured), grid.columns, grid.rows, measured ? sensorLight(base, primaries) : null)
    || { greys: PLAIN.map((grey) => [grey, grey, grey]), spread: 1, black: null, white: null };
  const luma = greys.map((row) => row[0] * LUMA[0] + row[1] * LUMA[1] + row[2] * LUMA[2]);
  const at = base ? baseLevels(base, primaries) : [0, 0, 0];
  return NAMES.map((_, c) => channelOf(c, greys.map((row) => row[c]),
    { bare: measured, luma, cast: greys.map((row, k) => row[c] - luma[k]), film: luma.map(() => 0), black: black ? black[c] : null, white, spread, at: at[c] }));
}

// A black and white negative: one grey in three channels, without a cast. `base` is its code.
function greyChannelData(grid, base, clearest) {
  const { greys, bare, black, white, base: grey } = measureTones(grid, base, clearest)
    || { greys: PLAIN, bare: false, black: null, white: null, base: 1 };
  return NAMES.map((_, c) => channelOf(c, greys, { grey, bare, luma: [...greys], cast: greys.map(() => 0), film: greys.map(() => 0), black, white, spread: 1 }));
}

// A frame that nobody exposed, or that is all light, says nothing about the others.
const EMPTY = 1;

/**
 * The same for the pictures of one strip, from the grid of each: one print of them all. It has
 * the film's own balance and the middle of their exposures, as they would have as a roll
 * (printRoll.js), and no picture's black or white is beyond its own.
 */
export function stripChannelData(grids, { printBase: base, printBaseBare: bare = false, printGrey = false, scanPrimaries: primaries }) {
  const measured = Boolean(bare && base) && grids.every(provenBase), clearest = Math.max(...grids.map(clearestLight));
  const all = grids.map((grid) => (printGrey ? greyChannelData(grid, base, clearest) : colourChannelData(grid, base, measured, primaries)));
  const shown = all.filter(([, { print }]) => print.white - print.black > EMPTY), frames = shown.length ? shown : all;
  const [roll] = rollPrintData(frames);
  const edge = (c, key, pick) => { const seen = frames.map((channels) => channels[c].print[key]).filter(Number.isFinite); return seen.length ? pick(...seen) : null; };
  const spread = 1 / Math.hypot(...frames.map(([{ print }]) => 1 / print.spread));
  return roll.map(({ print: { rollLuma: luma, film: cast, ...print } }, c) => channelOf(c, luma.map((value, k) => value + cast[k]), {
    ...print, luma, cast, film: luma.map(() => 0), bare: frames.every(([one]) => one.print.bare),
    black: edge(c, 'black', Math.min), white: edge(c, 'white', Math.max), spread,
  }));
}

/** A finite, plain copy of a channel's print record, or null. */
export function checkedPrint(value) {
  if (!value || typeof value !== 'object') return null;
  const list = (key, limit) => {
    const numbers = Array.isArray(value[key]) && value[key].length === LEVELS ? value[key].map(Number) : [];
    return numbers.length && numbers.every(Number.isFinite) ? numbers.map((n) => Math.max(-limit, Math.min(limit, n))) : null;
  };
  const edge = (stops) => (Number.isFinite(stops) ? Math.max(-40, Math.min(24, stops)) : null);
  const luma = list('luma', 24), cast = list('cast', 12), film = list('film', 12);
  if (!luma || !cast || !film) return null;
  const rollLuma = list('rollLuma', 24);
  return {
    bare: value.bare === true,
    luma, cast, film, black: edge(value.black), white: edge(value.white), spread: Number.isFinite(Number(value.spread)) ? Number(value.spread) : 1,
    ...(rollLuma ? { rollLuma } : {}),
    ...(value.grey > 0 && value.grey <= 1 ? { grey: Number(value.grey) } : {}),
  };
}
