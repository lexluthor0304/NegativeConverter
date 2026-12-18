# 胶片縁の描画

## 参考と範囲

参考資料: [elsamuko-slide-with-sprockets.scm](https://github.com/elsamuko/gimp-elsamuko/blob/master/scripts/elsamuko-slide-with-sprockets.scm)。上流は GPL-3.0-or-later。本実装は Script-Fu のソースを取り込まず、物理的な配置とマスク合成の考え方を JavaScript の既存描画経路で実装する。

上流は写真全体を幅 35 mm のフィルムとして扱い、画像の上に穴・文字・にじみを重ねる。一方、このアプリの既存モードは写真の外に縁を追加する。写真が齿孔の奥まで広がる全幅露光と、黒い縁の追加は異なる表現。外付け縁では写真を引き伸ばしたり、存在しない周辺画像を生成したりしない。

## 描画規則

- 横長の写真でも穴を伸ばさない。24 mm の成像部の高さを基準に、縦横同じスケールで穴と 4.75 mm ピッチを配置する。縦写真は既存の回転経路を使う。
- ブランド文字・帧番号・半コマ番号はサイズを分ける。文字の各ドットを独立発光させず、一枚の被覆マスクにまとめて柔らかく描く。
- DX は隙間のない上下二段。外縁まで印字し、齿孔の外端に少し重ねる。最後に齿孔を描くので、印字が穴の中に残らない。
- 白い穴の中心は指定色を維持。細い輪郭だけをアンチエイリアスし、透明穴も部分アルファに対応する。
- 過曝は既存の任意スイッチを使用。広い低密度の光と狭い暖色の光を合成し、写真領域には触れない。
- ノイズは固定シード。再描画や色調整のたびに縁がちらつかない。
- 通常合成と高速プレビュー用の背景合成を共通化。写真領域は元の画素をそのままコピーし、背景合成ではその領域を透明にする。例外は「Natural film」(下記) の写真外周 0.2 mm 以内のゲート影だけで、背景合成ではその帯をフィルム色とアルファで返す。

## 書き出しでの合成（2026-11-23）

フルサイズの書き出しは `composeSprocketFrameAsync` で縁を合成する。同じ画素を同じ順序で描く段階（行・穴・印字）に分け、12 ms ごとにタスク境界（`scheduler.yield()`、なければ MessageChannel）で一度譲る。以前は `composeSprocketFrame` がメインスレッドの一つのタスクで全体を描き、60 MP・文字/帧番号/DX/過曝ありで 5.1 秒間ページが止まった（JPEG 書き出し 6.4 秒、縁なしは 3.0 秒で長いタスクなし）。変更後は同じ書き出しが 2.8 秒、PNG は 8.7 → 4.3 秒、50 ms を超えるタスクはない。プレビューと表示サイズの合成は従来どおり同期の `composeSprocketFrame`（同じ段階を続けて実行するだけ）。

合成そのものも、出力を 1 バイトも変えずに速くした（`sprocketFrame.test.mjs` が変更前の FNV ハッシュに固定している）：

- 片基：列だけ・行だけで決まる項（放射状の落ち込み、コマと穴の濃淡、粗いノイズの格子位置と重み）を一度だけ計算し、粗いノイズの格子ハッシュは格子の行ごとに一度。1 画素ごとの配列生成をやめた。
- 印字マスクのぼかし：空の行は加算しない（何も足さない）。タップごとに行全体を足し、各画素の加算順は従来と同じ。
- `roundedRectDistance`：角の外側以外では `Math.hypot(a, 0)` が a そのものなので平方根を省く。
- 過曝のハローと印字の粒状ノイズ：行ごとに表から求める（`smoothNoiseRows`）。

合成時間（Node、M5 Pro）：縁だけなら 9.4 MP で 216 → 68 ms、36 MP で 757 → 185 ms、60 MP で 1.2 s → 0.3 s。文字・帧番号・DX・過曝ありは 60 MP で 3.9 → 1.8〜2.0 s。印字の段階はマスクを一度に作り、合成（`compositeMarkingMask`）だけを順番に後回しにして段階実行する。この段階は途中で譲らないので、同時に合成している別のフレームと混ざらない。

## 回帰確認

`node negative2positive/src/app/sprocketFrame.test.mjs` で通常/過曝の写真画素保持、背景一致、透明穴の柔辺、文字の過剰発光防止、DX の孔内クリップ、パノラマのピッチ維持、縦写真を検証する。

`npm run test:smoke` で Studio の齿孔・文字・帧番号・DX の実クリック、プレビュー、一括処理、齿孔付き PNG 書き出しを確認する。

## Edge marking styles (2026-11-28)

The border panel's first control, **Edge marking style**, draws the rebate the
way a brand prints it: the text, its letters, the frame numbers on both edges,
the half-frame marks, the DX code, where each sits and the colour the print
takes in a positive. One dropdown; the text, colour, switches and DX fields
below it stay as fine adjustments.

- `src/analysis/edgeMarkingStyles.js`: the styles as data (positions in
  perforations along the film from the frame's main number, bands in mm in
  from the film's outer edge), the film-name → style rules, "auto".
- `src/analysis/edgeGlyphs.js`: the letters, drawn from strokes (straight strokes
  with square ends, elliptical arcs) on a box one cap height tall, as a
  function of width and stroke so a set can be narrow or wide, thin or bold.
  The sets include `grotesk` (Kodak and Ilford), `grid` (Fujifilm) and
  `monopan` (Leica). No system font is used: the same
  border must come out of Chrome, WebView2, WKWebView and WebKitGTK, in the
  preview and in the export, and be pinned by hashes.
- `src/app/sprocketFrame.js`: `paintStyledEdgeMarkings` reads a style and
  draws its elements per frame; `styledFrameSlots` gives the frames (one per
  eight perforations, numbered on from the photo's own number, or one per
  number for a film that numbers more often, `numberEvery`; a marking with
  `every`/`onNumber` is printed once every so many numbers, `words` prints
  part of the text, `pitchPerf` sets characters a fixed distance apart), and a caller
  composing several photos on one film passes `frameSlots` itself. Glyph
  masks are built inside the stepped composite (one glyph per step), so a
  60 MP export keeps its slices short (Node, M5 Pro: longest slice 24–45 ms,
  the custom border 46 ms; whole border 0.6–0.8 s).

Legibility: at a contact sheet's real size (cap heights of about 13 px) a
5 must not read as a 6. In every set the 5's left side is open between its
stem and the end of its bowl, where the 6 is closed; `edgeMarkingStyles.test.mjs`
checks it on the rasterised glyphs. Diagonal strokes that reach the cap line
or the baseline end flat there (feet of A, V, K), not round.

The `grid` 3 (2026-11-29) is drawn after the film's (Agfa Vista 200, Tony
Kemplen 2015; Delta 400, Joel Sax 2015; Fujicolor C200, Sara Joelsson 2015):
full top and bottom bars whose left ends drop and rise as short arms to a
third of the height, a straight right side, and a middle bar 0.65 as thick
from a third of the width. The earlier 3, with diagonal left terminals and a
middle bar as thick as the others, closed its counters at preview size and
read as a mirrored E. The test checks the middle bar and the upper counter at
13, 20 and 40 px, and that an 8 and a 9 stay closed on the left. Zoomed
comparisons: `glyph3_vs_*_x6.png`, at preview size
`glyph3_preview_size_Vista2015_Delta2015.png`.

Three sets since 2026-11-29 (four since the seventh pass, which splits off
`gridChrome` for Fujichrome's angular digits): `grid` (Fujifilm's own print: Fujicolor,
Fujichrome, Vista, Vision3), `harman` (the printer Harman uses for Ilford,
Kentmere, AgfaPhoto, CineStill, Acros II; `harmanSerif` adds Rollei RPX's
serifed I) and `grotesk` (Kodak, Fomapan, Fujifilm 200/400). `harman` differs
from `grid` where the film does: a footed 1 as wide as the other digits, a 3
with a full-weight middle bar and short arms, a 0 and O with small corners.
Harman's half-frame wedge is drawn stepped (five blocks falling in height, the
last a needle), its codes' "-11" at 0.72 of the digits' height. Contact
sheets, film above, ours below, six times: `glyphs_harman_x6.png`,
`glyphs_grid_fujifilm_x6.png`, `glyphs_grotesk_kodak_x6.png` (cropped by
word; where the film's row is empty or cut, that scan cuts the edge).

### Settings and compatibility

`sprocketEdge.style` is one of `auto`, `kodakColor`, `kodakBw`, `kodakSlide`,
`ilford`, `ilfordDelta`, `kentmere`, `agfaApx`, `agfaVista`, `rolleiRpx`, `bergger`, `fomapan`, `fujiColor`, `fujifilmUs`, `fujiSlide`, `fujiAcros`, `kodakVision3`,
`cineStill`, `harmanPhoenix`, `luckyShd`, `lomography`, `plain`, `custom`. A setting without it (a project, photo snapshot, history
step or interrupted batch job saved before styles) and any unknown id are
`custom`: the border drawn before, byte for byte (`sprocketFrame.test.mjs`
pins it). A new session starts on `auto`. The layout, letters and marks come
from the style at compose time; only the text, colour, DX number and switches
are stored, so a corrected style corrects old projects too. Choosing a style
puts its text, colour, DX number and switches in the controls; editing them
afterwards keeps the style.

The dropdown lists films, not styles (2026-12-02): every stock of every
style under the name on its box, grouped by brand (`EDGE_FILM_MENU`, 65 films
in 13 brands; `index.html` repeats it and `edgeStyleWiring.test.mjs` keeps
them equal), then Unbranded and Custom. A film is stored as before, as its
style and its edge text: the option's value is `style|text`
(`edgeFilmValue`, `parseEdgeFilmValue`), and choosing one puts in that
stock's text and DX number (`applyEdgeMarkingStyle(settings, style, stock)`),
from which the renderer takes the stock's own code, positions, stripes and
alternating line. A stock typed in the text field shows as its film; a text
of no stock keeps the film shown while it is of the same style, and after a
reload shows the style's first film, whose layout is what is drawn. "Auto"
names the film it draws ("Auto · Kodak Ultra Max 400"), or the style for a
film of that brand the list does not have. A new stock needs its line in
`EDGE_FILM_MENU` and its `<option>`.

**Auto** draws, per photo, the brand of the film the app knows it to be: the
film-edge read first (ignored when it is a light code on a colour negative,
which is a border drawn on a positive, as the reader itself does), then the
roll's stock. Its text is the film's edge print where a reference shows it
("KODAK GC 400" for Ultra Max, "KODAK EKTAR 100", "ILFORD HP5 PLUS",
"FUJI RDPIII"), otherwise brand and trade name in capitals; the DX code is the
number read from the film; the frame number is the one printed beside the
photo when the reader saw it. Text, colour, DX and number typed by the user
win. A film whose brand has no style, or no film at all, draws the border as
before (custom), so the panel says "Auto · no film recognised". Film presets
are not used: they name looks ("Portra Classic"), not films.

### Leica MONOPAN 50

The [Leica film specification](https://leica-camera.com/en-GB/photography/accessories/m/film/monopan-50/technical-specification)
describes this 35 mm black-and-white stock. The lettering follows
[John Gilbey’s photograph of the edge](https://amateurphotographer.com/wp-content/uploads/sites/7/2025/11/Leica_Monopan_50-That_font_looks_familiar-John_GilbeyLEAD.jpg?w=1024)
in his [December 2025 review](https://amateurphotographer.com/review/leica-monopan-50-review/).
At 177.5 px per perforation pitch the 50 px capitals are about 1.34 mm high.
The L starts 41 px before a hole. LEICA and MONOPAN 50 are separated
by 208 px, a little over four cap heights. The lettering appears white on
a positive. The photo shows only the text edge. The opposite edge uses
conventional frame and half-frame numbers as an approximation. No barcode
or batch code is simulated.

Auto accepts the stock name with or without Leica. A camera name alone
cannot select this stock. The proportional reader checks both spans at
14 px cap height or larger, using the renderer’s letter shapes in both
orientations. A cropped or blurred imprint may need manual selection.

### Second pass against the film (2026-11-29)

Every shipped style was rendered again beside its references (the
`compare/` images, now with a `_rebates` crop that cuts each rebate from the
film edge to just past the holes, reference above, rendering below) and the
sizes re-measured where a scan shows the film edge (mm from the edge, which is
2.0 mm beyond the hole row's outer edge). Changed:

| Style | Quantity | Film | Before | After |
|---|---|---|---|---|
| fujiColor | top number band (cap) | 0.31-1.75 (1.44) Pro 400H 2013; to 1.90 (≥1.41) C200 | 0.65-1.68 (1.03) | 0.30-1.78 (1.48) |
| fujiColor | top "nA" | 0.35-1.54, 0.54-1.75 | 0.65-1.68 | 0.52-1.72 |
| fujiColor | stock code | 0.73-1.68, 0.94-1.85 | 0.92-1.68 | 0.85-1.78 |
| fujiColor | DX-edge number (cap) | 0.24-1.82 (1.58), 0.14-1.65 (1.51) | 0.50-1.60 (1.10) | 0.18-1.68 (1.50) |
| fujiColor | DX-edge "nA" / arrow | 0.24-1.40 (C200) | 0.60-1.50 / 0.85-1.25 | 0.26-1.40 / 0.60-1.06 |
| kodakBw | top text and number (cap) | 1.04, 1.07 (Tri-X 2017, 2020), 0.34-1.55 | 0.42-1.58 (1.16) | 0.40-1.47 (1.07) |
| ilford, kentmere, fujiAcros | DX-edge number (cap) | 1.71, 1.75 (Delta 400 2015, RPX 2016, same printer) | 0.46-1.91 (1.45) | 0.20-1.91 (1.71), digits as wide as before (0.82 of the cap) |
| agfaApx | numbers | 0.09(cut)-1.75 (2025) | 0.40-1.86 | 0.10-1.75 |
| agfaApx | wedge / "nA" | 0.30-1.19 / 0.34-1.33 | 0.42-1.41 | 0.30-1.22 |
| cineStill | wedge / "nA" | 0.53-1.57 (800T 2025) | 0.31-1.12 | 0.56-1.48 / 0.52-1.52 |
| ilfordDelta | DX-edge digits | 1.42 and 1.27 mm wide, 0.28 apart | 0.95 of the cap | 0.80, tracking 0.16 |
| all Harman styles | wedge | stepped: five blocks of 0.32 mm falling in height, the last a needle | triangle (+ thin needle) | stepped |
| all Harman styles | "-11" of the code | 0.72 of the digits' height, same baseline (RPX "3205-11" 1.0 mm / 0.72 mm; Delta "3446-11") | full size | 0.72 |
| grid, harman | digit 3 | short arms, straight right side, open left | mirrored E at preview size | redrawn (Fujifilm's middle bar thinner, Harman's full) |
| harman | digit 1 | flag down to near the middle, a foot across the width (Delta, CineStill, Acros II, RPX) | narrow, no foot | footed, as wide as the other digits; Fujifilm's own 1 has no foot and stays narrow (X-TRA 400 2012, Vista 2019) |
| harman | 0 / O | rounded rectangles with small corners (Delta "400") | chamfer 0.24 | 0.13 |

Checked by eye on the new `_rebates` crops and left: kodakColor (Ultra Max,
Ektar), kodakSlide (E100, Elite Chrome), fujifilmUs, fujiSlide, fomapan,
kodakVision3, kentmere's "K 400". Positions along the film were compared by
eye on the same crops, not re-measured mark by mark; the differences seen are
the numbers' phase to the holes already given per style (0.1-0.45
perforation between rolls). Not measured this pass: stroke weights other than
the 3 and the Delta digits. Left because no image shows it: the heights of Kodak's and Fujifilm's
outermost print where every scan cuts the edge (Tri-X's bottom rebate, E100's
top), HP5 Plus's and Kentmere's own number heights (drawn as Harman's printer
prints them on Delta and RPX, where the edge shows), Acros II's heights (no
scan of the 14 Acros II frames found shows either film edge: Tony Webster's
2023 and 2025 rolls, Zheng's 2022 roll and Johan's 2024 roll all cut through or
just outside the text).

### Third pass: letters, strokes, DX bars (2026-11-29)

Character sheets rebuilt: every word a film prints is cut out with the same
characters of ours, aligned on the film by cross-correlation (shift printed
on each pair), film above, ours below, six times, per letter set:
`glyphs_grid_fujifilm_x6.png`, `glyphs_harman_x6.png`,
`glyphs_harmanSerif_x6.png`, `glyphs_grotesk_kodak_x6.png` (Kodak: the
Ultra Max strips DSC_8800/8798/8806, Ektar, Tri-X, E100, Elite Chrome,
Fujifilm 200/400, Fomapan). Each sheet has a `.tsv` beside it with the shift,
cap heights and stroke-to-cap ratio of each pair.

- Fujifilm's 0 and O are rounded rectangles with a tall rectangular counter,
  its 2, 6 and 9 have round bowls (Pro 400H "29", "30"; C200 "26"; X-TRA 400
  "30"); the grid set draws them so. Harman keeps the square ones.
- DX bars, compared module by module (`dx_aligned_*.png`: Vista 39-1, Delta
  400 109-8, Delta 100 109-15, film above, ours below, 24 px a module): the
  patterns agree bar for bar; the module does not. Fujifilm's printer sets
  0.444-0.460 mm modules (Superia 200, X-TRA 400, Pro 400H, two Vista rolls;
  code 13.8-14.3 mm long), Harman's 0.422-0.427 (HP5 Plus 2021 and 2026,
  Delta 400 2015), Kodak's 0.402-0.416 (Ultra Max, Fujifilm 400 made by
  Kodak). Drawn: 0.455, 0.424, 0.405.
- Decoded DX numbers drawn per stock: Superia 200 39-1 (2013, frame 15, both
  codes; the style drew the database's 24-3), Fujifilm 400 95-7 (2024, frame
  26: Kodak Ultra Max 400's number; one roll).
- Fujicolor's stock code where each stock prints it: C200 "200" at +2.01
  (it was drawn at S-200's +1.75), Pro 400H at +1.61 (drawn +1.75).
- Delta 3200's "3200": measured on the 2012 roll (Joe) that shows the whole
  line: digit pitch 1.37 mm (ours 1.38), "DELTA" 6.49 mm (6.35), gap to the
  speed 1.36 mm (1.32), "3200" 5.13 mm (5.20), gap to "PROFESSIONAL" 3.95 mm
  (4.13): within 0.04 of a perforation, so nothing changed. The earlier note
  of a 0.1-perforation difference came from the 2011 scan, which shows only
  "…00".

Stroke widths (vertical stems in mm: the film's measured on the scans, the
median over each word's stems; ours from the style, stroke times cap height).
Changed where the film differs by more than about 15 %:

| Style | Marking | Film | Ours before | Ours after |
|---|---|---|---|---|
| fujiColor | stock code, "FUJI" | 0.13-0.16, mean 0.15 (Pro 400H, C200, X-TRA 400) | 0.14 | 0.15 (fourth pass; the third drew 0.16) |
| fujiColor | top "nA" | 0.26 (Pro 400H, C200) | 0.30 | 0.26 (fourth pass; the third drew 0.24) |
| fujiColor | numbers | 0.37-0.47 | 0.36 | unchanged (within 15 % of the mean) |
| agfaVista | "200N", codes | 0.17-0.22 (2015) | 0.15 | 0.19 |
| agfaVista | DX-edge number | 0.48-0.58 (2015) | 0.37 | 0.48 |
| agfaApx | numbers | 0.37 (2025, "27", "28") | 0.26 | 0.36 |
| cineStill | DX-edge number | 0.53 (800T 2025, "8") | 0.40 | 0.51 |
| cineStill | name | 0.21 (800T, 400D) | 0.22 | unchanged |
| ilfordDelta | text | 0.22-0.26 (2012, 2017) | 0.21 | unchanged |
| kodakColor | "KODAK" / "GC 400" / number | 0.32 / 0.25 / 0.32 (DSC_8798) | 0.28 | unchanged (within 12 %) |
| fujifilmUs | "FUJI 200" / "200" | 0.26 / 0.21 (2026) | 0.20 | unchanged |
| kodakSlide (Elite Chrome) | number / text | 0.47 / 0.37 | 0.28 | not changed: one cross-processed, soft roll; E100's scans too blurred to measure |

Not settled: stroke widths on the soft or cut scans (HP5 Plus, Kentmere,
Acros II, Fomapan, Vision3, the bottom rebates of the Kodak and Delta scans,
where the bars run into the numbers). The 0.15 mm by which Kodak's text seemed
closer to the edge than its number on DSC_8798 was the measurement: the fourth
pass rectified all three Ultra Max strips from their holes and found text and
number in one band on each (see below).

### Fourth pass: photographs that show both film edges (2026-11-29)

A new set of 88 photographs (most of them strips on a light table, taken
2011-2026) shows the physical film edge where earlier scans cut it. Each strip
was rectified from its own perforations before measuring: the hole centres
are fitted to the KS grid (pitch 4.75 mm, hole 1.98 x 2.80 mm, outer hole edge
2.01 mm from the film edge, film 34.98 mm) with a polynomial along the film and
a linear term across it, which takes out perspective, lens distortion and
curl (residuals 0.01-0.2 mm, given per strip below); mirrored strips are
flipped. Heights are from the edge seen in the picture, positions along the
film in perforations from the frame number. Comparison images (film above,
ours below, aligned on the hole before the number) are named
`<style>_vs_<film>_<photographer><year>.png` with a `_rebates` crop; the
rectified strips are in `.cache/edge-styles/rect/`. Screens from the running Studio
(DSC_8800 with each touched style): `.cache/edge-styles/screens/<style>_DSC_8800_screen.png`.

| Style | Quantity | Film (rolls) | Before | After |
|---|---|---|---|---|
| kentmere | wording | "KENTMERE PAN 400" (tinklewinkle69 2026, Tony Kemplen 2026), "K 400" (Meredith 2020, de Jong 2024, two 2025 rolls), "K 100" (three rolls 2024-2026), "KENTMERE PAN 200" (three rolls 2025-2026) | "K 400" only | four stocks; "KENTMERE PAN 400" the default (the newest rolls; reverted to "K 400" in the sixth pass) |
| kentmere | "K nnn" letters | K 100 2025: K 1.08 mm, digits 1.10 at 1.34 mm, 1.32 mm after the K, cap 1.27 (0.58-1.85) | K-gap 0.7 mm, digit gap 0.44, cap 1.25 (0.66-1.91) | as measured |
| kentmere | "KENTMERE PAN" letters | cap 1.47 (0.40-1.90; PAN 400 0.40-1.85), letters 1.17 mm at 1.37-1.38, 1.2 mm between words | none | cap 1.46, as measured |
| kentmere | emulsion code | after 8, 11, 14, 17, 20, 26 (six rolls), not after 13, 24, 25: n mod 3 = 2, 3.4-3.6 perforations on | not drawn | drawn, "5598-11" (K 100), "3956-12" (PAN 200), "4552-11" (K 400) |
| ilford | text | cap 1.45, 0.33-1.78 (HP5 Plus 2021) and 0.40-1.86 (FP4 Plus 2026), letters 1.0-1.17 mm at 1.38, 1.36 mm word gaps, "ILFORD HP5 PLUS" 19.17 mm, stems 0.14-0.21 | cap 1.25 (0.66-1.91), stroke 0.21 mm | 0.38-1.83, stroke 0.17 mm, 19.16 mm |
| ilford | DX-edge number | 0.17-1.65 (2021), 0.12-1.74 (2026), stems about 0.3 | 0.20-1.91, 0.38 mm | 0.15-1.71, 0.30 mm |
| ilford | emulsion code | after 35 (2021), 26 (2026); none after 36 (2021), 6 and 7 (FP4 2026) | every frame | n mod 3 = 2 |
| fujiAcros | text | 0.47-1.75 (Rizla5468 2026), 0.55-1.85 (zonder696 2026) | 0.66-1.91 | 0.51-1.80 |
| fujiAcros | number / "nA" | 0.04-1.75 on both / about 0.45-1.4 | 0.20-1.91 / 0.68-1.68 | 0.04-1.75 / 0.45-1.40 |
| fujiAcros | emulsion code | after 8 (2022), 35 (2026), 00 (2026, "…-12") | after n mod 24 = 8 (RPX's rule; 35 contradicts it) | n mod 3 = 2 |
| agfaVista | "400N" | "400N" every frame, roll code after n mod 4 = 2 ("H70" 2017 on 2, 6, 10; "H74" 2022 on 6), "CH25" after 0, 4, 8, 12, the roll length after 3, 7, 11 (rpavich 2017, a whole roll; Mark Cassino 2022) | not drawn | a stock of the style |
| harmanPhoenix | new style | Phoenix 200: Valentín Sama 2025, TankCoffee 2026; Phoenix II: Sama 2025, Ray Duffill 2026 | not drawn | drawn (below) |
| harman sets | digit 1 | stem at the middle, a short flag down to 0.3 of the height, a foot (K 100 2025, Delta 400 2015, "-11" 2017) | flag to 0.42, stem at 0.55 | as on the film |
| fujiColor | "FUJI", stock code / top "nA" strokes | 0.13-0.16 (mean 0.15) / 0.26 mm | 0.16 / 0.24 | 0.15 / 0.26 |

Harman's emulsion code is now one rule on every film it prints that was seen
with frame numbers: after the numbers that leave 2 over three, about 3.5
perforations on. It is what Delta does (its "ILFORD" and code two numbers
after the line) and holds on Kentmere, Phoenix, Ilford Plus and Acros II.
Rollei RPX keeps its own rule (after 8 and 32, but not after 20 on one 2015
roll, which n mod 3 = 2 would draw), AgfaPhoto APX its parity rule, CineStill
its code on every frame: none of the three was re-checked here.

Checked and not changed:

- Kodak's text band (A3). On the three Ultra Max strips rectified at 40 px/mm
  (residual 0.004 mm) text and number share one band: DSC_8800 text
  0.39-1.59, number 0.39-1.56; DSC_8798 0.46-1.66 and 0.46-1.61; DSC_8806
  0.41-1.61 and 0.41-1.59 mm (drawn 0.42-1.58 for both). The earlier 0.15 mm
  on DSC_8798 came from measuring on the unrectified frame. Portra 160 (Sara
  Joelsson 2015) and Gold 200 (Johan 2021) cut the film's top edge, so their
  heights are not measured; their wordings sit 1.83 and 1.88 perforations
  after the number (drawn 1.78). Both now appear on the Kodak character sheet
  (`glyphs_grotesk_kodak_x6.png`; P, R, T, B and "-7" were missing). On the
  Portra roll "KODAK PORTRA 160" looks 5-10 % shorter than drawn; one roll,
  with the top of the letters cut: not changed.
- Fujifilm's round digits at preview size: 2, 6, 9 and 0 read as such next
  to the film at about 25 px cap (`glyphs_grid_round_digits_preview_size_x2.png`);
  a test checks them at 13, 22 and 40 px (6 open at the upper right where 8
  is closed, 9 open at the lower left, 2 open on the left, 0 open).
- Delta 100's DX: 109-15 again on a 2022 roll (Revolutionary-Pen852; frames
  18A to 21A decode in sequence), the third roll. Delta 3200's 108-10 still
  rests on one roll: the 2024 strips beside a ruler are about 7 px/mm, too
  small for 0.42 mm modules, and the 2012 and 2020 photographs were not
  decoded.
- Phoenix 200 decodes 105-1 on both rolls (frames 3, 3A and 4).

Where the rolls disagree, and what is drawn:

- Kentmere's "KENTMERE PAN" name starts at a hole's left edge on every roll,
  the hole before the number's on three: 1.37 (PAN 400, Tony Kemplen 2026,
  frames 24-26), 1.40 (PAN 400, Dave Whenham 2025, Flickr 54976254013, found
  in the fifth pass) and 1.60 (PAN 200, florian-sdr 2025) perforations before
  the number. Drawn at 1.38, the two PAN 400 rolls. The fourth roll
  (tinklewinkle69 2026) starts it two holes earlier, 3.7 before the number:
  an outlier, not followed, so `kentmere_vs_Pan400_tinklewinkle2026.png` shows
  the name 2.3 perforations later than that film.
  `kentmere_vs_Pan400_DaveWhenham2025.png` shows the drawn place on a roll
  that agrees. That roll also prints an emulsion code after 20 ("4011…", cut
  and too small to read); no KENTMERE PAN 400 code is drawn until one is read. Which of the two Kentmere 400 prints is current is settled
  only by date: the two newest rolls (2026) print "KENTMERE PAN 400", 2025
  rolls and a 2026 lith print still "K 400".
- Vista 400's "CH25" and its stripes rest on the 2017 roll (Cassino's frames
  show no number that leaves 0 over 4, and its exposure covers the rebate):
  Superia X-TRA 400's stripes are drawn, the red band from the hole before
  the number. The DX number is the database's (628 = 39-4, shared with
  Superia 400): neither roll's bars could be read (the 2017 contact print is
  14 px/mm).
