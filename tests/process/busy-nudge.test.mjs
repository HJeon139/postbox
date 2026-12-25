// An agent that has worked for two minutes hears, in its running turn, that someone waits for it (#2413,
// server/busy-nudge.mjs): once a turn, and only when someone does. A temporary agent never hears it: from the person,
// held here; from another agent, in tests/process/parent-word.test.mjs, with the one word it does hear.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, sleep, start, until } from './child-room.mjs';

/** @planner at work in a turn whose adapter takes a word mid-turn. @param {any} r */
async function atWork(r) {
  /** @type {string[]} */
  const said = [];
  let go = () => {};
  let began = false;
  r.play.planner.push(async (/** @type {any} */ c) => {
    c.busy((/** @type {string} */ text) => said.push(text));
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Done.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => began, 'its turn');
  return { said, go: () => go() };
}
const room = (busyMs = 40) => {
  const r = setup();
  r.rt.config.busyMs = busyMs;
  return r;
};

test('#2413 it hears once, when someone has written to it and it has worked for long', async () => {
  const r = room();
  const { said, go } = await atWork(r);
  r.rt.sendMessage(r.t.id, { text: '@planner a secret question' });
  assert.deepEqual(said, [], 'not yet');
  await until(() => said.length, 'the note');
  assert.match(said[0], /^\[Postbox\] The person wrote to you and can’t be answered until this turn ends\./);
  assert.match(said[0], /Postbox’s start_agent tool/);
  assert.doesNotMatch(said[0], /secret/, 'they can still change it or take it back');
  r.rt.sendMessage(r.t.id, { text: '@planner another' });
  await sleep(120);
  assert.equal(said.length, 1);
  go();
});

test('#2413 with no one waiting it hears nothing, until someone writes', async () => {
  const r = room();
  const { said, go } = await atWork(r);
  await sleep(120);
  assert.deepEqual(said, []);
  r.play.critic.push(async (/** @type {any} */ c) => c.text('@planner which index?'));
  r.rt.sendMessage(r.t.id, { text: '@critic ask which index to use' });
  await until(() => said.length, 'the note');
  assert.match(said[0], /^\[Postbox\] critic wrote to you/, 'with no @, which would wake it');
  go();
});

test('#2413 a turn that has ended hears nothing, and its next counts from its own start', async () => {
  const r = room(150);
  const first = await atWork(r);
  first.go();
  await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its end');
  const second = await atWork(r);
  r.rt.sendMessage(r.t.id, { text: '@planner hello' });
  await sleep(60);
  assert.deepEqual([first.said, second.said], [[], []]);
  await until(() => second.said.length, 'the second’s');
  assert.deepEqual(first.said, []);
  second.go();
});

test('#2413 one that waits on the person’s answer to a card hears nothing meanwhile', async () => {
  const r = room();
  const { said, go } = await atWork(r);
  r.rt.permissionWaits.set('it_card', { sessionId: sessionOf(r, 'planner').id });
  r.rt.sendMessage(r.t.id, { text: '@planner hello' });
  await sleep(120);
  assert.deepEqual(said, []);
  r.rt.permissionWaits.delete('it_card');
  go();
});

test('#2413 a temporary agent hears no busy word, though someone writes to it: the work was handed to it', async () => {
  const r = room();
  /** @type {string[]} */
  const said = [];
  let go = () => {};
  let began = false;
  r.play.child.push(async (/** @type {any} */ c) => {
    // Its turn is offered the way in for what its kin run (#2648, server/agents-running.mjs), never for this.
    c.busy?.((/** @type {string} */ text) => said.push(text));
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Done.');
  });
  start(r);
  await until(() => began, 'its turn');
  r.rt.sendMessage(r.t.id, { text: `@${r.child().handle} one more thing` });
  await sleep(120);
  go();
  await r.gone();
  assert.deepEqual(said, []);
});
