// The interface's fonts, cut at build time.
//
// The Studio's lettering is National Park (Latin) and Resource Han Rounded (Chinese and
// Japanese), in one weight. A whole CJK face is over a megabyte for about 900 distinct
// characters, so this cuts from each language's face only the characters the UI sources
// contain (ui-font-glyphs.mjs) with HarfBuzz hb-subset, renames the family, and writes WOFF2
// plus every @font-face with its unicode-range into the git-ignored src/assets/fonts/ui/,
// which fonts.css imports. A character outside them, such as one in a file name, is drawn by
// the system's own type and costs no download.
//
// Runs as a Vite plugin at buildStart for dev and build, so dev:web,
// build:web, tauri:dev and the smoke tests always have fresh output. Also:
//   node scripts/build-ui-fonts.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fontverter from 'fontverter';
import subsetFont from 'subset-font';
import {
  APP_ROOT, CJK_PUNCTUATION, LATIN_FACE, collectUiText, formatCodePoint, formatUnicodeRange, isGlyphSource, planUiFaces, toRanges,
} from './ui-font-glyphs.mjs';

export const OUTPUT_CSS = 'ui-fonts.css';
const sourceFontPath = (root, file) => join(root, 'src/assets/fonts/studio', file);
const outputFontName = face => `studio-${face.id}-ui.woff2`;

// ---- minimal sfnt reading and writing (name and cmap tables only) ----

function readSfnt(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map();
  for (let i = 0, count = view.getUint16(4); i < count; i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    const offset = view.getUint32(at + 8);
    tables.set(tag, bytes.subarray(offset, offset + view.getUint32(at + 12)));
  }
  return { version: view.getUint32(0), tables };
}

function checksum(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + ((bytes[i] << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0))) >>> 0;
  }
  return sum;
}

function writeSfnt({ version, tables }) {
  const entries = [...tables].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const count = entries.length;
  const selector = Math.floor(Math.log2(count));
  let size = 12 + count * 16;
  const offsets = entries.map(([, data]) => { const offset = size; size += (data.length + 3) & ~3; return offset; });
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, version);
  view.setUint16(4, count);
  view.setUint16(6, 16 * 2 ** selector);
  view.setUint16(8, selector);
  view.setUint16(10, count * 16 - 16 * 2 ** selector);
  let headOffset = -1;
  entries.forEach(([tag, data], index) => {
    const at = 12 + index * 16;
    for (let k = 0; k < 4; k++) out[at + k] = tag.charCodeAt(k);
    out.set(data, offsets[index]);
    // head.checkSumAdjustment counts as zero in every checksum.
    if (tag === 'head') { headOffset = offsets[index]; view.setUint32(headOffset + 8, 0); }
    view.setUint32(at + 4, checksum(out.subarray(offsets[index], offsets[index] + data.length)));
    view.setUint32(at + 8, offsets[index]);
    view.setUint32(at + 12, data.length);
  });
  if (headOffset >= 0) view.setUint32(headOffset + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

/** Rewrites name IDs 1, 4, 16 (family) and 6 (PostScript): a cut face must not go by the original's name. */
export function renameFamily(sfnt, family, postScriptName) {
  const font = readSfnt(sfnt);
  const name = font.tables.get('name');
  const view = new DataView(name.buffer, name.byteOffset, name.byteLength);
  if (view.getUint16(0) !== 0) throw new Error('Only name table format 0 is supported');
  const count = view.getUint16(2);
  const storage = view.getUint16(4);
  const encode = (text, platform) => platform === 1
    ? Uint8Array.from(text, char => char.charCodeAt(0))
    : Uint8Array.from([...text].flatMap(char => [char.charCodeAt(0) >> 8, char.charCodeAt(0) & 255]));
  const records = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map(k => view.getUint16(at + k));
    const replacement = id === 6 ? postScriptName : [1, 4, 16].includes(id) ? family : null;
    records.push({ platform, encoding, language, id,
      bytes: replacement === null ? name.subarray(storage + offset, storage + offset + length) : encode(replacement, platform) });
  }
  const header = 6 + count * 12;
  const table = new Uint8Array(header + records.reduce((sum, record) => sum + record.bytes.length, 0));
  const out = new DataView(table.buffer);
  out.setUint16(2, count);
  out.setUint16(4, header);
  let offset = 0;
  records.forEach((record, i) => {
    const at = 6 + i * 12;
    [record.platform, record.encoding, record.language, record.id, record.bytes.length, offset]
      .forEach((value, k) => out.setUint16(at + k * 2, value));
    table.set(record.bytes, header + offset);
    offset += record.bytes.length;
  });
  font.tables.set('name', table);
  return writeSfnt(font);
}

