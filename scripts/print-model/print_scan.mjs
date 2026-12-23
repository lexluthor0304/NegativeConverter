// Prints a negative scan with the app's own print model, outside a browser.
//
// usage: print_scan.mjs <in.u16> <out.u16> <width> <height> [settings JSON]
//
// Both files are interleaved sRGB-coded RGB in 16-bit little endian. The film base is
// measured from the picture, as the app does without a border, unless the settings carry
// `filmBase` ({ r, g, b } in 0-255).
import fs from 'node:fs';

const webFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => String(url).startsWith('file:') ? new Response(fs.readFileSync(new URL(url))) : webFetch(url, options);
globalThis.ImageData ??= class {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const source = new URL('../../negative2positive/src/', import.meta.url);
const { convertColorWithSilverCore } = await import(new URL('pipeline/silverAdapter.js', source));
const { autoDetectFilmBase } = await import(new URL('analysis/filmBaseDetection.js', source));

const [input, output, w, h, json = '{}'] = process.argv.slice(2);
const width = Number(w), height = Number(h), settings = JSON.parse(json);
const bytes = fs.readFileSync(input);
const scan = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
const data = new Uint16Array(width * height * 4);
for (let p = 0; p < width * height; p++) {
  for (let c = 0; c < 3; c++) data[p * 4 + c] = scan[p * 3 + c];
  data[p * 4 + 3] = 65535;
}
const image = new ImageData(Uint8ClampedArray.from(data, value => value >>> 8), width, height);
image.__image16 = { width, height, data };
const filmBase = settings.filmBase || autoDetectFilmBase(image, 10);
const print = await convertColorWithSilverCore(image, { filmType: 'color', colorModel: 'print', borderBuffer: 0, ...settings, filmBase }, { forceFullProcess: true });
const rgb = new Uint16Array(width * height * 3);
for (let p = 0; p < width * height; p++) for (let c = 0; c < 3; c++) rgb[p * 3 + c] = print.__image16.data[p * 4 + c];
fs.writeFileSync(output, Buffer.from(rgb.buffer));
