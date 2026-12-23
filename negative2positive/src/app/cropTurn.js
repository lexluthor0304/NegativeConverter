// How the crop box follows the photo when it is turned: its middle stays on the same spot of
// the picture, and it gets no larger than what fits inside the picture (or, when it reached
// beyond the picture before, inside the scan). Turning back gives the old box back.
//
// Everything here is in pixels of the frame before the draft's turn ("frame") and after it
// ("turned"), both with their origin at the top left.

import { normalizeAngleDegrees, rotatedDimensions } from '../pipeline/imageGeometry.js';

const DEGREES = Math.PI / 180;

const quarterTurns = angle => ((Math.round((Number(angle) || 0) / 90) % 4) + 4) % 4;

/** All of the scan again, standing the way the photo stands: what levelled the picture goes with the crop. */
export function wholeScan({ rotationAngle = 0, mirrored = false } = {}) {
  return { cropRegion: null, rotationAngle: normalizeAngleDegrees(quarterTurns(rotationAngle) * 90), mirrored: Boolean(mirrored) };
}

/**
 * A crop found on the scan as it came, for a photo that was turned or mirrored since: the photo keeps
 * the way it stands and the crop goes with it. `angle` is the little turn that levels the picture.
 */
export function cropAsItStands({ angle, cropRegion }, scan, { rotationAngle = 0, mirrored = false } = {}) {
  const quarters = quarterTurns(rotationAngle);
  let frame = rotatedDimensions(scan.width, scan.height, angle), { left, top, width, height } = cropRegion;
  for (let i = 0; i < quarters; i++) {
    [left, top, width, height] = [frame.height - top - height, left, height, width];
    frame = { width: frame.height, height: frame.width };
  }
  if (mirrored) left = frame.width - left - width;
  return { rotationAngle: normalizeAngleDegrees(quarters * 90 + (Number(angle) || 0)), mirrored: Boolean(mirrored), cropRegion: { left, top, width, height } };
}

function turner(frame, turned, angle) {
  const cos = Math.cos(angle * DEGREES), sin = Math.sin(angle * DEGREES);
  return {
    to: p => ({ x: (p.x - frame.width / 2) * cos - (p.y - frame.height / 2) * sin + turned.width / 2, y: (p.x - frame.width / 2) * sin + (p.y - frame.height / 2) * cos + turned.height / 2 }),
    back: p => ({ x: (p.x - turned.width / 2) * cos + (p.y - turned.height / 2) * sin + frame.width / 2, y: -(p.x - turned.width / 2) * sin + (p.y - turned.height / 2) * cos + frame.height / 2 }),
  };
}

const cornersOf = ({ width, height }) => [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];

// The share of a box around `middle` that fits inside a convex shape: above 1 with room to spare.
function roomInside(middle, width, height, shape) {
  const area = shape.reduce((sum, p, i) => { const q = shape[(i + 1) % shape.length]; return sum + p.x * q.y - q.x * p.y; }, 0);
  let room = Infinity;
  shape.forEach((p, i) => {
    const q = shape[(i + 1) % shape.length], long = Math.hypot(q.x - p.x, q.y - p.y);
    if (!long) return;
    const side = Math.sign(area) / long, nx = -(q.y - p.y) * side, ny = (q.x - p.x) * side; // points inwards
    const away = (middle.x - p.x) * nx + (middle.y - p.y) * ny;
    room = Math.min(room, away / ((Math.abs(nx) * width + Math.abs(ny) * height) / 2));
  });
  return room;
}

/**
 * What the box holds on to, taken when it was last set by hand. rect and turned: the box and
 * the frame it was drawn in, at the draft's `angle`. picture: the four corners of the
 * picture in the frame, when they are known.
 */
export function holdCropBox({ rect, frame, turned, angle, picture = null }) {
  const place = turner(frame, turned, angle);
  const middle = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const fits = shape => roomInside(middle, rect.width, rect.height, shape.map(place.to)) > .985;
  return {
    middle: place.back(middle), width: rect.width, height: rect.height, angle,
    inside: picture?.length === 4 && fits(picture) ? picture : cornersOf(frame),
  };
}

/** The box of `held` once the frame is turned by `angle` in all. */
export function turnCropBox(held, { frame, turned, angle }) {
  const place = turner(frame, turned, angle);
  const quarters = Math.round((angle - held.angle) / 90);
  let [width, height] = quarters % 2 ? [held.height, held.width] : [held.width, held.height];
  const middle = place.to(held.middle);
  const room = roomInside(middle, width, height, held.inside.map(place.to));
  const share = room > .05 ? Math.min(1, room) : 1;
  width *= share; height *= share;
  return { left: middle.x - width / 2, top: middle.y - height / 2, width, height };
}
