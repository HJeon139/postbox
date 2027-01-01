// #2590 (designs/architecture/stand-in.md, “When a room is stuck on the person”): in the burndown-2 room on 23–24
// December 2026, one agent’s failed turn kept the stand-in out for 5.5 hours. A failed turn was no wait it could take,
// and the room line read “needs” for it, so no other agent’s quiet end or stop was looked at either. An agent polling
// on a scheduled wake kept the line at “waiting” the same way.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dismissFailed } from '../server/card-needs.mjs';
import * as arrange from './arrange.mjs';
import { settle, sleep } from './side-threads-fixture.mjs';
import { HOUR, look, MIN, room } from './stand-in-fixture.mjs';

/** @alpha’s turn failed after its card was answered, and its failure waits on the person. @param {any} r */
function failed(r) {
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  const it = arrange.post(r.rt, r.t.id, {
    kind: 'agent',
    sessionId: r.alpha.id,
    handle: 'alpha',
    turnId: 'tu_f',
    text: '',
    status: 'failed',
    error: 'gh pr create was refused by the harness.',
  });
  arrange.setSession(r.rt, r.alpha.id, {
    needs: { kind: 'failed', itemId: it.id, text: 'failed' },
    needsAt: { itemId: it.id, at: it.at },
    state: 'failed',
    finishedAt: it.at,
  });
  return it;
}

/** A reply of @beta’s after everything else, its turn over. @param {any} r @param {number} at */
function betaEnds(r, at) {
  const it = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.beta.id, handle: 'beta', turnId: 'tu_b', text: 'CSV is done.' });
  arrange.setItem(r.rt, r.t.id, it.id, { at });
  arrange.setSession(r.rt, r.beta.id, { needs: null, state: 'idle', finishedAt: at });
  return it;
}

test('a turn that failed an hour ago is the stand-in’s: it tells the agent what the person would, and the agent works again', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'Leave the pull request to me and go on with the docs.', why: 'They asked for docs.' }) });
  const it = failed(r);
  await look(r.rt, it.at + 59 * MIN);
  assert.equal(r.prompts.length, 0, 'not before the hour');
  await look(r.rt, it.at + 61 * MIN);
  const [rec] = r.records();
  assert.equal(rec.wait, 'failed');
  assert.equal(rec.outcome, 'messaged');
  assert.match(r.prompts[0], /"error":"gh pr create was refused by the harness\."/, 'it saw why the turn failed');
  assert.match(r.prompts[0], /An agent’s turn failed over an hour ago/);
  assert.match(r.lines()[0].text, /told @alpha: Leave the pull request to me and go on with the docs\./);
  assert.notEqual(r.rt.store.pending.session(r.alpha.id).needs?.kind, 'failed', 'its failure no longer waits on the person');
  const retried = r.adapter.calls.filter((/** @type {any} */ c) => c.sessionId === r.alpha.id);
  assert.equal(retried.length, 1, 'the failed turn was retried');
  assert.match(JSON.stringify(retried[0]), /Leave the pull request to me and go on with the docs\./, 'with the stand-in’s words in that turn');
  assert.equal(r.inbox().length, 0, 'and none left waiting for a later turn');
  await look(r.rt, it.at + 3 * HOUR);
  assert.equal(r.records().filter((/** @type {any} */ x) => x.wait === 'failed').length, 1, 'a failure is taken once');
});

test('a failure the stand-in leaves, or a confirm only the person answers, doesn’t keep another agent’s quiet end from it', async () => {
  for (const blocker of ['failed', 'confirm']) {
    const r = room({ answer: (/** @type {string} */ p) => ({ decision: 'leave', why: p.includes('kind="failed"') ? 'Theirs.' : 'Done.' }) });
    if (blocker === 'failed') failed(r);
    else {
      arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
      const block = { id: 'rm', type: 'confirm', version: 1, prompt: 'Delete the branch?', fallback: 'Delete?' };
      const rm = arrange.post(r.rt, r.t.id, { kind: 'block', sessionId: r.alpha.id, handle: 'alpha', valid: true, block });
      arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: rm.id, text: 'Delete?' }, state: 'needs' });
    }
    betaEnds(r, Date.now() + MIN);
    await look(r.rt, Date.now() + 2 * HOUR);
    await look(r.rt, Date.now() + 3 * HOUR);
    const waits = r.records().map((/** @type {any} */ x) => x.wait);
    assert.ok(waits.includes('end'), `with a ${blocker} waiting, @beta’s quiet end is still looked at: ${waits}`);
    assert.ok(
      r.prompts.some((p) => p.includes('<wait kind="end" agent="@beta"')),
      'about @beta’s reply',
    );
  }
});

