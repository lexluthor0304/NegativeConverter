import { findWindowLineQuads, sampleMedian } from './imageWindowLines.js';
import { pictureBetweenPerforations } from './perforationRows.js';
import { clearFilmAround, liesInClearFilm, pictureInsideRebate } from './rebate.js';

// OpenCV の四辺形から実際の撮影窓を求める。画幅比率のテンプレートで切り抜かない。
const median = values => sampleMedian(values);
const axisAngle = angle => {
  while (angle > 45) angle -= 90;
  while (angle <= -45) angle += 90;
  return angle;
};

function windowTilt(points) {
  const edges = points.map((p, i) => {
    const q = points[(i + 1) % 4], dx = q.x - p.x, dy = q.y - p.y;
    return { angle: axisAngle(Math.atan2(dy, dx) * 180 / Math.PI), weight: dx * dx + dy * dy };
  });
  // 短辺の一画素の丸め誤差でパノラマの傾きがずれないよう、長辺を重視する。
  return edges.reduce((sum, edge) => sum + edge.angle * edge.weight, 0) / edges.reduce((sum, edge) => sum + edge.weight, 0);
}

export function boundaryEvidence(image, points, targeted = false, { consistentBase = false, gapRatio = .008, darkHolder = false } = {}) {
  const center = points.reduce((c, p) => ({ x: c.x + p.x / 4, y: c.y + p.y / 4 }), { x: 0, y: 0 });
  const outside = [], contrasts = [], supports = [], outerEdges = [], polarities = [];
  const sample = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
    const offset = (y * image.width + x) * 4;
    return [image.data[offset], image.data[offset + 1], image.data[offset + 2]];
  };
  for (let i = 0; i < 4; i++) {
    const p = points[i], q = points[(i + 1) % 4];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    let nx = -(q.y - p.y) / length, ny = (q.x - p.x) / length;
    if (nx * (center.x - p.x) + ny * (center.y - p.y) < 0) { nx = -nx; ny = -ny; }
    const gap = Math.max(3, Math.min(image.width, image.height) * gapRatio);
    const deltas = [], edgeOutside = [], signed = [];
    for (let j = 1; j <= 19; j++) {
      const t = j / 20, x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t;
      const inside = sample(x + nx * gap, y + ny * gap);
      const out = sample(x - nx * gap, y - ny * gap);
      if (!inside || !out) return null;
      outside.push(out);
      edgeOutside.push(out);
      signed.push(inside.reduce((sum, v, c) => sum + v - out[c], 0));
      deltas.push(Math.max(...inside.map((v, c) => Math.abs(v - out[c]))));
    }
    const sideContrast = median(deltas);
    const sideSupport = deltas.filter(v => v >= (targeted ? 10 : 22)).length / deltas.length;
    // The result needs every side's contrast and support (their minimum is
    // tested below), so the first failing side decides it (#251).
    if (sideContrast < (targeted ? 12 : 25) || sideSupport < (targeted ? .6 : .74)) return null;
    contrasts.push(sideContrast);
    supports.push(sideSupport);
    outerEdges.push([0, 1, 2].map(c => median(edgeOutside.map(p => p[c]))));
    polarities.push(Math.sign(median(signed)));
  }
  const outerMedian = [0, 1, 2].map(c => median(outside.map(p => p[c])));
  const variation = median(outside.map(p => Math.max(...p.map((v, c) => Math.abs(v - outerMedian[c])))));
  const contrast = Math.min(...contrasts), support = Math.min(...supports);
  // 全周の中央値だけでは、一本だけ隣接コマやライトボックスに接する誤枠を
  // 見逃す。独立線の組み合わせは四辺とも同じ片基・同じ濃度方向を要求する。
  if (consistentBase && (new Set(polarities).size !== 1
    || outerEdges.some(edge => edge.some((v, c) => Math.abs(v - outerMedian[c]) > 24)))) return null;
  if (darkHolder && (polarities.some(sign => sign !== 1) || outerEdges.some(edge => Math.max(...edge) > 24))) return null;
  if (contrast < (targeted ? 12 : 25) || support < (targeted ? .6 : .74) || variation > 32) return null;
  if (consistentBase) {
    // 一つの枠が隣接二コマを包含する場合、内部に片基と同色の帯が通る。
    // 単発の明るい画素ではなく、二本連続する全長の帯だけを除外する。
    for (const vertical of [true, false]) {
      let consecutive = 0;
      for (let lane = 4; lane <= 46; lane++) {
        let matches = 0;
        for (let j = 1; j <= 19; j++) {
          const u = vertical ? lane / 50 : j / 20, v = vertical ? j / 20 : lane / 50;
          const top = { x: points[0].x * (1 - u) + points[1].x * u, y: points[0].y * (1 - u) + points[1].y * u };
          const bottom = { x: points[3].x * (1 - u) + points[2].x * u, y: points[3].y * (1 - u) + points[2].y * u };
          const pixel = sample(top.x * (1 - v) + bottom.x * v, top.y * (1 - v) + bottom.y * v);
          if (pixel && pixel.every((value, c) => Math.abs(value - outerMedian[c]) <= 12)) matches++;
        }
        consecutive = matches >= 18 ? consecutive + 1 : 0;
        if (consecutive >= 2) return null;
      }
    }
  }
  return { contrast, support, variation };
}

