import assert from 'node:assert/strict';
import { compareInferenceProbes } from './inferenceThreads.harness.mjs';

const probe = () => ({
  migan: { output: new Uint8Array(3 * 512 * 512) },
  semantic: { logits: new Float32Array(150 * 64 * 64) },
});
const first = probe(), second = probe();
second.migan.output[1] = 32;
second.semantic.logits[4096] = 0.8;
const diff = compareInferenceProbes(first, second);
assert.equal(diff.migan.differing, 1);
assert.equal(diff.semantic.differing, 1);
assert.equal(diff.semantic.labelCellsDiffering, 1);
second.semantic.logits[0] = NaN;
assert.throws(() => compareInferenceProbes(first, second), /Non-finite semantic/);
second.semantic.logits = second.semantic.logits.subarray(0, 1);
assert.throws(() => compareInferenceProbes(second, first), /semantic output length/);
second.migan.output = new Uint8Array(0);
assert.throws(() => compareInferenceProbes(first, second), /MI-GAN output length/);
console.log('Inference comparisons detect changes and reject missing samples or invalid logits');
