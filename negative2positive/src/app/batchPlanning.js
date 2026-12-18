import { rotatedDimensions } from '../pipeline/imageGeometry.js';
import { analyzeFrameInWorker, createAutoFrameWorkerPool } from './autoFrameWorkerClient.js';
import { planBatchParallelism, planRollAnalysis, createDecodeSlots, ROLL_ANALYSIS_MIN_RAM_BYTES } from './batchExportScheduler.js';
import { importPixelsForRoll } from '../codecs/imageDimensions.js';
import { createRollFramePool } from './rollFrameWorkerClient.js';
import { isRawLikeFileName } from '../codecs/imageFileLoaders.js';

export function createBatchPlanning({
  safeStorageGet, pixelsForMemory, memoryRuntime, desktopMemoryInfoReady, workerResidents
}) {
  // `nc_batch_lanes_v1` is a 1-4 lane ceiling for support/benchmarks; cores,
  // device memory and the largest decoded frame may require fewer lanes.
  async function planBatchLaneBudget(files) {
    const pinned = Number.parseInt(safeStorageGet('nc_batch_lanes_v1') || '', 10);
    // Read a bounded header at a time so a long roll cannot flood IO either.
    let pixelsPerFile = 0;
    for (const file of files) pixelsPerFile = Math.max(pixelsPerFile, await pixelsForMemory(file));
    // Planned in bytes against the machine's RAM when known (#258); the
    // budget's reservations admit fewer lanes when the plan is optimistic.
    const lanes = planBatchParallelism({
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: navigator.deviceMemory,
      ramBytes: memoryRuntime.ramBytes,
      pixelsPerFile,
      fileCount: files.length,
      maxParallel: Number.isInteger(pinned) && pinned >= 1 && pinned <= 4 ? pinned : 4
    });
    return { lanes, pixelsPerFile };
  }

  async function planBatchLanes(files) {
    return (await planBatchLaneBudget(files)).lanes;
  }

  // The machine's RAM (#252 part 1), as the memory budget resolves it
  // (#258): `nc_memory_ram_gib_v1` (benchmarks and the two-lane parity
  // run), else the desktop app's get_memory_info (every WebView), else
  // navigator.deviceMemory (Chrome 147+ reports up to 32 GB); NaN when
  // unknown.
  async function machineRamBytes() {
    await desktopMemoryInfoReady;
    return memoryRuntime.ramBytes > 0 ? memoryRuntime.ramBytes : NaN;
  }

  // Roll analysis lanes (#252 part 1): `framesInFlight` lanes sharing
  // `decodeSlots` decoders. Without a known RAM above 8 GiB it is exactly
  // the export planner's lanes for these files; above, the analysis
  // footprint within a quarter of the RAM, never below those lanes, which
  // count the RAM too (#258) where the analysis plan's own floor does not:
  // if the analysis plan would run fewer frames or decoders, those lanes
  // run, each with a decoder of its own (#229 review R2-013). They also run
  // where the roll-frame worker cannot (no OffscreenCanvas in workers, as
  // in Catalina's WebKit): every frame is then decoded and measured on the
  // page, which the analysis footprint does not describe (R2-014). A
  // header-less RAW takes the size of a decoded file of the same import and
  // extension (`siblings`), not the unknown-size worst case.
  async function planRollAnalysisLanes(files, siblings = files) {
    const ramBytes = await machineRamBytes();
    // Today's lanes, each with a decoder of its own: the slots do not
    // limit them.
    const lanes = await planBatchLanes(files);
    const today = { decodeSlots: lanes, framesInFlight: lanes, slotBytes: Infinity };
    if (!(ramBytes > ROLL_ANALYSIS_MIN_RAM_BYTES) || !rollFrameWorkerUsable()) return today;
    const pinned = Number.parseInt(safeStorageGet('nc_batch_lanes_v1') || '', 10);
    const plan = planRollAnalysis({
      pixels: await importPixelsForRoll(files, { siblings }),
      ramBytes,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: navigator.deviceMemory,
      fileCount: files.length,
      maxParallel: Number.isInteger(pinned) && pinned >= 1 && pinned <= 4 ? pinned : 4
    });
    if (plan.decodeSlots < lanes || plan.framesInFlight < lanes) return today;
    // A frame larger than planned waits at its decode checkpoint.
    return { ...plan, slotBytes: plan.decodeSlots * plan.decodeBytes };
  }

  // The roll-frame worker path needs workers with OffscreenCanvas (the
  // detector's preview), as the auto-frame worker does.
  function rollFrameWorkerUsable() {
    return typeof Worker === 'function' && typeof OffscreenCanvas === 'function';
  }

  // #252 part 6, a quality trade-off, off by default: roll analysis decodes
  // RAWs at half size (LibRaw halfSize, 2.0 s instead of 5.1 s at 60 MP).
  // It changes the automatic film base (up to 23 levels in the reviewers'
  // check) and the 900 px sample grid, and through the roll median, the
  // outliers and channelData the exported pixels. Hidden setting, for the
  // recorded 151-frame comparison the issue requires before it may ship:
  // localStorage nc_roll_analysis_half_v1 = 'on'.
  function rollAnalysisHalfSize() {
    return safeStorageGet('nc_roll_analysis_half_v1') === 'on';
  }

  // A crop the detector found on a half-size decode, on the full frame
  // rotated by `angle` (x2, kept inside that frame).
  function scaleHalfSizeCrop(cropRegion, fullSize, angle) {
    const frame = Math.abs(angle) >= 0.001 ? rotatedDimensions(fullSize.width, fullSize.height, angle) : fullSize;
    const left = Math.min(frame.width - 1, Math.max(0, Math.round(cropRegion.left * 2)));
    const top = Math.min(frame.height - 1, Math.max(0, Math.round(cropRegion.top * 2)));
    return {
      left, top,
      width: Math.max(1, Math.min(frame.width - left, Math.round(cropRegion.width * 2))),
      height: Math.max(1, Math.min(frame.height - top, Math.round(cropRegion.height * 2)))
    };
  }

  // Files LibRaw decodes (TIFF scans use the LibTIFF worker).
  function rollFrameDecodable(file) {
    const name = String(file?.name || '').toLowerCase();
    return isRawLikeFileName(name) && !/\.tiff?$/.test(name);
  }

  // The workers of one automatic roll analysis (#252): created once per
  // roll, re-planned per attempt, disposed when the roll ends. While they
  // live, the shared auto-frame worker keeps its OpenCV realm through idle
  // periods, so a cold switch to a frame the roll has not reached finds it
  // warm.
  function createRollAnalysisWorkers(plan, { warm = false } = {}) {
    const frames = createRollFramePool({ size: plan.framesInFlight });
    const slots = createDecodeSlots({ slots: plan.decodeSlots, budgetBytes: plan.slotBytes });
    // A roll of LibRaw files on a host with the roll-frame worker; a roll
    // of scans, or any roll without that worker, never uses it.
    const workerFrames = warm && rollFrameWorkerUsable();
    // Frames measured on the page: every frame of a roll of scans or of a
    // host without the roll-frame worker, one lane's analyzer each as
    // before #252; only the odd fallback of a RAW roll otherwise (one
    // analyzer then keeps the OpenCV realms at the frames in flight plus
    // the foreground's).
    const analyzers = createAutoFrameWorkerPool({ size: workerFrames ? 1 : plan.framesInFlight });
    const releaseIdleHold = analyzeFrameInWorker.holdIdle();
    let disposed = false;
    // A lane claim covers an acquired worker. Its idle realm stays alive
    // between frames and during import retries, when no claim covers it.
    workerResidents.set(frames, {
      residentBytes: () => frames.idleResidentBytes + analyzers.idleResidentBytes,
      idle: () => false,
      release: () => {}
    });
    // Such a roll starts its workers (and OpenCV) ahead of the first frame.
    if (workerFrames) frames.warm(plan.framesInFlight);
    return {
      frames, slots, analyzers,
      configure(next) {
        frames.resize(next.framesInFlight);
        slots.configure({ slots: next.decodeSlots, budgetBytes: next.slotBytes });
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        workerResidents.delete(frames);
        frames.dispose();
        analyzers.dispose();
        releaseIdleHold();
      }
    };
  }

  function planBatchExportLanes(jobs) {
    return planBatchLaneBudget(jobs.map(job => job.file));
  }

  return {
    planBatchExportLanes, planRollAnalysisLanes, createRollAnalysisWorkers, rollFrameDecodable,
    rollAnalysisHalfSize, scaleHalfSizeCrop, rollFrameWorkerUsable
  };
}
