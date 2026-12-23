export default {
  path: 'ai-film-photo-repair.html', lang: 'en', published: '2026-09-07',
  title: 'AI Dust Removal & Film Photo Repair | Negative Converter',
  description: 'Repair selected areas of film scans with a local MI-GAN brush. Learn AI dust removal, zoomed mouse and touch editing, undo, export, and reconstruction limits.',
  heading: 'Remove dust, hairs and scratches from film scans',
  summary: 'One press for dust, a brush for the rest.',
  lead: 'Press one button and the dust is gone. For anything else, paint over it with the repair brush. The gaps are filled by a neural network that runs on your own device, so no photo is sent anywhere.',
  howTo: {
    name: 'How to remove dust from a film scan',
    steps: [
      ['Press “Remove dust”', 'The button stands beside the photo. Specks, hairs and thin scratches are found and filled in.'],
      ['Compare', 'Hold the compare button, or the space bar, to see the scan as it was.'],
      ['Correct what was found', 'In the Retouch tab, turn on “Show what was found, and correct it”. Click a speck that was missed to add it, and click something that belongs to the picture to leave it alone. “Sensitivity” finds more or less.'],
      ['Paint over the rest', 'Turn on the repair brush and paint over a scratch, a stain or a hair. It is filled in when you let go.'],
    ],
  },
  sections: [
    ['How to remove dust', 'steps'],
    ['What the repair can and cannot do', `
<p>The network, MI-GAN, looks at what surrounds a gap and continues it: sky, skin, grain, a wall. It invents a plausible filling. It does not know what was really there. For a speck in the sky this makes no difference. On faces, writing, thin branches, stars and documents, look closely at the result, and keep the scan.</p>
<p>Dust and small bright details can look alike. If a light in the distance disappears, click it in the view of what was found, and it comes back.</p>`],
    ['Whole rolls', `
<p>Set “Edits apply to” to the whole roll before you press the button, and dust is removed from every photo. Each photo is searched separately, because dust never lies in the same place. Brush strokes belong to one photo and are not copied to others.</p>`],
    ['Quality', `
<p>Only the filled spots are changed. Every other pixel keeps its 16-bit value. Repairs follow the photo when you crop, turn or mirror it, and one press of undo takes them back.</p>
<p>The model is loaded once and is then kept by the browser. It uses the graphics processor where that is possible and the processor otherwise. It was published by <a href="https://github.com/Picsart-AI-Research/MI-GAN">Picsart AI Research</a>; its license and checksum are in the <a href="https://github.com/lexluthor0304/NegativeConverter/tree/main/negative2positive/public/models">project’s model folder</a>.</p>`],
    ['Slightly out of focus?', `
<p>“Focus recovery” in the Retouch tab sharpens photos that missed the focus by a little. Start in the middle and stop before the grain becomes hard. It cannot save a picture that was shaken or far out of focus.</p>`],
  ],
  faqs: [
    ['Does AI repair upload my film scan?', 'No. The model is downloaded to your device and works there. No photo is sent to a server.'],
    ['Can I use AI repair without automatic dust detection?', 'Yes. The repair brush works on its own: paint over the spot you want to repair.'],
    ['Can I undo an AI repair?', 'Yes, with undo or by turning dust removal off. The scan itself is never changed.'],
    ['Is the reconstructed detail guaranteed to be accurate?', 'No. The filling is plausible, not recovered. Do not treat it as evidence of what was in the picture.'],
  ],
  related: ['guide.html', 'batch-film-negative-converter.html', 'slide-film-correction.html'],
};
