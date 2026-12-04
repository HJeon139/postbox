// The conversation snapshot a remote turn’s host keeps (#120, server/remote/turns.mjs): it goes before the adapter’s
// `start`, so the reading tools on the host never find it missing, again in full at each welcome, and as
// snapshot-items while the turn runs.
//
// What changes while the turn runs gathers for SNAPSHOT_FLUSH_MS, and then waits for the link to empty (#2086): a
// snapshot is up to REMOTE_LIMITS.lineBytes, and the link holds what ssh hasn’t taken yet on the heap, so one sent each
// second over a link that takes less than that grew the heap until Postbox ran out. Each says how the conversation is
// when it’s built, so waiting loses nothing: the next one sent has every change since.

import { encodedBytes, REMOTE_LIMITS } from '../../shared/remote-protocol.mjs';
import { cutText } from '../../shared/text-parts.mjs';
import { appOf } from '../apps.mjs';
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
    .map((/** @type {string} */ id) => ({ id, items: readable(rts, id).map((/** @type {any} */ i) => itemOf(rts, i, se)) }));
  return { home: se.threadId, threads: fit(threads) };
}

/** read_conversation’s items for a thread. @param {RemoteTurns} rts @param {string} threadId */
function readable(rts, threadId) {
  return rts.rt.store
    .items(threadId)
    .filter((/** @type {any} */ i) => i.kind !== 'system' || i.variant === 'wake')
    .slice(-REMOTE_LIMITS.snapshotItems);
}

/** @param {RemoteTurns} rts @param {any} i @param {any} se */
function itemOf(rts, i, se) {
  // Never inside a character (#675).
  const line = cutText(String(rts.rt.memory.readLine(i, se) ?? ''), REMOTE_LIMITS.snapshotLineChars);
  // An app's code isn't in the snapshot (#516's S1): read with Postbox away, its item says how to read it.
  const offline = appOf(rts.rt, i) ? `\n\n${appCodeOfflineLine(i.id)}` : '';
  const text = cutText(`${rts.rt.memory.readLine(i, se, Number.POSITIVE_INFINITY) ?? ''}${offline}`, REMOTE_LIMITS.snapshotTextChars);
  return { id: i.id, line, text, ...(i.kind === 'block' && i.valid && typeof i.block?.id === 'string' ? { blockId: i.block.id } : {}) };
}

/** @param {RemoteTurns} rts @param {Live} live @param {string} turn */
export function sendSnapshot(rts, live, turn) {
  const se = rts.rt.s.sessions[live.sessionId];
  const link = live.link ?? linkOf(rts, live.hostId);
  if (!se || !link) return false;
  const sent = send(link, 'snapshot', { turn, ...snapshotOf(rts, se) });
  // Not sent: it goes in full at the next welcome.
  if (!sent) markDirty(rts, live.sessionId, null, null);
  return sent;
}

/** @param {RemoteTurns} rts @param {any} ev */
export function onStoreEvent(rts, ev) {
  if (!rts.live.size) return;
  const d = ev.data ?? {};
  if (ev.type === 'item.add' || ev.type === 'item.patch' || ev.type === 'item.text' || ev.type === 'app') {
    const id = ev.type === 'app' ? d.itemId : ev.type === 'item.add' ? d.item?.id : d.id;
    for (const live of rts.live.values()) if (inConversation(rts, live, d.threadId)) markDirty(rts, live.sessionId, d.threadId, id);
  } else if (ev.type === 'item.move' || ev.type === 'thread') {
    // A moved item changes the order, and a new thread the list: snapshot-items can say neither, so it goes in full.
    const threadId = ev.type === 'thread' ? d.id : d.threadId;
    for (const live of rts.live.values()) if (inConversation(rts, live, threadId)) markDirty(rts, live.sessionId, null, null);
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
    if (live?.current && se) turns.push({ sessionId, d, live, se, turn: live.current, behind: linkHolds(rts, live) });
  }
  for (const { sessionId, d, live, se, turn, behind } of turns) {
    if (behind) {
      rts.dirty.set(sessionId, d);
      flushLater(rts);
      continue;
    }
    if (d.full) {
      sendSnapshot(rts, live, turn);
      continue;
    }
    const threads = rts.rt.threads.conversationThreads(se.threadId);
    for (const [threadId, ids] of d.items) {
      if (!threads.includes(threadId)) continue;
      const items = readable(rts, threadId)
        .filter((/** @type {any} */ i) => ids.has(i.id))
        .map((/** @type {any} */ i) => itemOf(rts, i, se));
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
