import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { mountDropImport, readEntries } from './dropImport.js';

// What a browser gives for a dropped folder: entries, a hundred at a time.
const entry = name => ({ name, isFile: true, isDirectory: false, file: done => done({ name }) });
const folder = (name, children) => ({
  name, isFile: false, isDirectory: true,
  createReader() {
    let at = 0;
    return { readEntries: done => { done(children.slice(at, at += 100)); } };
  },
});

{
  const many = Array.from({ length: 230 }, (_, i) => entry(`${230 - i}.dng`));
  const found = [];
  const files = await readEntries([folder('roll', [...many, folder('b', [entry('x.dng')]), entry('.DS_Store'), folder('__MACOSX', [entry('y.dng')])]), entry('z.dng')], count => found.push(count));
  assert.equal(files.length, 232, 'every file under it, without the system\'s own');
  assert.deepEqual([files[0].name, files[1].name, files[9].name, files[229].name], ['1.dng', '2.dng', '10.dng', '230.dng'], 'in the order of the numbers');
  assert.deepEqual(files.slice(-2).map(file => file.name), ['x.dng', 'z.dng']);
  assert.equal(found.at(-1), 232);
  assert.deepEqual(await readEntries([{ name: 'gone', isFile: true, file: (_, failed) => failed() }]), [], 'a file that is gone is left out');
}

const dom = createDom();
const restore = dom.install();
const f = { locked: false, joining: false, taken: [], notices: [], warmed: 0 };
const sheet = { element: dom.make('div', { hidden: true }), title: dom.make('b'), note: dom.make('p') };
mountDropImport({
  sheet, joining: () => f.joining, locked: () => f.locked,
  text: (key, values) => (values ? `${key} ${values.count}` : key),
  opens: file => /\.(dng|ncproj)$/.test(file.name), take: files => f.taken.push(files.map(file => file.name)),
  notice: message => f.notices.push(message), warm: () => { f.warmed++; },
});
const send = (type, { names = [], entries = null, relatedTarget = null } = {}) => {
  const event = { type, defaultPrevented: false, relatedTarget, preventDefault() { this.defaultPrevented = true; }, stopped: false,
    dataTransfer: { types: ['Files'], files: names.map(name => ({ name })), items: (entries || names.map(entry)).map(item => ({ webkitGetAsEntry: () => item })) } };
  dom.window.run(event, false);
  return event;
};

// Held over the window: a sheet says what letting go will do; decoders load meanwhile.
send('dragenter');
assert.deepEqual([sheet.element.hidden, sheet.title.textContent, f.warmed], [false, 'dropOpen', 1]);
send('dragenter');
assert.equal(f.warmed, 1);
assert.equal(send('dragover').dataTransfer.dropEffect, 'copy');
send('dragleave', { relatedTarget: dom.document.body });
assert.equal(sheet.element.hidden, false, 'still over the window');
send('dragleave');
assert.equal(sheet.element.hidden, true);

// Let go: the photos among the files, and a word when there are none.
send('dragenter');
assert.equal(send('drop', { names: ['a.dng', 'notes.txt', 'roll.ncproj'] }).defaultPrevented, true);
assert.deepEqual([f.taken, sheet.element.hidden], [[['a.dng', 'roll.ncproj']], true]);
send('drop', { names: ['notes.txt'] });
assert.deepEqual([f.taken.length, f.notices], [1, ['dropEmpty']]);

// A folder, while a roll is open.
f.joining = true;
send('dragenter');
assert.equal(sheet.title.textContent, 'dropAdd');
send('drop', { entries: [folder('roll', [entry('2.dng'), entry('1.dng')])] });
assert.equal(sheet.note.textContent, 'dropReading 0', 'it says that it reads');
await new Promise(resolve => setTimeout(resolve, 5));
assert.deepEqual([f.taken.at(-1), sheet.element.hidden], [['1.dng', '2.dng'], true]);

// An export owns the roll: the sheet refuses, and so does the drop.
f.locked = true;
send('dragenter');
assert.deepEqual([sheet.title.textContent, sheet.element.hasAttribute('data-refused'), f.warmed], ['dropBusy', true, 3]);
assert.equal(send('dragover').dataTransfer.dropEffect, 'none');
send('drop', { names: ['a.dng'] });
assert.deepEqual([f.taken.length, f.notices.at(-1)], [2, 'dropBusy']);

// Text or a link is not a photo, but it must not take the page away either.
f.locked = false;
const text = { type: 'drop', dataTransfer: { types: ['text/plain'], files: [], items: [] }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
dom.window.run(text, false);
assert.deepEqual([text.defaultPrevented, f.taken.length], [true, 2]);
restore();
console.log('dropImport: files and folders anywhere in the window, what the sheet says, refusals');
