// #2824: once the private note goes out, the author owes the person a report. In two paid rooms the reviewer answered
// “ready to merge”, the author reacted ✅ to it with `end` and then wrote its report, which was dropped: the person saw
// only the report from before the fix. A reaction doesn’t end the turn until the report is written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { ready, room, verdict } from './review-note-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const REPORT = 'Final commit abcdef1: beta reran the review’s cases on it and they pass. Ready to merge.';
const HELD = /haven’t reported to the person/;
const ENDS = /Your turn ends here/;

const from = (f, handle) => f.store.items(f.t.id).filter((x) => x.kind === 'agent' && x.handle === handle && x.text);
const lastFrom = (f, handle) => from(f, handle).at(-1);

/** The author reacts ✅ with `end` to beta’s answer, then writes its report. @param {string[]} told */
const reactThenReport = (f, told) => async (/** @type {any} */ c) => {
  told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
  c.text(REPORT);
};

async function run(f, ...steps) {
  f.adapter.next.push(...steps);
  await settle(f.rt);
}

test('the order from the rooms: note, ask beta, beta answers, ✅ with end, then the report, which is posted', async () => {
  const f = room();
  const told = [];
  f.adapter.next.push(
    ready,
    async (c) => c.text('@beta please rerun your cases on abcdef1.'),
    async (c) => c.text('Reran the cases on abcdef1, the final commit: ready to merge.'),
    reactThenReport(f, told),
  );
  f.send();
  await settle(f.rt);
  assert.equal(f.asks.length, 1, 'the note went out once');
  assert.match(told[0], HELD);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
  assert.ok(f.rt.delivery.inbox(f.alpha.id).find((e) => e.source === 'check').reported);
  // Reported, so the next ending reaction ends the turn as before.
  await run(f, async (c) => c.text('@alpha thanks, merging it.'), reactThenReport(f, told));
  f.rt.sendMessage(f.t.id, { text: '@beta anything left?' });
  await settle(f.rt);
  assert.match(told[1], ENDS);
});

test('a restart between the note and the ✅ still holds the turn for the report', async () => {
  const dir = tempDir('note-report-');
  const f = room({ store: await new Store(dir).load() });
  f.adapter.next.push(ready, async (c) => c.text('@beta please rerun your cases on abcdef1.'));
  f.send();
  await settle(f.rt);
  assert.equal(f.asks.length, 1);
  await f.store.close();
  const again = room({ store: await new Store(dir).load() });
  try {
    const told = [];
    await run(again, async (c) => c.text('@alpha reran the cases on abcdef1, the final commit: ready to merge.'), reactThenReport(again, told));
    again.rt.sendMessage(again.t.id, { text: '@beta did the check finish?' });
    await settle(again.rt);
    assert.match(told[0], HELD);
    assert.equal(lastFrom(again, 'alpha').text, REPORT);
  } finally {
    await again.store.close();
  }
});

test('an agent that got no note still ends its turn on a reaction', async () => {
  const f = room({ answer: async () => verdict({ otherChecked: true }) });
  await f.finish();
  assert.equal(f.asks.length, 1);
  const told = [];
  f.adapter.next.push(async (c) => c.text('@alpha reran the cases on abcdef1: ready to merge.'), reactThenReport(f, told));
  f.rt.sendMessage(f.t.id, { text: '@beta check alpha’s commit, please.' });
  await settle(f.rt);
  assert.match(told[0], ENDS);
  assert.notEqual(lastFrom(f, 'alpha').text, REPORT);
});
