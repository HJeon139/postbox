// An agent’s update to a review that’s full screen waits while the person scrolls it (#2243). Full screen, the review is
// its own scroll box, drawn anew with its item, and the browser drops what’s left of a scroll (a fling, a drag, a key’s
// steps) with the box it was on, even one moved to the new item. So the item is drawn again once the box is still, from
// what it is by then. The conversation and the side panel keep their scroll boxes, and don’t wait.

import { canScroll } from './scroll-input.mjs';

/** How long after the last sign of a scroll the box is still: longer than the gap between a wheel’s turns. */
const STILL_MS = 150;
const FULL = '.rv-box.rv-full';
/** When a review full screen last scrolled, and whether a finger or a button is down on it. */
let last = Number.NEGATIVE_INFINITY;
let pressed = false;

/** @param {(e: any) => void} heard */
const onFull = (heard) => (/** @type {Event} */ e) => {
  if (e.target instanceof Element && e.target.closest(FULL)) heard(e);
};
// Each scroll of the box, whatever made it: a wheel over a diagram’s frame or a drag of the scrollbar shows nowhere
// else. And what starts one, since its first step lands a frame later.
for (const type of ['scroll', 'wheel', 'touchmove', 'keydown'])
  addEventListener(
    type,
    onFull((e) => (type === 'scroll' || canScroll(e)) && (last = performance.now())),
    { capture: true, passive: true },
  );

// A press holds the box until it ends: a finger or the scrollbar can rest in the middle of a drag. A touch’s end goes
// to what it began on, even off the page, so it’s heard there. A press on a scrollbar may tell nothing of its end, but
// the pointer’s next move says no button is down.
addEventListener(
  'touchstart',
  onFull((e) => {
    pressed = true;
    for (const type of ['touchend', 'touchcancel']) e.target.addEventListener(type, (/** @type {TouchEvent} */ end) => (pressed = end.touches.length > 0));
  }),
  { capture: true, passive: true },
);
addEventListener(
  'pointerdown',
  onFull((e) => e.pointerType === 'mouse' && (pressed = true)),
  true,
);
for (const type of ['pointerup', 'pointermove'])
  addEventListener(
    type,
    (e) => /** @type {PointerEvent} */ (e).pointerType === 'mouse' && !(/** @type {PointerEvent} */ (e).buttons) && (pressed = false),
    true,
  );

/** How long item waits: a moment for a review full screen in it that’s being scrolled, else nothing. @param {Element} item */
function waitOf(item) {
  if (!item.isConnected || !item.querySelector(FULL)) return 0;
  return pressed ? STILL_MS : last + STILL_MS - performance.now();
}
/** The items waiting to be drawn again. @type {WeakSet<Element>} */
const waiting = new WeakSet();

/**
 * Whether item, on the page, is to wait for the person’s scroll of the review full screen in it; then draw is called
 * once it’s still, if the item is still on the page: once, however many updates came meanwhile.
 * @param {HTMLElement | undefined} item @param {() => void} draw @returns {boolean}
 */
export function waitsForScroll(item, draw) {
  if (!item) return false;
  if (waiting.has(item)) return true;
  if (waitOf(item) <= 0) return false;
  waiting.add(item);
  const check = () => {
    const wait = waitOf(item);
    if (wait > 0) return void setTimeout(check, wait);
    waiting.delete(item);
    if (item.isConnected) draw();
  };
  setTimeout(check, waitOf(item));
  return true;
}
