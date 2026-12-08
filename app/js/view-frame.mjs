// What a burst of item events asks of a followed transcript’s view, done once a frame rather than once an event
// (#2114). Following the end and noting a redraw each read the page, and a read after a change lays the whole page
// out: one event cost 6 to 7 ms, and ten busy agents sending 30 events a second each left the page no frame to draw.

/** @typedef {import('./view-state.mjs').View} View */

/** Each view’s frame asked for, and how many new items it’s for. */
const due = /** @type {WeakMap<View, { frame: number, arrived: number }>} */ (new WeakMap());

/**
 * Runs `run` in the next frame, before it’s laid out and painted, once however many events ask before then. The
 * count of new items it’s given lets it count them as unseen if the view no longer follows by then: you scrolled up
 * in the frame they arrived in, before its scroll event (#341).
 * @param {View} v @param {(v: View, arrived: number) => void} run @param {boolean} [arrived]
 */
export function inFrame(v, run, arrived = false) {
  const d = due.get(v) ?? { frame: 0, arrived: 0 };
  due.set(v, d);
  if (arrived) d.arrived++;
  d.frame ||= requestAnimationFrame(() => {
    const n = d.arrived;
    d.frame = 0;
    d.arrived = 0;
    unfloor(v);
    run(v, n);
  });
}

/** Whether a frame’s work is already asked for: an event before this one in the frame read the page. @param {View} v */
export const waiting = (v) => !!due.get(v)?.frame;

/**
 * Holds the transcript at least as tall as it was when the view last measured it, until the frame. A redraw while
 * following can make the page shorter, a read from elsewhere then clamps the view to that shorter end, and once the
 * page grows back before the frame, the clamp’s scroll event reads as you scrolling up (#297, #903). The redraw read
 * the end at once to catch that; holding the height is a write, so the clamp can’t happen and nothing is read.
 * @param {View} v
 */
export function floor(v) {
  if (!v.held.height || v.el.style.minHeight) return;
  v.el.style.minHeight = `${v.held.height}px`;
}

/** Lets the transcript be as short as it is again, at the frame, before the view follows. @param {View} v */
function unfloor(v) {
  if (v.el.style.minHeight) v.el.style.removeProperty('min-height');
}
