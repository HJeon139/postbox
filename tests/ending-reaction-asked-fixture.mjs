// What the #2752 tests of an ending reaction to the person’s own question share: the tool’s answers, the question,
// and a turn that took one or two of the person’s messages.

import assert from 'node:assert/strict';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

export const ENDS = /Your turn ends here: what you write now isn’t posted\./;
export const POSTED = /What you write next is posted/;
/** What the tool says when it holds the turn: true whether the agent has answered already or not. */
export const HELD =
  /\. What you write next is posted: if you’ve answered it already \(a progress block isn’t an answer\), or it asks nothing of you, write nothing\.$/;
export const QUESTION = '@alpha Compare the chart in review “cmp” with the one its revision 1 had. What color was each?';
export const ANSWER = 'Revision 1: solid magenta-pink. Revision 2: solid green.';

/** The words each agent’s replies posted, by handle. */
export const said = (f, handle) =>
  f.store
    .items(f.t.id)
    .filter((i) => i.kind === 'agent' && i.handle === handle && i.text?.trim())
    .map((i) => i.text);
export const failed = (f) => f.store.items(f.t.id).filter((i) => i.status === 'failed');
export const lastFromPerson = (f) => f.store.items(f.t.id).findLast((i) => i.kind === 'user');

/**
 * The person sends `text`, and the agent’s turn runs `play` with the message’s item id. Returns the room and what each
 * react call answered. A check that fails inside the turn fails only the turn, so it’s thrown to the test.
 */
export async function personAsks(text, play, f = setup()) {
  const answers = [];
  let thrown = null;
  f.adapter.next.push(async (c) => {
    const tools = { ...c.tools, react: (args, ...more) => answers.push(c.tools.react(args, ...more).message) };
    await Promise.resolve(play({ ...c, tools, rt: f.rt, threadId: f.t.id }, lastFromPerson(f).id)).catch((e) => {
      thrown = e;
    });
  });
  f.rt.sendMessage(f.t.id, { text });
  await settle(f.rt);
  if (thrown) throw thrown;
  return { f, answers };
}

/**
 * The person sends two messages while alpha is busy, so its next turn takes both, and that turn runs `play` with the
 * two messages’ item ids, oldest first. Returns the room and what each react call answered.
 */
export async function personAsksTwice(first, second, play) {
  const f = setup();
  const busy = held();
  f.adapter.next.push(busy.step);
  f.rt.sendMessage(f.t.id, { text: '@alpha start the batch' });
  await sleep(20);
  f.rt.sendMessage(f.t.id, { text: first });
  f.rt.sendMessage(f.t.id, { text: second });
  const ids = f.store
    .items(f.t.id)
    .filter((i) => i.kind === 'user')
    .slice(-2)
    .map((i) => i.id);
  const answers = [];
  f.adapter.next.push(async (c) => {
    const tools = { ...c.tools, react: (args, ...more) => answers.push(c.tools.react(args, ...more).message) };
    await play({ ...c, tools, rt: f.rt, threadId: f.t.id }, ids);
  });
  busy.release();
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 2, 'one turn took both messages');
  return { f, answers };
}
