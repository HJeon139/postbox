// Temporary copies of room agents (server/child-copy.mjs; designs/architecture/child-sessions.md, “Temporary copies of
// room agents”): start_agent names @critic, or the agent itself, and the child starts with that persona’s instructions,
// harness and model, may do only what both it and its parent may, and is still a child: its result goes to its parent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, start, until } from './child-room.mjs';

/** A room whose @critic has instructions of its own and a tool @planner lacks. */
function room() {
  const r = setup();
  const critic = /** @type {any} */ (Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === 'critic'));
  r.rt.personas.update(critic.id, { instructions: 'You review changes for risk.', tools: ['shell', 'web.search'] });
  return { ...r, critic };
}

/** @param {any} r @param {any} args */
async function asked(r, args) {
  const said = start(r, 'Review a.txt', args);
  await until(() => said.message, 'the answer');
  return said;
}

test('a copy of @critic has its instructions, only the tools both have, and its result goes to the agent that started it', async () => {
  const r = room();
  /** @type {any} */
  let seen;
  r.play.child.push(async (/** @type {any} */ c) => {
    seen = { instructions: c.persona.instructions, tools: c.persona.tools, copyOf: c.persona.child.copyOf };
    c.text('Looks safe.');
  });
  const said = await asked(r, { agent: '@critic' });
  assert.equal(said.ok, true, said.message);
  await r.gone();
  assert.deepEqual(seen, { instructions: 'You review changes for risk.', tools: ['shell'], copyOf: r.critic.id });
  assert.equal(r.line().copyOf, 'critic');
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /Looks safe\./);
  assert.equal(r.turns.filter((/** @type {any} */ x) => x.who === 'critic').length, 0, '@critic itself isn’t woken');
});

test('naming itself gives the child its own instructions', async () => {
  const r = room();
  r.rt.personas.update(r.planner.id, { instructions: 'You plan.' });
  /** @type {any} */
  let seen;
  r.play.child.push(async (/** @type {any} */ c) => {
    seen = c.persona.instructions;
    c.text('Planned.');
  });
  await asked(r, { agent: 'planner' });
  await r.gone();
  assert.equal(seen, 'You plan.');
});

test('one not in the room is refused, with those that are', async () => {
  const r = room();
  const said = await asked(r, { agent: 'stranger' });
  assert.equal(said.ok, false);
  assert.match(said.message, /no agent called stranger in this room.*planner, critic/);
});

test('a copy stays narrowed to its parent as the parent’s tools change', async () => {
  const r = room();
  let finish = () => {};
  r.play.child.push(async (/** @type {any} */ c) => {
    await new Promise((go) => {
      finish = () => go(undefined);
    });
    c.text('Done.');
  });
  await asked(r, { agent: 'critic' });
  const child = await until(() => r.child(), 'the copy');
  r.rt.personas.update(r.planner.id, { tools: ['web.fetch', 'web.search'] });
  await until(() => JSON.stringify(r.child()?.tools) === '["web.search"]', 'its tools to narrow');
  assert.equal(r.child().id, child.id);
  finish();
  await r.gone();
});
