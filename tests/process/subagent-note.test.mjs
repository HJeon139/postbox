// An agent that used a subagent of its own hears at its next turn to use a temporary agent (#2413, server/subagent-note.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, start, turnsOf, until } from './child-room.mjs';

const subagent = (/** @type {any} */ c, id = 'a1') => {
  c.activity({ id, label: 'Subagent: search', kind: 'agent', state: 'running' });
  c.activity({ id: `${id}-read`, label: 'Read a.txt', who: 'search', parent: id });
  c.activity({ id, label: 'Subagent: search', kind: 'agent', state: 'done' });
};
const NOTE = /You used a subagent of your own in your last turn\. Use start_agent/;

/** Asks @planner, and gives what it was sent. @param {any} r @param {(c: any) => void} [does] */
async function ask(r, does = () => {}) {
  const n = turnsOf(r, 'planner').length;
  r.play.planner.push(async (/** @type {any} */ c) => {
    does(c);
    c.text('Done.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => turnsOf(r, 'planner').length > n && !r.rt.turns.has(sessionOf(r, 'planner').id), 'its turn');
  return JSON.stringify(turnsOf(r, 'planner').at(-1).m);
}

test('#2413 an agent that used a subagent hears once, at its next turn', async () => {
  const r = setup();
  await ask(r, (c) => {
    subagent(c);
    subagent(c, 'a2');
  });
  assert.equal(sessionOf(r, 'planner').context.filter((/** @type {string} */ c) => NOTE.test(c)).length, 1);
  assert.match(await ask(r), NOTE);
  assert.doesNotMatch(await ask(r), NOTE);
});

test('#2413 one that used none hears nothing, and neither does a temporary agent', async () => {
  const r = setup();
  await ask(r, (c) => c.activity({ id: 'b1', label: 'Ran ls' }));
  assert.doesNotMatch(await ask(r), NOTE);
  /** @type {any} */
  let context;
  r.play.child.push(
    async (c) => {
      subagent(c);
      c.text('@critic what is beta?');
    },
    async (c) => {
      context = turnsOf(r, 'child').at(-1).m;
      c.text('Beta is clear.');
    },
  );
  r.play.critic.push(async (c) => c.text('A release few people try.'));
  start(r);
  await r.gone();
  assert.ok(context, 'it had a second turn');
  assert.doesNotMatch(JSON.stringify(context), NOTE);
});
