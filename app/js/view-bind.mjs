// Where a transcript’s view listens: the scroll of its box, the window’s size, and the sizes of the transcript and
// what’s around it, and the pointer (view-hold.mjs). Moved from view-state.mjs at its size limit.

import { isGivenBack } from './focus-back.mjs';
import { onPointerMoved, onPointerPressed } from './pointer-rest.mjs';
import { holdsFocus, isField } from './reading-rule.mjs';
import { box, findAnchor } from './view-geometry.mjs';
import { takeHold } from './view-hold.mjs';
import { DRAWN } from './view-skip.mjs';

/** @typedef {import('./view-state.mjs').View} View */

/**
 * Opening a field in the transcript, or typing in one, stops following its end: the messages that arrive would take the
 * field away (#2217). They go back to the end themself. Not the message box, which is outside the transcript. @param {View} v
 */
function readsField(v) {
  const field = document.activeElement;
  if (!field || !isField(field) || !v.el.contains(field)) return;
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
  const held = () => {
    readsField(v);
    pointed();
  };
  const focused = (/** @type {FocusEvent} */ e) => {
    if (holdsFocus(e.target) && !isGivenBack(/** @type {Element} */ (e.target))) requestAnimationFrame(held);
  };
  const typed = () => void (v.stuck && held());
  v.el.addEventListener('focusin', focused);
  v.el.addEventListener('input', typed);
  v.unpoint = () => {
    v.el.removeEventListener('focusin', focused);
    v.el.removeEventListener('input', typed);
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
  if (parent) v.sizes.observe(parent);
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
