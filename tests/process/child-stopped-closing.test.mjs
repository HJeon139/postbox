// A Stop, or a Remove, that comes while temporary agents close (#2548): it covers the ones its agent had then, no later
// one, and what one of them found still reaches an agent that will read it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeChild } from '../../server/child-close.mjs';
import { sessionOf, setup, sleep, start, turnsOf, until } from './child-room.mjs';

/** A child’s turn that works until it’s stopped. @param {any} c */
const works = (c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason)));
/** The temporary agents here, by their sessions. @param {any} r @returns {any[]} */
const children = (r) => Object.values(r.store.state.sessions).filter((/** @type {any} */ s) => r.store.state.personas[s.personaId]?.child);
const planner = (/** @type {any} */ r) => sessionOf(r, 'planner');
/** @planner ran `turns` turns, and none runs now. @param {any} r @param {number} turns */
const idleAfter = (r, turns) => until(() => turnsOf(r, 'planner').length === turns && !r.rt.turns.has(planner(r).id), `@planner’s turn ${turns} to end`);
/** What @planner was given in its turns. @param {any} r */
const given = (r) => turnsOf(r, 'planner').map((/** @type {any} */ x) => JSON.stringify(x.m));
/** What waits for its next turn, waking no one. @param {any} r @returns {string[]} */
const next = (r) => [...(planner(r).context ?? []), ...r.rt.delivery.waiting(planner(r).id).map((/** @type {any} */ e) => e.text)];

/** Something that waits until it’s opened. */
function gate() {
  let open = () => {};
  const opened = new Promise((done) => {
    open = () => done(undefined);
  });
  return { open, opened };
}

/** Holds a child’s close as it waits for its process, until it’s opened. @param {any} r @param {string} id */
function holdClose(r, id) {
  const { running, delivery } = r.rt;
  const afterExit = running.afterExit.bind(running);
  const { open, opened } = gate();
  let held = false;
  running.afterExit = (/** @type {string} */ x) => {
    if (x !== id || !delivery.leaving.has(id)) return afterExit(x);
    held = true;
    return opened.then(() => afterExit(x));
  };
  return { open, reached: () => until(() => held, 'its close to wait for its process') };
}

/** Its children have left, and what their leaving starts has started. @param {any} r */
async function allGone(r) {
  await until(() => !children(r).length, 'its children to leave');
  await sleep(80);
}

/**
 * @planner’s child, in the middle, started one agent for each of `tasks`, and they finish in turn: the last one’s close is
 * held. @param {any} r @param {string[]} tasks @param {{ working?: boolean }} [o]  working: the middle one’s turn still runs
 */
async function threeLevels(r, tasks, { working = false } = {}) {
  const ends = tasks.map(gate);
  r.play.child.push(async (/** @type {any} */ c) => {
    const said = await c.tools.start_agent(tasks.length > 1 ? { tasks } : { task: tasks[0] });
    assert.equal(said.ok, true, said.message);
    if (working) await works(c);
    c.text('Waiting.');
  });
  for (const [i, { opened }] of ends.entries())
    r.play.child.push(async (/** @type {any} */ c) => {
      await opened;
      c.text(`Found number ${i + 1}.`);
    });
  start(r);
  await until(() => turnsOf(r, 'child').length === 1 + tasks.length, 'them all at work');
  const middle = children(r).find((s) => r.store.state.personas[s.personaId].child.by === planner(r).id);
  await until(() => !r.rt.turns.has(planner(r).id) && r.rt.turns.has(middle.id) === working, 'the turns above to settle');
  for (const [i, { open }] of ends.slice(0, -1).entries()) {
    open();
    await until(() => children(r).length === 1 + tasks.length - (i + 1), 'one to leave');
  }
  const close = holdClose(r, children(r).find((s) => s.id !== middle.id).id);
  ends.at(-1)?.open();
  await close.reached();
  return { middle, close };
}

for (const [how, end, working] of /** @type {[string, (r: any, middle: any) => unknown, boolean][]} */ ([
  ['the person removes the agent that started it', (r, middle) => removeChild(r.rt, middle.id), false],
  ['the person stops the agent that started it', (r, middle) => r.rt.requestStop(middle.id), false],
  ['the person stops the agent that started it, mid-turn', (r, middle) => r.rt.requestStop(middle.id), true],
]))
  for (const tasks of [['Go deeper'], ['Go deeper', 'Go wider']])
    test(`#2548 what ${tasks.length > 1 ? 'a batch' : 'an agent'} found reaches the agent above when ${how} as ${tasks.length > 1 ? 'its last' : 'it'} closes`, async () => {
      const r = setup();
      const { middle, close } = await threeLevels(r, tasks, { working });
      end(r, middle);
      close.open();
      await allGone(r);
      for (const i of tasks.keys())
        await until(() => given(r).some((m) => m.includes(`Found number ${i + 1}.`)), `@planner to read what number ${i + 1} found`);
    });

