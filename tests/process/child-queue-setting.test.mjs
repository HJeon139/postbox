// Each computer’s own number of temporary agents at work at once (server/child-queue.mjs; designs/architecture/
// child-sessions.md, “A cap on children at once”; #2576): what agents are told names that number, not 4, and raising it
// starts those waiting at once, with no turn ending anywhere.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, sleep, start, until } from './child-room.mjs';

const lines = (/** @type {any} */ r) =>
  Object.keys(r.store.state.threads)
    .flatMap((id) => r.store.items(id))
    .filter((/** @type {any} */ i) => i.variant === 'child');

/** Each child holds its first turn until it’s let go, or stopped. @param {any} r @param {number} n */
function hold(r, n) {
  /** @type {(() => void)[]} */
  const release = [];
  for (let i = 0; i < n; i++)
    r.play.child.push(async (/** @type {any} */ c) => {
      await new Promise((go, no) => {
        release.push(() => go(undefined));
        c.signal.addEventListener('abort', () => no(c.signal.reason));
      });
      c.text('Done.');
    });
  return release;
}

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

/** Lets each go as it starts, until every child has left. @param {any} r @param {(() => void)[]} release */
async function endAll(r, release) {
  let gone = 0;
  while (gone < release.length || Object.values(r.store.state.personas).some((/** @type {any} */ p) => p.child)) {
    for (const go of release.slice(gone)) go();
    gone = release.length;
    await sleep(20);
  }
}

test('with 2 set, the one that waits and its parent are told 2, and raising it to 3 starts it at once', async () => {
  const r = setup();
  r.store.emit('settings', { helpersAtOnce: 2 });
  const release = hold(r, 4);
  const said = startMany(r, 4);
  await until(() => said.length === 4 && release.length === 2, 'two at work');
  assert.match(said[2].message, /\b2 temporary agents are at work on that computer\b/, said[2].message);
  const parent = sessionOf(r, 'planner');
  const { stopAgent } = await import('../../server/child-close.mjs');
  assert.equal(stopAgent(r.rt, parent.id, { name: lines(r)[3].handle }).ok, true);
  await until(() => r.turns.some((/** @type {any} */ x) => x.who === 'planner' && /never started/.test(JSON.stringify(x.m))), 'its parent to hear');
  const heard = r.turns.find((/** @type {any} */ x) => x.who === 'planner' && /never started/.test(JSON.stringify(x.m)));
  assert.match(JSON.stringify(heard.m), /as 2 temporary agents were at work/);
  r.store.emit('settings', { helpersAtOnce: 3 });
  await until(() => release.length === 3, 'the third to start, with no turn ending');
  await endAll(r, release);
});

test('a batch that waits names the number set, not 4', async () => {
  const r = setup();
  r.store.emit('settings', { helpersAtOnce: 2 });
  const release = hold(r, 3);
  const said = start(r, '', { task: undefined, tasks: ['T1', 'T2', 'T3'] });
  await until(() => said.message, 'the start answer');
  assert.match(said.message, /\b1 of them waits for a place: 2 temporary agents are at work on that computer\b/, said.message);
  await endAll(r, release);
});
