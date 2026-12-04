// The layout stays still under a press, for as long as a double press takes (#2102’s review; designs/developing.md,
// “Design habits”, 12: nothing moves a button under the pointer). A press redraws the page, and two redraws put
// another button where the pressed one was: a failed reply’s or a host card’s Dismiss goes and Retry or Resume slides
// into its place, and the composer’s Send becomes Stop. The second press of a quick double then fired a button the
// person hadn’t seen: a turn resumed or run again, the reply just started stopped.
//
// So the pressed control keeps its place for that long: Dismiss’s place stays empty, and Send stays Send. The hold
// ends at the first of: the pointer moving a few pixels from where it pressed, a press elsewhere, the pointer leaving
// the page, or a second gone by. Then the page draws what it would have. A press of the mouse, a pen or a finger
// holds; the keyboard’s doesn’t, since focus is put where a design says.
//
// A list whose next row comes up with the same action (the queue’s Remove and Send now, the next agent’s Stop) isn’t
// held: pressing again there is what clearing the list means.

import { h } from './dom.mjs';

/** How long a place is held: longer than the gap between the presses of a double press, and no longer than a person waits. */
export const STILL_MS = 1000;
/** How far the pointer moves, in px, before it has left where it pressed: a hand at rest moves it this much. */
const SAME_PX = 6;

/**
 * What the last press holds still: its key, where the pointer pressed, what to draw again once it’s let go, and its bound.
 * @type {{ key: unknown, x: number, y: number, redraw: (() => void) | null, timer: ReturnType<typeof setTimeout> } | null}
 */
let held = null;

/** Whether a press still holds this key’s place. @param {unknown} key */
export const still = (key) => held?.key === key;

/**
 * A click holds a place still (still, slot) until the pointer moves away, or STILL_MS at most. One place at a time:
 * a press that holds another lets the last one go. A press on the place already held changes nothing: its hold runs
 * on to its bound, so pressing again and again doesn’t keep it, nor let it go between two presses.
 * @param {MouseEvent} e  the click @param {unknown} key  names the place, to whoever draws it
 * @param {() => void} [redraw]  draws the place as it is now, once it’s let go; a slot is taken out without it
 */
export function holdStill(e, key, redraw) {
  // A click the keyboard made (Enter or Space on what has focus) has no place.
  if (e.detail === 0 || still(key)) return;
  letGo();
  held = { key, x: e.clientX, y: e.clientY, redraw: redraw ?? null, timer: setTimeout(letGo, STILL_MS) };
}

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
// The pointer left the page, or the page lost it to another window.
document.addEventListener('pointerleave', letGo);
addEventListener('blur', letGo);

/**
 * A click handler for a control that is drawn as another where it stands (the composer’s Send, which becomes Stop): it
 * holds the control as it is, when the press has something to act on, then acts.
 * @param {Element} control @param {() => void} redraw  draws it as it is now
 * @param {() => unknown} act @param {() => unknown} acts  whether the press will do anything: one that won’t holds nothing
 */
export const pressing = (control, redraw, act, acts) => (/** @type {MouseEvent} */ e) => {
  if (acts()) holdStill(e, control, redraw);
  return act();
};
