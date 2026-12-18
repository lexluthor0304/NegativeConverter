// Optional local comparison. Neither the CLI nor its processing profile ships
// with the app. Work only on digest-verified sample frames from Play Raw.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import * as pako from 'pako';
import { attachMetadataToBlob } from '../negative2positive/src/app/exportMetadata.js';
import { encodePng16BandsSerially } from '../negative2positive/src/codecs/png16Bands.js';
import { loadPngFile } from '../negative2positive/src/codecs/pngFileLoader.js';
import { normalizeScanColor } from '../negative2positive/src/silvercore/color/iccTransform.js';
import { medianY16 } from '../negative2positive/blind/luminance.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Apply one fixed crop before either inversion. Leave the original border
// and mount out of both tools' histograms. No per-image or per-tool tuning.
export function commonWindow({ data, width, height }) {
  const x = Math.floor(width / 6), y = Math.floor(height / 6);
  const w = width - 2 * x, h = height - 2 * y;
  const samples = new Uint16Array(w * h * 4);
  for (let row = 0; row < h; ++row) {
    const start = 4 * (width * (row + y) + x);
    samples.set(data.subarray(start, start + w * 4), row * w * 4);
  }
  return { data: samples, width: w, height: h };
}

async function png16({ data, width, height }) {
  const image = encodePng16BandsSerially(data, width, height, 3, pako);
  return Buffer.from(await (await attachMetadataToBlob(image, 'png')).arrayBuffer());
}

async function verify(bytes, expected) {
  const image = loadPngFile(bytes);
  assert.ok(image.__image16, 'A comparison file lost its 16-bit samples');
  assert.ok(image.__iccProfile?.length, 'A comparison file is missing its ICC profile');
  assert.equal(image.width, expected.width);
  assert.equal(image.height, expected.height);
  return normalizeScanColor(image);
}

export function checkFilmProfile(pp3) {
  const section = pp3.replace(/\r/g, '').split(/^\[Film Negative\]$/m)[1]?.split(/^\[/m)[0];
  assert.match(section || '', /^Enabled=true$/im, 'Expected the active Film Negative processing profile');
}

// Reject an inactive profile or a flat export on the four known negatives.
// Use only the sign of the green-channel covariance, never as a quality score.
export function verifyReversal(negative, positive) {
  assert.equal(negative.length, positive.length);
  const step = 4 * Math.max(1, Math.floor(negative.length / (4096 * 4)));
  let sx = 0, sy = 0, sxy = 0, n = 0;
  for (let i = 1; i < negative.length; i += step) {
    const a = negative[i], b = positive[i];
    sx += a;
    sy += b;
    sxy += a * b;
    n++;
  }
  assert.ok(sxy < sx * (sy / n), 'The result does not look inverted');
}

export async function compareFilmSoftware({ image, id, credit, engine, dest }) {
  const profile = process.env.NC_RT_FILM_PROFILE;
  if (!profile) throw new Error('Set NC_RT_FILM_PROFILE to the installed Film Negative.pp3 path.');
  const root = await mkdtemp(join(tmpdir(), 'nc-blind-'));
  try {
    const cli = process.env.NC_RT_CLI || 'rawtherapee-cli';
    const settings = join(root, 'settings'), cache = join(root, 'cache');
    await mkdir(settings);
    await mkdir(cache);
    const env = { ...process.env, HOME: root, USERPROFILE: root, RT_SETTINGS: settings, RT_CACHE: cache,
      XDG_CONFIG_HOME: settings, XDG_CACHE_HOME: cache, LC_ALL: 'C', OMP_NUM_THREADS: '2' };
    const run = args => execFileSync(cli, args, { cwd: root, env, timeout: 120_000, encoding: 'utf8' });
    const pp3 = await readFile(resolve(profile));
    checkFilmProfile(pp3.toString());
    const crop = commonWindow(image.__image16);
    const input = await png16(crop);
    const path = join(root, 'input.png'), output = join(root, 'positive.png');
    await writeFile(path, input);
    const scan = await verify(input, crop);
    assert.equal(hash(scan.__image16.data), hash(crop.data), 'Shared input changed during encoding');
    const log = run(['-q', '-O', output, '-p', resolve(profile), '-b16', '-n', '-c', path]);
    const version = /RawTherapee,\s+version\s+([^,\s]+)/i.exec(log)?.[1];
    assert.ok(version, 'Cannot identify the RawTherapee CLI version');
    checkFilmProfile(await readFile(output + '.pp3', 'utf8'));
    assert.equal(hash(await readFile(path)), hash(input), 'The shared negative was changed');
    const external = await readFile(output);
    const own = await png16(await engine.convert(scan));
    assert.equal(hash(scan.__image16.data), hash(crop.data), 'The engine changed the input');
    async function save(bytes) {
      const sha256 = hash(bytes);
      const file = sha256.slice(0, 20) + '.png';
      await writeFile(join(dest, file), bytes);
      return { file, sha256 };
    }
    async function positive(bytes) {
      const decoded = await verify(bytes, crop);
      const pixels = decoded.__image16.data;
      verifyReversal(crop.data, pixels);
      return { ...await save(bytes), medianY: medianY16(pixels) };
    }
    const shared = await save(input);
    console.log('Software comparison', id, crop.width, crop.height, 'RawTherapee', version, 'input', shared.sha256);
    return {
      id, type: 'software', input: shared.sha256, inputFile: shared.file,
      credit: { ...credit, changes: 'LibRaw RGB16, downsampled, centre crop, automatic inversion and PNG export. CC BY-SA 4.0.' },
      entries: [
        { name: engine.name, ...await positive(own) },
        { name: 'RawTherapee ' + version + ' · Film Negative', ...await positive(external), profileSha256: hash(pp3) }
      ]
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
