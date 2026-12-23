import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCurveLutFromPoints, sanitizeCurvePointChannel, sanitizeLensCorrection } from './recipeValues.js';

test('a curve keeps its ends when a point in it cannot be read', () => {
  const curve = [{ x: 0, y: 20 }, { x: 128, y: 150 }, { x: 255, y: 240 }];
  assert.deepEqual(sanitizeCurvePointChannel([...curve, { x: 'abc', y: null }, { x: 60, y: null }, { x: NaN, y: 4 }, null]), curve);
  assert.deepEqual(sanitizeCurvePointChannel([{ x: '0', y: '20' }, { x: '255', y: 300 }]), [{ x: 0, y: 20 }, { x: 255, y: 255 }]);
  assert.deepEqual(sanitizeCurvePointChannel([{ x: 'a', y: 'b' }, { x: 10, y: 10 }]), [{ x: 0, y: 0 }, { x: 255, y: 255 }], 'one point is no curve');
  assert.equal(buildCurveLutFromPoints(sanitizeCurvePointChannel(curve))[0], 20);
});

test('a photo that says it has no lens never takes the open photo’s', () => {
  const open = { enabled: true, selectedLens: { maker: 'Nikon', model: 'Z 50mm f/1.8 S' }, params: { focal: 50, stepMode: 'manual', step: 4 }, modes: {} };
  const own = sanitizeLensCorrection({ enabled: true, selectedLens: null, params: { stepMode: 'auto' } }, open);
  assert.equal(own.selectedLens, null);
  assert.equal(own.params.stepMode, 'auto');
  const older = sanitizeLensCorrection({ enabled: true }, open);
  assert.equal(older.selectedLens.model, 'Z 50mm f/1.8 S', 'a recipe that says nothing of it still does');
  assert.equal(older.params.stepMode, 'manual');
});
