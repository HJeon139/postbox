import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { onLive, sendLive } from '../server/store-live.mjs';
import { readSnapshotFile } from '../server/store-snapshot-lines.mjs';
import { deferred, disk, folder, handleWith, image, opened, waiting } from './store-jsonl-fixture.mjs';

function pauseSnapshotWrite() {
  const paused = deferred();
  const release = deferred();
  const io = disk({
    async open(path, ...args) {
      const handle = await fs.open(path, ...args);
      if (!/snapshot\.json\.\d+\.tmp$/.test(String(path))) return handle;
      return handleWith(handle, {
        async write(...parts) {
          paused.resolve();
          await release.promise;
          return handle.write(...parts);
        },
      });
    },
  });
  return { io, paused, release };
}

test('a paused snapshot publishes live events and replays them once after restart', async (t) => {
  const { io, paused, release } = pauseSnapshotWrite();
  const dir = await folder(t);
  const store = await opened(t, dir, { io });
  store.emit('thread', { id: 'room', members: [] });
  const add = (id, text) => store.emit('item.add', { threadId: 'room', item: { id, kind: 'user', text } });
  // More than one snapshot piece, so the writer pauses before it serializes the next item.
  add('padding', 'x'.repeat(1_100_000));
  add('existing', 'before');
  await store.flush();
  const at = store.state.seq;
  const heard = [];
  const unsubscribe = store.subscribe((event) => heard.push(event.seq));
  const unsubscribeLive = onLive(store, (event) => heard.push(event.type));
  const snapshot = store.snapshot();
  let beforeRelease;
  try {
    await waiting(paused.promise, 'the first snapshot piece');
    store.emit('item.text', { threadId: 'room', id: 'existing', text: ' and after' });
    sendLive(store, { type: 'progress' });
    add('live', 'during the snapshot');
    beforeRelease = heard.slice();
  } finally {
    release.resolve();
    await snapshot;
    unsubscribe();
    unsubscribeLive();
  }
  await store.flush();
  assert.equal(store.snapshotView, null, 'a completed snapshot leaves no observer on further writes');
  assert.equal(store.sinceSnapshot, 2, 'only events newer than this snapshot count toward the next one');
  const pairs = (items) => items.slice(1).map(({ id, text }) => [id, text]);
  const saved = await readSnapshotFile(fs, join(dir, 'snapshot.json'));
  assert.equal(saved.seq, at);
  assert.deepEqual(pairs(saved.items.room), [['existing', 'before']]);
  const durable = await opened(t, await image(t, dir));
  assert.deepEqual(pairs(durable.state.items.room), [
    ['existing', 'before and after'],
    ['live', 'during the snapshot'],
  ]);
  assert.deepEqual(beforeRelease, [at + 1, 'progress', at + 2], 'the listeners hear the events in order before the snapshot writer resumes');
});

test('events published while opening the snapshot file are replayed after its cut', async (t) => {
  const paused = deferred();
  const release = deferred();
  const io = disk({
    async open(path, ...args) {
      if (/snapshot\.json\.\d+\.tmp$/.test(String(path))) {
        paused.resolve();
        await release.promise;
      }
      return fs.open(path, ...args);
    },
  });
  const dir = await folder(t);
  const store = await opened(t, dir, { io });
  store.emit('thread', { id: 'room', members: [] });
  store.emit('item.add', { threadId: 'room', item: { id: 'before', kind: 'user', text: 'Before the cut' } });
  await store.flush();
  const at = store.state.seq;
  const snapshot = store.snapshot();
  try {
    await waiting(paused.promise, 'the snapshot file to open');
    for (let i = 1; i <= 3; i++) {
      store.emit('item.add', { threadId: 'room', item: { id: `after-${i}`, kind: 'user', text: 'After the cut' } });
    }
    assert.equal(store.state.seq, at + 3);
  } finally {
    release.resolve();
    await snapshot;
  }
  await store.flush();
  assert.equal((await readSnapshotFile(fs, join(dir, 'snapshot.json'))).seq, at);
  const durable = await opened(t, await image(t, dir));
  assert.equal(durable.state.seq, store.state.seq);
  assert.deepEqual(durable.state.items.room, store.state.items.room);
});

test('inserting a middle inbox entry keeps the snapshot’s original positions and length', async (t) => {
  const { io, paused, release } = pauseSnapshotWrite();
  const dir = await folder(t);
  const store = await opened(t, dir, { io });
  store.emit('item.add', { threadId: 'room', item: { id: 'padding', text: 'x'.repeat(1_100_000) } });
  const names = ['first', 'second', 'third', 'fourth'];
  for (const [i, id] of names.entries()) store.emit('entry.add', { sessionId: 'agent', entry: { id, at: i * 10 } });
  await store.flush();
  const at = store.state.seq;
  const snapshot = store.snapshot();
  try {
    await waiting(paused.promise, 'the first snapshot piece');
    store.emit('entry.put', { sessionId: 'agent', entry: { id: 'inserted', at: 5 } });
    assert.equal(store.state.inbox.agent[1].id, 'inserted');
  } finally {
    release.resolve();
    await snapshot;
  }
  await store.flush();
  const saved = await readSnapshotFile(fs, join(dir, 'snapshot.json'));
  assert.equal(saved.seq, at);
  assert.deepEqual(
    saved.inbox.agent.map(({ id }) => id),
    names,
  );
  const durable = await opened(t, await image(t, dir));
  assert.deepEqual(
    durable.state.inbox.agent.map(({ id }) => id),
    ['first', 'inserted', 'second', 'third', 'fourth'],
  );
});

test('work patches during a snapshot reuse the published list at both history sizes', async (t) => {
  for (const size of [3_000, 30_000]) {
    const { io, paused, release } = pauseSnapshotWrite();
    const store = await opened(t, await folder(t), { io });
    for (let i = 0; i < size; i++) store.emit('work.add', { convId: 'room', entry: { id: String(i), kind: 'command', state: 'running' } });
    await store.flush();
    const list = store.state.work.room;
    const snapshot = store.snapshot();
    try {
      await waiting(paused.promise, 'the first snapshot piece');
      for (let i = 0; i < 3; i++) {
        store.emit('work.patch', { convId: 'room', id: String(i), patch: { state: 'done' } });
        const pending = store.pending.work('room');
        assert.ok(pending === list, `the patch at ${size} entries must not copy the list`);
        assert.equal(pending[i].state, 'done');
      }
    } finally {
      release.resolve();
      await snapshot;
    }
  }
});
