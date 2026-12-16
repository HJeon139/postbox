// What you read or point at holds still while agents work (#1326). The view holds a place in the transcript
// (view-state.mjs): reading, the reply across the middle; following, the end. Holding a reply’s top lets what’s inside
// it move: a picture loading above the line you read, and anything between that reply and the pointer, as an app
// above the button you’re about to press grows. So the view also holds the element at one point: the pointer, when
// it’s over the transcript, else the middle of the view. Following, the end comes in unless a click is on its way:
// the pointer moved onto something you could click, or pressed. Then the view holds that, and goes on to the end once
// the click is done or the pointer leaves it. A pointer left resting where you clicked aims at nothing.

import { pointer } from './pointer-rest.mjs';
import { holdsFocus, isField, onItsWay, readFrom, shows } from './reading-rule.mjs';
import { inSight } from './view-box.mjs';
import { atEnd, box, skipped, viewTop } from './view-geometry.mjs';
import { heard } from './view-heard.mjs';

/** @typedef {import('./view-state.mjs').View} View */
/**
 * The element held, and the view it was taken in: how far below the view’s top it and its item were, the item before
 * that one, the view’s height, and whether it was following. From the view’s top, as full screen moves the
 * panel’s up (#2211). note: what it is, in a review, so it’s found again once its block is drawn anew (review-mark.mjs);
 * found: it was, and isn’t noted anew yet. near: its review has just moved to the end, or the person’s own
 * change is drawn, where there may not be the room below it to put it back, so it’s held as near as there is.
 * @typedef {{ node: Element, key: string, after: string | undefined, at: number, itemAt: number, height: number, stuck: boolean, note: any, found?: boolean, near?: boolean }} Hold
 */

/** The transcript’s item an element is in. @param {View} v @param {Element | null} n */
function itemOf(v, n) {
  for (let at = n; at && at !== v.el; at = at.parentElement) {
    if (at.parentElement === v.el && at instanceof HTMLElement && at.dataset.key) return at;
  }
  return null;
}
const topOf = (/** @type {Element} */ n) => n.getBoundingClientRect().top;
const sizeOf = (/** @type {Element} */ s) => `${s.clientWidth}x${s.clientHeight}`;
/** The key of the item before this one: an item drawn anew in its place has the same, one moved to the end doesn’t. */
export function keyBefore(/** @type {Element} */ item) {
  let n = item.previousElementSibling;
  while (n && !(n instanceof HTMLElement && n.dataset.key)) n = n.previousElementSibling;
  return n instanceof HTMLElement ? n.dataset.key : undefined;
}
/** The keyed item next to this one, before or after it. @param {Element} item @param {'previousElementSibling' | 'nextElementSibling'} step */
function keyedNext(item, step) {
  let n = item[step];
  while (n && !(n instanceof HTMLElement && n.dataset.key)) n = n[step];
  return n;
}
/**
 * Whether the item, the anchor, or one next to the item where that’s in sight, is still laid out at the browser’s
 * estimate (view-skip.mjs): one drawn anew, as an app’s stub is, takes its real height a frame later and moves what’s
 * around it (#49). Not one past an edge of the view the item reaches over, as beside a long review: it isn’t drawn
 * there. A fixed handful, asked without reading where any is: a scroll event takes the hold, and a long room mustn’t
 * cost more (#572).
 * @param {View} v @param {HTMLElement} item
 */
function settling(v, item) {
  const { top, bottom } = itemBox(v, item);
  const sight = inSight(v);
  const near = [item, v.anchor && v.nodes.get(v.anchor.key)];
  if (top > sight.top) near.push(keyedNext(item, 'previousElementSibling'));
  if (bottom < sight.bottom) near.push(keyedNext(item, 'nextElementSibling'));
  return near.some((n) => n instanceof HTMLElement && skipped(n));
}
/** @type {WeakMap<View, { size: string, x: number }>} where across the window each transcript’s middle is */
const across = new WeakMap();
/**
 * The middle of the view, across the transcript: read again only once the window or the box changed size, as a
 * scroll event asks for it and the transcript doesn’t move across otherwise (#572).
 * @param {View} v @param {Element} s
 */
function middleOf(v, s) {
  const size = `${innerWidth} ${sizeOf(s)}`;
  let mid = across.get(v);
  if (mid?.size !== size) {
    const r = v.el.getBoundingClientRect();
    mid = { size, x: r.left + r.width / 2 };
    across.set(v, mid);
  }
  return { x: mid.x, y: viewTop(v, s) + s.clientHeight / 2 };
}
/**
 * Where an item’s top and bottom are: the anchor’s top is known where the view holds it, so a scroll event that takes
 * the hold in the anchor’s own item reads only the element’s rect (#572).
 * @param {View} v @param {HTMLElement} item
 */
