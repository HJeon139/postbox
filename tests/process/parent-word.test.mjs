// A temporary agent at work hears, in its running turn, of a later message from the agent that started it (#2654,
// server/parent-word.mjs), and of no one else’s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newerFromSender } from '../../server/newer-waiting.mjs';
import { sessionOf, setup, sleep, start, until } from './child-room.mjs';

/**
 * @planner’s temporary agent at work in a turn whose adapter takes a word mid-turn. offer: false leaves the way in for the
 * test to offer; took: what the harness answers to a note, or 'fails'.
 * @param {any} r @param {{ offer?: boolean, took?: boolean | 'fails' }} [o]
 */
async function childAtWork(r, { offer = true, took } = {}) {
  /** @type {string[]} */
  const said = [];
  let go = () => {};
  let offerNow = () => {};
  let began = false;
  r.play.child.push(async (/** @type {any} */ c) => {
    offerNow = () =>
      c.busy?.((/** @type {string} */ text) => {
        said.push(text);
        if (took === 'fails') return Promise.reject(new Error('the harness is gone'));
        return took === undefined ? undefined : Promise.resolve(took);
      });
    if (offer) offerNow();
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Done.');
  });
  start(r);
  await until(() => began, 'the child’s turn');
  const { handle } = r.child();
  const turn = () => r.rt.turns.get(sessionOf(r, handle).id);
  /** What the result of a Postbox tool call of its own would name now (server/newer-waiting.mjs). */
  const onResult = () => newerFromSender(r.rt, sessionOf(r, handle).id, turn());
  return { said, go: () => go(), offer: () => offerNow(), handle, turn, onResult };
}

/** `who` writes `text` in the room, in a turn the person’s message starts. @param {any} r @param {string} who @param {string} text */
function says(r, who, text) {
  r.play[who].push(async (/** @type {any} */ c) => c.text(text));
  r.rt.sendMessage(r.t.id, { text: `@${who} go on` });
}

/** The room’s item whose text is `text`. @param {any} r @param {string} text */
const itemOf = (r, text) => until(() => r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.text === text), `“${text}”`);

test('#2654 a temporary agent at work is told of its parent’s later message, with the call that reads it', async () => {
  const r = setup();
  const { said, go, handle } = await childAtWork(r);
  says(r, 'planner', `@${handle} the order has changed: wait for the four`);
  await until(() => said.length, 'the note');
  const item = await itemOf(r, `@${handle} the order has changed: wait for the four`);
  assert.match(said[0], /^\[Postbox\] planner, the agent that started you, wrote to you while you work\./);
  assert.ok(said[0].includes(`read_message { id: "${item.id}" }`), said[0]);
  assert.doesNotMatch(said[0], /@planner/, 'with no @, so a copy of it wakes no one');
  go();
  await r.gone();
});

test('#2654 a second message from its parent is named alone, in a note of its own', async () => {
  const r = setup();
  const { said, go, handle } = await childAtWork(r);
  says(r, 'planner', `@${handle} first`);
  await until(() => said.length === 1, 'the first note');
  says(r, 'planner', `@${handle} second`);
  await until(() => said.length === 2, 'the second note');
  const [first, second] = [await itemOf(r, `@${handle} first`), await itemOf(r, `@${handle} second`)];
  assert.ok(said[1].includes(`read_message { id: "${second.id}" }`), said[1]);
  assert.ok(!said[1].includes(first.id), 'the first was named already');
  assert.match(said[1], /^\[Postbox\] planner wrote to you again\. /, 'in short: on Claude Code the two may be written together');
  go();
  await r.gone();
});

test('#2654 it’s named once a turn: not when the agent is woken again, nor on a tool’s result', async () => {
  const r = setup();
  const { said, go, handle, onResult } = await childAtWork(r);
  says(r, 'planner', `@${handle} wait for the four`);
  await until(() => said.length, 'the note');
  for (let i = 0; i < 5; i++) r.rt.delivery.wake(sessionOf(r, handle).id);
  await sleep(50);
  assert.equal(said.length, 1);
  assert.deepEqual(onResult(), []);
  go();
  await r.gone();
});

