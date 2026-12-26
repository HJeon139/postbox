// A message held only because Claude Code owed a job’s report enters the process once the report has come, in the order
// sent, instead of waiting for the agent’s other jobs (#2790; designs/508/1975-live-process.md, “Which message enters a
// live process”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { heldRoom, init, messageTurn, reportTurn, running } from './live-held-room.mjs';

const T = { timeout: 15_000 };

test('#2790 a message sent as a job ends enters after the report’s turn, with other jobs running', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  r.send('one');
  assert.equal(r.written().length, 0, 'the report comes first');
  assert.equal(r.reads(), 'waiting');
  await r.feed(...reportTurn('b1 passed.'));
  assert.equal(r.written().length, 1, 'it entered');
  assert.match(r.written()[0], /one/);
  await r.feed(...messageTurn('Answer one.'));
  assert.deepEqual(r.replies(), ['Started three jobs.', 'b1 passed.', 'Answer one.']);
  assert.equal(r.reads(), 'idle', 'the agent is free, its jobs running');
  assert.equal(r.spawned.length, 1, 'in the same process');
});

test('#2790 messages held together enter in the order sent, each as a turn of its own', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  for (const text of ['one', 'two', 'three']) r.rt.turnService.run(r.se.id, { kind: 'user', text });
  await r.feed(...reportTurn('b1 passed.'));
  for (const [i, text] of ['one', 'two', 'three'].entries()) {
    assert.equal(r.written().length, i + 1, `${text} entered alone`);
    assert.match(r.written()[i], new RegExp(text));
    await r.feed(...messageTurn(`Answer ${text}.`));
  }
  assert.deepEqual(r.replies().slice(2), ['Answer one.', 'Answer two.', 'Answer three.']);
  assert.equal(r.execution.held.length, 0);
});

test('#2790 a message sent during the report’s turn goes after one held before it', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'one' });
  const [start, ...rest] = reportTurn('b1 passed.');
  await r.feed(start);
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'two' });
  await r.feed(...rest);
  assert.match(r.written()[0], /one/);
  await r.feed(...messageTurn('Answer one.'));
  assert.match(r.written()[1], /two/);
});

// The report of a second job right behind the first’s: read in one chunk, or split at each point.
const second = [running('b3'), ...reportTurn('b2 passed.')];
for (const at of [0, 1, 2, 3, 4])
  test(`#2790 a second report right behind the first: the message gets a turn of its own (chunks split at ${at})`, T, async () => {
    const r = await heldRoom();
    await r.feed(running('b2', 'b3'));
    r.send('one');
    await r.feed(...reportTurn('b1 passed.'), ...second.slice(0, at));
    if (at < 4) await r.feed(...second.slice(at));
    assert.equal(r.written().length, 1, 'it entered');
    await r.feed(...messageTurn('Answer one.'));
    // Split at 0, the message is written before b2 ends: that report runs ahead of it, in the same reply (#2787).
    assert.deepEqual(r.replies().slice(2), at ? ['b2 passed.', 'Answer one.'] : ['b2 passed.\n\nAnswer one.']);
    assert.equal(r.rt.turns.has(r.se.id), false, 'which ended at its own result');
    r.send('two');
    await r.feed();
    assert.equal(r.written().length, 2, 'and the next message enters at once');
  });

// The message starts its turn as the first report’s ends, and a second job’s end is read before it’s written.
for (const at of [1, 2, 4])
  test(`#2790 a report owed between the check and the write doesn’t shut the process to messages (chunks split at ${at})`, T, async () => {
    const r = await heldRoom();
    const [start, ...rest] = reportTurn('b1 passed.');
    await r.feed(running('b2', 'b3'), start);
    r.send('one');
    await r.feed(...rest, ...second.slice(0, at));
    assert.equal(r.written().length, at === 4 ? 1 : 0, 'not while the report is owed, nor into its turn');
    if (at < 4) await r.feed(...second.slice(at));
    assert.notEqual(r.execution.refused, true);
    assert.equal(r.written().length, 1, 'it entered');
    await r.feed(...messageTurn('Answer one.'));
    assert.equal(r.replies().at(-1), 'Answer one.');
    assert.equal(r.rt.turns.has(r.se.id), false);
  });

test('#2790 a message held for a changed setting still waits for the exit, and so does one behind it', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'one' });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'two' });
  arrange.setSession(r.rt, r.se.id, { rules: { allow: [], ask: [], deny: ['Read'] } });
  const held = [...r.execution.held];
  await r.feed(...reportTurn('b1 passed.'));
  assert.equal(r.written().length, 0);
  assert.equal(r.execution.held.length, 2);
  assert.ok(
    held.every((h, i) => r.execution.held[i] === h),
    'left where they wait, not started again at each report',
  );
  assert.equal(r.reads(), 'waiting');
});

test('#2790 one that can’t enter, behind one that can, holds what comes after it', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'one' });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: '/compact', slash: true });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'three' });
  await r.feed(...reportTurn('b1 passed.'));
  await r.feed(...messageTurn('Answer one.'));
  assert.equal(r.written().length, 1, 'only the first');
  assert.deepEqual(
    r.execution.held.map((/** @type {any} */ h) => h.message.text),
    ['/compact', 'three'],
  );
});

test('#2790 a held message that starts no turn once the report has come, as under a paused run clock, leaves the agent free', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'one' });
  assert.equal(r.reads(), 'waiting');
  r.rt.turnService.release = () => {};
  await r.feed(...reportTurn('b1 passed.'));
  assert.equal(r.reads(), 'idle');
});

test('#2790 a held message enters no process that is being ended', T, async () => {
  const r = await heldRoom();
  await r.feed(running('b2', 'b3'));
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'one' });
  r.rt.running.retire(r.se.id);
  await r.feed(init);
  assert.equal(r.written().length, 0);
  assert.equal(r.execution.held.length, 1);
});
