// Imported only for tagged scans and explicit output transforms. One compiled
// module per realm, one short-lived instance per conversion. RGBA stays on
// the host; only 16k pixels cross the WASM boundary at a time.
import { SRGB_PROFILE, outputProfile } from './profiles.js';

import { compileWasm } from '../../runtime/compileWasm.js';

let compiled;
export function profilesEqual(a, b) {
  return a === b || (a.length === b.length && a.every((value, i) => value === b[i]));
}

// Source and destination may alias. The scan owner is responsible for
// discarding the image if the transform fails after writing a block.
export async function transformRgba(source, from, to, { output = source, signal, scanChannels = false, onChannels } = {}) {
  if (!source?.length || source.length % 4 || output.length !== source.length ||
      !(source instanceof Uint16Array || source instanceof Uint8ClampedArray || source instanceof Uint8Array)
      || output.BYTES_PER_ELEMENT !== source.BYTES_PER_ELEMENT) throw new TypeError('Invalid ICC image plane');
  const profiles = [from, to];
  if (profiles.some(p => !(p instanceof Uint8Array) || p.length < 128 || p.length > 4 * 1024 * 1024)) {
    throw new Error('Invalid ICC profile length');
  }
  if (profilesEqual(from, to)) {
    if (source !== output) output.set(source);
    return output;
  }
  compiled ??= compileWasm(new URL('../../workers/icc-transform.wasm', import.meta.url), 'ICC engine').catch(error => { compiled = null; throw error; });
  const module = await compiled;
  if (signal?.aborted) throw signal.reason;
  const wide = source instanceof Uint16Array;
  const instance = new WebAssembly.Instance(module, { icc: {
    profile(index, ptr, count) {
      new Uint8Array(instance.exports.memory.buffer, ptr, count).set(profiles[index]);
    },
    read(offset, ptr, pixels, channels) {
      const block = new Uint16Array(instance.exports.memory.buffer, ptr, pixels * channels);
      const start = offset * 4;
      if (wide && channels === 4) block.set(source.subarray(start, start + pixels * 4));
      else if (channels === 4) {
        for (let i = 0; i < block.length; i++) block[i] = source[start + i] * 257;
      } else {
        const scale = wide ? 1 : 257;
        for (let i = 0, pos = start; i < block.length; i += 2, pos += 4) {
          block[i] = source[pos] * scale;
          block[i + 1] = source[pos + 3] * scale;
        }
      }
    },
    write(offset, ptr, pixels) {
      const block = new Uint16Array(instance.exports.memory.buffer, ptr, pixels * 4);
      const start = offset * 4;
      // Alpha is coverage, independent of the source profile and the CMM.
      for (let i = 0, pos = start; i < block.length; i += 4, pos += 4) {
        output[pos] = wide ? block[i] : Math.round(block[i] / 257);
        output[pos + 1] = wide ? block[i + 1] : Math.round(block[i + 1] / 257);
        output[pos + 2] = wide ? block[i + 2] : Math.round(block[i + 2] / 257);
        output[pos + 3] = source[pos + 3];
      }
    },
  } });
  let status = scanChannels && wide && to === SRGB_PROFILE
    ? instance.exports.negative_channels(source.length / 4, from.length) : 4;
  if (status === 0) onChannels?.();
  if (status === 4) status = instance.exports.transform(source.length / 4, from.length, to.length);
  if (status) throw Object.assign(new Error('Invalid or unsupported ICC colour profile (' + status + ')'), { code: 'ICC_PROFILE_ERROR' });
  return output;
}

// This is the final write to the decoded plane, before publishing it to the
// editor or any shared-memory worker. Untagged input follows its existing path.
export async function normalizeScanColor(image, signal, scanChannels = false) {
  const profile = image.__iccProfile;
  if (!profile) return image;
  // The opt-in identifies a negative only when the tagged 16-bit RGB
  // path applies. A LUT/grey fallback must not change film detection.
  const confirm = () => { image.__scannerNegative = true; };
  if (profilesEqual(profile, SRGB_PROFILE)) {
    if (scanChannels && image.__image16) confirm();
  } else {
    const samples = image.__image16?.data || image.data;
    await transformRgba(samples, profile, SRGB_PROFILE, { signal, scanChannels, onChannels: confirm });
    if (image.__image16) for (let i = 0; i < samples.length; i++) image.data[i] = samples[i] >>> 8;
  }
  delete image.__iccProfile;
  return image;
}

// Only an export worker can surrender its input plane. The editor, a failed
// worker's retry and a band pool's source must always stay in working RGB.
// Expand legacy 8-bit samples before the transform, never after rounding.
export async function convertOutput16(samples, space, { owned = false, signal } = {}) {
  const profile = outputProfile(space).bytes;
  if (profile === SRGB_PROFILE) return samples;
  if (!(samples instanceof Uint16Array)) {
    const expanded = new Uint16Array(samples.length);
    for (let i = 0; i < samples.length; i++) expanded[i] = samples[i] * 257;
    return transformRgba(expanded, SRGB_PROFILE, profile, { signal });
  }
  return transformRgba(samples, SRGB_PROFILE, profile, {
    output: owned ? samples : new Uint16Array(samples.length), signal,
  });
}
