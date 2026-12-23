export default {
  path: 'slide-film-correction.html', lang: 'en', published: '2026-09-07', picture: 'slide',
  title: 'Slide Film Color Correction | Negative Converter',
  description: 'Correct positive slide scans locally with highlight-preserving tone control, or use Edit only. Includes 16-bit export and guidance for scans without film borders.',
  heading: 'Correct slide film without inverting it',
  summary: 'For scans of reversal film, faded or dark.',
  lead: 'A slide is already a finished picture. Negative Converter recognizes it, leaves it the right way round and corrects only what the scan got wrong: dark shadows, a color cast or a faded original.',
  sections: [
    ['What happens to a slide', `
<p>When you open a slide, it is shown as a positive. If one was taken for a negative by mistake, choose Positive under Film; for a black-and-white slide choose B&amp;W slide. “Positive processing” on the same page then offers two ways to treat it:</p>
<table><thead><tr><th></th><th>What it does</th><th>When to use it</th></tr></thead><tbody>
<tr><td>Correct slide</td><td>Lifts a scan that came out too dark, protects the highlights and takes out a clear color cast. A picture that looks finished stays as it is</td><td>Slides you photographed or scanned yourself</td></tr>
<tr><td>Edit only</td><td>Changes nothing by itself. Your own adjustments still apply.</td><td>Finished scans, digital photos, negatives that were converted elsewhere</td></tr>
</tbody></table>`],
    ['Why slides look dark when scanned', `
<p>Slide film was made for a bright projector in a dark room. It is dense and full of contrast, so a camera or scanner records deep shadows and a picture that seems too dark on a screen. Correct slide lifts the tones with one curve for all three colors. The colors of the film stay as they are, which would not be the case if red, green and blue were stretched one by one.</p>
<p>The color balance is touched only where the tint is clear. A sunset stays a sunset.</p>`],
    ['Faded and discolored slides', `
<p>Old slides often turn magenta or brown because one dye fades faster than the others. Press “Correct fading and casts” in the Print tab. The converter measures the cast in the shadows and the highlights separately and corrects both. You can turn it off again with the same button.</p>`],
    ['What cannot be brought back', `
<p>Highlights that turned pure white in the scan hold no more detail. If they matter, scan again with less exposure and keep the RAW or 16-bit file.</p>
<p>Edit only passes the pixels of a 16-bit scan through unchanged as long as you adjust nothing. JPEG export always rounds to 8 bits.</p>`],
  ],
  faqs: [
    ['Do I need to invert slide film?', 'No. A developed slide is already positive. It only needs correction, or none at all.'],
    ['Can I correct slides without photographing the film border?', 'Yes. The picture area is enough. If the type is not recognized, choose Positive under Film.'],
    ['Does Edit only change the original scan?', 'No. Your file is never changed. With Edit only and no adjustments, the exported pixels are those of the scan.'],
    ['Can this recover blown highlights?', 'It keeps every difference the scan recorded in the highlights. It cannot bring back detail that the scan did not record.'],
  ],
  related: ['film-type-detection.html', 'ai-film-photo-repair.html', 'guide.html'],
};
