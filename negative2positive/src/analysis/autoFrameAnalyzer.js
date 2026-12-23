import { AUTO_FRAME_FORMAT_RATIOS as DEFAULT_FORMAT_RATIOS, AUTO_FRAME_DEFAULT_120_FORMATS as DEFAULT_120_FORMATS } from './autoFrameFormats.js';
import { detectImageWindow, projectWindowCrop, withoutPerforations } from './imageWindowDetector.js';
import { houghLineCount } from './opencvLines.js';
import { rotatedDimensions } from '../pipeline/imageGeometry.js';
import { windowPreview, areaResizeToMaxSide, rotatePreviewImageData, planLineSearch } from './autoFramePreview.js';
import { scanPictureArea } from './scanCells.js';
import { pictureGoesOn, showsPerforations } from './scanSurround.js';
import { pictureBesideBands } from './edgeBands.js';
import { agreesWithMount, measuredWindow } from './filmWindow.js';
import { imageAreaFromDetection } from './analysisRegion.js';
import { picturesOnScan } from './stripPictures.js';
import { cornersAround, frameOfPicture } from './pictureCuts.js';

const DEFAULT_SCORE_WEIGHTS = {
  area: 0.18,
  rectangularity: 0.20,
  orthogonality: 0.14,
  parallelism: 0.10,
  edgeSupport: 0.18,
  centerPrior: 0.08,
  aspect: 0.12
};

const DENSITY_TEMPLATE_MAX_PIXELS = 2_700_000;
const DENSITY_TEMPLATE_SCALE_FACTORS = [0.98, 0.94, 0.90, 0.84, 0.78, 0.70, 0.62];
const DENSITY_TEMPLATE_OFFSETS = [-0.055, -0.025, 0, 0.025, 0.055];

function clampBetween(v, min, max) {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function normalizeAngleDegrees(angle) {
  let normalized = Number.isFinite(angle) ? angle : 0;
  while (normalized > 180) normalized -= 360;
  while (normalized <= -180) normalized += 360;
  return normalized;
}

export function sanitizeCropRegionForImage(cropRegion, imageData) {
  if (!cropRegion || !imageData) return null;
  const imageWidth = Number(imageData.width);
  const imageHeight = Number(imageData.height);
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth < 1 || imageHeight < 1) {
    return null;
  }

  const leftRaw = Number(cropRegion.left);
  const topRaw = Number(cropRegion.top);
  const widthRaw = Number(cropRegion.width);
  const heightRaw = Number(cropRegion.height);
  if (!Number.isFinite(leftRaw) || !Number.isFinite(topRaw) || !Number.isFinite(widthRaw) || !Number.isFinite(heightRaw)) {
    return null;
  }

  const left = clampBetween(Math.floor(leftRaw), 0, imageWidth - 1);
  const top = clampBetween(Math.floor(topRaw), 0, imageHeight - 1);
  const maxWidth = imageWidth - left;
  const maxHeight = imageHeight - top;
  if (maxWidth < 1 || maxHeight < 1) return null;

  const width = clampBetween(Math.floor(widthRaw), 1, maxWidth);
  const height = clampBetween(Math.floor(heightRaw), 1, maxHeight);
  if (width < 1 || height < 1) return null;

  return { left, top, width, height };
}

export function getAnalyzerContext(options = {}) {
  return {
    settings: options.settings || {},
    maxSide: Number.isFinite(options.maxSide) ? options.maxSide : 1600,
    formatRatios: options.formatRatios || DEFAULT_FORMAT_RATIOS,
    default120Formats: options.default120Formats || DEFAULT_120_FORMATS,
    scoreWeights: options.scoreWeights || DEFAULT_SCORE_WEIGHTS,
    rotateImageData: typeof options.rotateImageData === 'function' ? options.rotateImageData : null,
    sanitizeCropRegion: typeof options.sanitizeCropRegion === 'function'
      ? options.sanitizeCropRegion
      : sanitizeCropRegionForImage
  };
}

// Format preference is exclusive: locking to 135 or 120 restricts detection to
// that family. A weighted bias is not enough — density-template candidates are
// generated at each target's aspect ratio, so a higher-scoring 120 template
// could still win and crop a 35mm scan at a 120 ratio (#112).
export function getAutoFrameAspectTargets(context) {
  const { settings, default120Formats, formatRatios } = context;
  const pref = settings && settings.formatPreference ? settings.formatPreference : 'auto';
  const allowed120Map = (settings && settings.allowed120Formats) || {};
  const enabled120 = default120Formats.filter(fmt => allowed120Map[fmt] !== false);
  // Only fall back to 6x6 when the user locked to 120 (an empty family would
  // silently re-enable 135); in auto mode disabling every 120 sub-format is a
  // legitimate way to keep detection 135-only.
  const safe120 = enabled120.length ? enabled120 : (pref === '120' ? ['6x6'] : []);

  const targets = [];
  const addTarget = (key, weight = 1) => {
    const ratio = formatRatios[key];
    if (!Number.isFinite(ratio)) return;
    targets.push({ key, ratio, weight: clampBetween(weight, 0.4, 1.2) });
  };

  if (pref === '135-standard') {
    addTarget('135');
  } else if (pref === '135') {
    Object.keys(formatRatios).filter(key => key === '135' || key.startsWith('135-')).forEach(key => addTarget(key));
  } else if (pref === '120') {
    safe120.forEach(fmt => addTarget(`120-${fmt}`, 1));
  } else if (Object.hasOwn(formatRatios, pref)) {
    addTarget(pref);
  } else {
    Object.keys(formatRatios).filter(key => key === '135' || key.startsWith('135-')).forEach(key => addTarget(key));
    safe120.forEach(fmt => addTarget(`120-${fmt}`, 1));
  }
  return targets.length ? targets : [{ key: '135', ratio: 1.5, weight: 1 }];
}

function scoreAspectAgainstTargets(ratio, targets) {
  const safeRatio = Math.max(0.01, Number(ratio) || 1);
  let best = { score: 0, format: 'unknown' };
  targets.forEach(target => {
    const delta = Math.abs(safeRatio - target.ratio) / target.ratio;
    const normalized = 1 - clampBetween(delta / 0.45, 0, 1);
    const weighted = clampBetween(normalized * target.weight, 0, 1);
    if (weighted > best.score) {
      best = { score: weighted, format: target.key };
    }
  });
  return best;
}

function sanitizeBound(bound, imageWidth, imageHeight) {
  if (!bound) return null;
  const left = clampBetween(Math.floor(Number(bound.x) || 0), 0, imageWidth - 1);
  const top = clampBetween(Math.floor(Number(bound.y) || 0), 0, imageHeight - 1);
  const maxWidth = imageWidth - left;
  const maxHeight = imageHeight - top;
  if (maxWidth < 1 || maxHeight < 1) return null;
  const width = clampBetween(Math.floor(Number(bound.width) || 0), 1, maxWidth);
  const height = clampBetween(Math.floor(Number(bound.height) || 0), 1, maxHeight);
  if (width < 1 || height < 1) return null;
  return { x: left, y: top, width, height };
}

function orderPointsClockwise(points) {
  if (!Array.isArray(points) || points.length !== 4) return [];
  const center = points.reduce((acc, p) => {
    acc.x += p.x;
    acc.y += p.y;
    return acc;
  }, { x: 0, y: 0 });
  center.x /= points.length;
  center.y /= points.length;
  return [...points].sort((a, b) => {
    const angleA = Math.atan2(a.y - center.y, a.x - center.x);
    const angleB = Math.atan2(b.y - center.y, b.x - center.x);
    return angleA - angleB;
  });
}

function computeOrthogonality(points) {
  if (!Array.isArray(points) || points.length !== 4) return 0.65;
  const ordered = orderPointsClockwise(points);
  if (ordered.length !== 4) return 0.65;

  let deviationSum = 0;
  for (let i = 0; i < 4; i++) {
    const prev = ordered[(i + 3) % 4];
    const curr = ordered[i];
    const next = ordered[(i + 1) % 4];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.001 || len2 < 0.001) {
      deviationSum += 45;
      continue;
    }
    const cosTheta = clampBetween((v1x * v2x + v1y * v2y) / (len1 * len2), -1, 1);
    const angle = Math.acos(cosTheta) * 180 / Math.PI;
    deviationSum += Math.abs(90 - angle);
  }
  const avgDeviation = deviationSum / 4;
  return 1 - clampBetween(avgDeviation / 30, 0, 1);
}

function computeParallelism(points) {
  if (!Array.isArray(points) || points.length !== 4) return 0.65;
  const ordered = orderPointsClockwise(points);
  if (ordered.length !== 4) return 0.65;

  const edges = [];
  for (let i = 0; i < 4; i++) {
    const p1 = ordered[i];
    const p2 = ordered[(i + 1) % 4];
    let orientation = Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180 / Math.PI;
    if (orientation < 0) orientation += 180;
    edges.push(orientation);
  }

  const pairDelta = (a, b) => {
    let delta = Math.abs(a - b);
    if (delta > 90) delta = 180 - delta;
    return delta;
  };

  const dev1 = pairDelta(edges[0], edges[2]);
  const dev2 = pairDelta(edges[1], edges[3]);
  const avgDeviation = (dev1 + dev2) / 2;
  return 1 - clampBetween(avgDeviation / 20, 0, 1);
}

function extractApproxPoints(approxMat) {
  if (!approxMat || !approxMat.data32S) return [];
  const data = approxMat.data32S;
  const points = [];
  for (let i = 0; i + 1 < data.length; i += 2) {
    points.push({ x: data[i], y: data[i + 1] });
  }
  return points;
}

