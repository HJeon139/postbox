// The end of a turn’s listeners (designs/architecture/services.md, “The end of a turn”): Turns raises `turn.ending`,
// `turn.settled`, `turn.replied`, then `turn.failed` or `turn.ended`, and each concern’s step listens, in the design’s
// order. The composition root adds them before the inbox’s (server/inbox-listeners.mjs), whose listeners run last:
// what the turn took is settled, and what waits for the agent goes next. Functions take the Runtime first, as Turns’
// modules do until the services they reach take its place.

import { endFixes } from './apps.mjs';
import { settlePeriod } from './background-period.mjs';
import { listenDropped } from './busy-handover.mjs';
import { listenTasksOver } from './child-close.mjs';
import { endCallerWaits } from './mcp-call-by.mjs';
import { outlivesTurn } from './prompt-asker.mjs';
import { reviewNote } from './review-note.mjs';
import { settleScheduledWake } from './scheduled-wakes.mjs';
import { postSummary } from './share-back.mjs';
import { listenSubagents } from './subagent-note.mjs';
import { failedHow } from './turn-checks.mjs';
import { endedAs } from './turn-end-work.mjs';
import { needsAfter } from './turn-needs.mjs';

/** Adds the end of a turn’s listeners to the runtime’s bus. @param {any} rt */
export function listenTurnEnd(rt) {
  const { bus } = rt;
  // B, Asks: its permission waits expire while it still counts as running, so their release counts no card tied to a
  // turn; the turn’s end decides those.
  // A background subagent’s waits on, with its process.
  bus.on('turn.ending', ({ turn }) => rt.turnService.asks.expirePermissions(turn.sessionId, undefined, {}, outlivesTurn));
  // Its calls to Postbox that wait to learn which agent made them stop waiting (mcp-call-by.mjs).
  bus.on('turn.ending', ({ turn }) => endCallerWaits(turn));
  // A turn in a live process takes the background period before it, for its end to check and record, and opens its own
  // (background-period.mjs). First, so the Work step below records what the period showed.
  bus.on('turn.settled', ({ turn, err }) => settlePeriod(rt, turn, err));
  // E, Delivery: a scheduled wake’s turn settles, with how its host said it ended. F, Work: the turn’s work ends.
  bus.on('turn.settled', ({ turn, err }) => settleScheduledWake(rt, turn, err));
  bus.on('turn.settled', ({ turn, err }) => rt.work.endWork(turn, endedAs(err)));
  // H, Summaries: a turn that went well posts its summary; posted or not, the summary isn’t pending any more, so
  // Summarize back works again, unless one waits behind this turn (#225). Any turn ending clears one a restart left.
  bus.on('turn.replied', ({ turn, se, err }) => {
    if (!err) postSummary(rt, se, turn);
    rt.clearSummaryPending(turn.threadId, turn);
  });
  // J, Checks: its progress steps still running show as failed, so an error isn’t read as a stall, unless the turn goes
  // on as a resend or on its host, when they stall (#98, #664).
  bus.on('turn.failed', ({ turn, se, resends }) => rt.checks.stallLeftRunning(turn, se, failedHow(turn, se, resends)));
  // M, Apps, for a turn that failed or was stopped: its fix is over too, unless what it took goes again as a resend
  // (#1664). A shutdown’s stop raises no turn.stopping, so the restart reopens the turn, and the app stays fixing.
  bus.on('turn.failed', ({ turn, resends }) => {
    if (!resends) fixOver(rt, turn);
  });
  bus.on('turn.stopping', ({ turn }) => fixOver(rt, turn));
  // M, Apps: an app-check turn that ended without a new version shows the app with a note, or crashed (#964).
  bus.on('turn.ended', ({ turn }) => fixOver(rt, turn));
  // N, Asks: what the person needs, the session’s state and unread count, and a notification. What it finds, the
  // listeners after it read.
  bus.on('turn.ended', (end) => Object.assign(end, needsAfter(rt, end.se, end.turn, end.items)));
  // O, Checks: stalled steps, then a lint turn or a quiet lint.
  bus.on('turn.ended', ({ turn, se }) => rt.checks.endTurn(turn, se, rt.delivery.takenBy(se.id, turn.id)));
  // P, Threads: a reply in a topic the person isn’t viewing counts there (#228).
  bus.on('turn.ended', ({ turn, open, viewing, topic }) => {
    if (topic && !viewing && (turn.said || open.length)) rt.threads.patch(topic, (x) => ({ unread: (x.unread ?? 0) + 1 }));
  });
  // Q, Summaries: a topic or side thread the turn answered in settles.
  bus.on('turn.ended', ({ turn, se }) => {
    if (turn.threadId !== se.threadId) rt.summaries.settleThread(turn.threadId);
  });
  // An agent that used a subagent of its own hears to use a temporary agent (#2413).
  listenSubagents(rt);
  // An agent told it was keeping someone waiting that started no helper hears so (busy-handover.mjs).
  listenDropped(rt);
  bus.on('turn.ended', ({ turn, se, items }) => void reviewNote(rt, turn, se, items.at(-1)?.id));
  // Last, and before the inbox hears the turn ended: a temporary agent whose task that was starts nothing more.
  listenTasksOver(rt);
}

/**
 * An app-check turn is over without a new version: the app its agent was fixing shows with a note, or crashed if its
 * script threw (#964). Whether the turn ended, failed or was stopped, nothing else moves the app out of fixing (#1664).
 * @param {any} rt @param {any} turn
 */
function fixOver(rt, turn) {
  if (turn.kind === 'app-check') endFixes(rt, turn.sessionId);
  // A fix whose problems the turn heard in its show_app or update_app reply (#337) has no app-check turn of its own:
  // the turn that heard them ends it, with or without a new version.
  else endFixes(rt, turn.sessionId, { heardOnly: true });
}
