// update_block’s refusal over an answer the agent hasn’t read (unreadAnswer, #123), and how much of it the refusal
// gives whole (CATCH_UP_CHARS, which a catch-up keeps to as well). Moved out of server/block-update.mjs.

import { heldBack } from './entry-held.mjs';
import { clipText } from './helpers.mjs';

export const CATCH_UP_CHARS = 16000;

/**
 * update_block’s refusal over an answer the agent hasn’t read: the answer stays on screen, and the reply carries the
 * whole answer and counts as reading it, so the agent can update once it has. If the answer still waits for the agent
 * (behind its turn, or in its inbox), it’s settled there, so it reaches the agent once, in this reply (#1810). If it no
 * longer waits (a stopped or failed turn, or a restart, dropped it), the reply is all that’s left of it.
 * @param {string} sessionId @param {string} threadId @param {any} it  the answered block item
 * @param {boolean} [outcome]  the update set outcome: it reports on an answer the agent can’t know yet
 */
export function unreadAnswer(apps, sessionId, threadId, it, outcome = false) {
  // A long send of the person’s review that isn’t all in yet (#2217): no part of it is given before the last, and the
  // review stays as it is, so the rest isn’t answering a revision the page never drew.
  if (sending(apps, sessionId, it))
    return {
      ok: false,
      message: `${outcome ? 'The outcome wasn’t recorded' : 'Nothing was changed'}: the person is still sending their review of ${it.block.id} in parts. It reaches you whole once the last part is in, or when they send or dismiss it again; then act on it.`,
    };
  const a = it.answer;
  const at = new Date(a.at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  // A review takes more than one send (#2215): the refusal gives every one still waiting, in the order sent.
  const sends = unreadSends(apps, sessionId, it);
  const n = sends.reduce((k, v) => k + (Array.isArray(v?.comments) ? v.comments.length : 0), 0);
  const full = JSON.stringify(sends.length > 1 ? sends : (a.values ?? {}));
  const what =
    a.action === 'dismiss'
      ? 'they dismissed it'
      : it.block.type === 'review'
        ? `${a.values?.verdict}${n ? `, ${n} comment${n === 1 ? '' : 's'}` : ''}`
        : `${a.action} ${clipText(full, 300)}`;
  const then = outcome ? 'then record the outcome' : 'then update';
  const said = `${outcome ? 'The outcome wasn’t recorded: you haven’t read the answer it reports on.' : 'The update wasn’t applied.'} The person answered revision ${a.revision ?? 1} of ${it.block.id} at ${at}: ${what}. Their answer stays on screen.`;
  // Only an answer the refusal can give whole is settled: past the cut, it still comes whole at the turn’s end. A host
  // turn’s update_block is queued, so its agent never reads this reply in the call (shared/remote-protocol-constants.mjs,
  // TOOL_ROUTES): its answer comes at the turn’s end too. So does a confirm’s, whose own turn is what lets the command it
  // shows run without a card (write-intent.mjs, requestOf).
  const settles = full.length <= CATCH_UP_CHARS && !apps.running.turnOf(sessionId)?.remote && it.block.type !== 'confirm' && !mixedHeld(apps, sessionId, it);
  const waited = stillWaits(apps, sessionId, it);
  if (waited && !settles) return { ok: false, message: `${said} It reaches you when this turn ends: read it, ${then}.` };
  if (waited) settleWaiting(apps, sessionId, it);
  apps.threads.patchItem(threadId, it.id, { answer: { ...a, read: true } });
  const why = waited ? 'It was waiting for this turn to end, and comes here instead' : 'It didn’t reach you in a turn';
  const whole =
    it.block.type !== 'review' && full.length <= 300 ? 'that’s the whole answer' : `here it is in full: ${a.action} ${clipText(full, CATCH_UP_CHARS)}`;
  return { ok: false, message: `${said} ${why}, so ${whole}. Read it, ${then}.` };
}

/**
 * An event that is the answer itself, not a correction of one of its comments the person sent since
 * (review-correct.mjs): that still comes, as the refusal gives only the answer (#1810). @param {any} e
 */
const isAnswer = (e) => Boolean(e) && e.action !== 'correct';
/** Every event a message carries: one turn takes the person’s sends on a block as one message (#2215). @param {any} m */
const eventsOf = (m) => [...(m?.earlier ?? []), ...(m?.event ? [m.event] : [])];
/** Whether a message carries an answer: in any of its events, or by its block alone when it names no event. @param {any} m */
const answer = (m) => eventsOf(m).length === 0 || eventsOf(m).some(isAnswer);
/**
 * Whether the refusal can settle a message: every event it carries is an answer, which the refusal gives. One that also
 * carries a correction comes at the turn’s end whole, so nothing in it is given twice or lost (#1810).
 * @param {any} m
 */
const answersOnly = (m) => eventsOf(m).every(isAnswer);

/**
 * The values of each answer the refusal gives: on a review, every send still waiting in the agent’s inbox, in the
 * order sent (#2215); else the answer on the block. @param {any} it  the answered block item
 */
function unreadSends(apps, sessionId, it) {
  if (it.block.type !== 'review') return [it.answer.values ?? {}];
  // Those held behind the live turn first, as one message when one turn took several (turn-batch.mjs, blockEvents).
  const held = (apps.running.turnOf(sessionId)?.pending ?? [])
    .filter((/** @type {any} */ p) => carriesAnswer(it)(p.message))
    .flatMap((p) => eventsOf(p.message));
  const sends = [...held, ...waitingEntries(apps, sessionId, it).map((e) => e.message?.event)].filter(isAnswer).map((e) => e.values);
  return sends.length ? sends : [it.answer.values ?? {}];
}
/** A message that carries the answer to this block. @param {any} it  the answered block item */
const carriesAnswer = (it) => (/** @type {any} */ m) => m?.blockItemId === it.id && answer(m);
/** Whether an entry is the answer to this block. @param {any} it  the answered block item */
const answersTo = (it) => (/** @type {any} */ e) => e.source === 'answer' && e.itemId === it.id && answer(e.message);
/**
 * Its answer’s entries waiting in the agent’s inbox (designs/rooms-at-scale.md, “What an entry is”), but for the parts of
 * a long send whose last isn’t in (heldBack): no turn and no refusal gives those.
 */
const waitingEntries = (apps, sessionId, it) => apps.delivery.waiting(sessionId).filter((e) => answersTo(it)(e) && !heldBack(apps.delivery, e));
/** Whether the person’s long send on a review is under way: a part of it waits for its last. @param {any} apps @param {string} sessionId @param {any} it */
const sending = (apps, sessionId, it) => apps.delivery.waiting(sessionId).some((e) => answersTo(it)(e) && heldBack(apps.delivery, e));

/**
 * Whether a message held behind the live turn carries the answer with something the refusal doesn’t give (a
 * correction), so the refusal can’t settle it: it comes whole at the turn’s end. @param {string} sessionId @param {any} it
 */
function mixedHeld(apps, sessionId, it) {
  return (apps.running.turnOf(sessionId)?.pending ?? []).some((/** @type {any} */ p) => carriesAnswer(it)(p.message) && !answersOnly(p.message));
}

/** Whether an answer to this block hasn’t been given to its agent yet, its turn turnId’s aside. @param {any} apps @param {any} it  the block item @param {string} [turnId] */
export const answerWaits = (apps, it, turnId) => apps.delivery.ungiven(it.sessionId, turnId).some(answersTo(it));

/**
 * Whether an unread answer still waits for the agent: its entry in the agent’s inbox, or a message holding its event
 * behind the live turn.
 * @param {string} sessionId @param {any} it  the answered block item
 */
function stillWaits(apps, sessionId, it) {
  const carries = carriesAnswer(it);
  const queued = (apps.running.turnOf(sessionId)?.pending ?? []).some((/** @type {any} */ p) => carries(p.message));
  return queued || waitingEntries(apps, sessionId, it).length > 0;
}

/**
 * Settles what still carries an unread answer to the agent, once update_block’s refusal has given it whole (#1810), so
 * no later turn gives it again: Turns takes its message out of the live turn’s queue, and its entries, waiting or taken
 * for that message’s turn, are delivered, as a turn’s end delivers what it took.
 * @param {string} sessionId @param {any} it  the answered block item
 */
function settleWaiting(apps, sessionId, it) {
  const entries = waitingEntries(apps, sessionId, it);
  // The entry a turn took for it, whose turn now never starts: left taken, a restart would give it again. A turn that
  // takes an answer takes only that block’s answers (Delivery.take, #2215), so all it took is theirs.
  for (const p of apps.turns.takeQueued(sessionId, carriesAnswer(it))) entries.push(...apps.delivery.takenBy(sessionId, p.message.turnId));
  if (entries.length) apps.delivery.deliveredNow(entries);
}
