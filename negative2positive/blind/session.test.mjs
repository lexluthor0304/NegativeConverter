import assert from 'node:assert/strict';
import { fromFiles, startSession, shuffle, identicalOutputs, report, exportCsv } from './session.js';

const bag = [1, 2, 3, 4], permutations = new Set();
for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 2; k++) {
  const choices = [i, j, k];
  permutations.add(shuffle(bag, bound => {
    const choice = choices.shift();
    assert.ok(choice < bound);
    return choice;
  }).join(''));
}
assert.equal(permutations.size, 24);
assert.deepEqual(bag, [1, 2, 3, 4]);

const file = path => ({ webkitRelativePath: path, name: path.split('/').pop() });
const files = ['roll/A/12.jpg', 'roll/B/12.TIFF', 'roll/A/3.png', 'roll/B/3.webp', 'roll/.DS_Store'].map(file);
const groups = fromFiles(files, true);
assert.deepEqual(groups.map(g => g.id), ['3', '12']);
assert.throws(() => fromFiles([files[0]], false));
assert.throws(() => fromFiles(files.slice(1), true));
assert.throws(() => fromFiles([...files, file('roll/B/12.jpg')], true));
assert.throws(() => fromFiles([files[0], file('X/12.jpg')]));
const scenes = startSession([...groups, { ...groups[0], type: 'synthetic' }], () => 0);
assert.throws(() => report(scenes));
scenes[0].vote = 0;
scenes[0].note = '=cmd,"a"';
scenes[1].vote = 'tie';
scenes[2].vote = 'skip';
const results = report(scenes);
assert.equal(results.frames[0].candidates[0].name, 'B');
assert.equal(results.summary.length, 4);
assert.deepEqual(results.summary.find(s => s.name === 'B' && s.type === 'local'),
  { type: 'local', name: 'B', win: 1, loss: 0, tie: 1, skip: 0 });
assert.equal(results.summary.filter(r => r.type === 'synthetic' && r.skip === 1).length, 2);
assert.ok(!JSON.stringify(results).includes('webkitRelativePath'));
assert.ok(exportCsv(results).includes(`"'=cmd,""a"""`));
assert.equal(exportCsv(results).split('\r\n').length, 8);
const samePair = [{ name: 'v1', geometry: { width: 600, height: 400 } },
  { name: 'v2', geometry: { width: 512, height: 400 } }];
const separate = startSession([{ id: '01', type: 'studio', entries: samePair },
  { id: '02', type: 'framing', entries: samePair }], () => 0);
separate[0].vote = 0;
separate[1].vote = 1;
const evidence = report(separate);
assert.equal(evidence.frames[1].reason, '自动取景');
assert.equal(evidence.frames[1].candidates[0].geometry.width, 512);
assert.equal(evidence.summary.length, 4);
assert.equal(evidence.summary.find(r => r.type === 'studio' && r.name === 'v1').win, 0);
assert.equal(evidence.summary.find(r => r.type === 'framing' && r.name === 'v1').win, 1);
assert.match(exportCsv(evidence), /"framing".*"自动取景"/);
const block = new Uint8Array(512 * 1024);
const pair = last => [{ file: new Blob([block, 'A']) }, { file: new Blob([block, last]) }];
assert.equal(await identicalOutputs(pair('A')), true);
assert.equal(await identicalOutputs(pair('B')), false);
assert.equal(await identicalOutputs(pair('longer')), false);
assert.equal(await identicalOutputs([{ sha256: 'a' }, { sha256: 'a' }, { sha256: 'b' }]), false);
assert.equal(await identicalOutputs([{ sha256: 'a' }, { sha256: 'a' }]), true);
separate[0].identical = true;
const checked = report(separate);
assert.equal(checked.summary.length, 2);
assert.equal(checked.frames[0].candidates[0].result, 'win');
assert.ok(checked.summary.every(row => row.type === 'framing'));
assert.match(exportCsv(checked), /"identical_files".*\r\n.*"true"/);
console.log('Blind sessions: pairing, independent shuffles, disclosure, separate evidence and CSV safety passed');
