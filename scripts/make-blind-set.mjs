// Render exactly the same repository inputs through two local versions.
// The optional argument is a trusted older checkout, never an image directory.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { chromium } from 'playwright-core';
import * as pako from 'pako';
import { encodePng16BandsSerially } from '../negative2positive/src/codecs/png16Bands.js';
import { toImageData8 } from '../negative2positive/src/silvercore/util/image16.js';
import { wedge } from '../negative2positive/test-fixtures/densityWedge.mjs';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const here = resolve(import.meta.dirname, '..');
const dest = resolve(here, 'negative2positive/blind/generated');
const studio = process.argv.slice(2).includes('--studio');
const rawtherapee = process.argv.slice(2).includes('--rawtherapee');
const [reference, samples] = process.argv.slice(2).filter(arg => !['--studio', '--rawtherapee'].includes(arg));
if (studio && !samples) throw new Error('Use --studio with a reference checkout and a Play Raw sample directory.');
if (rawtherapee && (!samples || !process.env.NC_RT_FILM_PROFILE)) {
  throw new Error('Use --rawtherapee with a reference checkout, a Play Raw sample directory and NC_RT_FILM_PROFILE.');
}
const older = reference && resolve(reference);
const hash = data => createHash('sha256').update(data).digest('hex');

async function engine(directory, model) {
  const root = resolve(directory, 'negative2positive/src');
  const folder = existsSync(resolve(root, 'analysis/filmBaseDetection.js')) ? 'analysis' : 'app';
  const { autoDetectFilmBase } = await import(pathToFileURL(resolve(root, folder, 'filmBaseDetection.js')));
  const { convertColorWithSilverCore } = await import(pathToFileURL(resolve(root, 'pipeline/silverAdapter.js')));
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
  const revision = git('rev-parse', '--short=8', 'HEAD') + (git('status', '--porcelain', '--', 'negative2positive/src') ? '*' : '');
  const name = 'Negative Converter ' + revision + ' · ' + (model === 'neutral-axis' ? '中性轴' : '标准');
  return { name, directory, revision, async convert(image) {
    const settings = { filmType: 'color', colorModel: model, borderBuffer: 10, filmBase: autoDetectFilmBase(image, 10) };
    const result = await convertColorWithSilverCore(image, settings, { forceFullProcess: true });
    return result.__image16;
  } };
}

async function decodeJpeg(file) {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    const frame = await page.evaluate(async encoded => {
      const blob = new Blob([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width, height });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const data = ctx.getImageData(0, 0, width, height).data;
      let raw = '';
      for (let i = 0; i < data.length; i += 32768) raw += String.fromCharCode(...data.subarray(i, i + 32768));
      return { width, height, data: btoa(raw) };
    }, (await readFile(file)).toString('base64'));
    return new ImageData(new Uint8ClampedArray(Buffer.from(frame.data, 'base64')), frame.width, frame.height);
  } finally {
    await browser.close();
  }
}

const engines = [await engine(older || here, older ? 'neutral-axis' : 'standard'), await engine(here, 'neutral-axis')];
if (engines[0].name === engines[1].name) throw new Error('Choose a different revision or omit the reference checkout.');
const scenes = [];
const software = [];
await mkdir(dest, { recursive: true });
if (studio) {
  const { studioProof } = await import('./studio-export-proof.mjs');
  const sessions = [];
  for (const { directory, revision } of engines) {
    sessions.push(await studioProof({ checkout: directory, name: 'Studio ' + revision,
      directory: resolve(samples), dest, verify: directory === here }));
  }
  if (sessions[0].length !== sessions[1].length) throw new Error('Different Studio sample counts');
  for (const [i, current] of sessions[1].entries()) {
    const previous = sessions[0][i];
    if (previous.id !== current.id || !current.credit.sha256 ||
        previous.credit.sha256 !== current.credit.sha256) throw new Error('Different source frames');
    // Preserve both JPEGs exactly. Score different crops only for composition.
    const type = isDeepStrictEqual(previous.entry.geometry, current.entry.geometry) ? 'studio' : 'framing';
    if (type === 'framing') console.log('Separate framing comparison:', current.id);
    const credit = { ...current.credit,
      changes: 'Studio default import, automatic film detection, framing and JPEG export. Adapted under CC BY-SA 4.0.' };
    scenes.push({ type, id: current.id, input: credit.sha256, credit,
      entries: [previous.entry, current.entry] });
  }
}
async function* inputs() {
  if (samples) {
    const { readFilmScans } = await import('./blind-film-samples.mjs');
    yield* readFilmScans(resolve(samples));
  }
  const id = 'store-negative.jpg';
  yield { id, image: await decodeJpeg(resolve(here, 'negative2positive/test-fixtures', id)) };
  for (const [colour, stock] of [['blue', 'crossover'], ['green', 'toe'], ['amber', 'strong']]) {
    const plane = wedge(colour, stock, { width: 1000, height: 750 });
    const image = toImageData8(plane);
    image.__image16 = plane;
    yield { id: colour + '-' + stock, image, type: 'synthetic' };
  }
}
for await (const { id, image, type = 'film', credit } of inputs()) {
  const pixels = image.__image16?.data || image.data;
  const input = hash(pixels);
  const scene = { id, type, credit, input, entries: [] };
  for (const { name, convert } of engines) {
    const { data, width, height } = await convert(image);
    if (hash(pixels) !== input) throw new Error('The original negative was modified');
    const blob = encodePng16BandsSerially(data, width, height, 3, pako);
    const png = Buffer.from(await blob.arrayBuffer());
    const digest = hash(png);
    const file = digest.slice(0, 20) + '.png';
    await writeFile(resolve(dest, file), png);
    scene.entries.push({ name, file, sha256: digest });
  }
  scenes.push(scene);
  console.log(scene.type, scene.id, scene.entries.map(entry => entry.file));
  if (rawtherapee && credit && type === 'film') {
    const { compareFilmSoftware } = await import('./blind-rawtherapee.mjs');
    software.push(await compareFilmSoftware({ image, id, credit, engine: engines[1], dest }));
  }
}
scenes.push(...software);
await writeFile(resolve(dest, 'set.json'), JSON.stringify(scenes, null, 2) + '\n');
console.log(engines.map(e => e.name).join(' vs '), '· /blind/');
