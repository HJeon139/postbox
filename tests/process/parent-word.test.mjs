// A temporary agent at work hears, in its running turn, of a later message from the agent that started it (#2654,
// server/parent-word.mjs), and of no one else’s.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, sleep, start, until } from './child-room.mjs';

/** @planner’s temporary agent at work in a turn whose adapter takes a word mid-turn. @param {any} r */
async function childAtWork(r) {
  /** @type {string[]} */
  const said = [];
  let go = () => {};
  let began = false;
  r.play.child.push(async (/** @type {any} */ c) => {
    c.busy?.((/** @type {string} */ text) => said.push(text));
    began = true;
    await new Promise((done) => {
      go = () => done(undefined);
    });
    c.text('Done.');
  });
  start(r);
  await until(() => began, 'the child’s turn');
  return { said, go: () => go(), handle: r.child().handle };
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

test('#2654 a second message from its parent is named with the first, which may not have been written yet', async () => {
  const r = setup();
  const { said, go, handle } = await childAtWork(r);
  says(r, 'planner', `@${handle} first`);
  await until(() => said.length === 1, 'the first note');
  says(r, 'planner', `@${handle} second`);
  await until(() => said.length === 2, 'the second note');
  const [first, second] = [await itemOf(r, `@${handle} first`), await itemOf(r, `@${handle} second`)];
  assert.ok(said[1].includes(`read_message { id: "${first.id}" }`) && said[1].includes(`read_message { id: "${second.id}" }`), said[1]);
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
