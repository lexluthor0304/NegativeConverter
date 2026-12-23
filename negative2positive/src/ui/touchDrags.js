// Fingers that move something of the page's own: the photo, the crop, a curve, the loupe.
//
// `touch-action` keeps the browser from scrolling with them. Chromium on Windows, Linux and
// Android still lets that scroll roll on, unseen, once a quick finger is lifted, and takes the
// next tap, wherever it lands, for the one that stops it: for a second or two no button answers.
// It starts no such scroll for a finger whose moves the page takes. (Its input_router_impl.cc
// asks the fling controller before touch_action_filter.cc drops the scroll.)

const SLOP = 10; // px a finger may wander and still be a tap

/** sideways: only the fingers that set out to the side; the others go on scrolling the page. */
export function takeTouchDrags(element, { sideways = false } = {}) {
  let from = null, ours = null;
  element.addEventListener('touchstart', event => {
    const touch = event.changedTouches[0];
    from = { x: touch.clientX, y: touch.clientY };
    ours = event.target.closest?.('button, a, input') ? false : null; // or not known yet
  }, { passive: true });
  element.addEventListener('touchmove', event => {
    if (ours === null) {
      const touch = event.changedTouches[0];
      const across = Math.abs(touch.clientX - from.x), along = Math.abs(touch.clientY - from.y);
      if (Math.max(across, along) <= SLOP) return;
      ours = !sideways || across > along;
    }
    if (ours && event.cancelable) event.preventDefault();
  }, { passive: false });
}