for (const tasks of [['Go deeper'], ['Go deeper', 'Go wider']])
  test(`#2548 what ${tasks.length > 1 ? 'a batch' : 'an agent'} found waits for the top agent’s next turn when the person stops that one as ${tasks.length > 1 ? 'its last' : 'it'} closes`, async () => {
    const r = setup();
    const { close } = await threeLevels(r, tasks);
    r.rt.requestStop(planner(r).id);
    close.open();
    await allGone(r);
    assert.equal(turnsOf(r, 'planner').length, 1, 'a Stop wakes no one');
    for (const i of tasks.keys())
      assert.ok(
        next(r).some((t) => t.includes(`Found number ${i + 1}.`)),
        `what number ${i + 1} found`,
      );
  });

/** @planner, stopped as its first child worked, whose close is held, then given a message on which it starts another. @param {any} r @param {(c: any) => Promise<void>} second */
async function startedAfterStop(r, second) {
  r.play.child.push(works, second);
  start(r);
  await until(() => turnsOf(r, 'child').length === 1, 'the first at work');
  await idleAfter(r, 1);
  const [first] = children(r);
  const close = holdClose(r, first.id);
  r.rt.requestStop(planner(r).id);
  await close.reached();
  r.play.planner.push(async (/** @type {any} */ c) => {
    const said = await c.tools.start_agent({ task: 'Another' });
    assert.equal(said.ok, true, said.message);
    c.text('Started another.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner do another' });
  await until(() => turnsOf(r, 'child').length === 2, 'the second at work');
  return { first, close };
}

for (const [how, ends, says] of /** @type {[string, (c: any) => Promise<void>, RegExp][]} */ ([
  ['finished', async (c) => c.text('Found it.'), /finished the task you gave it.*Found it\./],
  [
    'failed',
    async () => {
      throw new Error('The model isn’t available.');
    },
    /failed before it finished the task you gave it \(The model isn’t available\.\)/,
  ],
]))
  test(`#2548 an agent started after the Stop, while an earlier one still closes, that ${how} wakes its parent and says so`, async () => {
    const r = setup();
    const { first, close } = await startedAfterStop(r, ends);
    await idleAfter(r, 3);
    assert.match(given(r)[2], says);
    assert.deepEqual(next(r), [], 'nothing says the person stopped it');
    close.open();
    await allGone(r);
    assert.equal(turnsOf(r, 'planner').length, 3, 'the one the Stop covered wakes no one');
    assert.ok(next(r).some((t) => t.includes(`The person stopped you, and ${first.handle} with you`)));
  });

test('#2548 with a second Stop while the first one’s agent still closes, the later agent wakes no one either', async () => {
  const r = setup();
  const end = gate();
  const { first, close } = await startedAfterStop(r, async (c) => {
    await end.opened;
    c.text('Found it.');
  });
  await idleAfter(r, 2);
  const second = children(r).find((s) => s.id !== first.id);
  const closing = holdClose(r, second.id);
  end.open();
  await closing.reached();
  r.rt.requestStop(planner(r).id);
  close.open();
  await until(() => children(r).length === 1, 'the first to leave');
  assert.ok(r.rt.delivery.stopping.has(planner(r).id), 'the second Stop still holds');
  closing.open();
  await allGone(r);
  assert.equal(turnsOf(r, 'planner').length, 2, 'a Stop wakes no one');
  assert.ok(
    next(r).some((t) => t.includes('Found it.')),
    'its result waits for the next turn',
  );
  assert.ok(!r.rt.delivery.stopping.size, 'and nothing is left of either Stop');
});

test('#2545 a parent stopped as its reviewer closes, after another reviewer approved, runs no turn for either', async () => {
  const r = setup();
  r.play.child.push(works);
  start(r);
  await until(() => turnsOf(r, 'child').length === 1, 'the reviewer at work');
  await idleAfter(r, 1);
  const [reviewer] = children(r);
  r.play.critic.push(async (/** @type {any} */ c) => {
    const said = await c.tools.review_block({ blockId: 'rev', verdict: 'approve' });
    assert.equal(said.ok, true, said.message);
    c.text('Approved.');
  });
  r.play.planner.push(async (/** @type {any} */ c) => {
    const block = { id: 'rev', type: 'review', version: 1, fallback: 'Plan', format: 'markdown', content: '# Plan', required: [reviewer.handle, 'critic'] };
    assert.equal(c.tools.show_block({ block }).ok, true);
    c.text('Asked.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner ask for a review' });
  await idleAfter(r, 3); // its own, then the one that reads the approval
  const close = holdClose(r, reviewer.id);
  removeChild(r.rt, reviewer.id);
  await close.reached();
  r.rt.requestStop(planner(r).id);
  close.open();
  await allGone(r);
  assert.equal(turnsOf(r, 'planner').length, 3, 'a Stop wakes no one');
  assert.ok(
    next(r).some((t) => /“rev” \(revision 1\) required, left the conversation\. It’s accepted/.test(t)),
    'its next turn reads that the review stands',
  );
});
