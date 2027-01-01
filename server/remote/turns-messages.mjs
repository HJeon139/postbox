// The host’s messages for its remote turns (#120; designs/architecture/remote-hosts.md, “Turn states”): each welcome
// sends the snapshot again and asks again the stops Postbox waits on, and each daemon message for a turn goes to the
// module that handles it.

import { toolRoute } from '../../shared/remote-protocol.mjs';
import { noteBackground } from './turns-background.mjs';
import { askJobs, onJobs } from './turns-jobs.mjs';
import { onError, onPrompt, onPromptExpired } from './turns-prompts.mjs';
import { onRelay } from './turns-relay.mjs';
import { caughtUp } from './turns-replay.mjs';
import { EARLY_MESSAGES, remoteOf, sessionOfTurn, updateRemote } from './turns-shared.mjs';
import { sendSnapshot } from './turns-snapshot.mjs';
import { offsetAt } from './turns-start.mjs';
import { saveStop, sendStop, stopConfirmed } from './turns-stops.mjs';
import { onTool } from './turns-tools.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */

/**
 * A welcome: the snapshot goes again in full, and the quiet clock starts again, since the link was down. A turn
 * asked to stop that the welcome lists ended or interrupted is over, and so is one it doesn’t list, unless its start
 * went unconfirmed (that start may still reach the daemon, from the channel that dropped). The rest are asked again.
 * @param {RemoteTurns} rts @param {string} hostId @param {any} [welcome]
 */
export function onConnected(rts, hostId, welcome) {
  for (const live of rts.live.values()) {
    if (live.hostId !== hostId || !live.current) continue;
    live.lastEvent = Math.max(live.lastEvent, rts.now());
    sendSnapshot(rts, live, live.current);
  }
  // What ended there while the link was down (#1614).
  askJobs(rts, hostId);
  const w = welcome ?? rts.hosts?.status(hostId)?.welcome ?? null;
  for (const [turn, s] of [...rts.stopping]) {
    if (s.hostId !== hostId) continue;
    const listed = Array.isArray(w?.turns) ? w.turns.find((/** @type {any} */ t) => t.turn === turn) : undefined;
    const over = Array.isArray(w?.turns) && listed?.state !== 'running' && (listed || !s.unconfirmed);
    // One that has ended may have left jobs running there, kept as Stop was pressed: the stop stops them (#1614).
    if (!over || (listed && w?.keepsJobs)) sendStop(rts, turn);
    if (over) stopConfirmed(rts, turn, listed?.unkilled === true);
  }
}

/** @param {RemoteTurns} rts @param {string} hostId @param {any} m */
export function onHostMessage(rts, hostId, m) {
  if (typeof m?.turn !== 'string') return;
  // Only the host a turn runs on speaks for it. Turn IDs are random, so this is defense in depth.
  const owner = hostOfTurn(rts, m.turn);
  if (owner && owner !== hostId) return;
  // A turn being attached hears these once its attach has started, in the order they came.
  if (!rts.byTurn.has(m.turn) && rts.restoring.has(m.turn) && ['tool', 'prompt', 'prompt-expired', 'error', 'relay'].includes(m.type)) {
    const list = rts.early.get(m.turn) ?? [];
    if (list.length < EARLY_MESSAGES) list.push(m);
    rts.early.set(m.turn, list);
    return;
  }
  switch (m.type) {
    case 'line':
      if (m.log !== 'in') sawLine(rts, m);
      return;
    case 'ended':
      stopConfirmed(rts, m.turn, m.unkilled === true);
      return sawEnded(rts, m);
    case 'started':
      return sawStarted(rts, m.turn);
    case 'caught-up':
      return sawCaughtUp(rts, m);
    case 'jobs':
      return onJobs(rts, hostId, m.turn, m.jobs);
    case 'tool':
      return noteCall(rts, m, onTool(rts, hostId, m));
    case 'prompt':
      return onPrompt(rts, hostId, m);
    case 'prompt-expired':
      return onPromptExpired(rts, m);
    case 'relay':
      return onRelay(rts, hostId, m);
    case 'error':
      // A start sent again that was there already: it reached the host.
      if (m.re === 'start' && m.code === 'turn-exists') sawStarted(rts, m.turn);
      // The daemon has no such turn, and refuses its start from now on: one Postbox asked to stop won’t run there.
      if (m.re === 'stop' && m.code === 'no-turn') stopConfirmed(rts, m.turn);
      // The host has no record of the jobs it was asked about.
      if (m.re === 'jobs' && m.code === 'no-jobs') return onJobs(rts, hostId, m.turn, null);
      return onError(rts, m);
  }
}