function edgePixelAt(mat, x, y) {
  if (!mat || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
  const safeX = clampBetween(Math.round(x), 0, mat.cols - 1);
  const safeY = clampBetween(Math.round(y), 0, mat.rows - 1);
  return mat.ucharPtr(safeY, safeX)[0] > 0 ? 1 : 0;
}

function computeEdgeSupport(edges, bound) {
  if (!edges || !bound) return 0;
  const left = bound.x;
  const right = bound.x + bound.width - 1;
  const top = bound.y;
  const bottom = bound.y + bound.height - 1;
  if (right <= left || bottom <= top) return 0;

  const step = Math.max(1, Math.round(Math.min(bound.width, bound.height) / 120));
  let hits = 0;
  let total = 0;

  for (let x = left; x <= right; x += step) {
    hits += edgePixelAt(edges, x, top);
    hits += edgePixelAt(edges, x, bottom);
    total += 2;
  }
  for (let y = top; y <= bottom; y += step) {
    hits += edgePixelAt(edges, left, y);
    hits += edgePixelAt(edges, right, y);
    total += 2;
  }

  return total > 0 ? clampBetween(hits / total, 0, 1) : 0;
}

function getRegionMean(integral, stride, x, y, width, height) {
  if (!integral || width <= 0 || height <= 0) return 0;
  const maxY = Math.max(0, Math.floor(integral.length / stride) - 1);
  const x1 = clampBetween(Math.round(x), 0, stride - 1);
  const y1 = clampBetween(Math.round(y), 0, maxY);
  const x2 = clampBetween(Math.round(x + width), x1, stride - 1);
  const y2 = clampBetween(Math.round(y + height), y1, maxY);
  const area = Math.max(1, (x2 - x1) * (y2 - y1));
  const idxA = y1 * stride + x1;
  const idxB = y1 * stride + x2;
  const idxC = y2 * stride + x1;
  const idxD = y2 * stride + x2;
  return (integral[idxD] - integral[idxB] - integral[idxC] + integral[idxA]) / area;
}

function addIntegralSample(integral, stride, x, y, rowSum, value, above) {
  rowSum += value;
  integral[(y + 1) * stride + (x + 1)] = above + rowSum;
  return rowSum;
}

export function buildDensityAnalysis(imageData) {
  if (!imageData) return null;
  const width = imageData.width;
  const height = imageData.height;
  const totalPixels = width * height;
  if (totalPixels < 16 || totalPixels > DENSITY_TEMPLATE_MAX_PIXELS) return null;

  const stride = width + 1;
  const luma = new Uint8ClampedArray(totalPixels);
  const lumaIntegral = new Float32Array((width + 1) * (height + 1));
  const edgeIntegral = new Float32Array((width + 1) * (height + 1));
  const chromaIntegral = new Float32Array((width + 1) * (height + 1));
  const rowEdge = new Float32Array(height);
  const colEdge = new Float32Array(width);
  const { data } = imageData;

  let chromaSum = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    luma[p] = Math.round((r * 0.299) + (g * 0.587) + (b * 0.114));
    chromaSum += Math.max(r, g, b) - Math.min(r, g, b);
  }

  for (let y = 0; y < height; y++) {
    let rowLumaSum = 0;
    let rowEdgeSum = 0;
    let rowChromaSum = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const v = luma[idx];
      const left = x > 0 ? luma[idx - 1] : v;
      const up = y > 0 ? luma[idx - width] : v;
      const edge = Math.min(255, Math.abs(v - left) + Math.abs(v - up));
      const chromaIdx = idx * 4;
      const r = data[chromaIdx];
      const g = data[chromaIdx + 1];
      const b = data[chromaIdx + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const aboveIdx = y * stride + (x + 1);

      rowLumaSum = addIntegralSample(lumaIntegral, stride, x, y, rowLumaSum, v, lumaIntegral[aboveIdx]);
      rowEdgeSum = addIntegralSample(edgeIntegral, stride, x, y, rowEdgeSum, edge, edgeIntegral[aboveIdx]);
      rowChromaSum = addIntegralSample(chromaIntegral, stride, x, y, rowChromaSum, chroma, chromaIntegral[aboveIdx]);
      rowEdge[y] += edge;
      colEdge[x] += edge;
    }
  }

  for (let y = 0; y < height; y++) rowEdge[y] /= Math.max(1, width);
  for (let x = 0; x < width; x++) colEdge[x] /= Math.max(1, height);

  return {
    width,
    height,
    stride,
    lumaIntegral,
    edgeIntegral,
    chromaIntegral,
    rowEdge,
    colEdge,
    globalChroma: chromaSum / Math.max(1, totalPixels)
  };
}

function inferFrameMaterialMode(context, analysis) {
  const filmType = String((context.settings && (context.settings.filmType || context.settings.sourceFilmType)) || 'color');
  const positiveMode = filmType === 'positive' || filmType === 'slide' || filmType === 'bwPositive';
  const bwMode = filmType === 'bw' || filmType === 'blackWhite' || filmType === 'bwNegative' || filmType === 'bwPositive';
  const lowChroma = analysis ? analysis.globalChroma < 18 : false;

  if (filmType === 'bwPositive') return 'bw-positive';
  if (bwMode) return positiveMode ? 'bw-positive' : 'bw-negative';
  if (filmType === 'color' || filmType === 'colorNegative') return 'color-negative';
  if (filmType === 'colorPositive') return 'color-positive';
  if (positiveMode) return lowChroma ? 'bw-positive' : 'color-positive';
  return lowChroma ? 'bw-negative' : 'color-negative';
}

function getFrameModeScoringProfile(mode) {
  switch (mode) {
    case 'color-positive':
      return { edgeWeight: 0.29, contrastWeight: 0.25, chromaWeight: 0.09, outsideWeight: 0.10 };
    case 'bw-negative':
      return { edgeWeight: 0.34, contrastWeight: 0.27, chromaWeight: 0.00, outsideWeight: 0.12 };
    case 'bw-positive':
      return { edgeWeight: 0.36, contrastWeight: 0.29, chromaWeight: 0.00, outsideWeight: 0.10 };
    case 'color-negative':
    default:
      return { edgeWeight: 0.30, contrastWeight: 0.24, chromaWeight: 0.06, outsideWeight: 0.12 };
  }
}

function computeBandStats(rect, analysis) {
  const minSide = Math.max(1, Math.min(rect.width, rect.height));
  const band = clampBetween(Math.round(minSide * 0.045), 4, 42);
  const outer = clampBetween(Math.round(minSide * 0.06), 5, 56);
  const left = rect.x;
  const top = rect.y;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const stride = analysis.stride;

  const insideBands = [
    { x: left, y: top, width: rect.width, height: band },
    { x: left, y: bottom - band, width: rect.width, height: band },
    { x: left, y: top, width: band, height: rect.height },
    { x: right - band, y: top, width: band, height: rect.height }
  ];
  const outsideBands = [
    { x: left, y: top - outer, width: rect.width, height: outer },
    { x: left, y: bottom, width: rect.width, height: outer },
    { x: left - outer, y: top, width: outer, height: rect.height },
    { x: right, y: top, width: outer, height: rect.height }
  ].filter(b => b.x >= 0 && b.y >= 0 && b.x + b.width <= analysis.width && b.y + b.height <= analysis.height);

  const meanFor = (integral, bands) => {
    if (!bands.length) return 0;
    let weighted = 0;
    let area = 0;
    bands.forEach(b => {
      const a = Math.max(1, b.width * b.height);
      weighted += getRegionMean(integral, stride, b.x, b.y, b.width, b.height) * a;
      area += a;
    });
    return weighted / Math.max(1, area);
  };

  return {
    innerLuma: meanFor(analysis.lumaIntegral, insideBands),
    outerLuma: meanFor(analysis.lumaIntegral, outsideBands),
    innerEdge: meanFor(analysis.edgeIntegral, insideBands),
    outerEdge: meanFor(analysis.edgeIntegral, outsideBands),
    innerChroma: meanFor(analysis.chromaIntegral, insideBands),
    outerChroma: meanFor(analysis.chromaIntegral, outsideBands),
    outsideBandCount: outsideBands.length
  };
}

function scoreSprocketLaneSupport(analysis, rect) {
  if (!analysis || !rect) return 0;
  const { width, height } = analysis;
  const crop = sanitizeBound(rect, width, height);
  if (!crop) return 0;

  const shortSide = Math.max(1, Math.min(crop.width, crop.height));
  const laneDepth = clampBetween(Math.round(shortSide * 0.16), 5, 56);
  const minLane = Math.max(4, Math.round(shortSide * 0.045));

  if (crop.width >= crop.height) {
    const topHeight = Math.min(laneDepth, crop.y);
    const bottomHeight = Math.min(laneDepth, height - (crop.y + crop.height));
    if (topHeight < minLane || bottomHeight < minLane) return 0;

    const top = getRegionMean(analysis.edgeIntegral, analysis.stride, crop.x, crop.y - topHeight, crop.width, topHeight);
    const bottom = getRegionMean(analysis.edgeIntegral, analysis.stride, crop.x, crop.y + crop.height, crop.width, bottomHeight);
    const center = getRegionMean(
      analysis.edgeIntegral,
      analysis.stride,
      crop.x + crop.width * 0.10,
      crop.y + crop.height * 0.28,
      crop.width * 0.80,
      crop.height * 0.44
    );
    const balance = 1 - clampBetween(Math.abs(top - bottom) / Math.max(1, Math.max(top, bottom)), 0, 1);
    return clampBetween(((top + bottom) * 0.5 - center * 0.52) / 18, 0, 1) * balance;
  }

  const leftWidth = Math.min(laneDepth, crop.x);
  const rightWidth = Math.min(laneDepth, width - (crop.x + crop.width));
  if (leftWidth < minLane || rightWidth < minLane) return 0;

  const left = getRegionMean(analysis.edgeIntegral, analysis.stride, crop.x - leftWidth, crop.y, leftWidth, crop.height);
  const right = getRegionMean(analysis.edgeIntegral, analysis.stride, crop.x + crop.width, crop.y, rightWidth, crop.height);
  const center = getRegionMean(
    analysis.edgeIntegral,
    analysis.stride,
    crop.x + crop.width * 0.28,
    crop.y + crop.height * 0.10,
    crop.width * 0.44,
    crop.height * 0.80
  );
  const balance = 1 - clampBetween(Math.abs(left - right) / Math.max(1, Math.max(left, right)), 0, 1);
  return clampBetween(((left + right) * 0.5 - center * 0.52) / 18, 0, 1) * balance;
}

// Detects a quiet "inter-frame gap" strip inside a candidate crop. A real
// single frame has content activity across its width; a crop spanning 1.5
// frames of a strip contains a low-edge gap column (blank film between
// frames). Returns 0 (no gap) .. 1 (pronounced gap).
function scoreInteriorGapPresence(crop, analysis) {
  if (!crop || !analysis) return 0;
  const landscape = crop.width >= crop.height;
  const along = landscape ? crop.width : crop.height;
  const across = landscape ? crop.height : crop.width;
  // Keep the scan close to the candidate edges: when a crop spans 1.5 frames
  // the gap strip sits near the 5-20% marks, not in the middle.
  const inset = along * 0.05;
  // Scan only the central band across the strip: candidates that swallowed
  // the sprocket lanes would otherwise see hole edges inside the gap column
  // and mask the quietness we are looking for.
  const bandInset = across * 0.26;
  const bandSize = across * 0.48;
  const winSize = Math.max(3, Math.round(along * 0.035));
  const step = Math.max(2, Math.round(winSize / 2));
  const start = (landscape ? crop.x : crop.y) + inset;
  const end = (landscape ? crop.x + crop.width : crop.y + crop.height) - inset - winSize;
  if (end <= start) return 0;

  const edges = [];
  const lumas = [];
  for (let pos = start; pos <= end; pos += step) {
    if (landscape) {
      edges.push(getRegionMean(analysis.edgeIntegral, analysis.stride, pos, crop.y + bandInset, winSize, bandSize));
      lumas.push(getRegionMean(analysis.lumaIntegral, analysis.stride, pos, crop.y + bandInset, winSize, bandSize));
    } else {
      edges.push(getRegionMean(analysis.edgeIntegral, analysis.stride, crop.x + bandInset, pos, bandSize, winSize));
      lumas.push(getRegionMean(analysis.lumaIntegral, analysis.stride, crop.x + bandInset, pos, bandSize, winSize));
    }
  }
  if (edges.length < 6) return 0;

  // Region means are finite, so native typed sorts give the same medians as
  // the comparator sorts of copies (#251).
  const medianEdge = Float64Array.from(edges).sort()[edges.length >> 1];
  const medianLuma = Float64Array.from(lumas).sort()[lumas.length >> 1];
  if (medianEdge < 2.5) return 0; // essentially featureless crop — cannot judge

  // A gap window is BOTH quieter than the frame content AND clearly brighter
  // (negatives: unexposed film passes the light table) or darker (positives)
  // than the median. Luma is the robust signal on low-contrast lightbox scans.
  let gapness = 0;
  for (let i = 0; i < edges.length; i++) {
    const edgeQuiet = clampBetween((medianEdge * 0.85 - edges[i]) / Math.max(1e-6, medianEdge * 0.85), 0, 1);
    const lumaDeviation = clampBetween((Math.abs(lumas[i] - medianLuma) - 8) / 26, 0, 1);
    const g = edgeQuiet * lumaDeviation;
    if (g > gapness) gapness = g;
  }
  return gapness;
}

