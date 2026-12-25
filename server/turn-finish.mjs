// A turn's end: what it leaves on its replies and the session, and a failed reply with its Retry. Each other
// concern's step listens to the signals it raises, in order (designs/architecture/services.md, “The end of a turn”;
// server/turn-end-listeners.mjs, then server/inbox-listeners.mjs). Moved from server/runtime.mjs (#1236). Named for
// finishing a turn: turn-end-work.mjs is only its work ledger's end.

import { whileRunning } from './adapters/exit-how.mjs';
import { failsToParent } from './child-waits.mjs';
import { emptyReply, endedQuietly, endedWithoutReply, tellSenders } from './empty-reply.mjs';
import { failureClass } from './harness-failure.mjs';
import { liveEnd, storedStep } from './live-buffer.mjs';
import { modelStopMessage } from './model-stop-message.mjs';
import { keepCut } from './quota-again.mjs';
import { tellOut } from './quota-teammates.mjs';
import { picturesSettled } from './review-picture-asks.mjs';
import { gated, neverReached, takenBack } from './store-outage.mjs';
import { heldBy } from './turn-held.mjs';
import { askedOf, replyMarks } from './turn-marks.mjs';
import { outOfQuota, quotaBack } from './turn-quota.mjs';
import { foldSteps, settleSubagentSteps } from './turn-steps.mjs';
import { afterTransient, autoRetryEnds, forgetWait, transientMarks, transientRetry, transientSession } from './turn-transient.mjs';
import { wakeRetry } from './wake-retry.mjs';
import { ownWake } from './worked-past.mjs';

/**
 * A turn ended, with err when it failed or was stopped: it leaves the running turns, its replies and the session show
 * how it ended, and what waited for it goes next.
 * @param {any} rt  the runtime @param {any} turn @param {any} err
 */
export function endTurn(rt, turn, err) {
  if (turn.closed) return;
  turn.closed = true;
  // Raised while it still counts as running: its permission waits expire then.
  rt.bus.emit('turn.ending', { turn });
  // Its last commit point: the steps changed since the last are stored, before they fold (live-buffer.mjs).
  liveEnd(rt, turn);
  rt.running.end(turn.sessionId);
  settleSubagentSteps(rt, turn);
  // Its steps fold to what its record keeps: the live view's detail goes with the turn (turn-steps.mjs).
  if (turn.first) foldSteps(rt, turn.threadId, turn.first);
  // How a remote turn ended on its host decides what the person sees: Sign-in needed and Interrupted say so (#120).
  if (turn.remote) err = rt.remote.ended(turn, err);
  rt.bus.emit('turn.settled', { turn, err });
  // The turn’s own lines in an attached session’s transcript aren’t terminal activity.
  rt.mirrors.get(turn.sessionId)?.tail.skipToEnd();
  // Pending: the session as held writes leave it decides the end's writes, its need and state among them (#623).
  const se = rt.store.pending.session(turn.sessionId) ?? rt.s.sessions[turn.sessionId];
  if (!se) return;
  const items = rt.store.pending.items(turn.threadId);
  // The backend failed it before it reached the agent (store-outage.mjs, neverReached), decided from the backend’s own
  // error: one that ended with no reply ran, and its agent had what it took (#1171, #1904).
  const neverRan = Boolean(err) && neverReached(rt, turn, err);
  // It reached its agent: the review pictures it carried are no longer pending, unless its host turn may still be
  // attached, whose attached turn settles them (review-picture-asks.mjs, picturesSettled, #2581).
  if (!neverRan) gated(rt, () => picturesSettled(rt, se.id, turn));
  // A turn that ends with no reply is never posted as an empty message (#485, empty-reply.mjs): it fails, saying so.
  if (!err && endedWithoutReply(turn, items)) err = emptyReply(rt, se, turn);
  // One only agents’ mentions woke that did nothing ends quietly, and its senders hear so at their next turn (#2531).
  else if (!err && endedQuietly(turn)) tellSenders(rt, se, turn);
  // How it ended, for the entries its replies’ mentions make as they settle (mention-entries.mjs).
  turn.endErr = err;
  settleReplies(rt, turn, err);
  rt.bus.emit('turn.replied', { turn, se, items, err });
  if (err && err.name !== 'AbortError') {
    // Only a turn that never reached the agent, as near as Postbox can tell, gives back what it took (#1171, #1904).
    if (neverRan) takenBack(rt, se.id, turn);
    endFailed(rt, se, turn, err);
    return;
  }
  if (!err) quotaBack(rt, se);
  // A turn that didn’t fail ends the count of tries in a row for a provider’s failure (turn-transient.mjs).
  autoRetryEnds(rt, se);
  // The listeners share what the person needs (open, viewing, topic): Asks’ listener (N) writes it, and those after it read it.
  rt.bus.emit('turn.ended', { turn, se, items, open: [], viewing: false, topic: null });
}

