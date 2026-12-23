// Files that cannot be read: broken off, or not photos at all. Each keeps its frame in the
// roll, marked (`item.unreadable`, why), and the person is told of all of them at once, once
// no more turn up.

// The decoders tag what went wrong: a scan too large for the browser is not a broken file.
const REASONS = {
  RAW_DECODE_TIMEOUT: ['rawDecodeTimeout', 'This RAW file could not be read. Try converting it to DNG first.'],
  RAW_DECODE_GARBLED: ['rawDecodeGarbled', 'This RAW file could not be decoded. Try converting it to DNG first.'],
  TIFF_UNSUPPORTED_PHOTOMETRIC: ['rawDecodeGarbled', 'This RAW file could not be decoded. Try converting it to DNG first.'],
  IMAGE_TOO_LARGE: ['imageTooLarge', 'This scan is too large for the browser. Make it smaller, or open it in the desktop app.'],
  HEIC_DECODE_FAILED: ['heicDecodeFailed', 'This HEIC photo could not be read. Try another copy of it, or export it as JPEG first.'],
  DEVICE_MEMORY_LIMIT: ['deviceMemoryLimit', 'This device does not have enough memory for this file. Try a smaller scan or the desktop app.'],
};

/** The words for a decoder's error, as [key, English]. `rawRefused`: a RAW file, in a browser that reads none. */
export function whyUnreadable(error, { rawRefused = false } = {}) {
  if (REASONS[error?.code]) return REASONS[error.code];
  if (rawRefused && error?.code !== 'IMAGE_DECODE_FAILED') {
    return ['rawUnsupported', 'This browser is too old to read RAW files. Update it, or convert the photo to TIFF or JPEG first.'];
  }
  return ['loadError', 'This file could not be read. It may be incomplete, or not a photo.'];
}

/** queue(): the roll. refresh(): draws its list again. tell(items): says that these cannot be read. */
export function createUnreadableFiles({ queue, refresh, tell, quiet = 1200, later = (run, ms) => setTimeout(run, ms), cancel = timer => clearTimeout(timer) }) {
  let timer = 0;
  const say = () => {
    timer = 0;
    const items = queue().filter(item => item.unreadable);
    if (items.length) tell(items);
  };
  return {
    /** `asked`: the person pressed this one and is waiting to hear of it. */
    add(item, why, { asked = false } = {}) {
      const known = Boolean(item.unreadable);
      Object.assign(item, { status: 'error', error: why, unreadable: why });
      if (!known) refresh();
      if (asked) tell([item]);
      else if (!known) { cancel(timer); timer = later(say, quiet); }
    },
    /** It could be read after all. */
    clear(item) {
      if (item.unreadable) Object.assign(item, { status: 'pending', error: null, unreadable: null });
    },
  };
}
