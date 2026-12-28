// #2862: the person asked for a report after another agent’s check; the agent handed the check over, the answer came
// back, and the agent reacted to it with `end` before writing its report, which was dropped. The ending reaction is
// held once, and the agent decides whether the person is still owed a report.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedAnswer, askMarks } from '../server/asked-report.mjs';
import { settle, setup, sleep } from './side-threads-fixture.mjs';

const REPORT = 'Final commit abcdef1: beta reran the cases on it and they pass. Ready to merge.';
const ASK = '@alpha fix the rounding, and have beta check your fixes on the final commit before you report to me.';

const said = (f, handle, t = f.t) => f.store.items(t.id).filter((x) => x.kind === 'agent' && x.handle === handle && x.text);
const lastFrom = (f, handle, t) => said(f, handle, t).at(-1);
/** The turn the session runs now. */
const turnOf = (f, se) => f.rt.running.turnOf(se.id);
/** A step that holds its turn open until the test lets it go. */
function gate() {
  let open = () => {};
  const opened = new Promise((r) => {
    open = r;
  });
  return { open: () => open(), wait: () => opened };
}

/** The person asks alpha; alpha asks beta; beta answers, and its answer comes back to alpha, whose turn runs `last`. */
async function toAnswer(f, last) {
  f.adapter.next.push(
    async (c) => c.text('Fixed the rounding in abcdef1. @beta please check it on the final commit.'),
    async (c) => c.text('Checked abcdef1, the final commit: all cases pass. Approved.'),
    last,
  );
  f.rt.sendMessage(f.t.id, { text: ASK });
  await settle(f.rt);
}

test('the room’s order: an ending reaction to the check’s answer is held once, and the report after it is posted', async () => {
  const f = setup();
  const told = [];
  await toAnswer(f, async (c) => {
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
    c.text(REPORT);
  });
  assert.match(told[0], /still owed a report/);
  assert.doesNotMatch(told[0], /Your turn ends here/);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
});

test('a second ending reaction ends the turn: one more tool call, nothing posted, and no one woken', async () => {
  const f = setup();
  const told = [];
  await toAnswer(f, async (c) => {
    const id = lastFrom(f, 'beta').id;
    told.push(c.tools.react({ id, emoji: '✅', end: true }).message);
    told.push(c.tools.react({ id, emoji: '✅', end: true }).message);
    c.text('@beta thanks, nothing more is owed.');
  });
  assert.equal(told.length, 2, 'one react call more than the one that ended the turn before');
  assert.match(told[1], /Your turn ends here/);
  assert.equal(said(f, 'alpha').length, 1, 'only the ask is posted');
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'beta', 'alpha'],
    'beta isn’t woken again',
  );
});

test('an exchange only agents started is never held', async () => {
  const f = setup();
  const told = [];
  f.adapter.next.push(
    async (c) => c.text('@beta please check the export on the final commit.'),
    async (c) => c.text('Checked the export: all cases pass.'),
    async (c) => {
      told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
      c.text('I reacted and am not replying.');
    },
  );
  // Alpha asks beta in a turn its own scheduled wake started, so nothing it asks is for the person.
  const message = { kind: 'notice', text: 'Check the export.' };
  f.rt.delivery.send({ sessionId: f.alpha.id, threadId: f.t.id, source: 'scheduled', text: message.text, message });
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'beta', 'alpha'],
  );
  assert.match(told[0], /Your turn ends here/);
  assert.equal(said(f, 'alpha').length, 1, 'only alpha’s ask is posted: nothing after its reaction');
});

test('a second round of the same check: the approval in the second round is held, and the report is posted', async () => {
  const f = setup();
  const told = [];
  f.adapter.next.push(
    async (c) => c.text('Fixed the rounding in abcdef1. @beta please check it on the final commit.'),
    async (c) => c.text('Checked abcdef1: the rounding is still off by one in the totals row.'),
    async (c) => c.text('Fixed the totals row in abcdef2. @beta please check it again.'),
    async (c) => c.text('Checked abcdef2, the final commit: all cases pass. Approved.'),
    async (c) => {
      told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
      c.text(REPORT);
    },
  );
  f.rt.sendMessage(f.t.id, { text: ASK });
  await settle(f.rt);
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle),
    ['alpha', 'beta', 'alpha', 'beta', 'alpha'],
  );
  assert.match(told[0], /still owed a report/);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
});

/**
 * The person asks alpha, and alpha asks `asks`. While they work, the person writes again, so alpha is busy as their
 * answers come back; then the person writes a third time, and alpha’s next turn takes the answers with it. That turn
 * runs `last`.
 */
async function answersWhileBusy(f, t, asks, answers, last) {
  const checking = gate();
  const busy = gate();
  f.adapter.next.push(
    async (c) => c.text(`Fixed the rounding in abcdef1. ${asks} please check it on the final commit.`),
    ...answers.map((a) => async (c) => {
      await checking.wait();
      c.text(a);
    }),
    async (c) => {
      c.text('Still on it.');
      await busy.wait();
    },
    last,
  );
  f.rt.sendMessage(t.id, { text: ASK });
  await sleep(50);
  f.rt.sendMessage(t.id, { text: '@alpha how long will it take?' });
  await sleep(50);
  checking.open();
  await sleep(50);
  f.rt.sendMessage(t.id, { text: '@alpha and is the export done too?' });
  await sleep(20);
  busy.open();
  await settle(f.rt);
}

