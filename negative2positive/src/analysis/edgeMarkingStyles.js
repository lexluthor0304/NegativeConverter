// Brand styles of the simulated film edge markings ("边字风格").
//
// A style is data: where each marking sits on the 35 mm rebate, in
// perforations along the film (one perforation pitch is 4.75 mm, a frame is
// eight) and in millimetres in from the film's outer edge, which letters it
// uses (edgeGlyphs.js), how big they are, and the colour the print takes in a
// positive of that kind of film. The renderer (sprocketFrame.js) reads these
// numbers; it has no branch per brand.
//
// Print dimensions follow real film, with approximations noted in
// docs/film-edge-rendering.md ("Edge marking styles"). A brand is listed only
// when scans or photographs of its rebate showed its edge print; brands whose
// look could not be confirmed are left out (LEFT_OUT_BRANDS) and their films
// resolve to the unbranded style under "auto".
//
// The ids are stored in settings, projects and batch jobs: never rename one.

export const EDGE_STYLE_AUTO = 'auto';
export const EDGE_STYLE_CUSTOM = 'custom';
export const EDGE_STYLE_PLAIN = 'plain';

// Positions along the film are perforations from the frame's anchor: the
// main frame number. `anchorPerf` places that number relative to the first
// perforation of the photo's frame. Its fraction is the film's: the printer
// sets the numbers at a fixed phase to the perforations (Kodak half a
// perforation past a hole's left edge, Ilford 0.92, Fujichrome 0.65). Which
// hole of the frame it falls on depends on the camera; the whole part is the
// one closest to what the reference cameras produced (Kodak's number 1.55
// perforations after the picture's left edge).
//
// `from: [a, b]` is the band a marking occupies, a to b mm in from the film's
// outer edge; b - a is the cap height of letters.

const KODAK_NUMBERING = Object.freeze([
  // Top (text) edge: the frame number, the same height as the brand text.
  { kind: 'number', edge: 'top', at: 0, from: [0.42, 1.58], glyphs: 'grotesk', stroke: 0.24, digitWidth: 1.0 },
  // DX edge: a larger number, then the code; half a frame on, "nA" over an arrow, then the code again.
  { kind: 'number', edge: 'bottom', at: -0.2, from: [0.40, 1.74], glyphs: 'grotesk', stroke: 0.24, digitWidth: 1.03 },
  { kind: 'dx', edge: 'bottom', at: 0.65, half: false },
  { kind: 'halfNumber', edge: 'bottom', at: 3.9, from: [0.88, 1.75], glyphs: 'grotesk', stroke: 0.24, digitWidth: 1.0 },
  { kind: 'arrow', edge: 'bottom', at: 3.68, from: [0.09, 0.56], lengthMm: 3.6, shaftMm: 0.13, headMm: 0.67 },
  { kind: 'dx', edge: 'bottom', at: 4.6, half: true }
]);

// Kodak Elite Chrome's stocks, printed heavier than Ektachrome E100.
const ELITE_CHROME = Object.freeze(['KODAK EB-3', 'KODAK EBX', 'KODAK ED-3']);

// Harman's half-frame wedge, on every film it prints (Ilford, Kentmere,
// AgfaPhoto, CineStill, Rollei RPX, Acros II): five blocks of 0.32 mm along
// the film, falling in height, the last a short needle into the "nA"
// (measured on Delta 400, Joel Sax 2015, and Rollei RPX 400, Johan 2016).
const HARMAN_WEDGE = Object.freeze([1, 0.8, 0.56, 0.34, 0.1]);

