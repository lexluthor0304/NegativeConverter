# The print model

How a colour negative becomes a positive since 2.0. It replaces the per-channel
stretch of the earlier colour models as the default; recipes made with those keep
them and convert exactly as before.

`negative2positive/src/silvercore/print/` holds it: `filmLayers.js` (the film
side), `printBalance.js` with `printBalanceModel.js` (exposure, contrast and
balance of a frame), `printRoll.js` (of a roll), `printCurve.js` (paper),
`printLooks.js` (looks and film presets), `printAnalysis.js` (the engine's
per-channel form of it all).

## Why

The orange mask is not a tint. It is a positive image of the crosstalk of the
magenta and cyan dyes, coupled into the film so that it cancels when the film is
printed on paper that sees one dye per layer. A camera sees all three dyes in
every channel, and an sRGB file has been through a colour matrix on top. Dividing
by the film base and stretching each channel, which is what the earlier models
did, removes the mask's average colour and leaves its image: greys drift from
green in the shadows to magenta in the lights, and saturated colours turn towards
their neighbours.

So the print model works where each step is physically linear:

1. **Sensor light.** `S = P · T`. An sRGB scan goes back to an average camera's own
   primaries. A RAW decoded in the camera's own colour is there already; its film
   base says so (`primaries: 'camera'`).
2. **Density over the film base**, `D = log10(base / S)`. The mask, the scan light
   and its white balance end here.
3. **Unmixing**, `U = M · D`: one density per dye layer, scaled so that a stop of
   scene light is the same step in all three.
4. **Printing.** Four greys of the scene (`PRINT_GREYS`, −3.2 to +1.6 stops around
   an 18% grey) are found in each layer, and one smooth curve per layer passes
   through them onto paper. Exposure, contrast and colour filters act in stops of
   print light, as in a darkroom.

Steps 1 to 3 give a "clean negative": an sRGB-coded plane without mask or
crosstalk, which the exposure tools, the dynamic range stage, the GPU preview and
the band-wise export read like any other prepared negative.

## The film base

After step 2 an error of the film base is one shift per layer, and the greys found
in the picture take most of it back out. Bare film that was really measured still
helps, and a new photo has its base read from it wherever the scan shows some: beside
the picture, between the perforations, inside the opening of the holder, or around
the edge print (`src/app/clearFilmBase.js`; the crop's detection finds it,
`docs/auto-frame-regression.md`). Such a base is `bare: true`. It says where the toe
of the film begins, so shadows are read back along it, and it gives the balance five
more inputs. Without any, the clearest part of the picture stands in.

On 60 simulated camera scans in a holder the film was in view on 57 and was read on
55 of them, off by 0.014 stop in the median; the base taken from the picture was off
by 0.21, and by three stops where nothing in the picture is clear. In a roll every
frame keeps the base it was measured with: a camera on automatic exposure makes each
frame's film another brightness.

A base a person picked is never replaced, and recipes of the earlier models keep the
base they were made with.

## The balance

The four greys come from a small network (48 tanh units and a linear part, 55
inputs) over statistics of the picture: shift-free quantiles and spreads of the
three layers, how colour runs with density, the brightest and darkest areas.
Shift-free means that it judges the picture, not the scan's colour. The picture is
read whole and in five windows; where they agree on a grey it is surer. The network
answers with an expected error too, which weighs the frame in its roll and says when
a frame is worth a look.

A roll shares one film, one development and one scan light, so its frames
estimate the same crossover. `printRoll.js` takes the robust mean of the greys'
casts and lets a frame differ from it only as much as light differs between
photographs: along the line from warm to cool, and more when a well-measured
frame insists. Exposure and contrast stay each frame's own.

Photos that came in together need not be one roll. `printFilms.js` tells the films
among them apart by the colour of their base and of their greys in the scan, and every
film is matched to itself (`docs/roll-analysis.md`, "Which photos are one film").

The statistics are of the picture alone. A crop is one; without a crop the detection
still says where the picture lies (`imageArea`): holder, light panel and film edge would
pull the balance towards their own colour.

A strip that is scanned whole (`docs/scan-cells.md`) is one roll on one scan. Its
pictures are measured one by one and printed as one (`stripChannelData`): the film's own
balance and the middle exposure, found as for a roll, between the darkest black and the
lightest white of any of them. A frame that nobody exposed is left out. Read off a single
picture, the strip took over that picture's own colour: a field of yellow flowers turned
the others blue. On four simulated rolls cut into strips of six, the colour left in the
greys was 6.6 to 8.0 (C\*, median; 80th percentile 10 to 24) that way, and is 4.3 to 5.3
(7 to 9) with all of them read; every picture on its own gives 4.4 to 5.3.

## Black and white

