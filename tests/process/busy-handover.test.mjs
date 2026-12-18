// An agent that goes on working a minute after it was told someone waits (server/busy-nudge.mjs): Postbox starts a
// temporary agent to answer for it. In a long room on 17 December 2026 a Codex agent was told with 13 files left, ran
// them all, and the person waited 5 min 17 s. A teammate’s message is handed over, as an agent hands one (#2417). The
// person’s is answered and still reaches the agent, so a “stop” or a change of plan does (the owner, 17 December 2026).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, sleep, turnsOf, until } from './child-room.mjs';

/** @planner at work in a turn that takes a word mid-turn, told after busyMs and answered for ignoredMs later. @param {(c: any) => any} [act] */
async function atWork(act = () => {}) {
  const r = setup();
  r.rt.config.busyMs = 30;
  r.rt.config.ignoredMs = 60;
  /** @type {string[]} */
  const said = [];
  let go = () => {};
  let began = false;
  r.play.planner.push(async (/** @type {any} */ c) => {
    c.busy((/** @type {string} */ text) => {
      said.push(text);
      act(c);
    });
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Done.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner read the twenty files' });
  await until(() => began, 'its turn');
  const read = (/** @type {string} */ who) => turnsOf(r, who).map((x) => JSON.stringify(x.m));
  return { r, said, go: () => go(), read };
}

/** The helpers started, by their turns: one leaves as it’s done. @param {any} r */
const children = (r) => turnsOf(r, 'child');

test('the person’s question to an agent that went on working is answered for it, and still reaches it', async () => {
  const { r, said, go, read } = await atWork();
  r.play.child.push(async (/** @type {any} */ c) => c.text('It’s on part 8 of 20; the index is BM25.'));
  r.rt.sendMessage(r.t.id, { text: '@planner which index does the search use?' });
  await until(() => said.length, 'the note');
  await until(() => children(r).length, 'a helper');
  await r.gone();
  assert.match(read('child')[0], /planner is busy.*the person wrote.*which index does the search use\?/);
  // A request, such as to stop, is the busy agent’s to act on: the helper says so, and claims nothing was done.
  assert.match(
    read('child')[0],
    /If it asks for something to be done.*you can’t do it for planner.*planner will read it when its current turn ends.*don’t say it’s done/,
  );
  const shown = r.store.items(r.t.id).filter((/** @type {any} */ i) => /BM25/.test(String(i.text ?? '')));
  assert.equal(shown.length, 1, 'the person sees the answer where they asked');
  // Nothing in the room says planner wrote the brief, which it never did, mid-turn, and the person’s words show once.
  const inItsName = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.handle === 'planner');
  assert.deepEqual(
    inItsName.map((/** @type {any} */ i) => i.text),
    [],
    'no message in planner’s name',
  );
  const theirs = r.store.items(r.t.id).filter((/** @type {any} */ i) => String(i.text ?? '').includes('which index does the search use?'));
  assert.equal(theirs.length, 1, 'the person’s words, once: their own message');
  go();
  await until(() => read('planner').length === 2, 'its next turn');
  assert.match(read('planner')[1], /which index does the search use\?/, 'the person’s words reach it');
  assert.match(read('planner')[1], /answered the person for you.*BM25/);
  assert.match(read('planner')[1], /They have its answer\..*Answer them again only to correct it or add what only you know/);
  assert.doesNotMatch(read('planner')[1], /still yours to read and act on/);
  assert.doesNotMatch(read('planner')[1], /started no temporary agent/, 'it went on working, so nothing was dropped');
  // A stop that came mid-turn wasn’t heard in it: the agent is told so, and to check what it did before it says what it did.
  assert.match(read('planner')[1], /They wrote it while your last turn ran, and that turn went on to its end without it.*check what you did/);
});

test('a teammate’s question to an agent that went on working is handed over: the answer goes to who wrote it', async () => {
  const { r, said, go, read } = await atWork();
  r.play.critic.push(async (/** @type {any} */ c) => c.text('@planner which index?'));
  r.play.child.push(async (/** @type {any} */ c) => c.text('BM25.'));
  r.rt.sendMessage(r.t.id, { text: '@critic ask away' });
  await until(() => said.length, 'the note');
  await until(() => children(r).length, 'a helper');
  await r.gone();
  await until(() => read('critic').some((m) => /answered for planner what you wrote to it/.test(m)), 'the answer');
  go();
  await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its end');
  await sleep(80);
  assert.equal(read('planner').length, 1, 'no turn for the question');
});

test('an agent that starts a helper itself after the note gets no other', async () => {
  /** @type {any} */
  let own;
  const { r, said, go } = await atWork(async (c) => {
    own = await c.tools.start_agent({ task: 'Read files 8 to 20.' });
  });
  r.play.child.push(async (/** @type {any} */ c) => c.text('Read them.'));
  r.rt.sendMessage(r.t.id, { text: '@planner which index?' });
  await until(() => said.length, 'the note');
  await until(() => own, 'its own start');
  assert.equal(own.ok, true, own.message);
  await sleep(150);
  assert.equal(children(r).length, 1, 'its own only');
  go();
});

test('a turn that ends within the minute gets no helper, and its agent answers', async () => {
  const { r, said, go, read } = await atWork();
  r.rt.sendMessage(r.t.id, { text: '@planner which index?' });
  await until(() => said.length, 'the note');
  go();
  await until(() => read('planner').length === 2, 'its next turn');
  await sleep(100);
  assert.equal(children(r).length, 0);
});

// Told, a Codex agent said it was handing the rest off, ended its turn with “files 7–20 are underway”, and called nothing:
// the work was dropped, and nothing said so (a UAT run, 17 December 2026).
test('an agent that ends its turn after the note having started nothing hears so in its next turn', async () => {
  const { r, said, go, read } = await atWork();
  r.rt.sendMessage(r.t.id, { text: '@planner which index?' });
  await until(() => said.length, 'the note');
  go();
  await until(() => read('planner').length === 2, 'its next turn');
  assert.match(read('planner')[1], /started no temporary agent after Postbox’s note.*nothing is doing it/);
});

test('one that started a helper after the note hears nothing of it', async () => {
  const { r, said, go, read } = await atWork(async (c) => c.tools.start_agent({ task: 'Read files 8 to 20.' }));
  r.play.child.push(async (/** @type {any} */ c) => c.text('Read them.'));
  r.rt.sendMessage(r.t.id, { text: '@planner which index?' });
  await until(() => said.length, 'the note');
  await sleep(50);
  go();
  await until(() => read('planner').length >= 2, 'its next turn');
  assert.doesNotMatch(read('planner').slice(1).join('\n'), /started no temporary agent/);
});

// With nothing else waiting by then, as when the person took their message back, no one’s message would start its next
// turn, and the work it said was under way would wait until someone wrote: the note wakes it itself.
test('with nothing waiting when that turn ends, the note wakes the agent itself', async () => {
  const { r, said, go, read } = await atWork();
  r.rt.sendMessage(r.t.id, { text: '@planner which index?' });
  await until(() => said.length, 'the note');
  const [e] = r.rt.delivery.waiting(sessionOf(r, 'planner').id);
  r.rt.cancelQueued(e.threadId, e.id);
  go();
  await until(() => read('planner').length === 2, 'a turn of its own');
  assert.match(read('planner')[1], /started no temporary agent after Postbox’s note/);
});
