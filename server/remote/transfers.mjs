// Postbox’s end of a file that moves to or from a host a chunk at a time (shared/remote-protocol-transfer.mjs, #2592;
// designs/architecture/child-sessions.md, “On another computer”). A link is one ordered pipe, and a running turn’s
// words share it, so one chunk is in flight on a link at a time, whatever moves and whichever way. A link that drops
// goes on from where the host stands when it’s back. Nothing waits on a total time: a transfer fails only when it moves
// nothing new for STALL_MS while its host is connected, or the host refuses it or is removed.

import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { message, refusesType } from '../../shared/remote-protocol.mjs';
import { CHUNK_BYTES, TRANSFER_MAX } from '../../shared/remote-protocol-transfer.mjs';
import { roomCheck } from '../disk-room.mjs';
import { inPostboxWords } from './start-failure.mjs';

/** How long a transfer may move nothing new while its host is connected before it fails: time away doesn’t count. */
export const STALL_MS = 5 * 60_000;
/** How long one chunk’s answer may take on a connected link before it’s asked again. */
export const ANSWER_MS = 60_000;
/** How many times a host may lose what it held of one file, as when its daemon restarts: at the third, it fails. */
const RESTARTS = 3;
/** How long it waits before it asks a host it couldn’t reach again. */
const AGAIN_MS = 2000;
/** What a file whose host stayed out of reach didn’t do, and what to do then. */
const STOPPED = Object.freeze({ so: 'the file stopped moving', andThen: 'try again' });

/** @typedef {{ transfer: string, size: number, sha256: string }} Sent */
/** @typedef {{ stallMs: number, againMs: number, answerMs: number, statfs?: import('../disk-room.mjs').Statfs }} Pace */

/**
 * @typedef {Pace & { moved: () => void, away: () => void, back: () => void, stalled: () => boolean }} Clock  moved: the
 *   transfer moved something new; away: its host is out of reach; back: it’s reachable again; stalled: whether it has
 *   moved nothing for stallMs of the time its host was reachable
 */

/** @param {Partial<Pace>} o @returns {Pace} */
const paced = ({ stallMs = STALL_MS, againMs = AGAIN_MS, answerMs = ANSWER_MS }) => ({ stallMs, againMs, answerMs });

/**
 * A transfer’s stall clock: it counts only the time its host is reachable, paused while it’s away and going on when
 * it’s back, so a link that keeps dropping and coming back still fails a transfer that moves nothing. @param {Partial<Pace>} pace
 * @returns {Clock}
 */
function clockOf(pace) {
  const p = paced(pace);
  let idle = 0;
  let since = Date.now();
  let reachable = true;
  return {
    ...p,
    moved: () => {
      idle = 0;
      since = Date.now();
      reachable = true;
    },
    away: () => {
      if (reachable) idle += Date.now() - since;
      reachable = false;
    },
    back: () => {
      if (!reachable) since = Date.now();
      reachable = true;
    },
    stalled: () => idle + (reachable ? Date.now() - since : 0) > p.stallMs,
  };
}

/** Each link’s chunk in flight: the promise the next one waits for. @type {WeakMap<object, Promise<unknown>>} */
const inFlight = new WeakMap();

/** Runs `fn` once the link’s chunk before it has its answer. @template T @param {object} l @param {() => Promise<T>} fn @returns {Promise<T>} */
function oneAtATime(l, fn) {
  const before = inFlight.get(l) ?? Promise.resolve();
  const mine = before.then(fn, fn);
  inFlight.set(
    l,
    mine.catch(() => {}),
  );
  return mine;
}

/**
 * One message and its answer over the link there is now: the answer, or null when the link was lost or slow first.
 * @param {any} l @param {Record<string, unknown> & { type: string, transfer: string }} msg @param {string[]} answers @param {number} ms
 */
function exchange(l, msg, answers, ms) {
  return new Promise((resolve, reject) => {
    /** @param {(v: any) => void} fn @param {any} v */
    const done = (fn, v) => {
      clearTimeout(timer);
      l.off('message', onMessage);
      l.off('state', onState);
      fn(v);
    };
    const onMessage = (/** @type {any} */ m) => {
      // An answer is this ask’s only for the offset it asked at: one for an earlier ask comes late, and is passed over.
      const at = m.type === 'file-gone' || m.offset === msg.offset;
      // An ask for bytes isn’t answered by none: an empty chunk answers a probe asked before it.
      const mine = answers.includes(m.type) && m.transfer === msg.transfer && at && !(m.type === 'file-chunk' && msg.max !== 0 && !m.base64);
      if (mine) done(resolve, m);
      else if (refusesType(m, msg.type)) done(reject, new Error('Postbox on the host is an older version: update it there, then try again'));
    };
    const onState = () => !l.connected && done(resolve, null);
    // Not unref’d: a transfer under way is work the process isn’t done with, whatever else holds it open.
    const timer = setTimeout(() => done(resolve, null), ms);
    l.on('message', onMessage);
    l.on('state', onState);
    const { type, ...body } = msg;
    if (!l.send(message('postbox-to-daemon', type, body))) done(resolve, null);
  });
}