- Acros II heights come from two 2026 photographs of low contrast (one a
  photograph of a screen); the values agree within 0.1 mm, finer than that
  is not claimed.

Still out after this pass, and what each lacks:

- Lomography Color Negative: the 2013 (100-2), 2014 (400-3) and 2025 (100-2
  on a roll labelled 400) photographs still disagree; needs rolls whose stock
  the rebate itself confirms.
- Kodak Elite Chrome EB-3 and EBX: one photographer each again (aprilpo 2012,
  tomhusa 2021); ED-3: none.
- RPX 25 (Howard Sandler 2026, "ROLLEI RPX 25" and "4 9 8" set wide, a blue
  contact print): one roll. The 2011 "RPX 400 GERMANY" print (Francesco
  Moscato) is older than every "ROLLEI RPX 400" roll drawn (2015-2023) and is
  recorded as superseded.
- One photograph each, so not drawn: Astia ("FUJI RA", 2011), Velvia 50
  (2026), Velvia 100 ("FUJI RVP100", 2026), Centuria (2018, the name outside
  the picture), ProImage 100 ("KODAK PRO 100", 2025), Kodak P3200 (2024, a
  fragment), Adox CHS, Color Mission, HR-50 and Silvermax, ORWO N74 and
  Wolfen NC500, Ferrania P30 (2017, the early Alpha), Shanghai GP3 (2023),
  Lucky Color (2026), CineStill 50D (one roll with Kodak's 5203 KeyKode, the
  Vision3 print), Fomapan 200 (2026, no name in the picture), SFX 200 (2010).
- Two rolls, read but not measured this pass (the next candidates): Pan F
  Plus (2009, 2024), XP2 Super (2009, 2026), Ortho Plus (two 2026 rolls),
  Bergger Pancro 400 (2022, 2024, "BERGGER Pancro400"), CineStill BwXX (2025,
  2026, a "KE 30" cine sequence). Kodak Ektar (Jankymeister 2024, two rolls
  compared) agrees with what is drawn; Gold 200 reads "GB 200-7" on Johan's
  2021 roll (checked; the collection's report lists two more rolls). The 1992 Gold prints
  ("GOLD 200-2"/"KODAK 5096", "KODAK 200-4") are older prints, not drawn.

### Fifth pass: Harman's number weight and letter corners (2026-11-29)

The sharpest Harman numbers seen, Valentín Sama's Phoenix 200 and Phoenix II
strips (2025) rectified again at 50 px/mm (residual 0.02-0.04 mm), set
against ours one digit at a time, film above, ours below, on the same mm scale
and aligned on the film's left ink: `glyph_harman_digit<n>_vs_<film>_x6.png`
(2-5 Phoenix 200, 6-9 Phoenix II, 1 and 2 HP5 Plus 2025, tistatos), letters
`glyph_harman_letter<L>_vs_HP5Plus_carameiised2021_x6.png` (L, O, D, U, S) and
`glyph_harmanSerif_letter<L>_vs_Phoenix200_Sama2025_x6.png` (O, A, R).

| What | Film | Before | After |
|---|---|---|---|
| Phoenix number band | 0.10-1.81 (Phoenix 200, Sama), 0.04-1.75 (TankCoffee), 0.02-1.76 (Phoenix II): cap 1.71 | 0.15-1.65 (cap 1.50, 12 % short) | 0.08-1.78 |
| Phoenix number stroke | stems about 0.32 mm, a fifth of the 1.40 mm width | 0.375 mm | 0.32 mm |
| Ilford number band | 0.12-1.74 (FP4 Plus 2026), 0.05-1.82 (HP5 Plus 2025) | 0.15-1.71 | 0.12-1.76 |
| Harman 3 | arms to a fifth of the height, counters open on the left, the middle bar from 0.38 of the width, round corners | arms to a quarter plus the stroke, square-cut corners: counters closed to slits, read as a boxed 3 | as on the film |
| Harman 2, 5, 6, 9 | small round corners; the 2's right side down to the middle before it turns | 45-degree cuts, the 2 turning at 0.42 | round corners, the 2 at 0.46; the 5's top-left corner stays square |
| Harman 7 | no arm on the left, upright from below the middle | a short left arm, one diagonal to the foot | as on the film |
| Harman 8 | the upper bowl narrower than the lower | equal bowls | the upper bowl inset 0.07 of the width each side |
| Harman U | flat bottom, small corners (HP5 Plus "PLUS") | large chamfers, read as a V ("PLVS") | round corners of 0.1 of the cap |
| Harman D, S | small round corners, the S's ends turning in short | large chamfers, the S's ends as diagonal flicks | as on the film |
| Harman A | shoulders cut (Phoenix "HARMAN") | a chamfer whose ends stood above the bar ("Ă") | round shoulders of 0.22 |
| Harman C, G, J | not seen sharp on film | large chamfers | drawn with the U's and S's corners (the same printer); not checked against a film letter |

The 4 matched already. No 0 at the number weight was sharp enough to compare
(none on the Phoenix strips); it keeps Delta 400's rounded rectangle. The 1 keeps the K 100 shape:
the HP5 2025 "1" is blurred by the strip's curl and is not sharper evidence.
Other Harman styles' number strokes (Delta, Kentmere, APX, CineStill, RPX,
Acros II) come from their own scans and were not changed; their numbers take
the new shapes. The corners are drawn as quarter arcs (`roundPath` in
`edgeGlyphs.js`), the grid set keeps its 45-degree cuts.

Tools (`scripts/edge-film/`, Python 3 with numpy, OpenCV and Pillow; read
the photographs where they are, write nothing into the repository):
`rect.py` rectifies one strip from four approximate hole centres (or film
corners) and its detected holes, with a `.json` of the hole columns;
`grid.py` draws a labelled pixel grid to read those points; `rv.py` shows a
rebate with a mm grid; `box.py` and `segs.py` measure the print in a box
(extent in mm from the film edge and in perforations past a hole, stems,
letter columns); `tile.py` (with `glyph.mjs`) sets a film character above
ours on the same mm scale.

### Sixth pass: HP5 Plus and Kentmere 400 on 24 more rolls (2026-11-29)

A further set (`codex-refs4/`: 12 HP5 Plus rolls 2021-2026, 12 Kentmere 400
rolls 2014-2026, each from another photographer) plus Flickr rolls found
while checking (Dave Whenham 2025, Brian Crawford 2026, Sea Wal 2026). Strips
rectified from their holes as before; the stantheman1976 scan (189 px/mm
along the film, 179 across: the photograph is not square-pixelled) was
measured directly in pixels.

**HP5 Plus frame-number edge** (mm; stems are horizontal runs in the middle
rows, so they read high on blurred scans):

