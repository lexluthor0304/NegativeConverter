// The colour space a RAW file is decoded into: sRGB through the camera's
// matrix, as always, or the camera's own colour ("camera"), for a scan whose
// film base the matrix sends out of sRGB (docs/raw-decoding.md, "Camera
// colour").
//
// A colour negative's orange base under a white light is a saturated colour.
// Where the scan was exposed for the light and not for the film (bare light
// in the frame: perforations, the gap beside a strip), the base sits low on
// the scale, and the camera's matrix gives its blue a negative value, which
// the decode clips to zero. Blue then has no density in the thin parts of
// every frame, and nothing after the decode can bring it back. Decoded
// without the matrix the three channels are what the sensor recorded: lower
// in saturation, and all there. A negative is inverted channel by channel
// anyway.
//
// The camera's own JPEG preview shows the same clipping, and it is read from
// a few kilobytes of the file (rawEmbeddedPreview.js), so the choice is made
// before the decode, once per file, from the preview: the share of its lit
// pixels that are orange or red with no blue at all. A roll is decoded one
// way: the photos added together vote, because a dense frame of a clipped
// roll shows little of the base and would otherwise be decoded the other
// way than its neighbours.
//
// The choice is kept for the session by file (name and size), saved with a
// project, and pinned to sRGB for every photo of a project saved without
// it, so a recipe measured on an sRGB decode keeps its decode.

import { locateEmbeddedPreviews, pickForTile } from './rawEmbeddedPreview.js';
import { isRawLikeFileName } from './importFormats.js';

export const RAW_COLOUR_CAMERA = 'camera';
export const RAW_COLOUR_SRGB = 'srgb';
// The scanner still decodes to sRGB. Record its blue-layer treatment as a
// distinct decode mode so a saved classic sRGB project stays byte-stable.
export const RAW_COLOUR_SCANNER = 'scanner';

// A preview pixel is lit from this level (8-bit) in its brightest channel:
// the holder and the frame's surround say nothing.
const LIT_MIN = 40;
// No blue at all, as a JPEG keeps a clipped channel.
const BLUE_MAX = 10;
// The share of lit pixels that are clipped orange from which a preview shows
// a clipped film base. A picture's saturated reds stay far below it.
export const STARVED_SHARE_MIN = 0.35;
// The share of a roll's sampled photos that show it from which the whole
// roll is decoded in camera colour.
export const STARVED_ROLL_SHARE = 0.3;
// Photos of the roll that vote with the one being decided.
const PEER_SAMPLES = 6;
const PROBE_SIZE = 96;

// LibRaw's files: a TIFF takes the same loader but has no matrix to leave out.
const decodedByLibRaw = (name) => isRawLikeFileName(name) && !/\.tiff?$/i.test(String(name || ''));

const modes = new Map();
// A clipped roll can vote before an individual DNG has been read. Only
// that provisional choice can yield to the scanner's own header.
const VOTED_CAMERA = Symbol('camera from peers');
const settling = new Map();
let peersOf = () => [];

// RAW decodes asked for in each colour, for diagnostics and the smoke.
export const rawColourDecodes = { camera: 0, srgb: 0 };
export function noteRawDecode(cameraColour) {
  rawColourDecodes[cameraColour ? 'camera' : 'srgb']++;
}

// Separate file identities, including two rolls with identical filenames
// and byte lengths. Project restore explicitly replaces the import choice.
const channelScans = new WeakSet();
export const scanChannelsOf = file => channelScans.has(file);
export function setScanChannels(file, enabled) {
  if (enabled === true && /\.(png|tiff?)$/i.test(file?.name)) channelScans.add(file);
  else channelScans.delete(file);
}

export function rawColourKey(file) {
  return `${String(file?.name || '').toLowerCase()}|${Number(file?.size) || 0}`;
}

/** The decided colour of `file`, or null before it is decided. */
export function rawColourOf(file) {
  const mode = modes.get(rawColourKey(file));
  return mode === VOTED_CAMERA ? RAW_COLOUR_CAMERA : mode || null;
}

export function rawColourRecord(file) {
  const mode = modes.get(rawColourKey(file));
  const pending = (!mode || mode === VOTED_CAMERA) && /\.dng$/i.test(file?.name);
  return { rawColour: rawColourOf(file), ...(scanChannelsOf(file) ? { scanChannels: true } : {}), ...(pending ? { rawColourPending: true } : {}) };
}

/** Decides `file` without looking at it: a project's record, a test. */
export function pinRawColour(file, mode, pending = false, scanChannels = false) {
  if (!file) return;
  setScanChannels(file, scanChannels);
  const key = rawColourKey(file);
  if (pending === true && /\.dng$/i.test(file.name)) {
    if (mode == null) { modes.delete(key); return; }
    if (mode === RAW_COLOUR_CAMERA) { modes.set(key, VOTED_CAMERA); return; }
  }
  modes.set(key, mode === RAW_COLOUR_CAMERA || mode === RAW_COLOUR_SCANNER ? mode : RAW_COLOUR_SRGB);
}

