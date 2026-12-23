// Standalone Node test for rollProject.js - run with:
// node negative2positive/src/app/rollProject.test.mjs

import assert from 'node:assert/strict';
import {
  PROJECT_VERSION, buildRollProject, serializeRollProject, parseRollProject, migrateRollProject,
  matchProjectFiles, hashFileForProject, projectFileName, isProjectFileName,
  THUMB_RENDER_VERSION, isProjectThumbnail, projectThumbnailContext, restorableProjectThumbnail
} from './rollProject.js';

const settingsA = { coreExposure: 12, curves: { r: Uint8Array.from({ length: 256 }, (_, i) => i), g: null, b: null }, frameMetadata: { frameNumber: '3', notes: '' }, localExposure: { strokes: [{ x: 0.2, y: 0.3, r: 0.1, stops: 0.5 }] } };
const files = [
  { name: 'DSC_0001.NEF', size: 30_000_000, lastModified: 1000, hash: 'aaa', settings: settingsA, selected: true },
  { name: 'DSC_0002.NEF', size: 30_000_001, lastModified: 1001, hash: 'bbb', settings: null, studioColors: { coreContrast: 5 }, waiting: { wbR: 1.2, cropRegion: null }, edited: true, selected: false }
];

// Round trip: build, serialise, parse; typed arrays become arrays, everything else is intact.
{
  const project = buildRollProject({ files, rollMetadata: { stock: 'Portra 400', iso: '400' }, lensCorrection: { enabled: false } });
  assert.equal(project.version, PROJECT_VERSION);
  const text = serializeRollProject(project);
  const back = parseRollProject(text);
  assert.equal(back.files.length, 2);
  assert.deepEqual(back.roll.metadata, { stock: 'Portra 400', iso: '400' });
  assert.equal(back.files[0].settings.coreExposure, 12);
  assert.equal(back.files[0].settings.curves.r.length, 256);
  assert.equal(back.files[0].settings.curves.r[200], 200, 'the LUT survives as a plain array');
  assert.deepEqual(back.files[0].settings.localExposure.strokes[0], { x: 0.2, y: 0.3, r: 0.1, stops: 0.5 });
  assert.equal(back.files[1].selected, false);
  assert.deepEqual(back.files[1].studioColors, { coreContrast: 5 });
  assert.deepEqual(back.files[1].waiting, { wbR: 1.2, cropRegion: null }, 'edits made before the photo had a recipe');
  assert.deepEqual(back.files.map((f) => f.edited), [undefined, true]);
  assert.equal(buildRollProject({ files: [{ name: 'a.png', settings: {}, waiting: { wbR: 2 } }] }).files[0].waiting, undefined, 'a recipe already holds them');
  assert.deepEqual(back.files.map((f) => f.order), [0, 1]);
  // Order is restored even when the entries are shuffled on disk.
  const shuffled = JSON.parse(text); shuffled.files.reverse();
  assert.deepEqual(parseRollProject(JSON.stringify(shuffled)).files.map((f) => f.name), ['DSC_0001.NEF', 'DSC_0002.NEF']);
}

// Malformed input and newer versions fail with a reason, never silently.
{
  assert.throws(() => parseRollProject('{'), /not-json/);
  assert.throws(() => parseRollProject('[]'), /not-a-project/);
  assert.throws(() => parseRollProject('{"kind":"something-else","files":[]}'), /not-a-project/);
  assert.throws(() => parseRollProject(JSON.stringify({ kind: 'neoanaloglab-roll', version: PROJECT_VERSION + 1, files: [] })), /newer-version/);
  const parsed = parseRollProject(JSON.stringify({ kind: 'neoanaloglab-roll', version: 1, files: [{ name: 'a.png', size: 1 }, null, { size: 2 }] }));
  assert.equal(parsed.files.length, 1, 'entries without a name are dropped');
}

// The unversioned prototype layout migrates to version 1.
{
  const legacy = { frames: [{ name: 'x.png', size: 3, settings: { coreExposure: 2 } }], metadata: { stock: 'HP5' }, rollReference: { enabled: false } };
  const migrated = migrateRollProject(legacy);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.files[0].name, 'x.png');
  assert.equal(migrated.files[0].selected, true);
  assert.deepEqual(migrated.roll.metadata, { stock: 'HP5' });
  const parsed = parseRollProject(JSON.stringify(legacy));
  assert.equal(parsed.version, PROJECT_VERSION);
}

