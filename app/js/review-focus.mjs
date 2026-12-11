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

/**
 * Notes the control with focus in the review on the page for item, before it’s drawn again, and returns what gives the
 * same control in node, the new block, focus once it has taken its place, if nothing else has taken it by then: a
 * repaint the person made moves focus itself. @param {string} itemId @param {HTMLElement} node @returns {() => void}
 */
export function keepFocus(itemId, node) {
  const old = document.querySelector(`[data-block-item="${CSS.escape(itemId)}"]`);
  const active = document.activeElement;
  if (!old || !(active instanceof HTMLElement) || !old.contains(active) || active.matches('textarea, input')) return () => {};
  const key = keyOf(active);
  return () => {
    const now = document.activeElement;
    if (!node.isConnected || (now && now !== document.body)) return;
    const same = [...node.querySelectorAll(active.tagName)].find((el) => keyOf(el) === key);
    if (same instanceof HTMLElement) same.focus({ preventScroll: true });
  };
}