| Roll | Whole digits: height / width / stem | Half digits: height / width / stem | Wedge | Code: place after the number / top from the edge |
|---|---|---|---|---|
| stantheman1976 2023 (189 px/mm) | ≥1.72 (cut) / 1.39 / 0.33 | 1.02-1.07 / 0.86 / 0.22 | 1.54 x 0.92-0.97 | after 11, +3.51 / 0.64 |
| Jay Smith 2025 (27 px/mm) | 1.67-1.70 (0.08-1.78) / 1.40-1.43 / 0.43-0.47 (blur) | - | - | after 2, +3.45 / 0.68 |
| Dante Candal 2026 (40 px/mm) | 1.70 (0.05-1.75) / 1.40-1.43 / 0.45 (blur) | - | - | after 2, +3.6 / - |
| Ours before | 1.64 (0.12-1.76) / 1.35 / 0.31 | 1.00 / 0.95 / 0.20 | 1.6 x 0.88 | +3.66 / 0.95 |
| Ours after | unchanged | 1.00 / 0.86 / 0.20 | unchanged | +3.55 / 0.66 |

The numbers are not heavier than the film's: the sharpest roll's stems are
0.33 and 0.22 mm against our 0.31 and 0.20; the carameIised phone photograph
made the film look lighter. Changed: the half-frame digits' width (0.95 to
0.86 mm, 10 % over), the code's place (3.45-3.66 on four rolls, drawn 3.55)
and its height (its top 0.64-0.68 mm from the edge on two rolls, drawn 0.95:
the code is as tall as the name's lower part, cap about 1.1 mm). The code
after the numbers that leave 2 over three holds on all three new rolls
(after 11, 2, 2). The name: 19.18 mm long on Dante Candal's roll (ours
19.16), 1.29-1.40 perforations before the number (drawn 1.27), band
0.22-1.71 on stantheman's (ours 0.38-1.83; the other rolls 0.33-1.86): not
changed. DX: see the next section.

**Kentmere 400: every roll seen, by date** (wedge = "►" before the half-frame number):

| Best date | Photographer | Wording | Code | Half-frame numbers |
|---|---|---|---|---|
| 2014-09 | Barnaby Nutt | K 400 | 2061 (no suffix) | wedge, smaller A |
| 2019-10 | Nicholas Middleton | K 400 | 4404-11 | wedge (REPORT; not re-checked) |
| 2020 | Meredith Wilson | K 400 | - | wedge |
| by 2021-01 | Sroyon | K 400 | 4008-11 | wedge (REPORT) |
| by 2023-04 | overcasteight | K 400 | 5415-12 | wedge (REPORT) |
| ~2023-05 | Zocalo_Photo | K 400 | 5432-12 | wedge (REPORT) |
| by 2023-12 | georgeforday | K 400 | - | wedge (REPORT) |
| 2024 | Jan de Jong | K 400 | 5601… | wedge |
| by 2025-02 | conpark | K 400 | - | **plain A, as tall as the number** |
| by 2025-03 | bugboii | K 400 | 5922-12 | wedge |
| 2025 | Suspicious_Jury4452 | K 400 | - | wedge |
| 2025 | CromulentEmbiggensJG | K 400 | 3884-12 (small) | wedge |
| by 2025-07 | Unbuiltbread | K 400 | - | **plain A, as tall as the number** |
| 2025-12 | Dave Whenham | KENTMERE PAN 400 | 4011… | wedge |
| 2026 | tinklewinkle69 | KENTMERE PAN 400 | - | wedge |
| 2026 | Tony Kemplen | KENTMERE PAN 400 | - | wedge |
| 2026-04 | Brian Crawford | K 400 | 5736-12 | not in the picture |
| by 2026-08 | florian-sdr | K 400 | - | **plain A** |
| by 2026-08 | Ōsaki | KENTMERE PAN 400 | 4715-12 | cut |
| by 2026-11 | cheshyrski Andre | K 400 | 5815-12 | wedge |

Nothing separates the two wordings: both run in 2025 and 2026, both carry
"-12" codes, the PAN codes (4011, 4715) fall among the K 400 ones of the
same years, and both print the wedge. 16 of 20 rolls print "K 400", up to
November 2026, so the long name has not taken over: **"K 400" is the
default again** (films named Kentmere 400 or Pan 400 draw it), "KENTMERE PAN
400" stays a stock. The fourth pass set the long name as default on the two
rolls then newest; the dates of the wider set do not support it.

The plain half-frame numbers (no wedge, the A as tall as the whole number)
are verified on three K 400 rolls (conpark 2025, Unbuiltbread 2025,
florian-sdr 2026), but five other K 400 and PAN 400 rolls of the same years
print the wedge (bugboii, Suspicious_Jury4452, CromulentEmbiggensJG and
Whenham 2025, cheshyrski Andre 2026, besides the 2026 PAN 400 rolls). It
does not replace the wedge design and nothing in the wording or codes tells
the plain rolls apart (only one shows a code at all), so it is not drawn and
the wedge design is not recorded as superseded. A plain-A K 400 stock would
need a sign on the film that separates those rolls.

K 400 re-measured on Nutt 2014 (40 px/mm, residual 0.01 mm): numbers
0.07-1.82 mm, digits 1.38-1.43 wide, stems 0.33-0.35 (drawn before 0.20-1.91,
stem 0.38; now 0.08-1.80, stem 0.33); "K 400" 0.38-1.80 (drawn 0.58-1.85, now
0.42-1.80), 1.43 and 1.47 perforations before the numbers 12 and 13 (with
Meredith 1.31 and de Jong 1.39: drawn 1.40, was 1.35); the code (2061) 3.56
perforations after 11, the n mod 3 = 2 rule again. Its half-frame digits sit
0.50-1.52 mm from the edge against our 0.68-1.68: one roll, not changed.
Comparisons: `kentmere_vs_K400_BarnabyNutt2014.png`,
`kentmere_vs_K400_bugboii2025.png`, `ilford_vs_HP5Plus_JaySmith2025.png`,
`ilford_vs_HP5Plus_DanteCandal2026.png` (each with `_rebates`); tiles
`glyph_kentmere_{digits,halfdigits,name}_vs_K400_BarnabyNutt2014_x6.png`,
`glyph_ilford_digits_vs_HP5Plus_{DanteCandal2026,JaySmith2025}_x6.png`.

### HP5 Plus and FP4 Plus DX bars, decoded (2026-11-29)

Our bars between the number and "nA" looked like a denser pattern than the
film's. Decoded on the film (clock track inner, data track outer, both on the
film and in ours) and compared module by module (`dx_aligned_HP5Plus_109-9_frame2_DanteCandal2026.png`,
`…_frame2A_DanteCandal2026.png`, `…_frame2_JaySmith2025.png`,
`…_frame12_stantheman2023.png`, `dx_aligned_FP4Plus_109-12_frame7_lrochfort2026.png`;
film above, ours below, 24 px a module):

| Roll | Frame | Decoded | Module | Code start |
|---|---|---|---|---|
| HP5 Plus, stantheman1976 2023 | 12 | 109-9, frame 12, A 0 | 0.415 mm | - |
| HP5 Plus, Jay Smith 2025 | 2 / 2A | 109-9, frame 2, A 0 / frame 2 A 1 | 0.414 | 1.34 p past the number's hole; 2A 3.96 p later |
| HP5 Plus, Dante Candal 2026 | 2 / 2A / 3 | 109-9, frames 2, 2 A, 3 (parity agreeing) | 0.415-0.417 | 1.33 p past the hole; 2A 3.99 p later |
| FP4 Plus, lrochfort 2026 | 7 | 109-12, frame 7, A 0 | 0.43 (soft) | - |

The `ilford` style already drew the same bits (109-9, the frame number and A
flag of each code, the same clock and parity: our bars decode identically).
The difference was the bar width: the style drew each bar 0.9 of a module, so
neighbouring "on" modules stood apart as thin bars, where the film runs them
together into blocks. Changed: bars a full module wide (as Delta and Kodak),
the module 0.415 mm (three sharp rolls; 0.424 came from blurred scans and
stays for Delta, measured on its own roll), the half-frame code 3.98
perforations after the frame's (4.10 drawn), and FP4 Plus's own number,
109-12 (one roll, the DX database's 1756 agreeing; it drew HP5's 109-9).
The frame code's start, 1.33-1.34 perforations past the number's hole on two
rolls, is 0.08 perforation later than drawn (1.25), within the spread of the
numbers' own phase (0.41 on the 2021/2026 rolls, 0.55 on these): not changed.
Kentmere prints no bars (none drawn); Phoenix's decoded 105-1 / 105-3 are
drawn with their own 0.43 mm module.

### Seventh pass: Ilford Pan F / XP2 / Ortho, Velvia, Elite Chrome, Bergger (2026-11-29)

Measured on the rolls of `codex-refs3/` (two per stock) and of
`codex-refs5/` (2026-11-29, up to six new rolls per stock), each strip
rectified from its own holes (residuals 0.005-0.10 mm). Rolls are counted by
photographer; dates are those of the photograph (taken or posted). Comparison
images (film above, ours below, aligned on the hole before the number; each
with `_rebates`) in `.cache/edge-styles/compare/`:
`ilford_PanF_vs_PanFPlus_theradRussian2024`,
`ilford_XP2_vs_XP2Super_MichaelKhan2023`,
`ilford_Ortho_vs_OrthoPlus_mndcee2026_frames1-2` and `_frames7-8`,
`fujiSlide_RVP50_vs_Velvia50_dy2011`,
`fujiSlide_RVP100_vs_Velvia100_BillyAtmowidjaja2015`,
`kodakSlide_EBX_vs_EBX_MarcusButler2010`,
`bergger_vs_Pancro400_TropicalPunch2024`; DX module by module:
`dx_aligned_PanFPlus_109-13_frame7_theradRussian2024.png`. The Studio with
Bergger on DSC_8800: `.cache/edge-styles/screens/bergger_DSC_8800_screen.png`.

**New stocks and the new style**

| Style / stock | Rolls | Measured | Drawn |
|---|---|---|---|
| `ilford` "ILFORD PAN F PLUS" | Melissa Alicia 2009 (contact sheet), Jason Miller 2019 (print), theradRussian3 2024 (light table) | name 1.26 (2019) and 1.40 (2024) perforations before the number; code "3879-11" 3.62 after 11 (2019), none after 6 and 7 (2024); DX 109-13 on 2009 frame 1 and 2024 frame 7 (frame, A flag, parity agreeing); numbers 0.49 and 0.60 of a pitch past a hole | HP5 Plus's places, DX 109-13, code 3879-11 |
| `ilford` "ILFORD XP2 SUPER" | kelly onassis 2009 (contact sheet, frames 0-25), Mel Buckpitt 2020, Michael Khan 2023 | name 1.38-1.39 before the number on all three; code "1416" 3.44 after 5 (2009), "4151-11" 3.50 after 2 (2020); DX 110-4 on 2009 frames 5-8 and 2023 frames 3, 3A | name at -1.38, DX 110-4, codes 4151-11 / 1416 (one per roll) |
| `ilford` "ILFORD ORTHO PLUS" | mndcee 2026 (two strips), Strindberg 2026 | no DX code on either; name (22.3 mm) 1.55 / 1.59 before 2 and 8, code 1.4 mm after it at 3.44 ("4034-12" after 2 and 8, none after 1 and 7); Strindberg: same wording, "4759-11" 1.38 mm after the name | name at -1.57, code at 3.44, no bars, codes 4034-12 / 4759-11 |
| `fujiSlide` "FUJI RVP50" | Karen Francisco 2011, dy 2011 (golfpunkgirl 2010 prints the older "FUJI RVP") | Provia's layout: name 3.23 after the number, "36", outlined arrow, "nA"; numbers 0.10 and 0.12 of a pitch past a hole | numbers at 0.10 (`anchorByStock`); name every frame |
| `fujiSlide` "FUJI RVP100" | matt gilley 2007, shoegazer 2007, Billy Atmowidjaja 2015, nathand1204 2026 | name 3.0-3.2 after the number; numbers 0.07, 0.11 (and 0.26, blurred) past a hole | as Velvia 50 |
| `kodakSlide` "KODAK EBX" | Marcus Butler 2010, sobetion 2012, Josh Chen 2012, hodachrome 2012 | code after every frame, 1.76 after the number; "KODAK" stems 0.38 mm, bars 0.26 mm on a 1.19 mm cap (2010, 53 px/mm); numbers 0.12 of a pitch past a hole | Ektachrome's places, strokes 0.30 of the cap |
| `kodakSlide` "KODAK ED-3" | Darlene 2007, No Stone Unturned 2017 (both small) | code after every frame | as EBX |
| `kodakSlide` "KODAK EB-3" | Ben Joyce 2018, Red Kiwi 2012, Daz 2012 (new), benbenbenbenben, aprilpo | code after every frame, as heavy as EBX | strokes 0.30 (were 0.24; 0.27 / 0.28 since the eighth pass) |
| `bergger` (new) | TropicalPunch 2024, Stefano 2017 (measured); rrrrrrddt 2022, Chuck Baker 2020 (read) | see below | see below |

Bergger Pancro 400 is printed in Harman's layout with its own name font:

| Marking | TropicalPunch 2024 | Stefano 2017 | Drawn |
|---|---|---|---|
| "BERGGER" start | 1.38 perforations before the number | 1.33 | -1.36 |
| "Pancro400" start | 0.85 after | 0.89 | 0.87 |
| letter pitch | 1.36 mm, letters 0.9-1.1 mm wide, lower case as wide as the capitals | 1.36 | fixed pitch 0.2863 perforation |
| capitals / lower case | 0.35-1.75 mm from the edge, x-height 0.97 mm (0.70), stems 0.20-0.27 | - | grotesk with new a, c, n, o, r, stroke 0.17 |
| code | "4013-12" at 3.63, after 26 and 20 | "4008" at 3.66, after 17 and 20 (Chuck Baker 2020 also "4008") | 3.64, n mod 3 = 2, one per roll |
| numbers | round, 0.05-1.70 mm, digits 1.37-1.40 wide, stems 0.40, bars 0.25; 0.33 of a pitch past a hole | - | grotesk, stroke 0.2, anchor 1.33 |
| wedge / "nA" | 1.53 mm long at 3.83, 0.38-1.25 mm / at 4.21, 0.35-1.35 mm, Harman's square digits | at 3.97 (with the wedge) | Harman's wedge and digits |

Inferred, not measured: the shapes of Bergger's B, E, R, G and P (drawn
with the grotesk capitals at Bergger's weight), its 1, 3, 5, 8, 9 (no frame
with them seen sharp); the stepped wedge (the scans are too soft to see the
steps; Harman prints it stepped on every sharp roll).

**Letters**

- Fujichrome's digits keep 45-degree cuts where Fujicolor's 2, 6 and 9 are
  round (Velvia 50 "20", "21", "22" of 2011, Velvia 100 "36" of 2015, Provia
  "9" of 2009): a new set, `gridChrome`, draws `fujiSlide`. Its number strokes
  measure 0.19-0.21 of the cap across and 0.25-0.28 down on two Velvia rolls:
  drawn 0.24 (was 0.28, which closed the 6's and 9's bowls at preview size).
  Provia's own strokes were not re-measured.
