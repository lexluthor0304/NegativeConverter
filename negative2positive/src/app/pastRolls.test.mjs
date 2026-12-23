import assert from 'node:assert/strict';
import { createPastRolls } from './pastRolls.js';

const files = (...names) => names.map(name => ({ name, size: name.length * 100 }));
const project = (...names) => ({ files: files(...names).map((entry, index) => ({ ...entry, ...(index ? {} : { edited: true }) })) });

{
  const past = createPastRolls();
  assert.equal(past.latest, null);
  assert.equal(past.holding(files('a.jpg')), null);
  const first = past.keep({ project: project('a.jpg', 'b.jpg', 'c.jpg'), files: files('a.jpg', 'b.jpg', 'c.jpg'), activeIndex: 2 });
  const second = past.keep({ project: project('d.jpg', 'e.jpg') });
  assert.equal(past.latest, second);
  assert.equal(second.files, null);
  assert.equal(past.holding(files('b.jpg', 'c.jpg')), first, 'part of a roll is still that roll');
  assert.equal(past.holding(files('c.jpg', 'new.jpg')), first, 'with as many new photos beside it');
  assert.equal(past.holding(files('c.jpg', 'new.jpg', 'other.jpg')), null, 'but not among more');
  assert.equal(past.holding([{ name: 'a.jpg', size: 1 }]), null, 'another file of the same name is another photo');
  assert.equal(past.holding([]), null);
  past.keep({ project: { files: files('f.jpg', 'g.jpg') } });
  assert.equal(past.holding(files('f.jpg', 'g.jpg')), null, 'photos nobody edited are converted afresh');
  past.forget(first);
  assert.equal(past.holding(files('a.jpg')), null);
  past.clear();
  assert.equal(past.latest, null);
}

{
  // The same photos put away again replace what was kept of them; only the last few rolls stay.
  const past = createPastRolls();
  past.keep({ project: project('a.jpg', 'b.jpg') });
  const again = past.keep({ project: project('b.jpg', 'a.jpg') });
  past.keep({ project: project('c.jpg') });
  assert.equal(past.holding(files('a.jpg')), again);
  for (let i = 0; i < 8; i++) past.keep({ project: project(`roll-${i}.jpg`) });
  assert.equal(past.holding(files('a.jpg')), null);
  assert.ok(past.holding(files('roll-0.jpg')));
}

console.log('pastRolls: ok');
