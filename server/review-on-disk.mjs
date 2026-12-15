// What the reviews in the state say their files on disk are, for a reader that has to know it read them whole (the blob
// folder’s recount, server/file-recount.mjs, #2230): a comments’ journal by its lines (server/review-journal.mjs), an
// older text (server/review-revisions.mjs) and a copy (server/review-copies.mjs) by its hash.

import { reviewFolder } from './review-folders.mjs';
import { readJournal } from './review-journal.mjs';

/** Each review in the state, with its conversation’s id. @param {any} state @returns {Generator<[threadId: string, item: any]>} */
function* reviews(state) {
  for (const [threadId, items] of Object.entries(state.items)) for (const item of items) if (item.review || item.past || item.files) yield [threadId, item];
}

/**
 * The path and hash of each older text and copy the reviews name. A text has to be there: its item says it was kept. A
 * copy may be lost, which a review shows as a file it can’t open.
 * @param {any} store @returns {Generator<{ path: string, sha256: string, mayBeGone: boolean }>}
 */
export function* hashedFiles(store) {
  for (const [threadId, { id, past = [], files = [], pastFiles = [] }] of reviews(store.state)) {
    const texts = reviewFolder(store, threadId, `${id}.texts`);
    const copies = reviewFolder(store, threadId, `${id}.files`);
    if (texts) for (const p of past) if (p.sha256) yield { path: `${texts}/${p.revision}`, sha256: p.sha256, mayBeGone: false };
    if (copies) for (const f of [...files, ...pastFiles]) if (f.copy) yield { path: `${copies}/${f.copy}`, sha256: f.sha256, mayBeGone: true };
  }
}

/** Throws at the first journal that doesn’t have every line its review’s item says it has. @param {any} store */
export async function wholeJournals(store) {
  for (const [threadId, { id, review }] of reviews(store.state)) {
    if (!review) continue;
    const path = reviewFolder(store, threadId, `${id}.jsonl`);
    let lines = 0;
    if (path) await readJournal(store.io, path, review.size, () => void lines++);
    if (lines !== review.lines) throw new Error(`a review’s comments are damaged: ${path ?? id} has ${lines} of its ${review.lines} lines`);
  }
}