function itemBox(v, item) {
  // itemOf only returns items with a key, so equality also means the anchor exists.
  const anchor = /** @type {NonNullable<View['anchor']>} */ (v.anchor);
  if (anchor?.key === item.dataset.key && !v.inPanel) {
    const top = anchor.shown ?? anchor.at;
    return { top, bottom: top + item.offsetHeight };
  }
  return item.getBoundingClientRect();
}
/** What has focus in the transcript, where the person is there (reading-rule.mjs) and any of it is in sight. @param {View} v */
function focusedIn(v) {
  const n = document.activeElement;
  return n && v.el.contains(n) && holdsFocus(n) && shows(n, inSight(v)) ? n : null;
}
/**
 * What holds while reading, by the rule (reading-rule.mjs). Just below a gap between two items or beside them, it’s what
 * is in the anchor’s.
 * @param {View} v @param {Element} s @param {Element | null} pointed  what’s at the pointer @param {Element | null} focused
 */
function readAt(v, s, pointed, focused) {
  const over = pointed && v.el.contains(pointed) ? pointed : null;
  if (over && onItsWay(over)) return over;
  if (focused) return focused;
  const middle = middleOf(v, s);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => document.elementFromPoint(x, y);
  const inItem = (/** @type {Element} */ n) => {
    const item = itemOf(v, over ?? at(middle.x, middle.y)) ?? v.nodes.get(v.anchor?.key ?? '');
    return !!item?.contains(n);
  };
  return readFrom(over, middle, at, inItem);
}
/** The pointer, when it’s in sight of the transcript; whether it’s over it, the element there says (takeHold). @param {View} v */
function pointerOver(v) {
  const p = pointer();
  if (!p) return null;
  const sight = inSight(v);
  return p.y >= sight.top && p.y < sight.bottom ? p : null;
}

/** Whether the end stopped the view short of the place its anchor keeps to go back to, as in a window grown taller (#837). @param {View} v @param {Element} s */
function stoppedShort(v, s) {
  const n = v.anchor && v.nodes.get(v.anchor.key);
  return !!n && Math.abs(topOf(n) - viewTop(v, s) - /** @type {NonNullable<View['anchor']>} */ (v.anchor).at) >= 1;
}
/**
 * Takes the element to hold, where it is now: called once the view has held its place, so nothing has moved since
 * the last frame drew; or, following, as the pointer presses (view-bind.mjs), wherever what it pressed is by then
 * (#1653). Reading, by the rule (readAt); not while the end stops the view short of its place (stoppedShort), nor while
 * a reply in sight is laid out at an estimate, which moves what’s around it as it draws (#1257): once it draws, the view
 * holds its place again and takes the hold then (holdAnchor). A jump’s target (view-jump.mjs) stays held while it’s in
 * sight, until the person scrolls, aims a click or types.
 * Following, only where a click would land: a control the pointer moved onto, or anything under a click started; a
 * reply at its estimate stops neither (#1632).
 * @param {View} v
 */
export function takeHold(v) {
  const was = v.hold;
  const s = box(v);
  const p = s && !v.dead && v.el.isConnected ? pointerOver(v) : null;
  const pointed = p && document.elementFromPoint(p.x, p.y);
  const focused = v.pinned || !v.stuck ? focusedIn(v) : null;
  const clicking = !!pointed && v.el.contains(pointed) && onItsWay(pointed);
  if (v.pinned && was && shows(was.node, inSight(v)) && !clicking && !(focused && isField(focused))) return;
  v.pinned = false;
  v.hold = null;
  if (!s || v.dead || !v.el.isConnected) return;
  const reading = !v.stuck && v.anchor && !(atEnd(s) && stoppedShort(v, s));
  if (!v.stuck && !reading) return;
  const node = reading ? readAt(v, s, pointed, focused) : pointed;
  if (reading && was && !(node && v.el.contains(node))) return stillHeld(v, s, was);
  const item = itemOf(v, node);
  // A review full screen has an owner of its own (review-full-hold.mjs).
  if (!node || !item || node.closest('.rv-full')) return;
  // Following, only a click on its way holds: a press, or a control the pointer moved onto. It holds even beside a
  // reply at its estimate: without a hold the view follows the end out from under the pointer, and what that reply
  // moves as it draws is what the hold puts back (#1632). Reading, not beside one (#1257).
  if (v.stuck ? !onItsWay(node) : settling(v, item)) return;
  // Not one that isn’t laid out in its item, as an app full screen, fixed over the page: a scroll doesn’t move it.
  const r = node.getBoundingClientRect();
  const ir = itemBox(v, item);
  if (r.top < ir.top - 1 || r.bottom > ir.bottom + 1) return;
  v.hold = holdOf(v, s, { node, item, top: r.top, itemTop: ir.top });
}
/** Something is over the page, as a sheet or a tall composer: what was held still is, while it’s in sight. @param {View} v @param {Element} s @param {Hold} was */
function stillHeld(v, s, was) {
  if (!was.node.isConnected || !shows(was.node, inSight(v))) return;
  was.at = was.node.getBoundingClientRect().top - viewTop(v, s);
  v.hold = was;
}
/**
 * A hold on node, in item, where they are on the screen, with a note of what it is.
 * @param {View} v @param {Element} s @param {{ node: Element, item: HTMLElement, top?: number, itemTop?: number }} at @returns {Hold}
 */
