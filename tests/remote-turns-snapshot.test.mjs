// A remote turn’s snapshots and its link (server/remote/turns-snapshot.mjs, #2086): what changed in the conversation
// waits while the link still holds what was sent before, so a link slower than the room doesn’t fill the heap with
// snapshots; and the conversation goes whole only when its threads changed, not at each write of one. The rig is
// tests/remote-turns-helpers.mjs, whose link here says what waits on it, as server/remote/link.mjs’s `queued` does.
// Nothing here starts a process or opens a connection.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encode, REMOTE_LIMITS } from '../shared/remote-protocol.mjs';
import * as arrange from './arrange.mjs';
import { rig, running, settled, starts, until } from './remote-turns-helpers.mjs';

const SNAPSHOTS = new Set(['snapshot', 'snapshot-items']);

/**
 * The rig’s link as a slow ssh leaves it: each snapshot it’s sent waits on it until taken(). Returns the snapshots
 * sent since the last look, and taken().
 * @param {any} r
 */
function slowLink(r) {
  let waiting = 0;
  let seen = r.link.sent.length;
  const send = r.link.send;
  r.link.send = (/** @type {any} */ msg) => {
    const sent = send(msg);
    if (sent && SNAPSHOTS.has(msg.type)) waiting += encode(msg).length;
    return sent;
  };
  Object.defineProperty(r.link, 'queued', { get: () => waiting });
  return {
    taken: () => {
      waiting = 0;
    },
    sent: () => {
      const since = r.link.sent.slice(seen).filter((/** @type {any} */ m) => SNAPSHOTS.has(m.type));
      seen = r.link.sent.length;
      return since;
    },
  };
}

/**
 * A topic opened in a room: the conversation has another thread, which only a whole snapshot can say.
 * @param {any} r @param {number} n @param {string} [room]
 */
const openTopic = (r, n, room = r.t.id) =>
  arrange.putThread(r.rt, { id: `th_topic_${n}`, projectId: 'p1', parentId: room, kind: 'topic', title: `Topic ${n}`, members: [] });

test('#2086: a remote turn’s snapshots wait while the link holds the last one, so a slow link holds one, not one a second', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots(); // what the turn’s start changed
  const link = slowLink(r);
  // Sixty seconds of a busy room over a link that takes nothing: a topic opens, then the timer’s flush runs.
  for (let second = 1; second <= 60; second++) {
    openTopic(r, second);
    r.rt.remote.flushSnapshots();
  }
  const sent = link.sent();
  assert.deepEqual(
    sent.map((m) => m.type),
    ['snapshot'],
    'one snapshot waits on the link; the rest wait for it to be taken',
  );
  assert.ok(r.rt.remote.flushTimer, 'the changes kept are flushed again, on the timer');
  // Taken: the next flush sends the conversation as it is now, once.
  const last = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'said while the link was behind' });
  link.taken();
  r.rt.remote.flushSnapshots();
  const [next, ...more] = link.sent();
  assert.equal(next.type, 'snapshot');
  assert.equal(next.turn, turn);
  assert.ok(
    next.threads[0].items.some((/** @type {any} */ i) => i.id === last.id),
    'it has what changed while it waited',
  );
  assert.deepEqual(more, []);
  r.d.end(turn);
  await settled(r);
});

test('#2086: items that change while the link is behind go once it’s taken, none of them lost', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  const link = slowLink(r);
  const first = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'the first' });
  r.rt.remote.flushSnapshots(); // sent: it waits on the link from here
  assert.deepEqual(
    link.sent().map((m) => m.items.map((/** @type {any} */ i) => i.id)),
    [[first.id]],
  );
  const second = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'the second' });
  r.rt.remote.flushSnapshots();
  const third = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'the third' });
  r.rt.remote.flushSnapshots();
  assert.deepEqual(link.sent(), [], 'nothing more is sent while the link is behind');
  link.taken();
  r.rt.remote.flushSnapshots();
  assert.deepEqual(
    link.sent().map((m) => [m.type, m.items.map((/** @type {any} */ i) => i.id)]),
    [['snapshot-items', [second.id, third.id]]],
  );
  r.d.end(turn);
  await settled(r);
});

