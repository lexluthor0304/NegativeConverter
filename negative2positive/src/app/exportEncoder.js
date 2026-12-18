import { buildExportMetadata } from './analogMetadata.js';
import { attachMetadataToBlob } from './exportMetadata.js';
import { planPng16BandWorkers } from './batchExportScheduler.js';
import { gainMapInputsMatch } from './exportGainMap.js';
import { createImageDataCanvasBlobEncoder } from './canvasBlobEncoder.js';
import { createPng16BandPool } from '../workers/workerBridge.js';

export function createExportEncoder({
  safeStorageGet, getExportInfo, state, defaultExportWorkers, createPerfTrace, getImageDataPixelCount,
  startExportGainMap
}) {
  const imageDataToCanvasBlob = createImageDataCanvasBlobEncoder();

  let exportImageEncodersPromise = null;

  function getExportImageEncoders() {
    if (!exportImageEncodersPromise) {
      exportImageEncodersPromise = import('./exportImageEncoders.js').catch((err) => {
        exportImageEncodersPromise = null;
        throw err;
      });
    }
    return exportImageEncodersPromise;
  }

  // PNG16 compression settings. Level 6 and the default strategy always;
  // `nc_png16_rle_v1 = on` (support/benchmarks only, no UI) switches to the
  // run-length strategy: still lossless, about +4 % size, much faster.
  function png16EncodeSettings() {
    return safeStorageGet('nc_png16_rle_v1') === 'on' ? { level: 6, strategy: 3 } : { level: 6, strategy: 0 };
  }

  // One PNG16 band pool per export operation. A batch creates its own (or
  // none with three or more lanes); every other export gets one for the
  // encode and releases it right after.
  function createOperationPng16Pool(lanes = 1) {
    const size = planPng16BandWorkers({ lanes, hardwareConcurrency: navigator.hardwareConcurrency });
    return size > 0 && typeof Worker === 'function' ? createPng16BandPool({ size }) : null;
  }

  // `transferPlane` (#250): the worker may take the frame's planes when this
  // export owns them (the bridge checks the stamp and refuses editor
  // planes); the call may then reject with ExportInputLostError.
  async function imageDataToBlob(imageData, format = null, quality = null, bitDepth = null, onProgress = null, metadata = null, { bridge = null, png16Pool = null, signal = null, transferPlane = false, colorSpace = null } = {}) {
    const exportInfo = getExportInfo(format || state.exportFormat, bitDepth ?? state.exportBitDepth);
    const jpegQuality = quality !== null ? quality : state.jpegQuality;
    const exportWorkers = bridge || defaultExportWorkers;
    const trace = createPerfTrace('imageDataToBlob', {
      format: exportInfo.format,
      bitDepth: exportInfo.bitDepth,
      pixels: getImageDataPixelCount(imageData)
    });
    let blob = null;
    // A transferred 8-bit frame that the worker hands back is a new ImageData.
    let frame = imageData;
    const onRestore = (restored) => { frame = restored; };
    // Internal 16-bit renders, contact sheets and legacy jobs stay sRGB.
    // Only explicit export requests carry a colour choice to the encoder.
    if (exportInfo.bitDepth !== 16) colorSpace = null;
    const fallbackFrame = async () => {
      if (!colorSpace) return frame;
      const { convertOutput16 } = await import('../silvercore/color/iccTransform.js');
      const { width, height } = frame;
      const data = await convertOutput16(frame.__image16?.data || frame.data, colorSpace, { signal });
      return { width, height, __image16: { width, height, data }, preserveAlpha: !frame.__image16 };
    };

    if (exportInfo.format === 'tiff') {
      // Try Worker first for TIFF encoding
      if (exportWorkers.isWorkerAvailable()) {
        blob = await exportWorkers.workerEncodeTiff(frame, exportInfo.bitDepth, { onProgress, signal, transferPlane, onRestore, colorSpace }, metadata);
        if (blob) {
          trace.end({ bytes: blob.size || 0, worker: true });
          return blob;
        }
      }
      const { encodeTiffBlob } = await getExportImageEncoders();
      blob = encodeTiffBlob(await fallbackFrame(), exportInfo.bitDepth, metadata, colorSpace);
      trace.end({ bytes: blob.size || 0, worker: false });
      return blob;
    }
    if (exportInfo.format === 'png' && exportInfo.bitDepth === 16) {
      // The row bands go to the band pool; if it cannot run them, one
      // export worker encodes them in turn, then the main thread. All three
      // write the same bytes. The pool copies its bands; the single worker
      // may take the frame's plane (#250).
      const settings = { ...png16EncodeSettings(), colorSpace };
      const ownPool = !png16Pool && !bridge ? createOperationPng16Pool(1) : null;
      const pool = png16Pool || ownPool;
      let bands = 0;
      let deflate = null;
      try {
        if (pool) {
          blob = await pool.encode(frame, { ...settings, onProgress, signal });
          if (blob) {
            bands = pool.size;
            deflate = pool.lastDeflate;
          }
        }
        if (!blob && exportWorkers.isWorkerAvailable()) {
          blob = await exportWorkers.workerEncodePng16(frame, { ...settings, onProgress, signal, transferPlane, onRestore });
          if (blob) bands = 1;
        }
      } finally {
        if (ownPool) ownPool.dispose();
      }
      if (blob) {
        trace.end({ bytes: blob.size || 0, worker: true, bandWorkers: bands, deflate });
        return attachMetadataToBlob(blob, 'png', metadata, colorSpace);
      }
      const { encodePng16Blob, png16DeflateVariant } = await getExportImageEncoders();
      blob = encodePng16Blob(await fallbackFrame(), settings);
      trace.end({ bytes: blob.size || 0, worker: false, deflate: png16DeflateVariant() });
      return attachMetadataToBlob(blob, 'png', metadata, colorSpace);
    }

    // PNG8 and JPEG (#250): OffscreenCanvas in the export worker, with the
    // JPEG gain map in the same request; the main thread keeps only the
    // Blob-level work (metadata, gain-map container).
    const jpeg = exportInfo.format === 'jpeg';
    const mimeType = jpeg ? 'image/jpeg' : 'image/png';
    const canvasQuality = jpeg ? jpegQuality / 100 : undefined;
    const wantsGainMap = jpeg && safeStorageGet('nc_hdr_gain_map_v1') !== 'off';
    // `__gainMapSource`: the unadjusted plane and the recipe captured at the
    // adjust stage (a map only when they match the frame, as before). A
    // caller that attaches only an adjusted plane gets its map from it.
    const gainSource = wantsGainMap ? frame.__gainMapSource || null : null;
    const gainRequest = gainSource
      ? (gainMapInputsMatch(gainSource.processed, frame)
        ? { source: gainSource.processed, settings: gainSource.adjustmentSettings, transferPlane: Boolean(gainSource.transferPlane) }
        : null)
      : (wantsGainMap && frame.__image16 ? { plane16: frame.__image16, settings: null } : null);
    if (exportWorkers.isWorkerAvailable() && typeof exportWorkers.workerEncodeImage === 'function') {
      const encoded = await exportWorkers.workerEncodeImage(frame, { mimeType, quality: canvasQuality, gainMap: gainRequest, transferPlane, onRestore, onProgress, signal });
      if (encoded) {
        trace.end({ bytes: encoded.blob.size || 0, worker: true });
        blob = await attachMetadataToBlob(encoded.blob, jpeg ? 'jpeg' : 'png', metadata);
        if (jpeg && encoded.gain) {
          const { packGainMapJpeg } = await import('./gainMapJpeg.js');
          blob = await packGainMapJpeg(blob, encoded.gain.blob, encoded.gain);
        }
        return blob;
      }
    }

    // Main-thread canvas encode. The gain map's own worker pass starts first
    // so it still overlaps the canvas encode. It ends with the export:
    // Cancel (`signal`) reaches it, and when the encode fails, the single
    // export disposes of its bridge in its `finally`, which cancels the map
    // (its copies stop; it never falls back or starts a worker for a file
    // that is not written). It is not aborted here: an aborted request
    // terminates its worker, and a batch frame's map shares a pool lane with
    // other frames' requests. It runs on unread there until it ends or the
    // batch disposes of the pool.
    const pendingMap = gainRequest && gainRequest.source
      ? startExportGainMap(gainRequest.source, frame, gainRequest.settings, { bridge, transferPlane: gainRequest.transferPlane, signal })
      : null;
    blob = await imageDataToCanvasBlob(frame, mimeType, canvasQuality);
    trace.end({ bytes: blob.size || 0, worker: false });
    blob = await attachMetadataToBlob(blob, jpeg ? 'jpeg' : 'png', metadata);
    if (gainRequest) {
      const { computeGainMap, packGainMapJpeg } = await import('./gainMapJpeg.js');
      const map = pendingMap ? await pendingMap : computeGainMap(frame, gainRequest.plane16);
      if (map) {
        const gain = await imageDataToCanvasBlob(new ImageData(map.data, map.width, map.height), 'image/jpeg', 0.85);
        blob = await packGainMapJpeg(blob, gain, map);
      }
    }
    return blob;
  }

  // Analog metadata for one exported frame: the roll fields plus this file's
  // frame fields; `position` is the frame's place in the export order and
  // numbers frames that carry no number of their own.
  function exportMetadataFor(settings, position) {
    const frame = settings === state || !settings ? state.frameMetadata : settings.frameMetadata;
    return buildExportMetadata({ roll: state.rollMetadata, frame, index: position });
  }

  return {
    png16EncodeSettings, imageDataToBlob, createOperationPng16Pool, exportMetadataFor
  };
}