/** The files a photo is decided with: the roll in the queue. */
export function setRawColourPeers(provider) {
  peersOf = typeof provider === 'function' ? provider : () => [];
}

export function forgetRawColours() {
  modes.clear();
  settling.clear();
}

/**
 * The share of an 8-bit RGBA image's lit pixels that are orange or red
 * without any blue, or null when too little of it is lit to say.
 */
export function starvedShare(data, pixels = data.length >> 2) {
  let lit = 0; let starved = 0;
  for (let p = 0, i = 0; p < pixels; p++, i += 4) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
    if (r < LIT_MIN && g < LIT_MIN && b < LIT_MIN) continue;
    lit++;
    if (b <= BLUE_MAX && r > g && r >= LIT_MIN) starved++;
  }
  return lit >= pixels * 0.02 && lit >= 64 ? starved / lit : null;
}

async function decodePreview(blob) {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob, { resizeWidth: PROBE_SIZE, resizeQuality: 'low' });
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(bitmap.width, bitmap.height)
      : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  } catch {
    return null;
  } finally {
    try { bitmap?.close(); } catch { /* already closed */ }
  }
}

/**
 * What `file`'s embedded preview shows: the clipped share (starvedShare), or
 * null for a file without a usable preview. Never throws.
 */
export async function probeRawColour(file, { locate = locateEmbeddedPreviews, decode = decodePreview } = {}) {
  try {
    if (!file || typeof file.slice !== 'function') return null;
    const located = await locate(file);
    const preview = located && pickForTile(located.previews, PROBE_SIZE);
    if (!preview) return null;
    const data = await decode(file.slice(preview.offset, preview.offset + preview.length, 'image/jpeg'));
    return data ? starvedShare(data) : null;
  } catch {
    return null;
  }
}

/**
 * The colour `file` is decoded into, decided on first use and kept. The
 * photos of its roll that are not decided yet are decided with it when the
 * roll shows a clipped base.
 */
export function settleRawColour(file, { probe = probeRawColour, peers = null, scannerNegative = false } = {}) {
  const key = rawColourKey(file);
  const known = modes.get(key);
  if (known === VOTED_CAMERA) {
    const confirmed = scannerNegative ? RAW_COLOUR_SCANNER : RAW_COLOUR_CAMERA;
    modes.set(key, confirmed);
    return Promise.resolve(confirmed);
  }
  if (known) return Promise.resolve(known);
  if (!file || !decodedByLibRaw(file.name)) return Promise.resolve(RAW_COLOUR_SRGB);
  if (scannerNegative) {
    modes.set(key, RAW_COLOUR_SCANNER);
    return Promise.resolve(RAW_COLOUR_SCANNER);
  }
  if (settling.has(key)) return settling.get(key);
  const run = (async () => {
    const roll = (peers || peersOf() || []).filter((peer) => peer && peer !== file && decodedByLibRaw(peer.name) && rawColourKey(peer) !== key);
    // Evenly through the roll: its dense frames are rarely neighbours.
    const sample = [];
    for (let i = 0; i < Math.min(PEER_SAMPLES, roll.length); i++) sample.push(roll[Math.floor((i + 0.5) * roll.length / Math.min(PEER_SAMPLES, roll.length))]);
    const votes = await Promise.all([file, ...new Set(sample)].map(async (member) => {
      const decided = rawColourOf(member);
      if (decided === RAW_COLOUR_SCANNER) return null;
      if (decided) return decided === RAW_COLOUR_CAMERA ? 1 : 0;
      const share = await probe(member);
      return share === null ? null : share >= STARVED_SHARE_MIN ? 1 : 0;
    }));
    // Decided meanwhile (a project's record, another photo's vote).
    const now = rawColourOf(file);
    if (now) {
      if (modes.get(key) === VOTED_CAMERA) modes.set(key, RAW_COLOUR_CAMERA);
      return now;
    }
    const counted = votes.filter((vote) => vote !== null);
    const clipped = counted.reduce((sum, vote) => sum + vote, 0);
    if (counted.length && clipped / counted.length >= STARVED_ROLL_SHARE && clipped >= Math.min(2, counted.length)) {
      modes.set(key, RAW_COLOUR_CAMERA);
      for (const member of roll) if (!rawColourOf(member)) modes.set(rawColourKey(member), VOTED_CAMERA);
      return RAW_COLOUR_CAMERA;
    }
    modes.set(key, RAW_COLOUR_SRGB);
    return RAW_COLOUR_SRGB;
  })().finally(() => { settling.delete(key); });
  settling.set(key, run);
  return run;
}
