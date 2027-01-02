// The capture page’s picture of a card that isn’t an app (designs/architecture/card-pictures.md): the card as the
// conversation draws it, ready once its diagrams, formulas and pictures are on the page.

import { renderBlock } from './blocks.mjs';
import { h } from './dom.mjs';

/** How long a card’s diagrams and pictures may take before it’s captured without them, and says so. */
const SETTLE_MS = 5000;
/** How often the page looks whether they’re drawn. */
const LOOK_MS = 50;

/**
 * Whether all a card draws after its text is on the page, as far down as its picture goes: the window is that tall, and
 * what’s below it never loads. @param {Element} card
 */
function drawn(card) {
  const inView = (/** @type {string} */ what) =>
    /** @type {HTMLElement[]} */ ([...card.querySelectorAll(what)]).filter((e) => e.getBoundingClientRect().top < innerHeight);
  // A diagram Mermaid can’t draw takes a size too, for the error it shows instead.
  return (
    !inView('figure.md-mermaid, .md-math:not(.rendered)').length &&
    inView('figure.diagram iframe').every((f) => f.dataset.sized) &&
    inView('img').every((i) => /** @type {HTMLImageElement} */ (i).complete)
  );
}

/**
 * @param {HTMLElement} root @param {any} item @param {string} threadId
 * @param {(holder: HTMLElement) => HTMLElement} conversation  the conversation around it, as wide as the person’s
 */
export function mountCard(root, item, threadId, conversation) {
  // Nothing on this page acts: its browser lets no write through (server/view-app/browser.mjs).
  const card = h('div.col.turn', renderBlock(item, { threadId, act: async () => {} }));
  const holder = h('div.item', { dataset: { key: item.id, captureItem: '' } }, card);
  root.replaceChildren(conversation(holder));
  const until = Date.now() + SETTLE_MS;
  const look = () => {
    const done = drawn(holder);
    if (!done && Date.now() < until) return void setTimeout(look, LOOK_MS);
    if (!done) root.dataset.captureUnfinished = '';
    // One more frame, so what came last has painted.
    requestAnimationFrame(() => {
      root.dataset.capture = 'ready';
    });
  };
  // After the microtask that starts the card’s diagrams and formulas (md-enhance.mjs).
  setTimeout(look);
}
