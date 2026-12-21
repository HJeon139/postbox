// The person’s Stop on agents at work: nothing they were doing goes on, and nothing starts, while the temporary agents
// they started still close (#2548; designs/architecture/child-sessions.md, “Who hears of a failed child”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, sleep, start, turnsOf, until } from './child-room.mjs';

/** The temporary agents here, by their sessions. @param {any} r @returns {any[]} */
const children = (r) => Object.values(r.store.state.sessions).filter((/** @type {any} */ s) => r.store.state.personas[s.personaId]?.child);
/** Until the turn is stopped. @param {any} c */
const stopped = (c) => new Promise((done) => c.signal.addEventListener('abort', () => done(undefined), { once: true }));

/** Something that waits until it’s opened. */
function gate() {
  let open = () => {};
  const opened = new Promise((done) => {
    open = () => done(undefined);
  });
  return { open, opened };
}

/** @planner’s child started one of its own, and `middle` is what the first does next, in the same turn. @param {any} r @param {(c: any) => Promise<void>} middle @param {(c: any) => Promise<void>} deepest */
async function twoAtWork(r, middle, deepest) {
  r.play.child.push(async (/** @type {any} */ c) => {
    const said = await c.tools.start_agent({ task: 'Go deeper' });
    assert.equal(said.ok, true, said.message);
    await middle(c);
  }, deepest);
  start(r);
  await until(() => turnsOf(r, 'child').length === 2, 'both at work');
  await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), '@planner’s turn to end');
  const top = children(r).find((s) => r.store.state.personas[s.personaId].child.by === sessionOf(r, 'planner').id);
  return { middle: top, deepest: children(r).find((s) => s.id !== top.id) };
}

test('an agent stopped mid-turn, whose process is slow to go, starts no turn for what its own agent found: the one above reads it', async () => {
  const r = setup();
  const [exits, found] = [gate(), gate()];
  const { middle } = await twoAtWork(
    r,
    async (c) => {
      await stopped(c);
      await exits.opened;
    },
    async (c) => {
      await found.opened;
      c.text('Found the cause.');
    },
  );
  // The deepest has finished, and its close waits for its process, as the person stops the one that started it.
  const { running, delivery } = r.rt;
  const afterExit = running.afterExit.bind(running);
  const gone = gate();
  running.afterExit = (/** @type {string} */ id) => (id !== middle.id && delivery.leaving.has(id) ? gone.opened.then(() => afterExit(id)) : afterExit(id));
  found.open();
  await until(() => delivery.leaving.size === 1, 'the deepest to close');
  r.rt.requestStop(middle.id);
  gone.open();
  await until(() => children(r).length === 1, 'the deepest to leave first');
  exits.open();
  await until(() => !children(r).length, 'the one stopped to leave');
  await until(() => turnsOf(r, 'planner').some((/** @type {any} */ x) => JSON.stringify(x.m).includes('Found the cause.')), '@planner to read what it found');
  assert.equal(turnsOf(r, 'child').length, 2, 'the one stopped starts no other turn');
});

test('the person’s Stop ends the turn of an agent below at once, so it starts no agent while its first one closes', async () => {
  const r = setup();
  const [closes, asked] = [gate(), gate()];
  /** @type {any} */
  let second;
  /** @type {boolean | undefined} */
  let ended;
  await twoAtWork(
    r,
    async (c) => {
      await asked.opened;
      ended = c.signal.aborted;
      second = await c.tools.start_agent({ task: 'Go wider' });
    },
    async (c) => {
      await stopped(c);
      await closes.opened;
    },
  );
  r.rt.requestStop(sessionOf(r, 'planner').id);
  asked.open();
  await until(() => second, 'its second start to be answered');
  await sleep(30);
  closes.open();
  await until(() => !children(r).length, 'them all to leave');
  assert.equal(ended, true, 'its turn was stopped with the one above');
  assert.equal(second.ok, false, second.message);
  assert.equal(turnsOf(r, 'child').length, 2, 'no other agent starts');
});
