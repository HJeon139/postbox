// What a person reads or is about to use in a box that scrolls: the rule the conversation’s view (view-hold.mjs) and a
// review full screen (review-full-hold.mjs) hold still by (designs/architecture/reading-place.md, “The rule”).

import { aimed, pointer, pressed } from './pointer-rest.mjs';

// What a click lands on: a control or a link. Not an agent app: inside its frame the page can’t see the pointer leave
// or click, so a pointer resting there would hold a view that follows for as long as it rests (#1326’s review).
const CONTROL =
  'button, a[href], input, select, textarea, summary, label, [role="button"], [role="radio"], [role="checkbox"], [role="tab"], [role="link"], [role="menuitem"], [role="option"], [role="switch"]';

/** Whether a click on an element is on its way: pressed, or the pointer moved onto a control. @param {Element} n */
export const onItsWay = (n) => pressed() || (aimed() && !!n.closest(CONTROL));
/** Whether an element is one the person types in. @param {Element} n */
export const isField = (n) => n.matches('textarea, input');
/** Whether an element is one a press or a key uses: a field or a control, not what’s around them. @param {Element} n */
export const isUsed = (n) => n.matches(CONTROL);

/** Whether the person went on by key last, not by the mouse: moved onto what they read, pressed, or its wheel turned. */
let byKey = false;
const moved = (/** @type {PointerEvent} */ e) => {
  if (e.target instanceof Element && e.target.closest('.transcript')) byKey = false;
};
addEventListener('keydown', () => void (byKey = true), { capture: true });
addEventListener('pointermove', moved, { capture: true, passive: true });
for (const type of ['pointerdown', 'wheel']) addEventListener(type, () => void (byKey = false), { capture: true, passive: true });
/**
 * Whether focus on n says the person is there: a field, or a control that shows the keyboard’s focus while a key is
 * what they used last. Sent by key, a reply leaves the focus shown on its thread’s Reply, and then they point at a
 * comment above and read on there. @param {EventTarget | null} n
 */
export const holdsFocus = (n) => n instanceof Element && (isField(n) || (byKey && n.matches(CONTROL) && n.matches(':focus-visible')));
/** Whether any of n is in sight. @param {Element} n @param {{ top: number, bottom: number }} sight */
export function shows(n, sight) {
  const r = n.getBoundingClientRect();
  return r.bottom > sight.top && r.top < sight.bottom;
}

/** How far down from a gap what’s read is looked for, a step at a time: past a paragraph’s or a thread’s margin. */
const STEPS = [0, 12, 24, 36];
/**
 * What’s at the pointer, over, or at the middle of the view without one. In a gap, as between two paragraphs or beside
 * them, the element there is all of what’s around it, whose top can be thousands of pixels up, and everything between
 * wraps anew with the width (#2211). So there it’s what comes just below the gap, where allowed says it may be; in the
 * space at a comment’s foot, the comment, and not its thread’s buttons, which replies put further down.
 * @param {Element | null} over @param {{ x: number, y: number }} middle
 * @param {(x: number, y: number) => Element | null} at @param {(n: Element) => boolean} allowed
 */
export function readFrom(over, middle, at, allowed) {
  const y = over ? (pointer()?.y ?? middle.y) : middle.y;
  const around = (/** @type {Element} */ n) => n.childElementCount > 0 && y - n.getBoundingClientRect().top > STEPS[STEPS.length - 1];
  const first = over ?? at(middle.x, y);
  if (!first || !around(first) || first.matches('[data-said]')) return first;
  for (const step of STEPS) {
    const n = at(middle.x, y + step);
    if (n && allowed(n) && !around(n)) return n;
  }
  return first;
}
