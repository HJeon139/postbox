// #2824: the size of what a turn committed decides whether a change no one reviewed gets the note.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commit, counted, room, SHA, verdict } from './review-note-fixture.mjs';

const UNREVIEWED = verdict({ fixAfterReview: false });
const A = '1234567';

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

test('the agent’s own commit and Antigravity’s at the turn’s end count together', async () => {
  const f = room({ backend: 'antigravity-cli', answer: async () => UNREVIEWED, git: [counted(A, 15), counted(SHA, 15)] });
  await f.finish(async (c) => {
    commit(c, A);
    c.text('Ready to merge.');
    c.committedWork(SHA);
  });
  assert.equal(f.adapter.calls.length, 2);
  assert.ok(f.adapter.calls[1].message.text.includes(SHA), 'the note names the commit Postbox landed');
});

for (const [what, git, note] of [
  ['two 15-line commits make a change over 20 lines', [counted(A, 15), counted(SHA, 15)], true],
  ['an uncounted commit after a counted 5 lines leaves the size unknown', [counted(A, 5)], false],
  ['an uncounted commit after a counted 25 lines is still over 20', [counted(A, 25)], true],
]) {
  test(`the whole turn’s commits count: ${what}`, async () => {
    const f = room({ answer: async () => UNREVIEWED, git });
    await f.finish(async (c) => {
      commit(c, A);
      commit(c);
      c.text('Both commits are in. It can ship.');
    });
    assert.equal(f.adapter.calls.length, note ? 2 : 1);
    if (note) assert.ok(f.adapter.calls[1].message.text.includes(SHA), 'the note names the last commit');
  });
}

test('a commit the turn amended counts once: only the commit that replaced it', async () => {
  const f = room({ answer: async () => UNREVIEWED, git: [counted(A, 15), counted(SHA, 15)] });
  // The ledger’s record of the first commit, as git commit --amend leaves it (leftBranch in ledger-commands.mjs).
  const entry = f.rt.ledger.entry.bind(f.rt.ledger);
  f.rt.ledger.entry = (conv, id) => {
    const e = entry(conv, id);
    return e?.sha === A ? { ...e, left: true } : e;
  };
  await f.finish(async (c) => {
    commit(c, A);
    commit(c);
    c.text('Amended. It can ship.');
  });
  assert.equal(f.asks.length, 1);
  assert.equal(f.adapter.calls.length, 1);
});
