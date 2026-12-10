// #1975, slice 2, part 2b (designs/architecture/background-processes.md, “When a message counts as delivered”): the
// CLI’s replay of a message written into its live process is the proof it took it. The replay marks what the turn took
// as accepted (`acceptedAt`), which stays `taken` until the turn settles; a process that ends before the replay never
// had the message, so it goes back to waiting, not as a resend; one that ends after it had the message, so its turn
// fails as on main, for the person to Retry (only a turn lost to the network reopens, once, as a resend, without the
// old mark). Through the normal turn path, with a stand-in CLI that plays
// delivery-routes’ scenarioa-prime-framing1-plain-postresult (2.1.296), cut short: a message written after the first
// result (line 12) while a job ran, whose turn’s init is line 13 and whose replay is line 16.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';

const RECORDING = fixture('delivery-routes/scenarioa-prime-framing1-plain-postresult');
const lines = (/** @type {any} */ run) => run.stdin.split('\n').filter(Boolean);

test('the recording has the order these tests cut it at: the written turn’s init at 13, its replay at 16', () => {
  assert.equal(RECORDING[12].type, 'system');
  assert.equal(RECORDING[12].subtype, 'init');
  for (const e of RECORDING.slice(12, 15)) assert.notEqual(e.isReplay, true, 'nothing replayed before line 16');
  assert.equal(RECORDING[15].type, 'user');
  assert.equal(RECORDING[15].isReplay, true);
  assert.equal(RECORDING[15].parent_tool_use_id, null);
});

/**
 * A message written into the idle process, whose CLI then plays `stream` (from line 13 on) and goes no further.
 * @param {any[]} stream
 */
async function writtenThenCut(stream) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([stream, 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  r.rt.sendMessage(r.t.id, { text: '@coder please acknowledge' });
  await until(() => lines(r.spawned[0]).length === 2, 'it was written into the running process');
  const entry = r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.state === 'taken');
  assert.ok(entry, 'its turn took the entry');
  assert.equal(entry.acceptedAt ?? null, null, 'not accepted while only written');
  go();
  await until(() => r.spawned[0].paused === false && r.rt.turns.has(r.se.id), 'the CLI played on');
  await new Promise((done) => setTimeout(done, 30));
  const now = () => r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.id === entry.id);
  return { ...r, entry, now };
}

/** The process ends on its own, as a crash would. @param {any} r */
function crash(r) {
  r.children[0].emit('exit', 1, null);
  r.children[0].emit('close', 1, null);
}

test('#1975 a written message whose turn began but that the CLI never replayed goes back to waiting, not as a resend', { timeout: 15_000 }, async () => {
  const r = await writtenThenCut(RECORDING.slice(0, 15)); // its init (13), and nothing replayed
  assert.equal(r.now().state, 'taken');
  assert.equal(r.now().acceptedAt ?? null, null, 'no replay, no mark');
  crash(r);
  await until(() => r.spawned.length === 2, 'a new process took the message');
  assert.match(r.spawned[1].stdin, /please acknowledge/);
  assert.notEqual(r.now().resend, true, 'not a resend: the agent never had it');
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'and no failed reply');
});

test('#1975 the replay marks the entry accepted, still taken; a crash after it fails the turn, which had the message', { timeout: 15_000 }, async () => {
  const r = await writtenThenCut(RECORDING.slice(0, 16)); // its init (13) and its replay (16)
  assert.equal(r.now().state, 'taken', 'still taken: only the turn’s settlement delivers it');
  assert.equal(typeof r.now().acceptedAt, 'number', 'the replay marked it');
  const first = r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.id !== r.entry.id);
  assert.ok(!first || typeof first.acceptedAt === 'number', 'the first turn’s own replay (line 2) marked its take');
  crash(r);
  // The CLI had it, so a crash is the turn’s failure, as on main: delivered, for the person to Retry. One lost to the
  // network reopens as a resend instead, without the mark (delivery-accepted.test.mjs).
  await until(() => r.now().state !== 'taken', 'the turn settled');
  assert.equal(r.now().state, 'delivered');
  assert.notEqual(r.now().resend, true);
  assert.ok(
    r.store.items(r.t.id).some((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed'),
    'a failed reply',
  );
  assert.equal(r.spawned.length, 1, 'nothing started it again on its own');
});

// Only the CLI’s own echo of the message counts: a user event without isReplay, or one a subagent’s tool call carries,
// is no proof the turn’s message reached it (found in review of #2185).
for (const [what, e] of /** @type {[string, any][]} */ ([
  ['without isReplay', { ...RECORDING[15], isReplay: undefined }],
  ['with a parent_tool_use_id', { ...RECORDING[15], parent_tool_use_id: 'toolu_01subagent' }],
]))
  test(`#1975 a user event ${what} isn’t the replay: the written message still goes back untaken, unmarked`, { timeout: 15_000 }, async () => {
    const r = await writtenThenCut([...RECORDING.slice(0, 15), e]);
    assert.equal(r.now().acceptedAt ?? null, null, 'no mark');
    crash(r);
    await until(() => r.spawned.length === 2, 'a new process took the message');
    assert.notEqual(r.now().resend, true, 'not a resend');
    assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'no failed reply');
  });

/** The process plays `stream` with no message written into it, and the test ends it. @param {any[]} stream */
async function unwritten(stream) {
  const r = room([stream, 'block']);
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0] && r.spawned[0].stdin.length > 0, 'the first turn started');
  await new Promise((done) => setTimeout(done, 60));
  return r;
}

// A turn Postbox wrote no message into has nothing for a replay to prove: a crash fails it, as on main, so a CLI that
// can’t start (signed out, say) isn’t put back to start again in a loop (found in review of #2185).
test('#1975 the first turn’s process exits before any replay: the turn fails, and its message doesn’t go back to waiting', { timeout: 15_000 }, async () => {
  const r = await unwritten(RECORDING.slice(0, 1)); // its init, nothing replayed
  crash(r);
  await until(() => !r.rt.turns.has(r.se.id), 'the turn ended');
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(r.spawned.length, 1, 'nothing started it again');
  assert.ok(
    r.rt.delivery.inbox(r.se.id).every((/** @type {any} */ e) => e.state !== 'waiting' && e.state !== 'taken'),
    'its message isn’t waiting again',
  );
  assert.ok(
    r.store.items(r.t.id).some((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed'),
    'a failed reply',
  );
});

test('#1975 a turn the CLI started itself, whose process exits before its result, fails as on main: it isn’t a message never taken', {
  timeout: 15_000,
}, async () => {
  const r = await unwritten(RECORDING.slice(0, 23)); // the report turn’s init (23), and no result
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.rt.turns.has(r.se.id), 'the CLI started a turn of its own');
  assert.doesNotThrow(() => crash(r), 'its failure is settled, not thrown out of the process’s close');
  await until(() => !r.rt.turns.has(r.se.id), 'the turn ended');
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process’s record went with its exit');
  const failed = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  assert.equal(failed.length, 1, 'its turn failed, with a reply that says so');
  assert.deepEqual(
    failed[0].asked,
    { cli: true },
    'asked nothing, and marked so: Retry refuses it rather than sending the person’s last message again (#2188)',
  );
});
