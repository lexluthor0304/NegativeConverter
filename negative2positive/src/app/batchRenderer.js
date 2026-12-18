import { BACKGROUND_STEP_WAIT_CAP_MS } from './backgroundGate.js';
import { convertFrameWithRouter } from '../pipeline/conversionRouter.js';
import { createConversionWorkerPool, isConversionInputLost, createConversionBandPool, planBandPoolSize, planBandCount, BAND_POOL_MIN_PIXELS } from './conversionWorkerClient.js';
import { createBandedExportBridge } from './bandedExportBridge.js';
import { bandsSupported } from '../pipeline/silverBands.js';
import { planGeometryBandsInFlight, planDecodeAhead } from './batchExportScheduler.js';
import { imagePixelsForBatch } from '../codecs/imageDimensions.js';
import { createDustWorkerClient } from './dustWorkerClient.js';
import { isRawLikeFileName, isPngFile } from '../codecs/imageFileLoaders.js';
import { isExportInputLostError, createExportWorkerPool } from '../workers/workerBridge.js';
import { markOwnedPlanes, releaseOwnedPlanes } from '../runtime/planeRelease.js';

export function createBatchRenderer({
  state, isTauriRuntime, safeStorageGet,
  memory: {
    memoryBudget, memoryRuntime, decodeReservationBytes, coveredMemoryClaim, heldJobFrames,
    hiddenResidentBytes
  },
  scheduling: {
    backgroundGate, hiddenJobs, geometryPool, createOperationPng16Pool, conversionUnavailable
  },
  development: {
    loadFileToImageData, processFileWithSettings, usesSilverCoreConversion, buildAdjustmentSettings,
    applyPreparedAdjustmentsWithWorkers, noteExportMeasurements
  },
  border: { borderNeighbourFrames, BORDER_NEIGHBOUR_EXPORT_MAX, applySprocketFrameForExport },
  output: { exportMetadataFor, renderLinearDngBlobForBatch, encodeFused16, imageDataToBlob }
}) {
  // Workers one batch shares and releases when it ends: `lanes` conversion
  // workers kept alive across frames (no per-file restart), as many export
  // workers for the adjustment/encode stages, and for a 16-bit PNG batch of
  // one or two lanes the PNG16 band pool. One lane is an export pool of one
  // too, so its worker ends with the batch instead of living on in the
  // module-level bridge (#250).
  //
  // `convertHandoff` also hands the frame's 16-bit source to the lane
  // (#250): the base is lent and comes back, a geometry/lens output is
  // given up. Both release the lane's cached planes after each frame. A
  // source lost with its lane is never converted on the main thread: the
  // frame is rendered again from decode.
  //
  // A one-lane batch of frames over 4 MP (every frame from 45 MP up) also
  // gets the conversion band pool (#256 Part 5): its frames convert in row
  // bands on the cores the lane leaves idle, and so does their Step 3 (the
  // export bridge is wrapped). A geometry output is released once it has
  // been sliced; the base stays until the conversion resolves. A frame
  // whose later steps need no pixels keeps its converted bands in the pool
  // (`resident`), and its Step 3 runs there. If the pool fails, the lane's
  // single worker converts the frame (`convertFallback`), with the same
  // pixels, and later frames skip the pool.
  function createBatchExportWorkers(lanes, { pixelsPerFile = 0, exportInfo = null, mode = 'default', decodesInFlight = () => 0 } = {}) {
    const dust = createDustWorkerClient();
    // The lanes share the geometry pool; each keeps few enough bands in
    // flight that their transient copies stay within the band budget.
    const geometryBands = planGeometryBandsInFlight({
      lanes, pixelsPerFile, poolSize: geometryPool.size, deviceMemory: navigator.deviceMemory
    });
    const pool = !conversionUnavailable() && usesSilverCoreConversion(state)
      ? createConversionWorkerPool({ size: lanes })
      : null;
    const bridge = createExportWorkerPool({ size: lanes });
    const png16Pool = exportInfo && exportInfo.format === 'png' && exportInfo.bitDepth === 16
      ? createOperationPng16Pool(lanes)
      : null;
    const convertWith = (handoff) => async (request) => {
      const laneRequest = { ...request, releaseAfter: true };
      if (handoff) laneRequest.handoff = request.sourceRole === 'derived' ? 'consume' : 'lend';
      try {
        return await pool(laneRequest);
      } catch (err) {
        if (isConversionInputLost(err)) throw err;
        // Same policy as convertFrameOffMainThread: the frame still exports.
        console.warn('Batch conversion worker failed, converting on the main thread:', err?.message || err);
        return convertFrameWithRouter(request);
      }
    };
    const bandPoolSize = planBandPoolSize(navigator.hardwareConcurrency);
    const bandPool = pool && mode !== 'serial' && lanes === 1 && bandPoolSize >= 2 && pixelsPerFile >= BAND_POOL_MIN_PIXELS
      && typeof Worker === 'function'
      ? createConversionBandPool({ size: bandPoolSize })
      : null;
    // Bands per frame (#256): cores − 2 − decodes in flight, 2 while the
    // user gives input to the desktop editor.
    const bandCount = () => planBandCount({
      hardwareConcurrency: navigator.hardwareConcurrency,
      activeDecodes: decodesInFlight(),
      inputRecently: isTauriRuntime() && backgroundGate.inputRecently(),
      poolSize: bandPool ? bandPool.size : 1
    });
    const convertInBands = bandPool ? async (request) => {
      const pixels = request.imageData ? request.imageData.width * request.imageData.height : 0;
      if (bandPool.available && pixels >= BAND_POOL_MIN_PIXELS && bandsSupported(request)) {
        try {
          return await bandPool.convert(request, {
            bands: bandCount(),
            releaseSource: request.sourceRole === 'derived',
            keepResident: Boolean(request.resident)
          });
        } catch (err) {
          // A released geometry output: processFileWithSettings rebuilds it
          // from the base and converts it with `convertFallback`.
          if (isConversionInputLost(err)) throw err;
          console.warn('Band conversion failed, converting in the lane:', err?.message || err);
        }
      }
      return convertWith(true)(request);
    } : null;
    return {
      convert: pool ? convertWith(false) : null,
      convertHandoff: convertInBands || (pool ? convertWith(true) : null),
      // After a lost working plane was rebuilt from the base (#256 Part 1.2).
      convertFallback: pool ? (request) => {
        batchPipelineDiagnostics.rebuilds += 1;
        return convertWith(false)(request);
      } : null,
      bridge: bandPool
        ? createBandedExportBridge(bridge, bandPool, { bands: bandCount, stats: batchPipelineDiagnostics.bandBridge, minPixels: BAND_POOL_MIN_PIXELS })
        : bridge,
      bandPool,
      png16Pool,
      dust,
      geometryBands,
      dispose() {
        dust.dispose();
        if (pool) pool.dispose();
        bridge.dispose();
        if (png16Pool) png16Pool.dispose();
        if (bandPool) {
          batchPipelineDiagnostics.bands = { ...bandPool.stats, size: bandPool.size, shared: bandPool.shared };
          bandPool.dispose();
        }
      }
    };
  }

  // One frame: the per-file pipeline plus the sprocket border and encoder.
  //
  // Planes (#250): every plane of the frame belongs to this call, so each
  // stage hands its input to the worker without a copy (`transferPlanes`):
  // the source to the conversion lane, the processed frame to the adjust
  // stage, the adjusted frame and the gain map's plane to the encoder, and a
  // 16-bit TIFF/PNG goes through one fused request. Whatever is left is
  // released once the file is encoded. If a worker dies holding a plane, the
  // frame is rendered once more, from decode, with copies.
  //
  // Stages (#256): a base decoded ahead (`context.prepared`) is handed over
  // once, so a second render decodes the file again; `onBaseReady` lets the
  // next frame's decode start once this one has its base; the learning
  // barrier keeps the learned defaults in a one-lane batch's order. The
  // base and the working plane are released as soon as the frame is
  // converted (`releaseEarly`), and an 8-bit output drops the unadjusted
  // 16-bit plane before the adjustment stage.
  async function renderBatchExportFile(job, position, context, { transferPlanes = true } = {}) {
    // `options`: the job's export options, fixed when it started (#241); a
    // caller without them gets the live controls.
    const { exportInfo, workers, options = null } = context;
    const dustRemoval = options?.dustRemoval || null;
    const jpegQuality = options?.jpegQuality ?? state.jpegQuality;
    const { file, settings } = job;
    const stages = {
      onBaseReady: context.onBaseReady || null,
      learningBarrier: context.learningBarrier || null
    };
    // The base decoded ahead goes into the options object only, which
    // processFileWithSettings empties once it owns the base: no local of
    // this suspended frame keeps it alive after its early release.
    const handOver = (options) => {
      if (context.prepared) {
        options.sourceImageData = context.prepared;
        options.sourceOwned = true;
        context.prepared = null;
      }
      return options;
    };
    if (exportInfo.format === 'dng') {
      // The source's planes belong to this frame (#250): the lane's export
      // worker takes the negative's plane without a copy (#293), and what
      // is left is released once the file is encoded.
      const ownedPlanes = [];
      try {
        const { source, settings: usedSettings } = await processFileWithSettings(file, settings, handOver({
          stage: 'source', convert: workers.convert, geometryBands: workers.geometryBands, silent: true,
          memoryClaim: coveredMemoryClaim(), ownedPlanes, ...stages
        }));
        return await renderLinearDngBlobForBatch(source, usedSettings, position, { bridge: workers.bridge, transferPlane: transferPlanes });
      } catch (err) {
        if (transferPlanes && isExportInputLostError(err)) {
          console.warn(`A plane of ${file.name} was lost with its worker; rendering the frame again:`, err?.message || err);
          releaseOwnedPlanes(...ownedPlanes.splice(0));
          return await renderBatchExportFile(job, position, context, { transferPlanes: false });
        }
        throw err;
      } finally {
        releaseOwnedPlanes(...ownedPlanes);
      }
    }
    const sprocket = options?.sprocket ?? state.exportSprocketHolesEnabled;
    const metadata = exportMetadataFor(settings, position);
    const ownedPlanes = [];
    try {
      // A border with the neighbouring frames renders them first, small,
      // inside this lane's reservation and before this frame's planes exist.
      const neighbours = sprocket && (options?.sprocketEdge || state.sprocketEdge).neighbourFrames
        ? { item: job.item, neighbours: await borderNeighbourFrames(job.item, BORDER_NEIGHBOUR_EXPORT_MAX, { convert: workers.convert, covered: true, dustRemoval }) }
        : {};
      // Formats whose Step 3 and encode can run from resident bands (#256):
      // every one but a JPEG with its gain map, which reads the unadjusted
      // plane.
      const residentFormat = exportInfo.format === 'tiff' || exportInfo.format === 'png'
        || (exportInfo.format === 'jpeg' && (sprocket || safeStorageGet('nc_hdr_gain_map_v1') === 'off'));
      const { processed, settings: used } = await processFileWithSettings(file, settings, handOver({
        stage: 'processed',
        silent: true,
        // The lane's reservation covers the decode (runBatchExport).
        memoryClaim: coveredMemoryClaim(),
        dustRemoval,
        dustWorker: workers.dust,
        savedMask: job.savedMask,
        convert: (transferPlanes && workers.convertHandoff) || workers.convert,
        convertFallback: workers.convertFallback || null,
        geometryBands: workers.geometryBands,
        ownedPlanes,
        releaseEarly: true,
        bandResident: transferPlanes && Boolean(workers.bandPool) && residentFormat,
        ...stages
      }));
      const adjustmentSettings = buildAdjustmentSettings(used);
      // This frame's own measurements, for the photos beside it.
      if (neighbours.neighbours) noteExportMeasurements(job.item, used);
      const wants16 = exportInfo.bitDepth === 16;
      if (processed.__bands) {
        return await encodeResidentFrame(processed, adjustmentSettings, { exportInfo, workers, metadata, sprocket, settings, position, ownedPlanes, options, jpegQuality, neighbours });
      }

      // 16-bit TIFF/PNG without the sprocket frame: adjust and encode in one
      // worker request; the adjusted plane never comes to this thread. A
      // PNG16 band pool (#257) encodes in parallel instead: the adjusted
      // plane comes back by transfer and the pool takes its bands.
      if (wants16 && !sprocket && (exportInfo.format === 'tiff' || !workers.png16Pool)) {
        const blob = await encodeFused16(processed, adjustmentSettings, exportInfo, { bridge: workers.bridge, metadata, transferPlane: transferPlanes });
        if (blob) return blob;
      }

      // The sprocket frame drops the map, so only a plain JPEG asks for one.
      const gainMap = exportInfo.format === 'jpeg'
        && safeStorageGet('nc_hdr_gain_map_v1') !== 'off'
        && !sprocket
        && Boolean(processed.__image16);
      // An 8-bit output reads no 16-bit pixel from here on: the 8-bit
      // adjustment works on `processed.data`, and 8-bit encoders ignore the
      // plane (#256 Part 1.3; the expired measurement has run by now).
      // Drop it before the adjustment and encode instead of after them.
      if (!wants16 && !gainMap && processed.__image16
        && (exportInfo.format === 'png' || exportInfo.format === 'tiff' || exportInfo.format === 'jpeg')) {
        const plane = processed.__image16;
        processed.__image16 = null;
        releaseOwnedPlanes(plane);
        batchPipelineDiagnostics.droppedPlanes16 += 1;
      }
      // The adjust stage may take its input unless the gain map still needs
      // the unadjusted plane (the 8-bit pass only takes `processed.data`).
      const adjusted = await applyPreparedAdjustmentsWithWorkers(processed, adjustmentSettings, {
        bitDepth: wants16 ? 16 : 8,
        bridge: workers.bridge,
        planeOnly: wants16 && !sprocket,
        transferPlane: transferPlanes
      });
      ownedPlanes.push(adjusted);
      if (gainMap) {
        // The map reads the unadjusted plane. An identity recipe shares that
        // plane with `adjusted`: drop the alias, so the transfer list never
        // names a buffer twice and the frame never encodes a detached view.
        if (adjusted.__image16 === processed.__image16) adjusted.__image16 = null;
        adjusted.__gainMapSource = { processed, adjustmentSettings, transferPlane: transferPlanes };
      }
      const outputImageData = await applySprocketFrameForExport(adjusted, exportInfo, settings, position, options, neighbours);
      if (outputImageData !== adjusted) ownedPlanes.push(outputImageData);
      return await imageDataToBlob(
        outputImageData,
        exportInfo.format,
        jpegQuality,
        exportInfo.bitDepth,
        null,
        metadata,
        { bridge: workers.bridge, png16Pool: workers.png16Pool, transferPlane: transferPlanes, colorSpace: exportInfo.colorSpace }
      );
    } catch (err) {
      // A worker died holding one of this frame's planes. Render the frame
      // once more with copied planes so the file does not depend on the
      // failure. That render decodes the file again: the failed attempt's
      // planes (its base, when the conversion lost a geometry output) are
      // released first instead of staying under it until it ends.
      if (transferPlanes && (isExportInputLostError(err) || isConversionInputLost(err))) {
        console.warn(`A plane of ${file.name} was lost with its worker; rendering the frame again:`, err?.message || err);
        releaseOwnedPlanes(...ownedPlanes.splice(0));
        return await renderBatchExportFile(job, position, context, { transferPlanes: false });
      }
      throw err;
    } finally {
      // Encoders own their inputs by now (canvas toBlob snapshots at the call).
      releaseOwnedPlanes(...ownedPlanes);
    }
  }

  // `nc_batch_pipeline_v1` (support and benchmarks, no UI): 'serial' runs
  // a batch as before #256 (a lane held until its own write, no
  // decode-ahead, no conversion band pool): the parity oracle for the
  // default on the same build. 'substages' also starts the next frame's
  // decoder while the previous one is in its post-decode pass (#256 Part 4,
  // off until the #230 harness shows the decode stage still bounds a batch).
  function batchPipelineMode() {
    const mode = safeStorageGet('nc_batch_pipeline_v1');
    return mode === 'serial' || mode === 'substages' ? mode : 'default';
  }

  // What the batch stages did, for the acceptance runs and the smoke test
  // (window.__ncBatchPipeline). `residentFrames` (frames whose Step 3 ran
  // on their resident bands), `bands` (the band pool's counters) and
  // `last` are the last batch's; the other counters add up.
  const batchPipelineDiagnostics = {
    batches: 0, lastMode: null, lastLanes: 0, droppedPlanes16: 0, rebuilds: 0, residentFrames: 0,
    bandBridge: {}, bands: null, singleExport: null, lastZip: null,
    decodeAhead: { admitted: 0, refused: { ceiling: 0, 'low-memory': 0, engine: 0, hidden: 0, foreground: 0, format: 0 }, lastEstimate: 0 },
    last: null
  };
  if (typeof window !== 'undefined') window.__ncBatchPipeline = { diagnostics: batchPipelineDiagnostics };

  // Decode-ahead for a batch export (#256 Part 3): while a lane processes
  // frame N, frame N+1 is decoded (one decoder at a time, one frame ahead;
  // two sub-stages in 'substages' mode), admitted by estimated bytes. RAW
  // and PNG decodes run off this thread; other formats decode in their lane
  // as before. The prepared base is the same decode the lane would make.
  //
  // The ceiling is the memory budget's (#258), and the estimate counts its
  // ledger and its outstanding reservations other than the batch's own
  // lanes (`ownReservedBytes`; their frames and payloads are counted
  // apart). The offer is provisional: after the idle wait and file read,
  // the loader gate waits for foreground ownership and synchronously takes
  // a non-waiting reservation. A prepare never queues for lane-held bytes:
  // a refused dispatch returns no base and its lane decodes the file. It
  // refuses every frame on WebKit engines until the #230 harness has
  // measured a lane, and while a foreground reservation (a photo being
  // opened, ensureBase) is out. A decoded frame waiting for its lane is
  // counted by the ledger (heldJobFrames) until a lane takes it or the
  // batch drops it.
  function batchDecodeAhead(mode, { pixelsPerFile, compressing = false, convertsInBands = () => false, ownReservedBytes = () => 0, reservationCredit = () => 0 }) {
    if (mode === 'serial') return null;
    const decodesOffThread = (file) => isRawLikeFileName(String(file?.name || '').toLowerCase()) || isPngFile(file);
    const subStages = mode === 'substages';
    let running = 0;
    const pixels = new Map();
    const pixelsOf = async (file) => {
      if (!pixels.has(file)) pixels.set(file, await imagePixelsForBatch(file));
      return pixels.get(file);
    };
    return {
      // Decodes in flight, which the band pool leaves a core each (#256).
      running: () => running,
      prepareDepth: subStages ? 2 : 1,
      admitPrepare: async ({ job, prepared, unwrittenBytes, processing }) => {
        if (!decodesOffThread(job.file)) {
          batchPipelineDiagnostics.decodeAhead.refused.format += 1;
          return false;
        }
        // A frame that is ready waits for its lane in the ledger.
        const decodingPixels = [];
        for (const entry of prepared) if (entry.stage !== 'ready') decodingPixels.push(await pixelsOf(entry.job.file));
        const hidden = hiddenJobs.status();
        // Read at each admission: the desktop's engine arrives after boot,
        // and the budget's holders change during a batch.
        const plan = planDecodeAhead({
          candidatePixels: await pixelsOf(job.file),
          decodingPixels,
          processingPixels: Array.from({ length: processing }, () => pixelsPerFile),
          processingInBands: convertsInBands(),
          compressing,
          unwrittenBytes,
          residentBytes: hiddenResidentBytes(),
          reservedBytes: Math.max(0, memoryBudget.reserved - ownReservedBytes()),
          foregroundOutstanding: memoryBudget.foregroundOutstanding,
          deviceMemory: navigator.deviceMemory,
          engine: memoryRuntime.engine,
          hiddenLimited: hidden.safeMode || (hidden.hidden && hidden.limited),
          ceilingBytes: memoryBudget.budget
        });
        batchPipelineDiagnostics.decodeAhead.lastEstimate = plan.bytes;
        if (plan.admit) batchPipelineDiagnostics.decodeAhead.admitted += 1;
        else batchPipelineDiagnostics.decodeAhead.refused[plan.reason] += 1;
        return plan.admit;
      },
      prepare: async (job, { signal, stage }) => {
        // Editing goes first on the desktop, where the editor stays live
        // during a batch: wait for input quiet and for a photo switch or a
        // foreground decode or conversion to end, at most 2 s. The batch's
        // own export lock never holds it (foregroundOnly).
        if (isTauriRuntime()) await backgroundGate.idle({ signal, maxWaitMs: BACKGROUND_STEP_WAIT_CAP_MS, foregroundOnly: true });
        const headerPixels = await pixelsOf(job.file);
        const controller = new AbortController();
        const abort = () => controller.abort(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        let handle = null;
        let refused = false;
        const claim = {
          fixed: false,
          async atDecode({ kind = 'raw', width = 0, height = 0, estimatedBytes = null } = {}) {
            // This runs after the actual loader's read/open/metadata waits,
            // including every fallback dispatch. Foreground never depends
            // on the lane's reservation, so waiting for it cannot deadlock.
            while (memoryBudget.foregroundOutstanding) await memoryBudget.whenForegroundIdle({ signal: controller.signal });
            if (controller.signal.aborted) throw controller.signal.reason;
            const pixels = width * height || headerPixels;
            const bytes = decodeReservationBytes({ pixels, decodeBytes: estimatedBytes, kind });
            handle?.release();
            handle = null;
            const hidden = hiddenJobs.status();
            const plan = planDecodeAhead({
              candidatePixels: pixels, deviceMemory: navigator.deviceMemory, engine: memoryRuntime.engine,
              hiddenLimited: hidden.safeMode || (hidden.hidden && hidden.limited), ceilingBytes: memoryBudget.budget
            });
            if (plan.admit) handle = memoryBudget.tryReserve(bytes, {
              priority: 'user', label: `export prepare ${job.file.name}`, signal: controller.signal,
              creditBytes: reservationCredit()
            });
            if (!handle) {
              refused = true;
              batchPipelineDiagnostics.decodeAhead.refused[plan.admit ? 'ceiling' : plan.reason] += 1;
              controller.abort(new DOMException('Decode-ahead admission changed', 'AbortError'));
              throw controller.signal.reason;
            }
          }
        };
        running += 1;
        try {
          const base = markOwnedPlanes(await loadFileToImageData(job.file, {
            filmStats: !job.settings, signal: controller.signal, claim, ...(subStages ? { onStage: stage } : {})
          }));
          heldJobFrames.add(base);
          return base;
        } catch (error) {
          if (refused && !signal.aborted) return null;
          throw error;
        } finally {
          signal.removeEventListener('abort', abort);
          // A startup failure can settle a worker while its gate still
          // waits. Withdraw every late gate before releasing the claim.
          controller.abort();
          // The base is now in the ledger, or the decoder has failed. A
          // ready prepare holds no reservation its consuming lane needs.
          handle?.release();
          running -= 1;
        }
      },
      // A lane takes the frame (its reservation covers it from then on).
      take: (base) => {
        if (heldJobFrames.delete(base)) memoryBudget.poke();
      },
      // A frame decoded ahead of a cancelled batch is never processed.
      disposePrepared: (base) => {
        if (!base) return;
        if (heldJobFrames.delete(base)) memoryBudget.poke();
        releaseOwnedPlanes(base);
      }
    };
  }

  // Frames whose export records what the user changed (learnFromExport).
  function mayLearnFromExport(item) {
    return Boolean(item && !item.savedSettings && !state.rollReference.applyLock && item.touchedKeys?.size);
  }

  // Step 3 and the encode of a batch frame whose converted bands stayed in
  // the band pool (#256 Part 5): the adjustment runs there on the bands,
  // with the frame's size and each band's start row, and only the adjusted
  // planes come back; the processed frame is never assembled here. The same
  // planes, sprocket frame and encoder as the other path, so the same bytes.
  // The bands are released whatever happens; if a band worker died, the
  // frame is rendered again (INPUT_LOST).
  async function encodeResidentFrame(frame, adjustmentSettings, { exportInfo, workers, metadata, sprocket, settings, position, ownedPlanes, options = null, jpegQuality = state.jpegQuality, neighbours = {} }) {
    const { width, height } = frame;
    const bands = frame.__bands;
    batchPipelineDiagnostics.residentFrames += 1;
    try {
      let adjusted;
      if (exportInfo.bitDepth === 16) {
        const { data16, data8 } = await bands.adjust(adjustmentSettings, { bits16: true, mirror8: sprocket });
        const plane = { width, height, data: markOwnedPlanes(data16) };
        adjusted = sprocket ? new ImageData(markOwnedPlanes(data8), width, height) : { width, height };
        adjusted.__image16 = plane;
      } else {
        const { data8 } = await bands.adjust(adjustmentSettings, { bits8: true });
        adjusted = new ImageData(markOwnedPlanes(data8), width, height);
      }
      ownedPlanes.push(adjusted);
      const output = await applySprocketFrameForExport(adjusted, exportInfo, settings, position, options, neighbours);
      if (output !== adjusted) ownedPlanes.push(output);
      return await imageDataToBlob(output, exportInfo.format, jpegQuality, exportInfo.bitDepth, null, metadata,
        { bridge: workers.bridge, png16Pool: workers.png16Pool, transferPlane: true, colorSpace: exportInfo.colorSpace });
    } finally {
      bands.release();
    }
  }

  return {
    batchPipelineMode, batchPipelineDiagnostics, batchDecodeAhead, createBatchExportWorkers,
    mayLearnFromExport, renderBatchExportFile
  };
}
