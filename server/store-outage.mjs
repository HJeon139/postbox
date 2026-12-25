// Turns while the store can’t be written (#508’s storage design, “When a write fails (ST-3)”;
// designs/architecture/store.md, “When a write fails”, I3; the 1b invariants, I1). When writes close (a write or fsync
// of the log failed, server/store-retry.mjs), Postbox:
// - stops every running turn at once, in memory: its agent is told to stop, saying why, and nothing more it says is
//   taken. What the stop writes (its reply marked stopped by the store, its steps settled, the session idle) waits
//   until writes reopen, as does what the turn’s exit writes, because an emit made while the store is closed reaches
//   memory and the page but not the disk, and Retry’s reload discards it;
// - starts no turn: a turn that would start (a wake, a queued message, a scheduled wake) waits, in order, and starts
//   once writes reopen. Your own messages can’t be posted meanwhile (the router refuses the write with the cause), so
//   only what Postbox itself would start waits here;
// - keeps a backend’s session id, the latest per session, and saves it once writes reopen, before any turn that
//   waited, so the next turn resumes that session.
// Reopening is Retry (server/store-retry.mjs): the store installs the recovered state and tells its status listeners,
// and only then does what waited run, so no reconciled work starts before the durability barrier has passed (I3);
// on Linux that barrier proves only that no new writeback error occurred (storage-design 6.6). What waited is the work
// the reload doesn’t recreate: an entry owned by a timer is dropped at the reload, whose re-arm is its one owner (S1).
// A restart while the store is closed starts again from what the disk holds, as any restart does.

import { toolsDownLost } from './adapters/tools-down.mjs';
import { stopIdleProcess } from './live-stop.mjs';
import { settledNeed } from './restart-sweep.mjs';
import { picturesSettled } from './review-picture-asks.mjs';
import { picturesBack, picturesForgotten, startsOver } from './review-picture-record.mjs';
import { rearmWakes } from './scheduled-wakes.mjs';
import { recordStopped } from './stop-record.mjs';
import { whenWritable } from './store-wait.mjs';
import { toolsSeenLost } from './tools-changed.mjs';
import { heldOfCutOff } from './turn-held.mjs';

/** @typedef {import('./runtime.mjs').Runtime} Runtime */

/** What a reply stopped by the outage says, and what the stopped agent is told. */
export const STORE_STOPPED = 'Stopped: Postbox couldn’t save changes';
const WHY = 'Postbox stopped this turn because it can’t save changes right now. It will start again once it can.';

/** Starts watching the store: writes closing stop the turns, and reopening runs what waited. @param {Runtime} rt */
export function watchStore(rt) {
  let was = rt.store.writable;
  rt.store.onStatus((status) => {
    if (status.writable === was) return;
    was = status.writable;
    try {
      if (status.writable) reopened(rt);
      else {
        for (const id of [...rt.turns.keys()]) stopForStore(rt, id);
        // A process that ran on past its turn is stopped too, as Stop stops it: a turn it would start could reply into
        // a store that a reload then discards (#1975).
        for (const id of [...rt.running.executions.keys()]) if (!rt.turns.has(id)) stopIdleProcess(rt, id, { by: 'store' });
      }
    } catch (e) {
      // A listener runs inside the store’s writer: an error here must not end Postbox.
      console.error(`Postbox couldn’t handle the store’s change: ${e instanceof Error ? e.stack : e}`);
    }
  });
  // Retry installed a recovered state: every schedule timer was armed under the old one, so none of them acts (gpt’s
  // finding: an old timer fired a wake the recovered state didn’t hold); they are re-armed from what the disk held,
  // as a restart does, with a wake caught running marked interrupted (rearmWakes). This runs before reopened(): the
  // store tells its reload listeners before its status listeners hear writes reopen (server/store-retry.mjs).
  // Every timer in rt.timers is re-armed.
  rt.store.onReload(() => {
    // Whether a session waits for its host turn to be attached follows where its agent runs in the state installed
    // (#1135): a move Retry dropped is undone, so the queues reopened() drains read it right.
    rt.remote.noteAllAttach();
    dropOwned(rt); // before the re-arm: the timers below are now the only owners of what they recreate
    for (const timer of rt.timers.values()) clearTimeout(timer);
    rt.timers.clear();
    rearmWakes(rt);
    settleOrphanTurns(rt);
  });
}