- The grid set's A: the cut of its shoulders was 0.3 of the cap whatever the
  width, so at the number weight the top bar shrank to nothing and two square
  stroke ends stood above it (a horned "Ă" in "21A", "9A", Fujicolor's and
  Vista's "nA"). The cut is now at most a quarter of the inner width: a flat
  top, as on every film printed by Fujifilm.

**DX numbers confirmed on a second roll** (decoded on the bars, frame number,
A flag and parity agreeing with the printed frame):

| Stock | New roll | Decoded | Drawn |
|---|---|---|---|
| Delta 3200 | Jay Versluis 2010, frame 27 | 108-10 | 108-10 (now two rolls) |
| FP4 Plus | fitzhughfella 2009, frame 13 | 109-12 | 109-12 (two rolls) |
| Vista plus 400 | Joseph Hix 2016, frame 6A | 39-4 | 39-4 (the database's number; now read on film) |
| Fujifilm 200 | SennaLuna 2026, frame 3A only | 96-14 (one code; the frame-4 code does not fit) | 8-1 (the database's FUJICOLOR 200), not changed: one code of one roll |

Not decodable from the images found: Superia 200 (Rolf F. 2009, 9 px a
module), Phoenix II (Mark O'Brien 2025, a sleeve photographed at 13 px/mm),
Delta 3200 (Rob Salmon 2008, the crop cuts the outer track), Fujifilm 400
(Dave Palumbo 2023; not tried).

**Codes, one per roll.** Where real rolls print different codes for one stock,
`codes` lists them, newest first; `edgeStyleCode(style, text, rollSeed)`
picks one per roll from the roll's name and date (FNV-1a), the first when no
roll is named, so the pinned frames are unchanged. Listed: Agfa Vista 200
C80 / C63, Vista 400 H74 / H70 / H72 (Hix 2016, read here), XP2 Super, Ortho
Plus, Bergger. Kentmere's and HP5 Plus's codes stay single: the other codes
in the sixth pass's table were read by the collection's report and not
re-checked on the images here.

**Still differing from the film**

- Velvia's emulsion line ("RVP50-5…" after 22 on dy's roll, "RV…" after 22 on
  shoegazer's) is not drawn: Karen Francisco's roll prints "FUJI RVP50" after
  20 and 21, Billy Atmowidjaja's "FUJI RVP…" after 36, so it follows no parity,
  and no image shows its digits.
- Elite Chrome's number phase is the roll's, not the style's: the top number
  sits 0.12 (EBX, Marcus Butler 2010), 0.43 (EBX, Josh Chen 2012), about 0.46
  (EB-3, Red Kiwi 2012), about 0.62 (EBX, hodachrome 2012) and 0.81 (EB-3, Ben
  Joyce 2018) of a pitch past a hole (the last three on bright skies, read on
  the rectified strips by eye). The drawn 0.35 (Ektachrome E100) lies inside
  that spread, so the quarter perforation by which
  `kodakSlide_EBX_vs_EBX_MarcusButler2010` sits later than the film is that
  roll; not changed. The small manufacturing dots in "KO.DAK" are not drawn
  (as for Kodak colour negative).
- Kodak Pro Image 100 ("KODAK PRO 100") and T-Max P3200 ("KODAK
  P3200TMZ") are stocks of kodakColor and kodakBw; compared in the eighth
  pass.
- Ortho Plus's place rests on one roll measured (two strips); Strindberg's
  2026 roll is bent across the film and agrees on the wording and the
  name-to-code gap only.
- Pan F Plus's and XP2 Super's number phases (0.49-0.60) are later than
  HP5 Plus's drawn 0.41, within the spread HP5 Plus rolls show (0.41-0.55).

### Eighth pass: Rollei Retro and Superpan (2026-11-29)

Rollei's films that Harman does not make print another layout from RPX 100
and 400, and since about 2020 one shared by three stocks. Measured on strips
rectified from their own holes (residuals 0.006-0.012 mm). Comparisons in
`.cache/edge-styles/compare/`: `rolleiRetro_vs_Retro400S_TonyKemplen2023_strip1`
to `_strip4` (four consecutive strips of one roll, frames 2A-10, film above,
ours below, aligned on the hole before the number; each with `_rebates`) and
`rolleiRetro_vs_Superpan200_DaveWhenham2022`.

**New style `rolleiRetro`** (label "Rollei Retro / Superpan")

| Stock | Rolls (photographer, date) | Read on the film |
|---|---|---|
| "ROLLEI RETRO 400S" | Tony Kemplen 2023 (measured), Jim Hair 2026 (contact sheet, 6 px/mm), Jack Landau 2024 (letters clipped) | codes 3526, 8054, 5052 |
| "ROLLEI SUPERPAN 200" | Dave Whenham 2022 (measured), Jean-Marc Célinan 2023 (name only), Ian Simpson 2025 (lower halves of the letters) | code 5021 |
| "ROLLEI RPX 25" | Howard Sandler 2026 (cyanotype, about 11 px/mm), Gerardo Bonomo 2020 ("…5 1 1  ROLLEI", the rest outside the print) | code 1498 (the 1 faint) |

| Marking | Measured | Drawn |
|---|---|---|
| name | 0.27-1.80 mm from the edge (cap 1.5), a plain grotesk, 20.8 mm long ("ROLLEI RETRO 400S"), stems 0.30 | grotesk, stroke 0.17, letters 0.9 wide |
| name rhythm | every 14.00 perforations (Kemplen: four strips over 56 perforations agree to 0.05; Hair, Sandler about 14), so not locked to the frames: the name moves 2 perforations back every frame | `cyclePerf: 14`, the phase of Kemplen's roll |
| code | every second name (Hair 2026 shows name, name, code; Kemplen's strip 2 has none where a 14-perforation code would be), digits 4.55 mm apart left edge to left edge (not the hole pitch), 0.24-1.78 mm, 5.15 perforations before a name (Superpan 4.99, RPX 25 about 5.5) | `cyclePerf: 28`, `pitchPerf: 0.958`, one code per roll |
| number | 0.43-1.86 mm, 0.70-0.83 of a pitch past a hole; printed fainter than the rest | anchor 1.78; the faintness not drawn |
| triangle | solid, 1.45 mm long, 0.70-1.66 mm, 3.36 perforations after the number (Superpan 3.32-3.38) | as measured |
| "nA" | 0.67-1.65 mm, 3.86 after the number (both rolls) | as measured |
| DX code | none | none |

The name's place to the numbers is the roll's (it drifts by 2 perforations a
frame), so the Superpan comparison shows its name elsewhere than the film's;
its letters are checked on the Kemplen strips, where the phase is that roll's.
No comparison for RPX 25: the cyanotype's holes are too faint to rectify from,
so its wording, rhythm (14 perforations) and code-to-name gap are read on the
picture by eye.

**Kodak Ektar 100, ColorPlus 200, Pro Image 100 and T-Max P3200 re-checked**
(rolls of `codex-refs5/`, rectified; comparisons
`kodakColor_vs_Ektar100_DavidStoessel2015`,
`kodakColor_vs_ColorPlus200_Mabbom2010`,
`kodakColor_vs_ProImage100_yorgolee2020`,
`kodakBw_vs_P3200TMZ_chrodo7_2022`, each with `_rebates`)

| Stock | Rolls | Found | Changed |
|---|---|---|---|
| Ektar 100 | David Stoessel 2015 (measured), Brian Copeland 2015, Neal Wellons 2018, Frédéric Klein 2011 | "KODAK EKTAR 100" after every number on all four, never turned round; the name 1.78 perforations after the number (drawn 1.78); the number 0.28 of a pitch past a hole (Ultra Max 0.50, LoMit's Ektar 0.78-0.86: the roll's); DX 95-11 decoded on Stoessel's frame 19 (frame 19, no A, parity agreeing), the database's "Kodak EKTAR 100" | DX 95-11 (was Ultra Max's 95-7) |
| ColorPlus 200 | Mabbom 2010 (measured), Horror_Safe9312 2026, Born_Air_5626 2026, dr-professor-patrick 2025 | "200-8 KODAK" after odd numbers, "KODAK 200-8" after even ones on the three that show the name (33/34, 10/11, 4/5), as drawn; bars cut at the film edge on every roll | DX 79-7, the database's (was 95-7) |
| Pro Image 100 | yorgolee 2020 (measured), Horror_Safe9312 2026, Michael Adam 2022, 303geek 2024 | "KODAK PRO 100" after every number, not turned round; places as drawn to 0.05 perforation; the outer bar track is cut on all four rolls, so the DX number is not read | DX 78-9, the database's (was 95-7) |
| T-Max P3200 | chrodo7 2022 (measured), danasiaraven 2013 | "KODAK P3200TMZ" after every number, no DX bars on either roll (as drawn); text 0.07 perforation later than the film, "nA" 0.25 later on one frame | Auto now maps "P3200" and "TMZ" names |

The 2026 Pro Image photograph (Horror_Safe9312) still does not rectify: its
upper row of holes lies over bright picture and is not found; yorgolee's roll
was used instead. Portra and Gold 200 still draw Ultra Max's 95-7: no bars
decoded for them yet.

**Elite Chrome EB-3 on three more rolls** (Ben Joyce 2018, Red Kiwi
Photography 2012, Daz 2012; comparison `kodakSlide_EB3_vs_EB3_BenJoyce2018`):
"KODAK EB-3" after every number on all three, as drawn. At the seventh
pass's stroke (0.30 of the cap, the same across and down) the 6 of "26"
closed to a slit and read as 8 at preview size; the film's stems are heavier
than its bars (0.38 and 0.26 mm on EBX), so a single stroke can only be a
compromise: numbers now 0.27, the name 0.28, and the 6 stays open. The
number phase on Ben Joyce's roll (0.81) is the roll's, as recorded.

**Not drawn, measured for the next pass**

- Retro 80S prints an older layout on all three rolls found (gauthierdumonde
  2013, Ignasi Montserrat i Quevedo 2016 cyanotype, Recent_Star_8502 2025):
  "RETRO 80S" without "ROLLEI", an eight-digit code ("67139502" 2013 and 2016,
  "87139502" 2025), letters and digits at a fixed 1.30 mm pitch, cap 1.6 mm.
  Locked to the frames every four numbers (2013 roll, 20 px/mm after
  rectifying): the code 0.06 perforations before 7, 11, 31 (n mod 4 = 3), the
  name 12.35 and 22.7 perforations after the code; the number 1.75 mm tall,
  0.04 of a pitch past a hole, the triangle 3.79 and "nA" 4.16 perforations
  after it. Its letters are square, monospaced, unlike any set drawn: needs a
  sharp scan of the name to draw the set.
- The older Retro 400S print (Rocco Carnevale 2013, X Y 2014): "RETRO 400S",
  "67031301", the same square monospaced letters, and the frame numbers on the
  name edge as well; a selectable older stock once the set exists.
- Agfa Superpan (Ruud Welten 2014, "67032601"): the older print too.

### Ninth pass: Fomapan 200, SFX 200, older Kodak prints, strip gaps (2026-11-29)

Rolls from `codex-refs5/` and `codex-refs3/`, each read on the image and
counted by photographer; strips rectified from their own holes
(`.cache/edge-styles/rect/`, residuals 0.014-0.085 mm). Comparisons in
`.cache/edge-styles/compare/` (film above, ours below, aligned on the hole
before the number, each with `_rebates`).

**Fomapan 200 keeps the older Foma print.** The fifth pass took the print of
the 2014-2018 Fomapan 200 rolls for an older one. A 2026 roll shows the same
print, so it is Fomapan 200's own (Fomapan 100 and Action 400 carried it
until about 2020, then changed to the print drawn for them):

| Roll | Read on the film |
|---|---|
| web-rettung 2013 (Flickr 8910618156, contact sheet, rectified at 10 px/mm) | batch "0089", "FOMAPAN", "200", the next batch; numbers 6-16 |
| Phil Chapman 2014 (Flickr 12769532864, scan, 20 px/mm, residual 0.014 mm) | "200", batch "0110"; numbers 21-26 |
| Gergő Demjén 2017 (Flickr 32884485193) | batch "0110"; numbers 70-72 |
| oburrozurra 2020 (Flickr 51913784371) | batch "012…"; numbers 13-15 |
| Entire-Face-8864 2026 (Reddit, phone photo, rectified, 0.049 mm) | "…MAPAN", "200", batch "0123"; numbers 87, 88, 1-7 |

| Marking | Measured | Drawn (`fomapan`, stock "FOMAPAN 200") |
|---|---|---|
| numbers | 3.48-3.59 perforations after an even number, 4.43-4.54 after an odd one (2013, 2014, 2017, 2026); even numbers 0.61-0.66 of a pitch past a hole, odd ones 0.12-0.15 (2014); 0.62-1.88 mm from the edge, digits 0.75 mm wide and 0.05 apart, stems 0.25 mm | anchor 1.64, odd numbers 0.5 earlier (`oddNumberShiftByStock`), grotesk, digit width 0.59, stroke 0.17 |
| group | batch to name 12.72, name to speed 14.27, speed to the next batch 13.0 perforations (2013, the one roll that shows a whole cycle: 40.0); speed to batch 12.9-13.2 on 2013, 2014 and 2026 | `cyclePerf: 40`, the 2026 roll's phase (speed 0.68 perforation after number 1) |
| name | "FOMAPAN", letters 3.35 mm (0.705 perforation) apart, 21.2 mm long (2013) | letter pitch 0.705, band 0.55-1.70 mm |
| speed | digits 0.70-0.73 perforation apart, 0.55-1.70 mm, 0.75-0.85 mm wide (2013, 2014, 2026) | pitch 0.71 |
| batch | digits 2.0-2.06 perforations apart (2013, 2014, 2017, 2020, 2026); "0123" 2026, "0110" 2014 and 2017, "0089" 2013 | pitch 2.03, one code per roll |

The group is not locked to the numbers: the speed starts 0.68 perforation
after number 1 on the 2026 roll and 0.4 before number 13 on the 2013 sheet,
so the drawn phase is the 2026 roll's (as Rollei Retro draws Kemplen's).
Inferred: the name's height (as tall as the digits within the soft 2013
sheet's blur; no sharp image of it). The 40-perforation cycle rests on one
roll's whole cycle and three rolls' partial ones. The roll numbering wraps
after 88 on the 2026 roll (88, then 1); the drawn numbers count on from the
photo's. One roll identified as Fomapan 200 (RKE_nord 2018, a 35 mm strip
in a Pouva Start) prints the 100/400 layout instead (numbers 3.98 and 3.92
apart, "FOMAPAN" 11.5 mm long): not followed. Comparisons:
`fomapan_200_vs_Fomapan200_PhilChapman2014`, `fomapan_200_vs_Fomapan200_EntireFace2026`.

**Ilford SFX 200** (`ilford`, stock "ILFORD SFX 200"): rmarvin4095 2013
(Flickr 9043744572, both rails, rectified 20 px/mm) and Jean-Marc Célinan
2024 (Flickr 53455563001, one rail). HP5 Plus's layout: the name every
frame, 1.37 perforations before the number (2013; drawn), the code 4.9
perforations after the name's start on both rolls ("2149" after 11 in 2013,
"5159-12" in 2024, Harman's small suffix); number 12 at 0.39 of a pitch, as
HP5 Plus. DX 108-7 decoded on the 2013 roll's frame 12 (frame number,
parity agreeing; module 0.417 mm): one roll. The 2010 "ILFORD SFX" print
with a widely spaced "6 3 3 8" (kelly onassis, contact sheet) is older, not
drawn. Comparison `ilford_SFX200_vs_SFX200_rmarvin2013` (the bars match
module for module).

**Older Kodak prints**

- Kodacolor Gold 200's "GOLD 200-6" after even numbers and "200-6 KODAK"
  after odd ones (avezink 2009, rectified at 15 px/mm: the text 1.60
  perforations after the number, drawn for the stock; Brian Crawford 2017,
  Kodacolor Gold 200, "GOLD" after 2): a stock of `kodakColor`, Auto's text
  for "Kodacolor Gold 200". Kodak's layout otherwise (number, "nA" over an
  arrow, DX). Comparison `kodakColor_Gold200-6_vs_KodacolorGold200_avezink2009`;
  the film's letters look a little heavier than drawn at this 15 px/mm.
- Kodak Gold 400 (HullyGulley 2011, jimrie 2019) and Max 400
  (Horror_Safe9312 2026) print "KODAK GC 400" / "GC 400 KODAK" as Ultra
  Max does (checked on the three images): Auto now draws that for them.
- One roll each, not drawn: Kodacolor Gold 100 "GOLD 100-5" / "100-5
  KODAK" (Tony Kemplen 2023, with a green line through the upper holes),
  Max Versatility 400 "GC 400-8" (katy.wang 2011).

**CineStill 50D**: the one roll of CineStill's own print (LeopardExtension1146
2026, redscaled, mirrored) shows "CINESTILL 50D" starting about 1.05
perforations after the number on the other edge and the number about 0.98
of a pitch past a hole (read on the unrectified scan: its rebate is as dark
as the holes), where the 800T/400D print drawn for it has -1.56 and 0.58.
One roll does not settle it; `cineStill` still draws 50D at 800T's places.
The 2016 rolls (Edward Vincent; Aram Hăvărneanu) carry Kodak's 5203 KeyKode,
the Vision3 print. Needed: a second 50D roll of CineStill's print.

**Lucky SHD 100** (new style `luckyShd`, "Lucky SHD 100"): "LUCKY SHD100
NEW" every frame on one edge; the number and, 3.8 perforations on, a plain
"nA" (no wedge, no arrow) on the other; no DX. Rolls: Syahri Ahmad 2012
(Flickr 6793842861) and zen 2011 (5330871541), both rectified from their
holes at 15 px/mm (residuals 0.023 and 0.014 mm), and Malik Yasin 2009
(3592406956, numbers only, 47 px/mm unrectified).

| Marking | 2012 | 2011 | 2009 | Drawn |
|---|---|---|---|---|
| number phase past a hole | 0.63 | 0.56 | 0.83 | anchor 1.6 |
| "nA" after the number | 3.76 | 3.80 | 3.55 | 3.78 |
| number band (mm from the edge) | - | 0.50-1.97 | 0.63-1.97, the 9 1.08 mm wide | 0.58-1.95 |
| "nA" band | 0.83-1.97 | 0.63-1.83 | 0.78-1.9 | 0.72-1.92 |
| name | 1.76 perforations after the number, 18.2 mm | 0.6 after the number | - | 1.76, grotesk |

The name's place to the numbers differs by 1.2 perforations between the two
rolls, so it is the roll's (the newer roll's is drawn), as on Rollei Retro.
The images are small: heights are good to about 0.2 mm (the name reads
0.13-1.33 mm on the 2012 roll and 0.5-2.0 on the 2011 one; drawn 0.6-1.95).
Not drawn: SHD 400 (yesssanderson 2026 prints "2 LUCKY 3", numbers on the
name edge too; Dave Gratton 2009 numbers only), so Auto maps SHD 100 only.
Comparisons: `luckyShd_vs_SHD100_SyahriAhmad2012`, `luckyShd_vs_SHD100_zen2011`.

**Lomography Color Negative 100 and 800** (new style `lomography`): the
current rolls come off Kodak's printer, Kodak's numbering and DX bars with a
stock line where Kodak puts its name.

| Stock | Rolls | Read on the film | Drawn |
|---|---|---|---|
| "100-2" | kwmcmillan 2018 (Reddit, "Lomo 100"), Fulvio Casiraghi 2024-25 (Flickr 54759359252 rectified at 20 px/mm, residual 0.008 mm, and two more frames; captioned Color Negative 400) | "100-2" after every number, 1.85-1.87 perforations after it, 5.05 mm long, 0.35-1.55 mm with the number; the number 0.76 of a pitch past a hole | text at 1.87, anchor 1.76 |
| "CN 800-1" | dictaitor 2024 (frames 16-17), photosby_leelee 2017 | "CN 800-1" after 16, "800-1 CN" after 17: turned round on odd numbers as Kodak's "KODAK GC 400" | `alternates`, as Kodak |

