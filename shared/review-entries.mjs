// An author’s update of a review sends what changes in its threads (#2217, designs/architecture/review-updates.md): each
// entry of `threads` is a change to one thread, or a new comment. This is an entry’s shape, for Postbox
// (server/block-update.mjs), for a host’s shim and daemon (block-updates.mjs), and for the schema the model reads
// (block-json-schema.mjs), so none of them can read one differently. What an entry does is server/review-entries.mjs’s.
// Pure and node-free, as a host’s shim needs.

import { REVIEW_THREADS_MAX } from './limits.mjs';
import { ADDRESSED, ANCHOR, COMMENT_MAX, OUTDATED } from './review-comments.mjs';
import { REGION } from './review-regions.mjs';
import { id, list, obj, oneOf, str } from './schema.mjs';

/** The most comments one entry carries: a thread sent back whole, with some to spare. */
const ENTRY_COMMENTS = 100;
/** The most left-out entries an answer says one by one; the rest are counted. */
const SAID = 5;
const anything = () => {};

/**
 * One entry. A thread sent back as it was read is one too, so it takes what a stored thread has: edited and outdated
 * are Postbox’s to say, and nothing here reads them.
 */
export const ENTRY = obj(
  {
    id: id(),
    threadId: id(),
    ...ANCHOR,
    anchor: str({ min: 1, max: 80 }),
    region: REGION,
    status: oneOf('open', ADDRESSED, 'resolved', OUTDATED),
    outdated: anything,
    comments: list(obj({ author: str(), text: str({ min: 1, max: COMMENT_MAX }), edited: anything }, ['text']), { max: ENTRY_COMMENTS }),
  },
  ['id'],
);

/**
 * An entry, its shape checked. status is what it asks for, so never “outdated”, which only Postbox sets; blank, that it
 * has neither a status nor a comment; place, its line, quote, part or region, if it gives one.
 * @typedef {{ name: string, id: string, status?: string, blank: boolean, comments: { author?: string, text: string }[], place: Record<string, any> }} Entry
 * @typedef {{ name?: string, why: string }} Wrong  name: the entry’s id, or its place in the list; none for the whole list
 */

/**
 * The entries whose shape is right, in the order sent, and why each other one isn’t.
 * @param {unknown} threads  an update’s, as the agent sent it @returns {{ entries: Entry[], wrong: Wrong[] }}
 */
export function checkedEntries(threads) {
  if (threads === undefined) return { entries: [], wrong: [] };
  if (!Array.isArray(threads) || threads.length > REVIEW_THREADS_MAX)
    return { entries: [], wrong: [{ why: `threads is a list of up to ${REVIEW_THREADS_MAX.toLocaleString('en-US')} changes.` }] };
  /** @type {Entry[]} */
  const entries = [];
  /** @type {Wrong[]} */
  const wrong = [];
  for (const [i, given] of threads.entries()) {
    const sent = withoutNulls(given);
    const own = sent?.id ?? sent?.threadId;
    const name = typeof own === 'string' && own.length <= 64 ? own : `threads[${i}]`;
    const why = entryError(sent, own);
    if (why) wrong.push({ name, why });
    else entries.push(entryOf(sent, name));
  }
  return { entries, wrong };
}

/** An entry without its fields sent as null, which some models send for one they leave out, its comments’ too. @param {any} sent @returns {any} */
function withoutNulls(sent) {
  if (sent === null || typeof sent !== 'object') return sent;
  if (Array.isArray(sent)) return sent;
  const given = Object.fromEntries(Object.entries(sent).filter(([, v]) => v !== null));
  return Array.isArray(given.comments) ? { ...given, comments: given.comments.map(withoutNulls) } : given;
}

/** @param {any} sent @param {unknown} own  its id, under either name @returns {string | undefined} */
function entryError(sent, own) {
  const isObject = sent !== null && typeof sent === 'object' && !Array.isArray(sent);
  if (isObject && own === undefined) return 'it has no id.';
  if (isObject && sent.id !== undefined && sent.threadId !== undefined && sent.id !== sent.threadId) return 'its id and its threadId differ.';
  /** @type {string[]} */
  const errs = [];
  ENTRY(isObject ? { ...sent, id: own } : sent, 'entry', errs);
  const blank = errs.length || !isObject ? -1 : (sent.comments ?? []).findIndex((/** @type {any} */ c) => !c.text.trim());
  if (blank >= 0) return `comments[${blank}].text is empty.`;
  return errs[0]?.replace(/^entry\./, '').replace(/^entry /, 'it ');
}

/** @param {any} sent @param {string} name @returns {Entry} */
function entryOf(sent, name) {
  const { id: _i, threadId: _t, status, comments = [], outdated: _o, ...place } = sent;
  return {
    name,
    id: name,
    ...(status && status !== OUTDATED ? { status } : {}),
    blank: status === undefined && !comments.length,
    comments: comments.map((/** @type {any} */ c) => ({ text: c.text, ...(c.author === undefined ? {} : { author: c.author }) })),
    place,
  };
}

/**
 * What an agent reads of entries left out: “critic-1 was left out: …”, and past SAID, how many more.
 * @param {Wrong[]} left
 */
export function leftOutText(left) {
  const said = left.slice(0, SAID).map(({ name, why }) => (name === undefined ? `No comments were applied: ${why}` : `${name} was left out: ${why}`));
  const more = left.length - said.length;
  return [...said, ...(more ? [`${more} more ${more === 1 ? 'was' : 'were'} left out.`] : [])].join(' ');
}