export const EDGE_MARKING_STYLES = Object.freeze([
  Object.freeze({
    id: 'kodakColor',
    labelKey: 'filmEdgeStyleKodakColor',
    brand: 'KODAK',
    filmKind: 'color',
    // Verified edge prints: Ultra Max 400 prints "GC 400" (DSC_8800/8798/8806),
    // Ektar 100 "KODAK EKTAR 100" (Commons, LoMit 2018).
    text: 'KODAK GC 400',
    // Read on the rebates: Portra prints its name (800 with "-3"), Gold 200
    // "GB 200-7", ColorPlus "200-8" (two references each, Flickr).
    // Pro Image 100 prints "KODAK PRO 100" after every frame (Flickr 49480268962,
    // yorgolee 2020; Reddit Horror-Safe9312 2026; read on 53937379115, 2024, and
    // 51814137806, 2022).
    // The older Kodacolor Gold 200 print, for old rolls: "GOLD 200-6" after
    // even numbers, "200-6 KODAK" after odd ones (Flickr 3575992680, avezink
    // 2009; "GOLD" after 2 on 38752306241, Brian Crawford 2017).
    stocks: ['KODAK GC 400', 'KODAK PORTRA 160', 'KODAK PORTRA 400', 'KODAK PORTRA 800-3', 'KODAK GB 200-7', 'KODAK 200-8', 'KODAK EKTAR 100', 'KODAK PRO 100', 'GOLD 200-6'],
    // Ultra Max, Gold 200 and ColorPlus turn their text round on every other
    // frame: "KODAK GC 400" after an even number, "GC 400 KODAK" after an
    // odd one (frames 21, 30, 31, 35, 36 of the Ultra Max strips; 17/18 of
    // Gold 200, 5/12 of ColorPlus). Ektar and Portra do not.
    alternates: { 'KODAK GC 400': 'GC 400 KODAK', 'KODAK GB 200-7': 'GB 200-7 KODAK', 'KODAK 200-8': '200-8 KODAK', 'GOLD 200-6': '200-6 KODAK' },
    alternateOn: 'odd',
    // A corrected positive of Kodak colour negative rebate shows the print
    // pale gold on black (Ektar 100, Commons "Color print film strip 03").
    letteringColor: '#ecd18b',
    dx: [95, 7],
    // Ektar 100 prints 95-11 (decoded on David Stoessel's 2015 roll, frame
    // 19, its frame number and parity agreeing; the DX database's "Kodak
    // EKTAR 100"). ColorPlus 200 and Pro Image 100 draw the database's
    // numbers (79-7, 78-9): no roll found shows both tracks of their bars.
    dxByStock: { 'KODAK EKTAR 100': [95, 11], 'KODAK 200-8': [79, 7], 'KODAK PRO 100': [78, 9] },
    dxEnabled: true,
    anchorPerf: 1.5,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      ...KODAK_NUMBERING,
      // The brand text follows the number by 1.37 perforations of space; the
      // older Gold 200 print's 1.60 after it (avezink 2009, rectified).
      { kind: 'text', edge: 'top', at: 1.78, atByStock: { 'GOLD 200-6': 1.6 }, from: [0.42, 1.58], glyphs: 'grotesk', stroke: 0.24, tracking: 0.21, wordSpace: 0.65, brandGap: 1.1, digitWidth: 0.72 }
    ])
  }),
  Object.freeze({
    id: 'ilford',
    labelKey: 'filmEdgeStyleIlford',
    brand: 'ILFORD',
    filmKind: 'bw',
    // Current production, measured on HP5 Plus scans of 2021 and 2026 (Flickr,
    // Mi Wo; Jack Landau) and read on FP4 Plus (2016, 2022): the text edge
    // carries "ILFORD HP5 PLUS" once every eight perforations, starting 1.27
    // perforations before the frame number on the other edge, with an
    // emulsion code ("5051-11") 3.66 perforations after the number; the
    // other edge a two-row DX code, the frame number, a small wedge and the
    // smaller "nA". Square, stepped capitals. Older rolls (a 1998 expiry,
    // 2004, 2008 and 2018 scans) print heavier round letters and no DX code;
    // that print is not drawn.
    text: 'ILFORD HP5 PLUS',
    // Pan F Plus (2009 contact sheet, Melissa Alicia; Flickr 33974795398,
    // Jason Miller 2019; 2024 strip, Reddit theradRussian3), XP2 Super (Flickr
    // 4936435459, kelly onassis 2009; 49767423482, Mel Buckpitt 2020;
    // 52833981971, Michael Khan 2023) and Ortho Plus (two 2026 rolls, Reddit
    // mndcee and Strindberg) print the same layout with their own names;
    // Ortho Plus prints no DX code and sets its longer name earlier, with the
    // code straight after it. SFX 200 (Flickr 9043744572, rmarvin4095 2013;
    // 53455563001, Jean-Marc Célinan 2024) prints its name every frame with
    // the code 4.9 perforations after the name's start, as HP5 Plus does.
    stocks: ['ILFORD HP5 PLUS', 'ILFORD FP4 PLUS', 'ILFORD PAN F PLUS', 'ILFORD XP2 SUPER', 'ILFORD ORTHO PLUS', 'ILFORD SFX 200'],
    alternates: {},
    // The emulsion code printed after the text (read on the references; a
    // list where rolls differ, newest first, one drawn per roll): Pan F Plus
    // "3879-11" after 11 (2019), XP2 Super "4151-11" after 2 (2020) and "1416"
    // after 5 (2009), Ortho Plus "4034-12" after 2 and 8 and "4759-11" (2026),
    // SFX 200 "5159-12" (2024) and "2149" after 11 (2013).
    // HP5 Plus: "4133-12" (Dante Candal 2026) and "5166-12" (Jay Smith 2025)
    // as well, read on the rectified strips; the first is drawn without a roll.
    codes: { 'ILFORD HP5 PLUS': ['5051-11', '4133-12', '5166-12'], 'ILFORD FP4 PLUS': '3803-11', 'ILFORD PAN F PLUS': '3879-11', 'ILFORD XP2 SUPER': ['4151-11', '1416'], 'ILFORD ORTHO PLUS': ['4034-12', '4759-11'], 'ILFORD SFX 200': ['5159-12', '2149'] },
    // A black-and-white negative's print is dense silver: white in a positive.
    letteringColor: '#ffffff',
    inkDensity: 1,
    // Decoded from the bars: HP5 Plus 109-9 (2023, 2025, 2026 rolls, frames 12,
    // 2 and 2A); FP4 Plus 109-12 (2026 roll, frame 7; Flickr 3778293844,
    // fitzhughfella 2009, frame 13; the DX database's 1756).
    dx: [109, 9],
    // Pan F Plus 109-13 (frame 1 of 2009, frame 7 of 2024), XP2 Super 110-4
    // (frames 5-8 of 2009, 3 and 3A of 2023), the frame number and parity
    // agreeing; SFX 200 108-7 (2013 roll, frame 12; one roll).
    dxByStock: { 'ILFORD HP5 PLUS': [109, 9], 'ILFORD FP4 PLUS': [109, 12], 'ILFORD PAN F PLUS': [109, 13], 'ILFORD XP2 SUPER': [110, 4], 'ILFORD SFX 200': [108, 7] },
    dxEnabled: true,
    // The number sits 0.41 of a pitch past a hole's left edge.
    anchorPerf: 1.41,
    // Neighbouring bars run together into solid blocks, as on Kodak's and
    // Delta's (the earlier "thin bars with gaps" was the blur of two cut scans).
    // Module 0.414-0.416 mm, fitted on the clock track of three sharp rolls
    // (HP5 Plus 2023 stantheman1976, 2025 Jay Smith, 2026 Dante Candal), whose
    // bars decode 109-9 with the frame number and A flag of their frames.
    dxGeometry: { moduleMm: 0.415, rowMm: 1.15 },
    elements: Object.freeze([
      // Two rolls that show the film edges (HP5 Plus 2021, Reddit carameIised;
      // FP4 Plus 2026, Reddit lrochfort): the text 0.33-1.78 and 0.40-1.86 mm
      // from the edge, letters 1.0-1.17 mm wide at a 1.38 mm pitch, 1.36 mm
      // between words ("ILFORD HP5 PLUS" 19.17 mm), stems 0.14-0.21 mm; the
      // number 0.17-1.65 and 0.12-1.74 mm, stems about 0.3 mm.
      // "ILFORD XP2 SUPER" starts 1.38-1.39 perforations before the number on
      // all three rolls; "ILFORD ORTHO PLUS" (22.3 mm) 1.55 and 1.59 (mndcee
      // 2026, frames 2 and 8), its code 1.4 mm after it. Pan F Plus 1.26 and
      // 1.40 (2019, 2024): HP5's place. "ILFORD SFX 200" 1.37 before 12
      // (rmarvin4095 2013, rectified).
      { kind: 'text', edge: 'top', at: -1.27, atByStock: { 'ILFORD XP2 SUPER': -1.38, 'ILFORD ORTHO PLUS': -1.57, 'ILFORD SFX 200': -1.37 }, from: [0.38, 1.83], glyphs: 'harman', stroke: 0.12, letterWidth: 0.84, digitWidth: 0.76, tracking: 0.19, wordSpace: 0.94 },
      // The emulsion code after the numbers that leave 2 over three (HP5 Plus
      // after 35 in 2021 and 26 in 2026; none after 36, nor after 6 and 7 on FP4
      // Plus 2026), Harman's rhythm on Delta, Kentmere, Acros II and Phoenix.
      // 3.45-3.66 perforations after the number on four rolls (2023-2026), its
      // digits 0.64-0.68 mm from the edge at the top (2023, 2025).
      // Ortho Plus: 3.44 after 2 and after 8 (mndcee 2026), none after 1 and 7.
      { kind: 'code', edge: 'top', at: 3.55, atByStock: { 'ILFORD ORTHO PLUS': 3.44 }, every: 3, onNumber: 2, from: [0.66, 1.76], glyphs: 'harman', stroke: 0.17, tracking: 0.18, suffixScale: 0.72 },
      // 0.12-1.74 (FP4 Plus 2026) and 0.05-1.82 (HP5 Plus 2025, Reddit tistatos).
      { kind: 'number', edge: 'bottom', at: 0, from: [0.12, 1.76], glyphs: 'harman', stroke: 0.19, tracking: 0.14, digitWidth: 0.82 },
      // Ortho Plus prints no bars; its numbers, wedge and "nA" stay in place.
      { kind: 'dx', edge: 'bottom', at: 0.84, half: false, exceptStocks: ['ILFORD ORTHO PLUS'] },
      { kind: 'triangle', edge: 'bottom', at: 3.83, from: [0.72, 1.6], lengthMm: 1.6, steps: HARMAN_WEDGE },
      // Half-frame digits 1.02 mm tall, 0.86 mm wide, stems 0.22 mm; the wedge
      // 1.54 x 0.92 mm (HP5 Plus 2023, stantheman1976, 189 px/mm).
      { kind: 'halfNumber', edge: 'bottom', at: 4.21, from: [0.68, 1.68], glyphs: 'harman', stroke: 0.2, tracking: 0.14, digitWidth: 0.86 },
      // The half-frame code 3.96-3.99 perforations after the frame's (2025, 2026).
      { kind: 'dx', edge: 'bottom', at: 4.82, half: true, exceptStocks: ['ILFORD ORTHO PLUS'] }
    ])
  }),
  Object.freeze({
    id: 'ilfordDelta',
    labelKey: 'filmEdgeStyleIlfordDelta',
    brand: 'ILFORD',
    filmKind: 'bw',
    // Ilford Delta 100, 400 and 3200: the DX edge as on HP5 Plus (number, DX
    // code, wedge, "nA", half-frame code at the same places), but the text
    // edge runs on a cycle of three frames, locked to the numbers: "DELTA 400"
    // and, further on, "PROFESSIONAL" after each number divisible by three,
    // "ILFORD" before and the emulsion code after the number two further on,
    // nothing beside the number between. Measured on Delta 400 (Flickr
    // 15799451301, aprilpo 2012; 23233360083 and 23833076616, Joel Sax 2015;
    // 23613347933 and 24144546001, Elliot Alder 2016; 34502854126, Mr Holga
    // 2017), Delta 100 (4338298822, 2010; 46918848415, 2019) and Delta 3200
    // (5503136490, 2011; 8090087169, 2012).
    text: 'DELTA 400 PROFESSIONAL',
    stocks: ['DELTA 100 PROFESSIONAL', 'DELTA 400 PROFESSIONAL', 'DELTA 3200 PROFESSIONAL'],
    alternates: {},
    // The emulsion codes of the newest readable rolls (400: 2017; 100: 2019);
    // no Delta 3200 code was readable.
    codes: { 'DELTA 400 PROFESSIONAL': '3446-11', 'DELTA 100 PROFESSIONAL': '4029-11' },
    letteringColor: '#ffffff',
    inkDensity: 1,
    // Decoded from the bars (frame number, A flag and parity agreeing):
    // Delta 400 109-8 (2015 roll, frames 12, 12A, 13A); Delta 100 109-15
    // (2010 roll, frame 25; 2016 roll, frame 29); Delta 3200 108-10 (2011
    // roll, frame 30A; Flickr 4475335173, Jay Versluis 2010, frame 27).
    dx: [109, 8],
    dxByStock: { 'DELTA 400 PROFESSIONAL': [109, 8], 'DELTA 100 PROFESSIONAL': [109, 15], 'DELTA 3200 PROFESSIONAL': [108, 10] },
    dxEnabled: true,
    // The number sits 0.37-0.39 of a pitch past a hole's left edge.
    anchorPerf: 1.38,
    // Neighbouring bars run together into solid blocks, as Kodak's do.
    // Harman's DX module 0.422-0.427 mm (HP5 Plus 2021 and 2026, Delta 400 2015).
    dxGeometry: { moduleMm: 0.424, rowMm: 1.15 },
    elements: Object.freeze([
      // After a number divisible by three: "DELTA 400" at +0.84, "PROFESSIONAL" from +4.42 to +7.58.
      { kind: 'text', edge: 'top', at: 0.84, every: 3, onNumber: 0, words: [0, 2], from: [0.26, 1.67], glyphs: 'harman', stroke: 0.15, letterWidth: 0.82, digitWidth: 0.75, tracking: 0.23, wordSpace: 0.93 },
      { kind: 'text', edge: 'top', at: 4.42, every: 3, onNumber: 0, words: [2], from: [0.26, 1.67], glyphs: 'harman', stroke: 0.15, letterWidth: 0.82, digitWidth: 0.75, tracking: 0.23, wordSpace: 0.93 },
      // Two numbers on: "ILFORD" 1.2 perforations before it, the emulsion code 3.6 after it.
      { kind: 'label', edge: 'top', at: -1.2, every: 3, onNumber: 2, always: true, value: 'ILFORD', from: [0.26, 1.67], glyphs: 'harman', stroke: 0.15, letterWidth: 0.82, tracking: 0.23 },
      { kind: 'code', edge: 'top', at: 3.6, every: 3, onNumber: 2, from: [0.6, 1.5], glyphs: 'harman', stroke: 0.16, digitWidth: 0.81, tracking: 0.2, suffixScale: 0.72 },
      // Digits 1.35 mm wide ("13" on the 2015 roll: 1.42 and 1.27 mm, 0.28 apart).
      { kind: 'number', edge: 'bottom', at: 0, from: [0.04, 1.75], glyphs: 'harman', stroke: 0.25, tracking: 0.16, digitWidth: 0.8 },
      { kind: 'dx', edge: 'bottom', at: 0.84, half: false },
      // A wedge 1.2 mm long with a needle on to the "nA" (Joel Sax's and Mr Holga's rolls).
      { kind: 'triangle', edge: 'bottom', at: 3.83, from: [0.52, 1.48], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.21, from: [0.5, 1.57], glyphs: 'harman', stroke: 0.25, tracking: 0.14, digitWidth: 0.95 },
      { kind: 'dx', edge: 'bottom', at: 4.94, half: true }
    ])
  }),
  Object.freeze({
    id: 'kodakBw',
    labelKey: 'filmEdgeStyleKodakBw',
    brand: 'KODAK',
    filmKind: 'bw',
    // Tri-X (Flickr, Vtumane 2017; Johan 2021) and T-Max (100TMX, Flickr
    // mark_snaps 2018; 400-2TMY, Flickr 2021): Kodak's numbering, text 1.76
    // perforations after the number, "nA" over an arrow, and no DX code.
    text: 'KODAK 400TX',
    // T-Max P3200 prints "KODAK P3200TMZ" after every frame (Reddit chrodo7
    // 2022; Flickr 8598407457, danasiaraven 2013, a contact sheet).
    stocks: ['KODAK 400TX', 'KODAK 100TMX', 'KODAK 400-2TMY', 'KODAK P3200TMZ'],
    alternates: {},
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [95, 7],
    dxEnabled: false,
    // On the Tri-X strip the number starts at a hole's left edge.
    anchorPerf: 2.0,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // The text edge is a little smaller than colour negative's: cap 1.04-1.07
      // mm on both Tri-X rolls (2017, 2020), "KODAK" 6.1 mm long.
      ...KODAK_NUMBERING.filter((element) => element.kind !== 'dx').map((element) => (element.edge === 'top' ? { ...element, from: [0.4, 1.47] } : element)),
      { kind: 'text', edge: 'top', at: 1.76, from: [0.4, 1.47], glyphs: 'grotesk', stroke: 0.24, tracking: 0.21, wordSpace: 0.65, brandGap: 1.1, digitWidth: 0.72 }
    ])
  }),
  Object.freeze({
    id: 'kodakSlide',
    labelKey: 'filmEdgeStyleKodakSlide',
    brand: 'KODAK',
    filmKind: 'positive',
    // Ektachrome E100 (Flickr, eddi_monsoon 2021; Tony Webster 2023): "KODAK
    // E100" after the number, "nA" over an arrow, no DX code; cream print on
    // the black rebate of a slide.
    text: 'KODAK E100',
    // Elite Chrome (discontinued 2012) prints its code in the same places,
    // every frame, in heavier strokes: "KODAK EB-3" (Elite Chrome 100; Flickr
    // 29871209888 and 42837852315, Ben Joyce; 7373609970, Red Kiwi 2012;
    // 7186167921, Daz 2012; 8727226118, aprilpo), "KODAK EBX" (Extra Color
    // 100; 5163595923, Marcus Butler 2010; 9421013909, sobetion 2012;
    // 6862198701, Josh Chen 2012; 6874751124, hodachrome 2012), "KODAK ED-3"
    // (Elite Chrome 200; 2121131989, Darlene 2007; 34155230631, 2017).
    stocks: ['KODAK E100', 'KODAK EB-3', 'KODAK EBX', 'KODAK ED-3'],
    alternates: {},
    letteringColor: '#efd9a4',
    dx: [95, 7],
    dxEnabled: false,
    anchorPerf: 1.35,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // Elite Chrome's text and numbers are heavier than Ektachrome's: "KODAK"
      // stems 0.38 mm and bars 0.26 on a 1.19 mm cap (EBX, Marcus Butler 2010,
      // 53 px/mm), 0.37 mm on the cross-processed EB-3 roll (aprilpo 2012);
      // drawn 0.30 of the cap (0.35 mm), Ektachrome's 0.24.
      ...KODAK_NUMBERING.filter((element) => element.kind !== 'dx').flatMap((element) => (element.kind === 'number' || element.kind === 'halfNumber'
        ? [{ ...element, exceptStocks: ELITE_CHROME }, { ...element, onlyStocks: ELITE_CHROME, stroke: 0.27 }]
        : [element])),
      { kind: 'text', edge: 'top', at: 1.84, exceptStocks: ELITE_CHROME, from: [0.42, 1.58], glyphs: 'grotesk', stroke: 0.24, tracking: 0.21, wordSpace: 0.65, brandGap: 1.1, digitWidth: 0.72 },
      { kind: 'text', edge: 'top', at: 1.84, onlyStocks: ELITE_CHROME, from: [0.42, 1.58], glyphs: 'grotesk', stroke: 0.28, tracking: 0.21, wordSpace: 0.65, brandGap: 1.1, digitWidth: 0.72 }
    ])
  }),
  Object.freeze({
    id: 'lomography',
    labelKey: 'filmEdgeStyleLomography',
    brand: 'CN',
    filmKind: 'color',
    // Lomography Color Negative as sold since about 2015, printed by Kodak's
    // printer: Kodak's numbering ("nA" over an arrow, DX bars) with a stock
    // code where Kodak puts its name. Color Negative 100 prints "100-2"
    // after every number (Reddit kwmcmillan 2018; Flickr 54759359252 and two
    // more frames of Fulvio Casiraghi's 2024-2025 roll, captioned 400 but
    // reading "100-2"); Color Negative 800 prints "CN 800-1" after even numbers
    // and "800-1 CN" after odd ones, as Kodak turns "KODAK GC 400" round
    // (Reddit dictaitor 2024, frames 16-17; Flickr 33865059304, photosby_leelee
    // 2017). The 2010-2013 rolls print another line ("100 87-3", "800 87-10"
    // with red crosses and dots), not drawn; Color Negative 400's current
    // line ("400-3") is on one roll.
    text: '100-2',
    stocks: ['100-2', 'CN 800-1'],
    alternates: { 'CN 800-1': '800-1 CN' },
    alternateOn: 'odd',
    letteringColor: '#ecd18b',
    // The DX database's numbers (Lomography CN100 1403, CN800 1402): the
    // outer bar track is cut on both 100-2 rolls and the 800 scan's bars did
    // not decode.
    dx: [87, 11],
    dxByStock: { '100-2': [87, 11], 'CN 800-1': [87, 10] },
    dxEnabled: true,
    // The number 0.76 of a pitch past a hole (Casiraghi, rectified).
    anchorPerf: 1.76,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      ...KODAK_NUMBERING,
      // "100-2" 1.87 perforations after the number, 5.05 mm long, 0.35-1.55
      // mm from the edge with the number (Casiraghi 2025, rectified at 20
      // px/mm, residual 0.008 mm); 1.85 after 25 and 26 by eye.
      { kind: 'text', edge: 'top', at: 1.87, from: [0.4, 1.56], glyphs: 'grotesk', stroke: 0.24, tracking: 0.21, wordSpace: 0.65, brandGap: 1.1, digitWidth: 0.72 }
    ])
  }),
  Object.freeze({
    id: 'fujifilmUs',
    labelKey: 'filmEdgeStyleFujifilmUs',
    brand: 'FUJI',
    filmKind: 'color',
    // Fujifilm 200 and 400 as sold since 2021 (made in the USA): Kodak's
    // layout and printer (Mark Frey's negatives on EMULSIVE, 2023, beside a
    // Kodak GC 400 strip), with "FUJI 200"/"FUJI 400" in lighter, narrower
    // letters than Kodak's, the top number narrow too, no stripes. Fujifilm
    // 200: Flickr 55666870630 (2026); Fujifilm 400: Flickr 54095652528 (2024).
    text: 'FUJI 200',
    stocks: ['FUJI 200', 'FUJI 400'],
    alternates: {},
    letteringColor: '#ecd18b',
    // The database's FUJICOLOR 200 code; not read off these films' bars.
    dx: [8, 1],
    // Fujifilm 400's bars decode 95-7 (2024 roll, frame 26, parity agreeing: the
    // same number as Kodak Ultra Max 400); Fujifilm 200's were not readable.
    dxByStock: { 'FUJI 400': [95, 7] },
    dxEnabled: true,
    // 0.13 and 0.45 of a pitch past a hole on the two scans.
    anchorPerf: 1.3,
    // Solid blocks as Kodak's (the Fujifilm 400 scan; the 200 one is too faint to tell).
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // Kodak's places; the numbers in the narrow, light digits of these films.
      ...KODAK_NUMBERING.map((element) => (element.kind === 'number' || element.kind === 'halfNumber'
        ? { ...element, stroke: 0.17, digitWidth: 0.6, tracking: 0.15 }
        : element)),
      { kind: 'text', edge: 'top', at: 1.68, from: [0.42, 1.58], glyphs: 'grotesk', stroke: 0.17, letterWidth: 0.8, tracking: 0.12, wordSpace: 0.65, brandGap: 1.1, digitWidth: 0.6 }
    ])
  }),
  Object.freeze({
    id: 'fujiSlide',
    labelKey: 'filmEdgeStyleFujiSlide',
    brand: 'FUJI',
    filmKind: 'positive',
    // Provia 100F prints "FUJI RDPⅢ" and, on the next frame, "RDPⅢ-043"
    // (stock code and emulsion number; John Elson's strips on Commons, 2009).
    text: 'FUJI RDPIII',
    // Velvia 50 prints "FUJI RVP50" (Flickr 6339965699, Karen Francisco 2011;
    // 6590759483, dy 2011), Velvia 100 "FUJI RVP100" (485586047, matt gilley
    // 2007; 407934634, shoegazer 2007; 49632062448, Billy Atmowidjaja 2015;
    // Reddit nathand1204 2026), 3.2 perforations after the number as Provia
    // does. Their emulsion line ("RVP50-5…", "RV…") comes after some frames
    // but not on a parity: after 22 on dy's roll, never after 20 and 21 on
    // Karen Francisco's; its digits were not readable. The name is drawn on
    // every frame.
    stocks: ['FUJI RDPIII', 'FUJI RVP50', 'FUJI RVP100'],
    alternates: { 'FUJI RDPIII': 'RDPIII-043' },
    alternateOn: 'even',
    // Slide film: the rebate is black and the print amber (mean of the three strips).
    letteringColor: '#caa23c',
    dx: [34, 13],
    // No DX barcode on the rebate of these strips.
    dxEnabled: false,
    anchorPerf: 0.65,
    // Velvia's numbers sit 0.07-0.12 of a pitch past a hole's left edge on four
    // rolls (2007-2015; 0.26 on a fifth, blurred), where Provia's sit 0.65.
    anchorByStock: { 'FUJI RVP50': 0.1, 'FUJI RVP100': 0.1 },
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // The same bold number on both edges, at the same place. Strokes 0.19-0.21
      // of the cap across, 0.25-0.28 down (Velvia 50 2011, Velvia 100 2015): 0.24.
      { kind: 'number', edge: 'top', at: 0, from: [0.06, 1.74], glyphs: 'gridChrome', stroke: 0.24, digitWidth: 0.95, tracking: 0.12 },
      { kind: 'text', edge: 'top', at: 3.2, from: [0.77, 1.70], glyphs: 'gridChrome', stroke: 0.14, tracking: 0.2, wordSpace: 1.8, digitWidth: 0.9 },
      { kind: 'number', edge: 'bottom', at: 0, from: [0.26, 1.87], glyphs: 'gridChrome', stroke: 0.24, digitWidth: 0.95, tracking: 0.12 },
      // Half a frame on: a small "36" (the roll length), an outlined arrow, "nA".
      { kind: 'label', edge: 'bottom', at: 3.02, from: [0.39, 0.90], glyphs: 'gridChrome', stroke: 0.2, value: '36', digitWidth: 0.9, tracking: 0.12 },
      { kind: 'outlineArrow', edge: 'bottom', at: 3.31, from: [0.45, 1.61], lengthMm: 2.57, stroke: 0.14 },
      { kind: 'halfNumber', edge: 'bottom', at: 3.9, from: [0.45, 1.67], glyphs: 'gridChrome', stroke: 0.24, digitWidth: 0.95, tracking: 0.12 }
    ])
  }),
  Object.freeze({
    id: 'fujiColor',
    labelKey: 'filmEdgeStyleFujiColor',
    brand: 'FUJI',
    filmKind: 'color',
    // Fujicolor made by Fujifilm: Superia 200 (Flickr 8439023084, 2013;
    // 16641180517, 2015; c't Digital Photography 22/2016) and Pro 400H
    // (Flickr 9283150390, 2013; 49692716807, 2020). One edge: the number,
    // the stock code ("S-200", "PRO400H"), "nA" and "FUJI"; the other: a DX
    // code with the number and "→nA" between. Coloured stripes run along
    // the perforation rows, different for each stock (stripes below).
    text: 'S-200',
    // C200 prints "200", Superia X-TRA 400 "S-400" (C200: Flickr 23297380040,
    // 2015; 32503911854, Ruud Welten; 12210026456, 2013. X-TRA 400: Flickr
    // 7849873466, 2012; 52220527040, 2022; Mark Frey on EMULSIVE, 2023).
    stocks: ['S-200', 'PRO400H', '200', 'S-400'],
    alternates: {},
    letteringColor: '#f0d75a',
    dx: [24, 3],
    // Decoded from the bars: Superia 200 39-1 (2013 roll, frame 15, both codes,
    // parity agreeing). C200's and Pro 400H's bars were not readable.
    dxByStock: { 'S-200': [39, 1] },
    dxEnabled: true,
    anchorPerf: 1.35,
    // Fujifilm's printer sets the DX code wider than Kodak's: module 0.444-0.460
    // mm on four rolls (Superia 200, X-TRA 400, Pro 400H, Vista 200; Kodak 0.40-0.41).
    dxGeometry: { moduleMm: 0.455, rowMm: 1.08 },
    // Stripes by stock: across the film relative to the middle of the
    // perforation row (positive toward the picture), along it on `on` of
    // every `period` perforations from the frame number.
    stripes: {
      'S-200': [
        { rows: ['top', 'bottom'], offsetMm: 0, widthMm: 0.14, color: '#e8829f', period: 8, on: [-1, 7] },
        { rows: ['top', 'bottom'], offsetMm: -0.68, widthMm: 0.14, color: '#5fd27e', period: 8, on: [-0.6, 3.4] },
        { rows: ['top', 'bottom'], offsetMm: 0.64, widthMm: 0.14, color: '#5fd27e', period: 8, on: [-0.6, 3.4] }
      ],
      'PRO400H': [
        { rows: ['top', 'bottom'], offsetMm: -0.1, widthMm: 0.9, color: '#dc5a55', period: 4, on: [0.45, 2.45] }
      ],
      // C200: a red line through the middle of the row, continuous, and two
      // green lines 0.7 mm either side of it, on four perforations of eight
      // (Welten and Joelsson rolls; Welten's phase is drawn).
      '200': [
        { rows: ['top', 'bottom'], offsetMm: 0, widthMm: 0.3, color: '#ec2c3c', period: 8, on: [-1, 7] },
        { rows: ['top', 'bottom'], offsetMm: -0.69, widthMm: 0.25, color: '#5fae1e', period: 8, on: [-3.4, 0.6] },
        { rows: ['top', 'bottom'], offsetMm: 0.71, widthMm: 0.25, color: '#5fae1e', period: 8, on: [-3.4, 0.6] }
      ],
      // Superia X-TRA 400: a thin green line 0.6 mm toward the film edge,
      // continuous, and a red band 0.75 mm wide just toward the picture, on
      // four perforations of eight (Donato and Frey rolls; Donato's phase).
      'S-400': [
        { rows: ['top', 'bottom'], offsetMm: -0.6, widthMm: 0.2, color: '#6cb82e', period: 8, on: [-1, 7] },
        { rows: ['top', 'bottom'], offsetMm: 0.27, widthMm: 0.75, color: '#f0412f', period: 8, on: [-0.97, 3.03] }
      ]
    },
    elements: Object.freeze([
      { kind: 'stripes' },
      // Sizes measured on C200 (Ruud Welten; Sara Joelsson 2015) and Pro 400H (2013;
      // the film edge visible): the bold number 0.31-1.75 mm (Pro 400H) and from the cut edge
      // to 1.90 (C200), "nA" 0.35-1.54 and 0.54-1.75, the stock code 0.73-1.68
      // and 0.94-1.85.
      { kind: 'number', edge: 'top', at: 0, from: [0.3, 1.78], glyphs: 'grid', stroke: 0.24, tracking: 0.1, digitWidth: 0.83 },
      // Strokes on the film (Pro 400H 2013, C200, X-TRA 400 2012): the stock code
      // and "FUJI" 0.13-0.16 mm (mean 0.15), the top "nA" 0.26 mm.
      // The stock code where each stock prints it (perforations after the number,
      // measured against the numbers on the same scans): C200 2.01, Pro 400H 1.61.
      { kind: 'text', edge: 'top', at: 1.75, atByStock: { '200': 2.01, 'PRO400H': 1.61 }, from: [0.85, 1.78], glyphs: 'grid', stroke: 0.16, tracking: 0.16, wordSpace: 0.8 },
      { kind: 'halfNumber', edge: 'top', at: 4.06, from: [0.52, 1.72], glyphs: 'grid', stroke: 0.217, tracking: 0.12, digitWidth: 0.95 },
      // "FUJI" 5.94 perforations after the number on the Pro 400H roll, 0.19 earlier than
      // the 6.0 measured before against the stock code's place.
      { kind: 'label', edge: 'top', at: 5.9, from: [0.85, 1.78], glyphs: 'grid', stroke: 0.16, value: 'FUJI', tracking: 0.16, always: true },
      // The DX edge's number 0.18-1.68 mm, "nA" 0.26-1.40 with the arrow at its middle.
      { kind: 'number', edge: 'bottom', at: 0, from: [0.18, 1.68], glyphs: 'grid', stroke: 0.24, tracking: 0.1, digitWidth: 0.8 },
      { kind: 'dx', edge: 'bottom', at: 0.59, half: false },
      { kind: 'arrow', edge: 'bottom', at: 3.68, from: [0.6, 1.06], lengthMm: 1.1, shaftMm: 0.14, headMm: 0.45 },
      { kind: 'halfNumber', edge: 'bottom', at: 3.92, from: [0.26, 1.4], glyphs: 'grid', stroke: 0.24, tracking: 0.12, digitWidth: 0.95 },
      { kind: 'dx', edge: 'bottom', at: 4.7, half: true }
    ])
  }),
  Object.freeze({
    id: 'rolleiRpx',
    labelKey: 'filmEdgeStyleRolleiRpx',
    brand: 'ROLLEI',
    filmKind: 'bw',
    // Rollei RPX 100 and 400 as Harman prints them (the layout of Kentmere
    // and Ilford's current print, "-11" emulsion codes): "ROLLEI RPX 400"
    // every frame on one edge, an emulsion code after 8 and 32 (2015 and 2016
    // rolls) but not after 24 (another 2015 roll) nor after 9, 12, 20, 21
    // and 33: drawn after the numbers that leave 8 over 24; the
    // number, a wedge with a needle and "nA" on the other; no DX code.
    // RPX 400: Flickr 28505674914 (Johan, 2016), 53779819185 (Neil Seager,
    // 2023); RPX 100: 20054800440 (Johan, 2015), 16979155837 (Lars Holte, 2015).
    text: 'ROLLEI RPX 400',
    stocks: ['ROLLEI RPX 100', 'ROLLEI RPX 400'],
    alternates: {},
    codes: { 'ROLLEI RPX 400': '3205-11', 'ROLLEI RPX 100': '2700-11' },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [0, 0],
    dxEnabled: false,
    // The numbers 0.38, 0.46 and 0.56 of a pitch past a hole on three rolls;
    // the text and the code keep their place to the holes (1.0 before one,
    // 4.05 after one), so they move with the drawn phase.
    anchorPerf: 1.47,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      { kind: 'text', edge: 'top', at: -1.47, from: [0.21, 1.64], glyphs: 'harmanSerif', stroke: 0.16, letterWidth: 0.81, digitWidth: 0.73, tracking: 0.23, wordSpace: 0.95 },
      { kind: 'code', edge: 'top', at: 3.58, every: 24, onNumber: 8, from: [0.52, 1.5], glyphs: 'harmanSerif', stroke: 0.17, digitWidth: 0.86, tracking: 0.2, suffixScale: 0.72 },
      { kind: 'number', edge: 'bottom', at: 0, from: [0.03, 1.78], glyphs: 'harmanSerif', stroke: 0.2, digitWidth: 0.75, tracking: 0.16 },
      { kind: 'triangle', edge: 'bottom', at: 3.81, from: [0.38, 1.29], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.2, from: [0.38, 1.4], glyphs: 'harmanSerif', stroke: 0.2, digitWidth: 0.8, tracking: 0.16 }
    ])
  }),
  Object.freeze({
    id: 'rolleiRetro',
    labelKey: 'filmEdgeStyleRolleiRetro',
    brand: 'ROLLEI',
    filmKind: 'bw',
    // Rollei's films not made by Harman (Retro 400S, Superpan 200, RPX 25),
    // as printed since about 2020: "ROLLEI RETRO 400S" and a roll code in
    // digits 4.55 mm apart on one edge, on a cycle of their own (the name
    // every 14 perforations, the code every 28), not locked to the frames; the number, a solid
    // triangle and "nA" on the other; no DX code. Retro 400S: Tony Kemplen
    // 2023 (Flickr 53285472263, four strips), Jim Hair 2026 (55149510049),
    // Jack Landau 2024 (54026076564); Superpan 200: Dave Whenham 2022
    // (52198111654), Ian Simpson 2025 (54800911987), Jean-Marc Celinan 2023
    // (53302780078); RPX 25: Howard Sandler 2026 (55473259816), Gerardo
    // Bonomo 2020 (gerardobonomo.it).
    text: 'ROLLEI RETRO 400S',
    stocks: ['ROLLEI RETRO 400S', 'ROLLEI SUPERPAN 200', 'ROLLEI RPX 25'],
    alternates: {},
    codes: { 'ROLLEI RETRO 400S': ['8054', '5052', '3526'], 'ROLLEI SUPERPAN 200': ['5021'], 'ROLLEI RPX 25': ['1498'] },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [0, 0],
    dxEnabled: false,
    // The numbers 0.70-0.83 of a pitch past a hole (Kemplen 2023).
    anchorPerf: 1.78,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // The name every 14 perforations, the code every second time, 2.65
      // perforations before Kemplen's number 3 and 5.15 before a name
      // (Superpan 4.99, RPX 25 about 5.5).
      { kind: 'code', edge: 'top', at: 21.35, cyclePerf: 28, from: [0.24, 1.78], glyphs: 'grotesk', stroke: 0.17, digitWidth: 0.64, pitchPerf: 0.958 },
      { kind: 'text', edge: 'top', at: 12.5, atByStock: { 'ROLLEI SUPERPAN 200': 12.34, 'ROLLEI RPX 25': 12.85 }, cyclePerf: 14, from: [0.27, 1.8], glyphs: 'grotesk', stroke: 0.17, letterWidth: 0.9, tracking: 0.16, wordSpace: 0.5, digitWidth: 0.64 },
      { kind: 'number', edge: 'bottom', at: 0, from: [0.43, 1.86], glyphs: 'grotesk', stroke: 0.16, digitWidth: 0.68 },
      { kind: 'triangle', edge: 'bottom', at: 3.36, from: [0.70, 1.66], lengthMm: 1.45 },
      { kind: 'halfNumber', edge: 'bottom', at: 3.86, from: [0.67, 1.65], glyphs: 'grotesk', stroke: 0.2, digitWidth: 0.68 }
    ])
  }),
  Object.freeze({
    id: 'agfaVista',
    labelKey: 'filmEdgeStyleAgfaVista',
    brand: 'AGFA',
    filmKind: 'color',
    // Agfa Vista plus 200 as sold until 2019 (coated by Fujifilm): Fujicolor's
    // DX edge (number, DX code, "→nA", half-frame code) and C200's stripes,
    // but the other edge prints only "200N" every frame and, near the next
    // frame, by the number's remainder over four: a roll code after 2, 6, 10
    // ... ("C63" on the 2015 roll; "C80" after 14, 18, 26, 30 on the 2019
    // one), "CA24" after 0, 4, 8 ... (24 and 28, 2019), the roll length
    // ("24", "36") after 3, 7, 11 ... (3; 15, 19, 27, 31) and nothing after
    // 1, 5, 9 ... (1; 29); no frame numbers on that edge.
    // Flickr 22446606043 (Tony Kemplen, 2015) and 51624059302, 51629554985,
    // 51616237359 (Ulla M., a roll that expired 10/2019, shot 2021).
    text: '200N',
    // Vista plus 400 of the same years prints "400N" with the same cycle: a roll
    // code after the numbers that leave 2 over 4 ("H70" after 2, 6 and 10 on a
    // 2017 roll, rpavich, Flickr 32883738873, a whole roll contact-printed;
    // "H74" after 6 on Mark Cassino's 2022 roll, Flickr 52367718174), "CH25"
    // after 0, 4, 8, 12 and the roll length ("24") after 3, 7, 11 (2017).
    stocks: ['200N', '400N'],
    alternates: {},
    // The roll code of the newest roll (200N 2019: "C80", 2015: "C63"; 400N 2022: "H74").
    // One per roll (edgeStyleCode), newest first.
    // 400N: "H72" on Joseph Hix's 2016 roll as well.
    codes: { '200N': ['C80', 'C63'], '400N': ['H74', 'H70', 'H72'] },
    // The yellow of the print in the 2015 roll's positive.
    letteringColor: '#fbf352',
    // Decoded from the bars of the 2015 roll (frames 2, 2A, 3, 3A).
    dx: [39, 1],
    // Vista plus 400: 39-4 decoded on Flickr 26107987765 (Joseph Hix 2016,
    // frame 6A, parity agreeing), the database's number (628, shared with
    // Superia X-TRA 400).
    dxByStock: { '200N': [39, 1], '400N': [39, 4] },
    dxEnabled: true,
    // The numbers 0.56 (2015) and 0.39 (2019) of a pitch past a hole's left edge.
    anchorPerf: 1.47,
    // Fujifilm's DX module, 0.454-0.460 mm on both rolls (code 14.1-14.3 mm long).
    dxGeometry: { moduleMm: 0.455, rowMm: 1.08 },
    stripes: {
      // A red line through the middle of the perforation row, continuous, and
      // two green lines 0.69 mm either side of it, on for four perforations
      // of eight (both rolls; the 2015 roll's phase is drawn).
      '200N': [
        { rows: ['top', 'bottom'], offsetMm: 0, widthMm: 0.37, color: '#f1391e', period: 8, on: [-1, 7] },
        { rows: ['top', 'bottom'], offsetMm: -0.69, widthMm: 0.32, color: '#7ceb2b', period: 8, on: [0.6, 4.6] },
        { rows: ['top', 'bottom'], offsetMm: 0.69, widthMm: 0.3, color: '#7ceb2b', period: 8, on: [0.6, 4.6] }
      ],
      // 400N: Superia X-TRA 400's stripes (a thin green line toward the film
      // edge, continuous, and a red band on for four perforations of eight), the
      // red band from the hole before the number (2017 roll; the 2022 roll's
      // starts 0.3 of a perforation before its number).
      '400N': [
        { rows: ['top', 'bottom'], offsetMm: -0.6, widthMm: 0.2, color: '#6cb82e', period: 8, on: [-1, 7] },
        { rows: ['top', 'bottom'], offsetMm: 0.27, widthMm: 0.75, color: '#f0412f', period: 8, on: [-0.47, 3.53] }
      ]
    },
    elements: Object.freeze([
      { kind: 'stripes' },
      // 2.30 and 2.35 perforations past a hole on the two rolls.
      // Stroke widths measured on the 2015 roll: text 0.17-0.22 mm, numbers 0.48-0.58 mm.
      { kind: 'text', edge: 'top', at: 1.85, from: [0.74, 1.68], glyphs: 'grid', stroke: 0.2, tracking: 0.15, digitWidth: 0.92, letterWidth: 1.0 },
      { kind: 'code', edge: 'top', at: 5.9, every: 4, onNumber: 2, from: [0.76, 1.68], glyphs: 'grid', stroke: 0.2, tracking: 0.15, digitWidth: 0.92 },
      { kind: 'label', edge: 'top', at: 5.9, every: 4, onNumber: 0, always: true, onlyStocks: ['200N'], value: 'CA24', from: [0.76, 1.68], glyphs: 'grid', stroke: 0.2, tracking: 0.15, digitWidth: 0.92 },
      { kind: 'label', edge: 'top', at: 5.9, every: 4, onNumber: 0, always: true, onlyStocks: ['400N'], value: 'CH25', from: [0.76, 1.68], glyphs: 'grid', stroke: 0.2, tracking: 0.15, digitWidth: 0.92 },
      { kind: 'label', edge: 'top', at: 6.0, every: 4, onNumber: 3, always: true, value: '36', from: [1.16, 1.71], glyphs: 'grid', stroke: 0.2, tracking: 0.15, digitWidth: 0.92 },
      { kind: 'number', edge: 'bottom', at: 0, from: [0.26, 1.87], glyphs: 'grid', stroke: 0.3, tracking: 0.12, digitWidth: 0.86 },
      { kind: 'dx', edge: 'bottom', at: 0.57, half: false },
      { kind: 'arrow', edge: 'bottom', at: 3.77, from: [0.61, 1.48], lengthMm: 1.38, shaftMm: 0.3, headMm: 0.6 },
      { kind: 'halfNumber', edge: 'bottom', at: 4.08, from: [0.52, 1.71], glyphs: 'grid', stroke: 0.24, tracking: 0.12, digitWidth: 0.78 },
      { kind: 'dx', edge: 'bottom', at: 4.71, half: true }
    ])
  }),
  Object.freeze({
    id: 'kentmere',
    labelKey: 'filmEdgeStyleKentmere',
    brand: 'K',
    filmKind: 'bw',
    // Kentmere 100, 200 and 400 as Harman prints them: Ilford's current
    // layout (number, wedge and "nA" on one edge, no DX code) with the name
    // every frame on the other. Two prints of the name: "K 400" / "K 100"
    // (K 400: Flickr 50147214998, Meredith, 2020; 54516734427, Jan de Jong,
    // 2024; two 2025 Reddit rolls; K 100: three Reddit rolls 2024-2026) and,
    // in bigger letters, "KENTMERE PAN 400" (Reddit, tinklewinkle69, 2026;
    // Flickr 55671590191, Tony Kemplen, 2026, the newest rolls seen) and
    // "KENTMERE PAN 200" (Flickr 54654134262, 2025; 55206260686, 2026; Reddit,
    // florian-sdr, 2025). The emulsion code after the numbers that leave 2 over
    // three (after 8, 11, 14, 17, 20 and 26 on six rolls; not after 13, 24, 25).
    // "K 400" is the default: 16 of the 20 Kentmere 400 rolls seen print it,
    // dated 2014 to November 2026; "KENTMERE PAN 400" appears on four rolls of
    // 2025-2026, between K 400 rolls of the same months, so it has not taken over
    // (docs/film-edge-rendering.md, sixth pass).
    text: 'K 400',
    stocks: ['K 400', 'KENTMERE PAN 400', 'K 100', 'KENTMERE PAN 200'],
    alternates: {},
    // The codes read on the rolls, one drawn per roll (the first without a
    // roll): K 400 "4552-11" (2020), then, read again on the images here,
    // "5815-12" (cheshyrski Andre 2026, after 20), "5736-12" (Brian Crawford
    // 2026), "5922-12" (bugboii 2025, after 5), "3884-12" (CromulentEmbiggensJG
    // 2025, after 23), "2061" (Barnaby Nutt 2014, after 11); KENTMERE PAN 400
    // "4715-12" (Ōsaki 2026); K 100 2025, PAN 200 2025.
    codes: { 'K 100': '5598-11', 'KENTMERE PAN 200': '3956-12', 'K 400': ['4552-11', '5815-12', '5736-12', '5922-12', '3884-12', '2061'], 'KENTMERE PAN 400': '4715-12' },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [109, 9],
    dxEnabled: false,
    // 0.40 and 0.36 of a pitch past a hole's left edge.
    anchorPerf: 1.38,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.15, barFill: 0.9 },
    elements: Object.freeze([
      // "K 100" (2025): letters 1.08 mm wide, digits 1.10 at a 1.34 mm pitch,
      // 1.32 mm between the K and the speed; cap 1.38 mm, 0.42-1.80 (K 400,
      // Nutt 2014; the K 100 strip, 0.58-1.85, is a less certain fit).
      // 1.31-1.47 perforations before the number on four K 400 rolls (2014-2024).
      { kind: 'text', edge: 'top', at: -1.4, exceptStocks: ['KENTMERE PAN 400', 'KENTMERE PAN 200'], from: [0.42, 1.8], glyphs: 'harman', stroke: 0.17, letterWidth: 0.945, digitWidth: 0.87, tracking: 0.19, wordSpace: 1.04 },
      // "KENTMERE PAN 200" (2025, sharpest): cap 1.47 mm (0.40-1.90), letters
      // 1.17 mm at a 1.38 mm pitch, 1.2 mm between words, starting at a hole's
      // left edge, the hole before the number's: 1.37 perforations before the
      // number on Tony Kemplen's PAN 400 roll (2026), 1.40 on Dave Whenham's
      // (Flickr 54976254013, 2025), 1.60 on the PAN 200 roll. One PAN 400 roll
      // (Reddit tinklewinkle69, 2026) starts it two holes earlier (3.7):
      // not followed.
      { kind: 'text', edge: 'top', at: -1.38, onlyStocks: ['KENTMERE PAN 400', 'KENTMERE PAN 200'], from: [0.42, 1.88], glyphs: 'harman', stroke: 0.16, letterWidth: 0.9, digitWidth: 0.75, tracking: 0.15, wordSpace: 0.85 },
      // "3956-12" 3.4 perforations after 8 (2025), "5598-11" 3.6 after 14 (2025).
      { kind: 'code', edge: 'top', at: 3.5, every: 3, onNumber: 2, from: [0.6, 1.63], glyphs: 'harman', stroke: 0.19, digitWidth: 0.9, tracking: 0.17, suffixScale: 0.72 },
      // Harman's DX-edge number is 1.7 mm tall (Delta 400 and Rollei RPX scans that show
      // the film edge: 0.04-1.75, 0.03-1.78); its top measured here at 1.91.
      // Numbers 0.07-1.82 mm, digits 1.38-1.43 mm wide, stems about 0.33 mm
      // (K 400, Barnaby Nutt 2014, rectified at 40 px/mm, residual 0.01 mm).
      { kind: 'number', edge: 'bottom', at: 0, from: [0.08, 1.8], glyphs: 'harman', stroke: 0.19, tracking: 0.14, digitWidth: 0.82 },
      // Harman's longer wedge with a needle, as on AgfaPhoto APX.
      { kind: 'triangle', edge: 'bottom', at: 3.83, from: [0.72, 1.6], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.21, from: [0.68, 1.68], glyphs: 'harman', stroke: 0.2, tracking: 0.14, digitWidth: 0.95 }
    ])
  }),
  Object.freeze({
    id: 'bergger',
    labelKey: 'filmEdgeStyleBergger',
    brand: 'BERGGER',
    filmKind: 'bw',
    // Bergger Pancro 400: Harman's layout (the name every frame before the
    // number, the code after the numbers that leave 2 over three, the wedge
    // and "nA" half a frame on, no DX code) with the name in its own
    // typewriter-like sans, in mixed case, one letter every 1.36 mm, and round
    // frame numbers. Measured on Reddit TropicalPunch (2024, frames 20-33) and
    // Flickr 37147267123 (Stefano 2017, frames 16-20); read on Reddit
    // rrrrrrddt (2022) and Flickr 50098555092 (Chuck Baker 2020).
    text: 'BERGGER Pancro400',
    stocks: ['BERGGER Pancro400'],
    alternates: {},
    // "4013-12" after 26 and 20 (2024), "4008" after 17 and 20 (2017; 2020).
    codes: { 'BERGGER PANCRO400': ['4013-12', '4008'] },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [0, 0],
    dxEnabled: false,
    // 0.33 and 0.32 of a pitch past a hole's left edge (2024, frames 26 and 27).
    anchorPerf: 1.33,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // "BERGGER" from 1.38 (2024) and 1.33 (2017) perforations before the
      // number, "Pancro400" from 0.85 and 0.89 after it, letters 1.0-1.1 mm
      // wide at a 1.36 mm pitch; capitals 0.35-1.75 mm from the edge (1.37 mm),
      // the lower case 0.97 mm tall, stems 0.20-0.27 mm.
      { kind: 'text', edge: 'top', at: -1.36, words: [0, 1], mixedCase: true, pitchPerf: 0.2863, from: [0.38, 1.75], glyphs: 'grotesk', stroke: 0.17, letterWidth: 0.88, digitWidth: 0.8 },
      { kind: 'text', edge: 'top', at: 0.87, words: [1], mixedCase: true, pitchPerf: 0.2863, from: [0.38, 1.75], glyphs: 'grotesk', stroke: 0.17, letterWidth: 0.88, digitWidth: 0.8 },
      // The code 3.63 (2024) and 3.66 (2017) perforations after the number,
      // its digits 0.68-1.72 mm from the edge, Harman's "-12" smaller.
      { kind: 'code', edge: 'top', at: 3.64, every: 3, onNumber: 2, from: [0.68, 1.72], glyphs: 'harman', stroke: 0.2, digitWidth: 0.84, tracking: 0.18, suffixScale: 0.72 },
      // Round numbers, digits 1.37-1.40 mm wide, 0.30 mm apart, 0.05-1.70 mm
      // from the edge, stems about 0.4 mm and bars 0.25 (2024).
      { kind: 'number', edge: 'bottom', at: 0, from: [0.05, 1.68], glyphs: 'grotesk', stroke: 0.2, digitWidth: 0.85, tracking: 0.18 },
      // The wedge 1.53 mm long, 0.38-1.25 mm; "26A" 0.35-1.35 mm (2024).
      { kind: 'triangle', edge: 'bottom', at: 3.83, from: [0.38, 1.25], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.21, from: [0.35, 1.35], glyphs: 'harman', stroke: 0.2, digitWidth: 0.8, tracking: 0.18 }
    ])
  }),
  Object.freeze({
    id: 'leicaMonopan',
    labelKey: 'filmEdgeStyleLeicaMonopan',
    brand: 'LEICA',
    filmKind: 'bw',
    text: 'LEICA MONOPAN 50',
    stocks: ['LEICA MONOPAN 50'],
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [0, 0],
    dxEnabled: false,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    anchorPerf: 1.77,
    elements: Object.freeze([
      // Gilbey 2025, 177.5 px/pitch. L begins 41 px before a hole. The
      // 208 px gap before MONOPAN is much wider than the gap before 50.
      { kind: 'text', edge: 'top', at: 0, from: [0.32, 1.66], glyphs: 'monopan', stroke: 0.175, tracking: 0.12, brandGap: 4.16, wordSpace: 0.35 },
      // The close-up shows only the text edge. Use conventional editable
      // numbering opposite it, without a speculative DX or emulsion code.
      { kind: 'number', edge: 'bottom', at: 0, from: [0.32, 1.66], glyphs: 'monopan', stroke: 0.175, digitWidth: 0.62, tracking: 0.12 },
      { kind: 'halfNumber', edge: 'bottom', at: 4, from: [0.52, 1.66], glyphs: 'monopan', stroke: 0.175, digitWidth: 0.62, tracking: 0.12 }
    ])
  }),
  Object.freeze({
    id: 'luckyShd',
    labelKey: 'filmEdgeStyleLuckyShd',
    brand: 'LUCKY',
    filmKind: 'bw',
    // Lucky SHD 100 (China Lucky Film): "LUCKY SHD100 NEW" every frame on one
    // edge; on the other the number and, 3.8 perforations on, "nA" with no
    // wedge or arrow; no DX code. Flickr 6793842861 (Syahri Ahmad 2012) and
    // 5330871541 (zen 2011), both rectified from their holes; 3592406956
    // (Malik Yasin 2009, numbers only). Small images (12-18 px/mm): heights
    // are good to about 0.15 mm.
    text: 'LUCKY SHD100 NEW',
    stocks: ['LUCKY SHD100 NEW'],
    alternates: {},
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [0, 0],
    dxEnabled: false,
    // The numbers 0.63 (2012) and 0.56 (2011) of a pitch past a hole (0.83 on
    // the 2009 roll).
    anchorPerf: 1.6,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // The name 1.76 perforations after the number on the 2012 roll and 0.6
      // on the 2011 one (the place is the roll's; the newer roll's is drawn),
      // 18.2 mm long, a plain bold sans, about 0.6-1.95 mm from the edge.
      { kind: 'text', edge: 'top', at: 1.76, from: [0.6, 1.95], glyphs: 'grotesk', stroke: 0.2, letterWidth: 0.86, digitWidth: 0.78, tracking: 0.14, wordSpace: 0.55 },
      // Numbers 0.63-1.97 mm, the 9 1.08 mm wide (2009 scan, 47 px/mm), just
      // clear of the holes; 0.50-1.97 on the 2011 roll.
      { kind: 'number', edge: 'bottom', at: 0, from: [0.58, 1.95], glyphs: 'grotesk', stroke: 0.2, digitWidth: 0.8, tracking: 0.1 },
      // "nA" 3.76 (2012) and 3.80 (2011) perforations after the number (3.55
      // on the 2009 roll), a little smaller: 0.63-1.83, 0.83-1.97, 0.78-1.9.
      { kind: 'halfNumber', edge: 'bottom', at: 3.78, from: [0.72, 1.92], glyphs: 'grotesk', stroke: 0.2, digitWidth: 0.8, tracking: 0.1 }
    ])
  }),
  Object.freeze({
    id: 'fujiAcros',
    labelKey: 'filmEdgeStyleFujiAcros',
    brand: 'FUJI',
    filmKind: 'bw',
    // Fujifilm Neopan 100 Acros II (since 2019, made by Harman): Harman's
    // layout as on Kentmere 400 — "FUJI 100 ACROS Ⅱ" every frame starting
    // just past a hole's left edge, the number, a wedge and "nA" on the
    // other edge, no DX code. Flickr 53132476801 and 54759628564 (Tony
    // Webster, two rolls, 2023 and 2025), 54361429008 (Johan, 2024).
    text: 'FUJI 100 ACROS II',
    stocks: ['FUJI 100 ACROS II'],
    alternates: {},
    // An emulsion code 3.4 perforations after the number, before the name:
    // after 8 on a 2022 roll ("4486-12", Flickr 51973902654) and after 35 on a
    // 2026 roll ("5836-11", first digit unsure; Reddit, Rizla5468): after the
    // numbers that leave 2 over three, as on Kentmere and Phoenix. "4030-11"
    // (2023, Flickr 53164905623, the number not in the picture) is drawn.
    codes: { 'FUJI 100 ACROS II': '4030-11' },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [0, 0],
    dxEnabled: false,
    // 0.41 of a pitch past a hole (Johan's roll).
    anchorPerf: 1.41,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      // Letters 1.06 mm wide at a 1.39 mm pitch, word gaps about 1.4 mm.
      // Two 2026 rolls that show both film edges (Reddit, Rizla5468 and
      // zonder696): the name 0.47-1.75 and 0.55-1.85 mm from the edge, the
      // numbers 0.04-1.75 on both, "nA" about 0.45-1.4.
      { kind: 'text', edge: 'top', at: -1.39, from: [0.51, 1.8], glyphs: 'harman', stroke: 0.16, letterWidth: 0.94, digitWidth: 0.85, tracking: 0.26, wordSpace: 1.05 },
      { kind: 'code', edge: 'top', at: 3.45, every: 3, onNumber: 2, from: [0.82, 1.78], glyphs: 'harman', stroke: 0.17, digitWidth: 0.8, tracking: 0.2, suffixScale: 0.72 },
      { kind: 'number', edge: 'bottom', at: 0, from: [0.04, 1.75], glyphs: 'harman', stroke: 0.22, tracking: 0.14, digitWidth: 0.82 },
      { kind: 'triangle', edge: 'bottom', at: 3.77, from: [0.45, 1.35], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.17, from: [0.45, 1.4], glyphs: 'harman', stroke: 0.2, tracking: 0.14, digitWidth: 0.95 }
    ])
  }),
  Object.freeze({
    id: 'agfaApx',
    labelKey: 'filmEdgeStyleAgfaApx',
    brand: 'AGFAPHOTO',
    filmKind: 'bw',
    // AgfaPhoto APX 100 and 400 as made today (Flickr: APX 400 2023, Moritz
    // Kartheuser; APX 100 2025, Jan de Jong; APX 100 2021, senpatientulo;
    // APX 100 2026, Neal Wellons). Harman's layout, as on Ilford's current
    // print: the same phase to the holes, wedge and "nA" at the same places,
    // the emulsion code 3.65 perforations on; but the number on both edges,
    // the name after the top one on every other frame, and no DX code.
    text: 'AGFAPHOTO APX 100',
    stocks: ['AGFAPHOTO APX 100', 'AGFAPHOTO APX 400'],
    alternates: {},
    // The emulsion code of the 2025 APX 100 roll ("5518-11"; the 2021 roll
    // reads "4135-11"); no APX 400 code was readable.
    codes: { 'AGFAPHOTO APX 100': '5518-11' },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [110, 11],
    dxEnabled: false,
    // The numbers start 0.43 of a pitch past a hole's left edge (0.34 on the 2023 roll).
    anchorPerf: 1.43,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      { kind: 'number', edge: 'top', at: 0, from: [0.1, 1.75], glyphs: 'harman', stroke: 0.22, tracking: 0.14, digitWidth: 0.84 },
      // The name and the emulsion code take turns: the name after odd
      // numbers, the code after even ones (27 and 26 on the 2025 roll, 27 on
      // the 2023 one; the 2021 roll has them the other way round).
      { kind: 'text', edge: 'top', at: 1.80, parity: 'odd', from: [0.53, 1.78], glyphs: 'harman', stroke: 0.14, letterWidth: 0.89, tracking: 0.34, wordSpace: 0.8, brandGap: 1.9, digitWidth: 0.8 },
      { kind: 'code', edge: 'top', at: 3.65, parity: 'even', from: [0.82, 1.78], glyphs: 'harman', stroke: 0.15, tracking: 0.18, digitWidth: 0.8, suffixScale: 0.72 },
      // Measured on the 2025 roll: 0.09 (cut by the scan) to 1.75 mm, "27" 3.08 mm long.
      { kind: 'number', edge: 'bottom', at: 0, from: [0.1, 1.75], glyphs: 'harman', stroke: 0.22, tracking: 0.14, digitWidth: 0.84 },
      { kind: 'triangle', edge: 'bottom', at: 3.83, from: [0.3, 1.22], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.20, from: [0.42, 1.41], glyphs: 'harman', stroke: 0.18, tracking: 0.12, digitWidth: 0.79 }
    ])
  }),
  Object.freeze({
    id: 'fomapan',
    labelKey: 'filmEdgeStyleFomapan',
    brand: 'FOMAPAN',
    filmKind: 'bw',
    // Foma's current print (from 2021; Flickr georgsfoto 2021, a Pentax 17
    // roll on Reddit 2025, Fat Films Lab 2026): a number every four
    // perforations on one edge, counting on along the roll, no "A", arrow or
    // DX code; on the other edge, once every 24 numbers, the name in widely
    // set capitals, the speed one digit per perforation and a batch number
    // one digit per 1.65 perforations. Fomapan 200 is printed otherwise on
    // every roll seen, 2013 to 2026 (the print Fomapan 100 and Action 400
    // carried until about 2020): thin narrow numbers 3.5 and 4.5
    // perforations apart in turn, and every 40 perforations, not locked to
    // the numbers, the name in letters 0.705 perforations apart, the speed
    // and the batch number (Flickr 8910618156, web-rettung 2013;
    // 12769532864, Phil Chapman 2014; 32884485193, Gergő Demjén 2017;
    // 51913784371, oburrozurra 2020; Reddit Entire-Face-8864, 2026).
    text: 'FOMAPAN 100',
    stocks: ['FOMAPAN 100', 'FOMAPAN 200', 'FOMAPAN 400'],
    alternates: {},
    // The batch numbers of the reference rolls (100: Fat Films Lab, 400: the
    // Pentax 17 roll; 200: 2026, 2014 and 2017, 2013), one per roll.
    codes: { 'FOMAPAN 100': '0216', 'FOMAPAN 400': '0116', 'FOMAPAN 200': ['0123', '0110', '0089'] },
    letteringColor: '#ffffff',
    inkDensity: 1,
    dx: [87, 3],
    dxEnabled: false,
    numberEvery: 4,
    // The numbers start 0.70 of a pitch past a hole's left edge (all three rolls).
    anchorPerf: 1.7,
    // Fomapan 200: the even numbers 0.61-0.66 of a pitch past a hole, the
    // odd ones 0.12-0.15, half a perforation earlier (Chapman 2014, rectified;
    // 3.48-3.59 and 4.43-4.54 perforations apart on the 2013, 2014 and 2026 rolls).
    anchorByStock: { 'FOMAPAN 200': 1.64 },
    oddNumberShiftByStock: { 'FOMAPAN 200': -0.5 },
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      { kind: 'number', edge: 'bottom', at: 0, exceptStocks: ['FOMAPAN 200'], from: [0.70, 1.86], glyphs: 'grotesk', stroke: 0.22, digitWidth: 0.8, tracking: 0.15 },
      // From the number that leaves 3 over 24: the name 1.25 perforations
      // after it, the speed at 13.65, the batch number at 26.1 (Fat Films Lab roll).
      { kind: 'text', edge: 'top', at: 1.25, every: 24, onNumber: 3, exceptStocks: ['FOMAPAN 200'], words: [0, 1], from: [0.52, 1.82], glyphs: 'grotesk', stroke: 0.17, letterWidth: 0.82, tracking: 0.51, digitWidth: 0.7 },
      { kind: 'text', edge: 'top', at: 13.65, every: 24, onNumber: 3, exceptStocks: ['FOMAPAN 200'], words: [1], from: [0.52, 1.82], glyphs: 'grotesk', stroke: 0.19, digitWidth: 0.7, pitchPerf: 1.04 },
      { kind: 'code', edge: 'top', at: 26.1, every: 24, onNumber: 3, exceptStocks: ['FOMAPAN 200'], from: [0.52, 1.82], glyphs: 'grotesk', stroke: 0.19, digitWidth: 0.7, pitchPerf: 1.65 },
      // Fomapan 200: digits 0.75 mm wide, 0.05 apart, 0.62-1.88 mm from the
      // edge, stems 0.25 mm (Chapman 2014).
      { kind: 'number', edge: 'bottom', at: 0, onlyStocks: ['FOMAPAN 200'], from: [0.62, 1.88], glyphs: 'grotesk', stroke: 0.17, digitWidth: 0.59, tracking: 0.04 },
      // The group every 40.0 perforations (web-rettung 2013: batch to name
      // 12.72, name to speed 14.27, speed to the next batch 13.0); the speed
      // 13.0-13.2 before the batch on the 2014 and 2026 rolls too. Speed
      // digits 0.70-0.73 perforations apart, 0.55-1.70 mm, 0.75-0.85 mm wide;
      // batch digits 2.03 apart; name letters 0.705 apart (21.2 mm), as tall
      // as the digits within the 2013 sheet's blur. The phase of the 2026
      // roll (the speed 0.68 perforation after its number 1).
      { kind: 'text', edge: 'top', at: 29.91, cyclePerf: 40, onlyStocks: ['FOMAPAN 200'], words: [0, 1], from: [0.55, 1.7], glyphs: 'grotesk', stroke: 0.17, letterWidth: 0.85, pitchPerf: 0.705 },
      { kind: 'text', edge: 'top', at: 4.18, cyclePerf: 40, onlyStocks: ['FOMAPAN 200'], words: [1], from: [0.55, 1.7], glyphs: 'grotesk', stroke: 0.19, digitWidth: 0.7, pitchPerf: 0.71 },
      { kind: 'code', edge: 'top', at: 17.35, cyclePerf: 40, onlyStocks: ['FOMAPAN 200'], from: [0.55, 1.7], glyphs: 'grotesk', stroke: 0.19, digitWidth: 0.7, pitchPerf: 2.03 }
    ])
  }),
  Object.freeze({
    id: 'kodakVision3',
    labelKey: 'filmEdgeStyleKodakVision3',
    brand: 'EASTMAN',
    filmKind: 'color',
    // Kodak's motion-picture negatives (Vision3 5219 500T, 5207 250D, 5203
    // 50D), as respooled for still cameras: one edge only, Kodak's KeyKode
    // cycle of 64 perforations (one foot): the key number (film code, roll
    // prefix, a count that goes up by one a foot) with its dot and bar code,
    // the manufacturing line ("EASTMAN 5219 ..."), the mid-foot key number
    // "+32" with its bar code, and a frame-index hyphen every four
    // perforations where nothing else is printed. No still-frame numbers.
    // Measured on a 5203 roll laid out on a light table (Aram Hăvărneanu,
    // 2016, CC BY-SA 3.0) and Kodak's 35 mm KeyKode diagram (2022); the
    // manufacturing line and hyphens on 5219 (Flickr 14083695025, 2014), the
    // hyphens before an EJ key number (Flickr 30078776796, 2016).
    text: 'EJ 07 7020',
    stocks: ['EJ 07 7020', 'EN 18 1402', 'ER 04 8812'],
    alternates: {},
    // The key-number counts and manufacturing lines of the reference rolls.
    keyCounts: { 'EJ 07 7020': 4499, 'EN 18 1402': 6869, 'ER 04 8812': 8829 },
    codes: { 'EJ 07 7020': 'EASTMAN 5219 304 02201 18 173 2013', 'ER 04 8812': 'EASTMAN 5203 014 01201 14 177 2012' },
    // The print is exposed on the film: pale cream in a positive (5219, 5207 scans).
    letteringColor: '#f5efdf',
    dx: [0, 0],
    // The bar codes are drawn with the DX switch.
    dxEnabled: true,
    numberEvery: 64,
    framePosition: true,
    // The key number starts 0.2 of a pitch past a hole's left edge (0.17 and 0.20).
    anchorPerf: 0.2,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      { kind: 'keyNumber', edge: 'bottom', at: 0, suffix: '•', from: [0.26, 1.86], glyphs: 'grid', stroke: 0.17, letterWidth: 0.83, digitWidth: 0.72, tracking: 0.25, wordSpace: 1.25 },
      { kind: 'barcode', edge: 'bottom', at: 6.04, lengthPerf: 4.93, from: [0.32, 1.95] },
      { kind: 'code', edge: 'bottom', at: 15.47, from: [0.6, 1.55], glyphs: 'grid', stroke: 0.2, letterWidth: 0.72, digitWidth: 0.65, tracking: 0.08, wordSpace: 1.05 },
      { kind: 'keyNumber', edge: 'bottom', at: 34.28, suffix: '+32 •', from: [0.52, 1.49], glyphs: 'grid', stroke: 0.17, letterWidth: 0.8, digitWidth: 0.68, tracking: 0.14, wordSpace: 0.55 },
      { kind: 'barcode', edge: 'bottom', at: 38.04, lengthPerf: 4.93, from: [0.32, 1.95] },
      // The hyphens every four perforations, left out where they would run
      // into the key numbers, bar codes or the manufacturing line.
      ...[13.35, 21.35, 25.35, 29.35, 33.35, 45.35, 49.35, 53.35, 57.35, 61.35].map((at) => ({ kind: 'dash', edge: 'bottom', at, from: [0.9, 1.15], lengthMm: 1.2 }))
    ])
  }),
  Object.freeze({
    id: 'cineStill',
    labelKey: 'filmEdgeStyleCineStill',
    brand: 'CINESTILL',
    filmKind: 'color',
    // CineStill's own print on its later rolls (800T: Flickr 54284730212,
    // Jay Smith 2025, and 52713899704, Tom Hart 2023; 400D: 54881331048,
    // 2025, and 53998201851, 2024): the name every frame on the top edge with
    // an emulsion code ("8034-11"); the number on the bottom edge with a
    // wedge and needle before the smaller "nA", the layout Harman prints for
    // Ilford and AgfaPhoto. No DX code, no cine KeyKode. Early rolls (2014-
    // 2016) carry Kodak's Vision3 print instead (the Vision3 style).
    text: 'CINESTILL 800T',
    stocks: ['CINESTILL 800T', 'CINESTILL 400D', 'CINESTILL 50D'],
    alternates: {},
    codes: { 'CINESTILL 800T': '8034-11' },
    // Yellow in a positive (800T and 400D scans).
    letteringColor: '#f8e65a',
    dx: [0, 0],
    dxEnabled: false,
    // The number starts 0.58 of a pitch past a hole's left edge (0.57, 0.59).
    anchorPerf: 1.58,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: Object.freeze([
      { kind: 'text', edge: 'top', at: -1.56, from: [0.31, 1.71], glyphs: 'harman', stroke: 0.16, letterWidth: 0.83, digitWidth: 0.83, tracking: 0.3, wordSpace: 1.0 },
      { kind: 'code', edge: 'top', at: 3.47, from: [0.47, 1.47], glyphs: 'harman', stroke: 0.16, digitWidth: 0.83, tracking: 0.25, suffixScale: 0.72 },
      { kind: 'number', edge: 'bottom', at: 0, from: [0.09, 1.75], glyphs: 'harman', stroke: 0.31, tracking: 0.14, digitWidth: 0.92 },
      // The wedge and "nA" centred on the number (800T 2025: 0.53-1.57 mm).
      { kind: 'triangle', edge: 'bottom', at: 3.76, from: [0.56, 1.48], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.14, from: [0.52, 1.52], glyphs: 'harman', stroke: 0.2, tracking: 0.12, digitWidth: 0.79 }
    ])
  }),
  Object.freeze({
    id: 'harmanPhoenix',
    labelKey: 'filmEdgeStyleHarmanPhoenix',
    brand: 'HARMAN',
    filmKind: 'color',
    // Harman Phoenix 200 (2023) and Phoenix II 200 (2025), Harman's own colour
    // negative, printed by Harman's printer: the name every frame on one edge,
    // centred on the frame number of the other edge, with the emulsion code
    // after the numbers that leave 2 over three (as on Kentmere); the number,
    // a DX code, the wedge and "nA" and the half-frame DX code on the other
    // edge, the layout of Ilford's current print with CineStill's places.
    // Phoenix 200: Valentín Sama (blog, 2025) and Reddit TankCoffee (2026),
    // the same places to a few hundredths of a perforation, both decode DX
    // 105-1. Phoenix II: Sama's strip beside his Phoenix 200 (2025) and Ray
    // Duffill (Flickr 55025927357, 55027003863, 2026; the code after 14 and 20).
    text: 'HARMAN PHOENIX 200',
    stocks: ['HARMAN PHOENIX 200', 'HARMAN PHOENIX II 200'],
    alternates: {},
    codes: { 'HARMAN PHOENIX 200': '5673-11', 'HARMAN PHOENIX II 200': '4216-12' },
    // The print is dense in every layer: pale yellow in a positive (Duffill's scans).
    letteringColor: '#fdf9ae',
    // Decoded from the bars (frame number, A flag and start/stop patterns
    // agreeing): Phoenix 200 105-1 on both rolls (frames 3, 3A and 4);
    // Phoenix II 105-3 (Sama's strip, frame 9; one roll).
    dx: [105, 1],
    dxByStock: { 'HARMAN PHOENIX 200': [105, 1], 'HARMAN PHOENIX II 200': [105, 3] },
    dxEnabled: true,
    // The numbers 0.59 of a pitch past a hole's left edge (0.59, 0.59, 0.55, 0.57).
    anchorPerf: 1.58,
    // Module 0.43 mm; two rows of about 1 mm from the film edge to the holes.
    dxGeometry: { moduleMm: 0.43, rowMm: 0.98 },
    elements: Object.freeze([
      // Letters 1.08 mm wide at a 1.37 mm pitch, 1.36 mm between words, the I
      // with serifs (Phoenix II's "II" two of them, not a roman numeral), cap 1.45 mm; the name starts 2.44 perforations before the
      // number (both Phoenix 200 rolls), Phoenix II's longer name 2.80 and 2.64
      // (Sama 2025, Duffill 2026).
      { kind: 'text', edge: 'top', at: -2.44, atByStock: { 'HARMAN PHOENIX II 200': -2.72 }, from: [0.36, 1.82], glyphs: 'harmanSerif', romanNumerals: false, stroke: 0.16, letterWidth: 0.83, digitWidth: 0.745, tracking: 0.2, wordSpace: 0.94 },
      // "5673-11" 3.47 perforations after 2, "4216-12" 3.45 after 8 (Sama).
      { kind: 'code', edge: 'top', at: 3.46, every: 3, onNumber: 2, from: [0.62, 1.68], glyphs: 'harmanSerif', stroke: 0.19, digitWidth: 0.82, tracking: 0.18, suffixScale: 0.72 },
      // Numbers 0.08-1.78 mm (Phoenix 200: 0.10-1.81 on Sama's strip, 0.04-1.75 on
      // TankCoffee's; Phoenix II 0.02-1.76), digits 1.38-1.42 mm wide, stems
      // about 0.32 mm, a fifth of the width.
      { kind: 'number', edge: 'bottom', at: 0, from: [0.08, 1.78], glyphs: 'harmanSerif', stroke: 0.19, digitWidth: 0.82, tracking: 0.14 },
      { kind: 'dx', edge: 'bottom', at: 0.75, half: false },
      { kind: 'triangle', edge: 'bottom', at: 3.74, from: [0.46, 1.5], lengthMm: 1.6, steps: HARMAN_WEDGE },
      { kind: 'halfNumber', edge: 'bottom', at: 4.12, from: [0.46, 1.5], glyphs: 'harmanSerif', stroke: 0.22, digitWidth: 0.81, tracking: 0.2 },
      { kind: 'dx', edge: 'bottom', at: 4.76, half: true }
    ])
  }),
  Object.freeze({
    id: EDGE_STYLE_PLAIN,
    labelKey: 'filmEdgeStylePlain',
    brand: '',
    filmKind: null,
    // Frame numbers and half-frame arrows as Kodak prints them, no brand text
    // and no DX code: for re-spooled and rebranded rolls.
    text: '',
    stocks: [],
    alternates: {},
    letteringColor: '#ecd18b',
    dx: [95, 7],
    dxEnabled: false,
    anchorPerf: 1.5,
    dxGeometry: { moduleMm: 0.405, rowMm: 1.08 },
    elements: KODAK_NUMBERING
  })
].map((style) => Object.freeze({ ...style, stocks: Object.freeze([...style.stocks]), alternates: Object.freeze({ ...style.alternates }) })));

