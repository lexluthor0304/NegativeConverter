import { wasBrushed } from './dustStrokeHistory.js';
import { compactDustSteps, runSteps } from './dustColdState.js';

// Only a settled full-resolution editor frame can supply a mask. The batch
// owns its copy: further brush strokes and transfers cannot change it.
export function snapshotMask(mask, clean, count) {
  if (!clean || !(mask instanceof Uint8Array) || mask.length !== clean.width * clean.height) return null;
  if (!wasBrushed(mask)) return null;
  // Use only the sparse mask component. We already checked the editor key,
  // so no clean-frame digest or repaired image is needed for this snapshot.
  const { width, height } = clean;
  const record = runSteps(compactDustSteps({ cleanSource: clean, mask }, { digest: 'mask', maxBytes: mask.byteLength }));
  if (!record) return { width, height, mask: mask.slice(), particleCount: count };
  const { runs, bytes } = record.mask;
  return {
    width, height, particleCount: count,
    get mask() {
      const copy = new Uint8Array(width * height);
      for (let i = 0, offset = 0; i < runs.length; i += 2) {
        const length = runs[i + 1] - runs[i];
        copy.set(bytes.subarray(offset, offset + length), runs[i]);
        offset += length;
      }
      return copy;
    }
  };
}

export function batchMask(item, state, cached, liveReady, key) {
  if (!item.settings?.dustRemoval?.enabled) return null;
  if (state.loadedFile === item.file) {
    const dust = state.dustRemoval;
    if (!liveReady || !dust.enabled || dust.processing || state.processedImageDataIsPreview || state.fullResolutionPending) return null;
    return snapshotMask(dust.mask, dust.cleanSource, dust.particleCount);
  }
  if (!cached || cached.key !== key || cached.previewOnly || cached.fullResolutionPending) return null;
  const refs = cached.snapshot?.refs;
  return refs?.dustSettled ? snapshotMask(refs.dustMask, refs.dustCleanSource, refs.dustParticleCount) : null;
}