/**
 * A session the recovered state shows mid-turn, with no turn running and no stop still to record, is reset as a
 * restart resets it (server/index.mjs). It happens when a second outage hit while what waited was being drained: the
 * stop’s own records were written into memory only and lost (the integrator’s re-review of #598, outage-in-drain).
 * A session whose stop record is still held keeps it: it runs once writes reopen. The exit isn’t enough to tell: the
 * drain may already have run the record, whose writes the second outage lost, while the exit still waits (gpt’s read
 * of #598 at 355a09e4). A session whose process is still exiting reads as stopping, and its exit ends it.
 * @param {Runtime} rt
 */
export function settleOrphanTurns(rt) {
  const recording = new Set(rt.storeWait.map((entry) => /** @type {any} */ (entry).stopOf).filter(Boolean));
  for (const se of Object.values(rt.s.sessions)) {
    if (!['think', 'gen', 'tool', 'stopping'].includes(se.state) || rt.turns.has(se.id) || recording.has(se.id)) continue;
    // A process that ran on past its turn shows it waits on background work with no turn (live-process.mjs): not cut off.
    if (rt.running.executionOf(se.id)?.outlived) continue;
    const exiting = rt.exiting.has(se.id);
    const step = exiting ? 'Stopping' : 'Interrupted: Postbox couldn’t save changes';
    // Its need as a restart settles it (restart-sweep.mjs): a card answered or gone isn't kept, and one that waits is.
    // Reset, its turn has ended, so a progress step it left running reads as stalled (#1715). One still exiting is
    // stamped when its exit ends it (turnExited).
    const settled = exiting ? { state: 'stopping' } : { ...settledNeed(rt, se), finishedAt: Date.now() };
    rt.sessions.update(se.id, { ...settled, subagents: [], currentStep: step, stopAsk: null });
    for (const it of rt.store.items(se.threadId))
      if (it.sessionId === se.id && it.status === 'streaming')
        rt.threads.patchItem(se.threadId, it.id, { status: 'stopped', stopReason: 'store', ...heldOfCutOff(rt, it) });
  }
}

/**
 * The one rule for a runtime timer whose callback writes to the store or kills a process: while writes are closed it
 * waits for them to reopen (whenWritable) instead of running or being lost. A timer re-armed at Retry fires during
 * reconciliation, when writes are still closed (critic’s and gpt’s condition on the sweep): deferring, not dropping,
 * is what makes an overdue purge run once writes reopen. A poller, by contrast, skips its tick and catches up at the
 * next one. Returns whether fn ran now. owner: as whenWritable’s, for a timer the reload re-arms.
 * @param {Runtime} rt @param {() => unknown} fn @param {{ owner?: string }} [o]
 */
export function gated(rt, fn, { owner } = {}) {
  if (rt.store.writable) {
    fn();
    return true;
  }
  whenWritable(rt, fn, { owner });
  return false;
}

/**
 * Whether the reload drops a held wake message, decided by the recovered state (S1): its held copy has no right to
 * deliver. The re-arm recreates every schedule the recovered state holds, pending or running (rearmWakes), so it owns
 * an automatic wake whose schedule is there; one whose schedule is gone or finished is dropped because it must not
 * deliver at all. A manual Retry took its schedule from the timer (prepareScheduledRetry): the re-arm owns it while
 * that schedule is there, and when it is gone the held message is the only owner, and the person’s own action, so it
 * stays (gpt’s and critic’s reads of #598 at e0a1a4a3). @param {Runtime} rt @param {any} message
 */
function dropsAtReload(rt, message) {
  const id = message?.scheduledWakeId;
  return typeof id === 'string' && (message.retry !== true || !!rt.s.schedules[id]);
}

/**
 * Drops the held work a reload recreates from the recovered state (S1): every storeWait entry with an owner, and every
 * held wake message the re-arm owns (dropsAtReload), wherever it waits: a held start (heldTurn), a turn’s pending list, and a
 * stopped turn’s exit (the outage’s stop moves the pending list there). Each
 * would otherwise deliver the wake a second time beside the re-arm (the integrator’s re-review of #598, and gpt’s read).
 * Every other held message stays: no timer recreates it. @param {Runtime} rt
 */
