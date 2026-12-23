export default {
  path: 'batch-film-negative-converter.html', lang: 'en', published: '2026-05-24', picture: 'roll',
  title: 'Batch Film Negative Converter | Convert a Whole Roll Online',
  description: 'Batch convert a whole roll of film negatives in your browser. The photos are measured together so they match, one edit reaches them all, and export is one ZIP.',
  heading: 'Convert a whole roll of film at once',
  summary: 'Even color from the first frame to the last.',
  lead: 'Drop a folder of scans into Negative Converter and the whole roll is converted together. The photos match without any setting being copied, and one edit can reach all of them.',
  howTo: {
    name: 'How to batch convert a roll of film negatives',
    steps: [
      ['Drop the folder in', 'All the scans of the roll appear along the edge of the window, already converted, cropped and straightened. A second roll can follow while you work; it is added and does not replace the first.'],
      ['Look at the roll as a whole', 'Press “Whole roll” to lay the photos out like a contact sheet. Frames that differ from their neighbors stand out there, and the ones worth a second look are marked.'],
      ['Choose what an edit applies to', 'Above the controls you choose between this photo and all of them. Select a few photos and they become a third choice. Brightness, color, film type and crop all follow it.'],
      ['Export the roll', 'In the browser you receive one ZIP. The desktop app writes the files into a folder, and can continue where it stopped if it was interrupted.'],
    ],
  },
  sections: [
    ['Why a roll should be converted together', `
<p>The frames of a roll share the film, the development and usually the scanning light. The orange mask is therefore the same for all of them, and measuring it once from the whole roll is more reliable than guessing it again for every photo. A frame full of green leaves or a red wall no longer pulls its own colors off balance.</p>
<p>Exposure is different: it belongs to each photo. The converter judges every frame’s brightness on its own and then brings the roll to a common level.</p>`],
    ['Four steps', 'steps'],
    ['More than one film in the folder', `
<p>Scans of two or three rolls can go in together. The converter compares the color of the clear film and the grays of the photos, works out which of them were taken on the same film, and matches each film to itself. A photo that belongs to none of them is converted by its own measurements.</p>`],
    ['Strips scanned in one piece', `
<p>A flatbed often takes a whole strip, or several, in one scan. The converter counts the pictures on it, gives them one color balance and offers to split the scan: one press, and every picture is a photo of the roll with a crop of its own. The file itself is not changed.</p>`],
    ['When photos should not match', `
<p>Some rolls hold two seasons, or lamps and daylight on neighboring frames. Edits to “This photo” never touch the others. If a photo is wrong because the roll misled it, press “Treat each on its own” under Film.</p>
<p>To use one photo as the model, adjust it, choose “All” and press “Match their color to this photo”. Each photo keeps its own crop, film base and retouching.</p>`],
    ['Come back later', `
<p>The edits of the roll you worked on last are kept on your device. When you open the same files again, it looks the way you left it. To keep more rolls, or to go on at another computer, save the edits as a small file next to the scans.</p>`],
    ['Browser or desktop app?', `
<table><thead><tr><th></th><th>Browser</th><th>Desktop app</th></tr></thead><tbody>
<tr><td>Good for</td><td>A roll or two, on any computer</td><td>Many rolls, large RAW files</td></tr>
<tr><td>Export</td><td>One ZIP, or files one by one</td><td>Straight into a folder</td></tr>
<tr><td>Internet</td><td>Needed to open the page</td><td>Not needed</td></tr>
</tbody></table>
<p>Several photos are converted at the same time. How many depends on the memory and processor of the computer.</p>`],
  ],
  faqs: [
    ['Can Negative Converter batch convert a whole roll?', 'Yes. Drop a folder of scans in. The photos are converted together so that they match, edits can apply to all of them, and the roll is exported as one ZIP or as separate files.'],
    ['When should I use the desktop app for batch conversion?', 'Use it for many rolls or large RAW files, or when you want the files written straight into a folder. It is free and works offline.'],
    ['Can I convert several rolls at the same time?', 'Yes. Photos taken on the same film are found and matched to each other, and the films do not influence one another. Black-and-white and color photos may be mixed too.'],
    ['Do I have to copy settings from photo to photo?', 'No. Choose “All” above the controls and whatever you change goes to every photo of the roll.'],
  ],
  related: ['raw-negative-converter.html', 'film-orange-mask.html', '35mm-film-border-sprocket-holes.html'],
};