test('#2086: every turn on a host is sent its changes in the same flush, though the first of them fills the link', async () => {
  const r = rig();
  // A second agent on the same host, in a room with the first.
  const other = r.rt.createPersona({ handle: 'tester', backend: 'claude-code' });
  r.store.emit('persona', { ...r.rt.persona(other.id), permissionMode: 'ask', remote: { hostId: r.host.id } });
  const room = r.rt.createThread({ projectId: 'p1', title: 'Two on a host', personaIds: [r.rt.personas.forSession(r.se()).id, other.id] });
  r.rt.sendMessage(room.id, { text: '@coder @tester hi' });
  await until(() => starts(r.d).length === 2 && r.rt.remote.live.size === 2, 'both turns to start on the host');
  await until(() => [...r.rt.remote.live.values()].every((/** @type {any} */ l) => l.current), 'both turns to have their host turn');
  r.rt.remote.flushSnapshots();
  const link = slowLink(r);
  openTopic(r, 1, room.id);
  r.rt.remote.flushSnapshots();
  const turns = link.sent().map((m) => m.turn);
  assert.deepEqual(
    turns.sort(),
    starts(r.d)
      .map((s) => s.turn)
      .sort(),
    'each turn’s snapshot went, in one flush',
  );
  openTopic(r, 2, room.id);
  r.rt.remote.flushSnapshots();
  assert.deepEqual(link.sent(), [], 'and the next waits for the link, for both');
  for (const s of starts(r.d)) r.d.end(s.turn);
  await settled(r);
});

test('#2086: a turn that ends while its changes wait for the link leaves nothing kept and no timer', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  slowLink(r);
  openTopic(r, 1);
  r.rt.remote.flushSnapshots(); // sent: the link is behind from here
  openTopic(r, 2);
  r.rt.remote.flushSnapshots();
  assert.equal(r.rt.remote.dirty.size, 1, 'kept for the next flush');
  r.d.end(turn);
  await settled(r);
  r.rt.remote.flushSnapshots();
  assert.equal(r.rt.remote.dirty.size, 0);
  assert.equal(r.rt.remote.flushTimer, null);
});

test('#2086: a turn with no link of its own waits on its host’s, as its snapshot is sent on it', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  const link = slowLink(r);
  openTopic(r, 1);
  r.rt.remote.flushSnapshots(); // sent: the link is behind from here
  link.sent();
  r.rt.remote.live.get(r.se().id).link = null; // as before its start has one, or while it’s attached again
  openTopic(r, 2);
  r.rt.remote.flushSnapshots();
  assert.deepEqual(link.sent(), [], 'the host’s link is behind, so this waits');
  r.d.end(turn);
  await settled(r);
});

/** The snapshots the rig’s link was sent after `from` messages. @param {any} r @param {number} from */
const snapshotsSince = (r, from) => r.link.sent.slice(from).filter((/** @type {any} */ m) => SNAPSHOTS.has(m.type));

test('#2086: a write of a thread that leaves the conversation’s threads as they are sends no whole snapshot', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  const from = r.link.sent.length;
  // As each message and each reply writes the room’s thread (server/message-queue.mjs, server/reply-segment.mjs).
  for (let n = 1; n <= 5; n++) {
    arrange.setThread(r.rt, r.t.id, { hops: n, lastSpeaker: r.se().id });
    r.rt.remote.flushSnapshots();
  }
  assert.deepEqual(snapshotsSince(r, from), [], 'the host has these threads already');
  // An item that changes with such a write still goes, as its own.
  const it = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'one more thing' });
  arrange.setThread(r.rt, r.t.id, { hops: 0 });
  r.rt.remote.flushSnapshots();
  assert.deepEqual(
    snapshotsSince(r, from).map((m) => [m.type, m.items.map((/** @type {any} */ i) => i.id)]),
    [['snapshot-items', [it.id]]],
  );
  r.d.end(turn);
  await settled(r);
});

