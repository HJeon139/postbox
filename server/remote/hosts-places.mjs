// Asking a host to make a temporary agent’s copy of its parent’s folder, or to close it (#1614): `place`, answered by
// `placed` (shared/remote-protocol-place.mjs). It uses only the host manager’s own methods (hosts.mjs), and keeps the host
// connected while it waits. A connection lost meanwhile is asked again with the same id, which the daemon answers once
// more without doing it twice, so an agent’s work isn’t lost to a moment without a link.

import { randomUUID } from 'node:crypto';
import { message, refusesType } from '../../shared/remote-protocol.mjs';
import { WHOLE_TIMEOUT_MS } from './host/git-run.mjs';
import { inPostboxWords } from './start-failure.mjs';

/** How long Postbox waits for a host in all: git’s own limit for a whole worktree, and as long again for a lost link. */
export const PLACE_WAIT_MS = 2 * WHOLE_TIMEOUT_MS;
/** How long it waits before it asks a host it couldn’t reach again. */
const AGAIN_MS = 2000;
/** What an ask whose host stayed out of reach didn’t do, and what to do then, unless its caller says (`after`). */
const GAVE_UP = Object.freeze({ so: 'Postbox stopped waiting for it', andThen: 'try again' });

/** How a daemon’s place check refuses a `do` it doesn’t know, naming the one it got. */
const UNKNOWN_DO = /^place\.do must be one of .*; got “(.*)”\.$/;

/**
 * Whether msg is a daemon’s refusal of this `place`, which it can read the type of but not the `do`: one from before
 * `forget` (#2426), `forget-kept` or `ignored` (#2594) answers with a `bad-message` error that has no `re` or id, worded
 * by the place validator. One naming the `do` it got is that ask’s alone, so another ask waiting on the link, one the
 * daemon knows, still gets its answer. Any other is read as this ask’s, as only a place is checked with those words.
 * @param {any} msg @param {{ do?: unknown }} ask
 */
const refusesAsk = (msg, ask) => {
  if (msg?.type !== 'error' || msg.code !== 'bad-message' || msg.re !== undefined || typeof msg.message !== 'string') return false;
  if (!msg.message.startsWith('place.')) return false;
  const unknown = UNKNOWN_DO.exec(msg.message);
  return !unknown || unknown[1] === ask.do;
};

/** One ask over the link there is now: the answer, or null when the link was lost first. */
function askOnce(/** @type {any} */ l, /** @type {any} */ body, /** @type {number} */ ms) {
  return new Promise((resolve, reject) => {
    /** @param {(v: any) => void} fn @param {any} v */
    const done = (fn, v) => {
      clearTimeout(timer);
      l.off('message', onMessage);
      l.off('state', onState);
      fn(v);
    };
    const onMessage = (/** @type {any} */ msg) => {
      if (msg.type === 'placed' && msg.id === body.id) done(resolve, msg);
      else if (refusesType(msg, 'place') || refusesAsk(msg, body))
        done(reject, new Error('Postbox there is an older version: update it on the host, then try again'));
      else if (msg.type === 'error' && msg.re === 'place') done(reject, new Error(msg.message));
    };
    const onState = () => !l.connected && done(resolve, null);
    const timer = setTimeout(() => done(resolve, null), ms);
    timer.unref();
    l.on('message', onMessage);
    l.on('state', onState);
    if (!l.send(message('postbox-to-daemon', 'place', body))) done(resolve, null);
  });
}

// A read can stop waiting for a welcome while the host manager finishes its own connection attempt.
async function welcome(hosts, hostId, signal) {
  if (!signal) return hosts.ensureWelcome(hostId);
  signal.throwIfAborted();
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([stopped, hosts.ensureWelcome(hostId, { signal })]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/**
 * Throws with the reason when the host couldn’t do it or be reached in time: a host’s failure in Postbox’s words, with
 * `after` saying what didn’t happen and what to do then.
 * @param {any} hosts  the host manager @param {string} hostId @param {Record<string, unknown>} what  place’s fields but its id
 * @param {{ waitMs?: number, againMs?: number, signal?: AbortSignal, after?: import('./start-failure.mjs').After }} [o]
 * @returns {Promise<any>}  the `placed`
 */
export async function askPlace(hosts, hostId, what, { waitMs = PLACE_WAIT_MS, againMs = AGAIN_MS, signal, after = GAVE_UP } = {}) {
  const body = { id: randomUUID(), ...what };
  const until = Date.now() + waitMs;
  const why = Symbol('a temporary agent’s folder');
  hosts.need(hostId, why);
  try {
    for (let lost = 'the host didn’t answer in time'; ; ) {
      try {
        await welcome(hosts, hostId, signal);
        signal?.throwIfAborted();
        const answer = await askOnce(hosts.link(hostId), body, Math.max(1, until - Date.now()));
        if (answer?.why) throw Object.assign(new Error(answer.why), { final: true });
        if (answer) return answer;
      } catch (e) {
        const err = /** @type {any} */ (e);
        if (err.final || err.code === 'no-host' || err.name !== 'SshFailure') throw err;
        // Kept in Postbox’s words: it’s thrown to start_agent’s refusal and a closed child’s `why` (#732).
        lost = inPostboxWords(err, hosts.destinationOf?.(hostId) ?? 'the host', after).message;
      }
      if (Date.now() + againMs >= until) throw new Error(lost);
      await new Promise((ok) => setTimeout(ok, againMs).unref());
    }
  } finally {
    hosts.release(hostId, why);
  }
}
