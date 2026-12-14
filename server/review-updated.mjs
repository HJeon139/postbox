// An author’s update of its review as update_block takes it (#2217): decided on its threads in the review’s turn
// (review-change.mjs), by review-update.mjs, and written as any block’s is (block-written.mjs).

import { validateBlock } from '../shared/catalog.mjs';
import { appCodeOf } from './apps.mjs';
import { unreadAnswer } from './block-unread.mjs';
import { planOf, written } from './block-written.mjs';
import { changeReview, TURN_STOPPED } from './review-change.mjs';
import { addRequired } from './review-required.mjs';
import { unreadOn } from './review-status.mjs';
import { toldText } from './review-told.mjs';
import { reviewUpdate } from './review-update.mjs';
import { withWords } from './review-working.mjs';

/**
 * An author’s update of its review, in the review’s turn (review-change.mjs). A host’s turn may end while its queued
 * call is stored, and its agent heard “sent”, so only a turn stopped here refuses one.
 * @param {any} apps @param {string} sessionId @param {string} itemId @param {any} at  updateBlock’s, with where
 * @param {{ block: any, alone: boolean, entries: any[], wrong: any[], names: any, given: import('./review-files.mjs').GivenFiles }} sent
 *   block: the update, checked, without its entries; alone: it has nothing else
 * @returns {Promise<import('./block-update.mjs').Answer>}
 */
export function updateReview(apps, sessionId, itemId, at, { block, alone, entries, wrong, names, given }) {
  const { where, se, turn } = at;
  const refuse = (/** @type {string} */ message) => ({ says: { ok: false, message } });
  const may = () => (turn?.abort?.signal.aborted && !turn.remote ? { ok: false, message: TURN_STOPPED } : null);
  const change = changeReview(apps, where, itemId, { names: entries.map((e) => e.id), may }, (it, rest) => {
    if (it.answered && it.answer?.read === false) return { says: unreadAnswer(apps, sessionId, where, it) };
    const list = addRequired(apps, se(), it, names);
    if (list.message) return refuse(`${list.message} The update wasn’t applied.`);
    const { threads: _t, ...asItIs } = it.block;
    const { block: next, told } = reviewUpdate({ it, rest }, block ?? asItIs, entries, unreadOn(apps, sessionId, it));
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
          put(patch, stub && ((/** @type {any} */ p, /** @type {any} */ beside) => apps.threads.bringForward(where, itemId, stub, p, beside)));
        const { wrote, ...done } = written(apps, { ...at, save }, it, next, plan);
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
