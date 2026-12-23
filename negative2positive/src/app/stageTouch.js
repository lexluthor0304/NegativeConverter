// Fingers on the photo. One finger moves a magnified photo; two magnify it where they are and carry it
// along; a double tap magnifies a spot and goes back; at its full size, a swipe turns to the photo
// beside it. A tool (the crop, a brush, picking a colour) has one finger to itself, and two still
// magnify, but for the crop, whose box is what the fingers hold.
//
// The mouse, the wheel and the pen are main.js's own: only touches are read here, and the pinch of a
// trackpad in WebKit (Safari and the Mac app), which has events of its own there and is a wheel elsewhere.
import { takeTouchDrags } from '../ui/touchDrags.js';

const SLOP = 10;          // px a finger may wander and still be a tap
const TAP_MS = 320;       // two taps this close in time
const TAP_REACH = 40;     // and in place are a double tap
const TURN = 56;          // px a swipe goes before it turns the photo
const FOLLOW = 0.4;       // how far the photo goes along with it
const FIT = 1.04;         // a pinch let go this close to the whole photo shows the whole photo

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const between = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * @param {HTMLElement} stage where the photo stands
 * @param {{ print: HTMLElement, tool: () => ''|'crop'|'brush'|'sample', zoom: () => number,
 *   zoomAt: (zoom: number, x: number, y: number) => void, panBy: (dx: number, dy: number) => void,
 *   toFit: () => void, toggle: (x: number, y: number) => void, dropStroke: () => void,
 *   sample: (target: EventTarget, x: number, y: number) => void, canTurn: () => boolean, turn: (by: 1|-1) => void }} photo
 */
export function mountStageTouch(stage, photo) {
  const fingers = new Map();
  let pinch = null, one = null, lastTap = null, doubled = -Infinity;

  const follow = px => { photo.print.style.translate = px ? `${Math.round(px)}px` : ''; };
  const pair = () => [...fingers.values()].slice(0, 2);

  function down(event) {
    if (event.pointerType !== 'touch' || event.target.closest?.('button, a, input')) return;
    const at = { x: event.clientX, y: event.clientY };
    fingers.set(event.pointerId, at);
    if (fingers.size === 1) {
      one = { from: at, last: at, moved: false, swipe: 0, at: event.timeStamp };
      return;
    }
    if (photo.tool() === 'crop') return;
    // The second finger: what the first one had begun was the start of this.
    event.stopPropagation();
    event.preventDefault();
    if (photo.tool() === 'brush') photo.dropStroke();
    follow(0);
    one = null;
    const [a, b] = pair();
    pinch = { zoom: photo.zoom(), apart: Math.max(1, distance(a, b)), middle: between(a, b) };
  }

  function move(event) {
    if (!fingers.has(event.pointerId)) return;
    const at = { x: event.clientX, y: event.clientY };
    fingers.set(event.pointerId, at);
    if (pinch) {
      event.stopPropagation();
      const [a, b] = pair(), middle = between(a, b);
      photo.panBy(middle.x - pinch.middle.x, middle.y - pinch.middle.y);
      photo.zoomAt(pinch.zoom * distance(a, b) / pinch.apart, middle.x, middle.y);
      pinch.middle = middle;
      return;
    }
    if (!one) return;
    const dx = at.x - one.from.x, dy = at.y - one.from.y;
    if (!one.moved && Math.hypot(dx, dy) <= SLOP) return;
    const first = !one.moved;
    one.moved = true;
    const by = { x: at.x - one.last.x, y: at.y - one.last.y };
    one.last = at;
    if (photo.tool()) return;
    if (photo.zoom() > 1) photo.panBy(by.x, by.y);
    else if (first ? Math.abs(dx) > 1.5 * Math.abs(dy) && photo.canTurn() : one.swipe) {
      one.swipe = dx || one.swipe;
      follow(dx * FOLLOW);
    }
  }

  function up(event) {
    if (!fingers.delete(event.pointerId)) return;
    if (pinch) {
      if (fingers.size >= 2) return;
      pinch = null;
      if (photo.zoom() < FIT) photo.toFit();
      // The finger that stays goes on moving the photo; lifting it is no tap.
      const [left] = fingers.values();
      one = left ? { from: left, last: left, moved: true, swipe: 0, at: 0 } : null;
      return;
    }
    const was = one;
    one = null;
    follow(0);
    if (!was || event.type === 'pointercancel') return;
    const tool = photo.tool();
    if (tool === 'sample' && was.moved) photo.sample(event.target, event.clientX, event.clientY);
    if (tool) return;
    if (was.swipe) {
      if (Math.abs(was.swipe) >= TURN) photo.turn(was.swipe < 0 ? 1 : -1);
      return;
    }
    if (was.moved) return;
    const again = lastTap && event.timeStamp - lastTap.at < TAP_MS && distance(lastTap, was.from) < TAP_REACH;
    lastTap = again ? null : { ...was.from, at: event.timeStamp };
    if (!again) return;
    doubled = event.timeStamp;
    photo.toggle(was.from.x, was.from.y);
  }

  takeTouchDrags(stage);
  const early = { capture: true, passive: false };
  stage.addEventListener('pointerdown', down, early);
  stage.addEventListener('pointermove', move, early);
  stage.addEventListener('pointerup', up, early);
  stage.addEventListener('pointercancel', up, early);
  // Some engines make a double click of the two taps as well.
  stage.addEventListener('dblclick', event => { if (event.timeStamp - doubled < 700) event.stopImmediatePropagation(); }, early);

  let spread = 0;
  const trackpad = handle => event => {
    event.preventDefault();
    if (!fingers.size && photo.tool() !== 'crop') handle(event);
  };
  stage.addEventListener('gesturestart', trackpad(() => { spread = photo.zoom(); }), early);
  stage.addEventListener('gesturechange', trackpad(event => { if (spread) photo.zoomAt(spread * event.scale, event.clientX, event.clientY); }), early);
  stage.addEventListener('gestureend', trackpad(() => {
    spread = 0;
    if (photo.zoom() < FIT) photo.toFit();
  }), early);
}
