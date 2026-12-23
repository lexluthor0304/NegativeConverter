// One roll, one film, one scan light: what its frames say about the balance
// together is far surer than what any one of them says.
//
// Every frame keeps its own exposure and contrast (`luma`). The casts of its
// four greys become the roll's, with the frame's own difference from it let
// through only as far as light really changes from photo to photo: along the
// line from warm to cool light, and more when a well-measured frame insists (a
// tungsten evening on a daylight roll). docs/print-model.md has the numbers.

// Red over green and blue over green, in stops, along that line.
const LIGHT_LINE = (() => { const n = Math.hypot(0.45, 1); return [-0.45 / n, 1 / n]; })();
// Stops along it that the light of a roll's photos differs by: most of them are
// daylight of one kind or another, one in five is another light altogether.
const DAYLIGHT = 0.3;
const OTHER_LIGHT = 0.6;
const OTHER_SHARE = 0.2;
// Across the line lights hardly differ (fluorescent tubes, green shade).
const ACROSS = 0.08;
// No estimate is taken for surer than this.
const SPREAD_MIN = 0.1;

/** A mean that a few frames far off cannot pull: weights fall with the distance. */
function middleOf(values, weights) {
  const order = values.map((value, i) => [value, weights[i]]).sort((a, b) => a[0] - b[0]);
  const half = order.reduce((sum, [, weight]) => sum + weight, 0) / 2;
  let seen = 0;
  let middle = order[order.length - 1][0];
  for (const [value, weight] of order) {
    seen += weight;
    if (seen >= half) { middle = value; break; }
  }
  for (let pass = 0; pass < 8; pass++) {
    let total = 0, sum = 0;
    values.forEach((value, i) => {
      const weight = weights[i] / Math.max(0.3, Math.abs(value - middle));
      total += weight; sum += weight * value;
    });
    middle = sum / total;
  }
  return middle;
}

/** The part of a frame's difference `along` the line that is light, not error (sd `spread`). */
function lightOf(along, spread) {
  const noise = spread * spread;
  let total = 0, light = 0;
  for (const [share, sd] of [[1 - OTHER_SHARE, DAYLIGHT], [OTHER_SHARE, OTHER_LIGHT]]) {
    const own = sd * sd, all = own + noise;
    const odds = share * Math.exp(-0.5 * along * along / all) / Math.sqrt(all);
    total += odds;
    light += odds * own / all;
  }
  return total > 0 ? along * light / total : along;
}

// The casts of one grey as differences over green, and back to casts around the
// luminance the greys are given in.
const LUMA = [0.3, 0.5, 0.2];
const overGreen = (channels, k) => [channels[0].print.cast[k] - channels[1].print.cast[k], channels[2].print.cast[k] - channels[1].print.cast[k]];
const castsOf = ([red, blue]) => { const green = -(LUMA[0] * red + LUMA[2] * blue); return [green + red, green, green + blue]; };

/**
 * `frames`: channelData per frame of one roll, all measured over the same film
 * base (printAnalysis.js). Returns the channelData each frame prints with, in the
 * same order, or null when they are not of this model or not comparable.
 */
export function rollPrintData(frames) {
  if (!frames.length || !frames.every((channels) => Array.isArray(channels) && channels.length === 3 && channels.every((c) => c?.print))) return null;
  const greys = frames[0][0].print.luma.length;
  const spreads = frames.map((channels) => Math.max(SPREAD_MIN, channels[0].print.spread));
  const weights = spreads.map((spread) => 1 / (spread * spread));
  const rollLuma = [], rollCast = [];
  for (let k = 0; k < greys; k++) {
    rollLuma.push(middleOf(frames.map((channels) => channels[0].print.luma[k]), weights));
    rollCast.push([0, 1].map((axis) => middleOf(frames.map((channels) => overGreen(channels, k)[axis]), weights)));
  }
  const film = rollCast.map(castsOf);
  return frames.map((channels, index) => {
    // One difference for all four greys: the light's, not the film's crossover.
    const own = [0, 0];
    for (let k = 0; k < greys; k++) {
      const [red, blue] = overGreen(channels, k);
      own[0] += (red - rollCast[k][0]) / greys;
      own[1] += (blue - rollCast[k][1]) / greys;
    }
    const along = lightOf(own[0] * LIGHT_LINE[0] + own[1] * LIGHT_LINE[1], spreads[index]);
    const across = (own[0] * LIGHT_LINE[1] - own[1] * LIGHT_LINE[0]) * ACROSS ** 2 / (ACROSS ** 2 + spreads[index] ** 2);
    const shift = [along * LIGHT_LINE[0] + across * LIGHT_LINE[1], along * LIGHT_LINE[1] - across * LIGHT_LINE[0]];
    const cast = rollCast.map(([red, blue]) => castsOf([red + shift[0], blue + shift[1]]));
    return channels.map((channel, c) => ({
      ...channel,
      print: { ...channel.print, cast: cast.map((row) => row[c]), film: film.map((row) => row[c]), rollLuma: [...rollLuma] },
    }));
  });
}