// Brands whose edge print could not be confirmed from images of real film:
// not offered. A film of theirs resolves to the unbranded style under "auto".
export const LEFT_OUT_BRANDS = Object.freeze([
  'KODAK BW400CN', 'CINESTILL BWXX',
  'AGFA VISTA 100', 'AGFA VISTA 800', 'LOMOGRAPHY'
]);
// Lomography's own colour negatives 100 and 800 have a style since the ninth
// pass; its other films (400, Lady Grey, Earl Grey, Metropolis, Potsdam,
// Berlin) are still left out.

const STYLE_BY_ID = new Map(EDGE_MARKING_STYLES.map((style) => [style.id, style]));

// Every id a setting may hold.
export const EDGE_STYLE_IDS = Object.freeze([EDGE_STYLE_AUTO, ...EDGE_MARKING_STYLES.map((style) => style.id), EDGE_STYLE_CUSTOM]);
// The ids the dropdown lists, in order.
export const EDGE_STYLE_MENU = Object.freeze([EDGE_STYLE_AUTO, 'kodakColor', 'kodakBw', 'kodakSlide', 'ilford', 'ilfordDelta', 'kentmere', 'agfaApx', 'agfaVista', 'lomography', 'rolleiRpx', 'rolleiRetro', 'bergger', 'fomapan', 'leicaMonopan', 'luckyShd', 'fujiColor', 'fujifilmUs', 'fujiSlide', 'fujiAcros', 'kodakVision3', 'cineStill', 'harmanPhoenix', EDGE_STYLE_PLAIN, EDGE_STYLE_CUSTOM]);
export const EDGE_STYLE_LABEL_KEYS = Object.freeze({
  [EDGE_STYLE_AUTO]: 'filmEdgeStyleAuto',
  [EDGE_STYLE_CUSTOM]: 'filmEdgeStyleCustom',
  ...Object.fromEntries(EDGE_MARKING_STYLES.map((style) => [style.id, style.labelKey]))
});

