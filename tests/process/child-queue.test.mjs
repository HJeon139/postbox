// The cap on temporary agents at work at once on one computer (server/child-queue.mjs; designs/architecture/
// child-sessions.md, “A cap on children at once”): past 4, a child is in the room with its line, and its first turn
// waits for a place, first come first; too many at once crashed this computer’s window server on 17 December 2026.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, sleep, until } from './child-room.mjs';

const lines = (/** @type {any} */ r) =>
  Object.keys(r.store.state.threads)
    .flatMap((id) => r.store.items(id))
    .filter((/** @type {any} */ i) => i.variant === 'child');

/** @planner starts `n` children, one call each, in one turn. @param {any} r @param {number} n */
function startMany(r, n) {
  /** @type {any[]} */
  const said = [];
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    for (let i = 0; i < n; i++) said.push(await c.tools.start_agent({ task: `Task ${i + 1}` }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  return said;
}

test('past 4 at once, a child waits for a place with its line saying so, and starts when one frees', async () => {
  const r = setup();
  /** @type {Map<string, () => void>} */
  const release = new Map();
  for (let i = 0; i < 6; i++)
    r.play.child.push(async (/** @type {any} */ c, /** @type {any} */ m) => {
      await new Promise((go) => release.set(JSON.stringify(m).match(/Task \d/)?.[0] ?? '', () => go(undefined)));
      c.text('Done.');
    });
  const said = startMany(r, 6);
  await until(() => said.length === 6 && release.size === 4, 'four at work');
  await sleep(60);
  assert.equal(release.size, 4, 'no more than four');
  assert.ok(said.every((s) => s.ok));
  assert.match(said[4].message, /starts once a place frees/);
  assert.match(said[5].message, /1 more wait before it/);
  assert.deepEqual(
    lines(r).map((/** @type {any} */ l) => [l.state, l.ahead ?? null]),
    [
      ['working', null],
      ['working', null],
      ['working', null],
      ['working', null],
      ['waiting', 0],
      ['waiting', 1],
    ],
  );
  release.get('Task 1')?.();
  await until(() => release.has('Task 5'), 'the fifth to start');
  assert.equal(release.has('Task 6'), false, 'the sixth still waits');
  assert.deepEqual(
    lines(r)
      .slice(4)
      .map((/** @type {any} */ l) => [l.state, l.ahead ?? null]),
    [
      ['working', null],
      ['waiting', 0],
    ],
  );
  for (const k of ['Task 2', 'Task 3', 'Task 4', 'Task 5']) release.get(k)?.();
  await until(() => release.has('Task 6'), 'the sixth to start');
  release.get('Task 6')?.();
  await until(() => !Object.values(r.store.state.personas).some((/** @type {any} */ p) => p.child), 'all to leave');
});

test('a waiting child that is ended never starts, and its parent hears so', async () => {
  const r = setup();
  /** @type {(() => void)[]} */
  const release = [];
  for (let i = 0; i < 5; i++)
    r.play.child.push(async (/** @type {any} */ c) => {
      await new Promise((go, no) => {
        release.push(() => go(undefined));
        c.signal.addEventListener('abort', () => no(c.signal.reason));
      });
      c.text('Done.');
    });
  startMany(r, 5);
  await until(() => lines(r).length === 5 && release.length === 4, 'four at work, one waiting');
  const parent = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner'));
  const { stopAgent } = await import('../../server/child-close.mjs');
  assert.equal(stopAgent(r.rt, parent.id, { name: lines(r)[4].handle }).ok, true);
  await until(() => r.turns.some((/** @type {any} */ x) => x.who === 'planner' && /never started/.test(JSON.stringify(x.m))), 'its parent to hear');
  for (const go of release) go();
  await sleep(60);
  assert.equal(release.length, 4, 'it never had a turn');
});
