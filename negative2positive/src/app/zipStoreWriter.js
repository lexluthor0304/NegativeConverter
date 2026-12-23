import { yieldTaskForJob } from '../runtime/yieldToPaint.js';
import { toUint8Array, crc32OfBlob } from '../codecs/blobCrc32.js';

const ZIP_MAX_U16 = 0xFFFF;
const ZIP_MAX_U32 = 0xFFFFFFFF;
const ZIP_VERSION_NEEDED = 20;
const ZIP_VERSION_ZIP64 = 45;
const ZIP_GENERAL_PURPOSE_UTF8 = 0x0800;
const ZIP_GENERAL_PURPOSE_DESCRIPTOR = 0x0008;
const ZIP_METHOD_STORE = 0;
const ZIP64_EXTRA_ID = 0x0001;

const textEncoder = new TextEncoder();

function ensureZipU16(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > ZIP_MAX_U16) {
    const err = new Error(`${label} exceeds the ZIP32 limit.`);
    err.code = 'ZIP_LIMIT';
    throw err;
  }
  return value;
}

function ensureSafeSize(value, label) {
  // ZIP64 lifts the 4 GB ceiling; what remains is the exact-integer range of a
  // JS number, which every real archive stays far below.
  if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    const err = new Error(`${label} is not a valid ZIP size.`);
    err.code = 'ZIP_LIMIT';
    throw err;
  }
  return value;
}

/**
 * Append ` (2)`, ` (3)`… before the extension until the name is unused.
 * Comparison is case-insensitive because the archive is usually extracted onto
 * a case-insensitive filesystem, where `DSC_0001.tif` and `dsc_0001.tif` from
 * two different rolls would still collide.
 */
export function dedupeEntryName(name, usedLowerCaseNames) {
  const base = normalizeZipEntryName(name);
  if (!usedLowerCaseNames || !usedLowerCaseNames.has(base.toLowerCase())) return base;

  const slash = base.lastIndexOf('/');
  const dir = slash >= 0 ? base.slice(0, slash + 1) : '';
  const file = slash >= 0 ? base.slice(slash + 1) : base;
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';

  for (let n = 2; n < 100000; n++) {
    const candidate = `${dir}${stem} (${n})${ext}`;
    if (!usedLowerCaseNames.has(candidate.toLowerCase())) return candidate;
  }
  return `${dir}${stem} (${Date.now()})${ext}`;
}

/**
 * Name allocator shared by every export path (streamed ZIP, JSZip, individual
 * downloads) so same-named frames from different folders never overwrite each
 * other.
 */
export function createZipNameDeduper() {
  const used = new Set();
  return function claim(name) {
    const unique = dedupeEntryName(name, used);
    used.add(unique.toLowerCase());
    return unique;
  };
}

function normalizeZipEntryName(name) {
  const normalized = String(name || 'export.bin').replace(/\\/g, '/');
  const parts = normalized
    .split('/')
    .filter(part => part && part !== '.' && part !== '..');
  return parts.length ? parts.join('/') : 'export.bin';
}

function encodeEntryName(name) {
  const bytes = textEncoder.encode(normalizeZipEntryName(name));
  ensureZipU16(bytes.length, 'ZIP entry name length');
  return bytes;
}

function getDosDateTime(date = new Date()) {
  const safeDate = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const year = Math.max(1980, Math.min(2107, safeDate.getFullYear()));
  const month = Math.max(1, Math.min(12, safeDate.getMonth() + 1));
  const day = Math.max(1, Math.min(31, safeDate.getDate()));
  const hours = Math.max(0, Math.min(23, safeDate.getHours()));
  const minutes = Math.max(0, Math.min(59, safeDate.getMinutes()));
  const seconds = Math.max(0, Math.min(58, Math.floor(safeDate.getSeconds() / 2) * 2));

  return {
    time: (hours << 11) | (minutes << 5) | (seconds / 2),
    date: ((year - 1980) << 9) | (month << 5) | day
  };
}

