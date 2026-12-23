import { parseArgs } from 'node:util';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { IMAGE_IMPORT_EXTENSIONS } from '../negative2positive/src/codecs/importFormats.js';
import { STYLES } from '../negative2positive/src/app/editWords.js';

export const help = `Usage: node scripts/agent.mjs --input PATH [--input PATH ...] --output DIR [options]
  --dry-run                  Plan only. No browser or writes.
  --recursive                Descend into subfolders (one roll per folder)
  --limit N                  Plan the first N photos in natural order
  --film auto|color|bw|positive|bw-positive  (auto)
  --crop auto|off            Apply a confident frame detection (auto)
  --style natural|warm|vivid|soft  (natural)
  --alone                    Develop every photo on its own. Otherwise the photos of a
                             folder agree on film, film base and color balance, from 3 on.
  --color-correct            Correct aged film
  --match-roll               Correct aged film alike within compatible groups of 3+
  --strength 0..100          Roll correction strength (75)
  --inspect                  Capture diagnostics including repeat defects
  --scenes                   Balance within similar scenes, implies inspect
  --split                    Make a photo of each picture on scans that show several
  --profile FILE             Studio station JSON (lamp map or learned look)
  --edits FILE               JSON of amounts per file, as in {"frame-02.dng":{"brightness":6}}
  --review-from FILE         Only render previously flagged or failed files into a fresh folder
  --proofs                   Additional JPEG proofs, long edge up to 2048
  --contact                  Numbered JPEG sheets, 36 photos per page
  --retries 0..3             Retries before reporting a failed render (1)
  --dust                     Local dust detection and repair
  --dust-mode fixed|standard|restore    Confirmed specks only, normal, stronger
  --masks                    Also save dust masks as PNG
  --format tiff|png|jpeg     Output format (tiff)
  --depth 8|16               TIFF/PNG default 16, JPEG only 8
  --quality 1..100           JPEG quality (92)
  --help                     Show this help
Existing outputs are verified before reuse. No overwrite. JSON on stdout, progress on stderr.
Exit 0 successful, 1 processing error, 2 invalid plan.`;

const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const within = (root, path) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
function canonical(path) {
  return stat(path) ? realpathSync(path) : join(canonical(dirname(path)), basename(path));
}
export function plan(args) {
  const options = { input: { type: 'string', multiple: true } };
  for (const key of [
    'output',
    'film',
    'crop',
    'limit',
    'strength',
    'format',
    'depth',
    'quality',
    'profile',
    'edits',
    'style',
    'review-from',
    'dust-mode',
    'retries'
  ])
    options[key] = { type: 'string' };
  for (const key of [
    'dry-run',
    'recursive',
    'alone',
    'color-correct',
    'match-roll',
    'dust',
    'split',
    'inspect',
    'scenes',
    'proofs',
    'contact',
    'masks'
  ])
    options[key] = { type: 'boolean', default: false };
  const { values: v } = parseArgs({ args, options });
  if (!v.input?.length || !v.output || v.input.includes('')) throw new Error('Specify --input and --output');
  const choice = (name, allowed) => {
    const value = v[name] ?? allowed[0];
    if (!allowed.includes(value)) throw new Error('Invalid --' + name);
    return value;
  };
  const number = (name, min, max, fallback) => {
    if (v[name] === undefined) return fallback;
    const value = Number(v[name]);
    if (!/^\d+$/.test(v[name]) || !Number.isSafeInteger(value) || value < min || value > max)
      throw new Error('Invalid --' + name);
    return value;
  };
  const format = choice('format', ['tiff', 'png', 'jpeg']);
  const config = {
    film: choice('film', ['auto', 'color', 'bw', 'positive', 'bw-positive']),
    crop: choice('crop', ['auto', 'off']),
    style: choice('style', Object.keys(STYLES)),
    roll: !v.alone,
    colorCorrect: v['color-correct'] || v['match-roll'],
    matchRoll: v['match-roll'],
    strength: number('strength', 0, 100, 75),
    dust: v.dust || Boolean(v['dust-mode']),
    dustMode: choice('dust-mode', ['standard', 'fixed', 'restore']),
    inspect: v.inspect || v.scenes || v['dust-mode'] === 'fixed',
    scenes: v.scenes,
    split: v.split,
    masks: v.masks,
    proofs: v.proofs,
    contact: v.contact,
    retries: number('retries', 0, 3, 1),
    reviewFrom: v['review-from'] && realpathSync(v['review-from']),
    profile: v.profile && realpathSync(v.profile),
    edits: v.edits && realpathSync(v.edits),
    format,
    depth: Number(choice('depth', format === 'jpeg' ? ['8'] : ['16', '8'])),
    quality: number('quality', 1, 100, 92)
  };
  if (config.masks && !config.dust) throw Error('--masks requires --dust or --dust-mode');
  if (v.strength !== undefined && !config.matchRoll) throw new Error('--strength requires --match-roll');
  if (v.quality !== undefined && format !== 'jpeg') throw new Error('--quality requires --format jpeg');
  const output = canonical(resolve(v.output));
  if (stat(output) && !stat(output).isDirectory()) throw new Error('Expected an output directory');
  const inputs = new Map();
  function walk(path, root) {
    const info = stat(path);
    if (!info || info.isSymbolicLink()) throw new Error('Missing input or symlink: ' + path);
    if (within(output, path)) {
      if (!root) throw new Error('Input must be outside the output directory');
      return;
    }
    if (info.isDirectory()) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
        if (entry.isFile() || (entry.isDirectory() && v.recursive)) walk(join(path, entry.name), root || path);
      }
    } else if (info.isFile() && IMAGE_IMPORT_EXTENSIONS.includes(extname(path).toLowerCase())) {
      if (!inputs.has(path)) inputs.set(path, root || dirname(path));
    } else if (!root) throw new Error('Unsupported input: ' + path);
  }
  for (const path of v.input) {
    if (stat(resolve(path))?.isSymbolicLink()) throw new Error('Symlink input: ' + path);
    walk(realpathSync(path));
  }
  if (!inputs.size) throw new Error('No supported images');
  const targets = new Set();
  const limit = number('limit', 1, Number.MAX_SAFE_INTEGER, inputs.size);
  const sorted = [...inputs.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }) || (a < b ? -1 : 1));
  const files = sorted.slice(0, limit).map((input) => {
    const subdir = relative(inputs.get(input), dirname(input));
    const dir = join(output, subdir);
    if (canonical(dir) !== dir) throw new Error('Output subfolder redirects: ' + dir);
    const target = join(dir, basename(input) + '.positive.' + (format === 'jpeg' ? 'jpg' : format));
    const key = target.normalize().toLowerCase();
    if (targets.has(key)) throw new Error('Output collision: ' + target);
    targets.add(key);
    const existing = stat(target);
    if (existing && !existing.isFile()) throw new Error('Unsafe output: ' + target);
    if (config.split) return { input, output: target, status: 'planned', layout: 'pending' };
    return { input, output: target, status: existing ? 'skipped' : 'planned' };
  });
  return { schema: 2, dryRun: v['dry-run'], output, options: config, files };
}