export function scoreDensityRect(rect, target, analysis, context, options = {}) {
  if (!rect || !target || !analysis) return null;
  const crop = sanitizeBound(rect, analysis.width, analysis.height);
  if (!crop) return null;

  const imageArea = Math.max(1, analysis.width * analysis.height);
  const areaRatio = (crop.width * crop.height) / imageArea;
  if (areaRatio < 0.12 || areaRatio > 0.965) return null;

  const ratio = Math.max(crop.width, crop.height) / Math.max(1, Math.min(crop.width, crop.height));
  const aspectDelta = Math.abs(ratio - target.ratio) / target.ratio;
  const aspectScore = 1 - clampBetween(aspectDelta / 0.24, 0, 1);
  if (aspectScore <= 0) return null;

  const bandStats = computeBandStats(crop, analysis);
  const boundaryCompleteness = clampBetween(bandStats.outsideBandCount / 4, 0, 1);
  if (boundaryCompleteness < 0.5) return null;

  const frameMode = inferFrameMaterialMode(context, analysis);
  const profile = getFrameModeScoringProfile(frameMode);
  const insideEdge = getRegionMean(
    analysis.edgeIntegral,
    analysis.stride,
    crop.x + crop.width * 0.08,
    crop.y + crop.height * 0.08,
    crop.width * 0.84,
    crop.height * 0.84
  );
  const outsideEdge = bandStats.outerEdge;
  const contentTexture = clampBetween((insideEdge - outsideEdge * 0.72) / 24, 0, 1) * boundaryCompleteness;
  const boundaryEdgeContrast = clampBetween(Math.abs(bandStats.innerEdge - bandStats.outerEdge) / 18, 0, 1) * boundaryCompleteness;
  const edgeDelta = Math.max(contentTexture, boundaryEdgeContrast * 0.72);
  const borderContrast = clampBetween(Math.abs(bandStats.innerLuma - bandStats.outerLuma) / 34, 0, 1) * boundaryCompleteness;
  const chromaContrast = profile.chromaWeight > 0
    ? clampBetween(Math.abs(bandStats.innerChroma - bandStats.outerChroma) / 22, 0, 1) * boundaryCompleteness
    : 0;
  const outsideClean = clampBetween(1 - (outsideEdge / Math.max(12, insideEdge + 1)), 0, 1) * boundaryCompleteness;
  const centerX = crop.x + crop.width / 2;
  const centerY = crop.y + crop.height / 2;
  const centerDist = Math.hypot(centerX - analysis.width / 2, centerY - analysis.height / 2);
  const centerPrior = 1 - clampBetween(centerDist / (Math.hypot(analysis.width, analysis.height) * 0.34), 0, 1);
  // Sprocket candidates model a single 135 frame on a longer strip, where the
  // frame naturally covers a much smaller share of the scan than a lone frame.
  const areaTarget = options.sprocket ? 0.30 : 0.62;
  const areaScore = 1 - clampBetween(Math.abs(areaRatio - areaTarget) / 0.48, 0, 1);
  const laneScore = options.sprocket
    ? scoreSprocketLaneSupport(analysis, crop)
    : 0;
  // Penalize candidates that span across an inter-frame gap on a film strip.
  const interiorGap = scoreInteriorGapPresence(crop, analysis);

  const score = clampBetween(
    (aspectScore * 0.19) +
    (edgeDelta * profile.edgeWeight) +
    (borderContrast * profile.contrastWeight) +
    (chromaContrast * profile.chromaWeight) +
    (outsideClean * profile.outsideWeight) +
    (centerPrior * 0.10) +
    (areaScore * 0.08) +
    (laneScore * 0.08) -
    (interiorGap * 0.16),
    0,
    1
  );

  if (score < 0.34) return null;

  return {
    method: options.sprocket ? 'density-sprocket-template' : 'density-template',
    area: crop.width * crop.height,
    bound: crop,
    cropRegion: { left: crop.x, top: crop.y, width: crop.width, height: crop.height },
    minRectWidth: crop.width,
    minRectHeight: crop.height,
    minRectAngle: 0,
    points: [
      { x: crop.x, y: crop.y },
      { x: crop.x + crop.width, y: crop.y },
      { x: crop.x + crop.width, y: crop.y + crop.height },
      { x: crop.x, y: crop.y + crop.height }
    ],
    score,
    areaRatio,
    detectedFormat: target.key,
    frameMode,
    scoreBreakdown: {
      area: Number(areaScore.toFixed(3)),
      rectangularity: 1,
      orthogonality: 1,
      parallelism: 1,
      edgeSupport: Number(Math.max(edgeDelta, borderContrast).toFixed(3)),
      centerPrior: Number(centerPrior.toFixed(3)),
      aspect: Number(aspectScore.toFixed(3)),
      borderContrast: Number(borderContrast.toFixed(3)),
      boundaryCompleteness: Number(boundaryCompleteness.toFixed(3)),
      boundaryEdgeContrast: Number(boundaryEdgeContrast.toFixed(3)),
      contentTexture: Number(contentTexture.toFixed(3)),
      outsideClean: Number(outsideClean.toFixed(3)),
      chromaContrast: Number(chromaContrast.toFixed(3)),
      sprocketLane: Number(laneScore.toFixed(3)),
      interiorGap: Number(interiorGap.toFixed(3)),
      frameMode
    },
    minRect: {
      angle: 0,
      width: crop.width,
      height: crop.height
    }
  };
}

function pushDensityRectCandidate(candidates, rect, target, analysis, context, options = {}) {
  const scored = scoreDensityRect(rect, target, analysis, context, options);
  if (scored) candidates.push(scored);
}