function createLocalFileHeader(entry) {
  // ZIP64 keeps the 32-bit size fields at 0xFFFFFFFF and puts the real values
  // in the 0x0001 extra field. The local record carries sizes only — never the
  // offset — per APPNOTE 4.5.3.
  const extraLength = entry.zip64 ? 20 : 0;
  const header = new Uint8Array(30 + entry.nameBytes.length + extraLength);
  const view = new DataView(header.buffer);
  view.setUint32(0, 0x04034B50, true);
  view.setUint16(4, entry.zip64 ? ZIP_VERSION_ZIP64 : ZIP_VERSION_NEEDED, true);
  view.setUint16(6, ZIP_GENERAL_PURPOSE_UTF8 | ZIP_GENERAL_PURPOSE_DESCRIPTOR, true);
  view.setUint16(8, ZIP_METHOD_STORE, true);
  view.setUint16(10, entry.dosTime, true);
  view.setUint16(12, entry.dosDate, true);
  view.setUint32(14, 0, true); // CRC follows the payload in its data descriptor.
  // With bit 3 set, ZIP32 local sizes must be zero (APPNOTE 4.4.8/4.4.9).
  // Actual sizes follow in the descriptor and central directory; ZIP64 keeps
  // its sentinel fields and corresponding 64-bit size extras.
  view.setUint32(18, entry.zip64 ? ZIP_MAX_U32 : 0, true);
  view.setUint32(22, entry.zip64 ? ZIP_MAX_U32 : 0, true);
  view.setUint16(26, entry.nameBytes.length, true);
  view.setUint16(28, extraLength, true);
  header.set(entry.nameBytes, 30);
  if (entry.zip64) {
    const at = 30 + entry.nameBytes.length;
    view.setUint16(at, ZIP64_EXTRA_ID, true);
    view.setUint16(at + 2, 16, true);
    view.setBigUint64(at + 4, BigInt(entry.size), true);
    view.setBigUint64(at + 12, BigInt(entry.size), true);
  }
  return header;
}

function createCentralDirectoryHeader(entry) {
  const bigSize = entry.zip64;
  const bigOffset = entry.localHeaderOffset > ZIP_MAX_U32 || entry.zip64;
  const extraValues = (bigSize ? 2 : 0) + (bigOffset ? 1 : 0);
  const extraLength = extraValues ? 4 + extraValues * 8 : 0;

  const header = new Uint8Array(46 + entry.nameBytes.length + extraLength);
  const view = new DataView(header.buffer);
  view.setUint32(0, 0x02014B50, true);
  view.setUint16(4, extraValues ? ZIP_VERSION_ZIP64 : ZIP_VERSION_NEEDED, true);
  view.setUint16(6, extraValues ? ZIP_VERSION_ZIP64 : ZIP_VERSION_NEEDED, true);
  view.setUint16(8, ZIP_GENERAL_PURPOSE_UTF8 | ZIP_GENERAL_PURPOSE_DESCRIPTOR, true);
  view.setUint16(10, ZIP_METHOD_STORE, true);
  view.setUint16(12, entry.dosTime, true);
  view.setUint16(14, entry.dosDate, true);
  view.setUint32(16, entry.crc32, true);
  view.setUint32(20, bigSize ? ZIP_MAX_U32 : entry.size, true);
  view.setUint32(24, bigSize ? ZIP_MAX_U32 : entry.size, true);
  view.setUint16(28, entry.nameBytes.length, true);
  view.setUint16(30, extraLength, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, bigOffset ? ZIP_MAX_U32 : entry.localHeaderOffset, true);
  header.set(entry.nameBytes, 46);
  if (extraValues) {
    // Order is fixed: uncompressed size, compressed size, local header offset,
    // and only the ones whose 32-bit slot was set to 0xFFFFFFFF.
    let at = 46 + entry.nameBytes.length;
    view.setUint16(at, ZIP64_EXTRA_ID, true);
    view.setUint16(at + 2, extraValues * 8, true);
    at += 4;
    if (bigSize) {
      view.setBigUint64(at, BigInt(entry.size), true);
      view.setBigUint64(at + 8, BigInt(entry.size), true);
      at += 16;
    }
    if (bigOffset) view.setBigUint64(at, BigInt(entry.localHeaderOffset), true);
  }
  return header;
}

function createDataDescriptor(entry) {
  const bytes = new Uint8Array(entry.zip64 ? 24 : 16);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x08074B50, true);
  view.setUint32(4, entry.crc32, true);
  if (entry.zip64) {
    view.setBigUint64(8, BigInt(entry.size), true);
    view.setBigUint64(16, BigInt(entry.size), true);
  } else {
    view.setUint32(8, entry.size, true);
    view.setUint32(12, entry.size, true);
  }
  return bytes;
}

