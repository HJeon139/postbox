// A review in an agent’s turn or a read names the tool that records a verdict (designs/review-state.md, “What agents
// read”): an agent the person asks in a message gets no ask from Postbox, which is what names it to a required reviewer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './review-rereview-fixture.mjs';

const NAMED =
  /If you’re asked to review it, give your verdict with review_block \{ blockId: "(\w+)", revision: (\d+), verdict \}: a reply alone records none\./;
/** The review as one agent reads it. @param {any} s @param {any} se */
const readBy = (s, se) => s.rt.toolsFor(se.id).read_conversation({}).message;

test('an agent that didn’t write the review reads which tool records its verdict, and the call works as named', async () => {
  const s = await setup();
  const [, blockId, revision] = readBy(s, s.critic).match(NAMED) ?? assert.fail(readBy(s, s.critic));
  assert.equal(blockId, s.item().id);
  assert.ok((await s.rt.toolsFor(s.critic.id).review_block({ blockId, revision: Number(revision), verdict: 'approve' })).ok);
  assert.equal(s.item().reviews.at(-1).verdict, 'approve');
  assert.doesNotMatch(readBy(s, s.critic), NAMED, 'its verdict stands now');
});

test('its author doesn’t read it, nor anyone once the review is closed', async () => {
  const s = await setup();
  assert.doesNotMatch(readBy(s, s.author), NAMED);
  assert.match(readBy(s, s.critic), NAMED);
  await s.update({ withdraw: 'Not needed now.' });
  assert.doesNotMatch(readBy(s, s.critic), NAMED);
});

test('read_message names it too, and so does the turn that asks', async () => {
  const s = await setup();
  assert.match((await s.rt.toolsFor(s.critic.id).read_message({ id: s.item().id })).message, NAMED);
  s.rt.sendMessage(s.t.id, { text: '@critic please review that, and approve it if it looks right.' });
  await s.settle();
  const turn = s.heard.find((h) => h.handle === 'critic');
  assert.match(JSON.stringify(turn?.message).replaceAll('\\"', '"'), NAMED);
});