// The three contour variants (a bright base, a dark holder, closed edges):
// the window candidates their convex quadrilaterals give (#252 part 4: the
// first stage of the window search).
export function contourWindowCandidates(image, src, targets, { targeted = false } = {}) {
  const cv = globalThis.cv;
  const gray = new cv.Mat(), smooth = new cv.Mat();
  const mask = new cv.Mat(), contours = new cv.MatVector(), hierarchy = new cv.Mat();
  const candidates = [], odd = [];
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, smooth, new cv.Size(3, 3), 0);
    // 明るいフィルムベース、暗いホルダーの双方を探索する。
    for (const variant of ['normal', 'inverse', 'edges']) {
      if (variant === 'edges') {
        cv.Canny(smooth, mask, 20, 60);
        const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
        try { cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel); } finally { kernel.delete(); }
      } else cv.threshold(smooth, mask, 0, 255, (variant === 'inverse' ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY) | cv.THRESH_OTSU);
      cv.findContours(mask, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i), approx = new cv.Mat();
        try {
          const area = Math.abs(cv.contourArea(contour));
          const coverage = area / (image.width * image.height);
          if (coverage < 0.12 || coverage > 0.96) continue;
          cv.approxPolyDP(contour, approx, cv.arcLength(contour, true) * 0.012, true);
          if (approx.rows !== 4 || !cv.isContourConvex(approx)) continue;
          const points = Array.from({ length: 4 }, (_, j) => ({ x: approx.data32S[j * 2], y: approx.data32S[j * 2 + 1] }));
          if (points.some(p => p.x < 3 || p.y < 3 || p.x > image.width - 4 || p.y > image.height - 4)) continue;
          const rect = cv.minAreaRect(contour);
          const rectangularity = area / Math.max(1, rect.size.width * rect.size.height);
          if (rectangularity < 0.94) continue;
          const ratio = Math.max(rect.size.width, rect.size.height) / Math.min(rect.size.width, rect.size.height);
          const matches = targets.map(target => ({ ...target, delta: Math.abs(ratio / target.ratio - 1) })).sort((a, b) => a.delta - b.delta);
          if (!matches.length || matches[0].delta > 0.35) continue;
          const angles = points.map((p, j) => {
            const q = points[(j + 1) % 4];
            return axisAngle(Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI);
          });
          const tilt = windowTilt(points);
          if (angles.some(angle => Math.abs(angle - tilt) > 2.5)) continue;
          const evidence = boundaryEvidence(image, points, targeted);
          if (!evidence) continue;
          const window = {
            points, angle: Math.abs(tilt) < 0.12 ? 0 : -tilt,
            detectedFormat: matches[0].key,
            confidence: Math.min(0.96, 0.80 + evidence.support * 0.08 + rectangularity * 0.06 - matches[0].delta),
            score: coverage * 0.45 + evidence.support * 0.25 + rectangularity * 0.20 + (1 - matches[0].delta) * 0.10,
            evidence
          };
          if (matches[0].delta > 0.09) odd.push({ window, coverage }); else candidates.push(window);
        } finally { contour.delete(); approx.delete(); }
      }
    }
  } finally {
    gray.delete(); smooth.delete(); mask.delete(); contours.delete(); hierarchy.delete();
  }
  return candidates.length ? candidates : oddWindows(image, targets, odd);
}