DX: the database's numbers (CN100 1403 = 87-11, CN800 1402 = 87-10); both
100-2 rolls cut the outer track and the 800 scan's bars did not decode (its
holes rectify badly: a desaturated print with the rebate as dark as the
holes). The 2010-2013 print ("100 87-3", "400 87-7" and "87-13", "800
87-10": the DX number itself, with red crosses and dots between the holes)
is on five to six rolls a stock but would need the cross-and-dot marks
measured; Color Negative 400's current line "400-3" is on one roll
(stantheman1976 2023) while Casiraghi's roll captioned 400 reads "100-2", so
CN 400 stays unmapped. Comparison `lomography_100-2_vs_CN_FulvioCasiraghi2025`
(the outer bar track and the arrows are cut on the film).

**Codes per roll, read again on the images**: Kentmere K 400 "5815-12"
(cheshyrski Andre 2026, after 20), "5736-12" (Brian Crawford 2026),
"5922-12" (bugboii 2025, after 5), "3884-12" (CromulentEmbiggensJG 2025,
after 23), with "4552-11" (drawn without a roll) and "2061" (Nutt 2014);
KENTMERE PAN 400 "4715-12" (Ōsaki 2026; it had none); HP5 Plus "4133-12"
(Dante Candal 2026) and "5166-12" (Jay Smith 2025) with "5051-11". Not
re-checked, so not listed: HP5 Plus "5251-11" (stantheman1976 2023),
Kentmere "4404-11", "4008-11", "5415-12", "5432-12" (codex-refs4 report).

**Read, not drawn**

- Lucky Color 200: the 2009-2012 rolls (Benson Chong 2009, marigold.t
  2009, Santi Navarro 2012) share three green lines through each hole row,
  arrows under "nA" and DX bars, but only one shows the name ("LUCKY SUPER
  NEW 20…") and one the code ("B903"); the 2026 roll (gorille-rotatif) is
  the relaunched print, "LUCKY", "C 200" and numbers on the name edge. Each
  wording on one roll.
- Konica VX: "KONICA MINOLTA … VX100-S" (Dirk HR Spennemann 2010) and
  "KONICA" (ana 2009): two wordings, one roll each; Centuria "CENTURIA200"
  on one roll (Daz 2011) plus Leon Lee 2018 without the name.
- CineStill BwXX: Kodak's cine edge (key numbers "KE 30 …" with the dot and
  bar code, frame-index hyphens, "EASTMAN 5222 …") with CineStill's
  "CINESTILL BwXX" and small frame numbers "16A", "17" on two phone photos
  (Arkazox 2026, Illustrious-Active-8 2025, both bent and in perspective).
  How often the name repeats and where the frame numbers sit against the
  64-perforation cycle need a flat scan of a longer strip; Double-X 5222
  respooled by others (SBA73 2021, Yu Pong 2013, David Leb 2019) shows only
  the cine edge. Not drawn; no lower-case w added.

**Kodak (grotesk) letters at six times**: `glyphs_grotesk_kodak_ninth_x6.png`
(with its `.tsv`) cuts every word of the Ektar (Stoessel 2015), ColorPlus
(Mabbom 2010), Pro Image (yorgolee 2020), P3200 (chrodo7 2022) and
Lomography 100-2 (Casiraghi 2025) rolls out beside ours. No letter or digit
of another shape was found (K, O, D, A, E, T, R, P, 1, 0, 9, 3, 5, 6 and
"nA" with its arrow); the film's text strokes look a little lighter than
ours on the Pro Image roll, which the sheet's stroke column cannot measure
(it reads our cap across the holes): not changed. Bergger's capitals and
1, 3, 5, 8, 9: no sharper Pancro frame than TropicalPunch's 2024 roll was
found, so not re-drawn.

**Web searches for second rolls** (one each, general web search): Adox CHS
100 II, Ferrania P30, Shanghai GP3 and ORWO UN54 turned up no rebate image
(a Photrio thread says GP3's 35 mm pilot batch carries ORWO's rebate, not
GP3's); the other single-roll stocks and the DX searches were not done this
pass.

**Contact-sheet strips** draw 1.7 mm between frames (see the film strips
section): `strip_gap_before_2mm_kodak.png` and `strip_gap_after_1.7mm_kodak.png`.

### What each style rests on

Measured means read off the reference images in perforation units (pitch
4.75 mm) and millimetres from the film edge; positions along the film are
relative to the frame's main number. The comparison images (reference above,
rendering below, same scale, perforations aligned) are under
`.cache/edge-styles/compare/` of the working copy that made them.

**Kodak colour negative (`kodakColor`)** — wording read on the rebates
(two Flickr scans each): Portra 160 "KODAK PORTRA 160", Portra 400 "KODAK
PORTRA 400", Portra 800 "KODAK PORTRA 800-3", Gold 200 "KODAK GB 200-7",
ColorPlus "KODAK 200-8". Gold 200 and ColorPlus turn their text round on odd
frames like Ultra Max; Portra does not. Their text sits 1.76–1.97
perforations after the number, as measured on Ultra Max (1.78).

**Kodak colour negative (`kodakColor`)**

- Local: `DSC_8800.NEF`, `DSC_8798.NEF`, `DSC_8806.NEF` (Kodak Ultra Max 400,
  Nikon Zf camera scans, frames 21, 30A–32, 35–36A).
- Commons: [Color print film strip 01 - negative](https://commons.wikimedia.org/wiki/File:Color_print_film_strip_01_-_negative.jpg)
  and [03 - positive with tonal correction](https://commons.wikimedia.org/wiki/File:Color_print_film_strip_03_-_positive_with_tonal_correction.jpg)
  (Kodak Ektar 100, LoMit, 2018, CC BY 4.0).
- Older generations for contrast only: [Kodak Gold 200-4](https://commons.wikimedia.org/wiki/File:Kodak_Gold_200-4.png),
  [Gold 400-6](https://commons.wikimedia.org/wiki/File:Film_-_Kodak_Gold_400-6.jpg) (1990s: "KODAK 200-4" / "GOLD 200-4", orange lines in the perforation rows).
- Measured (Ultra Max): text edge: the frame number and the text, solid bold
  sans-serif, cap height 1.16 mm from 0.42 to 1.58 mm in from the edge (centred
  between the edge and the holes); number digits as wide as tall, the text's
  digits 0.72; letter gap 0.21, word gap 0.65, the brand set apart by 1.1 cap
  heights (Ektar: 0.78 and 1.28). The text starts 1.78 perforations after the
  number (Ektar 1.93; both 1.37–1.43 after the number's end). Ultra Max prints
  "KODAK GC 400" after even numbers and "GC 400 KODAK" after odd ones (frames
  21, 30, 31, 35, 36); Ektar prints "KODAK EKTAR 100" every frame. DX edge:
  the number again, larger (1.34 mm, 0.40–1.74 mm), 0.2 perforations earlier;
  the DX code 0.65 perforations after it, 12.5 mm long (module 0.405 mm), two
  rows of 1.08 mm from the edge inwards; half a frame on (3.9 perforations)
  "nA" at 0.87 mm over a right-pointing arrow 3.6 mm long (shaft 0.13 mm, solid
  head 0.67 mm), then the code again. The number sits half a perforation past
  a hole's left edge. Colour: Ektar's corrected positive shows the print pale
  gold on black (236, 209, 139); on the negatives it is a dense brown-purple
  (density above the mask about 0.55 / 0.73 / 0.44 in R / G / B).
- Approximate: the letterforms are drawn to look like Kodak's, not traced from
  a font file; the small dots Kodak prints inside "KO.DAK" (a manufacturing
  code) are not drawn; the text of stocks other than Ultra Max and Ektar (Portra,
  Gold, ColorPlus) is the trade name, not a verified edge print; the colour
  comes from one corrected positive; which hole of the frame the number falls
  on depends on the camera (1.5 perforations, as on the Nikon that exposed the
  Ultra Max); on the Ektar photograph the number sits 0.78–0.86 of a
  perforation past a hole (a hand-held photograph at an angle, so less sure
  than the flat Ultra Max scans' 0.50).

**Ilford (`ilford`)** — current production (HP5 Plus, FP4 Plus)

References (Flickr unless noted; images kept locally, not in the repository):
HP5 Plus [55344157940](https://www.flickr.com/photos/jacklandau/55344157940/) (2026) and
[51717341141](https://www.flickr.com/photos/188462897@N03/51717341141/) (2021);
FP4 Plus [52193807748](https://www.flickr.com/photos/sergiorosy/52193807748/) (2022) and
[29791258114](https://www.flickr.com/photos/placid_casual/29791258114/) (2016); an HP5 Plus
contact sheet of 2004 (Kyppi archive, V.-P. Suhonen) shows the same DX code and wedge.

- Measured (2026 scan, 21.7 px/mm, perforation units from the frame number):
  text edge "ILFORD HP5 PLUS" from −1.27, once every 8 perforations (8.0 on
  the 2021 scan, 8.1 on the 2026 one), 19.1 mm long, bottom of the letters
  1.91 mm from the film edge; emulsion code "5051-11" at +3.66 (FP4 Plus:
  "3803-11"). DX edge: the number 0.41 of a pitch past a hole's left edge, top
  1.91 mm from the edge, digits 1.4 mm wide; a DX code from +0.84 to +3.35;
  a small filled wedge at +3.83 (0.65 mm long); "nA" at +4.21, its top 1.68
  mm from the edge; the half-frame DX code from +4.94 to +7.75. The bars
  reach from the edge to the perforations and stand apart (thin bars).
  Square, stepped capitals (drawn with the `grid` set). Print white.
- Heights and letters (fourth pass, HP5 Plus 2021 and FP4 Plus 2026, both
  film edges shown): text 0.38-1.83 mm, letters 1.0-1.17 mm at 1.38, numbers
  0.15-1.71; the emulsion code after the numbers that leave 2 over three (see
  the fourth pass). Comparisons `ilford_vs_HP5Plus_carameiised2021.png`,
  `ilford_FP4_vs_FP4Plus_lrochfort2026.png`.
- Approximate: the wedge's height and the code's band; the DX
  number drawn is HP5 Plus's database code (109-9), not read off the bars;
  the letters are the chamfered `grid` set, the film's are stepped.
- The earlier look of this style (heavy round letters, no DX code, from a
  2008 strip and a 2018 scan) is the older print (also seen on a 1998-expiry
  roll) and is no longer drawn. Delta films have a style of their own
  (below), as does Kentmere 400.

**Ilford Delta (`ilfordDelta`)** — Delta 100, 400 and 3200 Professional

References (Flickr; kept locally, not in the repository; year taken):
Delta 400 [15799451301](https://www.flickr.com/photos/aprilpo/15799451301/)
(aprilpo, 2012), [23233360083](https://www.flickr.com/photos/36386822@N07/23233360083/)
and [23833076616](https://www.flickr.com/photos/36386822@N07/23833076616/) (Joel Sax,
one roll, 2015), [23613347933](https://www.flickr.com/photo.gne?id=23613347933) and
[24144546001](https://www.flickr.com/photo.gne?id=24144546001) (Elliot Alder, one
roll, 2016), [34502854126](https://www.flickr.com/photo.gne?id=34502854126) (Mr Holga,
2017); Delta 100 [4338298822](https://www.flickr.com/photos/my-other-mamiya-is-a-mamiya/4338298822/)
(Brian Murphy, 2010) and [46918848415](https://www.flickr.com/photo.gne?id=46918848415)
(Bill DuPree, 2019); Delta 3200 [5503136490](https://www.flickr.com/photos/dawsean/5503136490/)
(Sean Dawson, 2011) and [8090087169](https://www.flickr.com/photos/ext237/8090087169/)
(Joe, 2012). No Delta roll later than 2019 showed its rebate (a 2026 Delta 400
roll on Flickr is cropped inside the perforations); the 2017 layout is the one
HP5 Plus prints in 2021 and 2026 (number phase, wedge, "nA", the emulsion code
3.6 perforations on), so it is taken as current.

- Measured (perforations from the number on the DX edge, mm from the film
  edge, which the 2012 and 2015 scans show): the DX edge is HP5 Plus's — the
  number 0.37–0.42 of a pitch past a hole (drawn 0.38), a DX code from +0.84,
  a wedge at +3.77–3.83 with a needle on to "nA" at +4.17–4.21, the half-frame
  code — but bigger: numbers 0.04–1.75 mm (cap 1.7 mm; 0.02–1.81 and 0.05–1.69
  on the two scans), "nA" 0.5–1.57, the wedge 1.15 mm long, 0.52–1.48. The DX
  code reads 109-8 on the 2015 roll (decoded on 12, 12A and 13A, frame number,
  A flag and parity agreeing) and draws the same bars as the 2017 roll; the
  bars run together into solid blocks. The text edge repeats every **three
  frames** (24 perforations), locked to the numbers: after a number divisible
  by three, "DELTA 400" from +0.84 (0.84 and 0.92 on two rolls) and
  "PROFESSIONAL" from +4.42 to +7.58 (4.26–4.47 and 7.53–7.62 on all five
  rolls that show it, Delta 100 and 3200 included); before the number two
  further on, "ILFORD" at −1.2 (−1.18, −1.20, −1.22), and after it the emulsion
  code at +3.6 (3.62 and 3.63; 3.33 and 3.44 on two lower-resolution scans);
  nothing beside the number in between. Seen after 3, 9, 12, 24, 30 and 45
  (the line) and at 14, 20, 26 (ILFORD and code) on seven rolls. Text cap
  1.41 mm, 0.26–1.67 mm (0.32–1.69 and 0.2–1.64); square, thin, monoline
  capitals (the `grid` set at 0.82 of its width, stroke 0.15). Print white.
- Stocks: "DELTA 100 PROFESSIONAL", "DELTA 400 PROFESSIONAL", "DELTA 3200
  PROFESSIONAL" (3200's four digits push its speed about 0.1–0.2 of a
  perforation later on the film than drawn; "PROFESSIONAL" sits at the same
  place). Codes: Delta 400 "3446-11" (2017), Delta 100 "4029-11" (2019); no
  Delta 3200 code was readable, none is drawn.
- DX numbers per stock (2026-11-29; the style holds one per stock, `dxByStock`):
  Delta 400 109-8 (2015 roll); Delta 100 109-15, decoded on two rolls (the
  2010 roll's frame 25 and Johan's 2016 roll's frame 29, frame number and
  parity agreeing on both); Delta 3200 108-10, decoded on the 2011 roll's
  frame 30A (A flag and parity agreeing). The 2012 Delta 3200 scan (Joe)
  shows the bars too small to read, so 108-10 rests on one roll. Picking
  another Delta stock in the text field changes the DX number with it while
  the DX fields still hold the previous stock's. The "-11" of the code is
  drawn at 0.72 of the digits' height on their baseline (Holga 2017: 1.6 mm
  digits, 1.13 mm suffix), as on every Harman-made print.
- Approximate: "3200"'s four digits put "PROFESSIONAL" where Delta 400's
  is, as on the film, but the film sets the speed's digits about 0.1 of a
  perforation tighter than drawn. One Delta 100 roll (Flickr 32838139025, Johan, 2016,
  a stitched Sprocket Rocket scan) puts "PROFESSIONAL" 3.9 perforations after
  29 and "ILFORD" 1.8 before 31, out of step with the other seven rolls; not
  followed. An older print ("ILFORD 400 DELTA", no DX code, 1996: Flickr
  52124655832) is not drawn. Comparisons: `ilfordDelta_vs_Delta400_JoelSax2015.png`,
  `ilfordDelta_vs_Delta400_MrHolga2017.png`, `ilfordDelta_vs_Delta400_aprilpo2012.png`,
  `ilfordDelta_vs_Delta3200_SeanDawson2011.png`, `ilfordDelta_vs_Delta100_BrianMurphy2010.png`
  (each with a `_rebates` crop that stacks the two rebates).

**Kentmere (`kentmere`)** — Kentmere 100, 200 and 400

- References: K 400: Flickr [50147214998](https://www.flickr.com/photos/mawphotography/50147214998/)
  (Meredith, 2020), [54516734427](https://www.flickr.com/photos/184561795@N02/54516734427/)
  (Jan de Jong, 2024), two 2025 Reddit rolls (Suspicious_Jury4452,
  CromulentEmbiggensJG), lith prints of 2026 (Flickr 55548663777, 55665388926);
  KENTMERE PAN 400: Reddit tinklewinkle69 (2026) and Flickr
  [55671590191](https://www.flickr.com/photo.gne?id=55671590191) (Tony Kemplen,
  2026), Flickr [54976254013](https://www.flickr.com/photo.gne?id=54976254013) (Dave Whenham, 2025;
  the name 1.40 before 20, the code after 20); K 100: Reddit ephemeral88 (2024), Bravob2 (2025), JonSoup (2026);
  KENTMERE PAN 200: Flickr 54654134262 (David M Jones, 2025), 55206260686
  (Matt Howard, 2026), Reddit florian-sdr (2025, the sharpest, 76 px/mm).
- Measured: Ilford's current layout, as Harman prints it for its own
  brands: the number on the DX edge only, 0.36-0.40 of a pitch past a hole
  (0.61 on the PAN 200 roll); a wedge at +3.83 and "nA" at +4.21; no DX code.
  The name every frame on the other edge in one of two prints: "K 400" / "K
  100", cap 1.27 mm (0.58-1.85), letters 1.08 mm, digits 1.10 at a 1.34 mm
  pitch and 1.32 mm between the K and the speed, 1.35 perforations before the
  number; or "KENTMERE PAN 400" / "KENTMERE PAN 200" in bigger letters, cap
  1.47 (0.40-1.90), letters 1.17 mm at 1.37-1.38, 1.2 mm between words, about
  20.5-21 mm long, starting at a hole's left edge. The emulsion code ("5598-11",
  "3956-12", "4552-11"; 0.57-1.63 mm, "-11" smaller) 3.4-3.6 perforations
  after the numbers that leave 2 over three. Print white.
- Drawn: "K 400" by default and for films named Kentmere 400 or Pan 400
  (16 of 20 rolls, see the sixth pass), "KENTMERE PAN 400" as a stock, "K 100" for
  Kentmere 100, "KENTMERE PAN 200" for Kentmere 200. Each print has its own
  text element (`onlyStocks` / `exceptStocks`).
- Approximate: the KENTMERE PAN name sits 1.37 and 1.40 perforations before
  the number on two PAN 400 rolls (Kemplen 2026, Whenham 2025) and is drawn
  there; one 2026 roll (tinklewinkle69) puts it 3.7 before, not followed. No "KENTMERE PAN 100" print was seen. The
  stepped (dot-matrix) diagonals of the film's letters are drawn smooth.
  Comparisons: `kentmere_vs_K400_dejong2024.png`, `kentmere_vs_K400_Meredith2020.png`,
  `kentmere_vs_K100_bravob2_2025.png`, `kentmere_vs_Pan200_florian2025.png`,
  `kentmere_vs_Pan400_tinklewinkle2026.png`.

**Kodak black and white (`kodakBw`)** — Tri-X, T-Max

- Tri-X [50787267562](https://www.flickr.com/photos/rotabaga/50787267562/) (2020) and
  [31607007404](https://www.flickr.com/photos/145901000@N05/31607007404/) (2017): "KODAK 400TX";
  T-Max 100 [41914972164](https://www.flickr.com/photos/40814057@N00/41914972164/): "KODAK 100TMX";
  T-Max 400 [51318381513](https://www.flickr.com/photos/senpatientulo/51318381513/) and
  [51104105113](https://www.flickr.com/photos/62089820@N03/51104105113/) (2021): "KODAK 400-2TMY"
  (2008 rolls read "KODAK 400TMY", 1998 "KODAK 5053 TMY"; the current one is drawn).
- Measured (Tri-X): Kodak's colour-negative numbering — the number on both
  edges, the text 1.76 perforations after it, "nA" 3.89 after the number over
  an arrow starting at 3.68 — and no DX code; the number starts at a hole's
  left edge (phase 0). Print white.
- Approximate: letter sizes and bands are Kodak colour negative's (measured
  on Ultra Max), not measured on these scans.

**Kodak slide (`kodakSlide`)** — Ektachrome E100

- [51657970731](https://www.flickr.com/photos/melodiedawn/51657970731/) (2021) and
  [54759621693](https://www.flickr.com/photos/diversey/54759621693/) (2023): "KODAK E100".
- Measured: text 2.0 perforations after the number, "nA" about 4.0 after it
  over an arrow, no DX code, cream print (about 239, 217, 164) on the black
  rebate. Approximate: the number's phase to the holes (0.15–0.35 between
  the scans; 0.35 drawn), sizes from Kodak colour negative.
- Elite Chrome 100 ("KODAK EB-3", discontinued 2012): Flickr
  [29871209888](https://www.flickr.com/photos/benbenbenbenben/29871209888/) and
  [8727226118](https://www.flickr.com/photos/aprilpo/8727226118/) (both Sprocket
  Rocket rolls, cross-processed, kept locally): the same layout as E100, the
  text 1.86 and 1.79 perforations after the number (E100 2.0, drawn 1.84),
  numbers on both edges, "nA" over an arrow, no DX code. Drawn as a stock of
  this style. Approximate: the number's phase to the holes is 0.0 and 0.68 on
  the two scans (0.35 drawn, so the comparison
  `kodakSlide_EB3_vs_EliteChrome100_benben.png` shows the print 0.35 of a
  perforation late against that roll); the print colour is E100's (both
  references are cross-processed). Elite Chrome Extra Color ("KODAK EBX")
  and 200 ("KODAK ED-3") rest on one image each: they get this layout with
  their trade name.

**Fujicolor colour negative (`fujiColor`)** — Superia 200, Pro 400H, C200, Superia X-TRA 400

- Superia 200: Flickr [8439023084](https://www.flickr.com/photos/il_tubo/8439023084/) (2013),
  [16641180517](https://www.flickr.com/photos/65459764@N03/16641180517/) (2015), c't Digital
  Photography 22/2016 p. 132. Pro 400H: Flickr [9283150390](https://www.flickr.com/photos/28509987@N06/9283150390/)
  (2013), [49692716807](https://www.flickr.com/photos/17025161@N07/49692716807/) (2020).
- Measured: one edge prints the bold number, the stock code ("S-200",
  "PRO400H") 1.63–1.87 perforations after it, a bold "nA" at +4.06 and
  "FUJI" at +6.0; the other edge a DX code from +0.59, "→nA" at +3.68 to
  +3.92, the half-frame code from +4.7, the number at 0. Print gold (about
  240, 215, 90). Stripes along the perforation rows, drawn as style data per
  stock (`stripes`): Superia 200 a thin pink line through the middle of the
  row, continuous, and two thin green lines 0.68 mm outside and 0.64 mm
  inside it, on for four perforations and off for four (both references
  agree on the 8-perforation period and the half duty). Pro 400H a red band
  about 0.9 mm wide across the middle of both perforation rows, under the
  same holes on each, on for two perforations of every four (both
  references).
- Approximate: the stripes' colours (scan casts vary), their phase to the
  numbers; the number's phase to
  the holes (0.13 and 0.57 on two scans; 0.35 drawn); letter sizes; the
  per-frame code after "nA" ("CA-6", "H36", "M96") is drawn as "FUJI", which
  the references print there on alternate frames. Stripes follow the text
  switch.
- C200 (stock code "200") — Flickr [32503911854](https://www.flickr.com/photos/rwelten/32503911854/)
  (Ruud Welten; found 2026-11-28, kept locally), [23297380040](https://www.flickr.com/photos/sarajoelsson/23297380040/)
  (Sara Joelsson, 2015) and [12210026456](https://www.flickr.com/photos/marieloise/12210026456/)
  (2013, mostly washed out). The same layout: "200" at +2.04 (drawn at
  the S-200 place, +1.75), "nA", then "FUJI" or a per-frame code ("C74",
  "C53", "CA24") at +6. Stripes, measured on Welten and Joelsson: a red line
  through the middle of the row, continuous, 0.3 mm; two green lines 0.69 and
  0.71 mm either side, 0.25 mm, on four perforations of eight (both rolls;
  the third shows one end at the same rhythm). Their phase to the numbers
  differs: on from −3.4 on Welten's roll (drawn), from about −2.2 on
  Joelsson's, the end at 0.4–0.85 on the third. Comparison:
  `fujiColor_C200_vs_RuudWelten.png`.
- Superia X-TRA 400 ("S-400") — Flickr [7849873466](https://www.flickr.com/photos/nicoladonato/7849873466/)
  (Nicola Donato, 2012), Mark Frey's negatives on [EMULSIVE](https://emulsive.org/reviews/film-reviews/fuji-film-reviews/film-stock-review-three-rolls-with-made-in-usa-fujifilm-400)
  (2023), [52220527040](https://www.flickr.com/photos/194302511@N04/52220527040/)
  (2022, washed out). The same layout ("30 S-400 30A H36 31", "1 S-400 1A
  FUJI 2 S-400 2A M96 3"). Stripes, measured on Donato and Frey: a thin line
  0.6 mm toward the film edge (0.53 on Frey's), continuous (green in a
  positive, red on the negative); a band 0.75 mm wide centred 0.27 mm toward
  the picture (red in a positive, green on the negative), on four
  perforations of eight on both rolls. Phase: on from −0.97 to +3.03 after
  the number on Donato's roll (drawn), from −4.0 on Frey's. Comparison:
  `fujiColor_XTRA400_vs_NicolaDonato2012.png` (the band ends where the
  reference's does, less the 0.23 of a perforation by which the numbers'
  phase to the holes differs).
- Approximate for both: stripe colours (taken from saturated positive
  scans), widths (blurred on the scans), the phase; the per-frame code is
  drawn as "FUJI". Not drawn: Superia X-TRA 800 and the older Superia 400,
  whose prints were not seen.

**Fujifilm 200 / 400, made in the USA (`fujifilmUs`)**

- References: Mark Frey's negatives on [EMULSIVE](https://emulsive.org/reviews/film-reviews/fuji-film-reviews/film-stock-review-three-rolls-with-made-in-usa-fujifilm-400)
  (2023: a Fujifilm 400 strip above a Kodak GC 400 strip and a Superia
  X-TRA strip, one light table), Fujifilm 200 on Flickr [55666870630](https://www.flickr.com/photos/rohlinpin/55666870630/)
  (2026) and Fujifilm 400 on Flickr [54095652528](https://www.flickr.com/photos/201715081@N08/54095652528/)
  (2024); kept locally.
- Why its own style: the layout is Kodak's (Frey's strips side by side:
  the number and the text on one edge, the number, DX code and "nA" over an
  arrow on the other, at the same places; measured: text 1.68 and 1.65
  perforations after the number, Kodak 1.78), but the letters are not:
  "FUJI 200" is 5.4 mm long against 6.3 for Kodak's letters at that size,
  and every number has narrow (0.6 of the cap height), light digits where
  Kodak's are as wide as tall and bold. No stripes, no alternating text
  ("FUJI 200" after 31 and 32, "FUJI 400" after frames 2–6 and 25–26).
  Putting them under the Kodak style would draw Kodak's bold letters.
- Approximate: cap heights and bands are Kodak's (both scans cut the film's
  edges); the number's phase to the holes (0.13 and 0.45 on the two scans,
  0.3 drawn); "FUJI" is a little heavier than "200" on the film, drawn at
  one weight; the DX number is the database's for FUJICOLOR 200 (8-1),
  not read off these bars. Comparisons:
  `fujifilmUs_vs_Fujifilm200_RohlinPin2026.png`,
  `fujifilmUs_vs_Fujifilm400_2024.png`.

**Fujifilm reversal (`fujiSlide`)**

- [Kodakcamsrip1](https://commons.wikimedia.org/wiki/File:Kodakcamsrip1.jpg),
  [Kodakcamsrip2](https://commons.wikimedia.org/wiki/File:Kodakcamsrip2.jpg),
  [Vmcamstrip](https://commons.wikimedia.org/wiki/File:Vmcamstrip.jpg),
  [R45strip](https://commons.wikimedia.org/wiki/File:R45strip.jpg)
  (Provia 100F RDP III, John Elson, 2009, CC BY-SA 4.0). Four strips, but one
  photographer and possibly one batch (emulsion 043).
- Measured: the same bold number on both edges at the same place (cap 1.67 mm
  on the text edge, 1.61 mm on the other), 0.65 perforations past a hole's
  edge; the text in thin monoline letters 0.93 mm tall, 0.9 cap heights wide,
  pitch 1.1, word gap 1.8, its bottom level with the number's, 3.1–3.4
  perforations after the number: "FUJI RDPⅢ" after odd numbers, "RDPⅢ-043"
  (stock code and emulsion number) after even ones; half a frame on, a small
  "36" (0.5 mm), an outlined pentagon arrow 2.57 × 1.16 mm and a bold "nA"
  (1.22 mm) at 3.0, 3.3 and 3.9 perforations. No DX code on these strips. The
  rebate is black and the print amber (mean of three strips: 202, 162, 60).
- Approximate: the number's phase to the perforations differs between the
  strips (0.65 on Vmcamstrip, 0.19 on Kodakcamsrip1); the style uses 0.65. The
  reference numbers are a little bolder and rounder than the grid letters.
  The emulsion number "043" is copied from the reference; the
  roll-end marks ("E", "264PF5") are not drawn; Velvia's and Astia's own edge
  prints were not seen (they get this style with their trade name).

**Fujifilm Acros II (`fujiAcros`)** — Neopan 100 Acros II (since 2019)

- References (Flickr; kept locally): [53132476801](https://www.flickr.com/photo.gne?id=53132476801)
  (Tony Webster, 2023) and [54759628564](https://www.flickr.com/photo.gne?id=54759628564)
  (Tony Webster, another roll, 2025), [54361429008](https://www.flickr.com/photo.gne?id=54361429008)
  (Johan, 2024).
- Measured: Harman's layout, as on Kentmere 400 (Acros II is made by Harman
  for Fujifilm; the print bears it out). Top edge: "FUJI 100 ACROS Ⅱ" every
  frame, starting 0.02 of a pitch past a hole's left edge (Kentmere 400:
  0.03), ending 0.14–0.24 past the hole 4.2 perforations on; letters 1.06 mm
  wide at a 1.39 mm pitch, word gaps 1.1–1.4 mm, the plain I, a roman Ⅱ (two
  stems between bars). Bottom edge (2024 roll): the number 0.41 of a pitch
  past a hole, a wedge at +3.77, "nA" at about +4.17; no DX bars. Print white.
- Emulsion code (2026-11-29): "4486-12" 3.0 perforations before the name and
  just after 8 on a 2022 roll (Zheng, Flickr 51973902654 and 51974179820), and
  "4030-11" in the same place on a 2023 roll (Tony Webster, 53164905623, the
  number not in the picture), as Rollei RPX prints its own. Since the fourth
  pass drawn after the numbers that leave 2 over three (after 35 on Rizla5468's
  2026 roll, "5836-11", and after 00 on zonder696's, "…-12", as well as after
  8), with the 2023 code.
- Heights (fourth pass): two 2026 rolls on Reddit (Rizla5468, zonder696)
  show both film edges: the name 0.47-1.75 and 0.55-1.85 mm, the numbers
  0.04-1.75, "nA" about 0.45-1.4 (low-contrast photographs, within 0.1 mm).
- Approximate: on the four earlier rolls (2022–2025) the
  numbers are faint on the 2024 scan and not legible on the others. The older
  Neopan 100 Acros (to 2018) is not mapped.
  Comparisons: `fujiAcros_vs_AcrosII_TonyWebster2023.png`,
  `fujiAcros_vs_AcrosII_Johan2024.png`.

**AgfaPhoto APX (`agfaApx`)** — APX 100 and APX 400 as made today

- References (Flickr; kept locally): APX 400 [52687485020](https://www.flickr.com/photos/197635781@N05/52687485020/)
  (Moritz Kartheuser, 2023), APX 100 [54469758980](https://www.flickr.com/photos/184561795@N02/54469758980/)
  (Jan de Jong, 2025; the film reads "APX 100", not 400 as the collection's
  index says), [51333182629](https://www.flickr.com/photos/senpatientulo/51333182629/)
  (2021) and [55490017825](https://www.flickr.com/photos/97423979@N00/55490017825/)
  (2026, letterforms).
- Measured: Harman's layout, the one on Ilford's current print. The number
  on both edges at the same place, 0.43 of a pitch past a hole's left edge
  (0.34 on the 2023 roll; Ilford 0.41), digits 1.36 mm wide; the wedge at
  +3.83 and "nA" at +4.20 (Ilford 3.83 and 4.21), "nA" 0.99 mm tall between
  0.42 and 1.41 mm from the edge, the wedge as tall, 1.2 mm long, with a
  thin needle on to 1.41 mm; the top edge "AGFAPHOTO APX 100" from +1.80 to
  +6.75 (both rolls), its letters ending 0.2 mm above the holes, a gap of
  about 1.9 cap heights after the name and 0.8 before the speed; the
  emulsion code ("5518-11", "4135-11") at +3.65 (Ilford 3.66). The name and
  the code take turns: after 27 the name and after 26 the code (2025), the
  name after 27 (2023), the other way round on the 2021 roll; drawn: name
  after odd numbers. No DX code on any of the four. Square, stepped, thin
  capitals (the `grid` set, thinner than Ilford's). Print white.
- Approximate: every scan cuts the film's top edge, so the heights of the
  top number and of the name are inferred (name 1.25 mm, number as on the
  bottom edge, 1.46 mm); the bottom number's lower end is cut on the 2025
  scan as well; the wedge is drawn as a triangle with a needle, the film's
  is stepped and blockier; the "-11" of the code is printed smaller on the
  film. The code is drawn for APX 100 only ("5518-11", the newest roll); no
  APX 400 code was readable. Old Agfa APX (Agfa-Gevaert, before 2005:
  "AGFA APX 100", codes such as "827", "669-30") and the 2009 AgfaPhoto
  print ("U D 0 7 1") are a different layout and are not drawn; films named
  "AGFA APX … Professional" are not mapped to this style.

**Rollei RPX (`rolleiRpx`)** — RPX 100 and RPX 400

- References (Flickr; kept locally): RPX 400 [28505674914](https://www.flickr.com/photo.gne?id=28505674914)
  and [26776447594](https://www.flickr.com/photo.gne?id=26776447594) (Johan, one
  roll, 2016) and [53779819185](https://www.flickr.com/photo.gne?id=53779819185)
  (Neil Seager, 2023); RPX 100 [20054800440](https://www.flickr.com/photo.gne?id=20054800440)
  (Johan, 2015) and [16979155837](https://www.flickr.com/photo.gne?id=16979155837)
  (Lars Holte, 2015, "RPX 100" and "▶4A" legible).
- Measured: Harman's layout (Kentmere 400's and Ilford's current print, with
  "-11" emulsion codes). Top edge: "ROLLEI RPX 400" every frame, 1.37, 1.46
  and 1.54 perforations before the number on three rolls, but 0.98–1.0 before
  a hole's left edge on all three (the numbers' phase to the holes is 0.38,
  0.46 and 0.56): the text keeps its place to the holes; drawn at −1.47 with
  the number at 0.47. Cap 1.43 mm, 0.21–1.64 mm from the film edge (the 2016
  roll shows it); square stepped capitals 0.73 of the cap wide, pitch 0.96, a
  word gap of one cap height, the I with serifs (the `harmanSerif` set). The
  emulsion code ("3205-11" on RPX 400, "2700-11" on RPX 100), cap 0.98 mm,
  0.52–1.5 mm, 4.05 perforations past a hole (+3.67 and +3.50 after the
  number). Bottom edge: the number, cap 1.75 mm (0.03–1.78), digits 0.75 of
  the cap wide; a wedge with a needle at +3.86 and +3.76 (1.54 mm long with
  the needle, 0.38–1.29 mm); "nA" at +4.24 and +4.15, 0.38–1.4 mm. No DX
  code, no stripes. Print white.
- The code's rhythm (2026-11-29): seen after 8 (RPX 100, Johan 2015) and 32
  (RPX 400, Johan 2016); not after 12 and 24 (two more RPX 400 rolls of
  Johan's, 2015, Flickr 17140492275 and 17017418320), nor after 9, 20, 21, 33.
  Eight is ruled out by 24; drawn after the numbers that leave 8 over 24
  (8 and 32), the only rule that fits all six rolls. Four more rolls checked
  (Lars Holte 2014–2015, Mark 2025) show no code where their frames are
  visible. "-11" at 0.72 of the digits' height (1.0 / 0.72 mm on the 2016 roll). The 2023 scan cuts the film's
  edges; the band heights are the 2016 roll's. Rollei RPX 25 is not printed
  in this layout: it is a stock of `rolleiRetro` (eighth pass). Comparisons: `rolleiRpx_vs_RPX400_Johan2016.png`,
  `rolleiRpx_vs_RPX400_NeilSeager2023.png`, `rolleiRpx_vs_RPX100_Johan2015.png`.

**Agfa Vista 200 (`agfaVista`)** — Agfa Vista plus 200, the last print (to 2019)

- References (Flickr; kept locally): [22446606043](https://www.flickr.com/photo.gne?id=22446606043)
  (Tony Kemplen, 2015, five consecutive frames 1–4, sharp, both film edges)
  and [51624059302](https://www.flickr.com/photo.gne?id=51624059302),
  [51629554985](https://www.flickr.com/photo.gne?id=51629554985),
  [51616237359](https://www.flickr.com/photo.gne?id=51616237359) (Ulla M., one
  roll marked "exp. 10/2019", shot 2021, frames 18–29). Vista was coated by
  Fujifilm in these years; the rolls bear it out: the DX edge is Fujicolor's
  and the stripes are Fujicolor C200's, but the other edge is not
  Fujicolor's, so Vista has a style of its own.
- Measured (2015 roll, 31 px/mm; mm from the film edge, which it shows):
  DX edge: the number, cap 1.61 mm (0.26–1.87), digits 0.86 of the cap wide,
  0.56 of a pitch past a hole (0.39 on the 2019 roll; 0.47 drawn); a DX code
  from +0.57, decoded 39-1 (frames 2, 2A, 3, 3A, with frame number, A flag
  and parity agreeing); "→nA" at +3.77 (+3.86 on the 2019 roll), the arrow
  1.38 mm long, 0.61–1.48 mm, shaft 0.3 mm, "nA" at +4.08, 0.52–1.71; the half-frame
  code from +4.71. Text edge: no frame numbers and no "nA"; "200N" every frame
  from +1.74 (+1.94–2.00 on the 2019 roll: 2.30 and 2.35 perforations past a
  hole on both, so it is set by the holes, not the numbers; +1.85 drawn), cap
  0.93 mm (0.74–1.68), letters 0.92 of the cap wide, pitch 1.07; near the next
  frame (+5.85 to +6.07) a code after even numbers ("C63" after 2, "C80" after
  18 and 26, "CA24" after 28) and the roll length in small digits (0.55 mm,
  1.16–1.71) after 3, 19 and 27 ("24", "36"), nothing after 1 and 29.
  Stripes along both perforation rows: a red line 0.37 mm wide through the
  middle, continuous; two green lines 0.3 mm wide 0.69 mm either side, on for
  four perforations of eight, from about +0.6 to +4.6 after the number on
  the 2015 roll (both frames). Print yellow (251, 251, 82 in the 2015
  positive), stripes red (241, 57, 30) and green (124, 235, 43).
- The text edge's four-frame cycle (2026-11-29, six frames of the 2019 roll
  and the 2015 roll): a roll code after numbers that leave 2 over 4 ("C80"
  after 14, 18, 26, 30 in 2019; "C63" after 2 in 2015), "CA24" after numbers
  divisible by four (24, 28), the roll length after those that leave 3 (15,
  19, 27, 31; 3), nothing after those that leave 1 (29; 1). Drawn so, with the
  2019 roll's "C80"; "CA24" is the same on both C200 and Vista rolls of these
  years but "CA23" on another C200 roll, so it is a roll code as well.
- Approximate: the roll code differs from roll to roll ("C80", "C63"): the
  newest is drawn for every roll; the roll length is drawn "36"; the green
  lines' phase is the 2015 roll's (the 2019 roll shows a green run 3.5
  perforations long on one frame only, not enough to place it); letters are
  the `grid` set.
- Vista plus 400 ("400N", fourth pass): rpavich 2017 (Flickr 32883738873,
  a whole 24-exposure roll contact-printed) and Mark Cassino 2022 (Flickr
  52367718174): the same cycle with "H70" / "H74", "CH25" and "24";
  `agfaVista_400N_vs_Vista400_rpavich2017.png`.
- Left out: Vista 100 and 800, and the earlier Agfa prints
  ("AGFA VISTA 400-C", green triangles between the holes, 2010–2014; "N A 0 3
  4 4" with red crosses, Flickr 4746476621). Comparisons:
  `agfaVista_vs_Vista200_TonyKemplen2015.png`, `agfaVista_vs_Vista200_UllaM2021.png`.

**Fomapan (`fomapan`)** — current print (from 2021), Fomapan 100 and 400;
Fomapan 200's own print in the ninth pass

- References (kept locally, not in the repository): Fomapan 100 negatives on
  [Fat Films Lab](https://fatfilms.co.uk/products/new-b-w-film-developing)
  (page image of 2026, numbers 5–67 of one roll), a Fomapan 400 roll from a
  Pentax 17 on [Reddit](https://www.reddit.com/r/AnalogCommunity/comments/1ivs6zx/fomapan_400_edge_numbering/)
  (2025, numbers 28–45), Fomapan 400 on Flickr
  [51304889105](https://www.flickr.com/photos/40522311@N03/51304889105/)
  (georgsfoto, taken July 2021, numbers 56–59 and batch "0108").
- Older print, not drawn: Fomapan 100 [8020052300](https://www.flickr.com/photos/kblh-mlog/8020052300/)
  (2012), Fomapan 200 [8910618156](https://www.flickr.com/photos/web-rettung/8910618156/)
  (2013) and [51913784371](https://www.flickr.com/photos/oburrozurra/51913784371/)
  (taken February 2020), an expired Fomapan Action 400
  ([51256561679](https://www.flickr.com/photos/tomhusa/51256561679/)). Thin,
  narrow numbers, the name about twice as wide (4.4 perforations), the batch
  digits two perforations apart, the group about 40 perforations long. The
  change falls between February 2020 and July 2021.
- Measured (current print, perforations along the film, mm from the edge):
  one edge carries a bold number every **four** perforations, counting on
  along the roll (a 36-exposure roll runs to about 72; one number per
  half-frame picture on the Pentax 17 roll), 0.70 of a pitch past a hole's
  left edge on all three rolls, cap 1.16 mm between 0.70 and 1.86 mm from the
  edge (Fat Films 0.80–1.94, georgsfoto 0.62–1.79), digits 0.8 of the cap
  wide. No "A" numbers, arrows, wedges or DX bars on any of them. The other
  edge is blank except, once every 24 numbers (96 perforations), a group:
  "FOMAPAN" in capitals 1.30 mm tall (0.52–1.82 mm), letters 1.70 mm apart,
  11.2 mm long; the speed ("100", "400") one digit every 1.04 perforations;
  the batch number ("0216", "0116", "0108") one digit every 1.65
  perforations. Measured from the number whose remainder over 24 is 3, on
  the Fat Films roll: the name at +1.25, the speed at +13.65, the batch at
  +26.1. The group sits at the same place against the numbers on all three
  rolls: batch at 9.52, 9.59 and 9.21 numbers past a multiple of 24 (Fat
  Films, Pentax 17, georgsfoto), and the Fat Films roll shows two names 23.5
  numbers apart. Print white (a B&W negative's print is dense).
- So one photo's border shows the whole group only on frames near it (frame
  51 shows the name, 53 or 54 the speed, 31 part of the speed, 63 nothing on
  that edge), as on the film; a contact-sheet strip runs the numbers and the
  group along the film.
- Approximate: within the group, the Pentax 17 roll prints the name 1.1 and
  the speed 2.2 perforations later than the Fat Films roll, georgsfoto's
  batch 1.3 earlier; the Fat Films positions are drawn. The 24-number period
  rests on one roll's two names and the three rolls' agreement, not on a
  longer run. Letters are the `grotesk` set narrowed, not traced; the batch
  number is the reference roll's ("0216" for 100, "0116" for 400). Fomapan
  200 prints the older layout to this day and draws it (ninth pass). The number at the photo is the panel's frame number, then
  one more every four perforations; which hole of the frame it falls on
  depends on the camera (1.7 drawn: the Fat Films camera put it 1.9 after
  the picture's edge).

**Kodak Vision3 (`kodakVision3`)** — 5219 500T, 5207 250D, 5203 50D (cine
negative respooled for still cameras)

- References: Kodak's [35 mm KeyKode diagram](https://www.kodak.com/content/products-brochures/Film/post-production-35mm-keycode-diagram.pdf)
  (2022, current format) and [film identification table](https://www.kodak.com/en/motion/page/keykode-id-table/)
  (EJ 5219, EN 5207, ER 5203); a whole 5203 roll on a light table
  ([photo.stackexchange](https://photo.stackexchange.com/questions/76707/green-fog-in-color-negative-scan),
  Aram Hăvărneanu, 2016, CC BY-SA 3.0; keys 8828–8830 and the mid-foot
  numbers, manufactured 2012); 5219 on Flickr [14083695025](https://www.flickr.com/photos/mohawkedgeekcris/14083695025/)
  (2014, "EASTMAN 5219 304 02201 18 173 2013" and hyphens) and
  [30078776796](https://www.flickr.com/photos/rubbernglue/30078776796/)
  (2016, hyphens before "EJ 07 7020 4499•"); 5207 [3644962920](https://www.flickr.com/photos/26000545@N02/3644962920/)
  (2009, "EN 18 1402 6869•" and bar code) and Hashem McAdam's
  [exaframe](https://www.exaframe.com/blog/filmborders) sample (2020, dash
  before "EN 28 2486 9108"); 5203 on [35mmc](https://www.35mmc.com/27/12/2023/5-frames-with-wp-tech-100-and-a-repaired-xa2/)
  (2023, "EASTMAN 5203 096 02402 17 177 2023", the same five groups as
  2012, so the 2012 roll is the current format).
- Measured (light table, perforations from the key number's first letter,
  0.17–0.20 of a pitch past a hole's left edge; mm from the edge): one edge
  only, nothing on the other. Every 64 perforations: the key number
  "ER 04 8812 8829•" from 0 to 5.0, cap 1.6 mm (0.26–1.86), digits 1.15 mm
  wide 1.55 apart, word gaps 2.0 mm, a round dot; its bar code from 6.04 to
  10.97, 0.32–1.95 mm; the manufacturing line "EASTMAN 5203 014 01201 14
  177 2012" from 15.47 to 20.5, cap 0.92–1.0 mm (0.6–1.55), narrow
  letters 0.68 mm apart (the 5219 frame agrees: 24.5 mm long, hyphens 5.88
  and 9.89 perforations after "EASTMAN", against 5.88 and 9.88 on the
  roll); the mid-foot number "ER 04 8812 8829+32 •" (cap 0.97 mm,
  0.52–1.49) from 34.28, its bar code from 38.04, exactly 32 after the
  first (both strips); frame-index hyphens 1.2 mm long at 0.9–1.15 mm every
  four perforations from 1.35, left out where they would meet the other
  print (seen at 13.35, 21.35, 25.35, 45.35, 49.35, 53.35, 57.35 and 61.35;
  Kodak: "not printed when it interferes"). The count goes up by one a
  cycle (8828, 8829, 8830 on consecutive strips; Kodak: one per foot). The
  print is exposed on the film, so pale cream in a positive (5219 scans).
- Along a film: a still camera's frames are eight perforations, so one
  photo's border shows an eighth of the cycle: the frame number places the
  photo along the film (frame 32 starts a cycle with the key number, 31 shows
  two hyphens, 36 the mid-foot number); a contact-sheet strip runs the
  cycle on from its first picture.
- Approximate: the bar codes are bars and spaces of one to four modules
  from a seeded pattern, not a decodable USS-128 KeyKode; the key prefix,
  counts and manufacturing lines are those of the reference rolls (5207's
  manufacturing line was not seen and is not drawn); letters are the `grid`
  set, Kodak's are rounder; the cycle's place against frame numbers is
  arbitrary (the film's own place depends on where the roll was cut).
- Left out: the match-check symbols (Kodak places two at random in each
  foot: "#", "↑", "[", "■", "△", "$" on the roll), and the older KeyKode
  format of Kodak's diagram.

**CineStill (`cineStill`)** — 800T, 400D, 50D, later rolls

- References (Flickr; kept locally): 800T [54284730212](https://www.flickr.com/photos/grimesmc/54284730212/)
  (Jay Smith, 2025) and [52713899704](https://www.flickr.com/photos/thart2009/52713899704/)
  (Tom Hart, 2023, CC BY 2.0); 400D [54881331048](https://www.flickr.com/photos/40940504@N06/54881331048/)
  (Roger, 2025) and [53998201851](https://www.flickr.com/photos/jacklandau/53998201851/)
  (Jack Landau, 2024). Four rolls, two stocks, the same wordmark and
  numbering. A 50D roll of 2024 ([Lomography](https://www.lomography.com/photos/27537970))
  shows the same "34 ▶34A"; earlier rolls (2014–2016) carry Kodak's own
  Vision3 print and are drawn with the Vision3 style.
- Measured: Harman's layout (as Ilford and AgfaPhoto print it). Top edge:
  "CINESTILL 800T" every frame from −1.56 (−1.47 on Tom Hart's roll),
  square monoline capitals 1.4 mm tall, and the emulsion code "8034-11" at
  +3.47 ("-11" smaller on the film; 400D shows "…-11"). Bottom edge: the
  number, 0.58 of a pitch past a hole's left edge (0.60 and 0.59 on the
  other rolls), cap 1.66 mm; a wedge with a needle at +3.76 (both 800T
  rolls; 3.66 on 400D) and the smaller "nA" just after it. No DX code. The
  print is yellow in a positive (about 253, 245, 80; the 400D scan's
  wordmark paler).
- Approximate: both 800T scans and one 400D cut the film's top edge, so
  the heights of the name are inferred; the wedge is drawn as Ilford's
  triangle and needle, CineStill's is stepped and blockier; the numbers on
  the film are heavier. On the 400D scan the numbers 18 and 19 are 7.66
  perforations apart (the wordmarks 8.0); the 800T rolls show 8.0, which
  is drawn. The code is drawn for 800T only; 400D's and 50D's were not
  readable. CineStill BWXX is not mapped (not seen).

**Harman Phoenix (`harmanPhoenix`)** — Phoenix 200 (2023) and Phoenix II 200 (2025)

- References: Phoenix 200: [Valentín Sama](https://valentinsama.blogspot.com/2025/08/harman-phoenix-ii-ciertos-avances.html)
  (2025, the top strip of his comparison) and Reddit TankCoffee (2026);
  Phoenix II: Sama's middle strip (2025) and Ray Duffill (Flickr
  [55025927357](https://www.flickr.com/photos/hedonblog/55025927357/),
  55027003863, 55026822436, 2026). Kept locally.
- Measured (Sama's strips rectified at 25 px/mm, residual 0.02 mm; TankCoffee
  0.06 mm): the DX edge is Harman's: the number 0.55-0.59 of a pitch past a
  hole (both stocks, both rolls), 0.15-1.65 mm, digits 1.40 mm wide; a DX code
  from +0.75 (module 0.43 mm, two rows of about 1 mm from the edge to the
  holes), the wedge at +3.73-3.75, "nA" at +4.12-4.13 (0.46-1.50 mm), the
  half-frame code from +4.76. The other edge: "HARMAN PHOENIX 200" every frame,
  2.44 perforations before the number on both Phoenix 200 rolls ("HARMAN
  PHOENIX II 200" 2.80 before on Sama's strip and 2.64 on Duffill's, drawn
  2.72: both names centred on the number), cap 1.45
  (0.36-1.82), letters 1.08 mm at a 1.37 mm pitch, 1.36 mm between words, the I
  with serifs and Phoenix II's "II" as two of them; the emulsion code
  ("5673-11", "4216-12", bold digits, the suffix smaller) 3.45-3.47 after 2
  and 8 on Sama's strips, after 14 and 20 on Duffill's, not after 3 and 4 on
  TankCoffee's: n mod 3 = 2. DX decoded: Phoenix 200 105-1 (frames 3, 3A, 4,
  both rolls), Phoenix II 105-3 (frame 9, one roll). The print is blue on the
  negative and pale yellow in a positive (Duffill: 254, 252, 175).
- Approximate: Phoenix II's DX number rests on Sama's strip (Duffill's
  scans cut the bars; they agree on the name, its place, the code "4116-11"
  3.6 perforations after 20 and the rhythm); the film's
  wedge is drawn as Harman's stepped one; the "-11" on Phoenix 200 is
  underlined on the film, not drawn. Comparisons:
  `harmanPhoenix_vs_Phoenix200_ValentinSama2025.png`,
  `harmanPhoenix_vs_Phoenix200_TankCoffee2026.png`,
  `harmanPhoenix_vs_PhoenixII_ValentinSama2025.png`.

**Unbranded (`plain`)**: Kodak's numbering (numbers, arrows, measured as
above) without text or DX code, for re-spooled and rebranded rolls.

### Left out

A second collection of 85 rebate images (37 stocks, two credited sources each)
was gathered on 2026-11-28; from it Ilford current production, Kodak B&W,
Kodak E100 and the Kodak colour negative wordings were measured. Still not
drawn:

- The earlier Vista prints and Vista 100 / 800: see Agfa Vista 200 above.
- Kentmere 100 and 200: drawn since the fourth pass (see Kentmere).
- Kodak Elite Chrome Extra Color ("KODAK EBX") and Elite Chrome 200
  ("KODAK ED-3"): drawn since the seventh pass (stocks of `kodakSlide`).
- Lomography Color Negative: 100 ("100-2") and 800 ("CN 800-1") are drawn
  since the ninth pass (`lomography`). Still out: Color Negative 400 (three
  2024–2025 frames captioned 400, Flickr 54653426700, 54574027321,
  54701015860, Fulvio Casiraghi, read "100-2"; stantheman1976's 2023 roll
  "400-3"; a 2019 roll, 48835939438, "400N" with stripes, Agfa Vista 400's
  print) and the 2010-2013 print.
- Harman Phoenix 200 and II: drawn since the fourth pass (see Harman Phoenix).
- Leads from `codex-refs5/` (2026-11-29) not measured yet, with the rolls the
  report lists (not yet verified on the images): Rollei Retro 80S and the
  older Retro 400S print (see the eighth pass), Lomography
  Color Negative 100 / 400 / 800 of 2010-2013 ("100 87-3", "400 87-7" and
  "87-13", "800 87-10", with red "+" and dots: one print across five to six
  rolls each, unlike the 2019 and 2024-2025 rolls), Lady Grey ("B&W 400", two
  rolls 2012), Earl Grey (numbers only), Lucky SHD 100 ("LUCKY SHD100 NEW",
  three small images), Konica VX (two rolls, two wordings), older Kodak Gold
  ("200-6 KODAK" / "GOLD 200-6", "100-5": one roll each), Kodak Max ("GC
  400-8", one roll), ProImage 100, CineStill 50D and BwXX / Double-X 5222
  (Kodak's cine "KE" key numbers; CineStill's own "CINESTILL BwXX" in a
  humanist sans on two rolls, needing a lower-case w), Fomapan 200 (2014-2018
  rolls: the older print), Foma Ortho 400 (one roll).

### Adding a style

Add a record to `EDGE_MARKING_STYLES` (a new id, never a renamed one), its
label key in `i18n.js` (zh, en, ja), its films in `EDGE_FILM_MENU` and their
`<option>`s in `index.html`, its brand
words in `STYLE_RULES`, its verified edge prints in `KNOWN_EDGE_PRINTS`; new
letters go into a set in `edgeGlyphs.js`. Measure on images of real film
first and list them here; pin the new style's frame in
`sprocketFrame.test.mjs`.

## Film strips on the contact sheet (2026-11-28)

With **Film edge and markings** ticked (the default), a 35 mm or half-frame
contact sheet lays the roll out as a lab cuts it: strips of six frames
(twelve half-frames), each strip one length of film, one under the other.
120 and panoramic layouts keep the grid (with a border per frame when ticked).

- Geometry (`sprocketFrame.js`, `filmStripGeometry` / `composeFilmStripAsync`):
  frames eight perforations (38 mm) apart, the cut half-way between two
  frames; a 3:2 picture is the camera's exposure, 36.3 × 24.2 mm
  (`STRIP_PICTURE_HEIGHT_MM`), so 1.7 mm of film lies between pictures, the
  median that real strips show (see the neighbouring frames below; since the
  ninth pass, before it 2 mm). The pictures keep their pixels: only the film
  around them is drawn 0.8 % smaller than at 24 mm. The custom border's
  strips (every setting saved before styles) keep 36 × 24 mm windows and
  2 mm gaps, byte for byte; half-frame pictures 18 × 24 mm, four
  perforations (19 mm) apart, as before (no half-frame gap measured). The perforations run
  through the whole strip at one pitch; the film base, the holes, the edge
  markings, DX and overexposed perforations are drawn once over the whole
  strip with the border panel's settings, never by joining single borders.
- Numbers: every frame carries its own number (the photo's number, the
  number read from its film edge under Auto, or the panel's number counted
  on). The film's printing does not change with the camera: on a half-frame
  strip the numbers still come every eight perforations, with "nA" between
  them on the second picture of each pair. One frame beyond each cut is
  numbered too, so printing that runs over a cut is there as on cut film.
  A film that numbers every four perforations (Fomapan) counts on along the
  strip from its first picture's number, two numbers to a full frame and one
  to a half-frame, whatever the later pictures' own numbers; its name, speed
  and batch number fall every 24 numbers, so about every other strip of a
  roll carries them.
  Ilford Delta's three-frame cycle goes by each frame's own number, as the
  film's does (the line after numbers divisible by three); so do Agfa Vista
  200's code (even numbers) and roll length (numbers that leave 3 over 4),
  and Rollei RPX's emulsion code (multiples of eight).
  Kodak Vision3's 64-perforation cycle runs on unbroken from the first
  picture's place on the film (its frame number, eight perforations a
  frame): a six-frame strip shows most of one cycle, the key number, bar
  codes and manufacturing line where they fall.
- Style: a strip takes the edge style, text and DX of its first photo; under
  Auto, of the first photo of the strip whose film was recognised (one strip
  is one film).
- Pictures: a picture whose orientation differs from the window (a portrait
  photo in a 36 × 24 window, a landscape one in a half-frame window) is turned
  a quarter **clockwise**; every picture is fitted inside its window, centred,
  never stretched or cropped; the rest of the window is film. A frame that
  failed leaves film in its window. The pictures are copied in last.
- Page (`contactSheet.js`, `layoutContactSheetStrips`): strips at one scale
  that fits a six-frame strip to the text width, left-aligned, 12 % of a
  strip's height apart; A4 holds seven strips (42 frames, a 36- or 38-frame
  roll on one page), Letter six. The last strip is as long as its frames. The
  frames are rendered at twice their printed size
  (`contactSheetFrameTarget`), each strip composed at that size and scaled
  onto the page. Header, footer and page numbers as before; no caption row
  (the numbers are on the film). The perforations take the border panel's
  hole colour (white by default), as the single-photo border does.
- Memory: a page is built strip by strip; a strip's frames are dropped once
  it is composed and a page's strips once it is encoded.

## The neighbouring frames (2026-11-29)

One switch in the border panel, **Show the edges of the neighbouring frames**
(on in a new session since 2026-12-03, off in a setting saved without it;
saved with the other border settings), makes the
single-photo border look like a scan of a cut strip taken a little wide: the
film runs on past the picture to the photo before and the photo after.

- Geometry (`sprocketFrame.js`): on each side `NEIGHBOUR_FRAME_GAP_MM` (1.7)
  of film, then `NEIGHBOUR_FRAME_SLIVER_MM` (4) of the neighbour, cut by the
  edge of the image; the film keeps its width and the photo its place
  (`sideMargin` = gap + sliver). The gap is what strips show, not the 2 mm
  of the 38 mm pitch less a 36 mm gate: eleven gaps on eight rolls rectified
  at 30-40 px/mm (`.cache/edge-styles/rect/`: DSC_8800 1.77 and 1.45,
  DSC_8798 1.55, DSC_8806 2.05 and 1.73, kbug 1.52, hp5_ti 1.40 and 1.85,
  hjs 1.87, fp4_lr 1.83 and 1.43 mm; median 1.7), since cameras expose a
  little more than 36 mm. The sliver is a little more than the 3 mm DSC_8798
  shows before its holder. The holes, edge print, frame numbers, half-frame
  marks and DX code are drawn over the whole width as before, so the
  neighbours' numbers (one less, one more) and the print of their frames fall
  where the film has them; a strip of the same three frames prints in the same
  places (`sprocketFrame.test.mjs`).
- Pictures: `options.neighbourFrames = { previous, next }`, each an ImageData
  or what `neighbourFrameEdges` keeps of one (the two ends of its long side,
  as deep as a sliver reaches). A neighbour whose orientation differs from the
  photo's is turned a quarter clockwise, as on a contact-sheet strip; it is
  scaled to the picture's 24 mm (linear when enlarging, by area when reducing),
  its edge set against the gap, and copied in with the photo after everything
  else, so no border effect touches either. A portrait photo turns its film and
  its neighbours with it: the photo before lies below, as the film's print
  reads. A side without one (the first or last photo, one that failed) is film.
  Overexposed perforations take the neighbour's light beside it.
- Which photos (`main.js`, `rollNeighboursOf`): the ones beside it in the
  order the Studio shows the roll, the earlier one before whichever way the
  list is sorted; where the photos' frame numbers are known (typed, or read
  from the film edge) and run the other way, as on a roll scanned from its
  end, the two change sides.
- Rendering: each neighbour in its own recipe through the next-photo
  preview's path (`processFileWithSettings` with `previewMaxDimension` and a
  half-size RAW decode where the recipe allows), never a second
  full-resolution conversion, and only its edges are kept (a few MB). The
  preview uses 1200 px renders (the next-photo preview itself when it is
  current), loaded in the background on the background workers; an export
  renders 4800 px (a 60 MP RAW's half-size decode) and keeps them in a 64 MB
  cache by recipe, so in Export All each photo is rendered once for both of
  its neighbours. A batch lane renders them first, inside its own memory
  reservation and before its frame is decoded; a single export before its own
  planes. One that cannot be made leaves film; it never fails an export.
- The same photo in every path: an export's neighbour is drawn with the
  recipe and measurements of that photo's own export. Where the export
  measures on the full-size positive (the expired-film analysis of a photo
  nobody opened, which the export then keeps in the recipe; the automatic
  gray point of an unopened colour negative), the export's own stages run
  once first (`borderNeighbourRecipe`), keep the analysis as the export
  would, and the reduced render takes those values instead of measuring
  itself; Export All hands each frame's measurements over. Before, a
  neighbour measured on its reduced render and differed from the one drawn
  after its photo's export had measured itself (up to 4 levels in PNG, mean
  0.38, on L1002382; up to 7 in JPEG), so a single export and Export All
  disagreed. Now single export, Export All and repeated runs are byte for byte
  the same (four 60 MP frames). Against the neighbour's own export the sliver
  differs by what half resolution costs: mean 1.96 / 3.34 levels (p99 8 / 17)
  on L1002380 / L1002382, where the own export halved and enlarged again
  differs by 1.95 / 3.14 (p99 8 / 16); blurred over 4 px the difference is
  0.33 / 0.47 (p99 1 / 2), the mean tone +0.20 / +0.14. The preview
  measures on its own 1200 px render, as the light table does, unless the
  export's values are known. studio-smoke checks an unopened photo's
  neighbour before and after its export.
- Cost (M5 Pro, Leica M11 60 MP DNGs, PNG): a single export 1.1 s without
  the neighbours, 5.8 s with both rendered (one of them unopened and measured
  first), 1.1-1.7 s once they are cached; Export All of four frames 7.4 s
  without, 10.6 s with (8.4 s again with the cache).
- Contact sheets set their own frames side by side and ignore the switch.
  Since the ninth pass their strips draw the same 1.7 mm, keeping the
  frames eight perforations apart (the picture taken as 36.3 × 24.2 mm),
  where this mode keeps the photo at 24 mm and its neighbours 37.7 mm away.
  Comparison with a real strip: `.cache/edge-styles/neighbours/compare_real_strip_DSC_8800_vs_ours.jpg`.

## Natural film (2026-11-30)

One switch in the border panel, **Slight irregularities, as on real film**
(on in a new session; a setting saved before it has none and is drawn as
before, byte for byte), gives the drawn border the irregularities a scan of
real film shows. Everything was measured first; what a real strip does not
show is not drawn.

- `src/app/naturalFilm.js`: the measured amounts (`NATURAL_FILM`), the
  roll's and the frame's values, the gate's mask. A value comes from an
  integer hash of the roll (style, edge text, roll name and date) and of the
  frame number, computed with `+ - * /` and `Math.sqrt` only, so the preview,
  a single export, Export All, a contact sheet and the neighbouring frames
  draw the same border for the same photo in every engine. One strength,
  `edgeMarkings.natural` (0-1; the switch writes 1 or 0). At 0 none of it
  runs: every pin of `sprocketFrame.test.mjs` taken before stays.
- `src/app/sprocketFrame.js`: `applyNaturalMetrics` moves the film against
  the picture (holes, print and film shade together), `copyPictureWithGateSteps`
  puts the gate's shadow on the photo's outer band, `cutStripEndsSteps` cuts a
  strip's ends. `naturalGateOf` gives the display what it needs to mix the band
  the same way: `sprocketFrameCache.js` (byte for byte), the fast canvas path
  and the GL underlay (`borderUnderlay.js` `drawOverlay`, a third pass that
  blends the background over the photo by its alpha).

### What was measured

On strips rectified from their own perforations (`.cache/edge-styles/rect/`,
30-50 px/mm, hole-fit residual 0.004-0.07 mm): the Ultra Max strips
DSC_8800, DSC_8798, DSC_8806 (`r8800`, `r8798`, `r8806`) and the rolls
`fp4_lr`, `hp5_ti`, `k2_flo`, `k1_bravo`, `knutt`, `ph1h`, `ph2h`, `ph3h`,
`ph_tc`. The 39 frames of a Leica M11 camera scan of a B&W reversal roll are
framed inside the picture (no hole, rebate or gate edge in any), so they
served only as test photos. Full table with every value and image:
`.cache/edge-natural/measured_ranges.txt`; scripts `measure.py` and
`print.py` beside it.

| What | Real film | Drawn |
|---|---|---|
| Hole corner radius | 0.49-0.53 mm on eight rolls (KS nominal 0.50) | 0.50 (0.32 before) |
| Hole position off its grid | sd 0.0035-0.0038 mm, max 0.013 (r8800, r8798) | sd 0.004 along, 0.002 across, max three sd |
| Hole size | 1.988-1.990 × 2.783-2.785 mm, sd 0.002 | unchanged, no variation |
| Hole edge roughness | sd 0.002-0.003 mm | half the earlier wobble |
| Gate off the middle between the rows | -0.15 to +0.18 mm between cameras (eleven frames, seven rolls), ≤ 0.04 within a strip; on r8800 0.69 mm from the picture to the top holes, 0.39 to the bottom ones | ±0.15 a roll, ±0.015 a frame; holes and print move together |
| Frame pitch (the camera's advance) | 37.82-38.29 mm, sd 0.17 | the gate ±0.3 mm along the film a roll, ±0.2 a frame |
| Gap between pictures | 1.46-2.01 mm | 1.7 ± up to 0.4 (neighbouring frames, contact strips) |
| Gate corner radius | 0.13-0.36 mm (0-0.10 on one camera), corners of one frame up to 0.15 apart | 0.06-0.26 a roll, ±0.05 a corner, ≤ 0.32 |
| Gate edge, 20-80 % | 0.036-0.049 mm where the holes measure 0.017 | 0.025-0.045 a roll |
| Gate edge straightness | 0.2 mm-smoothed peak-to-peak 0.017-0.06 mm, 2 mm-smoothed 0.007-0.03 (scan noise included) | ±0.011 mm over 5 mm and ±0.004 over 0.35 mm, the camera's (65 %) and the frame's own |
| Print density along the strip | 0.91-1.07 of its mean (cv 2.6-3.7 %), a slow trend | ±5 % over 25 mm |
| Print band across the film | 0.39-0.46 mm between rolls; sd 0.02-0.05 within one | ±0.04 a roll, ±0.015 a frame |
| Print along the film against the holes | 0.1-0.45 perforation between rolls | ±0.25 mm a roll |
| Print edge, 20-80 % | 0.05 mm (Kodak), 0.07-0.13 on softer scans | the drawn blur × 1.0-1.3 a roll |
| Strip ends | straight, 0.6-2.4° off square (one sleeve photo, perspective not removed) | ≤ 1°, up to 0.35 mm in from the middle of the gap, 0.25 mm of film kept before a picture |

The photo: the gate's edge (its 50 % point) lies 0.04 mm inside the photo's
edge with the unevenness and round corners on top; **no pixel deeper than
0.2 mm of film (`NATURAL_FILM.gateBandMm`, under 1 % of the picture's
height) changes**, which `sprocketFrame.test.mjs` asserts pixel by pixel for
landscape and portrait photos and the neighbours. With the switch off no
photo pixel changes. The frame's size and the photo's place are the same
either way.

Not drawn: hole size variation, the gate's rotation against the holes
(0.2-3 mrad, not consistent between frames of one strip), the dark rim of the
holes' cut face (visible on clear-base negatives only, not on the black
rebate of a positive), dust or fibres in the holes (scanner dirt, and the
app removes dust), sprocket-tooth marks, light leaks.

### Checks and cost

- Print and holes keep apart: the closest print to a hole, over every style,
  eight frame numbers and three rolls, changes by at most 0.11 mm and never
  touches (a first version moved the holes without the print, and Ilford's
  name ran into them).
- 60 MP export (Leica M11 DNG, M5 Pro, Chrome, JPEG): Ilford 1.9-2.1 s off,
  2.0-2.2 s on; Kodak 1.5-1.7 s both; Fujicolor 1.9-2.0 s off, 2.1-2.4 s on.
  Composing the border alone (Node): +0.1 s.
- Long tasks: the export had one of about 105 ms (one glyph of the frame
  number rasterised at 60 MP) and with Fujicolor's stripes one of 50-60 ms
  (a blur mask spanning both perforation rows, 90 million pixels): both
  before this change and with the switch off. The glyph is now rasterised a
  few rows a step, each stripe row has its own mask and the blur steps by
  work: no task over 50 ms in any of the three styles, on or off, and the
  longest slice of a 60 MP border is 18-20 ms (was 42-47), same bytes.
- Comparisons in `.cache/edge-natural/`: `<style>_full_before_after.jpg`,
  `<style>_{gate_corner_tl,gate_corner_br,hole_row,edge_print_top,edge_print_bottom}_100pct.png`,
  `<style>_vs_real_scan.png` (a real strip and ours at its px/mm),
  `neighbours_*`, `contact_sheet_{before,after}.png`.
