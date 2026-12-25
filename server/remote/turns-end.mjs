// How a remote turn ends on the laptop (#120; designs/architecture/remote-hosts.md, “Turn states”): endTurn and Stop
// hand it here, and how it ended on the host decides its state (done, signin, interrupted, lost, hung or stopping) and
// what the person sees.

import { exitHow } from '../adapters/exit-how.mjs';
import { clockStopConfirmed } from '../run-clock.mjs';
import { stopJobsOf } from './turns-jobs.mjs';
import { needHost, releaseHost } from './turns-need.mjs';
import { endOrphanCards } from './turns-prompts.mjs';
import { caughtUp } from './turns-replay.mjs';
import { whenBack } from './turns-resume.mjs';
import { mayBeOnHost, ON_HOST, rememberEnded, remoteError, remoteOf, unconfirmed, updateRemote } from './turns-shared.mjs';
import { offsetAt } from './turns-start.mjs';
import { askStop } from './turns-stops.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */
/** @typedef {import('./turns-shared.mjs').Live} Live */

/**
 * The runtime’s turn ended (endTurn): how it ended on the host decides its state, and the error the person sees.
 * Returns the error endTurn shows, which for Sign-in needed and Interrupted says so, with err.remote for the page.
 * @param {RemoteTurns} rts @param {any} turn @param {any} err
 */
export function ended(rts, turn, err) {
  const live = /** @type {Live | undefined} */ (turn.remote);
  if (!live) return err;
  forget(rts, live);
  const rt = rts.rt;
  // As written: allocate’s remoteTurn, maybe still held behind a commit, says the turn is this one (#623).
  const se = remoteOf(rts, turn.sessionId);
  if (live.current) offsetAt(rts, live, live.current, live.offset, true);
  // Postbox is shutting down: the turn goes on on the host, and is attached again after the restart.
  if (rt.closing || !se?.remoteTurn || se.remoteTurn.rtTurn !== turn.id) return err;
  // Its cards nobody waits on (shown before a restart, not sent again) can’t be answered now.
  endOrphanCards(rts, live.hostTurns);
  if (live.hung) return err;
  return endedHow(rts, live, se, err);
}

/**
 * The rest of ended, for a turn that wasn’t stopped as hung.
 * @param {RemoteTurns} rts @param {Live} live @param {any} se @param {any} err
 */
function endedHow(rts, live, se, err) {
  const name = rts.rt.s.hosts?.[live.hostId]?.name ?? 'the host';
  // No `ended` came for it, and it may be on the host: its runner may still be there, so it’s asked to stop there,
  // and that’s confirmed. One whose start never went (its preparation failed first) has nothing there to stop. A
  // sign-in error is a line from the host, so that turn’s start went.
  const unended = Boolean(live.current && live.exit === undefined && mayBeOnHost(live));
  if (live.signIn) {
    updateRemote(rts, se.id, { state: 'signin', at: rts.now(), resume: { why: 'signin', at: rts.now() } });
    if (unended) askStop(rts, se.id, live.hostId, /** @type {string} */ (live.current), { unconfirmed: unconfirmed(live) });
    rts.checkedAt.delete(se.id);
    return remoteError(`Sign-in needed on ${name}. Sign in there, then resume @${se.handle}.`, { state: 'signin', hostId: live.hostId });
  }
  if (live.exit === null && live.unkilled) {
    // Its process there may still run (#872): resuming would run a second agent beside it, so the person resumes it. A
    // timed run can’t count what it may still do, asked to stop or not (the daemon’s silence ceiling), so it’s void (#1526).
    if (rts.rt.runClock && live.current) clockStopConfirmed(rts.rt, se.id, live.current, rts.now(), 'unkilled');
    updateRemote(rts, se.id, { state: 'interrupted', at: rts.now(), resume: { why: 'interrupted', at: rts.now(), unkilled: true } });
    return remoteError(
      `Interrupted on ${name}: the agent stopped answering, and its process there didn’t stop when it was killed. Check it there, then resume @${se.handle}.`,
      { state: 'interrupted', hostId: live.hostId },
    );
  }
  if (live.exit === null) {
    updateRemote(rts, se.id, { state: 'interrupted', at: rts.now(), resume: { why: 'interrupted', at: rts.now() } });
    whenBack(rts, live.hostId);
    return remoteError(`Interrupted on ${name}: the agent’s process there ended without finishing its turn.`, { state: 'interrupted', hostId: live.hostId });
  }
  if (err && err.name !== 'AbortError' && live.exit && live.silent) sayNothingPrinted(err, live, name);
  if (err && live.started && live.exit === undefined && !live.link?.connected) {
    // The link gave up with the turn still on the host, as far as Postbox knows: it’s attached again once the host is back.
    updateRemote(rts, se.id, { state: 'lost', at: rts.now() });
    rts.restoring.set(se.remoteTurn.turn, se.id);
    rts.noteAttach(se.id);
    needHost(rts, live.hostId);
    return err;
  }
  // One that ended well with its stop never confirmed (a completed Codex turn, #2081) is done, and its stop is kept too:
  // else a restart would forget it, and its process there could go on.
  const asked = unended && askStop(rts, se.id, live.hostId, /** @type {string} */ (live.current), { state: Boolean(err), unconfirmed: unconfirmed(live) });
  updateRemote(rts, se.id, { ...(err && asked ? {} : { state: 'done', at: rts.now() }), resume: null, ...(err ? {} : { autoResumes: 0 }) });
  return err;
}

