// Focus on a review’s own controls kept when the block is drawn again (app/AGENTS.md, “Accessibility and keyboard”):
// a view, a verdict, Submit review. A revision or another agent’s comments replace the whole block, and focus fell to
// the page, so the next key went nowhere (#2208). Comment boxes keep their own focus and caret (review-comment-box.mjs).

/** What tells a control apart from the others in its block: its tag, role, name, text and group. @param {Element} el */
const keyOf = (el) =>
  JSON.stringify([
    el.tagName,
    el.getAttribute('role'),
    el.getAttribute('aria-label'),
    el.textContent?.trim(),
    el.closest('[role="radiogroup"]')?.getAttribute('aria-label') ?? null,
  ]);

/** The control each review is to give focus back to in the next frame: it may be drawn again more than once before. */
const pending = new Map();

/**
 * Notes the control with focus in the review on the page for item, before it’s drawn again, and returns what gives the
 * same control focus in the next frame, in the block on the page then, if nothing else has taken it by then: a repaint
 * the person made moves focus itself. In a frame the page has worked out the new block’s styles already, so focus()
 * costs nothing more; given focus at once, it made the page do that twice. @param {string} itemId
 * @returns {() => void}
 */
export function keepFocus(itemId) {
  const block = () => document.querySelector(`[data-block-item="${CSS.escape(itemId)}"]`);
  const active = document.activeElement;
  const old = block();
  if (old && active instanceof HTMLElement && old.contains(active) && !active.matches('textarea, input'))
    pending.set(itemId, { tag: active.tagName, key: keyOf(active) });
  if (!pending.has(itemId)) return () => {};
  return () => {
    const want = pending.get(itemId);
    pending.delete(itemId);
    const now = block();
    // Focus that fell to the page, or that the transcript put on the item around the block, wasn’t the person’s move.
    const focused = document.activeElement;
    if (!want || !now || (focused && focused !== document.body && !focused.contains(now))) return;
    const same = [...now.querySelectorAll(want.tag)].find((el) => keyOf(el) === want.key);
    if (same instanceof HTMLElement) same.focus({ preventScroll: true });
  };
}
