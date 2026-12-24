// An author’s update of its review as update_block takes it (#2217): decided on its threads in the review’s turn
// (review-change.mjs), by review-update.mjs, and written as any block’s is (block-written.mjs).

import { validateBlock } from '../shared/catalog.mjs';
import { PERSON } from '../shared/review-comments.mjs';
import { appCodeOf } from './apps.mjs';
import { unreadAnswer } from './block-unread.mjs';
import { planOf, written } from './block-written.mjs';
import { changeReview, isStopped, TURN_STOPPED } from './review-change.mjs';
import { addRequired } from './review-required.mjs';
import { unreadOn } from './review-status.mjs';
import { toldText } from './review-told.mjs';
import { reviewUpdate } from './review-update.mjs';
import { withWords } from './review-working.mjs';

/**
 * An author’s update of its review, in the review’s turn (review-change.mjs). A host’s turn may end while its queued
 * call is stored, and its agent heard “sent”, so only a turn stopped here refuses one.
 * @param {any} apps @param {string} sessionId @param {string} itemId @param {any} at  updateBlock’s, with where
 * @param {{ block: any, alone: boolean, entries: any[], wrong: any[], names: any, given: import('./review-files.mjs').GivenFiles, forStarter?: boolean }} sent
 *   block: the update, checked, without its entries; alone: it has nothing else; forStarter: a temporary agent makes it as
 *   an agent that started it (#2417), whose session is sessionId and se, while turn is the temporary agent’s own
 * @returns {Promise<import('./block-update.mjs').Answer>}
 */
export function updateReview(apps, sessionId, itemId, at, { block, alone, entries, wrong, names, given, forStarter = false }) {
  const { where, se, turn } = at;
  const refuse = (/** @type {string} */ message) => ({ says: { ok: false, message } });
  // Its author may leave while the update waits to be stored: a temporary agent’s parent, whose update it makes (#2417).
  const may = () => {
    if (isStopped(turn)) return { ok: false, message: TURN_STOPPED };
    return se() ? null : { ok: false, message: AUTHOR_LEFT };
  };
  const change = changeReview(apps, where, itemId, { names: entries.map((e) => e.id), may }, (it, rest) => {
    const refused = may();
    if (refused) return { says: refused };
    if (it.answered && it.answer?.read === false) return { says: unreadAnswer(apps, sessionId, where, it) };
    const list = addRequired(apps, se(), it, names);
    if (list.message) return refuse(`${list.message} The update wasn’t applied.`);
    const { threads: _t, ...asItIs } = it.block;
    const { block: next, told } = reviewUpdate({ it, rest }, block ?? asItIs, entries, unreadOn(apps, sessionId, it));
    const errors = keptErrors(apps, next);
    if (errors.length) return refuse(`The update wasn’t applied: ${errors.join(' ')}`);
    const code = next.format === 'app' ? appCodeOf(apps, next.appId) : null;
    const made = planOf(apps, it, next, { given, required: list.required, alone });
    const plan = { ...made, ...personsFor(forStarter && made.revises, it) };
    return {
      threads: next.threads ?? [],
      // Someone it names may have left meanwhile, or its app may have new code.
      still: () =>
        JSON.stringify(addRequired(apps, se(), it, names)) === JSON.stringify(list) && (next.format !== 'app' || appCodeOf(apps, next.appId) === code),
      ...(plan.revises ? { block: next } : {}),
      write(put) {
        const save = (/** @type {any} */ patch, /** @type {any} */ stub) =>
          put(patch, stub && ((/** @type {any} */ p, /** @type {any} */ beside) => apps.threads.bringForward(where, itemId, stub, p, beside)));
        const { wrote, ...done } = written(apps, { ...at, save, ...(forStarter ? { turn: null } : {}) }, it, next, plan);
        if (!done.ok) return done;
        const { note, left } = toldText(told, wrong, wrote);
        const app = alone && it.block.format === 'app' && appCodeOf(apps, it.block.appId) !== it.appCode ? newCodeText(it) : '';
        return { ...done, message: `${done.message}${note}${app}${list.note ?? ''}`, ...(left || app ? { left: `${left}${app}`.trim() } : {}) };
      },
    };
  });
  return change.catch((e) => ({ ok: false, message: `${e.message} If it goes on, show your text in a new review block with show_block, and say why.` }));
}

/** What an update hears whose review’s author left while it waited to be stored. */
const AUTHOR_LEFT = 'Nothing was changed: the agent that showed this review left the conversation while your update waited, so it can’t be updated.';

/**
 * A review that names no reviewers waits on the person as a block of its author’s turn (#69): its need counts while that
 * turn is the last. A temporary agent’s revision comes in its own turn, which isn’t its parent’s, so stamped with it the
 * need counted for no one, and stamped with none it would ring only if the parent’s turn happened to match (#2417). So it
 * names the person, whom the review waited on already: their need is then raised as one that names its reviewers is
 * (card-needs.mjs, reviewNeed), whatever the parent is doing, read again from the item after a restart, and kept until
 * they answer rather than dropped when they move on. The list is fixed from then, as once the person has spoken.
 * An update in place asks nothing new, so it’s left as it is. @param {boolean} revisedForStarter @param {any} it  the review as it is
 */
const personsFor = (revisedForStarter, it) => (revisedForStarter && !it.required ? { required: [{ who: PERSON }] } : {});

/**
 * What an agent that changed only threads is told when its review isn’t on the app’s code as it is. An open review is,
 * since new code is its next revision (app-review.mjs), but not one that’s closed, or in another conversation than the
 * app, nor one from before its code was recorded (#2214), which may be. @param {any} it
 */
const newCodeText = (it) =>
  ` The app ${it.appCode === undefined ? 'may have' : 'has'} changed since revision ${it.revision ?? 1}: send the whole block to ask about it.`;

/** Why a review, as its update leaves it, can’t be written: the catalog’s reasons. @param {any} apps @param {any} block */
function keptErrors(apps, block) {
  const read = block.threads ? { ...block, threads: withWords(block.threads) } : block;
  const v = validateBlock(read, { imageOrigins: apps.config.imageOrigins });
  return v.ok ? [] : v.errors;
}
