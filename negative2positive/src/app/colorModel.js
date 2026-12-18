// The editor supplies an explicit choice for new imports and resets. Keep
// the historical fallback for callers decoding unversioned settings.
export const DEFAULT_COLOR_MODEL = 'neutral-axis';
const models = new Set([
  'frontier', 'standard', 'warm', 'mono', 'noritsu',
  'cine-log', 'cine-rich', 'cine-flat', 'neutral', DEFAULT_COLOR_MODEL
]);

export function sanitizeCoreColorModel(value, fallback = 'standard') {
  const model = String(value || '').trim().toLowerCase();
  if (models.has(model)) return model;
  const previous = String(fallback || '').trim().toLowerCase();
  return models.has(previous) ? previous : 'standard';
}
