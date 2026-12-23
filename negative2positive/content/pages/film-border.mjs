export default {
  path: '35mm-film-border-sprocket-holes.html', lang: 'en', published: '2026-05-24', picture: 'border',
  title: '35mm Film Border and Sprocket Hole Export | Negative Converter',
  description: 'Preview and export 35mm film borders with sprocket holes, frame numbers, DX-style edge markings, and exposed film lettering in Negative Converter.',
  heading: 'Export photos with a 35 mm film border',
  summary: 'Perforations, frame numbers and edge print.',
  lead: 'Negative Converter can set a finished photo into a piece of 35 mm film, with perforations, frame numbers and the lettering along the edge. The border is drawn to the real dimensions of the film, and the photo itself is not changed.',
  sections: [
    ['How to add the border', `
<ol class="steps">
<li><strong>Open “Film border”</strong>It is in the Frame tab. Switch on “Preview border” to see it around your photo.</li>
<li><strong>Choose the film</strong>If the film was recognized from its edge code, the right lettering is already there. Otherwise pick a style: Kodak, Ilford, Fujifilm, Lomography, Rollei and others.</li>
<li><strong>Set what is printed</strong>Text, frame number, DX edge code and the half-frame mark can each be switched on or off. You can write your own text.</li>
<li><strong>Export</strong>Press “Export with border”, or tick “Include the film border” in the export menu to give it to every photo of the roll.</li>
</ol>`],
    ['What is drawn', `
<table><thead><tr><th>Part</th><th>What you can set</th></tr></thead><tbody>
<tr><td>Perforations</td><td>Eight per frame, 1.98 by 2.79 mm. Their position along the frame can be moved, and they can be white, transparent or any other color.</td></tr>
<tr><td>Edge lettering</td><td>The words and typefaces of real films, or your own text</td></tr>
<tr><td>Frame number</td><td>Number and position. In a roll it counts up from photo to photo.</td></tr>
<tr><td>DX edge code</td><td>The bar code along the edge that tells a lab which film it is</td></tr>
<tr><td>Glow</td><td>The warm light around perforations that comes from light leaking through them</td></tr>
<tr><td>Neighboring frames</td><td>A sliver of the photo before and after</td></tr>
</tbody></table>`],
    ['Keep the real border instead', `
<p>If your scan shows the perforations, you can keep them. Switch off “Crop to the picture on import” in the settings, or press “Whole scan” in the Frame tab. The colors are still measured on the picture only, so the edge does not disturb them.</p>
<p>The drawn border is for scans that no longer show the edge. It does not bring back film that was cropped away.</p>`],
    ['Contact sheets', `
<p>A whole roll can also be exported as a contact sheet at 300 dpi, with film edges and frame numbers in strips of six. You find it in the export menu.</p>`],
  ],
  faqs: [
    ['Can Negative Converter add sprocket holes to exported images?', 'Yes. It can preview and export a 35 mm film border with perforations, frame numbers, lettering and DX edge code around the photo.'],
    ['Does the sprocket border change the photo itself?', 'No. Only the area around the photo is drawn. The photo has the same pixels as an export without the border.'],
    ['Can I have a transparent background?', 'Yes. Set the perforations to transparent and export a PNG.'],
  ],
  related: ['batch-film-negative-converter.html', 'guide.html', 'film-orange-mask.html'],
};
