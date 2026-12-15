// Where a comment goes in a review: right after the part of the draft it’s on, never at the end of the list, table or
// quote that holds that part, which can be a screen or more away.

import { h } from './dom.mjs';

/** The blocks renderMarkdown makes. Between them, a list item has text of its own, in no element. */
const BLOCK = 'p, h3, h4, h5, ul, ol, blockquote, pre, figure, details, div, hr';

/**
 * A part of the draft comments go after: its first and last source lines, and what puts them there, each after the last.
 * @typedef {{ lines: [number, number], put: (nodes: HTMLElement[]) => void }} Part
 */

/** The first and last source lines of these nodes, by the renderer’s source marks, or null. @param {Node[]} nodes @returns {[number, number] | null} */
function linesOf(nodes) {
  const marks = nodes.flatMap((n) => (n instanceof Element ? [n, ...n.querySelectorAll('[data-sl]')] : [])).filter((m) => m.hasAttribute('data-sl'));
  const at = marks.flatMap((m) => [Number(m.getAttribute('data-sl')), Number(m.getAttribute('data-el'))]).filter(Boolean);
  return at.length ? [at.reduce((a, b) => Math.min(a, b)), at.reduce((a, b) => Math.max(a, b))] : null;
}

/** Nodes that are one part, or none if no line of the draft is in them. @param {ChildNode[]} nodes @returns {Part[]} */
function part(nodes) {
  const lines = linesOf(nodes);
  let tail = nodes.at(-1);
  if (!lines) return [];
  return [
    {
      lines,
      put: (threads) => {
        tail?.after(...threads);
        tail = threads.at(-1) ?? tail;
      },
    },
  ];
}

/** A table’s row, whose comments share a row of their own after it. @param {HTMLTableRowElement} tr @returns {Part[]} */
function rowPart(tr) {
  const lines = linesOf([tr]);
  if (!lines) return [];
  // The delimiter row under the header shows as nothing here: a comment on it goes with the header.
  if (tr.closest('thead')) lines[1] += 1;
  const cell = h('td', { colspan: String(tr.cells.length) });
  return [
    {
      lines,
      put: (threads) => {
        if (!cell.parentElement) tr.after(h('tr.rv-thread-row', cell));
        cell.append(...threads);
      },
    },
  ];
}

/** The parts of one block: a list’s items, a table’s rows and a quote’s blocks, or the block itself when it’s one part. @param {Element} el */
function partsOf(el) {
  let parts = /** @type {Part[]} */ ([]);
  if (el.matches('ul, ol')) parts = [...el.children].flatMap(partsIn);
  else if (el.matches('blockquote')) parts = partsIn(el);
  else if (el.matches('.md-table')) parts = [...el.querySelectorAll('tr')].flatMap(rowPart);
  return parts.length > 1 ? parts : part([el]);
}

/** The parts in a box of blocks: the draft, a quote, or a list item, whose own text comes before its sub-list. @param {Element} box @returns {Part[]} */
export function partsIn(box) {
  const parts = /** @type {Part[]} */ ([]);
  let text = /** @type {ChildNode[]} */ ([]);
  for (const n of [...box.childNodes]) {
    if (!(n instanceof Element && n.matches(BLOCK))) {
      text.push(n);
      continue;
    }
    parts.push(...part(text), ...partsOf(n));
    text = [];
  }
  return [...parts, ...part(text)];
}

/**
 * Puts each line’s threads and drafts after the part of the draft that holds it, or the next one after a blank line.
 * @param {HTMLElement} md  the rendered draft @param {{ keys: number[], composing: any, threadBox: (key: any) => HTMLElement[] }} env
 */
export function placeThreads(md, { keys, composing, threadBox }) {
  const parts = partsIn(md);
  const put = (/** @type {number} */ line, /** @type {HTMLElement[]} */ nodes) => {
    const p = parts.find((x) => x.lines[1] >= line) ?? parts.at(-1);
    if (p) p.put(nodes);
    else md.append(...nodes);
  };
  for (const key of keys) put(key, threadBox(key));
  if (composing && typeof composing === 'object' && composing.threadId === undefined) put(composing.line, threadBox(composing));
}

/** In Lines: puts an item’s threads after its own text, above its sub-list. @param {Element} li @param {HTMLElement[]} threads */
export function threadsInItem(li, threads) {
  const sub = [...li.children].find((c) => c.matches('ul, ol') || c.querySelector('li'));
  if (sub) sub.before(...threads);
  else li.append(...threads);
}

/**
 * What a comment’s mark covers: its range, or, when other comments sit between its words, each run of the draft in it,
 * so their words aren’t marked too. Runs, as a thread drawn again in its place would move a range that ends at it.
 * @param {Element} md @param {Range} r @returns {Range[]}
 */
export function aroundThreads(md, r) {
  if (![...md.querySelectorAll('.rv-thread')].some((t) => r.intersectsNode(t))) return [r];
  return [...md.querySelectorAll('[data-sl]')]
    .filter((m) => r.intersectsNode(m))
    .map((m) => {
      const run = document.createRange();
      run.selectNodeContents(m);
      if (run.compareBoundaryPoints(Range.START_TO_START, r) < 0) run.setStart(r.startContainer, r.startOffset);
      if (run.compareBoundaryPoints(Range.END_TO_END, r) > 0) run.setEnd(r.endContainer, r.endOffset);
      return run;
    });
}