// A holder's window need not have the proportions of a film format: many show
// more of the film along it than across. Such a window counts when the picture
// inside its rim has them. Nor need a picture: APS film is 16:9, and there were
// a good many sizes of roll film. One with clear film on its four sides counts as it is.
function oddWindows(image, targets, windows) {
  const found = [], tried = [];
  // The largest few; the search finds one window several times over.
  for (const { window, coverage } of windows.sort((a, b) => b.coverage - a.coverage)) {
    if (tried.length === 3) break;
    if (tried.some(other => Math.abs(other - coverage) < .02)) continue;
    tried.push(coverage);
    const picture = pictureInsideRebate(image, window.points, targets);
    if (picture && picture.off <= .05) {
      found.push({ ...window, detectedFormat: picture.format, confidence: Math.min(.94, .84 + window.evidence.support * .08 - picture.off) });
    } else if (!picture && coverage >= .3 && liesInClearFilm(image, window.points)) {
      found.push({ ...window, detectedFormat: 'unknown', confidence: .82 + window.evidence.support * .08 });
    }
  }
  return found;
}

/**
 * The window search's tail (#252 part 4): the line search's quads (only
 * when the contour variants found nothing; `lineResult` is then
 * lineQuadsFromUnits' result) become candidates next to the contour ones,
 * then the best, an ambiguity or an incomplete frame. Pure JS.
 */
export function windowFromCandidates(image, targets, contourCandidates, lineResult, { targeted = false } = {}) {
  const candidates = [...contourCandidates], odd = [];
  for (const points of lineResult.quads) {
    if (points.some(p => p.x < 3 || p.y < 3 || p.x > image.width - 4 || p.y > image.height - 4)) continue;
    const lengths = points.map((p, i) => Math.hypot(p.x - points[(i + 1) % 4].x, p.y - points[(i + 1) % 4].y));
    const width = (lengths[0] + lengths[2]) / 2, height = (lengths[1] + lengths[3]) / 2;
    const coverage = width * height / (image.width * image.height);
    if (coverage < .12 || coverage > .96) continue;
    const ratio = Math.max(width, height) / Math.min(width, height);
    const match = targets.map(target => ({ ...target, delta: Math.abs(ratio / target.ratio - 1) })).sort((a, b) => a.delta - b.delta)[0];
    if (!match) continue;
    const isOdd = match.delta > .09;
    if (isOdd && (coverage < .3 || odd.length === 3)) continue;
    // The pure tilt check first: it rejects without sampling (#251).
    const angles = points.map((p, i) => {
      const q = points[(i + 1) % 4];
      return axisAngle(Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI);
    });
    const tilt = windowTilt(points);
    if (angles.some(angle => Math.abs(angle - tilt) > 2.5)) continue;
    const evidence = boundaryEvidence(image, points, targeted, { consistentBase: true })
      // 黒いホルダーの薄い反射縁は数画素外で再確認する。四辺の外側が
      // 本当に黒く均一な場合だけ許可し、橙色片基の条件は緩めない。
      || (!isOdd && boundaryEvidence(image, points, targeted, { consistentBase: true, gapRatio: .012, darkHolder: true }));
    if (!evidence) continue;
    if (isOdd) {
      if (liesInClearFilm(image, points)) odd.push({ points, angle: Math.abs(tilt) < .12 ? 0 : -tilt, detectedFormat: 'unknown',
        confidence: .82 + evidence.support * .08, score: coverage * .45 + evidence.support * .25 + .20, evidence, method: 'opencv-line-window' });
      continue;
    }
    candidates.push({ points, angle: Math.abs(tilt) < .12 ? 0 : -tilt, detectedFormat: match.key,
      confidence: Math.min(.94, .84 + evidence.support * .08 - match.delta),
      score: coverage * .45 + evidence.support * .25 + .20 + (1 - match.delta) * .10,
      evidence, method: 'opencv-line-window' });
  }
  // As with the contours: a picture of another shape counts where nothing has a film's.
  if (!candidates.length) candidates.push(...odd);
  candidates.sort((a, b) => b.score - a.score);
  // 離れた二つの有力な窓がある画像は、単一コマと断定しない。
  if (candidates[1]) {
    const center = candidate => candidate.points.reduce((c, p) => ({ x: c.x + p.x / 4, y: c.y + p.y / 4 }), { x: 0, y: 0 });
    const a = center(candidates[0]);
    // 二値化の表裏や線分経路が同じ窓を重複提案しても、他の窓を隠さない。
    const ambiguous = candidates.slice(1).some(candidate => {
      const b = center(candidate);
      return candidates[0].score - candidate.score < .025
        && Math.hypot(a.x - b.x, a.y - b.y) > Math.min(image.width, image.height) * .15;
    });
    // A scan of several pictures is nobody's crop, but the best of them still says
    // what film and light it holds: `picture` is where its colours are read.
    if (ambiguous) return targeted ? null : { requiresReview: true, ambiguous: true, picture: pictureOf(image, targets, candidates[0]) };
  }
  if (candidates[0]) return pictureOf(image, targets, candidates[0]);
  return !targeted && lineResult.incomplete ? { incomplete: true } : null;
}

