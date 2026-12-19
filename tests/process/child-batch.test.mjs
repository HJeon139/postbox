// Fan-out with one result (designs/architecture/child-sessions.md, “Fan-out with one result”): start_agent takes several
// tasks, one temporary agent each, and their parent hears once, when the last has ended, with what wasn’t covered first.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SENDING } from '../../shared/limits.mjs';
import { sessionOf, setup, sleep, start, until } from './child-room.mjs';

/** The batch’s lines, in the order of their tasks. @param {any} r */
const lines = (r) =>
  Object.keys(r.store.state.threads)
    .flatMap((id) => r.store.items(id))
    .filter((/** @type {any} */ i) => i.variant === 'child');
const children = (/** @type {any} */ r) => Object.values(r.store.state.personas).filter((/** @type {any} */ p) => p.child);
/**
 * Every task started. Fails with the batch’s start answer, which says why one didn’t: a start in a repository can fail
 * while another agent there ends (#2513). @param {any} said
 */
async function allStarted(said) {
  await until(() => said.message, 'the start answer');
  assert.doesNotMatch(said.message, /didn’t start/, said.message);
}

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
  await allStarted(said);
  const names = lines(r).map((/** @type {any} */ l) => l.handle);
  assert.equal(names.length, 3);
  assert.ok(
    names.every((/** @type {string} */ n) => said.message.includes(n)),
    'the answer names each',
  );
  assert.doesNotMatch(said.message, /\.\./, 'each sentence ends once');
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
    lines(r).every((/** @type {any} */ l) => !l.held),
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
  await allStarted(start(r, '', { task: undefined, tasks: ['Task one', 'Task two'] }));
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

test('tasks can’t go with a waiting message, nor with task, nor be empty', async () => {
  for (const [args, why] of /** @type {const} */ ([
    [{ tasks: ['One'], message: 'x' }, /goes to one agent, in `task`/],
    [{ tasks: ['One'], task: 'Two' }, /not both/],
    [{ tasks: [] }, /none empty/],
  ])) {
    const r = setup();
    const said = start(r, '', { task: undefined, ...args });
    await until(() => said.message, 'the answer');
    assert.equal(said.ok, false);
    assert.match(said.message, why);
  }
});

test('the result numbers each task as it was given, though one didn’t start, and names that one', async () => {
  const r = setup();
  r.play.child.push(
    async (/** @type {any} */ c) => c.text('Did one.'),
    async () => {
      throw new Error('broke');
    },
  );
  start(r, '', { task: undefined, tasks: ['Task one', 'x'.repeat(SENDING.message + 1), 'Task three'] });
  await until(() => r.results().length, 'the result');
  const [text] = r.results();
  assert.match(text, /Not covered: task 3, [\w-]+ \(failed: broke\); task 2 \(it didn’t start\)/);
  assert.match(text, /## Task 3: /);
  assert.doesNotMatch(text, /## Task 2/);
});

test('what had ended before the person stopped their parent reaches it without waking it', async () => {
  const r = setup();
  r.play.child.push(
    async (/** @type {any} */ c) => c.text('Found it in a.txt.'),
    (/** @type {any} */ c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))),
  );
  await allStarted(start(r, '', { task: undefined, tasks: ['Task one', 'Task two'] }));
  await until(() => lines(r).length === 2 && lines(r)[0].state === 'done', 'the first to finish');
  r.rt.stop(sessionOf(r, 'planner').id, { by: 'you' });
  await until(() => !children(r).length, 'the other to stop');
  const inbox = () => r.rt.delivery.inbox(sessionOf(r, 'planner').id).filter((/** @type {any} */ e) => /started together/.test(e.text ?? ''));
  await until(() => inbox().length, 'what ended');
  assert.equal(inbox()[0].source, 'notice', 'it wakes no one');
  assert.match(inbox()[0].text, /Found it in a\.txt/);
  assert.match(inbox()[0].text, /task 2, [\w-]+ \(stopped with you\)/);
});

test('each agent’s words are cut to its share of one message, with where the rest is', async () => {
  const r = setup();
  const long = 'y'.repeat(SENDING.message);
  r.play.child.push(
    async (/** @type {any} */ c) => c.text(long),
    async (/** @type {any} */ c) => c.text('Short.'),
  );
  await allStarted(start(r, '', { task: undefined, tasks: ['Task one', 'Task two'] }));
  const sent = () => r.rt.delivery.inbox(sessionOf(r, 'planner').id).find((/** @type {any} */ e) => e.source === 'result');
  await until(sent, 'the result');
  const { text } = sent();
  assert.ok(text.length < SENDING.message + 2000, `${text.length} characters`);
  assert.match(text, /y… \(cut; read_message \{ id: "it_\w+" \} has the rest\)/);
  assert.match(text, /Short\./);
});

test('start_agent’s own description says several parts go in one call as tasks', async () => {
  // Where a model reads first, beside “one per part”, rather than only in a property’s note. In a run on 18 December 2026 a
  // parent made three calls for three parts, though there it held a schema from before `tasks` existed.
  const { AGENT_TOOL_DEFS } = await import('../../shared/mcp-tools-agents.mjs');
  const start = AGENT_TOOL_DEFS.find((t) => t.name === 'start_agent');
  assert.match(String(start?.description), /Several parts go in one call as `tasks`/);
});

/** Six tasks, each child held at work until released. @param {any} r */
function holdSix(r) {
  /** @type {(() => void)[]} */
  const release = [];
  for (let i = 0; i < 6; i++)
    r.play.child.push(async (/** @type {any} */ c) => {
      await new Promise((go) => release.push(() => go(undefined)));
      c.text('Done.');
    });
  return release;
}

/** Lets each go as it starts, until all six have left. @param {any} r @param {(() => void)[]} release */
async function endAll(r, release) {
  let gone = 0;
  while (gone < 6 || children(r).length) {
    for (const go of release.slice(gone)) go();
    gone = release.length;
    await sleep(20);
  }
}

test('the start answer names each agent’s own branch, and how many of them wait for a place', async () => {
  const r = setup();
  const release = holdSix(r);
  const said = start(r, '', { task: undefined, tasks: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'] });
  await allStarted(said);
  await until(() => release.length === 4, 'four at work');
  const branches = children(r).map((/** @type {any} */ p) => p.child.place?.branch);
  assert.equal(new Set(branches).size, 6, 'six branches');
  for (const b of branches) assert.ok(said.message.includes(b), `the answer names ${b}: ${said.message}`);
  assert.match(said.message, /\b2 of them wait for a place\b/);
  assert.doesNotMatch(said.message, /\.\./, 'each sentence ends once');
  await endAll(r, release);
});

test('a batch whose agents all wait says all of them do', async () => {
  const r = setup();
  const release = holdSix(r);
  const first = start(r, '', { task: undefined, tasks: ['T1', 'T2', 'T3', 'T4'] });
  await allStarted(first);
  await until(() => release.length === 4, 'four at work');
  r.play.planner.unshift(async () => {}); // the second go’s turn is the next start
  const said = start(r, '', { task: undefined, tasks: ['T5', 'T6'] });
  await allStarted(said);
  assert.match(said.message, /\bBoth of them wait for a place\b/, said.message);
  await endAll(r, release);
});
