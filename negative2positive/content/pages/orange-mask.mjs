export default {
  path: 'film-orange-mask.html', lang: 'en', published: '2026-05-24', picture: 'stall',
  title: 'Film Orange Mask Removal | Convert Color Negatives Correctly',
  description: 'Learn what the orange mask in color negative film is, why simple inversion looks wrong, and how Negative Converter removes the mask locally in the browser.',
  heading: 'What the orange mask is, and how to remove it',
  summary: 'Why simple inversion turns blue, and what helps.',
  lead: 'Color negatives are orange on purpose. If you only invert the scan, the orange turns into a strong blue cast. To get natural colors, the mask has to be measured and taken out before the tones are reversed.',
  sections: [
    ['Why color negatives are orange', `
<p>A color negative stores the picture in three dye layers: cyan, magenta and yellow. The dyes are not pure. Magenta dye also absorbs some blue light, and cyan dye absorbs some green and blue. Printed as it is, every color would be dirtied by its neighbors.</p>
<p>Film makers cancel this with colored couplers. Where a layer forms no dye, a faint yellow or reddish color stays behind that has exactly the unwanted absorption. The error is then the same everywhere in the picture, and a printer can remove it with a filter. What you see of it is the orange mask.</p>`],
    ['Why inverting is not enough', `
<p>Inverting a scan flips the orange into a blue or cyan veil. A color picker or an automatic white balance can neutralize one tone, but the shadows and the highlights then drift in different directions, because the three layers have different contrast.</p>
<p>The steps have to be taken in the right order: bring the scan to linear light, divide by the color of the clear film, take the logarithm to get densities, undo the mixing of the dyes, balance the contrast of the three layers, and only then reverse the tones.</p>`],
    ['What Negative Converter does', `
<p>All of this happens when you open a scan. The clear film is measured at the edge or between two frames if the scan shows it. Otherwise it is estimated from the picture and from the other photos of the roll, which share the same mask.</p>
<p>If a photo still leans to one side, there are three ways to help, from the quickest to the most precise:</p>
<ul>
<li>In the Print tab, press the variation that looks right, or use “Pick something gray” and click a gray wall, a road or a cloud.</li>
<li>Under Film, open “Orange mask” and take the color from the clear film yourself.</li>
<li>Open the whole roll and not only the single frame. The more frames, the better the mask is known.</li>
</ul>`],
    ['When it goes wrong', `
<table><thead><tr><th>What you see</th><th>Likely cause</th><th>What helps</th></tr></thead><tbody>
<tr><td>Blue or cyan veil over everything</td><td>The mask was not removed: the scan was taken for a slide</td><td>Choose Color under Film</td></tr>
<tr><td>Shadows green, highlights magenta</td><td>Old or badly stored film, or tired chemistry</td><td>“Correct fading and casts” in the Print tab</td></tr>
<tr><td>One corner has a different color</td><td>Uneven scanning light</td><td>Photograph the empty light and use it as the flat field</td></tr>
<tr><td>Colors are flat although the mask is gone</td><td>The scanner already converted or balanced the file</td><td>Switch off automatic corrections in the scanning software</td></tr>
</tbody></table>`],
  ],
  faqs: [
    ['Why do color negatives look orange?', 'Colored couplers in the film correct the impurities of its dyes. They leave an even orange tint that is meant to be filtered out when the negative is printed or scanned.'],
    ['Why does simple invert look blue or cyan?', 'Blue and cyan are the opposite of orange. Inverting the pixels turns the mask into its opposite. It has to be divided out in linear light before the tones are reversed.'],
    ['Do all negatives have an orange mask?', 'No. Black-and-white film has none, and a few color films, among them Harman Phoenix and films made for aerial photography, have a pale or purple base instead.'],
  ],
  related: ['guide.html', 'film-type-detection.html', 'raw-negative-converter.html'],
};
