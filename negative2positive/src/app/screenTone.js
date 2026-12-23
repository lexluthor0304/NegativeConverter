// The frame around the page in the tone of the page: the light table is light, the workbench and
// the camera view are dark, whatever the system is set to. On a phone the clock and the battery
// stand on the page itself and must be readable there; on a desktop it is the title bar. A
// browser colours its own bar after the meta element.
export function followScreenTone({ document, tell = null }) {
  const { body, defaultView: { MutationObserver, getComputedStyle } } = document;
  const camera = document.getElementById('loupeOverlay');
  const meta = document.querySelector('meta[name="theme-color"]');
  let shown = null;
  const follow = () => {
    const dark = body.matches('.studio-loaded, .studio-opening') || camera?.hidden === false;
    if (dark === shown) return;
    shown = dark;
    if (meta) meta.content = getComputedStyle(body).getPropertyValue(dark ? '--w1' : '--ground').trim();
    tell?.(dark);
  };
  const changes = new MutationObserver(follow);
  changes.observe(body, { attributes: true, attributeFilter: ['class'] });
  if (camera) changes.observe(camera, { attributes: true, attributeFilter: ['hidden'] });
  follow();
}
