// What the person reads in a review, noted as it’s held (view-hold.mjs, review-full-hold.mjs), and found again once the
// review is drawn anew (designs/architecture/reading-place.md, “What marks one thing”). It’s found only by what marks
// one thing: a comment, a thread’s line or its buttons, a comment box, the review’s controls, or a run of the draft,
// followed into the revised text. Never by words two things can share: two links can read the same.

import { places } from '/shared/review-follow.mjs';

/** The comment boxes’ marks, one of each in a review (review-comment-box.mjs). */
const BOXES = ['data-new-comment', 'data-edit-draft', 'data-correcting'];
/** The marks of what a review has several of, each with a value of its own; data-old is the number a removed line had. */
const KEYS = ['data-said', 'data-drafted', 'data-part', 'data-old'];
/** The verdict and Submit, with the rest of the review’s controls at its foot. */
const CONTROLS = '.review-bar';
const MARKED = [...KEYS.map((k) => `[${k}]`), CONTROLS].join(',');
/** The draft’s runs of text: Preview’s, marked by the renderer, and each line’s number in Lines. */
const RUN = '[data-sl], .g-ln[data-line]';
const RUNS = '.rv-preview .md [data-sl], .rv-doc .g-ln[data-line]';
/** What’s on a line of the draft, or on one a diff shows removed. */
const LINE = `${RUN}, [data-old]`;
/** A comment in its thread, sent or a draft. */
const SAID = '[data-said], [data-drafted]';
const BLOCK = '[data-block-item]';

/**
 * One thing noted: its element; how much lower than what’s held it starts; and how it’s found again: by a selector, or
 * as a run of the draft. at: what’s held, when this is what it’s in. kept: only where the revision kept its line.
 * @typedef {{ el: HTMLElement, by: number, at?: Element, sel?: string, run?: boolean, kept?: boolean }} Part
 */
/**
 * What’s held, noted: the text its review was drawn from, what it’s in, the innermost first, the nearest of what was in
 * sight beside it, and the run of the draft its thread was on.
 * @typedef {{ text: string | undefined, parts: Part[], near: Part[], on: HTMLElement | null }} Note
 */

/** The text each review’s block on the page was drawn from. @type {WeakMap<Element, string>} */
const texts = new WeakMap();
/** Notes the text a review’s block was drawn from, so a line is followed into the revised one. @param {Element} block @param {string} text */
export const drawnOn = (block, text) => void texts.set(block, text);
/** @param {Element} block */
export const textOf = (block) => texts.get(block) ?? '';

const topOf = (/** @type {Element} */ el) => el.getBoundingClientRect().top;
const lineOf = (/** @type {HTMLElement} */ el) => Number(el.dataset.sl ?? el.dataset.line);
const selector = (/** @type {Element} */ el, /** @type {string} */ mark) => `[${mark}="${CSS.escape(el.getAttribute(mark) ?? '')}"]`;

/**
 * The run of the draft el is on: the one around it, or its line’s number; for the Comment button beside a selection, the
 * one it’s beside. None for what’s in a thread. @param {Element} on
 */
function runOf(on) {
  const el = on.closest('.rv-sel')?.previousElementSibling ?? on;
  if (el.closest('.rv-thread')) return null;
  const own = el.closest('[data-sl]') ?? el.closest('.rv-line, .rv-u')?.querySelector('.g-ln[data-line]');
  if (own) return /** @type {HTMLElement} */ (own);
  // A heading’s or a paragraph’s empty end: the element around its runs.
  const around = el.closest('.rv-preview .md') && !el.matches('.md');
  return around ? /** @type {HTMLElement | null} */ (el.querySelector('[data-sl]')) : null;
}

/** What el is in that one mark names, and how to find it. @param {Element} el */
function keyedOf(el) {
  // A comment box, and the buttons under it.
  const field = /** @type {HTMLElement | null | undefined} */ (el.closest('.reply')?.querySelector('textarea'));
  const box = field && BOXES.find((m) => field.hasAttribute(m));
  if (box) return { el: field, sel: `textarea[${box}]` };
  const removed = el.closest('.rv-line, .rv-u')?.querySelector('[data-old]');
  // A thread, and what has no mark of its own in it, go by its line.
  const at = /** @type {HTMLElement | null | undefined} */ (removed ?? el.closest(MARKED) ?? el.closest('.rv-thread')?.querySelector('[data-part]'));
  if (!at) return null;
  const key = KEYS.find((k) => at.hasAttribute(k));
  return { el: at, sel: key ? selector(at, key) : CONTROLS };
}

/** The first or last run of the draft in n, or n itself. @param {Element} n @param {boolean} last */
function runIn(n, last) {
  if (n.matches('[data-sl]')) return n;
  const all = n.querySelectorAll(RUN);
  return all[last ? all.length - 1 : 0];
}
/**
 * The nearest run of the draft before el, a thread or a line with none, or after it: in the first element that way that
 * has one, so a long review is never walked. @param {Element} el @param {boolean} before
 */
function runBeside(el, before) {
  const step = before ? 'previousElementSibling' : 'nextElementSibling';
  for (let n = /** @type {Element | null} */ (el); n && !n.matches(`.rv-doc, ${BLOCK}`); n = n.parentElement)
    for (let s = n[step]; s; s = s[step]) {
      const run = s.closest('.rv-thread') ? null : runIn(s, before);
      if (run) return /** @type {HTMLElement} */ (run);
    }
  return null;
}

