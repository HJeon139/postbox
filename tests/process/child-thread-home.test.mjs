// Where a temporary agent works when its parent is woken in a topic thread about something else (#2575): start_agent’s
// `thread` names where the work lives, the conversation or that work’s own topic thread, so the child’s task, its line and
// its result go there, and not to the topic thread its parent happened to be woken in.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTopic } from '../../server/topic-open.mjs';
import { setup, until } from './child-room.mjs';

/** @param {any} r @param {string} id */
const said = (r, id) => r.store.items(id).map((/** @type {any} */ i) => `${i.variant ?? i.handle}: ${i.text}`);

/**
 * @planner runs job X from the conversation with one child, whose topic thread is X’s; then @critic asks it, in topic
 * thread T about something else, for a small task. Returns the room and both topic threads’ ids.
 */
async function twoTopics() {
  const r = setup();
  r.play.planner.push(async (c) => {
    c.text('Job X: cleaning up.');
    assert.equal((await c.tools.start_agent({ task: 'Clean env one' })).ok, true);
  });
  r.play.child.push(async (c) => c.text('Env one is clean.'));
  r.rt.sendMessage(r.t.id, { text: '@planner run job X' });
  await until(() => r.results().length === 1 && !r.child(), 'X’s first result');
  const x = /** @type {any[]} */ (Object.values(r.store.state.threads)).find((t) => t.kind === 'topic').id;
  const ask = r.rt.threads.addItem(r.t.id, { kind: 'user', text: 'Question Y: is the cache warm?' });
  const { threadId: topic } = startTopic(r.rt, r.t.id, ask.id);
  return { r, x, topic };
}

/** The thread @planner answered its child’s result in, where that turn’s reply posted. @param {any} r */
const answeredIn = (r) =>
  until(
    () =>
      Object.keys(r.store.state.threads).find((id) =>
        r.store.items(id).some((/** @type {any} */ i) => i.handle === 'planner' && i.text === 'Noted the result.'),
      ),
    'its answer to the result',
  );

test('a helper started from topic thread T for job X works, and reports, in X’s topic thread', async () => {
  const { r, x, topic } = await twoTopics();
  r.play.planner.push(async (c) => {
    c.text('The cache is warm.');
    const { ok, message } = await c.tools.start_agent({ task: 'Clean env two', thread: x });
    assert.equal(ok, true);
    assert.match(message, new RegExp(`It works in the topic thread ${x}, and its result wakes you there\\.`));
  });
  r.play.child.push(async (c) => c.text('Env two is clean.'));
  r.play.planner.push(async (c) => c.text('Noted the result.'));
  r.rt.sendMessage(topic, { text: '@planner is the cache warm?' });
  await until(() => r.results().length === 2 && !r.child(), 'X’s second result');
  const inX = said(r, x);
  assert.ok(inX.includes('child: Clean env two') && inX.includes('planner: Clean env two'), `its line and task in X: ${inX.join(' | ')}`);
  assert.ok(
    inX.some((s) => s.endsWith('Env two is clean.')),
    'its report in X',
  );
  const inT = said(r, topic);
  assert.ok(!inT.some((s) => /env two/i.test(s)), `nothing of X in T: ${inT.join(' | ')}`);
  assert.equal(await answeredIn(r), x, 'the result wakes @planner in X, so its answer posts there');
});

test('a helper started from topic thread T for work in the conversation reports in the conversation', async () => {
  const { r, topic } = await twoTopics();
  r.play.planner.push(async (c) => {
    c.text('The cache is warm.');
    assert.equal((await c.tools.start_agent({ task: 'Clean env three', thread: 'main' })).ok, true);
  });
  r.play.child.push(async (c) => c.text('Env three is clean.'));
  r.play.planner.push(async (c) => c.text('Noted the result.'));
  r.rt.sendMessage(topic, { text: '@planner is the cache warm?' });
  await until(() => r.results().length === 2 && !r.child(), 'the second result');
  const inT = said(r, topic);
  assert.ok(!inT.some((s) => /env three/i.test(s)), `nothing of it in T: ${inT.join(' | ')}`);
  const home = /** @type {any[]} */ (Object.values(r.store.state.threads)).find((t) => t.kind === 'topic' && said(r, t.id).includes('child: Clean env three'));
  assert.ok(home && home.parentId === r.t.id && home.id !== topic, 'it works in a topic thread off a message in the conversation');
  assert.equal(await answeredIn(r), r.t.id, 'the result wakes @planner in the conversation');
});

