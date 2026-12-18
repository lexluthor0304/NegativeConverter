// Exact lower order statistic. Partition the temporary copy, leaving the
// pixels in their original spatial order. Bound work on pathological input.
export function quantile(values, q) {
  const a = Float32Array.from(values);
  if (!a.length) return NaN;
  let lo = 0, hi = a.length - 1;
  const k = Math.floor(hi * q);
  let budget = a.length * 12;
  while (hi - lo >= 32 && (budget -= hi - lo) > 0) {
    let i = lo, j = hi;
    const pivot = a[(lo + hi) >>> 1];
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const temp = a[i];
        a[i++] = a[j];
        a[j--] = temp;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return a[k];
  }
  a.subarray(lo, hi + 1).sort();
  return a[k];
}

// RGB16 plus two Float32 planes. Integer steps preserve source coordinates.
export function scanSampleStep(width, height, count, budgetBytes) {
  const native = Math.max(1, Math.round(width / 1200));
  return Math.max(native, Math.ceil(Math.sqrt(width * height * 14 * count / budgetBytes)));
}
