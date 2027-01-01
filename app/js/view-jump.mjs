// A jump to something in a transcript, by a link, a button or a key (#712). With items skipped by content-visibility,
// it lands where their estimates put it; the items between then draw at their real sizes. Holding the item across the
// middle, as a scroll does, would push the target away, so a jump makes its target's item the anchor, kept until you
// scroll (view-state.mjs, pin()). Every jump to an item goes through jumpTo; tests/view-jump-sites.test.mjs finds any
// that doesn't.

import { isUsed } from './reading-rule.mjs';
import { scrollByWhole } from './view-geometry.mjs';
import { drawUntilPainted } from './view-skip.mjs';

/**
 * What a view gives a jump: its scroll box; the page's y where what you can see of it starts and ends, below the top
 * bar in the main pane; halt(), which ends a smooth jump to the end and says whether one ran; pin(), which makes an
 * item its anchor and holds what’s in it; keep(), which holds an element where it is; held(), which takes the anchor
 * where the view is now, after a move that wasn’t you; and carry(), which scrolls the view by as much as the window put
 * above it, its anchor kept.
 * @typedef {{ box: () => Element | null, seen: () => { top: number, bottom: number }, halt: () => boolean,
 *   pin: (item: HTMLElement, el: Element) => void, keep: (el: Element) => void, held: () => void, carry: (px: number) => void }} Jumpable
 */

/** Each mounted transcript's view, so a jump from anywhere on the page finds the one its target is in. */
const views = /** @type {WeakMap<Element, Jumpable>} */ (new WeakMap());
/** @param {Element} el @param {Jumpable} view */
export const register = (el, view) => views.set(el, view);
/** @param {Element} el */
export const unregister = (el) => views.delete(el);
/**
 * What holds the place in a review full screen, which scrolls in its own box over the transcript (review-full-hold.mjs).
 * @type {{ keep: (el: Element, pinned: boolean) => void, back: (el: Element, top: number) => void } | null}
 */
let full = null;
/** @param {typeof full} owner */
export const fullOwner = (owner) => void (full = owner);
/** The control or field the person used in block, which has focus, stays where it is as what it asked for is drawn. @param {Element} block */
export function keepUsed(block) {
  const used = document.activeElement;
  if (!used || !block.contains(used) || !isUsed(used)) return;
  if (used.closest('.rv-full')) return full?.keep(used, false);
  const transcript = used.closest('.transcript');
  if (transcript) views.get(transcript)?.keep(used);
}
/** The transcript el’s view takes its anchor where it is now, as a move by the page, not by you (window.mjs). */
export const holdView = (/** @type {Element} */ el) => views.get(el)?.held();
/** The transcript el’s view scrolls by px, for what the window put above it, and keeps its anchor (view-geometry.mjs, carry). */
export const carryView = (/** @type {Element} */ el, /** @type {number} */ px) => views.get(el)?.carry(px);

/**
 * Where el should start in the view for that block, or null when it needn't move ('nearest', already in view).
 * @param {number} top el's top in the view @param {number} height el's height @param {number} room the view's height
 * @param {'start' | 'center' | 'nearest'} block
 */
export function wantedTop(top, height, room, block) {
  if (block === 'start') return 0;
  if (block === 'center') return Math.max(0, (room - height) / 2);
  if (top >= 0 && top + height <= room) return null;
  if (top < 0) return 0;
  return Math.max(0, room - height);
}

/**
 * el's rect with its item drawn: a skipped item is laid out at its estimated size, so el's height and top would be the
 * estimate's, and the item drawn at its real size would then sit off where block puts it. The item stays drawn until
 * the browser has painted it, which is when it remembers the item's real size: let go sooner, a tall item falls back
 * to its estimate, and a target deep inside it is left off screen, where it's skipped again.
 * @param {HTMLElement} item @param {Element} el
 */
function drawnRect(item, el) {
  drawUntilPainted(item);
  return el.getBoundingClientRect();
}

/**
 * Puts el where block says, and its item becomes its transcript's anchor. Outside a transcript, a plain scrollIntoView.
 * @param {Element} el @param {'start' | 'center' | 'nearest'} [block]
 */
export function jumpTo(el, block = 'center') {
  // A review full screen scrolls in its own box, over the transcript (review-view.mjs, fullScreen).
  const item = el.closest('.rv-full') ? null : el.closest('.transcript > [data-key]');
  const view = item?.parentElement ? views.get(item.parentElement) : undefined;
  const s = view?.box();
  if (!view || !s || !(item instanceof HTMLElement)) {
    el.scrollIntoView({ block });
    if (el.closest('.rv-full')) full?.keep(el, true);
    return;
  }
  // A smooth jump to the end that was running ends at this jump’s scroll, but Chromium still applies one more step of
  // it a frame later (3,928 px in view-skipped-smooth.spec.mjs’s room), which carried the item off screen: so the item
  // is put in place again on the next frame.
  const halted = view.halt();
  place(view, s, item, el, block);
  if (halted) requestAnimationFrame(() => place(view, s, item, el, block));
}

/**
 * Puts el back with its top at top on the screen, where it was before what it’s in was drawn again, and holds it there
 * until you scroll. @param {Element} el @param {number} top
 */
export function jumpBack(el, top) {
  if (el.closest('.rv-full')) return full?.back(el, top);
  const item = el.closest('.transcript > [data-key]');
  const view = item?.parentElement ? views.get(item.parentElement) : undefined;
  const s = view?.box();
  if (!view || !s || !(item instanceof HTMLElement)) return;
  scrollByWhole(s, drawnRect(item, el).top - top);
  view.pin(item, el);
}

/**
 * Scrolls s so el is where block says, and pins its item.
 * @param {Jumpable} view @param {Element} s @param {HTMLElement} item @param {Element} el
 * @param {'start' | 'center' | 'nearest'} block
 */
function place(view, s, item, el, block) {
  const r = drawnRect(item, el);
  const seen = view.seen();
  const top = r.top - seen.top;
  const wanted = wantedTop(top, r.height, seen.bottom - seen.top, block);
  if (wanted !== null) scrollByWhole(s, top - wanted);
  view.pin(item, el);
}
