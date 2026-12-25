// A staying agent started by a temporary agent (#2594, server/child-waits.mjs’s workLeft): once it has given its result
// it doesn’t hold its starter, which finishes when its own task is done, and it leaves with it (the owner, 25 December
// 2026: “Don’t hold it”). Its work goes up to the agent above, with what its starter left (unread-left.mjs), so nothing
// is lost and nobody waits. One still on its first task holds its starter, as any child does. Through the runtime with
// a scripted backend and real git.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { git, sessionOf, setup, sleep, until } from './child-room.mjs';

/**
 * A room whose agents follow a script by task: each task names what each of its turns does. @planner starts the first.
 * @param {Record<string, ((c: any) => Promise<unknown>)[]>} script  task → its turns, in order
 */
function scripted(script) {
  const r = setup();
  const turns = new Map();
  /** What each agent was given, by task. @type {Record<string, string[]>} */
  const given = {};
  r.rt.adapters.adapters.get('mock').deliver = async (/** @type {any} */ _se, /** @type {any} */ m, /** @type {any} */ c) => {
    const key = c.persona.child ? Object.keys(script).find((k) => String(c.persona.description).endsWith(`: ${k}`)) : c.persona.handle;
    if (key) (given[key] ??= []).push(JSON.stringify(m));
    const n = turns.get(c.persona.id) ?? 0;
    turns.set(c.persona.id, n + 1);
    const turn = key ? script[key][n] : undefined;
    return turn ? turn(c) : c.text('Fine.');
  };
  return { ...r, given };
}

/** The agents at work started by a session. @param {any} r @param {string} by */
const startedBy = (r, by) => Object.values(r.store.state.personas).filter((/** @type {any} */ p) => p.child?.by === by);
/** What @planner was given, as text. @param {any} r */
const plannerGot = (r) => r.rt.delivery.inbox(sessionOf(r, 'planner').id).map((/** @type {any} */ e) => String(e.text ?? ''));

/** A staying reviewer that changes a.txt and stays. @param {() => Promise<void>} [first]  what its first turn waits for */
const reviewer = (first) => [
  async (/** @type {any} */ c) => {
    await first?.();
    writeFileSync(join(c.persona.folder, 'a.txt'), 'reviewed\n');
    return c.text('Looks fine.');
  },
];

/** An agent that starts `task` with `more`, then, at its next turn, ends its own. @param {string} task @param {any} more */
const coordinator = (task, more) => [
  async (/** @type {any} */ c) => {
    await c.tools.start_agent({ task, ...more });
    return c.text('On it.');
  },
  async (/** @type {any} */ c) => c.text('The review is done: it looks fine.'),
];

test('a temporary agent finishes once its staying agent has given its result, and the lead gets that one’s branch', async () => {
  const r = scripted({
    planner: coordinator('Coordinate the review', {}),
    'Coordinate the review': coordinator('Review a.txt, then stay', { stay: true }),
    'Review a.txt, then stay': reviewer(),
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  const got = await until(() => plannerGot(r).find((t) => /finished the task you gave it/.test(t)), 'the temporary agent’s result');
  assert.match(got, /The review is done/, 'with its own answer');
  await until(() => !Object.values(r.store.state.personas).some((/** @type {any} */ p) => p.child), 'both to leave');
  const branch = await until(() => plannerGot(r).find((t) => /stayed after its result, and has left the room/.test(t)), 'the staying agent’s work');
  const name = /postbox\/([a-z]+-[a-z]+)/.exec(branch)?.[1];
  assert.ok(name, branch);
  assert.equal(git(r.folder, 'show', `postbox/${name}:a.txt`), 'reviewed\n', 'its branch is there to take in');
});

test('a staying agent still on its first task holds its temporary starter, as any child does', async () => {
  let release = () => {};
  const gate = new Promise((done) => {
    release = () => done(undefined);
  });
  const r = scripted({
    planner: coordinator('Coordinate the review', {}),
    'Coordinate the review': coordinator('Review a.txt, then stay', { stay: true }),
    'Review a.txt, then stay': reviewer(() => gate),
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  const planner = () => sessionOf(r, 'planner');
  const lead = await until(() => startedBy(r, planner().id)[0], 'the temporary agent');
  await until(() => startedBy(r, sessionOf(r, lead.handle).id).length, 'the staying agent');
  await until(() => !r.rt.turns.has(sessionOf(r, lead.handle).id), 'the temporary agent’s first turn to end');
  await sleep(150);
  assert.ok(r.store.state.personas[lead.id], 'it waits for the staying agent’s result');
  assert.ok(!plannerGot(r).some((t) => /finished the task you gave it/.test(t)), 'and the lead has no result yet');
  release();
  await until(() => plannerGot(r).find((t) => /finished the task you gave it/.test(t)), 'the result once it gave its own');
});

test('one level deeper, its starter’s starter is given its branch, and the lead its result, waiting on nobody', async () => {
  const r = scripted({
    planner: coordinator('Coordinate the review', {}),
    'Coordinate the review': coordinator('Run the review', {}),
    'Run the review': coordinator('Review a.txt, then stay', { stay: true }),
    'Review a.txt, then stay': reviewer(),
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => plannerGot(r).find((t) => /finished the task you gave it/.test(t)), 'the result');
  await until(() => !Object.values(r.store.state.personas).some((/** @type {any} */ p) => p.child), 'all three to leave');
  const above = r.given['Coordinate the review'].join('\n');
  assert.match(above, /stayed after its result, and has left the room with the agent that started it/, 'the agent above its starter is told');
  assert.match(above, /postbox\/[a-z]+-[a-z]+/, 'with its branch');
});
