export default {
  path: 'guide.html', lang: 'en', published: '2026-04-28', picture: 'taxi',
  title: 'How to Convert Film Negatives Online | Negative Converter',
  description: 'Step-by-step guide to converting scanned film negatives to positives in your browser. Free, private, no uploads, with RAW, 16-bit PNG, TIFF, and ProRaw support.',
  heading: 'How to convert film negatives to positives online',
  summary: 'From a scan to a finished photo, step by step.',
  lead: 'Negative Converter is a free tool that turns scanned film negatives into finished photos. Drop in one scan or a whole roll: the orange mask, the crop and an even look across the roll are taken care of. It all runs in your browser, with no account, no upload and no watermark.',
  about: ['Film photography', 'Film scanning', 'Negative to positive conversion', 'RAW image processing'],
  howTo: {
    name: 'How to convert a film negative to a positive image online',
    time: 'PT2M',
    steps: [
      ['Drop in your scans', 'Open the converter and drop photos, a folder or a whole roll anywhere in the window. JPG, PNG, TIFF, HEIC and camera RAW files open directly.'],
      ['Look at the result', 'Each scan is recognized as a color negative, a black-and-white negative or a slide, cropped to the picture, straightened and converted. If one was read wrongly, choose the right film type under Film.'],
      ['Press the one that looks right', 'The Print tab shows your photo in small variations: lighter, darker, warmer, cooler. Press the one you prefer, or use the sliders. An edit applies to this photo, to the photos you select or to the whole roll.'],
      ['Export', 'Save JPEG, PNG or TIFF with 8 or 16 bits per channel, or a linear DNG. In the browser a roll arrives as one ZIP; the desktop app writes the files into a folder you choose.'],
    ],
  },
  sections: [
    ['What is a film negative converter?', `
<p>A film negative converter turns a scan of a negative, where light and dark are swapped and color film carries an orange tint, into a normal photo. Inverting the pixels is not enough. A good converter measures the orange mask and takes it off, reverses the tones the way photographic paper does, and brings the colors back into balance.</p>
<p>Most photographers do this with a paid Lightroom plugin or a desktop program. Negative Converter does it in the browser. It works on any computer, needs no installation and never uploads the photos you open. The website itself loads program files and counts page views; the <a href="/privacy.html">privacy policy</a> says exactly what is sent.</p>`],
    ['How to convert a negative in four steps', 'steps'],
    ['How the colors are found', `
<p>For a color negative, the converter works the way a darkroom does. It measures how dense each of the three color layers is compared with the clear film, undoes what the dyes and the scanning light mix together, and prints the result on a virtual paper with a soft shoulder in the highlights. All photos of a roll are measured together, so neighboring frames match.</p>
<p>You do not have to include the edge of the film in the scan. When it is there, it is used. The <a href="/film-orange-mask.html">orange mask guide</a> explains this in more detail.</p>`],
    ['Files you can open', `
<table><thead><tr><th>File</th><th>Where it comes from</th><th>Bits per channel</th></tr></thead><tbody>
<tr><td>JPG</td><td>Flatbed scanners, lab scans, phones</td><td>8</td></tr>
<tr><td>PNG, TIFF</td><td>Scanner software and photo editors</td><td>8 or 16</td></tr>
<tr><td>HEIC, HEIF</td><td>iPhone and other phones</td><td>8</td></tr>
<tr><td>CR2, CR3</td><td>Canon cameras</td><td>12 or 14</td></tr>
<tr><td>NEF, NRW</td><td>Nikon cameras</td><td>12 or 14</td></tr>
<tr><td>ARW</td><td>Sony cameras</td><td>12 or 14</td></tr>
<tr><td>RAF</td><td>Fujifilm cameras</td><td>14 or 16</td></tr>
<tr><td>RW2, ORF, PEF</td><td>Panasonic, Olympus and OM System, Pentax</td><td>12 or 14</td></tr>
<tr><td>DNG</td><td>Leica, Pentax, Adobe, iPhone ProRaw</td><td>12 to 16</td></tr>
</tbody></table>
<p>Other formats that LibRaw can decode open too. Whether a very new camera works depends on that decoder.</p>`],
    ['Looks, film stocks and papers', `
<p>Four looks sit at the top of the Print tab: Natural, Warm, Vivid and Soft. Under “Film stocks and papers” there are 37 further renderings. They are tone and color styles, not measured copies of a brand’s film.</p>
<p>For color there are 16, among them Frontier Lab, Noritsu Lab, Portra Classic, Gold Warm, Superia Vivid, Crystal Archive and Cinema Stock. For black and white there are 18, among them Selenium, Warmtone, Cooltone, Palladium, Platinum, Sepia and Cyanotype. For slides there are three: Slide Neutral, Slide Rich and Slide Soft.</p>`],
    ['Slides, black and white, and repairs', `
<p>Slides are already positive, so they are <a href="/slide-film-correction.html">corrected and not inverted</a>. Black-and-white negatives need no mask removal. The converter <a href="/film-type-detection.html">recognizes the kind of film</a> on import, with or without the film edge in the scan.</p>
<p>One press removes dust and hairs, and a <a href="/ai-film-photo-repair.html">repair brush</a> fills in whatever you paint over. Both run on your device.</p>`],
    ['Online converter or desktop program?', `
<table><thead><tr><th></th><th>Negative Converter</th><th>Negative Lab Pro</th><th>FilmLab</th></tr></thead><tbody>
<tr><td>Price</td><td>Free, MIT license</td><td>Paid, one-time license</td><td>Paid, subscription or app</td></tr>
<tr><td>Runs in</td><td>Any browser, or an offline app</td><td>Lightroom on Mac and Windows</td><td>Desktop and mobile app</td></tr>
<tr><td>Account</td><td>None</td><td>License key</td><td>Account or app store</td></tr>
<tr><td>Uploads photos</td><td>No</td><td>No</td><td>No</td></tr>
<tr><td>Camera RAW</td><td>Decoded with LibRaw on your device</td><td>Lightroom’s own decoder</td><td>Built in</td></tr>
<tr><td>16-bit export</td><td>PNG, TIFF, linear DNG</td><td>Through Lightroom</td><td>Yes</td></tr>
<tr><td>Lightroom catalog</td><td>Not connected</td><td>Works inside it</td><td>Not connected</td></tr>
</tbody></table>
<p>If your whole archive already lives in Lightroom, a plugin fits it more closely. If you want something free that works on any computer and asks for nothing, this is what Negative Converter is for.</p>`],
  ],
  faqs: [
    ['What is the best free film negative converter online?', 'Negative Converter is a free, browser-based tool that converts scanned film negatives to positive images. It runs on your own device, needs no signup, and opens JPG, PNG, TIFF, HEIC and camera RAW files including CR2, CR3, NEF, ARW, RAF, DNG and RW2. It is open source under the MIT license.'],
    ['Can I convert NEF (Nikon RAW) negatives directly without uploading?', 'Yes. NEF files are decoded on your device with LibRaw. The file never leaves it, and you can export JPEG, PNG, TIFF or DNG.'],
    ['Does this tool support iPhone ProRaw DNG files?', 'Yes. Photograph the negative on a light source in ProRaw and open the DNG directly. There is also an app for iPhone and iPad.'],
    ['Is the converter really 100% private?', 'Your photos are decoded, converted and exported on your device, and no image data is sent to a server. No account is needed. The website counts page views, which does not involve your photos.'],
    ['Which film presets are included?', '37 renderings in three groups: 16 for color negatives (Frontier Lab, Noritsu Lab, Portra Classic, Gold Warm, Superia Vivid, Crystal Archive, Cinema Stock and more), 18 for black and white (selenium, warm, cool, palladium, platinum, sepia and cyanotype tones among them) and 3 for slides. They are tone and color styles, not measured copies of a brand’s film.'],
    ['Can I export 16-bit images?', 'Yes. PNG and TIFF can be saved with 16 bits per channel, and a linear DNG is available for further work in Lightroom, Photoshop or Capture One.'],
    ['Does it work on a phone or tablet?', 'Yes. The website works in current mobile browsers, and there is a free app for iPhone and iPad with iOS 17 or later. Very large RAW files open faster on a computer.'],
    ['Is there an offline desktop version?', 'Yes. There are free desktop apps for macOS, Windows and Linux. They are the same program and work without an internet connection.'],
    ['How does it compare to Negative Lab Pro?', 'Negative Lab Pro is a paid plugin that works inside Lightroom. Negative Converter is free and stands on its own: it needs neither Lightroom nor Photoshop. In return it is not connected to a Lightroom catalog and does not use Adobe’s RAW decoder.'],
    ['Can I batch-process a whole roll?', 'Yes. Drop the folder in. The photos are measured together so that they match, an edit can go to all of them at once, and the finished roll is exported as one ZIP or as separate files.'],
  ],
  related: ['raw-negative-converter.html', 'batch-film-negative-converter.html', 'film-orange-mask.html', 'iphone-proraw-negative-converter.html', '35mm-film-border-sprocket-holes.html', 'negative-lab-pro-alternative.html'],
};
