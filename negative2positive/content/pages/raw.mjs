export default {
  path: 'raw-negative-converter.html', lang: 'en', published: '2026-05-24', picture: 'stall',
  title: 'RAW Negative Converter for CR2, NEF, DNG | Negative Converter',
  description: 'Convert RAW film negative scans from Canon CR2/CR3, Nikon NEF, Sony ARW, Adobe DNG, iPhone ProRaw, and Panasonic RW2 to positives online with no uploads.',
  heading: 'Convert RAW film negatives in your browser',
  summary: 'Open CR3, NEF, ARW, RAF or DNG files directly.',
  lead: 'Photograph a negative with your camera and open the RAW file directly. Negative Converter decodes CR2, CR3, NEF, ARW, RAF, DNG, RW2 and other RAW files on your own device, converts them and exports finished photos. Nothing is uploaded.',
  sections: [
    ['What is a RAW film negative converter?', `
<p>A RAW film negative converter opens the camera’s own file, turns the negative into a positive and removes the orange mask, without a detour through a JPEG. A RAW file keeps 12 to 16 bits per channel. A negative needs them: its whole picture sits in a narrow range of tones that has to be stretched.</p>
<p>It suits film that was photographed on a light source with a macro lens, a copy stand or a film holder.</p>`],
    ['Which files open', `
<table><thead><tr><th>File</th><th>Camera or source</th></tr></thead><tbody>
<tr><td>CR2, CR3, CRW</td><td>Canon</td></tr>
<tr><td>NEF, NEFX, NRW</td><td>Nikon</td></tr>
<tr><td>ARW, SRF, SR2</td><td>Sony</td></tr>
<tr><td>RAF</td><td>Fujifilm</td></tr>
<tr><td>RW2, RAW, RWL</td><td>Panasonic and Leica</td></tr>
<tr><td>ORF</td><td>Olympus and OM System</td></tr>
<tr><td>PEF</td><td>Pentax</td></tr>
<tr><td>3FR, FFF, IIQ</td><td>Hasselblad and Phase One</td></tr>
<tr><td>DNG</td><td>Leica, Pentax, Adobe DNG Converter, iPhone ProRaw</td></tr>
<tr><td>TIFF, PNG, JPG, HEIC</td><td>Scanners, labs, phones and photo editors</td></tr>
</tbody></table>
<p>RAW files are decoded with LibRaw 0.22. Nikon’s High Efficiency files are not supported by it; for those, the converter uses the large JPEG that the camera stores inside the file.</p>`],
    ['How to convert a RAW negative', `
<ol class="steps">
<li><strong>Photograph the film</strong>Use an even light source and keep the camera parallel to the film. Expose as brightly as you can without the clear film turning pure white.</li>
<li><strong>Drop the files into the converter</strong>One photo, a folder or the whole roll. A preview appears first, and the full file is developed behind it.</li>
<li><strong>Check the result</strong>The holder is cropped away, the photo is straightened, and the orange mask is measured. In the Print tab, press the variation that looks right.</li>
<li><strong>Export</strong>JPEG for sharing; 16-bit TIFF, PNG or a linear DNG for more editing.</li>
</ol>`],
    ['Exposure, light and lens', `
<p>If the light is darker towards the corners, photograph the empty light source once and add it to the roll. The converter evens out every photo with it, and it can also work the light out from the clear film of the roll itself.</p>
<p>Distortion and dark corners of the lens can be corrected with the open Lensfun database. For a print that stays consistent from the first frame to the last, keep exposure, aperture and white balance the same for the whole roll.</p>`],
    ['Your files stay with you', `
<p>Scans are large, and often personal. The decoder and the conversion are part of the page and run on your computer. You can switch off the network once the page is open and go on working, or use the <a href="/download.html">desktop app</a>.</p>`],
  ],
  faqs: [
    ['Can Negative Converter convert RAW film negative scans?', 'Yes. It decodes the RAW file on your device and converts the negative to a positive image without uploading anything.'],
    ['Which RAW formats are supported?', 'Canon CR2, CR3 and CRW, Nikon NEF and NRW, Sony ARW, Fujifilm RAF, Panasonic RW2, Olympus and OM System ORF, Pentax PEF, Samsung SRW, Hasselblad 3FR and FFF, Phase One IIQ, DNG including iPhone ProRaw, and others that LibRaw 0.22 can decode.'],
    ['Is a RAW file better than a JPEG for scanning negatives?', 'Yes, when you photograph the film yourself. The tones of a negative are compressed into a small part of the range, and a RAW file has the bits to stretch them without visible steps. A good 16-bit TIFF from a scanner serves the same purpose.'],
  ],
  related: ['iphone-proraw-negative-converter.html', 'film-orange-mask.html', 'batch-film-negative-converter.html'],
};
