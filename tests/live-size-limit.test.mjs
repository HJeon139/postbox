// #1975, slice 2, part 2b-i, found in the integrator’s review of #2172: a message written into a Claude Code process
// that outlived its turn, whose session turns out too large to go on (#674). deliver() starts such a session over at
// an exit; inside the live process that would end the agent’s work, so the session is forgotten, the message goes back
// to the inbox, and it starts over in a fresh session once the process exits, with the size-limit note, once.
// The stream is delivery-routes’ scenarioa-prime-framing1-plain-postresult (2.1.296) with the written turn’s reply
// (lines 17 and 18) cut and its result (19) made the size error, in Claude Code 2.1.318’s own words
// (claude-result.mjs, overSizeLimit: read from its binary; no turn has been recorded hitting it).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SIZE_LIMIT_START_TEXT } from '../server/adapters/claude-result.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { lines } from './live-admission-room.mjs';
import { room, until } from './live-process-room.mjs';

const RECORDING = fixture('delivery-routes/scenarioa-prime-framing1-plain-postresult');
const TOO_LARGE = {
  ...RECORDING[18],
  is_error: true,
  result: 'Request too large. Reduce the input (large tool results or pasted content) or start a new session; this conversation cannot continue as is.',
};
const STREAM = [...RECORDING.slice(0, 16), TOO_LARGE, ...RECORDING.slice(19)];

test('the stream cuts the written turn at its replay and ends it with the size error', () => {
  assert.equal(RECORDING[15].isReplay, true);
  assert.equal(RECORDING[18].type, 'result');
  assert.equal(STREAM[16].is_error, true);
});

test('#1975 a written message whose session is too large starts over in a fresh session at the exit, with the note, once', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([STREAM, 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  const session = r.store.state.sessions[r.se.id].backendState?.claudeSessionId;
  assert.ok(session, 'the first turn’s session');
  r.rt.sendMessage(r.t.id, { text: '@coder please acknowledge' });
  await until(() => lines(r.spawned[0]).length === 2, 'it was written into the running process');
  const entry = r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.state === 'taken');
  go();
  await until(() => r.spawned.length === 2, 'it started over in a process of its own at the exit');
  const failed = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  assert.equal(failed.length, 0, 'no failed reply: the message wasn’t answered, it starts over');
  assert.equal(r.spawned[1].args.includes('--resume'), false, 'a fresh session, not the one too large');
  assert.ok(r.spawned[1].stdin.includes(SIZE_LIMIT_START_TEXT), 'the agent is told why');
  assert.match(r.spawned[1].stdin, /please acknowledge/);
  const again = r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.id === entry.id);
  // Taken by the new process’s turn, or already delivered if its turn ended first: not waiting, failed or a resend.
  assert.ok(again?.state === 'taken' || again?.state === 'delivered', `the new process’s turn took it: ${again?.state}`);
  assert.notEqual(again?.resend, true);
  assert.notEqual(r.store.state.sessions[r.se.id].backendState?.sizeLimitStart, true, 'the note is owed once');
});

test('#1975 a message with no inbox entry, such as a Retry that took none, starts over at the exit too, not dropped', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([STREAM, 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Please acknowledge, from no entry.' });
  await until(() => lines(r.spawned[0]).length === 2, 'it was written into the running process');
  go();
  await until(() => r.spawned.length === 2, 'it started over in a process of its own at the exit');
  assert.match(r.spawned[1].stdin, /Please acknowledge, from no entry\./);
  assert.ok(r.spawned[1].stdin.includes(SIZE_LIMIT_START_TEXT));
});
