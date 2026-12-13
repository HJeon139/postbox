// Where focus lands when the person goes to an item: what needs them (needs-nav.mjs), a question asked again below
// (go-to-item.mjs), or a card in a side thread (side-line.mjs).

/**
 * The control that answers the item: its first, but never the reactions and actions under every message, where Enter
 * would react to it (#168), nor a block’s Dismiss, in its header, where Enter would close what it asks. With none, it’s
 * the item itself, which can then take focus.
 * @param {HTMLElement} node @returns {HTMLElement}
 */
export function answerControl(node) {
  const controls = /** @type {NodeListOf<HTMLElement>} */ (node.querySelectorAll('button:not([disabled]), input, textarea, select'));
  const control = [...controls].find((c) => !c.closest('.msg-actions, .dismiss'));
  if (!control && !node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
  return control ?? node;
}
