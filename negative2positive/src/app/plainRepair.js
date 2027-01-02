// The Studio without its generative repair model, as a copy from the China mainland App Store
// runs (platform.js `aiRepair`, docs/mas-release.md "China mainland"). Dust removal has always had
// an ordinary fill, OpenCV's TELEA; here the repair brush uses it too. No repair model is read or run.

import { createDustWorkerClient } from './dustWorkerClient.js';

/** Takes what is about the model off the page, before its texts are set. */
export function withholdAiRepair(page = document) {
  page.getElementById('aiModelControls').hidden = true;
  // What stays in the drawer is the size of a speck.
  page.querySelector('#studioAiModel > summary').dataset.i18n = 'dustQuick';
  for (const link of page.querySelectorAll('.studio-discovery a[href$="ai-film-photo-repair.html"]')) link.hidden = true;
}

/**
 * Repairs brush strokes without a model, by the contract of a model's session
 * (createInpaintSessionInWorker): `run` gets RGB planes of 0..1 and a mask of 0 and 1, and answers
 * with the planes filled in under the mask and untouched beside it. It has a worker of its own,
 * so the dust worker keeps the photo it holds.
 */
export function createPlainRepairSession({ client = createDustWorkerClient() } = {}) {
  return {
    provider: 'opencv',
    async run(image, mask, size) {
      const plane = size * size;
      const picture = new ImageData(new Uint8ClampedArray(plane * 4), size, size), under = new Uint8Array(plane);
      for (let i = 0, at = 0; i < plane; i++, at += 4) {
        for (let channel = 0; channel < 3; channel++) picture.data[at + channel] = image[channel * plane + i] * 255;
        picture.data[at + 3] = 255;
        under[i] = mask[i] ? 255 : 0;
      }
      const filled = await client.inpaint(picture, under, 3, { transferSource: true });
      const output = Float32Array.from(image);
      for (let i = 0; i < plane; i++) {
        if (under[i]) for (let channel = 0; channel < 3; channel++) output[channel * plane + i] = filled.data[i * 4 + channel] / 255;
      }
      return output;
    },
    async release() { client.dispose(); }
  };
}
