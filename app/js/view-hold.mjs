// What you read or point at holds still while agents work (#1326). The view holds a place in the transcript
// (view-state.mjs): reading, the reply across the middle; following, the end. Holding a reply’s top lets what’s inside
// it move: a picture loading above the line you read, and anything between that reply and the pointer, as an app
// above the button you’re about to press grows. So the view also holds the element at one point: the pointer, when
// it’s over the transcript, else the middle of the view. Following, the end comes in unless a click is on its way:
// the pointer moved onto something you could click, or pressed. Then the view holds that, and goes on to the end once
// the click is done or the pointer leaves it. A pointer left resting where you clicked aims at nothing.

import { aimed, pointer, pressed } from './pointer-rest.mjs';
import { inSight } from './view-box.mjs';
import { atEnd, box, skipped, viewTop } from './view-geometry.mjs';

/** @typedef {import('./view-state.mjs').View} View */
/**
 * The element held, and the view it was taken in: how far below the view’s top it and its item were, the item before
 * that one, the view’s height, and whether it was following. From the view’s top, as full screen moves the panel’s up (#2211).
 * @typedef {{ node: Element, key: string, after: string | undefined, at: number, itemAt: number, height: number, stuck: boolean }} Hold
 */

// What a click lands on: a control or a link. Not an agent app: inside its frame the page can’t see the pointer leave
// or click, so a pointer resting there would hold a view that follows for as long as it rests (#1326’s review).
const CONTROL =
  'button, a[href], input, select, textarea, summary, label, [role="button"], [role="radio"], [role="checkbox"], [role="tab"], [role="link"], [role="menuitem"], [role="option"], [role="switch"]';

