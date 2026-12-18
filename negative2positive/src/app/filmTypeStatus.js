// The applied polarity is authoritative. Several verdicts share "low"
// confidence and a restored recipe can carry a reason from an older detector.
export function uncertainFilmStatus({ filmType }) {
  if (filmType === 'color') return 'filmTypeColorUncertain';
  if (filmType === 'bw') return 'filmTypeMonochrome';
  return 'filmTypeUncertain';
}
