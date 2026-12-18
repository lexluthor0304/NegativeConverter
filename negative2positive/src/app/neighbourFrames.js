import { sanitizeFrameMetadata } from './analogMetadata.js';
import { neighbourFrameEdges } from './sprocketFrame.js';
import { normalizeFileListSort } from './fileListOrder.js';
import { releaseOwnedPlanes } from '../runtime/planeRelease.js';

export function createNeighbourFrames({
  frameWantsAutoWhiteBalance, state, cloneSettings, getSettingsForExport, coveredMemoryClaim,
  createFrameClaim, processFileWithSettings, photoSettingsKey, photoPreviews, getFileListOrder,
  getCurrentQueueItem, autoEdgeResolution, tileRecipeSettled
}) {
  // ===========================================
  // Film border: the neighbouring frames
  // ===========================================
  // "Show the edges of the neighbouring frames" widens the border by the
  // film between two frames and a sliver of the photo before and the photo
  // after in the roll (sprocketFrame.js, NEIGHBOUR_FRAME_SLIVER_MM), each in
  // its own recipe. A neighbour is rendered small, through the path of the
  // Studio's next-photo preview (a half-size RAW decode where its recipe
  // allows), and only the two ends of its long side are kept
  // (neighbourFrameEdges): a few MB a photo, never a second full frame. The
  // compose scales them to the film. The display uses 1200 px renders (the
  // next-photo preview itself when it is current); an export renders
  // BORDER_NEIGHBOUR_EXPORT_MAX px. One that cannot be made leaves film on
  // its side, and never fails an export.
  const BORDER_NEIGHBOUR_DISPLAY_MAX = 1200;
  const BORDER_NEIGHBOUR_EXPORT_MAX = 4800;
  const BORDER_NEIGHBOUR_CACHE_BYTES = 64 * 1024 * 1024;
  // { item, maxSize, key, edges, bytes, promise }, least recently used first.
  const borderNeighbourCache = [];
  // What a photo's export measures on its own full-size positive and a
  // reduced render would measure on itself instead: the expired-film
  // analysis (which the export then keeps in the recipe) and, for a photo
  // nobody opened, the automatic gray point. Per photo, the recipe it was
  // measured for and the settings with the measurements: { recipe, settings }.
  const borderNeighbourMeasured = new Map();

  function exportMeasuresAgain(item) {
    const settings = item.settings;
    if (!settings || item.pendingFrameEdit) return true;
    if (settings.expiredEnabled && !settings.expiredAnalysis) return true;
    return Boolean(item.automaticSettings) && frameWantsAutoWhiteBalance(settings);
  }

  // An export's own measurements of `item`, kept for its neighbours (Export
  // All hands over each frame's, so a photo measured already is not again).
  function noteExportMeasurements(item, settings) {
    if (item && settings && state.fileQueue.includes(item)) borderNeighbourMeasured.set(item, { recipe: item.settings, settings: cloneSettings(settings) });
  }

  // The recipe a neighbour is drawn with: the one its own export would use.
  // Where the export measures something on the full-size frame, the
  // export's own stages run once (as the export would: the expired-film
  // analysis is kept in the recipe as the export keeps it), so the
  // neighbour and the photo's own export never differ by a measurement,
  // and the photo's export afterwards is the one it would have been.
  async function borderNeighbourRecipe(item, { convert = null, covered = false, priority = 'user', isCurrent = null, dustRemoval = null } = {}) {
    const index = state.fileQueue.indexOf(item);
    if (!exportMeasuresAgain(item)) return { settings: getSettingsForExport(index, item), measured: false };
    const known = borderNeighbourMeasured.get(item);
    if (known && known.recipe === item.settings && item.settings) return { settings: cloneSettings(known.settings), measured: true };
    const planes = [];
    const claim = covered ? coveredMemoryClaim() : createFrameClaim(item.file, { priority, label: `border neighbour ${item.file.name}` });
    try {
      const { settings } = await processFileWithSettings(item.file, getSettingsForExport(index, item), {
        stage: 'processed', silent: true, releaseEarly: true, ownedPlanes: planes, memoryClaim: claim,
        ...(convert ? { convert } : {}), ...(dustRemoval ? { dustRemoval } : {}), ...(isCurrent ? { isCurrent } : {})
      });
      noteExportMeasurements(item, settings);
      return { settings: cloneSettings(settings), measured: true };
    } finally {
      releaseOwnedPlanes(...planes);
      claim.release();
    }
  }

  function borderNeighbourCacheEvict() {
    let bytes = borderNeighbourCache.reduce((sum, entry) => sum + entry.bytes, 0);
    for (let i = 0; i < borderNeighbourCache.length && bytes > BORDER_NEIGHBOUR_CACHE_BYTES;) {
      const entry = borderNeighbourCache[i];
      if (!entry.edges) { i++; continue; }
      borderNeighbourCache.splice(i, 1);
      bytes -= entry.bytes;
    }
  }

  // `item`'s edges at `maxSize`, rendered once per recipe (the photo before
  // the next one in a batch is the photo after the one before). `convert`,
  // `analyzers`: the caller's workers; `covered`: memory the caller already
  // reserved (an Export All lane, before its own frame is decoded).
  function borderNeighbourEdgesOf(item, maxSize, { convert = null, analyzers = null, covered = false, priority = 'user', isCurrent = null, dustRemoval = null, measure = true } = {}) {
    const key = photoSettingsKey(item);
    const at = borderNeighbourCache.findIndex(entry => entry.item === item && entry.maxSize === maxSize);
    if (at >= 0) {
      const [entry] = borderNeighbourCache.splice(at, 1);
      if (entry.key === key) {
        borderNeighbourCache.push(entry);
        return entry.edges ? Promise.resolve(entry.edges) : entry.promise;
      }
    }
    const entry = { item, maxSize, key, edges: null, bytes: 0, promise: null };
    entry.promise = (async () => {
      // The next-photo preview of this very recipe, when the display asks.
      const preview = !measure ? photoPreviews.peek(item) : null;
      if (preview?.key === key && preview.image?.data) return neighbourFrameEdges(preview.image);
      // An export's neighbour is drawn with its export's measurements; the
      // preview's measures on itself as the light table does, unless they
      // are known.
      const known = borderNeighbourMeasured.get(item);
      const recipe = measure ? await borderNeighbourRecipe(item, { convert, covered, priority, isCurrent, dustRemoval })
        : known && known.recipe === item.settings && item.settings ? { settings: cloneSettings(known.settings), measured: true }
          : { settings: getSettingsForExport(state.fileQueue.indexOf(item), item), measured: false };
      // The recipe as it stands now (the measurement may have added to it).
      entry.key = photoSettingsKey(item);
      const planes = [];
      const claim = covered ? coveredMemoryClaim() : createFrameClaim(item.file, { priority, label: `border neighbour ${item.file.name}` });
      try {
        const image = await processFileWithSettings(item.file, recipe.settings, {
          previewMaxDimension: maxSize, halfSizeDecode: true, updateItemSettings: false, silent: true,
          ownedPlanes: planes, memoryClaim: claim, measuredWhiteBalance: recipe.measured,
          ...(convert ? { convert } : {}), ...(analyzers ? { analyzers } : {}), ...(isCurrent ? { isCurrent } : {})
        });
        return neighbourFrameEdges(image);
      } finally {
        releaseOwnedPlanes(...planes);
        claim.release();
      }
    })().then((edges) => {
      entry.edges = edges;
      entry.bytes = edges.parts.reduce((sum, part) => sum + part.imageData.data.byteLength, 0);
      borderNeighbourCacheEvict();
      return edges;
    }, (error) => {
      const index = borderNeighbourCache.indexOf(entry);
      if (index >= 0) borderNeighbourCache.splice(index, 1);
      throw error;
    });
    borderNeighbourCache.push(entry);
    return entry.promise;
  }

  // The photos either side of `item` in the order the Studio shows the
  // roll (`[previous, next]`, null at an end), earlier first whichever way
  // it is sorted. On the film the lower number comes first: where the
  // photos' own frame numbers are known (typed, or read from the film
  // edge) and run the other way, as on a roll scanned from its end, the
  // two change sides.
  function rollNeighboursOf(item) {
    const index = item ? state.fileQueue.indexOf(item) : -1;
    if (index < 0) return [null, null];
    const order = getFileListOrder();
    const at = order.indexOf(index);
    if (at < 0) return [null, null];
    const descending = normalizeFileListSort(state.fileListSort).endsWith('-desc');
    const before = state.fileQueue[order[descending ? at + 1 : at - 1]] || null;
    const after = state.fileQueue[order[descending ? at - 1 : at + 1]] || null;
    const own = knownFrameNumberOf(item);
    const [a, b] = [before, after].map(side => (side ? knownFrameNumberOf(side) : null));
    const reversed = a !== null && b !== null ? a > b
      : own !== null && (a !== null ? a > own : b !== null && b < own);
    return reversed ? [after, before] : [before, after];
  }

  // The frame number a photo carries: typed in its frame data, else the
  // one its film edge shows; null when neither says.
  function knownFrameNumberOf(item) {
    const settings = item === getCurrentQueueItem() ? state : item.settings;
    if (!settings) return null;
    const typed = parseInt(sanitizeFrameMetadata(settings.frameMetadata || {}).frameNumber, 10);
    if (Number.isFinite(typed)) return typed;
    const read = autoEdgeResolution(settings)?.frameNumber;
    return Number.isInteger(read) ? read : null;
  }

  // The photos before and after `item` in the roll as the compose's
  // neighbourFrames, null where there is none or it could not be made.
  async function borderNeighbourFrames(item, maxSize, options = {}) {
    const frames = { previous: null, next: null };
    const [before, after] = rollNeighboursOf(item);
    for (const [side, neighbour] of [['previous', before], ['next', after]]) {
      if (!neighbour?.file) continue;
      try {
        frames[side] = await borderNeighbourEdgesOf(neighbour, maxSize, options);
      } catch (error) {
        if (error?.name !== 'AbortError') console.warn('Border neighbour could not be rendered:', neighbour.file.name, error);
      }
    }
    return frames;
  }

  if (typeof window !== 'undefined') {
    // Smoke and support: one photo's neighbour edges rendered afresh (as
    // an export renders them), summarised, and what the cache holds.
    window.__ncBorderNeighbours = {
      render: async (name, maxSize = BORDER_NEIGHBOUR_EXPORT_MAX) => {
        const item = state.fileQueue.find(entry => entry.file.name === name);
        if (!item) return null;
        for (let i = borderNeighbourCache.length - 1; i >= 0; i--) if (borderNeighbourCache[i].item === item && borderNeighbourCache[i].maxSize === maxSize) borderNeighbourCache.splice(i, 1);
        // `measuredFirst`: its export would have measured something itself;
        // `matchesExport`: afterwards the neighbour holds what its export uses.
        const recipe = { settings: Boolean(item.settings), settled: tileRecipeSettled(item.settings), automatic: Boolean(item.automaticSettings), measuredFirst: exportMeasuresAgain(item) };
        const edges = await borderNeighbourEdgesOf(item, maxSize);
        const known = borderNeighbourMeasured.get(item);
        recipe.matchesExport = !exportMeasuresAgain(item) || Boolean(known && item.settings && known.recipe === item.settings);
        const summary = (data) => {
          let h = 2166136261, sum = 0;
          for (let i = 0; i < data.length; i++) { h = Math.imul(h ^ data[i], 16777619); if ((i & 3) !== 3) sum += data[i]; }
          return { hash: (h >>> 0).toString(16), mean: Math.round(sum / (data.length * 0.75) * 100) / 100 };
        };
        return { ...recipe, width: edges.width, height: edges.height, parts: edges.parts.map(part => ({ left: part.left, top: part.top, width: part.imageData.width, height: part.imageData.height, ...summary(part.imageData.data) })) };
      },
      cached: () => borderNeighbourCache.map(entry => ({ name: entry.item.file.name, maxSize: entry.maxSize, ready: Boolean(entry.edges) })),
      clear: () => { borderNeighbourCache.length = 0; }
    };
  }

  return {
    borderNeighbourFrames, BORDER_NEIGHBOUR_EXPORT_MAX, rollNeighboursOf, borderNeighbourEdgesOf,
    BORDER_NEIGHBOUR_DISPLAY_MAX, noteExportMeasurements
  };
}
