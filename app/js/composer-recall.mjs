// Up and Down in a composer step through the person’s own earlier messages in its conversation or thread (#2641). Up
// recalls with the caret at the very start, Down at the very end: elsewhere they move the caret, wrapped rows
// included, and an open menu takes them first (thread.mjs handles them before this).
//
// The messages come from the server’s index of what the person wrote (?said=, server/items-routes.mjs), a page at a
// time, and are kept between presses: a press costs the same in any room, however many replies lie between.

import { client, headerOf } from './client.mjs';
import { fetchRange } from './item-ranges.mjs';
import { outbox, sending } from './outbox.mjs';
import { otherPerson } from './speaker-line.mjs';
import { say } from './ui.mjs';

/** @typedef {import('/shared/stored-types.mjs').Item} Item */

/** How many messages one load asks for. */
const PAGE = 50;

/**
 * @typedef {{ found: string[], low: number, high: number }} Found
 * The person’s messages at places [low, high) of the conversation, newest first: low is 0 once the oldest is found.
 * @typedef {{ draft: string, going: string[], at: number, put: string | null, presses: Promise<void> }} Series
 * One run of presses: draft, what the box held before the first Up, which Down past the newest puts back; going, the
 * messages on their way then, newest first; at, which entry the box shows (-1, the draft); put, the text the recall
 * last put in the box: once the box holds anything else, the next Up starts a new run.
 */

/** A message of the person’s own: not one another person sent (#1742). @param {Item} it */
const mine = (it) => it?.kind === 'user' && typeof it.text === 'string' && it.text.trim() !== '' && !otherPerson(it);

/**
 * How many items the page knows the conversation has, or null when it doesn’t know: what’s past that is on its way
 * (outbox.mjs), recalled from there. @param {string} threadId
 */
const known = (threadId) => client.ranges.get(threadId)?.total ?? (headerOf(threadId).count || null);

/**
 * The person’s messages at places [from, below), newest first, at most a page; the place left to look back from (from,
 * once there’s nothing more); and the conversation’s length. Null when the load failed.
 * @param {string} threadId @param {number | null} below @param {number} from
 */
async function saidIn(threadId, below, from) {
  const a = /** @type {any} */ (await fetchRange(threadId, `?said=${PAGE}&from=${from}${below === null ? '' : `&below=${below}`}`).catch(() => null));
  if (!a) return null;
  const texts = /** @type {Item[]} */ (a.items).filter(mine).map((it) => /** @type {string} */ (it.text));
  return { texts, oldest: a.more ? a.at.at(-1) : from, total: /** @type {number} */ (a.total) };
}

/**
 * Starts the recall on a composer’s box. `shown` runs after the box’s text changes, for what the composer draws from it.
 * @param {HTMLTextAreaElement} ta @param {string} threadId @param {() => void} shown
 */
export function recallSent(ta, threadId, shown) {
  /** @type {Found} */
  const f = { found: [], low: 0, high: 0 };
  /** @type {Series} */
  const s = { draft: '', going: [], at: -1, put: null, presses: Promise.resolve() };
  /** What a press steps through: those on their way, then those found, the same text twice running once. */
  const show = (/** @type {string} */ text, /** @type {'start' | 'end'} */ caret) => put(ta, s, text, caret, shown);
  const entries = () => [...s.going, ...f.found].filter((text, i, all) => i === 0 || text !== all[i - 1]);

  /** Loads what’s newer than the messages found, or older; false when the box changed meanwhile or the load failed. */
  async function load(/** @type {'newer' | 'older'} */ way) {
    const asked = ta.value;
    const end = known(threadId);
    const page = way === 'newer' ? await saidIn(threadId, end, f.high) : await saidIn(threadId, f.low, 0);
    if (!page) return false;
    const high = end ?? page.total;
    if (way === 'older') Object.assign(f, { found: [...f.found, ...page.texts], low: page.oldest });
    // More than a page since the last run: the run starts from these alone.
    else if (page.oldest > f.high) Object.assign(f, { found: page.texts, low: page.oldest, high });
    else Object.assign(f, { found: [...page.texts, ...f.found], high });
    return ta.value === asked;
  }

  /** One press of Up, after the presses before it: typing since the press drops it. @param {string} pressed the box then */
  async function back(pressed) {
    if (ta.value !== pressed && ta.value !== s.put) return;
    if (s.put === null || ta.value !== s.put) {
      Object.assign(s, { draft: ta.value, going: goingIn(threadId), at: -1, put: null });
      const end = known(threadId);
      if ((end === null || end > f.high) && !(await load('newer'))) return;
    }
    while (s.at + 1 >= entries().length && f.low > 0) if (!(await load('older'))) return;
    const list = entries();
    if (s.at + 1 >= list.length) return;
    s.at += 1;
    show(list[s.at], 'start');
  }

  ta.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (ta.selectionStart !== ta.selectionEnd) return;
    if (e.key === 'ArrowUp' && ta.selectionStart === 0) {
      e.preventDefault();
      const pressed = ta.value;
      const press = s.presses.then(() => back(pressed));
      // The next press runs even when one throws.
      s.presses = press.catch(() => {});
    } else if (e.key === 'ArrowDown' && ta.selectionEnd === ta.value.length && s.at >= 0 && ta.value === s.put) {
      // During a load too: the load sees the box change and shows nothing, and what it found is kept.
      e.preventDefault();
      s.at -= 1;
      show(s.at < 0 ? s.draft : entries()[s.at], 'end');
      if (s.at < 0) s.put = null;
    }
  });
}

/**
 * Puts a text in the box, with the caret where the next press the same way recalls again, and says it.
 * @param {HTMLTextAreaElement} ta @param {Series} s @param {string} text @param {'start' | 'end'} caret @param {() => void} shown
 */
function put(ta, s, text, caret, shown) {
  ta.value = text;
  s.put = text;
  const pos = caret === 'start' ? 0 : text.length;
  ta.setSelectionRange(pos, pos);
  shown();
  say(text || 'Message box empty.');
}

/** The messages on their way to a conversation, newest first: shown as being sent before the page hears them. */
const goingIn = (/** @type {string} */ threadId) =>
  [...outbox, ...sending]
    .filter((row) => row.threadId === threadId && !('line' in row && row.line) && row.text.trim())
    .map((row) => row.text)
    .reverse();