function buildDensityTemplateCandidates(imageData, context) {
  if (imageData === context.reusablePreview && context.previewDensityCandidates) return context.previewDensityCandidates;
  const analysis = buildDensityAnalysis(imageData);
  if (!analysis) return [];
  if (imageData === context.reusablePreview) context.previewGlobalChroma = analysis.globalChroma;

  const aspectTargets = getAutoFrameAspectTargets(context);
  const candidates = [];
  const maxW = analysis.width * 0.985;
  const maxH = analysis.height * 0.985;
  const centerX = analysis.width / 2;
  const centerY = analysis.height / 2;

  aspectTargets.forEach((target) => {
    const orientations = [
      { ratio: target.ratio, portrait: false },
      { ratio: 1 / target.ratio, portrait: true }
    ];

    orientations.forEach((orientation) => {
      const ratio = orientation.ratio;
      const fitW = ratio >= 1 ? Math.min(maxW, maxH * ratio) : Math.min(maxW, maxH * ratio);
      const fitH = ratio >= 1 ? fitW / ratio : Math.min(maxH, fitW / ratio);
      if (fitW < analysis.width * 0.22 || fitH < analysis.height * 0.22) return;

      DENSITY_TEMPLATE_SCALE_FACTORS.forEach((scale) => {
        const width = fitW * scale;
        const height = fitH * scale;
        if (width < analysis.width * 0.22 || height < analysis.height * 0.22) return;
        DENSITY_TEMPLATE_OFFSETS.forEach((offsetX) => {
          DENSITY_TEMPLATE_OFFSETS.forEach((offsetY) => {
            const x = centerX - width / 2 + (analysis.width * offsetX);
            const y = centerY - height / 2 + (analysis.height * offsetY);
            pushDensityRectCandidate(candidates, { x, y, width, height }, target, analysis, context);
          });
        });
      });

      if (target.key === '135' || target.key.startsWith('135-')) {
        const shortRatios = [0.46, 0.52, 0.58, 0.64, 0.70, 0.76];
        shortRatios.forEach((shortRatio) => {
          const landscape = !orientation.portrait;
          const shortSide = (landscape ? analysis.height : analysis.width) * shortRatio;
          const width = landscape ? shortSide * target.ratio : shortSide;
          const height = landscape ? shortSide : shortSide * target.ratio;
          if (width > maxW || height > maxH) return;
          DENSITY_TEMPLATE_OFFSETS.forEach((offsetX) => {
            DENSITY_TEMPLATE_OFFSETS.forEach((offsetY) => {
              const x = centerX - width / 2 + (analysis.width * offsetX);
              const y = centerY - height / 2 + (analysis.height * offsetY);
              pushDensityRectCandidate(candidates, { x, y, width, height }, target, analysis, context, { sprocket: true });
            });
          });
        });
      }
    });
  });

  const seen = new Set();
  const result = candidates
    .sort((a, b) => b.score - a.score)
    .filter((candidate) => {
      const key = [
        candidate.detectedFormat,
        Math.round(candidate.bound.x / 4),
        Math.round(candidate.bound.y / 4),
        Math.round(candidate.bound.width / 4),
        Math.round(candidate.bound.height / 4)
      ].join(':');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 18);
  const hasPixel = turnedPreviewHasPixel(turnedPreviewSources.get(imageData), analysis.width, analysis.height);
  for (const candidate of result) {
    candidate.scoreBreakdown.sides = measureTemplateSides(candidate.bound, analysis, hasPixel)
      .map(side => side && Object.fromEntries(Object.entries(side).map(([key, value]) => [key, Number(value.toFixed(2))])));
  }
  // The preview's initial and zero-angle contour passes share exactly the same
  // pixels/settings. Retain only the small candidate list, not the three large
  // density integral planes. Other rotation candidates are never cached here.
  if (imageData === context.reusablePreview) context.previewDensityCandidates = result;
  return result;
}

function scoreFrameCandidate(candidate, context) {
  if (!candidate || !context) return null;
  const { imageWidth, imageHeight, imageArea, edges, aspectTargets, scoreWeights } = context;
  const bound = sanitizeBound(candidate.bound, imageWidth, imageHeight);
  if (!bound) return null;

  const area = Math.max(1, Number(candidate.area) || (bound.width * bound.height));
  const areaRatio = area / imageArea;
  const rectWidth = Math.max(1, Number(candidate.minRectWidth) || bound.width);
  const rectHeight = Math.max(1, Number(candidate.minRectHeight) || bound.height);
  const rectArea = Math.max(1, rectWidth * rectHeight);
  const rectangularity = clampBetween(area / rectArea, 0, 1);

  const areaCoverage = clampBetween(areaRatio / 0.88, 0, 1);
  const overshootPenalty = areaRatio > 0.97 ? clampBetween((areaRatio - 0.97) / 0.03, 0, 1) * 0.35 : 0;
  const areaScore = clampBetween(areaCoverage - overshootPenalty, 0, 1);

  const points = Array.isArray(candidate.points) ? candidate.points : [];
  const orthogonality = clampBetween(Number(candidate.orthogonalityHint), 0, 1) || computeOrthogonality(points);
  const parallelism = clampBetween(Number(candidate.parallelismHint), 0, 1) || computeParallelism(points);
  const edgeSupport = computeEdgeSupport(edges, bound);

  const centerX = bound.x + (bound.width / 2);
  const centerY = bound.y + (bound.height / 2);
  const centerDist = Math.hypot(centerX - (imageWidth / 2), centerY - (imageHeight / 2));
  const centerPrior = 1 - clampBetween(centerDist / (Math.hypot(imageWidth, imageHeight) * 0.45), 0, 1);

  const ratio = Math.max(rectWidth, rectHeight) / Math.max(1, Math.min(rectWidth, rectHeight));
  const aspect = scoreAspectAgainstTargets(ratio, aspectTargets);

  const score = (
    areaScore * scoreWeights.area +
    rectangularity * scoreWeights.rectangularity +
    orthogonality * scoreWeights.orthogonality +
    parallelism * scoreWeights.parallelism +
    edgeSupport * scoreWeights.edgeSupport +
    centerPrior * scoreWeights.centerPrior +
    aspect.score * scoreWeights.aspect
  );

  return {
    ...candidate,
    bound,
    score: clampBetween(score, 0, 1),
    areaRatio,
    detectedFormat: aspect.format,
    scoreBreakdown: {
      area: Number(areaScore.toFixed(3)),
      rectangularity: Number(rectangularity.toFixed(3)),
      orthogonality: Number(orthogonality.toFixed(3)),
      parallelism: Number(parallelism.toFixed(3)),
      edgeSupport: Number(edgeSupport.toFixed(3)),
      centerPrior: Number(centerPrior.toFixed(3)),
      aspect: Number(aspect.score.toFixed(3))
    },
    minRect: {
      angle: Number(candidate.minRectAngle) || 0,
      width: rectWidth,
      height: rectHeight
    }
  };
}

// Keep the existing weak cache across repeated calls on the same small source;
// the new edge/density caches below remain bounded to one detection context.
const houghCandidateByImage = new WeakMap();

function buildHoughCandidate(edges, imageWidth, imageHeight) {
  if (!globalThis.cv.HoughLinesP) return null;
  const lines = new globalThis.cv.Mat();
  try {
    const minDim = Math.min(imageWidth, imageHeight);
    globalThis.cv.HoughLinesP(
      edges,
      lines,
      1,
      Math.PI / 180,
      70,
      Math.max(40, Math.round(minDim * 0.25)),
      Math.max(8, Math.round(minDim * 0.02))
    );

    if (!lines.rows || !lines.data32S) return null;
    const data = lines.data32S;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    let hCount = 0;
    let vCount = 0;

    for (let i = 0, count = houghLineCount(lines); i < count; i++) {
      const idx = i * 4;
      const x1 = data[idx];
      const y1 = data[idx + 1];
      const x2 = data[idx + 2];
      const y2 = data[idx + 3];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length = Math.hypot(dx, dy);
      if (length < minDim * 0.18) continue;

      let angle = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
      if (angle > 90) angle = 180 - angle;

      if (angle <= 16) {
        hCount++;
      } else if (angle >= 74) {
        vCount++;
      } else {
        continue;
      }

      left = Math.min(left, x1, x2);
      right = Math.max(right, x1, x2);
      top = Math.min(top, y1, y2);
      bottom = Math.max(bottom, y1, y2);
    }

    if (hCount < 2 || vCount < 2) return null;
    if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
      return null;
    }

    const margin = Math.round(minDim * 0.006);
    const bound = sanitizeBound({
      x: left - margin,
      y: top - margin,
      width: (right - left) + margin * 2,
      height: (bottom - top) + margin * 2
    }, imageWidth, imageHeight);
    if (!bound) return null;

    return {
      method: 'hough',
      area: bound.width * bound.height,
      bound,
      minRectWidth: bound.width,
      minRectHeight: bound.height,
      minRectAngle: 0,
      points: [
        { x: bound.x, y: bound.y },
        { x: bound.x + bound.width, y: bound.y },
        { x: bound.x + bound.width, y: bound.y + bound.height },
        { x: bound.x, y: bound.y + bound.height }
      ],
      orthogonalityHint: 1,
      parallelismHint: 1
    };
  } catch (err) {
    console.warn('Hough candidate failed:', err);
    return null;
  } finally {
    lines.delete();
  }
}

export function detectFrameCandidatesWithCv(imageData, context, options = {}) {
  if (!(globalThis.cv && globalThis.cv.Mat) || !imageData) return [];

  const minAreaRatio = Number.isFinite(options.minAreaRatio) ? options.minAreaRatio : 0.05;
  const retrievalMode = options.retrievalMode === 'external' ? globalThis.cv.RETR_EXTERNAL : globalThis.cv.RETR_LIST;
  const aspectTargets = getAutoFrameAspectTargets(context);
  const cachedEdges = imageData === context.reusablePreview ? context.previewEdges : null;
  const src = cachedEdges ? null : globalThis.cv.matFromImageData(imageData);
  const imageWidth = imageData.width;
  const imageHeight = imageData.height;
  const imageArea = Math.max(1, imageWidth * imageHeight);

  let gray = null;
  let claheEnhanced = null;
  let topHat = null;
  let blackHat = null;
  let merged = null;
  let blurred = null;
  let edges = null;
  let kernel3 = null;
  let kernel7 = null;
  let contours = null;
  let hierarchy = null;

  try {
    contours = new globalThis.cv.MatVector();
    hierarchy = new globalThis.cv.Mat();
    if (cachedEdges) {
      edges = new globalThis.cv.Mat(imageHeight, imageWidth, globalThis.cv.CV_8UC1);
      edges.data.set(cachedEdges);
    } else {
      gray = new globalThis.cv.Mat();
      claheEnhanced = new globalThis.cv.Mat();
      topHat = new globalThis.cv.Mat();
      blackHat = new globalThis.cv.Mat();
      merged = new globalThis.cv.Mat();
      blurred = new globalThis.cv.Mat();
      edges = new globalThis.cv.Mat();
      kernel3 = globalThis.cv.getStructuringElement(globalThis.cv.MORPH_RECT, new globalThis.cv.Size(3, 3));
      kernel7 = globalThis.cv.getStructuringElement(globalThis.cv.MORPH_RECT, new globalThis.cv.Size(7, 7));
      globalThis.cv.cvtColor(src, gray, globalThis.cv.COLOR_RGBA2GRAY);
      let claheApplied = false;
      let clahe = null;
      try {
        if (globalThis.cv.createCLAHE && typeof globalThis.cv.createCLAHE === 'function') {
          clahe = globalThis.cv.createCLAHE(2.0, new globalThis.cv.Size(8, 8));
        } else if (globalThis.cv.CLAHE && typeof globalThis.cv.CLAHE === 'function') {
          clahe = new globalThis.cv.CLAHE(2.0, new globalThis.cv.Size(8, 8));
        }
        if (clahe && typeof clahe.apply === 'function') {
          clahe.apply(gray, claheEnhanced);
          claheApplied = true;
        }
      } catch (err) {
        claheApplied = false;
      } finally {
        if (clahe && typeof clahe.delete === 'function') {
          clahe.delete();
        }
      }
      if (!claheApplied) {
        globalThis.cv.equalizeHist(gray, claheEnhanced);
      }
      globalThis.cv.morphologyEx(claheEnhanced, topHat, globalThis.cv.MORPH_TOPHAT, kernel7);
      globalThis.cv.morphologyEx(claheEnhanced, blackHat, globalThis.cv.MORPH_BLACKHAT, kernel7);
      globalThis.cv.addWeighted(claheEnhanced, 1.0, topHat, 0.7, 0, merged);
      globalThis.cv.addWeighted(merged, 1.0, blackHat, -0.45, 0, merged);
      globalThis.cv.GaussianBlur(merged, blurred, new globalThis.cv.Size(5, 5), 0, 0, globalThis.cv.BORDER_DEFAULT);
      globalThis.cv.Canny(blurred, edges, 40, 140, 3, false);
      globalThis.cv.dilate(edges, edges, kernel3, new globalThis.cv.Point(-1, -1), 1);
      // Copy before findContours, whose mutation behaviour differs across CV
      // versions. Cache lifetime is this single detection, never the next file.
      if (imageData === context.reusablePreview) context.previewEdges = edges.data.slice();
    }

    const candidates = [];
    globalThis.cv.findContours(edges, contours, hierarchy, retrievalMode, globalThis.cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      let approx = null;
      try {
        const area = Math.abs(globalThis.cv.contourArea(contour));
        if (area < imageArea * minAreaRatio) continue;

        const bound = globalThis.cv.boundingRect(contour);
        const minRect = globalThis.cv.minAreaRect(contour);
        const perimeter = globalThis.cv.arcLength(contour, true);
        approx = new globalThis.cv.Mat();
        globalThis.cv.approxPolyDP(contour, approx, Math.max(2, perimeter * 0.02), true);
        const approxPoints = extractApproxPoints(approx);

        const scored = scoreFrameCandidate({
          method: 'contour',
          area,
          bound,
          minRectWidth: minRect.size.width,
          minRectHeight: minRect.size.height,
          minRectAngle: minRect.angle,
          points: approxPoints.length === 4 ? approxPoints : []
        }, {
          imageWidth,
          imageHeight,
          imageArea,
          edges,
          aspectTargets,
          scoreWeights: context.scoreWeights
        });
        if (scored) candidates.push(scored);
      } finally {
        contour.delete();
        if (approx) approx.delete();
      }
    }

    // The Hough bound depends only on the edge map, which is a pure function
    // of the image: the preview is analysed once for candidates and again at
    // angle 0 for the axis-aligned crop, so the second pass reuses the first.
    let houghCandidate = houghCandidateByImage.get(imageData);
    if (houghCandidate === undefined) {
      houghCandidate = buildHoughCandidate(edges, imageWidth, imageHeight);
      houghCandidateByImage.set(imageData, houghCandidate);
    }
    if (houghCandidate) {
      const scoredHough = scoreFrameCandidate(houghCandidate, {
        imageWidth,
        imageHeight,
        imageArea,
        edges,
        aspectTargets,
        scoreWeights: context.scoreWeights
      });
      if (scoredHough) candidates.push(scoredHough);
    }

    candidates.push(...buildDensityTemplateCandidates(imageData, context));

    return candidates
      .filter(candidate => candidate.areaRatio >= minAreaRatio)
      .sort((a, b) => b.score - a.score)
      .slice(0, 16);
  } catch (err) {
    console.error('OpenCV border analysis failed:', err);
    return buildDensityTemplateCandidates(imageData, context)
      .filter(candidate => candidate.areaRatio >= minAreaRatio)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
  } finally {
    if (src) src.delete();
    if (gray) gray.delete();
    if (claheEnhanced) claheEnhanced.delete();
    if (topHat) topHat.delete();
    if (blackHat) blackHat.delete();
    if (merged) merged.delete();
    if (blurred) blurred.delete();
    if (edges) edges.delete();
    if (kernel3) kernel3.delete();
    if (kernel7) kernel7.delete();
    if (contours) contours.delete();
    if (hierarchy) hierarchy.delete();
  }
}

