// An agent’s next turn on a host finds its thread still held by an earlier turn there, as Codex’s “already has an
// active writer” (#2081; designs/architecture/remote-hosts.md, “Turn states”, its “Taking a thread back”). The turn
// takes the thread back only from a host turn Postbox started for this agent in this conversation and is already
// stopping, by asking the daemon for that turn’s stop again: the daemon signals the runner’s process group, and the
// tool shells it recorded for that turn. Any other holder is named, and never stopped.

import { remoteOf } from './turns-shared.mjs';
import { sendStop } from './turns-stops.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns @typedef {import('./turns-shared.mjs').Live} Live */
/** @typedef {{ turn: string, se: any, state: 'stopping' | 'running' }} Holder */

/** How many other holders a refusal names. */
const NAMED = 3;

/**
 * Takes a thread back for a live turn: each of its own session’s host turns there that Postbox is stopping and whose
 * session’s saved state `holds` says has the thread is asked to stop again, and waited for, at most waitMs. Taken once
 * the host confirms each ended, or, with no holder known, if one ended during this turn (`live.stopEnded`), as Codex
 * may have refused before that. Otherwise `why` says which turn holds the thread and why it wasn’t taken back.
 * @param {RemoteTurns} rts @param {Live} live @param {(state: any) => boolean} holds  over a session’s backendState
 * @param {number} waitMs @param {AbortSignal} [signal]  the turn’s: its abort ends the wait
 * @returns {Promise<{ taken: true } | { taken: false, why: string }>}
 */
export async function takeBack(rts, live, holds, waitMs, signal) {
  const holders = knownHolders(rts, live, holds);
  const own = holders.filter((h) => h.state === 'stopping' && h.se.id === live.sessionId);
  if (!own.length) return !holders.length && live.stopEnded ? { taken: true } : { taken: false, why: heldBy(rts, live, holders) };
  const ends = await Promise.all(own.map((h) => stopAgain(rts, h.turn, waitMs, signal)));
  const i = ends.findIndex((end) => end !== 'ended');
  if (i === -1) return { taken: true };
  return { taken: false, why: notTaken(rts, live, own[i], ends[i], waitMs) };
}

/**
 * Which turn holds a thread Codex refused again after it was taken back, as heldBy says it: nothing is stopped.
 * @param {RemoteTurns} rts @param {Live} live @param {(state: any) => boolean} holds  over a session’s backendState
 */
export const holderOf = (rts, live, holds) => heldBy(rts, live, knownHolders(rts, live, holds));

/**
 * The host turns on this live turn’s host that Postbox knows, besides its own, whose session’s saved state has the
 * thread: those it’s stopping, those running, and those being attached again after a restart.
 * @param {RemoteTurns} rts @param {Live} live @param {(state: any) => boolean} holds @returns {Holder[]}
 */
function knownHolders(rts, live, holds) {
  /** @type {Holder[]} */
  const found = [];
  /** @param {string} turn @param {string | null} sessionId @param {Holder['state']} state */
  const add = (turn, sessionId, state) => {
    const se = sessionId ? remoteOf(rts, sessionId) : null;
    if (se && !live.hostTurns.has(turn) && holds(se.backendState ?? {})) found.push({ turn, se, state });
  };
  for (const [turn, s] of rts.stopping) if (s.hostId === live.hostId) add(turn, s.sessionId, 'stopping');
  for (const l of rts.live.values()) if (l.hostId === live.hostId && l.current && !rts.stopping.has(l.current)) add(l.current, l.sessionId, 'running');
  for (const [turn, id] of rts.restoring) if (remoteOf(rts, id)?.remoteTurn?.hostId === live.hostId) add(turn, id, 'running');
  return found;
}

/**
 * Sends a stop Postbox is already waiting on again, and settles with how it went: `ended` once the host confirms it,
 * `unkilled` if its runner outlived the kill, `waiting` at waitMs or once the turn’s signal aborts: a Stop, or Postbox
 * stopping the turn, as when its conversation is deleted or its host removed.
 * @param {RemoteTurns} rts @param {string} turn @param {number} waitMs @param {AbortSignal} [signal]
 * @returns {Promise<'ended' | 'unkilled' | 'waiting'>}
 */
function stopAgain(rts, turn, waitMs, signal) {
  const s = rts.stopping.get(turn);
  if (!s) return Promise.resolve('ended');
  return new Promise((resolve) => {
    /** @param {'ended' | 'unkilled' | 'waiting'} how */
    const done = (how) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stopped);
      resolve(how);
    };
    const stopped = () => done('waiting');
    const timer = setTimeout(stopped, waitMs);
    timer.unref?.();
    signal?.addEventListener('abort', stopped, { once: true });
    s.waiters.push((unkilled) => done(unkilled ? 'unkilled' : 'ended'));
    // A link that’s down refuses it: the stop goes again at the host’s next welcome, as every waiting stop does.
    sendStop(rts, turn);
  });
}

/** Where a host turn’s runner is, for the person to tell it apart. @param {string} turn */
const runnerOf = (turn) => `its runner is in ~/.postbox-remote/turns/${turn}`;

/** @param {RemoteTurns} rts @param {Live} live */
const hostName = (rts, live) => rts.rt.s.hosts?.[live.hostId]?.name ?? 'the host';

/**
 * Why the agent’s own left-over turn wasn’t taken back. @param {RemoteTurns} rts @param {Live} live @param {Holder} h
 * @param {'ended' | 'unkilled' | 'waiting'} end  never `ended` here @param {number} waitMs
 */
function notTaken(rts, live, h, end, waitMs) {
  const name = hostName(rts, live);
  if (end === 'unkilled')
    return `It’s held by @${h.se.handle}’s earlier turn on ${name} (${runnerOf(h.turn)}): the host stopped that turn, but its process there didn’t end when it was killed.`;
  return `It’s held by @${h.se.handle}’s earlier turn on ${name} (${runnerOf(h.turn)}). Postbox asked the host to stop that turn again, and the host hadn’t confirmed it ended ${Math.round(waitMs / 1000)} s later. Postbox asks again each time it reconnects.`;
}

/**
 * Why nothing was taken back: the holders Postbox knows, none this agent’s own left-over turn, or none at all.
 * @param {RemoteTurns} rts @param {Live} live @param {Holder[]} holders
 */
function heldBy(rts, live, holders) {
  const name = hostName(rts, live);
  if (!holders.length)
    return `No turn Postbox started on ${name} holds it as far as Postbox knows, so it may be a Codex process Postbox didn’t start, and Postbox ended nothing.`;
  const said = holders.slice(0, NAMED).map((h) => {
    const title = rts.rt.s.threads?.[h.se.threadId]?.title;
    const where = title ? ` in “${title}”` : '';
    return `@${h.se.handle}’s turn${where} (host turn ${h.turn}) is still ${h.state === 'running' ? 'running' : 'being stopped'} there`;
  });
  return `${said.join('; ')}. Postbox takes a thread back only from this agent’s own earlier turns in this conversation that it’s already stopping, so it ended nothing.`;
}
