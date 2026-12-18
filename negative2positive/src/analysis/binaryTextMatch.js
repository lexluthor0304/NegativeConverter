// Seven rows of thresholded rebate text fit in one byte per column.
// Keep the full correlation path for fractional, malformed or non-binary data.
export function binaryTextColumns({ width, data }) {
  if (!Number.isInteger(width) || width <= 0 || data.length !== width * 7) return null;
  const columns = new Uint8Array(width);
  for (let row = 0; row < 7; row++) {
    for (let x = 0; x < width; x++) {
      const v = data[row * width + x];
      if (v !== 0 && v !== 1) return null;
      columns[x] |= v << row;
    }
  }
  return columns;
}

const bits = new Uint8Array(128);
for (let i = 1; i < bits.length; i++) bits[i] = bits[i >> 1] + (i & 1);

// Reject a word only if *every* offset is impossible. For two binary arrays
// of N cells with p common ones, n common zeros and x,y mismatches (d=x+y),
// Pearson r = (pn-xy)/sqrt((p+x)(p+y)(n+x)(n+y)).
// (p+x)(p+y) >= p(p+d), and similarly for n, so
// r <= sqrt(pn/(pn+dN)) <= (N-d)/(N+d) since pn <= (N-d)^2/4.
// A 0.90 match therefore needs d <= N/19. The real cutoff is 0.94:
// leave headroom for OpenCV's floating-point correlation and keep its score.
export function mayMatchBinaryText(line, word) {
  if (!line || !word) return true;
  const maxErrors = Math.floor(word.length * 7 / 19);
  const last = line.length - word.length;
  offsets: for (let x = 0; x <= last; x++) {
    let errors = 0;
    for (let i = 0; i < word.length; i++) {
      errors += bits[line[x + i] ^ word[i]];
      if (errors > maxErrors) continue offsets;
    }
    return true;
  }
  return false;
}
