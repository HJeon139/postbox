// #2147: the live probe must distinguish a resumed session from a fresh one and a changed guide from history.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { checkLiveGuide } from '../tools/conformance/live-guide.mjs';
import { stopOnSignal } from '../tools/conformance/live-stop.mjs';

function roomFor({
  second = 'new-marker',
  resumed = 'session-1',
  first = 'old-marker',
  harness = 'antigravity-cli',
  start = 'session-1',
  statuses = ['done', 'done'],
} = {}) {
  const key = harness === 'kiro-cli' ? 'kiroSessionId' : 'agySessionId';
  const session = { personaId: 'persona-1', backendState: { [key]: start } };
  const updates = [];
  let turns = 0;
  const talk = {
    sessions: () => [session],
    replies: () => [{ status: statuses[turns - 1] }],
    say: async () => {
      turns++;
      if (turns === 2) session.backendState[key] = resumed;
      return turns === 1 ? first : second;
    },
  };
  return { room: { harness, conversation: () => talk, rt: { updatePersona: (id, patch) => updates.push({ id, patch }) } }, updates };
}

test('a changed guide is tested only in the same resumed session', async () => {
  const { room, updates } = roomFor();
  const markers = ['old-marker', 'new-marker'];
  const result = await checkLiveGuide(room, () => markers.shift());
  assert.equal(result.ok, true);
  assert.match(updates[0].patch.instructions, /new-marker/);
  const stale = ['old-marker', 'new-marker'];
  assert.equal((await checkLiveGuide(roomFor({ second: 'old-marker' }).room, () => stale.shift())).ok, false);
});

test('a fresh or missing backend session cannot pass as a resume', async () => {
  for (const resumed of ['session-2', null]) {
    const markers = ['old-marker', 'new-marker'];
    assert.equal((await checkLiveGuide(roomFor({ resumed }).room, () => markers.shift())).ok, false);
  }
});

test('Kiro uses its own saved session id', async () => {
  const markers = ['old-marker', 'new-marker'];
  assert.equal((await checkLiveGuide(roomFor({ harness: 'kiro-cli' }).room, () => markers.shift())).ok, true);
});

test('a missing or wrong first answer cannot lead to a passing resume', async () => {
  const markers = ['old-marker', 'new-marker'];
  const { room, updates } = roomFor({ first: 'wrong' });
  assert.equal((await checkLiveGuide(room, () => markers.shift())).ok, false);
  assert.deepEqual(updates, []);
});

test('a reused marker cannot distinguish the resume from the history', async () => {
  await assert.rejects(
    checkLiveGuide(roomFor().room, () => 'old-marker'),
    /must differ/,
  );
});

test('signals close the room once before exiting, and the fake sends no signal to a process', async () => {
  const fake = new EventEmitter();
  const exited = [];
  fake.exit = (code) => exited.push(code);
  let closed = 0;
  let finish;
  const closing = new Promise((resolve) => {
    finish = resolve;
  });
  const remove = stopOnSignal(fake, () => {
    closed++;
    return closing;
  });
  fake.emit('SIGINT');
  fake.emit('SIGTERM');
  assert.equal(closed, 1);
  assert.deepEqual(exited, []);
  finish();
  await closing;
  await new Promise(setImmediate);
  assert.deepEqual(exited, [130]);
  remove();
  assert.equal(fake.listenerCount('SIGHUP'), 0);
});

test('both turns must finish and the first must have a session id', async () => {
  for (const opts of [{ start: null }, { statuses: ['failed', 'done'] }, { statuses: ['done', 'failed'] }]) {
    const markers = ['old-marker', 'new-marker'];
    assert.equal((await checkLiveGuide(roomFor(opts).room, () => markers.shift())).ok, false);
  }
});

test('an unsupported backend cannot run a check', async () => {
  await assert.rejects(checkLiveGuide(roomFor({ harness: 'codex' }).room), /supports only/);
});

test('a missing first session stops before changing its instructions', async () => {
  const { room, updates } = roomFor({ start: null });
  const markers = ['old-marker', 'new-marker'];
  assert.equal((await checkLiveGuide(room, () => markers.shift())).ok, false);
  assert.deepEqual(updates, []);
});

test('a missing resume marker is refused', async () => {
  const markers = ['old-marker', ''];
  await assert.rejects(
    checkLiveGuide(roomFor().room, () => markers.shift()),
    /must differ/,
  );
});

test('the start marker remains inconclusive even in the same resumed session', async () => {
  let markers = ['old-marker', 'new-marker'];
  assert.equal((await checkLiveGuide(roomFor({ second: 'old-marker' }).room, () => markers.shift())).verdict, 'inconclusive');
  markers = ['old-marker', 'new-marker'];
  assert.equal((await checkLiveGuide(roomFor({ second: 'old-marker', resumed: 'another' }).room, () => markers.shift())).verdict, 'inconclusive');
});

test('a different answer is inconclusive rather than proof the guide was dropped', async () => {
  const markers = ['old-marker', 'new-marker'];
  assert.equal((await checkLiveGuide(roomFor({ second: 'I do not know' }).room, () => markers.shift())).verdict, 'inconclusive');
});
