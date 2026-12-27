// #2824: the size of what a turn committed decides whether a change no one reviewed gets the note.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counted, room, SHA, verdict } from './review-note-fixture.mjs';

const UNREVIEWED = verdict({ fixAfterReview: false });

test('no note for a change of a size Postbox couldn’t count, with no review before it', async () => {
  const f = room({ answer: async () => UNREVIEWED });
  await f.finish();
  assert.equal(f.asks.length, 1);
  assert.equal(f.adapter.calls.length, 1);
});

for (const [what, git, note] of [
  ['a one-line', [counted(SHA, 1)], false],
  ['a 30-line', [counted(SHA, 30)], true],
  ['an uncounted', [], false],
]) {
  test(`Antigravity’s end-of-turn commit is counted: ${what} change with no review ${note ? 'gets' : 'gets no'} note`, async () => {
    const f = room({ backend: 'antigravity-cli', answer: async () => UNREVIEWED, git });
    await f.finish(async (c) => {
      c.text('Ready to merge.');
      c.committedWork(SHA);
    });
    assert.equal(f.asks.length, 1);
    assert.equal(f.adapter.calls.length, note ? 2 : 1);
  });
}
