// The layout stays still under a pointer that just pressed (#2102’s review; designs/developing.md, “Design habits”, 12:
// nothing moves a button under the pointer). A press redraws the page, and two redraws put another button where the
// pressed one was: a failed reply’s or a host card’s Dismiss goes and Retry or Resume slides into its place, and the
// composer’s Send becomes Stop. The second press of a quick double then fired a button the person hadn’t seen: a turn
// resumed or run again, the reply just started stopped.
//
// So the pressed control keeps its place while the pointer rests where it pressed: Dismiss’s place stays empty, and
// Send stays Send. Once the pointer has left the region around it (the card, the button), the page draws what it would
// have, with the pointer elsewhere. Only for a mouse or a pen, which rest over the page: a finger has left by the time
// its click comes, and the keyboard’s focus is put where a design says.
//
// A list whose next row comes up with the same action (the queue’s Remove and Send now, the next agent’s Stop) isn’t
// held: pressing again there is what clearing the list means.

import { h } from './dom.mjs';

/**
 * What the last press holds still: its key, the region the pointer must leave, and what to draw again then.
 * @type {{ key: unknown, region: () => Element | null, redraw: (() => void) | null } | null}
 */
let held = null;

/** Whether a press still holds this key’s place. @param {unknown} key */
export const still = (key) => held?.key === key;

/**
 * A click of a resting pointer holds a place still until the pointer leaves `region`. One place at a time: the next
 * press that holds lets the last one go.
 * @param {MouseEvent} e  the click @param {unknown} key  names the place, to whoever draws it (still, slot)
 * @param {() => Element | null} region  the element the pointer must leave, found again each time: a redraw replaces it
 * @param {() => void} [redraw]  draws the place as it is now, once it’s let go; a slot is taken out without it
 */
export function holdStill(e, key, region, redraw) {
  // A click the keyboard made has no place (detail 0), and a finger isn’t over the page any more.
  if (e.detail === 0 || /** @type {PointerEvent} */ (e).pointerType === 'touch') return;
  letGo();
  held = { key, region, redraw: redraw ?? null };
}

/** The empty place a control leaves while its press holds it: as wide as the control was, and nothing to press or read. */
export const slot = (/** @type {unknown} */ key, /** @type {string} */ classes, /** @type {string} */ label) =>
  still(key) ? h(`span.${classes}.press-still`, { 'aria-hidden': 'true' }, label) : null;

function letGo() {
  const was = held;
  held = null;
  if (!was) return;
  for (const n of document.querySelectorAll('.press-still')) n.remove();
  was.redraw?.();
}

/** Whether the pointer is over the element’s box. @param {PointerEvent} e @param {Element | null} el */
function over(e, el) {
  const b = el?.getBoundingClientRect();
  return !!b && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
}

addEventListener('pointermove', (e) => held && !over(e, held.region()) && letGo(), { capture: true, passive: true });
// The pointer left the page, or the page lost it to another window.
document.addEventListener('pointerleave', letGo);
addEventListener('blur', letGo);

/**
 * A click handler for a control that is drawn as another where it stands (the composer’s Send, which becomes Stop): it
 * holds the control as it is while the pointer rests on it, then acts.
 * @param {Element} control @param {() => void} redraw  draws it as it is now @param {() => unknown} act
 */
export const pressing = (control, redraw, act) => (/** @type {MouseEvent} */ e) => {
  holdStill(e, control, () => control, redraw);
  return act();
};
