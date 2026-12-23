import assert from 'node:assert/strict';
import { quantile, scanSampleStep } from '../analysis/scanSelection.js';
import { measureTile, refreshQuality, largeRepair } from './conversionReview.js';
import { frameNeedsReview } from './reviewQueue.js';
import { numericEdit } from './numericEdit.js';
import { parentForCell, virtualPicture, createScanReader } from './scanSources.js';
import { batchMask } from './batchMask.js';
import { applyStrokePatch } from './dustStrokeHistory.js';
import { groupAutomaticRollFrames } from './rollAnalysis.js';

for (const n of [0,1,31,32,33,128,4095,100000]) {
  for (const values of [Array.from({length:n}, (_,i) => (i * 731) % 1024), Array(n).fill(7), Array.from({length:n},(_,i)=>n-i)]) {
    const sorted = Float32Array.from(values).sort();
    for (const q of [0,0.1,0.5,0.97,0.995,1]) {
      assert.equal(quantile(values,q), n ? sorted[Math.floor((n-1)*q)] : NaN);
    }
  }
}
for (const count of [1,6,36,144]) {
  const budget = 96 * 1024 ** 2;
  const step = scanSampleStep(4752,3168,count,budget);
  assert.ok(Math.floor(4752/step)*Math.floor(3168/step)*count*14 <= budget);
}
{
  let value = 0, photo = 0;
  const history = [];
  const edit = numericEdit({ read: () => value, capture: () => value, owner: () => photo, commit: v => history.push(v) });
  edit.begin(2); value=2; edit.begin(20); value=20;
  assert.ok(edit.finish(20));
  edit.begin(20); assert.equal(edit.finish(20),false);
  edit.begin(3); photo++;
  assert.equal(edit.finish(3),false);
  assert.deepEqual(history,[0]);
}

const pixels = f => ({ width: 64, height: 64, data: Uint8ClampedArray.from({ length: 64*64*4 }, (_,i) => i%4===3 ? 255 : f(i>>2,i%4)) });
assert.deepEqual(measureTile(pixels(()=>255)).reasons,['reviewHighlights']);
assert.deepEqual(measureTile(pixels(()=>0)).reasons,['reviewShadows']);
assert.deepEqual(measureTile(pixels((i,c)=>c===2 ? 1 : i%256)).reasons,['reviewBlue']);
// A picture may be dark, bright or of one colour; a print that lost its tone, or carries one
// tint from its shadows to its lights, may not.
{
  const half = (dark, bright) => pixels((i, c) => (i % 2 ? bright : dark)[c]);
  const roll = [...Array(6)].map((_, i) => ({ id: i, importId: 'a', settings: { filmType: 'color' }, thumbnail: 'x', thumbnailKind: 'processed' }));
  const flagged = (...tiles) => {
    roll.forEach((item, i) => { item.qualityWarnings = []; item.quality = { ...measureTile(tiles[i] || half([10, 10, 10], [230, 230, 230])), tile: 'x' }; });
    refreshQuality(roll);
    return roll.map(item => item.qualityWarnings.join());
  };
  const night = pixels((i) => (i % 20 ? 8 : 245)), wall = pixels((i, c) => (i % 4 === 0 ? 12 : i % 4 === 1 ? 240 : [190, 40, 35][c]));
  assert.deepEqual(flagged(night, wall), ['', '', '', '', '', '']);
  const cast = half([60, 20, 14], [250, 190, 170]), murky = half([10, 10, 10], [60, 60, 60]), veiled = half([190, 190, 190], [240, 240, 240]);
  assert.deepEqual(flagged(cast), ['reviewDeviation', '', '', '', '', '']);
  assert.deepEqual(flagged(murky), ['reviewDeviation', '', '', '', '', '']);
  assert.deepEqual(flagged(veiled), ['reviewDeviation', '', '', '', '', '']);
}
assert.equal(largeRepair(new Uint8Array(1000).fill(1,0,15)),true);
assert.deepEqual(measureTile(pixels(()=>100),true).reasons,['reviewRepair']);
const items = [101,100,99,108,200,200].map((v,i) => ({
  id: i, selected:true, importId:i===5?'b':'a', settings:{filmType:'color'},
  thumbnail:'x',thumbnailKind:'processed',quality:{ ...measureTile(pixels(()=>v)),tile:'x' }
}));
assert.equal(groupAutomaticRollFrames(items)[0].length,5);
assert.ok(refreshQuality(items));
assert.deepEqual(frameNeedsReview(items[4]).reasons,['reviewDeviation']);
assert.equal(frameNeedsReview(items[5]).needs,false);
items[4].settings.reviewed=true;
assert.equal(frameNeedsReview(items[4]).needs,false);
items[4].thumbnail='new';
assert.ok(refreshQuality(items));
assert.deepEqual(items[4].qualityWarnings,[]);

{
  const file = new File(['abc'],'renamed.dng');
  const wrong = new File(['def'],'original.dng');
  const hash = 'a'.repeat(64);
  const hint = { virtual:true, parent:{name:'original.dng',size:file.size,hash}, rect:{left:0,top:0,width:64,height:64}, index:1,count:2 };
  const hashes = new Map([[file,hash],[wrong,'b'.repeat(64)]]);
  assert.equal(parentForCell(hint,[],[{file:wrong},{file}],hashes).file,file);
  assert.equal(parentForCell(hint,[],[{file:wrong}],hashes),null);
  const f=virtualPicture(file,hint,null);
  assert.ok(f.size < 512);
  globalThis.ImageData = class { constructor(data,width,height) { Object.assign(this,{data,width,height}); } };
  let calls=0;
  const reader=createScanReader(async parent=>{assert.equal(parent,file);calls++;return pixels(()=>100);});
  const [first,second]=await Promise.all([reader.read(f),reader.read(f)]);
  assert.equal(calls,1);
  assert.deepEqual(first.__image16.data,second.__image16.data);
  assert.notEqual(first.__image16.data.buffer,second.__image16.data.buffer);
  reader.release();
  assert.equal(reader.residentBytes(),0);
}
{
  const clean = pixels(()=>125), mask = new Uint8Array(4096);
  const item = {file:{},settings:{dustRemoval:{enabled:true}}};
  const state={loadedFile:item.file,dustRemoval:{enabled:true,cleanSource:clean,mask,particleCount:1}};
  assert.equal(batchMask(item,state,null,true),null);
  const rect={x:10,y:2,width:2,height:1};
  applyStrokePatch(clean,mask,{rect,maskRect:rect,maskBytes:new Uint8Array([255,255]),rgba8:new Uint8ClampedArray(8)}, {});
  const saved=batchMask(item,state,null,true);
  assert.deepEqual(saved.mask,mask);
  mask.fill(0);
  assert.equal(saved.mask[138],255);
  assert.equal(batchMask(item,state,null,false),null);
}
console.log('Scan selection, virtual sources, edit history, quality review and batch masks passed');