test('no turn is held by two rules in a row: after the hold for the person’s question, the answer’s ending reaction ends it', async () => {
  const f = setup();
  const told = [];
  let took = [];
  await answersWhileBusy(f, f.t, '@beta', ['Checked abcdef1, the final commit: all cases pass. Approved.'], async (c) => {
    took = f.rt.delivery.takenBy(f.alpha.id, turnOf(f, f.alpha).id).map((e) => e.source);
    const question = f.store.items(f.t.id).findLast((x) => x.kind === 'user');
    told.push(c.tools.react({ id: question.id, emoji: '👍', end: true }).message);
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
  });
  assert.deepEqual(took.toSorted(), ['mention', 'person'], 'the turn took the person’s question and beta’s answer');
  assert.match(told[0], /What you write next is posted/, 'held for the person’s question (ending-reaction.mjs, owesAnswer)');
  assert.match(told[1], /Your turn ends here/);
});

test('two agents asked: each answer is held once by itself, in the same turn, and reactions alone still end it', async () => {
  const f = setup();
  const t = f.rt.createThread({ projectId: 'p1', title: 'Three', personaIds: [f.a.id, f.b.id, f.c.id] });
  const [alpha] = f.rt.sessions.in(t.id);
  const told = [];
  let took = 0;
  const answers = ['Checked abcdef1: all cases pass. Approved.', 'Checked the export on abcdef1: it matches. Approved.'];
  await answersWhileBusy(f, t, '@beta and @gamma', answers, async (c) => {
    took = f.rt.delivery.takenBy(alpha.id, turnOf(f, alpha).id).filter((e) => e.source === 'mention').length;
    const [beta, gamma] = [lastFrom(f, 'beta', t), lastFrom(f, 'gamma', t)];
    told.push(c.tools.react({ id: beta.id, emoji: '✅', end: true }).message);
    told.push(c.tools.react({ id: gamma.id, emoji: '✅', end: true }).message);
    told.push(c.tools.react({ id: gamma.id, emoji: '✅', end: true }).message);
    c.text('@beta @gamma thanks, nothing more is owed.');
  });
  assert.equal(took, 2, 'one turn took both answers');
  assert.match(told[0], /what you asked beta for/);
  assert.match(told[1], /what you asked gamma for/);
  assert.match(told[2], /Your turn ends here/, 'gamma’s answer was asked about already');
  assert.ok(told.length <= 1 + took, 'the call that ended the turn before, and at most one more per answer');
  assert.deepEqual(
    f.adapter.calls.map((x) => x.handle).toSorted(),
    ['alpha', 'alpha', 'alpha', 'beta', 'gamma'],
    'no one is woken by what follows the reactions',
  );
  assert.equal(said(f, 'alpha', t).length, 2, 'only alpha’s ask and its “Still on it.”: nothing after the reactions');
});

test('a subagent’s ending reaction isn’t its parent’s: the parent’s own is still held once', async () => {
  const f = setup();
  const told = [];
  await toAnswer(f, async (c) => {
    const id = lastFrom(f, 'beta').id;
    // The harness reports the subagent’s call, then the call reaches Postbox’s tool.
    c.toolUse({ id: 'sub-react', name: 'mcp__postbox__react', input: { id, emoji: '👍', end: true }, who: 'helper' });
    told.push(c.tools.react({ id, emoji: '👍', end: true }).message);
    told.push(c.tools.react({ id, emoji: '✅', end: true }).message);
    c.text(REPORT);
  });
  assert.doesNotMatch(told[0], /still owed a report/, 'the subagent’s reaction isn’t asked');
  assert.match(told[1], /still owed a report/);
  assert.equal(lastFrom(f, 'alpha').text, REPORT);
});

test('an answer stored without the marks, as before #2862, ends the turn as it did', async () => {
  const f = setup();
  const told = [];
  await toAnswer(f, async (c) => {
    const entry = f.rt.delivery.takenBy(f.alpha.id, turnOf(f, f.alpha).id)[0];
    f.rt.delivery.patch(entry, { answersAsk: undefined });
    told.push(c.tools.react({ id: lastFrom(f, 'beta').id, emoji: '✅', end: true }).message);
    c.text(REPORT);
  });
  assert.match(told[0], /Your turn ends here/);
  assert.equal(said(f, 'alpha').length, 1, 'the report is dropped, as it was');
});

test('each answer is asked about once: an “I’m on it” asked about leaves its approval’s hold, as on a Retry or a restart', () => {
  const it = { id: 'it_answer' };
  const answer = { answersAsk: true, itemId: it.id };
  const onIt = { answersAsk: true, itemId: 'it_on_it', reportAsked: true };
  assert.equal(askedAnswer({ said: '' }, it, [onIt, answer]), answer);
  assert.equal(askedAnswer({ said: '' }, it, [{ ...answer, reportAsked: true }]), undefined);
  assert.equal(askedAnswer({ said: '' }, it, [{ itemId: it.id }]), undefined, 'not an answer to an ask for the person');
  assert.equal(askedAnswer({ said: 'Already reported.' }, it, [answer]), undefined, 'words were posted');
  assert.equal(askedAnswer({ said: '', reactionHeld: 'asked' }, it, [answer]), answer, 'held for another answer');
  assert.equal(askedAnswer({ said: '', reactionHeld: 'other' }, it, [answer]), undefined, 'held by another rule');
});

test('only the agent that asked is answered: a third agent the answer’s turn wakes gets no mark', () => {
  const took = [{ source: 'mention', from: 'alpha', takenBy: 't1', forPerson: true }];
  const rt = { delivery: { inbox: () => took } };
  assert.deepEqual(askMarks(rt, 's1', 't1', 'Alpha'), { answersAsk: true });
  assert.deepEqual(askMarks(rt, 's1', 't1', 'gamma'), {});
});
