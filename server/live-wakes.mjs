// The wakes for a process that outlived its turn (#1975; designs/architecture/background-processes.md, “Shutdown and
// restart”, and “When it runs out”): when Postbox itself ends one with work still running, or its Claude Code process
// ends by itself, the agent is woken once and told what stopped. The wake is a stored entry in its inbox (Delivery), so
// it outlives a restart.

import { QUIET } from '../shared/limits.mjs';
import { waitCeiling } from './adapters/claude-stdin.mjs';
import { clipText } from './helpers.mjs';
import { processJobs } from './live-stop.mjs';

/** Why Postbox stopped the work, in the agent’s words; the limit’s says the wait it used. */
const WHY = Object.freeze({
  shutdown: 'Postbox shut down while your background work ran, and stopped it.',
  report: 'Postbox shut down before you had dealt with what your background work reported.',
  // With jobs: after a crash, or a shutdown that couldn’t list the processes and so stopped none (kept-jobs.mjs).
  crash: (/** @type {boolean} */ jobs) =>
    jobs
      ? 'Postbox restarted while your background work ran, and may not have stopped it. It may still be running, but Postbox no longer follows it.'
      : 'Postbox stopped without shutting down while your background work ran.',
  died: (/** @type {boolean} */ _jobs, by = 'Claude Code') => `${by} ended by itself while your background work ran, so that work is lost.`,
  quiet: `Your background work on the host said nothing for ${QUIET.backgroundMax / 3_600_000} hours, so Postbox stopped it.`,
  limit: () =>
    `Your background work ran for ${minutes(waitCeiling(process.env))} after your last turn with nothing new to report, so Postbox stopped it, as Claude Code stops background work it has waited on that long.`,
});

/** What the agent does next. After a crash a job may still run, so starting it again could run it twice. */
const NEXT = Object.freeze({
  shutdown: 'Start it again if it’s still needed.',
  report: 'Read what that work left and say what came of it, if you haven’t. Don’t run it again only for that.',
  crash: 'Check whether each job still runs, by its output or its process, before you start it again.',
  died: 'Check what it finished, and whether a command it left still runs, before you start it again.',
  quiet: 'Check what it finished before you start it again.',
  limit: 'Start it again if it’s still needed, and check on long work from a turn of your own.',
});

/** A wait in words: “10 minutes”. @param {number} ms */
function minutes(ms) {
  const m = Math.max(1, Math.round(ms / 60_000));
  return `${m} minute${m === 1 ? '' : 's'}`;
}

/**
 * What held the process open besides job records: the background subagents and waiting ids its last snapshot listed,
 * and a pending /loop wakeup (claude-stdin.mjs, holding). After a crash only that something did is known: the session
 * waited on background work (`unknown`). owed: the reports of ended work its CLI hadn’t given yet, a turn it had opened to
 * give one among them.
 * names: the subagents and Monitors a closed process lost, as their agent described them.
 * @typedef {{ subagents?: number, looping?: boolean, unknown?: boolean, owed?: number, names?: string[] }} Held
 */

/**
 * Leaves the agent one entry that wakes it and names what stopped, unless it already has one waiting. Nothing if
 * nothing was stopped. `wake: false` when Postbox is closing or starting: Delivery’s start wakes it then. A job the
 * person kept isn’t in `jobs` (processJobs leaves kept ones out), so it isn’t named as stopped.
 * @param {any} rt @param {string} sessionId @param {any[]} jobs @param {keyof typeof WHY} why
 * @param {{ wake?: boolean, held?: Held | null, by?: string }} [o]  by: the harness that ended by itself
 */
