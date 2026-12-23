import { isCameraRawFileName } from '../codecs/importFormats.js';

// Visibility only. A non-default effect must remain discoverable and undoable.
const never = () => false;
export const PANEL_RULES = {
  studioFlatField: c => ['camera-raw', 'phone'].includes(c.sourceKind),
  studioLabMatch: c => c.filmType === 'color',
  paperSection: c => c.filmType !== 'positive',
  // Asked of the automatic white balance the print model has no use for.
  colorSection: c => c.earlierModel,
  coreProfileStrengthControl: c => c.scannerProfile,
  // A black and white print has a tone, warm to cool, and no other colour.
  coreTintControl: c => !c.monochrome,
  coreCyanControl: c => !c.monochrome,
  coreSaturationControl: c => !c.monochrome,
  studioConsole: c => !c.monochrome,
  enlargerSection: never,
  additionalSection: never,
  studioTestStrip: never,
  studioDodgeBurn: never,
  studioAiModel: never,
  studioEngine: never,
  studioMergeAverage: c => c.fileCount >= 2,
  studioMergeHdr: c => c.fileCount >= 2,
  expiredSection: c => c.expiredEnabled,
  sprocketSettingsSection: c => c.hasRebate,
  filmEdgeGroup: c => c.hasRebate,
};
// Tools few people need: out of the way until the menu shows them all, or until the finder is
// asked for one (`asked`).
export const RARE_PANELS = Object.freeze(Object.keys(PANEL_RULES).filter(id => PANEL_RULES[id] === never));

export function panelRelevance(context, { advanced = false, active = {}, asked = new Set() } = {}) {
  return Object.fromEntries(Object.entries(PANEL_RULES).map(([id, predicate]) => [id, Boolean(advanced || active[id] || asked.has(id) || predicate(context))]));
}
export function inferSourceKind({ name = '', type = '', make = '', model = '' } = {}) {
  const camera = `${make} ${model}`;
  if (/EPSON|Nikon Scan|SilverFast|VueScan|Plustek|CanoScan/i.test(camera)) return 'scanner';
  if (/hei[cf]/i.test(type) || /\.(heic|heif|hif)$/i.test(name) || /iPhone|iPad|Pixel|Samsung/i.test(camera)) return 'phone';
  if (isCameraRawFileName(name)) return 'camera-raw';
  return 'unknown';
}
