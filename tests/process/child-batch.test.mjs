// Fan-out with one result (designs/architecture/child-sessions.md, “Fan-out with one result”): start_agent takes several
// tasks, one temporary agent each, and their parent hears once, when the last has ended, with what wasn’t covered first.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, sleep, start, until } from './child-room.mjs';

/** The batch’s lines, in the order of their tasks. @param {any} r */
const lines = (r) =>
  Object.keys(r.store.state.threads)
    .flatMap((id) => r.store.items(id))
    .filter((/** @type {any} */ i) => i.variant === 'child');
const children = (/** @type {any} */ r) => Object.values(r.store.state.personas).filter((/** @type {any} */ p) => p.child);

test('several tasks start one agent each, and their parent is woken once, when the last has ended', async () => {
  const r = setup();
  /** @type {(() => void)[]} */
  const release = [];
  for (let i = 0; i < 3; i++)
    r.play.child.push(async (/** @type {any} */ c, /** @type {any} */ m) => {
      await new Promise((go) => release.push(() => go(undefined)));
      if (JSON.stringify(m).includes('Task two')) throw new Error('The model broke.');
      c.text(`Did ${JSON.stringify(m).match(/Task \w+/)?.[0]}.`);
    });
  const said = start(r, '', { task: undefined, tasks: ['Task one', 'Task two', 'Task three'] });
  await until(() => release.length === 3, 'all three at work');
  assert.equal(said.ok, true, said.message);
  const names = lines(r).map((/** @type {any} */ l) => l.handle);
  assert.equal(names.length, 3);
  assert.ok(
    names.every((/** @type {string} */ n) => said.message.includes(n)),
    'the answer names each',
  );
  const planner = () => r.turns.filter((/** @type {any} */ x) => x.who === 'planner').length;
  const before = planner();
  release[0]();
  release[1]();
  await until(() => lines(r).filter((/** @type {any} */ l) => l.state !== 'working').length === 2, 'two to end');
  await sleep(60);
  assert.equal(planner(), before, 'an end before the last wakes no one');
  assert.deepEqual(
    lines(r).map((/** @type {any} */ l) => l.batch?.ended),
    [2, 2, 2],
    'each line says how many have ended',
  );
  release[2]();
  await until(() => !children(r).length && r.results().length, 'the last to end');
  await sleep(60);
  assert.equal(r.results().length, 1, 'one result for all three');
  const text = r.results()[0];
  assert.match(text, /Not covered: task 2/);
  assert.ok(text.indexOf('Did Task one') < text.indexOf('Did Task three'), 'in the order of the tasks');
  assert.match(text, /failed before it finished/);
  assert.deepEqual(
    lines(r).map((/** @type {any} */ l) => l.batch?.ended),
    [3, 3, 3],
  );
  assert.ok(
    lines(r).every((/** @type {any} */ l) => !l.said),
    'what each said is no longer kept on its line',
  );
});

test('stop_agent ends one of them, and the rest still end in one result', async () => {
  const r = setup();
  /** @type {(() => void)[]} */
  const release = [];
  for (let i = 0; i < 2; i++)
    r.play.child.push(async (/** @type {any} */ c) => {
      await new Promise((go, no) => {
        release.push(() => go(undefined));
        c.signal.addEventListener('abort', () => no(c.signal.reason));
      });
      c.text('Done.');
    });
  start(r, '', { task: undefined, tasks: ['Task one', 'Task two'] });
  await until(() => release.length === 2, 'both at work');
  const [first] = lines(r);
  const parent = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner'));
  const { stopAgent } = await import('../../server/child-close.mjs');
  assert.equal(stopAgent(r.rt, parent.id, { name: first.handle }).ok, true);
  await until(() => lines(r)[0].state === 'stopped', 'it to end');
  await sleep(60);
  assert.equal(r.results().length, 0, 'the other is still at work');
  release[1]();
  await until(() => r.results().length, 'the result');
  assert.match(r.results()[0], new RegExp(`Not covered: task 1, ${first.handle} \\(ended by you\\)`));
});

test('tasks can’t go with a waiting message, nor be empty', async () => {
  const r = setup();
  const said = start(r, '', { task: undefined, tasks: ['One'], message: 'x' });
  await until(() => said.message, 'the answer');
  assert.equal(said.ok, false);
  const empty = setup();
  const none = start(empty, '', { task: undefined, tasks: [] });
  await until(() => none.message, 'the answer');
  assert.equal(none.ok, false);
});