/**
 * The turn's replies show how it ended: its open part and any other still streaming are done or failed, and a turn
 * that went well marks its checkpoint. @param {any} rt @param {any} turn @param {any} err
 */
function settleReplies(rt, turn, err) {
  const own = rt.store.pending.turnItems(turn.threadId, turn.id);
  // The open segment by its id, even while held behind a commit; then any other still streaming in the visible state.
  if (turn.openSegment) rt.threads.patchItem(turn.threadId, turn.openSegment, { status: err ? 'failed' : 'done' });
  for (const it of own)
    if (it.kind === 'agent' && it.status === 'streaming' && it.id !== turn.openSegment)
      rt.threads.patchItem(turn.threadId, it.id, { status: err ? 'failed' : 'done' });
  turn.openSegment = null;
  if (turn.checkpoint && !err)
    for (const it of own) if (it.kind === 'agent' || it.kind === 'block') rt.threads.patchItem(turn.threadId, it.id, { checkpoint: turn.checkpoint });
}

/**
 * The session failed, and needs the person, who hears it at once. Out of quota, it doesn’t need them, who can’t act on
 * it before the reset (#442): its row says so, its reply without an alert, and the backend’s one notice. Failed for its
 * provider (#1713), it doesn’t either while it tries again on its own, as the person could do no more than Retry. Once
 * its tries run out it needs them as any failed turn does, the owner’s decision, as nothing else starts it again; the
 * agents waiting on it hear so too (turn-transient.mjs). A scheduled wake’s turn the network took, whose schedule goes
 * again on its own, doesn’t need them either: its row says when it retries (wake-retry.mjs). Once its retries run out,
 * or for any other failure, it needs them as any failed turn does.
 * @param {any} rt @param {any} se @param {any} turn
 * @param {{ target: string, message: string, failure: any, transient: any, wake: { scheduleId: string, at: number } | null }} why
 */
function markFailed(rt, se, turn, { target, message, failure, transient, wake }) {
  const quota = failure?.kind === 'quota' ? outOfQuota(rt, se, failure.until, turn.threadId) : null;
  // Only a provider’s failure with tries left waits to try again, and then a new wait of its own. Any failure ends the
  // wait before it, and clears that reply’s note: the agent needs the person, or waits for its quota (#1713).
  const waits = transient && transient.at !== null;
  forgetWait(rt, se.id);
  /** @type {Record<string, any>} */
  let need = { needs: { kind: 'failed', itemId: target, text: message, ...rt.sessions.awayFrom(se, turn.threadId) } };
  // A turn Claude Code started itself (a job’s end, a Monitor event): the person didn’t ask for it and can’t retry it,
  // so it raises no need and no alert, and the agent isn’t held as failed: its reply shows the failure (#2188; AGENTS.md,
  // “No unactionable alarms”).
  const cli = turn.kind === 'cli';
  // Where the failure needs no one, what waited until answered still does (#2221).
  const needs = cli || quota || waits || wake ? rt.turnService.asks.lastingNeed(se) : null;
  if (cli) need = { needs };
  else if (quota) need = { quota, needs };
  else if (waits) need = { ...transientSession(transient, turn.threadId, target), needs };
  else if (wake) need = { needs, wakeRetry: wake, currentStep: 'Retrying' };
  rt.sessions.update(se.id, {
    state: cli ? rt.turnService.asks.stateFor(needs) : 'failed',
    currentStep: 'Failed',
    wakeRetry: null,
    ...need,
    sideTurn: null,
    subagents: [],
    finishedAt: Date.now(),
    stopAsk: null,
  });
  if (quota) {
    rt.threads.patchItem(turn.threadId, target, { outOfQuota: true });
    keepCut(rt, turn, target);
    tellOut(rt, se, turn, quota);
  } else if (transient) afterTransient(rt, se, turn, transient, target);
  // A temporary agent that closes for it needs no one either: its parent hears why (child-waits.mjs; #2548).
  if (!quota && !waits && !wake && !cli && !failsToParent(rt, se.id)) rt.threads.notify('blocking', se, `@${se.handle}’s reply failed`, message, turn.threadId);
}