/**
 * A harness that ended on its host before printing anything leaves nothing in the stream to say why, so its error says
 * how it ended and where its stderr is kept there (cleanup-turn.mjs keeps it, #1217). The error itself is changed, so
 * what classifies it (turn-finish.mjs) still reads the same fields.
 * @param {any} err @param {Live} live @param {string} name  the host’s
 */
function sayNothingPrinted(err, live, name) {
  const { code, signal } = /** @type {NonNullable<Live['exit']>} */ (live.exit);
  const how = exitHow(code, signal);
  const said = `${err.userMessage ?? err.message} On ${name}, its process ${how} before printing anything. Its stderr is kept there, in ~/.postbox-remote/turns/${live.current}/err.log.`;
  err.message = said;
  err.userMessage = said;
}

/**
 * Stop on a remote turn: always a plain stop, through the daemon (the adapter’s stopTurn). A hung one says why.
 * @param {RemoteTurns} rts @param {any} turn @param {{ by?: string, why?: string }} o
 */
export function stopped(rts, turn, { by, why } = {}) {
  const live = /** @type {Live | undefined} */ (turn.remote);
  if (!live) return;
  const se = remoteOf(rts, turn.sessionId); // as written, a held remoteTurn’s state included (#623)
  // The adapter’s child sends the stop; Postbox keeps asking until the daemon confirms it (askStop). Asked before
  // the turn is forgotten, so the host stays needed and heard throughout. One whose start never reached a connected
  // link (it was down, or a file stdin hadn’t ended) can’t be on the host: its child ends here and sends nothing,
  // so there’s nothing to confirm, and it’s done at once.
  const asked = Boolean(
    se &&
      by !== 'shutdown' &&
      live.current &&
      live.exit === undefined &&
      mayBeOnHost(live) &&
      askStop(rts, se.id, live.hostId, live.current, { send: false, unconfirmed: unconfirmed(live), byPerson: by === 'you' }),
  );
  // Its cards nobody waits on can’t be answered now (#800). A shutdown keeps them: the turn goes on on the host and is
  // attached again after the restart.
  if (by !== 'shutdown') endOrphanCards(rts, live.hostTurns);
  if (by !== 'shutdown') stopJobsOf(rts, turn.sessionId, live.hostTurns, by === 'you');
  // Its process ends through the adapter (its child hears `ended`), but the turn is over here: what comes for it now
  // is refused, as a stopped turn’s calls are on the laptop (#126).
  forget(rts, live);
  if (live.current) offsetAt(rts, live, live.current, live.offset, true);
  if (!se) return;
  if (by === 'hung' && why) stoppedHung(rts, turn, live, se, why);
  else if (by !== 'shutdown' && se.remoteTurn && ON_HOST.has(se.remoteTurn.state))
    updateRemote(rts, se.id, { state: asked && rts.stopping.has(se.remoteTurn.turn) ? 'stopping' : 'done', at: rts.now(), resume: null });
}

/**
 * A turn Postbox stopped as hung says so: on the reply it stopped, or its last part when nothing was still streaming.
 * @param {RemoteTurns} rts @param {any} turn @param {Live} live @param {any} se @param {string} why
 */
function stoppedHung(rts, turn, live, se, why) {
  const rt = rts.rt;
  const own = rt.store.pending.items(turn.threadId).filter((/** @type {any} */ it) => it.turnId === turn.id && it.kind === 'agent');
  const stoppedHere = own.filter((/** @type {any} */ it) => it.status === 'stopped');
  for (const it of stoppedHere.length ? stoppedHere : own.slice(-1)) rt.threads.patchItem(turn.threadId, it.id, { note: why });
  updateRemote(rts, se.id, { state: 'hung', at: rts.now(), message: why, resume: null });
  rt.sessions.tell(se.id, `Postbox stopped your last turn on ${rt.s.hosts?.[live.hostId]?.name ?? 'the host'}: ${why.replace(/^Stopped: /, '')}.`);
  // Postbox took the step and the reply's note records it: nothing waits on the person, so it's no alarm (#1218).
  rt.threads.notify('info', se, `@${se.handle} was stopped`, why, turn.threadId);
}

/** @param {RemoteTurns} rts @param {Live} live */
function forget(rts, live) {
  if (rts.live.get(live.sessionId) === live) rts.live.delete(live.sessionId);
  for (const t of live.hostTurns) {
    if (rts.byTurn.get(t) === live) rts.byTurn.delete(t);
    rememberEnded(rts, t, live.sessionId);
  }
  rts.dirty.delete(live.sessionId);
  releaseHost(rts, live.hostId);
  // A prompt still waiting for the replay waits only its bound now, and is refused: its turn is over here.
  caughtUp(live);
}
