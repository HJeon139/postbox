// One item that can’t be drawn doesn’t stop its conversation (#2094). An item is stored data: a crash, an older
// Postbox or a partial patch can leave one in a shape the code that draws it never expected (#2091, a step with no
// label), and a throw while drawing one item ended the drawing of the whole transcript, and at load the whole page.
// The transcript draws each item through here (thread.mjs, render).

import { h } from './dom.mjs';

/** The items whose failure the console has been told of, so a redraw doesn’t say it again. @type {Set<string>} */
const told = new Set();

/**
 * The item as `draw` builds it, or, if that throws, a plain line in its place that says so. The error goes to the
 * console once per item, with the item’s id: the page goes on, and a browser spec still fails on it (failOnPageErrors
 * in tests/browser/postbox.mjs watches console.error).
 * @param {{ id: string, kind?: string }} it  the item
 * @param {() => HTMLElement} draw  builds its node, whole
 * @param {{ article?: boolean }} [o]  article: in the main pane, where each item is one (item-places.mjs)
 */
export function drawnOr(it, draw, { article = false } = {}) {
  try {
    return draw();
  } catch (e) {
    if (!told.has(it.id)) {
      told.add(it.id);
      console.error(`Postbox couldn’t draw the item ${it.id}, of kind “${it.kind}”:`, e);
    }
    return h(
      'div.col.small.dim.item.undrawn',
      { tabindex: '-1', role: article ? 'article' : null, dataset: { key: it.id } },
      'Postbox couldn’t draw this item. Its data is kept, and the browser’s console has the error.',
    );
  }
}
