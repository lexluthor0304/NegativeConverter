// The film between two pictures was never exposed. On a negative it is the clearest film
// there is: a straight band of one tone, lighter than the pictures on both sides of it. On
// film developed as slides it is black, and so is the bar of a holder, so a light gap says
// one thing only: this film is a negative. That holds for any film, with a mask or without.

const LONG_SIDE = 240;
const LIT = .12;         // display coded: film, not the dark around it
const MIDDLE = .2;       // of the film's height left out on both sides: its edges and perforations
const ONE_TONE = .055;   // between the 5th and the 95th percentile along the band
const LIGHTER = .06;     // than the middle tone of the pictures beside it
const NOTHING_CLEARER = .02;
const TRANSITION = 4;    // lines from the band to the picture: the film never lies quite straight
const PICTURE = 6;       // lines of picture a neighbour must have
const WIDEST = .35;

/** The scan's brightness, display coded, as `columns` x `rows` means. */
function brightness(source) {
  const { width, height, data } = source;
  const maximum = data instanceof Uint16Array ? 65535 : 255;
  const shrink = Math.max(1, Math.max(width, height) / LONG_SIDE);
  const columns = Math.max(1, Math.round(width / shrink)), rows = Math.max(1, Math.round(height / shrink));
  const values = new Float32Array(columns * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const left = Math.floor(x * width / columns), right = Math.max(left + 1, Math.floor((x + 1) * width / columns));
    const top = Math.floor(y * height / rows), bottom = Math.max(top + 1, Math.floor((y + 1) * height / rows));
    const along = Math.max(1, (right - left) >> 2), down = Math.max(1, (bottom - top) >> 2);
    let sum = 0, count = 0;
    for (let v = top; v < bottom; v += down) for (let u = left; u < right; u += along) {
      const i = (v * width + u) * 4;
      sum += .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]; count++;
    }
    values[y * columns + x] = sum / count / maximum;
  }
  return { columns, rows, at: (x, y) => values[y * columns + x] };
}

const quantile = (sorted, share) => sorted[Math.round((sorted.length - 1) * share)];

// Every line across the film, in its middle part: its tone, and whether it has only one.
function linesAcross(length, across, at) {
  const lit = Array.from({ length: across }, (_, j) => quantile(Float32Array.from({ length }, (_, i) => at(i, j)).sort(), .8) > LIT);
  const first = lit.indexOf(true), last = lit.lastIndexOf(true), film = last - first + 1;
  if (first < 0 || film < 24) return [];
  const start = Math.ceil(first + film * MIDDLE), end = Math.floor(last - film * MIDDLE);
  return Array.from({ length }, (_, i) => {
    const tones = Float32Array.from({ length: end - start + 1 }, (_, j) => at(i, start + j)).sort();
    const low = quantile(tones, .05), high = quantile(tones, .95);
    return { tone: quantile(tones, .5), high, flat: high - low < ONE_TONE };
  });
}

function gapIn(lines) {
  const middle = (part) => quantile(part.map((line) => line.tone).sort((a, b) => a - b), .5);
  const picture = (part) => part.length === PICTURE && part.filter((line) => !line.flat).length >= PICTURE - 1;
  for (let start = 1; start < lines.length - 1; start++) {
    if (!lines[start].flat || lines[start].tone < .25 || lines[start - 1].flat) continue;
    let end = start;
    while (end + 1 < lines.length && lines[end + 1].flat && Math.abs(lines[end + 1].tone - lines[end].tone) < .02) end++;
    if (end === start || end - start + 1 > lines.length * WIDEST) continue;
    const tone = middle(lines.slice(start, end + 1));
    const sides = [lines.slice(Math.max(0, start - TRANSITION - PICTURE), Math.max(0, start - TRANSITION)), lines.slice(end + 1 + TRANSITION, end + 1 + TRANSITION + PICTURE)];
    if (sides.every((side) => picture(side) && tone - middle(side) > LIGHTER && side.every((line) => line.high < tone + NOTHING_CLEARER))) return true;
  }
  return false;
}

/** Whether the scan shows clear film between two pictures, across the scan or upright. */
export function hasClearGap(source) {
  if (!source?.data || Math.min(source.width, source.height) < 48) return false;
  const { columns, rows, at } = brightness(source);
  return gapIn(linesAcross(columns, rows, at)) || gapIn(linesAcross(rows, columns, (i, j) => at(j, i)));
}