// The films the dropdown lists, by brand: each is one stock of a style, under
// the name on its box. `text` is the stock's edge print (the key of the
// style's per-stock data), so a film is stored as the style and its text.
export const EDGE_FILM_MENU = Object.freeze([
  ['Kodak', [
    ['kodakColor', 'KODAK PORTRA 160', 'Kodak Portra 160'],
    ['kodakColor', 'KODAK PORTRA 400', 'Kodak Portra 400'],
    ['kodakColor', 'KODAK PORTRA 800-3', 'Kodak Portra 800'],
    ['kodakColor', 'KODAK EKTAR 100', 'Kodak Ektar 100'],
    ['kodakColor', 'KODAK GB 200-7', 'Kodak Gold 200'],
    ['kodakColor', 'KODAK GC 400', 'Kodak Ultra Max 400'],
    ['kodakColor', 'KODAK 200-8', 'Kodak ColorPlus 200'],
    ['kodakColor', 'KODAK PRO 100', 'Kodak Pro Image 100'],
    ['kodakColor', 'GOLD 200-6', 'Kodacolor Gold 200 (GOLD 200-6)'],
    ['kodakBw', 'KODAK 400TX', 'Kodak Tri-X 400'],
    ['kodakBw', 'KODAK 100TMX', 'Kodak T-Max 100'],
    ['kodakBw', 'KODAK 400-2TMY', 'Kodak T-Max 400'],
    ['kodakBw', 'KODAK P3200TMZ', 'Kodak T-Max P3200'],
    ['kodakSlide', 'KODAK E100', 'Kodak Ektachrome E100'],
    ['kodakSlide', 'KODAK EB-3', 'Kodak Elite Chrome 100'],
    ['kodakSlide', 'KODAK EBX', 'Kodak Elite Chrome Extra Color 100'],
    ['kodakSlide', 'KODAK ED-3', 'Kodak Elite Chrome 200'],
    ['kodakVision3', 'ER 04 8812', 'Kodak Vision3 50D'],
    ['kodakVision3', 'EN 18 1402', 'Kodak Vision3 250D'],
    ['kodakVision3', 'EJ 07 7020', 'Kodak Vision3 500T']
  ]],
  ['Ilford', [
    ['ilford', 'ILFORD HP5 PLUS', 'Ilford HP5 Plus'],
    ['ilford', 'ILFORD FP4 PLUS', 'Ilford FP4 Plus'],
    ['ilford', 'ILFORD PAN F PLUS', 'Ilford Pan F Plus'],
    ['ilfordDelta', 'DELTA 100 PROFESSIONAL', 'Ilford Delta 100'],
    ['ilfordDelta', 'DELTA 400 PROFESSIONAL', 'Ilford Delta 400'],
    ['ilfordDelta', 'DELTA 3200 PROFESSIONAL', 'Ilford Delta 3200'],
    ['ilford', 'ILFORD XP2 SUPER', 'Ilford XP2 Super'],
    ['ilford', 'ILFORD ORTHO PLUS', 'Ilford Ortho Plus'],
    ['ilford', 'ILFORD SFX 200', 'Ilford SFX 200']
  ]],
  ['Kentmere', [
    ['kentmere', 'K 100', 'Kentmere Pan 100'],
    ['kentmere', 'KENTMERE PAN 200', 'Kentmere Pan 200'],
    ['kentmere', 'K 400', 'Kentmere Pan 400 (K 400)'],
    ['kentmere', 'KENTMERE PAN 400', 'Kentmere Pan 400 (KENTMERE PAN 400)']
  ]],
  ['Harman', [
    ['harmanPhoenix', 'HARMAN PHOENIX 200', 'Harman Phoenix 200'],
    ['harmanPhoenix', 'HARMAN PHOENIX II 200', 'Harman Phoenix II 200']
  ]],
  ['Fujifilm', [
    ['fujiColor', '200', 'Fujicolor C200'],
    ['fujiColor', 'S-200', 'Fujicolor Superia 200'],
    ['fujiColor', 'S-400', 'Fujicolor Superia X-TRA 400'],
    ['fujiColor', 'PRO400H', 'Fujicolor Pro 400H'],
    ['fujifilmUs', 'FUJI 200', 'Fujifilm 200 (US-made)'],
    ['fujifilmUs', 'FUJI 400', 'Fujifilm 400 (US-made)'],
    ['fujiSlide', 'FUJI RDPIII', 'Fujichrome Provia 100F'],
    ['fujiSlide', 'FUJI RVP50', 'Fujichrome Velvia 50'],
    ['fujiSlide', 'FUJI RVP100', 'Fujichrome Velvia 100'],
    ['fujiAcros', 'FUJI 100 ACROS II', 'Fujifilm Neopan 100 Acros II']
  ]],
  ['Agfa', [
    ['agfaApx', 'AGFAPHOTO APX 100', 'AgfaPhoto APX 100'],
    ['agfaApx', 'AGFAPHOTO APX 400', 'AgfaPhoto APX 400'],
    ['agfaVista', '200N', 'AgfaPhoto Vista plus 200'],
    ['agfaVista', '400N', 'AgfaPhoto Vista plus 400']
  ]],
  ['Rollei', [
    ['rolleiRetro', 'ROLLEI RPX 25', 'Rollei RPX 25'],
    ['rolleiRpx', 'ROLLEI RPX 100', 'Rollei RPX 100'],
    ['rolleiRpx', 'ROLLEI RPX 400', 'Rollei RPX 400'],
    ['rolleiRetro', 'ROLLEI RETRO 400S', 'Rollei Retro 400S'],
    ['rolleiRetro', 'ROLLEI SUPERPAN 200', 'Rollei Superpan 200']
  ]],
  ['Foma', [
    ['fomapan', 'FOMAPAN 100', 'Fomapan 100'],
    ['fomapan', 'FOMAPAN 200', 'Fomapan 200'],
    ['fomapan', 'FOMAPAN 400', 'Fomapan 400']
  ]],
  ['CineStill', [
    ['cineStill', 'CINESTILL 50D', 'CineStill 50D'],
    ['cineStill', 'CINESTILL 400D', 'CineStill 400D'],
    ['cineStill', 'CINESTILL 800T', 'CineStill 800T']
  ]],
  ['Lomography', [
    ['lomography', '100-2', 'Lomography Color Negative 100'],
    ['lomography', 'CN 800-1', 'Lomography Color Negative 800']
  ]],
  ['Bergger', [['bergger', 'BERGGER Pancro400', 'Bergger Pancro 400']]],
  ['Leica', [['leicaMonopan', 'LEICA MONOPAN 50', 'Leica MONOPAN 50']]],
  ['Lucky', [['luckyShd', 'LUCKY SHD100 NEW', 'Lucky SHD 100']]]
].map(([brand, films]) => Object.freeze({ brand, films: Object.freeze(films.map(([style, text, name]) => Object.freeze({ style, text, name, value: `${style}|${text}` }))) })));