/**
 * Asks until an answer comes, or the transfer has moved nothing for `stallMs` of the time its host was reachable: then
 * it throws, as it does when the host refuses.
 * @param {any} hosts @param {string} hostId @param {any} msg @param {string[]} answers @param {Clock} o
 */
async function ask(hosts, hostId, msg, answers, o) {
  const { away, stallMs, againMs, answerMs } = o;
  for (let lost = 'the host didn’t answer', probing = false; ; ) {
    try {
      await hosts.ensureWelcome(hostId);
      o.back(); // reachable: the time from here on counts
      const l = hosts.link(hostId);
      // After an ask went unanswered, its chunk may still be on its way: ask where things stand with none, so one chunk
      // at most is ever in flight. Its answer says what to send or read next.
      const asked = probing ? probeOf(msg) : msg;
      const answer = await oneAtATime(l, async () => {
        let a = await exchange(l, asked, answers, answerMs);
        // A chunk whose answer is late may still be in the pipe: it keeps the link, asking with no bytes where things
        // stand, until an answer comes or the link drops, so no other file’s chunk goes in beside it.
        while (a === null && l.connected && !o.stalled()) a = await exchange(l, probeOf(msg), answers, answerMs);
        return a;
      });
      if (answer?.type === 'file-gone') throw Object.assign(new Error(answer.why), { final: true });
      if (answer) return answer;
      probing = true;
      if (!l.connected) away(); // the link dropped: time away doesn’t count
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (err.final || err.code === 'no-host' || err.name !== 'SshFailure') throw err;
      // Kept in Postbox’s words: a failed move’s reason reaches a refusal or a closed child’s `why` (#732).
      lost = inPostboxWords(err, hosts.destinationOf?.(hostId) ?? 'the host', STOPPED).message;
      probing = true;
      away(); // the host is out of reach: it goes on when it’s back, however long that takes
    }
    if (o.stalled()) throw new Error(`Nothing moved for ${Math.round(stallMs / 60_000)} min: ${lost}`);
    await new Promise((ok) => setTimeout(ok, againMs));
  }
}

/** The same ask with no bytes in it or asked for. @param {any} msg */
function probeOf(msg) {
  if (msg.type !== 'file-read') {
    // A put with no bytes ends no file but an empty one, whose only put it is: that keeps its hash.
    if (msg.size === 0) return { ...msg, base64: '' };
    const { sha256: _last, ...put } = msg;
    return { ...put, base64: '' };
  }
  return { ...msg, max: 0 };
}

/** Waits before asking again, unless the transfer has moved nothing for too long. @param {Clock} o @param {string} why */
async function waitAgain(o, why) {
  if (o.stalled()) throw new Error(`Nothing moved: ${why}`);
  await new Promise((ok) => setTimeout(ok, o.againMs));
}

/** Keeps a host connected while `fn` runs. @template T @param {any} hosts @param {string} hostId @param {() => Promise<T>} fn */
async function needing(hosts, hostId, fn) {
  const why = Symbol('a file on its way');
  hosts.need(hostId, why);
  try {
    return await fn();
  } finally {
    hosts.release(hostId, why);
  }
}

/**
 * Sends a file on this computer to a host. The host keeps it under the transfer’s id until what it was sent for takes
 * it, or `file-end`. @param {any} hosts  the host manager @param {string} hostId @param {string} path
 * @param {Partial<Pace>} [pace] @returns {Promise<Sent>}
 */