test('#2086: a new thread in the conversation sends the snapshot whole, once, with the thread in it', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  const from = r.link.sent.length;
  const topic = openTopic(r, 1);
  assert.ok(r.rt.remote.flushTimer, 'a thread’s write is flushed on the timer');
  r.rt.remote.flushSnapshots();
  const [whole, ...more] = snapshotsSince(r, from);
  assert.equal(whole.type, 'snapshot');
  assert.deepEqual(
    whole.threads.map((/** @type {any} */ t) => t.id),
    [r.t.id, topic.id],
  );
  assert.deepEqual(more, []);
  // The host has the new list now: a write of the new thread sends nothing more.
  arrange.setThread(r.rt, topic.id, { hops: 1 });
  r.rt.remote.flushSnapshots();
  assert.equal(snapshotsSince(r, from).length, 1);
  r.d.end(turn);
  await settled(r);
});

test('#2086: a conversation with more threads than a snapshot carries isn’t sent whole at each write of one', async () => {
  const r = rig();
  for (let n = 1; n <= REMOTE_LIMITS.snapshotThreads; n++) openTopic(r, n);
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  const from = r.link.sent.length;
  arrange.setThread(r.rt, r.t.id, { hops: 1 });
  r.rt.remote.flushSnapshots();
  assert.deepEqual(snapshotsSince(r, from), [], 'the threads the host can be sent are the ones it has');
  r.d.end(turn);
  await settled(r);
});

test('#2083: while its link has no session a turn’s changes build no snapshot and arm no timer; the welcome sends them', async () => {
  const r = rig();
  const turn = await running(r);
  r.rt.remote.flushSnapshots();
  // Each item a snapshot holds is read through here: a count of the work a snapshot’s build is.
  let read = 0;
  const readLine = r.rt.memory.readLine.bind(r.rt.memory);
  r.rt.memory.readLine = (/** @type {any[]} */ ...args) => {
    read++;
    return readLine(...args);
  };
  // The session drops, and the link is between sessions, as it is while a host can’t be reached.
  r.link.connected = false;
  const from = r.link.sent.length;
  const said = [];
  for (let second = 1; second <= 5; second++) {
    said.push(arrange.post(r.rt, r.t.id, { kind: 'user', text: `said with the host away, ${second}` }).id);
    r.rt.remote.flushSnapshots();
    r.rt.remote.flushSnapshots(); // the flush a failed send would have armed
  }
  const topic = openTopic(r, 1);
  r.rt.remote.flushSnapshots();
  assert.equal(read, 0, 'nothing is built for a link that can’t take it');
  assert.equal(r.rt.remote.dirty.size, 0, 'and nothing is kept: the welcome sends the conversation whole');
  assert.equal(r.rt.remote.flushTimer, null, 'so no timer waits to try again');
  assert.deepEqual(snapshotsSince(r, from), []);
  // The host is back: its welcome gets the conversation whole, with what changed meanwhile.
  r.link.reconnect();
  await until(() => snapshotsSince(r, from).length > 0, 'the welcome’s snapshot');
  const [whole, ...more] = snapshotsSince(r, from);
  assert.equal(whole.type, 'snapshot');
  assert.equal(whole.turn, turn);
  assert.deepEqual(
    whole.threads.map((/** @type {any} */ t) => t.id),
    [r.t.id, topic.id],
  );
  const sent = new Set(whole.threads[0].items.map((/** @type {any} */ i) => i.id));
  assert.deepEqual(
    said.filter((id) => !sent.has(id)),
    [],
  );
  assert.deepEqual(more, []);
  r.d.end(turn);
  await settled(r);
});
