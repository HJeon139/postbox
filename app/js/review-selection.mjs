// The words a person has selected in a review’s thread, kept as the block is drawn again for something an agent did
// (#2217): a comment that arrives would otherwise take the selection out from under a copy.

/** Which comment of which thread a point is in, and how far into its text. @param {Node} node @param {number} offset */
function pointIn(node, offset) {
  const el = node instanceof Element ? node : node.parentElement;
  const said = /** @type {HTMLElement | null | undefined} */ (el?.closest('[data-said]'));
  if (!said) return null;
  const before = document.createRange();
  before.selectNodeContents(said);
  before.setEnd(node, offset);
  return { said: said.dataset.said, text: said.textContent, at: before.toString().length };
}

/** That point in the block drawn since: none if the comment reads otherwise now. @param {Element} block @param {{ said?: string, text: string | null, at: number }} p */
function pointOut(block, p) {
  const said = block.querySelector(`[data-said="${CSS.escape(p.said ?? '')}"]`);
  if (!said || said.textContent !== p.text) return null;
  const texts = document.createTreeWalker(said, NodeFilter.SHOW_TEXT);
  let left = p.at;
  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    const { length } = /** @type {Text} */ (t);
    if (left <= length) return { node: t, offset: left };
    left -= length;
  }
  return null;
}

/**
 * Notes what’s selected in the comments of the review on the page, before it’s drawn again, and returns what selects the
 * same words in the block drawn anew. @param {string} itemId @returns {() => void}
 */
export function keepSelection(itemId) {
  const find = () => document.querySelector(`[data-block-item="${CSS.escape(itemId)}"]`);
  // Looked for first: asking what’s selected lays the page out, which a review drawn for the first time has no need of.
  const was = find();
  const s = was && getSelection();
  if (!s || s.isCollapsed || !s.anchorNode || !s.focusNode || !was.contains(s.anchorNode)) return () => {};
  const [from, to] = [pointIn(s.anchorNode, s.anchorOffset), pointIn(s.focusNode, s.focusOffset)];
  if (!from || !to) return () => {};
  return () => {
    const block = find();
    const now = getSelection();
    // The person may have selected something else by then.
    if (!block || !now?.isCollapsed) return;
    const [a, b] = [pointOut(block, from), pointOut(block, to)];
    if (a && b) now.setBaseAndExtent(a.node, a.offset, b.node, b.offset);
  };
}