const EDGE_FILMS = EDGE_FILM_MENU.flatMap((group) => group.films);
const stockKey = (text) => String(text ?? '').trim().toUpperCase();

/** The film of the menu a style and edge text are: its own stock, or null. */
export function edgeFilmFor(styleId, text) {
  const key = stockKey(text);
  return EDGE_FILMS.find((film) => film.style === styleId && stockKey(film.text) === key) || null;
}

/**
 * The dropdown's value for a setting: the film its style and text are; with
 * a text of no stock, the style's first film, whose layout is what is drawn;
 * auto, unbranded and custom are their ids.
 */
export function edgeFilmValue(styleId, text) {
  const id = normalizeEdgeStyleId(styleId);
  const style = edgeMarkingStyle(id);
  if (!style || !style.stocks.length) return id;
  return (edgeFilmFor(id, text) || edgeFilmFor(id, style.text)).value;
}

/** A dropdown value back as { style, text }: text is null for auto, unbranded, custom and unknown values. */
export function parseEdgeFilmValue(value) {
  const [id, ...rest] = String(value ?? '').split('|');
  const film = rest.length ? edgeFilmFor(id, rest.join('|')) : null;
  return { style: normalizeEdgeStyleId(id), text: film ? film.text : null };
}

export function normalizeEdgeStyleId(id) {
  return EDGE_STYLE_IDS.includes(id) ? id : EDGE_STYLE_CUSTOM;
}

