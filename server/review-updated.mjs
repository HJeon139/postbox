// An author’s update of its review as update_block takes it (#2217): decided on its threads in the review’s turn
// (review-change.mjs), by review-update.mjs, and written as any block’s is (block-written.mjs).

import { validateBlock } from '../shared/catalog.mjs';
import { appCodeOf } from './apps.mjs';
import { actedBy, chainTo, reviewerRefused } from './block-changes.mjs';
import { unreadAnswer } from './block-unread.mjs';
import { planOf, written } from './block-written.mjs';
import { changeReview, stoppedSince } from './review-change.mjs';
import { addRequired } from './review-required.mjs';
import { unreadOn } from './review-status.mjs';
import { toldText } from './review-told.mjs';
import { reviewUpdate } from './review-update.mjs';
import { withWords } from './review-working.mjs';

/**
 * An author’s update of its review, in the review’s turn (review-change.mjs). A host’s turn may end while its queued
 * call is stored, and its agent heard “sent”, so only a turn stopped here refuses one.
 * @param {any} apps @param {string} sessionId @param {string} itemId @param {any} at  updateBlock’s, with where
 * @param {{ block: any, alone: boolean, entries: any[], wrong: any[], names: any, given: import('./review-files.mjs').GivenFiles, caller?: string | null }} sent
 *   block: the update, checked, without its entries; alone: it has nothing else; caller: the temporary agent that makes it
 *   as an agent that started it (#2417), whose session is sessionId and se, while turn is the temporary agent’s own
 * @returns {Promise<import('./block-update.mjs').Answer>}
 */
export function updateReview(apps, sessionId, itemId, at, { block, alone, entries, wrong, names, given, caller = null }) {
  const { where, se, turn, period = null } = at;
  const refuse = (/** @type {string} */ message) => ({ says: { ok: false, message } });
  const forStarter = caller !== null;
  // Who acts as the author is recorded on the review, each agent from the caller up to it, so a reviewer is never also
  // its author, nor through a helper it started (block-changes.mjs).
  const acting = () => (forStarter ? (chainTo(apps, caller, sessionId) ?? []).map((at) => at.personaId) : []);
  const may = (it = apps.store.pending.item(where, itemId)) => refusal(apps, { turn, period, se, caller, as: sessionId, it });
  const change = changeReview(apps, where, itemId, { names: entries.map((e) => e.id), may }, (it, rest) => {
    const refused = may(it);
    if (refused) return { says: refused };
    // The answer is its author’s to read: a temporary agent’s refusal leaves it waiting for its parent (#2417).
    if (it.answered && it.answer?.read === false) return { says: forStarter ? notReadYet(it) : unreadAnswer(apps, sessionId, where, it) };
    const list = addRequired(apps, se(), it, names);
    if (list.message) return refuse(`${list.message} The update wasn’t applied.`);
    const { threads: _t, ...asItIs } = it.block;
    // Files alone make a revision, which asks again, so like a whole update they drop the outcome of the last answer,
    // and the text before it, which is this one’s own; with nothing changed, keptReview keeps the stored one.
    const { outcome: _o, previous: _p, ...unanswered } = asItIs;
    const { block: next, told } = reviewUpdate({ it, rest }, block ?? (alone ? asItIs : unanswered), entries, unreadOn(apps, sessionId, it));
    const errors = keptErrors(apps, next);
    if (errors.length) return refuse(`The update wasn’t applied: ${errors.join(' ')}`);
    const code = next.format === 'app' ? appCodeOf(apps, next.appId) : null;
    const plan = planOf(apps, it, next, { given, required: list.required, alone });
    return {
      threads: next.threads ?? [],
      // Someone it names may have left meanwhile, or its app may have new code.
      still: () =>
        JSON.stringify(addRequired(apps, se(), it, names)) === JSON.stringify(list) && (next.format !== 'app' || appCodeOf(apps, next.appId) === code),
      ...(plan.revises ? { block: next } : {}),
      write(put) {
        const save = (/** @type {any} */ patch, /** @type {any} */ stub) =>
          put(
            forStarter ? { ...patch, actedBy: actedBy(it, acting()) } : patch,
            stub && ((/** @type {any} */ p, /** @type {any} */ beside) => apps.threads.bringForward(where, itemId, stub, p, beside)),
          );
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

/**
 * What a temporary agent’s update hears over an answer its parent hasn’t read. The refusal of the parent’s own update
 * gives the answer and counts as reading it (block-unread.mjs); this one gives nothing and changes nothing, so the answer
 * still reaches the parent, once, as it would have. @param {any} it  the review’s item
 */
const notReadYet = (it) => ({
  ok: false,
  message: `Nothing was changed: the person answered ${it.block.id}, and @${it.handle} hasn’t read it yet. It reaches @${it.handle}, whose review it is: say in your result what you’d change.`,
});

/**
 * Why an update can’t be written now, asked again as it’s written, or null. Its turn, or period, may end while it
 * waits to be stored. A temporary agent’s update is made as an agent that started it (#2417), which may leave meanwhile, or the
 * person may make the temporary agent, or one between, a room agent, so it no longer works for that agent; or the
 * review may come to have it, or one between, as a reviewer, which never acts as the review’s author.
 * @param {any} apps @param {{ turn: any, period?: any, se: () => any, caller: string | null, as: string, it: any }} o  as: the agent
 *   it’s made as; it: the review’s item
 */
function refusal(apps, { turn, period, se, caller, as, it }) {
  const stopped = stoppedSince(turn, period);
  if (stopped) return stopped;
  if (!se()) return { ok: false, message: AUTHOR_LEFT };
  if (caller === null) return null;
  const chain = chainTo(apps, caller, as);
  if (!chain) return { ok: false, message: NO_LONGER_FOR };
  const reviewer = it ? reviewerRefused(it, chain) : null;
  return reviewer ? { ok: false, message: reviewer } : null;
}

/** What an update hears whose review’s author left while it waited to be stored. */
const AUTHOR_LEFT = 'Nothing was changed: the agent that showed this review left the conversation while your update waited, so it can’t be updated.';
/** What a temporary agent’s update hears when the agent became a room agent while it waited to be stored. */
const NO_LONGER_FOR = 'Nothing was changed: you no longer work for the agent that showed this review, so you can’t update it.';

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
