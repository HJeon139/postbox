// Holds a pressed control’s place for SLOT_MS, or SEND_MS for the composer’s Send, so the second press of a quick
// double press lands where the first did (#2102; designs/architecture/front-end.md, “A press shows at once”;
// designs/developing.md, “Design habits”). Only a pointer press holds, and the hold ends sooner on a move, a press
// elsewhere, the mouse leaving the page or a key. A second press on Send later than SEND_MS lands on Stop, by the
// owner’s choice. Lists whose next row has the same action don’t use it.

import { h } from './dom.mjs';

/** How long an empty place is held (Dismiss’s): longer than the gap between the presses of a double press. */
export const SLOT_MS = 1000;
/** How long the composer’s Send stays Send after a pointer press: the owner’s ceiling on how long Stop may wait. */
export const SEND_MS = 100;
/** How far the pointer moves, in px, before it has left where it pressed: a hand at rest moves it this much. */
const SAME_PX = 6;

/**
 * What the last press holds still: its key, where the pointer pressed, what to draw again once it’s let go, and its bound.
 * @type {{ key: unknown, x: number, y: number, redraw: (() => void) | null, timer: ReturnType<typeof setTimeout>, until: number } | null}
 */
let held = null;

/** Whether a press still holds this key’s place. @param {unknown} key */
export const still = (key) => held?.key === key;

/**
 * A click holds a place still (still, slot) until the pointer moves away, or `ms` at most. One place at a time:
 * a press that holds another lets the last one go. A press on the place already held changes nothing: its hold runs
 * on to its bound, so pressing again and again doesn’t keep it, nor let it go between two presses.
 * @param {MouseEvent} e  the click @param {unknown} key  names the place, to whoever draws it
 * @param {() => void} [redraw]  draws the place as it is now, once it’s let go; a slot is taken out without it
 * @param {number} [ms]  how long at most
 */
export function holdStill(e, key, redraw, ms = SLOT_MS) {
  // A click the keyboard made (Enter or Space on what has focus) has no place.
  if (e.detail === 0 || still(key)) return;
  letGo();
  held = { key, x: e.clientX, y: e.clientY, redraw: redraw ?? null, timer: setTimeout(letGo, ms), until: performance.now() + ms };
}

/** When the hold of this key ends at the latest (performance.now()), or 0 when none is held. @param {unknown} key */
export const heldUntil = (key) => (still(key) ? /** @type {{ until: number }} */ (held).until : 0);

/** The empty place a control leaves while its press holds it: as wide as the control was, and nothing to press or read. */
export const slot = (/** @type {unknown} */ key, /** @type {string} */ classes, /** @type {string} */ label) =>
  still(key) ? h(`span.${classes}.press-still`, { 'aria-hidden': 'true' }, label) : null;

function letGo() {
  const was = held;
  held = null;
  if (!was) return;
  clearTimeout(was.timer);
  for (const n of document.querySelectorAll('.press-still')) n.remove();
  was.redraw?.();
}

/** The pointer is somewhere other than where it pressed: by a move (the browser sends one with no move, after a layout change) or by a press. */
function elsewhere(/** @type {PointerEvent} */ e) {
  if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > SAME_PX) letGo();
}
addEventListener('pointermove', elsewhere, { capture: true, passive: true });
addEventListener('pointerdown', elsewhere, { capture: true, passive: true });
// The mouse left the page, or the page lost it to another window. Not a finger: a touch pointer leaves the page each
// time it lifts, before its click, so the second tap of a double would end the hold it is meant to meet.
document.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && letGo());
addEventListener('blur', letGo);
// A key: what it presses is what the page shows now (Enter on Send held as Send while a reply runs stops the reply).
addEventListener('keydown', letGo, { capture: true });

/**
 * A click handler for a control that is drawn as another where it stands (the composer’s Send, which becomes Stop): it
 * holds the control as it is, when the press has something to act on, then acts.
 * @param {Element} control @param {() => void} redraw  draws it as it is now
 * @param {() => unknown} act @param {() => unknown} acts  whether the press will do anything: one that won’t holds nothing
 */
export const pressing = (control, redraw, act, acts) => (/** @type {MouseEvent} */ e) => {
  if (acts()) holdStill(e, control, redraw, SEND_MS);
  return act();
};
