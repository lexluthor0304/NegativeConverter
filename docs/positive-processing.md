# Positive processing and import detection

Positive film offers **Correct slide** (a lift of dark scans with a bounded highlight shoulder, and a balance of what is clearly tinted) and **Edit only** (no histogram/white-balance analysis). Neutral Edit only preserves input 16-bit RGBA samples. Explicit manual edits, looks, flat fields, retouching and export format choices still apply.

## What Correct slide corrects

Most positives people bring are finished: a lab's scan, a photo that was printed before. They have to come out as they went in. A camera's scan of a slide can be stops too dark, with the tint of its light. One picture cannot say for sure which of the two it is, so `silvercore/print/slideTones.js` expects rather than concludes: a small network (49 statistics of the picture's points in, 48 units, 11 KB) gives the exposure and the cast that are to be expected given that seven positives in ten need nothing. What stays below .12 stops or 1.2 % is left alone, so a photo that looks finished keeps its codes.

It is fitted by `scripts/print-model/fit_slides.py` on the 19,700 photographs of `docs/print-model.md`, each as it is and twice as a scan of a slide: up to 2.2 stops too dark (one in three is not), a little harder or softer, red and blue off by 6 % (one standard deviation), with grain. `NC_PRINT_DATA=<data> python fit_slides.py <work folder> --install`.

Measured on 1,500 photographs of that set (median / 80th / 95th percentile), and on 32 finished film scans that were never part of it:

| | before 2.0 | now |
| --- | --- | --- |
| finished photographs: colour moved by (ΔE76, colour only) | 1.9 / 7.5 / 13.3 | 0.0 / 0.5 / 1.6 |
| finished photographs moved by more than 5 | 29.7 % | 0.2 % |
| the 32 film scans: colour moved by | 2.0 / 5.3 / 8.4 | 0.0 / 0.3 / 0.9 |
| scans 0.7 and 1.5 stops too dark with a cast: left (from 14.6 / 20.6 / 25.4) | 8.6 / 12.7 / 16.6 | 7.7 / 10.5 / 14.9 |

A cast on a photo of normal lightness is lowered by a sixth to a quarter only, because it cannot be told from the colours of the scene; **Correct fading and casts**, the ring of prints and the grey picker are there for it. Photos edited with a colour model from before the print model keep the reading of that time (`finishPositiveAnalysis`), which took any set of near-grey points for grey.

The default positive model does not apply the negative model's blue hue adjustment. Film-base compensation remains exclusive to colour negatives. Shared analysis samples keep preview, crop and export consistent; changing positive mode invalidates cached analysis.

The gain and white balance are fixed at analysis time, so slider ticks reuse a prepared plane that already carries them; exports with gain exactly 1 fold the white balance into the curve LUT instead of running a separate pass (`docs/silvercore-conversion-cache.md`). Both are bit-exact.

New imports use a bounded pixel sample. An orange rebate provides stronger evidence for a colour negative; an orange mask can also be detected when the border is cropped away. Uniform clear monochrome rebates suggest B&W negative. Bare film that is pale but not orange on two opposite sides, the lightest thing of the scan in every channel beside a picture without deep blacks, is a colour negative without a mask (HARMAN Phoenix, or a lab scan with the mask taken out); it also gives the film base and the picture the colour analysis reads (`folder-import-and-film-type.md`, "Negatives without a mask"). Consistent DX film data takes precedence. Without polarity evidence, monochrome images are treated as B&W negatives at low confidence: they are flagged for review and a prompt asks for B&W slide when the photo is a slide or print. In a roll import, a B&W majority also types neighbouring frames without film evidence, and one toast offers **These are B&W slides** for those frames (see `folder-import-and-film-type.md`). Samples are block means, so demosaiced grain on 60 MP camera scans does not hide a neutral frame. Warm scenes and colour-corrected negatives can be ambiguous; a confidence label and manual override remain available. No accuracy percentage has been established on a representative labelled real-film corpus.

Detection applies to new photos and never-viewed batch exports. Saved settings, manual choices, undo and project recovery retain per-photo mode; a monochrome photo saved as a positive before monochrome meant B&W negative opens as a positive, with the "polarity uncertain" status line. The import checkbox lets a photographer explicitly apply the selected type to a uniform batch instead. Correction strength and AI reconstruction do not recover detail already clipped in the input.

## B&W positives (B&W slide)

Black-and-white reversal film (and a monochrome print) is the fourth film-type button, **B&W slide** (黑白反转片, 白黒リバーサル). In a recipe it is `filmType: 'positive'` with `positiveMonochrome: true` (`app/filmTypeOverride.js`: `isMonochromePositive`, `filmTypeChoiceOf`), so everything that asks whether a frame is a positive keeps its answer (no inversion, no film base, Correct slide / Edit only, no roll analysis), and a site that does not know the flag falls back to a colour positive, never to an inversion. A recipe saved before the type has no flag and stays a colour positive. The conversion mixes the channels to one grey with the B&W mix weights before anything reads them, as for a B&W negative (`silverAdapter.js` `monochromeConversion`, the whole-frame, transient, analysis-sample and band paths), uses the mono colour model, and keeps the positive white balance at 1, so every later stage sees R = G = B: preview, single and batch export, 8 and 16 bit, contact sheet and the border's neighbour frames. The GPU preview's grey mode is the B&W negative's grey table, so a B&W positive keeps the exact CPU display. Learned defaults have their own key (`bwPositive`), apart from colour slides and B&W negatives. Paper emulation stays off as for every positive.

How a frame gets the type:

- the button, and **Apply this film type to the whole roll** for every imported photo;
- the roll toast. A camera-scanned monochrome roll is typed B&W negative by the roll decision (`folder-import-and-film-type.md`); its toast's **These are B&W slides** turns exactly those frames into B&W positives in one undo step. The single-photo monochrome prompt names B&W slide;
- a film-edge read of B&W film with clear marks on a dense rebate: B&W film's edge print after reversal processing (`filmEdgeChoice`). It was dropped as contradictory before; it now types the frame B&W positive (`dx`, high), the review queue does not flag it, and the border's Auto style keeps the read.

There is no picture-only polarity detection. On the 2026-11-29 roll (39 frames of FP4 Plus developed as slides, Leica M11, the picture only, no rebate) and a B&W negative roll of the same camera (36 frames, client 20261129_bnw), measured on the linear scan in the central 80 %: the log-luminance median sits at 0.29–0.68 of the 1–99 % range on the slides and 0.39–0.90 on the negatives, the density range is 1.31–2.32 against 0.98–1.90, and the skew overlaps as well. None separates the two, so such a roll is typed B&W negative and fixed with the toast in one click. Its dense, grainy frames, which missed the monochrome tests and stayed colour positives outside the roll's reach, are now `nearMonochrome` and join it (`folder-import-and-film-type.md`): on that roll the toast names all 39 frames, where it named 32.

Validation: `node negative2positive/src/pipeline/bwPositive.test.mjs`, `node negative2positive/src/app/bwPositiveType.test.mjs`, `node negative2positive/src/pipeline/positiveProcessing.test.mjs`, `node negative2positive/src/analysis/filmTypeDetection.test.mjs`, `node negative2positive/src/app/rollFilmType.test.mjs`, `node scripts/smoke-test.mjs --positive-only` and `node scripts/smoke-test.mjs --bw-roll-only`.