/**
 * A note of el, in a review: what it’s in, and what’s in sight beside it. Null outside one.
 * @param {Element} el @param {{ top: number, bottom: number }} sight @returns {Note | null}
 */
export function noteOf(el, sight) {
  const block = el.closest(BLOCK);
  if (!block?.querySelector('.rv-box')) return null;
  const here = topOf(el);
  /** @type {Note} */
  const note = { text: texts.get(block), parts: [], near: [], on: null };
  if (el === block) return note;
  const around = (/** @type {HTMLElement} */ n) => ({ el: n, by: n === el ? 0 : topOf(n) - here, at: el });
  const keyed = keyedOf(el);
  const run = runOf(el);
  if (keyed) note.parts.push({ ...around(keyed.el), sel: keyed.sel });
  // In a line that changed, its column can be another’s now: it goes by the line’s start.
  const start = run && /** @type {HTMLElement} */ (run.dataset.sl ? block.querySelector(`.rv-preview .md ${selector(run, 'data-sl')}`) : run);
  if (run && start !== run) note.parts.push({ ...around(run), run: true, kept: true });
  if (start) note.parts.push({ ...around(start), run: true });
  const beside = el.closest('.rv-thread') ?? (run ? null : el.closest('.rv-line'));
  if (!beside) return note;
  note.on = runBeside(beside, true);
  note.near = besideIt(el, beside, note.on)
    .map((p) => ({ ...p, by: topOf(p.el) - here, bottom: p.el.getBoundingClientRect().bottom }))
    .filter((p) => p.bottom > sight.top && here + p.by < sight.bottom);
  return note;
}

/**
 * What’s beside el in its thread, or on its line: the comment before it, the run its thread is on, and the run after,
 * each only where the revision kept its line.
 * @param {Element} el @param {Element} beside  its thread or line @param {HTMLElement | null} on @returns {Omit<Part, 'by'>[]}
 */
function besideIt(el, beside, on) {
  const said = saidBefore(el);
  const after = runBeside(beside, false);
  return [
    ...(said ? [{ el: said, sel: selector(said, said.matches('[data-said]') ? 'data-said' : 'data-drafted') }] : []),
    ...(on ? [{ el: on, run: true, kept: true }] : []),
    ...(after ? [{ el: after, run: true, kept: true }] : []),
  ];
}

/** The nearest comment before el, sent or a draft, in its thread or one just above it: none past a line of the draft. @param {Element} el */
function saidBefore(el) {
  const walk = document.createTreeWalker(/** @type {Element} */ (el.closest(BLOCK)), NodeFilter.SHOW_ELEMENT);
  walk.currentNode = el;
  for (let n = /** @type {HTMLElement | null} */ (walk.previousNode()); n; n = /** @type {HTMLElement | null} */ (walk.previousNode())) {
    if (n.matches(LINE)) return null;
    if (n.matches(SAID) && !n.contains(el)) return n;
  }
  return null;
}

/**
 * The same spot in n as what was held had in its part: by its place there, if what’s there now reads the same.
 * @param {Part} part @param {Element} n
 */
function sameSpot(part, n) {
  if (!part.at) return null;
  const way = [];
  for (let at = part.at; at !== part.el; at = at.parentElement) {
    if (!at.parentElement) return null;
    way.unshift([...at.parentElement.children].indexOf(at));
  }
  const to = way.reduce((/** @type {Element | undefined} */ at, i) => at?.children[i], n);
  return to && to.tagName === part.at.tagName && to.textContent === part.at.textContent ? to : null;
}

/**
 * How to find a run of the draft in the block drawn anew, by its line and column, its line followed into the revised
 * text. kept: only where the revision kept its line. The text is compared, and the runs listed, once, when first asked.
 * @param {Note} note @param {Element} block @returns {(was: HTMLElement, kept?: boolean) => HTMLElement | null | undefined}
 */
function runFinder(note, block) {
  const text = texts.get(block);
  /** @type {ReturnType<typeof places> | null} */
  let went = null;
  /** @type {HTMLElement[] | null} */
  let runs = null;
  return (was, kept = false) => {
    const line = lineOf(was);
    if (note.text !== undefined && note.text !== text) went ??= places(note.text, text);
    if (kept && went && !went.kept.has(line)) return null;
    const to = went ? went.near(line) : line;
    runs ??= [.../** @type {NodeListOf<HTMLElement>} */ (block.querySelectorAll(RUNS))];
    const first = runs.find((n) => lineOf(n) >= to) ?? runs.at(-1);
    if (!first || was.dataset.sc === undefined || lineOf(first) !== to) return first;
    const column = Number(was.dataset.sc);
    return runs.filter((n) => lineOf(n) === to).findLast((n) => Number(n.dataset.sc) <= column) ?? first;
  };
}

/**
 * What was noted, in the block drawn anew: the element, and how much lower than what was held it starts. top, when
 * nothing that was in sight is left: the line its thread was on, to go to the top of the view. Null when nothing is.
 * @param {Note} note @param {Element} block @returns {{ el: Element, by: number, top?: boolean } | null}
 */
export function findMark(note, block) {
  const run = runFinder(note, block);
  for (const p of [...note.parts, ...note.near]) {
    const n = p.run ? run(p.el, p.kept) : block.querySelector(p.sel ?? '');
    if (!n) continue;
    const same = sameSpot(p, n);
    return same ? { el: same, by: 0 } : { el: n, by: p.by };
  }
  const on = note.on && run(note.on);
  return on ? { el: on, by: 0, top: true } : null;
}
