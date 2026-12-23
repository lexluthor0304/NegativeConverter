export default {
  path: 'film-type-detection.html', lang: 'en', published: '2026-09-07', picture: 'kinds',
  title: 'Positive or Negative? Film Scan Detection Guide',
  description: 'Identify color negatives, B&W negatives and positive scans, including photos without film borders. Learn what gives them away and how to correct a wrong guess.',
  heading: 'Is it a color negative, black and white, or a slide?',
  summary: 'How the kind of film is recognized.',
  lead: 'Negative Converter works out what kind of film a scan shows, so you can drop in a mixed folder and simply begin. You do not need the edge of the film in the picture. If a guess is wrong, one click corrects it.',
  sections: [
    ['How you can tell them apart yourself', `
<table><thead><tr><th>Film</th><th>Clear film and edge</th><th>Picture</th></tr></thead><tbody>
<tr><td>Color negative</td><td>Orange; pale or purple for a few films</td><td>Light and dark swapped, colors reversed under an orange tint</td></tr>
<tr><td>Black-and-white negative</td><td>Clear gray, sometimes slightly blue or purple</td><td>Light and dark swapped, no colors</td></tr>
<tr><td>Color slide</td><td>Black</td><td>Looks like a normal photo</td></tr>
<tr><td>Black-and-white slide</td><td>Black</td><td>Looks like a normal black-and-white photo</td></tr>
</tbody></table>
<p>The gap between two frames gives the answer at a glance: it is clear on a negative and black on a slide.</p>`],
    ['What the converter looks at', `
<ul>
<li>The orange mask, which tints the whole picture and not only the edge</li>
<li>Clear or black film at the edge and between two frames, if the scan shows it</li>
<li>The bar code and the lettering along the edge of 35 mm film</li>
<li>The picture itself. A small neural network on your device has learned how light falls in photos and in their negatives: skies are bright, shadows lie below things.</li>
<li>The other photos of the roll. A roll is one film, so a doubtful frame follows its neighbors.</li>
</ul>`],
    ['When a guess can be wrong', `
<p>A single black-and-white scan without its edge is the hardest case. A night scene looks like the negative of a snowfield, and there is no color to help. Color film without an orange mask is another one, as are negatives that were already corrected in the scanning software.</p>
<p>A whole roll is recognized far more reliably than a single frame. If one photo remains uncertain, the converter says so and marks it.</p>`],
    ['Correct it', `
<p>Open Film and press Color, B&amp;W, Positive or B&amp;W slide. The photo is converted again at once, and the choice stays with it. If the other photos were read the same way, you are offered to change them too.</p>
<p>If you always scan the same film, you can switch off “Detect the film type on import” there and choose the type once.</p>`],
  ],
  faqs: [
    ['Must I photograph the film border for automatic detection?', 'No. The picture area is enough for most scans. A visible edge or a gap between two frames makes the answer safer.'],
    ['Can every B&W scan be identified automatically?', 'No. A single black-and-white frame without its edge can fit both answers. The converter then chooses the likelier one, marks the photo and lets you change it with one click.'],
    ['Does a RAW file mean the photo is a negative?', 'No. RAW only describes how a camera stores the photo. It can show a negative, a slide or an ordinary scene.'],
    ['Will the app overwrite my manual film-type choice?', 'No. What you chose stays with the photo, also when you close the roll and open it again.'],
  ],
  related: ['film-orange-mask.html', 'slide-film-correction.html', 'batch-film-negative-converter.html'],
};
