// The looks of the print model: an accurate print first (printCurve.js), and
// then the little that a lab's scanner or a paper is known for. A look moves the
// print's own controls, so the sliders stay at zero and every look has the same
// neutral greys, blacks and whites. In black and white it is the print's tone that
// differs, and how hard the paper is.

export const PRINT_MODEL = 'print';

// Added to the sliders of the same name; `saturation` is a share of the slider's.
const LOOKS = Object.freeze({
  [PRINT_MODEL]: {},
  'print-warm': { temperature: 5, tint: 1, highlightTemp: 4, shadowTemp: 2 },
  'print-frontier': { enhancedProfile: 'frontier', contrast: 6, saturation: 1.05, shadowTemp: 2 },
  'print-noritsu': { enhancedProfile: 'noritsu', contrast: -4, highlights: 4, temperature: 1.5 },
  'print-cine': { enhancedProfile: 'natural', contrast: -10, saturation: 0.9, fade: 8, shadowTemp: -5, shadowTint: 2, highlightTemp: 5 },
});

const GREY_LOOKS = Object.freeze({
  [PRINT_MODEL]: {},
  'print-warm': { temperature: 20 },
  'print-frontier': { contrast: 26 },
  'print-noritsu': { contrast: -24 },
  'print-cine': { contrast: -12, fade: 8 },
});

export const PRINT_LOOKS = Object.freeze(Object.keys(LOOKS));

export function isPrintModel(model) {
  return Object.hasOwn(LOOKS, model);
}

/** `settings` with the look of its colour model worked into the print's controls; `mode` is 'color' or 'bw'. */
export function withPrintLook(settings, mode) {
  const { enhancedProfile, saturation, ...offsets } = (mode === 'bw' ? GREY_LOOKS : LOOKS)[settings.colorModel] || {};
  const next = { ...settings, colorModel: PRINT_MODEL, toneProfile: PRINT_MODEL };
  if (enhancedProfile && (!next.enhancedProfile || next.enhancedProfile === 'none')) next.enhancedProfile = enhancedProfile;
  if (saturation) next.saturation = (Number.isFinite(next.saturation) ? next.saturation : 100) * saturation;
  for (const [key, value] of Object.entries(offsets)) next[key] = (Number(next[key]) || 0) + value;
  return next;
}

// The film presets were drawn on a flat, pale conversion. An accurate print has
// its contrast and colour already, so they season it.
const PRESET_SHARE = Object.freeze({ shadows: 0.35, highlights: 0.5, blacks: 0.5, whites: 0.5, glow: 0.4, fade: 0.6 });

/** A film preset's settings as the print model takes them. */
export function presetOnPrint(preset) {
  const next = { ...preset, toneProfile: PRINT_MODEL };
  for (const [key, share] of Object.entries(PRESET_SHARE)) {
    if (Number.isFinite(next[key])) next[key] = Math.round(next[key] * share);
  }
  if (Number.isFinite(next.saturation)) next.saturation = Math.round(100 + (next.saturation - 100) * 0.4);
  return next;
}