// The style record for a drawable id, or null for auto, custom and unknown ids.
export function edgeMarkingStyle(id) {
  return STYLE_BY_ID.get(id) || null;
}

// The text of a frame: some films alternate their line from frame to frame.
export function edgeTextForFrame(style, text, frameNumber) {
  const alternate = style?.alternates?.[String(text).trim().toUpperCase()];
  if (!alternate) return text;
  const odd = Math.abs(Math.round(Number(frameNumber) || 0)) % 2 === 1;
  return (style.alternateOn === 'odd') === odd ? alternate : text;
}

// A camera or lens name alone says nothing about the film in the camera.
const MONOPAN_50 = /\bMONOPAN[\s-]*50\b/i;

// Edge prints seen on real rolls, by the words of a trade name.
const KNOWN_EDGE_PRINTS = [
  { words: ['ULTRA MAX', 'ULTRAMAX', 'GC400', 'GC 400'], text: 'KODAK GC 400' },
  { words: ['EKTAR'], text: 'KODAK EKTAR 100' },
  { words: ['PORTRA 160'], text: 'KODAK PORTRA 160' },
  { words: ['PORTRA 400'], text: 'KODAK PORTRA 400' },
  { words: ['PORTRA 800'], text: 'KODAK PORTRA 800-3' },
  { words: ['KODACOLOR GOLD 200', 'GOLD 200-6'], text: 'GOLD 200-6' },
  { words: ['GOLD 200', 'GB 200', 'GB200'], text: 'KODAK GB 200-7' },
  // Kodak Gold 400 (HullyGulley 2011, jimrie 2019) and Max 400
  // (Horror_Safe9312 2026) print Ultra Max's "KODAK GC 400".
  { words: ['GOLD 400', ' MAX 400'], text: 'KODAK GC 400' },
  { words: ['COLORPLUS', 'COLOR PLUS'], text: 'KODAK 200-8' },
  { words: ['P3200', 'TMAX 3200', 'T-MAX 3200', 'TMZ'], text: 'KODAK P3200TMZ' },
  { words: ['PRO IMAGE', 'PROIMAGE'], text: 'KODAK PRO 100' },
  { words: ['TRI-X', 'TRI X', '400TX'], text: 'KODAK 400TX' },
  { words: ['T-MAX 100', 'TMAX 100', '100TMX', 'T-MAX 100'], text: 'KODAK 100TMX' },
  { words: ['T-MAX 400', 'TMAX 400', '400TMY', 'T-MAX 400'], text: 'KODAK 400-2TMY' },
  { words: ['E100', 'EKTACHROME 100'], text: 'KODAK E100' },
  { words: ['EXTRA COLOR', 'EBX'], text: 'KODAK EBX' },
  { words: ['ELITE CHROME 200', 'ED-3', 'ED200'], text: 'KODAK ED-3' },
  { words: ['ELITE CHROME 100', 'EB-3', 'EB100'], text: 'KODAK EB-3' },
  { words: ['FP4'], text: 'ILFORD FP4 PLUS' },
  { words: ['PAN F PLUS', 'PAN F 50', 'PANF'], text: 'ILFORD PAN F PLUS' },
  { words: ['ORTHO PLUS'], text: 'ILFORD ORTHO PLUS' },
  { words: ['XP2'], text: 'ILFORD XP2 SUPER' },
  { words: ['SFX'], text: 'ILFORD SFX 200' },
  { words: ['DELTA 100', 'DELTA100'], text: 'DELTA 100 PROFESSIONAL' },
  { words: ['DELTA 400', 'DELTA400'], text: 'DELTA 400 PROFESSIONAL' },
  { words: ['DELTA 3200', 'DELTA3200'], text: 'DELTA 3200 PROFESSIONAL' },
  { words: ['SUPERIA 200', 'S-200'], text: 'S-200' },
  { words: ['PRO 400H', 'PRO400H'], text: 'PRO400H' },
  { words: ['FUJICOLOR C200', 'FUJICOLOR C 200', ' C200 ', ' C200,', 'C200 135'], text: '200' },
  { words: ['X-TRA 400', 'XTRA 400', 'X-TRA400', 'XTRA400'], text: 'S-400' },
  { words: ['HP5'], text: 'ILFORD HP5 PLUS' },
  { words: ['PROVIA 100F', 'RDP III', 'RDPIII'], text: 'FUJI RDPIII' },
  { words: ['VELVIA 50', 'RVP50', 'RVP 50'], text: 'FUJI RVP50' },
  { words: ['VELVIA 100 ', 'RVP100 ', 'RVP 100 '], text: 'FUJI RVP100' },
  { words: ['ACROS II', 'ACROS 2', 'ACROSII'], text: 'FUJI 100 ACROS II' },
  { words: ['KENTMERE 400', 'KENTMERE PAN 400'], text: 'K 400' },
  { words: ['KENTMERE 100', 'KENTMERE PAN 100'], text: 'K 100' },
  { words: ['KENTMERE 200', 'KENTMERE PAN 200'], text: 'KENTMERE PAN 200' },
  { words: ['FUJIFILM 200', 'FUJI 200'], text: 'FUJI 200' },
  { words: ['FUJIFILM 400', 'FUJI 400'], text: 'FUJI 400' },
  { words: ['VISTA 200', 'VISTA PLUS 200', 'VISTAPLUS 200', 'VISTA+ 200'], text: '200N' },
  { words: ['VISTA 400', 'VISTA PLUS 400', 'VISTAPLUS 400', 'VISTA+ 400'], text: '400N' },
  { words: ['RPX 100', 'RPX100'], text: 'ROLLEI RPX 100' },
  { words: ['RETRO 400S', 'RETRO400S', 'RETRO 400 S'], text: 'ROLLEI RETRO 400S' },
  { words: ['SUPERPAN 200', 'SUPERPAN200', 'SUPERPAN'], text: 'ROLLEI SUPERPAN 200' },
  { words: ['RPX 25', 'RPX25'], text: 'ROLLEI RPX 25' },
  { words: ['RPX 400', 'RPX400'], text: 'ROLLEI RPX 400' },
  { words: ['APX 100', 'APX100'], text: 'AGFAPHOTO APX 100' },
  { words: ['APX 400', 'APX400'], text: 'AGFAPHOTO APX 400' },
  { words: ['PHOENIX II', 'PHOENIX 2 ', 'PHOENIXII'], text: 'HARMAN PHOENIX II 200' },
  { words: ['PHOENIX'], text: 'HARMAN PHOENIX 200' },
  { words: ['CINESTILL 800T', 'CINESTILL 800 T'], text: 'CINESTILL 800T' },
  { words: ['CINESTILL 400D'], text: 'CINESTILL 400D' },
  { words: ['CINESTILL 50D'], text: 'CINESTILL 50D' },
  { words: ['VISION3 500T', 'VISION 3 500T', '5219'], text: 'EJ 07 7020' },
  { words: ['VISION3 250D', 'VISION 3 250D', '5207'], text: 'EN 18 1402' },
  { words: ['VISION3 50D', 'VISION 3 50D', '5203'], text: 'ER 04 8812' },
  { words: ['BERGGER PANCRO', 'PANCRO 400', 'PANCRO400'], text: 'BERGGER Pancro400' },
  { words: ['SHD 100', 'SHD100'], text: 'LUCKY SHD100 NEW' },
  { words: ['LOMOGRAPHY COLOR NEGATIVE 100', 'LOMOGRAPHY COLOUR NEGATIVE 100', 'LOMOGRAPHY CN100', 'LOMOGRAPHY CN 100', 'LOMO CN 100'], text: '100-2' },
  { words: ['LOMOGRAPHY COLOR NEGATIVE 800', 'LOMOGRAPHY COLOUR NEGATIVE 800', 'LOMOGRAPHY CN800', 'LOMOGRAPHY CN 800', 'LOMO CN 800'], text: 'CN 800-1' },
  { words: ['FOMAPAN 100'], text: 'FOMAPAN 100' },
  { words: ['FOMAPAN 200'], text: 'FOMAPAN 200' },
  { words: ['FOMAPAN 400', 'ACTION 400'], text: 'FOMAPAN 400' }
];