const pictureOf = (image, targets, window) => withoutRebate(image, targets, withoutPerforations(image, targets, window));

// A window that shows the whole width of a 35 mm film is the film, not the
// picture: its corners move to the picture between the two rows of
// perforations (perforationRows.js), which the crop and the colour analysis
// then use, and the film's own corners are kept as `film` for an import that
// keeps the film edges. Any other window is returned as it is.
export function withoutPerforations(image, targets, window) {
  const picture = pictureBetweenPerforations(image, window.points);
  if (!picture) return window;
  return { ...window, points: picture.points, film: window.points, ...(picture.clear ? { clearFilm: picture.clear } : {}),
    detectedFormat: targets.some(target => target.key === '135') ? '135' : window.detectedFormat,
    evidence: { ...window.evidence, perforationPitch: Number(picture.pitch.toFixed(2)) } };
}

// A window that shows a rim of unexposed film around the picture: its corners
// move to the picture (rebate.js), and with them the angle, for the film may
// lie askew in the holder. The film's corners are kept, as above, unless the film
// goes on beyond them: no holder is there to be cut off. `clearFilm` is the colour of
// the unexposed film, which the print is made over (app/clearFilmBase.js), also where
// it lies outside a window that is the picture already.
function withoutRebate(image, targets, window) {
  if (window.film) return window;
  const picture = pictureInsideRebate(image, window.points, targets);
  if (!picture) {
    const clearFilm = clearFilmAround(image, window.points);
    return clearFilm ? { ...window, clearFilm } : window;
  }
  return { ...window, points: picture.points, clearFilm: picture.clear, film: picture.film ?? (picture.open ? null : window.points), angle: Math.abs(picture.tilt) < .12 ? 0 : -picture.tilt,
    detectedFormat: picture.format, evidence: { ...window.evidence, rebate: Number(picture.share.toFixed(2)) } };
}

export const NO_LINE_QUADS = Object.freeze({ quads: Object.freeze([]), incomplete: false });

// `lineChannels`: the planes the line search reads (default grey, R, G, B;
// see findWindowLineQuads), or a function that returns them, called only when
// the line search runs. The serial composition of the stages above.
export function detectImageWindow(image, targets, { targeted = false, lineChannels = undefined } = {}) {
  const cv = globalThis.cv;
  if (!cv?.Mat) return null;
  const src = cv.matFromImageData(image);
  try {
    const candidates = contourWindowCandidates(image, src, targets, { targeted });
    const channels = candidates.length ? null : (typeof lineChannels === 'function' ? lineChannels() : lineChannels);
    const lineResult = candidates.length ? NO_LINE_QUADS
      : findWindowLineQuads(image, src, null, channels ? { channels } : undefined);
    return windowFromCandidates(image, targets, candidates, lineResult, { targeted });
  } finally {
    src.delete();
  }
}

export function projectWindowCrop(window, preview, source, rotated) {
  const rad = window.angle * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const points = window.points.map(p => {
    const x = p.x * source.width / preview.width - source.width / 2;
    const y = p.y * source.height / preview.height - source.height / 2;
    return { x: x * cos - y * sin + rotated.width / 2, y: x * sin + y * cos + rotated.height / 2 };
  });
  const xs = points.map(p => p.x).sort((a, b) => a - b);
  const ys = points.map(p => p.y).sort((a, b) => a - b);
  // 傾き補正後の四辺の内側を採用し、ホルダーの細い縁を残さない。
  const inset = Math.max(1, source.width / preview.width);
  const left = Math.max(0, Math.ceil(xs[1] + inset));
  const top = Math.max(0, Math.ceil(ys[1] + inset));
  const right = Math.min(rotated.width, Math.floor(xs[2] - inset));
  const bottom = Math.min(rotated.height, Math.floor(ys[2] - inset));
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}