/** Code points mapped to a glyph, from a format 12 (or else format 4) cmap subtable. */
export function readCmap(sfnt) {
  const cmap = readSfnt(sfnt).tables.get('cmap');
  const view = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
  const subtables = [];
  for (let i = 0, count = view.getUint16(2); i < count; i++) {
    const offset = view.getUint32(4 + i * 8 + 4);
    subtables.push({ offset, format: view.getUint16(offset) });
  }
  const codes = new Set();
  const full = subtables.find(table => table.format === 12);
  if (full) {
    for (let i = 0, groups = view.getUint32(full.offset + 12); i < groups; i++) {
      const at = full.offset + 16 + i * 12;
      const first = view.getUint32(at), last = view.getUint32(at + 4), glyph = view.getUint32(at + 8);
      for (let code = first; code <= last; code++) if (glyph + code - first) codes.add(code);
    }
    return codes;
  }
  const bmp = subtables.find(table => table.format === 4);
  if (!bmp) throw new Error('No format 12 or format 4 cmap subtable');
  const segments = view.getUint16(bmp.offset + 6) / 2;
  const ends = bmp.offset + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
  for (let s = 0; s < segments; s++) {
    const end = view.getUint16(ends + s * 2), start = view.getUint16(starts + s * 2);
    const delta = view.getUint16(deltas + s * 2), rangeOffset = view.getUint16(ranges + s * 2);
    for (let code = start; code <= end && code !== 0xffff; code++) {
      let glyph = 0;
      if (!rangeOffset) glyph = (code + delta) & 0xffff;
      else {
        const index = view.getUint16(ranges + s * 2 + rangeOffset + (code - start) * 2);
        glyph = index ? (index + delta) & 0xffff : 0;
      }
      if (glyph) codes.add(code);
    }
  }
  return codes;
}

// ---- generation ----

function fontFaceCss(family, src, ranges) {
  return [
    '@font-face {',
    `  font-family: '${family}';`,
    `  src: url('${src}') format('woff2');`,
    '  font-style: normal;',
    '  font-weight: 400;',
    '  font-display: swap;',
    `  unicode-range: ${formatUnicodeRange(ranges)};`,
    '}',
  ].join('\n');
}

function writeIfChanged(path, content) {
  if (existsSync(path) && Buffer.compare(readFileSync(path), Buffer.from(content)) === 0) return false;
  writeFileSync(path, content);
  return true;
}

function describeUnexpected(unexpected) {
  return unexpected.map(({ code, sources }) => `${formatCodePoint(code)} ${String.fromCodePoint(code)} (${sources.join(', ')})`).join('; ');
}

const cmapOf = async woff2 => readCmap(new Uint8Array(await fontverter.convert(woff2, 'sfnt')));

/** The code points the Latin face and each CJK source face have. */
export async function readSourceCmaps(root = APP_ROOT) {
  const read = file => cmapOf(readFileSync(sourceFontPath(root, file)));
  // One at a time: the WOFF2 decoder has a single memory.
  const cmaps = {};
  for (const face of planUiFaces([]).faces) cmaps[face.id] = await read(face.source);
  return { latin: await read(LATIN_FACE.file), cmaps };
}

/**
 * Cuts the CJK subsets and writes the CSS of every UI face. Returns a summary per face.
 * Skips the HarfBuzz work when neither the characters, the source faces nor this generator
 * changed since the last run.
 */
