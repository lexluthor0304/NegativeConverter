import { frameNeedsReview } from './reviewQueue.js';
import { inspectCapture, reviewRoll, scenePatch, publicCheck } from './scanQuality.js';
import { measureTile } from './conversionReview.js';
import { basePointToWorking } from '../pipeline/localExposure.js';
import { sanitizeLookForSettings } from './labMatch.js';
import { unpackFlatFieldMap } from '../pipeline/flatField.js';

export function readProfile(profile) {
  if (!profile) return {};
  if (!!profile.map === !!profile.look) throw Error('Expected one calibration or look');
  const map = profile.map && unpackFlatFieldMap(profile.map);
  const look = profile.look && sanitizeLookForSettings(profile.look);
  if (profile.kind !== 'nc-station-1' || (!look && !map) || (profile.map && !map) || (profile.look && !look))
    throw Error('Invalid station profile');
  if (map) map.id = crypto.randomUUID();
  return { map, look };
}

export async function proofImage(image, side = 256) {
  const scale = Math.min(1, side / Math.max(image.width, image.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(image.width * scale)),
    Math.max(1, Math.round(image.height * scale))
  );
  const ctx = canvas.getContext('2d');
  const bitmap = await createImageBitmap(image);
  try {
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  return canvas;
}

export async function measureScan(api, item, settings = null, options = {}) {
  const ownedPlanes = [];
  let capture, prepared;
  try {
    const image = await api.processFileWithSettings(item.file, settings, {
      silent: true,
      ownedPlanes,
      tileMaxDimension: 512,
      updateItemSettings: false,
      onDecoded: (base) => {
        capture = inspectCapture(base, true);
      },
      onPreparedSettings: (value) => {
        prepared = value;
      },
      ...options
    });
    const proof = await proofImage(image);
    const tile = measureTile(proof.getContext('2d').getImageData(0, 0, proof.width, proof.height));
    const mono = prepared.filmType === 'bw' || prepared.positiveMonochrome;
    const number = prepared.frameMetadata?.frameNumber || prepared.filmEdge?.frameNumber;
    const key = JSON.stringify([
      item.importId,
      prepared.filmType,
      !!mono,
      prepared.filmEdge?.filmName || '',
      !!item.scanCell
    ]);
    const sample = { item, capture, tile, mono, number, key, prepared };
    if (!api.state.headlessBatch) {
      const blob = await proof.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
      sample.thumb = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }
    return sample;
  } finally {
    api.releaseOwnedPlanes(...ownedPlanes);
  }
}

export function assessScans(samples) {
  const groups = new Map(),
    reports = new Map();
  for (const sample of samples) {
    if (!groups.has(sample.key)) groups.set(sample.key, []);
    groups.get(sample.key).push(sample);
  }
  for (const group of groups.values()) {
    reviewRoll(group).forEach((result, i) => {
      const sample = group[i],
        settings = sample.prepared;
      const report = publicCheck(sample, result);
      if (report.duplicateOf != null) report.duplicateOf = group[report.duplicateOf].item.file.name;
      report.patch = scenePatch(settings, report.patch);
      if (settings.autoFrameMeta?.frameIncomplete || settings.autoFrameMeta?.analysisNeedsReview)
        report.warnings.push('frame');
      const reasons = frameNeedsReview({ ...sample.item, settings }).reasons;
      report.warnings = [...new Set([...report.warnings, ...reasons, ...(sample.tile?.reasons || [])])];
      if (sample.thumb) Object.defineProperty(report, 'thumb', { value: sample.thumb });
      reports.set(sample.item, report);
    });
  }
  return reports;
}

// Never add a repair on the strength of other photos. Only keep pixels
// the detector marked here and the unmoved camera confirmed across a roll.
export function fixedMask(mask, frame, check, geometry) {
  const { width, height } = frame;
  const kept = new Uint8Array(mask.length);
  if (!check?.fixed?.length || !geometry || frame.__lensMapping) return kept;
  for (const spot of check.fixed) {
    const centre = basePointToWorking(
      { x: (spot.x + 0.5) / check.width, y: (spot.y + 0.5) / check.height },
      { ...geometry, width, height }
    );
    const radius = Math.max(3, Math.round(Math.max(check.width, check.height) / 1250));
    for (let y = Math.max(0, Math.floor(centre.y) - radius); y < Math.min(height, centre.y + radius); y++) {
      for (let x = Math.max(0, Math.floor(centre.x) - radius); x < Math.min(width, centre.x + radius); x++) {
        if ((x - centre.x) ** 2 + (y - centre.y) ** 2 <= radius * radius) kept[y * width + x] = mask[y * width + x];
      }
    }
  }
  return kept;
}
