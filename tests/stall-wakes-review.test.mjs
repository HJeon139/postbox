// #2586 (designs/508/1746-waiting-states.md, “One wake for stalled work”; designs/review-state.md, “Who it waits
// on”): a review sent back to its author, by the person or an agent reviewer, wakes that author once
// when nothing in the room has run for 10 minutes, as a stalled progress block wakes its agent. A revision, a choice
// or confirm block that hands it back to the person, or the review closing ends the wait.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStalls, stopStalls, watchStalls } from '../server/stall-wakes.mjs';
import { Store } from '../server/store.mjs';
import { waitsOn } from '../shared/review-states.mjs';
import { heldTurns, room, WHY } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const MIN = 60_000;
/** The stall wakes a check sent the author. @param {any[]} sent @param {any} s */
const toAuthor = (sent, s) => sent.filter((e) => e.sessionId === s.se('author').id && e.text === 'Stalled work');

test('#2586 the person’s request for changes, answered without a revision, wakes its author once after 10 minutes', async () => {
  const s = room({ required: ['you'] });
  await s.you('request_changes', WHY);
  await s.address();
  await s.done();
  assert.equal(waitsOn(s.item()), 'author');
  const at = Date.now();
  assert.equal(checkStalls(s.rt, at + 5 * MIN).length, 0, 'not before 10 minutes');
  const [wake, ...more] = toAuthor(checkStalls(s.rt, at + 11 * MIN), s);
  assert.ok(wake, 'the author is woken');
  assert.equal(more.length, 0, 'once');
  assert.equal(wake.threadId, s.t.id);
  assert.match(
    wake.message.text,
    /Nothing in this room has run for 10 minutes, and your review ‘plan\.md’ \(plan\) hasn’t changed since it came back to you\. It’s rejected, and waits on you/,
  );
  assert.match(wake.message.text, /the person asked for changes\. Only a change to the text asks the person again/, 'it says how to hand it back');
  await s.done();
  assert.equal(toAuthor(checkStalls(s.rt, Date.now() + 40 * MIN), s).length, 0, 'a second stall on the same request wakes no one');
  await s.done();
});

test('#2586 an agent reviewer’s request for changes wakes the author once; a revision ends the wait', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  assert.equal(waitsOn(s.item()), 'author');
  const woke = toAuthor(checkStalls(s.rt, Date.now() + 11 * MIN), s);
  assert.equal(woke.length, 1, 'the author is woken');
  assert.match(
    woke[0].message.text,
    /your review ‘plan\.md’ \(plan\) hasn’t changed since it came back to you\. It’s rejected, and waits on you: critic asked for changes/,
  );
  await s.done();
  await s.revise();
  await s.done();
  assert.notEqual(waitsOn(s.item()), 'author', 'the revision asks the critic again');
  assert.equal(toAuthor(checkStalls(s.rt, Date.now() + 30 * MIN), s).length, 0, 'nothing waits on the author');
  await s.done();
});

test('#2586 a review the index read while it waited on the critic wakes its author once the critic sends it back', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'comment', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  await s.revise();
  await s.done();
  assert.equal(waitsOn(s.item()), 'agents', 'the revision asks the critic again, with its comment still open');
  // A stall check while it waits on the critic reads the index of reviews on their author, which then has none.
  checkStalls(s.rt, Date.now() + 11 * MIN);
  await s.done();
  // A request for changes with no new comment, on the open one: it writes only the review's record, not the block.
  const r = await s.review('critic', 'request_changes');
  assert.equal(r.ok, true, r.message);
  await s.done();
  assert.equal(waitsOn(s.item()), 'author');
  assert.equal(toAuthor(checkStalls(s.rt, Date.now() + 11 * MIN), s).length, 1, 'the request marks it in the index');
  await s.done();
});

test('#2586 a request made again after a revision wakes its author again', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  assert.equal(toAuthor(checkStalls(s.rt, Date.now() + 11 * MIN), s).length, 1, 'the first request');
  await s.done();
  await s.revise();
  await s.done();
  await s.review('critic', 'request_changes', [{ line: 4, text: 'Still too long.' }]);
  await s.done();
  assert.equal(waitsOn(s.item()), 'author');
  assert.equal(toAuthor(checkStalls(s.rt, Date.now() + 30 * MIN), s).length, 1, 'the second request, on the new revision');
  await s.done();
});

