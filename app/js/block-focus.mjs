// Focus on a review’s own controls kept when the block is drawn again (app/AGENTS.md, “Accessibility and keyboard”):
// a view, a verdict, Submit review. A revision or another agent’s comments replace the whole block, and focus fell to
// the page, so the next key went nowhere (#2208). Comment boxes keep their own focus and caret (review-comment-box.mjs).

import { followLines } from '/shared/review-diff.mjs';

/**
 * What tells a control apart from the others in its block, where it’ll be after a revision: a radio by its group and
 * its place there, since a choice like “Diff v9 → v10” is renamed by one; anything else by its tag, role, name and text.
 * A line’s comment button is found by its line instead (lineOf), which a revision can move.
 * @param {Element} el
 */
const keyOf = (el) => {
  const group = el.closest('[role="radiogroup"]');
  if (el.getAttribute('role') === 'radio' && group)
    return JSON.stringify(['radio', group.getAttribute('aria-label'), [...group.querySelectorAll('[role="radio"]')].indexOf(el)]);
  return JSON.stringify([el.tagName, el.getAttribute('role'), el.getAttribute('aria-label'), el.textContent?.trim()]);
};

/** The line a line’s comment button is on, or null for any other control. @param {Element} el */
const lineOf = (el) => (el instanceof HTMLElement && el.matches('.g-mark[data-line]') ? Number(el.dataset.line) : null);

/**
 * The control each review is to give focus back to in the next frame: it may be drawn again more than once before. A
 * line’s button keeps the text its line was in, so each revision before the frame moves it on.
 * @type {Map<string, { tag: string, key: string, line: number | null, on: string }>}
 */
const pending = new Map();

/**
 * Notes the control with focus in the review on the page for item, before it’s drawn again, and returns what gives the
 * same control focus in the next frame, in the block on the page then, if nothing else has taken it by then: a repaint
 * the person made moves focus itself. A line’s button goes to the line its text moved to, and to none if the line
 * changed or went: Enter there would comment on other text. In a frame the page has worked out the new block’s styles
 * already, so focus() costs nothing more; given focus at once, it made the page do that twice.
 * @param {string} itemId @param {string} from  the text on the page @param {string} to  the text now
 * @returns {() => void}
 */
export function keepFocus(itemId, from, to) {
  const block = () => document.querySelector(`[data-block-item="${CSS.escape(itemId)}"]`);
  const active = document.activeElement;
  const old = block();
  if (old && active && old.contains(active)) pending.set(itemId, { tag: active.tagName, key: keyOf(active), line: lineOf(active), on: from });
  const want = pending.get(itemId);
  if (!want) return () => {};
  if (want.line !== null && want.on !== to) {
    const [c] = followLines([{ line: want.line }], want.on, to);
    if (c.moved || typeof c.line !== 'number') {
      pending.delete(itemId);
      return () => {};
    }
    pending.set(itemId, { ...want, line: c.line, on: to });
  }
  return () => {
    const held = pending.get(itemId);
    pending.delete(itemId);
    const now = block();
    // Focus that fell to the page, or that the transcript put on the item around the block, wasn’t the person’s move.
    const focused = document.activeElement;
    if (!held || !now || (focused && focused !== document.body && !focused.contains(now))) return;
    const same =
      held.line !== null ? now.querySelector(`.g-mark[data-line="${held.line}"]`) : [...now.querySelectorAll(held.tag)].find((el) => keyOf(el) === held.key);
    if (same instanceof HTMLElement) same.focus({ preventScroll: true });
  };
}
