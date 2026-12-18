// Static imports, re-exports and lazy JS imports use the same direction.
// new URL() asset and worker constructors cross a realm, not a module edge.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve, relative, sep } from 'node:path';
import { parseSync } from 'vite';

const root = import.meta.dirname;
const imaging = {
  runtime: [],
  silvercore: ['runtime'],
  pipeline: ['runtime', 'silvercore'],
  analysis: ['runtime', 'silvercore', 'pipeline'],
  render: ['runtime', 'silvercore', 'pipeline'],
  codecs: ['runtime', 'silvercore', 'analysis'],
  inference: ['runtime'],
  workers: ['runtime', 'silvercore', 'pipeline', 'analysis', 'render', 'codecs', 'inference'],
};
const layers = { ...imaging, ui: [], app: [...Object.keys(imaging), 'ui'] };
const editor = resolve(root, 'app/main.js');
let imagingCount = 0;
const edges = new Map();
for (const [name, allowed] of Object.entries(layers)) {
  const dir = resolve(root, name);
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!file.endsWith('.js') || file.startsWith('oracle' + sep)) continue;
    const path = resolve(dir, file);
    if (Object.hasOwn(imaging, name)) imagingCount++;
    const source = readFileSync(path, 'utf8');
    const { module, errors } = parseSync(path, source);
    assert.equal(errors.length, 0, path);
    const requests = [
      ...module.staticImports.map(i => i.moduleRequest.value),
      ...module.staticExports.flatMap(e => e.entries.map(i => i.moduleRequest?.value)).filter(Boolean),
    ];
    const dynamic = module.dynamicImports.map(({ moduleRequest: { start, end } }) =>
      source.slice(start, end).match(/^['"]([^'"]+)['"]$/)?.[1]).filter(Boolean);
    const deps = [];
    for (const request of [...requests, ...dynamic]) {
      if (!request.startsWith('.')) continue;
      const target = resolve(dirname(path), request.split('?')[0]);
      assert.ok(existsSync(target), path + ' missing ' + request);
      if (!target.endsWith('.js')) continue;
      const [layer, folder] = relative(root, target).split(sep);
      assert.ok(layer === name || allowed.includes(layer), path + ' cannot import ' + request);
      assert.notEqual(target, editor, path + ' must not initialise Studio as a side effect');
      assert.notEqual(folder, 'oracle', path + ' must not pull a test oracle into the application');
      if (requests.includes(request)) deps.push(target);
    }
    edges.set(path, deps);
  }
}
const done = new Set();
function visit(path, chain = []) {
  if (done.has(path)) return;
  assert.ok(!chain.includes(path), 'Static import cycle: ' + [...chain, path].map(p => relative(root, p)).join(' -> '));
  for (const dep of edges.get(path)) visit(dep, [...chain, path]);
  done.add(path);
}
for (const path of edges.keys()) visit(path);
console.log('Checked', imagingCount, 'imaging and', done.size - imagingCount,
  'editor/UI modules, no reverse dependencies, entry-point imports or static cycles');
