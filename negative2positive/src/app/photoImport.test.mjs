import assert from 'node:assert/strict';
import { createPhotoImport } from './photoImport.js';

function desk({ queue = [], open = null, switching = null, locked = false, pending = null } = {}) {
  const calls = [];
  const state = { fileQueue: queue.map(name => ({ file: { name } })), originalImageData: open, photoSwitchTarget: switching };
  let project = pending;
  const photos = createPhotoImport({
    state, locked: () => locked,
    begin: () => { calls.push('begin'); state.fileQueue = []; state.originalImageData = null; },
    add: files => { const items = files.map(file => ({ file })); state.fileQueue.push(...items); calls.push(`add ${files.map(file => file.name)}`); return items; },
    firstItem: () => state.fileQueue.at(-1),
    open: item => calls.push(`open ${item.file.name}`),
    openProject: file => { calls.push(`project ${file.name}`); },
    recall: files => { calls.push(`recall ${files.length}`); },
    pendingProject: () => project, applyProject: () => { calls.push('apply'); project = null; },
    announce: (added, files) => calls.push(`announce ${added.length} of ${files.length}`),
  });
  return { calls, state, take: (...names) => photos.take(names.map(name => ({ name }))) };
}

// Nothing open: a new roll, whose first photo in the list's order opens.
{
  const f = desk();
  assert.equal(f.take('b.dng', 'a.dng').length, 2);
  assert.deepEqual(f.calls, ['begin', 'recall 2', 'add b.dng,a.dng', 'open a.dng']);
}
// A roll open: they join it, and the photo on screen stays.
{
  const f = desk({ queue: ['a.dng'], open: {} });
  f.take('b.dng', 'c.dng');
  assert.deepEqual(f.calls, ['add b.dng,c.dng', 'announce 2 of 2']);
  assert.equal(f.state.fileQueue.length, 3);
}
// Also while the first photo is still opening; a roll with nothing on screen opens a new one.
{
  const f = desk({ queue: ['a.dng'], switching: {} });
  f.take('b.dng');
  assert.deepEqual(f.calls, ['add b.dng', 'announce 1 of 1']);
  const empty = desk({ queue: ['broken.dng'] });
  empty.take('b.dng');
  assert.deepEqual(empty.calls, ['add b.dng', 'open b.dng']);
}
// A project by itself is for the photos that are open; with originals it brings its own roll.
{
  const f = desk({ queue: ['a.dng'], open: {} });
  assert.deepEqual(f.take('roll.ncroll.json'), []);
  assert.deepEqual(f.calls, ['project roll.ncroll.json']);
  const both = desk({ queue: ['a.dng'], open: {} });
  both.take('roll.ncroll.json', 'x.dng');
  assert.deepEqual(both.calls, ['begin', 'add x.dng', 'project roll.ncroll.json']);
}
// A project that waits for its originals takes them.
{
  const f = desk({ pending: { files: [] } });
  f.take('a.dng');
  assert.deepEqual(f.calls, ['begin', 'recall 1', 'add a.dng', 'apply']);
}
// An export owns the roll.
{
  const f = desk({ queue: ['a.dng'], open: {}, locked: true });
  assert.deepEqual([f.take('b.dng'), f.calls], [[], []]);
}
console.log('photoImport: a new roll, photos that join one, projects with and without their originals');
