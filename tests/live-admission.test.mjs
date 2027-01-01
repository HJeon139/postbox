// This test checks live-process admission (#1975; designs/508/1975-live-process.md, “Which message enters a live
// process”): a message enters an outlived Claude Code process only when a fresh spawn would match its flags, session,
// folder and guide; otherwise it waits for exit. The test is driven by
// delivery-routes/scenarioa-prime-framing1-plain-postresult (2.1.296).

import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { readRules } from '../server/adapters/attached-files.mjs';
import { sameProcess, sessionless, withoutAllowed } from '../server/adapters/claude-admit.mjs';
import { claudeArgs } from '../server/adapters/claude-code-args.mjs';
import * as arrange from './arrange.mjs';
import { idleProcess, lines, RECORDING, waits } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';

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

test('#1975 a message whose turn would resume another Claude Code session waits', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const own = r.store.state.sessions[r.se.id].backendState;
  arrange.setSession(r.rt, r.se.id, { backendState: { ...own, claudeSessionId: 'another-session' } });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn began');
  // The process’s next turn saves its own session back, the one the message would resume now, so it enters (#2790).
  r.go();
  await until(() => lines(r.spawned[0]).length === 2, 'it entered');
  assert.equal(r.store.state.sessions[r.se.id].backendState.claudeSessionId, own.claudeSessionId);
});

test('#1975 a model change waits for the exit', { timeout: 15_000 }, async () => {
  await waits((r) => r.rt.personas.update(r.se.personaId, { model: 'claude-sonnet-5-5' }));
});

test('#1975 a narrowed --disallowedTools waits for the exit: a deny rule added for the conversation', { timeout: 15_000 }, async () => {
  await waits((r) => arrange.setSession(r.rt, r.se.id, { rules: { allow: [], ask: [], deny: ['Read'] } }));
});

test('#1975 a message to a process being ended waits for its exit', { timeout: 15_000 }, async () => {
  await waits((r) => r.rt.running.retire(r.se.id));
});

test('#1975 a message with another waiting ahead of it waits too, so neither overtakes', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  arrange.setSession(r.rt, r.se.id, { allowOnce: ['Bash(ls)'] });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'First, with a rule allowed once.' });
  arrange.setSession(r.rt, r.se.id, { allowOnce: [] });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Second, which could enter.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  assert.equal(/** @type {any} */ (r.rt.running.executionOf(r.se.id)).held.length, 2, 'both wait, in order');
});

test('#1975 a message after the agent’s folder changed waits: a process of its own starts in the new folder', { timeout: 15_000 }, async () => {
  await waits((r) => r.rt.personas.update(r.se.personaId, { folder: tmpdir() }));
});

// A process that exited with its job running also wakes the agent to say so (a check entry, live-wakes.mjs), which can
// start a third process before the test looks: under load it did, and a wait for exactly two never ended (13 of 40
// runs). The message’s own process is one of those after the first. And a real process’s close follows its exit only
// once its output is drained, so the ends come both together and a tick apart.
for (const [order, end] of /** @type {const} */ ([
  [
    'together',
    async (/** @type {any} */ c) => {
      c.emit('exit', 1, null);
      c.emit('close', 1, null);
    },
  ],
  [
    'a tick apart',
    async (/** @type {any} */ c) => {
      c.emit('exit', 1, null);
      await new Promise((r) => setImmediate(r));
      c.emit('close', 1, null);
    },
  ],
]))
  test(`#1975 a written message the process never took goes back to the inbox, untaken and not a resend, and runs in a new process (exit and close ${order})`, {
    timeout: 15_000,
  }, async () => {
    const r = await idleProcess();
    r.rt.sendMessage(r.t.id, { text: '@coder please acknowledge' });
    await until(() => lines(r.spawned[0]).length === 2, 'it was written into the running process');
    const entry = r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.state === 'taken');
    assert.ok(entry, 'its turn took the entry');
    // The process ends before it starts the message’s turn: no init, no replay.
    await end(r.children[0]);
    await until(
      () => r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.id === entry.id)?.state === 'delivered',
      'it went again, and was delivered',
    );
    assert.ok(
      r.spawned.slice(1).some((/** @type {any} */ run) => /please acknowledge/.test(run.stdin)),
      'a new process took it',
    );
    const again = r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.id === entry.id);
    assert.notEqual(again?.resend, true, 'not a resend: the agent never had it');
    assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'and no failed reply');
  });

test('#1975 a first turn’s attachment rule, its own only, doesn’t keep a later message out', () => {
  const at = (/** @type {string[]} */ allowOnce) =>
    claudeArgs({ persona: { handle: 'coder', model: 'claude-opus-5-5', permissionMode: 'auto' }, sessionId: 's1', resume: false, guide: 'G', allowOnce });
  const first = at(readRules(['notes.txt']));
  const next = at([]);
  assert.equal(sameProcess(next, first), false, 'compared whole, the rule differs');
  assert.equal(sameProcess(next, withoutAllowed(first, readRules(['notes.txt']))), true, 'left out, the same process');
});

test('#1975 a process whose first turn had a rule allowed once takes no later message, though the next turn has none (#2156)', {
  timeout: 15_000,
}, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([RECORDING, 'block'], { pauseAfter: 12, resume });
  arrange.setSession(r.rt, r.se.id, { allowOnce: ['Bash(ls)'] }); // the first turn takes it, and it’s gone after
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  assert.deepEqual(r.store.state.sessions[r.se.id].allowOnce ?? [], [], 'the rule was that turn’s');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  go();
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
});

test('#1975 through the turn path, a first turn with an attached file still lets a later message in', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([RECORDING, 'block'], { pauseAfter: 12, resume });
  // A file attached to the first message, which that turn alone may read (attached-files.mjs).
  r.rt.assets.attachmentPath = () => '/tmp/notes.txt';
  r.rt.turnService.run(r.se.id, {
    kind: 'user',
    text: 'Read the notes, then run the job in the background.',
    attachments: [{ kind: 'file', name: 'notes.txt' }],
  });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  assert.ok(r.spawned[0].args.includes('Read(//tmp/notes.txt)'), 'the first turn had the file’s rule');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await until(() => lines(r.spawned[0]).length === 2, 'the later message entered the running process');
  go();
});

test('#1975 a conversation rule that equals a first turn’s own stays in the comparison: one copy is left out per rule', () => {
  const args = ['--allowedTools', 'mcp__postbox', 'Read(//tmp/a)', 'Read(//tmp/a)', '--settings', '{}'];
  assert.deepEqual(withoutAllowed(args, ['Read(//tmp/a)']), ['--allowedTools', 'mcp__postbox', 'Read(//tmp/a)', '--settings', '{}']);
});
