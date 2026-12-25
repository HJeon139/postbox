// The conversation snapshot a remote turn’s host keeps (#120, server/remote/turns.mjs): it goes before the adapter’s
// `start`, so the reading tools on the host never find it missing, again in full at each welcome, and as
// snapshot-items while the turn runs. What snapshot-items can’t say goes in full then too: a moved item, and a change
// to the list of the conversation’s threads. While the link has no session nothing is built or kept: the welcome’s
// snapshot has it all (#2083).
//
// What changes while the turn runs gathers for SNAPSHOT_FLUSH_MS, and then waits for the link to empty (#2086): a
// snapshot is up to REMOTE_LIMITS.lineBytes, and the link holds what ssh hasn’t taken yet on the heap, so one sent each
// second over a link that takes less than that grew the heap until Postbox ran out. Each says how the conversation is
// when it’s built, so waiting loses nothing: the next one sent has every change since.

import { READING } from '../../shared/limits.mjs';
import { encodedBytes, REMOTE_LIMITS } from '../../shared/remote-protocol.mjs';
import { cutText } from '../../shared/text-parts.mjs';
import { lineReader, readByAgents } from '../amended-line.mjs';
import { appOf } from '../apps.mjs';
import { picturesOf } from '../review-picture-files.mjs';
import { linkOf } from './turns-need.mjs';
import { SNAPSHOT_FLUSH_MS, send } from './turns-shared.mjs';

/** What an app item's snapshot text ends with, in place of its code. @param {string} id */
export const appCodeOfflineLine = (id) =>
  `Its code needs Postbox connected, and Postbox isn’t answering this host now: try read_message { id: "${id}" } again in a moment.`;

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */
/** @typedef {import('./turns-shared.mjs').Live} Live */

/**
 * The conversation as the session’s reading tools see it: its threads in conversationThreads’ order, each with the
 * items read_conversation pages through (every one counts, so one with no line is kept with an empty one), each with
 * its line and the full text read_message reads, in the runtime’s own words.
 * @param {RemoteTurns} rts @param {any} se
 */
export function snapshotOf(rts, se) {
  const rt = rts.rt;
  const threads = rt.threads
    .conversationThreads(se.threadId)
    .slice(0, REMOTE_LIMITS.snapshotThreads)
    .map((/** @type {string} */ id) => ({ id, items: readable(rts, id).map((/** @type {any} */ i) => itemOf(rts, i, se, id)) }));
  return { home: se.threadId, threads: fit(threads) };
}

/** read_conversation’s items for a thread. @param {RemoteTurns} rts @param {string} threadId */
function readable(rts, threadId) {
  return rts.rt.store.items(threadId).filter(readByAgents).slice(-REMOTE_LIMITS.snapshotItems);
}

/** @param {RemoteTurns} rts @param {any} i @param {any} se @param {string} threadId */
function itemOf(rts, i, se, threadId) {
  const { memory } = rts.rt;
  // The host holds the amended message too, so its amendment leaves the text to it (#212).
  const read = (/** @type {number} */ n) => lineReader(memory, se, [{ id: i.itemId }], () => memory.readLine(i, se, n))(i) ?? '';
  // Never inside a character (#675).
  const line = cutText(read(READING.item), REMOTE_LIMITS.snapshotLineChars);
  const text = cutText(`${read(Number.POSITIVE_INFINITY)}${offlineOf(rts, i, se, threadId)}`, REMOTE_LIMITS.snapshotTextChars);
  return { id: i.id, line, text, ...(i.kind === 'block' && i.valid && typeof i.block?.id === 'string' ? { blockId: i.block.id } : {}) };
}

/**
 * What an item read on the host with Postbox away says it lacks: an app's code isn't in the snapshot (#516's S1), so
 * its item says how to read it; nor are a review’s pictures (#2581), so it names them, and how this session’s agent
 * has them. @param {RemoteTurns} rts @param {any} i @param {any} se @param {string} threadId
 */