export function sendFile(hosts, hostId, path, pace = {}) {
  return needing(hosts, hostId, async () => {
    const { size } = await stat(path);
    const sent = { transfer: randomUUID(), size };
    // Hashed as it’s read to send, in order, never by reading the file again: the last chunk carries the digest.
    const hash = createHash('sha256');
    let hashed = 0;
    const fh = await open(path, 'r');
    try {
      const o = clockOf(pace);
      let furthest = 0;
      let restarts = 0;
      /** @type {string} */
      let sha256 = '';
      for (let offset = 0, first = true; first || offset < size; first = false) {
        const bytes = Buffer.alloc(Math.min(CHUNK_BYTES, size - offset));
        await fh.read(bytes, 0, bytes.length, offset);
        if (offset === hashed) {
          hash.update(bytes);
          hashed += bytes.length;
          if (hashed === size) sha256 = hash.digest('hex');
        }
        const ends = offset + bytes.length === size;
        const put = { type: 'file-put', ...sent, offset, base64: bytes.toString('base64'), ...(ends && sha256 ? { sha256 } : {}) };
        const took = await ask(hosts, hostId, put, ['file-took', 'file-gone'], o);
        if (took.next > size) throw new Error('The host says it holds more than the file has.');
        // Only bytes the host never held before count: one whose answers swing back and forth moves nothing. A host that
        // lost what it held, as after its daemon restarted, starts over, twice at most.
        if (took.next < furthest && took.next < offset) {
          if (++restarts >= RESTARTS)
            throw new Error(`The host lost what it held of the file ${restarts} times, as when its daemon restarts, so Postbox stopped sending it.`);
          furthest = took.next;
        }
        if (took.next > furthest) {
          furthest = took.next;
          o.moved();
        }
        // The host took nothing new, as while it hashes what it held after a restart: ask again in a moment, not at once.
        else if (!first || size) await waitAgain(o, `the host took nothing for ${Math.round(o.stallMs / 60_000)} min`);
        offset = took.next;
      }
      return { ...sent, sha256 };
    } catch (e) {
      endFile(hosts, hostId, sent.transfer); // what the host has of it is no use to anyone now
      throw e;
    } finally {
      await fh.close();
    }
  });
}

/**
 * Copies a file the host recorded to `to` on this computer, checks it against its size and SHA-256, and tells the host
 * it’s done with it. @param {any} hosts @param {string} hostId @param {Sent} from @param {string} to
 * @param {Partial<Pace>} [pace]
 */
export function receiveFile(hosts, hostId, from, to, pace = {}) {
  if (from.size > TRANSFER_MAX) return Promise.reject(new Error('That file is larger than 4 GiB, which is the most that moves.'));
  // Room for it and for what the other files coming still have to write, with the 1 GiB Postbox keeps free. What they
  // still have to write is read again at each check: free space has already dropped by what they wrote since.
  const mine = { size: from.size, written: 0 };
  const others = () => [...coming.values()].reduce((n, c) => (c === mine ? n : n + c.size - c.written), 0);
  const room = roomCheck(
    dirname(to),
    from.size,
    () => new Error('There isn’t room for it on this computer, with the 1 GiB Postbox keeps free.'),
    pace.statfs,
    others,
  );
  coming.set(mine, mine);
  return needing(hosts, hostId, async () => {
    let made = false;
    try {
      // A new file, through no link: what’s at `to` already, a link included, is never written over or removed.
      const fh = await open(to, NEW_FILE, 0o600);
      made = true;
      if ((await copyIn(hosts, hostId, from, fh, pace, room, mine)) !== from.sha256)
        throw new Error('The file that came isn’t the one the host recorded: its SHA-256 differs.');
    } catch (e) {
      if (made) await rm(to, { force: true });
      throw e;
    } finally {
      coming.delete(mine);
    }
    endFile(hosts, hostId, from.transfer);
  });
}

/** How a file that comes from a host is opened: made new, and never through a link. */
const NEW_FILE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

/** The files coming to this computer now, each with what it still has to write. @type {Map<object, { size: number, written: number }>} */
const coming = new Map();

/**
 * Writes the host’s file to `fh` a chunk at a time, each checked for room before it’s written, so a host can’t fill this
 * computer’s disk whatever size it gave, and hashed as it’s written; it closes `fh`. Its SHA-256. @param {any} hosts
 * @param {string} hostId @param {Sent} from @param {import('node:fs/promises').FileHandle} fh
 * @param {Partial<Pace>} pace @param {(written: number) => Promise<void>} room @param {{ written: number }} counted  where it’s told how far it’s got
 */
async function copyIn(hosts, hostId, from, fh, pace, room, counted) {
  const hash = createHash('sha256');
  const o = clockOf(pace);
  try {
    for (let offset = 0; offset < from.size; ) {
      await room(offset);
      const chunk = await ask(hosts, hostId, { type: 'file-read', transfer: from.transfer, offset }, ['file-chunk', 'file-gone'], o);
      const bytes = Buffer.from(chunk.base64, 'base64');
      if (!bytes.length) continue; // a probe’s answer: ask for the chunk itself now
      if (chunk.offset !== offset || offset + bytes.length > from.size) throw new Error('The host sent another part of the file than Postbox asked for.');
      await fh.write(bytes, 0, bytes.length, offset);
      hash.update(bytes);
      offset += bytes.length;
      counted.written = offset;
      o.moved();
    }
  } finally {
    await fh.close();
  }
  return hash.digest('hex');
}

/** Tells the host it may delete its copy of a transfer. Nothing answers, and one that doesn’t reach it goes at logRetention. @param {any} hosts @param {string} hostId @param {string} transfer */
export function endFile(hosts, hostId, transfer) {
  try {
    hosts.link(hostId).send(message('postbox-to-daemon', 'file-end', { transfer }));
  } catch {
    // The host’s own sweep deletes it.
  }
}
