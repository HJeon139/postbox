// A turn's background jobs (#129): what its adapter reports of each, a job's end and the step that shows it, the jobs
// that went with their CLI, and those a restart leaves behind. Jobs Postbox kept running after a Stop are watched in
// server/kept-jobs.mjs. Each exported function here takes the runtime first.

import { cutText } from '../shared/text-parts.mjs';
import { tailOf } from './child-command.mjs';
import { recheckChild } from './child-recheck.mjs';
import { clipText } from './helpers.mjs';
import { keptGroupsOf } from './kept-jobs.mjs';
import { liveStored } from './live-buffer.mjs';
import { wakeForStoppedJobs } from './live-wakes.mjs';
import { stepState } from './step-text.mjs';

/** The background jobs Postbox keeps on a session, at most. */
const MAX_JOBS = 50;
// Postbox never kills a job you kept (#164), but one with no process left under its agent couldn’t be kept either.
const KEEP_LOST = 'Postbox couldn’t find its process to keep it running: it may have ended with the agent, and Postbox can’t show it or stop it.';
/** What the person and the agent are told when Postbox couldn’t tell which of a turn’s processes a kept job was (#164). */
const keepUnsure = (n) => `Postbox couldn’t tell which of ${n} processes is this job, so it kept them all running; stopping the job stops them all.`;

/** A turn’s background jobs still running under its CLI (not those Postbox kept running after an earlier Stop). */
export function runningJobs(rt, sessionId, turnId) {
  // Pending: a job recorded behind a held commit is one Stop keeps or tells of (#623).
  return (rt.store.pending.session(sessionId)?.jobs ?? []).filter((j) => j.turnId === turnId && j.state === 'running' && !j.kept);
}

/** How the note that a job runs on starts, so its end can take back one the agent hasn’t read. @param {any} job */
const runsOn = (job) => `Your background job ${job.id} (\`${clipText(job.command, 200)}\`) runs on:`;
/** How a kept job’s note begins, so its end can take it back. @param {{ id: string, command: string }} job */
const stillRunning = (job) => `Your background job ${job.id} (\`${clipText(job.command, 200)}\`) is still running:`;

/**
 * The progress steps running now may follow the job a turn leaves, so they run on with it (#129), beside those that
 * another thread’s turn left: each stalls when the last job ends (endJob).
 * @param {any} rt @param {any} turn @param {string} sessionId
 */
function holdSteps(rt, turn, sessionId) {
  const now = runningProgress(rt, turn.threadId, sessionId);
  rt.sessions.update(sessionId, ({ heldSteps: had }) => {
    const also = [...new Set([had?.threadId, ...(had?.also ?? [])])].filter((id) => id && id !== turn.threadId);
    return { heldSteps: { threadId: turn.threadId, keys: [...new Set([...(had?.keys ?? []), ...now])], ...(also.length ? { also } : {}) } };
  });
}

/**
 * A job left running on its host when its turn ended at the reply (#1614): the host says when it has ended
 * (server/remote/turns-jobs.mjs), and the agent’s next turn hears that it runs on, against what its CLI will say.
 * @param {any} rt @param {any} turn @param {any} job  its record
 */
function leftOnHost(rt, turn, job) {
  if (job.kept || !turn.remote?.current) return;
  const host = { hostId: turn.remote.hostId, turn: turn.remote.current };
  rt.sessions.update(job.sessionId, (/** @type {any} */ s) => ({
    jobs: (s.jobs ?? []).map((/** @type {any} */ x) => (x.id === job.id ? { ...x, kept: true, host } : x)),
  }));
  holdSteps(rt, turn, job.sessionId);
  rt.ledger.jobUpdate(job, { kept: true });
  rt.sessions.tell(
    job.sessionId,
    `${runsOn(job)} your turn ended at your reply, and the job didn’t. If your CLI says it was stopped, that’s only because the process that started it has ended: it wasn’t stopped.${job.outputFile ? ` Its output is in ${job.outputFile}.` : ''} You’re woken when it ends.`,
  );
  rt.remote.watchJobs();
}

