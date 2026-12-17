export function analysisPixelBounds(width, height, region, borderPct = 0) {
  const valid = region && ['left', 'top', 'width', 'height'].every(k => Number.isFinite(region[k])) && region.width > 0 && region.height > 0;
  const roi = valid ? region : { left: 0, top: 0, width: 1, height: 1 };
  const inset = Math.max(0, Math.min(0.3, borderPct));
  if (!valid) {
    // 領域指定のない既存写真の丸め規則は変えない。
    const left = Math.min(width - 1, Math.round(width * inset)), top = Math.min(height - 1, Math.round(height * inset));
    return { left, top, width: Math.max(1, width - 2 * left), height: Math.max(1, height - 2 * top) };
  }
  const x = Math.max(0, Math.min(width - 1, Math.ceil((roi.left + roi.width * inset) * width)));
  const y = Math.max(0, Math.min(height - 1, Math.ceil((roi.top + roi.height * inset) * height)));
  const right = Math.min(width, Math.max(x + 1, Math.floor((roi.left + roi.width * (1 - inset)) * width)));
  const bottom = Math.min(height, Math.max(y + 1, Math.floor((roi.top + roi.height * (1 - inset)) * height)));
  return { left: x, top: y, width: right - x, height: bottom - y };
}
