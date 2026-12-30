// The words a person has selected, kept as what they’re in is drawn again for something they didn’t do: in a review’s
// comments and its draft as an agent comments or revises (#2217, #2872), and anywhere in a conversation as its state
// loads again. Drawn anew, it would otherwise take the selection out from under a copy or a comment.

/** What stands among a draft’s words and isn’t theirs: its threads and comment boxes, its line numbers and buttons. */
const NOT_DRAFT = '.rv-thread, .g-ln, .rv-gut, button';
/** What’s drawn as its source first and as itself later, so its text is another each time: math and diagrams. */
const DRAWN_LATER = '.md-math, .diagram, .md-mermaid, .rv-fig';

/**
 * The text a point counts in, as a selector that finds it drawn anew: the review comment it’s in, the review’s draft, or
 * its message. @param {Element | null | undefined} el
 */
function placeOf(el) {
  const block = /** @type {HTMLElement | null | undefined} */ (el?.closest('[data-block-item]'));
  const review = block ? `[data-block-item="${CSS.escape(block.dataset.blockItem ?? '')}"] ` : '';
  const said = /** @type {HTMLElement | null | undefined} */ (el?.closest('[data-said]'));
  if (said) return `${review}[data-said="${CSS.escape(said.dataset.said ?? '')}"]`;
  if (el?.closest('.rv-doc')) return `${review}.rv-doc`;
  const item = /** @type {HTMLElement | null | undefined} */ (el?.closest('[data-key]'));
  return item && `[data-key="${CSS.escape(item.dataset.key ?? '')}"]`;
}

/** The text nodes that count in such a place, in order. @param {Element} place @returns {Text[]} */
function textsIn(place) {
  const not = place.matches('.rv-doc') ? `${NOT_DRAFT}, ${DRAWN_LATER}` : DRAWN_LATER;
  const all = document.createTreeWalker(place, NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let t = all.nextNode(); t; t = all.nextNode()) if (!t.parentElement?.closest(not)) texts.push(/** @type {Text} */ (t));
  return texts;
}
const wordsOf = (/** @type {Text[]} */ texts) => texts.map((t) => t.data).join('');

/** @typedef {{ where: string, draft: boolean, words: string, at: number }} Point  the text it’s in, and how far into it */

/** An end of a selection, in a text node that counts. @param {Text} node @param {number} offset @returns {Point | null} */
function pointIn(node, offset) {
  const where = placeOf(node.parentElement);
  const place = where && node.parentElement?.closest(where);
  if (!place) return null;
  const texts = textsIn(place);
  const before = texts.slice(0, texts.indexOf(node));
  return { where, draft: place.matches('.rv-doc'), words: wordsOf(texts), at: wordsOf(before).length + offset };
}

/** Whether a text node is words that count: not a control or a line number of a review’s draft. @param {Text} t */
const counts = (t) => Boolean(t.parentElement?.closest('[data-said]')) || !t.parentElement?.closest('.rv-doc') || !t.parentElement.closest(NOT_DRAFT);

/**
 * A selection’s first and last words. A line pressed three times ends at the start of what follows it, often a button or
 * another line, so each end is taken from the words selected, not from where the browser puts it. Null with none, and
 * where it begins or ends in math or a diagram, which is drawn again later. @param {Range} r
 */
function endsOf(r) {
  const root = r.commonAncestorContainer;
  const all = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  /** @type {{ t: Text, from: number, to: number }[]} */
  const picked = [];
  for (let t = /** @type {Text | null} */ (root instanceof Text ? root : all.nextNode()); t; t = /** @type {Text | null} */ (all.nextNode())) {
    if (!r.intersectsNode(t) || !counts(t)) continue;
    const from = t === r.startContainer ? r.startOffset : 0;
    const to = t === r.endContainer ? r.endOffset : t.length;
    if (from < to) picked.push({ t, from, to });
  }
  const [a, b] = [picked[0], picked.at(-1)];
  if (!a || !b || [a, b].some(({ t }) => t.parentElement?.closest(DRAWN_LATER))) return null;
  const [first, last] = [pointIn(a.t, a.from), pointIn(b.t, b.to)];
  return first && last ? { first, last } : null;
}

