// The wakes for a process that outlived its turn (#1975, slice 2, part 3; designs/architecture/background-processes.md,
// “Shutdown and restart”, and “When it runs out”). Between turns the agent is idle, and its guide says it’s woken when
// its job ends. So when Postbox itself ends such a process with jobs still running (a clean shutdown, a crash, the
// limit), the agent is woken once and told which jobs stopped: on `main` the restart’s resend of the waiting turn, or
// the turn’s own end, told it. The wake is a stored entry in the agent’s inbox (Delivery), so it outlives a restart, and
// Delivery’s start wakes the agent from it once Postbox is up.

import { clipText } from './helpers.mjs';
import { processJobs } from './live-stop.mjs';

/** Why Postbox stopped the jobs, in the agent’s words. */
const WHY = Object.freeze({
  shutdown: 'Postbox shut down while your background work ran, and stopped it.',
  crash: 'Postbox stopped without shutting down while your background work ran. It may still be running, but Postbox no longer follows it.',
  limit: 'Your background work waited past its limit with nothing else to do, and Postbox ended it, as the CLI ends it at its ceiling.',
});

/** What the agent does next. After a crash a job may still run, so starting it again could run it twice. */
const NEXT = Object.freeze({
  shutdown: 'Start them again if they’re still needed.',
  crash: 'Check whether each still runs, by its output or its process, before you start it again.',
  limit: 'Start them again if they’re still needed.',
});

/**
 * Leaves the agent one entry that wakes it and names `jobs`, unless it already has one waiting. `wake: false` when
 * Postbox is closing or starting: Delivery’s start wakes it then.
 * @param {any} rt @param {string} sessionId @param {any[]} jobs @param {keyof typeof WHY} why @param {{ wake?: boolean }} [o]
 */
export function wakeForStoppedJobs(rt, sessionId, jobs, why, { wake = true } = {}) {
  const se = rt.store.pending.session(sessionId);
  // A retired fork takes no entries (Delivery.send refuses it), and a sweep must not stop at one.
  if (!se || se.retiredFork || !jobs.length) return null;
  // One wake for one stop: a clean shutdown’s, then the start’s sweep of the same jobs, would make two.
  if (rt.delivery.inbox(sessionId).some((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs)) return null;
  const listed = jobs.map((j) => `- ${j.id}: ${clipText(String(j.label ?? 'Background job'), 200)} (\`${clipText(String(j.command ?? ''), 200)}\`)`);
  const text = `${WHY[why]} ${why === 'crash' ? 'The jobs it followed' : 'The jobs it stopped'}:\n${listed.join('\n')}\n${NEXT[why]}`;
  const message = { kind: 'notice', text, stoppedJobs: jobs.map((j) => j.id) };
  const threadId = jobs[0].threadId ?? se.threadId;
  return rt.delivery.send(
    { sessionId, threadId, source: 'check', text: `${jobs.length} background job${jobs.length === 1 ? '' : 's'} stopped`, message },
    { wake },
  );
}

/**
 * At a clean shutdown, before a live process is stopped: its jobs, for the wake after the start.
 * @param {any} rt @param {string} sessionId
 */
export function wakeAfterShutdown(rt, sessionId) {
  return wakeForStoppedJobs(rt, sessionId, processJobs(rt, sessionId), 'shutdown', { wake: false });
}

/**
 * At the start, before the background jobs are expired: a session whose jobs were running with no turn open that a
 * restart reopens (no entry taken) had a live process between turns, and the crash ended it.
 * @param {any} rt
 */
export function wakeAfterCrash(rt) {
  for (const se of Object.values(rt.s.sessions)) {
    if (rt.delivery.inbox(se.id).some((/** @type {any} */ e) => e.state === 'taken')) continue; // its turn is resent
    wakeForStoppedJobs(rt, se.id, processJobs(rt, se.id), 'crash', { wake: false });
  }
}