function createEndOfCentralDirectory(entryCount, centralDirectorySize, centralDirectoryOffset, forceZip64) {
  ensureSafeSize(centralDirectorySize, 'ZIP central directory size');
  ensureSafeSize(centralDirectoryOffset, 'ZIP central directory offset');

  const needsZip64 = Boolean(forceZip64)
    || entryCount > ZIP_MAX_U16
    || centralDirectorySize > ZIP_MAX_U32
    || centralDirectoryOffset > ZIP_MAX_U32;

  const header = new Uint8Array(needsZip64 ? 22 + 56 + 20 : 22);
  const view = new DataView(header.buffer);
  let at = 0;

  if (needsZip64) {
    const zip64EocdOffset = centralDirectoryOffset + centralDirectorySize;
    view.setUint32(0, 0x06064B50, true);
    view.setBigUint64(4, BigInt(44), true);        // size of the record that follows
    view.setUint16(12, ZIP_VERSION_ZIP64, true);
    view.setUint16(14, ZIP_VERSION_ZIP64, true);
    view.setUint32(16, 0, true);
    view.setUint32(20, 0, true);
    view.setBigUint64(24, BigInt(entryCount), true);
    view.setBigUint64(32, BigInt(entryCount), true);
    view.setBigUint64(40, BigInt(centralDirectorySize), true);
    view.setBigUint64(48, BigInt(centralDirectoryOffset), true);

    view.setUint32(56, 0x07064B50, true);          // ZIP64 EOCD locator
    view.setUint32(60, 0, true);
    view.setBigUint64(64, BigInt(zip64EocdOffset), true);
    view.setUint32(72, 1, true);
    at = 76;
  }

  view.setUint32(at, 0x06054B50, true);
  view.setUint16(at + 4, 0, true);
  view.setUint16(at + 6, 0, true);
  view.setUint16(at + 8, Math.min(entryCount, ZIP_MAX_U16), true);
  view.setUint16(at + 10, Math.min(entryCount, ZIP_MAX_U16), true);
  view.setUint32(at + 12, needsZip64 ? ZIP_MAX_U32 : centralDirectorySize, true);
  view.setUint32(at + 16, needsZip64 ? ZIP_MAX_U32 : centralDirectoryOffset, true);
  view.setUint16(at + 20, 0, true);
  return header;
}

export function canUseBrowserZipStreaming(globalObject = globalThis) {
  return Boolean(
    globalObject
    && typeof globalObject.showSaveFilePicker === 'function'
  );
}

// The CRC worker (#293): one `workers/zipCrcWorker.js` per archive, started
// at the first entry and terminated with the writer. `compute(blob)` posts
// the Blob by reference and resolves its CRC-32; a worker that fails or
// cannot start rejects once and is not used again (`broken`), and the
// writer computes the rest of the archive's CRCs on this thread.
export const ZIP_CRC_WORKER_TIMEOUT_BASE_MS = 30_000;
export const ZIP_CRC_WORKER_TIMEOUT_PER_MIB_MS = 100;

function defaultZipCrcWorkerFactory() {
  return new Worker(new URL('../workers/zipCrcWorker.js', import.meta.url), { type: 'module' });
}

export function createZipCrcWorker({ workerFactory = defaultZipCrcWorkerFactory, timeoutMs = null } = {}) {
  let worker = null;
  let broken = false;
  let sequence = 0;
  const pending = new Map();

  function settle(id) {
    const entry = pending.get(id);
    if (!entry) return null;
    pending.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }

  function fail(error) {
    broken = true;
    const dying = worker;
    worker = null;
    if (dying) {
      dying.onmessage = dying.onerror = dying.onmessageerror = null;
      try { dying.terminate(); } catch { /* already stopped */ }
    }
    for (const id of Array.from(pending.keys())) settle(id).reject(error);
  }

  function start() {
    if (worker || broken) return worker;
    try {
      worker = workerFactory();
    } catch (error) {
      worker = null;
      broken = true;
      return null;
    }
    worker.onmessage = ({ data }) => {
      const entry = data ? settle(data.id) : null;
      if (!entry) return;
      if (data.error || !Number.isInteger(data.crc) || data.crc < 0 || data.crc > 0xFFFFFFFF || data.size !== entry.size) {
        const error = new Error(data.error || `Unexpected ZIP CRC result for ${entry.size} bytes`);
        entry.reject(error);
        fail(error);
        return;
      }
      entry.resolve(data.crc);
    };
    worker.onerror = (event) => fail(new Error(event?.message || 'ZIP CRC worker crashed'));
    worker.onmessageerror = () => fail(new Error('Invalid ZIP CRC worker message'));
    return worker;
  }

  return {
    /** Whether a request may go to the worker (never after a failure). */
    get available() { return !broken && (worker !== null || typeof workerFactory === 'function'); },
    get broken() { return broken; },
    compute(blob) {
      const w = start();
      if (!w) return Promise.reject(new Error('ZIP CRC worker unavailable'));
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const limit = Number.isFinite(timeoutMs) ? timeoutMs
          : ZIP_CRC_WORKER_TIMEOUT_BASE_MS + Math.ceil(blob.size / (1024 * 1024)) * ZIP_CRC_WORKER_TIMEOUT_PER_MIB_MS;
        const timer = setTimeout(() => {
          if (!pending.has(id)) return;
          fail(new Error(`ZIP CRC worker timed out after ${limit} ms`));
        }, limit);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer, size: blob.size });
        try {
          w.postMessage({ type: 'zip-crc32', id, blob });
        } catch (error) {
          settle(id);
          reject(error);
          fail(error);
        }
      });
    },
    dispose() {
      fail(new Error('ZIP CRC worker released'));
      broken = true;
    }
  };
}

