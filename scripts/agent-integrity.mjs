import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, basename, isAbsolute } from 'node:path';

const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export async function fingerprint(path) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
export function loadJson(path) {
  if (!path) return null;
  const meta = stat(path);
  if (!meta?.isFile() || meta.size > 4 * 1024 * 1024) throw Error('Missing or oversized file: ' + path);
  return JSON.parse(readFileSync(path, 'utf8'));
}
const ranges = {
  coreExposure: [-300, 300],
  coreContrast: [-100, 100],
  coreTint: [-100, 100],
  coreTemperature: [-100, 100],
  coreSaturation: [0, 200]
};
export function readEdits(path) {
  const edits = loadJson(path) || JSON.parse(process.env.NC_AGENT_EDITS || '{}');
  if (typeof edits !== 'object' || Array.isArray(edits)) throw Error('Expected edit map');
  for (const [name, fields] of Object.entries(edits)) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw Error('Expected fields for ' + name);
    for (const [key, value] of Object.entries(fields)) {
      if (
        !Object.hasOwn(ranges, key) ||
        !Number.isFinite(value) ||
        value < ranges[key][0] ||
        value > ranges[key][1]
      )
        throw Error('Invalid edit ' + key + ' for ' + name);
    }
  }
  return edits;
}
export function targets(file, opts) {
  const stem = file.output.slice(0, file.output.lastIndexOf('.'));
  return {
    main: file.output,
    ...(opts.proofs ? { proof: stem + '.proof.jpg' } : {}),
    ...(opts.masks ? { mask: stem + '.mask.png' } : {})
  };
}
export async function prepare(report, station, edits) {
  const { files, options } = report;
  const { profile, edits: editFile, retries, contact, ...recipe } = options;
  const rolls = new Map(),
    paths = new Set(),
    known = new Set();
  const hashes = new Map(),
    previous = new Map();
  for (const file of files) {
    const dir = dirname(file.input);
    if (!hashes.has(file.input)) hashes.set(file.input, await fingerprint(file.input));
    file.inputHash = hashes.get(file.input);
    if (!rolls.has(dir)) rolls.set(dir, []);
    if (!file.measurementError || options.split) rolls.get(dir).push([file.input, file.inputHash, file.cell]);
    const label = file.input + (file.cell ? '#' + file.cell : '');
    const short = basename(label);
    const name = Object.hasOwn(edits, label) ? label : short;
    if (Object.hasOwn(edits, name)) {
      if (known.has(name)) throw Error('Ambiguous edit ' + name);
      known.add(name);
      file.edits = edits[name];
    }
    file.receipt = file.output + '.nc.json';
    for (const path of [...Object.values(targets(file, options)), file.receipt]) {
      const key = path.normalize().toLowerCase();
      if (paths.has(key)) throw Error('Output collision: ' + path);
      paths.add(key);
      const entry = stat(path);
      if (entry && !entry.isFile()) throw Error('Unsafe output: ' + path);
    }
  }
  for (const name of Object.keys(edits)) if (!known.has(name)) throw Error('Unknown edit ' + name);
  const rollKeys = new Map([...rolls].map(([dir, items]) => [dir, hash(items)]));
  for (const file of files) {
    const group = options.inspect || options.matchRoll || options.split;
    file.key = hash([
      report.engine,
      recipe,
      station,
      file.inputHash,
      file.cell,
      file.edits,
      group ? rollKeys.get(dirname(file.input)) : null
    ]);
    const outputs = targets(file, options);
    file.status = 'planned';
    delete file.error;
    delete file.verified;
    if (!stat(file.receipt)) {
      if (Object.values(outputs).some((p) => stat(p))) {
        file.status = 'failed';
        file.error = 'Unverified existing output. Keep it and choose a new output directory.';
      }
      continue;
    }
    try {
      if (realpathSync(dirname(file.output)) !== dirname(file.output)) throw Error('Redirected folder');
      const receipt = loadJson(file.receipt);
      if (receipt.key !== file.key) throw Error('Inputs, roll, engine or settings changed');
      for (const [kind, path] of Object.entries(outputs)) {
        if (!stat(path) || receipt.hashes[kind] !== (await fingerprint(path)))
          throw Error('Missing or changed ' + kind);
      }
      file.status = 'skipped';
      file.verified = true;
      file.review = receipt.review;
      // A completed roll may have extra comparison warnings. Never follow
      // links or manifest paths outside the output directory.
      const path = receipt.manifest;
      if (
        typeof path === 'string' &&
        isAbsolute(path) &&
        dirname(path) === report.output &&
        /^batch-[a-f0-9-]+\.json$/.test(basename(path)) &&
        stat(path)?.isFile()
      ) {
        if (!previous.has(path)) {
          try {
            const entries = loadJson(path).files.filter((f) => f.status === 'exported' && Array.isArray(f.review));
            previous.set(path, new Map(entries.map((f) => [f.output, f])));
          } catch {
            previous.set(path, new Map());
          }
        }
        const photo = previous.get(path).get(file.output);
        if (photo?.key === file.key) file.review = [...new Set([...file.review, ...photo.review])];
      }
      file.check = receipt.check;
      file.artifacts = outputs;
    } catch (error) {
      file.status = 'failed';
      file.error = error.message + '. Existing files retained. Use a new output directory.';
    }
  }
}
