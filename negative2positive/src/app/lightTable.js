// The first screen's strip of film: a loupe follows the pointer and shows the frame under it
// as the app prints it. The strip is drawn by styles/light-table.css.
import { takeTouchDrags } from '../ui/touchDrags.js';

const STRIP = { width: 116, height: 35 }; // mm
const PRINTS = [
  new URL('../assets/light-table/stall-print.webp', import.meta.url).href,
  new URL('../assets/light-table/taxi-print.webp', import.meta.url).href,
  new URL('../assets/light-table/road-print.webp', import.meta.url).href,
];
const frameCentre = index => 20 + 38 * index;

export function mountLightTable(table, { document = table.ownerDocument, window = document.defaultView } = {}) {
  const strip = table.querySelector('.film-strip');
  const loupe = table.querySelector('.table-loupe');
  const view = table.querySelector('.table-loupe-view');
  const slider = table.querySelector('.table-loupe-at');
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  let held = false; // by a person: the loupe no longer moves by itself

  // Millimetres from the strip's corner.
  const place = (x, y) => {
    table.style.setProperty('--at-x', `calc(${x.toFixed(2)} * var(--mm))`);
    table.style.setProperty('--at-y', `calc(${y.toFixed(2)} * var(--mm))`);
    slider.value = String(Math.round(x / STRIP.width * 100));
  };
  const follow = event => {
    if (event.pointerType === 'touch' && event.type === 'pointermove' && !event.isPrimary) return;
    const box = strip.getBoundingClientRect();
    if (!box.width) return;
    held = true;
    delete table.dataset.gliding;
    const x = (event.clientX - box.left) / box.width * STRIP.width;
    const y = (event.clientY - box.top) / box.height * STRIP.height;
    place(Math.min(STRIP.width - 6, Math.max(6, x)), Math.min(STRIP.height - 10, Math.max(10, y)));
  };
  takeTouchDrags(strip, { sideways: true });
  table.addEventListener('pointermove', follow);
  table.addEventListener('pointerdown', follow);
  slider.addEventListener('input', () => {
    held = true;
    delete table.dataset.gliding;
    place(Number(slider.value) / 100 * STRIP.width, STRIP.height / 2);
  });

  // The prints come after the page: the frame the loupe rests on first. Once it is there the
  // loupe slides onto it from the frame beside it, a single time.
  const load = frame => {
    const image = document.createElement('img');
    image.alt = '';
    image.style.setProperty('--frame', frame);
    image.src = PRINTS[frame];
    view.append(image);
    return image.decode().catch(() => {});
  };
  if (!calm) place(frameCentre(0) + 6, STRIP.height / 2);
  const start = async () => {
    await Promise.all([load(1), load(0)]);
    void load(2);
    if (held) return;
    if (!calm) table.dataset.gliding = '';
    window.requestAnimationFrame(() => place(frameCentre(1), STRIP.height / 2));
  };
  if (document.readyState === 'complete') void start();
  else window.addEventListener('load', () => void start(), { once: true });
  loupe.addEventListener('transitionend', () => { delete table.dataset.gliding; }, { once: true });
  return { place };
}
