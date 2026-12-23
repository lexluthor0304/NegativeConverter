import assert from 'node:assert/strict';
import test from 'node:test';
import { cropAsItStands, holdCropBox, turnCropBox, wholeScan } from './cropTurn.js';
import { rotatedDimensions } from '../pipeline/imageGeometry.js';
import { areaInWorkingFrame, imageAreaFromWorkingRect } from '../analysis/analysisRegion.js';

const frame = { width: 1880, height: 1280 };
const turnedBy = angle => rotatedDimensions(frame.width, frame.height, angle);
const corners = r => [[r.left, r.top], [r.left + r.width, r.top], [r.left + r.width, r.top + r.height], [r.left, r.top + r.height]];
const inFrame = ([x, y], angle) => {
  const t = turnedBy(angle), c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
  return [(x - t.width / 2) * c + (y - t.height / 2) * s + frame.width / 2, -(x - t.width / 2) * s + (y - t.height / 2) * c + frame.height / 2];
};
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);

const picture = [{ x: 100, y: 80 }, { x: 1780, y: 80 }, { x: 1780, y: 1200 }, { x: 100, y: 1200 }];
const onPicture = { left: 100, top: 80, width: 1680, height: 1120 };

test('a straightened photo keeps the box inside the picture, in its proportions, and gives it back', () => {
  const held = holdCropBox({ rect: onPicture, frame, turned: frame, angle: 0, picture });
  for (const angle of [4.5, -7, 14.9, 0.3]) {
    const box = turnCropBox(held, { frame, turned: turnedBy(angle), angle });
    near(box.width / box.height, 1.5, 1e-9, 'proportions');
    for (const [x, y] of corners(box).map(p => inFrame(p, angle))) {
      assert.ok(x > 99 && x < 1781 && y > 79 && y < 1201, `corner ${x}, ${y} stays in the picture at ${angle}`);
    }
    // As large as it can be: a corner touches the picture's edge.
    const gap = Math.min(...corners(box).map(p => inFrame(p, angle)).map(([x, y]) => Math.min(x - 100, 1780 - x, y - 80, 1200 - y)));
    assert.ok(gap < 1.5, `${gap} px to spare at ${angle}`);
  }
  const back = turnCropBox(held, { frame, turned: frame, angle: 0 });
  for (const key of Object.keys(onPicture)) near(back[key], onPicture[key], 1e-6, key);
});

test('a box that reached beyond the picture stays inside the scan', () => {
  const held = holdCropBox({ rect: { left: 0, top: 0, ...frame }, frame, turned: frame, angle: 0, picture });
  const box = turnCropBox(held, { frame, turned: turnedBy(5), angle: 5 });
  for (const [x, y] of corners(box).map(p => inFrame(p, 5))) assert.ok(x > -1 && x < 1881 && y > -1 && y < 1281);
  assert.ok(box.width < frame.width * .95);
});

test('a small box only follows its spot of the picture', () => {
  const rect = { left: 300, top: 200, width: 400, height: 500 };
  const held = holdCropBox({ rect, frame, turned: frame, angle: 0, picture });
  const box = turnCropBox(held, { frame, turned: turnedBy(6), angle: 6 });
  near(box.width, 400, 1e-9, 'width');
  const [x, y] = inFrame([box.left + box.width / 2, box.top + box.height / 2], 6);
  near(x, 500, 1e-6, 'middle x'); near(y, 450, 1e-6, 'middle y');
});

test('a quarter turn takes the box with it', () => {
  const rect = { left: 100, top: 80, width: 600, height: 400 };
  const held = holdCropBox({ rect, frame, turned: frame, angle: 0, picture });
  const box = turnCropBox(held, { frame, turned: turnedBy(90), angle: 90 });
  assert.deepEqual([Math.round(box.width), Math.round(box.height)], [400, 600]);
  // Clockwise: the top left corner comes to the top right.
  assert.deepEqual([Math.round(box.left), Math.round(box.top)], [1280 - 80 - 400, 100]);
});

test('the picture found in the scan is placed in the working frame', () => {
  const base = { width: 2000, height: 1300 };
  for (const settings of [{ rotationAngle: 0 }, { rotationAngle: 90 }, { rotationAngle: -90, mirrored: true }, { rotationAngle: 1.4 }]) {
    const rect = { left: 120, top: 90, width: 500, height: 300 };
    const placed = areaInWorkingFrame(imageAreaFromWorkingRect(rect, settings, base), settings, base);
    corners(rect).forEach(([x, y], i) => { near(placed[i].x, x, 1e-6, 'x'); near(placed[i].y, y, 1e-6, 'y'); });
  }
});

test('a crop found on the scan as it came follows a photo that was turned or mirrored', () => {
  const base = { width: 2000, height: 1300 }, cropRegion = { left: 310, top: 140, width: 1200, height: 800 };
  const key = ({ x, y }) => `${x.toFixed(6)},${y.toFixed(6)}`;
  for (const angle of [0, 0.7, -1.3]) {
    const found = imageAreaFromWorkingRect(cropRegion, { rotationAngle: angle }, base).map(key).sort();
    for (const rotationAngle of [0, 0.4, 90, 91.2, 180, -90, -89.1]) for (const mirrored of [false, true]) {
      const placed = cropAsItStands({ angle, cropRegion }, base, { rotationAngle, mirrored });
      assert.equal(placed.mirrored, mirrored, 'it stays mirrored');
      near(((placed.rotationAngle - angle - Math.round(rotationAngle / 90) * 90) % 360 + 360) % 360 % 360, 0, 1e-9, 'it stays turned, and level');
      // The same piece of the scan, but for the pixel by which a tilted frame is rounded up.
      const area = imageAreaFromWorkingRect(placed.cropRegion, placed, base);
      for (const corner of area) assert.ok(found.some(other => { const [x, y] = other.split(',').map(Number); return Math.hypot((corner.x - x) * 2000, (corner.y - y) * 1300) < 1.5; }), `${angle} ${rotationAngle} ${mirrored}`);
    }
  }
  assert.deepEqual(cropAsItStands({ angle: 0.5, cropRegion }, base), { rotationAngle: 0.5, mirrored: false, cropRegion });
  assert.deepEqual(wholeScan(), { cropRegion: null, rotationAngle: 0, mirrored: false });
  assert.deepEqual(wholeScan({ rotationAngle: -91.2, mirrored: true, cropRegion }), { cropRegion: null, rotationAngle: -90, mirrored: true });
});