const STYLE_RULES = [
  // Kodak's colour negative films; its B&W, chromogenic B&W, slide and cine films are not confirmed.
  { id: 'kodakBw', words: ['TRI-X', 'TRI X', '400TX', 'T-MAX', 'TMAX', 'TMX', 'TMY', 'TMZ', 'P3200'], not: [] },
  { id: 'kodakSlide', words: ['EKTACHROME E100', 'KODAK E100', 'EKTACHROME 100', 'ELITE CHROME'], not: [] },
  { id: 'kodakColor', words: ['ULTRA MAX', 'ULTRAMAX', ' MAX 400', 'PORTRA', 'EKTAR', 'GOLD', 'COLORPLUS', 'COLOR PLUS', 'PRO IMAGE', 'KODACOLOR', 'VERICOLOR', 'GC400', 'GC 400', 'KODAK 200', 'KODAK 400'], not: ['TRI-X', 'TRI X', 'T-MAX', 'TMAX', 'BW400', 'T400CN', 'VISION', 'CHROME', 'CINESTILL', 'LOMOGRAPHY'] },
  { id: 'ilfordDelta', words: ['DELTA 100', 'DELTA 400', 'DELTA 3200', 'DELTA100', 'DELTA400', 'DELTA3200', 'ILFORD DELTA', ' DELTA '], not: ['KENTMERE'] },
  { id: 'ilford', words: ['ILFORD', 'HP5', 'FP4', 'PAN F', 'XP2', 'SFX', 'ORTHO PLUS'], not: ['KENTMERE'] },
  { id: 'kentmere', words: ['KENTMERE'], not: [] },
  { id: 'fujiColor', words: ['SUPERIA 200', 'S-200', 'PRO 400H', 'PRO400H', 'FUJICOLOR C200', 'FUJICOLOR C 200', ' C200 ', ' C200,', 'C200 135', 'X-TRA 400', 'XTRA 400', 'X-TRA400', 'XTRA400'], not: ['X-TRA 800', 'XTRA 800', 'X-TRA800', 'AGFA', 'HDC', 'KODAK'] },
  { id: 'cineStill', words: ['CINESTILL'], not: ['BWXX', 'DOUBLE-X'] },
  { id: 'harmanPhoenix', words: ['PHOENIX'], not: [] },
  { id: 'lomography', words: ['LOMOGRAPHY COLOR NEGATIVE 100', 'LOMOGRAPHY COLOR NEGATIVE 800', 'LOMOGRAPHY COLOUR NEGATIVE 100', 'LOMOGRAPHY COLOUR NEGATIVE 800', 'LOMOGRAPHY CN100', 'LOMOGRAPHY CN800', 'LOMOGRAPHY CN 100', 'LOMOGRAPHY CN 800', 'LOMO CN 100', 'LOMO CN 800'], not: ['F²', 'F2', 'CP100', 'REDSCALE', 'LOMOCHROME', 'X-PRO', 'XPRO', 'SLIDE'] },
  { id: 'kodakVision3', words: ['VISION3', 'VISION 3', '5219', '5207', '5203', '5213'], not: ['CINESTILL'] },
  { id: 'agfaApx', words: ['APX 100', 'APX 400', 'APX100', 'APX400', 'AGFAPHOTO APX', 'AGFA APX'], not: ['PROFESSIONAL'] },
  { id: 'agfaVista', words: ['VISTA 200', 'VISTA PLUS 200', 'VISTAPLUS 200', 'VISTA+ 200', 'VISTA 400', 'VISTA PLUS 400', 'VISTAPLUS 400', 'VISTA+ 400'], not: [] },
  { id: 'rolleiRetro', words: ['RETRO 400S', 'RETRO400S', 'RETRO 400 S', 'SUPERPAN', 'RPX 25', 'RPX25'], not: [] },
  { id: 'rolleiRpx', words: ['RPX 100', 'RPX 400', 'RPX100', 'RPX400'], not: [] },
  { id: 'bergger', words: ['BERGGER', 'PANCRO 400', 'PANCRO400'], not: [] },
  { id: 'fomapan', words: ['FOMAPAN', 'FOMA '], not: ['RETROPAN', 'ORTHO'] },
  // Lucky SHD 100 only: SHD 400 prints another layout (numbers on both edges, one roll).
  { id: 'luckyShd', words: ['SHD 100', 'SHD100'], not: [] },
  { id: 'fujifilmUs', words: ['FUJIFILM 200', 'FUJIFILM 400', 'FUJI 200', 'FUJI 400'], not: ['400H', 'PRO 400', 'SUPERIA', 'X-TRA', 'XTRA', 'NATURA', 'PRESS'] },
  { id: 'fujiAcros', words: ['ACROS II', 'ACROS 2', 'ACROSII'], not: [] },
  { id: 'fujiSlide', words: ['FUJICHROME', 'VELVIA', 'PROVIA', 'ASTIA', 'SENSIA', 'RDP', 'RVP', 'RXP'], not: [] }
];

