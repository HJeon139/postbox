// A scheduled wake’s turn the network took goes again on its own: its schedule is re-armed as the turn settles, with
// backoff, until its retry window runs out (server/scheduled-wakes.mjs, #466). While it waits, the agent’s session keeps
// `wakeRetry`, so its row says when it retries (shared/agent-state.mjs) in place of a need for the person, who could do
// no more than Postbox already does (AGENTS.md, “No unactionable alarms”). The wake firing, or its schedule ending
// (canceled, done or stopped), ends the wait.

/**
 * When the wake whose turn failed goes again on its own: its schedule, re-armed by settleScheduledWake, which runs as
 * the turn settles, before its failure is written. Null for any other turn or failure, and once its retries ran out,
 * which ends the schedule. Read pending: it decides the writes.
 * @param {any} rt @param {any} turn @param {any} failure  failureClass’s
 * @returns {{ scheduleId: string, at: number } | null}
 */
export function wakeRetry(rt, turn, failure) {
  const id = turn.asked?.message?.scheduledWakeId;
  if (failure?.kind !== 'network' || typeof id !== 'string') return null;
  const sc = rt.store.pending.schedule(id);
  return sc && !sc.running && sc.attempt ? { scheduleId: id, at: sc.at } : null;
}

/**
 * The session no longer waits for this schedule’s retry: it fired, or ended. @param {any} rt @param {any} sc  the schedule
 */
export function endWakeRetry(rt, sc) {
  const se = rt.store.pending.session(sc.sessionId);
  if (se?.wakeRetry?.scheduleId === sc.id) rt.sessions.update(se.id, { wakeRetry: null });
}
