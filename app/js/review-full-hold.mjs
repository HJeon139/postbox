// What the person reads in a review full screen holds still through updates (#2217), by the conversation’s rule
// (reading-rule.mjs) and the same notes (review-mark.mjs). Its box scrolls on its own, over the page, so it has an owner
// of its own from opening to closing (designs/architecture/reading-place.md, “How it meets the rest”).

import { onPointerMoved, pointer } from './pointer-rest.mjs';
import { holdsFocus, isField, onItsWay, readFrom, shows } from './reading-rule.mjs';
import { findMark, noteOf } from './review-mark.mjs';
import { scrollByWhole } from './view-geometry.mjs';
import { fullOwner } from './view-jump.mjs';

/**
 * The owner of one box: what it holds and where that was on the screen; the scroll place it last knew, to tell the
 * person’s scroll by; the box’s height; and whether a jump’s target is held, until the person scrolls, aims a click or types.
 * @typedef {{ box: HTMLElement, held: { n: Element, at: number, note: import('./review-mark.mjs').Note | null } | null, own: number, height: number, pinned: boolean }} Owner
 */

const topOf = (/** @type {Element} */ n) => n.getBoundingClientRect().top;
/** Room between the header and a line that comes to the top, its thread gone. */
const GAP = 8;

/** The box held in, and how to stop. @type {{ box: HTMLElement, stop: () => void } | null} */
let on = null;
/** Holds in box, a review full screen, from now on and in no other; in none, without one. @param {HTMLElement | null | undefined} box */
export function holdFull(box) {
  if (box && on?.box === box) return;
  on?.stop();
  on = box?.isConnected ? { box, stop: hold(box) } : null;
}

/** What shows, between the header and the controls, which stick to the box’s edges. @param {HTMLElement} box */
export const sightIn = (box) => ({
  top: box.querySelector(':scope > .block-head')?.getBoundingClientRect().bottom ?? 0,
  bottom: box.querySelector(':scope > .review-bar')?.getBoundingClientRect().top ?? innerHeight,
});
/** n, if it’s in the box and scrolls with it. @param {HTMLElement} box @param {Element | null} n */
const within = (box, n) => (n && n !== box && box.contains(n) && !n.closest('.block-head, .review-bar') ? n : null);

/** Holds n where it is, if it’s in sight. @param {Owner} o @param {Element | null} n */
function keep(o, n) {
  const sight = sightIn(o.box);
  if (!n || !within(o.box, n) || !shows(n, sight)) return;
  o.held = { n, at: topOf(n), note: noteOf(n, sight) };
}
/** Takes the place anew, where the person reads or points now. @param {Owner} o */
function take(o) {
  const { box } = o;
  o.height = box.clientHeight;
  const sight = sightIn(box);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => within(box, document.elementFromPoint(x, y));
  const p = pointer();
  const over = p && at(p.x, p.y);
  const focus = within(box, document.activeElement);
  const used = focus && holdsFocus(focus) && shows(focus, sight) ? focus : null;
  const clicking = over && onItsWay(over);
  if (o.pinned && o.held && shows(o.held.n, sight) && !clicking && !(used && isField(used))) return;
  o.pinned = false;
  if (clicking) return keep(o, over);
  if (used) return keep(o, used);
  keep(
    o,
    readFrom(over, { x: box.clientWidth / 2, y: (sight.top + sight.bottom) / 2 }, at, () => true),
  );
}

/**
 * A scroll this owner didn’t make is the person’s, and what’s held moved with it; unless the box came up short under
 * them, as while a diagram below hasn’t drawn. Says whether it was theirs. @param {Owner} o
 */
function heard(o) {
  const { box } = o;
  const by = box.scrollTop - o.own;
  o.own = box.scrollTop;
  if (!by || (by < 0 && box.scrollHeight - box.scrollTop - box.clientHeight <= 2)) return false;
  if (o.held) o.held.at -= by;
  return true;
}

/** Puts what’s held back where it was, found again if its review was drawn anew. @param {Owner} o */
function put(o) {
  const { box } = o;
  if (!box.isConnected) return holdFull(null);
  const yours = heard(o);
  if (yours) o.pinned = false;
  const lost = o.held && !o.held.n.isConnected;
  if (lost) refind(o);
  // Hidden since, as a button that went: it has no place.
  if (o.held && !o.held.n.getClientRects().length) o.held = null;
  if (o.held) {
    const by = topOf(o.held.n) - o.held.at;
    if (Math.abs(by) >= 1) scrollByWhole(box, by);
    o.own = box.scrollTop;
    if (lost) o.held.note = noteOf(o.held.n, sightIn(box));
  }
  if (yours || !o.held || o.height !== box.clientHeight) take(o);
}
/** @param {Owner} o */
function refind(o) {
  const { held, box } = o;
  const block = box.closest('[data-block-item]');
  const found = held?.note && block && findMark(held.note, block);
  o.held = found ? { n: found.el, at: found.top ? sightIn(box).top + GAP : held.at + found.by, note: null } : null;
}

/** @param {HTMLElement} box */
function hold(box) {
  /** @type {Owner} */
  const o = { box, held: null, own: box.scrollTop, height: box.clientHeight, pinned: false };
  const retake = () => {
    put(o);
    take(o);
  };
  // Each change of size, and each redraw, which replaces what’s in the box (review-full.mjs), in the same task.
  const sizes = new ResizeObserver(() => put(o));
  const observe = () => {
    for (const n of [box, ...box.children]) sizes.observe(n);
    if (o.held && !o.held.n.isConnected) put(o);
  };
  observe();
  const added = new MutationObserver(observe);
  added.observe(box, { childList: true, subtree: true });
  const scrolled = () => put(o);
  const focused = (/** @type {FocusEvent} */ e) => void (holdsFocus(e.target) && requestAnimationFrame(retake));
  box.addEventListener('scroll', scrolled, { passive: true });
  box.addEventListener('focusin', focused);
  const unmoved = onPointerMoved(retake);
  fullOwner({
    keep(el, pin) {
      heard(o);
      o.pinned = pin;
      keep(o, el);
    },
    back(el, top) {
      scrollByWhole(box, topOf(el) - top);
      o.own = box.scrollTop;
      o.pinned = true;
      // In sight or not, as in the conversation: what was held before can be what went.
      o.held = { n: el, at: topOf(el), note: noteOf(el, sightIn(box)) };
    },
  });
  return () => {
    unmoved();
    sizes.disconnect();
    added.disconnect();
    box.removeEventListener('scroll', scrolled);
    box.removeEventListener('focusin', focused);
    fullOwner(null);
  };
}
