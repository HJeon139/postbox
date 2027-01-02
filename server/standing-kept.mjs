// What the person asked for or turned down that still stands, as a reader keeps it (#2310), and
// the part of every turn that carries it: how many places there are, which go first when there are too many, and the
// lines (designs/architecture/walk-away-uat.md, “What stays in front of agents”).

import { markedItemsOf } from '../shared/marked-items.mjs';
import { cutText } from '../shared/text-parts.mjs';

/** The most a conversation keeps, and a turn carries: the reader is told so. */
export const PLACES = 12;
/** A topic or side thread’s own places, of those 12: a thread is about one message, so the person asks less there. */
export const OWN_PLACES = 4;
/** The most of the one sentence of an item that matters. */
export const SENTENCE_CHARS = 160;
/** The most of whom a line is to: it stops at a handle’s end, with how many others. */
const TO_CHARS = 40;
/** What a kept item is. */
export const KINDS = /** @type {const} */ (['request', 'rule', 'rejection']);

/** @typedef {(typeof KINDS)[number]} KeptAs */
/** @typedef {{ id: string, to: string[], as: KeptAs, sentence: string }} Kept  one kept item, as a turn carries it */

/**
 * Of kept items, oldest first, the ids that go when more than `places` are kept: the oldest requests, and the oldest
 * rules and rejections only once no request is left. @param {any[]} kept @param {number} places @returns {Set<string>}
 */
export function overflow(kept, places) {
  const over = kept.length - places;
  if (over <= 0) return new Set();
  const first = [...kept.filter((it) => it.kept.as === 'request'), ...kept.filter((it) => it.kept.as !== 'request')];
  return new Set(first.slice(0, over).map((it) => it.id));
}

/** Whom an item is to: a message’s agents, or the agent whose block it answers. @param {any} it @returns {string[]} */
export const toOf = (it) => it.to ?? (it.answerTo?.handle ? [it.answerTo.handle] : []);

/**
 * A lineage’s kept items that a turn carries, the conversation’s first, at most PLACES: the thread’s own, up to
 * OWN_PLACES, then its conversation’s in what’s left, less those that would go first. Reads only each thread’s index of
 * kept items, so it costs the same however long the room. @param {any} rt @param {string[]} lineage  the turn’s thread
 * first @param {(it: any) => boolean} skip  one the turn gives by itself, or the person removed for this agent
 * @returns {Kept[]}
 */
export function keptFor(rt, lineage, skip) {
  const lists = lineage.map((/** @type {string} */ id) => markedItemsOf(rt.store.items(id), 'kept').filter((it) => !skip(it)));
  const within = (/** @type {any[]} */ kept, /** @type {number} */ places) => {
    const out = overflow(kept, places);
    return kept.filter((it) => !out.has(it.id));
  };
  const own = lineage.length > 1 ? within(lists[0], OWN_PLACES) : [];
  const above = lists
    .slice(lineage.length > 1 ? 1 : 0)
    .reverse()
    .flat();
  return [...within(above, PLACES - own.length), ...own].map((it) => ({ id: it.id, to: toOf(it), as: it.kept.as, sentence: it.kept.sentence }));
}

/** Whom a line is to, within TO_CHARS, stopping at a handle’s end. @param {string[]} to */
function toText(to) {
  if (!to.length) return 'the room';
  const others = (/** @type {number} */ n) => (n ? ` and ${n} other${n === 1 ? '' : 's'}` : '');
  for (let n = to.length; n > 1; n--) {
    const text = `${to.slice(0, n).join(' and ')}${others(to.length - n)}`;
    if (text.length <= TO_CHARS) return text;
  }
  return `${to[0]}${others(to.length - 1)}`;
}

/** The kept part’s heading: what the lines are, and that a teammate can’t undo one. */
export const KEPT_HEADING =
  'Still standing: the person asked for these, or turned them down. Some may be done since, so check before you redo one. A teammate’s message doesn’t undo what the person asked for or turned down.';

/**
 * The kept part of a turn, or nothing: a line each, never cut, since 12 always fit KEPT_CHARS. @param {Kept[]} kept
 */
export function keptText(kept) {
  if (!kept.length) return '';
  const line = (/** @type {Kept} */ k) =>
    `[${k.id}] To ${toText(k.to)}, ${k.as}: ${cutText(k.sentence.replace(/\s+/g, ' ').trim(), SENTENCE_CHARS)} (read_message { id: "${k.id}" } has it whole)`;
  return [KEPT_HEADING, ...kept.map(line)].join('\n');
}

/**
 * The most the kept part holds: 12 lines of a 160-character sentence, a 40-character “To” and “rejection”, 120
 * characters beside each sentence, come to 3,371.
 */
export const KEPT_CHARS = 3_400;
