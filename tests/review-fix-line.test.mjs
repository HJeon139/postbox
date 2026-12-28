// #2869: the person asked alpha to have beta check the final commit before reporting. beta found a wrong plural; alpha
// fixed it in a new commit and reported that beta hadn’t checked that one. The reply went back to beta, which said it
// hadn’t reviewed the commit and ended. The private note (#2824) never looks at a reply that goes back to an agent, so
// the reviewer’s own turn, which the reply already starts, carries one line about the commit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixCommit, fixLine, tookAnswer } from '../server/review-fix-line.mjs';
import { messageOf } from '../server/turns.mjs';
import { commit, room, SHA } from './review-note-fixture.mjs';
import { held, settle, sleep } from './side-threads-fixture.mjs';

const SHA2 = 'abcdef2'.padEnd(40, '3');
const ASK = '@alpha Fix the summary, and have beta check the final commit before you report to me.';
const REPORT = 'Final commit abcdef2: beta checked it, and the plural is right. Ready to merge.';
const ASKED = /still owed a report/;

const from = (f, handle) => f.store.items(f.t.id).filter((x) => x.kind === 'agent' && x.handle === handle && x.text);
const lastFrom = (f, handle) => from(f, handle).at(-1);
/** The entries in beta’s inbox whose line names alpha’s commit, in any of beta’s turns. */
const linesFor = (f, sha) => f.rt.delivery.inbox(f.beta.id).filter((e) => e.fixCommit === sha);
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
  assert.ok(lines[0].bounce && lines[0].from === 'alpha', 'on the reply that went back');
  assert.match(fixLine(lines[0]), /alpha committed .* after your answer/);
  assert.match(fixLine(lines[0]), /react to alpha’s reply with end: true/);
  assert.ok(read(f.adapter.calls[3]).includes(SHA2), 'beta’s turn on the reply was given the line');
  assert.match(messageOf(f.rt, { ...lines[0], postedSince: [] }).text, /alpha committed .* after your answer/, 'and so is a batch of other kinds');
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

test('the line comes in the turn that takes the reply, when the reviewer has an older message waiting elsewhere', async () => {
  // beta is busy with the person’s message in the conversation, and another waits behind it there, when alpha’s reply
  // goes back to beta in the topic: the turn that takes the waiting message mustn’t take the line without the reply.
  const f = room();
  const root = f.rt.threads.addItem(f.t.id, { kind: 'agent', sessionId: f.alpha.id, handle: 'alpha', text: 'The summary.', status: 'done' });
  f.rt.toolsFor(f.alpha.id).open_topic({ itemId: root.id });
  const topic = Object.values(f.store.pending.threads()).find((x) => x.kind === 'topic');
  const busy = held();
  f.adapter.next.push(
    ...toFinding(async (c) => {
      f.rt.sendMessage(f.t.id, { text: '@beta Look at the build when you can.' });
      while (!f.rt.running.turnOf(f.beta.id)) await sleep(5);
      f.rt.sendMessage(f.t.id, { text: '@beta And the docs after that.' });
      await fixAndReport(c);
    }),
    busy.step,
    async (c) => c.text('The docs read well.'),
    async (c) => c.text('Checked abcdef2: the plural is right.'),
  );
  f.rt.sendMessage(topic.id, { text: ASK });
  while (!f.rt.delivery.waiting(f.beta.id).some((e) => e.bounce)) await sleep(5);
  busy.release();
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.slice(0, 6).map((x) => x.handle),
    ['alpha', 'beta', 'alpha', 'beta', 'beta', 'beta'],
  );
  const [docs, reply] = f.adapter.calls.slice(4).map(read);
  assert.ok(docs.includes('And the docs after that') && !docs.includes('after your answer'), 'the turn on the person’s message has no line');
  assert.ok(reply.includes('Fixed the plural in abcdef2') && reply.includes(`${SHA2} after your answer`), 'the turn on the reply has the line');
});

/** alpha’s turn `tu_fix`, which took `from`’s entry, marked as an answer to its ask for the person, and committed SHA2. */
function tookFrom(f, from) {
  const e = f.rt.delivery.send(
    { sessionId: f.alpha.id, threadId: f.t.id, source: 'mention', text: 'Checked.', from, asked: { answersAsk: true } },
    { wake: false },
  );
  f.rt.delivery.patch(e, { state: 'taken', takenBy: 'tu_fix' });
  return { id: 'tu_fix', threadId: f.t.id, autoCommit: { sha: SHA2 } };
}

