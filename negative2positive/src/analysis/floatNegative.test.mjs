import assert from 'node:assert/strict';
import { filmModels, validateFilmModel, compileFilmModel, invertWedge } from '../silvercore/color/filmDensity.js';
import { developFloat, matchFloatRoll, measureFloat, outputLinear, samplePlane } from './floatNegative.js';
import { wedge } from '../../test-fixtures/densityWedge.mjs';
import { measure } from '../../test-fixtures/neutralAxisChart.mjs';

const model = { curves: [[0,0.16,0.53,1,1.38], [0,0.24,0.65,1.02,1.31], [0,0.21,0.59,1.13,1.5]],
  mixing: [0.87,0.09,0.04, 0.07,0.85,0.08, 0.02,0.1,0.88], baseCode: [57000,31000,14200] };
const recover = compileFilmModel(model,1);
const ignore = compileFilmModel(model,0);
const out = new Float32Array(3);
let worst = 0, before = 0, after = 0;
for (let n = 0; n < 1000; n++) {
  const truth = [n % 10, Math.floor(n / 10) % 10, Math.floor(n / 100)].map(v => (v + 0.5) / 10);
  const layers = truth.map((x,c) => {
    const j = Math.floor(x*4), t = x*4-j;
    return model.curves[c][j]*(1-t) + model.curves[c][j+1]*t;
  });
  const scan = [0,3,6].map(j => layers.reduce((a,v,k) => a + model.mixing[j+k]*v,0));
  ignore(...scan,out,0);
  before += Math.abs(out[0]-truth[0]) + Math.abs(out[1]-truth[1]) + Math.abs(out[2]-truth[2]);
  recover(...scan,out,0);
  truth.forEach((v,c) => { worst = Math.max(worst, Math.abs(v-out[c])); after += Math.abs(v-out[c]); });
}
console.log('Synthetic dye inversion, mean absolute error', before/3000, after/3000, 'max',worst);
assert.ok(worst < 0.00001);
assert.equal(invertWedge(model.curves[0],0.53),0.5);
for (const bad of [null, {}, { curves: [[0,0,1],[0,0,1],[0,0,1]] }, { mixing: Array(9).fill(1/3) },
  { mixing: [1,NaN,0,0,1,0,0,0,1] }, {baseCode:[0,0,1]}]) {
  assert.throws(()=>validateFilmModel(bad && Object.keys(bad).length ? {...model,...bad} : bad));
}
assert.throws(()=>compileFilmModel(model,2));
outputLinear(1,0,0,false,out);
assert.ok(out[0]>1 && out[1]<0 && out[2]<0, 'headroom before gamut mapping');
outputLinear(1,0,0,true,out);
assert.deepEqual([...out],[1,0,0]);
const p = wedge('blue','toe',{width:512,height:384,seed:123});
const original = p.data.slice();
const proof = samplePlane(p,384);
const plan = measureFloat(proof);
const rgb = developFloat(p,plan);
const p3 = developFloat(p,plan,{space:'display-p3'});
assert.notDeepEqual(p3,rgb);
const m = measure({...p,data:rgb});
assert.ok(m.mean < 4 && m.rgb[2] > m.rgb[1]+30,JSON.stringify(m));
assert.ok(developFloat(p,plan,{}, {preview:true}).every((v,i)=>v === rgb[i] >>> 8));
assert.deepEqual(p.data,original);
const owned = { ...p, data: original.slice() };
assert.equal(developFloat(owned,plan,{}, {owned:true}),owned.data);
assert.deepEqual(owned.data, rgb);
assert.deepEqual(measureFloat(proof,{calibration:model}).baseCode, model.baseCode);
const amber = wedge('amber','toe');
const settings = measureFloat(amber);
assert.notDeepEqual(developFloat(amber,settings),developFloat(amber,settings,{protectWarm:true}));
// Dark orange base, noise and unequal stray light. The neutral
// stripe should not acquire the hue of the much larger subject.
for (const scene of ['blue','green','amber','neutral']) {
  const dark = wedge(scene,'strong',{width:172,height:231,mask:{r16:47000,g16:24300,b16:8150},
    seed:47000,low:0.082,high:0.67,noise:119,strength:1.12});
  dark.data = dark.data.map((v,i)=>v+[340,210,125,0][i%4]);
  const stats = measure({...dark,data:developFloat(dark,measureFloat(dark))});
  assert.ok(stats.mean < 9, JSON.stringify(stats));
  const [r,g,b] = stats.rgb;
  assert.ok({blue:b>Math.max(r,g)+10,green:g>Math.max(r,b)+10,amber:r>g+10&&g>b+10,
    neutral:Math.max(r,g,b)-Math.min(r,g,b)<5}[scene], scene);
}
const frames = [-0.05,0,0.05].map(x=>({...plan,knots:null,mid:plan.mid+x,bias:[x,0,x],support:10}));
const outlier = {...plan,clear:[-1,-1,-1]};
const mixed = [...frames,outlier];
const backup = structuredClone(mixed);
const matched = matchFloatRoll(mixed);
assert.deepEqual(mixed,backup);
assert.deepEqual(matched.map(f=>f.shared),[true,true,true,false]);
assert.equal(matched[3].ev,0);
assert.ok(matched[0].ev>0 && matched[2].ev<0 && Math.abs(matched[0].ev)<=0.65);
assert.ok(Math.abs(matched[0].bias[0]) < 0.02);
assert.deepEqual(matchFloatRoll(mixed.toReversed()).toReversed(),matched);
assert.ok(matchFloatRoll(frames.slice(0,2)).every(f=>!f.shared));
assert.ok(matchFloatRoll(mixed,0).every(f=>!f.shared));
assert.throws(()=>measureFloat({...proof,data:new Uint16Array(proof.data.length)}));
for(const model of Object.values(filmModels)) validateFilmModel(model);
const partial = wedge('blue','crossover',{width:237,height:184,seed:56750,greyFrom:0.07,greyTo:0.92,
  mask:{r16:47400,g16:25200,b16:9350},low:0.107,high:0.72,noise:69,strength:1.05});
const pick = measureFloat(partial,{neutral:[0.125,0.5]});
assert.equal(pick.manual,true);
const picked = measure({...partial,data:developFloat(partial,pick)});
assert.ok(picked.rgb[2] > Math.max(picked.rgb[0],picked.rgb[1])+10);
assert.throws(()=>measureFloat(partial,{neutral:[-1,0.5]}));
assert.throws(()=>measureFloat(partial,{neutral:[0.5,NaN]}));
assert.deepEqual(measureFloat(partial,{neutral:[0.125,0.5],calibration:model}),
  measureFloat(partial,{calibration:model}), 'calibration overrides a stored pick');
const independent = {...frames[0],manual:true,bias:[0.15,0,-0.15]};
assert.deepEqual(matchFloatRoll([...frames,independent])[3].bias,independent.bias);
console.log('Float negative precision, neutral axis, warm hues, curve bounds, roll outliers, order and parity passed');