export function holdOf(v, s, { node, item, top = topOf(node), itemTop = topOf(item) }) {
  const from = viewTop(v, s);
  const note = node === item ? null : v.marks.note(node, inSight(v));
  const key = /** @type {string} */ (item.dataset.key);
  return { node, key, after: keyBefore(item), at: top - from, itemAt: itemTop - from, height: s.clientHeight, stuck: v.stuck, note };
}
/**
 * Holds el, if it’s in sight and the view isn’t following: the control the person used, as what it asked for is drawn.
 * Where the page ends sooner for it, as a comment box closes, they read on from where that leaves the view.
 * @param {View} v @param {Element} el
 */
export function keep(v, el) {
  const s = box(v);
  const item = itemOf(v, el);
  if (!s || v.stuck || !item) return;
  // A scroll the view hasn’t heard of yet is where el is now already.
  heard(v, s);
  if (shows(el, inSight(v))) v.hold = { ...holdOf(v, s, { node: el, item }), near: true };
}
/**
 * Whether what’s held, or what it was in, was drawn anew and isn’t found again yet: a diagram or a video is moved into
 * its block drawn anew, so it’s on the page throughout. @param {View} v
 */
export function lost(v) {
  const h = v.hold;
  return !!h?.note && [h.node, ...h.note.parts.map((/** @type {{ el: Element }} */ p) => p.el)].some((n) => !n.isConnected);
}
/** Room between the view’s top and a line that comes there, its thread gone. */
const GAP = 8;
/**
 * Finds what’s held in its item, drawn anew, and holds that where it was. It’s looked for once: if nothing of it is
 * there, its item’s top holds. @param {View} v @param {Element} s @param {Hold} h @param {HTMLElement} item
 */
function refind(v, s, h, item) {
  if (h.node.isConnected) {
    h.found = true;
    return;
  }
  const block = item.querySelector('[data-block-item]');
  const found = block && v.marks.find(h.note, block);
  if (!found || found.el.closest('.rv-full')) {
    h.note = null;
    return;
  }
  h.node = found.el;
  h.at = found.top ? inSight(v).top - viewTop(v, s) + GAP : h.at + found.by;
  h.found = true;
}

/**
 * What holds, and where: the element held, found again when its review is drawn anew (refind); or its item’s top once
 * the element is gone, as when another block is drawn anew in its place. Null once the item is gone from there too (an
 * app or a block updated moves to the end, #49), and once the view follows or stops following; the view’s anchor holds
 * then. A scroll box of another size keeps it: its text wraps anew, so the anchor’s top would move what you read (#2211).
 * @param {View} v @returns {{ n: Element, at: number, item: Element } | null}
 */
export function heldNode(v) {
  const h = v.hold;
  const s = box(v);
  if (!h || !s || h.stuck !== v.stuck) return null;
  const item = v.nodes.get(h.key);
  if (!item?.isConnected || keyBefore(item) !== h.after) return null;
  const top = viewTop(v, s);
  if (lost(v)) refind(v, s, h, item);
  if (h.node.isConnected && item.contains(h.node)) return { n: h.node, at: top + h.at, item };
  return { n: item, at: top + h.itemAt, item };
}

/**
 * Whether the hold, put back, is to be taken again where it is now: its element was drawn anew, and only its item’s top
 * held; or the view’s height changed, and with it what’s at the middle (#2211). @param {View} v
 */
export const outdated = (v) => !v.hold?.node.isConnected || v.hold.height !== box(v)?.clientHeight;

/**
 * Scrolls so what holds (heldNode) is back where it was, and says whether it is, noting where its item is now once it
 * moved. A scroll stopped at an end lets the hold go.
 * @param {View} v @param {{ n: Element, at: number, item: Element }} held @param {Element} s
 */
export function holdNode(v, { n, at, item }, s) {
  const d = n.getBoundingClientRect().top - at;
  // Where it was: nothing moved, so nothing more to read (#572).
  if (Math.abs(d) < 1) return renoted(v);
  s.scrollTop += d;
  v.lastTop = s.scrollTop;
  const off = n.getBoundingClientRect().top - at;
  if (!v.hold || (Math.abs(off) >= 1 && !v.hold.near)) {
    v.hold = null;
    return false;
  }
  if (v.hold.near) v.hold.at += off;
  v.hold.itemAt = item.getBoundingClientRect().top - viewTop(v, s);
  return renoted(v);
}
/** Back where it was, or as near as there’s room; and noted anew if it was found again: the block it’s in is another. @param {View} v */
function renoted(v) {
  const h = v.hold;
  if (h) h.near = false;
  if (!h?.found) return true;
  h.note = v.marks.note(h.node, inSight(v)) ?? h.note;
  h.found = false;
  return true;
}
