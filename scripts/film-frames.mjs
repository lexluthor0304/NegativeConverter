// Frames of film for the browser smokes. Six photographs in the public domain
// (test-fixtures/six-photographs.png, see docs/print-model.md) become the four
// kinds of film here, so that what is imported looks like what people scan: the
// app judges the kind of film by the picture, and a gradient is no picture.
//
//   await evaluate(FILM_FRAMES);
//   in the page: await __filmFrame('color', 2, { width: 480, height: 320 }) -> canvas
//                await __filmFile('bw', 0, 'roll-1.png', { width: 200, height: 150, lastModified: 1 }) -> File
//
// kind: 'color' (a negative with the orange mask), 'bw' (a grey negative), 'positive', 'bwPositive'.
// margin: how much of the width on every side is shown as the scan's surround, in `surround`.
export const FILM_FRAMES = `(async () => {
  if (window.__filmFrame) return true;
  const sheet = await createImageBitmap(await (await fetch('/test-fixtures/six-photographs.png')).blob());
  const linear = v => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const coded = light => { const v = Math.min(1, Math.max(0, light)); return Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)); };
  // Density over the clear film, from the light of the scene.
  const density = light => .6 * Math.log10(1 + light / .012);
  const grey = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;
  const FILMS = {
    color: (r, g, b) => [.62 * 10 ** -density(r), .2 * 10 ** (-1.05 * density(g)), .085 * 10 ** (-1.1 * density(b))],
    bw: (r, g, b) => { const through = .75 * 10 ** (-1.1 * density(grey(r, g, b))); return [through, through, through]; },
    positive: (r, g, b) => [r, g, b],
    bwPositive: (r, g, b) => { const v = grey(r, g, b); return [v, v, v]; },
  };
  window.__filmFrame = async (kind, n, { width = 240, height = 160, margin = 0, surround = [0, 0, 0] } = {}) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = 'rgb(' + surround.join() + ')';
    context.fillRect(0, 0, width, height);
    const edge = Math.round(width * margin), w = width - 2 * edge, h = height - 2 * edge;
    const place = [(n % 3) * 120, (Math.floor(n / 3) % 2) * 80];
    // The middle of the photograph in the shape asked for.
    const share = Math.min(120 / w, 80 / h), sw = w * share, sh = h * share;
    context.imageSmoothingQuality = 'high';
    context.drawImage(sheet, place[0] + (120 - sw) / 2, place[1] + (80 - sh) / 2, sw, sh, edge, edge, w, h);
    const image = context.getImageData(edge, edge, w, h), film = FILMS[kind];
    for (let i = 0; i < image.data.length; i += 4) {
      const through = film(linear(image.data[i] / 255), linear(image.data[i + 1] / 255), linear(image.data[i + 2] / 255));
      for (let c = 0; c < 3; c++) image.data[i + c] = coded(through[c]);
    }
    context.putImageData(image, edge, edge);
    return canvas;
  };
  window.__filmFile = async (kind, n, name, { lastModified = n + 1, type = 'image/png', ...frame } = {}) => {
    const canvas = await window.__filmFrame(kind, n, frame);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, .95));
    return new File([blob], name, { type, lastModified });
  };
  return true;
})()`;
