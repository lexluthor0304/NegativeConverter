// Consistency checker for version numbers that live in two places at once.
//
// Ranges are compared on their declared version (the caret is stripped), which is
// what an automated bump rewrites. A pin marked `locked` must be declared as
// an exact version and equal the version package-lock.json installs: a caret
// range would let a lockfile-only update move it. A `file:` dependency (a
// package vendored in the repository, like libraw-wasm since #302) declares
// the version in its own package.json, which the lockfile links.
//
//   node scripts/check-pinned-versions.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(repoRoot, 'package-lock.json'), 'utf8'));

const pins = [
  { dependency: 'libheif-js', constant: 'HEIF_PACKAGE_VERSION', file: 'negative2positive/src/codecs/heifLoader.js' },
  // The native desktop decoder is enabled only against the libraw-wasm release
  // it was verified bit-identical to (#264): the page must know which one it
  // runs, and nothing may move it without the gate noticing.
  { dependency: 'libraw-wasm', constant: 'LIBRAW_WASM_VERSION', file: 'negative2positive/src/codecs/nativeRawDecoder.js', locked: true },
  {
    dependency: '@neoanaloglabkk/lensfun-wasm',
    constant: 'LENSFUN_PACKAGE_VERSION',
    file: 'negative2positive/src/app/lensfunLoader.js', locked: true,
  },
];

const problems = [];

for (const { dependency, constant, file, locked = false } of pins) {
  const range = pkg.dependencies?.[dependency] ?? pkg.devDependencies?.[dependency];
  if (!range) {
    problems.push(`${dependency} is pinned in ${file} but missing from package.json`);
    continue;
  }
  const vendored = range.startsWith('file:') ? range.slice('file:'.length) : null;
  const declared = vendored
    ? JSON.parse(readFileSync(join(repoRoot, vendored, 'package.json'), 'utf8')).version
    : range.replace(/^[\^~>=<\s]+/, '');
  const source = readFileSync(join(repoRoot, file), 'utf8');
  const match = source.match(new RegExp(`const\\s+${constant}\\s*=\\s*['"\`]([^'"\`]+)['"\`]`));
  if (!match) {
    problems.push(`${constant} not found in ${file}`);
    continue;
  }
  if (match[1] !== declared) {
    problems.push(
      `${file}: ${constant} is '${match[1]}' but package.json declares ${dependency}@${declared}`
    );
  }
  const entry = lock.packages?.[`node_modules/${dependency}`];
  const installed = vendored
    ? (entry?.link && entry.resolved === vendored ? lock.packages?.[vendored]?.version : undefined)
    : entry?.version;
  if (locked && !vendored && range !== declared) {
    problems.push(`package.json declares ${dependency}@${range}; ${constant} (${file}) needs it pinned exactly`);
  }
  if (locked && lock.packages?.['']?.dependencies?.[dependency] !== range) {
    problems.push(`package-lock.json's root declares ${dependency}@${lock.packages?.['']?.dependencies?.[dependency]}, package.json ${range}`);
  }
  if (locked && installed !== match[1]) {
    problems.push(`${file}: ${constant} is '${match[1]}' but package-lock.json installs ${dependency}@${installed}`);
  }
}

// Cargo may choose a newer registry version over a [patch.crates-io] path.
// A second copy has its own process-wide state and silently bypasses our
// WebKitGTK pressure defaults, even if the macOS build still succeeds.
const tauri = (file) => readFileSync(join(repoRoot, 'src-tauri', file), 'utf8');
const wryVersion = tauri('vendor/wry/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1];
const copies = tauri('Cargo.lock').split(/^\[\[package\]\]\s*$/m)
  .filter(entry => /^name = "wry"\s*$/m.test(entry));
if (!wryVersion || copies.length !== 1 || /^source\s*=/m.test(copies[0])
    || !copies[0].includes('version = "' + wryVersion + '"')
    || !/^wry\s*=\s*\{\s*path\s*=\s*"vendor\/wry"\s*\}/m.test(tauri('Cargo.toml'))) {
  problems.push('src-tauri/Cargo.lock must select one local vendor/wry. See vendor/wry/NEGATIVE-CONVERTER.md.');
}
const resources = JSON.parse(tauri('tauri.conf.json')).bundle.resources;
if (!resources?.['vendor/wry/LICENSE-MIT'] || !tauri('vendor/wry/LICENSE-MIT').includes('Permission is hereby granted')) {
  problems.push('tauri.conf.json must ship the vendored wry MIT licence.');
}

if (problems.length) {
  console.error(`Pinned version check: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Pinned version check: ${pins.length} codec pin(s) and wry ${wryVersion} OK`);
