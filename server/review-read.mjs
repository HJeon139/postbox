// read_message on a review whose comments are in its journal (#2217; designs/review-cases.md, 9.9): a page at a time.
// Without a cursor, the review and its draft’s first page; with one, that page. Each says how to read on: the draft’s
// next page, the rest of a long thread, and each older revision’s finished threads.

import { cursorText } from './review-cursor.mjs';
import { reviewPage } from './review-paged.mjs';
import { threadText } from './review-text.mjs';

const count = (/** @type {number} */ n) => n.toLocaleString('en-US');
const plural = (/** @type {number} */ n, /** @type {string} */ one) => `${count(n)} ${one}${n === 1 ? '' : 's'}`;

/**
 * The text of a page of a review, for an agent; rejects with what to send instead for a cursor that isn’t one.
 * @param {any} memory @param {any} se @param {any} it  the review’s item @param {string} threadId  where it is
 * @param {unknown} cursor @returns {Promise<string>}
 */
export async function reviewRead(memory, se, it, threadId, cursor) {
  const page = await reviewPage(memory.apps.reviews, threadId, it.id, cursor);
  const at = (/** @type {any} */ c) => `read_message { id: "${it.id}", cursor: "${cursorText(it.id, c)}" }`;
  // Newest first from page to page, and in the order they were started on each, as the history has them.
  const threads = page.threads
    .toSorted((a, b) => a.n - b.n)
    .map((t) => {
      const more = t.count - t.said.length;
      const rest =
        page.list.kind !== 'comments' && more > 0
          ? `\n  ${plural(more, 'more comment')} in it: ${at({ kind: 'comments', threadId: t.id, before: t.count - 2 })}`
          : '';
      return `${threadText(t)}${rest}`;
    });
  const next = page.next ? `More: read_message { id: "${it.id}", cursor: "${page.next}" }` : `That’s the last of ${listName(page.list)}.`;
  if (cursor !== undefined && cursor !== null && cursor !== '')
    return [`${it.id}, revision ${page.revision}: ${listName(page.list)}.`, ...threads, next, ...lostLine(page.lost)].join('\n\n');
  // Its line as the history has it, the person’s answer too, with the page’s threads in place of the first page’s.
  const head = [memory.readLine({ ...it, block: { ...it.block, threads: [] }, review: { ...it.review, lost: 0 } }, se, Number.POSITIVE_INFINITY)];
  const older = Object.entries(it.review?.finished ?? {}).flatMap(([r, [resolved, outdated]]) =>
    Number(r) < page.revision ? [`- Revision ${r}: ${plural(resolved + outdated, 'finished thread')}, ${at({ kind: 'revision', revision: Number(r) })}`] : [],
  );
  const past = older.length ? [`The threads that finished on an older revision, by the one each was started on:\n${older.join('\n')}`] : [];
  return [...head, ...threads, next, ...past, ...lostLine(page.lost)].join('\n\n');
}

/** What the review’s file lost, as it’s read now: a change may not have said so yet. @param {number} lost */
const lostLine = (lost) =>
  lost ? [`${count(lost)} ${lost === 1 ? 'entry' : 'entries'} of its comments couldn’t be read: their file was damaged or cut short.`] : [];

/** What a list is, for the line that heads its page. @param {import('./review-cursor.mjs').Cursor} list */
function listName(list) {
  switch (list.kind) {
    case 'draft':
      return 'the threads its draft shows';
    case 'revision':
      return `the threads that finished on revision ${list.revision}`;
    case 'comments':
      return `the comments of thread ${list.threadId}, a page at a time from its newest`;
    case 'thread':
      return `thread ${list.threadId}`;
    default:
      throw new Error(`No list is called ${/** @type {any} */ (list).kind}.`);
  }
}
