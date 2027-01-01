// #2899: two reviewers read every file of a change and approved it with six faults in it. The author’s request had left
// out the guide’s rule to compare ordinary cases with the base, and they did what the request said. So an ask made with a
// commit in Work that the asked agent didn’t make carries the rule to that agent itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { casesLine } from '../server/review-cases-line.mjs';
import { saveSettings } from '../server/settings-route.mjs';
import { messageOf } from '../server/turns.mjs';
import { commit, room, SHA } from './review-note-fixture.mjs';
import { held, settle, sleep } from './side-threads-fixture.mjs';

const SHA2 = 'abcdef2'.padEnd(40, '3');
const LINE = /run the cases it could break/;
/** What a turn read, as one string. @param {any} call */
const read = (call) => JSON.stringify(call.message);
const turnsOf = (f, handle) => f.adapter.calls.filter((x) => x.handle === handle);

/** alpha commits and asks beta to review; `then` scripts the turns after that. */
const askAfterCommit = (...then) => [
  async (c) => {
    commit(c);
    c.text('Done in abcdef1. @beta please review it and list each file you read.');
  },
  ...then,
];

test('a teammate asked after a commit is told to run the cases it could break, and the person sees nothing new', async () => {
  const f = room();
  f.adapter.next.push(...askAfterCommit(async (c) => c.text('Approved.')));
  f.send();
  await settle(f.rt);
  const [asked] = turnsOf(f, 'beta');
  assert.match(read(asked), LINE);
  const [entry] = f.rt.delivery.inbox(f.beta.id).filter((e) => e.casesFor);
  assert.match(messageOf(f.rt, { ...entry, postedSince: [] }).text, LINE, 'and so is a batch of other kinds');
  assert.doesNotMatch(casesLine(entry), /@/, 'a copy of the line wakes no one');
  const shown = f.store.items(f.t.id);
  assert.ok(!shown.some((x) => x.kind === 'notice' || LINE.test(x.text ?? '')), 'nothing new in the conversation');
  assert.ok(!turnsOf(f, 'alpha').some((x) => LINE.test(read(x))), 'the reply that goes back carries no line');
});

test('the ask may come a turn after the commit, as when the checks ran in between', async () => {
  const f = room();
  f.adapter.next.push(
    async (c) => {
      commit(c);
      c.text('Committed abcdef1. The checks are running.');
    },
    async (c) => c.text('The checks pass. @beta please review abcdef1.'),
  );
  f.send();
  await settle(f.rt);
  f.send('@alpha Go on.');
  await settle(f.rt);
  assert.match(read(turnsOf(f, 'beta')[0]), LINE);
});

test('one line for each commit: a second message about the same one has none, and a new commit has its own', async () => {
  const f = room();
  const again = (sha) => async (c) => {
    if (sha) commit(c, sha);
    c.text('@beta please look again.');
  };
  for (const step of [...askAfterCommit(), again(null), again(SHA2)]) {
    f.adapter.next.push(step, async (c) => c.tools.react({ id: f.store.items(f.t.id).findLast((x) => x.handle === 'alpha').id, emoji: '👍', end: true }));
    f.send('@alpha Go on.');
    await settle(f.rt);
  }
  assert.deepEqual(
    turnsOf(f, 'beta').map((x) => LINE.test(read(x))),
    [true, false, true],
  );
});

test('a reply that goes back on its own carries no line, though its agent made a commit', async () => {
  const f = room();
  f.adapter.next.push(
    async (c) => c.text('@beta please fix the title.'),
    async (c) => {
      commit(c);
      c.text('Fixed in abcdef1.');
    },
  );
  f.send();
  await settle(f.rt);
  const back = f.rt.delivery.inbox(f.alpha.id).find((e) => e.bounce);
  assert.ok(back, 'beta’s reply went back to alpha');
  assert.doesNotMatch(read(turnsOf(f, 'alpha').at(-1)), LINE);
});