export async function buildUiFonts({ root = APP_ROOT, outputDir = join(root, 'src/assets/fonts/ui'), log = () => {} } = {}) {
  const entries = collectUiText(root);
  const draft = planUiFaces(entries);
  const sources = new Map(draft.faces.map(face => [face.id, readFileSync(sourceFontPath(root, face.source))]));
  const latinFont = readFileSync(sourceFontPath(root, LATIN_FACE.file));
  const stamp = createHash('sha256')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .update(readFileSync(fileURLToPath(new URL('./ui-font-glyphs.mjs', import.meta.url))))
    .update(JSON.stringify(entries)).update(latinFont);
  for (const bytes of sources.values()) stamp.update(bytes);
  const digest = stamp.digest('hex');
  const stampPath = join(outputDir, '.stamp');
  const cssPath = join(outputDir, OUTPUT_CSS);
  if (existsSync(stampPath) && readFileSync(stampPath, 'utf8') === digest && existsSync(cssPath)
      && draft.faces.every(face => existsSync(join(outputDir, outputFontName(face))))) {
    return { changed: false, faces: [] };
  }

  const known = await readSourceCmaps(root);
  const plan = planUiFaces(entries, known);
  if (plan.unexpected.length) {
    throw new Error(`UI characters in none of the interface's fonts: ${describeUnexpected(plan.unexpected)}. `
      + 'Use a character they have or draw it as SVG, or add it to FALLBACK_CODE_POINTS in scripts/ui-font-glyphs.mjs '
      + '(the system font then draws it).');
  }
  mkdirSync(outputDir, { recursive: true });
  const latinSource = `../studio/${LATIN_FACE.file}`;
  const latin = [...known.latin].sort((a, b) => a - b);
  const css = [
    '/* Generated by scripts/build-ui-fonts.mjs at dev/build start: do not edit or commit. */',
    fontFaceCss(LATIN_FACE.family, latinSource, toRanges(latin)),
    fontFaceCss(LATIN_FACE.cjkFamily, latinSource, toRanges(latin.filter(code => !CJK_PUNCTUATION.includes(code)))),
  ];
  const summary = [];
  for (const face of plan.faces) {
    const subset = new Uint8Array(await subsetFont(sources.get(face.id), String.fromCodePoint(...face.codePoints), { targetFormat: 'sfnt' }));
    const present = [...readCmap(subset)].sort((a, b) => a - b);
    if (present.join() !== face.codePoints.join()) throw new Error(`${face.family}: subset cmap differs from the plan`);
    const renamed = renameFamily(subset, face.family, face.postScriptName);
    const woff2 = await fontverter.convert(Buffer.from(renamed), 'woff2', 'sfnt');
    writeIfChanged(join(outputDir, outputFontName(face)), woff2);
    css.push(fontFaceCss(face.family, `./${outputFontName(face)}`, face.ranges));
    summary.push({ id: face.id, family: face.family, file: outputFontName(face), bytes: woff2.length, codePoints: face.codePoints.length });
    log(`${face.family}: ${face.codePoints.length} characters, ${woff2.length} bytes`);
  }
  writeIfChanged(cssPath, `${css.join('\n')}\n`);
  writeFileSync(stampPath, digest);
  return { changed: true, faces: summary };
}

/** Vite plugin: fresh subsets before any module is served or bundled. */
export function uiFontsPlugin() {
  let running = Promise.resolve();
  const run = logger => {
    // One run at a time; a failed run must not block the next one.
    running = running.catch(() => {}).then(() => buildUiFonts({ log: message => logger?.info(`[ui-fonts] ${message}`) }));
    return running;
  };
  return {
    name: 'nc-ui-fonts',
    async buildStart() {
      await run(this.environment?.logger);
    },
    configureServer(server) {
      // A new UI string in dev regenerates the subsets; the rewritten partial
      // then reaches the page through normal CSS hot reload.
      let timer = null;
      server.watcher.on('change', file => {
        if (!isGlyphSource(file)) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          run(server.config.logger).catch(error => server.config.logger.error(`[ui-fonts] ${error.message}`));
        }, 200);
      });
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = await buildUiFonts({ log: console.log });
  if (!result.changed) console.log('UI font subsets are up to date');
}