/** Why a job runs on though its turn’s CLI is gone, for its agent. left: a command of its own left it running. @param {any} turn @param {any} j */
function whyKept(turn, j) {
  if (j.left) return `a command of yours left it running in the background when it ended. If it isn’t needed, end it with stop_job { id: "${j.id}" }`;
  return turn.stopReason === 'send-now'
    ? 'a message sent with Send now ended your last turn, but not this job'
    : 'the person stopped your last turn and kept this job running';
}

/** What the agent hears of a kept job’s end: one its own command left wakes it (#1614); one the person kept doesn’t. @param {any} j */
const endsHow = (j) =>
  j.left
    ? 'You’re woken once when it ends.'
    : 'when it ends, Postbox tells you on your next turn. Its end doesn’t start one: if you need its result, call schedule_wake to look.';

/** What the adapter reports about a background job (ctx.job), bounded. */
export function recordJob(rt, turn, j) {
  // Pending: a job recorded a moment ago, behind a held commit, is the one this report updates, not a new one (#623).
  const se = rt.store.pending.session(turn.sessionId);
  if (!se || !j || typeof j.id !== 'string' || !j.id) return;
  const id = j.id.slice(0, 60);
  const old = (se.jobs ?? []).find((x) => x.id === id);
  if (!old) {
    if (j.state !== 'running') return;
    const job = {
      id,
      sessionId: se.id,
      turnId: turn.id,
      threadId: turn.threadId,
      itemId: turn.first,
      toolUseId: String(j.toolUseId ?? '').slice(0, 100),
      label: clipText(String(j.label ?? 'Background job'), 200),
      // Whole, up to a bound: Postbox finds the job’s process by its command.
      command: String(j.command ?? '').slice(0, 8000),
      outputFile: typeof j.outputFile === 'string' && j.outputFile ? cutText(j.outputFile, 1000) : null,
      startedAt: Date.now(),
      state: 'running',
    };
    // At the bound, the oldest job Postbox didn’t keep goes first: a kept one has no other record.
    rt.sessions.update(se.id, (s) => {
      const all = [...(s.jobs ?? []), job];
      const drop = all.length > MAX_JOBS ? all.find((x) => !x.kept) : null;
      return { jobs: drop ? all.filter((x) => x !== drop) : all };
    });
    return;
  }
  if (j.kept === true && j.onHost === true) return leftOnHost(rt, turn, old);
  const groups = j.kept === true ? keptGroupsOf(j) : [];
  if (groups.length) {
    turn.keptAny = true;
    // left: a command of the agent’s own left it running, so its end wakes the agent (#1614), as no CLI will report it.
    const left = j.left === true ? { left: true } : {};
    rt.sessions.update(se.id, (s) => ({ jobs: (s.jobs ?? []).map((x) => (x.id === id ? { ...x, kept: true, pgid: groups[0].pgid, groups, ...left } : x)) }));
    // Postbox couldn’t tell which of the turn’s processes was the job, so it kept them all (#164): say so.
    const unsure = groups.length > 1 ? keepUnsure(groups.length) : null;
    if (unsure) setJobStep(rt, old, { detail: unsure });
    rt.ledger.jobUpdate(old, { kept: true });
    // Its CLI is gone, so nothing would tell the agent: its next turn hears it’s still running, and why it ran on. Claude
    // Code, resumed, marks a background command it has no end for as stopped, and says so to the agent (#249).
    // A step that follows it reads as running on (#129): the agent leaves it running, rather than closing it as failed.
    rt.sessions.tell(
      se.id,
      `${stillRunning({ id, command: old.command })} ${whyKept(turn, j)}. If your CLI says it was stopped, that’s only because the process that started it has ended: it wasn’t stopped.${unsure ? ` ${unsure}` : ''}${old.outputFile ? ` Its output is in ${old.outputFile}.` : ''} They can stop it from the conversation. If a progress step follows it, leave that step running while the job runs: ${endsHow(j)}`,
    );
    rt.watchKept();
    return;
  }
  if (typeof j.state === 'string' && j.state !== 'running') {
    const lost = turn.keepJobs.has(id) && !old.kept;
    endJob(rt, se.id, id, old.stopping || lost ? 'stopped' : j.state, lost ? KEEP_LOST : null, { wake: j.wake ?? null });
  }
}

