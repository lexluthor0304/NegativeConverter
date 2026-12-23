// The words an agent edits with, on the page (studioCommands.js) and from a terminal
// (scripts/agent.mjs): kinds of film, styles, amounts. No imports: Node reads this file too.
export const FILMS = Object.freeze({ color_negative: 'color', black_and_white_negative: 'bw', color_positive: 'positive', black_and_white_positive: 'bwPositive' });
export const STYLES = Object.freeze({ natural: 'print', warm: 'print-warm', vivid: 'print-frontier', soft: 'print-noritsu' });
export const AMOUNTS = Object.freeze({
  brightness: { key: 'coreExposure', least: -100, most: 100, usual: 0, about: 'darker or brighter, 28 being one stop' },
  contrast: { key: 'coreContrast', least: -100, most: 100, usual: 0, about: 'softer or harder' },
  warmth: { key: 'coreTemperature', least: -100, most: 100, usual: 0, about: 'bluer or yellower' },
  green_magenta: { key: 'coreTint', least: -100, most: 100, usual: 0, about: 'greener or more magenta' },
  red_cyan: { key: 'coreCyan', least: -100, most: 100, usual: 0, about: 'redder or more cyan' },
  saturation: { key: 'coreSaturation', least: 0, most: 200, usual: 100, about: 'paler or more colorful' },
});
export const nameOf = (table, value) => Object.keys(table).find(name => table[name] === value) || null;
/** What a recipe says in these words. */
export const stylesOf = settings => ({
  style: nameOf(STYLES, settings.coreColorModel) || settings.coreColorModel,
  amounts: Object.fromEntries(Object.entries(AMOUNTS).map(([name, { key }]) => [name, Number.isFinite(Number(settings[key])) ? Number(Number(settings[key]).toFixed(1)) : null])),
});