test('#2654 one that came before the way in was offered is named as it’s offered', async () => {
  const r = setup();
  const { said, go, offer, handle } = await childAtWork(r, { offer: false });
  says(r, 'planner', `@${handle} wait for the four`);
  const item = await itemOf(r, `@${handle} wait for the four`);
  await until(() => r.rt.delivery.waiting(sessionOf(r, handle).id).length, 'the message to wait');
  assert.deepEqual(said, []);
  offer();
  assert.equal(said.length, 1);
  assert.ok(said[0].includes(`read_message { id: "${item.id}" }`), said[0]);
  go();
  await r.gone();
});

test('#2654 several that came before the way in was offered are named in one note', async () => {
  const r = setup();
  const { said, go, offer, handle } = await childAtWork(r, { offer: false });
  const waiting = () => r.rt.delivery.waiting(sessionOf(r, handle).id).length;
  says(r, 'planner', `@${handle} first`);
  await until(() => waiting() === 1, 'the first to wait');
  says(r, 'planner', `@${handle} second`);
  await until(() => waiting() === 2, 'the second to wait');
  const [first, second] = [await itemOf(r, `@${handle} first`), await itemOf(r, `@${handle} second`)];
  offer();
  assert.equal(said.length, 1);
  assert.ok(said[0].endsWith(`: read_message { id: "${first.id}" } and read_message { id: "${second.id}" }.`), said[0]);
  go();
  await r.gone();
});

test('#2654 a note the harness refused leaves the message for a tool’s result to name', async () => {
  const r = setup();
  const { said, go, handle, onResult } = await childAtWork(r, { took: false });
  says(r, 'planner', `@${handle} wait for the four`);
  await until(() => said.length, 'the note');
  const item = await itemOf(r, `@${handle} wait for the four`);
  await sleep(20);
  const notes = onResult();
  assert.equal(notes.length, 1);
  assert.ok(notes[0].includes(item.id), notes[0]);
  go();
  await r.gone();
});

test('#2654 a note that failed on its way leaves the message for a tool’s result too', async () => {
  const r = setup();
  const { said, go, handle, onResult } = await childAtWork(r, { took: 'fails' });
  says(r, 'planner', `@${handle} wait for the four`);
  await until(() => said.length, 'the note');
  await sleep(20);
  assert.equal(onResult().length, 1);
  go();
  await r.gone();
});

test('#2654 after a refused note, the next says it all again', async () => {
  const r = setup();
  const { said, go, handle } = await childAtWork(r, { took: false });
  says(r, 'planner', `@${handle} first`);
  await until(() => said.length === 1, 'the first note');
  await sleep(20);
  says(r, 'planner', `@${handle} second`);
  await until(() => said.length === 2, 'the second note');
  assert.match(said[1], /the agent that started you/);
  go();
  await r.gone();
});

test('#2654 a turn that is ending is told nothing', async () => {
  const r = setup();
  const { said, go, handle, turn } = await childAtWork(r);
  const ending = turn();
  ending.closed = true; // as turn-finish.mjs marks it, before its agent is idle
  says(r, 'planner', `@${handle} wait for the four`);
  await itemOf(r, `@${handle} wait for the four`);
  await until(() => r.rt.delivery.waiting(sessionOf(r, handle).id).length, 'the message to wait');
  await sleep(50);
  assert.deepEqual(said, []);
  ending.closed = false;
  go();
  await r.gone();
});

test('#2654 another agent’s message to it waits for its turn’s end, as before', async () => {
  const r = setup();
  r.rt.config.busyMs = 40;
  const { said, go, handle } = await childAtWork(r);
  says(r, 'critic', `@${handle} which index?`);
  await itemOf(r, `@${handle} which index?`);
  await sleep(150);
  assert.deepEqual(said, [], 'neither this note nor the word a busy agent hears (#2413)');
  go();
  await r.gone();
});
