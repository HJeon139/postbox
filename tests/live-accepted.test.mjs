// #1975, slice 2, part 2b (designs/architecture/background-processes.md, “When a message counts as delivered”): the
// CLI’s replay of a message written into its live process is the proof it took it. The replay marks what the turn took
// as accepted (`acceptedAt`), which stays `taken` until the turn settles; a process that ends before the replay never
// had the message, so it goes back to waiting, not as a resend; one that ends after it lost a turn it had, which reopens
// once as a resend, without the old mark. Through the normal turn path, with a stand-in CLI that plays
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
 * A message written into the idle process, whose CLI then plays the recording up to line `upTo` and goes no further.
 * @param {number} upTo
 */
async function writtenThenCut(upTo) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([RECORDING.slice(0, upTo), 'block'], { pauseAfter: 12, resume });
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
  const r = await writtenThenCut(15); // its init (13), and nothing replayed
  assert.equal(r.now().state, 'taken');
  assert.equal(r.now().acceptedAt ?? null, null, 'no replay, no mark');
  crash(r);
  await until(() => r.spawned.length === 2, 'a new process took the message');
  assert.match(r.spawned[1].stdin, /please acknowledge/);
  assert.notEqual(r.now().resend, true, 'not a resend: the agent never had it');
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'and no failed reply');
});

test('#1975 the replay marks the entry accepted, still taken; a crash after it fails the turn, which had the message', { timeout: 15_000 }, async () => {
  const r = await writtenThenCut(16); // its init (13) and its replay (16)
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
