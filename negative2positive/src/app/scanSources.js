import { createScanClient } from './scanJobClient.js';
import { scanCellName, scanCellRecord } from '../analysis/scanCellPlanes.js';
import { pinRawColour, rawColourOf, RAW_COLOUR_CAMERA } from '../codecs/rawColour.js';

// Never resolve a renamed original by guessing among identical names. The
// digest is the same first-MiB + length fingerprint used by roll projects.
export function parentForCell(cell, entries, queue, hashes) {
  const parent = cell.parent;
  const records = entries.filter(e => !e.scanCell && e.name === parent.name && e.size === parent.size);
  const hash = parent.hash || (records.length === 1 && records[0].hash);
  const candidates = queue.filter(item => !item.scanCell && item.file.size === parent.size);
  const exact = hash && candidates.find(item => hashes.get(item.file) === hash);
  if (exact) return exact;
  const named = candidates.filter(item => item.file.name === parent.name && (!hash || !hashes.get(item.file)));
  return named.length === 1 ? named[0] : null;
}

export function scanSource(image) {
  return image.__image16?.data instanceof Uint16Array ? image.__image16
    : { width: image.width, height: image.height, data: Uint16Array.from(image.data, value => value * 257) };
}

/** A photo cut from a scan is in the primaries its scan was decoded in, and its film base is read in those. */
export function keepScanColour(file, parent, hint) {
  if (!hint.develop && rawColourOf(parent) === RAW_COLOUR_CAMERA) pinRawColour(file, RAW_COLOUR_CAMERA);
  return file;
}

const virtual = new WeakMap();
export function virtualPicture(parent, hint, curves) {
  const recipe = scanCellRecord(hint);
  if (!recipe || (recipe.develop?.curves && recipe.develop.curves !== curves?.id)) throw new Error('Missing scan recipe');
  // The file is a stable queue and project identity, never an encoded image.
  const file = new File([JSON.stringify(recipe)], scanCellName(recipe.parent.name, recipe.index, recipe.count),
    { type: 'application/x-nc-scan-cell', lastModified: (Number(parent.lastModified) || 0) + recipe.index });
  Object.defineProperty(file, 'scanKey', { value: JSON.stringify(recipe) });
  virtual.set(file, { parent, hint: recipe, curves });
  return keepScanColour(file, parent, recipe);
}

// Serialize sibling reads. One short-lived source per editor, evictable by
// the memory ledger. Only completed decodes may be reused by another caller.
export function createScanReader(decode) {
  let client, parent, timer, bytes = 0, busy = false;
  let tail = Promise.resolve();
  function release() {
    clearTimeout(timer);
    client?.dispose();
    client = parent = null;
    bytes = 0;
  }
  async function render({ parent: file, hint, curves }, signal, claim) {
    signal?.throwIfAborted();
    busy = true;
    clearTimeout(timer);
    try {
      if (parent !== file) {
        release();
        const image = scanSource(await decode(file, { rawChroma: true, signal, claim }));
        signal?.throwIfAborted();
        bytes = image.data.byteLength;
        client = createScanClient();
        await client.run({ op: 'source', image });
        parent = file;
      }
      const picture = await client.run({ op: 'cut', mode: 'render', hint, curves });
      signal?.throwIfAborted();
      if (!picture) throw new Error('Empty picture');
      const data = new Uint8ClampedArray(picture.data.length);
      for (let i = 0; i < data.length; i++) data[i] = picture.data[i] >>> 8;
      const result = new ImageData(data, picture.width, picture.height);
      result.__image16 = picture;
      return result;
    } catch (error) {
      release();
      throw error;
    } finally {
      busy = false;
      timer = setTimeout(release, 3500);
    }
  }
  return {
    residentBytes: () => bytes, idle: () => !busy && Boolean(client), release,
    read(file, signal, claim) {
      const job = tail.then(() => render(virtual.get(file), signal, claim));
      tail = job.then(() => {}, () => {});
      return job;
    }
  };
}
