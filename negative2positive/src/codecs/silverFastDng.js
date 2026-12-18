import { parseImageDimensions } from './imageDimensions.js';

// A scanner DNG can have neither an orange cast after LibRaw's auto WB nor
// a visible rebate. SilverFast records the original film polarity separately
// from its processing settings. Read only that hint, never the edit history,
// filenames or scanner serial number. Rendered scans may already be positive.
const MAX_XMP = 512 * 1024;
const utf8 = new TextDecoder();

function allValues(frame, field, expected) {
  const start = '&lt;General_' + field + '&gt;';
  const stop = '&lt;/General_' + field + '&gt;';
  let cursor = 0;
  for (;;) {
    const i = frame.indexOf(start, cursor);
    if (i < 0) return cursor !== 0;
    const from = i + start.length;
    const end = frame.indexOf(stop, from);
    if (end < from || end - from > 24) return false;
    if (frame.slice(from, end).replaceAll('%20', ' ').trim() !== expected) return false;
    cursor = end + stop.length;
  }
}

function isNegativeFrame(packet) {
  if (!packet.includes('xmlns:Silverfast="LSI/"') || !packet.includes('Silverfast:Company="LaserSoft Imaging"')) return false;
  const originals = [...packet.matchAll(/\sSilverfast:OriginalScanFrame="([^"]*)"/g)];
  if (originals.length !== 1) return false;
  const frame = originals[0][1];
  return allValues(frame, 'NegativeMode', 'TRUE') && allValues(frame, 'ColorMode', '3')
    && allValues(frame, 'KodachromeMode', 'FALSE');
}

export function isSilverFastNegativeDng(buffer) {
  if (!buffer || buffer.byteLength < 16) return false;
  const view = new DataView(buffer);
  const order = view.getUint16(0);
  const le = order === 0x4949;
  if (!le && order !== 0x4d4d) return false;
  const u16 = p => view.getUint16(p, le);
  const u32 = p => view.getUint32(p, le);
  if (u16(2) !== 42) return false;
  const first = u32(4);
  if (first < 8 || first + 2 > buffer.byteLength) return false;
  const count = u16(first);
  if (count > 4096 || first + 2 + count * 12 + 4 > buffer.byteLength) return false;
  let dng = false, software = null, xmp = null;
  for (let i = 0, p = first + 2; i < count; i++, p += 12) {
    const tag = u16(p);
    if (tag === 50706) {
      if (dng || u16(p + 2) !== 1 || u32(p + 4) !== 4 || view.getUint8(p + 8) !== 1) return false;
      dng = true;
    }
    if (tag !== 305 && tag !== 700) continue;
    const length = u32(p + 4), offset = u32(p + 8);
    if (length <= 4 || offset + length > buffer.byteLength) return false;
    if (tag === 305) {
      if (software || u16(p + 2) !== 2 || length > 512) return false;
      software = new Uint8Array(buffer, offset, length);
    } else {
      if (xmp || u16(p + 2) !== 1 || length > MAX_XMP) return false;
      xmp = new Uint8Array(buffer, offset, length);
    }
  }
  if (!dng || !software || !xmp || !/^SilverFast\s/i.test(utf8.decode(software))) return false;
  if (parseImageDimensions(buffer, { raw: true })?.photometric !== 34892) return false;
  return isNegativeFrame(utf8.decode(xmp));
}
