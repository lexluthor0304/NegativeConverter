import { convertColorWithSilverCore, convertBwWithSilverCore, convertPositiveWithSilverCore } from './silverAdapter.js';

export function resolveConversionMode(settings = {}) {
  const type = settings.filmType || 'color';
  if (type === 'positive') return 'positive';
  if (type === 'bw') return 'bw';
  return 'color';
}

export async function convertFrameWithRouter({ imageData, settings = {}, options = {} }) {
  const mode = resolveConversionMode(settings);
  if (mode === 'positive') {
    return convertPositiveWithSilverCore(imageData, settings, options);
  }
  if (mode === 'bw') {
    return convertBwWithSilverCore(imageData, settings, options);
  }
  return convertColorWithSilverCore(imageData, settings, options);
}