// Matching: hash first, then name + size, then name alone as "changed"; the rest is missing or extra.
{
  const project = buildRollProject({ files: [
    { name: 'a.nef', size: 10, hash: 'h-a' }, { name: 'b.nef', size: 20, hash: 'h-b' }, { name: 'c.nef', size: 30, hash: 'h-c' }, { name: 'd.nef', size: 40, hash: '' }
  ] });
  const renamedA = { name: 'renamed.nef', size: 10 };
  const sameB = { name: 'b.nef', size: 20 };
  const editedC = { name: 'c.nef', size: 31 };
  const plainD = { name: 'd.nef', size: 40 };
  const stranger = { name: 'z.nef', size: 1 };
  const hashes = new Map([[renamedA, 'h-a'], [sameB, 'h-b'], [editedC, 'h-c-changed'], [plainD, ''], [stranger, 'zzz']]);
  const result = matchProjectFiles(project, [renamedA, sameB, editedC, plainD, stranger], hashes);
  assert.deepEqual(result.matched.map((m) => [m.entry.name, m.file.name]), [['a.nef', 'renamed.nef'], ['b.nef', 'b.nef'], ['d.nef', 'd.nef']]);
  assert.deepEqual(result.changed.map((m) => m.entry.name), ['c.nef'], 'same name but different content is reported as changed');
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.extra.map((f) => f.name), ['z.nef']);
  const partial = matchProjectFiles(project, [sameB], hashes);
  assert.deepEqual(partial.missing.map((e) => e.name), ['a.nef', 'c.nef', 'd.nef']);
}

// Hashing covers the first megabyte plus the size, so a size change alone changes the hash.
{
  const file = new File([new Uint8Array(2000).fill(1)], 'x.bin');
  const longer = new File([new Uint8Array(2001).fill(1)], 'x.bin');
  const h1 = await hashFileForProject(file); const h2 = await hashFileForProject(file); const h3 = await hashFileForProject(longer);
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(projectFileName({ rollName: 'Roll 12 / test' }), 'Roll-12-test.ncroll.json');
  assert.equal(projectFileName({}), 'roll.ncroll.json');
  assert.equal(isProjectFileName('Roll-12.ncroll.json'), true);
  for (const copy of ['roll.ncroll (1).json', 'roll.ncroll(1).json', 'roll.ncroll-2.json', 'roll.ncroll copy.json']) assert.equal(isProjectFileName(copy), true, copy);
  for (const other of ['photo.json', 'ncroll.json', 'roll.ncrolls.json', 'roll.ncroll.json.tif']) assert.equal(isProjectFileName(other), false, other);
}

// Light-table tiles in the project (#247 part 5): JPEG data URLs with the
// context they were rendered under; the version stays 1, older files and
// readers do without them.
{
  const jpeg = n => 'data:image/jpeg;base64,' + Buffer.alloc(n, 7).toString('base64');
  const context = projectThumbnailContext({ dust: [false, 3, 40, false], flatFieldId: null, autoWhiteBalance: false });
  assert.equal(context.renderVersion, THUMB_RENDER_VERSION);
  const project = buildRollProject({ files: [
    { name: 'a.nef', size: 1, settings: settingsA, thumbnail: jpeg(4000), thumbnailContext: context },
    { name: 'b.nef', size: 2, settings: settingsA },
    { name: 'c.nef', size: 3, thumbnail: 'https://example.com/tile.jpg', thumbnailContext: context },
    { name: 'd.nef', size: 4, thumbnail: 'data:image/svg+xml;base64,PHN2Zz4=', thumbnailContext: context },
    { name: 'e.nef', size: 5, thumbnail: jpeg(100_000), thumbnailContext: context },
    { name: 'f.nef', size: 6, thumbnail: jpeg(100) }
  ] });
  assert.equal(project.version, 1);
  assert.deepEqual(project.files.map(entry => Boolean(entry.thumbnail)), [true, false, false, false, false, false],
    'only a tile-sized JPEG data URL with its context is written');
  const back = parseRollProject(serializeRollProject(project));
  assert.equal(back.files[0].thumbnail, jpeg(4000));
  assert.deepEqual(back.files[0].thumbnailContext, context);
  // Restored only under the same render version, dust, flat field and white balance.
  assert.equal(restorableProjectThumbnail(back.files[0], context), jpeg(4000));
  assert.equal(restorableProjectThumbnail(back.files[1], context), null, 'no tile saved');
  for (const current of [
    { ...context, renderVersion: THUMB_RENDER_VERSION + 1 },
    { ...context, dust: [true, 3, 40, false] },
    { ...context, dust: [false, 4, 40, false] },
    { ...context, flatFieldId: 'ff-1' },
    { ...context, autoWhiteBalance: true }
  ]) assert.equal(restorableProjectThumbnail(back.files[0], current), null, JSON.stringify(current));
  const older = { ...back.files[0], thumbnailContext: { ...context, renderVersion: THUMB_RENDER_VERSION - 1 } };
  assert.equal(restorableProjectThumbnail(older, context), null, 'saved by another render version');
  assert.equal(restorableProjectThumbnail({ ...back.files[0], thumbnail: 'https://example.com/x.jpg' }, context), null);
  // A project written before #247 parses and restores nothing.
  const legacy = parseRollProject(JSON.stringify({ kind: 'neoanaloglab-roll', version: 1, files: [{ name: 'a.nef', size: 1, settings: {} }] }));
  assert.equal(restorableProjectThumbnail(legacy.files[0], context), null);
  assert.equal(isProjectThumbnail(jpeg(4000)), true);
  assert.equal(isProjectThumbnail(jpeg(4000) + '"'), false);
  // A 116-frame roll of 40 KB tiles grows the file by less than 5 MB.
  const frames = Array.from({ length: 116 }, (_, i) => ({ name: `f${i}.dng`, size: i, settings: settingsA }));
  const plain = serializeRollProject(buildRollProject({ files: frames })).length;
  const withTiles = serializeRollProject(buildRollProject({ files: frames.map(frame => ({ ...frame,
    thumbnail: jpeg(30_000), thumbnailContext: context })) })).length;
  assert.ok(withTiles - plain < 5_000_000, `116 tiles add ${withTiles - plain} bytes`);
}