// Straightening angles to try in the fallback path, from the minimum-area
// rectangles of the contour candidates. Only the tilt matters: a frame that
// lies sideways in the scan is cropped as a portrait box, it is never rotated
// by a right angle. The old ±90° / 180° variants let a borderless camera
// scan come back rotated by 90° with a "high confidence" box covering the
// whole capture.
export function buildRotationCandidates(baseCandidates = []) {
  const angleSet = new Set([0]);
  baseCandidates.slice(0, 4).forEach(candidate => {
    const minRect = candidate && candidate.minRect ? candidate.minRect : null;
    if (!minRect) return;
    const angle = Number(minRect.angle) || 0;
    // OpenCV versions disagree on the sign convention, so both are tried.
    [angle, -angle].forEach(raw => {
      const quantized = Math.round(normalizeAxisDelta(raw) * 10) / 10;
      angleSet.add(Math.abs(quantized) <= 0.1 ? 0 : quantized);
    });
  });
  return Array.from(angleSet);
}

/**
 * How many sides of the image a crop touches (within `tolerance` px, by
 * default 0.6 % of the short side). A frame window sits inside the rebate or
 * holder on every side; a box on two or more edges is the capture itself or
 * a frame cut off by it, never a window to auto-apply.
 */
export function countCropEdgeContacts(cropRegion, image, tolerance = null) {
  if (!cropRegion || !image || !(image.width > 0) || !(image.height > 0)) return 0;
  const tol = Number.isFinite(tolerance)
    ? tolerance
    : Math.max(2, Math.round(Math.min(image.width, image.height) * 0.006));
  let contacts = 0;
  if (cropRegion.left <= tol) contacts++;
  if (cropRegion.top <= tol) contacts++;
  if (image.width - (cropRegion.left + cropRegion.width) <= tol) contacts++;
  if (image.height - (cropRegion.top + cropRegion.height) <= tol) contacts++;
  return contacts;
}

function normalizeAxisDelta(angle) {
  let normalized = normalizeAngleDegrees(Number(angle) || 0);
  while (normalized > 90) normalized -= 180;
  while (normalized <= -90) normalized += 180;
  if (normalized > 45) normalized -= 90;
  if (normalized <= -45) normalized += 90;
  return normalized;
}

function mergeAngleCandidates(...candidateGroups) {
  const angleSet = new Set([0]);
  candidateGroups.flat().forEach((angle) => {
    const normalized = normalizeAngleDegrees(Number(angle) || 0);
    const quantized = Math.abs(normalized) < 0.12 ? 0 : Math.round(normalized * 10) / 10;
    angleSet.add(quantized);
  });
  return Array.from(angleSet).sort((a, b) => Math.abs(a) - Math.abs(b));
}

