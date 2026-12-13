// Which changes to a followed transcript the view must note at once, rather than at the frame’s one note (#866,
// #903): a change that shrinks the page can be undone before the frame, and only a read at the shrink sees the view at
// the shrunk end (#297). A redraw holds the page’s height until the frame instead (#2114). The notes themselves, taken
// for view-state.mjs’s follow(), moved here from it at its size limit.

import { isField } from './reading-rule.mjs';
import { floor, inFrame } from './view-frame.mjs';
import { atEnd, box, findAnchor } from './view-geometry.mjs';
import { keyBefore } from './view-hold.mjs';

/** @typedef {import('./view-state.mjs').View} View */

/**
 * Whether a batch takes nodes out and puts none in: a shrink the frame’s later note may not see, since the page can
 * grow again before it. Streaming removes and adds in each batch, so it doesn’t count: 0 of 111 batches over three
 * streamed replies, where a record-by-record test counted 105. O(records), with no reads of the page.
 * @param {MutationRecord[]} records
 */
export function onlyRemoves(records) {
  let removes = false;
  for (const r of records) {
    if (r.addedNodes.length) return false;
    if (r.removedNodes.length) removes = true;
  }
  return removes;
}
/** After a change in the transcript, while stuck: where the view is, if it’s at the page’s new end (#297). @param {View} v */
export function noteEnd(v) {
  const s = v.changed ? box(v) : null;
  v.changed = false;
  if (s && v.stuck && !v.dead && atEnd(s)) v.lastTop = Math.min(v.lastTop, s.scrollTop);
}
/**
 * A change in the transcript: the note is taken now, at most once a frame, and else by follow() after the frame’s
 * layout. One read per batch forced a layout of the whole page per batch: 823 in one 72 s freeze (#866). A batch that
 * only removes is noted at once whatever the frame (view-changes.mjs).
 * @param {View} v @param {MutationRecord[]} records
 */
export function changed(v, records) {
  v.changed = true;
  if (v.noted && !onlyRemoves(records)) return;
  v.noted ||= requestAnimationFrame(() => (v.noted = 0));
  noteEnd(v);
}
/**
 * An item drawn again whole, as a finished reply is: it may come out shorter, and the page may grow back before the
 * frame (#297). Read at once, the note cost a layout of the whole page per redraw (#2114), so instead the transcript
 * holds its height until the frame, where the view follows: a shorter page can’t clamp the view before then (#903).
 * @param {View} v @param {(v: View) => void} follow
 */
export function redrawn(v, follow) {
  if (!v.stuck || v.dead) return;
  floor(v);
  inFrame(v, follow);
}
/**
 * An item moved to the end (item.move): if it was the anchor, its stub holds the place, and what the pointer holds in
 * the item after it still follows the same one. A review takes the person along instead, if it was the anchor or they
 * type in it (#2243), by what’s held: focus leaves with the old block.
 * @param {View} v @param {string} id @param {string} stubId @param {HTMLElement | null} review  one, drawn at the end
 */
export function moved(v, id, stubId, review) {
  const held = v.hold?.key === id ? v.hold : null;
  if (review && !v.stuck && (v.anchor?.key === id || (held && isField(held.node)))) {
    if (held) Object.assign(held, { after: keyBefore(review), near: true });
    v.hold = held;
    return;
  }
  if (v.hold?.after === id) v.hold.after = stubId;
  if (v.anchor?.key === id) v.anchor = { key: stubId, at: Math.max(0, v.anchor.at) };
}
/**
 * After the transcript is drawn again from new state (a load, after a restart or a Retry): an anchor that’s no longer
 * there is taken again where the view is, so what’s published names an item on the page. Drawn again short of the
 * newest item, around one a jump goes to (a range placed for it, open-threads.mjs), the view no longer follows the end,
 * or a resize before the jump lands pulls it to the bottom first, and holds nothing until the jump pins the item where
 * it lands: held where the window drew it, it was scrolled there and then to where the jump puts it (#1155).
 * @param {View} v @param {string | null} [to]
 */
export function rebuilt(v, to = null) {
  v.hold = null;
  if (to && v.nodes.get(to)?.isConnected) {
    v.stuck = false;
    v.anchor = null;
    return;
  }
  const kept = v.anchor && v.nodes.get(v.anchor.key)?.isConnected;
  if (!v.stuck && !kept) v.anchor = findAnchor(v);
}
