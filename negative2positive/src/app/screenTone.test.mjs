import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { followScreenTone } from './screenTone.js';

const classes = new Set(['studio']), camera = { hidden: true }, meta = { content: '#f7f8f8' }, told = [], observed = [];
let changed;
const document = {
  body: { matches: selector => selector.split(', ').some(name => classes.has(name.slice(1))) },
  getElementById: () => camera, querySelector: () => meta,
  defaultView: {
    MutationObserver: class { constructor(run) { changed = run; } observe(node, options) { observed.push([node, options.attributeFilter]); } },
    getComputedStyle: () => ({ getPropertyValue: name => ({ '--w1': ' #1b1b1b', '--ground': ' #f7f8f8' })[name] })
  }
};
followScreenTone({ document, tell: dark => told.push(dark) });
assert.deepEqual([told, meta.content], [[false], '#f7f8f8'], 'nothing is open: the light table');
assert.deepEqual(observed, [[document.body, ['class']], [camera, ['hidden']]]);
const after = change => { change(); changed(); return [told.at(-1), told.length, meta.content]; };
assert.deepEqual(after(() => classes.add('studio-opening')), [true, 2, '#1b1b1b'], 'a photo opens on the workbench');
assert.deepEqual(after(() => { classes.delete('studio-opening'); classes.add('studio-loaded'); }), [true, 2, '#1b1b1b'], 'told once');
assert.deepEqual(after(() => classes.add('studio-cropping')), [true, 2, '#1b1b1b']);
assert.deepEqual(after(() => classes.delete('studio-loaded')), [false, 3, '#f7f8f8'], 'the last photo was taken out');
assert.deepEqual(after(() => { camera.hidden = false; }), [true, 4, '#1b1b1b'], 'the camera view opens over the light table');
assert.deepEqual(after(() => { camera.hidden = true; }), [false, 5, '#f7f8f8']);

// The page starts in the tone the window and the document are declared with.
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const tokens = read('../styles/tokens.css'), page = read('../../index.html');
assert.equal(tokens.match(/body\.studio:not\(\.studio-loaded, \.studio-opening\) \{\s*--ground: (#\w+);/)[1], page.match(/<meta name="theme-color" content="(#\w+)">/)[1]);
assert.equal(JSON.parse(read('../../../src-tauri/tauri.conf.json')).app.windows[0].theme, 'Light');
