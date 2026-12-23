// A scan that shows several pictures (stripPictures.js finds them, docs/scan-cells.md): what
// a detection kept of them, the box each one is cut out with, and its frame in that box.
import { validImageArea } from './analysisRegion.js';
import { rotatedDimensions } from '../pipeline/imageGeometry.js';

const RIM = .25;              // of a picture's short side: the perforations and the edge print of 35 mm film
const LEVEL = .12;            // degrees: less is no tilt

/** One picture as the finder describes it, or null for anything else: a project is a file. */
export function pictureRecord(value) {
  if (!validImageArea(value?.corners)) return null;
  const clear = Array.isArray(value.clear) && value.clear.length === 3 && value.clear.every((v) => v > 0 && v <= 255) ? value.clear.map(Number) : null;
  return { corners: value.corners.map(({ x, y }) => ({ x, y })), clear };
}

/** The pictures a detection saw on a scan of several (autoFrameMeta), or null for any other. */
export function picturesOf(meta) {
  const pictures = Array.isArray(meta?.pictures) ? meta.pictures.slice(0, 200).map(pictureRecord) : [];
  return pictures.length > 1 && pictures.every(Boolean) ? pictures : null;
}

/** The corners of the smallest frame that holds all the pictures of a scan, turned as they are. */
export function cornersAround(pictures, { width, height }) {
  const turn = pictures.reduce((sum, { corners: [a, b] }) => sum + Math.atan2((b.y - a.y) * height, (b.x - a.x) * width), 0) / pictures.length;
  const cos = Math.cos(turn), sin = Math.sin(turn);
  const all = pictures.flatMap(({ corners }) => corners.map((p) => [p.x * width * cos + p.y * height * sin, p.y * height * cos - p.x * width * sin]));
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  return [[left, top], [right, top], [right, bottom], [left, bottom]].map(([u, v]) => ({ x: (u * cos - v * sin) / width, y: (u * sin + v * cos) / height }));
}

/**
 * The boxes the pictures of a scan of `size` are cut out with: `rect` in its pixels and
 * `corners`, those of the picture in shares of the box. The film around a picture comes along,
 * up to half-way to the next one, so that the edge print is there and a crop by hand has room.
 */
export function cutsOfPictures(pictures, { width, height }) {
  const boxes = pictures.map(({ corners }) => {
    const xs = corners.map((p) => p.x * width), ys = corners.map((p) => p.y * height);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  });
  return boxes.map((box, i) => {
    const reach = Math.min(box.right - box.left, box.bottom - box.top) * RIM;
    const cut = { left: box.left - reach, right: box.right + reach, top: box.top - reach, bottom: box.bottom + reach };
    for (const other of boxes) {
      if (other === box) continue;
      const across = Math.max(other.left - box.right, box.left - other.right), down = Math.max(other.top - box.bottom, box.top - other.bottom);
      if (across >= down) {
        if (other.left > box.left) cut.right = Math.min(cut.right, Math.max(box.right, (box.right + other.left) / 2));
        else cut.left = Math.max(cut.left, Math.min(box.left, (box.left + other.right) / 2));
      } else if (other.top > box.top) cut.bottom = Math.min(cut.bottom, Math.max(box.bottom, (box.bottom + other.top) / 2));
      else cut.top = Math.max(cut.top, Math.min(box.top, (box.top + other.bottom) / 2));
    }
    const left = Math.max(0, Math.floor(cut.left)), top = Math.max(0, Math.floor(cut.top));
    const rect = { left, top, width: Math.min(width, Math.ceil(cut.right)) - left, height: Math.min(height, Math.ceil(cut.bottom)) - top };
    return { rect, corners: pictures[i].corners.map((p) => ({ x: (p.x * width - rect.left) / rect.width, y: (p.y * height - rect.top) / rect.height })) };
  });
}

/**
 * How `source` is turned and cropped to the picture with these corners: `{ angle, cropRegion }`.
 * `upsideDown`: the film lay in the scanner the wrong way round.
 */
export function frameOfPicture(corners, source, { upsideDown = false } = {}) {
  const at = corners.map((p) => ({ x: p.x * source.width, y: p.y * source.height }));
  const tilt = Math.atan2(at[1].y - at[0].y + at[2].y - at[3].y, at[1].x - at[0].x + at[2].x - at[3].x) * 180 / Math.PI;
  const level = Math.abs(tilt) < LEVEL ? 0 : Number((-tilt).toFixed(2)), angle = upsideDown ? level + (level > 0 ? -180 : 180) : level;
  const frame = angle ? rotatedDimensions(source.width, source.height, angle) : source;
  const turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const x = at.reduce((sum, p) => sum + p.x, 0) / 4 - source.width / 2, y = at.reduce((sum, p) => sum + p.y, 0) / 4 - source.height / 2;
  const width = (Math.hypot(at[1].x - at[0].x, at[1].y - at[0].y) + Math.hypot(at[2].x - at[3].x, at[2].y - at[3].y)) / 2;
  const height = (Math.hypot(at[3].x - at[0].x, at[3].y - at[0].y) + Math.hypot(at[2].x - at[1].x, at[2].y - at[1].y)) / 2;
  const middle = { x: x * cos - y * sin + frame.width / 2, y: x * sin + y * cos + frame.height / 2 };
  const left = Math.max(0, Math.ceil(middle.x - width / 2)), top = Math.max(0, Math.ceil(middle.y - height / 2));
  return { angle, cropRegion: { left, top, width: Math.min(frame.width, Math.floor(middle.x + width / 2)) - left, height: Math.min(frame.height, Math.floor(middle.y + height / 2)) - top } };
}

/** What a frame detection would answer for a photo cut from a scan, which knows its place; or null. */
export function detectionOfCut(cell, source) {
  if (!cell?.picture) return null;
  const { corners, clear } = cell.picture, { angle, cropRegion } = frameOfPicture(corners, source);
  const { width, height } = rotatedDimensions(source.width, source.height, angle);
  return { angle, cropRegion, rotatedWidth: width, rotatedHeight: height, confidence: 1, confidenceLevel: 'high',
    detectedFormat: 'unknown', ...(clear ? { clearFilm: clear } : {}), diagnostics: { method: 'scan-cell' } };
}
