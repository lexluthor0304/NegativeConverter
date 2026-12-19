import './isolationProbe.js';
import { developFloat, measureFloat } from '../analysis/floatNegative.js';
import { encodeTiffBlob } from '../codecs/imageEncoders.js';

// Only the current proof stays resident. Roll metering returns a small plan
// per frame. Full-size jobs always own a fresh, transferable decode.
let proof;
self.onmessage = ({ data: { op, plane, options, plan } }) => {
  try {
    if (op === 'proof') {
      proof = plane;
      self.postMessage({ done: true });
    } else if (op === 'meter') {
      self.postMessage({ plan: measureFloat(plane, options) });
    } else if (op === 'render') {
      const data = developFloat(proof, plan, options, { preview: true });
      self.postMessage({ data, width: proof.width, height: proof.height }, [data.buffer]);
    } else if (op === 'export') {
      const pixels = developFloat(plane, plan, options, { owned: true });
      const blob = encodeTiffBlob(pixels, plane.width, plane.height, 16, null,
        { ownedPlane: true, colorSpace: options.space, preserveAlpha: true });
      self.postMessage({ blob });
    } else throw new Error('Unknown operation');
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
