// What a tap on the photo does while the dust found is shown (the Retouch page's "Show what was
// found"): on a marked place it takes that place out, anywhere else it marks the speck lying there.
// The distances are the pointer's, on the screen, so they are the same at every zoom.
import { nearestMark } from '../silvercore/engine/dustClick.js';

// In CSS pixels: how far a pointer wanders and still taps, how close to a marked place it has to
// come down, and how far from it the speck that is meant may lie.
const POINTER = { slop: 3, on: 3, reach: 8 };
const FINGER = { slop: 10, on: 7, reach: 14 };
const kindOf = ({ pointerType }) => (pointerType === 'touch' ? FINGER : POINTER);

/** Whether `sample` lies too far from where the pointer came down to be the same tap. */
export function wandered(down, sample) {
  return Math.hypot(sample.clientX - down.clientX, sample.clientY - down.clientY) > kindOf(down).slop;
}

/**
 * The stroke a tap stands for ({ mode, point, brushRadius }, see applyDustStroke), or null for
 * none. `perPixel` is how many pixels of the photo a CSS pixel shows. `erase` (Shift) only takes
 * out, and everything the brush touches.
 */
export function dustTap({ mask, width, height, point, perPixel, down, erase = false, brushRadius }) {
  const { on, reach } = kindOf(down);
  const near = Math.max(1, Math.round(on * perPixel), erase ? brushRadius : 0);
  const mark = nearestMark(mask, width, height, point, near);
  if (erase) return mark && { mode: 'restore', point, brushRadius: near };
  return mark ? { mode: 'restore', point: mark, brushRadius: 0 }
    : { mode: 'speck', point, brushRadius: Math.max(2, Math.round(reach * perPixel)) };
}
