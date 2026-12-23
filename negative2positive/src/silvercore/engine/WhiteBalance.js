/**
 * WhiteBalance.js - Auto white balance algorithms
 * Extracted from the legacy v1.2.1 controller/negative workflow
 */

/**
 * Compute auto color correction from channel mean points.
 * @param {Object[]} channelData - [r, g, b] each with .meanPoint
 * @returns {{ tempCorrection: number, tintCorrection: number, cyanCorrection: number }}
 */
export function computeAutoColor(channelData) {
  const rMean = channelData[0].meanPoint;
  const gMean = channelData[1].meanPoint;
  const bMean = channelData[2].meanPoint;
  const nGray = (rMean + gMean + bMean) / 3;

  return {
    tempCorrection: Math.round((nGray - bMean) * -100),
    tintCorrection: Math.round((nGray - gMean) * -100),
    cyanCorrection: Math.round((nGray - rMean) * -100),
  };
}
