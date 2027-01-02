// The runtime’s side of a Claude Code process that outlives its turn (#1975; designs/508/1975-live-process.md, “The
// execution”): a turn the CLI starts in it is a Postbox turn from its `init` to its own `result`, unless cliTurn turns it
// down (Postbox closing, the process retiring, a run clock holding the agent, a store that can’t be written, or its
// session deleted). One that starts while a Postbox turn holds the agent opens once that turn ends (afterTurnIn). The
// process’s exit settles their jobs (turnExited) and releases what waited.

import { tierOf } from '../shared/model-setting.mjs';
import { workFolder } from './adapters/folder.mjs';
import { effortOf, modelOf } from './adapters/setup.mjs';
import { settleAtExit } from './background-period.mjs';
import { enters, heldEnters } from './live-admit.mjs';
import { endLiveProcess, processJobs, releaseHeld } from './live-stop.mjs';
import { wakeForStoppedJobs } from './live-wakes.mjs';
import { narrowedSince } from './narrow-save.mjs';
import { joinProcess } from './prompt-asker.mjs';
import { adapterContext } from './turn-context.mjs';
import { endTurn } from './turn-finish.mjs';
import { atWork, newTurn } from './turn-new.mjs';
import { turnExited } from './turn-stop.mjs';
import { answerCall, seeCall } from './turn-work.mjs';

/**
 * What the adapter is given, as `ctx.live`, for a turn in a process that can outlive it.
 * @param {any} rt @param {any} turn  the turn the process started for @param {any} execution  its record (Running)
 * @param {{ adapter: any, persona: any }} how
 */
export function liveHooks(rt, turn, execution, how) {
  return {
    /** The turn ended at its result, and the process runs on. */
    outlives: () => {
      execution.outlived = true;
      // The page reads it: a changed model or effort waits for this process to exit (shared/agent-facts.mjs).
      // The model and effort it started with: a change to the setting waits for this process to exit.
      const p = how.persona;
      const tier = tierOf(p);
      const ran = { model: tier ? turn.model : modelOf(p), ...(tier ? { setting: tier } : {}) };
      const started = { backend: p.backend, ...ran, effort: effortOf(p), contextWindow: p.contextWindow ?? null };
      rt.sessions.update(turn.sessionId, { liveProcess: started });
    },
    /** The CLI started a turn of its own: a Postbox turn for it, null if none can start (Postbox closing), or 'busy'
     * while a Postbox turn holds the agent, until afterTurnIn. */
    open: () => cliTurn(rt, turn, execution, how),
    /** What reaches the process with no turn running: Stop with the person’s jobs choice, and one job’s Stop. */
    control: (/** @type {any} */ c) => Object.assign(execution.control, c),
    /** A background subagent’s call shown with no turn running, and its result: what its permission prompt can be for
     * (prompt-asker.mjs). @param {{ id: string, name: string, input: unknown, parent: string }} call */
    subagentCall: (/** @type {any} */ call) => seeCall(execution.asker, call),
    subagentAnswer: (/** @type {string} */ id) => answerCall(execution.asker, id),
    /** Whether Postbox has decided to end the process (Stop, the limit, shutdown). */
    retiring: () => execution.retiring,
    /** Postbox has decided to end the process itself (the limit): its token is refused from now, and its jobs are kept
     * for the wake at the exit. */
    retire: () => {
      rt.running.retire(turn.sessionId);
      execution.atLimit = { jobs: processJobs(rt, turn.sessionId), held: execution.control.holding?.() ?? null };
    },
    /** Whether a message waits for the agent that this turn’s end would let in: none while Postbox finishes (#2898). */
    messageWaits: () => !rt.running.finishing && rt.delivery.wantsTurn(turn.sessionId),
    /** Whether a save has narrowed its grant since it started, so it mustn’t run on past its first turn (#2173). */
    narrowed: () => narrowedSince(rt, turn.sessionId, execution),
    /** What the stdin rule holds the process for changed with no turn running (a report owed, or paid): whether a
     * message can enter it now may have changed too, and with it how the agent reads. */
    changed: () => letHeldIn(rt, turn.sessionId, execution),
    /** The process exited. */
    exited: () => processGone(rt, turn.sessionId, execution, turn.threadId),
    /** The process replayed a line written into the turn: what it carried is marked as accepted (Delivery.accepted), all
     * the turn took for its own message, or only `entries` for one written into it later. @param {string[]} [entries] */
    accepted: (/** @type {string[] | undefined} */ entries) => rt.delivery.accepted(turn.sessionId, turn.id, entries),
  };
}

/**
 * A turn the CLI started itself, from its `init`: in the thread of the process’s first turn, holding the process’s
 * token, ending at its own result. It asked for nothing, so it moves nothing on and needs no reply: it shows in the
 * room only if it posts (background-processes.md, “What the room shows of a turn the CLI starts itself”).
 * @param {any} rt @param {any} first @param {any} execution @param {{ adapter: any, persona: any }} how
 * @returns {{ ctx: any, settle: (err: any) => void } | null | 'busy'}
 */
