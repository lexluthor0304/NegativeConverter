export { analysisPixelBounds } from '../silvercore/analysis/analysisRegion.js';

// 撮影窓を元画像座標で保持し、回転→ミラー→切り抜きに追従する。
function geometry(source, angle = 0) {
  const rad = angle * Math.PI / 180;
  const snap = v => Math.abs(v) < 1e-10 ? 0 : Math.abs(1 - Math.abs(v)) < 1e-10 ? Math.sign(v) : v;
  const cos = snap(Math.cos(rad)), sin = snap(Math.sin(rad));
  return { cos, sin, width: Math.ceil(source.width * Math.abs(cos) + source.height * Math.abs(sin)), height: Math.ceil(source.width * Math.abs(sin) + source.height * Math.abs(cos)) };
}

export function validImageArea(points) {
  return Array.isArray(points) && points.length === 4 && points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

export function imageAreaFromWorkingRect(rect, settings, source) {
  const g = geometry(source, settings.rotationAngle || 0);
  return [[rect.left, rect.top], [rect.left + rect.width, rect.top], [rect.left + rect.width, rect.top + rect.height], [rect.left, rect.top + rect.height]].map(([x, y]) => {
    if (settings.mirrored) x = g.width - x;
    x -= g.width / 2; y -= g.height / 2;
    return { x: (x * g.cos + y * g.sin + source.width / 2) / source.width, y: (-x * g.sin + y * g.cos + source.height / 2) / source.height };
  });
}

// What a picture among several keeps of a sample, in pixels: 1.6 for every cell of the
// print's grid (silvercore/print/printBalance.js).
const LEAST_PICTURE = 16384;

/**
 * 出力の裁切・拡大率から独立した、同一の 16-bit 解析標本を生成する。
 * `area`: four corners, or a list of such areas, the pictures of a strip. Those lie one under
 * another in the sample, all of one size (the engine takes them apart by their number).
 */
export function sampleAnalysisArea(source, area, maxPixels = 250000) {
  const areas = Array.isArray(area?.[0]) ? area : [area];
  if (!source?.data || !areas.every(validImageArea)) return null;
  const corners = areas.map(points => points.map(v => ({ x: v.x * source.width, y: v.y * source.height })));
  const mean = (a, b) => corners.reduce((sum, p) => sum + Math.hypot(p[b].x - p[a].x, p[b].y - p[a].y), 0) / areas.length;
  const w = mean(0, 1), h = mean(0, 3);
  if (!Number.isFinite(w * h) || w < 2 || h < 2) return null;
  const pixels = areas.length > 1 ? Math.max(maxPixels / areas.length, Math.min(maxPixels, LEAST_PICTURE)) : maxPixels;
  const scale = Math.min(1, Math.sqrt(pixels / (w * h)));
  const width = Math.max(1, Math.floor(w * scale)), height = Math.max(1, Math.floor(h * scale));
  const data = new Uint16Array(width * height * areas.length * 4);
  corners.forEach((p, i) => samplePicture(source, p, { width, height, data: data.subarray(width * height * i * 4) }));
  return { width, height: height * areas.length, data };
}

function samplePicture(source, p, { width, height, data }) {
  const plane = source.__image16;
  const sixteen = plane?.data instanceof Uint16Array && plane.width === source.width && plane.height === source.height;
  const input = sixteen ? plane.data : source.data;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x + .5) / width, v = (y + .5) / height;
    const sx = Math.floor(p[0].x + (p[1].x - p[0].x) * u + (p[3].x - p[0].x) * v);
    const sy = Math.floor(p[0].y + (p[1].y - p[0].y) * u + (p[3].y - p[0].y) * v);
    if (sx < 0 || sy < 0 || sx >= source.width || sy >= source.height) continue;
    const src = (sy * source.width + sx) * 4, dst = (y * width + x) * 4;
    for (let c = 0; c < 4; c++) data[dst + c] = input[src + c] * (sixteen ? 1 : 257);
  }
}

// A rectangle of the unrotated base, normalised, as the four corners of an image area.
export function imageAreaFromRect(rect) {
  if (!rect || !['left', 'top', 'width', 'height'].every(k => Number.isFinite(rect[k])) || rect.width <= 0 || rect.height <= 0) return null;
  const { left, top, width, height } = rect;
  return [[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => ({ x, y }));
}

export function imageAreaFromDetection(result, source) {
  if (!result?.cropRegion) return null;
  const { cos, sin, width: w, height: h } = geometry(source, result.angle);
  const { left, top, width, height } = result.cropRegion;
  return [[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => ({
    x: ((x - w / 2) * cos + (y - h / 2) * sin + source.width / 2) / source.width,
    y: (-(x - w / 2) * sin + (y - h / 2) * cos + source.height / 2) / source.height
  }));
}

// The box around an area, in fractions of the scan, and how much two boxes share.
function boxOf(points) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  return { left, right, top, bottom, width: right - left, height: bottom - top, size: (right - left) * (bottom - top) };
}
const sharedBy = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** Whether a crop is the frame of the area it was measured in, a little tighter or wider. */
export function isSameAnalysisFrame(area, cropArea) {
  if (!validImageArea(area) || !validImageArea(cropArea)) return false;
  const a = boxOf(area), b = boxOf(cropArea), smaller = Math.min(a.size, b.size);
  return smaller > 0 && sharedBy(a, b) / smaller > .85
    && Math.abs((a.left + a.right - b.left - b.right) / 2) < a.width * .45
    && Math.abs((a.top + a.bottom - b.top - b.bottom) / 2) < a.height * .45;
}

/**
 * Whether the crop lies inside the area: at least 85 % of it. A crop inside the picture is a
 * composition, and the picture stays what the colour analysis reads; a crop that reaches
 * outside it frames something else (another frame of the strip, or more than the picture).
 */
export function cropWithinArea(area, cropArea) {
  if (!validImageArea(area) || !validImageArea(cropArea)) return false;
  const crop = boxOf(cropArea);
  return crop.size > 0 && sharedBy(boxOf(area), crop) / crop.size > .85;
}

// The corners of an image area in pixels of the working frame: turned and mirrored, not cut.
export function areaInWorkingFrame(points, settings, source) {
  if (!validImageArea(points) || !source?.width || !source?.height) return null;
  const { cos, sin, width, height } = geometry(source, settings.rotationAngle || 0);
  return points.map(p => {
    const x = p.x * source.width - source.width / 2, y = p.y * source.height - source.height / 2;
    const across = x * cos - y * sin + width / 2;
    return { x: settings.mirrored ? width - across : across, y: x * sin + y * cos + height / 2 };
  });
}

export function resolveAnalysisRegion(settings, source) {
  const placed = areaInWorkingFrame(settings.autoFrameMeta?.imageArea, settings, source);
  if (!placed) return null;
  const { width: rw, height: rh } = geometry(source, settings.rotationAngle || 0);
  const crop = settings.cropRegion || { left: 0, top: 0, width: rw, height: rh };
  const transformed = placed.map(p => ({ x: p.x - crop.left, y: p.y - crop.top }));
  const xs = transformed.map(p => p.x).sort((a, b) => a - b), ys = transformed.map(p => p.y).sort((a, b) => a - b);
  const left = Math.max(0, xs[1]), top = Math.max(0, ys[1]);
  const right = Math.min(crop.width, xs[2]), bottom = Math.min(crop.height, ys[2]);
  if (right - left < 2 || bottom - top < 2) return null;
  return { left: left / crop.width, top: top / crop.height, width: (right - left) / crop.width, height: (bottom - top) / crop.height };
}
