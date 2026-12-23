// What becomes of the pictures of a scan that shows several (pictureCuts.js).
import assert from 'node:assert/strict';
import { cornersAround, cutsOfPictures, detectionOfCut, frameOfPicture, pictureRecord, picturesOf } from './pictureCuts.js';
import { imageAreaFromDetection } from './analysisRegion.js';
import { canAutoApplyImportFrame, clearFilmSeen } from './autoFrameFormats.js';

const size = { width: 6000, height: 1600 }, clear = [215.2, 150.1, 95];
// A picture of w x h pixels, its top left corner at x, y, turned by `tilt` degrees about the scan's origin.
const picture = (x, y, w, h, tilt = 0, { width, height } = size) => {
  const turn = tilt * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return { corners: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([u, v]) => ({ x: (u * cos - v * sin) / width, y: (u * sin + v * cos) / height })), clear };
};
const close = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

// ---- What a project may hold ----
assert.equal(pictureRecord(null), null);
assert.equal(pictureRecord({ corners: [{ x: 0, y: 0 }] }), null);
assert.deepEqual(pictureRecord({ ...picture(100, 100, 900, 600), extra: 1, clear: [300, 1, 1] }), { corners: picture(100, 100, 900, 600).corners, clear: null });
assert.equal(picturesOf(null), null);
assert.equal(picturesOf({ pictures: [picture(100, 100, 900, 600)] }), null, 'one picture is not several');
assert.equal(picturesOf({ pictures: [picture(100, 100, 900, 600), { corners: 'x' }] }), null);
assert.equal(picturesOf({ pictures: [picture(100, 100, 900, 600), picture(1100, 100, 900, 600)] }).length, 2);

// ---- The boxes: with the film around, half-way to the neighbours, never past the scan ----
{
  const strip = [0, 1, 2].map((at) => picture(300 + at * 1300, 400, 1200, 800)), cuts = cutsOfPictures(strip, size);
  assert.deepEqual(cuts.map(({ rect }) => rect), [
    { left: 100, top: 200, width: 1450, height: 1200 }, { left: 1550, top: 200, width: 1300, height: 1200 }, { left: 2850, top: 200, width: 1450, height: 1200 }]);
  cuts.forEach(({ rect, corners }, at) => corners.forEach((p, i) => {
    close(rect.left + p.x * rect.width, strip[at].corners[i].x * size.width, .001, 'across'); close(rect.top + p.y * rect.height, strip[at].corners[i].y * size.height, .001, 'down');
  }));
  const edge = cutsOfPictures([picture(10, 20, 1200, 800), picture(1310, 20, 1200, 800)], size);
  assert.deepEqual([edge[0].rect.left, edge[0].rect.top], [0, 0]);
  // Two strips: each keeps to its own side of the gap between them.
  const [upper, , lower] = cutsOfPictures([picture(300, 100, 900, 600), picture(1250, 100, 900, 600), picture(300, 760, 900, 600), picture(1250, 760, 900, 600)], size);
  assert.deepEqual([upper.rect.top + upper.rect.height, lower.rect.top, upper.rect.left + upper.rect.width], [730, 730, 1225]);
}

// ---- The frame of a picture in its box ----
{
  assert.deepEqual(frameOfPicture(picture(300, 400, 1200, 800).corners, size), { angle: 0, cropRegion: { left: 300, top: 400, width: 1200, height: 800 } });
  assert.equal(frameOfPicture(picture(300, 400, 1200, 800, .1).corners, size).angle, 0, 'less than a tenth of a degree is no tilt');
  // Askew: the crop of the turned scan lies on the picture, whichever way up.
  for (const tilt of [1.5, -2.25]) for (const upsideDown of [false, true]) {
    const askew = picture(900, 420, 1200, 800, tilt), { angle, cropRegion } = frameOfPicture(askew.corners, size, { upsideDown });
    close(Math.abs(angle) > 90 ? angle - Math.sign(angle) * 180 : angle, -tilt, .001, 'levelled');
    close(cropRegion.width, 1200, 2, 'as wide'); close(cropRegion.height, 800, 2, 'as high');
    const back = imageAreaFromDetection({ angle, cropRegion }, size);
    askew.corners.forEach((p, i) => { const q = back[upsideDown ? (i + 2) % 4 : i]; close(q.x * size.width, p.x * size.width, 2, 'where it was, across'); close(q.y * size.height, p.y * size.height, 2, 'where it was, down'); });
  }
}

// ---- The frame around them all ----
{
  const around = cornersAround([picture(300, 400, 1200, 800, 1), picture(1600, 400, 1200, 800, 1), picture(2900, 400, 1200, 800, 1)], size), whole = picture(300, 400, 3800, 800, 1).corners;
  around.forEach((p, i) => { close(p.x * size.width, whole[i].x * size.width, .5, 'across'); close(p.y * size.height, whole[i].y * size.height, .5, 'down'); });
}

// ---- The auto crop of a photo that was cut from a scan: it is where the scan said ----
{
  assert.equal(detectionOfCut(null, size), null);
  assert.equal(detectionOfCut({ rect: {} }, size), null, 'a cell of a grid is all picture');
  const cell = { picture: picture(200, 150, 1200, 800, 1.5, { width: 1600, height: 1100 }) }, image = { width: 1600, height: 1100 }, found = detectionOfCut(cell, image);
  assert.ok(canAutoApplyImportFrame(found, {}));
  assert.deepEqual([found.angle, found.cropRegion], [frameOfPicture(cell.picture.corners, image).angle, frameOfPicture(cell.picture.corners, image).cropRegion]);
  assert.deepEqual(clearFilmSeen(found, {}), clear);
}
console.log('pictureCuts: records, boxes with their film, frames level and askew, the frame around all');