function cliTurn(rt, first, execution, { adapter, persona }) {
  // A run clock that holds the agent (paused, or past its budget) starts none of its turns, the CLI’s included.
  // Nor one while the store can’t be written: what it posted, a reload would discard (#1975; the outage stops the process).
  if (rt.closing || execution.retiring || rt.runClock?.holds(first.sessionId) || !rt.store.writable) return null;
  const se = rt.store.pending.session(first.sessionId) ?? rt.session(first.sessionId);
  if (!se) return null;
  // A Postbox turn holds the agent: begun for a message not written into the process yet, or ended at its result and
  // not yet closed. The CLI’s turn opens when that one ends (afterTurnIn), so what it says isn’t lost (#2791).
  if (rt.turns.has(first.sessionId)) return 'busy';
  const turn = newTurn(se, { kind: 'cli', text: '' }, persona, { where: first.threadId, slash: false, summarizeTo: null, asked: null });
  turn.token = execution.token;
  // Claude Code opens it to report what came of a background job, so an ending reaction doesn’t end it first (#2517,
  // ending-reaction.mjs), as for a turn woken by a result.
  turn.untold = true;
  joinProcess(turn, execution);
  turn.exited = execution.gone;
  rt.running.begin(turn);
  const project = rt.s.projects[rt.s.threads[se.threadId]?.projectId] ?? null;
  rt.ledger.startTurn(turn, { se, folder: workFolder(adapter, persona, project), projectFolder: project?.folder ?? null });
  atWork(rt, se, turn, { takesAllowOnce: false });
  const ctx = Object.assign(adapterContext(rt, se, turn), { rawTail: turn.rawTail, readFiles: [] });
  void turn.exited.then(() => turnExited(rt, turn));
  return {
    ctx,
    settle: (err) => {
      endTurn(rt, turn, err);
      // One that posted is the process’s last reply now, which an idle Stop’s line goes under (stoppedLine).
      noteLastReply(rt, turn, execution);
      letHeldIn(rt, first.sessionId, execution);
    },
  };
}

/**
 * A Postbox turn that held the agent ended, in this process or kept out of it: a turn the CLI started meanwhile opens
 * now, before anything that waited enters (#2791), and the agent reads as waitingOnProcess says.
 * @param {any} rt @param {string} sessionId @param {any} execution
 */
export function afterTurnIn(rt, sessionId, execution) {
  execution.control.resume?.();
  waitingOnProcess(rt, sessionId, execution);
}

/**
 * After a turn ends in a process that runs on, the agent shows what main shows while a turn waits on its background
 * work (#189): state “tool” with `background`, which the ring reads as “Waiting on background work”. So the person sees
 * why a message for it waits, though no turn runs (2a). From 2b, only while a message would wait: one that can enter
 * the process now leaves the agent free. Nothing if the process has gone, or a turn runs again.
 * @param {any} rt @param {string} sessionId @param {any} execution
 */
export function waitingOnProcess(rt, sessionId, execution) {
  if (!execution.outlived || execution.retiring || rt.running.executionOf(sessionId) !== execution || rt.turns.has(sessionId)) return;
  const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
  if (!se || se.state === 'needs' || se.state === 'failed') return; // what needs the person, or a failure, shows first
  // A process a message can enter now (2b, live-admit.mjs) holds no one up: the agent is free, and the ring reads its
  // jobs as it does a kept job’s (shared/agent-state.mjs). Only one a message would wait for says so.
  if (enters(rt, se, execution, { kind: 'user', text: '' }, { summarizeTo: null })) {
    if (se.state === 'tool' && se.background) rt.sessions.update(sessionId, { state: 'idle', background: false, currentStep: null });
    return;
  }
  rt.sessions.update(sessionId, { state: 'tool', background: true, currentStep: 'Waiting on background work' });
}

/**
 * A turn the CLI started itself ended in a process that runs on, or a job’s report came or became owed: what waited only
 * for the report goes in, in order, and the agent reads as waitingOnProcess says. What still can’t enter waits on, and so
 * does all behind it. In a microtask, once the output read with this event is read too: another job’s end, or the start of its
 * report’s turn, may be right behind (#2790).
 * @param {any} rt @param {string} sessionId @param {any} execution
 */
export function letHeldIn(rt, sessionId, execution) {
  waitingOnProcess(rt, sessionId, execution);
  if (!execution.held.length) return;
  queueMicrotask(() => {
    const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
    if (!se || !heldEnters(rt, se, execution)) return;
    releaseHeld(rt, sessionId, execution);
    waitingOnProcess(rt, sessionId, execution); // one that started no turn (its run clock holds it) leaves the agent free
  });
}