export function wakeForStoppedJobs(rt, sessionId, jobs, why, { wake = true, held = null, by = undefined } = {}) {
  const se = rt.store.pending.session(sessionId);
  const lines = [
    ...jobs.map((j) => `- ${j.id}: ${clipText(String(j.label ?? 'Background job'), 200)} (\`${clipText(String(j.command ?? ''), 200)}\`)`),
    ...(held?.subagents ? [`- ${held.subagents === 1 ? 'a background subagent' : `${held.subagents} background subagents`}`] : []),
    ...(held?.names ?? []).map((name) => `- a background subagent or Monitor: ${clipText(name || 'not named', 200)}`),
    ...(held?.looping ? ['- your /loop’s next wakeup, so the loop has ended'] : []),
    ...(held?.owed ? ['- your turn on what background work had reported'] : []),
    ...(held?.unknown && !jobs.length ? ['- background work with no job record, such as a background subagent or a /loop wakeup'] : []),
  ];
  // A retired fork takes no entries (Delivery.send refuses it), and a sweep must not stop at one.
  if (!se || se.retiredFork || !lines.length) return null;
  // One wake for one stop: a clean shutdown’s, then the start’s sweep of the same work, would make two. Only a waiting
  // one counts: a wake already delivered doesn’t stop a later stop from waking the agent.
  if (rt.delivery.inbox(sessionId).some((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs)) return null;
  const reason = WHY[why];
  // After a crash a job may still run, so the agent checks it first; with no job to name (a subagent or a wakeup), the
  // work has ended, as the crash ended its process.
  const next = why === 'crash' && !jobs.length ? 'That work has ended. Start it again if it’s still needed.' : NEXT[why];
  // With no job to name, the crash ended that work with its process: no “may still be running” before “has ended”.
  const text = `${typeof reason === 'function' ? reason(jobs.length > 0, by) : reason} ${why === 'crash' ? 'What it followed' : 'What it stopped'}:\n${lines.join('\n')}\n${next}`;
  const message = { kind: 'notice', text, stoppedJobs: jobs.map((j) => j.id) };
  const threadId = jobs[0]?.threadId ?? se.threadId;
  return rt.delivery.send({ sessionId, threadId, source: 'check', text: 'Background work stopped', message }, { wake });
}

/**
 * A turn’s Claude Code process closed by itself with background work in it: a crash, or a subagent the CLI stopped.
 * @param {any} rt @param {any} turn  the process’s first
 * @param {{ names: string[], jobs: boolean, by?: string }} lost  its subagents and Monitors, and whether its commands went with it
 */
export function wakeForLostWork(rt, turn, { names, jobs, by }) {
  wakeForStoppedJobs(rt, turn.sessionId, jobs ? processJobs(rt, turn.sessionId) : [], 'died', { held: { names }, by });
}

/**
 * What held the process open as the running turn’s message went in, and still does: an earlier turn’s work. None for the
 * process’s first turn. @param {any} before @param {any} now @returns {Held}
 */
function fromEarlier(before, now) {
  if (!before || !now) return {};
  const still = (before.ids ?? []).filter((/** @type {string} */ id) => now.ids?.includes(id));
  return { subagents: still.length, looping: before.looping && now.looping, owed: Math.min(before.owed ?? 0, now.owed ?? 0) };
}

/**
 * At a clean shutdown, before an agent’s turn or its live process is stopped: the background work nothing given again after
 * the start would tell it of (wakeAfterShutdown). A turn that took a message has it given again, which covers the work it
 * started itself, and no other. A turn the CLI opened itself took none, so what it was to report is owed too (#2898),
 * unless a /loop’s wakeup opened it.
 * @param {any} rt @param {string} sessionId @param {any} [turn]  its running turn
 */
export function workAtShutdown(rt, sessionId, turn) {
  const execution = rt.running.executionOf(sessionId);
  const now = execution?.control.holding?.() ?? {};
  const jobs = processJobs(rt, sessionId);
  if (turn && turn.kind !== 'cli') return { jobs: jobs.filter((/** @type {any} */ j) => j.turnId !== turn.id), held: fromEarlier(execution?.before, now) };
  return { jobs, held: turn && !now.woke ? { ...now, owed: Math.max(now.owed ?? 0, 1) } : now };
}

/**
 * At a clean shutdown: one wake for after the start, naming what stopped (workAtShutdown).
 * @param {any} rt @param {string} sessionId @param {{ jobs: any[], held: Held }} work
 */
export function wakeAfterShutdown(rt, sessionId, { jobs, held }) {
  const ran = jobs.length || held.subagents || held.looping;
  return wakeForStoppedJobs(rt, sessionId, jobs, ran ? 'shutdown' : 'report', { wake: false, held });
}

/**
 * At the start, before the restart’s sweep settles what was running (settleInterrupted): a session whose jobs were running with no turn open that a
 * restart reopens (no entry taken) had a live process between turns, and the crash ended it.
 * @param {any} rt
 */
export function wakeAfterCrash(rt) {
  for (const se of Object.values(rt.s.sessions)) {
    if (rt.delivery.inbox(se.id).some((/** @type {any} */ e) => e.state === 'taken')) continue; // its turn is resent
    // A session whose process ran on past its turn had a live process between turns: its stored record (liveProcess,
    // set when it outlived the turn) or, while a message would have waited for it, its wait (waitingOnProcess).
    const ranOn = se.liveProcess || se.background;
    wakeForStoppedJobs(rt, se.id, processJobs(rt, se.id), 'crash', { wake: false, held: ranOn ? { unknown: true } : null });
  }
}

/**
 * Leaves the agent one entry waking it when commitTurn couldn’t commit its worktree at the end of a turn, so it knows
 * its branch doesn’t hold the work and keeps the uncommitted changes safe. Deduplication of repeated identical refusals
 * is handled by commitTurnAndReport; here we only avoid queuing a duplicate while the same refusal is still waiting.
 * @param {any} rt @param {any} turn @param {{ where: string, why: string }[]} refused @param {string} branch
 */
export function wakeForUncommittedWork(rt, turn, refused, branch) {
  const se = rt.store.pending.session(turn.sessionId);
  if (!se || se.retiredFork || !refused.length) return null;
  const key = JSON.stringify(refused.map((r) => [r.where, r.why]));
  if (rt.delivery.inbox(turn.sessionId).some((/** @type {any} */ e) => e.state === 'waiting' && e.message?.uncommittedKey === key)) return null;
  const list = refused.map((r) => `- ${r.where}: ${r.why}`).join('\n');
  const text = [
    `Postbox didn’t commit your work at the end of your turn, so it stays uncommitted on disk and isn’t on branch ${branch}:`,
    list,
    `Keep your uncommitted changes safe (don’t discard them or use \`git stash\`). Commit them or move them onto ${branch} safely, and update your team if you told them the work was already on your branch.`,
  ].join('\n');
  const message = { kind: 'notice', text, uncommittedWork: true, uncommittedKey: key };
  return rt.delivery.send(
    { sessionId: turn.sessionId, threadId: turn.threadId, source: 'check', text: 'Uncommitted work left behind', message },
    { wake: !turn.abort.signal.aborted },
  );
}
