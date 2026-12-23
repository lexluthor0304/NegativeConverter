import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountRingAround, ringChanges, ringSteps } from './ringAround.js';
import { studioText } from './studioText.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---- the steps ----
for (const mono of [false, true]) {
  const steps = ringSteps(mono);
  assert.equal(steps.length, 9);
  assert.deepEqual(steps[4], ['ringNow', {}], 'the photo itself is in the middle');
  // Opposite prints go opposite ways by the same amount.
  for (let i = 0; i < 4; i++) {
    const [there, back] = [steps[i][1], steps[8 - i][1]];
    assert.deepEqual(Object.keys(there).sort(), Object.keys(back).sort());
    for (const key of Object.keys(there)) assert.equal(there[key], -back[key], `${mono} ${i} ${key}`);
  }
  for (const [name] of steps) if (name) for (const lang of ['zh', 'en', 'ja']) assert.ok(studioText[lang][name], `${lang} ${name}`);
}
assert.deepEqual(ringChanges({ coreTint: 95 }, { coreTint: 14 }), { coreTint: 100 }, 'never beyond the slider');
assert.deepEqual(ringChanges({}, { coreExposure: 9 }), { coreExposure: 9 });

// ---- on the page ----
const dom = createDom();
const contexts = new WeakMap();
dom.Element.prototype.getContext = function () {
  if (!contexts.has(this)) contexts.set(this, { drawn: [], putImageData(image) { this.drawn.push(image); } });
  return contexts.get(this);
};
Object.defineProperty(dom.Element.prototype, 'offsetParent', { get() { return this.hidden ? null : this.parentElement; } });
Object.defineProperty(dom.Element.prototype, 'lastChild', { get() { return this.children.at(-1) || null; } });
const restore = dom.install({ requestIdleCallback: run => setTimeout(run, 0), IntersectionObserver: undefined });
const look = (model, hidden) => dom.make('button', { 'data-model': model, hidden }, dom.make('span', { class: 'studio-look-swatch' }));
const looks = dom.make('div', { class: 'studio-looks' }, look('print', false), look('print-warm', false), look('print-cine', true));
const section = dom.make('section', { id: 'studioRing' }, dom.make('div', { id: 'ringAround' }), dom.make('button', { id: 'ringAuto' }));
dom.document.body.append(section, looks);
const f = { state: { coreExposure: 0, coreTint: 0 }, mono: false, ready: true, made: [], chosen: [], key: 'a', lang: 'en', slow: null };
const prints = {
  ready: () => f.ready,
  print: async changes => { f.made.push(changes); if (f.slow) await f.slow; return { width: 240, height: 160, changes }; },
};
const ring = mountRingAround({ state: f.state, prints, monochrome: () => f.mono, language: () => f.lang, choose: (changes, id) => f.chosen.push([id, changes]), signature: () => f.key });
const cells = dom.document.getElementById('ringAround').children;
assert.equal(cells.length, 9);
assert.equal(cells[4].disabled, true, 'the middle is what there is already');

ring.refresh();
await wait(200);
assert.equal(section.hidden, false);
assert.equal(f.made.length, 9 + 2, 'nine prints and the looks in sight');
assert.deepEqual(f.made.slice(0, 3), [{}, { coreColorModel: 'print' }, { coreColorModel: 'print-warm' }], 'the photo first, then the looks');
assert.deepEqual([cells[1].getAttribute('aria-label'), cells[1].lastChild.textContent], ['Lighter', 'Lighter']);
assert.equal(dom.document.getElementById('ringAuto').hidden, true, 'nothing to take back');
ring.refresh();
await wait(200);
assert.equal(f.made.length, 11, 'nothing changed, nothing is printed again');

// Pressing one makes its changes to the photo.
cells[5].click();
cells[4].click();
assert.deepEqual(f.chosen, [['ringAround', { coreTint: 14 }]]);
f.state.coreTint = 14; f.key = 'b';
ring.refresh();
await wait(200);
assert.equal(f.made.length, 22);
assert.deepEqual(f.made.at(-1), { coreTemperature: -14 }, 'the others go on from there, each its own way');
assert.ok(f.made.some(changes => changes.coreTint === 28));
assert.equal(dom.document.getElementById('ringAuto').hidden, false);
dom.document.getElementById('ringAuto').click();
assert.deepEqual(f.chosen.at(-1), ['ringAuto', { coreExposure: 0, coreTemperature: 0, coreTint: 0, coreContrast: 0 }]);

// Without colour the ring is about light and contrast; corners are named for the ear only.
f.mono = true; f.key = 'c'; f.lang = 'zh';
ring.refresh();
await wait(200);
assert.equal(cells[0].lastChild.textContent, '');
assert.equal(cells[0].getAttribute('aria-label'), `${studioText.zh.ringLighter}、${studioText.zh.ringSoft}`);

// A drag stops it at once; a closed roll too.
const before = f.made.length;
f.key = 'd';
let go;
f.slow = new Promise(resolve => { go = resolve; });
ring.refresh();
await wait(150);
assert.equal(f.made.length, before + 1);
ring.pause();
go(); f.slow = null;
await wait(60);
assert.equal(f.made.length, before + 1, 'the print under way is the last');
f.ready = false;
ring.refresh();
await wait(150);
assert.equal(section.hidden, true);
assert.equal(f.made.length, before + 1);
restore();
console.log('ringAround: opposite steps, prints in order of need, one step per press, stops for a drag');
