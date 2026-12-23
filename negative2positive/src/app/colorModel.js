import { PRINT_LOOKS, PRINT_MODEL, isPrintModel } from '../silvercore/print/printLooks.js';

// New imports and resets print the negative (silvercore/print).
export const DEFAULT_COLOR_MODEL = PRINT_MODEL;
// The default before the print model.
export const NEUTRAL_AXIS_MODEL = 'neutral-axis';
// The models before it: recipes saved with one convert as they did.
const EARLIER_COLOR_MODELS = Object.freeze([
  NEUTRAL_AXIS_MODEL, 'standard', 'frontier', 'noritsu', 'warm', 'cine-log', 'cine-rich', 'cine-flat', 'neutral', 'mono'
]);
const models = new Set([...PRINT_LOOKS, ...EARLIER_COLOR_MODELS]);

// The historical fallback is for callers decoding unversioned settings.
export function sanitizeCoreColorModel(value, fallback = 'standard') {
  const model = String(value || '').trim().toLowerCase();
  if (models.has(model)) return model;
  const previous = String(fallback || '').trim().toLowerCase();
  return models.has(previous) ? previous : 'standard';
}

// Models that balance the film's layers themselves: a second automatic gray
// point on the positive would put a cast back.
export function balancesItself(model) {
  return isPrintModel(model) || model === NEUTRAL_AXIS_MODEL;
}