test('#2586 every review stalled on one author is in one wake, and none of them wakes it again', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  const second = { id: 'notes', type: 'review', version: 1, title: 'notes.md', fallback: 'Notes', format: 'markdown', content: 'One.\nTwo.\n' };
  const shown = await s.tools('author').show_block({ block: { ...second, required: ['critic'] } });
  assert.equal(shown.ok, true, shown.message);
  await s.done();
  const r = await s.tools('critic').review_block({ blockId: 'notes', revision: 1, verdict: 'request_changes', comments: [{ line: 1, text: 'Say more.' }] });
  assert.equal(r.ok, true, r.message);
  await s.end('critic');
  await s.done();
  const [wake, ...more] = toAuthor(checkStalls(s.rt, Date.now() + 11 * MIN), s);
  assert.ok(wake, 'the author is woken');
  assert.equal(more.length, 0, 'once for both');
  assert.match(wake.message.text, /2 of your reviews haven’t changed since they came back to you/);
  assert.match(wake.message.text, /‘plan\.md’ \(plan\): It’s rejected, and waits on you: critic asked for changes/);
  assert.match(wake.message.text, /‘notes\.md’ \(notes\): It’s rejected, and waits on you: critic asked for changes/);
  await s.done();
  assert.equal(toAuthor(checkStalls(s.rt, Date.now() + 40 * MIN), s).length, 0, 'each was stamped: no wake for the second');
  await s.done();
});

test('#2586 a confirm block that hands it back to the person, or the review closing, wakes no one', async () => {
  const asked = room({ required: ['you'] });
  await asked.you('request_changes', WHY);
  await asked.address();
  const block = { id: 'why', type: 'confirm', version: 1, fallback: 'Keep it?', statement: 'Indexing first fills the cache. Keep it?' };
  const r = await asked.tools('author').show_block({ block: { ...block, confirmLabel: 'Keep it', cancelLabel: 'Change it' } });
  assert.equal(r.ok, true, r.message);
  await asked.done();
  assert.equal(toAuthor(checkStalls(asked.rt, Date.now() + 11 * MIN), asked).length, 0, 'it waits on the person’s answer');

  const closed = room({ required: ['you'] });
  await closed.you('request_changes', WHY);
  await closed.done();
  closed.rt.threads.patchItem(closed.t.id, closed.item().id, { closed: true });
  assert.equal(toAuthor(checkStalls(closed.rt, Date.now() + 11 * MIN), closed).length, 0, 'a closed review waits on no one');
  await asked.done();
  await closed.done();
});

test('#2586 across a restart, a review sent back before it still wakes its author once, and only once', async () => {
  const dir = tempDir('pb-stall-review-');
  const s = room({ required: ['you'], store: await new Store(dir).load() });
  await s.you('request_changes', WHY);
  await s.done();
  await s.store.close();

  const restarted = await reopened(dir);
  watchStalls(restarted.rt);
  assert.equal(waitsOn(restarted.item()), 'author');
  assert.equal(restarted.woke(checkStalls(restarted.rt, Date.now() + 11 * MIN)), 1, 'woken after the restart');
  stopStalls(restarted.rt);
  await restarted.close();

  const again = await reopened(dir);
  assert.equal(again.woke(checkStalls(again.rt, Date.now() + 30 * MIN)), 0, 'the wake it had is kept: no second one');
  await again.close();
});

/** The room as a Postbox started again on its folder finds it. @param {string} dir */
async function reopened(dir) {
  const store = await new Store(dir).load();
  const { rt, open } = heldTurns(store);
  const [t] = Object.values(store.pending.threads());
  const author = Object.values(store.pending.sessions()).find((/** @type {any} */ se) => se.handle === 'author');
  return {
    rt,
    item: () => store.pending.items(t.id).find((/** @type {any} */ it) => it.block?.id === 'plan'),
    woke: (/** @type {any[]} */ sent) => sent.filter((e) => e.sessionId === author.id && e.text === 'Stalled work').length,
    async close() {
      await new Promise((r) => setTimeout(r, 20));
      for (const end of open.values()) end();
      await new Promise((r) => setTimeout(r, 20));
      await store.close();
    },
  };
}
