// What view-jump.mjs needs of a transcript's view, and the pin a jump leaves where it landed (#712). Moved from
// view-state.mjs.

import { inSight, measure } from './view-box.mjs';
import { atEnd, box, carry, gapOf, heldBy, viewTop } from './view-geometry.mjs';
import { holdOf, keep } from './view-hold.mjs';
import { PILL_ROOM, seen, showJump } from './view-pill.mjs';
import { publish } from './view-publish.mjs';
import { halt } from './view-smooth.mjs';

/** @typedef {import('./view-state.mjs').View} View */

/**
 * After a jump has put el, in item, where it was sent: el is held and item is the anchor, until you scroll (#712,
 * view-jump.mjs), or aim a click or type elsewhere (takeHold).
 * @param {View} v @param {HTMLElement} item @param {Element} [el]
 */
function pin(v, item, el = item) {
  const s = box(v);
  if (!s || v.dead) return;
  v.stuck = atEnd(s);
  v.pinned = !v.stuck;
  v.hold = v.stuck ? null : holdOf(v, s, { node: el, item });
  if (v.stuck) v.held = measure(v, s);
  v.anchor = { key: /** @type {string} */ (item.dataset.key), at: item.getBoundingClientRect().top - viewTop(v, s) };
  v.lastTop = s.scrollTop;
  if (gapOf(s) <= PILL_ROOM) seen(v);
  showJump(v, s);
  publish(v);
}
/** What view-jump.mjs needs of a view. @param {View} v */
export const jumpable = (v) => ({
  box: () => box(v),
  seen: () => inSight(v),
  halt: () => halt(v),
  pin: (/** @type {HTMLElement} */ item, /** @type {Element} */ el) => pin(v, item, el),
  keep: (/** @type {Element} */ el) => keep(v, el),
  held: () => heldBy(v),
  carry: (/** @type {number} */ px) => carry(v, px),
});