function dropOwned(rt) {
  const owned = (h) => dropsAtReload(rt, h.message);
  for (let i = rt.storeWait.length - 1; i >= 0; i--) {
    const entry = /** @type {any} */ (rt.storeWait[i]);
    if (entry.owner || owned(entry)) rt.storeWait.splice(i, 1);
  }
  for (const ex of rt.exiting.values()) ex.held = ex.held.filter((h) => !owned(h));
  for (const turn of rt.turns.values()) turn.pending = turn.pending.filter((h) => !owned(h));
}

/**
 * Saves what an adapter keeps for its session, such as the backend’s own session id, and forgets the review pictures its
 * agent got when that starts the backend’s conversation over. While the store can’t be written, the saves for a session
 * merge into one, the latest value per field winning, which is written once it can, before any turn that waited, so the
 * next turn resumes that session.
 * @param {Runtime} rt @param {string} sessionId @param {Record<string, any>} patch @param {any} [turn]  the turn that saves it
 */
export function saveBackendState(rt, sessionId, patch, turn) {
  const waiting = rt.backendWait.get(sessionId);
  // A backend that starts its conversation over has none of the review pictures its agent got (review-pictures.mjs).
  const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
  if (startsOver({ ...(se?.backendState ?? {}), ...(waiting ?? {}) }, patch)) gated(rt, () => picturesForgotten(rt, sessionId, turn));
  if (waiting) return void Object.assign(waiting, patch);
  if (rt.store.writable) return writeBackendState(rt, sessionId, patch);
  const merged = { ...patch };
  rt.backendWait.set(sessionId, merged);
  whenWritable(
    rt,
    () => {
      rt.backendWait.delete(sessionId);
      writeBackendState(rt, sessionId, merged);
    },
    { first: true },
  );
}

/**
 * Whether a turn that ended without finishing never reached its agent, as near as Postbox can tell, so it gives back
 * what it took (takenBack; #1171, #1904). One its backend marks so (notReached: Codex refusing a turn whose tools didn’t
 * start, after a step saying so) never did. Otherwise, one that left a reply part or step did, and so did a host turn
 * whose link gave up, which runs on there and is attached again (remote/turns-end.mjs, “lost”), when it’s this turn’s.
 * @param {Runtime} rt @param {any} turn @param {any} [err]
 */
export function neverReached(rt, turn, err) {
  if (err?.notReached === true) return true;
  if (turn.first) return false;
  const se = rt.store.pending.session(turn.sessionId) ?? rt.s.sessions[turn.sessionId];
  // Its own host turn: a later turn (Send now, Retry) can start while an earlier one waits to be attached again.
  return !(turn.remote && se?.remoteTurn?.state === 'lost' && se.remoteTurn.rtTurn === turn.id);
}

/**
 * Gives back what a turn that never reached its agent took from the session (#1171, #1904): the tools-down note, unless a
 * newer one was set (one still waiting for writes to reopen too); the waiting notices, ahead of any that came since;
 * the folded lint, which the next turn folds in again; the hash of the tools it last saw, so it’s told again; and the
 * review pictures it carried, so they go again (#2581).
 * @param {Runtime} rt @param {string} sessionId @param {any} turn
 */
export function takenBack(rt, sessionId, turn) {
  const waiting = rt.backendWait.get(sessionId);
  const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
  const now = waiting && 'postboxToolsDown' in waiting ? { backendState: waiting } : se;
  const save = (/** @type {object} */ patch) => saveBackendState(rt, sessionId, patch);
  toolsDownLost(now, turn.toolsDownTaken, save);
  toolsSeenLost(waiting && 'toolsHash' in waiting ? { backendState: waiting } : se, turn.toolsSeenTaken, save);
  const told = turn.contextTaken ?? [];
  if (told.length) gated(rt, () => rt.sessions.update(sessionId, (s) => ({ context: [...told, ...(s.context ?? [])] })));
  for (const e of turn.lintTaken ?? []) e.sent = false;
  gated(rt, () => picturesBack(rt, sessionId, turn));
}

