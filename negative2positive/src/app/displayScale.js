// Media-query notifications cover display moves and browser zoom. Some hosts
// change the ratio without a resize or query event when the CSS viewport stays
// the same. Check again before input, including after restoring a suspended page.
// No polling or pointer-move listener is needed.
export function watchDisplayScale({ host = window, invalidateCanvasDisplayFit, refitCanvasToContainer, syncBrushTools }) {
  let ratio = host.devicePixelRatio || 1;
  let query;
  function detach() {
    if (query?.removeEventListener) query.removeEventListener('change', check);
    else query?.removeListener?.(check);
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
  const events = ['focus', 'pageshow', 'pointerdown', 'keydown'];
  for (const name of events) host.addEventListener(name, check, { capture: true, passive: true });
  return () => {
    detach();
    for (const name of events) host.removeEventListener(name, check, true);
  };
}