test('an agent’s scheduled wake doesn’t keep a quiet end from the stand-in, which is told when it wakes', async () => {
  const r = room({ answer: () => ({ decision: 'leave', why: 'It wakes to check the pull request.' }) });
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  arrange.setSession(r.rt, r.alpha.id, { needs: null, state: 'idle' });
  const said = betaEnds(r, Date.now());
  const sc = arrange.schedule(r.rt, r.beta.id, { inMs: 90 * MIN, note: 'Check the pull request’s CI' });
  try {
    await look(r.rt, said.at + 61 * MIN);
    assert.deepEqual(
      r.records().map((/** @type {any} */ x) => x.wait),
      ['end'],
    );
    assert.match(r.prompts[0], /"wakesInMinutes":29/, 'it was told the agent wakes on its own in 29 minutes');
  } finally {
    arrange.cancelScheduledTimer(r.rt, sc.id);
  }
});

test('a failed turn its Retry can’t send again, as the CLI started it or its request was lost, isn’t asked about', async () => {
  for (const asked of [{ cli: true }, { lost: true }]) {
    const r = room();
    const it = failed(r);
    arrange.setItem(r.rt, r.t.id, it.id, { asked });
    await look(r.rt, it.at + 2 * HOUR);
    assert.equal(r.prompts.length, 0, JSON.stringify(asked));
  }
});

for (const [what, meanwhile, why] of /** @type {[string, (r: any, it: any) => void, string][]} */ ([
  ['presses Retry', (r, it) => r.rt.turnService.retry(r.t.id, it.id), 'the agent no longer waits on it'],
  ['dismisses it', (r, it) => dismissFailed(r.rt, r.t.id, it.id), 'the agent no longer waits on it'],
  // Between the last check and the retry’s send, which reads the kept request back first (askedAgain, turn-marks.mjs).
  ['writes as the retry is sent', (r) => arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Hold on.' }), 'the person came back'],
])) {
  test(`a retry is dropped when the person ${what} while the stand-in is asked`, async () => {
    /** @type {any} */
    let r;
    /** @type {any} */
    let it;
    const sent = what.startsWith('writes');
    r = room({
      answer: () => {
        if (!sent) meanwhile(r, it);
        return { decision: 'message', text: 'Try again.', why: 'It may pass now.' };
      },
    });
    it = failed(r);
    if (sent) {
      const retry = r.rt.turnService.retry.bind(r.rt.turnService);
      r.rt.turnService.retry = (/** @type {any[]} */ ...a) => {
        meanwhile(r, it);
        return retry(...a);
      };
    }
    await look(r.rt, it.at + 61 * MIN);
    const [rec] = r.records();
    assert.equal(rec.outcome, 'dropped');
    assert.equal(rec.dropped, why);
    assert.equal(r.lines().length, 0, 'nothing of the stand-in’s in the room');
    assert.doesNotMatch(JSON.stringify(r.adapter.calls), /Try again\./, 'and its words reach no turn');
    if (sent) assert.equal(r.rt.store.pending.item(r.t.id, it.id).status, 'failed', 'the reply is still the person’s to retry');
  });
}

test('with a scheduled wake pending, the stand-in’s message on a quiet end is sent, not dropped as the room moving on', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'The JSON export is left.', why: 'They asked for both.' }) });
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  arrange.setSession(r.rt, r.alpha.id, { needs: null, state: 'idle' });
  const said = betaEnds(r, Date.now());
  const sc = arrange.schedule(r.rt, r.beta.id, { inMs: 90 * MIN, note: 'Check the pull request’s CI' });
  try {
    await look(r.rt, said.at + 61 * MIN);
    assert.equal(r.records()[0].outcome, 'messaged');
    assert.match(r.lines()[0].text, /told @beta: The JSON export is left\./);
  } finally {
    arrange.cancelScheduledTimer(r.rt, sc.id);
  }
});