/**
 * The reply a failed turn that posted none ends as. A turn that only thought posted none (turn-context.mjs, #2531), so
 * its thoughts go in this one, folded as a reply’s steps are at its end. @param {any} rt @param {any} se @param {any} turn
 */
function failedReply(rt, se, turn) {
  const steps = (turn.steps ?? []).map(storedStep);
  const { id } = rt.threads.addItem(turn.threadId, {
    kind: 'agent',
    sessionId: se.id,
    personaId: se.personaId,
    handle: se.handle,
    turnId: turn.id,
    text: '',
    status: 'failed',
    ...(steps.length ? { activity: { steps } } : {}),
    ...replyMarks(turn),
  });
  if (steps.length) foldSteps(rt, turn.threadId, id);
  return id;
}

/** What a reply lost to the network says, as Postbox sends what its turn took once more (#466). */
export const RESENT = 'The network dropped during this turn, so Postbox sent it again.';

/**
 * A turn that failed: its reply says so, with Retry; the session needs the person; and the agents it mentioned, and
 * the wakes that waited for it, still go. A turn lost to the network after its harness took it, and not a resend,
 * needs nobody: what it took goes once more on its own (#466), its reply says so as retried, and the person isn’t
 * alarmed by what Postbox already acted on (#1218’s rule). One its backend refused for quota marks the backend’s
 * agents out of quota, and needs nobody either (#442).
 * @param {any} rt @param {any} se @param {any} turn @param {any} err
 */
function endFailed(rt, se, turn, err) {
  const failure = failureClass(err);
  // A scheduled wake’s turn recovers through its schedule instead, with backoff and, after a tool started, a recovery
  // turn (scheduled-wakes.mjs), so what it took isn’t sent again as well.
  const lost = failure?.kind === 'network' && !turn.asked?.message?.scheduledWakeId;
  const took = rt.delivery.takenBy(se.id, turn.id);
  const resends = lost && took.length > 0 && !took.some((/** @type {any} */ e) => e.resend);
  // One its provider failed for a while goes again on its own, until its tries run out (#1713).
  const transient = transientRetry(rt, se, turn, failure);
  // A wake’s own retry, re-armed as the turn settled: nobody is alarmed while it goes again (wake-retry.mjs).
  const wake = wakeRetry(rt, turn, failure);
  const said = whileRunning(err.userMessage ?? err.message ?? 'The agent stopped unexpectedly.', err, turn);
  const message = modelStopMessage(said, failure);
  const target = turn.segment ?? turn.first ?? failedReply(rt, se, turn);
  rt.threads.patchItem(turn.threadId, target, {
    status: resends ? 'retried' : 'failed',
    error: message,
    ...(resends ? { note: RESENT } : {}),
    ...(transient ? transientMarks(transient) : {}),
    ...(wake ? { wakeRetry: true } : {}),
    retry: turn.retry ?? null,
    asked: askedOf(turn),
    // Its agent’s own wake, carrying no one’s message, ends once the agent works again (worked-past.mjs, #2646).
    ...(ownWake(turn, took) ? { ownWake: true } : {}),
    ...(err.remote ? { remote: err.remote } : {}),
    ...(err.rawEnding ? { rawEnding: err.rawEnding } : {}),
    // A reply with no words of its own says what the turn held, before its error (turn-held.mjs).
    ...(!resends && !turn.said.trim() ? { held: heldBy(rt, se, turn) } : {}),
  });
  if (resends) {
    rt.sessions.update(se.id, { state: 'idle', sideTurn: null, subagents: [], currentStep: 'Sending again', finishedAt: Date.now(), stopAsk: null });
    rt.threads.notify('info', se, `@${se.handle} lost the network`, RESENT, turn.threadId);
  } else markFailed(rt, se, turn, { target, message, failure, transient, wake });
  // Its @-mentions still reach their agents (#485, the person’s choice), as entries its replies made as they settled,
  // read with the failure first, since what it wrote may be cut off (turns.mjs). Not a host turn that goes on
  // (Interrupted, Sign-in needed, its link lost): its replay’s replies make them (mention-entries.mjs). The item keeps
  // whom they reached, with those the failures before it reached, so no Retry hands the work over again.
  const woke = turn.mentioned ?? [];
  if (woke.length || turn.woken.length) rt.threads.patchItem(turn.threadId, target, { wokeOnFailure: [...new Set([...turn.woken, ...woke])] });
  // Last: its progress steps fail, or stall when it goes on as a resend or on its host, what waited for it and what it
  // took settle, and the agents its replies mentioned are woken.
  rt.bus.emit('turn.failed', { turn, se, lost, resends });
}
