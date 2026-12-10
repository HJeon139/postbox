// #1975, slice 2, part 2b-i (designs/508/1975-live-process.md, “Which message enters a live process”): a message to an
// agent whose Claude Code process outlived its turn enters that process when a process started for it now would be the
// same one, and otherwise waits for its exit. Through the normal turn path, with a stand-in CLI that plays a recording
// and holds stdin open: delivery-routes’ scenarioa-prime-framing1-plain-postresult (2.1.296), in which a message was
// written after the first result while a background job ran, and the CLI took it as a turn of its own (init 13, its
// replay 16, its result 19) before reporting the job (init 23, result 25).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameProcess, sessionless } from '../server/adapters/claude-admit.mjs';
import * as arrange from './arrange.mjs';
import { room, sleep, until } from './live-process-room.mjs';

const RECORDING = 'delivery-routes/scenarioa-prime-framing1-plain-postresult';

/** The first turn ended at its result (line 12) with its job running, the stand-in held there until `go`. */
async function idleProcess() {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([RECORDING, 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  return { ...r, go };
}

const lines = (/** @type {any} */ run) => run.stdin.split('\n').filter(Boolean);

test('#1975 only the session flags are left out of the comparison: a resumed session is the same process', () => {
  const start = ['-p', '--session-id', 's1', '--mcp-config', 'x', '--allowedTools', 'Read'];
  assert.deepEqual(sessionless(start), ['-p', '--mcp-config', 'x', '--allowedTools', 'Read']);
  assert.equal(sameProcess(start, ['-p', '--resume', 's1', '--mcp-config', 'x', '--allowedTools', 'Read']), true);
  assert.equal(sameProcess(start, ['-p', '--resume', 's1', '--mcp-config', 'x', '--allowedTools', 'Read,Bash']), false, 'a changed grant');
  assert.equal(sameProcess(start, ['-p', '--resume', 's1', '--mcp-config', 'y', '--allowedTools', 'Read']), false, 'another token');
});

test('#1975 a second message to an unchanged idle process enters it: no new process, and its turn ends at its own result', { timeout: 15_000 }, async () => {
  const { rt, store, t, se, spawned, go } = await idleProcess();
  assert.equal(rt.running.busy(se.id), false, 'an idle process takes a delivery');
  rt.turnService.run(se.id, { kind: 'user', text: 'Please acknowledge.' });
  await until(() => lines(spawned[0]).length === 2, 'the message was written into the running process');
  assert.match(JSON.parse(lines(spawned[0])[1]).message.content[0].text, /Please acknowledge\./);
  assert.ok(rt.turns.has(se.id), 'its turn runs');
  go(); // the CLI takes it (init 13 to result 19), then reports the job (init 23 to result 25) and exits
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.equal(spawned.length, 1, 'no second process');
  const replies = store.items(t.id).filter((i) => i.kind === 'agent');
  assert.ok(replies.length >= 2 && replies.every((i) => i.status === 'done'), `every reply finished: ${replies.map((i) => i.status).join(', ')}`);
  assert.ok(
    replies.some((i) => /STEER-OK/.test(i.text ?? '')),
    'the written message’s turn has the reply the CLI gave it (line 18)',
  );
});

/** A message that can’t enter waits: nothing more is written, and it starts its own process at the exit. */
async function waits(/** @type {(r: any) => void} */ change, /** @type {any} */ message = { kind: 'user', text: 'And then this.' }) {
  const r = await idleProcess();
  change(r);
  r.rt.turnService.run(r.se.id, message);
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn began');
  r.go();
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
}

test('#1975 a changed grant waits for the exit: a rule added for the conversation', { timeout: 15_000 }, async () => {
  await waits((r) => arrange.setSession(r.rt, r.se.id, { rules: { allow: ['Bash(ls)'], ask: [], deny: [] } }));
});

test('#1975 a rule allowed once waits for the exit: it starts a process of its own (#2156)', { timeout: 15_000 }, async () => {
  await waits((r) => arrange.setSession(r.rt, r.se.id, { allowOnce: ['Bash(ls)'] }));
});

test('#1975 a changed guide waits for the exit: the agent’s instructions edited (the owner’s decision, 10 December 2026, UTC)', {
  timeout: 15_000,
}, async () => {
  await waits((r) => r.rt.personas.update(r.se.personaId, { instructions: 'Answer in one word.' }));
});

test('#1975 a slash command waits for the exit: the CLI runs it as the prompt of a process of its own', { timeout: 15_000 }, async () => {
  await waits(() => {}, { kind: 'user', text: '/compact', slash: true });
});

test('#1975 a message whose turn would resume another Claude Code session waits for the exit', { timeout: 15_000 }, async () => {
  await waits((r) =>
    arrange.setSession(r.rt, r.se.id, { backendState: { ...(r.store.state.sessions[r.se.id].backendState ?? {}), claudeSessionId: 'another-session' } }),
  );
});