test('a thread that isn’t one of this conversation’s topic threads is refused, and nothing starts', async () => {
  const { r, topic } = await twoTopics();
  // A topic thread of another room, the conversation’s own id, a side thread of it, one that doesn’t exist, and a number.
  const other = r.rt.createThread({ projectId: 'p1', title: 'U', personaIds: [r.planner.id] });
  const elsewhere = startTopic(r.rt, other.id, r.rt.threads.addItem(other.id, { kind: 'user', text: 'Elsewhere' }).id).threadId;
  const side = r.rt.createThread({ projectId: 'p1', title: 'Side', kind: 'side', parentId: r.t.id, personaIds: [r.planner.id] });
  const wrong = [elsewhere, r.t.id, side.id, 'th_nowhere', 7];
  /** @type {any[]} */
  const answers = [];
  r.play.planner.push(async (c) => {
    for (const thread of wrong) answers.push(await c.tools.start_agent({ task: 'Clean env four', thread }));
  });
  r.rt.sendMessage(topic, { text: '@planner one more' });
  await until(() => answers.length === wrong.length, 'every answer');
  for (const [i, a] of answers.entries()) {
    assert.equal(a.ok, false, String(wrong[i]));
    assert.match(a.message, i === 4 ? /`thread` must be text/ : /main.*th_/, String(wrong[i]));
  }
  assert.ok(!r.child(), 'no agent started');
});

test('a temporary agent can’t name a thread for its helpers, whose work stays in its own, with its result', async () => {
  const r = setup();
  /** @type {any[]} */
  const answers = [];
  r.play.child.push(async (c) => {
    answers.push(await c.tools.start_agent({ task: 'Inner task', thread: 'main' }));
    c.text('The outer answer.');
  });
  r.play.planner.push(async (c) => {
    await c.tools.start_agent({ task: 'Outer task' });
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => r.results().length === 1 && !r.child(), 'its result');
  assert.equal(answers[0].ok, false);
  assert.match(answers[0].message, /own topic thread/);
  assert.match(r.results()[0], /The outer answer\./, 'its parent hears its real last words');
  assert.ok(!said(r, r.t.id).some((s) => /Inner task|outer answer/.test(s)), 'nothing of it in the conversation');
});

test('separate starts from topic thread T for the conversation are separate jobs, each under its own message', async () => {
  const { r, topic } = await twoTopics();
  /** @type {any[]} */
  const answers = [];
  r.play.planner.push(async (c) => {
    answers.push(await c.tools.start_agent({ task: 'Job P', thread: 'main' }));
    answers.push(await c.tools.start_agent({ task: 'Job Q', thread: 'main' }));
  });
  r.rt.sendMessage(topic, { text: '@planner start P and Q' });
  await until(() => answers.length === 2, 'both answers');
  const homes = ['Job P', 'Job Q'].map((job) =>
    /** @type {any[]} */ (Object.values(r.store.state.threads)).find((t) => t.kind === 'topic' && said(r, t.id).includes(`child: ${job}`)),
  );
  assert.ok(homes[0] && homes[1] && homes[0].id !== homes[1].id, 'two topic threads');
  assert.deepEqual(
    homes.map((t) => t.title),
    ['Job P', 'Job Q'],
  );
  for (const [i, a] of answers.entries())
    assert.match(a.message, new RegExp(`works in the topic thread ${homes[i].id}, and its result wakes you in the conversation\\.`));
  await until(() => r.results().length === 3 && !r.child(), 'their results');
});

test('several started together from topic thread T for the conversation share one topic thread there, and one result there', async () => {
  const { r, topic } = await twoTopics();
  r.play.planner.push(async (c) => {
    const { ok, message } = await c.tools.start_agent({ tasks: ['Clean env five', 'Clean env six'], thread: 'main' });
    assert.equal(ok, true);
    assert.match(message, /They work in the topic thread th_\w+, and their result wakes you in the conversation\./);
  });
  r.play.child.push(
    async (c) => c.text('Env five is clean.'),
    async (c) => c.text('Env six is clean.'),
  );
  r.play.planner.push(async (c) => c.text('Noted the result.'));
  r.rt.sendMessage(topic, { text: '@planner clean five and six' });
  assert.equal(await answeredIn(r), r.t.id, 'their one result wakes @planner in the conversation');
  const home = /** @type {any[]} */ (Object.values(r.store.state.threads)).filter(
    (t) => t.kind === 'topic' && said(r, t.id).some((s) => /Clean env (five|six)/.test(s)),
  );
  assert.equal(home.length, 1, `one topic thread for both: ${home.map((t) => `${t.id === topic ? 'T' : t.id}: ${said(r, t.id).join(' / ')}`).join(' || ')}`);
  assert.equal(home[0].parentId, r.t.id);
  assert.ok(
    ['Clean env five', 'Clean env six'].every((t) => said(r, home[0].id).includes(`child: ${t}`)),
    'both lines there',
  );
  assert.ok(!said(r, topic).some((s) => /env (five|six)/i.test(s)), 'nothing of theirs in T');
});