function buildLineOrientationRotationCandidates(imageData) {
  if (!(globalThis.cv && globalThis.cv.Mat && globalThis.cv.HoughLinesP) || !imageData) return [];
  const src = globalThis.cv.matFromImageData(imageData);
  let gray = null;
  let blurred = null;
  let edges = null;
  let lines = null;
  try {
    const width = src.cols;
    const height = src.rows;
    const minDim = Math.min(width, height);
    if (minDim < 80) return [];

    gray = new globalThis.cv.Mat();
    blurred = new globalThis.cv.Mat();
    edges = new globalThis.cv.Mat();
    lines = new globalThis.cv.Mat();

    globalThis.cv.cvtColor(src, gray, globalThis.cv.COLOR_RGBA2GRAY);
    globalThis.cv.GaussianBlur(gray, blurred, new globalThis.cv.Size(5, 5), 0, 0, globalThis.cv.BORDER_DEFAULT);
    globalThis.cv.Canny(blurred, edges, 35, 120, 3, false);
    globalThis.cv.HoughLinesP(
      edges,
      lines,
      1,
      Math.PI / 180,
      58,
      Math.max(34, Math.round(minDim * 0.18)),
      Math.max(7, Math.round(minDim * 0.016))
    );

    if (!lines.rows || !lines.data32S) return [];
    const bins = new Map();
    let totalWeight = 0;
    const data = lines.data32S;
    for (let i = 0, count = houghLineCount(lines); i < count; i++) {
      const idx = i * 4;
      const x1 = data[idx];
      const y1 = data[idx + 1];
      const x2 = data[idx + 2];
      const y2 = data[idx + 3];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const length = Math.hypot(dx, dy);
      if (length < minDim * 0.16) continue;

      const rawAngle = Math.atan2(dy, dx) * 180 / Math.PI;
      const axisDelta = normalizeAxisDelta(rawAngle);
      if (Math.abs(axisDelta) > 35) continue;
      const bin = Math.round(axisDelta * 2) / 2;
      const weight = length * (1 - clampBetween(Math.abs(axisDelta) / 42, 0, 0.45));
      bins.set(bin, (bins.get(bin) || 0) + weight);
      totalWeight += weight;
    }

    if (totalWeight <= 0 || bins.size === 0) return [];
    return Array.from(bins.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .filter(([, weight]) => weight / totalWeight >= 0.16)
      .map(([delta]) => -delta)
      .filter(angle => Math.abs(angle) >= 0.2);
  } catch (err) {
    console.warn('Auto frame line orientation failed:', err);
    return [];
  } finally {
    src.delete();
    if (gray) gray.delete();
    if (blurred) blurred.delete();
    if (edges) edges.delete();
    if (lines) lines.delete();
  }
}

function getAutoFrameTargetRatiosForFormat(formatKey, context) {
  const direct = context.formatRatios[formatKey];
  if (Number.isFinite(direct)) return [direct];
  const fallback = getAutoFrameAspectTargets(context)
    .map(target => target.ratio)
    .filter(ratio => Number.isFinite(ratio) && ratio > 0.01);
  return fallback.length ? fallback : [context.formatRatios['135'] || 1.5];
}

function evaluateAutoFrameCropRegion(cropRegion, imageData, detectedFormat, candidate, context) {
  if (!cropRegion || !imageData) {
    return {
      isValid: false,
      areaRatio: 0,
      aspectDelta: 1,
      aspectScore: 0,
      areaScore: 0,
      edgeSupport: 0,
      shortEdgeCoverage: 0
    };
  }

  const totalArea = Math.max(1, imageData.width * imageData.height);
  const cropArea = Math.max(1, cropRegion.width * cropRegion.height);
  const areaRatio = cropArea / totalArea;
  const ratio = Math.max(cropRegion.width, cropRegion.height) / Math.max(1, Math.min(cropRegion.width, cropRegion.height));
  const targetRatios = getAutoFrameTargetRatiosForFormat(detectedFormat, context);
  let bestAspectDelta = Infinity;
  targetRatios.forEach((targetRatio) => {
    const delta = Math.abs(ratio - targetRatio) / targetRatio;
    if (delta < bestAspectDelta) bestAspectDelta = delta;
  });
  if (!Number.isFinite(bestAspectDelta)) bestAspectDelta = 1;

  const hasKnownFormat = Number.isFinite(context.formatRatios[detectedFormat]);
  const aspectTolerance = hasKnownFormat ? 0.34 : 0.42;
  const areaScore = clampBetween((areaRatio - 0.08) / 0.86, 0, 1);
  const aspectScore = 1 - clampBetween(bestAspectDelta / aspectTolerance, 0, 1);
  const shortEdgeCoverage = Math.min(cropRegion.width / imageData.width, cropRegion.height / imageData.height);
  const edgeSupport = candidate && candidate.scoreBreakdown
    ? clampBetween(Number(candidate.scoreBreakdown.edgeSupport) || 0, 0, 1)
    : 0.5;

  const isValid = areaRatio >= 0.10
    && areaRatio <= 0.975
    && bestAspectDelta <= aspectTolerance
    && shortEdgeCoverage >= 0.22
    && edgeSupport >= 0.12;

  return {
    isValid,
    areaRatio: Number(areaRatio.toFixed(4)),
    aspectDelta: Number(bestAspectDelta.toFixed(4)),
    aspectScore: Number(aspectScore.toFixed(3)),
    areaScore: Number(areaScore.toFixed(3)),
    edgeSupport: Number(edgeSupport.toFixed(3)),
    shortEdgeCoverage: Number(shortEdgeCoverage.toFixed(3)),
    aspectTolerance: Number(aspectTolerance.toFixed(3))
  };
}

// What each side of a template rectangle shows of a real frame boundary. A
// frame's side is a step that keeps its sign along the whole side (film base
// or holder outside, picture inside); a rectangle laid over picture content
// has sides where the step comes and goes with the scene. Read from the
// integral images, 16 segments a side: a few hundred lookups a rectangle.
const TEMPLATE_SIDE_SEGMENTS = 16;
// The fallback tries the preview turned by a few degrees. The turned picture
// has empty corners, and a rectangle near its edges read them as film base:
// the picture it was turned from (anglePassStage) says where pixels are.
const turnedPreviewSources = new WeakMap();
export function turnedPreviewHasPixel(source, width, height) {
  if (!source) return null;
  // The rotators (rotatePreviewImageData, the canvas, the 16-bit core) share
  // one inverse map: the source point of (dx, dy) from the centre is
  // (dx cos + dy sin, dy cos - dx sin).
  const radians = source.angle * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const halfW = source.width / 2 - 1, halfH = source.height / 2 - 1;
  return (x, y) => {
    const dx = x - width / 2, dy = y - height / 2;
    return Math.abs(dx * cos + dy * sin) <= halfW && Math.abs(dy * cos - dx * sin) <= halfH;
  };
}
export function measureTemplateSides(rect, analysis, hasPixel = null) {
  const minSide = Math.max(1, Math.min(rect.width, rect.height));
  const band = clampBetween(Math.round(minSide * 0.045), 4, 42);
  const outer = clampBetween(Math.round(minSide * 0.06), 5, 56);
  const { stride, lumaIntegral, width, height } = analysis;
  const left = rect.x, top = rect.y, right = rect.x + rect.width, bottom = rect.y + rect.height;
  const sides = [
    { horizontal: true, start: left, length: rect.width, inner: top, outerAt: top - outer },
    { horizontal: true, start: left, length: rect.width, inner: bottom - band, outerAt: bottom },
    { horizontal: false, start: top, length: rect.height, inner: left, outerAt: left - outer },
    { horizontal: false, start: top, length: rect.height, inner: right - band, outerAt: right }
  ];
  return sides.map((side) => {
    const limit = side.horizontal ? height : width;
    if (side.outerAt < 0 || side.outerAt + outer > limit) return null;
    const from = side.start + side.length * 0.06;
    const step = (side.length * 0.88) / TEMPLATE_SIDE_SEGMENTS;
    const inner = new Float32Array(TEMPLATE_SIDE_SEGMENTS);
    const outside = new Float32Array(TEMPLATE_SIDE_SEGMENTS);
    const steps = new Float32Array(TEMPLATE_SIDE_SEGMENTS);
    let positive = 0, negative = 0, empty = 0;
    // The outside band's far edge, where a turned preview runs out first.
    const far = side.outerAt < side.inner ? side.outerAt : side.outerAt + outer;
    for (let i = 0; i < TEMPLATE_SIDE_SEGMENTS; i++) {
      const at = from + step * i;
      if (hasPixel && !(side.horizontal ? hasPixel(at + step / 2, far) : hasPixel(far, at + step / 2))) empty++;
      inner[i] = side.horizontal
        ? getRegionMean(lumaIntegral, stride, at, side.inner, step, band)
        : getRegionMean(lumaIntegral, stride, side.inner, at, band, step);
      outside[i] = side.horizontal
        ? getRegionMean(lumaIntegral, stride, at, side.outerAt, step, outer)
        : getRegionMean(lumaIntegral, stride, side.outerAt, at, outer, step);
      const delta = outside[i] - inner[i];
      steps[i] = Math.abs(delta);
      if (delta > 5) positive++; else if (delta < -5) negative++;
    }
    if (empty * 4 > TEMPLATE_SIDE_SEGMENTS) return null;
    const spread = (values) => {
      let sum = 0, squares = 0;
      for (const v of values) { sum += v; squares += v * v; }
      const mean = sum / values.length;
      return Math.sqrt(Math.max(0, squares / values.length - mean * mean));
    };
    return {
      consistency: Math.max(positive, negative) / TEMPLATE_SIDE_SEGMENTS,
      step: steps.slice().sort()[TEMPLATE_SIDE_SEGMENTS >> 1],
      outerSpread: spread(outside),
      innerSpread: spread(inner)
    };
  });
}

// Sides that are a boundary: the step between outside and inside keeps its
// sign over four fifths of the side and is 20 levels at the median. True
// frames measured 0.81-1.00 and 31-136 on every side (the bordered RAW set);
// rectangles over picture content rarely reach it on two.
const TEMPLATE_SIDE_CONSISTENCY = 0.8;
const TEMPLATE_SIDE_STEP = 20;
export function countTemplateBoundarySides(sides) {
  let count = 0;
  for (const side of sides) {
    if (side && side.consistency >= TEMPLATE_SIDE_CONSISTENCY && side.step >= TEMPLATE_SIDE_STEP) count++;
  }
  return count;
}

function isDensityTemplateCandidate(candidate) {
  return Boolean(candidate && typeof candidate.method === 'string' && candidate.method.startsWith('density'));
}

export function getDensityTemplateReliability(candidate, validation) {
  if (!isDensityTemplateCandidate(candidate)) {
    return { usable: true, confidenceCap: 1 };
  }

  const breakdown = candidate.scoreBreakdown || {};
  const boundaryCompleteness = clampBetween(Number(breakdown.boundaryCompleteness) || 0, 0, 1);
  const boundaryStrength = Math.max(
    Number(breakdown.borderContrast) || 0,
    Number(breakdown.edgeSupport) || 0,
    Number(breakdown.boundaryEdgeContrast) || 0
  );
  const contentTexture = clampBetween(Number(breakdown.contentTexture) || 0, 0, 1);
  const outsideClean = clampBetween(Number(breakdown.outsideClean) || 0, 0, 1);
  const sprocketLane = clampBetween(Number(breakdown.sprocketLane) || 0, 0, 1);
  const aspectScore = validation && Number.isFinite(validation.aspectScore) ? validation.aspectScore : 0;
  const areaRatio = validation && Number.isFinite(validation.areaRatio) ? validation.areaRatio : 1;
  const is135 = candidate.detectedFormat === '135' || candidate.detectedFormat?.startsWith('135-');
  const strong35mm = is135
    && sprocketLane >= 0.24
    && boundaryStrength >= 0.24
    && outsideClean >= 0.12
    && boundaryCompleteness >= 0.5;

  const strongImageWindow = boundaryCompleteness >= 0.75
    && boundaryStrength >= 0.44
    && outsideClean >= 0.20
    && contentTexture >= 0.08
    && aspectScore >= 0.78
    && areaRatio <= 0.93;

  const moderateImageWindow = boundaryCompleteness >= 0.75
    && boundaryStrength >= 0.34
    && outsideClean >= 0.18
    && contentTexture >= 0.06
    && aspectScore >= 0.84
    && areaRatio <= 0.88;

  if (!strong35mm && !strongImageWindow && !moderateImageWindow) {
    return { usable: false, confidenceCap: 0 };
  }
  // The band means above compare all four sides at once, which picture
  // content satisfies easily (sky over ground, a wall beside a window): on
  // camera scans where the frame fills the capture, every template was a
  // rectangle laid over the scene. Three sides have to be boundaries of
  // their own (measureTemplateSides).
  if (Array.isArray(breakdown.sides) && countTemplateBoundarySides(breakdown.sides) < 3) {
    return { usable: false, confidenceCap: 0 };
  }

  let confidenceCap = 0.66;
  if (strong35mm) confidenceCap = 0.78;
  // 比率テンプレートは実境界の検出とは区別し、穴列の裏付けがなければ要確認。
  // 高信頼の 120 は detectImageWindow の四辺・四隅の経路で扱う。
  if (strongImageWindow) confidenceCap = Math.max(confidenceCap, 0.74);
  if (!strong35mm) confidenceCap = Math.min(confidenceCap, 0.68);

  return { usable: true, confidenceCap };
}

function computeAutoFrameAnglePenalty(angle) {
  const absAngle = Math.abs(normalizeAngleDegrees(Number(angle) || 0));
  if (absAngle <= 0.12) return 0;
  const remainder = absAngle % 90;
  const distanceToRightAngle = Math.min(remainder, 90 - remainder);
  const offAxisPenalty = clampBetween(distanceToRightAngle / 22, 0, 1) * 0.16;
  const magnitudePenalty = clampBetween(absAngle / 120, 0, 1) * 0.07;
  return clampBetween(offAxisPenalty + magnitudePenalty, 0, 0.25);
}

function buildCropRegionFromBound(bound, imageData, marginRatio, context) {
  if (!bound || !imageData) return null;
  const safeMarginRatio = Number.isFinite(marginRatio) ? marginRatio : 0.02;
  const margin = Math.round(Math.min(imageData.width, imageData.height) * Math.max(0, safeMarginRatio));
  const left = clampBetween(bound.x - margin, 0, imageData.width - 1);
  const top = clampBetween(bound.y - margin, 0, imageData.height - 1);
  const maxWidth = imageData.width - left;
  const maxHeight = imageData.height - top;
  const width = clampBetween(bound.width + margin * 2, 1, maxWidth);
  const height = clampBetween(bound.height + margin * 2, 1, maxHeight);
  return context.sanitizeCropRegion({ left, top, width, height }, imageData);
}

function scaleCropRegion(cropRegion, sourceWidth, sourceHeight, targetImageData, context) {
  if (!cropRegion || !targetImageData || !sourceWidth || !sourceHeight) return null;
  const scaleX = targetImageData.width / sourceWidth;
  const scaleY = targetImageData.height / sourceHeight;
  return context.sanitizeCropRegion({
    left: Math.round(cropRegion.left * scaleX),
    top: Math.round(cropRegion.top * scaleY),
    width: Math.round(cropRegion.width * scaleX),
    height: Math.round(cropRegion.height * scaleY)
  }, targetImageData);
}

function detectAxisAlignedCropRegion(imageData, marginRatio, context) {
  const candidates = detectFrameCandidatesWithCv(imageData, context, {
    minAreaRatio: 0.04,
    retrievalMode: 'external'
  });
  if (!candidates.length) return null;

  for (const candidate of candidates) {
    const cropRegion = candidate.cropRegion
      ? context.sanitizeCropRegion(candidate.cropRegion, imageData)
      : buildCropRegionFromBound(candidate.bound, imageData, marginRatio, context);
    if (!cropRegion) continue;
    // A box on two or more image edges is not a window (see countCropEdgeContacts).
    const edgeContacts = countCropEdgeContacts(cropRegion, imageData);
    if (edgeContacts >= 2) continue;
    const validation = evaluateAutoFrameCropRegion(cropRegion, imageData, candidate.detectedFormat, candidate, context);
    if (!validation.isValid) continue;
    const reliability = getDensityTemplateReliability(candidate, validation);
    if (!reliability.usable) continue;
    const confidence = Math.min(reliability.confidenceCap, clampBetween(
      (candidate.score * 0.62) +
      (Math.min(validation.areaRatio / 0.92, 1) * 0.16) +
      (validation.aspectScore * 0.16) +
      (validation.edgeSupport * 0.06),
      0,
      1
    ));
    return {
      cropRegion,
      confidence,
      confidenceCap: reliability.confidenceCap,
      candidate,
      validation,
      edgeContacts
    };
  }
  return null;
}

export function inferAutoFrameConfidenceLevel(confidence, settings = {}) {
  const high = Number.isFinite(settings.highConfidence) ? settings.highConfidence : 0.72;
  const min = Number.isFinite(settings.minConfidence) ? settings.minConfidence : 0.55;
  if (confidence >= high) return 'high';
  if (confidence >= min) return 'medium';
  return 'low';
}

// Wall time per stage, attached to the result as `stageMs` (outside
// `diagnostics`, which must stay deterministic: the smoke suite compares the
// worker's diagnostics with a main-thread run) so the app can log where a
// slow detection spent its time.
function createStageClock() {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const stages = {};
  let last = now();
  return {
    mark(stage) {
      const t = now();
      stages[stage] = Math.round((stages[stage] || 0) + (t - last));
      last = t;
    },
    stages
  };
}

/**
 * The state of one detection (#252 part 4), shared by the serial detector
 * below and the parallel one (workers/autoFrameParallel.js), which run the
 * same stage functions in the same order and differ only in where each
 * independent stage runs: the preview, the window search (contour variants,
 * line channel units, tail), the fallback (preview candidates and line
 * angles, one pass per angle) and the full-resolution finish.
 */
// The exposed area of film in a holder stands in for a frame that leaves
// more than this share of its length outside at an end; its confidence.
const FILM_AREA_CUT = 0.04;
const FILM_AREA_CONFIDENCE = 0.74;
const EDGE_BANDS = 'edge-bands';

export function beginFrameDetection(imageData, options = {}) {
  if (!imageData || !(globalThis.cv && globalThis.cv.Mat)) return null;
  const context = getAnalyzerContext(options);
  if (!context.rotateImageData) return null;
  const rotatedOutput = options.rotatedOutput === 'none' ? 'none' : 'full';
  const deferFullResolution = options.deferFullResolution === true;
  const deterministicPreview = context.settings.deterministicPreview === true;
  const clock = createStageClock();
  const withStages = (found) => {
    const settled = found?.needsFullResolution || found?.requiresReview || found?.pictures || found?.diagnostics?.method === EDGE_BANDS;
    const result = settled ? found : filmAreaFrame(standsAlone(found));
    if (result) result.stageMs = clock.stages;
    return result;
  };
  // The full frame rotated by `angle`: its size always, its pixels on demand.
  const fullFrame = (angle) => {
    const turned = Math.abs(angle) >= 0.001;
    const size = turned ? rotatedDimensions(imageData.width, imageData.height, angle)
      : { width: imageData.width, height: imageData.height };
    let pixels = turned ? null : imageData;
    return {
      width: size.width,
      height: size.height,
      isSource: !turned,
      needsDeferral: turned && deferFullResolution,
      pixels() {
        if (!pixels) {
          pixels = context.rotateImageData(imageData, angle);
          this.width = pixels.width;
          this.height = pixels.height;
        }
        return pixels;
      }
    };
  };
  // Film, light or the holder lies around a picture. Where the picture goes
  // on outside a frame, the frame was a window, a poster or a table in it.
  const standsAlone = (found) => {
    if (!found?.cropRegion || !found.rotatedWidth) return found;
    const { left, top, width, height } = found.cropRegion, turn = (found.angle || 0) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const across = previewData.width / imageData.width, down = previewData.height / imageData.height;
    const corners = [[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => {
      const dx = x - found.rotatedWidth / 2, dy = y - found.rotatedHeight / 2;
      return { x: (imageData.width / 2 + dx * cos + dy * sin) * across, y: (imageData.height / 2 - dx * sin + dy * cos) * down };
    });
    const goesOn = pictureGoesOn(previewData, corners);
    clock.mark('surround');
    return goesOn ? null : found;
  };
  // Film in a holder whose pictures fill it from end to end with no frame
  // lines of unexposed film (a camera that puts several small pictures on a
  // frame, overlapping frames): no window and no format fits, and a template
  // of one cuts through pictures. The exposed area between the perforations
  // is the frame then (scanPictureArea): when nothing was found, or when a
  // template leaves exposed film outside at an end with no frame line there.
  const filmAreaFrame = (found) => {
    let area = null;
    try { area = scanPictureArea(imageData); } catch { area = null; }
    clock.mark('filmArea');
    if (!area) return found;
    if (found?.cropRegion) {
      // Frame lines in the area: ordinary frames, and the template's is one.
      if (!area.gapless) return found;
      // A window was read off the frame's own edges; a template is a guess.
      if (Math.abs(found.angle || 0) > 1 || !String(found.diagnostics?.method || '').startsWith('density-')) return found;
      const crop = found.cropRegion; const slack = area.width * FILM_AREA_CUT;
      const cuts = crop.left - area.left > slack || (area.left + area.width) - (crop.left + crop.width) > slack;
      if (!cuts) return found;
    }
    const frame = fullFrame(0);
    const confidence = FILM_AREA_CONFIDENCE;
    return {
      angle: 0,
      cropRegion: { left: area.left, top: area.top, width: area.width, height: area.height },
      confidence, confidenceLevel: inferAutoFrameConfidenceLevel(confidence, context.settings),
      detectedFormat: 'unknown',
      rotatedWidth: frame.width, rotatedHeight: frame.height, rotatedIsSource: true,
      ...(rotatedOutput === 'full' ? { rotatedImageData: imageData } : {}),
      diagnostics: { method: 'film-exposed-area', replaced: found?.diagnostics?.method || null }
    };
  };
  const previewData = deterministicPreview
    ? areaResizeToMaxSide(imageData, context.maxSide)
    : windowPreview(imageData, context.maxSide);
  context.reusablePreview = previewData;
  clock.mark('preview');
  // The line search's planes, decided once per frame. Recorded only if the
  // search runs (a contour window makes it unnecessary); the parallel
  // detector reads the plan earlier to hand out channel units.
  let linePlan = null;
  let lineSearchRan = false;
  const linePlanOf = () => (linePlan ||= planLineSearch(previewData, {
    enabled: context.settings.neutralLineSearch === true,
    filmType: options.frameFilmType ?? null
  }));
  return {
    imageData,
    context,
    clock,
    previewData,
    targets: getAutoFrameAspectTargets(context),
    rotatedOutput,
    deterministicPreview,
    frameFilmType: options.frameFilmType ?? context.settings.filmType,
    withStages,
    needsFullResolution: () => withStages({ needsFullResolution: true }),
    fullFrame,
    frameOutput: (frame) => ({
      rotatedWidth: frame.width,
      rotatedHeight: frame.height,
      rotatedIsSource: frame.isSource,
      ...(rotatedOutput === 'full' ? { rotatedImageData: frame.pixels() } : {})
    }),
    linePlanOf,
    planLines() { lineSearchRan = true; return linePlanOf(); },
    lineSearchRecord: () => (lineSearchRan ? linePlan.record : { channels: null, reason: 'not-run', chromaP95: null })
  };
}

// Fine texture in a slide mount can break a straight line into fragments.
// Only an empty first search may retry on an area average. Keep a positive
// result, ambiguity and incomplete-edge review intact, and never infer a
// crop from the aspect ratio or the film-base estimate.
function recoverMountedWindow(detection) {
  const { frameFilmType, deterministicPreview, imageData, previewData, targets, context } = detection;
  if (frameFilmType !== 'color' || deterministicPreview || previewData === imageData) return null;
  const mount = measuredWindow(previewData, 255);
  if (!mount) return null;
  const smooth = areaResizeToMaxSide(imageData, context.maxSide);
  const candidate = detectImageWindow(smooth, targets);
  detection.clock.mark('mountRetry');
  return agreesWithMount(candidate, smooth, mount.edges)
    ? { ...candidate, method: 'opencv-mounted-window' } : null;
}

// A picture that touches the edge of its scan has no window: what the scan shows of the
// surround lies along its other sides (edgeBands.js). One in the picture may have been found
// instead, with the picture going on around it. Only a negative tells the film without a
// picture from one. Returns the window to go on with.
function besideBands({ previewData, frameFilmType, targets, clock }, window) {
  if ((frameFilmType !== 'color' && frameFilmType !== 'bw') || window?.pictures || window?.requiresReview) return window;
  if (window?.points && !pictureGoesOn(previewData, window.points)) return window;
  const found = pictureBesideBands(previewData);
  clock.mark('bands');
  if (!found) return window;
  const beside = { points: found.points, angle: Math.abs(found.tilt) < .12 ? 0 : -found.tilt, detectedFormat: 'unknown', confidence: .84 + found.share * .1,
    method: EDGE_BANDS, evidence: { share: Number(found.share.toFixed(2)), sides: found.sides }, ...(found.film ? { clearFilm: found.film } : {}) };
  // Beside a strip of 35 mm film lies the holder, or the light it is scanned on: its picture
  // is between the perforations. More of the film than one picture is for the other searches.
  if (!showsPerforations(previewData, found.points)) return beside;
  const picture = withoutPerforations(previewData, targets, beside), [a, b, c] = picture.points;
  const sides = [Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(b.x - c.x, b.y - c.y)];
  return picture !== beside && Math.max(...sides) <= Math.min(...sides) * 1.56 ? picture : window;
}

// Of a scan with several windows, none of them surer than the others, the colours are read in
// one: `pictureArea`, its corners in the scan, and the film without a picture beside it.
function onePictureOf({ previewData, imageData, fullFrame }, window) {
  const angle = Number(window.angle.toFixed(2));
  const cropRegion = projectWindowCrop({ ...window, angle }, previewData, imageData, fullFrame(angle));
  if (!cropRegion) return {};
  return { pictureArea: imageAreaFromDetection({ cropRegion, angle }, imageData), ...(window.clearFilm ? { clearFilm: window.clearFilm } : {}) };
}

/**
 * A scan of several pictures, in the place of a window: its frame holds them all, with the film
 * between them and nothing around. Each of them is told too, for the app to read their colours
 * and to cut them apart (`pictures`, stripPictures.js), with the film without a picture beside
 * the middle one. Null for any other scan, which is searched for its one window then.
 */
export function severalPictures({ previewData, targets }) {
  const found = picturesOnScan(previewData, targets);
  if (!found) return null;
  const { width, height } = previewData, { pictures, typical } = found, around = cornersAround(pictures, previewData);
  return { points: around.map((p) => ({ x: p.x * width, y: p.y * height })), angle: frameOfPicture(around, previewData).angle,
    detectedFormat: 'unknown', confidence: .94, method: 'several-pictures', evidence: { pictures: pictures.length },
    pictures, ...(typical.clear ? { clearFilm: typical.clear } : {}) };
}

/**
 * The window search's verdict: a result to return (a frame that needs
 * review, or a window whose crop maps onto the full frame), or undefined
 * when the fallback must run (no window, or a window whose projected crop
 * is null).
 */
export function settleFromWindow(detection, window) {
  const { clock, previewData, imageData, rotatedOutput, context, withStages, fullFrame, frameOutput } = detection;
  window = besideBands(detection, window);
  // 撮影範囲外の辺は比率で補完しない。密度テンプレートにもフォールバックせず、
  // 自動・一括処理のいずれも元画像を保持して手動確認へ回す。
  if (window?.incomplete || window?.requiresReview) return withStages({
    ...(window.picture ? onePictureOf(detection, window.picture) : {}),
    angle: 0, cropRegion: null, confidence: 0, confidenceLevel: 'low',
    detectedFormat: 'unknown', requiresReview: true, ...frameOutput(fullFrame(0)),
    diagnostics: { method: window.ambiguous ? 'opencv-ambiguous-window' : 'opencv-incomplete-window', incomplete: Boolean(window.incomplete), lineSearch: detection.lineSearchRecord() }
  });
  window ??= recoverMountedWindow(detection);
  if (window) {
    const angle = Number(window.angle.toFixed(2));
    const frame = fullFrame(angle);
    if (rotatedOutput === 'full') {
      if (frame.needsDeferral) return detection.needsFullResolution();
      frame.pixels();
    }
    // Only the rotated frame's size is read here.
    const cropRegion = projectWindowCrop({ ...window, angle }, previewData, imageData, frame);
    // The film around the picture (a window with perforations): the crop of
    // an import that keeps the film edges.
    const filmCropRegion = window.film ? projectWindowCrop({ points: window.film, angle }, previewData, imageData, frame) : null;
    clock.mark('rotateFull');
    if (cropRegion) return withStages({
      angle, cropRegion, ...(filmCropRegion ? { filmCropRegion } : {}), ...(window.clearFilm ? { clearFilm: window.clearFilm } : {}),
      ...(window.pictures ? { pictures: window.pictures } : {}), confidence: window.confidence,
      confidenceLevel: inferAutoFrameConfidenceLevel(window.confidence, context.settings),
      detectedFormat: window.detectedFormat, ...frameOutput(frame),
      diagnostics: { method: window.method || 'opencv-image-window', scoreBreakdown: window.evidence, lineSearch: detection.lineSearchRecord() }
    });
  }
  return undefined;
}

/**
 * The fallback's first stage on the preview: the straightening angles to
 * try (in the order they are merged) and the score of the best preview
 * candidate, or `angleCandidates: null` when there is nothing to try.
 * Plain data; a helper worker computes it on the same preview bytes.
 */
export function fallbackPreviewStage(previewData, context, clock = null) {
  const previewCandidates = detectFrameCandidatesWithCv(previewData, context, { minAreaRatio: 0.04 });
  clock?.mark('previewCandidates');
  const lineAngleCandidates = buildLineOrientationRotationCandidates(previewData);
  clock?.mark('lineAngles');
  if (!previewCandidates.length && !lineAngleCandidates.length) return { angleCandidates: null, baseScore: 0.5 };
  return {
    angleCandidates: mergeAngleCandidates(buildRotationCandidates(previewCandidates), lineAngleCandidates),
    baseScore: previewCandidates[0] ? previewCandidates[0].score : 0.5
  };
}

/**
 * One angle of the fallback: the axis-aligned crop of the preview turned by
 * `angle` (plain data, or null). Independent of every other angle.
 */
export function anglePassStage(previewData, context, angle, deterministicPreview) {
  const rotatedPreview = Math.abs(angle) < 0.001 ? previewData
    : (deterministicPreview ? rotatePreviewImageData(previewData, angle) : context.rotateImageData(previewData, angle));
  if (rotatedPreview !== previewData) turnedPreviewSources.set(rotatedPreview, { angle, width: previewData.width, height: previewData.height });
  const cropPreview = detectAxisAlignedCropRegion(rotatedPreview, context.settings.marginRatio, context);
  return cropPreview
    ? { angle, cropPreview, rotatedPreviewWidth: rotatedPreview.width, rotatedPreviewHeight: rotatedPreview.height }
    : null;
}

/**
 * The fallback's merge and the full-resolution finish. `passes[i]` is the
 * pass of `fallback.angleCandidates[i]`; the winner is chosen in angle
 * order with the 0.001 tie-break toward the smaller angle.
 */
export function finishFromFallback(detection, fallback, passes) {
  const { clock, previewData, rotatedOutput, context, withStages, fullFrame, frameOutput } = detection;
  if (!fallback.angleCandidates) return withStages(null);
  clock.stages.angleCount = fallback.angleCandidates.length;
  let bestPreview = null;
  for (const pass of passes) {
    if (!pass) continue;
    const { angle, cropPreview } = pass;
    const baseScore = fallback.baseScore;
    const anglePenalty = computeAutoFrameAnglePenalty(angle);
    const validationAspect = cropPreview.validation ? cropPreview.validation.aspectScore : 0.6;
    const score = clampBetween(
      (baseScore * 0.24) +
      (cropPreview.confidence * 0.66) +
      (validationAspect * 0.10) -
      anglePenalty,
      0,
      1
    );
    const isBetter = !bestPreview
      || score > (bestPreview.score + 0.001)
      || (Math.abs(score - bestPreview.score) <= 0.001 && Math.abs(angle) < Math.abs(bestPreview.angle));
    if (isBetter) {
      bestPreview = {
        angle,
        score,
        cropPreview,
        anglePenalty,
        rotatedPreviewWidth: pass.rotatedPreviewWidth,
        rotatedPreviewHeight: pass.rotatedPreviewHeight
      };
    }
  }

  if (!bestPreview) return withStages(null);
  const normalizedAngle = Math.abs(bestPreview.angle) < 0.15 ? 0 : Number(bestPreview.angle.toFixed(2));
  const rotatedFull = fullFrame(normalizedAngle);
  if (rotatedOutput === 'full') {
    if (rotatedFull.needsDeferral) return detection.needsFullResolution();
    rotatedFull.pixels();
  }
  clock.mark('rotateFull');
  // Sizes only, until the fallback below reads pixels.
  const fullSize = { width: rotatedFull.width, height: rotatedFull.height };
  const scaledCropRegion = scaleCropRegion(
    bestPreview.cropPreview.cropRegion,
    bestPreview.rotatedPreviewWidth,
    bestPreview.rotatedPreviewHeight,
    fullSize,
    context
  );
  const scaledValidation = evaluateAutoFrameCropRegion(
    scaledCropRegion,
    fullSize,
    bestPreview.cropPreview.candidate ? bestPreview.cropPreview.candidate.detectedFormat : 'unknown',
    bestPreview.cropPreview.candidate,
    context
  );
  clock.mark('fullValidation');
  let cropFull;
  if (scaledCropRegion && scaledValidation.isValid) {
    cropFull = {
      cropRegion: scaledCropRegion,
      confidence: bestPreview.cropPreview.confidence,
      confidenceCap: bestPreview.cropPreview.confidenceCap,
      candidate: bestPreview.cropPreview.candidate,
      validation: scaledValidation
    };
  } else {
    // The only full-resolution pixel read: a crop that passed on the preview
    // but not once scaled.
    if (rotatedFull.needsDeferral) return detection.needsFullResolution();
    cropFull = detectAxisAlignedCropRegion(rotatedFull.pixels(), context.settings.marginRatio, context);
  }
  clock.mark('fullFallback');
  if (!cropFull || !cropFull.validation || !cropFull.validation.isValid) return withStages(null);
  const edgeContacts = Math.max(
    countCropEdgeContacts(cropFull.cropRegion, fullSize),
    Number(cropFull.edgeContacts) || 0
  );
  if (edgeContacts >= 2) return withStages(null);

  const fullAnglePenalty = computeAutoFrameAnglePenalty(normalizedAngle);
  const resultConfidenceCap = Math.min(
    Number.isFinite(cropFull.confidenceCap) ? cropFull.confidenceCap : 1,
    bestPreview.cropPreview && Number.isFinite(bestPreview.cropPreview.confidenceCap)
      ? bestPreview.cropPreview.confidenceCap
      : 1
  );
  let confidence = Number(Math.min(resultConfidenceCap, clampBetween(
    (bestPreview.score * 0.34) +
    (cropFull.confidence * 0.56) +
    (cropFull.validation.aspectScore * 0.10) -
    (fullAnglePenalty * 0.4),
    0,
    1
  )).toFixed(2));
  let confidenceLevel = inferAutoFrameConfidenceLevel(confidence, context.settings);
  // A box that reaches one image edge, or covers nearly the whole capture,
  // has no rebate to verify against on that side: it may be offered, never
  // applied on its own.
  const nearlyWholeCapture = cropFull.validation.areaRatio > 0.93;
  if (confidenceLevel === 'high' && (edgeContacts === 1 || nearlyWholeCapture)) {
    const high = Number.isFinite(context.settings.highConfidence) ? context.settings.highConfidence : 0.72;
    confidence = Number(Math.min(confidence, high - 0.01).toFixed(2));
    confidenceLevel = inferAutoFrameConfidenceLevel(confidence, context.settings);
  }
  const detectedFormat = cropFull.candidate && cropFull.candidate.detectedFormat
    ? cropFull.candidate.detectedFormat
    : 'unknown';
  const inferredFrameMode = cropFull.candidate && cropFull.candidate.frameMode
    ? cropFull.candidate.frameMode
    : inferFrameMaterialMode(context, context.previewGlobalChroma === undefined
      ? buildDensityAnalysis(previewData) : { globalChroma: context.previewGlobalChroma });

  return withStages({
    angle: normalizedAngle,
    cropRegion: cropFull.cropRegion,
    confidence,
    confidenceLevel,
    detectedFormat,
    ...frameOutput(rotatedFull),
    diagnostics: {
      method: cropFull.candidate ? cropFull.candidate.method : 'unknown',
      scoreBreakdown: cropFull.candidate ? cropFull.candidate.scoreBreakdown : null,
      frameMode: inferredFrameMode,
      anglePenalty: Number(fullAnglePenalty.toFixed(3)),
      cropValidation: cropFull.validation || null,
      edgeContacts,
      lineSearch: detection.lineSearchRecord()
    }
  });
}

/**
 * Detects the frame window and its straightening angle on a preview of
 * `imageData`, and maps the crop onto the full frame rotated by that angle.
 *
 * The result always carries `rotatedWidth`/`rotatedHeight`, the size of
 * that rotated frame (#251). Its pixels are built only when asked for:
 * - `rotatedOutput: 'full'` (default) returns them as `rotatedImageData`;
 *   'none' returns sizes only.
 * - `rotatedIsSource: true` says the frame is `imageData` itself (angle 0,
 *   or a result that needs review), so a worker need not send it back.
 * - Pixels are otherwise read only by the rare full-resolution fallback
 *   below. `deferFullResolution: true` (a worker that holds only the 8-bit
 *   plane of a 16-bit frame) returns `{ needsFullResolution: true }`
 *   instead of rotating that plane, so the caller can retry with both.
 * - `frameFilmType`: the frame's own film type, which may send the line
 *   search to the grey plane only (settings.neutralLineSearch, see
 *   planLineSearch). `settings.filmType` keeps choosing the scoring profile.
 * - The default window preview uses fixed bilinear sampling.
 *   `settings.deterministicPreview` uses area averaging and fixed-point
 *   preview rotations from the start (autoFramePreview.js).
 *
 * The serial composition of the stages above: the reference the parallel
 * detector (#252) must equal.
 */
export function detectFrameAndRotation(imageData, options = {}) {
  const detection = beginFrameDetection(imageData, options);
  if (!detection) return null;
  const { previewData, context, clock } = detection;
  const several = severalPictures(detection);
  clock.mark('pictures');
  const window = several || detectImageWindow(previewData, detection.targets, { lineChannels: () => detection.planLines().channels });
  clock.mark('window');
  const settled = settleFromWindow(detection, window);
  if (settled !== undefined) return settled;
  const fallback = fallbackPreviewStage(previewData, context, clock);
  if (!fallback.angleCandidates) return detection.withStages(null);
  const passes = [];
  for (const angle of fallback.angleCandidates) {
    passes.push(anglePassStage(previewData, context, angle, detection.deterministicPreview));
    clock.mark('anglePasses');
  }
  return finishFromFallback(detection, fallback, passes);
}
