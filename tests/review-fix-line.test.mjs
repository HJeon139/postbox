// #2869: the person asked alpha to have beta check the final commit before reporting. beta found a wrong plural; alpha
// fixed it in a new commit and reported that beta hadn’t checked that one. The reply went back to beta, which said it
// hadn’t reviewed the commit and ended. The private note (#2824) never looks at a reply that goes back to an agent, so
// the reviewer’s own turn, which the reply already starts, carries one line about the commit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commit, room, SHA } from './review-note-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';

const SHA2 = 'abcdef2'.padEnd(40, '3');
const ASK = '@alpha Fix the summary, and have beta check the final commit before you report to me.';
const REPORT = 'Final commit abcdef2: beta checked it, and the plural is right. Ready to merge.';
const ASKED = /still owed a report/;

const from = (f, handle) => f.store.items(f.t.id).filter((x) => x.kind === 'agent' && x.handle === handle && x.text);
const lastFrom = (f, handle) => from(f, handle).at(-1);
/** The lines Postbox gave beta about alpha’s commits: notices that name the commit, in any of beta’s turns. */
const linesFor = (f, sha) => f.rt.delivery.inbox(f.beta.id).filter((e) => e.source === 'notice' && e.text.includes(sha));
/** What a turn read, as one string. @param {any} call */
const read = (call) => JSON.stringify(call.message);

/** alpha commits and asks beta; beta finds the wrong plural; alpha’s turn on beta’s answer runs `fix`. */
const toFinding = (fix) => [
  async (c) => {
    commit(c, SHA);
    c.text('Fixed the summary in abcdef1. @beta please check abcdef1, the final commit.');
  },
  async (c) => c.text('Checked abcdef1: the summary says “1 files”; it should say “1 file”.'),
  fix,
];

/** alpha fixes the plural in a second commit and reports, without @-mentioning beta. */
async function fixAndReport(c) {
  commit(c, SHA2);
  c.text('Fixed the plural in abcdef2. beta hasn’t checked that commit.');
}

test('the room’s order: the fix on the reviewer’s answer rides the reviewer’s turn, which checks it, and the report is posted', async () => {
  const f = room();
  const told = [];
  f.adapter.next.push(
    ...toFinding(fixAndReport),
    async (c) => c.text('Checked abcdef2: the plural is right, and the cases pass.'),
    async (c) => {
      told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
      c.text(REPORT);
    },
  );
  f.send(ASK);
  await settle(f.rt);
  await f.rt.ledger.idle();
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'beta', 'alpha', 'beta', 'alpha'],
    'no turn more than the room had',
  );
  const lines = linesFor(f, SHA2);
  assert.equal(lines.length, 1, 'one line about the fix');
  assert.match(lines[0].text, /alpha committed .* after your answer/);
  assert.match(lines[0].text, /end: true/);
  assert.ok(read(f.adapter.calls[3]).includes(SHA2), 'beta’s turn on the reply was given the line');
  assert.equal(f.asks.length, 0, 'no small-model question');
  assert.ok(!f.rt.delivery.inbox(f.alpha.id).some((e) => e.source === 'check'), 'no note to alpha');
  assert.match(told[0], ASKED, 'beta’s answer reaches alpha as an answer to the person’s ask');
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
  assert.deepEqual(
    f.store.items(f.t.id).filter((x) => x.kind === 'notice'),
    [],
    'nothing new for the person to see',
  );
});

test('a reviewer with nothing to check ends on a reaction, and the line isn’t given again', async () => {
  const f = room();
  f.adapter.next.push(...toFinding(fixAndReport), async (c) => {
    c.tools.react({ id: lastFrom(f, 'alpha').id, emoji: '👍', end: true });
  });
  f.send(ASK);
  await settle(f.rt);
  f.adapter.next.push(async (c) => c.text('Anything else for me?'));
  f.rt.sendMessage(f.t.id, { text: '@beta are you still on it?' });
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'beta', 'alpha', 'beta', 'beta'],
  );
  assert.equal(linesFor(f, SHA2).length, 1);
  assert.ok(!read(f.adapter.calls[4]).includes(SHA2), 'the person’s next message to beta carries no line');
});

for (const [what, fix] of [
  ['made no commit', async (c) => c.text('The plural comes from the template, not from my change. beta, nothing to fix there.')],
  [
    'asked the reviewer itself',
    async (c) => {
      commit(c, SHA2);
      c.text('Fixed the plural in abcdef2. @beta please check abcdef2.');
    },
  ],
]) {
  test(`no line when the author ${what}`, async () => {
    const f = room();
    f.adapter.next.push(...toFinding(fix), async (c) => c.text('Noted.'));
    f.send(ASK);
    await settle(f.rt);
    assert.equal(f.adapter.calls[3]?.handle, 'beta', 'beta had its turn on alpha’s reply');
    assert.equal(linesFor(f, SHA2).length, 0);
    assert.ok(!read(f.adapter.calls[3]).includes('after your answer'));
  });
}

for (const mark of ['left', 'overlap']) {
  test(`no line for a commit Work marked ${mark}`, async () => {
    const f = room();
    // The ledger’s own record of the commit, as a rebase (left) or another turn’s same commit (overlap) leaves it.
    const entry = f.rt.ledger.entry.bind(f.rt.ledger);
    f.rt.ledger.entry = (conv, id) => {
      const e = entry(conv, id);
      return e?.sha === SHA2 ? { ...e, [mark]: true } : e;
    };
    f.adapter.next.push(...toFinding(fixAndReport), async (c) => c.text('Noted.'));
    f.send(ASK);
    await settle(f.rt);
    assert.equal(f.adapter.calls[3]?.handle, 'beta');
    assert.equal(linesFor(f, SHA2).length, 0);
  });
}

test('no line when the answer the turn took wasn’t to an ask for the person', async () => {
  const f = room();
  f.adapter.next.push(...toFinding(fixAndReport), async (c) => c.text('Noted.'));
  // alpha’s first turn is its own scheduled wake, so what it asks beta is for no one.
  const message = { kind: 'notice', text: 'Fix the summary.' };
  f.rt.delivery.send({ sessionId: f.alpha.id, threadId: f.t.id, source: 'scheduled', text: message.text, message });
  await settle(f.rt);
  assert.equal(f.adapter.calls[3]?.handle, 'beta');
  assert.equal(linesFor(f, SHA2).length, 0);
});
