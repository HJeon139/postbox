// Stop for a process that outlived its turn, with no turn running (#1975, slice 2; designs/508/1975-live-process.md,
// “Process control”): Stop, the run clock’s end or pause, and shutdown reach the process through its record’s control.
// The record retires first, in the same call, so the process’s token is refused from that moment (#126). Its jobs
// stop with it, or run on if the person chose to keep them, as Stop asks of a running turn (requestStop).
// A store outage stops it too. Whichever way its record goes (its exit, or a watchdog that stops waiting for it), what
// waited behind it goes on (releaseHeld), and the inbox is woken.

import { reportedStale } from '../shared/agent-facts.mjs';
import { modelOf } from './adapters/setup.mjs';
import { takePending } from './message-queue.mjs';
/**
 * The running jobs of the session’s live process, which any turn in it started. Pending, as runningJobs reads (#623).
 * @param {any} rt @param {string} sessionId
 */
export function processJobs(rt, sessionId) {
  return (rt.store.pending.session(sessionId)?.jobs ?? []).filter((/** @type {any} */ j) => j.state === 'running' && !j.kept);
}

/** How long a stopped process may take to exit before Postbox stops waiting for it, as for a stopped turn (#126). */
export const STOP_WATCHDOG_MS = 15000;

/**
 * The session’s process no longer runs on past its turn: the page stops reading a changed model or effort as waiting
 * for it (shared/agent-facts.mjs). If the setting changed while it ran, the model and effort its turns reported go now,
 * as a change forgets them when no process runs (Sessions.forgetReported), so the next turn reports the new ones.
 * @param {any} rt @param {string} sessionId
 */
export function endLiveProcess(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const ran = se?.liveProcess;
  if (!ran) return;
  const persona = rt.store.pending.persona(se.personaId);
  // The same rule as a change saved with no process running (Sessions.forgetReported): the persona as it is now, against
  // the settings the process started with.
  const now = persona && { backend: persona.backend, model: modelOf(persona), contextWindow: persona.contextWindow ?? null };
  const changed = now && reportedStale(ran, now);
  rt.sessions.update(sessionId, { liveProcess: null, ...(changed ? { lastModel: null, lastEffort: null, lastContextWindow: null } : {}) });
}

/**
 * The messages that waited behind a live process go on, in order, once its record has gone: at its exit, or when Postbox
 * stops waiting for it (the Stop watchdog). A turn running again takes them on its own queue (takePending).
 * @param {any} rt @param {string} sessionId @param {any} execution
 */
export function releaseHeld(rt, sessionId, execution) {
  const held = execution.held.splice(0);
  const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
  // Called with nothing held too: takePending then wakes the inbox, whose messages waited for this exit as busy.
  if (se) takePending(rt, se, { pending: held }, true);
}

/**
 * The idle Stop’s bound: a process that hasn’t exited STOP_WATCHDOG_MS after it is let go, as the watchdog lets go of a
 * stopped turn: its record goes, so the next message opens a process of its own, its token stays no one’s, and what
 * waited behind it goes on. The late exit finds the record gone.
 * @param {any} rt @param {string} sessionId @param {any} execution
 */
function watchIdleStop(rt, sessionId, execution) {
  const watchdog = setTimeout(() => {
    rt.watchdogs.delete(watchdog);
    if (rt.running.executionOf(sessionId) !== execution) return;
    console.error(
      `@${rt.s.sessions[sessionId]?.handle ?? sessionId}’s stopped background process hadn’t ended after ${STOP_WATCHDOG_MS / 1000} s, so Postbox stopped waiting for it.`,
    );
    rt.running.closeExecution(sessionId, execution);
    execution.exit();
    endLiveProcess(rt, sessionId);
    const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
    if (se?.state === 'stopping' && !rt.turns.has(sessionId)) rt.sessions.update(sessionId, { state: 'idle', currentStep: '' });
    releaseHeld(rt, sessionId, execution);
  }, STOP_WATCHDOG_MS);
  watchdog.unref?.();
  rt.watchdogs.add(watchdog);
}

/**
 * Ends the session’s live process when no turn runs in it: true if there was one to end. `jobs: 'keep'` keeps its
 * running jobs, each with its own Stop, as Stop’s keep does for a turn.
 * @param {any} rt @param {string} sessionId @param {{ jobs?: 'stop' | 'keep', by: string }} opts  by: who stopped it, as stop() names them
 */
export function stopIdleProcess(rt, sessionId, { jobs = 'stop', by }) {
  // Who stopped it is never assumed: a call that doesn’t say is refused, as stop() refuses one (#1987).
  if (typeof by !== 'string' || !by) throw new Error('stopIdleProcess() needs who stopped the process.');
  const execution = rt.running.executionOf(sessionId);
  if (!execution?.outlived || execution.retiring || rt.turns.has(sessionId) || !execution.control.stop) return false;
  rt.running.retire(sessionId);
  // Who stopped it, and when: its last reply says so once it has exited (processGone), as a stopped turn’s reply does
  // (#2182). Not a shutdown’s, which the restart’s wake tells the agent of instead.
  if (by !== 'shutdown') execution.stopped = { by, at: Date.now() };
  // The Stop is taken: its question goes, and the agent shows it’s stopping, as a stopped turn does (stop()).
  rt.sessions.update(sessionId, { state: 'stopping', currentStep: 'Stopping', stopAsk: null });
  watchIdleStop(rt, sessionId, execution);
  const keep = jobs === 'keep' ? processJobs(rt, sessionId).map((/** @type {any} */ j) => ({ id: j.id, command: j.command })) : [];
  void Promise.resolve(execution.control.stop(keep)).catch((/** @type {any} */ e) =>
    console.error(`Postbox couldn’t stop @${rt.s.sessions[sessionId]?.handle ?? sessionId}’s background process: ${e?.message ?? e}`),
  );
  return true;
}
