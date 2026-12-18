// A screen change can arrive without a resize or media-query event when
// the CSS viewport stays the same. The resolution query also covers zoom.
// Recheck before input for hosts without either signal or after suspension.
// No polling or pointer-move listener is needed.
export function watchDisplayScale({ host = window, invalidateCanvasDisplayFit, refitCanvasToContainer, syncBrushTools }) {
  let ratio = host.devicePixelRatio || 1;
  let query;
  function detach() {
    if (query?.removeEventListener) query.removeEventListener('change', check);
    else query?.removeListener?.(check);
    query = null;
  }
  function listen() {
    query = host.matchMedia?.(`(resolution: ${ratio}dppx), (-webkit-device-pixel-ratio: ${ratio})`);
    if (query?.addEventListener) query.addEventListener('change', check);
    else query?.addListener?.(check);
  }
  function check() {
    const next = host.devicePixelRatio || 1;
    if (next === ratio) return;
    detach();
    ratio = next;
    listen();
    invalidateCanvasDisplayFit();
    // Start resizing the display plane in the next task. The user may already
    // be pressing a slider. Ordinary window resizes keep their debounce.
    refitCanvasToContainer({ delay: 0 });
    syncBrushTools({ resize: true });
  }
  listen();
  const screen = host.screen;
  screen?.addEventListener?.('change', check);
  const events = ['focus', 'pageshow', 'pointerdown', 'keydown'];
  const options = { capture: true, passive: true };
  for (const name of events) host.addEventListener(name, check, options);
  return () => {
    detach();
    screen?.removeEventListener?.('change', check);
    for (const name of events) host.removeEventListener(name, check, options);
  };
}
