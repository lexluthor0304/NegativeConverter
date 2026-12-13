// Reproducible 36-frame stress test. Use the generator's geometry as the
// oracle. Do not derive truth from the detector or the rendered outputs.
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { syntheticFixtureSpecs, writeSyntheticDng } from './perf/fixtures.mjs';

const [action, file, labels] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
function scoreCrop(a, b) {
  if (!a || !b) return a == null && b == null ? 1 : 0;
  const axis = (p, s) => Math.max(0, Math.min(a[p] + a[s], b[p] + b[s]) - Math.max(a[p], b[p]));
  const intersection = axis('left', 'width') * axis('top', 'height');
  return intersection / (a.width * a.height + b.width * b.height - intersection);
}
function syntheticTruth() {
  // In sceneSample the picture spans 2.2%..97.8% by 8.5%..91.5%.
  return syntheticFixtureSpecs({ rollSize: 36 })
    .filter((s) => s.roll)
    .map((s) => ({
      name: s.name,
      film: 'color',
      crop: { left: s.width * 0.022, top: s.height * 0.085, width: s.width * 0.956, height: s.height * 0.83 }
    }));
}
function evaluate(report, truth) {
  if (!Array.isArray(truth) || !truth.length) throw Error('Expected nonempty label array');
  const files = new Map();
  for (const entry of report.files) {
    const key = basename(entry.input) + (entry.cell ? '#' + entry.cell : '');
    if (files.has(key)) throw Error('Ambiguous frame ' + key);
    files.set(key, entry);
  }
  const seen = new Set();
  let film = 0,
    filmCorrect = 0,
    crop = 0,
    cropCorrect = 0,
    overlap = 0,
    exported = 0,
    flagged = 0;
  const review = { tp: 0, fp: 0, tn: 0, fn: 0 },
    failures = [];
  for (const row of truth) {
    if (!row.name || seen.has(row.name)) throw Error('Missing or duplicate label name');
    seen.add(row.name);
    const frame = files.get(row.name);
    const ok = frame?.status === 'exported';
    const warnings = Boolean(frame?.review?.length);
    if (ok) {
      exported++;
      if (warnings) flagged++;
    }
    const issues = [];
    if (!ok) issues.push(frame?.status || 'missing');
    if (Object.hasOwn(row, 'film')) {
      film++;
      if (ok && frame.film === row.film) filmCorrect++;
      else issues.push('film');
    }
    if (Object.hasOwn(row, 'crop')) {
      crop++;
      const iou = ok ? scoreCrop(frame.crop, row.crop) : 0;
      if (!Number.isFinite(iou)) throw Error('Invalid rectangle ' + row.name);
      overlap += iou;
      if (iou >= 0.97) cropCorrect++;
      else issues.push('crop');
    }
    if (ok && typeof row.needsReview === 'boolean') {
      review[row.needsReview ? (warnings ? 'tp' : 'fn') : warnings ? 'fp' : 'tn']++;
      if (warnings !== row.needsReview) issues.push('review');
    }
    if (issues.length) failures.push({ name: row.name, issues });
  }
  return {
    labelled: truth.length,
    exported,
    flagged,
    film: { correct: filmCorrect, total: film },
    crop: { atLeast97: cropCorrect, total: crop, meanIoU: crop ? overlap / crop : null },
    review,
    failures
  };
}
if (action === 'score' && file) {
  const report = read(file);
  const result = evaluate(report, labels ? read(labels) : syntheticTruth());
  console.log(JSON.stringify(result, null, 2));
  if (result.failures.length) process.exitCode = 1;
} else if (action === 'run' && file) {
  const dir = resolve(file),
    source = join(dir, 'source');
  if (existsSync(dir)) throw Error('Use a fresh benchmark directory');
  mkdirSync(source, { recursive: true });
  const specs = syntheticFixtureSpecs({ rollSize: 36 }).filter((s) => s.roll);
  for (const spec of specs) writeSyntheticDng(join(source, spec.name), spec);
  const started = Date.now();
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        join(import.meta.dirname, 'agent.mjs'),
        '--input',
        source,
        '--output',
        join(dir, 'prints'),
        '--format',
        'jpeg',
        '--contact',
        '--retries',
        '0'
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
    )
  );
  const result = evaluate(report, syntheticTruth());
  console.log(
    JSON.stringify({ manifest: report.manifest, elapsedSeconds: (Date.now() - started) / 1000, ...result }, null, 2)
  );
  if (result.failures.length) process.exitCode = 1;
} else throw Error('Use run FRESH_DIRECTORY or score MANIFEST [LABELS.json]');
