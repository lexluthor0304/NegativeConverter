import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const meta = id => `<meta name="nc-build-id" content="${id}">`;
const marker = meta('dev');

// Use the Vite output before hosting-specific changes (e.g. the Cloudflare
// beacon and the split model). Include public/ files as well as Vite chunks.
// Each digest has a fixed size, names are NUL-delimited, and paths are
// relative so the checkout location cannot affect the ID.
export function stampStudioBuild(dir) {
  const index = join(dir, 'index.html');
  const page = readFileSync(index, 'utf8');
  if (page.split(marker).length !== 2) throw new Error('Expected one Studio build marker in index.html');
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile())
    .map(file => relative(dir, join(file.parentPath, file.name)).split(sep).join('/'))
    .sort();
  const hash = createHash('sha256');
  for (const name of files) {
    const bytes = readFileSync(join(dir, name));
    hash.update(name).update('\0').update(createHash('sha256').update(bytes).digest());
  }
  const id = hash.digest('hex').slice(0, 16);
  writeFileSync(index, page.replace(marker, meta(id)));
  return id;
}

export function studioBuildIdPlugin() {
  const started = new Date().toISOString().replace(/[:.]/g, '-');
  let dir;
  return {
    name: 'nc-studio-build-id',
    configResolved(config) { dir = resolve(config.root, config.build.outDir); },
    transformIndexHtml(html, context) {
      if (context.server) return html.replace(marker, meta(started));
    },
    writeBundle() { stampStudioBuild(dir); }
  };
}
