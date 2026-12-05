// The layout stays still under a press, for as long as a double press takes (#2102’s review; designs/developing.md,
// “Design habits”, 12: nothing moves a button under the pointer). A press redraws the page, and two redraws put
// another button where the pressed one was: a failed reply’s or a host card’s Dismiss goes and Retry or Resume slides
// into its place, and the composer’s Send becomes Stop. The second press of a quick double then fired a button the
// person hadn’t seen: a turn resumed or run again, the reply just started stopped.
//
// So the pressed control keeps its place for a while, each for a bound of its own: Dismiss’s place stays empty for
// about a second (SLOT_MS), and Send stays Send for 100 ms (SEND_MS), the owner’s ceiling on how long Stop may be out
// of reach. The hold ends sooner at: the pointer moving a few pixels from where it pressed, a press elsewhere, the
// mouse leaving the page, or a key pressed. Then the page draws what it would have. A press of the mouse, a pen or a
// finger holds; the keyboard’s doesn’t, since focus is put where a design says, and a key acts on what is there now.
//
// What the short bound for Send costs: a second press on it later than 100 ms after the first (most double clicks
// are 150 to 300 ms apart) lands on Stop once the reply has started, and stops it. The owner chose that over a
// longer wait for Stop.
//
// A list whose next row comes up with the same action (the queue’s Remove and Send now, the next agent’s Stop) isn’t
// held: pressing again there is what clearing the list means.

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
