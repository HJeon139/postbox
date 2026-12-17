// Which harness an agent runs on, as its vendor’s mark in the middle of its ring (the owner, 15 December 2026;
// designs/architecture/child-sessions.md, “What the person sees”): in the text’s own color, with no border, so the only
// color in a ring is its state’s. The marks are files in app/marks, each the vendor’s own drawing, used as a mask. A mark
// is never the only word for a harness: the row says it too, for a screen reader and on hover.

import { h } from './dom.mjs';

/**
 * Puts the mark of the harness an agent runs on now in its ring’s slot. The stylesheet says which file it is
 * (workbench.css, .harness-mark); a mock agent’s is Postbox’s own, and a backend with none shows no mark. @param {HTMLElement} slot @param {string} backend
 */
export function paintMark(slot, backend) {
  if (slot.dataset.harness !== backend) slot.dataset.harness = backend;
  if (!slot.querySelector('.harness-mark')) slot.append(h('span.harness-mark', { 'aria-hidden': 'true' }));
}
