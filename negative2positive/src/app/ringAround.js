// The ring-around: the open photo in the middle, and around it the same photo a little
// lighter, darker and towards each colour, the way a printer finds the right filters. The
// print that looks right is the one to press. Beside it the looks show themselves on the
// photo.
import { studioText } from './studioText.js';

const SIDE = 240;                       // the longer side of a small print
const COLOUR_STEP = 14, LIGHT_STEP = 9; // units of the sliders, from one print to the next
const CONTRAST_STEP = 16;
const SETTLE_MS = 120;

const colour = COLOUR_STEP, both = Math.round(COLOUR_STEP * .7);
// Row by row, the middle being the photo itself. Opposite prints have opposite colours.
const COLOUR_RING = [
  ['ringYellow', { coreTemperature: colour }], ['ringLighter', { coreExposure: LIGHT_STEP }], ['ringRed', { coreTemperature: both, coreTint: both }],
  ['ringGreen', { coreTint: -colour }], ['ringNow', {}], ['ringMagenta', { coreTint: colour }],
  ['ringCyan', { coreTemperature: -both, coreTint: -both }], ['ringDarker', { coreExposure: -LIGHT_STEP }], ['ringBlue', { coreTemperature: -colour }]
];
// Without colour: lighter and darker, softer and harder.
const TONE_RING = [
  [null, { coreExposure: LIGHT_STEP, coreContrast: -CONTRAST_STEP }], ['ringLighter', { coreExposure: LIGHT_STEP }], [null, { coreExposure: LIGHT_STEP, coreContrast: CONTRAST_STEP }],
  ['ringSoft', { coreContrast: -CONTRAST_STEP }], ['ringNow', {}], ['ringHard', { coreContrast: CONTRAST_STEP }],
  [null, { coreExposure: -LIGHT_STEP, coreContrast: -CONTRAST_STEP }], ['ringDarker', { coreExposure: -LIGHT_STEP }], [null, { coreExposure: -LIGHT_STEP, coreContrast: CONTRAST_STEP }]
];
const AXES = ['coreExposure', 'coreTemperature', 'coreTint', 'coreContrast'];
const clamp = (value) => Math.min(100, Math.max(-100, Math.round(value)));

// What a step means for the settings of the photo in the middle.
export const ringChanges = (state, step) => Object.fromEntries(
  Object.entries(step).map(([key, by]) => [key, clamp((Number(state[key]) || 0) + by)]));
export const ringSteps = (monochrome) => (monochrome ? TONE_RING : COLOUR_RING);

function show(canvas, print) {
  canvas.width = print.width; canvas.height = print.height;
  canvas.getContext('2d').putImageData(print, 0, 0);
}
const idle = () => new Promise((resolve) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(resolve, { timeout: 400 }); else setTimeout(resolve, 16);
});

/**
 * prints: createSamplePrints(). monochrome(): the photo has no colour. language(). choose(changes, id):
 * makes the changes to the photo as one undo step; `id` names it. signature(): changes whenever the
 * prints would.
 */
export function mountRingAround({ state, prints, monochrome, language, choose, signature }) {
  const section = document.getElementById('studioRing'), ring = document.getElementById('ringAround'), automatic = document.getElementById('ringAuto');
  const looks = [...document.querySelectorAll('.studio-looks [data-model]')];
  const cells = COLOUR_RING.map(() => {
    const button = Object.assign(document.createElement('button'), { type: 'button' });
    button.append(document.createElement('canvas'), document.createElement('span'));
    return button;
  });
  cells[4].className = 'now';
  cells[4].disabled = true;
  ring.append(...cells);
  const swatches = looks.map((button) => {
    const canvas = document.createElement('canvas');
    button.querySelector('.studio-look-swatch').append(canvas);
    return canvas;
  });
  let round = 0, timer = 0, made = null, seen = false, named = '';

  function name(mono) {
    const lang = language(), key = `${lang}:${mono}`;
    if (key === named) return;
    named = key;
    const say = (id) => (studioText[lang] || studioText.en)[id];
    const steps = ringSteps(mono);
    steps.forEach(([id, step], i) => {
      const label = id ? say(id) : [step.coreExposure > 0 ? 'ringLighter' : 'ringDarker', step.coreContrast > 0 ? 'ringHard' : 'ringSoft'].map(say).join(!['zh', 'ja'].includes(lang) ? ', ' : '、');
      cells[i].lastChild.textContent = id ? label : '';
      cells[i].setAttribute('aria-label', label);
    });
  }

  async function render() {
    const mine = ++round, mono = monochrome(), ready = prints.ready();
    section.hidden = !ready;
    automatic.hidden = !AXES.some((key) => state[key]);
    if (!ready || !seen || document.hidden) return;
    name(mono);
    const key = signature();
    if (key === made) return;
    const steps = ringSteps(mono);
    // The middle first, then the looks in sight, then around.
    const jobs = [[cells[4].firstChild, {}], ...looks.flatMap((button, i) => (button.offsetParent ? [[swatches[i], { coreColorModel: button.dataset.model }]] : [])),
      ...steps.flatMap(([, step], i) => (i === 4 ? [] : [[cells[i].firstChild, ringChanges(state, step)]]))];
    for (const [canvas, changes] of jobs) {
      await idle();
      // The roll may have been closed meanwhile.
      if (mine !== round || !prints.ready()) return;
      let print;
      try { print = await prints.print(changes, SIDE, { cut: true }); } catch (error) { console.warn('A small print failed:', error); return; }
      if (mine !== round) return;
      show(canvas, print);
      if (canvas === cells[4].firstChild) ring.style.setProperty('--shape', String(Math.max(1, print.width / print.height)));
    }
    made = key;
  }

  cells.forEach((button, i) => button.addEventListener('click', () => {
    const step = ringSteps(monochrome())[i][1];
    if (i !== 4 && prints.ready()) choose(ringChanges(state, step), 'ringAround');
  }));
  automatic.addEventListener('click', () => choose(Object.fromEntries(AXES.map((key) => [key, 0])), 'ringAuto'));

  const api = {
    // After the photo settled: a new photo, an edit, another language.
    refresh() {
      clearTimeout(timer);
      timer = setTimeout(render, SETTLE_MS);
    },
    // While something is dragged the main thread belongs to the photo.
    pause() { round++; clearTimeout(timer); }
  };
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      const now = entries.at(-1).isIntersecting;
      if (now && !seen) api.refresh();
      seen = now;
    }).observe(section);
  } else seen = true;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) api.refresh(); });
  return api;
}
