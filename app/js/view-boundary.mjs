// A view that can’t be drawn says so (#2094). The page draws a view from a promise’s callback (a conversation’s items
// arriving) or a hashchange, where a throw was nobody’s to catch: the page stayed at “Loading Postbox…”, or on the view
// before with its listeners off, and said nothing. What a stored record can do to one item is item-boundary.mjs’s;
// this is the same for the rail, the top bar, the composer and the pane, which have no smaller boundary yet.

import { h } from './dom.mjs';

/**
 * Draws a view, or in its place what stopped it and what to do. The error goes to the console too, so a browser spec
 * fails on it (failOnPageErrors in tests/browser/postbox.mjs).
 * @param {HTMLElement} root  the page’s root @param {() => void} draw
 */
export function shownOr(root, draw) {
  try {
    draw();
  } catch (e) {
    console.error('Postbox couldn’t show this page:', e);
    root.replaceChildren(
      h(
        'div',
        { style: { padding: '24px' }, role: 'alert' },
        h('h1.title', 'Postbox couldn’t show this page'),
        h('p', 'Something stored isn’t in the shape Postbox expects. Reload to try again. If it stays, report it with the error from the browser’s console:'),
        h('p.mono', e instanceof Error ? e.message : String(e)),
      ),
    );
  }
}