function offlineOf(rts, i, se, threadId) {
  if (appOf(rts.rt, i)) return `\n\n${appCodeOfflineLine(i.id)}`;
  const pictures = picturesOf(rts.rt.assets, threadId, i).map((p) => p.name);
  const images = rts.rt.adapters.get(rts.rt.personas.forSession(se)?.backend)?.capabilities?.images === true;
  return pictures.length ? `\n\n${picturesOfflineLine(i.id, pictures, images)}` : '';
}

/**
 * What a review read on the host with Postbox away says of its pictures: none came, and how its agent has them, by
 * whether its backend sees a tool’s images (a read returns them once Postbox is connected) or not (a read on a host
 * never carries them; once connected, a read says how they come). @param {string} id @param {string[]} names @param {boolean} images
 */
const picturesOfflineLine = (id, names, images) =>
  `[Postbox] This review’s pictures (${names.join(', ')}) didn’t come with this read: Postbox isn’t connected to this host. ${
    images
      ? `Once it is, read_message { id: "${id}" } again returns them with its answer.`
      : `Your backend sees no picture in a tool’s answer, so no read on this host carries them; once Postbox is connected, read_message { id: "${id}" } again says how they come.`
  }`;

/** @param {RemoteTurns} rts @param {Live} live @param {string} turn */
export function sendSnapshot(rts, live, turn) {
  const se = rts.rt.s.sessions[live.sessionId];
  const link = live.link ?? linkOf(rts, live.hostId);
  if (!se || !link) return false;
  const snapshot = snapshotOf(rts, se);
  const sent = send(link, 'snapshot', { turn, ...snapshot });
  // Not sent: it goes in full at the next welcome.
  if (!sent) markDirty(rts, live.sessionId, null, null);
  else live.snapshotThreads = listOf(snapshot.threads.map((t) => t.id));
  return sent;
}

/** A conversation’s threads as one string, to tell whether the list a host has is still the list. @param {string[]} ids */
const listOf = (ids) => ids.join('\n');

/** @param {RemoteTurns} rts @param {any} ev */
export function onStoreEvent(rts, ev) {
  if (!rts.live.size) return;
  const d = ev.data ?? {};
  if (ev.type === 'item.add' || ev.type === 'item.patch' || ev.type === 'item.text' || ev.type === 'app') {
    const id = ev.type === 'app' ? d.itemId : ev.type === 'item.add' ? d.item?.id : d.id;
    for (const live of rts.live.values()) if (inConversation(rts, live, d.threadId)) markDirty(rts, live.sessionId, d.threadId, id);
  } else if (ev.type === 'item.move') {
    // A moved item changes the order, which snapshot-items can’t say, so it goes in full.
    for (const live of rts.live.values()) if (inConversation(rts, live, d.threadId)) markDirty(rts, live.sessionId, null, null);
  } else if (ev.type === 'thread') {
    // A new thread changes the list, which snapshot-items can’t say either. Most writes of a thread leave the list as
    // it is (each message and each reply writes one: its hops, its last speaker), so the flush looks (flushSnapshots).
    for (const live of rts.live.values()) if (inConversation(rts, live, d.id)) noteThread(rts, live.sessionId);
  }
}

/** @param {RemoteTurns} rts @param {Live} live @param {string} threadId */
function inConversation(rts, live, threadId) {
  const se = rts.rt.s.sessions[live.sessionId];
  if (!se || !threadId) return false;
  const root = (/** @type {string} */ id) => rts.rt.threads.lineage(id).at(-1);
  return root(threadId) === root(se.threadId);
}

/** @param {RemoteTurns} rts @param {string} sessionId @param {string | null} threadId @param {string | null} itemId  null: all of it */
function markDirty(rts, sessionId, threadId, itemId) {
  const d = rts.dirty.get(sessionId) ?? { full: false, items: new Map() };
  rts.dirty.set(sessionId, d);
  if (!threadId || !itemId) d.full = true;
  else {
    const set = d.items.get(threadId) ?? new Set();
    set.add(itemId);
    d.items.set(threadId, set);
  }
  flushLater(rts);
}

/**
 * A thread of the session’s conversation was written: its next flush sees whether the conversation’s threads changed.
 * @param {RemoteTurns} rts @param {string} sessionId
 */
function noteThread(rts, sessionId) {
  if (!rts.dirty.has(sessionId)) rts.dirty.set(sessionId, { full: false, items: new Map() });
  flushLater(rts);
}

