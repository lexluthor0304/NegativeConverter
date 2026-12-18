// __FILE__ strings, panic sites and generated build reports survive release
// optimisation. Check both Vite chunks and files copied from public/ before
// any deployment step. Never echo the embedded path to a CI log.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const userPaths = ['/Users/', '\\Users\\', '\\\\Users\\\\', '/var/folders/'].map(p => Buffer.from(p));

export function containsBuildPath(bytes, info = false) {
  if (userPaths.some(token => bytes.includes(token))) return true;
  // Emscripten's virtual filesystem and the upstream scalar OpenCV package
  // have non-personal paths in the compiled data.
  if (bytes.includes('/home/') && /\/home\/(?!runner\/work\/|web_user\/)[a-zA-Z0-9._-]+\//.test(bytes.toString('latin1'))) {
    return true;
  }
  return info && /^built: .* on \S+ \(/m.test(bytes.toString('utf8'));
}

export function checkPortableAssets(dir) {
  const problems = [];
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.(?:wasm|[cm]?js|map|txt)$/i.test(file.name)) continue;
    const path = join(file.parentPath, file.name);
    if (containsBuildPath(readFileSync(path), file.name.endsWith('build-info.txt'))) problems.push(file.name);
  }
  if (problems.length) throw new Error('Local build paths or hostnames in ' + problems.join(', '));
}

export function portableAssetsPlugin() {
  let dir;
  return {
    name: 'nc-portable-assets',
    apply: 'build',
    configResolved(config) { dir = resolve(config.root, config.build.outDir); },
    writeBundle() { checkPortableAssets(dir); }
  };
}
