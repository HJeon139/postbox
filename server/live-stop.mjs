// Stop for a process that outlived its turn, with no turn running (#1975, slice 2; designs/508/1975-live-process.md,
// “Process control”): Stop, the run clock’s end or pause, and shutdown reach the process through its record’s control.
// The record retires first, in the same call, so the process’s token is refused from that moment (#126). Its jobs
// stop with it, or run on if the person chose to keep them, as Stop asks of a running turn (requestStop).

/**
 * The running jobs of the session’s live process, which any turn in it started. Pending, as runningJobs reads (#623).
 * @param {any} rt @param {string} sessionId
 */
export function processJobs(rt, sessionId) {
  return (rt.store.pending.session(sessionId)?.jobs ?? []).filter((/** @type {any} */ j) => j.state === 'running' && !j.kept);
}

/**
 * Ends the session’s live process when no turn runs in it: true if there was one to end. `jobs: 'keep'` keeps its
 * running jobs, each with its own Stop, as Stop’s keep does for a turn.
 * @param {any} rt @param {string} sessionId @param {{ jobs?: 'stop' | 'keep' }} [opts]
 */
export function stopIdleProcess(rt, sessionId, { jobs = 'stop' } = {}) {
  const execution = rt.running.executionOf(sessionId);
  if (!execution?.outlived || execution.retiring || rt.turns.has(sessionId) || !execution.control.stop) return false;
  rt.running.retire(sessionId);
  const keep = jobs === 'keep' ? processJobs(rt, sessionId).map((/** @type {any} */ j) => ({ id: j.id, command: j.command })) : [];
  void Promise.resolve(execution.control.stop(keep)).catch((/** @type {any} */ e) =>
    console.error(`Postbox couldn’t stop @${rt.s.sessions[sessionId]?.handle ?? sessionId}’s background process: ${e?.message ?? e}`),
  );
  return true;
}
