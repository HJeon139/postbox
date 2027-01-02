// What the person needs after a turn that went well (designs/architecture/services.md, “The end of a turn”, step N):
// the turn’s open asks or the block it found waiting, the session’s state and unread count, and a notification.

import { positionOf } from '../shared/item-index.mjs';
import { waitsOnPerson } from '../shared/review-states.mjs';
import { clip } from './helpers.mjs';

/** The needs that ring the person with a notice at a turn’s end: an ask only they can answer (#1868 adds the view request). */
const NOTIFIED = new Set(['block', 'toolask', 'viewask']);

/** Whether the card a turn kept still waits: a review on its turns, any other until it’s answered. @param {any} it */
const stillWaits = (it) => (it.block?.type === 'review' ? waitsOnPerson(it) : !it.answered);

/**
 * What the person needs after a turn that went well, or whose message its process never took: this turn's open asks
 * or the block it found waiting, the session's state and unread count, and a notification. Returns what the checks
 * and wakes after it read.
 * @param {any} rt @param {any} se @param {any} turn @param {any[]} items
 */
export function needsAfter(rt, se, turn, items) {
  // Only this turn’s asking blocks make the agent need you. Older ones you left open stay open, and the
  // client shows them quietly (“1 open review”), so moving on clears needs-you (#69). A turn you didn’t start
  // (a lint or app-check pass, another agent’s wake or review) isn’t moving on: the block it was waiting on still counts.
  const open = rt.store.pending.turnItems(turn.threadId, turn.id).filter((it) => it.sessionId === se.id && waitsOnPerson(it));
  const waiting = rt.turnService.asks.keptBlock(se);
  // It counts as the need wherever it is (#647), but as this thread’s activity only when it’s here (#228).
  if (!open.length && waiting && stillWaits(waiting) && positionOf(items, waiting.id) >= 0) open.push(waiting);
  const last = items.findLast((it) => it.kind === 'agent' && it.sessionId === se.id && it.text);
  const viewing = rt.threads.isViewing(turn.threadId);
  const topic = turn.threadId !== se.threadId && rt.store.pending.thread(turn.threadId)?.kind === 'topic' ? turn.threadId : null;
  // The newest card that still waits (card-needs.mjs): this turn's asks, the kept turns' (a failed reply's Retry
  // among them), and the cards that wait until answered. A turn that went well is the agent working again, whoever
  // started it (#2646), read with this end's `workedAt`: a failed reply before it no longer holds the agent, and stays
  // the person's need only while its turn carried someone's message (worked-past.mjs).
  const asks = rt.turnService.asks;
  // A turn whose message its process never took (live-admit.mjs, notTaken) ends here with its AbortError, as a stop
  // would: the agent didn’t work, so it sets no `workedAt`.
  const worked = !turn.endErr;
  const workedAt = worked ? Date.now() : (se.workedAt ?? 0);
  const needs = asks.nextNeed({ ...se, workedAt }, { turnIds: [turn.id, ...(se.keptTurnIds ?? [])], keep: waiting?.id ?? null });
  // One rule for “it asked a person”: the need its reply made (server/person-mentions.mjs), not a second reading of the words.
  const mentionsYou = needs?.kind === 'mention';
  rt.sessions.update(se.id, (se) => ({
    state: asks.stateFor(needs),
    needs,
    sideTurn: null,
    glimpse: '',
    subagents: [],
    currentStep: needs ? 'Waiting for you' : `Idle since ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}`,
    lastMessage: last ? clip(last.text) : se.lastMessage,
    finishedAt: Date.now(),
    ...(worked ? { workedAt } : {}),
    // It was given the person’s messages whole after a compaction (standing-ask.mjs), which a command or the CLI’s own turn isn’t.
    ...(worked && turn.asksDue && turn.asked && !turn.slash ? { asksAt: turn.asksDue } : {}),
    // A reply in a topic thread counts on the thread, not the conversation it answers from (#228). The count is the
    // pending session's (se, here): behind a held commit, the published one lost the increment of a turn before.
    unread: topic ? se.unread : viewing ? 0 : se.unread + (turn.said || open.length ? 1 : 0),
    stopAsk: null,
  }));
  // The block the turn kept was already the need before this turn: a turn that didn’t change it raises no new alert,
  // and falls through to the notices below (designs/developing.md, “Design habits”, 12). Asking it again gives it this
  // turn’s id (block-update.mjs, #69), which is a change the person hears of. A card a kept turn raised, as a tool or
  // view request another agent’s wake keeps, was the need before this turn too: it rang when its own turn ended (#1868).
  const card = needs ? rt.store.pending.item(needs.threadId ?? se.threadId, needs.itemId) : null;
  const waitedBefore = needs?.itemId === se.keptId || (se.keptTurnIds ?? []).includes(card?.turnId);
  const changed = needs && (!waitedBefore || card?.turnId === turn.id);
  if (changed && NOTIFIED.has(needs.kind)) rt.threads.notify('blocking', se, `@${se.handle} needs you`, needs.text, needs.threadId);
  else if (mentionsYou && !viewing) rt.threads.notify('info', se, `@${se.handle} mentioned you`, clip(turn.said, 120), turn.threadId);
  else if (turn.said && !viewing) rt.threads.notify('info', se, `@${se.handle} finished`, clip(turn.said, 120), turn.threadId);
  return { open, viewing, topic };
}
