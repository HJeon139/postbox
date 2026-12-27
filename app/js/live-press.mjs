// This module holds refill of a running reply’s live steps and job rows until a press ends (#1616). Without this,
// paintLive (activity-paint.mjs) replaces those nodes mid-press and the browser fires no click. It tracks holds
// page-wide by reply because reply nodes are transient (unlike heldPaint in dom.mjs, #898).

import { pressEnds, spaceStartsPress } from './dom.mjs';

/** Where a press holds its reply: in its live block or its job rows. */
const PARTS = '.transcript > [data-key] > .live-steps, .transcript > [data-key] > ul.bg-jobs';

/** The replies with a press down in their live parts. */
const held = /** @type {Set<HTMLElement>} */ (new Set());
/** @type {(node: HTMLElement) => void} */
let released = () => {};

/** The reply a press on this target holds, if it’s on one’s live parts. @param {EventTarget | null} target */
const replyOf = (target) => (target instanceof Element ? /** @type {HTMLElement | null} */ (target.closest(PARTS)?.parentElement ?? null) : null);

// The press is over, after its click: each reply it held is let go, and refills if it’s still on the page. A reply that
// went meanwhile (its turn ended and it was drawn whole, or the room changed) is let go too, so nothing keeps it. A
// press whose lift the page never hears lets go at the bound, or as a right button’s menu opens uncanceled.
const press = pressEnds(() => {
  const nodes = [...held];
  held.clear();
  for (const node of nodes) released(node);
});

/** A press began on a reply’s live parts: hold it until the press ends. @param {Event} e */
function start(e) {
  const node = replyOf(e.target);
  if (!node) return;
  held.add(node);
  press.start(e);
}

for (const type of ['pointerdown', 'mousedown']) addEventListener(type, start, { capture: true });
addEventListener('keydown', (e) => spaceStartsPress(e) && start(e), { capture: true });

/** Whether a press holds this reply’s refill now. @param {HTMLElement} node */
export const pressHolds = (node) => held.has(node);

/** What to do with each reply a press held, once it ends: on the page or not. @param {(node: HTMLElement) => void} fn */
export function onPressEnd(fn) {
  released = fn;
}
