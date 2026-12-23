import { loadLensClient } from './lensfunLoader.js';
import { buildPictureLensMaps, lensHandleFor, lensMapBuffers, lensMapRequest, lensMapsMovePixels, placeInScan } from '../pipeline/lensMaps.js';

export function createLensProcessing({
  state, sanitizeSettings, applyShotMetadata, shotMetadataFor, geometryPool, interactiveGeometryBands,
  lensCorrectedSources, lensSignatureOf, updateLensCorrectionUI
}) {
  const lensMapCache = new Map();
  // Photos that were to be corrected and could not be: an export says so.
  const uncorrected = new WeakSet();
  const lensMissing = file => Boolean(file) && uncorrected.has(file);

  const lensfunRuntime = {
    initPromise: null,
    client: null,
    source: null,
    searchFlags: 2,
    lastError: ''
  };

  function formatLensLabel(lens) {
    if (!lens || typeof lens !== 'object') return '';
    const maker = String(lens.maker || '').trim();
    const model = String(lens.model || '').trim();
    return `${maker} ${model}`.trim() || model || maker || '';
  }

  function sanitizeLensRuntimeError(err) {
    const raw = String(err?.message || err || '').replace(/\s+/g, ' ').trim();
    if (!raw) return 'unknown';
    return raw.slice(0, 180);
  }

  async function ensureLensfunClient() {
    if (lensfunRuntime.client) {
      const { client, source, searchFlags } = lensfunRuntime;
      return { client, source, searchFlags };
    }
    if (!lensfunRuntime.initPromise) {
      lensfunRuntime.initPromise = loadLensClient().then(runtime => {
        Object.assign(lensfunRuntime, runtime, { lastError: '' });
        return runtime;
      }).catch(error => {
        lensfunRuntime.lastError = sanitizeLensRuntimeError(error);
        throw new Error(lensfunRuntime.lastError);
      }).finally(() => { lensfunRuntime.initPromise = null; });
    }
    return lensfunRuntime.initPromise;
  }

  function setLensStatus(statusKey, statusVars = {}) {
    if (!state || !state.lensCorrection) return;
    state.lensCorrection.statusKey = statusKey;
    state.lensCorrection.statusVars = statusVars && typeof statusVars === 'object'
      ? { ...statusVars }
      : {};
    updateLensCorrectionUI();
  }

  // What there is to say of a lens whose settings were just put back, by an
  // undo or by opening the photo: a search or a conversion that was running
  // when they were recorded is not running now.
  function restLensStatus() {
    const { enabled, selectedLens } = state.lensCorrection;
    if (enabled && selectedLens) setLensStatus('lensStatusApplied', { lens: formatLensLabel(selectedLens) });
    else setLensStatus('lensStatusNeedProfile');
  }

  // The lens block a frame converts with: its own, or the global one when it
  // has none (sanitised with `state` as fallback).
  function resolveLensCorrection(settings) {
    return sanitizeSettings(settings, {
      fallbackSettings: state,
      includeCurvePoints: false,
      includeCurves: false
    }).lensCorrection;
  }

  // Whether applyLensCorrectionWithSettings corrects this frame: enabled, with
  // a selected lens. Such frames keep their native-resolution tile path (#247).
  function lensCorrectionActive(settings) {
    const lensCorrection = resolveLensCorrection(settings);
    return Boolean(lensCorrection.enabled && lensCorrection.selectedLens);
  }

  // The error lensCorrectionMaps throws for a saved lens profile the running
  // lensfun build has no entry for (#278): the frame converts uncorrected
  // and the lens panel asks for the profile again.
  function lensProfileMissingError(profile) {
    const error = new Error(`lensfun has no profile ${formatLensLabel(profile) || 'for this lens'}`);
    error.code = 'lens-profile-missing';
    return error;
  }
  // The missing profiles already reported: once each a session.
  const missingLensProfilesWarned = new Set();

  // lensfun's maps for a frame of this size under a resolved lens block
  // (buildPictureLensMaps: distortion, with TCA and vignetting where the
  // lens has them), for the lens its saved profile names in the running
  // lensfun build (lensHandleFor, looked up once a session), cached by what
  // they are built from (lensMapRequest, and `place`: where the frame lies
  // in its scan). `remember: false` (a display-proxy
  // fill, #278) reads the cache without growing it. The cache keeps the
  // newest sets within 128 MiB (a 60 MP crop's distortion, TCA and
  // vignetting maps take about 41 MB at step 8), at most 12.
  function lensCorrectionMaps(runtime, lensCorrection, width, height, { remember = true, place = null } = {}) {
    const lensHandle = lensHandleFor(runtime.client, lensCorrection.selectedLens);
    if (!lensHandle) throw lensProfileMissingError(lensCorrection.selectedLens);
    const { key: lensKey, request } = lensMapRequest(lensCorrection, width, height, lensHandle);
    const key = place ? [lensKey, place.diagonal.toFixed(2), place.dx, place.dy].join('|') : lensKey;
    let maps = lensMapCache.get(key);
    if (!maps) {
      maps = buildPictureLensMaps(runtime.client, request, place);
      if (remember) {
        const limit = 128 * 1024 * 1024;
        const bytesOf = entry => lensMapBuffers(entry).reduce((sum, buffer) => sum + buffer.byteLength, 0);
        // A one-off, oversize remap can still be used by this render.
        // Keep the reusable sets for other frames of the roll.
        let bytes = bytesOf(maps);
        if (bytes > limit) return maps;
        for (const entry of lensMapCache.values()) bytes += bytesOf(entry);
        for (const [oldestKey, oldest] of lensMapCache) {
          if (lensMapCache.size < 12 && bytes <= limit) break;
          lensMapCache.delete(oldestKey);
          bytes -= bytesOf(oldest);
        }
        lensMapCache.set(key, maps);
      }
    }
    return maps;
  }

  // `base`: the size of the scan `settings` turned and cropped to give this
  // image. `file` (an export's): the photo's own focal length and aperture
  // from its file's metadata replace values the user did not type (#278), as
  // restoreSettings does for the editor's photo.
  // `isCurrent` (#293): the remap stops once it turns false and the call
  // resolves null; `geometryBands` bounds a batch lane's bands in flight.
  async function applyLensCorrectionWithSettings(imageData, settings, options = {}) {
    const { base = null, updateUi = false, file = null, isCurrent = () => true, geometryBands = null } = options;
    if (!isCurrent()) return null;
    const lensCorrection = resolveLensCorrection(settings);
    const selectedLens = lensCorrection.selectedLens, photo = file || state.loadedFile;
    if (photo) uncorrected.delete(photo);

    if (!lensCorrection.enabled || !selectedLens) {
      if (updateUi) setLensStatus('lensStatusNeedProfile');
      return imageData;
    }
    if (file) applyShotMetadata(lensCorrection.params, shotMetadataFor(file));

    if (updateUi) setLensStatus('lensStatusSelected', { lens: formatLensLabel(selectedLens) });

    let runtime;
    try {
      runtime = await ensureLensfunClient();
    } catch (err) {
      if (!isCurrent()) return null;
      if (photo) uncorrected.add(photo);
      const reason = sanitizeLensRuntimeError(err);
      if (updateUi) {
        state.lensCorrection.lastError = reason;
        setLensStatus('lensStatusInitFailed', { reason });
      } else console.warn('Lens correction skipped:', reason);
      return imageData;
    }

    if (!isCurrent()) return null;
    if (updateUi) state.lensCorrection.source = runtime.source;

    try {
      const maps = lensCorrectionMaps(runtime, lensCorrection, imageData.width, imageData.height, { place: placeInScan(base, settings) });
      // The remap in the geometry pool (#293): row bands on its workers,
      // the bytes of the whole-image remap (applyLensMapsToImage, which
      // the pool runs itself when it has no workers); null once stale.
      const corrected = await geometryPool.renderLensRemap(imageData, maps, lensCorrection.modes, {
        isCurrent, maxInFlight: geometryBands || interactiveGeometryBands({ outWidth: imageData.width, outHeight: imageData.height })
      });
      if (!corrected || !isCurrent()) return null;
      // Keep the display-to-source map for brush coordinates, when the remap
      // moves pixels (not for vignetting alone). Non-enumerable metadata
      // avoids copying the grid into conversion worker messages.
      if (lensMapsMovePixels(maps, lensCorrection.modes)) {
        Object.defineProperty(corrected, '__lensMapping', { value: { maps, includeTca: lensCorrection.modes.includeTca } });
      }
      Object.defineProperty(corrected, '__lensCorrections', { value: {
        distortion: Boolean(maps.geometry), tca: Boolean(lensCorrection.modes.includeTca && maps.tca),
        vignetting: Boolean(lensCorrection.modes.includeVignetting && maps.vignetting)
      } });
      // The lens it carries, which a display proxy of it names (#278).
      lensCorrectedSources.set(corrected, lensSignatureOf(lensCorrection));
      if (updateUi) {
        state.lensCorrection.lastError = '';
        setLensStatus('lensStatusApplied');
      }
      return corrected;
    } catch (err) {
      if (!isCurrent()) return null;
      if (photo) uncorrected.add(photo);
      const reason = sanitizeLensRuntimeError(err);
      if (err?.code === 'lens-profile-missing') {
        // A profile saved with another lensfun build (or database) that this
        // one does not have: choose it again (#278).
        if (!missingLensProfilesWarned.has(reason)) {
          missingLensProfilesWarned.add(reason);
          console.warn('Lens correction skipped:', reason);
        }
        if (updateUi) {
          state.lensCorrection.lastError = reason;
          setLensStatus('lensStatusNeedProfile');
        }
        return imageData;
      }
      if (updateUi) {
        state.lensCorrection.lastError = reason;
        setLensStatus('lensStatusApplyFailed', { reason });
      } else console.warn('Lens correction skipped:', reason);
      return imageData;
    }
  }

  function applyLensMetadataPrefill(metadata) {
    if (!metadata || typeof metadata !== 'object') return;
    const search = state.lensCorrection.search;
    if (!search.lensModel && metadata.lensModel) search.lensModel = metadata.lensModel;
    if (!search.lensMaker && metadata.lensMaker) search.lensMaker = metadata.lensMaker;
    if (!search.cameraModel && metadata.cameraModel) search.cameraModel = metadata.cameraModel;
    if (!search.cameraMaker && metadata.cameraMaker) search.cameraMaker = metadata.cameraMaker;
    updateLensCorrectionUI();
  }

  return {
    lensfunRuntime, lensMissing, applyLensCorrectionWithSettings, resolveLensCorrection, ensureLensfunClient,
    lensCorrectionMaps, sanitizeLensRuntimeError, lensMapCache, applyLensMetadataPrefill,
    formatLensLabel, setLensStatus, restLensStatus, lensCorrectionActive
  };
}
