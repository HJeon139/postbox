// Focus on a block’s own controls kept when the block is drawn again (app/AGENTS.md, “Accessibility and keyboard”): a
// choice’s option, a confirm’s button, a form’s Send, a table’s row action, a card’s action, a review’s view, verdict
// or Submit review. An agent’s update or another agent’s comments replace the whole block, and focus fell to the page,
// so the next key went nowhere (#2208, #2241). A field with an id keeps its caret through the transcript’s redraw
// (rerender-state.mjs, holdFocus), and a review’s comment boxes keep their own (review-comment-box.mjs).

import { followLines } from '/shared/review-follow.mjs';
import { giveBackFocus } from './focus-back.mjs';

/** A control by its tag, role, name and text. @param {Element} el */
const nameOf = (el) => JSON.stringify([el.tagName, el.getAttribute('role'), el.getAttribute('aria-label'), el.textContent?.trim()]);

/**
 * Where a control is found when its name is gone after a revision: a radio by its group and its place there, since a
 * choice like “Diff revision 9 → 10” is renamed by one; anything else by its name. A choice’s option keeps its name when the
 * agent adds one above it, so its name finds it first (#2241). A line’s comment button is found by its line instead
 * (lineOf), which a revision can move.
 * @param {Element} el
 */
const keyOf = (el) => {
  const group = el.closest('[role="radiogroup"]');
  if (el.getAttribute('role') === 'radio' && group)
    return JSON.stringify(['radio', group.getAttribute('aria-label'), [...group.querySelectorAll('[role="radio"]')].indexOf(el)]);
  return nameOf(el);
};

/**
 * What a block’s renderer names a control by, when its label can change but it stays the same control: a choice’s
 * option by its id, a table’s row action by its row, a card’s action by its id, a Send or a confirm’s buttons by what
 * they do (blocks.mjs, data-part). It alone finds that control again, so an option the agent removed takes focus with
 * it and gives it to no other, which the next key would pick.
 * @param {Element} el
 */
const partOf = (el) => (el instanceof HTMLElement ? (el.dataset.part ?? null) : null);

/** The line a line’s comment button is on, or null for any other control. @param {Element} el */
const lineOf = (el) => (el instanceof HTMLElement && el.matches('.g-mark[data-line]') ? Number(el.dataset.line) : null);

/**
 * The control each block is to give focus back to in the next frame: it may be drawn again more than once before. A
 * line’s button keeps the text its line was in, so each revision before the frame moves it on.
 * @type {Map<string, { tag: string, part: string | null, name: string, key: string, line: number | null, on: string | undefined }>}
 */
const pending = new Map();

/**
 * The control in the block drawn again that is the one held: a line’s button by its line, a control its renderer named
 * by its part alone, and any other by its name, or by its place when its name is gone.
 * @param {Element} now @param {{ tag: string, part: string | null, name: string, key: string, line: number | null }} held
 */
function sameControl(now, held) {
  if (held.line !== null) return now.querySelector(`.g-mark[data-line="${held.line}"]`);
  const all = [...now.querySelectorAll(held.tag)];
  // An addressed thread’s Resolve and Reopen are one part, since a press leaves only one of them (#2216): the same name
  // first, so a redraw the person didn’t make never moves focus from one to the other.
  const same = held.part === null ? [] : all.filter((el) => partOf(el) === held.part);
  if (held.part !== null) return same.find((el) => nameOf(el) === held.name) ?? same[0];
  return all.find((el) => nameOf(el) === held.name) ?? all.find((el) => keyOf(el) === held.key);
}

/**
 * Notes the control with focus in the block on the page for item, before it’s drawn again, and returns what gives the
 * same control focus in the next frame, in the block on the page then, if nothing else has taken it by then: a repaint
 * the person made moves focus itself. A line’s button goes to the line its text moved to, and to none if the line
 * changed or went: Enter there would comment on other text. In a frame the page has worked out the new block’s styles
 * already, so focus() costs nothing more; given focus at once, it made the page do that twice.
 * @param {string} itemId @param {string} [from]  a review’s text on the page @param {string} [to]  its text now
 * @returns {() => void}
 */
export function keepBlockFocus(itemId, from, to) {
  const block = () => document.querySelector(`[data-block-item="${CSS.escape(itemId)}"]`);
  const active = document.activeElement;
  // The block focus is in, found from focus itself: a search of the page for each block drawn grows with the page.
  const old = /** @type {HTMLElement | null | undefined} */ (active?.closest('[data-block-item]'));
  if (active && old?.dataset.blockItem === itemId)
    pending.set(itemId, { tag: active.tagName, part: partOf(active), name: nameOf(active), key: keyOf(active), line: lineOf(active), on: from });
  const want = pending.get(itemId);
  if (!want) return () => {};
  if (want.line !== null && want.on !== to) {
    const [c] = followLines([/** @type {{ line: number, moved?: boolean }} */ ({ line: want.line })], want.on, to);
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
    const same = sameControl(now, held);
    if (same instanceof HTMLElement) giveBackFocus(same);
  };
}
