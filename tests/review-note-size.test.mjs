// #2824: the size of what a turn committed decides whether a change no one reviewed gets the note.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countedLines } from '../server/review-note-size.mjs';
import { fakeRepo, ledgerIn } from './fake-repo.mjs';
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

test('a commit in the middle of the turn found beside other commands (overlap) counts as none', async () => {
  const B = '7654321';
  const f = room({ answer: async () => UNREVIEWED, git: [counted(A, 5), counted(B, 30), counted(SHA, 5)] });
  // The ledger’s record of a commit newCommits in ledger-commands.mjs found while another command ran in the folder.
  const entry = f.rt.ledger.entry.bind(f.rt.ledger);
  f.rt.ledger.entry = (conv, id) => {
    const e = entry(conv, id);
    return e?.sha === B ? { ...e, overlap: true } : e;
  };
  await f.finish(async (c) => {
    commit(c, A);
    commit(c, B);
    commit(c);
    c.text('All three are in. It can ship.');
  });
  assert.equal(f.asks.length, 1);
  assert.equal(f.adapter.calls.length, 1, 'only the 10 lines of the other two commits count');
});

const TWELVE = `${Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')}\n`;

for (const [what, command, again, rewrite] of [
  ['amended', 'git commit -am "Typo" && git commit --amend -am "Fixed"', 'Fixed', (repo, base) => repo.reset(base)],
  [
    'rebased onto a base that moved',
    'git commit -am "Typo" && git pull --rebase',
    'Typo',
    (repo) => repo.fastForward(repo.fetched('Theirs', { 'c.txt': 'theirs\n' })),
  ],
]) {
  test(`a 12-line commit one command made and then ${what} is marked left, and the turn counts 12 lines, not 24`, async () => {
    const repo = fakeRepo('/work/proj', { 'a.txt': 'one\n' });
    const base = repo.commit('Start');
    repo.pushed(base);
    const { ledger, turn, run, end, of } = await ledgerIn(repo);
    let typo = '';
    await run(
      command,
      () => {
        repo.write('b.txt', TWELVE);
        typo = repo.commit('Typo');
        rewrite(repo, base);
        repo.write('b.txt', TWELVE);
        repo.commit(again);
      },
      // git commit names the first commit in its output, which the ledger records as it records any it’s told of.
      { output: () => `[main ${typo.slice(0, 7)}] Typo\n 1 file changed, 12 insertions(+)\n` },
    );
    await end();
    assert.equal(await countedLines({ ledger }, turn), 12, 'the first commit’s lines count once');
    assert.deepEqual(
      of('commit').map((c) => [c.sha === typo, c.added, Boolean(c.left)]),
      [
        [true, 12, true],
        [false, 12, false],
      ],
      'both recorded, with their sizes, and the first marked left',
    );
  });
}