/**
 * A turn’s queued call that’s being applied: its agent heard “sent” and may have ended its turn since, so the turn ends
 * here once the call is in (callsIn), which may ask the person in that turn’s name. A call its agent waits for needs
 * none of this. @param {RemoteTurns} rts @param {any} m @param {Promise<any>} call
 */
function noteCall(rts, m, call) {
  const sessionId = rts.byTurn.get(m.turn)?.sessionId;
  if (!sessionId || toolRoute(m.name, m.args) !== 'queue') return;
  const calls = rts.calls.get(sessionId) ?? new Set();
  rts.calls.set(sessionId, calls);
  calls.add(call);
  const over = () => calls.delete(call) && !calls.size && rts.calls.get(sessionId) === calls && rts.calls.delete(sessionId);
  call.then(over, over);
}

/** An agent’s queued calls, once they’re in. @param {RemoteTurns} rts @param {string} sessionId */
export const callsIn = (rts, sessionId) => Promise.allSettled(rts.calls.get(sessionId) ?? []);

/**
 * The host a turn is (or was last) on, or null for one Postbox doesn’t know: running, being attached again, being
 * stopped, or the session’s last.
 * @param {RemoteTurns} rts @param {string} turn
 */
function hostOfTurn(rts, turn) {
  const live = rts.byTurn.get(turn);
  if (live) return live.hostId;
  const stopping = rts.stopping.get(turn);
  if (stopping) return stopping.hostId;
  const se = sessionOfTurn(rts, turn);
  return se?.remoteTurn?.turn === turn ? (se.remoteTurn.hostId ?? null) : null;
}

/** The daemon has the turn: its start is confirmed, for the live turn and for a stop waiting on it. @param {RemoteTurns} rts @param {string} turn */
function sawStarted(rts, turn) {
  const live = rts.byTurn.get(turn);
  if (live && turn === live.current) {
    live.started = true;
    // Kept, so a restart knows the host has it (#2088): one never confirmed is started again, not Interrupted.
    if (remoteOf(rts, live.sessionId)?.remoteTurn?.turn === turn) updateRemote(rts, live.sessionId, { started: true });
  }
  const s = rts.stopping.get(turn);
  if (s?.unconfirmed) {
    s.unconfirmed = false;
    saveStop(rts, s.sessionId, turn);
  }
}

/** A stdout line: a sign of life, maybe the harness’s sign-in error, maybe its open background tasks. @param {RemoteTurns} rts @param {any} m */
function sawLine(rts, m) {
  const live = rts.byTurn.get(m.turn);
  if (!live) return;
  live.lastEvent = rts.now();
  if (m.cut) return;
  if (live.signInError && matches(m.text, live.signInError)) live.signIn = true;
  noteBackground(live, m.text, live.lastEvent);
}

/** A read of the current host turn’s out.jsonl has sent what the log had. @param {RemoteTurns} rts @param {any} m */
function sawCaughtUp(rts, m) {
  const live = rts.byTurn.get(m.turn);
  if (live && m.turn === live.current && m.log === 'out') caughtUp(live);
}

/** @param {RemoteTurns} rts @param {any} m */
function sawEnded(rts, m) {
  const live = rts.byTurn.get(m.turn);
  if (!live) return;
  if (m.turn === live.current) {
    live.exit = m.exit;
    live.unkilled = m.unkilled === true;
    live.silent = m.size === 0;
  }
  offsetAt(rts, live, m.turn, m.size, true);
}

/** Whether a stdout line is an event with all these fields. @param {string} text @param {Record<string, unknown>} fields */
function matches(text, fields) {
  // Most lines aren’t: a quick look at the text first, so a busy stream isn’t parsed twice.
  if (!Object.values(fields).every((v) => typeof v !== 'string' || text.includes(v))) return false;
  try {
    const e = JSON.parse(text);
    return Object.entries(fields).every(([k, v]) => e?.[k] === v);
  } catch {
    return false;
  }
}