A black and white negative has one layer and no mask. Its scan is mixed to one grey
(the user's filter weights) and read as density over the film base; `greyNegative.js`
finds the four greys on it, and the print is made on the same paper.

A second, smaller network does that (40 tanh units and a linear part): from how the
densities are distributed, from their means in 6 × 4 parts of the picture, and, where
bare film was measured, from where they lie over it. It answers for exposure and
development at once: a thin negative and a dense one of the same scene print alike.
The earlier models stretched the scan between its darkest and its lightest part, so
the middle greys fell wherever the film had put them, mostly far too light.

| 120 held-out photographs, each on a film of its own | earlier models | print |
| --- | --- | --- |
| Lightness against the photograph, ΔL* | 16.1 (24.0) | **6.2 (10.4)** |
| Mean error of the middle tones, L* | +22 | **−0.5** |

Median over the photographs, 80th percentile in brackets. Bigger networks and small
convolutional ones over the picture were tried and are no better (5.5 to 6.4 ΔL* in
cross-validation, against 5.2): what is left is that nobody can know how light the
photographer meant a scene to be.

Two things a colour print has are off here. The highlights are not lifted to white
(`WHITE_LIFT`): the network already answers for the print as a whole, and lifting on
top costs 1.1 ΔL*. And there are no filters: the warm to cool slider tones the
print, from brown (hue 78°) to blue (hue 270°), at the same lightness. The film
presets with coloured shadows and highlights are toned the same way; their hues were
a greenish 106° to 109° before and are 81° to 85° now, where sepia and selenium
prints lie.

## Looks and presets

A look is a small, deliberate step away from the measured print, never another
balance: `print-warm`, `print-frontier`, `print-noritsu`, `print-cine` add to the
user's own sliders. Film presets were made for the earlier models, whose flat
stretch they had to season heavily; on the print model they act with the shares in
`PRESET_SHARE`.

## Measurements

Simulated camera scans of known scenes: 60 cases with 12 films × 14 cameras × 9 scan
lights and random exposure, light, flare and white balance. The films are digitised
data sheets of real stocks (spektrafilm, below) that no network has seen; they serve
as the test only. Median over the cases, 80th percentile in brackets.

| | standard | neutral-axis | print | print, bare film measured |
| --- | --- | --- | --- | --- |
| Colour left in greys, C* | 6.4 (10.7) | 7.6 (11.6) | 5.9 (10.6) | **5.0 (9.7)** |
| Colour chart, ΔE2000 | 8.2 (10.3) | 8.1 (10.0) | 7.2 (9.3) | **6.5 (9.1)** |
| Colour chart, hue error | 13.9° (17.9°) | 12.3° (16.4°) | 9.8° (13.3°) | **9.1° (12.4°)** |
| Colour chart, saturation against the scene | 0.70 | 0.72 | 0.97 | **0.97** |
| Whole picture, ΔE2000 | 7.7 (11.1) | 7.6 (11.9) | 6.0 (9.5) | **5.7 (9.9)** |
| Median lightness, L* off the scene's | 27 (36) | 26 (36) | **9 (16)** | **9 (17)** |

Cropped to the picture, with no bare film in view, the third column reads 6.1 (10.6),
7.3 (9.2), 10.1° (13.3°), 0.99, 6.2 (9.5), 9 (17): nearly the same.

Film without a mask (24 cases): hue error 18.3° to 13.8°, saturation 0.48 to 0.82,
whole picture 8.5 to 6.6, lightness off by 33 to 13. Greys stay as they were (6.4 to
7.2): without a mask the old models had less to get wrong.

A frame takes 14 to 24 ms to analyse; the conversion itself runs through the same
tables as before.

Most of what is left is the balance of a single frame, which no picture gives away
completely: 0.27 stop in the median, 0.52 at the 80th percentile, 1.0 at the 95th.
A roll brings the 95th down to 0.83. On rolls of eight to twelve frames shot with
automatic exposure while scanning, the greys are off by 4.3 C* with every frame's own
base, 4.5 alone and 4.6 with one base for the roll.

Bigger networks were tried. One of two layers (96 and 48 units), fitted to two and a
half times the photographs with films far off among them, is 6 % better on photographs
held out of the fit, and 17 % on the films far off. On the films above it is no better:
rolls come out 2 to 3 % worse and aged film 17 % worse (9.8 to 11.5 ΔE2000). A small
convolutional one that sees the picture itself is 7 to 10 % better on the held-out
photographs, which is too little to show in a print.

`src/pipeline/printModel.test.mjs` repeats the comparison on a second, independent
simulation that needs no outside data (`test-fixtures/colourNegative.mjs`, dyes and
sensors as formulas): colour left in greys 2 to 6 against 8 to 20.
`src/silvercore/print/greyNegative.test.mjs` does so for black and white.

The same film scanned by a lab gives no truth to measure against. Real scans were
judged by eye beside the earlier models and an established converter's results.

## Fitting

Nothing below is shipped or needed to build the app. The numbers are fitted; all of
the code around them is written by hand and tested on its own.

```sh
export NC_PRINT_DATA=/path/to/data               # see the table
cd scripts/print-model
python3 fetch_scenes.py --count 20000             # photographs, as scenes
python3 fit_layers.py                             # prints SENSOR, UNMIX, LAYERS
python3 calibrate_films.py                        # the ranges films are drawn from

# The balance of colour negatives
for a in 0 1 2 3; do for p in 0 1 2 3 4; do python3 make_training.py $p $OUT/e$a$p --augment $a; done; done
for a in 0 1; do for p in 0 1 2 3 4; do python3 make_training.py $p $OUT/k$a$p --augment $a --camera; done; done
node features.mjs $OUT/e??; node features.mjs --camera $OUT/k??    # prefixes, without extension
python3 fit_balance.py $OUT --install

# The tones of black and white negatives
python3 fit_tones.py $OUT --draws 4 --install

# Which of the four kinds of film a scan shows (docs/folder-import-and-film-type.md)
for a in 0 1 2; do for p in 0 1 2 3 4; do python3 make_film_types.py $p $OUT/p${p}a$a --augment $a; done; done
python3 fit_film_type.py $OUT --epochs 24 --write ../../negative2positive/src/analysis/filmTypeModel.js
```

`features.mjs` runs the production code over the simulated scans, so the networks
learn from exactly what the app sees. Each script prints its five-fold error, by
photograph, before it fits all of the data. Python needs `numpy`, `scipy`, `pillow`,
`colour-science` and `torch`.

The films in the training data are nobody's product. `film_scan.py` draws each at
random from ranges that hold for C-41 films in general: where the dyes absorb and
where they should not, how the couplers cancel that and leave the mask, how steep the
layers are and where they begin. `calibrate_films.py` moves the middles of those
ranges until the average film has the constants of `filmLayers.js`. Black and white
films are drawn the same way in `fit_tones.py`: how they render colours, one in seven
through a filter, their curve, their base, exposure and development.

| In `NC_PRINT_DATA` | From | Licence | For |
| --- | --- | --- | --- |
| `scenes/` | the first 20000 photographs of the [Open Images V7](https://storage.googleapis.com/openimages/web/index.html) validation set, 240 px long; `scenes.csv` names every author | CC BY 2.0 | scenes. The balance uses the first 8000, the tones all but 12000 to 12299 |
| `rawtoaces-data/` | [AcademySoftwareFoundation/rawtoaces-data](https://github.com/AcademySoftwareFoundation/rawtoaces-data): camera sensitivities, training reflectances | Apache-2.0 | cameras |
| `spektrafilm/` | [andreavolpato/spektrafilm](https://github.com/andreavolpato/spektrafilm): published curves, sensitivities and dye spectra of film stocks | code GPL-3.0, profiles CC BY-SA 4.0 | the averages in `fit_layers.py`, and the test above |

The author of spektrafilm asks that no commercial AI model be trained on its tables
or their output, and none is: the networks have seen only films drawn at random. What
the app holds from it are averages over twelve stocks, 24 numbers in `filmLayers.js`,
with thanks to Andrea Volpato. The repository holds none of the data and no code from
these projects.

Changing `filmLayers.js`, `PRINT_GREYS`, `balanceStatistics` or `toneStatistics` makes
a network's weights stale: run the fit again. Changing any constant of the model
changes pixels, so raise `report.engine` in `scripts/agent.mjs` with it.

## Pictures

`light_table.py` makes the three frames of the first screen and `demo_roll.py` the
twelve scans in `negative2positive/test-fixtures/roll/`, which the website and the
stores show and which open in the app as a roll. Each photograph was exposed on a drawn
film, scanned with a drawn camera and printed by the app's own code.

The three frames of the first screen are NeoAnalogLab's own photographs, a street kitchen,
a taxi and a road in Japan, all taken on film. The files are not in the repository, and the
MIT license of the code does not cover the pictures made of them. The taxi's number plate is
painted over; do the same with any other that could be read.

The roll comes from:

- the app's own `test-fixtures/negative-sample.jpg`;
- photographs in the public domain (CC0) from Wikimedia Commons, "Images from
  Unsplash", by Bruno Nascimento, Florian Klauer, Thomas Gamstaetter, Jeremy Thomas,
  Văn Ngọc Tăng, Han Chau, Multa Media, Nadine Shaabana, Erwan Hesry, Emmanuel Julliot
  and Taduuda. `demo_roll.py` lists their titles;
- `test-fixtures/six-photographs.png` for the film type tests: six of the same.
