// Up and Down in a composer step through the person’s own earlier messages in its conversation or thread (#2641), so
// one can be sent again or reworked without retyping it. Up works with the caret on the first line, Down on the last;
// elsewhere they move the caret, and an open menu takes them first (thread.mjs handles them before this).
//
// A press reads back from the last message found, through the items the page holds, then a page at a time from the
// server: it costs the gap to the next message of yours, never the room’s length.

import { itemsOf, placeIn } from './client.mjs';
import { fetchRange } from './item-ranges.mjs';
import { outbox, sending } from './outbox.mjs';
import { otherPerson } from './speaker-line.mjs';
import { say } from './ui.mjs';

/** @typedef {import('/shared/stored-types.mjs').Item} Item */

/** How many items a load past what the page holds asks for: the server’s most (server/items-routes.mjs, MOST). */
const LOAD = 500;

/** A message of the person’s own, with words to recall: not one another person sent (#1742). @param {Item} it */
const mine = (it) => it?.kind === 'user' && typeof it.text === 'string' && it.text.trim() !== '' && !otherPerson(it);

/** @typedef {{ from: { id: string } | { page: Item[], start: number } | null, ended: boolean }} Cursor where a look back starts: an item the page held, or a loaded page read from its end */

/**
 * Your messages, newest first, from a conversation or thread: each call gives the next older one, or null past the
 * oldest. @param {string} threadId @returns {() => Promise<string | null>}
 */
export function sentBefore(threadId) {
  /** @type {Cursor} */
  const c = { from: null, ended: false };
  // Newest are those on their way, which the page shows as being sent before it hears them (outbox.mjs).
  const going = [...outbox, ...sending].filter((row) => row.threadId === threadId && !('line' in row && row.line) && row.text.trim());
  return async () => {
    const next = going.pop();
    if (next) return next.text;
    while (!c.ended) {
      const step = c.from && 'page' in c.from ? fromPage(c, c.from) : fromHeld(threadId, c);
      if (step !== undefined) {
        if (step === null) c.ended = true;
        return step;
      }
      const before = /** @type {{ id: string }} */ (c.from).id;
      const answer = await fetchRange(threadId, `?before=${encodeURIComponent(before)}&limit=${LOAD}`).catch(() => null);
      if (!answer) return null;
      c.from = { page: answer.items, start: answer.start };
    }
    return null;
  };
}

/**
 * Looks back through the items the page holds, from where the cursor stopped. Undefined when it reached the first of
 * them, or they no longer hold where it stopped: the server has what’s before. @param {string} threadId @param {Cursor} c
 */
function fromHeld(threadId, c) {
  const list = itemsOf(threadId);
  const start = c.from && 'id' in c.from ? placeIn(threadId, c.from.id) : list.length;
  if (start < 0) return undefined;
  for (let i = start - 1; i >= 0; i--) {
    if (mine(list[i])) {
      c.from = { id: list[i].id };
      return list[i].text;
    }
  }
  if (!list[0]?.id) return null;
  c.from = { id: list[0].id };
  return undefined;
}

/**
 * Looks back through a page loaded from the server. Undefined when there’s an older page to load.
 * @param {Cursor} c @param {{ page: Item[], start: number }} p
 */
function fromPage(c, p) {
  while (p.page.length) {
    const it = /** @type {Item} */ (p.page.pop());
    if (!p.page.length) c.from = { id: it.id };
    if (mine(it)) return it.text;
  }
  return p.start > 0 ? undefined : null;
}

/**
 * @typedef {{ draft: string, found: string[], at: number, put: string | null, next: () => Promise<string | null>, loading: boolean }} Recall
 * draft: what the box held before the first Up, which Down past the newest puts back; found: the messages found so far,
 * newest first; at: which the box shows (-1, the draft); put: the text the recall last put in the box: once the box
 * holds anything else, the next Up starts over from that.
 */

/**
 * Starts the recall on a composer’s box. `shown` runs after the box’s text changes, for what the composer draws from it.
 * @param {HTMLTextAreaElement} ta @param {string} threadId @param {() => void} shown
 */
export function recallSent(ta, threadId, shown) {
  /** @type {Recall} */
  const r = { draft: '', found: [], at: -1, put: null, next: sentBefore(threadId), loading: false };
  ta.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (ta.selectionStart !== ta.selectionEnd) return;
    if (e.key === 'ArrowUp' && !ta.value.slice(0, ta.selectionStart).includes('\n')) {
      e.preventDefault();
      if (r.put === null || ta.value !== r.put) Object.assign(r, { draft: ta.value, found: [], at: -1, next: sentBefore(threadId) });
      void back(r, ta, shown);
    } else if (e.key === 'ArrowDown' && r.at >= 0 && ta.value === r.put && !ta.value.slice(ta.selectionEnd).includes('\n')) {
      e.preventDefault();
      r.at -= 1;
      show(r, ta, r.at < 0 ? r.draft : r.found[r.at], 'end', shown);
      if (r.at < 0) r.put = null;
    }
  });
}

/** Shows the next older message, loading it when it isn’t found yet. @param {Recall} r @param {HTMLTextAreaElement} ta @param {() => void} shown */
async function back(r, ta, shown) {
  if (r.at + 1 >= r.found.length) {
    if (r.loading) return;
    r.loading = true;
    const asked = ta.value;
    const text = await r.next().finally(() => {
      r.loading = false;
    });
    // Typing while the server answered keeps what was typed.
    if (ta.value !== asked) return;
    // With nothing to recall, Up does what it does on a first line: the caret goes to the start.
    if (text === null) {
      if (r.at < 0) ta.setSelectionRange(0, 0);
      return;
    }
    // The same message twice running recalls once, as a shell’s history does.
    if (text === r.found.at(-1)) return back(r, ta, shown);
    r.found.push(text);
  }
  r.at += 1;
  show(r, ta, r.found[r.at], 'start', shown);
}

/**
 * Puts a text in the box, with the caret where the next press in the same direction recalls again, and says it.
 * @param {Recall} r @param {HTMLTextAreaElement} ta @param {string} text @param {'start' | 'end'} caret @param {() => void} shown
 */
function show(r, ta, text, caret, shown) {
  ta.value = text;
  r.put = text;
  const pos = caret === 'start' ? 0 : text.length;
  ta.setSelectionRange(pos, pos);
  shown();
  say(text || 'Message box empty.');
}
