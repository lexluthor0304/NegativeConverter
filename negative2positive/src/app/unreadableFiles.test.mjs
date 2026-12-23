import assert from 'node:assert/strict';
import { createUnreadableFiles, whyUnreadable } from './unreadableFiles.js';

const roll = names => names.map(name => ({ file: { name }, status: 'pending', error: null }));
function desk(items) {
  const said = [], timers = new Map();
  let next = 0, drawn = 0;
  const files = createUnreadableFiles({
    queue: () => items, refresh: () => { drawn++; }, tell: found => said.push(found.map(item => item.file.name).join(' ')),
    later: run => { timers.set(++next, run); return next; }, cancel: timer => timers.delete(timer),
  });
  return { files, said, drawn: () => drawn, waiting: () => timers.size, pass: () => { for (const [timer, run] of [...timers]) { timers.delete(timer); run(); } } };
}

// Those that turn up while a roll is read are told of together, once it is quiet.
{
  const items = roll(['a.jpg', 'b.nef', 'c.tif', 'd.jpg']), f = desk(items);
  f.files.add(items[1], 'broken'); f.files.add(items[3], 'broken');
  assert.deepEqual([items[1].status, items[1].error, f.drawn(), f.waiting(), f.said], ['error', 'broken', 2, 1, []]);
  f.pass();
  assert.deepEqual(f.said, ['b.nef d.jpg']);
  // A second decoder that fails on the same file says nothing new.
  f.files.add(items[3], 'broken');
  assert.deepEqual([f.drawn(), f.waiting()], [2, 0]);
  // A later one: all of those still in the roll, not one after the other.
  items.splice(1, 1);
  f.files.add(items[0], 'broken'); f.pass();
  assert.deepEqual(f.said.at(-1), 'a.jpg d.jpg');
}
// A photo that was pressed is spoken of at once, and alone.
{
  const items = roll(['a.jpg', 'b.jpg']), f = desk(items);
  f.files.add(items[0], 'broken'); f.pass();
  f.files.add(items[1], 'broken', { asked: true });
  assert.deepEqual(f.said, ['a.jpg', 'b.jpg']);
  f.files.add(items[1], 'broken', { asked: true });
  assert.equal(f.said.length, 3, 'every time it is pressed');
}
// One that opens after all is a photo like the others; one with an error of another kind stays as it is.
{
  const items = roll(['a.jpg', 'b.jpg']), f = desk(items);
  f.files.add(items[0], 'broken');
  f.files.clear(items[0]);
  assert.deepEqual([items[0].status, items[0].error, items[0].unreadable], ['pending', null, null]);
  f.pass();
  assert.deepEqual(f.said, [], 'nothing is said of it any more');
  Object.assign(items[1], { status: 'error', error: 'The disk is full.' });
  f.files.clear(items[1]);
  assert.equal(items[1].error, 'The disk is full.');
}
// Why, in words of the interface.
assert.equal(whyUnreadable({ code: 'IMAGE_TOO_LARGE' })[0], 'imageTooLarge');
assert.equal(whyUnreadable({ code: 'TIFF_UNSUPPORTED_PHOTOMETRIC' })[0], 'rawDecodeGarbled');
assert.equal(whyUnreadable(new Error('no'), { rawRefused: true })[0], 'rawUnsupported');
assert.equal(whyUnreadable({ code: 'IMAGE_DECODE_FAILED' }, { rawRefused: true })[0], 'loadError');
assert.equal(whyUnreadable(undefined)[0], 'loadError');
console.log('unreadableFiles: told of together, a pressed one alone, one that opens after all, reasons');