/** The transcript’s item an element is in. @param {View} v @param {Element | null} n */
function itemOf(v, n) {
  for (let at = n; at && at !== v.el; at = at.parentElement) {
    if (at.parentElement === v.el && at instanceof HTMLElement && at.dataset.key) return at;
  }
  return null;
}
const sizeOf = (/** @type {Element} */ s) => `${s.clientWidth}x${s.clientHeight}`;
/** The key of the item before this one: an item drawn anew in its place has the same, one moved to the end doesn’t. */
function keyBefore(/** @type {Element} */ item) {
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
 * Whether the item, one next to it, or the anchor is still laid out at the browser’s estimate (view-skip.mjs): one
 * drawn anew, as an app’s stub is, takes its real height a frame later and moves what’s around it (#49). A fixed
 * handful, asked without reading where any is: a scroll event takes the hold, and a long room mustn’t cost more (#572).
 * @param {View} v @param {Element} item
 */
function settling(v, item) {
  const anchor = v.anchor && v.nodes.get(v.anchor.key);
  const near = [item, keyedNext(item, 'previousElementSibling'), keyedNext(item, 'nextElementSibling'), anchor];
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
  if (v.anchor?.key === item.dataset.key && !v.inPanel) {
    const top = v.anchor.shown ?? v.anchor.at;
    return { top, bottom: top + item.offsetHeight };
  }
  return item.getBoundingClientRect();
}
/** Whether a click on an element is on its way: pressed, or the pointer moved onto a control. @param {Element} n */
const onItsWay = (n) => pressed() || (aimed() && !!n.closest(CONTROL));
/** The field in the transcript the person types in, while any of it is in sight. @param {View} v */
function typedIn(v) {
  const n = document.activeElement;
  if (!n?.matches('textarea, input') || !v.el.contains(n)) return null;
  const r = n.getBoundingClientRect();
  const sight = inSight(v);
  return r.bottom > sight.top && r.top < sight.bottom ? n : null;
}
/** How far down from a gap what’s read is looked for, a step at a time: past a paragraph’s or a thread’s margin. */
const STEPS = [0, 12, 24, 36];
/**
 * What holds while reading: what a click on its way lands on, else the field the person types in, else what’s at the
 * pointer, or at the middle of the view with the pointer off the transcript. In a gap, as between two paragraphs or
 * beside them, the element there is all of what’s around it, whose top can be thousands of pixels up, and everything
 * between wraps anew with the width (#2211). So there it’s what comes just below the gap, in the same item; between two
 * items or beside them, in the anchor’s.
 * @param {View} v @param {Element} s @param {Element | null} pointed  what’s at the pointer
 */
function readAt(v, s, pointed) {
  const over = pointed && v.el.contains(pointed) ? pointed : null;
  if (over && onItsWay(over)) return over;
  const field = typedIn(v);
  if (field) return field;
  const mid = middleOf(v, s);
  const y = over ? /** @type {{ y: number }} */ (pointer()).y : mid.y;
  const around = (/** @type {Element} */ n) => n.childElementCount > 0 && y - n.getBoundingClientRect().top > STEPS[STEPS.length - 1];
  const at = over ?? document.elementFromPoint(mid.x, y);
  if (!at || !around(at)) return at;
  const item = itemOf(v, at) ?? v.nodes.get(v.anchor?.key ?? '');
  for (const step of STEPS) {
    const n = document.elementFromPoint(mid.x, y + step);
    if (n && item?.contains(n) && !around(n)) return n;
  }
  return at;
}
/** The pointer, when it’s in sight of the transcript; whether it’s over it, the element there says (takeHold). @param {View} v */
function pointerOver(v) {
  const p = pointer();
  if (!p) return null;
  const sight = inSight(v);
  return p.y >= sight.top && p.y < sight.bottom ? p : null;
}

/**
 * Takes the element to hold, where it is now: called once the view has held its place, so nothing has moved since
 * the last frame drew; or, following, as the pointer presses (view-bind.mjs), wherever what it pressed is by then
 * (#1653). Reading, at the pointer, else the middle of the view; not while a jump’s target holds the
 * place (view-jump.mjs), nor at the end, where a window grown taller clamps the view short of the place its anchor
 * keeps to go back to (#837), nor while a reply in sight is laid out at an estimate, which moves what’s around it as it
 * draws (#1257): once it draws, the view holds its place again and takes the hold then (holdAnchor).
 * Following, only where a click would land: a control the pointer moved onto, or anything under a click started; a
 * reply at its estimate stops neither (#1632).
 * @param {View} v
 */
export function takeHold(v) {
  v.hold = null;
  const s = box(v);
  if (!s || v.dead || !v.el.isConnected) return;
  const reading = !v.stuck && v.anchor && !v.pinned && !atEnd(s);
  if (!v.stuck && !reading) return;
  const p = pointerOver(v);
  let node = p && document.elementFromPoint(p.x, p.y);
  if (reading) node = readAt(v, s, node);
  const item = itemOf(v, node);
  if (!node || !item) return;
  // Following, only a click on its way holds: a press, or a control the pointer moved onto. It holds even beside a
  // reply at its estimate: without a hold the view follows the end out from under the pointer, and what that reply
  // moves as it draws is what the hold puts back (#1632). Reading, not beside one (#1257).
  const clicking = onItsWay(node);
  if (v.stuck ? !clicking : settling(v, item)) return;
  // Not one that isn’t laid out in its item, as an app full screen, fixed over the page: a scroll doesn’t move it.
  const r = node.getBoundingClientRect();
  const ir = itemBox(v, item);
  if (r.top < ir.top - 1 || r.bottom > ir.bottom + 1) return;
  const top = viewTop(v, s);
  const [key, after] = [/** @type {string} */ (item.dataset.key), keyBefore(item)];
  v.hold = { node, key, after, at: r.top - top, itemAt: ir.top - top, height: s.clientHeight, stuck: v.stuck };
}

/**
 * What holds, and where: the element held, or its item’s top once the element is gone, as when a block is drawn
 * anew in its place. Null once the item is gone from there too (an app or a block updated moves to the end, #49),
 * while the view holds a jump’s target, and once the view follows or stops following; the view’s anchor holds then. A
 * scroll box of another size keeps it: its text wraps anew, so the anchor’s top would move what you read (#2211).
 * @param {View} v @returns {{ n: Element, at: number, item: Element } | null}
 */
export function heldNode(v) {
  const h = v.hold;
  const s = box(v);
  if (!h || !s || v.pinned || h.stuck !== v.stuck) return null;
  const item = v.nodes.get(h.key);
  if (!item?.isConnected || keyBefore(item) !== h.after) return null;
  const top = viewTop(v, s);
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
  if (Math.abs(d) < 1) return true;
  s.scrollTop += d;
  v.lastTop = s.scrollTop;
  if (!v.hold || Math.abs(n.getBoundingClientRect().top - at) >= 1) {
    v.hold = null;
    return false;
  }
  v.hold.itemAt = item.getBoundingClientRect().top - viewTop(v, s);
  return true;
}
