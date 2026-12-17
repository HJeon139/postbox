// Where a transcript’s view listens: the scroll of its box, the window’s size, and the sizes of the transcript and
// what’s around it, and the pointer (view-hold.mjs). Moved from view-state.mjs at its size limit.

import { isGivenBack } from './focus-back.mjs';
import { onPointerMoved, onPointerPressed } from './pointer-rest.mjs';
import { holdsFocus, isField } from './reading-rule.mjs';
import { canScroll, INPUTS } from './scroll-input.mjs';
import { box, findAnchor } from './view-geometry.mjs';
import { takeHold } from './view-hold.mjs';
import { DRAWN } from './view-skip.mjs';

/** @typedef {import('./view-state.mjs').View} View */

/**
 * Opening a field in the transcript, or typing in one, stops following its end: the messages that arrive would take the
 * field away (#2217). It goes back to the end once they’ve sent it (answered, view-state.mjs), or as they go there. Not
 * the message box, which is outside the transcript.
 * @param {View} v @param {boolean} following  whether it did as the field took focus: by now the scroll to it can have ended that
 */
function readsField(v, following) {
  const field = document.activeElement;
  if (!field || !isField(field) || !v.el.contains(field)) return;
  v.back ||= following;
  v.stuck = false;
  v.anchor = findAnchor(v);
}
/** @param {View} v @param {() => void} scrolled @param {() => void} resized @param {() => void} pointed */
export function bind(v, scrolled, resized, pointed) {
  const s = box(v);
  if (v.bound || !s || !v.el.isConnected) return;
  v.bound = v.inPanel ? s : window;
  v.bound.addEventListener('scroll', scrolled, { passive: true });
  addEventListener('resize', resized);
  v.sizes.observe(v.el);
  const unmoved = onPointerMoved(pointed);
  // Following, a press takes hold of what it pressed at once, before the end grows in this frame and the view follows
  // it (#1653). Reading, the view holds its place as before: what it pressed moves only if something above it grows.
  const unpressed = onPointerPressed(() => v.stuck && takeHold(v));
  // Where the person goes on, by keyboard too, holds from the next frame, once the browser has scrolled it into view.
  // Not focus that a redraw gives back.
  const held = (/** @type {boolean} */ following) => {
    readsField(v, following);
    pointed();
  };
  const focused = (/** @type {FocusEvent} */ e) => {
    const following = v.stuck;
    if (holdsFocus(e.target) && !isGivenBack(/** @type {Element} */ (e.target))) requestAnimationFrame(() => held(following));
  };
  const typed = () => void (v.stuck && held(true));
  // Their own scroll since says where they are.
  const went = (/** @type {Event} */ e) => {
    if (canScroll(e)) v.back = false;
  };
  for (const type of INPUTS) addEventListener(type, went, { passive: true });
  v.el.addEventListener('focusin', focused);
  v.el.addEventListener('input', typed);
  v.unpoint = () => {
    v.el.removeEventListener('focusin', focused);
    v.el.removeEventListener('input', typed);
    for (const type of INPUTS) removeEventListener(type, went);
    unmoved();
    unpressed();
  };
  // An item's first draw can grow inside the height held while stuck, unseen by v.sizes (view-skip.mjs, DRAWN).
  v.el.addEventListener(DRAWN, resized, true);
  // What’s around it changing moves the end too: the composer, the panel’s height, the thread’s root above. A shrink
  // there clamps the view like one in the transcript, so its changes are noted the same way (#360). The panel’s
  // composer is beside its transcript too, in the foot at the scroll box’s end (#1500).
  const parent = v.el.parentElement;
  const around = parent ? [...parent.children].filter((n) => n !== v.el) : [];
  // The page’s own box grows with the transcript, whose margin follow() sets, so observing it there reports follow()’s own
  // change in the same delivery: WebKit then raises “ResizeObserver loop completed with undelivered notifications”
  // (#2339). In the page, the transcript and what’s beside it are observed already; only a panel’s box is sized by
  // something else.
  if (parent && v.inPanel) v.sizes.observe(parent);
  for (const n of around) {
    v.sizes.observe(n);
    v.changes.observe(n, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  }
}
/** What bind() and mountView() listen to and observe, let go. @param {View} v @param {() => void} scrolled @param {() => void} resized */
export function unbind(v, scrolled, resized) {
  v.unpoint?.();
  v.sizes.disconnect();
  v.changes.disconnect();
  v.bound?.removeEventListener('scroll', scrolled);
  v.el.removeEventListener(DRAWN, resized, true);
  removeEventListener('resize', resized);
}
