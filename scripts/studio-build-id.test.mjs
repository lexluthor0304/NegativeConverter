import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stampStudioBuild, studioBuildIdPlugin } from './studio-build-id.mjs';

const marker = '<meta name="nc-build-id" content="dev">';
const page = readFileSync(new URL('../negative2positive/index.html', import.meta.url), 'utf8');
const plugin = studioBuildIdPlugin();
assert.equal(plugin.transformIndexHtml(page, {}), undefined);
assert.match(plugin.transformIndexHtml(page, { server: {} }), /nc-build-id" content="\d{4}-\d{2}-\d{2}T/);
const tmp = mkdtempSync(join(tmpdir(), 'nc-build-id-'));
try {
  function build({ html = page, name = 'main.js', code = 'init()', wasm = 99, reverse = false } = {}) {
    const dir = mkdtempSync(join(tmp, 'project-'));
    const files = [['index.html', html], ['assets/' + name, code], ['codecs/module.wasm', Buffer.from([0, wasm])]];
    for (const folder of ['assets', 'codecs']) mkdirSync(join(dir, folder));
    for (const [path, contents] of reverse ? files.reverse() : files) writeFileSync(join(dir, path), contents);
    const id = stampStudioBuild(dir);
    assert.match(id, /^[0-9a-f]{16}$/);
    assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), html.replace(marker, marker.replace('dev', id)));
    assert.equal(readFileSync(join(dir, 'assets', name), 'utf8'), code);
    return id;
  }
  const baseline = build();
  assert.equal(build({ reverse: true }), baseline);
  for (const change of [{ html: page + ' ' }, { name: 'other.js' }, { code: 'open()' }, { wasm: 100 }]) {
    assert.notEqual(build(change), baseline);
  }
  assert.throws(() => build({ html: page.replace(marker, '') }), /build marker/);
  assert.throws(() => build({ html: page + marker }), /build marker/);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log('Studio ID is stable across locations and sensitive to HTML, asset names, scripts and codecs');