/**
 * A job ended: it leaves the session’s list, and its step shows how.
 * @param {any} rt  the runtime
 * @param {string} sessionId @param {string} jobId @param {string} state @param {string|null} [detail]
 * @param {{ by?: 'you' | null, tell?: boolean, wake?: Ended | null }} [opts]  tell: false when the agent hears it another
 *   way, or is gone; wake: how it ended, when its harness starts no turn to report it (Codex), so its agent is woken with it
 */
export function endJob(rt, sessionId, jobId, state, detail = null, { by = null, tell = true, wake = null } = {}) {
  // Pending, so a job ended or kept behind a held commit is seen (#957).
  const se = rt.store.pending.session(sessionId);
  const job = se?.jobs?.find((j) => j.id === jobId);
  if (!se || !job) return;
  // Work says how it ended too: its turn may have ended thinking it was still running (#164).
  rt.ledger.jobUpdate(job, { state, by });
  rt.sessions.update(sessionId, (s) => ({
    jobs: (s.jobs ?? []).filter((j) => j.id !== jobId),
    // It no longer runs on, if its agent hasn’t been told that yet: the turn its end starts reads no “still running”.
    ...(job.host ? { context: (s.context ?? []).filter((x) => !x.startsWith(`[Postbox] ${runsOn(job)}`)) } : {}),
    ...(job.left ? { context: (s.context ?? []).filter((x) => !x.startsWith(`[Postbox] ${stillRunning(job)}`)) } : {}),
  }));
  if (rt.keptPoll && !rt.keptJobs().length) {
    clearInterval(rt.keptPoll);
    rt.keptPoll = null;
  }
  // A kept job’s step loses what it said while running (keepUnsure); another’s keeps why its CLI said it failed.
  setJobStep(rt, job, { state: stepState(state), ms: Date.now() - job.startedAt, ...(detail || job.kept ? { detail } : {}) });
  // A job its turn left running held a child that failed: it closes now, as its end starts no turn for it (#2548).
  recheckChild(rt, sessionId);
  // One its own command left ended by itself: the agent is woken once, as a check (#1614). The person’s Stop wakes no one.
  if (wake ? state !== 'stopped' : job.left && tell && state === 'done') wakeAtEnd(rt, se, job, wake);
  // A job Postbox kept running ended after its CLI had gone, so the agent hears it on its next turn.
  else if (job.kept && tell)
    rt.sessions.tell(
      sessionId,
      `Your background job ${job.id} (\`${clipText(job.command, 200)}\`) ${by === 'you' ? 'was stopped by the person' : 'has ended'}.${job.outputFile ? ` Its output is in ${job.outputFile}.` : ''}`,
    );
  // The last job kept running has ended: the progress steps held running with it (stop) stall now, as they would have
  // when its turn ended, or when the turn running now ends (stallSteps).
  const now = rt.store.pending.session(sessionId);
  const held = now?.heldSteps;
  if ((job.kept || detail === KEEP_LOST) && held && !(now.jobs ?? []).some((j) => j.kept)) {
    rt.sessions.update(sessionId, { heldSteps: null });
    const stall = (threadId) => rt.checks.stallSteps({ threadId }, rt.store.pending.session(sessionId));
    const problems = rt.turns.has(sessionId) ? [] : [held.threadId, ...(held.also ?? [])].flatMap(stall);
    if (problems.length)
      rt.sessions.tell(
        sessionId,
        `Your background job ${job.id} ended while progress steps were running:\n${problems.map((p) => `- Block “${p.scope.title ?? p.scope.id}” (id ${p.scope.id}): ${p.message}`).join('\n')}`,
      );
  }
}

/** The keys (`item:step`) of a session’s progress steps running in a thread. */
export function runningProgress(rt, threadId, sessionId) {
  return rt.store.pending
    .items(threadId)
    .filter((it) => it.kind === 'block' && it.valid && it.sessionId === sessionId && it.block.type === 'progress')
    .flatMap((it) => it.block.steps.filter((s) => s.state === 'running').map((s) => `${it.id}:${s.id}`));
}

