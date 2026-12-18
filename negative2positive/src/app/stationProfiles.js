import { collectPairs, fitLook, applyLookToPixels, sanitizeLookForSettings } from './labMatch.js';
import { scoreBlankFrame, buildFlatFieldMap, packFlatFieldMap } from '../pipeline/flatField.js';
import { inspectCapture } from './scanQuality.js';

export function calibrateLight(image, name) {
  const blank = scoreBlankFrame(image);
  const capture = inspectCapture(image);
  if (!blank.blank || !capture || capture.highlights.some((v) => v > 0.01)) throw Error('blank');
  const map = buildFlatFieldMap(image, { source: name });
  return {
    map: packFlatFieldMap(map),
    reference: {
      width: image.width,
      height: image.height,
      mean: blank.mean,
      rgb: map.stats.meanLinear,
      falloff: map.stats.cornerFalloff,
      spread: map.stats.castSpread,
      bands: capture.bands
    }
  };
}

// Spatial luminance fingerprints rank candidates only. ORB consensus and
// overlap decide whether a pair may enter the fit.
function signature(image) {
  const { data, width, height } = image;
  const values = Array.from({ length: 100 }, (_, i) => {
    const x = Math.floor((0.14 + (i % 10) * 0.08) * width),
      y = Math.floor((0.14 + Math.floor(i / 10) * 0.08) * height);
    return data[(y * width + x) * 4 + 1];
  });
  const mean = values.reduce((a, b) => a + b) / values.length;
  const norm = Math.hypot(...values.map((v) => v - mean)) || 1;
  return values.map((v) => (v - mean) / norm);
}
function error(look, pairs) {
  const predicted = look ? applyLookToPixels(look, pairs.src, pairs.count) : pairs.src;
  let sum = 0;
  for (let i = 0; i < predicted.length; i++) sum += Math.abs(predicted[i] - pairs.dst[i]);
  return +(sum / predicted.length).toFixed(3);
}

export function trainLook(matches, name) {
  if (matches.length < 3) throw Error('pairs');
  const training = matches.slice(0, -1),
    test = matches.at(-1);
  const per = Math.min(5000, ...training.map((m) => m.pairs.count));
  const count = training.length * per;
  const pooled = { count, src: new Float32Array(count * 3), dst: new Float32Array(count * 3) };
  training.forEach(({ pairs }, i) => {
    for (let j = 0; j < per; j++) {
      const from = 3 * Math.floor((j * pairs.count) / per);
      for (const k of ['src', 'dst']) pooled[k].set(pairs[k].subarray(from, from + 3), 3 * (i * per + j));
    }
  });
  const fit = fitLook(pooled);
  if (fit?.method !== 'aligned-affine') throw Error('pairs');
  // Only select the model on training data. Never train on the validation frame.
  const affine = { ...fit.look, curves: null };
  const chosen = error(affine, pooled) <= error(fit.look, pooled) ? affine : fit.look;
  const deltaBefore = error(null, test.pairs),
    deltaAfter = error(chosen, test.pairs);
  const look = sanitizeLookForSettings({
    ...chosen,
    source: name,
    method: 'multi-pair',
    inliers: training.reduce((s, p) => s + p.inliers, 0),
    deltaBefore,
    deltaAfter
  });
  if (!look || deltaAfter >= deltaBefore) throw Error('validation');
  return {
    look,
    validation: {
      deltaBefore,
      deltaAfter,
      holdout: test.input,
      pairs: matches.map(({ input, reference, inliers }) => ({ input, reference, inliers }))
    }
  };
}

export async function learnProfile(api, items, files, name, progress) {
  if (items.length < 3 || files.length < 3) throw Error('pairs');
  const candidates = [];
  for (const file of files)
    candidates.push({ file, signature: signature(await api.decodeReferenceImage(file, 240)) });
  const matches = [],
    seen = new Set();
  for (const [index, item] of items.entries()) {
    progress(index, items.length);
    const hash = await api.queueItemHash(item);
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    const ownedPlanes = [];
    try {
      const image = await api.processFileWithSettings(item.file, api.settings(item), {
        tileMaxDimension: 960,
        silent: true,
        ownedPlanes,
        updateItemSettings: false,
        configureRecipe: (s) => {
          s.look = null;
        }
      });
      const sample = signature(image);
      const score = (c) => c.signature.reduce((sum, v, i) => sum + v * sample[i], 0);
      const ranked = candidates.slice().sort((a, b) => score(b) - score(a));
      for (const entry of ranked.slice(0, 4)) {
        const reference = await api.decodeReferenceImage(entry.file, 1200);
        const { alignment, warped } = await api.alignLabPair(image, reference);
        if (!warped || !(alignment?.inliers >= 20)) continue;
        const pairs = collectPairs(image, warped, {
          step: Math.max(2, Math.ceil(Math.sqrt((image.width * image.height) / 10000))),
          maxPairs: 12000
        });
        if (pairs.count < 800) continue;
        matches.push({ pairs, input: item.file.name, reference: entry.file.name, inliers: alignment.inliers });
        candidates.splice(candidates.indexOf(entry), 1);
        break;
      }
    } finally {
      api.releaseOwnedPlanes(...ownedPlanes);
    }
  }
  return trainLook(matches, name);
}

// .cube tables use red-fastest indexing in display RGB.
export function exportCube(look, size = 33) {
  const lines = ['LUT_3D_SIZE ' + size, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const input = [r, g, b].map((x) => (x * 255) / (size - 1));
        const output = applyLookToPixels(look, input, 1);
        lines.push([...output].map((x) => (x / 255).toFixed(7)).join(' '));
      }
  return lines.join('\n') + '\n';
}

// No source binaries in the catalogue. Save project recipes and explicitly
// selected profiles in a database independent from crash recovery.
export async function catalogue(action, record) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('nc-station', 2);
    open.onupgradeneeded = (event) => {
      const store =
        event.oldVersion === 0
          ? open.result.createObjectStore('entries', { keyPath: 'id' })
          : open.transaction.objectStore('entries');
      store.createIndex('type', 'type');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('entries', action === 'list' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('entries');
      const request =
        action === 'list'
          ? store.index('type').getAll(record.type)
          : action === 'save'
            ? store.put(record)
            : store.delete(record.id);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
