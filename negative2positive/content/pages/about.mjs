export default {
  path: 'about.html', modified: '2026-12-28', lang: 'en', published: '2026-09-07', picture: 'app',
  title: 'About Negative Converter by NeoAnalogLab',
  description: 'Product facts, source code, privacy, licenses and support for Negative Converter by NeoAnalogLab: a free local film conversion and scan-editing application.',
  heading: 'About Negative Converter',
  summary: 'Who makes it, licenses and support.',
  lead: 'Negative Converter is a free and open-source program for converting film negatives and correcting film scans. It is published by NeoAnalogLab for people who scan film with a camera, a scanner or a phone.',
  sections: [
    ['In short', `
<dl>
<dt>Cost</dt><dd>Free. No account, no watermark, no paid version.</dd>
<dt>Runs on</dt><dd>Current browsers; macOS, Windows and Linux; iPhone and iPad with iOS 17 or later</dd>
<dt>Languages</dt><dd>English, Chinese, Japanese, French, German, Spanish, Hindi, Indonesian, Vietnamese and Thai</dd>
<dt>Your photos</dt><dd>Processed on your device and never uploaded</dd>
<dt>Source</dt><dd>MIT license, on <a href="https://github.com/lexluthor0304/NegativeConverter">GitHub</a></dd>
<dt>Publisher</dt><dd>NeoAnalogLab</dd>
</dl>`],
    ['What it does', `
<p>It converts color and black-and-white negatives, corrects slides, crops and straightens the frames, keeps a whole roll even, removes dust and exports JPEG, PNG, TIFF or linear DNG. It can photograph film through a camera on a USB cable, or with a phone. The <a href="/guide.html">guide</a> shows how to begin.</p>`],
    ['Privacy', `
<p>Photos are decoded, converted and repaired on your device. The website downloads program files and the repair model, and counts page views with Vercel Web Analytics, which does not see your photos. The <a href="/privacy.html">privacy policy</a> has the details, including the advertisements on the website and how to hide them.</p>`],
    ['Help, source and releases', `
<p>Report a problem or suggest something in <a href="https://github.com/lexluthor0304/NegativeConverter/issues">GitHub Issues</a>, or use Feedback in the app’s menu. The <a href="https://github.com/lexluthor0304/NegativeConverter/releases">release history</a> lists what changed. Apps for every system are on the <a href="/download.html">download page</a>.</p>`],
    ['Licenses', `
<p>The program is under the MIT license. The parts it includes keep their own: the <a href="/licenses/raw-decoder-notices.txt">third-party notices</a> cover the RAW decoder LibRaw (used under the CDDL-1.0, with where to obtain its source code), musl’s math functions and the LLVM OpenMP runtime. Every desktop package carries the same file, and the app’s menu links to it. There are separate notices for the <a href="/licenses/lensfun-notices.txt">Lensfun library and lens database</a> and the <a href="/licenses/png-decoder-notices.txt">PNG decoder</a>.</p>`],
    ['Limits', `
<p>A program cannot restore what a scan did not record. Film types can be misjudged, and a repaired spot shows a plausible filling, not the original. Keep your scans, and look at the results before you rely on them.</p>`],
  ],
  faqs: [
    ['Who publishes Negative Converter?', 'NeoAnalogLab, a project for analogue photography. The source code and the list of known problems are public on GitHub.'],
    ['Is Negative Converter open source?', 'Yes, under the MIT license. Included libraries, fonts and models keep their own licenses.'],
    ['Is it a Lightroom plugin?', 'No. It is a program of its own, in the browser and as an app. It does not connect to a Lightroom catalog.'],
  ],
  related: ['guide.html', 'negative-lab-pro-alternative.html', 'raw-negative-converter.html'],
};