/** Changes a job’s step: in its turn while that runs, else in the reply it’s on. */
export function setJobStep(rt, job, patch) {
  const live = rt.turns.get(job.sessionId);
  const turn = live?.id === job.turnId ? live : null;
  const steps = turn ? turn.steps : rt.store.pending.item(job.threadId, job.itemId)?.activity?.steps;
  if (!Array.isArray(steps)) return;
  const next = steps.map((st) => (st.id === job.toolUseId ? { ...st, ...patch } : st));
  if (turn) turn.steps = next;
  const step = job.itemId ? next.find((st) => st.id === job.toolUseId) : null;
  if (!step) return;
  rt.store.emit('item.patch', { threadId: job.threadId, id: job.itemId, activityStep: step });
  liveStored(turn, job.itemId, step);
}

/** Jobs nothing reported the end of went with their CLI (SIGKILL, or a crash), unless Postbox kept them running. */
export function settleJobs(rt, turn) {
  // Pending: a job recorded behind a held commit went with its CLI too, and one kept there still counts (#623).
  for (const j of [...(rt.store.pending.session(turn.sessionId)?.jobs ?? [])])
    if (j.turnId === turn.id && j.state === 'running' && !j.kept) endJob(rt, turn.sessionId, j.id, 'stopped', turn.keepJobs.has(j.id) ? KEEP_LOST : null);
  // Keep running kept none of them after all (KEEP_LOST): its reply doesn’t say they kept running (#249). One that was
  // kept counts though it’s been stopped since, from its row.
  if (turn.stopReason !== 'kept-jobs' || turn.keptAny || rt.store.pending.session(turn.sessionId)?.jobs?.some((j) => j.turnId === turn.id && j.kept)) return;
  turn.stopReason = 'stop';
  for (const it of rt.store.pending.turnItems(turn.threadId, turn.id))
    if (it.stopReason === 'kept-jobs') rt.threads.patchItem(turn.threadId, it.id, { stopReason: 'stop' });
}

/**
 * After a restart, no background job Postbox knew of here is its to track any more. One left on a host is (turns-jobs.mjs).
 * A crash, or a shutdown that couldn’t list the processes, leaves a job recorded here unstopped, so it may run on.
 * One its agent’s own command left was promised a wake at its end, so its agent is woken once after the start (#1614).
 */
export function expireStaleJobs(rt) {
  for (const se of Object.values(rt.s.sessions)) {
    const jobs = (se.jobs ?? []).filter((/** @type {any} */ x) => !x.host);
    for (const j of jobs)
      endJob(rt, se.id, j.id, 'stopped', 'Postbox restarted while it ran. If Postbox couldn’t stop it first, it may still be running.', {
        tell: !j.left,
      });
    const left = jobs.filter((/** @type {any} */ j) => j.left);
    if (left.length) wakeForStoppedJobs(rt, se.id, left, 'crash', { wake: false });
  }
}

/** @typedef {{ exitCode: number | null, output: string }} Ended */
/** A job’s exit code and the end of what it printed. @param {Ended} ended */
const howEnded = ({ exitCode, output }) =>
  `\n\nExit code: ${exitCode ?? 'unknown'}${output.trim() ? `\n\nThe end of its output:\n\n${tailOf(output.trimEnd())}` : ''}`;

/** Wakes a job’s agent once at its end, as a host’s job does (remote/turns-jobs.mjs). @param {any} rt @param {any} se  as endJob read it @param {any} job @param {Ended | null} ended */
function wakeAtEnd(rt, se, job, ended) {
  if (se.retiredFork) return;
  const text = `Your background job ${job.id} (\`${clipText(job.command, 200)}\`) has ended.${job.outputFile ? ` Its output is in ${job.outputFile}.` : ''} Check what it did, and finish what you left for when it ended.${ended ? howEnded(ended) : ''}`;
  rt.delivery.send({ sessionId: se.id, threadId: job.threadId, source: 'check', text: 'Background job ended', message: { kind: 'notice', text } });
}