/**
 * A stopped turn (turn-stop.mjs): one that never reached its agent gives back what it took (takenBack); one that did
 * settles the review pictures it carried, no longer pending (review-pictures.mjs, #2581).
 * @param {Runtime} rt @param {string} sessionId @param {any} turn
 */
export function backOrSettled(rt, sessionId, turn) {
  if (neverReached(rt, turn)) takenBack(rt, sessionId, turn);
  else gated(rt, () => picturesSettled(rt, sessionId, turn, { stopped: true }));
}

/** @param {Runtime} rt @param {string} sessionId @param {Record<string, any>} patch */
function writeBackendState(rt, sessionId, patch) {
  // From the pending session: a resume id saved behind a held commit, then the model, kept only the model (#796's class).
  rt.sessions.update(sessionId, (se) => ({ backendState: { ...(se.backendState ?? {}), ...patch } }));
}

/** Runs what waited for writes, in order, while they stay open. @param {Runtime} rt */
function reopened(rt) {
  while (rt.storeWait.length && rt.store.writable) {
    const fn = /** @type {() => void} */ (rt.storeWait.shift());
    try {
      fn();
    } catch (e) {
      console.error(`Postbox couldn’t finish what waited for the store: ${e instanceof Error ? e.stack : e}`);
    }
  }
}

/**
 * A turn that can’t start because the store can’t be written: it waits, and starts once writes reopen. Returns whether
 * it waits. message: what the turn would deliver, so the reload can drop a wake the re-arm owns (dropOwned).
 * @param {Runtime} rt @param {string} sessionId @param {() => void} start @param {any} [message]
 */
export function heldTurn(rt, sessionId, start, message) {
  if (rt.store.writable) return false;
  console.error(`@${rt.s.sessions[sessionId]?.handle ?? sessionId}’s turn waits: Postbox can’t save changes right now.`);
  rt.storeWait.push(message?.scheduledWakeId ? Object.assign(() => start(), { message }) : start);
  return true;
}

/** Stops a running turn because writes closed: in memory now, its records once writes reopen. @param {Runtime} rt @param {string} sessionId */
function stopForStore(rt, sessionId) {
  const turn = rt.turns.get(sessionId);
  if (!turn) return;
  turn.stopReason = 'store';
  // What waited behind it goes once it has exited and writes are open again, as after any Stop.
  rt.running.exit(sessionId, { turn, held: turn.pending.splice(0), silent: false });
  turn.abort.abort(Object.assign(new Error(WHY), { name: 'AbortError' }));
  turn.closed = true;
  if (neverReached(rt, turn)) takenBack(rt, sessionId, turn); // as any Stop does (turn-stop.mjs)
  rt.running.end(sessionId);
  console.error(`@${rt.s.sessions[sessionId]?.handle ?? sessionId}’s turn stopped: Postbox can’t save changes right now.`);
  rt.storeWait.push(Object.assign(() => recordStop(rt, turn), { stopOf: sessionId })); // settleOrphanTurns reads stopOf
}

/** What a Stop writes, for a turn the outage stopped, once writes reopen: the one path every stop takes. @param {Runtime} rt @param {any} turn */
function recordStop(rt, turn) {
  const { sessionId } = turn;
  const ended = { status: 'stopped', stoppedAt: Date.now(), stopReason: 'store' };
  recordStopped(rt, turn, ended, { by: 'store', why: WHY });
  const se = rt.s.sessions[sessionId];
  if (!se) return;
  // Its process may not have exited yet: the session reads as stopping until it has (turnExited).
  if (rt.exiting.get(sessionId)?.turn === turn)
    rt.sessions.update(sessionId, { state: 'stopping', subagents: [], currentStep: 'Stopping', finishedAt: Date.now(), stopAsk: null });
  rt.checks.stallLeftRunning(turn, se, 'stopped');
  // An outage isn’t the person’s Stop: its host cards stay unmarked, so their agent hears they expired (#721).
  if (turn.remote) rt.remote.stopped(turn, { by: 'store', why: WHY });
  rt.clearSummaryPending(turn.threadId);
}