/** The next flush, SNAPSHOT_FLUSH_MS from now, unless one is due. @param {RemoteTurns} rts */
function flushLater(rts) {
  if (rts.flushTimer || rts.closed) return;
  rts.flushTimer = rts.setTimer(() => flushSnapshots(rts), SNAPSHOT_FLUSH_MS);
  rts.flushTimer?.unref?.();
}

/**
 * Whether a live turn’s link still holds something ssh hasn’t taken (server/remote/link.mjs, `queued`). A link that
 * can’t say holds nothing. @param {RemoteTurns} rts @param {Live} live
 */
function linkHolds(rts, live) {
  return ((live.link ?? linkOf(rts, live.hostId))?.queued ?? 0) > 0;
}

/**
 * Whether a live turn’s link has no session now (server/remote/link.mjs, `connected`): between a drop and the next
 * welcome, or after it gave up; or the manager has no link to give. @param {RemoteTurns} rts @param {Live} live
 */
function linkAway(rts, live) {
  return !(live.link ?? linkOf(rts, live.hostId))?.connected;
}

/**
 * Sends what changed in each live turn’s conversation: snapshot-items per thread, or the whole snapshot. A turn whose
 * link still holds what was sent before keeps its changes for the next flush (the header, #2086).
 * @param {RemoteTurns} rts
 */
export function flushSnapshots(rts) {
  rts.flushTimer = null;
  const dirty = [...rts.dirty];
  rts.dirty.clear();
  // Each live turn with changes, and whether its link is behind. Asked of every link before anything is sent: what
  // this flush sends doesn’t count, so the turns on one host are all sent their changes in the same flush.
  const turns = [];
  for (const [sessionId, d] of dirty) {
    const live = rts.live.get(sessionId);
    const se = rts.rt.s.sessions[sessionId];
    // A turn whose link has no session keeps nothing: nothing could be sent, the welcome sends the conversation whole
    // (turns-messages.mjs, onConnected), and building it to find that out held the event loop each second (#2083).
    if (!live?.current || !se || linkAway(rts, live)) continue;
    turns.push({ sessionId, d, live, se, turn: live.current, behind: linkHolds(rts, live) });
  }
  for (const { sessionId, d, live, se, turn, behind } of turns) {
    if (behind) {
      rts.dirty.set(sessionId, d);
      flushLater(rts);
      continue;
    }
    const threads = rts.rt.threads.conversationThreads(se.threadId);
    // Whole when its threads are no longer the ones the host was last sent, in their order: a thread was added, or
    // one’s parent changed. A write of a thread that leaves the list alone sends nothing: sending the conversation
    // whole for each one filled the link (#2086) and held the event loop while each was built (#2083).
    if (d.full || listOf(threads.slice(0, REMOTE_LIMITS.snapshotThreads)) !== live.snapshotThreads) {
      sendSnapshot(rts, live, turn);
      continue;
    }
    for (const [threadId, ids] of d.items) {
      if (!threads.includes(threadId)) continue;
      const items = readable(rts, threadId)
        .filter((/** @type {any} */ i) => ids.has(i.id))
        .map((/** @type {any} */ i) => itemOf(rts, i, se, threadId));
      if (items.length && !send(live.link, 'snapshot-items', { turn, thread: threadId, items })) markDirty(rts, sessionId, null, null);
    }
  }
}

/**
 * A snapshot within one message’s limit: the oldest items’ full text goes first (their lines stay, so paging still
 * counts them), then their lines.
 * @param {{ id: string, items: { id: string, line: string, text: string, blockId?: string }[] }[]} threads
 */
function fit(threads) {
  const limit = REMOTE_LIMITS.lineBytes - 64 * 1024;
  if (encodedBytes({ threads }) <= limit) return threads;
  for (const field of /** @type {const} */ (['text', 'line'])) {
    const all = threads.flatMap((t) => t.items);
    let size = encodedBytes({ threads });
    for (const it of all) {
      if (size <= limit) return threads;
      size -= Buffer.byteLength(JSON.stringify(it[field]), 'utf8') - 2;
      it[field] = '';
    }
  }
  return threads;
}