export class ZipStoreWriter {
  /**
   * @param {{write: Function, close?: Function, abort?: Function}} writable
   * @param {{now?: Date, forceZip64?: boolean, whole?: boolean, crcWorker?: boolean|object}} [options]
   *   `whole`: the stream keeps the Blobs it is given, so every payload goes in as one.
   *   `crcWorker`: the CRC worker (#293) of this archive, `false` for the
   *   main-thread CRC, or an object from createZipCrcWorker (tests). By
   *   default a worker is started where `Worker` exists.
   */
  constructor(writable, options = {}) {
    if (!writable || typeof writable.write !== 'function') {
      throw new Error('A writable file stream is required for ZIP export.');
    }
    this.writable = writable;
    this.entries = [];
    this.position = 0;
    this.closed = false;
    this.now = options.now instanceof Date ? options.now : null;
    // Emit ZIP64 records even for a small archive. Only used by tests — real
    // archives switch automatically once a field overflows.
    this.forceZip64 = options.forceZip64 === true;
    this.whole = options.whole === true;
    this.usedNames = new Set();
    const crcWorker = options.crcWorker;
    this.crcWorker = crcWorker && typeof crcWorker === 'object' ? crcWorker
      : (crcWorker === false || typeof Worker !== 'function' ? null : createZipCrcWorker());
    // Entries whose CRC the worker computed while the payload was written
    // whole, entries this thread checksummed, and worker failures.
    this.stats = { workerEntries: 0, mainEntries: 0, workerFailures: 0 };
  }

  async writeChunk(chunk) {
    const bytes = toUint8Array(chunk);
    ensureSafeSize(this.position + bytes.byteLength, 'ZIP archive size');
    await this.writable.write(bytes);
    this.position += bytes.byteLength;
  }

  // The payload as one write: the stream copies the Blob's bytes itself
  // (the browser process, for a FileSystemWritableFileStream), so no byte of
  // the entry passes through this thread.
  async writePayload(blob) {
    ensureSafeSize(this.position + blob.size, 'ZIP archive size');
    await this.writable.write(blob);
    this.position += blob.size;
  }

  // Today's path, and the fallback: the payload read in bounded chunks that
  // are checksummed and written here, with a task boundary every 12 ms.
  async writePayloadInChunks(blob) {
    let yieldAt = performance.now() + 12;
    let written = 0;
    return crc32OfBlob(blob, async (chunk) => {
      await this.writeChunk(chunk);
      // An immediately-ready Blob reader and sink only yield microtasks. Give
      // input/paint/cancel handlers a real task boundary during long exports.
      // A hidden tab clamps setTimeout to 1 s or more, which would pace the
      // CRC pass at one 12 ms slice per second (#241): yield through a
      // MessageChannel task there instead.
      written += chunk.byteLength;
      if (written >= 8 * 1024 * 1024 || performance.now() >= yieldAt) {
        written = 0;
        await yieldTaskForJob();
        yieldAt = performance.now() + 12;
      }
    });
  }