// The flat-field maps the recipes name travel with the roll, packed
// (flatField.js): the block is optional, so a project without maps reads as
// it always did and the version stays 1.
{
  const { packFlatFieldMap, unpackFlatFieldMap } = await import('../pipeline/flatField.js');
  const gains = new Float32Array(64 * 64 * 3);
  for (let i = 0; i < 64 * 64; i++) gains.fill(1 + (i % 64) / 90 + Math.floor(i / 64) / 300, i * 3, i * 3 + 3);
  const map = { id: 'flat-roll-abc-0', source: 'L1000001.DNG – L1000006.DNG', width: 64, height: 64, gains, transfer: 'rec709', stats: { roll: true, frames: 6, measured: true, cornerFalloff: 0.3 } };
  const frames = [
    { name: 'L1000001.DNG', size: 1, hash: 'a', settings: { flatFieldId: 'flat-roll-abc-0' } },
    { name: 'L1000002.DNG', size: 2, hash: 'b', settings: { flatFieldId: 'off:flat-roll-abc-0' } }
  ];
  const project = buildRollProject({ files: frames, flatFields: [packFlatFieldMap(map)] });
  assert.equal(project.version, PROJECT_VERSION);
  const text = serializeRollProject(project);
  const back = parseRollProject(text);
  assert.equal(back.roll.flatFields.length, 1);
  const restored = unpackFlatFieldMap(back.roll.flatFields[0]);
  assert.deepEqual(restored.gains, gains, 'the gains come back bit for bit');
  assert.equal(restored.id, 'flat-roll-abc-0');
  assert.equal(restored.transfer, 'rec709');
  assert.equal(restored.stats.roll, true);
  assert.equal(back.files[0].settings.flatFieldId, 'flat-roll-abc-0');
  assert.equal(back.files[1].settings.flatFieldId, 'off:flat-roll-abc-0', 'a switched-off field keeps its name');
  // One map of a roll adds about 22 KiB of text, not the 190 KiB of a number list.
  const plain = serializeRollProject(buildRollProject({ files: frames })).length;
  assert.ok(text.length - plain < 24 * 1024, `one map adds ${text.length - plain} bytes`);

  assert.equal('flatFields' in buildRollProject({ files: frames }).roll, false, 'no maps, no block');
  assert.equal('flatFields' in buildRollProject({ files: frames, flatFields: [] }).roll, false);
  assert.equal(parseRollProject(serializeRollProject(buildRollProject({ files: frames }))).roll.flatFields, undefined);
}

// The colour correction switched on for the whole roll travels with it, so a
// photo added to the reopened roll starts corrected. Optional as the maps
// are: only `true` is written, and a project without it (every older one)
// reads as a roll without the choice. Each file keeps its own switch.
{
  const frames = [
    { name: 'a.dng', size: 1, hash: 'a', settings: { expiredEnabled: true } },
    { name: 'b.dng', size: 2, hash: 'b', settings: { expiredEnabled: false } },
    { name: 'c.dng', size: 3, hash: 'c', studioColors: { expiredEnabled: true } }
  ];
  const project = buildRollProject({ files: frames, colorCorrection: true });
  assert.equal(project.version, PROJECT_VERSION);
  const back = parseRollProject(serializeRollProject(project));
  assert.equal(back.roll.colorCorrection, true);
  assert.deepEqual(back.files.map(file => file.settings ? file.settings.expiredEnabled : file.studioColors.expiredEnabled), [true, false, true],
    'a photo switched off in a corrected roll stays off');
  for (const off of [{}, { colorCorrection: false }, { colorCorrection: 'yes' }, { colorCorrection: 1 }]) {
    assert.equal('colorCorrection' in buildRollProject({ files: frames, ...off }).roll, false, `not written for ${JSON.stringify(off)}`);
  }
  assert.equal(parseRollProject(serializeRollProject(buildRollProject({ files: frames }))).roll.colorCorrection, undefined);
}

console.log('rollProject.test.mjs passed');
