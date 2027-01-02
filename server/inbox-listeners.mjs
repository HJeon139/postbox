// The inbox’s listeners on the bus (designs/architecture/services.md, “Delivery and Turns, built as the inbox”, and
// “The end of a turn”), which the composition root adds once, after its other listeners, in this order. A final reply’s
// mentions become entries (its sender’s newer posts are named when a turn takes what waits: posted-since.mjs, #1044); an
// agent with waiting entries starts a turn through deliver until Turns starts it; the end of a turn settles what it took
// and wakes whom its replies mentioned, as its last step. Functions take the Runtime first, as waiting code does until
// Turns is a service.

import { hearNewMessage } from './ask-question.mjs';
import { listenBusy } from './busy-nudge.mjs';
import { listenChildren } from './child-close.mjs';
import { mentionEntries, wakeMentioned } from './mention-entries.mjs';
import { takePending } from './message-queue.mjs';
import { listenParentWord } from './parent-word.mjs';
import { markAsks, readAsks } from './person-mentions.mjs';
import { settleTaken } from './remote/turns-origin.mjs';
import { markReacted, planBack, replyBack } from './reply-back.mjs';
import { noteReported } from './review-note.mjs';
import { rearmStalls } from './review-stall.mjs';
import { checkAsks } from './review-turns.mjs';
import { entriesFirst } from './turns.mjs';

/** The turn whose entries settle now, once those of the host turn it continues have. @param {any} rt @param {any} turn */
function settling(rt, turn) {
  settleTaken(rt, turn);
  return { sessionId: turn.sessionId, turnId: turn.id };
}

/** Adds the inbox’s listeners to the runtime’s bus. @param {any} rt */
export function listenInbox(rt) {
  const { bus, delivery } = rt;
  const settle = (/** @type {any} */ turn) => settling(rt, turn);
  bus.on('item.final', (final) => mentionEntries(rt, final));
  // A reply that names a person asks them, and their reading it is its answer (#1742): having the thread open, or
  // writing in it.
  bus.on('item.final', (final) => markAsks(rt, final));
  bus.on('thread.viewed', (viewed) => readAsks(rt, viewed));
  bus.on('item.final', ({ threadId, item }) => {
    if (item.kind === 'user') readAsks(rt, { threadId, personId: item.personId });
  });
  bus.on('entry.waiting', ({ sessionId }) => rt.turnService.start(sessionId));
  // R: what the turn took was delivered, the agents its replies mentioned are woken, and its own next entries start.
  // An entry that came before everything queued for the agent starts first, so what waited goes in arrival order (#733).
  // A turn only agents’ mentions started, that named no one, goes back to them (#1518): read what it took before it settles.
  bus.on('turn.ended', ({ turn, se }) => {
    const took = delivery.takenBy(se.id, turn.id);
    // Decided, and marked on the reply, before the agent’s next turn can start and be told where its reply goes (#1591).
    const back = planBack(rt, turn, se, took);
    // Marked before the replies that settled as it ended wake anyone, so the agents they mention are told it only
    // reacted (#1974). A reply that settled mid-turn, because a tool call followed its text, woke them already
    // (mention-entries.mjs, `wake: live`), without the line: an @-mention always wakes, so its wake isn’t held for this.
    markReacted(rt, turn, se, took);
    const first = entriesFirst(rt, se, turn);
    if (!first) takePending(rt, se, turn, true);
    delivery.turnEnded(settle(turn));
    // A review it was asked for and didn’t give (#2221); one it spoke on without a verdict, its author heard then.
    checkAsks(rt, se.id, { told: turn.reviewed });
    wakeMentioned(rt, turn);
    replyBack(rt, turn, se, back);
    if (first) takePending(rt, se, turn, true);
  });
  // L4: the person’s messages that waited for it wait for them now (#1146), unless it resends on its own, and a wake
  // that waited still goes: it was promised an answer (#228). What it took settles by why it failed, before anything
  // wakes the agent: lost to the network (harness-failure.mjs), it goes once more as a resend, ahead of what came
  // after it, and fails if it was one (#466).
  bus.on('turn.failed', ({ turn, se, lost, resends }) => {
    if (!resends) delivery.failedWith(se.id);
    // Out of tries, its provider’s failure was told to whoever sent what it took (tellWaiting, turn-transient.mjs).
    const triesOut = turn.endErr?.transient ? delivery.takenBy(se.id, turn.id).map(({ itemId }) => ({ itemId })) : [];
    delivery.turnFailed({ ...settle(turn), lost });
    checkAsks(rt, se.id, { told: [...(turn.reviewed ?? []), ...triesOut] });
    takePending(rt, se, turn, 'wakes');
    wakeMentioned(rt, turn);
  });
  // A turn the person stopped was given what it took; a shutdown’s stop raises nothing, so the restart reopens it as it was (#2644).
  bus.on('turn.stopping', ({ turn }) => delivery.turnEnded(settle(turn)));
  // The stopped turn is gone: entries that arrived during its exit start the next turn, if nothing else did.
  // A review it was asked for and won’t give is found only now, once a newer ask has had its turn (#2221).
  bus.on('turn.exited', ({ turn }) => {
    delivery.wake(turn.sessionId);
    // Send now is the person’s change of course, not their Stop: the room goes on, so the author is woken.
    checkAsks(rt, turn.sessionId, { stopped: turn.stoppedBy === 'you' && turn.stopReason !== 'send-now' });
  });
  lastOfAll(rt);
}

/** What waited for a turn’s end goes on, then a temporary agent whose task it ended closes. @param {any} rt */
function lastOfAll(rt) {
  // A busy agent’s new entry ends the wait on its own question, so its turn ends and the entry starts the next (#1975).
  rt.bus.on('entry.held', ({ sessionId }) => hearNewMessage(rt, sessionId));
  turnsOver(rt);
  listenChildren(rt);
  // An agent that has worked for long hears that someone waits for it (#2413).
  listenBusy(rt);
  // A temporary agent at work hears of a later message from the agent that started it (#2654).
  listenParentWord(rt);
  // A review send that stopped partway before Postbox started is let go 10 minutes after its last part came (#2217).
  rearmStalls(rt);
  // Words the turn posted that name no agent settle a private note’s report (#2824).
  rt.bus.on('turn.ended', ({ turn, se }) => noteReported(rt, turn, se));
}

/**
 * Last, once a turn has ended any way and settled: what waited for its end starts (StartsAfter). And what waits for a turn
 * that only waits for its subagents ends it sooner (claude-moved-subagents.mjs). @param {any} rt
 */
function turnsOver({ bus, delivery, running }) {
  bus.on('entry.held', ({ sessionId }) => running.executionOf(sessionId)?.control.free?.());
  for (const end of /** @type {const} */ (['turn.ended', 'turn.failed', 'turn.exited'])) bus.on(end, ({ turn }) => delivery.turnOver(turn));
}