test('an answer that names the agent that asked carries no line, and that agent’s next ask does', async () => {
  const f = room();
  f.adapter.next.push(
    async (c) => c.text('@beta please write the changelog entry.'),
    async (c) => {
      commit(c);
      c.text('@alpha the entry is in abcdef1.');
    },
    async (c) => {
      commit(c, SHA2);
      c.text('I shortened it in abcdef2. @beta please review that.');
    },
    async (c) => c.text('Approved.'),
  );
  f.send();
  await settle(f.rt);
  const answer = f.rt.delivery.inbox(f.alpha.id).find((e) => e.answersAsk && !e.bounce);
  assert.ok(answer, 'beta’s answer is an entry of its own');
  assert.equal(answer.casesFor, undefined);
  assert.ok(!turnsOf(f, 'alpha').some((x) => LINE.test(read(x))));
  assert.match(read(turnsOf(f, 'beta')[1]), LINE);
});

test('no line with no commit, with one the asked agent made itself, or with one left behind', async () => {
  const none = room();
  none.adapter.next.push(async (c) => c.text('@beta what do you think of the plan?'));
  none.send();
  await settle(none.rt);
  assert.doesNotMatch(read(turnsOf(none, 'beta')[0]), LINE);

  const own = room();
  own.adapter.next.push(async (c) => {
    commit(c);
    c.text('Done in abcdef1. @alpha please review it.');
  });
  own.send('@beta Finish the change.');
  await settle(own.rt);
  assert.match(read(turnsOf(own, 'alpha')[0]), LINE);
  own.adapter.next.push(async (c) => c.text('@beta the second case fails.'));
  own.send('@alpha Go on.');
  await settle(own.rt);
  assert.doesNotMatch(read(turnsOf(own, 'beta').at(-1)), LINE, 'beta made that commit');

  const left = room();
  left.adapter.next.push(async (c) => {
    commit(c);
    c.text('Committed.');
  });
  left.send();
  await settle(left.rt);
  await left.rt.ledger.idle();
  const work = left.rt.ledger.entries(left.t.id).find((e) => e.kind === 'commit' && e.sha === SHA);
  left.rt.ledger.patch(left.t.id, work.id, { left: true });
  left.adapter.next.push(async (c) => c.text('I dropped that commit. @beta what next?'));
  left.send('@alpha Go on.');
  await settle(left.rt);
  assert.doesNotMatch(read(turnsOf(left, 'beta')[0]), LINE);
});

test('a temporary agent started to review the commit is told too, and one started with no commit isn’t', async () => {
  for (const made of [true, false]) {
    const f = room({ alone: true, backend: 'claude-code' });
    let started;
    f.adapter.next.push(async (c) => {
      if (made) commit(c);
      started = await c.tools.start_agent({ task: 'Review the last commit.', here: true });
      c.text('A review is under way.');
    });
    f.send();
    await settle(f.rt);
    await settle(f.rt);
    const child = f.adapter.calls.find((x) => x.handle !== 'alpha');
    assert.ok(child, started?.message);
    assert.equal(LINE.test(read(child)), made);
  }
});

test('a temporary agent that waited for a place is told once it starts', async () => {
  const f = room({ alone: true, backend: 'claude-code' });
  saveSettings(f.store, { helpersAtOnce: 1 });
  const busy = held();
  f.adapter.next.push(async (c) => {
    commit(c);
    await c.tools.start_agent({ task: 'Count the files.', here: true });
    await c.tools.start_agent({ task: 'Review the last commit.', here: true });
    c.text('Both are under way.');
  }, busy.step);
  f.send();
  const children = () => f.adapter.calls.filter((x) => x.handle !== 'alpha');
  while (!children().length || f.rt.turns.size > 1) await sleep(5);
  assert.equal(children().length, 1, 'the second waits');
  busy.release();
  while (!children().some((x) => read(x).includes('Review the last commit.'))) await sleep(5);
  assert.match(read(children().find((x) => read(x).includes('Review the last commit.'))), LINE);
  await settle(f.rt);
});