/**
 * How far a draft’s selected words moved as it was revised, or null when the revision changed them. They’re the same
 * words where every change is before them or after them, or where they’re in both texts once.
 * @param {string} was @param {string} now @param {number} start @param {number} end
 */
function movedBy(was, now, start, end) {
  const most = Math.min(was.length, now.length);
  let same = 0;
  while (same < most && was[same] === now[same]) same++;
  if (end <= same) return 0;
  let tail = 0;
  while (tail < most - same && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  if (start >= was.length - tail) return now.length - was.length;
  const picked = was.slice(start, end);
  const once = (/** @type {string} */ text) => text.indexOf(picked) >= 0 && text.indexOf(picked) === text.lastIndexOf(picked);
  return once(was) && once(now) ? now.indexOf(picked) - start : null;
}

/**
 * The node and offset so far into these texts. Between two, a selection starts in the later one and ends in the earlier,
 * so it takes in nothing of the line or cell beside it. @param {Text[]} texts @param {number} at @param {boolean} starts
 */
function pointAt(texts, at, starts) {
  let left = at;
  for (const t of texts) {
    if (starts ? left < t.length : left <= t.length) return { node: t, offset: left };
    left -= t.length;
  }
  return null;
}

/** A selection’s two ends, first to last, in what’s drawn now; null when the words there aren’t the ones selected. @param {Element} root @param {Point} first @param {Point} last */
function drawnNow(root, first, last) {
  const [a, b] = [first, last].map((p) => root.querySelector(p.where));
  if (!a || !b) return null;
  const [inA, inB] = [textsIn(a), textsIn(b)];
  const [nowA, nowB] = [wordsOf(inA), wordsOf(inB)];
  let by = 0;
  if (nowA !== first.words || nowB !== last.words) {
    const moved = a === b && first.draft ? movedBy(first.words, nowA, first.at, last.at) : null;
    if (moved === null) return null;
    by = moved;
  }
  const [start, end] = [pointAt(inA, first.at + by, true), pointAt(inB, last.at + by, false)];
  return start && end ? { start, end } : null;
}

/** Whether a selection was made from its end to its start. @param {Selection} s */
function backward(s) {
  const r = s.getRangeAt(0);
  return r.startContainer !== s.anchorNode || r.startOffset !== s.anchorOffset;
}

/**
 * Notes what’s selected in part of the page before it’s drawn again, and returns what selects the same words in it drawn
 * anew. @param {() => Element | null | undefined} find  that part, as it is when asked @returns {() => void}
 */
function keep(find) {
  // Looked for first: asking what’s selected lays the page out, which a part drawn for the first time has no need of.
  const was = find();
  const s = was && getSelection();
  if (!s || s.isCollapsed || !s.anchorNode || !s.focusNode || !(was.contains(s.anchorNode) || was.contains(s.focusNode))) return () => {};
  const back = backward(s);
  const ends = endsOf(s.getRangeAt(0));
  if (!ends) return () => {};
  const { first, last } = ends;
  return () => {
    const root = find();
    const now = getSelection();
    // The person may have selected something else by then, or be typing.
    if (!root || !now?.isCollapsed || document.activeElement?.matches('input, textarea')) return;
    const at = drawnNow(root, first, last);
    if (!at) return;
    const [from, to] = back ? [at.end, at.start] : [at.start, at.end];
    now.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  };
}

/** What’s selected in a review’s block, as it’s drawn again. @param {string} itemId */
export const keepSelection = (itemId) => keep(() => document.querySelector(`[data-block-item="${CSS.escape(itemId)}"]`));

/** What’s selected in a transcript, as the whole of it is drawn again. @param {HTMLElement} el  the transcript */
export const keepSelected = (el) => keep(() => el);
