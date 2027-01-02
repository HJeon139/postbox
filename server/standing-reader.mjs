// The standing-ask reader (#2310; designs/architecture/walk-away-uat.md, “What stays in front of agents”): after the
// person speaks, one call of a low-cost model reads their new words and marks what still stands of what they asked for
// or turned down, as a `kept` field on their item, which every turn carries (server/standing-kept.mjs). A call that
// fails leaves the kept set and the thread’s cursor as they were.

import { randomBytes } from 'node:crypto';
import { markedBelow } from '../shared/marked-items.mjs';
import { answerIn, keptAfter, typedOf } from './standing-answer.mjs';
import { OWN_PLACES, PLACES } from './standing-kept.mjs';
import { readerOf } from './standing-model.mjs';
import { answeredIn, readerPrompt, toRead } from './standing-prompt.mjs';
import { newId } from './store.mjs';

/** @typedef {(prompt: string) => Promise<{ text?: string, costUsd?: number | null } | null>} Reader */

/** The most kept items a call reads: far more than any thread keeps. */
const KEPT_READ = 64;

/** A thread’s places: a conversation’s 12, or a topic or side thread’s own 4. @param {any} t */
export const placesOf = (t) => (t?.parentId ? OWN_PLACES : PLACES);

/**
 * Reads the person’s new words in a thread once, and applies what holds of the answer. Resolves to what it read:
 * `more` when words are left for another call, `failed` when the call gave no answer.
 * @param {any} rt @param {string} threadId @returns {Promise<{ read: number, more: boolean, failed?: boolean }>}
 */
export async function readStanding(rt, threadId) {
  const t = rt.store.state.threads[threadId];
  const list = rt.store.items(threadId);
  const { pieces, more } = toRead(list, t?.standingCursor);
  // The model is found only once there are words to read: finding it asks the harness what it lists.
  const reader = t && pieces.length ? await readerOf(rt, threadId) : null;
  if (!t || !pieces.length || !reader) return { read: 0, more: false };
  // Its places, from the index: a set past them, from before a restart, is trimmed by this call’s answer.
  const keptNow = markedBelow(list, 'kept', list.length, 0, KEPT_READ)
    .at.reverse()
    .map((p) => ({ it: list[p], p }));
  const places = placesOf(t);
  const epoch = rt.store.epoch;
  /** @type {Awaited<ReturnType<Reader>>} */
  let r = null;
  try {
    r = await reader(
      readerPrompt(
        randomBytes(6).toString('hex'),
        pieces,
        answeredIn(list, pieces[0]),
        keptNow.map((k) => k.it),
        places,
      ),
    );
  } catch {
    r = null; // A call that throws is an outage: the next of the person’s words reads again.
  }
  if (!rt.store.writable || rt.store.epoch !== epoch) return { read: 0, more: false, failed: true };
  costOf(rt, threadId, r?.costUsd);
  const answer = answerIn(r?.text);
  if (!answer) return { read: 0, more: false, failed: true };
  const typed = (/** @type {any} */ it) => typedOf(it, it.blockItemId ? rt.store.item(threadId, it.blockItemId) : null);
  const shown = new Map([...keptNow, ...pieces].map((x) => [x.it.id, { it: x.it, p: x.p, typed: typed(x.it) }]));
  const said = pieces.map((x) => ({ text: x.text, typed: typed(x.it) }));
  const after = keptAfter(answer, { shown, kept: keptNow, said, places });
  for (const { it } of keptNow) if (!after.has(it.id)) rt.threads.patchItem(threadId, it.id, { kept: null });
  for (const [id, k] of after) {
    const was = shown.get(id)?.it.kept;
    if (was?.as !== k.as || was?.sentence !== k.sentence) rt.threads.patchItem(threadId, id, { kept: { as: k.as, sentence: k.sentence } });
  }
  // Only once its answer is saved does the cursor move past what the call read.
  const last = /** @type {import('./standing-prompt.mjs').Piece} */ (pieces.at(-1));
  rt.threads.patch(threadId, { standingCursor: { itemId: last.it.id, p: last.p, upTo: last.to } });
  return { read: pieces.length, more };
}

/**
 * The call’s cost, on an entry of its own on the conversation’s work ledger: the person’s words have no turn to put
 * it on. @param {any} rt @param {string} threadId @param {unknown} costUsd
 */
function costOf(rt, threadId, costUsd) {
  if (typeof costUsd !== 'number') return;
  rt.ledger.add(rt.ledger.convOf(threadId), { kind: 'reader', id: newId('wr'), threadId, costUsd, at: Date.now() });
}
