// A temporary agent whose turn ended with its command still running (#2412, server/child-command.mjs): it stays for the
// command’s end, reads it in its next turn, and its parent gets one result, with it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, start, turnsOf, until } from './child-room.mjs';

const C = { id: 'exec-1', command: 'npm run check' };

/** A child that ends its turn as its command runs on, then answers once it has the end. @param {any} late  what its adapter hands over */
async function ran(late) {
  const r = setup();
  r.play.child.push(
    async (/** @type {any} */ c) => {
      c.text('The check is still running.');
      c.lateCommands.ended(late);
      c.lateCommands.ended(late); // read again after a restart
    },
    async (/** @type {any} */ c) => c.text('It exited with 1: two tests failed.'),
  );
  start(r, 'Run npm run check and report its exit code');
  await r.gone();
  await until(() => r.results().length > 0, 'the result');
  return { r, given: JSON.stringify(turnsOf(r, 'child')[1]?.m) };
}

test('#2412 it stays for its command’s end, and its parent hears once, with the result', async () => {
  const { r, given } = await ran({ ...C, exitCode: 1, output: `${'ok\n'.repeat(5000)}2 failed\n` });
  assert.equal(turnsOf(r, 'child').length, 2);
  assert.match(given, /it has ended.*don’t run it again.*npm run check.*Exit code: 1.*The end of its output.*2 failed/);
  assert.ok(given.length < 12_000, 'only the end of a long output');
  assert.equal(r.results().length, 1);
  assert.match(r.results()[0], /finished the task you gave it.*It exited with 1: two tests failed\./);
});

test('#2412 one whose command never ended is told it was stopped', async () => {
  const { given } = await ran({ ...C, stopped: true });
  assert.match(given, /still running 2 hours after your turn ended, so Postbox stopped it/);
});

test('#2412 an agent the person keeps has no such wait', async () => {
  const r = setup();
  let has = true;
  r.play.planner.push(async (/** @type {any} */ c) => {
    has = 'lateCommands' in c;
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => !has, 'its turn');
});
