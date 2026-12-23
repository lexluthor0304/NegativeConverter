import assert from 'node:assert/strict';
import { createEditScope } from './editScope.js';

function roll(count = 5, open = 0) {
  const state = { picking: false, fileQueue: Array.from({ length: count }, (_, i) => ({ id: i + 1, selected: true })) };
  const f = { state, open: state.fileQueue[open], changes: 0 };
  f.scope = createEditScope({ state, current: () => f.open, onChange: () => { f.changes++; } });
  f.taken = () => state.fileQueue.filter(item => item.selected).map(item => item.id);
  f.photo = id => state.fileQueue.find(item => item.id === id);
  return f;
}

// Nothing selected: an edit is for the open photo, an export for the roll.
{
  const f = roll();
  assert.deepEqual([f.scope.active, f.scope.whole, f.scope.count, f.scope.available, f.scope.others()], [false, false, 1, 5, []]);
  assert.deepEqual(f.taken(), [1, 2, 3, 4, 5], 'every photo counts as taken');
}

// A selection holds the open photo and at least one more.
{
  const f = roll(5, 1);
  f.scope.toggle(f.photo(4));
  assert.deepEqual([f.scope.active, f.scope.count, f.taken()], [true, 2, [2, 4]], 'the open photo comes with the one pressed');
  assert.deepEqual(f.scope.others().map(item => item.id), [4]);
  f.scope.toggle(f.open);
  assert.deepEqual(f.taken(), [2, 4], 'the open photo cannot be taken out');
  f.scope.extend([f.photo(4), f.photo(5)]);
  assert.deepEqual(f.taken(), [2, 4, 5]);
  f.scope.toggle(f.photo(4));
  f.scope.toggle(f.photo(5));
  assert.deepEqual([f.scope.active, f.taken()], [false, [1, 2, 3, 4, 5]], 'with nobody else in it there is no selection');
  f.scope.toggle(f.open);
  assert.equal(f.scope.active, false, 'nor is one photo a selection');
}

// A selection made from a photo that was left out brings it back; those between stay out.
{
  const f = roll();
  f.scope.leaveOut([f.photo(1), f.photo(2)]);
  assert.deepEqual([f.scope.available, f.taken()], [3, [3, 4, 5]]);
  f.scope.toggle(f.photo(4));
  assert.deepEqual([f.scope.active, f.taken()], [true, [1, 4]]);
  f.scope.leaveOut([f.photo(1)]);
  f.scope.clear();
  f.scope.extend([f.photo(2), f.photo(3)]);
  assert.deepEqual(f.taken(), [1, 3]);
}

// The whole roll, one press away and back.
{
  const f = roll();
  f.scope.all();
  assert.deepEqual([f.scope.active, f.scope.whole, f.scope.count, f.scope.others().length], [true, true, 5, 4]);
  f.scope.clear();
  assert.deepEqual([f.scope.active, f.scope.count], [false, 1]);
  assert.equal(f.changes, 2, 'each is told once');
  const alone = roll(1);
  alone.scope.all();
  assert.equal(alone.scope.active, false, 'one photo is no roll');
}

// Another photo opened: inside the selection it goes on, outside it ends.
{
  const f = roll();
  f.scope.extend([f.photo(2), f.photo(3)]);
  f.open = f.photo(3);
  f.scope.opened(f.open);
  assert.deepEqual([f.scope.active, f.scope.others().map(item => item.id)], [true, [1, 2]]);
  f.open = f.photo(5);
  f.scope.opened(f.open);
  assert.equal(f.scope.active, false);
}

// A photo left out of the roll is in no edit and no export, and comes back when it is pressed.
{
  const f = roll();
  f.scope.all();
  f.scope.leaveOut([f.photo(2), f.photo(3)]);
  assert.deepEqual([f.scope.whole, f.scope.available, f.taken()], [true, 3, [1, 4, 5]], 'the rest is the whole roll');
  f.scope.toggle(f.photo(2));
  assert.deepEqual([f.photo(2).leftOut, f.taken(), f.scope.whole], [false, [1, 2, 4, 5], true]);
  f.scope.clear();
  assert.deepEqual(f.taken(), [1, 2, 4, 5]);
  f.scope.leaveOut([f.photo(3)], false);
  assert.deepEqual([f.scope.active, f.taken()], [false, [1, 2, 3, 4, 5]]);
}

// Photos that arrive join only a selection of the whole roll.
{
  const add = (f, id) => { const item = { id, selected: true }; f.state.fileQueue.push(item); f.scope.settle([item]); };
  const whole = roll(3);
  whole.scope.all();
  add(whole, 4);
  assert.deepEqual([whole.scope.whole, whole.scope.count], [true, 4]);
  const some = roll(3);
  some.scope.extend([some.photo(2)]);
  add(some, 4);
  assert.deepEqual([some.scope.whole, some.taken()], [false, [1, 2]]);
  // And one that goes leaves the others selected, or nobody.
  some.state.fileQueue.splice(1, 1);
  some.scope.settle();
  assert.equal(some.scope.active, false);
}
console.log('editScope: the open photo, a selection or the whole roll; left-out photos, photos that come and go');
