// Temporary copies of room agents (server/child-copy.mjs; designs/architecture/child-sessions.md, “Temporary copies of
// room agents”): start_agent names @critic, or the agent itself, and the child starts with that persona’s instructions,
// harness and model, may do only what both it and its parent may, and is still a child: its result goes to its parent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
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

test('“you”, “me” and “self” mean the agent itself (#2516)', async () => {
  for (const word of ['you', 'You', '@me', 'self']) {
    const r = room();
    r.rt.personas.update(r.planner.id, { instructions: 'You plan.' });
    /** @type {any} */
    let seen;
    r.play.child.push(async (/** @type {any} */ c) => {
      seen = c.persona.instructions;
      c.text('Planned.');
    });
    const said = await asked(r, { agent: word });
    assert.equal(said.ok, true, `${word}: ${said.message}`);
    await r.gone();
    assert.equal(seen, 'You plan.', word);
  }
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

test('a copy narrows when the agent it copies changes, and keeps its narrowing once that agent is deleted', async () => {
  const r = room();
  let finish = () => {};
  r.play.child.push(async (/** @type {any} */ c) => {
    await new Promise((go) => {
      finish = () => go(undefined);
    });
    c.text('Done.');
  });
  await asked(r, { agent: 'critic' });
  await until(() => r.child(), 'the copy');
  r.rt.personas.update(r.critic.id, { tools: ['web.search'] });
  await until(() => JSON.stringify(r.child()?.tools) === '[]', 'its tools to narrow with @critic’s');
  r.rt.deletePersona(r.critic.id);
  r.rt.personas.update(r.planner.id, { tools: ['shell', 'web.fetch', 'web.search'] });
  await new Promise((go) => setTimeout(go, 60));
  assert.deepEqual(r.child().tools, [], 'not widened to its parent’s');
  finish();
  await r.gone();
});

test('a blank agent is left out, and a padded name still finds the agent', async () => {
  const blank = room();
  blank.play.child.push(async (/** @type {any} */ c) => c.text('Done.'));
  const left = await asked(blank, { agent: '  ' });
  assert.equal(left.ok, true, left.message);
  await blank.gone();
  assert.equal(blank.line().copyOf, null);
  const padded = room();
  padded.play.child.push(async (/** @type {any} */ c) => c.text('Done.'));
  const found = await asked(padded, { agent: ' @Critic ' });
  assert.equal(found.ok, true, found.message);
  await padded.gone();
  assert.equal(padded.line().copyOf, 'critic');
});

test('a temporary agent that names itself is refused: it has no instructions to copy', async () => {
  const r = room();
  /** @type {any} */
  let said;
  r.play.child.push(async (/** @type {any} */ c) => {
    said = await c.tools.start_agent({ task: 'Again', agent: c.persona.handle });
    c.text('Done.');
  });
  await asked(r, {});
  await until(() => said, 'its own call');
  assert.equal(said.ok, false);
  assert.match(said.message, /You’re a temporary agent, with no instructions to copy/);
  await r.gone();
});

test('a temporary agent in the room isn’t one to copy, and isn’t offered', async () => {
  const r = room();
  let finish = () => {};
  r.play.child.push(async (/** @type {any} */ c) => {
    await new Promise((go) => {
      finish = () => go(undefined);
    });
    c.text('Done.');
  });
  await asked(r, {});
  const first = await until(() => r.child(), 'the first child');
  const said = await asked(r, { agent: first.handle });
  assert.equal(said.ok, false);
  assert.match(said.message, new RegExp(`no agent called ${first.handle} in this room`));
  assert.doesNotMatch(said.message.split('Name one of')[1] ?? '', new RegExp(first.handle));
  finish();
  await r.gone();
});

test('the harness is checked against what the copy may do, not what the copied agent may', async () => {
  // @critic may use the shell, which Codex needs on, but @planner may not: a copy started on Codex would have it.
  const r = setup({ harnesses: { 'claude-code': CLAUDE_CODE_CAPABILITIES, codex: CODEX_CAPABILITIES } });
  const critic = /** @type {any} */ (Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === 'critic'));
  r.rt.personas.update(critic.id, { tools: ['shell', 'web.fetch'] });
  r.rt.personas.update(r.planner.id, { tools: ['web.fetch'] });
  const said = await asked(r, { agent: 'critic', harness: 'codex' });
  assert.equal(said.ok, false);
  assert.match(said.message, /Codex can’t turn off a tool that’s off for you/);
});