/**
 * The live process exited: its record goes, the progress steps held while it ran stall, and what waited for it is
 * released in order, as a turn’s end releases what
 * waited on it (takePending). A turn still running takes them on its own queue, as waitsBehind gives it any message. A
 * process that isn’t the session’s live one any more only settles its own exit.
 * @param {any} rt @param {string} sessionId @param {any} execution
 */
export function processGone(rt, sessionId, execution, threadId = null) {
  const live = rt.running.executionOf(sessionId) === execution;
  rt.running.closeExecution(sessionId, execution);
  // The cards its subagents waited on (outlivesTurn): nobody reads the answer now.
  rt.turnService.asks.expirePermissions(sessionId, undefined, {}, (/** @type {any} */ w) => w.process !== execution);
  // A record the watchdog dropped, or one replaced since: what still waited on it goes on, not lost (releaseHeld).
  if (!live) return releaseHeld(rt, sessionId, execution);
  endLiveProcess(rt, sessionId);
  const se = rt.store.pending.session(sessionId) ?? rt.s.sessions[sessionId];
  // What it wrote since its last turn settled, which no turn will settle now (background-period.mjs).
  settleAtExit(rt, se, execution);
  if (!se) return;
  // It no longer waits on background work (waitingOnProcess), unless a turn runs again.
  // An idle Stop’s question and its “Stopping” go too (live-stop.mjs).
  const waiting = (se.state === 'tool' && se.background) || se.state === 'stopping';
  if (!rt.turns.has(sessionId) && waiting) rt.sessions.update(sessionId, { state: 'idle', currentStep: '', stopAsk: null });
  else if (se.stopAsk && !se.stopAsk.turnId) rt.sessions.update(sessionId, { stopAsk: null });
  // The progress steps held while it ran (stallSteps) stall now, in every thread a turn of it ran in, and so a period
  // showed steps in (settlePeriod), and the agent is told at its next turn. A turn still running stalls its own.
  const running = rt.turns.get(sessionId)?.threadId;
  const threads = [...new Set([threadId, ...(execution.threads ?? [])])].filter((id) => id && id !== running);
  const problems = threads.flatMap((id) => rt.checks.stallSteps({ threadId: id }, rt.store.pending.session(sessionId)));
  if (problems.length)
    rt.sessions.tell(
      sessionId,
      `Your background work ended while progress steps were running:\n${problems.map((/** @type {any} */ p) => `- Block “${p.scope.title ?? p.scope.id}” (id ${p.scope.id}): ${p.message}`).join('\n')}`,
    );
  if (execution.stopped) stoppedLine(rt, execution);
  releaseHeld(rt, sessionId, execution);
  rt.bus.emit('process.gone', { sessionId });
  // The limit ended it with jobs running: the agent is woken once, and told which (live-wakes.mjs).
  if (execution.atLimit) wakeForStoppedJobs(rt, sessionId, execution.atLimit.jobs, 'limit', { held: execution.atLimit.held });
}

/**
 * A turn that ran in the process ended: one that posted is the process’s last reply now, which an idle Stop’s line goes
 * under (stoppedLine). Every kind of turn: the first, a message written in (2b), and one the CLI started itself.
 * @param {any} rt @param {any} turn @param {any} execution
 */
export function noteLastReply(rt, turn, execution) {
  if (replyOf(rt, turn.threadId, turn.id)) execution.lastTurn = { threadId: turn.threadId, turnId: turn.id };
}

/** The newest reply a turn posted with words of its own (not one that only ran tools), or undefined. @param {any} rt @param {string} threadId @param {string} turnId */
const replyOf = (rt, threadId, turnId) =>
  rt.store.pending.turnItems(threadId, turnId).findLast((/** @type {any} */ it) => it.kind === 'agent' && String(it.text ?? '').trim() !== '');

/**
 * An idle Stop ended the process: the last reply it ran a turn for says who stopped its background work, and when
 * (`processStopped`, app/js/reply-stop.mjs), as a stopped turn’s reply says it stopped (#2182). That reply was done;
 * it stays done. @param {any} rt @param {any} execution
 */
function stoppedLine(rt, execution) {
  const last = execution.lastTurn;
  const reply = last && replyOf(rt, last.threadId, last.turnId);
  if (reply) rt.threads.patchItem(last.threadId, reply.id, { processStopped: execution.stopped });
}

/**
 * An agent’s settings were saved: whether a message can enter each of its idle processes may have changed, and with it
 * whether the agent reads as free or waiting (waitingOnProcess). @param {any} rt @param {string} personaId
 */
export function recheckWaiting(rt, personaId) {
  for (const se of Object.values(rt.s.sessions)) {
    const execution = se.personaId === personaId ? rt.running.executionOf(se.id) : undefined;
    if (execution) waitingOnProcess(rt, se.id, execution);
  }
}
