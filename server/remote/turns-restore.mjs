// After a Postbox restart, and when Postbox gives up on a turn on a host (#120, server/remote/turns.mjs, the header):
// a turn that was running is attached again once the host’s welcome lists it, its cards stay open, and the stops
// asked before the restart are asked again, a removed session’s from its host’s record (#1796); delete and removing
// the host give up on what waits to attach or to resume.

import { recheckChild } from '../child-recheck.mjs';
import { clockStopConfirmed } from '../run-clock.mjs';
import { retryHostWake } from '../scheduled-wakes.mjs';
import { restoreJobs } from './turns-jobs.mjs';
import { needHost, releaseHost } from './turns-need.mjs';
import { openCards } from './turns-prompt-cards.mjs';
import { endCard } from './turns-prompts.mjs';
import { interrupted, reattach, whenBack } from './turns-resume.mjs';
import { key, ON_HOST, remoteOf, sessionOfTurn, updateRemote } from './turns-shared.mjs';
import { askStop, dropStop } from './turns-stops.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */

/**
 * At startup: each session whose turn was on a host is attached again once the host’s welcome lists it, and one
 * that waits to resume waits again.
 * @param {RemoteTurns} rts
 */
export function restore(rts) {
  for (const se of Object.values(rts.rt.s.sessions)) {
    const r = se.remoteTurn;
    if (!r) continue;
    // Stops asked before the restart and not confirmed: asked again, the person’s still timed from their Stop, so one
    // the host doesn’t confirm goes again once (checkStops, #2081). A host removed since can’t be asked, so no one can
    // say when its turn ended, if it has: a run clock that waits on it voids its timed run (#1526).
    for (const x of r.stopping ?? []) {
      const saved = { at: typeof x.at === 'number' ? x.at : rts.now(), byPerson: x.byPerson === true };
      if (rts.rt.s.hosts?.[x.hostId]) askStop(rts, se.id, x.hostId, x.turn, { unconfirmed: x.unconfirmed === true, saved });
      else {
        dropStop(rts, se.id, x.turn);
        if (rts.rt.runClock) clockStopConfirmed(rts.rt, se.id, x.turn, rts.now(), 'restart');
      }
    }
    if (r.state === 'stopping' && !rts.stopping.has(r.turn)) updateRemote(rts, se.id, { state: 'done', at: rts.now() });
    if (ON_HOST.has(r.state)) {
      if (!rts.hosts || !rts.rt.s.hosts?.[r.hostId]) {
        // A wake’s own turn there is lost to a host Postbox can’t reach: it retries where its agent runs now, or stops
        // (retryHostWake, #466).
        retryHostWake(rts.rt, se.id);
        interrupted(rts, se.id, 'Postbox can’t reach that host any more');
        continue;
      }
      rts.restoring.set(r.turn, se.id);
      rts.noteAttach(se.id);
      needHost(rts, r.hostId);
      void reattach(rts, se.id);
    } else if (r.state === 'interrupted' && r.resume) {
      // A turn that waited for its backend (#965): once it’s registered, it waits only for the host, as any other.
      if (r.resume.noBackend && rts.rt.placement.registeredAdapter(rts.rt.personas.forSession(se))) {
        const { noBackend, ...rest } = r.resume;
        updateRemote(rts, se.id, { resume: rest });
      }
      whenBack(rts, r.hostId);
    }
  }
  restoreKept(rts);
  restoreJobs(rts);
}

/**
 * Stops of sessions removed before the restart, kept by their hosts (#1796): asked again, with no session, so a
 * deleted persona’s removal there waits for them, as before the restart (#1680). A host removed since took its
 * record with it (putHost), unless an older Postbox removed it, which kept none.
 * @param {RemoteTurns} rts
 */
function restoreKept(rts) {
  for (const [hostId, kept] of Object.entries(rts.rt.s.hostStops ?? {})) {
    if (!rts.rt.s.hosts?.[hostId]) continue;
    for (const x of kept) askStop(rts, null, hostId, x.turn, { unconfirmed: x.unconfirmed === true, kept: { personaId: x.personaId } });
  }
}

/** Cards of a turn still on a host aren’t stale after a restart: the daemon sends their prompts again. @param {RemoteTurns} rts @param {any} it */
export function keepsCard(rts, it) {
  const se = it.remote?.turn ? sessionOfTurn(rts, it.remote.turn) : null;
  return Boolean(se && se.remoteTurn?.turn === it.remote.turn && ON_HOST.has(se.remoteTurn.state) && rts.hosts);
}

/**
 * Postbox gives up on a session’s turn on its host when nothing here is running it to Stop: one waiting to be
 * attached again (after a restart, or after its link gave up), and a resume waiting for the host. Delete and
 * removing the host call it, after Stop, so nothing attaches or resumes for a conversation deleted or a host Postbox
 * no longer knows. A wake that turn was retries or stops (retryHostWake, #466). The host turn is asked to stop (the
 * daemon stops it as a whole), now if the host is connected, else at its next welcome; it’s in state `stopping`, not
 * `done`, until the daemon confirms it (askStop). Its cards can’t be answered any more. Returns whether there was a
 * turn on the host to give up on.
 * @param {RemoteTurns} rts @param {string} sessionId
 */
export function cancel(rts, sessionId) {
  const se = remoteOf(rts, sessionId); // as written, a held remoteTurn included (#623)
  const r = se?.remoteTurn;
  if (!r || rts.live.has(sessionId)) return false;
  const pending = rts.restoring.get(r.turn) === sessionId;
  if (pending) {
    rts.restoring.delete(r.turn);
    rts.noteAttach(sessionId);
    rts.early.delete(r.turn);
  }
  const onHost = pending || ON_HOST.has(r.state);
  if (!onHost && !r.resume) return false;
  // A wake left to this turn, or to its resume, isn’t left running with nothing to settle it: it retries or stops
  // (retryHostWake, #466).
  retryHostWake(rts.rt, sessionId);
  if (onHost) {
    for (const card of openCards(rts, r.turn)) {
      rts.endedPrompts.add(key(r.turn, card.it.remote.prompt));
      endCard(rts, card, 'expired', '', rts.now());
    }
  }
  const asked = onHost && askStop(rts, sessionId, r.hostId, r.turn, { state: true });
  updateRemote(rts, sessionId, { ...(asked ? {} : { state: 'done', at: rts.now() }), resume: null });
  rts.checkedAt.delete(sessionId);
  if (pending) releaseHost(rts, r.hostId);
  // Its turn no longer waits to go on there, which held a child whose turn failed (child-waits.mjs, waitsFor; #2548).
  recheckChild(rts.rt, sessionId);
  return onHost;
}
