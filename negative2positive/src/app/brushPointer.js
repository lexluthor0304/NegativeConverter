// What the mouse and the pen are while a brush is out: a ring as large as what the brush will
// cover, and the hand that moves a magnified photo for as long as the space bar is held.

const TRIED_FOR = 900;    // ms the ring stands in the middle of the photo after its size was changed

/**
 * @param {{ ring: HTMLElement, stage: HTMLElement, radius: () => number,
 *   photo: () => { left: number, top: number, width: number, height: number } }} brush
 *   radius: what the brush that is out covers, in pixels of the page; 0 when there is none.
 *   photo: where the photo is, in client pixels.
 * @returns {{ draw: () => void, tryOut: () => void }} draw: the brush or the view has changed.
 *   tryOut: its size was changed; with no pointer on the photo it is shown in the middle of it.
 */
export function mountBrushRing({ ring, stage, radius, photo }) {
  let pointer = null, trying = 0;

  // The middle of what can be seen of the photo.
  function middle(view) {
    const box = photo();
    const half = (from, to, least, most) => (Math.max(from, least) + Math.min(to, most)) / 2;
    return { x: half(box.left, box.left + box.width, view.left, view.right), y: half(box.top, box.top + box.height, view.top, view.bottom) };
  }

  function draw() {
    const size = 2 * radius();
    ring.hidden = !(size > 0 && (pointer || trying));
    if (ring.hidden) return;
    const view = stage.getBoundingClientRect(), at = pointer || middle(view);
    ring.style.width = ring.style.height = `${size}px`;
    ring.style.transform = `translate(${at.x - view.left - size / 2}px, ${at.y - view.top - size / 2}px)`;
  }

  // Before a brush can stop the event. A finger lies on what it paints, and has no ring.
  stage.addEventListener('pointermove', event => {
    const over = event.pointerType !== 'touch' && !event.target.closest?.('button, a');
    pointer = over ? { x: event.clientX, y: event.clientY } : null;
    draw();
  }, { capture: true, passive: true });
  stage.addEventListener('pointerleave', () => { pointer = null; draw(); });

  return {
    draw,
    tryOut() {
      clearTimeout(trying);
      trying = setTimeout(() => { trying = 0; draw(); }, TRIED_FOR);
      draw();
    },
  };
}

/**
 * The hand. With a tool on the photo a drag is the tool's; the photo is moved while the space bar
 * is held, as everywhere, and by the middle button at any time.
 *
 * @param {{ stage: HTMLElement, magnified: () => boolean, move: (dx: number, dy: number) => void,
 *   tapped: () => void, changed?: () => void }} photo
 *   tapped: the space bar was let go and the photo had not been touched.
 * @returns {{ take: () => void, readonly taken: boolean }} take: the space bar went down.
 */
export function mountHand({ stage, magnified, move, tapped, changed = () => {} }) {
  let taken = false, used = false, drag = null;

  function show() {
    stage.classList.toggle('hand-out', taken);
    stage.classList.toggle('zoom-panning', Boolean(drag));
    changed();
  }

  function letGo() {
    if (!taken) return false;
    taken = false;
    show();
    return !used;
  }
  window.addEventListener('keyup', event => { if (event.code === 'Space' && letGo()) tapped(); });
  window.addEventListener('blur', letGo);

  const early = { capture: true, passive: false };
  stage.addEventListener('pointerdown', event => {
    const hand = event.button === 1 || (taken && event.button === 0);
    if (!hand || event.pointerType === 'touch' || !magnified()) return;
    event.preventDefault();
    event.stopPropagation();
    used = true;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try { stage.setPointerCapture(event.pointerId); } catch { /* not an active pointer */ }
    show();
  }, early);
  stage.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    event.stopPropagation();
    move(event.clientX - drag.x, event.clientY - drag.y);
    drag.x = event.clientX;
    drag.y = event.clientY;
  }, early);
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stage.addEventListener(end, event => {
      if (event.pointerId !== drag?.id) return;
      event.stopPropagation();
      drag = null;
      show();
    }, early);
  }

  return {
    take() { taken = true; used = false; show(); },
    get taken() { return taken; },
  };
}

/** The next size of a brush for a key press: a step that can be seen, whatever the size is. */
export function brushStep(size, direction) {
  return direction > 0 ? Math.max(size + 1, Math.round(size * 1.15)) : Math.min(size - 1, Math.round(size / 1.15));
}
