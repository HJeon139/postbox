// A change of a review: its rule, on the threads it works on, in the review’s turn (designs/architecture/review-move.md,
// “A change”). Every act on a review’s comments goes through here: an author’s update, another agent’s review, and the
// person’s answer, correction, and resolve or reopen. The rule may run twice, so it changes nothing: what it decides is
// written by its write(), in the one tick that makes the event.

import { folded } from '../shared/review-states.mjs';
import { PERIOD_ENDED } from './background-period.mjs';
import { httpError } from './helpers.mjs';
import { keptLine } from './review-moves.mjs';
import { forgetAhead, keepTextAhead } from './review-revisions.mjs';
import { AGAIN } from './review-store.mjs';
import { linesBetween, restOf, workingThreads } from './review-working.mjs';

/** What a call hears whose turn was stopped while its review was being stored. */
export const TURN_STOPPED = 'Nothing was changed: the person stopped this turn.';
/** Whether a turn was stopped, so that nothing it sent may land. A host’s call is let in: its agent heard “sent”. @param {any} turn */
export const isStopped = (turn) => Boolean(turn?.abort?.signal.aborted && !turn.remote);

/**
 * What a call that waited hears if what sent it ended meanwhile, or null: its turn, stopped, or between turns its
 * background period, which the next turn settled or the process’s retiring or exit ended (background-period.mjs).
 * @param {any} turn @param {any} [period]
 */
export function stoppedSince(turn, period = null) {
  if (isStopped(turn)) return { ok: false, message: TURN_STOPPED };
  return period?.abort.signal.aborted ? { ok: false, message: PERIOD_ENDED } : null;
}

/**
 * What a rule decides: what to answer with nothing written (says), or the threads as they’d be, with write(), which
 * makes the event through put and gives the answer. block: the review as a new revision has it, or none. still: whether
 * what the rule read besides the review is as it was, such as who is in the conversation; if not, it’s decided again.
 * person: the person whose send the change is, who started the threads it starts in their name (#2217). synced: heard
 * only once the event log holds it (#2602).
 * @typedef {{ says: any } | { threads: any[], block?: any, still?: () => boolean, write: (put: Put) => any, person?: string | null, synced?: boolean }} Did
 */
/**
 * Writes a patch of the review’s item, as the rule has it, threads and all, in the one event of the change. how: what
 * makes that event, when it isn’t a patch.
 * @typedef {(patch: Record<string, any>, how?: (patch: Record<string, any>, beside: Record<string, any>) => any) => any} Put
 */

/**
 * @template T
 * @param {{ reviews: import('./review-store.mjs').ReviewStore, store: any, threads: any }} apps @param {string} where  the thread it’s in @param {string} itemId
 * @param {{ names: string[], may?: () => T | null }} of  names: the threads the change names, which the rule gets with their
 *   words; may: an answer that refuses it, asked again as it’s written, since whoever sent it may have been stopped meanwhile
 * @param {(it: any, rest: import('./review-working.mjs').Rest) => Did} rule  it: the review’s item, with the threads the rule works on
 * @returns {Promise<T>}
 */
export async function changeReview(apps, where, itemId, { names, may = () => null }, rule) {
  /** @type {any} */
  let answer;
  /** @type {(string | null)[]} */
  const ahead = [];
  const changed = apps.reviews.change(where, itemId, async ({ index, item, words, keptSince }) => {
    const revision = item.revision ?? 1;
    const { content } = item.block;
    const before = await workingThreads(index, names, { revision, content, keptSince }, words);
    const it = { ...item, block: { ...item.block, ...(before.length || item.block.threads ? { threads: before } : {}) } };
    const did = rule(it, restOf(index, item.block.format === 'app'));
    if ('says' in did) {
      answer = did.says;
      return null;
    }
    const { threads, block, still = () => true, write, person = null, synced = false } = did;
    // The text a revision replaces is on the disk before the tick that names it, which then waits on no sync (#2602).
    if (block) ahead.push(await keepTextAhead(apps.store, where, item));
    const lines = [
      ...(block ? [keptLine(revision + 1, content, block.content)] : []),
      ...linesBetween(before, threads, { revision: revision + (block ? 1 : 0), content: (block ?? item.block).content }, person),
    ];
    // A review with no thread has nothing to move: it stays inline until one starts. The rule gets no finished one it
    // didn’t name, so the index says whether there is any.
    const inline = !item.review && !index.threads.size && !threads.length;
    return {
      lines: inline ? [] : lines,
      revision: revision + (block ? 1 : 0),
      synced,
      write(named) {
        const refused = may();
        if (refused) {
          answer = refused;
          return false;
        }
        if (!still()) return AGAIN;
        let wrote = false;
        // What the rule’s write reads of the review is as the change leaves it.
        if (named.review) it.review = named.review;
        answer = write((patch, how = (p, beside) => apps.threads.patchItem(where, itemId, p, beside)) => {
          wrote = true;
          const now = apps.store.pending.item(where, itemId);
          const moved = named.review || now.review;
          return how(
            moved ? movedPatch(patch, it, now, { ...named, isOpen: (id) => index.open.has(id) }) : patch,
            named.journal ? { journal: named.journal } : {},
          );
        });
        return wrote;
      },
    };
  });
  // A text no revision named, since the change was refused, stopped or decided nothing, isn’t noted past it.
  await changed.finally(() => forgetAhead(ahead));
  return answer;
}

/**
 * changeReview for the person, whose page says why a change wasn’t stored. @template T
 * @param {any} apps @param {string} where @param {string} itemId @param {string[]} names
 * @param {(it: any, rest: import('./review-working.mjs').Rest) => Did} rule
 * @param {() => T | null} [may]  an answer that refuses it as it’s written: the stand-in’s, whose person may come back (#2590)
 * @returns {Promise<T>}
 */
export const changeByPerson = (apps, where, itemId, names, rule, may = () => null) =>
  changeReview(apps, where, itemId, { names, may }, rule).catch((e) => {
    throw e.status ? e : httpError(503, e.message);
  });

/**
 * A patch of a review whose threads are in its journal: without them, and with what the journal says now, if the change
 * wrote there. What a rule read of an inline one’s old answer comes with the move.
 * @param {Record<string, any>} patch @param {any} it  as the rule had it @param {any} now  the item as it is @param {{ review?: any, isOpen: (threadId: string) => boolean }} named
 */
export function movedPatch(patch, it, now, { review, isOpen }) {
  const { threads: _t, ...block } = patch.block ?? it.block;
  const { threads: had, ...was } = now.block;
  const past = patch.past ?? it.past;
  const reviews = patch.reviews ?? it.reviews;
  const changed = had !== undefined || JSON.stringify(block) !== JSON.stringify(was);
  const filed = past?.some((/** @type {any} */ p) => p.threads);
  const { block: _b, ...rest } = patch;
  return {
    ...rest,
    ...(changed ? { block } : {}),
    ...(filed ? { past: past.map((/** @type {any} */ { threads: _f, ...p }) => p) } : {}),
    ...(reviews === now.reviews ? {} : { reviews: folded(reviews, isOpen, patch.revision ?? now.revision ?? 1) }),
    ...(review ? { review } : {}),
  };
}