test('the line goes to the reviewer whose answer the turn took', () => {
  const f = room();
  assert.equal(tookAnswer(f.rt, tookFrom(f, 'beta'), f.alpha, 'beta'), true);
});

test('no line for a reviewer whose answer the turn didn’t take, when it took another agent’s', () => {
  const f = room();
  assert.equal(tookAnswer(f.rt, tookFrom(f, 'gamma'), f.alpha, 'beta'), false);
});

test('no second line about a commit a reply in the reviewer’s inbox already names, as a replayed turn’s end would add', () => {
  const f = room();
  const turn = tookFrom(f, 'beta');
  assert.equal(fixCommit(f.rt, turn, f.beta), SHA2);
  const e = f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'mention', text: 'Fixed.', from: 'alpha', bounce: true }, { wake: false });
  f.rt.delivery.patch(e, { fixCommit: SHA2 });
  assert.equal(fixCommit(f.rt, turn, f.beta), null);
});

const SHA3 = 'abcdef3'.padEnd(40, '4');

/** A room whose git finds a commit no output names (`git commit -q`) by reads after its command ends, which take time. */
function quietCommit() {
  const git = [
    [/rev-parse --show-toplevel/, { stdout: '/repo\n' }],
    [/for-each-ref/, { stdout: `* ${SHA2} refs/heads/topic\n` }],
  ];
  const f = room({ git });
  const answer = f.rt.ledger.git;
  f.rt.ledger.git = async (cwd, args) => {
    if (args[0] === 'log') await sleep(20);
    return answer(cwd, args);
  };
  /** alpha commits SHA2, then SHA3 quietly, and reports without @-mentioning beta. */
  const twoCommits = async (c) => {
    commit(c, SHA2);
    c.toolUse({ id: 'quiet', name: 'Bash', input: { command: 'git commit -qam plural' } });
    await f.rt.ledger.idle();
    git.unshift([/for-each-ref/, { stdout: `* ${SHA3} refs/heads/topic\n` }], [/ log --reverse/, { stdout: `${SHA3} ${Math.ceil(Date.now() / 1000)}\n` }]);
    c.toolResult({ id: 'quiet', text: '', result: { stdout: '', stderr: '' } });
    c.text('Fixed the plural in two commits. beta hasn’t checked them.');
  };
  return { f, twoCommits };
}

test('the line names the turn’s last commit when Work records it only after the turn ends', async () => {
  const { f, twoCommits } = quietCommit();
  f.adapter.next.push(...toFinding(twoCommits), async (c) => c.text('Noted.'));
  f.send(ASK);
  await settle(f.rt);
  await f.rt.ledger.idle();
  await settle(f.rt);
  assert.equal(f.adapter.calls[3]?.handle, 'beta');
  assert.deepEqual([linesFor(f, SHA2).length, linesFor(f, SHA3).length], [0, 1], 'the line names the last commit');
  assert.ok(read(f.adapter.calls[3]).includes(`${SHA3} after your answer`));
});

test('a reviewer whose turn ends while Work still reads the author’s commits takes the reply only with its line', async () => {
  const { f, twoCommits } = quietCommit();
  const busy = held();
  f.adapter.next.push(
    ...toFinding(async (c) => {
      f.rt.sendMessage(f.t.id, { text: '@beta Look at the build when you can.' });
      while (!f.rt.running.turnOf(f.beta.id)) await sleep(5);
      await twoCommits(c);
    }),
    busy.step,
    async (c) => c.text('Checked abcdef3: the plural is right.'),
  );
  f.send(ASK);
  while (!f.rt.delivery.waiting(f.beta.id).some((e) => e.bounce)) await sleep(1);
  busy.release();
  await settle(f.rt);
  await f.rt.ledger.idle();
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.slice(0, 5).map((x) => x.handle),
    ['alpha', 'beta', 'alpha', 'beta', 'beta'],
  );
  assert.ok(read(f.adapter.calls[4]).includes(`${SHA3} after your answer`), 'the turn on the reply has the line');
});

test('a commit the adapter made at the turn’s end gets the line', async () => {
  const f = room();
  f.adapter.next.push(
    ...toFinding(async (c) => {
      c.committedWork(SHA2);
      c.text('Fixed the plural in abcdef2. beta hasn’t checked that commit.');
    }),
    async (c) => c.text('Noted.'),
  );
  f.send(ASK);
  await settle(f.rt);
  assert.equal(linesFor(f, SHA2).length, 1);
  assert.ok(read(f.adapter.calls[3]).includes(`${SHA2} after your answer`));
});