  async addBlob(name, blob) {
    if (this.closed) throw new Error('ZIP writer is already closed.');
    if (!(blob instanceof Blob)) {
      throw new Error('ZIP entry payload is not a Blob.');
    }

    const size = ensureSafeSize(blob.size, 'ZIP entry size');
    const { time, date } = getDosDateTime(this.now || new Date());
    // Two frames from different folders can share a basename; without this the
    // archive gets duplicate entries and extractors silently drop one.
    const uniqueName = dedupeEntryName(name, this.usedNames);
    const nameBytes = encodeEntryName(uniqueName);
    const localHeaderOffset = ensureSafeSize(this.position, 'ZIP local header offset');
    const entry = {
      nameBytes,
      size,
      crc32: 0,
      dosTime: time,
      dosDate: date,
      localHeaderOffset,
      zip64: this.forceZip64 || size > ZIP_MAX_U32 || localHeaderOffset > ZIP_MAX_U32
    };

    await this.writeChunk(createLocalFileHeader(entry));
    // The CRC in the worker (#293) while the payload is written whole: the
    // worker streams the Blob, this thread streams nothing. If the worker
    // fails, the written bytes are what they are; only the CRC is computed
    // again, here, from the Blob (read once more).
    const worker = this.crcWorker && this.crcWorker.available ? this.crcWorker : null;
    if (worker) {
      const crc = worker.compute(blob);
      // A rejection while the write is still pending must not go unhandled.
      crc.catch(() => {});
      await this.writePayload(blob);
      try {
        entry.crc32 = await crc;
        this.stats.workerEntries++;
      } catch (error) {
        this.stats.workerFailures++;
        console.warn('ZIP CRC worker failed; computing the checksum on the main thread:', error?.message || error);
        entry.crc32 = await crc32OfBlob(blob);
        this.stats.mainEntries++;
      }
    } else {
      if (this.whole) {
        entry.crc32 = await crc32OfBlob(blob);
        await this.writePayload(blob);
      } else {
        entry.crc32 = await this.writePayloadInChunks(blob);
      }
      this.stats.mainEntries++;
    }
    await this.writeChunk(createDataDescriptor(entry));
    this.entries.push(entry);
    this.usedNames.add(uniqueName.toLowerCase());
    return uniqueName;
  }

  releaseCrcWorker() {
    if (!this.crcWorker) return;
    try { this.crcWorker.dispose(); } catch { /* released */ }
    this.crcWorker = null;
  }

  async close() {
    if (this.closed) return;

    const centralDirectoryOffset = ensureSafeSize(this.position, 'ZIP central directory offset');
    let centralDirectorySize = 0;
    for (const entry of this.entries) {
      const header = createCentralDirectoryHeader(entry);
      centralDirectorySize += header.byteLength;
      ensureSafeSize(centralDirectorySize, 'ZIP central directory size');
      await this.writeChunk(header);
    }

    await this.writeChunk(createEndOfCentralDirectory(
      this.entries.length,
      centralDirectorySize,
      centralDirectoryOffset,
      this.forceZip64
    ));

    if (typeof this.writable.close === 'function') {
      await this.writable.close();
    }
    this.closed = true;
    this.releaseCrcWorker();
  }

  async abort() {
    if (this.closed) return;
    this.closed = true;
    this.releaseCrcWorker();
    if (typeof this.writable.abort === 'function') {
      await this.writable.abort();
    }
  }
}

/**
 * The archive for a browser that cannot write into a file as it goes: Safari, Firefox, every phone. The
 * encoded photos stay Blobs, which the archive takes by reference, and it is handed over as one
 * download instead of one for each photo. A roll over `limit` bytes comes as several archives, one
 * after the other, so what the page keeps stays bounded.
 */
export class ZipDownloads {
  /**
   * @param {string} name the archive's file name
   * @param {{limit: number, save: (archive: Blob, name: string) => any, writer?: object}} options
   */
  constructor(name, { limit, save, writer = {} }) {
    Object.assign(this, { name, limit, save, options: writer });
    this.stats = { workerEntries: 0, mainEntries: 0, workerFailures: 0 };
    this.archives = [];
    this.parts = [];
    this.writer = null;
    this.bytes = 0;
  }

  async addBlob(name, blob) {
    if (this.bytes && this.bytes + blob.size > this.limit) await this.handOver(false);
    if (!this.writer) {
      this.parts = [];
      this.writer = new ZipStoreWriter({ write: async part => { this.parts.push(part); } }, { ...this.options, whole: true });
    }
    const entry = await this.writer.addBlob(name, blob);
    this.bytes += blob.size;
    return entry;
  }

  async handOver(last) {
    const { writer, parts } = this;
    if (!writer) return;
    await writer.close();
    for (const key of Object.keys(this.stats)) this.stats[key] += writer.stats[key];
    const dot = this.name.lastIndexOf('.');
    const name = last && !this.archives.length ? this.name : `${this.name.slice(0, dot)}_${this.archives.length + 1}${this.name.slice(dot)}`;
    const archive = new Blob(parts, { type: 'application/zip' });
    this.writer = null;
    this.parts = [];
    this.bytes = 0;
    this.archives.push(name);
    await this.save(archive, name);
  }

  async close() {
    await this.handOver(true);
  }

  async abort() {
    await this.writer?.abort();
    this.writer = null;
    this.parts = [];
  }
}
