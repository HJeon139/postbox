// Closing a block that asks without answering it (#106): the person’s Dismiss, and the note a closed block shows,
// saying who closed it and why. The agent hears a dismissal as the person’s answer. An agent closes a block of its
// own with update_block { id, withdraw } (server/block-update.mjs).

import { ASKING } from '/shared/catalog.mjs';
import { h, icon, timeOf } from './dom.mjs';
import { holdStill, slot } from './press-still.mjs';

/** A block its agent withdrew before it was answered has no answer: it’s drawn as answered, with nothing chosen. @param {any} item */
export const asDrawn = (item) => (item.answered && !item.answer ? { ...item, answer: { action: '', values: {}, at: item.closed?.at } } : item);

/** Whether an open block offers Dismiss: one that asks. A review stays open after a verdict (#2215), so it keeps it. @param {any} item */
const offers = (item) => !item.closed && ASKING.has(item.block.type) && (!item.answered || item.block.type === 'review');

/**
 * Puts a closed block’s note in place of its answer’s (after it, for an answer the agent then withdrew), or Dismiss in
 * the header of an open block that asks.
 * @param {HTMLElement} node  the block as drawn @param {any} item
 * @param {(setError: (message: string | null) => void) => void} dismiss  sends the dismissal
 */
export function closing(node, item, dismiss) {
  const c = item.closed;
  if (c) {
    const by = c.by === 'person' ? 'Dismissed by you' : `Withdrawn by ${c.handle}`;
    const note = h('span.answered-note.closed-note', icon('x', 'i-sm'), `${by} at ${timeOf(c.at)}${c.reason ? `: ${c.reason}` : ''}`);
    const answered = node.querySelector('.answered-note');
    if (c.by === 'agent' && item.answer) answered?.after(note);
    else answered?.replaceWith(note);
  }
  inHeader(node, offers(item) ? dismissButton(node, item, dismiss) : slot(`dismiss:${item.id}`, 'btn.sm', 'Dismiss'));
}

/**
 * Dismiss goes in the header, never beside the button that sends the answer, where a slip would close the block instead
 * (the owner, 13 December 2026). A review’s full screen button keeps the corner, so leaving full screen never lands on it.
 * @param {HTMLElement} node @param {HTMLElement | null} control
 */
function inHeader(node, control) {
  const head = node.querySelector('.block-head');
  if (!control || !head) return;
  // A review’s controls are in a group of their own (review-head.mjs).
  const full = head.querySelector('.rv-full-btn');
  if (full) full.before(control);
  else (head.querySelector('.rv-controls') ?? head).append(control);
}

/** @param {HTMLElement} node @param {any} item @param {(setError: (message: string | null) => void) => void} dismiss */
function dismissButton(node, item, dismiss) {
  const err = h('span.err', { role: 'alert' });
  /** @param {string | null} m */
  const setError = (m) => {
    err.remove();
    err.replaceChildren(icon('warn'), m ?? '');
    if (m) button.closest('.block-head')?.append(err);
  };
  const press = (/** @type {MouseEvent} */ e) => {
    // Its place stays empty for as long as a double press takes, so the header’s other buttons don’t slide under it.
    holdStill(e, `dismiss:${item.id}`);
    dismiss(setError);
  };
  // An older revision of a review is read-only: Dismiss is dimmed there, so the revision menu beside it never moves.
  const older = node.querySelector('[data-part="revision-back"]') !== null;
  const button = h('button.btn.sm.dismiss', { type: 'button', disabled: older, onclick: press }, 'Dismiss');
  return button;
}
