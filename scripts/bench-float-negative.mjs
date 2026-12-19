// Use exactly the scanner inputs from the channel benchmark. Keep the
// independent-channel policy fixed across engines and report misses too.
import { developComparison, developFloat, measureFloat } from '../negative2positive/src/analysis/floatNegative.js';
import { convertColorWithSilverCore } from '../negative2positive/src/pipeline/silverAdapter.js';
import { autoDetectFilmBase } from '../negative2positive/src/analysis/filmBaseDetection.js';
import { measure, scenes } from '../negative2positive/test-fixtures/neutralAxisChart.mjs';
import { wedge, stocks } from '../negative2positive/test-fixtures/densityWedge.mjs';
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
// The fourth set uses new masks, a partial grey ramp and different
// noise and exposure levels. It is separate from the three development sets.
const suites = {
  holdout: [[47400,25200,9350],[62300,32300,14300],[51200,30100,11600],[54500,36250,21700],
    [48300,34600,21300],[56100,28100,10850],[58300,33600,13750],[49400,30100,17300]],
  base: [[59000,30800,10500],[59000,32000,16300],[52700,36200,23500]],
  varied: [[55500,29300,12600],[49600,27100,9700],[61500,34800,18000],[52000,32800,14200],[53600,38700,25900]],
  stress: [[56800,29000,8600],[53200,32000,15700],[42000,24400,10200],[58500,35800,19100],[48900,35100,22800],[47000,24300,8150]],
};
function rotate(data) { return data.map((_, i) => data[data.length - 4 - (i & ~3) + i % 4]); }
const results = [];
for (const [suite, masks] of Object.entries(suites)) {
  const stress = suite === 'stress';
  for (const [r16,g16,b16] of masks) for (const stock of stocks) for (const scene of Object.keys(scenes)) {
    const p = wedge(scene,stock,{mask:{r16,g16,b16},seed:b16,width:192,height:192,
      ...(suite === 'holdout' ? {width:237,height:184,seed:r16+b16,low:0.107,high:0.72,
        noise:69,strength:1.05,greyFrom:0.07,greyTo:0.92}:{}),
      ...(suite === 'varied' ? {width:268,height:215,seed:g16,low:0.095,high:0.76,noise:83,strength:0.84}:{}),
      ...(stress ? {width:172,height:231,seed:r16,low:0.082,high:0.67,noise:119,strength:1.12}:{})});
    if (suite === 'holdout') p.data = p.data.map((v,i)=>Math.min(65535,v+[196,126,77,0][i%4]));
    if (stress) p.data = rotate(p.data).map((v,i)=>Math.min(65535,v+[340,210,125,0][i%4]));
    const image = new ImageData(Uint8ClampedArray.from(p.data,x=>x>>>8),p.width,p.height);
    image.__image16=p;
    image.__scannerNegative=true;
    const filmBase=autoDetectFilmBase(image);
    const existing=await convertColorWithSilverCore(image,{ filmType:'color', colorModel:'neutral-axis', borderBuffer:10, filmBase },{forceFullProcess:true});
    const outputs = [['studio',existing.__image16.data],['float',developComparison(p)]];
    if (suite === 'holdout') {
      // Deliberately supplied ground-truth location, never used for auto.
      const plan = measureFloat(p,{neutral:[0.125,0.5]});
      outputs.push(['picked',developFloat(p,plan)]);
    }
    for (const [engine,pixels] of outputs) {
      const data = stress ? rotate(pixels) : pixels;
      const stats = measure({...p,data});
      if (suite === 'holdout') {
        // Score only actual grey patches. Keep centre subject and clipping
        // measurements on their original areas for all three methods.
        const first = Math.ceil(p.height * 0.07), end = Math.floor(p.height * 0.92);
        const grey = measure({width:p.width,height:end-first,data:data.subarray(4*p.width*first,4*p.width*end)});
        stats.mean=grey.mean;
        stats.p95=grey.p95;
      }
      const [r,g,b]=stats.rgb;
      const hue={blue:b>Math.max(r,g)+10,green:g>Math.max(r,b)+10,amber:r>g+10&&g>b+10,neutral:Math.max(r,g,b)-Math.min(r,g,b)<5}[scene];
      results.push({engine,suite,scene,stock,b16,hue,...stats});
    }
  }
}
if (process.argv.includes('--json')) console.log(JSON.stringify(results));
else for (const suite of Object.keys(suites)) for (const engine of ['studio','float','picked']) {
  const rows=results.filter(r=>r.suite===suite&&r.engine===engine);
  if (rows.length) console.log(suite,engine,rows.length,rows.filter(r=>r.hue).length,rows.reduce((a,r)=>a+r.mean,0)/rows.length);
}