// The owner, 24 December 2026, on whether a word of the person’s after a failed turn holds it: “your later word holds it”.
test('a failed turn the person wrote after is theirs, as any wait they have seen is', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'Try again.', why: 'It may pass now.' }) });
  const it = failed(r);
  const more = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Also add a JSON export.' });
  arrange.setItem(r.rt, r.t.id, more.id, { at: it.at + 50 * MIN });
  await look(r.rt, it.at + 111 * MIN);
  assert.equal(r.prompts.length, 0);
  assert.equal(r.rt.store.pending.item(r.t.id, it.id).status, 'failed', 'its Retry is still the person’s');
});

/**
 * @alpha works again: its scheduled wake’s turn replies and ends well, so its session is what that end’s rule leaves
 * (server/worked-past.mjs), the rule the stand-in reads too (#2646). @param {any} r
 */
async function worksAgain(r) {
  arrange.setSession(r.rt, r.alpha.id, { lastTurnId: 'tu_f' });
  await sleep(2); // a good end in the failed reply’s own millisecond reads as before it
  r.adapter.next.push(async (/** @type {any} */ c) => c.text('CI is green.'));
  r.rt.turnService.run(r.alpha.id, { kind: 'wake', note: 'Check CI.' });
  await settle(r.rt);
}

// In burndown-2 an agent’s turn failed, then its scheduled wake’s turn ran well and replied, and its session still read
// failed: its failure was no longer what the room waited on, and its reply was the room’s quiet end.
test('an agent that worked past its own wake’s failure is the room’s quiet end, not a failure to retry', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'The JSON export is left.', why: 'They asked for both.' }) });
  const it = failed(r);
  arrange.setItem(r.rt, r.t.id, it.id, { ownWake: true });
  await worksAgain(r);
  await look(r.rt, it.at + 92 * MIN);
  assert.deepEqual(
    r.records().map((/** @type {any} */ x) => [x.wait, x.agent, x.outcome]),
    [['end', 'alpha', 'messaged']],
  );
  assert.equal(r.rt.store.pending.item(r.t.id, it.id).status, 'failed', 'the old failure isn’t retried');
});

// The integrator’s review of #2655: a later good turn doesn’t answer the message a failed turn carried, so the room
// still waits on that failure, though the agent worked since.
test('an agent that worked again after a failed turn that carried someone’s message still has that turn to retry', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'Try the export again.', why: 'It was asked for.' }) });
  const it = failed(r);
  await worksAgain(r);
  assert.equal(r.rt.store.pending.session(r.alpha.id).state, 'needs', 'it waits on the person, not failed');
  await look(r.rt, it.at + 92 * MIN);
  assert.deepEqual(
    r.records().map((/** @type {any} */ x) => [x.wait, x.agent, x.outcome]),
    [['failed', 'alpha', 'messaged']],
  );
  assert.equal(r.rt.store.pending.item(r.t.id, it.id).status, 'retried', 'the stand-in sent it again through Retry');
});

// In burndown-2 on 24 December 2026 the stand-in told @gem, flagged failed from an old turn, what was left, naming
// @gpt in its words, and neither agent ran: a failed agent takes only the person’s own action, and a name inside the
// stand-in’s line wakes no one.
test('the stand-in’s message wakes the agent it’s for, past an old failure, and each agent its words name', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: '@beta Your re-review of the export is left.', why: 'They asked for it.' }) });
  const it = failed(r);
  arrange.setItem(r.rt, r.t.id, it.id, { ownWake: true });
  await worksAgain(r);
  arrange.setSession(r.rt, r.beta.id, { needs: null, state: 'idle', finishedAt: it.at });
  await look(r.rt, it.at + 92 * MIN);
  assert.equal(r.records()[0].outcome, 'messaged');
  const ran = (/** @type {any} */ se) => r.adapter.calls.filter((/** @type {any} */ c) => c.sessionId === se.id);
  assert.equal(ran(r.alpha).length, 2, 'the agent it told ran a turn after its wake’s');
  assert.match(JSON.stringify(ran(r.alpha).at(-1)), /Your re-review of the export is left\./);
  assert.equal(ran(r.beta).length, 1, 'and so did the agent its words name');
  assert.match(JSON.stringify(ran(r.beta)), /Your re-review of the export is left\./);
  assert.equal(r.rt.store.pending.item(r.t.id, it.id).dismissed, undefined, 'nothing had to be dismissed for it');
});