/** The style of a film by its name ("Kodak ULTRA MAX 400 Film GC400"), or null. */
export function edgeStyleForFilmName(name) {
  if (!name || typeof name !== 'string') return null;
  const upper = ` ${name.toUpperCase()} `;
  if (MONOPAN_50.test(name)) return 'leicaMonopan';
  const rule = STYLE_RULES.find((r) => r.words.some((w) => upper.includes(w)) && !r.not.some((w) => upper.includes(w)));
  return rule ? rule.id : null;
}

/** The edge text a film prints, as far as the references show; otherwise its name in capitals. */
export function edgeTextForFilmName(name, styleId = edgeStyleForFilmName(name)) {
  if (!name) return '';
  const upper = ` ${name.toUpperCase()} `;
  if (styleId === 'leicaMonopan' && MONOPAN_50.test(name)) return edgeMarkingStyle(styleId).text;
  const known = KNOWN_EDGE_PRINTS.find((entry) => entry.words.some((w) => upper.includes(w)));
  if (known) return known.text;
  const style = edgeMarkingStyle(styleId);
  // The trade name, without the catalogue code a database adds after a comma.
  const words = name.split(',')[0].toUpperCase()
    .replace(/\((?:[^)]*)\)/g, ' ')
    .replace(/\b(FILM|PROFESSIONAL|COLOR NEGATIVE|COLOUR NEGATIVE|NEGATIVE)\b/g, ' ')
    .replace(/[^A-Z0-9 +\-/.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!style?.brand || words.startsWith(style.brand)) return words.slice(0, 48);
  return `${style.brand} ${words.replace(/^(KODAK|ILFORD|FUJIFILM|FUJI)\s+/, '')}`.slice(0, 48);
}

/**
 * The code a style prints with one of its stocks (an emulsion code, Vista's
 * roll code), or ''. Where rolls print different codes, `codes` lists those
 * read on real rolls, newest first, and one roll draws one of them: the first
 * with no roll named, otherwise the one the roll's name and date pick (FNV-1a
 * of `rollSeed`), so every frame of a roll carries the same code.
 */
export function edgeStyleCode(style, text, rollSeed = '') {
  const codes = style?.codes?.[String(text || '').trim().toUpperCase()];
  if (!codes) return '';
  if (!Array.isArray(codes)) return codes;
  const seed = String(rollSeed || '');
  if (!seed || codes.length < 2) return codes[0] || '';
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return codes[(hash >>> 0) % codes.length];
}

/** Where a stock's main number sits to the holes (`anchorPerf`; Velvia's differs from Provia's). */
export function edgeStyleAnchor(style, text) {
  return style?.anchorByStock?.[String(text || '').trim().toUpperCase()] ?? style?.anchorPerf ?? 0;
}

/** The DX number a style draws for one of its stocks (Delta 100, 400 and 3200 differ). */
export function edgeStyleDx(style, text) {
  if (!style) return [0, 0];
  return style.dxByStock?.[String(text || '').trim().toUpperCase()] || style.dx;
}

/**
 * A copy of `settings` (a sprocketEdge object) with `styleId`'s values put in:
 * the text (of `stock`, one of the style's films, when given), the marking
 * colour, the DX number and switches. Custom keeps
 * every value; auto puts in the unbranded defaults and leaves the text empty,
 * which composes as the film the photo was found to be.
 */
export function applyEdgeMarkingStyle(settings = {}, styleId, stock = null) {
  const id = normalizeEdgeStyleId(styleId);
  const next = { ...settings, style: id };
  if (id === EDGE_STYLE_CUSTOM) return next;
  const style = edgeMarkingStyle(id === EDGE_STYLE_AUTO ? EDGE_STYLE_PLAIN : id);
  // One stock of the style (a film picked in the dropdown), or its first.
  const text = style.stocks.find((entry) => stockKey(entry) === stockKey(stock)) || style.text;
  next.text = id === EDGE_STYLE_AUTO ? '' : text;
  next.letteringColor = style.letteringColor;
  next.textEnabled = id !== EDGE_STYLE_PLAIN;
  next.frameNumberEnabled = true;
  next.halfFrameMarksEnabled = true;
  next.dxEnabled = id === EDGE_STYLE_AUTO ? true : style.dxEnabled;
  [next.dx1, next.dx2] = edgeStyleDx(style, text);
  next.fontStyle = 'edgePixel';
  return next;
}

// The marking colours the styles put in: a setting that still holds one of
// them was not chosen by hand, so "auto" may replace it with the colour of
// the style it resolves to.
export const EDGE_STYLE_COLORS = Object.freeze([...new Set(EDGE_MARKING_STYLES.map((style) => style.letteringColor))]);

/**
 * What "auto" draws for one photo: the style of the first film name (the
 * film edge read, then the roll's stock) whose brand has a style, with that
 * film's edge text and the DX number read from the film. Null when none has
 * one: the border is then drawn as it was before styles existed. Returns
 * { style, text, letteringColor, dx: [dx1, dx2] | null, filmName }.
 */
export function resolveAutoEdgeStyle({ filmNames = [], dxNumber = null } = {}) {
  const dx = typeof dxNumber === 'string' && /^\d{1,3}-\d{1,2}$/.test(dxNumber) ? dxNumber.split('-').map(Number) : null;
  for (const name of filmNames) {
    const id = edgeStyleForFilmName(name);
    if (!id) continue;
    const style = edgeMarkingStyle(id);
    return { style: id, text: edgeTextForFilmName(name, id), letteringColor: style.letteringColor, dx, filmName: name };
  }
  return null;
}
