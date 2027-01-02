// Each transcript item’s place, for a screen reader (#1048). With items off screen skipped (view-skip.mjs), Chromium
// keeps no accessibility tree for a skipped item’s contents until it draws. Its box is in the tree, skipped or not, and
// focusing it (Alt+↑/↓, keys.mjs) draws it. Each main-pane item is an article (asArticle), named by its own words while
// it has focus (nameOnFocus), and carries aria-posinset and aria-setsize, “4 of 496”, among the shown items
// (countItems), only while every item is mounted: the window (#866) mounts the items near the view, so their places
// among the mounted ones would be wrong.

/**
 * Makes a main-pane item an article before it’s on the page, as it’s built (thread.mjs, render): written once it’s
 * mounted, the role would restyle it. A card that is already a group keeps its role and its own name.
 * @param {HTMLElement} node  the item
 */
export function asArticle(node) {
  if (!node.hasAttribute('role')) node.setAttribute('role', 'article');
}

/** Visible text of an article that holds direct text nodes, skipping hidden and aria-hidden children. @param {Node} node @returns {string} */
function visibleText(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element) || /** @type {HTMLElement} */ (node).hidden || node.getAttribute('aria-hidden') === 'true') return '';
  return [...node.childNodes].map(visibleText).join('');
}

/**
 * Labels a focused article from its visible parts without pointing `aria-labelledby` at the article itself, which
 * Firefox gives no accessible name (#1048). Items with direct text nodes (system lines, fallback lines) use
 * `aria-label`; all others reference each visible child element, keeping any pre-existing child id.
 * @param {HTMLElement} n
 * @returns {{ attr: 'aria-labelledby' | 'aria-label', added: HTMLElement[] } | null}
 */
function labelArticle(n) {
  const directText = [...n.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && c.textContent?.trim());
  if (directText) {
    const text = visibleText(n).replace(/\s+/g, ' ').trim();
    if (!text) return null;
    n.setAttribute('aria-label', text);
    return { attr: 'aria-label', added: [] };
  }
  const key = n.dataset.key ?? 'item';
  /** @type {string[]} */
  const ids = [];
  /** @type {HTMLElement[]} */
  const added = [];
  let idx = 0;
  for (const child of n.children) {
    if (!(child instanceof HTMLElement) || child.hidden || child.getAttribute('aria-hidden') === 'true') continue;
    if (!child.id) {
      let id = `item-${key}-p${idx++}`;
      while (document.getElementById(id)) id = `item-${key}-p${idx++}`;
      child.id = id;
      added.push(child);
    }
    ids.push(child.id);
  }
  if (!ids.length) return null;
  n.setAttribute('aria-labelledby', ids.join(' '));
  return { attr: 'aria-labelledby', added };
}

/**
 * An article is named only by its author, so an item that has focus is labeled by its visible parts: focused, it draws,
 * and a reader hears its words, as it did before it was an article. Only while it has focus: an article labeled by its
 * own skipped contents makes Chromium lay them out, which doubled the layouts while a room of 1,000 items mounted
 * (#1048). The article itself gets no id, so holdFocus (rerender-state.mjs) never moves focus onto a redrawn node.
 * @param {HTMLElement} el  the transcript
 */
export function nameOnFocus(el) {
  /** @type {WeakMap<HTMLElement, { attr: 'aria-labelledby' | 'aria-label', added: HTMLElement[] }>} */
  const labeled = new WeakMap();
  const item = (/** @type {EventTarget | null} */ t) => (t instanceof HTMLElement && t.parentElement === el && t.getAttribute('role') === 'article' ? t : null);
  el.addEventListener('focusin', (e) => {
    const n = item(e.target);
    if (!n || labeled.has(n) || n.hasAttribute('aria-labelledby') || n.hasAttribute('aria-label')) return;
    const rec = labelArticle(n);
    if (rec) labeled.set(n, rec);
  });
  el.addEventListener('focusout', (e) => {
    const n = item(e.target);
    const rec = n ? labeled.get(n) : undefined;
    if (!n || !rec) return;
    labeled.delete(n);
    n.removeAttribute(rec.attr);
    for (const child of rec.added) child.removeAttribute('id');
  });
}

/** Transcripts already counted: a view built again on the same one adds no second observer. */
const counting = new WeakSet();

/**
 * Keeps each shown item of the transcript at its place among them, as items come and go. An item that comes to draw
 * nothing is a new, hidden node (thread.mjs, render), so watching the children is enough: nothing hides one in place.
 * @param {HTMLElement} el  the transcript
 */
export function countItems(el) {
  if (counting.has(el)) return;
  counting.add(el);
  let queued = false;
  const place = () => {
    queued = false;
    const held = Boolean(el.dataset.window);
    const shown = [...el.children].filter((n) => n.classList.contains('item') && !(/** @type {HTMLElement} */ (n).hidden));
    const of = String(shown.length);
    // Only what changed is written: an append changes every item’s count, and nothing else.
    shown.forEach((n, i) => {
      // A card that is already a group (a permission, an ask to see an app) is no article (asArticle): it keeps its place
      // in the count, which a group can’t carry, and the articles around it still count it.
      const at = String(i + 1);
      if (held || n.getAttribute('role') !== 'article') {
        // Held by the window, a node it kept from the whole room (a running app, the focused item) loses its place.
        n.removeAttribute('aria-posinset');
        n.removeAttribute('aria-setsize');
        return;
      }
      if (n.getAttribute('aria-posinset') !== at) n.setAttribute('aria-posinset', at);
      if (n.getAttribute('aria-setsize') !== of) n.setAttribute('aria-setsize', of);
    });
  };
  // Only items coming or going among the transcript’s own children: what streams inside an item changes no place, an
  // item drawn again (as one that draws nothing too) is a new node, and the working rows re-appended at the end aren’t
  // items.
  const isItem = (/** @type {Node} */ n) => n instanceof Element && n.classList.contains('item');
  new MutationObserver((records) => {
    if (queued || !records.some((r) => [...r.addedNodes, ...r.removedNodes].some(isItem))) return;
    queued = true;
    queueMicrotask(place);
  }).observe(el, { childList: true });
  place();
}
